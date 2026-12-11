'use strict';

/**
 * module Daledale.Core
 *
 * O núcleo puro: nenhuma função aqui toca no mundo. Decidir quais players
 * tentar, montar scripts, classificar erros, ler argv e pintar texto são só
 * transformações de dados.
 *
 *   type Candidate = { command :: String, args :: [String] }
 *   type Files     = { ogg, mp3, wav :: FilePath, windowsPath :: Either null FilePath }
 *   type Flags     = { help, version, list, silent :: Bool }
 */

const R = require('ramda');
const path = require('node:path');
const { Left, Right, fromNullable, Command } = require('./types');

// ---------------------------------------------------------------------------
// combinadores

// suffix :: String -> String -> String
const suffix = R.flip(R.concat);

// quoted :: String -> String
const quoted = R.pipe(R.concat("'"), suffix("'"));

// psQuote :: String -> String   (apóstrofo dobrado, seguro no PowerShell)
const psQuote = R.replace(/'/g, "''");

// joinSpace, joinNothing :: [String] -> String
const joinSpace = R.join(' ');
const joinNothing = R.join('');

// bool :: (() -> a) -> (() -> a) -> Bool -> a   (o `bool` do Data.Bool)
const bool = R.curry((onFalse, onTrue, flag) => (flag ? onTrue() : onFalse()));

// candidate :: String -> [String] -> Candidate
const candidate = R.curryN(2, R.unapply(R.zipObj(['command', 'args'])));

// withExt :: FilePath -> String -> FilePath
const withExt = R.curryN(2, R.unapply(R.join('.')));

// fail :: String -> Error   (construir não é efeito; lançar seria)
const fail = R.constructN(1, Error);

// codedError :: String -> String -> Error
const codedError = R.curry((code, message) => Object.assign(fail(message), { code }));

// player :: String -> [String] -> FilePath -> Candidate
const player = R.curry((command, flags) => R.pipe(R.of(Array), R.concat(flags), candidate(command)));

// ---------------------------------------------------------------------------
// constantes

const ROOT = path.join(__dirname, '..');
const SOUND = path.join(ROOT, 'daledale');
const VBS = path.join(ROOT, 'forWindows.vbs');
const TIMEOUT_MS = R.multiply(120, 1000);
const EXTS = ['ogg', 'mp3', 'wav'];
const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-Command'];
const WSL_POWERSHELLS = ['powershell.exe', '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'];

// psArgs :: String -> [String]
const psArgs = R.pipe(R.of(Array), R.concat(PS_FLAGS));

// ---------------------------------------------------------------------------
// scripts do Windows

const WPF_HEAD = [
  'Add-Type -AssemblyName PresentationCore;',
  '$m = New-Object System.Windows.Media.MediaPlayer;',
];
const WPF_TAIL = [
  '$m.Play();',
  // espera o metadado carregar antes de perguntar a duração
  '$deadline = (Get-Date).AddSeconds(5);',
  'while (-not $m.NaturalDuration.HasTimeSpan -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 100 }',
  'if ($m.NaturalDuration.HasTimeSpan -and $m.NaturalDuration.TimeSpan.TotalSeconds -gt 0) {',
  '  Start-Sleep -Milliseconds ([int]$m.NaturalDuration.TimeSpan.TotalMilliseconds)',
  '} else { Start-Sleep -Seconds 33 }',
  '$m.Close();',
];

// wpfScript :: String -> String   (toca via WPF, sem depender do Windows Media Player)
const wpfScript = R.pipe(
  R.concat('$m.Open([uri]'),
  suffix(');'),
  R.of(Array),
  R.concat(WPF_HEAD),
  R.concat(R.__, WPF_TAIL),
  joinSpace
);

// playFileScript :: FilePath -> String
const playFileScript = R.pipe(psQuote, quoted, wpfScript);

// powershellFor :: String -> FilePath -> Candidate
const powershellFor = (command) => R.pipe(playFileScript, psArgs, candidate(command));

// No WSL: copia o mp3 pro %TEMP% do Windows e toca de lá
// (o WPF nem sempre abre caminho \\wsl.localhost).
const WSL_COPY = [
  "$dst = Join-Path $env:TEMP 'daledale.mp3';",
  'Copy-Item -LiteralPath $src -Destination $dst -Force;',
  wpfScript('$dst'),
];

// wslScript :: FilePath -> String
const wslScript = R.pipe(psQuote, R.concat("$src = '"), suffix("';"), R.prepend(R.__, WSL_COPY), joinSpace);

// wslCandidates :: FilePath -> [Candidate]
const wslCandidates = R.pipe(wslScript, psArgs, R.flip(candidate), R.map(R.__, WSL_POWERSHELLS));

// ---------------------------------------------------------------------------
// candidatos por plataforma

const ffplay = player('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet']);
const mpv = player('mpv', ['--no-video', '--really-quiet']);
const afplay = player('afplay', []);

// on :: Ext -> (FilePath -> b) -> Files -> b
const on = R.curry((ext, f) => R.pipe(R.prop(ext), f));
const onOgg = on('ogg');
const onMp3 = on('mp3');
const onWav = on('wav');

// PLATFORMS :: { [Platform]: Files -> [Candidate] }
const PLATFORMS = {
  darwin: R.juxt([onMp3(afplay)]),

  win32: onMp3(
    R.juxt([
      // WPF/MediaPlayer: Windows 8+ mesmo sem Windows Media Player instalado
      powershellFor('powershell'),
      powershellFor('pwsh'),
      // WMP via COM (instalações antigas, onde o WMP existe)
      R.pipe(R.of(Array), R.prepend(VBS), candidate('wscript')),
      // último recurso: entrega pro player padrão do sistema
      player('cmd', ['/c', 'start', '""']),
    ])
  ),

  linux: R.converge(R.concat, [
    R.juxt([
      onOgg(player('paplay', [])),
      onOgg(player('pw-play', [])),
      onOgg(ffplay),
      onOgg(mpv),
      onOgg(player('cvlc', ['--play-and-exit', '--intf', 'dummy'])),
      onOgg(player('mplayer', ['-really-quiet'])),
      onMp3(player('mpg123', ['-q'])),
      onOgg(player('gst-play-1.0', ['--quiet'])),
      // alsa-utils vem em quase todo Linux com som, mesmo sem PulseAudio
      onWav(player('aplay', ['-q'])),
    ]),
    // WSL: se há caminho Windows do mp3, o PowerShell vira fallback
    R.pipe(R.prop('windowsPath'), (e) => e.fold(R.always([]), wslCandidates)),
  ]),

  // FreeBSD, OpenBSD...: o que existir serve
  other: R.juxt([onOgg(ffplay), onOgg(mpv), onMp3(afplay)]),
};

// filesFor :: FilePath -> { windowsPath :: FilePath? } -> Files
const filesFor = (base, env) =>
  R.pipe(R.map(withExt(base)), R.zipObj(EXTS), R.assoc('windowsPath', fromNullable(R.prop('windowsPath', env))))(EXTS);

/**
 * commandsFor :: Platform -> FilePath -> { windowsPath :: FilePath? } -> [Candidate]
 *
 * Os players candidatos, na ordem em que serão tentados.
 */
const commandsFor = (platform = process.platform, base = SOUND, env = {}) =>
  R.propOr(PLATFORMS.other, platform, PLATFORMS)(filesFor(base, R.defaultTo({}, env)));

// overrideCandidate :: String -> Candidate   (DALEDALE_PLAYER="cmd --flags")
const overrideCandidate = R.pipe(
  R.split(/\s+/),
  R.converge(candidate, [R.head, R.pipe(R.tail, R.append(withExt(SOUND, 'ogg')))])
);

// pickCandidates :: Platform -> String -> Either null FilePath -> [Candidate]
const pickCandidates = R.curry((platform, override, windowsPath) =>
  R.isEmpty(R.trim(override))
    ? commandsFor(platform, SOUND, { windowsPath: windowsPath.fold(R.always(undefined), R.identity) })
    : [overrideCandidate(R.trim(override))]
);

// ---------------------------------------------------------------------------
// erros

// isEnoent :: Error -> Bool
const isEnoent = R.propEq('ENOENT', 'code');

// classify :: [Error] -> Error
const classify = R.ifElse(
  R.all(isEnoent),
  () => codedError('DALEDALE_NO_PLAYER', 'daledale: nenhum player de áudio instalado'),
  // ENOENT só diz "não instalado"; mostra o que de fato falhou
  R.pipe(
    R.reject(isEnoent),
    R.pluck('message'),
    R.join('; '),
    R.concat('daledale: nenhum player conseguiu tocar o áudio ('),
    suffix(')'),
    fail
  )
);

// isNoPlayer :: Error -> Bool
const isNoPlayer = R.propEq('DALEDALE_NO_PLAYER', 'code');

// unsupported :: Platform -> Error
const unsupported = (platform) => fail(`daledale: plataforma não suportada (${platform})`);

// timedOut :: String -> Int -> Error
const timedOut = R.curry((command, ms) => fail(`${command} passou de ${ms}ms`));

// exitedWith :: String -> Int -> String? -> Error
const exitedWith = R.curry((command, code, signal) => fail(`${command} terminou com ${R.defaultTo(code, signal)}`));

// ---------------------------------------------------------------------------
// config

// makeConfig :: Platform -> (a -> b) -> String -> Options -> Config
const makeConfig = R.curry((platform, runner, silentEnv, options) =>
  R.mergeRight(
    { platform, runner, silent: R.equals('1', silentEnv), timeout: TIMEOUT_MS },
    R.reject(R.isNil, R.defaultTo({}, options))
  )
);

// ---------------------------------------------------------------------------
// instalação (a parte pura do plano)

/**
 * Gerenciadores de pacote e os passos pra instalar o mpg123.
 * Atualiza o índice antes: WSL e containers novos vêm com ele vazio.
 *
 * INSTALLERS :: [(String, [[String]])]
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

// sudoize :: [[String]] -> [[String]]
const sudoize = R.map(R.prepend('sudo'));

// planFor :: (String, [[String]]) -> Bool -> Bool -> Either null [[String]]
//            (gerenciador achado, é root?, tem sudo?)
const planFor = R.curry(([manager, steps], root, hasSudo) =>
  R.cond([
    [() => R.equals('brew', manager) || root, () => Right(steps)],
    [() => hasSudo, () => Right(sudoize(steps))],
    [R.T, () => Left(null)],
  ])()
);

// hintOf :: Either null [[String]] -> String
const hintOf = (plan) => plan.fold(R.always('sudo apt install mpg123'), R.pipe(R.map(joinSpace), R.join(' && ')));

// canRunPlan :: Bool -> [[String]] -> Bool   (sudo precisa de terminal pra pedir senha)
const canRunPlan = R.curry((tty, steps) => tty || !R.equals('sudo', R.path([0, 0], steps)));

// noPlayerHere :: String -> Error
const noPlayerHere = (hint) =>
  fail(
    joinNothing([
      'daledale: não achei nenhum player de áudio nesta máquina.\n',
      `Instale um (ex.: ${hint}) ou aponte um com DALEDALE_PLAYER="..."`,
    ])
  );

// installing :: String -> String
const installing = (hint) => `daledale: nenhum player de áudio aqui, instalando o mpg123 (${hint})...`;

// installFailed :: String -> Error
const installFailed = (hint) => fail(`daledale: a instalação falhou. Tente na mão: ${hint}`);

// ---------------------------------------------------------------------------
// CLI

const FLAGS = {
  help: ['--help', '-h'],
  version: ['--version', '-v'],
  list: ['--list', '-l'],
  silent: ['--silent', '-s'],
};

// parseArgs :: [String] -> Flags
const parseArgs = R.pipe(R.drop(2), R.flip(R.includes), R.any, R.map(R.__, FLAGS));

// toCommand :: Flags -> Command
const toCommand = R.cond([
  [R.prop('help'), R.always(Command.Help)],
  [R.prop('version'), R.always(Command.Version)],
  [R.prop('list'), R.always(Command.List)],
  [R.T, R.pipe(R.prop('silent'), Command.Play)],
]);

// help :: String -> String
const help = (version) =>
  R.trim(`
daledale v${version} — toca o "dale dale dale dale PQP"

Uso:
  daledale            toca o áudio
  daledale --silent   não toca (útil em CI)
  daledale --list     lista os players que serão tentados
  daledale --version  mostra a versão
  daledale --help     isso aqui

Variáveis:
  DALEDALE_SILENT=1         desliga o áudio
  DALEDALE_PLAYER="cvlc"    força um player próprio
`);

// listing :: String
const listing = R.pipe(
  R.map((platform) =>
    joinSpace([platform.padEnd(7), R.pipe(R.unary(commandsFor), R.pluck('command'), R.join(' → '))(platform)])
  ),
  R.join('\n')
)(['linux', 'darwin', 'win32']);

// ---------------------------------------------------------------------------
// arco-íris

const COLORS = [31, 33, 32, 36, 34, 35, 91, 93, 92, 96, 94, 95];

// colorize :: Int -> Char -> String
const colorize = R.curry((code, ch) => joinNothing(['\x1b[1;', code, 'm', ch]));

// paint :: Int -> Char -> (Int, String)   (espaço não gasta cor)
const paint = (i, ch) =>
  R.equals(' ', ch) ? [i, ch] : [R.inc(i), colorize(R.nth(R.modulo(i, R.length(COLORS)), COLORS), ch)];

// rainbow :: String -> String
const rainbow = R.pipe(R.split(''), R.mapAccum(paint, 0), R.last, joinNothing, suffix('\x1b[0m'));

// colorIf :: Bool -> String -> String
const colorIf = R.curry((wanted, text) => (wanted ? rainbow(text) : text));

module.exports = {
  SOUND,
  bool,
  withExt,
  commandsFor,
  pickCandidates,
  classify,
  isNoPlayer,
  unsupported,
  timedOut,
  exitedWith,
  makeConfig,
  INSTALLERS,
  planFor,
  hintOf,
  canRunPlan,
  noPlayerHere,
  installing,
  installFailed,
  parseArgs,
  toCommand,
  help,
  listing,
  rainbow,
  colorIf,
};
