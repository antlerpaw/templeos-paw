# TempleOS-paw run 4

Run 4 adds eight large self contained modules under `src/`, written in pure
JavaScript ES modules with no dependencies, each with its own test suite.
Counted with `tools/count_real_loc.py`, the new `src/` code is 49557 real
lines (non blank code lines, comments excluded) across 88 files. All suites
together pass 194 of 194 tests:

    node --test tests/run4-*.test.mjs

## Modules

- `src/engine3d/` (4779 lines): software 3D engine. Vectors, matrices,
  quaternions, textures with mipmaps and bilinear or trilinear sampling,
  procedural meshes and an OBJ and MTL loader, cameras with frustum culling,
  Phong, Gouraud and flat lighting with shadow maps, a barycentric
  rasterizer with z-buffer and postprocessing, a scene graph with skeletal
  animation and particles, octree, BSP and BVH picking, and a full renderer
  to a 640x480 framebuffer including a 16 color palette mode.
- `src/daw/` (4910 lines): music DAW. MIDI file parser and writer with tempo
  maps, a sampler with key and velocity zones and loops, subtractive, FM and
  wavetable synths, effects including a convolution reverb with generated
  impulse responses, a piano roll editor with scales, chords and an
  arpeggiator, a mixer with sends and automation, a VST like plugin host,
  offline rendering, WSOLA time stretch, and WAV export.
- `src/webengine/` (8812 lines): a browser engine from scratch. HTML
  tokenizer and parser with error recovery, DOM with events and
  MutationObserver, CSS selectors, a CSS parser with cascade and custom
  properties, block, inline, flex, grid, table and float layout, painting to
  a display list and raster framebuffer, plus navigation history, cookies,
  storage, and form handling. Page JavaScript is parsed but not executed.
- `src/database2/` (6009 lines): a database. B+tree storage on paged files
  with an LRU pager cache and overflow chains, a write ahead log with crash
  recovery, MVCC snapshot isolation, a SQL parser and executor with joins,
  grouping, secondary indexes and a cost based planner, leader follower
  replication with failover, backup, restore, and vacuum.
- `src/pawtools/` (6580 lines): PawLang tooling. A lexer and parser with
  source positions, an LSP server with hover, completion, rename, references
  and diagnostics, an idempotent formatter, a linter with 26 rules, a package
  registry with semver resolution and lockfiles, a documentation generator,
  and a REPL with its own interpreter.
- `src/services/` (5655 lines): OS userspace services. A systemd like init
  with units, dependencies, restart policies and socket activation, cron
  expressions and scheduling, a structured journal with rotation and queries,
  a process supervisor with health checks, a D-Bus like message bus, timers,
  user sessions, and a package service, all on a deterministic virtual clock.
- `src/mmo/` (5761 lines): an MMO game world. Procedural chunks with biomes
  and LOD, an ECS, spatial hashing, movement with anti cheat validation,
  combat with abilities, buffs and threat, an economy with shops, auctions
  and crafting, quests, parties, guilds and chat, snapshot and delta state
  replication, and a deterministic simulation with player bots.
- `src/tls/` (7051 lines): a TLS 1.3 like stack from scratch. SHA-256 and
  SHA-512, HMAC, HKDF, ChaCha20-Poly1305 AEAD, X25519, Ed25519, P-256 ECDSA,
  a strict DER and ASN.1 codec, X.509 like certificates with chain
  verification, the RFC 8446 key schedule, handshake and record layers, PSK
  resumption, HelloRetryRequest, and KeyUpdate. Node crypto is used only in
  tests as an independent cross check. Only the
  TLS_CHACHA20_POLY1305_SHA256 cipher suite and the X25519 group are
  negotiated, and BigInt arithmetic is not constant time, so this is a
  teaching stack rather than a replacement for a reviewed TLS library.

## Tests

Each module has one suite, for example:

    node --test tests/run4-engine3d.test.mjs
    node --test tests/run4-tls.test.mjs

Run all of them with the glob shown at the top of this file.
