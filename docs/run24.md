# Run 24

Swarm run 24: micro emulator, daw15 piano2, cad15 water2, compiler17 PawScheme, net17 WebRTC2, ml16 RL2, db16 cache2, garden cute game.

New rule (Ivi, 2026-12-27): nothing headless. Every module has a playable/usable browser page in `play/` importing the real engine from `src/` (no mini stand-ins), mobile buttons/canvas/UI, and `index.html` links all of them:

- `play/micro.html` - PawMicro-16 emulator, canvas 160x144, touch pad
- `play/daw15.html` - physical piano, touch keys, sustain/soft pedals, presets, demo songs
- `play/cad15.html` - water engineering calculator, sliders, hydrograph/channel canvases
- `play/compiler17.html` - PawScheme REPL, evaluator/VM/differential modes
- `play/net17.html` - WebRTC2 peers, connect/data-channel/stats, canvas frames
- `play/ml16.html` - RL2 GridWorld/CartPole, train/play, reward chart
- `play/db16.html` - cache2 console, examples, stats/keys panels, localStorage snapshot
- `play/garden.html` - full garden game on the real engine, canvas, tools, shop/quests/stamps

Pages use ES modules, so serve over http (not file://).

Real LOC and tests are verified by the coordinator report. Zero conflicts with runs 1-23: new src directories only. `play/games.html` keeps the earlier mini games; garden also has the full page above.
