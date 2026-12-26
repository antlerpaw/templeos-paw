import test from "node:test";
import assert from "node:assert/strict";
import { Rng, fbm2D, valueNoise2D, voronoi2D, hashCoords } from "../src/mmo/rng.mjs";
import { World, Chunk, TILE, classifyBiome, tileForSample, chunkKey } from "../src/mmo/world.mjs";
import { WorldEcs, EventBus, applyDamageToHealth, isAlive } from "../src/mmo/ecs.mjs";
import { SpatialHash, circlesOverlap, rayCircle, isInCone, separateOverlappingPairs } from "../src/mmo/spatial.mjs";
import { MovementState, MOVE_INPUT, AntiCheatValidator, inputVector, reconcilePrediction } from "../src/mmo/movement.mjs";
import { CombatSystem, StatBlock, ABILITIES, experienceForKill, levelFromExperience } from "../src/mmo/combat.mjs";
import { Wallet, Inventory, Shop, AuctionHouse, CraftingSystem, TradeSession, rollLoot } from "../src/mmo/economy.mjs";
import { QuestLog, Party, PartyManager, Guild, ChatSystem, FriendList } from "../src/mmo/social.mjs";
import { createSnapshot, diffSnapshots, applyDelta, ClientView, InterpolationBuffer, CharacterRecord, CharacterStore, encodePacket, decodePacket, InputBuffer } from "../src/mmo/replication.mjs";
import { MmoSimulation, runDeterministicScenario } from "../src/mmo/simulation.mjs";

test("rng is deterministic, forkable and snapshot-restorable", () => {
  const a = new Rng(42);
  const b = new Rng(42);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
  const snap = a.snapshot();
  const next1 = a.next();
  a.restore(snap);
  assert.equal(a.next(), next1);
  const child1 = new Rng(7).fork("loot");
  const child2 = new Rng(7).fork("loot");
  assert.equal(child1.next(), child2.next());
  const rng = new Rng("osaka");
  for (let i = 0; i < 200; i++) {
    const v = rng.int(1, 6);
    assert.ok(v >= 1 && v <= 6);
  }
  assert.equal(rng.pickWeighted([{ value: "only", weight: 1 }]), "only");
  assert.equal(new Set(rng.shuffle([1, 2, 3, 4, 5])).size, 5);
  assert.equal(rng.sample([1, 2, 3, 4], 2).length, 2);
  assert.ok(Number.isFinite(rng.gaussian(10, 2)));
  assert.equal(hashCoords(1, 2, 3), hashCoords(1, 2, 3));
  assert.notEqual(hashCoords(1, 2, 3), hashCoords(1, 3, 2));
});

test("noise functions are deterministic and bounded", () => {
  assert.equal(valueNoise2D(5, 1.5, 2.5), valueNoise2D(5, 1.5, 2.5));
  const f = fbm2D(5, 3.2, -1.7, { octaves: 5 });
  assert.ok(f >= 0 && f <= 1);
  const v = voronoi2D(5, 2.3, 4.8);
  assert.ok(v.distance >= 0);
  assert.ok(v.edgeDistance >= 0);
});

test("world chunks generate deterministically with biomes, resources, spawns and LOD", () => {
  const world = new World({ seed: 123, chunkSize: 16 });
  const chunk = world.ensureChunk(0, 0);
  const chunk2 = new Chunk(0, 0, 16, 123);
  assert.equal(chunk.checksum(), chunk2.checksum());
  assert.equal(chunk.key, chunkKey(0, 0));
  assert.ok(chunk.dominantBiome);
  assert.ok(Array.isArray(chunk.resources));
  assert.ok(Array.isArray(chunk.spawnPoints));
  const loaded = world.loadAround(0, 0, 2);
  assert.equal(loaded.length, 25);
  assert.ok(loaded.some((c) => c.lod === 0));
  assert.ok(loaded.some((c) => c.lod === 1));
  const far = world.loadAround(0, 0, 4);
  assert.ok(far.some((c) => c.lod === 2));
  const unloaded = world.unloadFarFrom(0, 0, 1);
  assert.ok(unloaded > 0);
  assert.equal(classifyBiome(0.1, 0.5, 0.5, 0), "ocean");
  assert.equal(classifyBiome(0.6, 0.2, 0.9, 0), "desert");
  assert.equal(tileForSample({ elevation: 0.1, moisture: 0.5, temperature: 0.5, volcanic: 0, road: 0, town: 0 }), TILE.DEEP_WATER);
  assert.equal(tileForSample({ elevation: 0.5, moisture: 0.5, temperature: 0.5, volcanic: 0, road: 0, town: 0.99 }), TILE.TOWN);
});

test("world tile modification persists through unload and reload, pathfinding works on open ground", () => {
  const world = new World({ seed: 77, chunkSize: 16 });
  const spawn = world.nearestWalkable(0, 0, 80);
  assert.ok(spawn);
  assert.ok(world.isWalkable(spawn.x, spawn.y));
  world.setTileAtWorld(spawn.x, spawn.y, TILE.ROAD);
  assert.equal(world.tileAtWorld(spawn.x, spawn.y), TILE.ROAD);
  const { cx, cy } = { cx: Math.floor(spawn.x / 16), cy: Math.floor(spawn.y / 16) };
  world.unloadChunk(cx, cy);
  assert.equal(world.tileAtWorld(spawn.x, spawn.y), TILE.ROAD);
  const goal = world.nearestWalkable(spawn.x + 6, spawn.y, 40);
  const path = world.findPath(spawn.x, spawn.y, goal.x, goal.y, 6000);
  if (path) {
    assert.ok(path.length >= 1);
    assert.ok(Math.abs(path[0].x - (Math.floor(spawn.x) + 0.5)) < 0.01);
  }
  const stats = world.stats();
  assert.ok(stats.loadedChunks > 0);
  const resources = world.resourcesNear(spawn.x, spawn.y, 80);
  assert.ok(Array.isArray(resources));
  const spawns = world.spawnPointsNear(spawn.x, spawn.y, 80);
  assert.ok(Array.isArray(spawns));
  if (resources.length > 0) {
    const chunk = world.chunks.get(resources[0].chunkKey);
    const harvested = chunk.harvestResource(resources[0].id, 0);
    assert.equal(harvested.ok, true);
  }
});

test("ecs entities, components, tags, queries, systems and serialization", () => {
  const ecs = new WorldEcs();
  const a = ecs.createEntity({ position: { x: 1, y: 2 }, health: { max: 50 }, identity: { name: "A", faction: "heroes" } }, ["player"]);
  const b = ecs.createEntity({ position: { x: 4, y: 6 }, identity: { name: "B", faction: "monsters" } }, ["mob"]);
  assert.ok(ecs.hasComponent(a, "health"));
  assert.deepEqual(ecs.query(["position", "health"]), [a]);
  assert.deepEqual(ecs.entitiesWithTag("mob"), [b]);
  let ran = 0;
  ecs.registerSystem("counter", 10, () => { ran++; return ran; });
  ecs.tick();
  assert.equal(ran, 1);
  const serialized = ecs.serialize();
  const restored = WorldEcs.deserialize(serialized);
  assert.equal(restored.count(), 2);
  assert.equal(restored.getComponent(a, "identity").name, "A");
  assert.equal(isAlive(ecs, a), true);
  const health = ecs.getComponent(a, "health");
  health.shield = 10;
  const applied = applyDamageToHealth(health, 15);
  assert.equal(applied.shieldAbsorbed, 10);
  assert.equal(applied.dealt, 5);
  assert.equal(ecs.destroyEntity(b), true);
  assert.equal(ecs.count(), 1);
  const bus = new EventBus();
  let heard = 0;
  bus.once("ping", () => heard++);
  bus.emit("ping", {});
  bus.emit("ping", {});
  assert.equal(heard, 1);
});

test("spatial hash queries, nearest, pairs and geometry helpers", () => {
  const hash = new SpatialHash(4);
  hash.insert(1, 0, 0);
  hash.insert(2, 3, 0);
  hash.insert(3, 30, 30);
  assert.deepEqual(hash.queryRadius(0, 0, 5).map((e) => e.id), [1, 2]);
  assert.equal(hash.nearest(2.8, 0).id, 2);
  assert.equal(hash.kNearest(0, 0, 2).length, 2);
  assert.ok(hash.pairsWithin(4).some((p) => p.a === 1 && p.b === 2));
  hash.move(3, 1, 1);
  assert.equal(hash.queryRadius(0, 0, 2).length, 2);
  hash.remove(3);
  assert.equal(hash.has(3), false);
  assert.ok(circlesOverlap({ x: 0, y: 0, radius: 2 }, { x: 3, y: 0, radius: 2 }));
  const hit = rayCircle({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 5, y: 0, radius: 1 });
  assert.ok(hit && Math.abs(hit.distance - 4) < 0.001);
  assert.ok(isInCone({ x: 0, y: 0 }, 0, { x: 5, y: 0.5 }, 10, 0.5));
  assert.ok(!isInCone({ x: 0, y: 0 }, 0, { x: -5, y: 0 }, 10, 0.5));
  const positions = new Map([[1, { x: 0, y: 0 }], [2, { x: 0.5, y: 0 }]]);
  const radii = new Map([[1, 0.5], [2, 0.5]]);
  assert.ok(separateOverlappingPairs(positions, radii) > 0);
  const dist = Math.hypot(positions.get(1).x - positions.get(2).x, positions.get(1).y - positions.get(2).y);
  assert.ok(dist >= 0.99);
});

test("movement respects terrain, stamina, root and input vectors", () => {
  const world = new World({ seed: 9, chunkSize: 32 });
  const spawn = world.nearestWalkable(0, 0, 80);
  world.setTileAtWorld(spawn.x, spawn.y, TILE.GRASS);
  const movement = new MovementState({ x: spawn.x, y: spawn.y, baseSpeed: 6, canSwim: true });
  const before = { x: movement.x, y: movement.y };
  for (let tick = 0; tick < 20; tick++) {
    movement.step(world, { mask: MOVE_INPUT.FORWARD | MOVE_INPUT.SPRINT, facing: 0 }, 0.05, tick);
  }
  assert.ok(movement.x > before.x);
  assert.ok(movement.stamina < 100);
  movement.rootedUntilTick = 100;
  const rootedPos = { x: movement.x, y: movement.y };
  const rooted = movement.step(world, { mask: MOVE_INPUT.FORWARD, facing: 0 }, 0.05, 50);
  assert.equal(rooted.rooted, true);
  assert.equal(movement.x, rootedPos.x);
  const vec = inputVector(MOVE_INPUT.FORWARD | MOVE_INPUT.RIGHT, 0);
  assert.ok(Math.hypot(vec.x, vec.y) <= 1.01);
  assert.equal(reconcilePrediction({ x: 0, y: 0 }, { x: 10, y: 0 }).action, "snap");
  assert.equal(reconcilePrediction({ x: 0, y: 0 }, { x: 0.5, y: 0 }).action, "blend");
});

test("anti-cheat catches teleport, speed, noclip and input flood", () => {
  const world = new World({ seed: 3, chunkSize: 32 });
  const spawn = world.nearestWalkable(0, 0, 80);
  world.setTileAtWorld(spawn.x, spawn.y, TILE.GRASS);
  world.setTileAtWorld(spawn.x + 0.2, spawn.y, TILE.GRASS);
  const validator = new AntiCheatValidator();
  const state = { x: spawn.x, y: spawn.y, baseSpeed: 6, speedBuffFactor: 1, canSwim: false };
  const okMove = validator.validateMovement("p1", { x: spawn.x + 0.2, y: spawn.y, facing: 0 }, state, 1, 0.05, world);
  assert.equal(okMove.ok, true);
  const teleport = validator.validateMovement("p1", { x: spawn.x + 500, y: spawn.y, facing: 0 }, state, 2, 0.05, world);
  assert.equal(teleport.ok, false);
  assert.ok(teleport.problems.some((p) => p.kind === "teleport"));
  assert.ok(validator.scoreOf("p1") > 0);
  const floodValidator = new AntiCheatValidator({ maxInputRatePerSecond: 5 });
  let flooded = false;
  for (let i = 0; i < 12; i++) {
    if (!floodValidator.validateInputRate("spammer", 100, 20).ok) {
      flooded = true;
    }
  }
  assert.ok(flooded);
  const attackCheck = validator.validateAttack("p1", { x: 0, y: 0, facing: 0 }, { x: 100, y: 0 }, ABILITIES.slash, 10);
  assert.equal(attackCheck.ok, false);
});

function makeCombatFixture(seed = 11) {
  const ecs = new WorldEcs();
  const combat = new CombatSystem(ecs, new Rng(seed));
  const hero = ecs.createEntity({
    position: { x: 0, y: 0, facing: 0 },
    health: { current: 300, max: 300 },
    mana: { current: 200, max: 200, regenPerTick: 1 },
    identity: { name: "Hero", kind: "player", faction: "heroes", level: 10 },
    respawn: { spawnX: 0, spawnY: 0, respawnTicks: 100 },
  });
  const mob = ecs.createEntity({
    position: { x: 1.5, y: 0, facing: Math.PI },
    health: { current: 500, max: 500 },
    mana: { current: 100, max: 100 },
    identity: { name: "Goblin", kind: "moss_goblin", faction: "monsters", level: 8 },
    respawn: { spawnX: 1.5, spawnY: 0, respawnTicks: 100 },
  });
  combat.register(hero, new StatBlock({ strength: 30, intellect: 30, stamina: 20, armor: 50, level: 10, hitChance: 1, critChance: 0 }), {
    abilities: ["slash", "fireball", "heal", "poison_stab", "taunt", "shield_wall", "battle_shout", "frost_nova", "whirlwind", "renew", "root"],
  });
  combat.register(mob, new StatBlock({ strength: 12, intellect: 5, stamina: 20, armor: 10, level: 8, dodgeChance: 0 }), {
    abilities: ["slash"],
  });
  return { ecs, combat, hero, mob };
}

test("combat abilities: damage, cooldown, mana, threat, buffs, dots, healing, cast time", () => {
  const { ecs, combat, hero, mob } = makeCombatFixture();
  const slash = combat.useAbility(hero, "slash", mob, 0);
  assert.equal(slash.ok, true);
  assert.ok(slash.results[0].damage > 0);
  assert.ok(ecs.getComponent(mob, "health").current < 500);
  assert.ok(combat.get(mob).threatOf(hero) > 0);
  const tooSoon = combat.useAbility(hero, "slash", mob, 1);
  assert.equal(tooSoon.ok, false);
  assert.ok(["cooldown", "global_cooldown"].includes(tooSoon.reason));
  const friendlyFire = combat.useAbility(hero, "slash", hero, 100);
  assert.equal(friendlyFire.ok, false);
  const cast = combat.useAbility(hero, "fireball", mob, 100);
  assert.equal(cast.ok, true);
  assert.equal(cast.casting, true);
  const healthBeforeDot = ecs.getComponent(mob, "health").current;
  combat.tick(cast.completesTick);
  assert.ok(ecs.getComponent(mob, "health").current < healthBeforeDot);
  assert.ok(combat.get(mob).auras.some((a) => a.id === "fireball_dot"));
  const healthAfterCast = ecs.getComponent(mob, "health").current;
  for (let tick = cast.completesTick + 1; tick < cast.completesTick + 60; tick++) {
    combat.tick(tick);
  }
  assert.ok(ecs.getComponent(mob, "health").current < healthAfterCast);
  ecs.getComponent(hero, "health").current = 100;
  const healCast = combat.useAbility(hero, "heal", hero, 500);
  assert.equal(healCast.ok, true);
  combat.tick(healCast.completesTick);
  assert.ok(ecs.getComponent(hero, "health").current > 100);
  const buff = combat.useAbility(hero, "shield_wall", null, 700);
  assert.equal(buff.ok, true);
  assert.ok(combat.get(hero).effectiveStats().armor > 50);
  const taunt = combat.useAbility(hero, "taunt", mob, 900);
  assert.equal(taunt.ok, true);
  assert.equal(combat.get(mob).highestThreatTarget(910, () => true), hero);
  const outOfRange = combat.useAbility(hero, "slash", mob, 2000);
  assert.ok(outOfRange.ok || outOfRange.reason !== "not_learned");
  ecs.getComponent(mob, "position").x = 100;
  const farSlash = combat.useAbility(hero, "slash", mob, 3000);
  assert.equal(farSlash.ok, false);
  assert.equal(farSlash.reason, "out_of_range");
  assert.ok(combat.damageMeter().length >= 2);
  assert.ok(experienceForKill(10, 5, 100) > experienceForKill(1, 10, 100));
  assert.equal(levelFromExperience(0).level, 1);
  assert.ok(levelFromExperience(100000).level > 5);
});

test("combat aoe, slow and root auras affect movement factor", () => {
  const { combat, hero, mob } = makeCombatFixture(23);
  const nova = combat.useAbility(hero, "frost_nova", mob, 0);
  assert.equal(nova.ok, true);
  assert.ok(combat.get(mob).moveSpeedFactor() < 1);
  const root = combat.useAbility(hero, "root", mob, 300);
  assert.equal(root.ok, true);
  assert.equal(combat.get(mob).isRooted(310), true);
  assert.equal(combat.get(mob).moveSpeedFactor(), 0);
  assert.equal(combat.get(mob).dispel("debuff", 1), 1);
});

test("economy wallet, inventory stacking, equipment, shop and consumables", () => {
  const wallet = new Wallet(1, 50, 25);
  assert.equal(wallet.copperTotal, 15025);
  assert.deepEqual(Wallet.fromCopper(15025), { gold: 1, silver: 50, copper: 25, totalCopper: 15025 });
  assert.equal(wallet.spend(999999).ok, false);
  const inventory = new Inventory(4);
  assert.equal(inventory.add("herb", 150).ok, true);
  assert.equal(inventory.countOf("herb"), 150);
  assert.equal(inventory.usedSlots(), 2);
  assert.equal(inventory.remove("herb", 60).ok, true);
  assert.equal(inventory.countOf("herb"), 90);
  assert.equal(inventory.add("iron_sword", 1).ok, true);
  const swordSlot = inventory.slots.findIndex((s) => s && s.itemId === "iron_sword");
  const equipped = inventory.equip(swordSlot);
  assert.equal(equipped.ok, true);
  assert.ok(inventory.equipmentBonuses().attackPower > 0);
  const shop = new Shop("Test Shop", { health_potion: { quantity: 5 } });
  const richWallet = new Wallet(10, 0, 0);
  const bought = shop.buy(richWallet, inventory, "health_potion", 2);
  assert.equal(bought.ok, true);
  assert.equal(inventory.countOf("health_potion"), 2);
  const sold = shop.sell(richWallet, inventory, "health_potion", 1);
  assert.equal(sold.ok, true);
  const health = { current: 10, max: 200, dead: false };
  const used = inventory.useConsumable("health_potion", health, null);
  assert.equal(used.ok, true);
  assert.ok(health.current > 10);
  assert.ok(shop.catalog().length >= 1);
  assert.ok(inventory.totalVendorValue() >= 0);
  const restored = Inventory.deserialize(inventory.serialize());
  assert.equal(restored.countOf("herb"), 90);
});

test("auction house bidding, buyout, expiration, crafting, loot and trade", () => {
  const ah = new AuctionHouse();
  const sellerWallet = new Wallet(5, 0, 0);
  const sellerInv = new Inventory(10);
  sellerInv.add("mithril_ore", 3);
  const listing = ah.createListing("seller", sellerWallet, sellerInv, "mithril_ore", 3, 10000, 0, 1000);
  assert.equal(listing.ok, true);
  assert.equal(sellerInv.countOf("mithril_ore"), 0);
  const bidderWallet = new Wallet(5, 0, 0);
  const lowBid = ah.placeBid(listing.listing.id, "bidder", bidderWallet, 100, 10);
  assert.equal(lowBid.ok, false);
  const bid = ah.placeBid(listing.listing.id, "bidder", bidderWallet, 6000, 10);
  assert.equal(bid.ok, true);
  const buyerWallet = new Wallet(5, 0, 0);
  const buyout = ah.buyout(listing.listing.id, "buyer", buyerWallet, 20);
  assert.equal(buyout.ok, true);
  assert.ok(ah.collectMail("seller").some((m) => m.type === "auction_sale"));
  assert.ok(ah.collectMail("buyer").some((m) => m.type === "auction_item"));
  assert.ok(ah.collectMail("bidder").some((m) => m.type === "bid_refund"));
  assert.ok(ah.averagePrice("mithril_ore") > 0);
  const expiring = ah.createListing("seller", sellerWallet, (() => { const inv = new Inventory(5); inv.add("herb", 5); return inv; })(), "herb", 5, 500, 0, 50);
  assert.equal(expiring.ok, true);
  const expired = ah.processExpirations(100);
  assert.ok(expired.some((e) => e.outcome === "returned"));
  const crafting = new CraftingSystem(new Rng(5));
  const crafterInv = new Inventory(10);
  crafterInv.add("herb", 4);
  crafterInv.add("mushroom", 2);
  const crafted = crafting.craft("p1", crafterInv, "health_potion", 0);
  assert.equal(crafted.ok, true);
  assert.ok(crafterInv.countOf("health_potion") >= 2);
  assert.equal(crafting.canCraft("p1", crafterInv, "mithril_blade").ok, false);
  const loot = rollLoot("moss_goblin", new Rng(1), { goldMin: 10, goldMax: 20 });
  assert.ok(loot.goldCopper >= 10 && loot.goldCopper <= 20);
  const trade = new TradeSession("a", "b");
  const wallets = new Map([["a", new Wallet(1, 0, 0)], ["b", new Wallet(0, 0, 0)]]);
  const inventories = new Map([["a", new Inventory(5)], ["b", new Inventory(5)]]);
  inventories.get("a").add("herb", 3);
  trade.offerItem("a", "herb", 3);
  trade.offerGold("b", 0);
  trade.confirm("a");
  const both = trade.confirm("b");
  assert.equal(both.bothConfirmed, true);
  assert.equal(trade.execute(wallets, inventories).ok, true);
  assert.equal(inventories.get("b").countOf("herb"), 3);
});

test("quests, party, guild, chat and friends", () => {
  const log = new QuestLog("p1");
  assert.equal(log.accept("goblin_ears", 10, 0).ok, false);
  assert.equal(log.accept("boar_problem", 1, 0).ok, true);
  log.recordEvent("kill", "meadow_boar", 5);
  assert.equal(log.isComplete("boar_problem"), true);
  const wallet = new Wallet();
  const inventory = new Inventory(10);
  const turnedIn = log.turnIn("boar_problem", 10, inventory, wallet);
  assert.equal(turnedIn.ok, true);
  assert.ok(wallet.copperTotal > 0);
  assert.equal(inventory.countOf("health_potion"), 2);
  assert.equal(log.accept("goblin_ears", 5, 20).ok, true);
  const manager = new PartyManager();
  const created = manager.createParty("leader");
  assert.equal(created.ok, true);
  manager.invite("leader", "member", 0);
  assert.equal(manager.acceptInvite("member", created.party.id, 1).ok, true);
  const party = manager.partyOf("leader");
  const xpShares = party.splitExperience(1000, new Map([["leader", 10], ["member", 10]]));
  assert.ok(xpShares.get("leader") > 400);
  const goldShares = party.splitGold(101);
  assert.equal(goldShares.get("leader") + goldShares.get("member"), 101);
  assert.ok(["leader", "member"].includes(party.nextLootRecipient()));
  const guild = new Guild(1, "Sata Andagi", "founder");
  guild.invite("founder", "recruit1");
  guild.acceptInvite("recruit1", 0);
  assert.equal(guild.members.get("recruit1").rank, "recruit");
  guild.promote("founder", "recruit1");
  guild.promote("founder", "recruit1");
  assert.equal(guild.members.get("recruit1").rank, "veteran");
  const memberWallet = new Wallet(1, 0, 0);
  guild.depositGold("recruit1", memberWallet, 1000);
  assert.equal(guild.bankCopper, 1000);
  const tax = guild.collectTax("recruit1", 10000);
  assert.equal(tax.tax, 200);
  assert.equal(tax.net, 9800);
  const chat = new ChatSystem();
  const sent = chat.send("world", "p1", "Osaka", "hello badword world", 0);
  assert.equal(sent.ok, true);
  assert.ok(!sent.message.text.includes("badword"));
  chat.block("p2", "p1");
  assert.equal(chat.historyFor("world", "p2").length, 0);
  assert.equal(chat.historyFor("world", "p3").length, 1);
  chat.mute("p1", 1000);
  assert.equal(chat.send("world", "p1", "Osaka", "hi", 10).ok, false);
  assert.deepEqual(chat.parseCommand("/g hello guild"), { type: "chat", channel: "guild", args: ["hello", "guild"], text: "hello guild" });
  assert.equal(chat.parseCommand("/roll 20").max, 20);
  const friends = new FriendList();
  friends.sendRequest("a", "b");
  friends.acceptRequest("b", "a");
  assert.ok(friends.areFriends("a", "b"));
  assert.deepEqual(friends.onlineFriends("a", new Set(["b", "c"])), ["b"]);
});

test("replication snapshot, delta roundtrip, client view, interpolation, persistence", () => {
  const sim = new MmoSimulation({ seed: 31 });
  const player = sim.createPlayer("Osaka", { x: 0, y: 0 });
  sim.populateMobsAround(0, 0, 5, 30);
  const ids = sim.ecs.query(["position", "identity"]);
  const snap1 = createSnapshot(sim.ecs, ids, 0);
  sim.runTicks(10);
  const snap2 = createSnapshot(sim.ecs, ids, 10);
  const delta = diffSnapshots(snap1, snap2);
  const rebuilt = applyDelta(snap1, delta);
  assert.equal(rebuilt.entityCount, snap2.entityCount);
  for (const entity of snap2.entities) {
    const match = rebuilt.entities.find((e) => e.id === entity.id);
    assert.ok(match);
    assert.equal(match.health, entity.health);
    assert.ok(Math.abs(match.x - entity.x) < 0.001);
  }
  const view = new ClientView(player.entityId, 60);
  const first = view.buildUpdate(sim.ecs, ids, 10, sim.ecs.getComponent(player.entityId, "position"));
  assert.equal(first.type, "snapshot");
  sim.runTicks(5);
  const second = view.buildUpdate(sim.ecs, ids, 15, sim.ecs.getComponent(player.entityId, "position"));
  assert.equal(second.type, "delta");
  assert.ok(view.stats().bytesSent > 0);
  const buffer = new InterpolationBuffer(2);
  buffer.push(snap1);
  buffer.push(snap2);
  const sampled = buffer.sample(12);
  assert.ok(sampled.entities.length > 0);
  const saved = sim.savePlayer(player.entityId);
  assert.ok(saved.checksum);
  const loaded = sim.characterStore.load(player.characterId);
  assert.equal(loaded.name, "Osaka");
  assert.equal(loaded.inventory.countOf("bread"), 5);
  const record = new CharacterRecord({ characterId: 99, accountId: "acc", name: "Migrated", version: 0, gold: 3 });
  const migrated = CharacterRecord.deserialize(record.serialize(0));
  assert.ok(migrated);
  const store = new CharacterStore();
  store.save(loaded, 100);
  const json = store.exportJson();
  const store2 = new CharacterStore();
  assert.equal(store2.importJson(json), 1);
  const packet = encodePacket("move", { x: 1, y: 2 });
  assert.equal(decodePacket(packet).ok, true);
  assert.equal(decodePacket({ ...packet, body: "{}" }).ok, false);
  const inputBuffer = new InputBuffer();
  assert.equal(inputBuffer.push({ sequence: 2, tick: 5 }).ok, true);
  assert.equal(inputBuffer.push({ sequence: 1, tick: 4 }).ok, true);
  assert.equal(inputBuffer.push({ sequence: 1, tick: 4 }).ok, false);
  assert.equal(inputBuffer.drainForTick(5).length, 2);
  assert.equal(inputBuffer.acknowledge(), 2);
});

test("simulation: players, bots, mobs, combat, loot, quests over ticks", () => {
  const sim = new MmoSimulation({ seed: 2024 });
  const hero = sim.createPlayer("Hero", { x: 0, y: 0, level: 5 });
  const bots = [];
  for (let i = 0; i < 4; i++) {
    bots.push(sim.createPlayer(`Bot${i}`, { isBot: true, x: i * 2, y: i, level: 5 }));
  }
  const mobs = sim.populateMobsAround(0, 0, 16, 36);
  assert.equal(mobs.length, 16);
  const inputResult = sim.applyPlayerInput(hero.entityId, { mask: MOVE_INPUT.FORWARD, facing: 0 });
  assert.equal(inputResult.ok, true);
  sim.runTicks(300);
  const stats = sim.stats();
  assert.equal(stats.tick, 300);
  assert.ok(stats.entities >= 21);
  assert.ok(stats.world.loadedChunks > 0);
  assert.ok(stats.checksum);
  const totalDamage = sim.combat.damageMeter().reduce((sum, row) => sum + row.damageDealt, 0);
  assert.ok(totalDamage > 0, "bots and mobs should deal damage");
  const chatResult = sim.chat.send("world", hero.entityId, "Hero", "sata andagi!", sim.tickCount);
  assert.equal(chatResult.ok, true);
  const update = sim.clientUpdate(hero.entityId);
  assert.ok(update.type === "snapshot" || update.type === "delta");
  const savedAll = sim.saveAllPlayers();
  assert.equal(savedAll.length, 5);
});

test("deterministic scenario: same seed same checksum, different seed differs", () => {
  const run1 = runDeterministicScenario(99, 5, 20, 300);
  const run2 = runDeterministicScenario(99, 5, 20, 300);
  assert.equal(run1.checksum, run2.checksum);
  assert.equal(run1.stats.tick, 300);
  const run3 = runDeterministicScenario(100, 5, 20, 300);
  assert.notEqual(run1.checksum, run3.checksum);
});
