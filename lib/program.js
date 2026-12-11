'use strict';

/**
 * module Daledale.Program
 *
 * Compõe o núcleo puro com os efeitos. Tudo aqui devolve IO ou Task:
 * continua sendo só descrição. Quem solta no mundo é o Main (index.js).
 */

const R = require('ramda');
const { IO, Task, Left, match } = require('./types');
const Core = require('./core');
const Fx = require('./effects');

// ---------------------------------------------------------------------------
// config e candidatos

// readConfig :: Options -> IO Config
const readConfig = (options) =>
  Fx.platform.chain((platform) =>
    Fx.defaultRunner.chain((runner) =>
      Fx.getEnv('DALEDALE_SILENT').map((silentEnv) => Core.makeConfig(platform, runner, silentEnv, options))
    )
  );

// windowsPathIfWSL :: Platform -> IO (Either _ FilePath)
const windowsPathIfWSL = (platform) =>
  (R.equals('linux', platform) ? Fx.isWSL : IO.of(false)).chain(
    Core.bool(() => IO.of(Left(null)), () => Fx.windowsPathOf(Core.withExt(Core.SOUND, 'mp3')))
  );

// candidatesFor :: Config -> IO [Candidate]   (DALEDALE_PLAYER ganha de tudo)
const candidatesFor = ({ platform }) =>
  Fx.getEnv('DALEDALE_PLAYER').chain((override) =>
    R.isEmpty(R.trim(override))
      ? windowsPathIfWSL(platform).map(Core.pickCandidates(platform, override))
      : IO.of(Core.pickCandidates(platform, override, Left(null)))
  );

// ---------------------------------------------------------------------------
// tocar

/**
 * firstThatPlays :: (Candidate -> Task Error ()) -> [Candidate] -> Task [Error] ()
 *
 * O primeiro que tocar ganha; os erros se acumulam numa lista imutável:
 *   Task.rejected [] `orElse` c1 `orElse` c2 `orElse` ...
 */
const firstThatPlays = (run) =>
  R.reduce((acc, next) => acc.orElse((errors) => run(next).mapRej(R.append(R.__, errors))), Task.rejected([]));

// playCandidates :: Config -> [Candidate] -> Task Error ()
const playCandidates = R.curry((config, candidates) =>
  R.isEmpty(candidates)
    ? Task.rejected(Core.unsupported(config.platform))
    : firstThatPlays(Fx.spawnPlayer(config.runner, config.timeout))(candidates)
        .mapRej(Core.classify)
        .map(R.always(undefined))
);

/**
 * program :: Options -> IO (Task Error ())
 *
 * Rodar o IO fixa env e plataforma (agora); forkar a Task toca (depois).
 */
const program = (options) =>
  readConfig(options).chain((config) =>
    config.silent ? IO.of(Task.of(undefined)) : candidatesFor(config).map(playCandidates(config))
  );

// playTask :: Options -> Task Error ()
const playTask = R.pipe(program, Task.fromIO, Task.join);

// ---------------------------------------------------------------------------
// instalar um player quando não há nenhum

// installPlan :: IO (Either null [[String]])
const installPlan = Fx.findM(R.pipe(R.head, Fx.hasCommand), Core.INSTALLERS).chain((found) =>
  found.fold(
    () => IO.of(Left(null)),
    (installer) => Fx.isRoot.chain((root) => Fx.hasCommand('sudo').map(Core.planFor(installer, root)))
  )
);

// runSteps :: [[String]] -> IO Bool   (para no primeiro passo que falhar)
const runSteps = R.pipe(R.map(Fx.system('inherit')), Fx.allM);

// installAndRetry :: () -> Task Error ()
const installAndRetry = () =>
  Task.fromIO(installPlan.chain((plan) => Fx.isTTY('stdin').map((tty) => [plan, tty]))).chain(([plan, tty]) =>
    plan.fold(
      () => Task.rejected(Core.noPlayerHere(Core.hintOf(plan))),
      (steps) =>
        Core.canRunPlan(tty, steps)
          ? Task.fromIO(Fx.putErrLn(Core.installing(Core.hintOf(plan))).chain(() => runSteps(steps))).chain(
              Core.bool(() => Task.rejected(Core.installFailed(Core.hintOf(plan))), () => playTask({}))
            )
          : Task.rejected(Core.noPlayerHere(Core.hintOf(plan)))
    )
  );

// ---------------------------------------------------------------------------
// CLI

// cheer :: Task Error ()   ("VAMO DALE!" colorido só em terminal, respeitando NO_COLOR)
const cheer = Task.fromIO(
  Fx.isTTY('stdout')
    .chain((tty) => Fx.getEnv('NO_COLOR').map((noColor) => tty && R.isEmpty(noColor)))
    .map(Core.colorIf(R.__, 'VAMO DALE!'))
    .chain(Fx.putStrLn)
);

// interpret :: String -> Command -> Task Error ()
const interpret = (version) =>
  match({
    Help: () => Task.fromIO(Fx.putStrLn(Core.help(version))),
    Version: () => Task.fromIO(Fx.putStrLn(version)),
    List: () => Task.fromIO(Fx.putStrLn(Core.listing)),
    Play: ({ silent }) =>
      // só passa `silent` quando a flag veio; senão deixa o env decidir
      playTask(silent ? { silent: true } : {})
        .orElse(R.ifElse(Core.isNoPlayer, installAndRetry, Task.rejected))
        .chain(R.always(cheer)),
  });

// main :: String -> [String] -> Task Error ()
const main = R.curry((version, argv) => R.pipe(Core.parseArgs, Core.toCommand, interpret(version))(argv));

// reportError :: Error -> IO ()
const reportError = (error) => Fx.putErrLn(error.message).chain(() => Fx.exitWith(1));

module.exports = { program, playTask, main, reportError };
