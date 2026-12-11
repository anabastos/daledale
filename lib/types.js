'use strict';

/**
 * module Daledale.Types
 *
 * Os tipos algébricos do daledale. Todos são fantasy-land-ish: têm `map` e
 * `chain`, então `R.map` e `R.chain` do Ramda despacham pra eles.
 *
 *   data Either e a = Left e | Right a
 *   newtype IO a     = IO (() -> a)
 *   newtype Task e a = Task ((e -> ()) -> (a -> ()) -> ())
 *   data Command     = Help | Version | List | Play Bool
 */

const R = require('ramda');

// ---------------------------------------------------------------------------
// Either

// Right :: a -> Either e a
const Right = (x) => ({
  map: (f) => Right(f(x)),
  chain: (f) => f(x),
  fold: (_, onRight) => onRight(x),
  isRight: true,
});

// Left :: e -> Either e a
const Left = (x) => ({
  map: () => Left(x),
  chain: () => Left(x),
  fold: (onLeft) => onLeft(x),
  isRight: false,
});

// fromNullable :: a? -> Either null a
const fromNullable = R.ifElse(R.isNil, Left, Right);

// tryEither :: (() -> a) -> Either Error a
const tryEither = (f) => R.tryCatch(R.pipe(f, Right), Left)();

// either :: (e -> c) -> (a -> c) -> Either e a -> c
const either = R.curry((onLeft, onRight, e) => e.fold(onLeft, onRight));

// ---------------------------------------------------------------------------
// IO: efeito síncrono preguiçoso. Nada roda até `.run()`.

// IO :: (() -> a) -> IO a
const IO = (run) => ({
  run,
  map: (f) => IO(R.pipe(run, f)),
  chain: (f) => IO(() => f(run()).run()),
});

// IO.of :: a -> IO a   (pure / return)
IO.of = (x) => IO(R.always(x));

// ---------------------------------------------------------------------------
// Task: efeito assíncrono preguiçoso. Nada roda até `.fork(rej, res)`.

// Task :: ((e -> ()) -> (a -> ()) -> ()) -> Task e a
const Task = (fork) => ({
  fork,
  map: (f) => Task((rej, res) => fork(rej, R.pipe(f, res))),
  mapRej: (f) => Task((rej, res) => fork(R.pipe(f, rej), res)),
  chain: (f) => Task((rej, res) => fork(rej, (x) => f(x).fork(rej, res))),
  orElse: (f) => Task((rej, res) => fork((e) => f(e).fork(rej, res), res)),
});

// Task.of :: a -> Task e a
Task.of = (x) => Task((_, res) => res(x));

// Task.rejected :: e -> Task e a
Task.rejected = (e) => Task((rej) => rej(e));

// Task.fromIO :: IO a -> Task Error a   (liftIO)
Task.fromIO = (io) => Task((rej, res) => tryEither(io.run).fold(rej, res));

// Task.join :: Task e (Task e a) -> Task e a
Task.join = (task) => task.chain(R.identity);

// Task.toPromise :: Task e a -> Promise a   (só na borda!)
Task.toPromise = (task) => new Promise((res, rej) => task.fork(rej, res));

// ---------------------------------------------------------------------------
// Command: o que a CLI foi mandada fazer.

const Command = {
  Help: { tag: 'Help' },
  Version: { tag: 'Version' },
  List: { tag: 'List' },
  // Play :: Bool -> Command
  Play: (silent) => ({ tag: 'Play', silent }),
};

// match :: { [Tag]: (Command -> b) } -> Command -> b   (pattern matching)
const match = R.curry((cases, value) => R.prop(value.tag, cases)(value));

module.exports = { Right, Left, fromNullable, tryEither, either, IO, Task, Command, match };
