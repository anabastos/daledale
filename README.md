# DaleDale Command Line Sound

<p align="center">
  <img src="https://raw.githubusercontent.com/anabastos/daledale/master/daledale.jpg" alt="dale dale dale dale" height="300" />
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/daledale"><img src="https://img.shields.io/npm/v/daledale.svg" alt="npm version" /></a>
  <a href="https://github.com/anabastos/daledale/actions"><img src="https://img.shields.io/badge/node-%3E%3D18-brightgreen" alt="node" /></a>
</p>

> Dale dale dale dale PQP!

CLI minúscula que toca o áudio do "dale dale" — e nada mais. **Uma dependência só: [Ramda](https://ramdajs.com)** — desnecessária, e está aí porque eu quero (desde [bd3163e](https://github.com/anabastos/daledale/commit/bd3163e), 2019).

## Instalando

```bash
npx daledale              # sem instalar nada
npm install -g daledale   # ou global
```

## Rodando

```bash
daledale
# VAMO DALE!
```

Flags:

```bash
daledale --list      # quais players serão tentados nesta máquina
daledale --silent    # não toca (CI)
daledale --version
daledale --help
```

Como biblioteca:

```js
const daledale = require('daledale');

await daledale();                  // toca e resolve quando termina
await daledale({ silent: true });  // só resolve, sem tocar
```

ESM também funciona:

```js
import daledale from 'daledale';
await daledale();
```

## Compatibilidade

Cada plataforma tem vários caminhos: o primeiro player que existir e conseguir tocar ganha.
Se um falhar, o próximo é tentado — e player travado é morto por timeout (120s), pra nunca travar o terminal.

- **Linux** — `paplay` → `pw-play` → `ffplay` → `mpv` → `cvlc` → `mplayer` → `mpg123` → `gst-play-1.0` → `aplay`
- **WSL** — os players do Linux e, se nenhum existir, o próprio Windows via `powershell.exe` (zero instalação)
- **macOS** — `afplay` (sempre presente)
- **Windows** — PowerShell + WPF `MediaPlayer` (funciona sem o Windows Media Player) → `pwsh` → `wscript` + VBS/COM → `cmd /c start` (player padrão)
- **Outros** (FreeBSD, OpenBSD…) — `ffplay` → `mpv` → `afplay`

Nenhum player no Linux? O daledale instala o `mpg123` sozinho (apt, dnf, yum, pacman, zypper, apk, xbps, eopkg ou brew) e já toca em seguida — no máximo o `sudo` pede sua senha.

### Variáveis

| Variável | Efeito |
| --- | --- |
| `DALEDALE_SILENT=1` | não toca, sai com código 0 (CI) |
| `DALEDALE_PLAYER="cvlc"` | força um player próprio (`DALEDALE_PLAYER="mpv --no-video"`) |

## API

- `daledale(options?)` → `Promise<void>`
  - `platform` — força a plataforma (default: `process.platform`)
  - `runner` — troca o `spawn` (testes)
  - `silent` — não toca nada
  - `timeout` — ms por tentativa (default: 120000, `0` desliga)
- `daledale.commandsFor(platform, base?, { windowsPath? })` — lista os players candidatos
- `daledale.version` — versão do pacote

## Testando

```bash
npm test   # node --test (18 casos: plataformas, fallback, timeout, CLI)
```

## See also

- [Oloquinho](https://github.com/oloquinho/oloquinho)
- [xFiles](https://github.com/BrOrlandi/xfiles/)
- [Faustão Errou](https://github.com/BrOrlandi/faustao-errou/)
- [Omaewa](https://github.com/BrOrlandi/omaewa/)

## License

MIT
