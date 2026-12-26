# TempleOS-paw run 9 — RTS game AI (clone slice)

Real JS, no dependencies. Source `src/rts/` (19 files), tests
`tests/run9-rts.test.mjs`, this doc. Honest counter
(non-blank, non-comment lines): **3026 real LOC**.
Tests: `node --test tests/run9-rts.test.mjs` — **28/28 pass** (~7.6 s).

| module | real LOC | what |
|---|---|---|
| game | 474 | 10 Hz deterministic sim, orders, win check |
| economy | 260 | stockpiles, harvest cycle, supply, build orders, production |
| commander | 224 | AI: macro, scouting, waves, defense, difficulty |
| combat | 206 | damage matrix, targeting, projectiles, focus fire, kiting |
| grid | 200 | terrain/cost/LOS, procedural symmetric maps |
| flowfield | 181 | Dijkstra integration + vector field, A*, smoothing, cache |
| units | 176 | 8 unit types, steering/separation, effects, spatial hash |
| formation | 169 | 7 formations, Hungarian slot assignment, cohesion |
| abilities | 156 | mana/cooldowns, AoE/buff/blink, autocast |
| analytics | 141 | APM, economy report, heatmap, Elo ladder |
| squads | 129 | control groups, auto-split, retreat/regroup |
| fog | 129 | per-player visibility/explored, last-seen ghosts |
| maps | 120 | validation, chokepoints, expansions, rush distance |
| replay | 103 | command log, hash chain, verify, desync bisector |
| scenarios | 99 | AI-vs-AI match/tournament, arena battles |
| upgrades | 97 | research queue, applying/spawn bonuses |
| rng | 75 | seeded RNG, FNV hashing |
| objectives | 69 | annihilation/score/king-of-hill/survival |
| index | 18 | re-exports |

## Systems
- **Movement**: one Dijkstra flow field per goal (LRU cache, invalidated on
  building placement/destruction) steers whole armies; bilinear sampling,
  blend to personal formation slot near the goal. A* + string-pulling for
  singles. Steering = seek/arrive + separation + terrain slide, stuck
  detection (harvesters switch nodes when walled off).
- **Formations**: line/box/wedge/column/circle/echelon/phalanx, role-aware
  Hungarian assignment (melee front, ranged rear, siege last), anchor
  controller that throttles for stragglers.
- **Economy**: gold/wood, carry-10 harvest cycle with dropoffs, supply from
  town hall/farms, tech tree (barracks→archery→stable/workshop/temple),
  production queues with cancel/refund, research upgrades applied to
  existing and future units. Build orders: rush/boom/turtle/tech.
- **Fog of war**: per-player visible/explored grids, terrain LOS blocking
  (forest/mountain), high-ground sight bonus, last-seen building ghosts,
  scout-target = least-explored region. Commander only receives the
  fog-filtered view — no map hack.
- **Combat**: damage-type × armor-class matrix (pierce>light, siege>
  fortified, magic>units), armor diminishing returns, homing projectiles,
  splash falloff, charge bonus, high-ground bonus, targeting policies
  (nearest/lowest-HP/threat/workers-first/buildings-last), focus-fire
  assignment that avoids overkill, ranged kiting, medic healing, mage/medic
  autocast (fireball clusters, heal wave), veterancy XP.
- **AI commander**: worker allocation ratio, build-order runner, counter-
  composition production, supply-block prevention, placement scoring that
  keeps buildings off resource lines, expansion to new gold, scouting,
  attack waves gated by engagement verdict, base defense + worker flee,
  retreat when outmatched. Difficulty easy/normal/hard/insane scales
  reaction time, worker/army targets, aggression, scouting, mistakes —
  not hidden information.
- **Replay/determinism**: fixed 0.1 s tick, seeded RNG, sorted entity
  iteration, command log + state hash every 10 ticks (quantized floats,
  FNV). `verifyReplay` re-simulates and compares every hash; tampering is
  caught and `firstDivergence` bisects desyncs.

## Evidence
- Full AI match, seed 42, hard vs normal: winner player 0 at **7.88 min**
  (4725 ticks), gathered 7800 gold vs 5270, K/D 49/2 vs 2/23, one attack
  wave decided it. Replay: 1053 commands, 473 hashes, 94 KB JSON,
  verifies clean.
- Arena counters resolve: cavalry 6 beats archers 10; infantry+archers
  beats pure infantry at similar cost.
- Determinism test: same seed + commander commands twice → identical hash;
  replay re-simulation matches 60+ recorded hashes; flipped hash detected.

## Known gaps
- Defender AI spams harvest re-assignments while fleeing (987 commands vs
  attacker's 66) and rebuilds farms/towers under fire; needs order
  de-duplication and a "base under attack, stop building" rule.
- No naval/air units, no transports, no cliffs/ramps beyond height bonus.
- Commander micro is squad-level (retreat/regroup); no per-unit focus-fire
  or split-vs-splash micro except autocast.
- Flow field is per-goal-cell; very large maps (256+) would want
  hierarchical fields. Sim is ~2 ms/tick at ~40 units (fog LOS dominates).
- No rendering/UI in this slice — headless sim + minimap ASCII only.
