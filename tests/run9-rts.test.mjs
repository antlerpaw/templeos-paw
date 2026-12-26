import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as rts from '../src/rts/index.mjs';
const { Rng, Grid, TILE, generateMap, computeFlowField, FlowFieldCache, astar, smoothPath, pathLength,
  formationSlots, localSlots, assignSlots, hungarian, FormationController, createUnit, SpatialHash,
  Economy, BUILDING_TYPES, BuildOrderRunner, queueProduction, tickProduction, techAvailable,
  FogOfWar, VIS, effectiveDamage, chooseTarget, assignFocusFire, counterComposition, kiteDirection,
  Commander, DIFFICULTIES, CommandLog, verifyReplay, replayStats, firstDivergence,
  Game, createSkirmish, runMatch, arenaBattle, castAbility, canCast, autocastDecision,
  validateMap, mapReport, findChokepoints, findExpansions, analyzeMatch, Ladder, eloUpdate,
  SquadManager, researchOptions, queueResearch, tickResearch, applyUpgradeToArmy,
  checkObjective, scorePlayer, survivalWave, mapFairness } = rts;

test('rng deterministic + fork + serialize', () => {
  const a = new Rng(42), b = new Rng(42);
  assert.deepEqual([a.next(), a.next(), a.int(1, 100)], [b.next(), b.next(), b.int(1, 100)]);
  const c = Rng.deserialize(a.serialize());
  assert.equal(c.next(), a.next());
  assert.notEqual(new Rng(1).fork('x').next(), new Rng(1).fork('y').next());
  assert.equal(new Rng(7).shuffle([1,2,3,4]).length, 4);
});

test('map generation: connected, fair, resources both sides', () => {
  for (const style of ['plain', 'river', 'choke', 'forest']) {
    const g = generateMap(11, 64, 64, style);
    const fair = mapFairness(g);
    assert.equal(fair.connected, true, style);
    assert.ok(fair.goldA > 0 && fair.goldB > 0, style);
    assert.equal(validateMap(g).ok, true, `${style}: ${validateMap(g).problems}`);
  }
});

test('grid placement, occupancy, LOS, nearest passable', () => {
  const g = new Grid(20, 20);
  g.fillRect(5, 5, 5, 10, TILE.MOUNTAIN);
  assert.equal(g.passable(5, 7), false);
  assert.equal(g.lineOfSight(2, 7, 9, 7), false);
  assert.equal(g.lineOfSight(2, 2, 9, 2), true);
  assert.ok(g.canPlace(10, 10, 3, 3));
  g.occupy(10, 10, 3, 3, 99);
  assert.equal(g.canPlace(11, 11, 2, 2), false);
  g.vacate(99);
  assert.ok(g.canPlace(11, 11, 2, 2));
  assert.ok(g.nearestPassable(5, 7));
});

test('flow field routes around wall, cache hits', () => {
  const g = new Grid(30, 30);
  g.fillRect(15, 0, 15, 24, TILE.MOUNTAIN); // gap at bottom
  const f = computeFlowField(g, [{ x: 25, y: 15 }]);
  assert.ok(f.reachable(5, 15));
  assert.ok(f.distanceAt(5, 15) > 20); // detour, not straight line
  const path = f.tracePath(5.5, 15.5);
  assert.ok(path.length > 5);
  assert.ok(Math.hypot(path.at(-1).x - 25.5, path.at(-1).y - 15.5) < 2);
  const cache = new FlowFieldCache(g);
  cache.get(25, 15); cache.get(25, 15);
  assert.equal(cache.hits, 1); assert.equal(cache.misses, 1);
  cache.invalidate(); cache.get(25, 15);
  assert.equal(cache.misses, 2);
});

test('astar + smoothing shorter-or-equal, no corner cutting', () => {
  const g = generateMap(3, 48, 48, 'river');
  const p = astar(g, 8, 8, 39, 39);
  assert.ok(p && p.length > 2);
  const s = smoothPath(g, p);
  assert.ok(s.length <= p.length);
  assert.ok(pathLength(s) <= pathLength(p) + 0.001);
  const blocked = new Grid(10, 10);
  blocked.fillRect(5, 0, 5, 9, TILE.WATER);
  assert.equal(astar(blocked, 2, 5, 8, 5), null);
});

test('formations: slot counts, shapes, facing rotation', () => {
  for (const type of rts.FORMATIONS) assert.equal(localSlots(type, 17).length, 17, type);
  const line = formationSlots('line', 5, { x: 10, y: 10 }, 0);
  assert.ok(Math.max(...line.map(s => s.x)) - Math.min(...line.map(s => s.x)) < 0.01); // facing +x => line is vertical
  const wedge = localSlots('wedge', 6);
  assert.equal(wedge[0].role, 'tip');
  const circle = localSlots('circle', 8);
  const radii = circle.map(s => Math.hypot(s.x, s.y));
  assert.ok(Math.max(...radii) - Math.min(...radii) < 0.01);
});

test('hungarian assignment is optimal', () => {
  const cost = [[9, 2, 7], [6, 4, 3], [5, 8, 1]];
  const a = hungarian(cost);
  const total = a.reduce((s, col, row) => s + cost[row][col], 0);
  assert.equal(total, 9); // 2+6+1
  const units = [createUnit('infantry', 0, 0, 0), createUnit('archer', 0, 10, 0)];
  const slots = [{ x: 10, y: 0, role: 'rear' }, { x: 0, y: 0, role: 'front' }];
  const pairs = assignSlots(units, slots, { roleAware: true });
  assert.equal(pairs.find(p => p.unit.type === 'infantry').slot.role, 'front');
});

test('formation controller advances anchor, throttles for stragglers', () => {
  const units = Array.from({ length: 6 }, (_, i) => createUnit('infantry', 0, i, 0));
  const fc = new FormationController('box');
  fc.setGoal(units, { x: 30, y: 0 });
  const pairs = fc.update(units, 0.5);
  assert.equal(pairs.length, 6);
  assert.ok(fc.anchor.x > 2);
  assert.equal(fc.arrived(), false);
});

test('units: effects, spatial hash, veterancy', () => {
  const u = createUnit('infantry', 0, 5, 5);
  rts.applyEffect(u, { kind: 'slow', duration: 2, magnitude: 0.5 });
  assert.equal(rts.speedMultiplier(u), 0.5);
  rts.applyEffect(u, { kind: 'poison', duration: 3, magnitude: 5 });
  const hp = u.hp;
  rts.tickEffects(u, 1);
  assert.equal(u.hp, hp - 5);
  assert.equal(rts.gainXp(u, 150), true);
  assert.equal(u.level, 2);
  const hash = new SpatialHash(4);
  hash.rebuild([u, createUnit('archer', 1, 6, 5), createUnit('archer', 1, 30, 30)]);
  assert.equal(hash.query(5, 5, 3).length, 2);
});

test('economy: spend/refund/supply/income/time-to-afford', () => {
  const eco = new Economy({ gold: 100, wood: 50 });
  assert.ok(eco.canAfford({ gold: 80 }));
  assert.equal(eco.spend({ gold: 200 }), false);
  assert.ok(eco.spend({ gold: 80, wood: 20 }));
  assert.equal(eco.stock.gold, 20);
  eco.refund({ gold: 80 }, 0.5);
  assert.equal(eco.stock.gold, 60);
  eco.deposit('gold', 120, 100);
  assert.equal(eco.incomeRate.gold, 120);
  assert.ok(eco.timeToAfford({ gold: 300 }) > 0);
  eco.supplyCap = 10; eco.supplyUsed = 10;
  assert.equal(eco.canTrain('worker'), false);
});

test('build orders progress and tech gates', () => {
  const runner = new BuildOrderRunner('rush');
  const state = { supplyUsed: 8, hasBuilding: () => false, countUnit: () => 0, armySize: 0 };
  assert.equal(runner.nextAction(state).action, 'train');
  assert.equal(techAvailable('stable', ['townHall']), false);
  assert.equal(techAvailable('stable', ['barracks']), true);
  assert.ok(rts.BUILD_ORDERS.boom.length >= 5);
});

test('production queue: cost, supply, completion, cancel refund', () => {
  const game = createSkirmish(5);
  const th = game.buildingsOf(0)[0];
  const eco = game.economies.get(0);
  const goldBefore = eco.stock.gold;
  assert.equal(queueProduction(th, 'worker', eco).ok, true);
  assert.equal(eco.stock.gold, goldBefore - 50);
  assert.equal(tickProduction(th, 13), 'worker');
  queueProduction(th, 'worker', eco);
  assert.equal(rts.cancelProduction(th, 0, eco), true);
  assert.equal(queueProduction(th, 'cavalry', eco).ok, false); // wrong building
});

test('fog of war: visible/explored/ghosts/filter', () => {
  const fog = new FogOfWar(40, 40, [0, 1]);
  fog.update([{ owner: 0, x: 10, y: 10, sight: 6 }]);
  assert.equal(fog.stateAt(0, 10, 10), VIS.VISIBLE);
  assert.equal(fog.stateAt(0, 35, 35), VIS.UNEXPLORED);
  assert.equal(fog.isVisible(1, 10, 10), false);
  const enemy = { id: 77, owner: 1, type: 'infantry', x: 11, y: 10, hp: 100 };
  const hidden = { id: 78, owner: 1, type: 'infantry', x: 35, y: 35, hp: 100 };
  assert.deepEqual(fog.filterVisible(0, [enemy, hidden]).map(e => e.id), [77]);
  fog.recordSeen(0, [enemy], 10);
  fog.update([{ owner: 0, x: 30, y: 30, sight: 4 }]); // move away
  assert.equal(fog.stateAt(0, 10, 10), VIS.EXPLORED);
  const ghosts = fog.ghosts(0, 20);
  assert.equal(ghosts.length, 1);
  assert.equal(ghosts[0].age, 10);
  assert.ok(fog.exploredFraction(0) > fog.visibleFraction(0));
  assert.ok(fog.scoutTarget(0, new Rng(1)));
  assert.ok(fog.minimap(0, [enemy]).includes('\n'));
});

test('combat damage matrix counters', () => {
  const archer = createUnit('archer', 0, 0, 0);
  const infantry = createUnit('infantry', 1, 3, 0);
  const worker = createUnit('worker', 1, 3, 0);
  assert.ok(effectiveDamage(archer, worker) > effectiveDamage(archer, infantry)); // pierce vs light
  const siege = createUnit('siege', 0, 0, 0);
  const hall = { hp: 1500, armor: 5, armorClass: 'fortified', x: 5, y: 0, radius: 2, alive: true, owner: 1, isBuilding: true };
  assert.ok(effectiveDamage(siege, hall) > effectiveDamage(archer, hall) * 3);
  assert.ok(rts.timeToKill(infantry, worker) < rts.timeToKill(worker, infantry));
});

test('targeting policies + focus fire avoids overkill', () => {
  const me = createUnit('infantry', 0, 0, 0);
  const near = createUnit('infantry', 1, 2, 0);
  const weak = createUnit('archer', 1, 4, 0); weak.hp = 5;
  const worker = createUnit('worker', 1, 5, 0);
  assert.equal(chooseTarget(me, [near, weak], 'nearest').id, near.id);
  assert.equal(chooseTarget(me, [near, weak], 'lowestHp').id, weak.id);
  assert.equal(chooseTarget(me, [near, worker], 'workersFirst').id, worker.id);
  const attackers = Array.from({ length: 6 }, (_, i) => createUnit('archer', 0, i, 0));
  const targets = [createUnit('infantry', 1, 5, 0), createUnit('infantry', 1, 6, 0)];
  targets[0].hp = 10;
  const assign = assignFocusFire(attackers, targets);
  const onWeak = [...assign.values()].filter(id => id === targets[0].id).length;
  assert.ok(onWeak < attackers.length, 'not everyone overkills the weak target');
});

test('counter composition + kiting + engagement', () => {
  const mix = counterComposition({ archer: 10 });
  assert.ok(mix.cavalry > 0.3);
  const archer = createUnit('archer', 0, 0, 0);
  const foe = createUnit('infantry', 1, 1.5, 0);
  assert.equal(kiteDirection(archer, foe).mode, 'retreat');
  assert.equal(kiteDirection(archer, createUnit('infantry', 1, 5.8, 0)).mode, 'fire');
  const verdict = rts.engagementVerdict([createUnit('cavalry', 0, 0, 0)], [createUnit('worker', 1, 3, 0)]);
  assert.equal(verdict.verdict, 'crush');
});

test('abilities: mana, cooldown, AoE, autocast', () => {
  const mage = rts.initCaster(createUnit('mage', 0, 10, 10));
  const foes = [createUnit('infantry', 1, 14, 10), createUnit('infantry', 1, 14.5, 10), createUnit('infantry', 1, 30, 30)];
  const entities = [mage, ...foes];
  assert.equal(canCast(mage, 'fireball', foes[0]).ok, true);
  const res = castAbility(mage, 'fireball', foes[0], entities);
  assert.ok(res.ok && res.totalDamage > 40 && res.hitIds.length >= 2);
  assert.equal(canCast(mage, 'fireball', foes[0]).reason, 'cooldown');
  const medic = rts.initCaster(createUnit('medic', 0, 10, 12));
  const wounded = createUnit('infantry', 0, 11, 12); wounded.hp = 30;
  const wounded2 = createUnit('infantry', 0, 11.5, 12); wounded2.hp = 40;
  const decision = autocastDecision(medic, [medic, wounded, wounded2]);
  assert.equal(decision.ability, 'healWave');
  const heal = castAbility(medic, 'healWave', wounded, [medic, wounded, wounded2]);
  assert.ok(heal.totalHealing > 50);
  assert.equal(canCast(mage, 'healWave', wounded).ok, false);
});

test('research queue + applying upgrades', () => {
  const game = createSkirmish(9);
  const barracks = game.addBuilding('barracks', 0, 14, 14, { complete: true });
  const eco = game.economies.get(0);
  eco.stock.gold = 1000; eco.stock.wood = 1000;
  assert.ok(researchOptions(['barracks'], new Set()).some(o => o.name === 'weapons1'));
  assert.equal(queueResearch(barracks, 'weapons1', eco, eco.upgrades).ok, true);
  assert.equal(queueResearch(barracks, 'armor1', eco, eco.upgrades).ok, false); // busy
  assert.equal(tickResearch(barracks, 41), 'weapons1');
  const inf = createUnit('infantry', 0, 0, 0);
  const dmg = inf.damage;
  applyUpgradeToArmy([inf], [], 'weapons1');
  applyUpgradeToArmy([inf], [], 'weapons1'); // idempotent
  assert.equal(inf.damage, dmg + 1);
});

test('squads: auto-split, retreat/regroup decisions', () => {
  const units = [
    ...Array.from({ length: 6 }, (_, i) => createUnit('infantry', 0, i, 0)),
    ...Array.from({ length: 4 }, (_, i) => createUnit('cavalry', 0, i, 3)),
    createUnit('siege', 0, 0, 6), createUnit('worker', 0, 0, 9),
  ];
  const byId = new Map(units.map(u => [u.id, u]));
  const mgr = new SquadManager(0);
  const squads = mgr.autoSplit(units);
  assert.ok(squads.length >= 2);
  assert.ok(squads.some(s => s.role === 'harass'));
  const main = squads.find(s => s.role === 'main');
  main.members(byId).forEach(u => { u.hp = u.maxHp * 0.15; });
  const foes = Array.from({ length: 10 }, (_, i) => createUnit('cavalry', 1, i, 2));
  assert.equal(main.shouldRetreat(byId, foes), true);
  assert.ok(main.summary(byId).size > 0);
});

test('map analysis: chokepoints on choke map, expansions, report', () => {
  const g = generateMap(21, 64, 64, 'choke');
  const chokes = findChokepoints(g);
  assert.ok(chokes.length >= 1);
  const expansions = findExpansions(g);
  assert.ok(expansions.length >= 4);
  assert.ok(expansions.some(e => e.isMain));
  const report = mapReport(generateMap(21, 64, 64, 'river'));
  assert.equal(report.validation.ok, true);
  assert.ok(report.rush.tiles > 30);
  assert.ok(rts.symmetryScore(g) > 0.5);
});

test('game e2e: harvest economy grows stockpile', () => {
  const game = createSkirmish(42);
  const workers = game.unitsOf(0).filter(u => u.type === 'worker');
  game.step([{ player: 0, kind: 'harvest', unitIds: workers.map(u => u.id), resourceKind: 'gold' }]);
  for (let i = 0; i < 600; i++) game.step([]);
  assert.ok(game.economies.get(0).gathered.gold >= 400, `gathered ${game.economies.get(0).gathered.gold}`);
});

test('game e2e: build barracks, train infantry, attack-move kills', () => {
  const game = createSkirmish(42);
  game.economies.get(0).stock.gold = 2000; game.economies.get(0).stock.wood = 1000;
  const worker = game.unitsOf(0).find(u => u.type === 'worker');
  const res = game.applyCommand({ player: 0, kind: 'build', unitIds: [worker.id], building: 'barracks', x: 14, y: 6 });
  assert.equal(res.ok, true);
  for (let i = 0; i < 500 && !game.buildings.get(res.buildingId)?.complete; i++) game.step([]);
  assert.equal(game.buildings.get(res.buildingId).complete, true);
  game.applyCommand({ player: 0, kind: 'train', buildingId: res.buildingId, unit: 'infantry' });
  for (let i = 0; i < 250; i++) game.step([]);
  assert.ok(game.unitsOf(0).some(u => u.type === 'infantry'));
  assert.equal(game.stats.get(0).buildingsBuilt, 1);
});

test('game: formation move arrives together-ish', () => {
  const game = new Game({ seed: 2, setup: false, w: 48, h: 48 });
  game.grid.fillRect(0, 0, 47, 47, 0); game.grid.resourceNodes = [];
  const units = Array.from({ length: 12 }, (_, i) => game.addUnit('infantry', 0, 5 + (i % 4), 20 + Math.floor(i / 4)));
  game.step([{ player: 0, kind: 'move', unitIds: units.map(u => u.id), x: 38, y: 24, formation: 'wedge' }]);
  for (let i = 0; i < 400; i++) game.step([]);
  const arrived = game.unitsOf(0).filter(u => Math.hypot(u.x - 38, u.y - 24) < 5).length;
  assert.ok(arrived >= 10, `arrived ${arrived}/12`);
});

test('arena battles resolve with plausible counters', () => {
  const r1 = arenaBattle({ a: { infantry: 10, archer: 5 }, b: { infantry: 12 } });
  assert.notEqual(r1.winner, null);
  const r2 = arenaBattle({ a: { cavalry: 6 }, b: { archer: 10 } });
  assert.equal(r2.winner, 0); // cavalry runs down archers
  const r3 = arenaBattle({ a: { infantry: 8 }, b: { infantry: 8 } });
  assert.notEqual(r3.winner, null);
});

test('commander difficulties scale and emit legal commands', () => {
  assert.ok(DIFFICULTIES.insane.reactionTime < DIFFICULTIES.easy.reactionTime);
  assert.ok(DIFFICULTIES.hard.workerTarget > DIFFICULTIES.easy.workerTarget);
  const game = createSkirmish(42);
  const commander = new Commander(0, 'hard', { buildOrder: 'boom' });
  let issued = 0;
  for (let i = 0; i < 900; i++) {
    const cmds = commander.think(game.viewFor(0), 0.1);
    issued += cmds.length;
    game.step(cmds);
  }
  assert.ok(issued > 5);
  assert.ok(game.economies.get(0).gathered.gold > 200, 'commander economy works');
  assert.ok(game.buildingsOf(0).length >= 2, 'commander builds');
  assert.ok(commander.summary().commandsIssued > 0);
});

test('AI vs AI match progresses (3 min) with economy + army', () => {
  const r = runMatch({ seed: 42, maxTicks: 1800, difficultyA: 'hard', difficultyB: 'normal' });
  assert.ok(r.snapshot.players[0].economy.gathered.gold > 500);
  assert.ok(r.snapshot.players[1].economy.gathered.gold > 500);
  assert.ok(r.snapshot.players[0].units + r.snapshot.players[1].units > 15);
  const analysis = analyzeMatch(r);
  assert.ok(analysis.summary.includes('gathered'));
});

test('determinism: same seed + commands => same hash; replay verifies', () => {
  const run = () => {
    const game = createSkirmish(123);
    const log = new CommandLog(123, { mapStyle: 'plain' });
    const commander = new Commander(0, 'normal', { buildOrder: 'boom' });
    for (let i = 0; i < 700; i++) {
      const cmds = commander.think(game.viewFor(0), 0.1);
      log.record(game.tick, cmds);
      game.step(cmds);
      if (game.tick % 10 === 0) log.recordHash(game.tick, game.hashState());
    }
    return { game, log };
  };
  const a = run(), b = run();
  assert.equal(a.game.hashState(), b.game.hashState());
  const parsed = CommandLog.parse(a.log.serialize());
  const verified = verifyReplay(parsed, (seed, meta) => createSkirmish(seed, { mapStyle: meta.mapStyle }));
  assert.equal(verified.ok, true, JSON.stringify(verified.mismatches));
  assert.ok(verified.checked >= 60);
  const stats = replayStats(parsed);
  assert.ok(stats.commands > 0 && stats.checksum.length === 8);
  // tampered replay diverges
  const tampered = CommandLog.parse(a.log.serialize());
  tampered.hashes[5].hash = 'deadbeef';
  assert.equal(firstDivergence(a.log, tampered), tampered.hashes[5].tick);
  const bad = verifyReplay(tampered, (seed, meta) => createSkirmish(seed, { mapStyle: meta.mapStyle }));
  assert.equal(bad.ok, false);
});

test('objectives + analytics + ladder', () => {
  const game = createSkirmish(42);
  assert.equal(checkObjective(game, 'destroyBase').winner, undefined);
  assert.ok(scorePlayer(game, 0) > 0);
  assert.equal(checkObjective(game, 'survival', { surviveSeconds: 0 }).winner, 0);
  const wave = survivalWave(5, new Rng(1));
  assert.ok(wave.total > 10 && wave.composition.siege >= 1);
  const ladder = new Ladder();
  ladder.record('osaka', 'cwel', 'osaka');
  ladder.record('osaka', 'cwel', 'osaka');
  assert.equal(ladder.standings()[0].name, 'osaka');
  assert.ok(ladder.standings()[0].rating > 1200);
  assert.ok(eloUpdate(1200, 1200, 1).a > 1200);
  const heat = rts.heatmap([{ x: 10, y: 10 }, { x: 11, y: 10 }], 64, 64);
  assert.equal(heat.hottest.count, 2);
});
