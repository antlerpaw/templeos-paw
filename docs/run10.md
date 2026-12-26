# TempleOS-paw run10

Run10 is a parallel swarm run: eight module clones build independent
subsystems side by side, and a ninth clone (`run10e2e`) wires them together
with end-to-end scenarios that only touch each module through its public
`src/<module>/index.mjs`. Everything is zero-dependency ESM for Node.

## Modules

| module | what it is | entry point |
| --- | --- | --- |
| `daw2` | digital audio workstation: MIDI, tempo maps, music theory, piano roll, sequencer, mixer, effects, arpeggiator, project export (MIDI/WAV) | `src/daw2/index.mjs` |
| `browser2` | PawScript browser runtime: lexer, parser, interpreter, heap, builtins | `src/browser2/index.mjs` |
| `physics3` | vehicle physics: rigid bodies, Pacejka tires, suspension, drivetrain, aerodynamics, collision, AI drivers, telemetry | `src/physics3/index.mjs` |
| `ml2` | machine learning: tensors, autograd, transformer/GPT, BPE + char tokenizers, optimizers, training, generation | `src/ml2/index.mjs` |
| `db3` | graph database: store, Cypher lexer/parser/executor, traversal, graph algorithms, WAL, transactions, import/export | `src/db3/index.mjs` |
| `net3` | QUIC-like networking: varints, frames, packets, streams, flow control, loss detection, congestion, handshake, migration, simulation | `src/net3/index.mjs` |
| `platformer` | cute platformer: tile levels, player physics, enemies, collectibles, camera, particles, generator, replay, achievements | `src/platformer/index.mjs` |
| `security2` | educational security (not audited, do not store real secrets): SHA-1/256/512, HMAC, KDFs, ChaCha20-Poly1305, TOTP, password generator/strength, vault, audit log | `src/security2/index.mjs` |
| `run10e2e` | cross-module end-to-end scenarios, registry, harness, reporting | `src/run10e2e/index.mjs` |

## The e2e layer (`src/run10e2e/`)

- `registry.mjs` — dynamically imports every module's public `index.mjs`.
  A missing or broken module is recorded with its error instead of crashing
  the run; helpers (`requireModule`, `requireFunction`, `pickFunction`)
  turn absent exports into a clean scenario skip.
- `harness.mjs` — assertions, canonical JSON stringification, digests
  (security2 SHA-256 when available, FNV-1a fallback), byte chunking, and
  the scenario runner that reports `passed` / `skipped` / `failed` with
  metrics, timing and a digest per scenario.
- `scenarios.mjs` — 13 cross-module scenarios (below).
- `report.mjs` — builds the structured report, renders it as Markdown,
  computes per-module coverage and pass rate.
- `index.mjs` — public API plus a CLI: `node src/run10e2e/index.mjs`
  prints the Markdown report, `--json` prints JSON; exit code is non-zero
  only when a scenario actually fails (skips are not failures).

### Scenarios

1. `daw-midi-hash-db-net` — daw2 demo project exported to MIDI, hashed with
   security2, stored as db3 Song/Track nodes, framed with net3 varints and
   reassembled byte-identically.
2. `platformer-physics-hashchain` — 120 platformer frames and 120 physics3
   vehicle steps chained together by security2 hashes.
3. `ml-tokenizer-daw-melody` — ml2 char tokenizer + seeded RNG choose
   pitches that daw2 theory validates inside C major; euclidean rhythm gates
   the melody.
4. `db-graph-ml-ranking` — db3 dependency graph of the run10 modules ranked
   by PageRank (security2 wins), shuffled with the ml2 RNG.
5. `net-security-encrypted-transfer` — security2 ChaCha20-Poly1305 payload
   carried over the net3 simulated link; tampering is rejected.
6. `security-totp-db-audit` — security2 TOTP secret/code verification and
   password-strength estimates audited into a db3 graph.
7. `physics-platformer-determinism` — identical inputs twice produce
   identical physics3 state hashes and platformer snapshots.
8. `ml-tensor-daw-render` — daw2 rendered audio statistics (peak, RMS,
   zero-crossing rate) summarised alongside ml2 tensors/softmax.
9. `browser2-script-bridge` — browser2 PawScript evaluates arithmetic whose
   result selects a platformer level and a daw2 pitch. Skipped with a
   report entry if `browser2/index.mjs` is absent.
10. `net-varint-security-digest` — net3 varint boundary values round-trip
    and are digested with security2 SHA-256/SHA-512/HMAC.
11. `platformer-levels-db-catalog` — platformer level catalog stored as a
    db3 chain, each level themed with a daw2 scale pitch.
12. `ml-rng-physics-seed` — ml2 RNG seeds physics3 vehicle variants;
    platformer seeded RNG draws stay in range and ml2 seeding is
    deterministic.
13. `full-pipeline-digest` — every available module contributes to one
    canonical digest; browser2 availability is reported inside the metrics
    instead of failing the pipeline.

## Running

```sh
node src/run10e2e/index.mjs          # markdown e2e report
node src/run10e2e/index.mjs --json   # json e2e report
node --test tests/run10-e2e.test.mjs # e2e test suite
```

Each module clone also ships its own suite under `tests/run10-<module>.test.mjs`.

## Status at e2e integration time

All eight modules expose a working `index.mjs` (1120 public exports in
total at integration time; `browser2` landed last, a few minutes after the
others, and the defensive dynamic loading picked it up with no code change
beyond adding its `runSource` evaluator to the candidate list). All 13 e2e
scenarios pass. If a module later disappears or breaks, its scenarios are
reported as skipped with the load error instead of crashing the run.

## Conventions

- Zero dependencies, plain ESM (`.mjs`), Node built-ins only in tests.
- Modules are only consumed through their public `index.mjs`; the e2e layer
  never reaches into another clone's internals.
- A missing module or export is a reported skip, never a crash.
- security2 is an educational implementation: not audited, never store real
  secrets with it.
