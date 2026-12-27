# TempleOS-paw run 20

Swarm hard, 8 clones in parallel, no conflicts with runs 1-19 (new `src/` dirs:
arcade, daw11, cad11, compiler13, net13, ml12, db12, school).

## LOC

Counter `tools/count_real_loc.py src --fail-under 20000`:
**38292 real LOC** in `src/`, 108 files, 181 comments and 773 blanks not counted.

| module | real LOC | tests |
|---|---|---|
| daw11 | 6602 | 26 |
| arcade | 5065 | 26 |
| ml12 | 4990 | 19 |
| db12 | 4841 | 26 |
| compiler13 | 4838 | 20 |
| cad11 | 4196 | 26 |
| net13 | 4171 | 17 |
| school | 3589 | 17 |

Plus `tests/run20-e2e.test.mjs` smoke importing all modules. Zero dependencies,
pure JS ESM `.mjs`.

## Systems

- **arcade**: 6502-like CPU (151 opcodes), tile/sprite video, AY-like PSG,
  coin-op + DIP switches, iNES/PawRom loaders and mappers, assembler/disassembler,
  savestate with RLE, debugger, integrated machine with demo ROM.
- **daw11**: physical harp (extended Karplus-Strong + waveguide), 47 strings,
  7 diatonic pedals with solver, glissando/arpeggio/harmonics, score compiler DSL,
  MIDI SMF import/export, mixer, generated hall IR + FFT convolution, WAV, presets,
  FFT/THD analysis.
- **cad11**: hydraulics - Darcy-Weisbach/Colebrook, Hardy-Cross and gradient
  network solvers, pump curves/NPSH/cavitation, open channels (Manning, GVF,
  hydraulic jump), water hammer MOC, tanks, catalogs, CSV/SVG/EPANET export,
  20 analytic validations.
- **compiler13**: PawForth - stack interpreter, dictionary/wordlists, compiler
  with immediate words and locals, control flow, CREATE/DOES>, strings, floating
  stack, virtual-FS file words, CATCH/THROW, stdlib in PawForth, REPL,
  decompiler, formatter/linter.
- **net13**: DNS2 - wire codec with name compression, record types incl.
  SVCB/HTTPS, EDNS0, recursive resolver simulation, TTL/negative cache, zones
  with AXFR lite, DNSSEC lite, DoH/DoT framing, authoritative server, client,
  zone-file presentation format.
- **ml12**: anomaly detection - isolation forest/EIF, LOF/kNN/COF/ABOD,
  Mahalanobis/MCD/GMM/PCA, autoencoder/VAE-lite, one-class SVM lite,
  ECOD/COPOD/HBOS, streaming detectors, AUC/AP metrics, synthetic generators,
  ensembles and checkpoints.
- **db12**: stream processing - event time/watermarks, tumbling/sliding/session
  windows, aggregations, stream-stream and stream-table joins, exactly-once lite,
  state store + changelog, triggers, backpressure, SQL-like lite, WAL/snapshot.
- **school**: cute school sim (sata andagi, clouds, stamps, deer guest) - lesson
  schedule, subjects/mastery, grades/GPA, NPC friendships, clubs, school
  festival, pocket-money economy, quests/stamps, logic mini-games, student bots,
  hash-chain replay, ASCII/canvas headless render.

## Honest gaps

- arcade: video scanline-rendered, not dot cycle-exact; PSG approximation;
  mappers 0/1/2/3/7 only; no illegal opcodes; assembler without macros.
- daw11: monophonic pitch detection, LUFS approximation, offline render.
- cad11: air-vessel sizing preliminary, culvert control simplified.
- compiler13: cell-addressed memory, virtual FS only, DO/LOOP without
  wrap-around semantics, heuristic decompiler.
- net13: DNSSEC without full signature crypto (injected callback), IXFR lite,
  no real sockets/TLS (framing + simulation).
- ml12: kernel PCA weak on ring data, half-space trees need feature ranges,
  bagging detector has no checkpoint.
- db12: exactly-once lite (no 2PC), SQL without joins/subqueries, in-memory
  state/WAL, single process.
- school: close friendships grow slowly in balanced policy; compactReplay is
  not chain-verifiable by design.
