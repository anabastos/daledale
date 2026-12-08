# DaleDale Command Line Sound

<p align="center">
  <img src="https://raw.githubusercontent.com/anabastos/daledale/master/daledale.jpg" alt="dale dale dale dale" height="300" />
</p>

> Dale dale dale dale PQP!

CLI minúscula que toca o áudio do "dale dale" — e nada mais. **Zero dependências.**

## Instalando

```bash
# global
npm install -g daledale

# ou sem instalar
npx daledale
```

## Rodando

```bash
daledale
# VAMO DALE!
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

- **Linux** — `paplay` → `pw-play` → `ffplay` → `mpv` (o primeiro que existir)
- **macOS** — `afplay`
- **Windows** — `wscript` + Windows Media Player (`forWindows.vbs`)

Se nenhum player existir no Linux:

```bash
sudo apt install pulseaudio-utils   # paplay
# ou
sudo apt install ffmpeg             # ffplay
```

`DALEDALE_SILENT=1` desliga o áudio (útil em CI) mantendo o exit code 0.

## API

- `daledale(options?)` → `Promise<void>`
  - `platform` — força a plataforma (default: `process.platform`)
  - `runner` — troca o `spawn` (testes)
  - `silent` — não toca nada
- `daledale.commandsFor(platform, base?)` — lista os players candidatos

## Testando

```bash
npm test   # node --test
```

## See also

- [Oloquinho](https://github.com/oloquinho/oloquinho)
- [xFiles](https://github.com/BrOrlandi/xfiles/)
- [Faustão Errou](https://github.com/BrOrlandi/faustao-errou/)
- [Omaewa](https://github.com/BrOrlandi/omaewa/)

## License

MIT
