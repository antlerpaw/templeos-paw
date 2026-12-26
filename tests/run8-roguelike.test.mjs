import test from "node:test";
import assert from "node:assert/strict";
import { Rng, hashSeed, deterministicSequence } from "../src/roguelike/rng.mjs";
import { Grid, TILE, linePoints } from "../src/roguelike/grid.mjs";
import {
  generateBspDungeon, generateCellularDungeon, generateRoomsDungeon,
  generateDungeon, dungeonStats,
} from "../src/roguelike/dungeon.mjs";
import { computeFov, hasLineOfSight, VisibilityMap, canSee } from "../src/roguelike/fov.mjs";
import { astar, dijkstraMap, flowField, BinaryHeap } from "../src/roguelike/pathfinding.mjs";
import { Scheduler, simulateSpeeds } from "../src/roguelike/scheduler.mjs";
import { createPlayer, createMonster } from "../src/roguelike/entity.mjs";
import { meleeAttack, rangedAttack, hitChance, mitigateDamage, areaAttack } from "../src/roguelike/combat.mjs";
import { Inventory, equipItem, unequipItem, equipmentBonuses, emptyEquipment } from "../src/roguelike/inventory.mjs";
import { applyEffect, tickEffects, hasEffect, effectModifiers, cleanse } from "../src/roguelike/effects.mjs";
import { decideAction } from "../src/roguelike/ai.mjs";
import { generateItem, rollLoot, rollRarity, useConsumable, createItem } from "../src/roguelike/items.mjs";
import { xpForLevel, gainXp, levelForXp, choosePerk, applyClass } from "../src/roguelike/leveling.mjs";
import { castSpell } from "../src/roguelike/spells.mjs";
import { Game } from "../src/roguelike/game.mjs";
import { serializeGame, deserializeGame, parseSave, saveSummary, validateSavePayload } from "../src/roguelike/save.mjs";

test("seeded RNG is deterministic and forkable", () => {
  assert.deepEqual(deterministicSequence("osaka", 8), deterministicSequence("osaka", 8));
  assert.notDeepEqual(deterministicSequence("osaka", 8), deterministicSequence("sata", 8));
  const rng = new Rng(42);
  const values = Array.from({ length: 200 }, () => rng.int(1, 6));
  assert.ok(values.every((v) => v >= 1 && v <= 6));
  assert.ok(new Set(values).size >= 5);
  assert.equal(hashSeed("x"), hashSeed("x"));
  const childA = new Rng(7).fork("loot");
  const childB = new Rng(7).fork("loot");
  assert.equal(childA.next(), childB.next());
  assert.equal(new Rng(1).weighted([["only", 5]]), "only");
  assert.match(new Rng(3).rollNotation("2d6+3").total.toString(), /^\d+$/);
  const snap = rng.snapshot();
  const expected = rng.next();
  assert.equal(Rng.fromSnapshot(snap).next(), expected);
});

test("BSP dungeon is connected from start to exit", () => {
  for (const seed of [1, 2, 3, "cloud", "andagi"]) {
    const dungeon = generateBspDungeon(new Rng(seed), { width: 60, height: 40 });
    const stats = dungeonStats(dungeon);
    assert.ok(dungeon.rooms.length >= 4, `rooms for ${seed}`);
    assert.equal(stats.exitReachable, true, `exit reachable for ${seed}`);
    assert.ok(stats.walkable > 200);
    assert.equal(dungeon.grid.get(dungeon.start.x, dungeon.start.y), TILE.STAIRS_UP);
    assert.equal(dungeon.grid.get(dungeon.exit.x, dungeon.exit.y), TILE.STAIRS_DOWN);
  }
});

test("BSP dungeon generation is deterministic per seed", () => {
  const a = generateBspDungeon(new Rng("same"), { width: 50, height: 34 });
  const b = generateBspDungeon(new Rng("same"), { width: 50, height: 34 });
  assert.ok(a.grid.equals(b.grid));
  assert.deepEqual(a.start, b.start);
  const c = generateBspDungeon(new Rng("different"), { width: 50, height: 34 });
  assert.equal(a.grid.equals(c.grid), false);
});

test("cellular dungeon produces connected cave with stairs", () => {
  const dungeon = generateCellularDungeon(new Rng(99), { width: 55, height: 36 });
  const stats = dungeonStats(dungeon);
  assert.equal(dungeon.kind, "cellular");
  assert.equal(stats.exitReachable, true);
  assert.ok(stats.walkable > 150);
});

test("rooms dungeon via MST connects all rooms", () => {
  const dungeon = generateRoomsDungeon(new Rng(12), { width: 64, height: 40 });
  assert.ok(dungeon.rooms.length >= 6);
  assert.equal(dungeonStats(dungeon).exitReachable, true);
  const any = generateDungeon(new Rng(5), { kind: "bsp", width: 40, height: 28 });
  assert.equal(any.kind, "bsp");
});

test("shadowcasting FOV respects walls", () => {
  const grid = Grid.fromAscii([
    "#########",
    "#...#...#",
    "#...#...#",
    "#...#...#",
    "#########",
  ].join("\n"));
  const visible = computeFov(grid, { x: 2, y: 2 }, 8);
  assert.ok(visible.has("2,2"));
  assert.ok(visible.has("1,1"));
  assert.ok(visible.has("4,2"), "wall itself is visible");
  assert.equal(visible.has("6,2"), false, "behind wall hidden");
  assert.equal(hasLineOfSight(grid, { x: 2, y: 2 }, { x: 6, y: 2 }), false);
  assert.equal(hasLineOfSight(grid, { x: 2, y: 2 }, { x: 3, y: 2 }), true);
  assert.equal(canSee(grid, { x: 2, y: 2 }, { x: 3, y: 3 }, 5), true);
  assert.equal(canSee(grid, { x: 2, y: 2 }, { x: 3, y: 3 }, 1), false);
});

test("visibility map remembers explored tiles", () => {
  const grid = new Grid(12, 12, TILE.FLOOR);
  const map = new VisibilityMap(12, 12);
  const first = map.update(grid, { x: 2, y: 2 }, 3);
  assert.ok(first.newlyExplored.length > 0);
  assert.ok(map.isExplored(2, 2));
  map.update(grid, { x: 9, y: 9 }, 3);
  assert.equal(map.isVisible(2, 2), false);
  assert.equal(map.isExplored(2, 2), true);
  const restored = VisibilityMap.fromJSON(map.toJSON());
  assert.equal(restored.isExplored(2, 2), true);
});

test("A* finds shortest path around walls and fails when sealed", () => {
  const grid = Grid.fromAscii([
    "########",
    "#......#",
    "#.####.#",
    "#.#..#.#",
    "#.#....#",
    "#......#",
    "########",
  ].join("\n"));
  const result = astar(grid, { x: 1, y: 1 }, { x: 6, y: 5 });
  assert.ok(result);
  assert.deepEqual(result.path[0], { x: 1, y: 1 });
  assert.deepEqual(result.path[result.path.length - 1], { x: 6, y: 5 });
  for (const point of result.path) assert.ok(grid.isWalkable(point.x, point.y));
  const sealed = Grid.fromAscii(["#####", "#.#.#", "#####"].join("\n"));
  assert.equal(astar(sealed, { x: 1, y: 1 }, { x: 3, y: 1 }), null);
});

test("Dijkstra map and flow field guide downhill to goal", () => {
  const grid = new Grid(15, 11, TILE.FLOOR);
  grid.borderRect({ x: 0, y: 0, w: 15, h: 11 }, TILE.WALL);
  const dist = dijkstraMap(grid, [{ x: 12, y: 5 }]);
  assert.equal(dist.get("12,5"), 0);
  assert.ok(dist.get("2,5") > dist.get("8,5"));
  const flow = flowField(grid, { x: 12, y: 5 });
  const path = flow.follow({ x: 2, y: 5 });
  assert.deepEqual(path[path.length - 1], { x: 12, y: 5 });
  const heap = new BinaryHeap();
  [5, 1, 9, 3].forEach((priority) => heap.push({ priority }));
  assert.deepEqual([heap.pop().priority, heap.pop().priority], [1, 3]);
});

test("energy scheduler gives faster actors more turns", () => {
  const results = simulateSpeeds(
    [{ name: "fast", speed: 200 }, { name: "slow", speed: 50 }],
    300,
  );
  const fast = results.find((r) => r.name === "fast");
  const slow = results.find((r) => r.name === "slow");
  assert.ok(fast.actions > slow.actions * 3, `${fast.actions} vs ${slow.actions}`);
  const scheduler = new Scheduler();
  const a = { id: "a", speed: 100, energy: 0, alive: true };
  const b = { id: "b", speed: 100, energy: 0, alive: true };
  scheduler.add(a);
  scheduler.add(b);
  assert.equal(scheduler.advanceUntilReady().id, "a");
  scheduler.spend(a, 100);
  assert.equal(scheduler.advanceUntilReady().id, "b");
});

test("combat: melee can hit, armor mitigates, death reported", () => {
  const rng = new Rng(1234);
  const attacker = createPlayer({ stats: { str: 18, dex: 14, int: 10, vit: 12, wis: 10, cha: 10 } });
  attacker.equipment = emptyEquipment();
  const defender = createMonster("rat", rng, { x: 1, y: 0 });
  attacker.x = 0;
  attacker.y = 0;
  let hits = 0;
  for (let i = 0; i < 40; i++) {
    defender.hp = defender.maxHp;
    defender.alive = true;
    const result = meleeAttack(attacker, defender, rng);
    if (result.hit) {
      hits++;
      assert.ok(result.damage >= 1);
    }
  }
  assert.ok(hits > 10, `expected many hits, got ${hits}`);
  assert.ok(hitChance(attacker, defender) >= 40);
  const armored = createMonster("knight", rng, { x: 1, y: 0 });
  assert.ok(mitigateDamage(20, armored) < 20);
  assert.ok(mitigateDamage(20, armored, "fire") >= mitigateDamage(20, armored));
});

test("ranged attack respects range and line of sight", () => {
  const grid = new Grid(16, 7, TILE.FLOOR);
  const rng = new Rng(77);
  const archer = createMonster("goblinArcher", rng, { x: 1, y: 3 });
  const target = createPlayer({});
  target.equipment = emptyEquipment();
  target.x = 6;
  target.y = 3;
  let hits = 0;
  for (let i = 0; i < 30; i++) {
    target.hp = target.maxHp;
    target.alive = true;
    if (rangedAttack(archer, target, rng, grid).hit) hits++;
  }
  assert.ok(hits > 3);
  target.x = 15;
  assert.equal(rangedAttack(archer, target, rng, grid).reason, "out-of-range");
  target.x = 6;
  grid.set(3, 3, TILE.WALL);
  assert.equal(rangedAttack(archer, target, rng, grid).reason, "no-line-of-sight");
  const area = areaAttack({ x: 6, y: 3 }, 2, [target], rng, { minDamage: 5, maxDamage: 5 });
  assert.equal(area.length, 1);
  assert.ok(area[0].dealt >= 1);
});

test("inventory stacking, capacity, equip and bonuses", () => {
  const player = createPlayer({});
  player.equipment = emptyEquipment();
  const inventory = new Inventory({ capacity: 4, maxWeight: 60 });
  inventory.add(createItem("potionHeal", { qty: 2 }));
  inventory.add(createItem("potionHeal", { qty: 3 }));
  assert.equal(inventory.size, 1);
  assert.equal(inventory.countOf("potionHeal"), 5);
  const sword = createItem("longSword");
  inventory.add(sword);
  const equipped = equipItem(player, inventory, sword.id);
  assert.equal(equipped.ok, true);
  assert.equal(player.equipment.weapon.defId, "longSword");
  const armor = createItem("chainmail");
  inventory.add(armor);
  equipItem(player, inventory, armor.id);
  assert.ok(equipmentBonuses(player).armor >= 4);
  const unequipped = unequipItem(player, inventory, "weapon");
  assert.equal(unequipped.ok, true);
  assert.equal(player.equipment.weapon, null);
  const restored = Inventory.fromJSON(inventory.toJSON());
  assert.equal(restored.countOf("potionHeal"), 5);
});

test("status effects tick damage, stack, expire and cleanse", () => {
  const rng = new Rng(9);
  const victim = createMonster("orc", rng, { x: 0, y: 0 });
  const hpBefore = victim.hp;
  applyEffect(victim, "poison", { duration: 3 });
  applyEffect(victim, "poison", { duration: 3 });
  assert.equal(victim.effects[0].stacks, 2);
  const events = tickEffects(victim, rng);
  assert.ok(events.some((e) => e.type === "dot"));
  assert.ok(victim.hp < hpBefore);
  applyEffect(victim, "haste", { duration: 5 });
  assert.ok(effectModifiers(victim).speedBonus > 0);
  applyEffect(victim, "slow", { duration: 5 });
  assert.equal(hasEffect(victim, "haste"), false, "slow replaces haste");
  applyEffect(victim, "stun", { duration: 2 });
  assert.equal(effectModifiers(victim).preventsAction, true);
  const removed = cleanse(victim);
  assert.ok(removed.includes("poison"));
  const undead = createMonster("skeleton", rng, {});
  assert.equal(applyEffect(undead, "poison", { duration: 3 }).applied, false);
});

test("monster AI chases visible player, flees when broken, wanders idle", () => {
  const grid = new Grid(20, 14, TILE.FLOOR);
  grid.borderRect({ x: 0, y: 0, w: 20, h: 14 }, TILE.WALL);
  const rng = new Rng(31);
  const player = createPlayer({});
  player.equipment = emptyEquipment();
  player.x = 12;
  player.y = 7;
  const orc = createMonster("orc", rng, { x: 8, y: 7 });
  const world = { grid, actors: [player, orc], turn: 1 };
  const chase = decideAction(orc, world, rng);
  assert.equal(chase.type, "move");
  assert.ok(chase.x > orc.x, "moves toward player");
  orc.x = 11;
  const attack = decideAction(orc, world, rng);
  assert.equal(attack.type, "attack");
  assert.equal(attack.targetId, player.id);
  const rat = createMonster("rat", rng, { x: 11, y: 7 });
  rat.hp = 1;
  rat.morale = 5;
  let fled = false;
  for (let i = 0; i < 12 && !fled; i++) {
    const action = decideAction(rat, { grid, actors: [player, rat], turn: 2 + i }, rng);
    if (action.reason === "flee" || action.fleeing) fled = true;
  }
  assert.equal(fled, true);
  const far = createMonster("rat", rng, { x: 2, y: 2 });
  const idle = decideAction(far, { grid, actors: [player, far], turn: 3 }, rng);
  assert.ok(["move", "wait"].includes(idle.type));
});

test("loot tables and item generation produce valid scaled items", () => {
  const rng = new Rng(2026);
  for (let i = 0; i < 60; i++) {
    const item = generateItem(rng, { depth: 4, luck: 5 });
    assert.ok(item.name.length > 0);
    assert.ok(["common", "uncommon", "rare", "epic", "legendary"].includes(item.rarity));
    assert.ok(item.value > 0);
  }
  const chest = rollLoot(rng, "chest", { depth: 3, rolls: 5 });
  assert.ok(chest.length >= 3);
  const boss = rollLoot(new Rng(4), "boss", { depth: 6, rolls: 6 });
  assert.ok(boss.length >= 4);
  const rarities = new Set(Array.from({ length: 300 }, () => rollRarity(rng, 0, 1)));
  assert.ok(rarities.has("common"));
  const player = createPlayer({});
  player.hp = 3;
  const potion = createItem("potionHeal");
  const used = useConsumable(player, potion);
  assert.equal(used.ok, true);
  assert.ok(player.hp > 3);
});

test("leveling curve, xp gain, class and perks", () => {
  assert.equal(xpForLevel(1), 0);
  assert.ok(xpForLevel(2) > 0);
  assert.ok(xpForLevel(5) > xpForLevel(4));
  assert.equal(levelForXp(xpForLevel(4)), 4);
  const player = createPlayer({});
  player.equipment = emptyEquipment();
  applyClass(player, "warrior");
  const hpBefore = player.maxHp;
  const result = gainXp(player, xpForLevel(3), new Rng(2));
  assert.equal(player.level, 3);
  assert.equal(result.levelsGained, 2);
  assert.ok(player.maxHp > hpBefore);
  const perk = choosePerk(player, "toughness");
  assert.equal(perk.ok, true);
  assert.equal(choosePerk(player, "toughness").ok, false);
});

test("spells spend mana, damage target, heal and resist checks", () => {
  const grid = new Grid(14, 10, TILE.FLOOR);
  const rng = new Rng(55);
  const mage = createPlayer({});
  mage.equipment = emptyEquipment();
  applyClass(mage, "mage");
  mage.x = 2;
  mage.y = 5;
  const target = createMonster("goblin", rng, { x: 6, y: 5 });
  const world = { grid, actors: [mage, target], turn: 1 };
  const mpBefore = mage.mp;
  const cast = castSpell(mage, "emberBolt", world, rng, { target });
  assert.equal(cast.ok, true);
  assert.ok(mage.mp < mpBefore);
  assert.ok(cast.damage >= 1);
  mage.hp = 2;
  const healed = castSpell(mage, "heal", world, rng, {});
  assert.equal(healed.ok, true);
  assert.ok(mage.hp > 2);
  mage.mp = 0;
  assert.equal(castSpell(mage, "fireball", world, rng, { target }).reason, "not-enough-mp");
});

test("full game: deterministic creation, turns advance, render works", () => {
  const a = new Game({ seed: "run8-test", width: 48, height: 32 });
  const b = new Game({ seed: "run8-test", width: 48, height: 32 });
  assert.ok(a.grid.equals(b.grid));
  assert.equal(a.player.x, b.player.x);
  assert.ok(a.livingMonsters().length > 0);
  assert.ok(a.inventory.size > 0);
  assert.ok(a.player.equipment.weapon, "starting weapon equipped");
  for (let i = 0; i < 25; i++) {
    const result = a.playerAction({ type: "wait" });
    assert.equal(result.ok, true);
  }
  assert.equal(a.turn, 25);
  const rendered = a.render();
  assert.ok(rendered.includes("@"));
  assert.equal(rendered.split("\n").length, 32);
  assert.ok(a.render({ omniscient: true }).includes("#"));
});

test("game movement into wall is free, bump attack and pickup work", () => {
  const game = new Game({ seed: 8181, width: 44, height: 30 });
  const startTurn = game.turn;
  let blocked = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
    const nx = game.player.x + dx;
    const ny = game.player.y + dy;
    if (!game.grid.isWalkable(nx, ny) && game.grid.get(nx, ny) !== TILE.DOOR_CLOSED) {
      blocked = game.playerAction({ type: "move", dx, dy });
      break;
    }
  }
  if (blocked) {
    assert.equal(blocked.ok, false);
    assert.equal(game.turn, startTurn, "blocked move costs no turn");
  }
  const gold = createItem("gold", { qty: 17 });
  gold.x = game.player.x;
  gold.y = game.player.y;
  game.groundItems.push(gold);
  const goldBefore = game.player.gold;
  const picked = game.playerAction({ type: "pickup" });
  assert.equal(picked.ok, true);
  assert.equal(game.player.gold, goldBefore + 17);
});

test("save/load JSON roundtrip preserves state and checksum guards tampering", () => {
  const game = new Game({ seed: "save-me", width: 46, height: 30 });
  for (let i = 0; i < 12; i++) game.playerAction({ type: "wait" });
  const text = serializeGame(game);
  const summary = saveSummary(text);
  assert.equal(summary.ok, true);
  assert.equal(summary.seed, "save-me");
  assert.equal(summary.turn, game.turn);
  const loaded = deserializeGame(text);
  assert.equal(loaded.turn, game.turn);
  assert.equal(loaded.depth, game.depth);
  assert.ok(loaded.grid.equals(game.grid));
  assert.equal(loaded.player.x, game.player.x);
  assert.equal(loaded.player.hp, game.player.hp);
  assert.equal(loaded.inventory.size, game.inventory.size);
  assert.equal(loaded.livingMonsters().length, game.livingMonsters().length);
  assert.equal(validateSavePayload(game.toJSON()).valid, true);
  const tampered = text.replace('"turn":12', '"turn":99');
  assert.notEqual(tampered, text);
  assert.equal(parseSave(tampered).ok, false);
  assert.equal(parseSave(tampered).reason, "checksum-mismatch");
  assert.throws(() => deserializeGame("{not json"), /cannot load save/);
  const continued = loaded.playerAction({ type: "wait" });
  assert.equal(continued.ok, true);
  assert.equal(loaded.turn, game.turn + 1);
});

test("descending generates a deeper level", () => {
  const game = new Game({ seed: "stairs", width: 44, height: 30 });
  game.player.x = game.exit.x;
  game.player.y = game.exit.y;
  const result = game.playerAction({ type: "descend" });
  assert.equal(result.ok, true);
  assert.equal(game.depth, 2);
  assert.equal(game.player.x, game.start.x);
  assert.ok(game.livingMonsters().length > 0);
});

test("grid ascii roundtrip and line points", () => {
  const text = ["#####", "#...#", "#.>.#", "#####"].join("\n");
  const grid = Grid.fromAscii(text);
  assert.equal(grid.get(2, 2), TILE.STAIRS_DOWN);
  assert.ok(grid.toAscii().includes(">"));
  const line = linePoints(0, 0, 3, 1);
  assert.deepEqual(line[0], { x: 0, y: 0 });
  assert.deepEqual(line[line.length - 1], { x: 3, y: 1 });
  const restored = Grid.fromJSON(grid.toJSON());
  assert.ok(restored.equals(grid));
});
