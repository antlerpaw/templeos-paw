# TempleOS-paw run 12

Swarm hard, 8 clones in parallel, no commit from this staging tree.
New directories only, zero conflicts with run 1-11:
`src/nes`, `src/daw3`, `src/cad3d`, `src/compiler5`, `src/net5`,
`src/ml4`, `src/db4`, `src/towerdefense`, plus `tests/run12-*.test.mjs`.

## Real LOC (honest counter)

`python3 ~/workspace/templeos-20k/tools/count_real_loc.py src --fail-under 20000`

- src TOTAL: 34884 real LOC, 118 files, 4 comment lines and 676 blank not counted
- compiler5 5671, daw3 5031, ml4 4928, net5 4619, cad3d 4110,
  db4 3846, nes 3469, towerdefense 3210
- minimum 20000 exceeded by 14884

## Modules

- nes: 6502 CPU official opcodes, PPU scanline rendering, APU pulse/triangle/noise/DMC, NROM/MMC1/UxROM, iNES, assembler, disassembler, savestate.
- daw3: sampler zones/velocity/round-robin, loops, sinc resampling, WSOLA stretch, granular, slice detection, WAV and SFZ, MIDI, effects, mixer automation, offline render, presets, undo.
- cad3d: B-rep-lite solids, extrude/revolve/loft/sweep, SDF CSG, marching tetrahedra, STL/OBJ/PLY, sketch constraint solver, parametric feature tree, assembly interference, section clipping, SVG render.
- compiler5: PawML Haskell-like language, Hindley-Milner, type classes, ADT, pattern matching, lazy evaluation with infinite lists, stdlib in-language, REPL.
- net5: BGP-4 wire codec, FSM, RIB, full best-path, route policies, confederation-lite, flap damping, prefix trie, multi-router convergence simulation.
- ml4: GridWorld/CartPole/MountainCar/Pendulum, bandits, MDP solvers, Q/SARSA/Double/Dyna/TD(lambda), DQN-lite, REINFORCE, actor-critic, PPO-lite.
- db4: time-series DB, Gorilla compression, WAL recovery, tag index, query language with group-by-time and fill, downsampling, retention, anomaly detection, Holt-Winters forecast, snapshot.
- towerdefense: deterministic TD, A* mazing with anti-block, 8 towers, upgrade trees, status effects, procedural waves and bosses, abilities, replay checksum, auto-player bot.

## Known gaps (honest)

- nes: unofficial opcodes throw, four-screen approximated, sprite evaluation per scanline not per dot, APU frame timing approximate.
- daw3: preset synthesis slow, granular allocations per sample, no SFZ curve section.
- cad3d: marching tetrahedra instead of classic marching cubes, fillet/chamfer are SDF approximations, section cap assumes convex-ish profile.
- compiler5: signatures not checked for over-generality, single-parameter classes, layout-lite limits, IO lite.
- net5: no real TCP socket (virtual clock simulation), extended community and ADD-PATH not decoded semantically.
- ml4: DQN on CartPole not in tests (unstable/slow in probe), Monte Carlo weak on lava maze.
- db4: query-lite without OR/joins, non-numeric fields outside chunks, WAL in-memory by default.
- towerdefense: balance on the easy side (bot clears 10 waves, 0 leaks), particles not wired into simulation tick.
