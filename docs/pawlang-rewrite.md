# TempleOS-paw in PawLang: the rewrite map

This is the migration map for moving TempleOS-paw itself into PawLang.
The shell, the boot screen, the oracle, DolDoc, the Snake front end and
the desktop stop being JavaScript programs that happen to host PawLang,
and become PawLang programs that happen to run on a small JavaScript
host. That is the whole point, and it is also the whole scope.

Honesty note first, because it shapes everything below:

- **No new TempleOS features.** This rewrite moves existing behaviour
  from `play/templeos.mjs` into `pawlang/templeos/*.paw`. If a command,
  overlay or sentence was not there before, it does not belong in this
  change. The command list stays: `help`, `clear`, `colors`, `echo`,
  `oracle`, `godword`, `holyc`, `ver`, `dir`, `snake`, `doldoc`,
  `run <code>`, `paw`, `sleep`, `sata`, `exit` / `quit`, plus the
  `paw>` shell prompt, the `paw~>` PawLang REPL prompt, history with
  the up and down arrows, Ctrl+L for clear, and Esc to leave a mode.
- **No PawLang-to-WASM compiler here.** Compiling PawLang to
  WebAssembly is cwel's piece. This document only marks the interface
  that compiler should accept (see the last section). Nothing in this
  rewrite designs, starts or half-builds that compiler.
- **Snake stays WebAssembly.** `wasm/snake.c`, `wasm/snake.wasm` and
  `wasm/loader.mjs` are untouched. `pawlang/templeos/snake.paw` is a
  parallel PawLang implementation of the same game with the same
  numbers (32x24 board, apple +10, sata andagi +50, same xorshift32
  food sequence for the same seed), so the temple can run Snake
  either way and the two can be tested against each other. Which
  engine the shell starts is a host decision; the WASM module and
  its linear-memory protocol do not change.
- **The interpreter stays JavaScript.** PawLang cannot interpret
  itself yet, and pretending otherwise would be a lie with extra steps.
  See "What stays JavaScript, and why" below.

The companion document, [pawlang-host-api.md](pawlang-host-api.md), is
the contract between the `.paw` programs and the host. If the code and
that contract ever disagree, one of them is wrong and both should be
fixed in the same change, with a test.

## Layout after the rewrite

```text
pawlang/templeos/
  main.paw       entry point: boot, then hand over to the shell
  boot.paw       boot lines and the "press any key" skip
  shell.paw      paw> prompt, command dispatch, paw~> REPL mode,
                 terminal and overlay drawing (create_shell)
  screen.paw     palette, resolve_color, text and frame helpers
  oracle.paw     the 18 sentences, date seed, counter
  doldoc.paw     DolDoc pages and paging
  snake.paw      Snake logic and drawing, numbers matching snake.c
  desktop.paw    the desktop from play/desktop.html: icons, windows,
                 taskbar, start menu, Terminal / Files / Notepad /
                 Paint / Clock / About
src/pawlang/
  lexer.mjs        \
  parser.mjs        |  the interpreter, extended with modules
  interpreter.mjs   |  (import / export, host.loadModule, callValue)
  stdlib.mjs       /
  index.mjs        public JS API
play/
  pawlang.html       the page: canvas, mobile layout, touch controls
  pawlang-host.mjs   the browser host: canvas, keys, audio, storage,
                     module pre-fetching, paw_eval REPL
  (reference only, in the full repository, not in this tree:
   templeos.mjs, index.html and desktop.html are the old
   all-JavaScript shell and pages, kept as the specification)
tests/
  pawlang-rewrite-host.test.mjs     host contract, fake host
  pawlang-rewrite-modules.test.mjs  import / export, loadModule, callValue
  pawlang-rewrite-parity.test.mjs   oracle, shell, DolDoc, Snake parity
docs/
  pawlang-rewrite.md     this map
  pawlang-host-api.md    the host contract
(reference only, in the full repository, not in this tree:
 wasm/snake.c, wasm/snake.wasm and wasm/loader.mjs, untouched)
```

File names under `pawlang/templeos/` are the contract the host loads
by name (`templeos/main`, `templeos/oracle`, and so on). Renaming a
module is a breaking change for the host loader and for the future
compiler, so do it deliberately or not at all.

## What moved, file by file

The old code is one big file, `play/templeos.mjs` (1326 lines). The
table below maps each part of it to its new home. Line ranges refer
to the pre-rewrite file.

| Old JavaScript (`play/templeos.mjs`) | New PawLang | Notes |
| --- | --- | --- |
| Boot lines and boot sequence (`BOOT_LINES`, the boot timer, "any key skips boot", roughly lines 710-724 and 1174-1188) | `pawlang/templeos/boot.paw` | Same lines, same colours, same skip behaviour. The host only supplies `on_tick` and `on_key`; the pacing decision is PawLang's. |
| Shell core (`parseCommand`, `createShellCore`, command switch, history, `paw>` / `paw~>` prompts, roughly lines 537-691) | `pawlang/templeos/shell.paw` | Every command keeps its old text and colour. `run <code>` and the `paw` REPL go through `paw_eval` (see the host contract). Unknown commands still beep at 220 Hz and suggest `help` or `sata`. |
| Help text (`HELP_LINES`, lines 464-482) | `pawlang/templeos/shell.paw` | Data, not code, but it now lives with the shell that prints it. |
| Oracle (`ORACLE`, the 18 sentences, `godWordPick`, `seedToday`, `createGodWord`, lines 145-235) | `pawlang/templeos/oracle.paw` | The 18 sentences must stay byte-identical and in the same order. Seed is still the Europe/Warsaw date plus a per-boot counter, picked with xorshift32. The parity test compares `oracle.paw` against a frozen copy of the list (and against the old module when it is present in the checkout); that is the guard rail here. |
| DolDoc (`DOLDOC_PAGES`, page drawing and paging, lines 484-535, 1044-1050, 1210-1217) | `pawlang/templeos/doldoc.paw` | Same four pages. `draw_page` itself draws no cloud in the header (the old `drawDoldoc` cloud is not in `doldoc.paw`); `main.paw` adds a cloud and a sata stamp around it in its own DolDoc mode. Space or tap for the next page, left arrow for the previous page, `q` or Esc to leave. |
| Snake front end (`startSnake`, `tickSnake`, `drawSnake`, direction keys, swipe, game over text, lines 845-899, 1106-1160, 1218-1226) | `pawlang/templeos/snake.paw` plus the shell's input mapping | `create_snake(seed)` in PawLang mirrors `wasm/snake.c` rule for rule: queued turns (depth 4, one per tick), no 180-degree reversal, tail-chasing legality, sata bonus every 120 ticks with a 60 tick life, full board is a win. Drawing cells, food, score and pause text is PawLang `gfx` work. The WASM core remains available unchanged; see the honesty note above. |
| Snake JS fallback (`FallbackSnake`, `normalizeSnakeState`, `loadWasmSnake`, lines 236-423) | not carried over | The PawLang page runs `snake.paw`; it does not need a second JavaScript engine or a WASM loader to play Snake. The WASM core itself stays untouched in the full repository (see the honesty note), and the old fallback stays with the old shell there. |
| Desktop overlays (`drawColors`, `drawSleep`, `drawSata`, `drawCanvasOverlay`, the overlay switch, lines 1022-1105, 1162-1168) and the separate desktop page (`play/desktop.html` with its shell, apps, palette and VFS modules) | `pawlang/templeos/desktop.paw` for the desktop; shell overlays (`colors`, `sleep`, `sata`, canvas) belong with `shell.paw` / `boot.paw` drawing helpers | `desktop.paw` exports `create_desktop()` and reproduces the desktop as it was: icons, windows, taskbar, start menu and the six apps (Terminal, Files, Notepad, Paint, Clock, About). Its Terminal keeps the desktop's own commands, including `PLAY <mml>`: `desktop.paw` parses the MML itself (the `parseMml` notation from `src/browser/audio.mjs`) and queues every note on the host `beep(freq, ms)`, fired from `tick()` like `shell.paw`'s scheduled beeps, so no richer host audio hook was needed; Snake, DolDoc and Oracle are linked as modules but deliberately not added as desktop apps, because that would be a new feature. The shell's `colors` / `sleep` / `sata` overlays keep their old behaviour. No new apps, no new overlays. |
| Terminal rendering (line wrapping, scrollback capped at 400 lines, prompt drawing, lines 692-708 and 940-1021) | `pawlang/templeos/shell.paw` for wrapping and scrollback policy, host for glyphs | PawLang decides what the terminal shows; the host only knows how to put text on the canvas (`gfx.text`, `term.print`). |
| PawLang bridge (`loadPawLang`, `formatPawResult`, lines 424-463) | `play/pawlang-host.mjs` | Loading the interpreter, pre-fetching every `.paw` source and then serving `host.loadModule(name)` synchronously from that registry (source string in, never an exports object), dispatching `on_key` / `on_tick` handlers from `host.handlers{key: [], tick: []}` and the temple object's `start` / `tick` / `key` / `submit` / `pointer` / `draw` / `mode` entry points through `callValue`, and supplying `paw_eval` to PawLang through `host.globals` are host work. `paw_eval(code)` returns `{value, output, error}` and never throws, so the shell's `run` and `paw` commands work as written; see the host API document. |
| Framebuffer and palette (`WIDTH`, `HEIGHT`, `PALETTE`, `PALETTE_NAMES`, `resolveColor`, `Framebuffer`, lines 17-144) | `pawlang/templeos/screen.paw` for palette data, `resolve_color` and drawing helpers; the pixel buffer and canvas blit stay in `play/pawlang-host.mjs` | PawLang owns what the colours mean and how text, frames, clouds and the sata stamp are composed, through `gfx` calls and colour numbers 0-15. The host owns the actual pixels. The palette values are part of the contract and are listed in the host API document. |
| Input, audio, timers, DOM (`bootTempleOS` glue, key and pointer handlers, `beep` via WebAudio, lines 725-939 and 1169-1326) | stays JavaScript, in `play/pawlang-host.mjs` and `play/pawlang.html` | Browsers only speak DOM. The host translates events into `on_key` / `on_tick` calls and key names; PawLang decides what they mean. |

Two older PawLang files deserve a mention so nobody is confused:
`pawlang/boot.paw`, `pawlang/oracle.paw`, `pawlang/snake.paw` and
`pawlang/doldoc.paw` in the repository root of `pawlang/` were early
spec-flavoured PawLang programs. The rewrite supersedes them with the
real, running modules under `pawlang/templeos/`. They should either be
removed or clearly marked as historical once the new modules reach
parity; keeping two "oracle.paw" files with different jobs is how
future readers get lost in the temple.

## What stays JavaScript, and why

| Stays JavaScript | Why |
| --- | --- |
| `src/pawlang/lexer.mjs`, `parser.mjs`, `interpreter.mjs`, `stdlib.mjs`, `index.mjs` | The interpreter is the thing that runs PawLang. It gains real modules in this rewrite (`import` / `export`, `host.loadModule`, `callValue`), but it cannot be rewritten in the language it interprets until PawLang can compile or interpret itself. That is future work, and it belongs with the compiler piece, not here. |
| `play/pawlang-host.mjs` | The browser host: canvas and framebuffer blit, keyboard and touch translation, WebAudio beeps, `localStorage` behind `storage`, pre-fetching `.paw` module sources for synchronous `host.loadModule`, and the `paw_eval` REPL behind `host.globals`. All of this is browser API surface that PawLang programs must never touch directly. |
| `play/pawlang.html` | The page itself: canvas element, mobile-first layout, landscape-friendly scaling, on-screen controls for phones. Markup and CSS are not PawLang's job. |
| `wasm/loader.mjs` (and `wasm/snake.c` / `snake.wasm`) | The Snake core is compiled C. The loader reads linear memory. Neither changes in this rewrite. |
| `tests/*.test.mjs` | Tests run under Node with a fake host and drive the interpreter, the host contract, the module system and the oracle / shell / Snake parity checks. Test harness code stays JavaScript; the programs under test are PawLang. |
| `play/templeos.mjs`, `play/index.html`, `play/desktop.html` | The old shell stays in the full repository as the reference implementation until the PawLang version passes the parity checklist below. Deleting it early would delete the specification. |

The rule of thumb: if it talks to the browser, the network, the file
system or the WASM sandbox, it is host JavaScript. If it decides what
the temple says, draws or does next, it is PawLang.

## Audit: how much is JavaScript, how much is PawLang

Measured on the integrated rewrite tree (line counts are `wc -l`
over the files listed; docs are not counted as code):

| Piece | Lines | Language |
| --- | ---: | --- |
| `pawlang/templeos/desktop.paw` | 2156 | PawLang |
| `pawlang/templeos/main.paw` | 790 | PawLang |
| `pawlang/templeos/shell.paw` | 658 | PawLang |
| `pawlang/templeos/snake.paw` | 458 | PawLang |
| `pawlang/templeos/screen.paw` | 226 | PawLang |
| `pawlang/templeos/oracle.paw` | 130 | PawLang |
| `pawlang/templeos/boot.paw` | 120 | PawLang |
| `pawlang/templeos/doldoc.paw` | 95 | PawLang |
| **PawLang subtotal** | **4633** | |
| `src/pawlang/interpreter.mjs` | 889 | JavaScript |
| `src/pawlang/parser.mjs` | 664 | JavaScript |
| `src/pawlang/stdlib.mjs` | 589 | JavaScript |
| `src/pawlang/lexer.mjs` | 168 | JavaScript |
| `src/pawlang/index.mjs` | 12 | JavaScript |
| **Interpreter subtotal** | **2322** | JavaScript |
| `play/pawlang-host.mjs` | 867 | JavaScript (browser host) |
| `play/pawlang.html` | 223 | HTML / CSS page |
| `tests/pawlang-rewrite-parity.test.mjs` | 442 | JavaScript test harness |
| `tests/pawlang-rewrite-host.test.mjs` | 292 | JavaScript test harness |
| `tests/pawlang-rewrite-modules.test.mjs` | 228 | JavaScript test harness |
| **Tests subtotal** | **962** | JavaScript |

So, of the 9007 lines of code in this tree, 4633 (about 51
percent) are PawLang. Counting only what runs the temple (the
PawLang modules, the interpreter and the browser host, without
the page and the tests), it is 4633 PawLang lines against 3189
JavaScript lines, about 59 percent PawLang. The desktop alone is
2156 of the PawLang lines; without it the temple core (boot,
shell, oracle, DolDoc, Snake, screen, main) is 2477 lines.

For scale, the pre-rewrite baseline was `play/templeos.mjs` at
1326 lines of JavaScript for the shell, boot, oracle, DolDoc,
Snake front end and DOM glue, plus a separate desktop page. The
PawLang version is longer, mostly because the desktop, the
screen helpers and `main.paw`'s mode machine are explicit modules
now instead of page-local script. What legitimately remains
JavaScript is the interpreter (2322 lines), the browser host
(867 lines: canvas, input, audio, storage, module fetching, the
`paw_eval` REPL) and the tests. Anyone claiming "TempleOS-paw is
now 100 percent PawLang" is selling something; the honest claim
is "the operating system shaped part is PawLang, the browser
shaped part is JavaScript, the interpreter is JavaScript, and
Snake also stays WebAssembly".

## Running it

The PawLang version needs an HTTP server, because the host fetches
`.paw` module sources and `snake.wasm`. Opening the page over
`file://` will not work; the fetch calls will fail and the temple
will say so.

```sh
# from the repository root
python3 -m http.server 8000
# then open:
#   http://localhost:8000/play/pawlang.html
```

Any static server works (`npx serve .` and friends). On a phone, open
the same URL on your local network and turn the phone sideways; the
page is built for landscape play, with touch controls for Snake and
tap-to-continue for boot and DolDoc. A keyboard still works everywhere
a keyboard exists: type `help` at the `paw>` prompt, `oracle` for a
sentence, `snake` for the game, `paw` for the PawLang REPL, `sata`
because of course.

The old page keeps working during the transition:

```text
http://localhost:8000/play/index.html
```

## Testing

Automated tests use Node's built-in runner, no dependencies:

```sh
node --test tests/pawlang-rewrite-host.test.mjs
node --test tests/pawlang-rewrite-modules.test.mjs
node --test tests/pawlang-rewrite-parity.test.mjs
```

What they cover, against the PawLang modules themselves:

- **Host contract** (`pawlang-rewrite-host.test.mjs`, fake host):
  `gfx.text(x, y, str, color)` argument order, `gfx.width` /
  `gfx.height` as the numbers 640 and 480, `keys.pressed(name)` /
  `keys.last()`, `timer.now()` from the host clock and
  `timer.sleep_ms` never blocking, string `storage`
  get / set / remove round-trips (host-backed and in-memory),
  `on_key` / `on_tick` appending to `host.handlers{key, tick}` and
  dispatch through `callValue`, missing hooks as quiet no-ops, and
  `main.paw` boot to shell through `create_templeos()` with
  `start` / `key` / `submit` / `draw` / `mode()`, including
  `paw_eval` supplied through `host.globals`.
- **Modules** (`pawlang-rewrite-modules.test.mjs`): named imports
  of `export fn` / `export const` / `export let`, namespace and
  bare imports, aliases and export lists, `host.loadModule(name)`
  returning a source string, caching (one body run, diamond
  imports share the module), live bindings, missing module and
  missing export errors naming the module, circular imports not
  hanging, `callValue` for PawLang, native and JS functions, and
  every `templeos/*.paw` loading by name with its contract exports.
- **Parity** (`pawlang-rewrite-parity.test.mjs`): the 18 oracle
  sentences byte for byte and in order, godword determinism
  against the old picks, `seed_today()` as the Europe/Warsaw date
  in CET and CEST, the four DolDoc pages, the boot lines, shell
  commands (`help`, `echo`, `ver`, `oracle`, `godword`, `dir`,
  `holyc`, `sata`, `clear`, the `paw` REPL, unknown commands),
  shell / Snake / DolDoc drawing through `gfx`, and the Snake
  rules (32x24, queued turns, no reversal, wall and self
  collision, apple +10, sata +50 every 120 ticks with a 60 tick
  life, pause).

Manual parity checklist in the browser, old page beside new page:

1. Boot lines appear in order; any key or tap skips to the prompt.
2. `help`, `ver`, `dir`, `echo`, `holyc`, unknown command: same text,
   same colours, same beeps. (`dir` now lists `.paw` modules; see
   the missing list below.)
3. `oracle` and `godword` alternate through seeded sentences; the
   same date seed gives the same first sentence on both pages.
4. `colors` shows 16 swatches; `doldoc` pages forward and back and
   exits with `q`; `sleep` wakes on a key; `sata` shows the andagi.
5. `snake`: arrows, WASD, swipe and buttons steer; reversing is
   refused; eating grows the snake and raises the score; the sata
   bonus appears and expires; wall and self collision end the game;
   Esc leaves; Enter restarts after game over.
6. `run print("miau")` prints; `paw` enters the REPL, variables
   survive between lines, `exit` returns to `paw>`; a PawLang error
   shows its line number and does not kill the shell.
7. On a phone in landscape, everything above is reachable by touch
   and the canvas is not stretched or blurry.

## What is still missing for a full rewrite

An honest list. None of these block the rewrite above, and none of
them should be smuggled into it as "small extras":

- **The interpreter is still JavaScript.** `src/pawlang/` (lexer,
  parser, interpreter, stdlib) runs PawLang; PawLang does not
  interpret or compile itself yet. Until it does, "full rewrite"
  means the system programs, not the language implementation.
- **No PawLang-to-WASM compiler.** Compiling PawLang to
  WebAssembly is cwel's piece; see the interface section below.
  Nothing here starts it.
- **Snake stays WebAssembly.** `wasm/snake.c`, `wasm/snake.wasm`
  and `wasm/loader.mjs` in the full repository are untouched, and
  their linear-memory protocol does not change. `snake.paw` is a
  parallel PawLang implementation with the same numbers, tested
  against the same rules; which engine a given page starts is a
  host decision, and retiring either one is a separate, tested
  decision, not a rewrite side effect.
- **Desktop `PLAY <mml>` plays the whole tune.** `desktop.paw`
  carries the MML parser (`T`/`O`/`L`, notes with `#`/`+`/`-`,
  lengths, dots, `R`/`P` rests, `>`/`<` octave shifts; the
  no-argument default is the original `T140 O5 L8 C E G > C`) and
  schedules each note through the existing host `beep(freq, ms)`
  from a queue drained by `tick()`, with the original 0.92 note
  articulation and `playing N notes (Xs)` reply. Degenerate
  `T0`/`L0`/zero lengths are ignored instead of producing the
  original's infinite beats. Covered by
  `tests/pawlang-rewrite-desktop-play.test.mjs`.
- **DolDoc has no cloud in its header.** `doldoc.paw`'s
  `draw_page` draws the blue header bar and title only; the cloud
  from the old `drawDoldoc` is not in that module. `main.paw`
  draws a cloud and a sata stamp around the page in its own
  DolDoc mode, but a caller using `draw_page` alone (as
  `shell.paw` does) gets the plain header.
- **Shell `dir` lists `.paw` modules.** It shows a fixed list of
  five `pawlang/templeos/*.paw` paths (boot, shell, oracle,
  doldoc, snake), with the same prefix filtering and not-found
  message as before. It is not a file system, it does not list
  `main.paw`, `screen.paw` or `desktop.paw`, and `storage`
  (string key-value persistence) is not one either.
- **Handlers cannot be unregistered.** `on_key` / `on_tick` only
  append to `host.handlers{key: [], tick: []}`. Modes coordinate
  through shared state and the temple object's own entry points;
  a real unregister (or mode-scoped handlers) is future work.
- **The framebuffer and glyphs live in the host.** PawLang owns
  the palette data, `resolve_color` and drawing composition
  through `gfx`; it does not own pixels. A PawLang-owned
  framebuffer would need fast bulk memory access that the
  language does not have yet.
- **No classes, exceptions or arrow functions in PawLang.** The
  rewrite is written in the PawLang that exists: functions,
  closures, arrays, objects, `match`, ranges. Language growth is
  its own conversation.
- **Timing is host-paced.** `on_tick` is driven by the browser's
  animation frame. PawLang programs must not busy-wait;
  `timer.sleep_ms` and `wait.ms` never block, by design.
  `timer.now()` itself is fixed: epoch milliseconds on every
  host, which is what the oracle date seed relies on.
- **The old shell still exists** in the full repository as the
  reference implementation. It should be retired only after the
  parity checklist passes in the browser; until then it is the
  specification the parity tests compare against.
- **`big/` is out of scope.** The large swarm codebase is not part
  of this rewrite and is not converted to PawLang here.

## For cwel: the PawLang-to-WASM interface

Compiling PawLang to WebAssembly is cwel's piece. This section only
fixes what that compiler should accept and produce, so the rewrite
and the compiler meet cleanly. It does not design the compiler.

Input the compiler should accept:

- A set of PawLang modules: the entry module plus everything it
  reaches through imports (`import { x } from "templeos/oracle"`,
  namespace `import * as oracle from "templeos/oracle"` and
  `import "templeos/oracle" as oracle`, bare
  `import "templeos/oracle"`, and `export let` / `export const` /
  `export fn` on the other side), using the same module names the
  host loader uses (`templeos/main`, `templeos/oracle`, ...).
  Module identity is the name string; there is no file path magic.
  On the host side that is `host.loadModule(name)` returning the
  module source string synchronously (the host pre-fetches), or
  `null` for a missing module.
- The host API from [pawlang-host-api.md](pawlang-host-api.md) as the
  only imports: `print`, `beep`, `paw_eval` returning
  `{value, output, error}` without throwing (or an explicit
  "not available when compiled" error in that same shape),
  `gfx.*` with `gfx.text(x, y, str, color)` and numeric
  `gfx.width` / `gfx.height`, `term.*`, `keys.pressed` /
  `keys.last`, `timer.now()` in epoch milliseconds, string-only
  `storage.*`, and handler registration through `on_key` /
  `on_tick` appending to `host.handlers`. A compiled program must not need DOM, canvas
  or `localStorage` access of its own; the host provides those behind
  the same contract.
- The same value model as the interpreter: numbers (doubles, with
  int32 bitwise behaviour), strings, booleans, `none`, arrays,
  objects and first-class functions with closures. If the compiler
  supports only a subset at first, the subset should be written down
  in its own document, not discovered by crashing.

Output and runtime expectations:

- A WebAssembly module the existing host can instantiate next to the
  Snake module, with host functions supplied as imports and the
  program's exported entry point and registered handlers callable
  from JavaScript, mirroring `callValue` in the interpreter.
- Errors that carry the PawLang source line, matching `PawError`
  behaviour, so the shell can print the same messages either way.
- Deterministic behaviour for the oracle: same seed, same sentence,
  interpreted or compiled. The parity tests are the judge.

What the compiler does not need to touch: `wasm/snake.c` and the
Snake module keep their existing linear-memory protocol. PawLang
programs, interpreted or compiled, talk to Snake through the host
bridge, never through raw memory.

That is the whole interface. The inside of the compiler is cwel's
cloud to dream in. (｡･ω･｡)

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI ☁️
