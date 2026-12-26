import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  Rng, Tile, TileMap, generateVillageMap, findPath, pathCost, validatePath,
  smoothPath, simplifyCollinear, PathCache, PathFollower,
  Inventory, Market, OfferBook, executeTrade, ITEMS,
  PROFESSIONS, Npc, phaseForHour, hourOfTick, levelForXp,
  ReputationSystem, reputationTier, priceModifierFor,
  Grammar, villageGrammar, evaluateCondition, DialogueSession,
  ConversationMemory, QuestType, QuestState, QuestGenerator, QuestLog,
  VillageSimulation,
} from '../src/npc/index.mjs';

function openMap(w = 12, h = 12) {
  return new TileMap(w, h, Tile.PATH);
}

test('rng is deterministic and forked streams differ', () => {
  const a = new Rng('seed-1');
  const b = new Rng('seed-1');
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  const fork = new Rng('seed-1').fork('other');
  assert.notEqual(fork.next(), seqA[0]);
  const rng = new Rng(42);
  for (let i = 0; i < 200; i += 1) {
    const value = rng.int(3, 7);
    assert.ok(value >= 3 && value <= 7);
  }
});

test('A* finds optimal straight path on open ground', () => {
  const map = openMap();
  const result = findPath(map, { x: 0, y: 0 }, { x: 5, y: 0 }, { diagonal: false });
  assert.ok(result);
  assert.equal(result.cells.length, 6);
  assert.equal(result.cost, 5);
  assert.deepEqual(result.cells[0], { x: 0, y: 0 });
  assert.deepEqual(result.cells.at(-1), { x: 5, y: 0 });
});

test('A* routes around a wall through the only gap', () => {
  const map = openMap(11, 11);
  for (let y = 0; y < 11; y += 1) {
    if (y !== 7) map.set(5, y, Tile.WALL);
  }
  const result = findPath(map, { x: 1, y: 5 }, { x: 9, y: 5 });
  assert.ok(result);
  assert.ok(result.cells.some((c) => c.x === 5 && c.y === 7));
  assert.equal(validatePath(map, result.cells).ok, true);
});

test('A* prefers cheap terrain over mud shortcut', () => {
  const map = openMap(9, 5);
  // Direct row is mud; detour rows are path. Mud cost 2.9 vs detour +2.
  for (let x = 1; x < 8; x += 1) map.set(x, 2, Tile.MUD);
  const result = findPath(map, { x: 0, y: 2 }, { x: 8, y: 2 }, { diagonal: false });
  assert.ok(result);
  const mudCells = result.cells.filter((c) => map.get(c.x, c.y) === Tile.MUD);
  assert.equal(mudCells.length, 0);
  assert.ok(result.cost < 7 * 2.9);
  assert.ok(Math.abs(result.cost - pathCost(map, result.cells)) < 1e-9);
});

test('A* returns null when goal is sealed', () => {
  const map = openMap(9, 9);
  for (let y = 3; y <= 5; y += 1) {
    for (let x = 3; x <= 5; x += 1) {
      if (!(x === 4 && y === 4)) map.set(x, y, Tile.WALL);
    }
  }
  const result = findPath(map, { x: 0, y: 0 }, { x: 4, y: 4 }, { goalSnapRadius: 0 });
  assert.equal(result, null);
});

test('dynamic obstacles block and reroute paths', () => {
  const map = openMap(7, 7);
  const before = findPath(map, { x: 0, y: 3 }, { x: 6, y: 3 }, { diagonal: false });
  assert.equal(before.cost, 6);
  for (let y = 0; y < 7; y += 1) {
    if (y !== 0) map.addDynamicObstacle(3, y, { kind: 'crate' });
  }
  const after = findPath(map, { x: 0, y: 3 }, { x: 6, y: 3 }, { diagonal: false });
  assert.ok(after.cost > before.cost);
  assert.ok(after.cells.some((c) => c.x === 3 && c.y === 0));
  map.removeDynamicObstacle(3, 3);
  const reopened = findPath(map, { x: 0, y: 3 }, { x: 6, y: 3 }, { diagonal: false });
  assert.equal(reopened.cost, 6);
});

test('path cache hits and invalidates on map change', () => {
  const map = openMap(10, 10);
  const cache = new PathCache(16);
  const first = cache.find(map, { x: 0, y: 0 }, { x: 9, y: 9 });
  const second = cache.find(map, { x: 0, y: 0 }, { x: 9, y: 9 });
  assert.deepEqual(first.cells, second.cells);
  assert.equal(cache.stats().hits, 1);
  map.set(5, 5, Tile.WALL);
  const third = cache.find(map, { x: 0, y: 0 }, { x: 9, y: 9 });
  assert.ok(third);
  assert.equal(cache.stats().misses, 2);
  // Mutating a returned path must not corrupt the cache.
  third.cells.length = 0;
  const fourth = cache.find(map, { x: 0, y: 0 }, { x: 9, y: 9 });
  assert.ok(fourth.cells.length > 2);
});

test('smoothing shortens waypoint count and stays walkable', () => {
  const map = openMap(14, 14);
  const result = findPath(map, { x: 0, y: 0 }, { x: 13, y: 6 });
  const smoothed = smoothPath(map, result.cells);
  assert.ok(smoothed.length < result.cells.length);
  assert.deepEqual(smoothed[0], result.cells[0]);
  assert.deepEqual(smoothed.at(-1), result.cells.at(-1));
  const simplified = simplifyCollinear(result.cells);
  assert.ok(simplified.length <= result.cells.length);
});

test('path follower moves and reports blocked cells', () => {
  const map = openMap(8, 8);
  const result = findPath(map, { x: 0, y: 0 }, { x: 4, y: 0 }, { diagonal: false });
  const follower = new PathFollower(result.cells);
  const pos = { x: 0, y: 0 };
  follower.advance(map, pos, 1.5);
  assert.equal(pos.x, 1.5);
  map.addDynamicObstacle(2, 0);
  assert.equal(follower.needsReplan(map), true);
  follower.advance(map, pos, 2);
  assert.equal(follower.blocked, true);
  assert.ok(pos.x < 2);
});

test('generated village has buildings, beds, stations and reachable plaza', () => {
  const map = generateVillageMap('layout-check');
  assert.ok(map.buildings.length >= 10);
  assert.ok(map.beds.length >= 20);
  assert.ok(map.workstations.length >= 12);
  const plaza = map.nearestPoi({ x: 26, y: 19 }, (poi) => poi.kind === 'plaza');
  assert.ok(plaza);
  for (const building of map.buildings) {
    const path = findPath(map, { x: plaza.x, y: plaza.y }, building.door);
    assert.ok(path, `no path to ${building.name}`);
    const inside = building.interior[0];
    const indoor = findPath(map, building.door, inside);
    assert.ok(indoor, `door of ${building.name} does not lead inside`);
  }
  const bed = map.claimBed('npc-x', { x: plaza.x, y: plaza.y });
  assert.equal(bed.claimedBy, 'npc-x');
  assert.equal(map.claimBed('npc-x').id, bed.id);
});

test('inventory weight, transfer and food selection', () => {
  const inv = new Inventory(5);
  assert.equal(inv.add('cut-stone', 10), 2);
  assert.equal(inv.count('cut-stone'), 2);
  const other = new Inventory(50);
  assert.equal(inv.transferTo(other, 'cut-stone', 5), false);
  assert.equal(inv.transferTo(other, 'cut-stone', 2), true);
  inv.add('turnip', 2);
  inv.add('rye-loaf', 1);
  assert.equal(inv.bestFood().id, 'rye-loaf');
  assert.equal(inv.baseValue(), 2 * ITEMS.turnip.basePrice + ITEMS['rye-loaf'].basePrice);
});

test('market prices react to supply, demand and reputation', () => {
  const market = new Market();
  const base = market.priceFor('iron-ingot');
  for (let i = 0; i < 12; i += 1) market.recordTrade('iron-ingot', 4, 'sell', base);
  const scarcePrice = market.priceFor('iron-ingot');
  assert.ok(scarcePrice > base, `${scarcePrice} should exceed ${base}`);
  for (let i = 0; i < 30; i += 1) market.recordProduction('iron-ingot', 10);
  assert.ok(market.priceFor('iron-ingot') < scarcePrice);
  const loved = market.priceFor('iron-ingot', { reputation: 90 });
  const hated = market.priceFor('iron-ingot', { reputation: -90 });
  assert.ok(loved < hated);
  const before = market.scarcity('iron-ingot');
  for (let i = 0; i < 200; i += 1) market.decayTowardEquilibrium(0.05);
  assert.ok(Math.abs(market.scarcity('iron-ingot') - 1) < Math.abs(before - 1) + 0.01);
});

function fakeTrader(profession = 'ovenkeeper', level = 3) {
  return {
    id: 'npc-test', name: 'Testa', profession, level,
    pawmarks: 200, inventory: new Inventory(80),
    offerBook: new OfferBook(profession, level),
  };
}

test('trading is atomic and moves goods plus currency', () => {
  const market = new Market();
  const npc = fakeTrader();
  npc.inventory.add('rye-loaf', 10);
  const player = { pawmarks: 50, inventory: new Inventory(80) };
  const result = executeTrade({
    npc, player, market, itemId: 'rye-loaf', qty: 3, side: 'sell',
  });
  assert.equal(result.ok, true);
  assert.equal(player.inventory.count('rye-loaf'), 3);
  assert.equal(npc.inventory.count('rye-loaf'), 7);
  assert.equal(player.pawmarks, 50 - result.total);
  assert.equal(npc.pawmarks, 200 + result.total);
  assert.equal(npc.offerBook.find('rye-loaf', 'sell').stock, 8 - 3 + 0 + 0 + 0);
});

test('failed trades change nothing', () => {
  const market = new Market();
  const npc = fakeTrader();
  npc.inventory.add('sata-andagi', 6);
  const poor = { pawmarks: 1, inventory: new Inventory(80) };
  const marksBefore = npc.pawmarks;
  const stockBefore = npc.offerBook.find('sata-andagi', 'sell').stock;
  const result = executeTrade({
    npc, player: poor, market, itemId: 'sata-andagi', qty: 4, side: 'sell',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'player-cannot-afford');
  assert.equal(npc.pawmarks, marksBefore);
  assert.equal(npc.offerBook.find('sata-andagi', 'sell').stock, stockBefore);
  assert.equal(poor.inventory.count('sata-andagi'), 0);
  const noItem = executeTrade({
    npc, player: poor, market, itemId: 'wheat-sheaf', qty: 2, side: 'buy',
  });
  assert.equal(noItem.ok, false);
  assert.equal(noItem.reason, 'player-lacks-item');
});

test('offers unlock by level and restock refills shelves', () => {
  const book = new OfferBook('forgehand', 1);
  assert.equal(book.find('ploughshare', 'sell').stock, 0);
  assert.ok(book.available('sell').every((o) => o.level <= 1));
  book.setLevel(4);
  assert.ok(book.find('ploughshare', 'sell').stock > 0);
  const target = book.find('horseshoe', 'sell');
  target.stock = 0;
  assert.equal(book.needsRestock(100000), true);
  book.restock(100000, new Rng('restock'), new Market());
  assert.ok(target.stock >= target.maxStock);
  assert.equal(book.needsRestock(100000), false);
});

test('npc schedule phases follow profession hours', () => {
  assert.equal(phaseForHour(3), 'sleep');
  assert.equal(phaseForHour(10), 'work');
  assert.equal(phaseForHour(18), 'social');
  const farmer = new Npc({
    id: 'n1', name: 'Fara', profession: 'fieldwarden', x: 1, y: 1,
  });
  assert.equal(farmer.phaseAt(3 * 60), 'sleep');
  assert.equal(farmer.phaseAt(7 * 60), 'work');
  assert.equal(farmer.phaseAt(18 * 60), 'social');
  assert.equal(hourOfTick(25 * 60), 1);
  assert.ok(Object.keys(PROFESSIONS).length >= 10);
});

test('utility AI picks sleep at night and work by day', () => {
  const npc = new Npc({
    id: 'n2', name: 'Wila', profession: 'forgehand', x: 1, y: 1,
    rng: new Rng('utility'),
  });
  npc.needs.energy = 30;
  const night = npc.chooseAction({ phase: 'sleep', weather: 'clear' });
  assert.equal(night.action, 'sleep');
  npc.needs.energy = 90;
  npc.needs.hunger = 10;
  const day = npc.chooseAction({ phase: 'work', weather: 'clear' });
  assert.equal(day.action, 'work');
  npc.needs.hunger = 97;
  const hungry = npc.chooseAction({ phase: 'work', weather: 'clear' });
  assert.equal(hungry.action, 'eat');
});

test('xp levels unlock and needs respond to eating and sleeping', () => {
  assert.equal(levelForXp(0), 1);
  assert.equal(levelForXp(40), 2);
  assert.equal(levelForXp(500), 5);
  const npc = new Npc({
    id: 'n3', name: 'Mira', profession: 'mossmender', x: 1, y: 1, hunger: 90,
  });
  npc.inventory.add('sata-andagi', 1);
  const meal = npc.tryEat({ market: new Market() });
  assert.equal(meal.ate, 'sata-andagi');
  assert.ok(npc.needs.hunger < 90);
  npc.state = 'sleeping';
  npc.needs.energy = 40;
  npc.decayNeeds(0);
  assert.ok(npc.needs.energy > 40);
  const result = npc.gainXp(45);
  assert.equal(result.leveledUp, true);
  assert.equal(npc.level, 2);
});

test('gossip propagates along the web with decay', () => {
  const system = new ReputationSystem();
  const ids = ['a', 'b', 'c', 'd', 'e'];
  for (let i = 0; i < ids.length - 1; i += 1) system.link(ids[i], ids[i + 1], 0.9);
  const result = system.witnessDeed({
    tick: 10, kind: 'theft-witnessed', magnitude: -28,
    witnessIds: ['a'], rng: new Rng('gossip'),
  });
  assert.ok(system.opinionOf('a') < -18);
  assert.ok(system.opinionOf('b') < 0, 'neighbour hears it');
  assert.ok(result.spread.reached.length >= 2);
  assert.ok(Math.abs(system.opinionOf('e')) < Math.abs(system.opinionOf('b')));
  assert.equal(reputationTier(system.opinionOf('a')), 'distrusted');
  assert.ok(priceModifierFor(-50) > priceModifierFor(50));
  const before = Math.abs(system.opinionOf('a'));
  for (let i = 0; i < 100; i += 1) system.decay(i, 0.01);
  assert.ok(Math.abs(system.opinionOf('a')) < before);
});

test('grammar expands rules, variables and weights deterministically', () => {
  const grammar = new Grammar({
    start: ['hello {name}, {mood} day'],
    mood: [{ text: 'fine', weight: 1 }, { text: 'strange', weight: 1 }],
  });
  const line1 = grammar.generate('start', new Rng('g'), { name: 'Ivi' });
  const line2 = grammar.generate('start', new Rng('g'), { name: 'Ivi' });
  assert.equal(line1, line2);
  assert.match(line1, /^hello Ivi, (fine|strange) day$/);
  const village = villageGrammar();
  const rumor = village.generate('rumor-body', new Rng('r'), { npcName: 'Wila' });
  assert.ok(rumor.length > 8);
  assert.ok(!rumor.includes('{'));
});

test('dialogue conditions gate options by reputation and hour', () => {
  const context = { reputation: 40, hour: 21, profession: 'bellkeeper' };
  assert.equal(evaluateCondition({ minReputation: 25 }, context), true);
  assert.equal(evaluateCondition({ hourBetween: [18, 5] }, context), true);
  assert.equal(evaluateCondition({ hourBetween: [18, 5] }, { hour: 12 }), false);
  assert.equal(
    evaluateCondition({ all: [{ minReputation: 25 }, { profession: 'forgehand' }] }, context),
    false,
  );
  const village = new VillageSimulation('dialogue-check');
  const npc = village.npcs[0];
  const session = village.talkTo(npc.id);
  const greeting = session.greeting();
  assert.ok(greeting.length > 5);
  assert.ok(!session.options().some((o) => o.id === 'ask-secret'));
  village.reputation.adjust(npc.id, 60, village.tickCount, 'test');
  const lateSession = new DialogueSession({
    npc, player: village.player, reputation: village.reputation,
    memory: new ConversationMemory(), rng: new Rng('late'),
    tick: village.tickCount, hour: 21,
  });
  assert.ok(lateSession.options().some((o) => o.id === 'ask-secret'));
  const chosen = lateSession.choose('ask-rumor');
  assert.equal(chosen.ok, true);
  assert.ok(chosen.line.length > 5);
  assert.equal(lateSession.choose('nonsense').ok, false);
});

test('quest lifecycle: collect, complete, reward, chain', () => {
  const village = new VillageSimulation('quest-check');
  const giver = village.npcs.find((n) => n.profession === 'ovenkeeper');
  const quest = village.offerQuestFrom(giver.id, { type: QuestType.COLLECT });
  assert.equal(quest.state, QuestState.OFFERED);
  assert.ok(quest.rewardMarks >= 4);
  assert.equal(village.questLog.accept(quest.id).ok, true);
  village.player.inventory.add(quest.itemId, quest.qty);
  village.questLog.updateProgress({
    tick: village.tickCount, inventory: village.player.inventory,
    playerPos: village.player,
  });
  assert.equal(quest.state, QuestState.READY);
  const marksBefore = village.player.pawmarks;
  const giverMarksBefore = giver.pawmarks;
  const result = village.completeQuest(quest.id);
  assert.equal(result.ok, true);
  assert.equal(quest.state, QuestState.COMPLETED);
  assert.equal(village.player.pawmarks, marksBefore + quest.rewardMarks);
  assert.equal(giver.pawmarks, giverMarksBefore - quest.rewardMarks);
  assert.equal(village.player.inventory.count(quest.itemId), 0);
  assert.ok(village.reputation.opinionOf(giver.id) > 0);
});

test('quest types generate sane targets and visit/clear progress', () => {
  const village = new VillageSimulation('quest-types');
  const giver = village.npcs[0];
  for (const type of Object.values(QuestType)) {
    const quest = village.offerQuestFrom(giver.id, { type });
    assert.equal(quest.type, type);
    assert.ok(quest.describe().length > 8);
    village.questLog.accept(quest.id);
    if (type === QuestType.VISIT) {
      village.player.x = quest.target.x;
      village.player.y = quest.target.y;
      village.questLog.updateProgress({
        tick: village.tickCount, inventory: village.player.inventory,
        playerPos: village.player,
      });
      assert.equal(quest.state, QuestState.READY);
    }
    if (type === QuestType.DELIVER) {
      village.player.inventory.add(quest.itemId, quest.qty);
      village.player.x = 0;
      village.player.y = 0;
      const far = village.completeQuest(quest.id);
      if (quest.target && Math.hypot(quest.target.x, quest.target.y) > 3) {
        assert.equal(far.ok, false);
        assert.equal(far.reason, 'not-at-recipient');
      }
      village.player.x = quest.target.x;
      village.player.y = quest.target.y;
      assert.equal(village.completeQuest(quest.id).ok, true);
    }
    if (type === QuestType.CLEAR) {
      assert.equal(quest.reportCleared('wrong name'), false);
      assert.equal(quest.reportCleared(quest.targetName), true);
      assert.equal(quest.state, QuestState.READY);
    }
  }
});

test('quest expiry fails and chain offers the next step', () => {
  const village = new VillageSimulation('quest-chain');
  const giver = village.npcs[1];
  const generator = new QuestGenerator(new Rng('chain-gen'), village.map);
  const chain = generator.generateChain(giver, village.questContext(), 3);
  assert.equal(chain.length, 3);
  assert.ok(chain[2].rewardMarks >= chain[0].rewardMarks * 0.8);
  const log = new QuestLog();
  const quest = chain[0];
  log.offer(quest);
  log.accept(quest.id);
  quest.deadlineTick = village.tickCount - 1;
  const changes = log.updateProgress({
    tick: village.tickCount, inventory: village.player.inventory,
    playerPos: village.player,
  });
  assert.equal(quest.state, QuestState.FAILED);
  assert.ok(changes.some((c) => c.event === 'failed'));
  const done = chain[1];
  done.state = QuestState.COMPLETED;
  const next = log.nextInChain(done, generator, giver, village.questContext());
  assert.ok(next);
  assert.equal(next.chainStep, 2);
});

test('simulation runs 1000 ticks deterministically without crashing', () => {
  const first = new VillageSimulation('determinism');
  const events = first.run(1000);
  const second = new VillageSimulation('determinism');
  second.run(1000);
  assert.equal(first.hashState(), second.hashState());
  assert.equal(first.tickCount, second.tickCount);
  const stats = first.statistics();
  assert.equal(stats.npcCount, 12);
  assert.ok(stats.producedTotal > 0, 'village produces goods');
  assert.ok(stats.consumedTotal > 0, 'village eats');
  for (const npc of first.npcs) {
    assert.ok(Number.isFinite(npc.x) && Number.isFinite(npc.y));
    assert.ok(npc.needs.hunger >= 0 && npc.needs.hunger <= 100);
    assert.ok(npc.needs.energy >= 0 && npc.needs.energy <= 100);
  }
  assert.ok(Array.isArray(events));
  const other = new VillageSimulation('different-seed');
  other.run(1000);
  assert.notEqual(other.hashState(), first.hashState());
});

test('village schedule: most NPCs sleep at night, work by day', () => {
  const village = new VillageSimulation('schedule', { startTick: 6 * 60 });
  village.run(6 * 60);
  const midday = village.statistics();
  const awakeStates = ['working', 'moving', 'socializing', 'eating', 'trading', 'wandering'];
  const awake = awakeStates.reduce((acc, s) => acc + (midday.stateCounts[s] ?? 0), 0);
  assert.ok(awake >= 6, `expected busy midday, got ${JSON.stringify(midday.stateCounts)}`);
  village.run(11 * 60);
  const night = village.statistics();
  assert.equal(night.hour, 23);
  const asleepOrHeading = (night.stateCounts.sleeping ?? 0) + (night.stateCounts.moving ?? 0);
  assert.ok(asleepOrHeading >= 8,
    `expected sleepy night, got ${JSON.stringify(night.stateCounts)}`);
});

test('village trade and talk integrate with reputation', () => {
  const village = new VillageSimulation('integration');
  const oven = village.npcs.find((n) => n.profession === 'ovenkeeper');
  const result = village.tradeWith(oven.id, 'rye-loaf', 2, 'sell');
  assert.equal(result.ok, true);
  assert.equal(village.player.inventory.count('rye-loaf'), 2);
  assert.ok(village.reputation.opinionOf(oven.id) > 0);
  village.reputation.adjust(oven.id, -120, village.tickCount, 'test');
  const refused = village.tradeWith(oven.id, 'rye-loaf', 1, 'sell');
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'refuses-to-trade');
  const quest = village.offerQuestFrom(oven.id, { type: QuestType.VISIT });
  assert.ok(quest.target);
  const snapshot = village.snapshot();
  assert.equal(snapshot.npcs.length, 12);
  assert.ok(snapshot.hash.length >= 8);
});
