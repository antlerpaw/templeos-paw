# TempleOS-paw run 17

Swarm of 8 clones in parallel, new `src/` directories only, zero conflicts with runs 1-16.
Counter: `templeos-20k/tools/count_real_loc.py src --fail-under 20000`
Result: **53416 real LOC** in `src/` (118 code files, 0 comments, 17 blank lines not counted).
Minimum 20000 exceeded by 33416.

| module | real LOC | tests |
|---|---|---|
| compiler10 | 15973 | 22 |
| net10 | 9203 | 27 |
| n64 | 6468 | 39 |
| db9 | 5847 | 16 |
| cad8 | 5059 | 25 |
| ml9 | 4016 | 21 |
| daw8 | 3777 | 40 |
| fishing | 3073 | 24 |

Plus `tests/run17-e2e.test.mjs` (2 tests, imports every module index and a cross-module smoke).
Total files: 130 (119 src .mjs files + 1 README in compiler10 + 9 test files + this doc; the counter reports 118 code files).

## Systems

- **n64**: N64-like emulator. MIPS R4300i-like CPU (64-bit BigInt registers, delay slots, branch-likely, LL/SC, traps), COP0 with 32-entry TLB and exceptions, COP1 FPU, RSP scalar + vector unit (32 vector registers, accumulators, element broadcast, vector load/store), RDP-like rasterizer (framebuffer, z-buffer, textures, bilinear, blend, combiner, scissor, display lists), memory bus with RDRAM/DMEM/IMEM/SRAM/ROM/PIF, DMA PI/SI/SP, VI/AI timers, PIF/Joybus controllers, cartridge header and z64/v64/n64 normalization, MIPS assembler/disassembler, savestate, debugger.
- **daw8**: choir synthesis. Formant bank (F1-F4) with Polish and English vowels and diphthongs, text to phonemes PL/EN with syllabification, glottal source with jitter/shimmer/breath/vibrato, SATB sections with divisi and voice leading, score compiler (chords, roman numerals, dynamics, tempo map), humanization, offline render with section stems, mixer with EQ/compressor/limiter, generated hall impulse responses with FFT convolution, WAV 16/24/float, FFT analysis, MIDI SMF export/import, 10 choir presets.
- **cad8**: thermal simulation. 1D/2D/3D finite-volume grids with heterogeneous materials, explicit and theta-method solvers (implicit Euler, Crank-Nicolson, CG/Jacobi/GS/SOR), ADI dimensional splitting, Dirichlet/Neumann/convection/radiation boundaries, 66-material database with temperature tables, heat sources, analytic validation (rod, plate, slab, semi-infinite, composite wall), fin and heat-sink design, heat pipe limits, flow correlations and heat exchangers, analysis and export (CSV/JSON/PPM/SVG/VTK), source placement optimization, SI units.
- **compiler10**: PawRuby, a Ruby-like language. Lexer with interpolation, heredocs and percent literals; parser with classes/modules, blocks, safe navigation, pattern matching; tree-walking interpreter with mixins, singleton classes, visibility, super, proc/lambda/yield, exceptions with cause, metaprogramming (define_method, method_missing, eval, hooks), Enumerator/Lazy; stdlib with 85 classes/modules and 1265 method entries (String/Array/Hash/Regexp/Time/JSON/Base64/SHA256/Struct/Set/Rational/Complex and more); formatter and REPL API.
- **net10**: GraphQL. Lexer and parser for documents and full SDL with printer and printSchema roundtrip, validation with suggestions, executor for query/mutation/subscription with non-null propagation, scalar/enum/input/interface/union types, introspection, DataLoader batching, persisted queries (APQ), complexity and depth limiting, federation-lite with entities and gateway, in-memory and HTTP handler transports.
- **ml9**: recommender systems. User/item kNN collaborative filtering, Slope One, matrix factorization (SGD, ALS explicit and implicit with confidence, SVD++), content-based TF-IDF/BM25 profiles, hybrid blending and reranking, cold start, ranking metrics (NDCG/MAP/MRR/coverage/diversity), cross-validation and hyperparameter search, BPR/WARP ranking, sequential Markov/SessionKNN/FPMC/GRU-lite with BPTT, A/B testing and bandits, synthetic data generation, JSON checkpoints with checksum.
- **db9**: document database, Mongo-like. Collections and CRUD, query operators and dot-notation through arrays, update operators with positional and arrayFilters, projections, single/compound/multikey/unique/sparse/partial/TTL/text indexes with planner and explain, aggregation pipeline with about 50 expression operators, JSON-schema subset validation, snapshot transactions, change streams, bulk write, WAL with CRC32 and snapshot restore.
- **fishing**: cute fishing game. 36 species, 10 lakes, 14 baits (including sata andagi), rods and lines, weather Markov chain with seasons and moon phase, casting timing minigame, fish fight with line tension, weighted species selection, shop economy, collection encyclopedia, quests and stamps, NPCs with friendship, lake ecology with logistic regeneration, tournaments, deterministic bot, replay with checksums, save/load, ASCII and canvas render commands.

## Known gaps

- n64: no I/D cache, 1 instruction = 1 cycle timing, some RSP ops fall into BROKE, RDP display lists are JS objects not hardware commands, no mipmapping, FPU without denormals, no PIF boot ROM.
- daw8: English phonetics are rule-based without a pronunciation dictionary, MIDI single tempo event, offline CPU render only, sequential syllable assignment.
- cad8: ADI is dimensional splitting, no Navier-Stokes coupling, no phase change, radiation only to ambient, heat pipe limits simplified.
- compiler10: no Thread/Fiber, MD5 is a placeholder hash (SHA256 is real), regex and pattern matching are subsets, virtual filesystem only.
- net10: overlapping-fields validation simplified, extendSchema requires rebuilding from merged SDL, federation without requires/provides, no defer/stream or WebSocket transport.
- ml9: checkpoints do not serialize content/popularity/hybrid models, implicit ALS loss is O(U*I), GRU uses full softmax, kNN similarity matrix is O(N^2).
- db9: transactions are whole-database snapshots, no graphLookup/unionWith/collation, text search without stemming, WAL/snapshot in-memory JSON only.
- fishing: balance tuned for starter gear, tournament standalone from session calendar, no long endgame economy simulation.
