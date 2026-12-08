#!/usr/bin/env node
'use strict';

/**
 * daledale — toca o "dale dale dale dale PQP" no terminal.
 *
 * Zero dependências. O áudio (mp3/ogg) e o helper de Windows viajam no pacote.
 */

const { spawn } = require('node:child_process');
const path = require('node:path');

const SOUND = path.join(__dirname, 'daledale');

/**
 * Players candidatos por plataforma, na ordem em que serão tentados.
 * No Linux não existe um player universal: quem existir primeiro toca.
 *
 * @param {NodeJS.Platform|string} [platform]
 * @param {string} [base] caminho do áudio sem extensão
 * @returns {{command: string, args: string[]}[]}
 */
function commandsFor(platform = process.platform, base = SOUND) {
  switch (platform) {
    case 'darwin':
      return [{ command: 'afplay', args: [`${base}.mp3`] }];
    case 'win32':
      return [{
        command: 'wscript',
        // o VBS usa o Windows Media Player e espera o áudio terminar
        args: [path.join(__dirname, 'forWindows.vbs'), `${base}.mp3`],
      }];
    case 'linux':
      return [
        { command: 'paplay', args: [`${base}.ogg`] },
        { command: 'pw-play', args: [`${base}.ogg`] },
        { command: 'ffplay', args: ['-nodisp', '-autoexit', '-loglevel', 'quiet', `${base}.ogg`] },
        { command: 'mpv', args: ['--no-video', '--really-quiet', `${base}.ogg`] },
      ];
    default:
      return [];
  }
}

/** Roda um candidato e resolve quando ele termina bem. */
function runOnce(candidate, runner) {
  return new Promise((resolve, reject) => {
    const child = runner(candidate.command, candidate.args, { stdio: 'ignore' });

    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${candidate.command} terminou com ${signal || code}`));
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
 * @returns {Promise<void>}
 */
async function play(options = {}) {
  const {
    platform = process.platform,
    runner = spawn,
    silent = process.env.DALEDALE_SILENT === '1',
  } = options;

  if (silent) return;

  const candidates = commandsFor(platform);
  if (candidates.length === 0) {
    throw new Error(`daledale: plataforma não suportada (${platform})`);
  }

  const errors = [];
  for (const candidate of candidates) {
    try {
      await runOnce(candidate, runner);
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

if (require.main === module) {
  play()
    .then(() => console.log('VAMO DALE!'))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
