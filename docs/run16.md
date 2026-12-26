# TempleOS-paw run 16

Swarm run by 8 clones in parallel. Not committed by the coordinator.
New directories only, zero conflicts with runs 1-15:
`src/psx`, `src/daw7`, `src/cad7`, `src/compiler9`, `src/net9`,
`src/ml8`, `src/db8`, `src/rhythm2`.

## Real LOC

Counter: `~/workspace/templeos-20k/tools/count_real_loc.py src --fail-under 20000`
(blank lines and comments excluded).

**src TOTAL 42416 real LOC**, 93 files, 82 comments and 824 blank lines not counted.
Minimum 20000 exceeded by 22416.

| module | real LOC | tests |
|---|---:|---:|
| compiler9 | 9697 | 41 |
| net9 | 6625 | 35 |
| ml8 | 5343 | 28 |
| cad7 | 5072 | 35 |
| psx | 5025 | 32 |
| db8 | 3788 | 33 |
| rhythm2 | 3443 | 37 |
| daw7 | 3423 | 35 |

Total files: 103 (93 src + 9 tests incl. e2e + this doc).
Paths match the repo layout: `src/...`, `tests/run16-*.test.mjs`, `docs/run16.md`.

## Tests

`node --test tests/run16-*.test.mjs`: **285/285 pass, 0 fail** (~5.5 s,
including an e2e smoke test importing every module index).
Imports are internal plus `node:test`/`node:assert` (and `node:zlib`/`node:fs`
where a module needs them), zero external dependencies.

## Systems

- **psx**: PSX-like emulator, MIPS R3000A CPU with delay slots and COP0,
  GTE fixed-point geometry, GPU GP0/GP1 with VRAM 1024x512, textured and
  gouraud polygons, CLUT, semi-transparency, SPU 24 voices ADPCM/ADSR/reverb,
  CD-ROM protocol with XA-ADPCM, DMA channels plus MDEC, timers, pad and
  memory card, MIPS assembler/disassembler, PS-X EXE loading, savestate.
- **daw7**: brass orchestra, lip oscillator coupled to a waveguide tube,
  11 instruments from piccolo trumpet to sousaphone, valves and slide
  positions with intonation error, mutes, growl, flutter-tongue, glissando,
  sections with divisi and staggered breathing, score compiler, MIDI SMF
  import/export, mixer with generated hall impulse response, WAV, FFT/THD.
- **cad7**: room acoustics, RT60 by Sabine/Eyring/Fitzroy and others,
  room modes, image-source method with frequency-dependent absorption,
  acoustic ray tracing, 2D FDTD wave equation, impedance and absorbers
  (Delany-Bazley, Helmholtz, Schroeder QRD), loudspeaker directivity,
  binaural ITD/ILD, metrics EDT/T30/C50/C80/STI-lite, CSV/JSON/SVG export.
- **compiler9**: PawPHP, PHP-like language with HTML inline mode, heredoc,
  string interpolation, loose typing and PHP 8 comparisons, ordered
  associative arrays, references, classes/traits/interfaces/enums, magic
  methods, exceptions, generators, closures, about 150 stdlib functions
  (including pure MD5/SHA1), server-lite with routing/sessions/superglobals,
  formatter, REPL.
- **net9**: gRPC, protobuf wire codec with unknown fields and oneof,
  .proto parser with type linking and codegen-lite, ProtoJSON, HPACK,
  HTTP/2 framing, gRPC framing/compression/metadata/deadlines, all four
  call types over an in-memory transport that really exchanges HTTP/2
  frames, interceptors, retry, load balancing, health checking, reflection.
- **ml8**: speech ASR, mel/MFCC front-end with deltas, energy and GMM VAD,
  CTC loss with analytic gradient verified numerically, greedy and beam
  decoding with an n-gram LM (Kneser-Ney-lite), MLP acoustic model trained
  by real CTC gradient, HMM-GMM with Baum-Welch, PL/EN G2P lexicon,
  WER/CER metrics, augmentation incl. SpecAugment, formant synthesizer.
- **db8**: LSM-tree key-value store, skiplist memtable, WAL with CRC and
  torn-tail recovery, binary SSTable with prefix compression, restart
  points, bloom filters and block cache, leveled and size-tiered
  compaction, MVCC snapshots, merge iterators, TTL, merge operators,
  atomic write batches, transactions-lite with conflict detection, manifest.
- **rhythm2**: cute rhythm game with sata andagi, clouds and stamps,
  BPM maps, timing windows and judging, tap/hold/slide/flick notes on
  4/6/8 lanes, chart format and pattern generator, onset detection chart
  generation from synthesized audio, deterministic replay with hash chain,
  bots with Gaussian timing error, campaign with stamps and unlocks,
  headless render commands.

## Honest gaps

- psx: simplified timing (1 instruction = 1 cycle), synchronous DMA,
  GTE division not bit-exact, simplified SPU reverb and MDEC, no HLE BIOS.
- daw7: hybrid lip model, not full airflow/impedance simulation; stopped
  horn and harmon wah are filtered approximations; no notation engraving.
- cad7: image-source tail decays too fast without the stochastic hybrid
  tail; STI-lite and HRTF-lite are approximations; FDTD is 2D with sponge
  boundaries instead of PML.
- compiler9: no int/float distinction, partial late static binding,
  namespaces parsed but not resolved, no goto, preg is a PCRE subset.
- net9: HPACK without Huffman (rejected loudly), in-memory transport only,
  reflection returns JSON descriptors, no well-known types or TLS.
- ml8: GRU is forward-only, phoneme-to-word mapping is a greedy heuristic,
  formant synth is primitive, no WAV I/O or real speech data.
- db8: synchronous API, string keys/values only, iterators materialize
  results, no compression codec, compaction on the main thread.
- rhythm2: onset detection works on synthesized audio (Goertzel bands,
  not full FFT), render is headless commands only, BPM estimation is
  heuristic and can pick the wrong tempo octave.
