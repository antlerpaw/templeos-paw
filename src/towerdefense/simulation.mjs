import { mergeConfig, validateConfig, TOWER_TYPES, TARGETING_MODES, TICK_SECONDS } from "./config.mjs";
import { Grid, gridFromConfig, CELL, cellCenter, worldToCell } from "./grid.mjs";
import { findPath, wouldBlock, pathWaypoints } from "./pathfinding.mjs";
import { Rng, checksumHex, quantize, deepClone } from "./rng.mjs";
import { createEnemy, moveEnemy, setEnemyPath, tickRegenAndAura, serializeEnemy, deserializeEnemy, applyDamage } from "./enemies.mjs";
import { createTower, nextUpgrade, applyUpgrade, sellValue, selectTarget, predictPosition, serializeTower, deserializeTower } from "./towers.mjs";
import { createProjectile, ProjectilePool, serializeProjectile, deserializeProjectile } from "./projectiles.mjs";
import { generateWave, WaveSpawner } from "./waves.mjs";
import { Economy } from "./economy.mjs";
import { AbilitySystem, bestMeteorTarget } from "./abilities.mjs";
import { SpatialHash } from "./spatial.mjs";
import { tickStatuses } from "./status.mjs";
export class TowerDefenseSim {
  constructor(seed = 1, overrides = {}) {
    this.seed = typeof seed === "string" ? seed : seed >>> 0;
    this.cfg = mergeConfig(overrides);
    const errors = validateConfig(this.cfg);
    if (errors.length) throw new Error("invalid config: " + errors.join("; "));
    this.rng = new Rng(this.seed);
    this.grid = gridFromConfig(this.cfg);
    this.economy = new Economy(this.cfg);
    this.abilities = new AbilitySystem();
    this.spatial = new SpatialHash(2);
    this.towers = [];
    this.enemies = [];
    this.projectiles = new ProjectilePool();
    this.tickCount = 0;
    this.wave = 1;
    this.state = "build";
    this.spawner = null;
    this.waveDef = null;
    this.nextTowerId = 1;
    this.nextEnemyId = 1;
    this.nextProjectileId = 1;
    this.actions = [];
    this.events = [];
    this.stats = {
      kills: 0, leaks: 0, shots: 0, damageDealt: 0, wavesCleared: 0,
      bestWave: 0, towersBuilt: 0, towersSold: 0, upgrades: 0, abilitiesCast: 0,
    };
    this.currentPath = findPath(this.grid, this.cfg.spawn, this.cfg.exit);
    if (!this.currentPath) throw new Error("no initial path from spawn to exit");
  }
  get gold() { return this.economy.gold; }
  get lives() { return this.economy.lives; }
  recordAction(kind, args) {
    this.actions.push({ tick: this.tickCount, kind, args: deepClone(args) });
  }
  emit(event) {
    this.events.push({ tick: this.tickCount, ...event });
    if (this.events.length > 2000) this.events.splice(0, this.events.length - 2000);
  }
  towerById(id) {
    return this.towers.find((t) => t.id === id) || null;
  }
  enemyById(id) {
    return this.enemies.find((e) => e.id === id) || null;
  }
  aliveEnemies() {
    return this.enemies.filter((e) => e.alive && !e.leaked);
  }
  canPlace(type, x, y) {
    const def = TOWER_TYPES[type];
    if (!def) return { ok: false, reason: "unknown tower" };
    if (!this.grid.inBounds(x, y)) return { ok: false, reason: "out of bounds" };
    if (!this.grid.isBuildable(x, y)) return { ok: false, reason: "cell not buildable" };
    if (this.economy.gold < def.cost) return { ok: false, reason: "not enough gold", cost: def.cost };
    for (const e of this.aliveEnemies()) {
      if (!e.flying && Math.floor(e.x) === x && Math.floor(e.y) === y) {
        return { ok: false, reason: "enemy in cell" };
      }
    }
    const enemyCells = this.aliveEnemies().filter((e) => !e.flying).map((e) => worldToCell(e.x, e.y));
    if (wouldBlock(this.grid, x, y, this.cfg.spawn, this.cfg.exit, enemyCells)) {
      return { ok: false, reason: "would block path" };
    }
    return { ok: true, cost: def.cost };
  }
  placeTower(type, x, y, record = true) {
    const check = this.canPlace(type, x, y);
    if (!check.ok) return check;
    const high = this.grid.isHighGround(x, y);
    this.economy.spend(check.cost, this.tickCount, type);
    const tower = createTower(type, x, y, this.nextTowerId++, high);
    tower.createdTick = this.tickCount;
    this.towers.push(tower);
    this.grid.placeTowerCell(x, y, tower.id);
    this.stats.towersBuilt++;
    this.repath();
    if (record) this.recordAction("place", { type, x, y });
    this.emit({ type: "towerPlaced", towerId: tower.id, towerType: type, x, y });
    return { ok: true, tower };
  }
  upgradeTower(towerId, branchIndex, record = true) {
    const tower = this.towerById(towerId);
    if (!tower) return { ok: false, reason: "no such tower" };
    const up = nextUpgrade(tower, branchIndex);
    if (!up) return { ok: false, reason: "no upgrade available" };
    if (!this.economy.canAfford(up.cost)) return { ok: false, reason: "not enough gold", cost: up.cost };
    this.economy.spend(up.cost, this.tickCount, "upgrade");
    applyUpgrade(tower, branchIndex);
    this.stats.upgrades++;
    if (record) this.recordAction("upgrade", { towerId, branchIndex });
    this.emit({ type: "towerUpgraded", towerId, branchIndex, level: tower.level });
    return { ok: true, tower, upgrade: up };
  }
  sellTower(towerId, record = true) {
    const tower = this.towerById(towerId);
    if (!tower) return { ok: false, reason: "no such tower" };
    const refund = sellValue(tower, this.cfg.sellRefundRate);
    this.towers = this.towers.filter((t) => t.id !== towerId);
    this.grid.clearTowerCell(tower.x, tower.y, tower.highGround);
    this.economy.earn(refund, this.tickCount, "sell", tower.type);
    this.stats.towersSold++;
    this.repath();
    if (record) this.recordAction("sell", { towerId });
    this.emit({ type: "towerSold", towerId, refund });
    return { ok: true, refund };
  }
  setTargeting(towerId, mode, record = true) {
    const tower = this.towerById(towerId);
    if (!tower) return { ok: false, reason: "no such tower" };
    if (!TARGETING_MODES.includes(mode)) return { ok: false, reason: "bad targeting mode" };
    tower.targeting = mode;
    if (record) this.recordAction("targeting", { towerId, mode });
    return { ok: true, tower };
  }
  repath() {
    this.currentPath = findPath(this.grid, this.cfg.spawn, this.cfg.exit);
    for (const enemy of this.aliveEnemies()) {
      if (enemy.flying) continue;
      const cell = worldToCell(enemy.x, enemy.y);
      const start = this.grid.isWalkable(cell.x, cell.y) ? cell : this.nearestWalkable(cell);
      if (!start) continue;
      const path = findPath(this.grid, start, this.cfg.exit);
      if (path) setEnemyPath(enemy, pathWaypoints(path));
    }
    return this.currentPath;
  }
  nearestWalkable(cell) {
    for (let r = 1; r <= 3; r++) {
      for (let y = cell.y - r; y <= cell.y + r; y++) {
        for (let x = cell.x - r; x <= cell.x + r; x++) {
          if (this.grid.isWalkable(x, y)) return { x, y };
        }
      }
    }
    return null;
  }
  startWave(record = true) {
    if (this.state === "wave") return { ok: false, reason: "wave already running" };
    if (this.state === "gameover" || this.state === "victory") return { ok: false, reason: this.state };
    this.waveDef = generateWave(this.wave, typeof this.seed === "number" ? this.seed : 1);
    this.spawner = new WaveSpawner(this.waveDef);
    this.state = "wave";
    this.stats.bestWave = Math.max(this.stats.bestWave, this.wave);
    if (record) this.recordAction("startWave", {});
    this.emit({ type: "waveStarted", wave: this.wave, total: this.waveDef.totalEnemies, boss: this.waveDef.boss });
    return { ok: true, wave: this.wave, def: this.waveDef };
  }
  spawnEnemy(type) {
    const pos = cellCenter(this.cfg.spawn.x, this.cfg.spawn.y);
    const enemy = createEnemy(type, this.wave, this.cfg, pos, this.nextEnemyId++);
    enemy.spawnTick = this.tickCount;
    if (enemy.flying) {
      setEnemyPath(enemy, [cellCenter(this.cfg.exit.x, this.cfg.exit.y)]);
    } else {
      const path = findPath(this.grid, this.cfg.spawn, this.cfg.exit) || this.currentPath;
      setEnemyPath(enemy, pathWaypoints(path));
    }
    this.enemies.push(enemy);
    this.emit({ type: "enemySpawned", enemyId: enemy.id, enemyType: type });
    return enemy;
  }
  spawnSplitChildren(parent) {
    const children = [];
    for (let i = 0; i < parent.splitCount; i++) {
      const child = createEnemy(parent.splitsInto, parent.wave, this.cfg, { x: parent.x, y: parent.y }, this.nextEnemyId++);
      child.spawnTick = this.tickCount;
      child.distanceTravelled = parent.distanceTravelled;
      const cell = worldToCell(parent.x, parent.y);
      const start = this.grid.isWalkable(cell.x, cell.y) ? cell : this.nearestWalkable(cell);
      if (start) {
        const path = findPath(this.grid, start, this.cfg.exit);
        if (path) setEnemyPath(child, pathWaypoints(path));
      }
      this.enemies.push(child);
      children.push(child);
    }
    return children;
  }
  castAbility(name, options = {}, record = true) {
    let result;
    if (name === "meteor") {
      let x = options.x;
      let y = options.y;
      if (x == null || y == null) {
        const best = bestMeteorTarget(this.aliveEnemies());
        if (!best) return { ok: false, reason: "no target" };
        x = best.x;
        y = best.y;
      }
      result = this.abilities.castMeteor(this.enemies, x, y, this.wave);
      if (result.ok && record) this.recordAction("ability", { name, x, y });
    } else if (name === "freeze") {
      result = this.abilities.castFreeze(this.enemies);
      if (result.ok && record) this.recordAction("ability", { name });
    } else if (name === "goldRush") {
      result = this.abilities.castGoldRush(this.economy, this.tickCount);
      if (result.ok && record) this.recordAction("ability", { name });
    } else if (name === "overcharge") {
      result = this.abilities.castOvercharge();
      if (result.ok && record) this.recordAction("ability", { name });
    } else {
      return { ok: false, reason: "unknown ability" };
    }
    if (result.ok) {
      this.stats.abilitiesCast++;
      this.emit({ type: "abilityCast", ability: name });
      this.processDeaths();
    }
    return result;
  }
  fireTowers() {
    const fireMult = this.abilities.fireRateMultiplier();
    for (const tower of this.towers) {
      if (tower.cooldown > 0) tower.cooldown--;
      if (tower.cooldown > 0) continue;
      const ids = this.spatial.queryRadius(tower.cx, tower.cy, tower.stats.range);
      const nearby = ids.map((id) => this.enemyById(id)).filter(Boolean);
      const target = selectTarget(tower, nearby.length ? nearby : this.enemies);
      tower.targetId = target ? target.id : null;
      if (!target) continue;
      tower.angle = Math.atan2(target.y - tower.cy, target.x - tower.cx);
      let aim = null;
      if (tower.stats.arcing) {
        const travelTicks = Math.hypot(target.x - tower.cx, target.y - tower.cy) / (tower.stats.projectileSpeed * 0.1);
        aim = predictPosition(target, travelTicks);
      }
      const proj = createProjectile(tower, target, this.rng, this.nextProjectileId++, aim);
      this.projectiles.add(proj);
      tower.shots++;
      this.stats.shots++;
      tower.cooldown = Math.max(2, Math.round(tower.stats.fireInterval / fireMult));
    }
  }
  processDeaths() {
    const dead = this.enemies.filter((e) => !e.alive && !e.rewarded && !e.leaked);
    for (const enemy of dead) {
      enemy.rewarded = true;
      this.stats.kills++;
      const mult = this.cfg.bountyMultiplier * this.abilities.bountyMultiplier();
      const bounty = this.economy.awardBounty(enemy, this.tickCount, mult);
      const killer = typeof enemy.lastHitBy === "number" ? this.towerById(enemy.lastHitBy) : null;
      if (killer) killer.kills++;
      this.emit({ type: "enemyKilled", enemyId: enemy.id, enemyType: enemy.type, bounty, boss: enemy.boss });
      if (enemy.splitsInto && enemy.splitCount > 0) this.spawnSplitChildren(enemy);
    }
    return dead.length;
  }
  tick() {
    if (this.state === "gameover" || this.state === "victory") return this.state;
    this.tickCount++;
    this.abilities.tick();
    if (this.state === "wave" && this.spawner) {
      for (const type of this.spawner.tick()) this.spawnEnemy(type);
    }
    this.spatial.rebuild(this.aliveEnemies());
    for (const enemy of this.aliveEnemies()) {
      const { damage, sources } = tickStatuses(enemy, TICK_SECONDS);
      if (damage > 0 && enemy.alive) {
        const src = [...sources.keys()][0];
        applyDamage(enemy, damage, { sourceId: src, ignoreArmor: true, isDot: true });
        this.stats.damageDealt += damage;
      }
    }
    this.processDeaths();
    const alive = this.aliveEnemies();
    for (const enemy of alive) tickRegenAndAura(enemy, alive);
    this.spatial.rebuild(this.aliveEnemies());
    this.fireTowers();
    const byId = new Map(this.enemies.map((e) => [e.id, e]));
    const projEvents = this.projectiles.stepAll(byId, this.aliveEnemies());
    for (const ev of projEvents) {
      if (ev.type === "hit") this.stats.damageDealt += ev.dealt || 0;
    }
    for (const ev of projEvents) {
      if (ev.type === "hit") {
        const enemy = this.enemyById(ev.enemyId);
        const tower = enemy && typeof enemy.lastHitBy === "number" ? this.towerById(enemy.lastHitBy) : null;
        if (tower) tower.damageDealt += ev.dealt || 0;
      }
    }
    this.processDeaths();
    for (const enemy of this.aliveEnemies()) {
      const result = moveEnemy(enemy, 1);
      if (result === "leaked" && !enemy.leakCounted) {
        enemy.leakCounted = true;
        enemy.alive = false;
        this.stats.leaks++;
        this.economy.loseLives(enemy.leak, this.tickCount);
        this.emit({ type: "enemyLeaked", enemyId: enemy.id, enemyType: enemy.type, leak: enemy.leak, lives: this.economy.lives });
      }
    }
    this.enemies = this.enemies.filter((e) => e.alive || (!e.rewarded && !e.leakCounted));
    this.enemies = this.enemies.filter((e) => e.alive);
    if (this.economy.lives <= 0) {
      this.state = "gameover";
      this.emit({ type: "gameover", wave: this.wave });
      return this.state;
    }
    if (this.state === "wave" && this.spawner && this.spawner.done && this.aliveEnemies().length === 0) {
      const { bonus, interest } = this.economy.awardWaveClear(this.wave, this.tickCount);
      this.stats.wavesCleared++;
      this.emit({ type: "waveCleared", wave: this.wave, bonus, interest });
      if (this.wave >= this.cfg.maxWaves) {
        this.state = "victory";
        this.emit({ type: "victory" });
      } else {
        this.wave++;
        this.state = "build";
      }
      this.spawner = null;
    }
    return this.state;
  }
  runTicks(n) {
    for (let i = 0; i < n; i++) this.tick();
    return this;
  }
  runUntilWaveEnd(maxTicks = 20000) {
    let ticks = 0;
    while (this.state === "wave" && ticks < maxTicks) {
      this.tick();
      ticks++;
    }
    return ticks;
  }
  checksum() {
    const parts = [
      this.tickCount, this.wave, this.state, this.economy.gold, this.economy.lives,
      this.rng.state, this.stats.kills, this.stats.leaks, this.stats.shots,
      quantize(this.stats.damageDealt, 100),
    ];
    for (const t of this.towers) parts.push("t", t.id, t.type, t.x, t.y, t.branchLevels.join("/"), t.cooldown, t.kills, t.targeting);
    for (const e of this.aliveEnemies()) {
      parts.push("e", e.id, e.type, quantize(e.x), quantize(e.y), quantize(e.hp, 100), quantize(e.shield, 100), e.waypointIndex);
      for (const s of e.status.effects) parts.push(s.kind, s.ticksLeft, quantize(s.dps || s.factor || 0));
    }
    for (const p of this.projectiles.items) parts.push("p", p.id, quantize(p.x), quantize(p.y), p.targetId);
    for (const [name, cd] of Object.entries(this.abilities.cooldowns)) parts.push(name, cd, this.abilities.active[name]);
    return checksumHex(parts);
  }
  save() {
    return {
      version: 1, seed: this.seed, cfg: deepClone(this.cfg), tickCount: this.tickCount,
      wave: this.wave, state: this.state, rng: this.rng.snapshot(),
      grid: this.grid.serialize(), economy: this.economy.serialize(),
      abilities: this.abilities.serialize(),
      towers: this.towers.map(serializeTower),
      enemies: this.enemies.map(serializeEnemy),
      projectiles: this.projectiles.items.map(serializeProjectile),
      spawner: this.spawner ? this.spawner.serialize() : null,
      waveDef: this.waveDef, nextTowerId: this.nextTowerId,
      nextEnemyId: this.nextEnemyId, nextProjectileId: this.nextProjectileId,
      stats: { ...this.stats }, actions: deepClone(this.actions),
      currentPath: this.currentPath,
    };
  }
  static load(data) {
    const sim = new TowerDefenseSim(data.seed, data.cfg);
    sim.tickCount = data.tickCount;
    sim.wave = data.wave;
    sim.state = data.state;
    sim.rng.restore(data.rng);
    sim.grid = Grid.deserialize(data.grid);
    sim.economy.restore(data.economy);
    sim.abilities.restore(data.abilities);
    sim.towers = data.towers.map(deserializeTower);
    sim.enemies = data.enemies.map(deserializeEnemy);
    sim.projectiles.items = data.projectiles.map(deserializeProjectile);
    sim.spawner = data.spawner ? WaveSpawner.deserialize(data.spawner) : null;
    sim.waveDef = data.waveDef;
    sim.nextTowerId = data.nextTowerId;
    sim.nextEnemyId = data.nextEnemyId;
    sim.nextProjectileId = data.nextProjectileId;
    sim.stats = { ...data.stats };
    sim.actions = deepClone(data.actions || []);
    sim.currentPath = data.currentPath;
    sim.spatial.rebuild(sim.aliveEnemies());
    return sim;
  }
  exportReplay() {
    return {
      version: 1, seed: this.seed, cfg: deepClone(this.cfg),
      actions: deepClone(this.actions), finalTick: this.tickCount,
      checksum: this.checksum(),
      summary: { wave: this.wave, gold: this.economy.gold, lives: this.economy.lives, kills: this.stats.kills, wavesCleared: this.stats.wavesCleared },
    };
  }
  applyAction(action) {
    const a = action.args;
    if (action.kind === "place") return this.placeTower(a.type, a.x, a.y, false);
    if (action.kind === "upgrade") return this.upgradeTower(a.towerId, a.branchIndex, false);
    if (action.kind === "sell") return this.sellTower(a.towerId, false);
    if (action.kind === "targeting") return this.setTargeting(a.towerId, a.mode, false);
    if (action.kind === "startWave") return this.startWave(false);
    if (action.kind === "ability") return this.castAbility(a.name, a, false);
    return { ok: false, reason: "unknown action" };
  }
  static replay(replayData) {
    const sim = new TowerDefenseSim(replayData.seed, replayData.cfg);
    const byTick = new Map();
    for (const action of replayData.actions) {
      if (!byTick.has(action.tick)) byTick.set(action.tick, []);
      byTick.get(action.tick).push(action);
    }
    for (let t = 0; t <= replayData.finalTick; t++) {
      for (const action of byTick.get(t) || []) sim.applyAction(action);
      if (t < replayData.finalTick) sim.tick();
    }
    return sim;
  }
  static verifyReplay(replayData) {
    const sim = TowerDefenseSim.replay(replayData);
    const checksum = sim.checksum();
    return { ok: checksum === replayData.checksum, checksum, expected: replayData.checksum, sim };
  }
}
export { CELL };
