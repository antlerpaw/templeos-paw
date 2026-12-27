# TempleOS-paw run 19

Swarm run with 8 parallel clones, new `src/` directories only, zero conflicts with runs 1-18. Not committed by the coordinator.

## LOC

Counter: `~/workspace/templeos-20k/tools/count_real_loc.py src --fail-under 20000`

**src TOTAL 39937 real LOC**, 100 files, 2 comments and 32 blank lines not counted. Minimum 20000 exceeded by 19937.

| module | real LOC | tests |
|---|---:|---:|
| saturn | 6029 | 29 |
| compiler12 | 5748 | 29 |
| cad10 | 5411 | 49 |
| daw10 | 5126 | 22 |
| ml11 | 4721 | 23 |
| net12 | 4568 | 35 |
| db11 | 4410 | 34 |
| pet | 3924 | 30 |

Plus e2e smoke: 2 tests. Total files: 110 (100 src + 9 tests + this doc).

## Tests

`node --test tests/run19-*.test.mjs` - **253/253 pass, 0 fail** (verified by coordinator, about 14 s). Zero dependencies; imports are internal plus `node:test`/`node:assert`.

## Systems

- **saturn**: Saturn-like emulator, dual SH-2-like CPU with delay slots, assembler/disassembler, VDP1 sprite/polygon rasterizer, VDP2 backgrounds/rotation/priorities, SCSP-like 32-voice PCM/FM sound, CD block lite with ISO9660, DMA/timers/pads, savestate with checksum, debugger.
- **daw10**: pipe organ, 50 stops (principal/flute/string/reed/mixture/mutation), manuals and pedal, drawbars, chiff, wind sag, tremulant, swell box, couplers, 9 temperaments, score compiler, MIDI SMF import/export, generated hall IR with FFT convolution, WAV, 18 presets.
- **cad10**: geotechnical engineering, USCS/AASHTO classification, effective stress, Terzaghi consolidation, bearing capacity (Terzaghi/Meyerhof/Hansen/Vesic/EC7), settlement, earth pressure Rankine/Coulomb, slope stability Bishop/Fellenius, piles, seepage with Laplace solver, Proctor compaction, soil catalog, CSV/SVG/JSON export, 30 analytical validation cases.
- **compiler12**: PawLisp, S-expression reader with quasiquote and rationals, TCO evaluator, lexical closures, macros with gensym, special forms, conditions, CLOS-lite classes/generics/methods, rich stdlib, REPL, printer, bytecode VM for a subset compared against the tree evaluator.
- **net12**: FTP, RFC959 command/reply parser and serializer, simulated server on in-memory VFS, client with command queue, LIST/NLST/MLSD, RETR/STOR/APPE, PASV/EPSV/PORT/EPRT, REST resume, TYPE I/A CRLF conversion, glob, directory sync lite, rate limiting, logging with password redaction.
- **ml11**: time series, ACF/PACF, ADF/KPSS lite, decomposition and STL lite, SES/Holt/Holt-Winters, AR/MA/ARMA/ARIMA estimation and forecasts with intervals, rolling-origin validation, metrics, anomaly detection, changepoints, FFT features, seeded generators, checkpoints.
- **db11**: message queues, Kafka/SQS-like topics and partitions, idempotent producers, consumer groups with rebalance, offsets and lag, retention and compaction, FIFO queues with deduplication and visibility timeout, DLQ with redrive, delay and priorities, schema registry with compatibility checks, transactions-lite exactly-once, WAL/snapshot, broker failure and ISR election simulation.
- **pet**: cute pet simulation with sata andagi, clouds, stamps and a deer guest, 16 species with evolutions, needs decay, recipes, three mini-games, skills and personalities, illnesses, shop economy, quests and festivals, NPC friends, caretaker bot, deterministic replay with hash chain, save/load checksum, ASCII and headless canvas render commands.

## Honest gaps

- saturn: not cycle-accurate, simplified register maps, no 68k sound CPU or SCSP DSP microcode, CD without subcode/XA-ADPCM, large JSON savestate without disc image.
- daw10: offline render, wind/tremulant/swell evaluated per note not per sample, MIDI export format 0 single track, no tempo map.
- cad10: some chart approximations (Janbu, Schmertmann), Coulomb Kp overestimates at large delta, Laplace solver rectangular domain only, catalog values are typical not site-specific, Atterberg in percent vs water content as fraction.
- compiler12: Lisp-1, bytecode covers a subset (no CLOS/handler-case/quasiquote in VM), handler-bind/restart simplified, rationals on JS numbers without BigInt.
- net12: AUTH TLS is an honest stub returning 504, only MODE S / STRU F / TYPE I/A, in-memory transport only, ABOR does not interrupt a live transfer.
- ml11: ADF/KPSS with tabled critical values, ARMA conditional SSE/MLE without exact Kalman likelihood, no SARIMA or exogenous regressors, heuristic ETS intervals.
- db11: in-memory simulation, transactions staged to commit, replication simulates follower offsets, long-polling wait is a no-op.
- pet: replay assumes default starting coins/inventory, generous balance, catalog data is 59 percent of module LOC.
