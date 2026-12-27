# Run 23 - pocket, choir, traffic, PawAPL, matrix, vision, search, bakery

Swarm run 23 for TempleOS-paw: 8 clones in parallel, new `src/` directories
only, zero conflicts with runs 1-22. Minimum 20000 real LOC, counted with
`tools/count_real_loc.py` (blank lines and comments do not count).

Lesson applied: games must be visible on the site. This run also updates
`index.html` and `play/games.html` with playable mini versions of the new
bakery game and the run 22 cafe game, linked from the home page.

## Modules (real LOC)

| module | real LOC | what it is |
|---|---:|---|
| pocket | 5971 | PawPocket PP-8 emulator: CPU 256+256 opcodes, video 192x144 tiles/sprites, audio square/wave/noise, DMA, timers, joypad, cartridge mappers + RTC, assembler/disassembler, debugger, savestate, demo ROM |
| compiler16 | 5501 | PawAPL, APL-like array language: right-to-left evaluation, glyphs + ASCII digraphs, dfn, operators, stdlib in the language, formatter, REPL, bytecode subset |
| ml15 | 4673 | vision2: filters, Canny lite, Harris/FAST, Hough, Lucas-Kanade flow, segmentation Otsu/k-means/watershed, CNN lite with backprop, synthetic scenes |
| cad14 | 4290 | traffic engineering: HCM capacity, Webster signals + green wave, queues, CTM/LWR macro, Wardrop assignment, IDM micro, transit, analytic validation |
| daw14 | 4085 | choir2: SATB formant voices F1-F4, PL/EN text to phonemes, glottal source, score compiler, mixer, generated hall IR, WAV/MIDI export |
| net16 | 4059 | Matrix-like chat: event hash chain, rooms/membership, state resolution lite, sync, reactions/edits/threads, E2EE lite (educational), federation lite, client SDK |
| db15 | 3783 | search2: analyzer PL/EN, inverted index, BM25/BM25F, query parser, facets, suggest/spell, hash/TF-IDF vectors + HNSW lite, WAL/snapshot |
| bakery | 3319 | cute bakery sim: sata andagi, clouds, stamps, deer guest, baking quality S-F, customers, economy, quests/festivals, NPC, baker bot, replay hash chain, ASCII/canvas render |

Total: **35681 real LOC** in `src/` (84 files), minimum 20000 exceeded.

## Site update (games visible)

- `play/games.html`: two new playable mini games in the existing tab/canvas
  system - bakery `#bakery` (catch falling sata andagi and stamps in a
  basket, avoid rain) and cafe `#cafe` from run 22 (serve the guest order by
  tapping drinks/cakes in order, patience bar, combo). Existing 8 games kept.
- `index.html`: cards for bakery and cafe in the mini games section, updated
  mini games card description, links to `src/bakery` and `src/cafe` engines.
- Verified headless: script extracted from games.html passes `node --check`,
  all 10 games pass update/draw/press/tap in a fake DOM harness, all hashes
  linked from index. Not yet clicked in a real browser/phone.

## Tests

`node --test tests/run23-*.test.mjs` - all module tests plus e2e smoke
(imports every module, pocket demo frames, PawAPL mean, cad14/net16 demo
scenarios, db15 search, bakery catalog, site visibility of all 10 games).

## Honest gaps

- pocket: per-instruction timing, line-based video rendering, JSON savestate.
- daw14: EN G2P is dictionary + rules, formant cascade Klatt-style, offline.
- cad14: micro simulation is single-link, some HCM formulas simplified,
  static assignment (no DTA).
- compiler16: no complex numbers, no dop operators, bytecode is a subset.
- net16: E2EE/signatures are educational, not production crypto; in-memory.
- ml15: lite versions (grabCut EM, watershed priority-flood), PPM/SVG only.
- db15: in-memory WAL/snapshot, lite stemming, hash embeddings.
- bakery: generous economy balance, mini game balance tuned by feel.
