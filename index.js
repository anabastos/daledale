#!/usr/bin/env node
'use strict';

/**
 * daledale — toca o "dale dale dale dale PQP" no terminal.
 *
 * Escrito no estilo funcional com Ramda. O áudio (mp3/ogg/wav) e o helper
 * de Windows viajam no pacote.
 *
 * "Rodar em qualquer máquina" aqui significa mais de um caminho por
 * plataforma: o primeiro player que existir e conseguir tocar ganha.
 */

const R = require('ramda');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('./package.json');

const SOUND = path.join(__dirname, 'daledale');

/** Tempo máximo por tentativa: player travado não pode travar o CLI. */
const TIMEOUT_MS = 120000;

// ---------------------------------------------------------------------------
// utilitários pequenos

/** Roda `fn` e devolve `fallback` se ela lançar. */
const attempt = R.curry((fallback, fn) => R.tryCatch(fn, R.always(fallback)));

/** Apóstrofo dobrado: string segura entre aspas simples no PowerShell. */
const psQuote = R.replace(/'/g, "''");

/** Monta um candidato `{ command, args }`. */
const candidate = R.curry((command, args) => ({ command, args }));

/** `base` + extensão. */
const withExt = R.curry((base, ext) => `${base}.${ext}`);

const joinSpace = R.join(' ');

const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-Command'];
const psArgs = R.compose(R.concat(PS_FLAGS), R.of(Array));

// ---------------------------------------------------------------------------
// Windows / WSL

/** Script do PowerShell que toca mp3 via WPF, sem depender do Windows Media Player. */
const windowsMediaPlayerScript = R.compose(
  joinSpace,
  (uri) => [
    'Add-Type -AssemblyName PresentationCore;',
    '$m = New-Object System.Windows.Media.MediaPlayer;',
    `$m.Open([uri]${uri});`,
    '$m.Play();',
    // espera o metadado carregar antes de perguntar a duração
    '$deadline = (Get-Date).AddSeconds(5);',
    'while (-not $m.NaturalDuration.HasTimeSpan -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 100 }',
    'if ($m.NaturalDuration.HasTimeSpan -and $m.NaturalDuration.TimeSpan.TotalSeconds -gt 0) {',
    '  Start-Sleep -Milliseconds ([int]$m.NaturalDuration.TimeSpan.TotalMilliseconds)',
    '} else { Start-Sleep -Seconds 33 }',
    '$m.Close();',
  ]
);

/** Script WPF tocando um arquivo literal. */
const playFileScript = R.compose(windowsMediaPlayerScript, (file) => `'${psQuote(file)}'`);

/** WSL: Linux rodando dentro do Windows. */
const isWSL = () =>
  R.cond([
    [R.complement(R.equals('linux')), R.F],
    [() => Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP), R.T],
    [
      R.T,
      () =>
        attempt(false, () => R.test(/microsoft/i, fs.readFileSync('/proc/version', 'utf8')))(),
    ],
  ])(process.platform);

/** Caminho Linux -> caminho Windows (\\wsl.localhost\...), via wslpath. */
const toWindowsPath = (file) =>
  attempt(null, () => R.trim(execFileSync('wslpath', ['-w', file], { encoding: 'utf8' })))();

const WSL_POWERSHELLS = [
  'powershell.exe',
  '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
];

/**
 * No WSL dá pra tocar pelo próprio Windows. O mp3 é copiado pro %TEMP%
 * antes, porque o MediaPlayer do WPF nem sempre abre caminho \\wsl.localhost.
 */
const wslCommands = R.compose(
  R.ifElse(
    R.isNil,
    R.always([]),
    (winPath) => {
      const script = joinSpace([
        `$src = '${psQuote(winPath)}';`,
        "$dst = Join-Path $env:TEMP 'daledale.mp3';",
        'Copy-Item -LiteralPath $src -Destination $dst -Force;',
        windowsMediaPlayerScript('$dst'),
      ]);
      return R.map(R.flip(candidate)(psArgs(script)), WSL_POWERSHELLS);
    }
  ),
  toWindowsPath
);

// ---------------------------------------------------------------------------
// candidatos por plataforma

const ffplay = (file) => candidate('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', file]);
const mpv = (file) => candidate('mpv', ['--no-video', '--really-quiet', file]);
const afplay = (file) => candidate('afplay', [file]);

const PLATFORMS = {
  darwin: ({ mp3 }) => [afplay(mp3)],

  win32: ({ mp3 }) => {
    const flags = psArgs(playFileScript(mp3));
    return [
      // WPF/MediaPlayer: Windows 8+ mesmo sem Windows Media Player instalado
      candidate('powershell', flags),
      candidate('pwsh', flags),
      // WMP via COM (instalações antigas, onde o WMP existe)
      candidate('wscript', [path.join(__dirname, 'forWindows.vbs'), mp3]),
      // último recurso: entrega pro player padrão do sistema
      candidate('cmd', ['/c', 'start', '""', mp3]),
    ];
  },

  linux: ({ ogg, mp3, wav, wsl }) =>
    R.concat(
      [
        candidate('paplay', [ogg]),
        candidate('pw-play', [ogg]),
        ffplay(ogg),
        mpv(ogg),
        candidate('cvlc', ['--play-and-exit', '--intf', 'dummy', ogg]),
        candidate('mplayer', ['-really-quiet', ogg]),
        candidate('mpg123', ['-q', mp3]),
        candidate('gst-play-1.0', ['--quiet', ogg]),
        // alsa-utils vem em quase todo Linux com som, mesmo sem PulseAudio
        candidate('aplay', ['-q', wav]),
      ],
      wsl ? wslCommands(mp3) : []
    ),

  // FreeBSD, OpenBSD...: o que existir serve
  other: ({ ogg, mp3 }) => [ffplay(ogg), mpv(ogg), afplay(mp3)],
};

/**
 * Players candidatos por plataforma, na ordem em que serão tentados.
 *
 * @param {NodeJS.Platform|string} [platform]
 * @param {string} [base] caminho do áudio sem extensão
 * @param {{wsl?: boolean}} [env] `wsl: true` acrescenta o fallback pelo Windows
 * @returns {{command: string, args: string[]}[]}
 */
function commandsFor(platform = process.platform, base = SOUND, env = {}) {
  const files = R.zipObj(['ogg', 'mp3', 'wav'], R.map(withExt(base), ['ogg', 'mp3', 'wav']));
  const build = R.propOr(PLATFORMS.other, platform, PLATFORMS);
  return build(R.assoc('wsl', Boolean(env.wsl), files));
}

// ---------------------------------------------------------------------------
// tocar

/** Roda um candidato e resolve quando ele termina bem. */
function runOnce({ command, args }, runner, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = runner(command, args, { stdio: 'ignore' });
    } catch (error) {
      reject(error);
      return;
    }

    let timer = null;
    const finish = R.once((settle, value) => {
      if (timer) clearTimeout(timer);
      settle(value);
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        attempt(undefined, () => child.kill('SIGTERM'))();
        finish(reject, new Error(`${command} passou de ${timeoutMs}ms`));
      }, timeoutMs);
    }

    child.once('error', (error) => finish(reject, error));
    child.once('close', (code, signal) =>
      code === 0
        ? finish(resolve)
        : finish(reject, new Error(`${command} terminou com ${signal || code}`))
    );
  });
}

const isEnoent = R.propEq('ENOENT', 'code');

/** Candidato vindo de DALEDALE_PLAYER="cmd --flags". */
const overrideCandidate = R.compose(
  ([command, ...args]) => candidate(command, R.append(`${SOUND}.ogg`, args)),
  R.split(/\s+/)
);

/** Tenta os candidatos em sequência; resolve com a lista de erros (vazia = tocou). */
const tryInOrder = (runner, timeout) =>
  R.reduce(
    (acc, next) =>
      acc.then((state) =>
        state.done
          ? state
          : runOnce(next, runner, timeout).then(
              () => R.assoc('done', true, state),
              (error) => R.over(R.lensProp('errors'), R.append(error), state)
            )
      ),
    Promise.resolve({ done: false, errors: [] })
  );

const codedError = R.curry((code, message) => Object.assign(new Error(message), { code }));

/** Transforma a lista de erros no erro que o usuário vê. */
const failure = R.ifElse(
  R.all(isEnoent),
  () => codedError('DALEDALE_NO_PLAYER', 'daledale: nenhum player de áudio instalado'),
  // ENOENT só diz "não instalado"; mostra o que de fato falhou
  R.compose(
    (detail) => new Error(`daledale: nenhum player conseguiu tocar o áudio (${detail})`),
    R.join('; '),
    R.map(R.prop('message')),
    R.reject(isEnoent)
  )
);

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
  const { platform, runner, silent, timeout } = R.mergeRight(
    {
      platform: process.platform,
      runner: spawn,
      silent: process.env.DALEDALE_SILENT === '1',
      timeout: TIMEOUT_MS,
    },
    R.reject(R.isNil, options)
  );

  if (silent) return;

  const override = R.trim(R.defaultTo('', process.env.DALEDALE_PLAYER));
  const candidates = R.isEmpty(override)
    ? commandsFor(platform, SOUND, { wsl: platform === 'linux' && isWSL() })
    : [overrideCandidate(override)];

  if (R.isEmpty(candidates)) {
    throw new Error(`daledale: plataforma não suportada (${platform})`);
  }

  const { done, errors } = await tryInOrder(runner, timeout)(candidates);
  if (!done) throw failure(errors);
}

// ---------------------------------------------------------------------------
// instalar um player quando não há nenhum

/**
 * Gerenciadores de pacote conhecidos e os passos pra instalar o mpg123.
 * Atualiza o índice antes: WSL e containers novos vêm com ele vazio.
 */
const INSTALLERS = [
  ['apt-get', [['apt-get', 'update', '-qq'], ['apt-get', 'install', '-y', '-qq', 'mpg123']]],
  ['dnf', [['dnf', 'install', '-y', 'mpg123']]],
  ['pacman', [['pacman', '-Sy', '--noconfirm', 'mpg123']]],
  ['zypper', [['zypper', '--non-interactive', 'install', 'mpg123']]],
  ['apk', [['apk', 'add', '--update', 'mpg123']]],
  ['xbps-install', [['xbps-install', '-Sy', 'mpg123']]],
  ['yum', [['yum', 'install', '-y', 'mpg123']]],
  ['eopkg', [['eopkg', 'install', '-y', 'mpg123']]],
  ['brew', [['brew', 'install', 'mpg123']]],
];

const hasCommand = (name) =>
  spawnSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' }).status === 0;

const isRoot = () => typeof process.getuid === 'function' && process.getuid() === 0;

/** Passos pra instalar um player nesta máquina, ou null. */
function installSteps() {
  const found = R.find(R.compose(hasCommand, R.head), INSTALLERS);
  if (!found) return null;

  const [manager, steps] = found;
  const sudo = manager !== 'brew' && !isRoot();
  if (sudo && !hasCommand('sudo')) return null;
  return sudo ? R.map(R.prepend('sudo'), steps) : steps;
}

const stepsHint = R.ifElse(
  R.isNil,
  R.always('sudo apt install mpg123'),
  R.compose(R.join(' && '), R.map(joinSpace))
);

/** Sem player: instala o mpg123 e tenta de novo. */
async function offerInstall() {
  const steps = installSteps();
  const hint = stepsHint(steps);

  // sudo precisa de terminal pra pedir senha; como root instala de qualquer jeito
  const canPrompt = process.stdin.isTTY || (steps && R.path([0, 0], steps) !== 'sudo');
  if (!steps || !canPrompt) {
    throw new Error(
      `daledale: não achei nenhum player de áudio nesta máquina.\n` +
        `Instale um (ex.: ${hint}) ou aponte um com DALEDALE_PLAYER="..."`
    );
  }

  console.error(`daledale: nenhum player de áudio aqui, instalando o mpg123 (${hint})...`);

  const runStep = ([command, ...args]) => spawnSync(command, args, { stdio: 'inherit' }).status === 0;
  if (!R.all(runStep, steps)) {
    throw new Error(`daledale: a instalação falhou. Tente na mão: ${hint}`);
  }
  return play();
}

module.exports = play;
module.exports.play = play;
module.exports.commandsFor = commandsFor;
module.exports.isWSL = isWSL;
module.exports.version = pkg.version;

// ---------------------------------------------------------------------------
// CLI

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

const FLAGS = {
  help: ['--help', '-h'],
  version: ['--version', '-v'],
  list: ['--list', '-l'],
  silent: ['--silent', '-s'],
};

const parseArgs = (argv) => {
  const args = R.drop(2, argv);
  return R.map(R.any(R.includes(R.__, args)), FLAGS);
};

const COLORS = [31, 33, 32, 36, 34, 35, 91, 93, 92, 96, 94, 95];

/** "VAMO DALE!" com cada letra de uma cor (só em terminal, respeita NO_COLOR). */
function rainbow(text, stream = process.stdout) {
  if (!stream.isTTY || process.env.NO_COLOR) return text;
  const paint = (i, ch) =>
    ch === ' ' ? [i, ch] : [i + 1, `\x1b[1;${COLORS[i % COLORS.length]}m${ch}`];
  const [, painted] = R.mapAccum(paint, 0, R.split('', text));
  return R.join('', painted) + '\x1b[0m';
}

const listPlayers = () =>
  R.forEach((platform) => {
    const names = R.compose(R.join(' → '), R.pluck('command'), commandsFor)(platform);
    console.log(`${platform.padEnd(7)} ${names}`);
  }, ['linux', 'darwin', 'win32']);

const say = (fn) => () => Promise.resolve(fn());

const playAndCheer = (options) =>
  // só passa `silent` quando a flag veio; senão deixa o env decidir
  play(options.silent ? { silent: true } : {})
    .catch(R.ifElse(R.propEq('DALEDALE_NO_PLAYER', 'code'), offerInstall, (error) => Promise.reject(error)))
    .then(() => console.log(rainbow('VAMO DALE!')));

const main = R.compose(
  R.cond([
    [R.prop('help'), say(() => console.log(HELP))],
    [R.prop('version'), say(() => console.log(pkg.version))],
    [R.prop('list'), say(listPlayers)],
    [R.T, playAndCheer],
  ]),
  parseArgs
);

if (require.main === module) {
  main(process.argv).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
