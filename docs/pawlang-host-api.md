# PawLang host API

This is the contract between PawLang programs and whoever runs them:
the browser host (`play/pawlang-host.mjs`), the Node test harness, and
later cwel's PawLang-to-WASM compiler, which should expose exactly
this surface as its imports. It is written for two readers: authors
of `.paw` programs (mostly `pawlang/templeos/*.paw`), and implementers
of a host.

Rules that apply to everything below:

- **The host owns the outside world.** Canvas, DOM, keyboard, touch,
  audio, timers, storage and the network belong to the host. A PawLang
  program reaches them only through the functions in this document.
- **Missing hooks are quiet.** If a host does not provide a hook (for
  example a headless test host with no audio), calling it is a no-op
  that returns `none`, never a crash. `print` output is still
  captured. This is what lets the same `.paw` file run in the browser
  and in `node --test`.
- **Colours are numbers 0-15.** See the palette table. Out-of-range
  colours wrap modulo 16, the way the old `resolveColor` did, so
  `gfx.clear(16)` clears to black instead of throwing.
- **Coordinates clip, never throw.** Drawing outside the 640x480
  screen is silently clipped. Coordinates are rounded to whole pixels.
- **Nothing blocks.** There is no sleep, no wait-for-key that stops
  the world. Programs react through `on_key` and `on_tick`, or check
  `keys.pressed(name)` / `keys.last()`. The interpreter's step limit still protects
  the host from infinite loops.
- **Values are PawLang values.** Numbers, strings, booleans, `none`,
  arrays, objects and functions. On the JavaScript side `none` is
  `null`; arrays and objects cross the boundary as plain JS arrays
  and objects.

If an implementation and this document disagree, one of them is
wrong. Fix both in the same change and add a test; do not quietly
drift. The temple is small, but it is load-bearing. (｡･ω･｡)

## Colours

The palette is the fixed 16-colour TempleOS / CGA palette. Index,
name and hex value are all part of the contract; the framebuffer
stores the index, the host blits the hex.

| Index | Name | Hex |
| ---: | --- | --- |
| 0 | black | `#000000` |
| 1 | blue | `#0000AA` |
| 2 | green | `#00AA00` |
| 3 | cyan | `#00AAAA` |
| 4 | red | `#AA0000` |
| 5 | magenta | `#AA00AA` |
| 6 | brown | `#AA5500` |
| 7 | lightgray | `#AAAAAA` |
| 8 | darkgray | `#555555` |
| 9 | brightblue | `#5555FF` |
| 10 | brightgreen | `#55FF55` |
| 11 | brightcyan | `#55FFFF` |
| 12 | brightred | `#FF5555` |
| 13 | brightmagenta | `#FF55FF` |
| 14 | yellow | `#FFFF55` |
| 15 | white | `#FFFFFF` |

Wherever a colour is accepted, a name string (`"yellow"`,
`"bright green"`, `"bright-green"`; case, spaces, underscores and
hyphens are ignored) or a palette hex string also works, matching the
old `resolveColor`. Numbers are the preferred form in temple code.

## Printing and sound

```paw
print(...)              // any values, joined with spaces, one line
beep(freq = 880, ms = 100)
```

`print` formats values the PawLang way (`none`, `true` / `false`,
`[1, 2]`, `{a: 1}`, `<fn name>`), appends the line to the captured
output, and hands it to the host, which shows it in the terminal.
`beep` asks the host for a short tone; a muted or headless host
ignores it. Named arguments work: `beep(freq = 330, ms = 180)`.

```paw
print("hello from the temple, ${1 + 2} clouds today")
beep(880, 60)
```

## Graphics: `gfx`

The virtual screen is 640x480, one palette index per pixel. `gfx` is
the only way PawLang code draws.

```paw
gfx.width               // 640; a plain number, not a function
gfx.height              // 480; a plain number, not a function
gfx.clear(color = 0)
gfx.pixel(x, y, color = 15)
gfx.rect(x, y, w, h, color = 15)        // filled rectangle
gfx.line(x1, y1, x2, y2, color = 15)
gfx.text(x, y, text, color = 15)        // host font, top-left origin
```

Notes:

- `gfx.text(x, y, str, color)` is the only argument order, in every
  temple module. There is no font size argument. `gfx.width` and
  `gfx.height` are read as values, never called.
- `gfx.text` uses the host's font. Temple code must not depend on
  exact glyph widths; centre by eye, the way the old shell did, and
  keep text inside the screen with margin to spare.
- Drawing marks the screen dirty. The host presents the framebuffer
  after the current handler or evaluation finishes; programs do not
  need a present call, and there is no vsync promise beyond
  `on_tick` pacing.
- Legacy stdlib drawing (`draw(...)`, `draw.paw_stamp(...)`,
  `clear(color)`, `present()`, `screen.mode(...)`) keeps working for
  older `.paw` programs and is routed to the same host. New temple
  code uses `gfx`.

```paw
gfx.clear(0)
gfx.rect(0, 0, gfx.width, 40, 1)
gfx.text(16, 12, "templeos-paw", 14)
gfx.line(0, 40, gfx.width, 40, 11)
for i in 0..15 {
  gfx.rect(16 + i * 36, 80, 28, 28, i)
}
```

## Terminal: `term`

The shell's scrolling text area. `term.print` is `print` with a
colour; plain `print` uses the terminal default (light gray, 7).

```paw
term.print(text, color = 7)
term.clear()
term.read_line(prompt = "")   // -> string; "" when the host has no input
```

`term.read_line` never blocks in the browser host: the shell collects
a line through its own input handling and evaluates commands itself.
It exists for headless and test hosts that can supply a line, and for
compatibility with older `.paw` programs. Temple shell code should
treat input as events (`on_key`), not as a blocking read.

```paw
term.print("paw> help is on the way", 11)
term.print("oracle: " + oracle.next(), 14)
```

## Keys: `keys` and `on_key`

Key names are strings, exactly as the browser host sends them.
Printable characters are themselves (`"a"`, `"q"`, `"7"`, `" "` for
space), and the special keys keep their browser names:

```text
"Enter"  "Escape"  "Backspace"  "Tab"
"ArrowUp"  "ArrowDown"  "ArrowLeft"  "ArrowRight"
```

The host translates on-screen buttons and swipes into the same names:
a swipe up in Snake arrives as `"ArrowUp"`, a tap on a direction
button as that arrow. PawLang code never sees pointer coordinates
for game input (the temple object may also receive a separate
`pointer(x, y, down)` call from the host; that is desktop input, not
keyboard input). Command and game code should compare lower-cased
where case does not matter, and must not assume `"enter"` or `"up"`
spellings; those are not what the host sends.

```paw
keys.pressed(name)  // -> true while the key is held, else false
keys.last()         // -> last key name pressed, or none
on_key(handler)     // append handler(key); returns the handler count
```

`keys` is also the legacy object-keys function: `keys(obj)` returns
an object's key names. The keyboard API rides on it as properties,
the same trick as `draw.paw_stamp`.

Handlers accumulate: every registered `on_key` handler runs for
every key, in registration order, and there is currently no
unregister call. Modes (shell, DolDoc, Snake, sleep) therefore
coordinate through shared state and the temple object's own
`key(key)` entry point, which the host calls before the handler
list, rather than by swapping each other's handlers. Register once,
at start-up, and check the current mode inside the handler. The
handler runs to completion; it must be quick and must not loop
forever.

```paw
let page = 0
on_key(fn(key) {
  if mode != "doldoc" { return }
  if key == " " or key == "Enter" { page += 1 }
  if key == "q" or key == "Escape" { mode = "shell" }
})
```


## Time: `timer` and `on_tick`

```paw
timer.now()        // -> epoch milliseconds (like Date.now())
timer.sleep_ms(ms) // -> 0 immediately; never blocks, by design
on_tick(handler)   // append handler(dt_ms); returns the handler count
```

`on_tick` is paced by the host (animation frame in the browser).
The handler receives one argument, `dt_ms`, the time since the
previous frame, capped by the host so a backgrounded tab does not
produce one giant step. Programs that need a fixed step, like
Snake's move interval, accumulate `dt_ms` themselves and step when
enough time has passed; that keeps game speed honest on 60 Hz and
120 Hz screens alike. As with `on_key`, handlers accumulate and
there is no unregister call, so register once and gate on mode.
The host also calls the temple object's `tick(dt_ms)` and
`draw(dt_ms)` entry points each frame, before the handler list.

```paw
let acc = 0
on_tick(fn(dt_ms) {
  if mode != "snake" { return }
  acc += dt_ms
  if acc >= 150 {
    acc = 0
    step_game()
  }
  draw_game()
})
```

`timer.now()` is epoch time on every host, browser included: the
browser host reports `Date.now()`, never a page-load clock. That
is a hard part of the contract, because `oracle.paw` derives the
Europe/Warsaw calendar date (and therefore the seeded sentence)
from `timer.now()`. Frame pacing is separate: `on_tick` receives
`dt_ms`, and no program should derive a date from frame time.
`wait.ms(ms)` exists for compatibility and always returns `false`
immediately; it never blocks.

## Storage: `storage`

Small persistent key-value storage, backed by `localStorage` in the
browser host under a `templeos-pawlang:` prefix, so the temple
cannot collide with other pages on the same origin. Values are
strings. That is the whole type system here: store numbers and
structured data as text and parse them back.

```paw
storage.get(key)          // -> string, or none when absent
storage.set(key, value)   // value is stored as a string; returns none
storage.remove(key)       // -> true when a key was removed
```

Strings only: the host stores the string it is given and returns
that same string. There is no serialisation layer and no
structured value round-trip; numbers and records are encoded as
text by the program, as in the example below. There is no
fallback parameter and no `storage.keys()`; check for `none`
yourself. A headless host keeps storage in an in-memory map
scoped to the interpreter, so tests get the same behaviour without
a browser. Programs must still work when storage is empty, because
private browsing and cleared storage are facts of life.

```paw
let best = num(storage.get("snake.best") or "0")
if score > best {
  storage.set("snake.best", str(score))
  term.print("new best: ${score} andagi", 14)
}
```

## Modules: `import`, `export`, `host.loadModule`

PawLang programs are split into modules. A module is one `.paw` file
with a name like `"templeos/oracle"`; the host maps names to sources
(fetched files in the browser, a registry object in tests). There is
no path arithmetic in PawLang code: no `../`, no extensions, just
names.

```paw
// pawlang/templeos/oracle.paw
export const SENTENCES = [
  "first sentence",
  "second sentence",
]

export fn godword_pick(seed_date, counter) {
  // xorshift32 over seed_date + counter, as in oracle.paw
  return SENTENCES[abs(seed_date + counter) % SENTENCES.len]
}
```

```paw
// pawlang/templeos/shell.paw
import { create_godword } from "templeos/oracle"

let oracle = create_godword()

term.print("oracle: " + oracle.next(), 14)
```

Semantics:

- `export fn name(...) { ... }`, `export let name = ...` and
  `export const name = ...` publish a binding. Everything not
  exported is private to the module.
- `import "name" as alias` binds the module's exports as an object
  under `alias`. Importing is not textual inclusion; the module body
  runs once, the first time it is loaded, and later imports get the
  same exports object.
- A module may import other modules. Exports are live bindings:
  importers see later assignments in the exporting module, export
  functions are hoisted, and a not-yet-initialised `export let`
  reads as `none`. That makes circular imports survivable instead
  of fatal, though temple code should still avoid cycles. Import
  depth is capped (100 by default) so a runaway graph errors
  instead of hanging.
- Named, namespace, default and re-export forms all work:
  `import { a, b as c } from "templeos/oracle"`,
  `import * as oracle from "templeos/oracle"`,
  `import "templeos/oracle" as oracle` (the same namespace object),
  `import oracle from "templeos/oracle"` (default export when the
  module has one, else the namespace), bare
  `import "templeos/oracle"` for side effects,
  `export { a, b as c }`, `export { a } from "mod"`,
  `export * from "mod"` and `export default <expr>`. Temple code
  prefers named imports; they say what a module actually needs.
- An unknown module name is an error that names the module, so a typo
  is debuggable from the shell. `host.loadModule` returns the source
  string synchronously, or `null` / `undefined` for a missing
  module; it never returns an exports object. The interpreter
  parses, caches (one body run per interpreter, by name) and
  evaluates the module itself.
- Old-style `module name` and bare `import "x"` lines from early
  `.paw` files are still accepted and ignored, for compatibility.

On the JavaScript side, the interpreter asks the host for modules:

```js
const host = {
  // Return the SOURCE TEXT for a module name, or null/undefined
  // when the module does not exist. Synchronous: the browser host
  // pre-fetches every templeos/*.paw source before starting the
  // interpreter, then serves loadModule from that registry. The
  // interpreter parses, caches and evaluates the module itself;
  // the host never sees exports through this hook.
  loadModule(name) { /* -> source string, or null */ },
}
```

Pre-fetching is deliberate: PawLang evaluation is synchronous, so
module loading must be too. The browser host fetches sources first,
registers them, and only then runs `templeos/main`. A test host
registers source strings directly. Either way, `import` inside
PawLang never waits on the network.

## Calling PawLang from the host: `callValue`

Handlers are PawLang functions that JavaScript must call. The
interpreter exposes that as `callValue`:

```js
import { createInterpreter } from "../src/pawlang/index.mjs"

const interp = createInterpreter(host)
const { exports } = interp.eval(sourceOfMain)  // or load via modules
const templeos = interp.callValue(exports.create_templeos, [])
interp.callValue(templeos.key, ["Enter"])
interp.callValue(somePawFn, [dtMs])
```

`callValue(fnValue, argsArray, named = {})` calls a PawLang function
value (a stdlib native or a plain JS function also works) with
positional and named arguments and returns its PawLang return value
(`none` becomes `null`). Called from outside PawLang execution it
grants a fresh step budget, so a per-frame callback never
accumulates steps towards the limit. Errors propagate as `PawError`
with a `.line`, so the host can print them in the terminal instead
of dying. This is the one bridge the host uses for the temple
object's `start` / `tick` / `key` / `submit` / `pointer` / `draw`
entry points and for `on_key` / `on_tick` handlers; hosts must not
reach into interpreter internals.

The temple entry point is part of the contract too:
`pawlang/templeos/main.paw` exports `create_templeos()`, which
returns an object with `start()`, `tick(dt_ms)`, `key(key)`,
`submit(line)`, `pointer(x, y, down)`, `draw(dt_ms)` and `mode()`,
a function returning the current mode string (`"boot"`, `"shell"`,
`"snake"`, `"doldoc"` or `"desktop"`). `start()` registers one
`on_key` and one `on_tick` handler (appended to `host.handlers`);
the host then drives the object and the handler lists through
`callValue`, and nothing else in the `.paw` world.

## Evaluating code: `paw_eval`

The shell's `run <code>` command and the `paw~>` REPL run PawLang
source typed by the user. `paw_eval` is a PawLang global supplied
by the host through `host.globals`, before the interpreter is
created, so `shell.paw` can call it by name:

```js
const host = {
  // ... gfx, term, keys, timer, storage, handlers, loadModule
  globals: {
    paw_eval(code) {
      // evaluate on the host's REPL interpreter, capture print output
      return { value, output, error }
    },
  },
}
const interp = createInterpreter(host)
```

The return value is always an object of exactly this shape:

```text
{ value: <last value, or none>,
  output: [<printed line>, ...],
  error: none, or an error message string }
```

- `paw_eval` never throws across this boundary. A parse error, a
  runtime error and a step or depth limit all come back as
  `{ value: none, output: [...], error: "<message>" }`, with the
  PawLang source line in the message, and the shell prints the
  message and stays alive. PawLang code has no way to catch a host
  exception, so throwing here would kill the shell.
- `output` holds the lines printed while the code ran, in order.
  The shell prints them, then prints `value` when it is neither
  `none` nor an empty string.
- The REPL environment persists between calls, so a variable
  defined on one `paw~>` line is visible on the next, and drawing
  from evaluated code reaches the same `gfx`. Its `on_key` /
  `on_tick` registrations are kept apart from the temple's handler
  lists, so REPL code cannot join the temple tick loop by accident.
- A host that cannot evaluate code still declares the global, as
  `globals: { paw_eval: null }`. `shell.paw` checks for `none` and
  prints its honest "pawlang unavailable" message, exactly like the
  original. Leaving the name undeclared is not an option: reading
  an undeclared global is an interpreter error.

For the future WASM compiler: `paw_eval` is the one part of this API
that needs an interpreter at runtime. A compiled program may either
ship a small evaluator for it or report it as unavailable with a
clear error. Silently doing nothing is not an option; the shell's
`run` and `paw` commands are user-visible behaviour.

## The JavaScript host object, in one place

Everything above reaches the interpreter through one host object.
All fields are optional; missing fields are quiet no-ops as
described at the top. This is the shape `src/pawlang/stdlib.mjs`
and `src/pawlang/interpreter.mjs` actually read:

```js
const host = {
  print(line) {},              // one printed line (string)
  beep(freq, ms) {},           // tone request
  gfx: {                       // drawing; colours already 0-15
    clear(color) {}, rect(x, y, w, h, color) {},
    pixel(x, y, color) {}, line(x1, y1, x2, y2, color) {},
    text(x, y, str, color) {}, // x, y first; no size argument
    width: 640, height: 480,   // plain numbers, not functions
  },
  term: {
    print(text, color) {}, clear() {},
  },
  keys: {
    pressed(name) {},          // -> boolean
    last() {},                 // -> key name string or null
  },
  timer: {
    now() {},                  // -> epoch milliseconds (Date.now())
  },
  storage: {
    get(key) {},               // -> string or null
    set(key, value) {},        // value already stringified
    remove(key) {},
  },
  handlers: { key: [], tick: [] },  // filled by on_key / on_tick;
                                    // host dispatches via callValue
  loadModule(name) {},         // -> source string or null; see Modules
  globals: {
    paw_eval(code) {},         // -> { value, output, error }, never
                               // throws; or null when unavailable
  },
  oracle(seed) {},             // legacy shim; temple code imports
                               // templeos/oracle instead
  draw(...args) {},            // legacy stdlib drawing route
  readLine(prompt) {},         // term.read_line source
  maxSteps: 5_000_000,         // interpreter step limit
  maxDepth: 250,               // interpreter call depth limit
  maxModuleDepth: 100,         // import depth limit
}
```

Naming note for implementers: PawLang-facing names use snake_case
where PawLang already does (`on_key`, `on_tick`, `paw_eval`,
`timer.sleep_ms`, `term.read_line`, `keys.pressed`); JavaScript
host fields are mostly the same words (`loadModule` and `callValue`
are the camelCase exceptions, plus legacy `readLine`). Do not
invent a third spelling.

There is one spelling of each of these, everywhere: stdlib,
browser host and every `.paw` module agree on
`gfx.text(x, y, str, color)`, on `gfx.width` / `gfx.height` as the
numbers 640 and 480, on `keys.pressed(name)` / `keys.last()` as
functions, on `timer.now()` as epoch milliseconds, on string-only
`storage`, and on `on_key` / `on_tick` appending to
`host.handlers`. Code written against any other shape is written
against a contract that does not exist.

## A small complete program

```paw
// a tiny temple program using most of the contract
import { create_godword } from "templeos/oracle"

let oracle = create_godword()

let clouds = 0
let mode = "clouds"
let best = num(storage.get("clouds.best") or "0")

fn draw() {
  gfx.clear(0)
  gfx.text(16, 16, "cloud counter", 11)
  gfx.text(16, 40, "clouds: ${clouds}   best: ${best}", 15)
  gfx.text(16, 64, "space: cloud   o: oracle   q: quit", 7)
}

on_key(fn(key) {
  if key == " " {
    clouds += 1
    beep(660, 50)
    if clouds > best {
      best = clouds
      storage.set("clouds.best", str(best))
    }
  }
  if key == "o" {
    term.print("oracle: " + oracle.next(), 14)
  }
  if key == "q" or key == "Escape" {
    mode = "shell"
    term.print("the clouds drift on without you.", 8)
  }
  draw()
})

on_tick(fn(dt_ms) {
  // nothing moves on its own; the temple is patient
})

draw()
print("cloud counter ready. best so far: ${best}")
```

That is the whole contract. Small on purpose: a PawLang author should
be able to hold it in their head, next to the sata andagi. ☁️

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
