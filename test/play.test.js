'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');

const play = require('../index.js');
const { commandsFor } = require('../index.js');

const CLI = path.join(__dirname, '..', 'index.js');

/** runner falso: registra as chamadas e responde como o spawn responderia. */
function fakeRunner(plan) {
  const calls = [];
  const runner = (command, args) => {
    calls.push([command, args]);
    const child = new EventEmitter();
    child.kill = () => {
      child.killed = true;
      return true;
    };
    const step = plan[Math.min(calls.length - 1, plan.length - 1)];
    setImmediate(() => {
      if (step === 'enoent') {
        const error = new Error(`spawn ${command} ENOENT`);
        error.code = 'ENOENT';
        child.emit('error', error);
        return;
      }
      if (step === 'hang') return; // nunca emite close: testa o timeout
      child.emit('close', step ?? 0, null);
    });
    return child;
  };
  runner.calls = calls;
  return runner;
}

function withEnv(name, value, fn) {
  const previous = process.env[name];
  process.env[name] = value;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test('comandos: linux tenta players em ordem', () => {
  const commands = commandsFor('linux', '/pkg/daledale').map((c) => c.command);
  assert.deepEqual(commands, [
    'paplay',
    'pw-play',
    'ffplay',
    'mpv',
    'cvlc',
    'mplayer',
    'mpg123',
    'gst-play-1.0',
    'aplay',
  ]);
});

test('comandos: linux usa ogg nos players de ogg e mp3 no mpg123', () => {
  const commands = commandsFor('linux', '/pkg/daledale');
  assert.equal(commands[0].args.at(-1), '/pkg/daledale.ogg');
  assert.equal(commands.find((c) => c.command === 'mpg123').args.at(-1), '/pkg/daledale.mp3');
});

test('comandos: aplay toca o wav (alsa não lê mp3/ogg)', () => {
  const aplay = commandsFor('linux', '/pkg/daledale').find((c) => c.command === 'aplay');
  assert.equal(aplay.args.at(-1), '/pkg/daledale.wav');
});

test('comandos: macOS usa afplay com o mp3', () => {
  assert.deepEqual(commandsFor('darwin', '/pkg/daledale'), [
    { command: 'afplay', args: ['/pkg/daledale.mp3'] },
  ]);
});

test('comandos: Windows tenta PowerShell (WPF) antes do VBS', () => {
  const commands = commandsFor('win32', '/pkg/daledale');
  assert.deepEqual(commands.map((c) => c.command), ['powershell', 'pwsh', 'wscript', 'cmd']);

  const script = commands[0].args.at(-1);
  assert.match(script, /PresentationCore/);
  assert.match(script, /daledale\.mp3/);
  assert.match(script, /\.Play\(\)/);

  assert.match(commands[2].args[0], /forWindows\.vbs$/);
  assert.equal(commands[2].args[1], '/pkg/daledale.mp3');
  assert.deepEqual(commands[3].args.slice(0, 3), ['/c', 'start', '""']);
});

test('comandos: Windows escapa apóstrofo no caminho do mp3', () => {
  const [candidate] = commandsFor('win32', "/pkg/it's/daledale");
  assert.match(candidate.args.at(-1), /it''s/);
});

test('comandos: plataforma exótica ainda tenta ffplay/mpv', () => {
  assert.deepEqual(commandsFor('freebsd').map((c) => c.command), ['ffplay', 'mpv', 'afplay']);
});

test('play: usa o candidato certo pra plataforma', async () => {
  const runner = fakeRunner([0]);
  await play({ platform: 'darwin', runner });
  assert.equal(runner.calls.length, 1);
  assert.equal(runner.calls[0][0], 'afplay');
});

test('play: cai pro próximo player quando o primeiro não existe', async () => {
  const runner = fakeRunner(['enoent', 'enoent', 0]);
  await play({ platform: 'linux', runner });
  assert.deepEqual(runner.calls.map(([command]) => command), ['paplay', 'pw-play', 'ffplay']);
});

test('play: sem nenhum player instalado avisa com código próprio', async () => {
  const runner = fakeRunner(['enoent']);
  await assert.rejects(
    () => play({ platform: 'linux', runner }),
    (error) => error.code === 'DALEDALE_NO_PLAYER'
  );
});

test('play: player que existe mas falha não vira "sem player"', async () => {
  const runner = fakeRunner([1]);
  await assert.rejects(() => play({ platform: 'linux', runner }), /nenhum player conseguiu/);
});

test('comandos: WSL toca pelo powershell.exe do Windows depois dos players Linux', () => {
  const plain = commandsFor('linux', '/pkg/daledale').map((c) => c.command);
  assert.ok(!plain.includes('powershell.exe'));

  const wsl = commandsFor('linux', '/pkg/daledale', { wsl: true });
  const names = wsl.map((c) => c.command);
  // só aparece se existir wslpath (ou seja, de fato no WSL)
  if (names.includes('powershell.exe')) {
    assert.ok(names.indexOf('powershell.exe') > names.indexOf('aplay'));
    const script = wsl[names.indexOf('powershell.exe')].args.at(-1);
    assert.match(script, /Copy-Item/);
    assert.match(script, /\[uri\]\$dst/);
  }
});

test('play: player travado é morto pelo timeout e cai pro próximo', async () => {
  const runner = fakeRunner(['hang', 0]);
  await play({ platform: 'linux', runner, timeout: 50 });
  assert.deepEqual(runner.calls.map(([command]) => command), ['paplay', 'pw-play']);
});

test('play: DALEDALE_PLAYER força um player próprio', async () => {
  const runner = fakeRunner([0]);
  await withEnv('DALEDALE_PLAYER', 'cvlc --intf dummy', () =>
    play({ platform: 'linux', runner }));
  assert.equal(runner.calls[0][0], 'cvlc');
  assert.deepEqual(runner.calls[0][1], ['--intf', 'dummy', path.join(__dirname, '..', 'daledale.ogg')]);
});

test('play: modo silent não executa nada', async () => {
  const runner = fakeRunner([0]);
  await play({ platform: 'linux', runner, silent: true });
  assert.equal(runner.calls.length, 0);
});

test('play: DALEDALE_SILENT=1 silencia por env', async () => {
  const runner = fakeRunner([0]);
  await withEnv('DALEDALE_SILENT', '1', () => play({ platform: 'linux', runner }));
  assert.equal(runner.calls.length, 0);
});

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('CLI: --help mostra o uso e sai 0', () => {
  const out = runCli(['--help']);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /daledale v\d+\.\d+\.\d+/);
  assert.match(out.stdout, /--silent/);
});

test('CLI: --version imprime a versão do package.json', () => {
  const out = runCli(['--version']);
  assert.equal(out.status, 0);
  assert.equal(out.stdout.trim(), require('../package.json').version);
});

test('CLI: --list mostra os players por plataforma', () => {
  const out = runCli(['--list']);
  assert.equal(out.status, 0);
  assert.match(out.stdout, /linux\s+paplay → pw-play/);
  assert.match(out.stdout, /darwin\s+afplay/);
  assert.match(out.stdout, /win32\s+powershell → pwsh → wscript → cmd/);
});

test('CLI: roda sem quebrar (silenciado)', () => {
  const out = runCli([], { DALEDALE_SILENT: '1' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /VAMO DALE!/);
});

test('CLI: --silent também silencia', () => {
  const out = runCli(['--silent'], { DALEDALE_SILENT: '' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /VAMO DALE!/);
});
