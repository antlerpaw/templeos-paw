## Full version: PawLang and Snake WASM

TempleOS-paw is a TempleOS-inspired system that runs in the browser. The
full version has four layers:

- **Framebuffer and shell** (`play/index.html`, `play/templeos.mjs`) - the
  virtual screen, text output, keyboard input, and the command shell. This
  is the only layer that touches the DOM.
- **PawLang** (`src/pawlang/`, programs in `pawlang/*.paw`) - the system's
  own programming language, implemented as an interpreter inside
  TempleOS-paw: lexer, parser, and a tree-walking interpreter in JavaScript.
  PawLang programs talk to the shell through host bindings (printing,
  drawing, input, timing) and never touch browser APIs directly.
- **Snake WASM** (`wasm/snake.c`, `wasm/snake.wasm`, `wasm/loader.mjs`) -
  the Snake game core written in C and compiled to WebAssembly with clang
  and lld. The shell drives the module through `wasm/loader.mjs` and reads
  the game state (snake, apple, sata andagi bonus, score, game-over flag)
  from the module's linear memory after each tick. Game logic lives in the
  WASM module, not in JavaScript.
- **The `big/` codebase** - the large swarm codebase (119392 LOC at the
  time of writing), counted by `big/count_loc.py`, built into `dist/` by
  `big/build.mjs`, and covered by `big/tests/`.

See `docs/architecture.md` for the full design, data flow, and roadmap.

### Run it locally

Serve the repository root with any static file server, then open the play
page in a browser:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/play/
```

A local server is recommended instead of opening files directly, because
browsers restrict module and WebAssembly loading from `file://` pages.

### Build and test locally

Prerequisites:

- Node.js 20 or newer (CI uses Node 22) - runs the tests and the dist build.
- Python 3 - runs the LOC counter and the optional local server above.
- clang and lld - only needed to rebuild `wasm/snake.wasm` from
  `wasm/snake.c`. A prebuilt `wasm/snake.wasm` is committed, so the game
  runs without a C toolchain. On Debian or Ubuntu:
  `sudo apt-get install -y clang lld`

Commands, from the repository root:

```sh
# Count lines of code
python3 big/count_loc.py

# Rebuild the Snake WebAssembly module (needs clang and lld)
bash wasm/build.sh

# Syntax-check all JavaScript and ES modules
find big play src wasm tests -type f \( -name '*.js' -o -name '*.mjs' \) \
  -exec node --check {} \;

# Run the root tests, including PawLang and Snake WASM
node --test tests/*.test.mjs

# Run just the PawLang and Snake WASM suites
node --test tests/pawlang.test.mjs tests/snake-wasm.test.mjs

# Run the big/ test suite
node --test big/tests/*.test.mjs

# Build the deployable site into dist/
node big/build.mjs
```

Note: if `big/tests/` uses `.test.js` files instead of `.test.mjs`, adjust
the glob in that one command. CI accepts both.

### CI

`.github/workflows/osaka-ci.yml` runs on every push to `main`, on pull
requests, and on manual dispatch. It:

1. Checks out the repo and sets up Node 22 and Python 3.12.
2. Installs clang and lld from apt.
3. Counts lines of code with `big/count_loc.py`.
4. Builds `wasm/snake.wasm` from source with `wasm/build.sh`, so the tests
   always run against a fresh module, never a stale committed binary.
5. Syntax-checks every `.js` and `.mjs` file in `big/`, `play/`, `src/`,
   `wasm/`, and `tests/` with `node --check`.
6. Runs the root tests, then the PawLang and Snake WASM suites explicitly,
   then the `big/tests/` suite.
7. Builds `dist/` with `big/build.mjs`.
8. Uploads an artifact (`templeos-paw-dist`) containing `dist/`,
   `wasm/snake.wasm`, and `wasm/loader.mjs`.

Site publishing is handled separately by `.github/workflows/pages.yml`.
