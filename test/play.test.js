'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const play = require('../index.js');
const { commandsFor } = require('../index.js');

/** runner falso: registra as chamadas e responde como o spawn responderia. */
function fakeRunner(plan) {
  const calls = [];
  const runner = (command, args) => {
    calls.push([command, args]);
    const child = new EventEmitter();
    const step = plan[Math.min(calls.length - 1, plan.length - 1)];
    setImmediate(() => {
      if (step === 'enoent') {
        const error = new Error(`spawn ${command} ENOENT`);
        error.code = 'ENOENT';
        child.emit('error', error);
        return;
      }
      child.emit('close', step ?? 0, null);
    });
    return child;
  };
  runner.calls = calls;
  return runner;
}

test('comandos: linux tenta players em ordem', () => {
  const commands = commandsFor('linux', '/pkg/daledale').map((c) => c.command);
  assert.deepEqual(commands, ['paplay', 'pw-play', 'ffplay', 'mpv']);
});

test('comandos: macOS usa afplay com o mp3', () => {
  assert.deepEqual(commandsFor('darwin', '/pkg/daledale'), [
    { command: 'afplay', args: ['/pkg/daledale.mp3'] },
  ]);
});

test('comandos: Windows usa wscript com o VBS e o mp3', () => {
  const [candidate] = commandsFor('win32', '/pkg/daledale');
  assert.equal(candidate.command, 'wscript');
  assert.match(candidate.args[0], /forWindows\.vbs$/);
  assert.equal(candidate.args[1], '/pkg/daledale.mp3');
});

test('comandos: plataforma desconhecida não tem candidatos', () => {
  assert.deepEqual(commandsFor('aix'), []);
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

test('play: falha quando nenhum player funciona', async () => {
  const runner = fakeRunner(['enoent']);
  await assert.rejects(() => play({ platform: 'linux', runner }), /nenhum player/);
});

test('play: falha em plataforma sem player', async () => {
  await assert.rejects(() => play({ platform: 'aix', runner: fakeRunner([0]) }), /não suportada/);
});

test('play: modo silent não executa nada', async () => {
  const runner = fakeRunner([0]);
  await play({ platform: 'linux', runner, silent: true });
  assert.equal(runner.calls.length, 0);
});

test('play: DALEDALE_SILENT=1 silencia por env', async () => {
  const previous = process.env.DALEDALE_SILENT;
  process.env.DALEDALE_SILENT = '1';
  const runner = fakeRunner([0]);
  try {
    await play({ platform: 'linux', runner });
  } finally {
    if (previous === undefined) delete process.env.DALEDALE_SILENT;
    else process.env.DALEDALE_SILENT = previous;
  }
  assert.equal(runner.calls.length, 0);
});

test('CLI: roda sem quebrar (silenciado)', () => {
  const { spawnSync } = require('node:child_process');
  const cli = require('node:path').join(__dirname, '..', 'index.js');
  const out = spawnSync(process.execPath, [cli], {
    encoding: 'utf8',
    env: { ...process.env, DALEDALE_SILENT: '1' },
  });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /VAMO DALE!/);
});
