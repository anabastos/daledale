'use strict';

/**
 * module Daledale.Effects
 *
 * As primitivas que tocam no mundo, todas embrulhadas em IO ou Task.
 * Chamar uma função daqui NÃO faz nada: só devolve a descrição do efeito.
 * Este é o único módulo que conversa com o Node (process, fs, child_process).
 */

const R = require('ramda');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const { IO, Task, Left, Right, tryEither } = require('./types');
const { timedOut, exitedWith } = require('./core');

// ---------------------------------------------------------------------------
// ambiente

// getEnv :: String -> IO String
const getEnv = (name) => IO(() => R.propOr('', name, process.env));

// platform :: IO Platform
const platform = IO(() => process.platform);

// isTTY :: String -> IO Bool
const isTTY = (stream) => IO(() => Boolean(R.path([stream, 'isTTY'], process)));

// isRoot :: IO Bool
const isRoot = IO(() => R.is(Function, process.getuid) && R.equals(0, process.getuid()));

// defaultRunner :: IO ((String, [String], Object) -> ChildProcess)
const defaultRunner = IO(() => childProcess.spawn);

// ---------------------------------------------------------------------------
// saída

// putStrLn :: String -> IO ()
const putStrLn = (text) => IO(() => console.log(text));

// putErrLn :: String -> IO ()
const putErrLn = (text) => IO(() => console.error(text));

// exitWith :: Int -> IO ()
const exitWith = (code) => IO(() => Object.assign(process, { exitCode: code }));

// ---------------------------------------------------------------------------
// arquivos e processos síncronos

// readFile :: FilePath -> IO (Either Error String)
const readFile = (file) => IO(() => tryEither(() => fs.readFileSync(file, 'utf8')));

// readProcess :: String -> [String] -> IO (Either Error String)
const readProcess = R.curry((command, args) =>
  IO(() => tryEither(() => R.trim(childProcess.execFileSync(command, args, { encoding: 'utf8' }))))
);

// system :: String -> [String] -> IO Bool   (stdio: 'ignore' | 'inherit')
const system = R.curry((stdio, [command, ...args]) =>
  IO(() => R.propEq(0, 'status', childProcess.spawnSync(command, args, { stdio })))
);

// hasCommand :: String -> IO Bool
const hasCommand = (name) => system('ignore', ['sh', '-c', `command -v ${name}`]);

// ---------------------------------------------------------------------------
// combinadores de IO

// anyM :: [IO Bool] -> IO Bool   (curto-circuito: para no primeiro True)
const anyM = R.reduce((acc, io) => acc.chain((found) => (found ? IO.of(true) : io)), IO.of(false));

// allM :: [IO Bool] -> IO Bool   (curto-circuito: para no primeiro False)
const allM = R.reduce((acc, io) => acc.chain((ok) => (ok ? io : IO.of(false))), IO.of(true));

// findM :: (a -> IO Bool) -> [a] -> IO (Either null a)
const findM = R.curry((predM, list) =>
  R.reduce(
    (acc, item) =>
      acc.chain((found) =>
        found.fold(
          () => predM(item).map((ok) => (ok ? Right(item) : Left(null))),
          () => IO.of(found)
        )
      ),
    IO.of(Left(null)),
    list
  )
);

// ---------------------------------------------------------------------------
// WSL

// isWSL :: IO Bool
const isWSL = platform.chain((p) =>
  R.equals('linux', p)
    ? anyM([
        getEnv('WSL_DISTRO_NAME').map(Boolean),
        getEnv('WSL_INTEROP').map(Boolean),
        readFile('/proc/version').map((e) => e.fold(R.F, R.test(/microsoft/i))),
      ])
    : IO.of(false)
);

// windowsPathOf :: FilePath -> IO (Either Error FilePath)   (via wslpath)
const windowsPathOf = (file) => readProcess('wslpath', ['-w', file]);

// ---------------------------------------------------------------------------
// tocar um player: Task

const once = R.invoker(2, 'once');

/**
 * spawnPlayer :: Runner -> Int -> Candidate -> Task Error ()
 *
 * Roda um player; resolve se ele terminar com 0. Player travado é morto
 * pelo timeout. É aqui que callbacks do Node viram Task.
 */
const spawnPlayer = R.curry((runner, timeoutMs, { command, args }) =>
  Task((reject, resolve) => {
    const settle = R.once((k, value) => k(value));
    tryEither(() => runner(command, args, { stdio: 'ignore' })).fold(R.partial(settle, [reject]), (child) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              tryEither(() => child.kill('SIGTERM'));
              settle(reject, timedOut(command, timeoutMs));
            }, timeoutMs)
          : null;
      // done :: (a -> ()) -> a -> ()
      const done = (k) => R.pipe(R.tap(() => clearTimeout(timer)), R.partial(settle, [k]));
      once('error', done(reject), child);
      once(
        'close',
        (code, signal) => (R.equals(0, code) ? done(resolve)(undefined) : done(reject)(exitedWith(command, code, signal))),
        child
      );
    });
  })
);

module.exports = {
  getEnv,
  platform,
  isTTY,
  isRoot,
  defaultRunner,
  putStrLn,
  putErrLn,
  exitWith,
  system,
  hasCommand,
  allM,
  findM,
  isWSL,
  windowsPathOf,
  spawnPlayer,
};
