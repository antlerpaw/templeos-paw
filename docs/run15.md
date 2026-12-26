# TempleOS-paw run 15

Swarm hard, 8 clones in parallel, new `src/` directories only, zero conflicts with runs 1-14, not committed by the coordinator.

## Real LOC

Counter: `python3 ~/workspace/templeos-20k/tools/count_real_loc.py src --fail-under 20000`
Result: **37436 real LOC** in `src/`, 96 files, 6 comment lines and 108 blank lines not counted. Minimum 20000 exceeded by 17436.

| module | real LOC | tests |
|---|---:|---:|
| compiler8 | 7172 | 42 |
| gba | 6100 | 30 |
| db7 | 4874 | 29 |
| ml7 | 4473 | 33 |
| cad6 | 4006 | 40 |
| racing | 3920 | 37 |
| daw6 | 3473 | 27 |
| net8 | 3418 | 38 |

Plus `tests/run15-e2e.test.mjs` (2 tests, imports all modules, PawGo goroutine smoke). Total files: 96 src + 9 tests + this doc = 106.

## Systems

- **gba**: Game Boy Advance emulator, ARM7TDMI ARM+Thumb, memory map, PPU modes 0-5 with BG/sprites/affine/windows/blend, DMA, timers, interrupts, keypad, PSG + DirectSound, cartridge Flash/EEPROM, assembler/disassembler, BIOS SWI in JS, savestate, debugger.
- **daw6**: strings orchestra, Karplus-Strong pizzicato and bowed waveguide, violin/viola/cello/bass sections with divisi, articulations, dynamics, score model, MIDI import/export subset, humanization, convolution hall, mixer, WAV, FFT analysis.
- **cad6**: ray optics, Sellmeier glass catalog, sphere/conic/aspheric/Zernike surfaces, sequential Snell tracing, paraxial ABCD and cardinal points, Seidel aberrations, spot/PSF/MTF, 21 presets, damped least squares optimization, Monte Carlo tolerancing, SVG/CSV/JSON export.
- **compiler8**: PawGo, Go-like language with lexer/parser/type checker, goroutine scheduler on virtual time, channels, select, deadlock detection, sync primitives, context, stdlib, race detector lite, formatter, REPL.
- **net8**: MQTT 3.1.1 + 5.0 wire codec, broker with retained/shared subscriptions/sessions/offline queue/flow control/will/topic alias/auth ACL, client with reconnect and QoS flows, MQTT-SN lite gateway, simulation harness.
- **ml7**: vision ViT, tensor/autograd lite, patch embedding, multi-head attention, transformer encoder, CNN baseline, augmentation, synthetic datasets, AdamW training with mixup/cutmix, metrics, attention rollout, checkpoint and int8 quantization.
- **db7**: OLAP cube, star schema and hierarchies, MOLAP sparse/dense storage, bitmap indexes, HyperLogLog, rollup/drill/slice/dice/pivot, MDX and SQL GROUPING SETS/CUBE/ROLLUP subsets, cuboid lattice materialization, planner, CSV/JSON export.
- **racing**: cute kart racing with sata andagi and clouds, spline and procedural tracks, drift-boost physics, AI personalities with rubber-banding, items, laps/positions, ghost replay, championship, render commands, save/load.

## Honest gaps

- gba: approximate cycle timing, no real BIOS (SWI native, sound-driver SWI stubs), per-pixel PPU is slow, no link cable/GPIO, EEPROM read not exposed via CPU reads, assembler has no literal pools/macros.
- daw6: bowed waveguide is a simplified single-delay model, MIDI articulations use custom CC20, convolution is whole-buffer offline, default render caps players per note.
- cad6: pupil launch approximation, wavefront OPD without reference sphere, some glass coefficients approximate, presets are power-layout designs not diffraction-limited commercial prescriptions.
- compiler8: no generics/goto execution/complex/reflection, sub-slices copy, map iteration sorted, virtual millisecond time, race detector is a heuristic, checker permissive with any.
- net8: no real TCP/TLS/WebSocket transport (injected loopback), MQTT-SN lite, enhanced auth simplified, broker routing iterates sessions, no $SYS tree.
- ml7: 2D autograd with per-sample batch loop, digits-like learning limited by patch size, quantization dequantizes for inference, no real image loading beyond PPM P3.
- db7: query execution scans fact rows with bitmap filtering, MDX/SQL subsets, delete/update rebuild indexes, dense store holds state objects.
- racing: AI tier-2 drift boosts rare, AI internal state re-seeds on load, no audio/network/canvas page by design.
