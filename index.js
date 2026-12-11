#!/usr/bin/env node
'use strict';

/**
 * module Main
 *
 * daledale — toca o "dale dale dale dale PQP" no terminal.
 *
 * Ultra funcional, com Ramda, porque eu quero (desde o bd3163e, 2019).
 * Pensado como um programa Haskell:
 *
 *   lib/types.js    Either, IO, Task, Command (tipos algébricos)
 *   lib/core.js     núcleo puro: candidatos, scripts, erros, argv, cores
 *   lib/effects.js  as primitivas que tocam no mundo, embrulhadas em IO/Task
 *   lib/program.js  compõe tudo; ainda só descrição
 *   index.js        este arquivo: a borda, onde IO/Task finalmente rodam
 *
 * Nada acontece até a última linha deste arquivo.
 */

const R = require('ramda');
const pkg = require('./package.json');
const { Task } = require('./lib/types');
const Core = require('./lib/core');
const Fx = require('./lib/effects');
const Program = require('./lib/program');

/**
 * play :: Options -> Promise ()
 *
 * Toca o som. Borda pra quem usa como biblioteca.
 *
 * @param {object} [options]
 * @param {string} [options.platform] força a plataforma (testes)
 * @param {Function} [options.runner] substitui o `spawn` (testes)
 * @param {boolean} [options.silent] não toca nada, só resolve (CI)
 * @param {number} [options.timeout] ms por tentativa (0 desliga)
 * @returns {Promise<void>}
 */
const play = R.pipe(Program.playTask, Task.toPromise);

module.exports = play;
module.exports.play = play;
module.exports.commandsFor = Core.commandsFor;
module.exports.isWSL = () => Fx.isWSL.run();
module.exports.version = pkg.version;

// main = runTask (Program.main version argv)
if (R.identical(require.main, module)) {
  Program.main(pkg.version, process.argv).fork(R.pipe(Program.reportError, (io) => io.run()), R.identity);
}
