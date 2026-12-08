#!/usr/bin/env node
'use strict';

/**
 * daledale — toca o "dale dale dale dale PQP" no terminal.
 *
 * Zero dependências. O áudio (mp3/ogg) e o helper de Windows viajam no pacote.
 *
 * "Rodar em qualquer máquina" aqui significa mais de um caminho por
 * plataforma: o primeiro player que existir e conseguir tocar ganha.
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const pkg = require('./package.json');

const SOUND = path.join(__dirname, 'daledale');

/** Tempo máximo por tentativa: player travado não pode travar o CLI. */
const TIMEOUT_MS = 120000;

/** Script do PowerShell que toca mp3 via WPF, sem depender do Windows Media Player. */
function windowsMediaPlayerScript(file) {
  const safe = file.replace(/'/g, "''");
  return [
    'Add-Type -AssemblyName PresentationCore;',
    '$m = New-Object System.Windows.Media.MediaPlayer;',
    `$m.Open([uri]'${safe}');`,
    '$m.Play();',
    // espera o metadado carregar antes de perguntar a duração
    '$deadline = (Get-Date).AddSeconds(5);',
    'while (-not $m.NaturalDuration.HasTimeSpan -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 100 }',
    'if ($m.NaturalDuration.HasTimeSpan -and $m.NaturalDuration.TimeSpan.TotalSeconds -gt 0) {',
    '  Start-Sleep -Milliseconds ([int]$m.NaturalDuration.TimeSpan.TotalMilliseconds)',
    '} else { Start-Sleep -Seconds 33 }',
    '$m.Close();',
  ].join(' ');
}

/**
 * Players candidatos por plataforma, na ordem em que serão tentados.
 *
 * @param {NodeJS.Platform|string} [platform]
 * @param {string} [base] caminho do áudio sem extensão
 * @returns {{command: string, args: string[]}[]}
 */
function commandsFor(platform = process.platform, base = SOUND) {
  const ogg = `${base}.ogg`;
  const mp3 = `${base}.mp3`;

  switch (platform) {
    case 'darwin':
      return [{ command: 'afplay', args: [mp3] }];

    case 'win32': {
      const script = windowsMediaPlayerScript(mp3);
      const flags = ['-NoProfile', '-NonInteractive', '-Command', script];
      return [
        // WPF/MediaPlayer: Windows 8+ mesmo sem Windows Media Player instalado
        { command: 'powershell', args: flags },
        { command: 'pwsh', args: flags },
        // WMP via COM (instalações antigas, onde o WMP existe)
        { command: 'wscript', args: [path.join(__dirname, 'forWindows.vbs'), mp3] },
        // último recurso: entrega pro player padrão do sistema
        { command: 'cmd', args: ['/c', 'start', '""', mp3] },
      ];
    }

    case 'linux':
      return [
        { command: 'paplay', args: [ogg] },
        { command: 'pw-play', args: [ogg] },
        { command: 'ffplay', args: ['-nodisp', '-autoexit', '-loglevel', 'quiet', ogg] },
        { command: 'mpv', args: ['--no-video', '--really-quiet', ogg] },
        { command: 'cvlc', args: ['--play-and-exit', '--intf', 'dummy', ogg] },
        { command: 'mplayer', args: ['-really-quiet', ogg] },
        { command: 'mpg123', args: ['-q', mp3] },
        { command: 'gst-play-1.0', args: ['--quiet', ogg] },
      ];

    default:
      // FreeBSD, OpenBSD, Alpine, WSL sem PulseAudio: o que existir serve
      return [
        { command: 'ffplay', args: ['-nodisp', '-autoexit', '-loglevel', 'quiet', ogg] },
        { command: 'mpv', args: ['--no-video', '--really-quiet', ogg] },
        { command: 'afplay', args: [mp3] },
      ];
  }
}

/** Roda um candidato e resolve quando ele termina bem. */
function runOnce(candidate, runner, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = runner(candidate.command, candidate.args, { stdio: 'ignore' });
    } catch (error) {
      reject(error);
      return;
    }

    let settled = false;
    let timer = null;

    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      settle(value);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          /* já morreu */
        }
        finish(reject, new Error(`${candidate.command} passou de ${timeoutMs}ms`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    }

    child.once('error', (error) => finish(reject, error));
    child.once('close', (code, signal) => {
      if (code === 0) finish(resolve);
      else finish(reject, new Error(`${candidate.command} terminou com ${signal || code}`));
    });
  });
}

/**
 * Toca o som.
 *
 * @param {object} [options]
 * @param {string} [options.platform] força a plataforma (testes)
 * @param {Function} [options.runner] substitui o `spawn` (testes)
 * @param {boolean} [options.silent] não toca nada, só resolve (CI)
 * @param {number} [options.timeout] ms por tentativa (0 desliga)
 * @returns {Promise<void>}
 */
async function play(options = {}) {
  const {
    platform = process.platform,
    runner = spawn,
    silent = process.env.DALEDALE_SILENT === '1',
    timeout = TIMEOUT_MS,
  } = options;

  if (silent) return;

  const override = (process.env.DALEDALE_PLAYER || '').trim();
  const candidates = override
    ? [{
        command: override.split(/\s+/)[0],
        args: [...override.split(/\s+/).slice(1), `${SOUND}.ogg`],
      }]
    : commandsFor(platform);

  if (candidates.length === 0) {
    throw new Error(`daledale: plataforma não suportada (${platform})`);
  }

  const errors = [];
  for (const candidate of candidates) {
    try {
      await runOnce(candidate, runner, timeout);
      return;
    } catch (error) {
      errors.push(error);
    }
  }

  const detail = errors.map((error) => error.message).join('; ');
  throw new Error(`daledale: nenhum player conseguiu tocar o áudio (${detail})`);
}

module.exports = play;
module.exports.play = play;
module.exports.commandsFor = commandsFor;
module.exports.version = pkg.version;

const HELP = `
daledale v${pkg.version} — toca o "dale dale dale dale PQP"

Uso:
  daledale            toca o áudio
  daledale --silent   não toca (útil em CI)
  daledale --list     lista os players que serão tentados
  daledale --version  mostra a versão
  daledale --help     isso aqui

Variáveis:
  DALEDALE_SILENT=1         desliga o áudio
  DALEDALE_PLAYER="cvlc"    força um player próprio
`.trim();

function parseArgs(argv) {
  const args = argv.slice(2);
  return {
    help: args.includes('--help') || args.includes('-h'),
    version: args.includes('--version') || args.includes('-v'),
    list: args.includes('--list') || args.includes('-l'),
    silent: args.includes('--silent') || args.includes('-s'),
  };
}

function main(argv) {
  const options = parseArgs(argv);

  if (options.help) {
    console.log(HELP);
    return Promise.resolve();
  }

  if (options.version) {
    console.log(pkg.version);
    return Promise.resolve();
  }

  if (options.list) {
    for (const platform of ['linux', 'darwin', 'win32']) {
      const names = commandsFor(platform).map((candidate) => candidate.command).join(' → ');
      console.log(`${platform.padEnd(7)} ${names}`);
    }
    return Promise.resolve();
  }

  // só passa `silent` quando a flag veio; senão deixa o env decidir
  return play(options.silent ? { silent: true } : {}).then(() => console.log('VAMO DALE!'));
}

if (require.main === module) {
  main(process.argv).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
