# TempleOS-paw run 14

Swarm run 14, eight clones in parallel, new directories only, no conflicts with runs 1-13.

- src/genesis (4326 real LOC): Genesis/Mega Drive emulator, 68000 CPU, Z80, VDP, YM2612 FM, SN76489 PSG, cartridge, controllers, assembler/disassembler, savestate.
- src/daw5 (4864): modular synth, patch graph with feedback, VCO/VCF/VCA, envelopes, sequencer, effects, MIDI, poly voices, 19 presets, WAV, FFT/THD.
- src/cad5 (5133): CFD, Navier-Stokes 2D MAC grid, pressure Poisson solvers incl. multigrid, SDF obstacles incl. NACA, LBM D2Q9, validation, exports.
- src/compiler7 (5982): PawScala, Scala-like language, type checker, algebraic effects with handlers, CPS interpreter, optimizer, REPL.
- src/net7 (5016): XMPP, streaming XML, JID, SASL SCRAM-SHA-1, roster/presence, MUC, MAM, caps, pubsub, OMEMO-lite, simulated server and client.
- src/ml6 (4387): audio generation, mel/STFT/Griffin-Lim, VQ-VAE lite, token transformer with KV cache, mel diffusion DDPM/DDIM with CFG, vocoders, metrics.
- src/db6 (4905): vector search database, HNSW, IVF, PQ, hybrid BM25 plus vector RRF, metadata filters, WAL/snapshot, sharding/replication-lite.
- src/farmsim (3806): cute farm simulation, crops, animals, weather/seasons, market, NPCs/quests/festivals, crafting with sata andagi, fishing, mining-lite, bot, ASCII/canvas render.

Total src: 38419 real LOC by templeos-20k/tools/count_real_loc.py (0 comments, 7 blanks not counted), 96 files.
Tests: tests/run14-*.test.mjs per module plus run14-e2e.test.mjs import smoke. Zero dependencies, pure .mjs.

Honest gaps: genesis timing is approximate and YM2612 is not bit-exact; daw5 feedback is block-delayed and serialization drops live voice state; cad5 diffusion is explicit and obstacles are stair-stepped; compiler7 async is simulated and the checker is lenient in uncertain spots; net7 TLS is a stub and OMEMO is lite/not wire-compatible; ml6 denoiser/vocoder are lite models trained on synthetic data only; db6 replication/sharding are in-memory lite; farmsim economy balance is arcade-like.
