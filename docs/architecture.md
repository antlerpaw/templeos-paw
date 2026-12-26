# TempleOS-paw architecture

This document describes the full version of TempleOS-paw: a TempleOS-inspired
system that runs in the browser, with a PawLang interpreter, a Snake game
compiled to WebAssembly, the large `big/` codebase, and CI that builds and
tests all of it.

Honesty note first, because it shapes everything below: TempleOS-paw is not
TempleOS. It is not a bootable kernel, it does not run HolyC, and it does not
talk to real hardware. It is a small operating-system-shaped world hosted by
the browser: a framebuffer, a shell, a programming language, and games. The
roadmap at the end marks clearly which bigger ideas are future work and do
not exist yet.

## Layers

```text
+---------------------------------------------------------------+
| Browser                                                       |
|                                                               |
|  play/index.html        page, canvas, keyboard, boot glue     |
|  play/templeos.mjs      framebuffer, shell, app host          |
|        |                    |                    |            |
|        v                    v                    v            |
|  src/pawlang/        wasm/loader.mjs       big/ (swarm code)  |
|  PawLang             Snake WASM host       built to dist/     |
|  interpreter               |                                  |
|        |                   v                                  |
|  pawlang/*.paw       wasm/snake.wasm                          |
|  PawLang programs    (from wasm/snake.c)                      |
+---------------------------------------------------------------+
```

From bottom to top:

1. **Host layer - the browser.** Canvas or DOM rendering, keyboard events,
   timers, and the JavaScript engine. Everything above this layer is
   portable in principle and browser-hosted in practice.
2. **Framebuffer and shell - `play/`.** `play/index.html` is the entry page.
   `play/templeos.mjs` owns the virtual screen (a 640x480 framebuffer with a
   fixed palette), text output, keyboard input, the command shell, and the
   app lifecycle: start an app, feed it ticks and keys, draw what it
   produces, stop it cleanly. It also hosts the bridges to the other layers
   (`loadWasmSnake`, `loadPawLang`), including a JavaScript fallback Snake
   so the shell still works if the WASM module fails to load. The shell is
   the only layer allowed to touch the DOM directly.
3. **PawLang interpreter - `src/pawlang/`.** A tree-walking interpreter for
   the PawLang language, written in JavaScript and hosted inside the shell.
   Programs live as source files in `pawlang/*.paw` and run through the
   interpreter; they never touch the DOM or the browser APIs directly, only
   the host bindings the shell hands them.
4. **Snake WASM - `wasm/`.** The Snake game core is C (`wasm/snake.c`),
   compiled ahead of time to `wasm/snake.wasm` with clang and lld.
   `wasm/loader.mjs` instantiates the module in the browser or in Node and
   translates between the shell and the module. The game logic itself -
   movement, growth, collisions, food, score, game over - lives in the WASM
   module, not in JavaScript.
5. **The `big/` swarm codebase.** The bulk of the repository by line count
   (119392 LOC at the time of writing, counted by `big/count_loc.py`). It is
   built into `dist/` by `big/build.mjs` and covered by `big/tests/`. Think
   of it as the userland and content layer that grew around the core system:
   many small modules rather than one monolith.
6. **CI - `.github/workflows/`.** `osaka-ci.yml` verifies every layer on
   push to `main`, on pull requests, and on manual dispatch. `pages.yml`
   publishes the site and is a separate concern.

## How PawLang is implemented in TempleOS-paw

PawLang is implemented as an interpreter inside the system, in the same
spirit as TempleOS shipping its own language (HolyC) as part of the OS. The
difference is the host: HolyC compiles to native code on bare metal, while
PawLang currently interprets on top of the JavaScript engine in the browser.

The pipeline in `src/pawlang/` is the classic three stages:

```text
pawlang/*.paw source
      |
      v
  lexer        source text -> tokens (names, numbers, strings, operators)
      |
      v
  parser       tokens -> abstract syntax tree (AST)
      |
      v
  interpreter  walks the AST, keeps environments/scopes,
               evaluates expressions, runs statements
      |
      v
  host bindings  the only bridge to the shell:
                 print/text output, framebuffer drawing,
                 keyboard input, timing, and similar services
```

Design rules that follow from this shape:

- **Programs are data until run.** A `.paw` file is plain source. The shell
  loads it, hands the text to the interpreter, and the interpreter owns
  parsing and execution. Syntax errors are reported by the interpreter, not
  by the shell.
- **The host binding surface is the API.** Whatever a PawLang program can do
  to the outside world, it does through bindings the shell explicitly
  provides. Adding a capability to PawLang means adding a binding and a
  test, not giving programs raw browser access. The interpreter code in
  `src/pawlang/` is the source of truth for the exact binding names.
- **The interpreter is testable without a browser.** Because it is plain
  JavaScript with no DOM dependency, `tests/pawlang.test.mjs` runs it under
  Node's built-in test runner (`node --test`). The same code path serves the
  shell in the browser and the tests in CI.
- **Interpreted, not compiled - for now.** A tree-walking interpreter is the
  right first step: small, debuggable, and honest about performance. A
  PawLang-to-WASM compiler is roadmap material, listed below as future work.

## How Snake WASM talks through linear memory

Snake is the opposite execution model from PawLang: compiled ahead of time,
running in the WebAssembly sandbox, with no direct access to JavaScript
objects. The only shared channel between the host (`wasm/loader.mjs`, driven
by the shell) and the module (`wasm/snake.wasm`) is:

- **Exported functions** the host calls to drive the game. The current
  export surface, defined in `wasm/snake.c` and listed in `wasm/build.sh`,
  is: `init(seed)`, `step()`, `set_dir(dir)`, `set_paused(p)`,
  `toggle_pause()`, the getters `get_score()`, `get_length()`,
  `get_width()`, `get_height()`, `is_game_over()`, `is_paused()`,
  `get_tick()`, `get_state_ptr()`, and the test-only debug exports
  `debug_set_apple`, `debug_set_sata`, and `debug_set_tick`. Directions are
  small integers; `wasm/loader.mjs` exposes them as `DIR`
  (`UP`/`RIGHT`/`DOWN`/`LEFT`) plus a `STATUS` table for `step()` results.
- **Linear memory**: one flat byte array owned by the module, exported as
  `memory`, which the host reads through typed-array views. The game state
  lives in a state buffer inside that memory: an 80-byte header starting
  with the magic value `0x4b414e53` (`"SNAK"`), followed by the snake cells
  packed one per 32-bit word as `x | (y << 16)`. `get_state_ptr()` returns
  the buffer address; the header carries board size, score, length, tick,
  pause and game-over flags, the apple cell, and the sata andagi bonus
  cell. `loader.mjs` parses this into a plain object via its `state()`
  method, so the shell never touches raw offsets.

The state protocol works like this:

```text
Shell / loader.mjs                     wasm/snake.wasm
------------------                     ---------------
instantiate module  -----------------> module created, memory allocated
call init           -----------------> board, snake, food, score reset
keyboard event      -----------------> direction input recorded
per tick: call step -----------------> snake moves, collisions checked,
                                       food/score/game-over updated
read state buffer   <----------------- state written into linear memory
  from memory                          (snake cells, food cell, score,
                                       alive/game-over flag, board size)
draw framebuffer
from the state
```

Rules of the protocol:

- **The module owns the truth.** Game state lives in WASM linear memory.
  The loader reads a snapshot after each step and renders from it; it does
  not keep a second, competing copy of the snake in JavaScript.
- **The host owns presentation and input.** Rendering (framebuffer cells,
  colours, text), keyboard handling, and tick timing are shell concerns.
  The module knows nothing about canvases, DOM, or key codes beyond the
  direction values the loader passes in.
- **Memory views must be refreshed.** If the module ever grows its memory,
  previously created typed-array views over the old buffer become detached.
  The loader therefore creates views when it reads state rather than caching
  one view forever. (Snake's state is tiny and fixed-size, so growth is not
  expected in practice; the rule keeps the loader correct anyway.)
- **The exact state layout lives in code.** `wasm/snake.c` defines the
  header fields and cell packing, `wasm/loader.mjs` parses them, and
  `tests/snake-wasm.test.mjs` pins the behaviour: it instantiates the real
  built module in Node, drives it, and asserts on the state read back from
  linear memory. If this document and the code ever disagree, the tests are
  right.
- **No imports at all.** The build in `wasm/build.sh` is freestanding:
  `clang --target=wasm32 -nostdlib -fno-builtin -O2` with
  `-Wl,--no-entry -Wl,--export-memory` and one `--export` flag per function
  above, linked by `wasm-ld` from lld. No libc, no host imports; the loader
  instantiates with an empty import object. That keeps the sandbox surface
  minimal: the module can compute and remember, and nothing else.

The committed `wasm/snake.wasm` means the game runs without a local C
toolchain. Rebuilding it is only needed after changing `wasm/snake.c`, and
CI always rebuilds it from source before testing, so a stale binary cannot
hide a broken C change.

## Data flow, end to end

A PawLang program printing text:

```text
user runs a .paw program in the shell
  -> shell loads pawlang/<name>.paw source
  -> src/pawlang/ lexer + parser produce an AST
  -> interpreter executes, calling the print host binding
  -> shell writes characters into the framebuffer
  -> framebuffer is presented to the canvas
```

A Snake frame:

```text
keyboard / timer in play/index.html + play/templeos.mjs
  -> shell passes direction + tick through wasm/loader.mjs
  -> wasm/snake.wasm updates state in linear memory
  -> loader reads the state snapshot
  -> shell draws board, snake, food, and score to the framebuffer
  -> framebuffer is presented to the canvas
```

A CI run:

```text
push to main / pull request / manual dispatch
  -> count LOC (big/count_loc.py)
  -> install clang + lld, build wasm/snake.wasm (wasm/build.sh)
  -> syntax-check big/ play/ src/ wasm/ tests/ (*.js and *.mjs)
  -> root tests, then PawLang + Snake WASM tests explicitly
  -> big/tests/ suite
  -> build dist/ (big/build.mjs)
  -> upload artifact: dist/ + wasm/snake.wasm + wasm/loader.mjs
```

## Directory map

| Path | What it is |
| --- | --- |
| `play/index.html` | Entry page: canvas, boot glue, keyboard capture. |
| `play/templeos.mjs` | Framebuffer, text output, shell, app host. |
| `src/pawlang/` | PawLang lexer, parser, and interpreter (JavaScript). |
| `pawlang/*.paw` | PawLang programs shipped with the system. |
| `wasm/snake.c` | Snake game core in C, freestanding, no libc. |
| `wasm/build.sh` | Builds `wasm/snake.wasm` with clang and `wasm-ld`. |
| `wasm/snake.wasm` | Committed build of Snake, so it runs without clang. |
| `wasm/loader.mjs` | Host side: instantiate, drive, read linear memory. |
| `big/` | The large swarm codebase (119392 LOC at time of writing). |
| `big/count_loc.py` | Line counter used locally and in CI. |
| `big/build.mjs` | Builds the deployable site into `dist/`. |
| `big/tests/` | Test suite for the `big/` codebase. |
| `tests/*.test.mjs` | Root tests, including `pawlang.test.mjs` and `snake-wasm.test.mjs`. |
| `docs/` | This document and other project documentation. |
| `.github/workflows/osaka-ci.yml` | Build and test pipeline for all layers. |
| `.github/workflows/pages.yml` | Publishes the site; separate from CI. |
| `dist/` | Build output. Generated, not edited by hand. |

## Testing strategy

- **Node's built-in runner everywhere.** `node --test` runs the root suite,
  the PawLang suite, the Snake WASM suite, and `big/tests/`. No test
  framework dependency to install or keep alive.
- **Real artifacts, not mocks, at the seams.** The Snake test loads the
  actual `.wasm` binary that CI just built. The PawLang test runs the actual
  interpreter over actual PawLang source. The seams between languages are
  exactly where bugs like to hide, so those are the seams under test.
- **Syntax check as a cheap gate.** `node --check` over every `.js` and
  `.mjs` file in `big/`, `play/`, `src/`, `wasm/`, and `tests/` catches
  parse errors in files that no test happens to import.
- **LOC count as a tripwire.** `big/count_loc.py` runs in CI so the size of
  the swarm codebase is always visible in the log, and accidental deletions
  or runaway generation show up as a number change.

## Roadmap

Future work, honestly labelled. None of the following exists yet:

- **PawLang-to-WASM compiler.** Compile PawLang programs to WebAssembly
  instead of interpreting them, reusing the Snake loader pattern. This is
  the natural next step for the language and the biggest single item here.
- **More PawLang host bindings.** Sound, files, and richer graphics for
  `.paw` programs, each added with tests.
- **More WASM apps.** Snake proves the pattern; other small C or Rust cores
  could follow the same loader and linear-memory protocol.
- **A bootable image / ISO.** A real kernel that boots on hardware or in an
  emulator would be a different project wearing the same name. It is a
  dream on the horizon, not a plan with a date.
- **Persistence.** Saving shell state, PawLang files, and high scores across
  sessions (for example via `localStorage` or IndexedDB) is not implemented
  as a system service yet.
- **Networking.** No sockets, no multiplayer, no sync. The system is a
  single-user, single-tab world for now.

What is deliberately not on the roadmap: pretending to be TempleOS, HolyC
compatibility, or hardware drivers. TempleOS-paw is its own small thing,
inspired by a bigger one, and it is cuter for being honest about that.
