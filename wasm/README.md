# Snake as WebAssembly (TempleOS-paw)

The Snake game logic as a freestanding WebAssembly module, written in C
with no libc and no imports. Any host — a browser page, Node, or the
TempleOS-paw shell embedding a wasm runtime — instantiates
`snake.wasm`, drives it through the exports below, and renders from the
state buffer in linear memory. Rendering, input timing and sound are
the host's job; the module is pure game logic, one `step()` per tick.

Board: **32 × 24** cells, `(0,0)` top-left, x right, y down. The snake
starts at length 4 in the centre heading right.

## Build

Requires clang with the `wasm32` target plus `wasm-ld` (verified on
the build machine: Ubuntu clang 23.1.8, `wasm32` in
`clang --print-targets`, probe module compiled and ran). No WAT
fallback was needed.

```sh
./build.sh
# equivalent to:
clang --target=wasm32 -nostdlib -fno-builtin -O2 -Wall -Wextra \
  -Wl,--no-entry -Wl,--export-memory \
  -Wl,--export=init -Wl,--export=step -Wl,--export=set_dir \
  -Wl,--export=set_paused -Wl,--export=toggle_pause \
  -Wl,--export=get_score -Wl,--export=get_length \
  -Wl,--export=get_state_ptr -Wl,--export=get_width \
  -Wl,--export=get_height -Wl,--export=is_game_over \
  -Wl,--export=is_paused -Wl,--export=get_tick \
  -Wl,--export=debug_set_apple -Wl,--export=debug_set_sata \
  -Wl,--export=debug_set_tick \
  -o snake.wasm snake.c
```

Tests (from the repository root):

```sh
node --test tests/snake-wasm.test.mjs
```

## Rules

- **Apple**: +10 points, snake grows by 1, a new apple spawns on a
  random empty cell (xorshift32 RNG, seeded by `init(seed)`; seed 0 is
  remapped to a fixed nonzero constant).
- **Sata andagi bonus**: +50 points, snake grows by 2. One appears
  every 120 ticks if none is on the board, and vanishes after 60 ticks
  if uneaten.
- **Collisions**: hitting a wall or the snake's own body ends the
  game; the snake does not move on the fatal tick. Moving into the
  tail cell that is about to vacate is legal. Filling the whole board
  is a win (`won` flag, also `game_over`).
- **No reversing**: `set_dir` refuses the opposite of the current (or
  last queued) heading. Turns are queued (depth 4, one applied per
  tick), so two quick turns inside one tick cannot combine into a
  reversal.
- **Pause**: while paused, `step()` returns 2 and nothing moves.

## Exports

| Export | Signature | Meaning |
|---|---|---|
| `memory` | linear memory | contains the state buffer |
| `init` | `(seed: i32) -> ()` | reset the game; deterministic per seed |
| `step` | `() -> i32` | advance one tick; returns a status code |
| `set_dir` | `(dir: i32) -> ()` | queue a turn: 0 up, 1 right, 2 down, 3 left |
| `set_paused` | `(paused: i32) -> ()` | pause/resume |
| `toggle_pause` | `() -> i32` | flip pause, returns the new state |
| `get_score` | `() -> i32` | current score |
| `get_length` | `() -> i32` | snake length in cells |
| `get_state_ptr` | `() -> i32` | byte offset of the state buffer in `memory` |
| `get_width` / `get_height` | `() -> i32` | board size (32 / 24) |
| `is_game_over` | `() -> i32` | 0/1 |
| `is_paused` | `() -> i32` | 0/1 |
| `get_tick` | `() -> i32` | ticks since `init` |

`step()` status codes: `0` moved, `1` game over (sticky — further
calls change nothing), `2` paused, `3` ate an apple, `4` ate a sata
andagi.

Debug exports, for tests and hosts rather than gameplay (each returns
1 on success, 0 if refused as out of bounds / on the snake / on the
other food): `debug_set_apple(x, y)`, `debug_set_sata(x, y, ttl)`,
`debug_set_tick(tick)` (the last returns nothing).

## State buffer layout

`get_state_ptr()` points into the exported `memory`. All fields are
little-endian i32; the buffer is rewritten in place on every change,
so re-read it after each `step()` (and re-acquire your memory view if
memory ever grows — this module never grows it).

| Offset | Field | Notes |
|---:|---|---|
| 0 | magic | `0x4B414E53` (`"SNAK"` as little-endian bytes) |
| 4 | version | 1 |
| 8 | width | 32 |
| 12 | height | 24 |
| 16 | score | |
| 20 | length | valid cells after the header |
| 24 | dir | 0 up, 1 right, 2 down, 3 left |
| 28 | game_over | 0/1 |
| 32 | paused | 0/1 |
| 36 | tick | |
| 40 | apple_x | -1 if none (board full) |
| 44 | apple_y | |
| 48 | sata_x | -1 if no sata andagi on the board |
| 52 | sata_y | |
| 56 | sata_ttl | ticks left before it vanishes |
| 60 | apples_eaten | |
| 64 | won | 1 when the snake fills the board |
| 68 | growth_pending | segments still to grow |
| 72 | sata_eaten | |
| 76 | reserved | 0 |
| 80 | cells[length] | head first; each cell one i32 packed `x \| (y << 16)` |

Total size: 80 + 32·24·4 = 3152 bytes.

## Loader (`loader.mjs`)

Dependency-free ES module for browser and Node ≥ 18:

```js
import { loadSnake, DIR, STATUS } from "./loader.mjs";

const snake = await loadSnake("snake.wasm"); // URL, path, or bytes
snake.init(1234);
snake.setDir(DIR.UP);
const status = snake.step();
const s = snake.state();
// s: { width, height, score, length, dir, gameOver, paused, tick,
//      apple: {x,y}|null, sata: {x,y,ttl}|null, applesEaten,
//      sataEaten, won, growthPending, head: {x,y}, cells: [{x,y}...] }
snake.score(); snake.length(); snake.gameOver();
snake.setPaused(true); snake.togglePause();
```

`loadSnake` also accepts a `Uint8Array`/`ArrayBuffer`/`Buffer` of the
module bytes, a `URL`, or (in Node) a filesystem path. The raw
`exports`, `memory` and `instance` are exposed on the returned object
for hosts that want them.

## Files

- `snake.c` — the whole game, freestanding C (own `memcpy`/`memset`,
  xorshift32 RNG).
- `build.sh` — clang wasm32 build (above).
- `snake.wasm` — built module, no imports.
- `loader.mjs` — host loader + state parser.
- `../tests/snake-wasm.test.mjs` — `node:test` suite: init/determinism,
  movement, turning/no-reverse/queued turns, apple and sata scoring,
  periodic sata spawn and expiry, wall and self collision, pause,
  raw buffer layout, loader path loading, re-init.
