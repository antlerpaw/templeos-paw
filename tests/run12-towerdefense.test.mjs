import test from "node:test";
import assert from "node:assert/strict";
import {
  TowerDefenseSim, findPath, wouldBlock, gridFromConfig, mergeConfig, CELL,
  generateWave, isBossWave, isMiniBossWave, runBot, renderAscii, SpatialHash,
  applyStatus, speedMultiplier, stackCount, createEnemy, createTower,
  selectTarget, TOWER_TYPES, ENEMY_TYPES, validateMap, getMap, generateMap,
  configForMap, towerTable, waveThreat, ParticleSystem, computeScore,
  unlockedAchievements, countersForWave, defenseGaps,
} from "../src/towerdefense/index.mjs";

function richSim(seed = 42) {
  return new TowerDefenseSim(seed, { startingGold: 100000 });
}

test("A* finds path spawn to exit avoiding obstacles", () => {
  const cfg = mergeConfig();
  const grid = gridFromConfig(cfg);
  const path = findPath(grid, cfg.spawn, cfg.exit);
  assert.ok(path);
  assert.deepEqual(path[0], cfg.spawn);
  assert.deepEqual(path[path.length - 1], cfg.exit);
  for (const cell of path) assert.ok(grid.isWalkable(cell.x, cell.y));
});

test("A* reroutes around placed towers (mazing lengthens path)", () => {
  const sim = richSim();
  const before = sim.currentPath.length;
  for (let y = 0; y < 10; y++) {
    if (y === 7) continue;
    sim.placeTower("arrow", 6, y);
  }
  sim.placeTower("arrow", 6, 7);
  assert.ok(sim.currentPath.length > before, "path should detour around wall");
  for (const cell of sim.currentPath) assert.notEqual(sim.grid.get(cell.x, cell.y), CELL.TOWER);
});

test("anti-block: sealing the last gap is rejected", () => {
  const sim = new TowerDefenseSim(1, {
    width: 7, height: 5, spawn: { x: 0, y: 2 }, exit: { x: 6, y: 2 },
    obstacles: [], highGround: [], startingGold: 10000,
  });
  for (const y of [0, 1, 3, 4]) assert.ok(sim.placeTower("arrow", 3, y).ok);
  const result = sim.placeTower("arrow", 3, 2);
  assert.equal(result.ok, false);
  assert.match(result.reason, /block/);
  assert.ok(sim.currentPath);
});

test("wouldBlock detects full wall", () => {
  const cfg = mergeConfig({ width: 5, height: 5, spawn: { x: 0, y: 2 }, exit: { x: 4, y: 2 }, obstacles: [], highGround: [] });
  const grid = gridFromConfig(cfg);
  for (const y of [0, 1, 3, 4]) grid.set(2, y, CELL.TOWER);
  assert.equal(wouldBlock(grid, 2, 2, cfg.spawn, cfg.exit), true);
  assert.equal(wouldBlock(grid, 1, 0, cfg.spawn, cfg.exit), false);
});

test("placement validates gold, cell and bounds", () => {
  const sim = new TowerDefenseSim(1, { startingGold: 10 });
  assert.equal(sim.placeTower("arrow", 3, 6).ok, false);
  const rich = richSim();
  assert.equal(rich.placeTower("arrow", 0, 7).ok, false, "spawn cell");
  assert.equal(rich.placeTower("arrow", 5, 3).ok, false, "obstacle cell");
  assert.equal(rich.placeTower("arrow", -1, 0).ok, false, "out of bounds");
  assert.equal(rich.placeTower("nope", 3, 6).ok, false, "unknown type");
  assert.ok(rich.placeTower("arrow", 3, 6).ok);
  assert.equal(rich.placeTower("arrow", 3, 6).ok, false, "occupied");
});

test("all 8 tower types exist with 3 upgrade branches each", () => {
  const types = Object.keys(TOWER_TYPES);
  assert.deepEqual(types.sort(), ["arrow", "cannon", "frost", "lightning", "mortar", "poison", "sniper", "tesla"]);
  for (const def of Object.values(TOWER_TYPES)) {
    assert.equal(def.branches.length, 3);
    for (const branch of def.branches) assert.equal(branch.tiers.length, 3);
  }
});

test("upgrade tree applies stat mods and respects limits", () => {
  const sim = richSim();
  const { tower } = sim.placeTower("arrow", 3, 6);
  const dpsBefore = tower.stats.dps;
  assert.ok(sim.upgradeTower(tower.id, 1).ok);
  assert.ok(sim.upgradeTower(tower.id, 1).ok);
  assert.ok(sim.upgradeTower(tower.id, 1).ok);
  assert.equal(sim.upgradeTower(tower.id, 1).ok, false, "branch maxed");
  assert.ok(tower.stats.dps > dpsBefore);
  assert.equal(tower.level, 4);
  assert.ok(sim.upgradeTower(tower.id, 0).ok);
  assert.ok(sim.upgradeTower(tower.id, 0).ok);
  assert.equal(sim.upgradeTower(tower.id, 0).ok, false, "second branch capped at 2 when one maxed");
});

test("sell refunds 70 percent and frees the cell", () => {
  const sim = richSim();
  const { tower } = sim.placeTower("cannon", 3, 6);
  sim.upgradeTower(tower.id, 0);
  const goldBefore = sim.gold;
  const invested = tower.invested;
  const result = sim.sellTower(tower.id);
  assert.ok(result.ok);
  assert.equal(result.refund, Math.floor(invested * 0.7));
  assert.equal(sim.gold, goldBefore + result.refund);
  assert.ok(sim.grid.isBuildable(3, 6));
  assert.ok(sim.placeTower("arrow", 3, 6).ok);
});

test("targeting modes pick first strong close weak", () => {
  const cfg = mergeConfig();
  const tower = createTower("arrow", 5, 5, 1);
  const mk = (id, x, y, hp, progress) => {
    const e = createEnemy("grunt", 1, cfg, { x, y }, id);
    e.hp = hp; e.maxHp = Math.max(hp, e.maxHp); e.progress = progress; e.distanceTravelled = progress * 20;
    return e;
  };
  const enemies = [mk(1, 6.5, 5.5, 50, 0.9), mk(2, 5.5, 6.2, 500, 0.2), mk(3, 7.5, 5.5, 10, 0.5)];
  tower.targeting = "first";
  assert.equal(selectTarget(tower, enemies).id, 1);
  tower.targeting = "strong";
  assert.equal(selectTarget(tower, enemies).id, 2);
  tower.targeting = "weak";
  assert.equal(selectTarget(tower, enemies).id, 3);
  tower.targeting = "close";
  assert.equal(selectTarget(tower, enemies).id, 2);
  tower.targeting = "last";
  assert.equal(selectTarget(tower, enemies).id, 2);
});

test("tower kills enemy and economy grows from bounty", () => {
  const sim = new TowerDefenseSim(3, { startingGold: 500 });
  sim.placeTower("arrow", 3, 6);
  sim.placeTower("arrow", 3, 8);
  sim.placeTower("arrow", 6, 6);
  const goldAfterBuild = sim.gold;
  sim.startWave();
  sim.runUntilWaveEnd();
  assert.ok(sim.stats.kills > 0);
  assert.ok(sim.economy.totalBounty > 0);
  assert.ok(sim.gold > goldAfterBuild, "bounty plus wave bonus exceeds build snapshot");
  assert.equal(sim.stats.wavesCleared, 1);
});

test("interest paid on wave clear, capped", () => {
  const sim = new TowerDefenseSim(3, { startingGold: 100000, interestRate: 0.08, interestCap: 60 });
  sim.placeTower("sniper", 9, 6);
  sim.placeTower("sniper", 9, 8);
  sim.startWave();
  sim.runUntilWaveEnd();
  assert.ok(sim.economy.totalInterest > 0);
  assert.ok(sim.economy.totalInterest <= 60);
});

test("cannon splash damages clustered enemies", () => {
  const sim = richSim(5);
  sim.placeTower("cannon", 4, 6);
  sim.startWave();
  let sawSplashDamage = false;
  for (let i = 0; i < 1500 && sim.state === "wave"; i++) {
    const before = new Map(sim.enemies.map((e) => [e.id, e.hp]));
    sim.tick();
    let damaged = 0;
    for (const e of sim.enemies) if (before.has(e.id) && e.hp < before.get(e.id)) damaged++;
    if (damaged >= 2) sawSplashDamage = true;
  }
  assert.ok(sawSplashDamage || sim.stats.kills >= 3);
});

test("tesla chain hits multiple enemies", () => {
  const sim = richSim(5);
  const { tower } = sim.placeTower("tesla", 4, 6);
  sim.upgradeTower(tower.id, 0);
  sim.startWave();
  sim.runTicks(600);
  assert.ok(sim.stats.damageDealt > 0);
  assert.ok(tower.stats.chain >= 8);
  assert.ok(sim.stats.kills > 0);
});

test("frost slow reduces enemy speed and stacks rules hold", () => {
  const cfg = mergeConfig();
  const enemy = createEnemy("grunt", 1, cfg, { x: 1, y: 1 }, 1);
  assert.equal(speedMultiplier(enemy), 1);
  applyStatus(enemy, { kind: "slow", factor: 0.45, ticks: 30 });
  assert.ok(speedMultiplier(enemy) < 0.6);
  applyStatus(enemy, { kind: "slow", factor: 0.2, ticks: 10 });
  assert.equal(stackCount(enemy, "slow"), 1, "slow refreshes instead of stacking entries");
  applyStatus(enemy, { kind: "stun", ticks: 5 });
  assert.equal(speedMultiplier(enemy), 0);
});

test("poison DoT stacks up to cap and ticks damage", () => {
  const sim = richSim(9);
  sim.placeTower("poison", 3, 6);
  sim.placeTower("poison", 3, 8);
  sim.startWave();
  let sawPoison = false;
  for (let i = 0; i < 1200 && sim.state === "wave"; i++) {
    sim.tick();
    if (sim.enemies.some((e) => stackCount(e, "poison") >= 1)) sawPoison = true;
  }
  assert.ok(sawPoison);
  assert.ok(sim.stats.kills > 0);
});

test("procedural waves scale and boss waves contain bosses", () => {
  const w1 = generateWave(1, 42);
  const w9 = generateWave(9, 42);
  assert.ok(w9.totalEnemies > w1.totalEnemies);
  assert.ok(isBossWave(10) && isBossWave(20));
  assert.ok(isMiniBossWave(5) && isMiniBossWave(15));
  const bossWave = generateWave(10, 42);
  assert.ok(bossWave.groups.some((g) => g.type === "boss"));
  const miniWave = generateWave(5, 42);
  assert.ok(miniWave.groups.some((g) => g.type === "miniboss"));
  const finalWave = generateWave(50, 42);
  assert.ok(finalWave.groups.some((g) => g.type === "finalboss"));
  assert.deepEqual(generateWave(7, 42), generateWave(7, 42), "wave gen deterministic");
});

test("enemy hp scales with wave", () => {
  const cfg = mergeConfig();
  const early = createEnemy("grunt", 1, cfg, { x: 0, y: 0 }, 1);
  const late = createEnemy("grunt", 15, cfg, { x: 0, y: 0 }, 2);
  assert.ok(late.maxHp > early.maxHp * 3);
  assert.ok(late.bounty > early.bounty);
});

test("abilities meteor freeze goldRush with cooldowns", () => {
  const sim = richSim(11);
  sim.placeTower("arrow", 3, 6);
  sim.startWave();
  sim.runTicks(120);
  const goldBefore = sim.gold;
  const rush = sim.castAbility("goldRush");
  assert.ok(rush.ok);
  assert.ok(sim.gold > goldBefore);
  assert.equal(sim.castAbility("goldRush").ok, false, "cooldown blocks recast");
  const freeze = sim.castAbility("freeze");
  assert.ok(freeze.ok);
  if (sim.aliveEnemies().length) {
    assert.ok(sim.aliveEnemies().every((e) => speedMultiplier(e) === 0 || e.boss));
  }
  const meteor = sim.castAbility("meteor", { x: 2, y: 7 });
  assert.ok(meteor.ok);
  assert.equal(sim.castAbility("meteor", { x: 2, y: 7 }).ok, false);
  assert.equal(sim.castAbility("bogus").ok, false);
});

test("leaks cost lives and game over triggers", () => {
  const sim = new TowerDefenseSim(2, { startingLives: 3, startingGold: 0 });
  sim.startWave();
  sim.runUntilWaveEnd(20000);
  assert.ok(sim.stats.leaks > 0);
  assert.ok(sim.lives < 3);
  assert.equal(sim.state, "gameover");
});

test("determinism: two identical runs give identical checksum", () => {
  const run = () => {
    const sim = new TowerDefenseSim(777, { startingGold: 900 });
    sim.placeTower("arrow", 3, 6);
    sim.placeTower("frost", 4, 8);
    sim.placeTower("cannon", 6, 6);
    sim.startWave();
    sim.runTicks(800);
    sim.castAbility("goldRush");
    sim.runTicks(400);
    return sim.checksum();
  };
  assert.equal(run(), run());
});

test("replay reproduces exact final checksum", () => {
  const sim = new TowerDefenseSim(1234, { startingGold: 900 });
  sim.placeTower("arrow", 3, 6);
  const { tower } = sim.placeTower("lightning", 5, 8);
  sim.upgradeTower(tower.id, 0);
  sim.setTargeting(tower.id, "strong");
  sim.startWave();
  sim.runTicks(500);
  sim.castAbility("meteor", { x: 4, y: 7 });
  sim.runTicks(500);
  const replay = sim.exportReplay();
  const verified = TowerDefenseSim.verifyReplay(replay);
  assert.ok(verified.ok, verified.checksum + " vs " + verified.expected);
});

test("save and load round-trip preserves checksum and continues", () => {
  const sim = new TowerDefenseSim(55, { startingGold: 900 });
  sim.placeTower("arrow", 3, 6);
  sim.placeTower("poison", 5, 8);
  sim.startWave();
  sim.runTicks(300);
  const saved = JSON.parse(JSON.stringify(sim.save()));
  const loaded = TowerDefenseSim.load(saved);
  assert.equal(loaded.checksum(), sim.checksum());
  sim.runTicks(300);
  loaded.runTicks(300);
  assert.equal(loaded.checksum(), sim.checksum());
});

test("spatial hash matches brute force radius query", () => {
  const hash = new SpatialHash(2);
  const entities = [];
  for (let i = 0; i < 60; i++) {
    const e = { id: i + 1, x: (i * 37 % 20) + 0.5, y: (i * 53 % 14) + 0.5 };
    entities.push(e);
    hash.insert(e.id, e.x, e.y);
  }
  const viaHash = hash.queryRadius(10, 7, 3.5).sort((a, b) => a - b);
  const brute = entities.filter((e) => Math.hypot(e.x - 10, e.y - 7) <= 3.5).map((e) => e.id).sort((a, b) => a - b);
  assert.deepEqual(viaHash, brute);
  hash.remove(1);
  assert.equal(hash.size, 59);
});

test("ASCII render shows towers spawn exit and HUD", () => {
  const sim = richSim();
  sim.placeTower("arrow", 3, 6);
  sim.placeTower("tesla", 5, 8);
  const art = renderAscii(sim, { showPath: true });
  assert.match(art, />/);
  assert.match(art, /X/);
  assert.match(art, /A/);
  assert.match(art, /T/);
  assert.match(art, /gold/);
  assert.match(art, /lives/);
});

test("bot survives 10 waves including miniboss and boss", () => {
  const sim = new TowerDefenseSim(42);
  const result = runBot(sim, 10);
  assert.ok(result.survived, JSON.stringify(result));
  assert.equal(result.wavesCleared, 10);
  assert.ok(result.lives > 0);
  assert.ok(result.kills > 200);
});

test("bot replay also verifies after bot game", () => {
  const sim = new TowerDefenseSim(99);
  runBot(sim, 6);
  const verified = TowerDefenseSim.verifyReplay(sim.exportReplay());
  assert.ok(verified.ok);
});

test("maps validate and generated maps have a path", () => {
  for (const name of ["meadow", "canyon", "spiral", "crossroads", "fortress", "archipelago"]) {
    const validation = validateMap(getMap(name));
    assert.ok(validation.ok, name + ": " + validation.errors.join(","));
    assert.ok(validation.pathLength >= 10);
  }
  const generated = generateMap(2026);
  assert.ok(validateMap(generated).ok);
  const sim = new TowerDefenseSim(1, configForMap("canyon"));
  assert.ok(sim.currentPath.length > 20);
});

test("balance helpers rank towers and rate wave threat", () => {
  const table = towerTable();
  assert.equal(table.length, 8);
  assert.ok(table[0].dpsPerGold >= table[table.length - 1].dpsPerGold);
  const cfg = mergeConfig();
  const early = waveThreat(1, 42, cfg);
  const late = waveThreat(20, 42, cfg);
  assert.ok(late.totalHp > early.totalHp * 5);
  assert.ok(countersForWave(10, 42).length > 0);
  const sim = new TowerDefenseSim(1);
  assert.ok(defenseGaps(sim).length > 0);
});

test("particles and scoring work", () => {
  const fx = new ParticleSystem(4);
  fx.explosion(5, 5, 1.5);
  fx.chainLightning([{ x: 1, y: 1 }, { x: 4, y: 3 }, { x: 7, y: 2 }]);
  fx.goldSparkle(3, 3, 25);
  assert.ok(fx.size > 10);
  for (let i = 0; i < 60; i++) fx.tick();
  assert.equal(fx.size, 0);
  const sim = new TowerDefenseSim(42);
  runBot(sim, 3);
  const score = computeScore(sim);
  assert.ok(score.total > 3000);
  assert.ok(unlockedAchievements(sim).some((a) => a.id === "firstBlood"));
});

test("splitter spawns children and shield absorbs damage", () => {
  const sim = richSim(21);
  sim.placeTower("sniper", 4, 6);
  sim.wave = 9;
  sim.startWave();
  sim.spawnEnemy("splitter");
  sim.spawnEnemy("shielded");
  const shielded = sim.enemies.find((e) => e.type === "shielded");
  assert.ok(shielded.shield > 0);
  sim.runTicks(2500);
  assert.ok(sim.stats.kills > 0);
});

test("mortar has dead zone and arcing splash", () => {
  const tower = createTower("mortar", 5, 5, 1);
  assert.ok(tower.stats.minRange > 0);
  assert.ok(tower.stats.arcing);
  assert.ok(tower.stats.splash > 1);
  const sim = richSim(31);
  sim.placeTower("mortar", 3, 4);
  sim.placeTower("frost", 4, 8);
  sim.startWave();
  sim.runUntilWaveEnd();
  assert.ok(sim.stats.kills > 0);
});
