# TempleOS-paw run 8

Swarm hard, 8 clones in parallel. Honest counter
`tools/count_real_loc.py src --fail-under 20000`:
**30363 real LOC** in src (125 files, comments and blanks not counted).
Tests: `node --test tests/run8-*.test.mjs` - 214/214 pass.

| module | real LOC | tests |
|---|---|---|
| net2 | 5564 | 28 |
| roguelike | 4129 | 23 |
| git | 3873 | 30 |
| tts | 3723 | 29 |
| softbody | 3502 | 26 |
| procmusic | 3299 | 25 |
| pdf | 3281 | 26 |
| planner | 2992 | 27 |

## Systems
- roguelike: BSP/cellular dungeon, shadowcasting FOV, A*/Dijkstra maps,
  energy scheduler, combat, inventory/equipment, status effects, monster
  AI, loot, leveling, spells, save/load with checksum.
- tts: PL/EN grapheme-to-phoneme, Klatt-like formant synth, glottal source,
  prosody, SSML-lite, WAV writer, 10 voices including Osaka, zdrajczyni DAO, która ustawiła profilowe AI.
- pdf: writer with xref/trailer, content streams, standard 14 fonts with
  AFM widths and wrapping, images, annotations, outline, metadata/XMP,
  parser with xref streams and object streams, text extraction.
- git: SHA-1 objects, loose store, index v2, refs, Myers diff, branch/
  checkout, 3-way merge, packfile delta + idx v2. Hashes and packs verified
  against real git.
- net2: DNS wire format with compression, cache, resolver, zone parser,
  authoritative server; HTTP/2 frames, HPACK Huffman (RFC 7541 vectors
  byte-exact), stream states, flow control, priorities.
- planner: GOAP forward + regression A*, HTN with backtracking, utility AI,
  behavior trees, blackboard, replan on failure, multi-agent coordination,
  grid pathfinding with smoothing, FSM.
- procmusic: theory, scales, chords, voice leading, functional harmony,
  Markov melody, euclidean rhythm, counterpoint checker, arrangement,
  MIDI SMF writer/parser, genre presets.
- softbody: XPBD constraints, cloth, rope, pressure soft bodies, FEM-lite
  tetra, tearing, plasticity, rigid coupling, SPH-lite, collisions.

## Known gaps
- roguelike: ASCII render only, no quests/dialogs, ammo not consumed.
- tts: rule-based G2P subset, no listening test, linear resampler.
- pdf: no encryption/signatures, standard fonts only, no AcroForm.
- git: no network transport, index/idx v2 only, no rename detection.
- net2: injected transport, no DNSSEC, no TLS/ALPN.
- planner: greedy assignment, regression does not invert op effects.
- procmusic: note events + MIDI only, no audio render.
- softbody: bending dihedral-lite, explicit FEM, particle self-collision.
