# TempleOS-paw run 2 — architecture

Run 1 built the machine: a kernel, three ways to run PawLang, graphics,
audio, netcode and a standard library, all as dependency-free ES modules
under `src/`. Run 2 builds the *lived-in* layer on top of that machine —
the things a person actually touches — plus the verification layer
(`src/bench/`, this document's home module) that proves the whole stack
still agrees with itself.

## Layer map

```
┌────────────────────────────────────────────────────────────────────┐
│  user-facing run2 modules                                          │
│                                                                    │
│  desktop/   windowed apps: terminal, files, editor, paint,         │
│             snake, tracker, oracle                                 │
│  shell/     command shell: parser, builtins, jobs, completion,     │
│             history, packages, pawscript                           │
│  ide/       editor session, formatter, diagnostics, runner,        │
│             REPL, debugger UI, profiler view, project, search      │
│  games/     game core, raycaster game, RPG, particle effects       │
│  studio/    piano roll, mixer, synth presets, beep songs, render  │
│  apps/      calendar, sheet, SQL, CRDT                             │
│  security/  users, sessions, ACL, audit, sandbox, TOTP,            │
│             file crypto, password policy, rate limiting            │
├────────────────────────────────────────────────────────────────────┤
│  run1 base modules                                                 │
│                                                                    │
│  pawlang/   lexer, parser, tree-walking interpreter, stdlib        │
│  vm/        bytecode compiler + stack VM (closures, GC, debugger)  │
│  compiler/  PawLang -> WebAssembly (typecheck, IR, optimizer)      │
│  kernel/    boot, VFS (pawfs), scheduler, allocator, IPC,          │
│             permissions, snapshots                                 │
│  gui/       windows, widgets, layout, themes, events               │
│  graphics/  framebuffer, palette, primitives, sprites, tilemap,    │
│             raycaster, particles, font, filters                    │
│  audio/     oscillators, envelopes, filters, effects, synth,       │
│             mixer, sequencer, tracker, WAV                         │
│  netcode/   deterministic snake sim, lockstep, rollback, replay,   │
│             packet protocol, compression, ELO                      │
│  stdlib/    collections, strings, math, crypto, JSON, CSV,        │
│             regex, datetime, functional                            │
│  doldoc/    DolDoc parser, editor, renderers                       │
├────────────────────────────────────────────────────────────────────┤
│  verification (run2, this module)                                  │
│                                                                    │
│  bench/     benchmark framework + workloads, property-based        │
│             testing, parser fuzzers, end-to-end scenarios          │
└────────────────────────────────────────────────────────────────────┘
        wasm/snake.wasm — the C Snake, loaded through wasm/loader.mjs
```

## How the pieces connect into an OS

- **Boot path.** `kernel.bootKernel()` brings up permissions, the VFS
  (pawfs, with journaling and fsck), the scheduler, the allocator and
  IPC, then starts init. Everything user-facing is expected to live
  inside that world: files in the VFS, processes on the scheduler,
  identity from `security/` and kernel permissions.
- **Programs.** PawLang source has three execution engines that must
  agree: the tree-walking interpreter (`pawlang/`), the bytecode VM
  (`vm/`, with debugger and profiler for the IDE), and the WebAssembly
  compiler (`compiler/`, for speed and host-callable exports). The
  shell's pawscript, the IDE runner and desktop apps are all clients
  of one of these engines.
- **Display and sound.** `graphics/` owns the indexed-color
  framebuffer; `gui/` and `desktop/` draw windows and widgets into it;
  `games/` render through the raycaster and particle systems.
  `audio/` renders samples offline (synth -> mixer -> effects -> WAV);
  `studio/` is the composition front-end over the same synth/tracker.
- **Multiplayer.** `netcode/` simulates snake deterministically, so
  lockstep and rollback clients converge to identical checksums;
  replays and compressed snapshots are the resync path.
- **Data.** `stdlib/` is the shared toolbox (JSON/CSV/regex/crypto)
  used by apps, security and the shell alike, so a bug there is
  everybody's bug — which is why it is property-tested and fuzzed.

## The bench module (`src/bench/`)

| file | what it does |
|---|---|
| `stats.mjs` | descriptive statistics: median/p90/p95/p99, IQR, MAD, trimmed mean, outlier fences, histograms, bootstrap median CI, regression checks, value checksums |
| `framework.mjs` | `BenchSuite` + `measure()`: warmup, adaptive batch calibration, per-sample timing, determinism check via return-value checksums, baseline save/load, regression comparison, text/markdown/JSON reports |
| `workloads.mjs` | 29 real workloads across pawlang, compiler, vm, kernel, stdlib, graphics, audio, netcode |
| `property.mjs` | seeded RNG, generators (int/float/string/array/record/tuple/JSON/path), shrinking, `forAll` / `assertProperty` with replayable seeds |
| `fuzz.mjs` | mutational fuzzer with dictionary tokens, splicing, signature-based corpus growth, crash minimization; targets: PawLang parser, JSON parser, CSV parser |
| `e2e.mjs` | 10 end-to-end scenarios over the base modules, including a three-engine differential test and the snake wasm |
| `index.mjs` | re-exports plus a small CLI |

Every workload returns a checksum of its result. The framework folds
return values into a sink so the JIT cannot delete the work, and
per-sample checksums must match across samples — a workload that
silently becomes nondeterministic is flagged in the report
(`deterministic: false`) instead of producing a meaningless timing.

## Running things

```sh
# tests (framework, property, fuzz, e2e scenarios)
node --test tests/e2e.test.mjs

# end-to-end scenarios only, human-readable
node src/bench/index.mjs --e2e

# parser fuzzing (seeded, reproducible)
node src/bench/index.mjs --fuzz --fuzz-iterations 5000 --seed 1

# full benchmark suite (a minute or so; the VM and raycaster are slow)
node src/bench/index.mjs

# one group, markdown table
node src/bench/index.mjs --group stdlib --markdown

# baseline workflow: save once, compare later; exit code 1 on regression
node src/bench/index.mjs --save-baseline bench-baseline.json
node src/bench/index.mjs --baseline bench-baseline.json --threshold 10

# everything
node src/bench/index.mjs --all
```

Programmatically:

```js
import { runWorkloadBenchmarks, renderMarkdown, runE2eScenarios,
         forAll, intRange, fuzzAllParsers } from "./src/bench/index.mjs";

const report = await runWorkloadBenchmarks({ group: "kernel" });
console.log(renderMarkdown(report));
```

Regression rule: a benchmark regresses when its median grows by more
than `--threshold` percent (default 10) **or** its p95 grows by more
than twice that. Improvements need the median to shrink past the
threshold without a p95 blowup. New and missing benchmarks are reported
separately and never silently counted as regressions.

## What the first measurements say (honest numbers)

Measured on the development VM (Node 24, linux/x64), medians:

- PawLang fib(18): interpreter ~14 ms, wasm (precompiled) ~0.07 ms,
  bytecode VM ~680 ms. **The VM is currently ~50x slower than the
  tree-walking interpreter** on recursion and ~350 ms on a
  20 000-iteration loop. That is the single biggest performance debt
  in the stack; the VM presumably pays for heap records, profiler and
  coverage bookkeeping on every instruction.
- Raycaster frame at 320x200: ~160 ms; blur + Floyd-Steinberg +
  invert at 320x200: ~235 ms. Software rendering is correct but far
  from 60 fps at full resolution.
- Kernel boot: ~39 ms (mostly VFS seed + fsck). 200 VFS file
  write/read/stat cycles: ~7.8 ms.
- Netcode rollback with 6-frame-late inputs over 300 frames:
  ~14 ms including all resimulation; snapshot roundtrip ~0.12 ms.
- Audio: 1 s four-note chord render ~18 ms; demo stereo mix with
  reverb/delay ~20 ms. Comfortably faster than realtime.
- stdlib: sha256 of ~65 KB ~3.4 ms; JSON parse of a 240-player
  document ~0.6 ms; regex scan of ~14 KB ~6 ms (the regex engine is
  the slowest stdlib piece relative to its input size).

These numbers are a snapshot, not a contract — rerun the suite and
compare against a saved baseline on the same machine.

## Known gaps and sharp edges

- **No committed baseline.** Baselines are machine-specific; the repo
  ships the tooling, not numbers. CI should save its own baseline per
  runner image.
- **Benchmark noise.** Short workloads are batched adaptively, but a
  loaded machine still moves medians by double-digit percent. The
  bootstrap CI in JSON reports shows when a "regression" is inside
  the noise; treat single-run flags as a prompt to rerun, not proof.
- **Fuzzing is signature-guided, not coverage-guided.** There is no
  instrumentation hook in the parsers, so corpus growth keys on
  AST/error signatures. It finds crashes and hangs of the
  "unexpected exception" kind; it cannot prove absence of bugs, and
  timeouts (a parser looping forever) are not yet detected — the
  PawLang target parses only, it does not execute.
- **Property shrinking** covers ints, floats, strings, arrays,
  tuples and records. `map`/`chain` generators cannot shrink (the
  inverse is unknown), so counterexamples through them stay large.
- **CSV blank-row edge (stdlib):** a row with a single empty cell
  stringifies to a blank line, which `parseCsv` skips, so
  `[["a"], [""], ["b"]]` does not roundtrip. The property test
  excludes that shape and documents why; fixing it belongs to
  stdlib (quote empty single-cell rows).
- **Regex replace is first-match by default**; pass the `"g"` flag
  for global replacement. The workloads and e2e scenario do.
- **Snake wasm location.** The e2e scenario looks for
  `wasm/snake.wasm` + `wasm/loader.mjs` relative to the repo root
  (and a couple of fallbacks). If the artifacts are not present the
  scenario skips with the searched paths in the message rather than
  failing — check the skip reason before assuming it ran.
- **Differential corpus is small.** Six programs run on all three
  engines. Objects, closures and host hooks are interpreter/VM-only
  territory today; the compiler rejects object literals, so the
  corpus sticks to the common subset. Growing it (especially
  generated programs from the property framework) is the obvious
  next step.
- **Run2 user-facing modules** (desktop, shell, ide, games, studio,
  apps, security) were built in parallel with this module; their
  integration points described above are the intended wiring, and
  e2e coverage of those surfaces belongs to their own test files
  until a follow-up pass adds cross-module scenarios here.
