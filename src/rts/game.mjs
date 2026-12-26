// Game world: fixed-timestep deterministic simulation.
// Orders: move, attackMove, attack, harvest, build, train, stop, hold, scout, patrol.
import { Rng, clamp, normalize } from './rng.mjs';
import { generateMap } from './grid.mjs';
import { FlowFieldCache } from './flowfield.mjs';
import { formationSlots, assignSlots, formationCenter } from './formation.mjs';
import { createUnit, steer, integrate, arriveDirection, tickEffects, SpatialHash, stopUnit, resetUnitIds, UNIT_TYPES } from './units.mjs';
import { Economy, createBuilding, BUILDING_TYPES, queueProduction, tickProduction, harvestStep, harvestTarget, nearestDropoff, resetBuildingIds } from './economy.mjs';
import { FogOfWar } from './fog.mjs';
import { chooseTarget, tryAttack, healTarget, kiteDirection, splashDamage, applyDamage } from './combat.mjs';
import { hashGameState } from './replay.mjs';
import { castAbility, autocastDecision, tickCaster, initCaster } from './abilities.mjs';
import { queueResearch, tickResearch, applyUpgradeToArmy, applySpawnBonuses } from './upgrades.mjs';
export const TICK_DT = 0.1; // 10 Hz lockstep
export class Game {
  constructor(opts = {}) {
    this.seed = opts.seed ?? 1;
    this.rng = new Rng(this.seed);
    this.grid = opts.grid || generateMap(this.seed, opts.w ?? 64, opts.h ?? 64, opts.mapStyle ?? 'plain');
    this.players = opts.players || [{ id: 0, name: 'paw' }, { id: 1, name: 'antler' }];
    this.units = new Map(); this.buildings = new Map();
    this.projectiles = []; this.events = [];
    this.economies = new Map();
    this.tick = 0; this.time = 0; this.winner = null;
    this.fog = new FogOfWar(this.grid.w, this.grid.h, this.players.map(p => p.id));
    this.flowCache = new FlowFieldCache(this.grid);
    this.spatial = new SpatialHash(4);
    this.stats = new Map(this.players.map(p => [p.id, { trained: 0, lost: 0, kills: 0, buildingsBuilt: 0, buildingsLost: 0 }]));
    this._groupSeq = 1;
    resetUnitIds(1); resetBuildingIds(100000);
    for (const p of this.players) this.economies.set(p.id, new Economy(opts.startResources));
    if (opts.setup !== false) this._setupBases();
    this._hadPresence = new Set(this.players
      .filter(p => this.unitsOf(p.id).length || this.buildingsOf(p.id).length).map(p => p.id));
    this._recomputeSupply();
    this._updateFog();
  }
  _setupBases() {
    const starts = this.grid.startPositions || [{ x: 8, y: 8 }, { x: this.grid.w - 9, y: this.grid.h - 9 }];
    this.players.forEach((p, i) => {
      const s = starts[i % starts.length];
      this.addBuilding('townHall', p.id, s.x - 2, s.y - 2, { complete: true });
      for (let k = 0; k < 5; k++)
        this.addUnit('worker', p.id, s.x + (k % 3) - 1, s.y + 3 + Math.floor(k / 3));
      this.addUnit('scout', p.id, s.x + 2, s.y + 3);
    });
  }
  addUnit(type, owner, x, y, opts = {}) {
    const u = initCaster(createUnit(type, owner, x, y, opts));
    this.units.set(u.id, u);
    return u;
  }
  addBuilding(type, owner, x, y, opts = {}) {
    const b = createBuilding(type, owner, x, y, opts);
    this.buildings.set(b.id, b);
    this.grid.occupy(x, y, b.w, b.h, b.id);
    this.flowCache.invalidate();
    return b;
  }
  unitsOf(player) { return [...this.units.values()].filter(u => u.owner === player && u.alive); }
  buildingsOf(player) { return [...this.buildings.values()].filter(b => b.owner === player && b.alive); }
  allEntities() { return [...this.units.values(), ...this.buildings.values()].filter(e => e.alive); }
  entityById(id) { return this.units.get(id) || this.buildings.get(id) || null; }
  _recomputeSupply() {
    for (const p of this.players) {
      const eco = this.economies.get(p.id);
      eco.supplyCap = this.buildingsOf(p.id).filter(b => b.complete)
        .reduce((s, b) => s + (BUILDING_TYPES[b.type].supply || 0), 0);
      const queued = this.buildingsOf(p.id).reduce((s, b) =>
        s + b.queue.reduce((q, item) => q + UNIT_TYPES[item.unit].supply, 0), 0);
      eco.supplyUsed = this.unitsOf(p.id).reduce((s, u) => s + u.supply, 0) + queued;
    }
  }
  // ---- commands -------------------------------------------------------
  applyCommand(cmd) {
    const units = (cmd.unitIds || []).map(id => this.units.get(id))
      .filter(u => u && u.alive && u.owner === cmd.player);
    switch (cmd.kind) {
      case 'move': case 'attackMove': case 'patrol': {
        if (!units.length) return { ok: false, reason: 'no-units' };
        const goal = { x: clamp(cmd.x, 1, this.grid.w - 1), y: clamp(cmd.y, 1, this.grid.h - 1) };
        const facing = Math.atan2(goal.y - formationCenter(units).y, goal.x - formationCenter(units).x);
        const slots = formationSlots(cmd.formation || 'box', units.length, goal, facing, cmd.spacing ?? 1.1);
        const pairs = assignSlots(units, slots, { roleAware: true });
        const gid = this._groupSeq++;
        for (const { unit, slot } of pairs) {
          const np = this.grid.nearestPassable(slot.x, slot.y, 4);
          unit.order = { kind: cmd.kind, x: np ? np.x + 0.5 : slot.x, y: np ? np.y + 0.5 : slot.y,
            goalX: goal.x, goalY: goal.y, homeX: unit.x, homeY: unit.y };
          unit.slot = slot; unit.groupId = gid; unit.targetId = null;
        }
        return { ok: true, count: units.length };
      }
      case 'attack': {
        const target = this.entityById(cmd.targetId);
        if (!target || !target.alive) return { ok: false, reason: 'no-target' };
        for (const u of units) { u.order = { kind: 'attack', targetId: target.id }; u.targetId = target.id; }
        return { ok: true };
      }
      case 'harvest': {
        for (const u of units) if (u.type === 'worker')
          u.order = { kind: 'harvest', resourceKind: cmd.resourceKind || 'gold', nodeId: cmd.nodeId || null, phase: u.carry.amount ? 'toDropoff' : 'toNode' };
        return { ok: true };
      }
      case 'build': {
        const def = BUILDING_TYPES[cmd.building];
        const worker = units.find(u => u.type === 'worker');
        if (!def || !worker) return { ok: false, reason: 'invalid' };
        const spot = this.grid.canPlace(cmd.x, cmd.y, def.w, def.h)
          ? { x: cmd.x, y: cmd.y } : this.grid.findPlacement(cmd.x, cmd.y, def.w, def.h, 8);
        if (!spot) return { ok: false, reason: 'no-placement' };
        const eco = this.economies.get(cmd.player);
        if (!eco.spend(def.cost)) return { ok: false, reason: 'cannot-afford' };
        const b = this.addBuilding(cmd.building, cmd.player, spot.x, spot.y);
        worker.order = { kind: 'build', buildingId: b.id };
        return { ok: true, buildingId: b.id };
      }
      case 'train': {
        const b = this.buildings.get(cmd.buildingId);
        if (!b || b.owner !== cmd.player) return { ok: false, reason: 'no-building' };
        return queueProduction(b, cmd.unit, this.economies.get(cmd.player));
      }
      case 'stop': for (const u of units) stopUnit(u); return { ok: true };
      case 'hold': for (const u of units) u.order = { kind: 'hold' }; return { ok: true };
      case 'scout': {
        for (const u of units) u.order = { kind: 'scout', x: cmd.x, y: cmd.y, waypoints: this._scoutWaypoints(cmd.x, cmd.y) };
        return { ok: true };
      }
      case 'cast': {
        const caster = units[0];
        if (!caster) return { ok: false, reason: 'no-caster' };
        const target = cmd.targetId ? this.entityById(cmd.targetId) : { x: cmd.x ?? caster.x, y: cmd.y ?? caster.y };
        const res = castAbility(caster, cmd.ability, target, this.allEntities(), this.grid);
        if (res.ok) {
          this.events.push({ type: 'cast', ability: cmd.ability, caster: caster.id, deaths: res.deaths });
          for (const id of res.deaths) { const e = this.entityById(id); if (e) this._onDeath(e, caster); }
        }
        return res;
      }
      case 'research': {
        const b = this.buildings.get(cmd.buildingId);
        if (!b || b.owner !== cmd.player) return { ok: false, reason: 'no-building' };
        return queueResearch(b, cmd.upgrade, this.economies.get(cmd.player),
          this.economies.get(cmd.player).upgrades);
      }
      case 'rally': {
        const b = this.buildings.get(cmd.buildingId);
        if (b && b.owner === cmd.player) b.rally = { x: cmd.x, y: cmd.y };
        return { ok: !!b };
      }
      default: return { ok: false, reason: `unknown ${cmd.kind}` };
    }
  }
  _scoutWaypoints(x, y) {
    // zig-zag sweep around target for coverage
    const pts = [];
    for (let i = 0; i < 4; i++) pts.push({ x: clamp(x + (i % 2 ? 8 : -8), 2, this.grid.w - 2), y: clamp(y + i * 6 - 9, 2, this.grid.h - 2) });
    return pts;
  }
  // ---- simulation -----------------------------------------------------
  step(commands = []) {
    if (this.winner !== null) return this.events;
    this.events = [];
    for (const cmd of commands) {
      const r = this.applyCommand(cmd);
      if (!r.ok) this.events.push({ type: 'commandRejected', cmd: cmd.kind, reason: r.reason, player: cmd.player });
    }
    const dt = TICK_DT;
    this.tick++; this.time += dt;
    this.spatial.rebuild([...this.units.values()]);
    this._tickEntities = this.allEntities();
    for (const unit of [...this.units.values()].sort((a, b) => a.id - b.id)) {
      if (!unit.alive) continue;
      tickEffects(unit, dt);
      tickCaster(unit, dt);
      if ((unit.type === 'mage' || unit.type === 'medic') && unit.order.kind !== 'move') {
        const decision = autocastDecision(unit, this._tickEntities || this.allEntities());
        if (decision) {
          const res = castAbility(unit, decision.ability, decision.target, this.allEntities(), this.grid);
          if (res.ok) for (const id of res.deaths) { const e = this.entityById(id); if (e) this._onDeath(e, unit); }
        }
      }
      if (!unit.alive) { this._onDeath(unit, null); continue; }
      unit.cooldownLeft = Math.max(0, unit.cooldownLeft - dt);
      this._unitTick(unit, dt);
    }
    this._projectileTick(dt);
    this._buildingTick(dt);
    this._cleanup();
    this._recomputeSupply();
    this._updateFog();
    this._checkWin();
    return this.events;
  }
  _unitTick(unit, dt) {
    const o = unit.order;
    const enemies = () => (this._tickEntities || this.allEntities()).filter(e => e.owner !== unit.owner && e.alive);
    let desired = { x: 0, y: 0 };
    let speedScale = 1;
    const terrainCost = this.grid.cost(Math.floor(unit.x), Math.floor(unit.y));
    if (isFinite(terrainCost) && terrainCost > 1) speedScale = 1 / Math.sqrt(terrainCost);
    if (unit.type === 'medic') {
      const allies = this.spatial.query(unit.x, unit.y, 12);
      const res = healTarget(unit, allies, dt);
      if (res?.kind === 'moveTo') desired = arriveDirection(unit, res.target);
      else if (o.kind === 'move' || o.kind === 'attackMove') desired = this._moveDesired(unit, o);
      this._applySteering(unit, desired, dt, speedScale);
      return;
    }
    switch (o.kind) {
      case 'idle': case 'hold': {
        if (unit.stance === 'aggressive' || o.kind === 'hold') {
          const t = chooseTarget(unit, enemies(), 'nearest', { aggroRange: o.kind === 'hold' ? unit.range + 0.5 : Math.max(unit.sight, 7) });
          if (t) desired = this._combatDesired(unit, t, dt, o.kind === 'hold');
        }
        break;
      }
      case 'move': case 'scout': case 'patrol': {
        desired = this._moveDesired(unit, o);
        if (desired.arrived) {
          if (o.kind === 'scout' && o.waypoints?.length) { const wp = o.waypoints.shift(); o.x = wp.x; o.y = wp.y; }
          else if (o.kind === 'patrol') { const hx = o.homeX, hy = o.homeY; o.homeX = o.x; o.homeY = o.y; o.x = hx; o.y = hy; }
          else { unit.order = { kind: 'idle' }; }
        }
        break;
      }
      case 'attackMove': {
        const t = chooseTarget(unit, enemies(), unit.type === 'siege' ? 'buildingsLast' : 'nearest',
          { aggroRange: Math.max(unit.sight, unit.range + 3) });
        if (t && unit.damage > 0) desired = this._combatDesired(unit, t, dt, false);
        else {
          desired = this._moveDesired(unit, o);
          if (desired.arrived) unit.order = { kind: 'idle' };
        }
        break;
      }
      case 'attack': {
        const t = this.entityById(o.targetId);
        if (!t || !t.alive) { unit.order = { kind: 'idle' }; break; }
        desired = this._combatDesired(unit, t, dt, false);
        break;
      }
      case 'harvest': {
        desired = this._harvestTick(unit, dt);
        break;
      }
      case 'build': {
        const b = this.buildings.get(o.buildingId);
        if (!b || !b.alive || b.complete) { unit.order = { kind: 'idle' }; break; }
        const d = Math.hypot(unit.x - b.cx, unit.y - b.cy);
        if (d > b.radius + 1.3) desired = arriveDirection(unit, { x: b.cx, y: b.cy });
        else {
          b.buildProgress += dt / b.buildTime;
          b.hp = Math.min(b.maxHp, b.hp + (b.maxHp * 0.9) * (dt / b.buildTime));
          if (b.buildProgress >= 1) {
            b.complete = true; b.hp = b.maxHp;
            this.stats.get(unit.owner).buildingsBuilt++;
            this.events.push({ type: 'buildingComplete', buildingId: b.id, building: b.type, owner: b.owner });
            unit.order = { kind: 'idle' };
          }
        }
        break;
      }
      default: break;
    }
    this._applySteering(unit, desired, dt, speedScale);
  }
  _applySteering(unit, desired, dt, speedScale) {
    const neighbors = this.spatial.query(unit.x, unit.y, 2.2);
    steer(unit, desired, neighbors, dt, { speedScale });
    integrate(unit, dt, this.grid);
  }
  _moveDesired(unit, order) {
    const goal = { x: order.x, y: order.y };
    const d = Math.hypot(goal.x - unit.x, goal.y - unit.y);
    if (d < 0.45) return { x: 0, y: 0, arrived: true };
    // flow field for long hauls, direct arrive nearby
    if (d > 4) {
      const field = this.flowCache.get(order.goalX ?? order.x, order.goalY ?? order.y);
      if (field.reachable(unit.x, unit.y)) {
        const dir = field.sample(unit.x, unit.y);
        // blend toward personal slot as we near the goal
        const blend = clamp(1 - d / 10, 0, 0.7);
        const direct = normalize(goal.x - unit.x, goal.y - unit.y);
        return normalize(dir.x * (1 - blend) + direct.x * blend, dir.y * (1 - blend) + direct.y * blend);
      }
    }
    return arriveDirection(unit, goal);
  }
  _combatDesired(unit, target, dt, holdPosition) {
    const tx = target.cx ?? target.x, ty = target.cy ?? target.y;
    const d = Math.hypot(tx - unit.x, ty - unit.y) - (target.radius || 0);
    unit.targetId = target.id;
    const highGround = this.grid.height(Math.floor(unit.x), Math.floor(unit.y)) >
      this.grid.height(Math.floor(tx), Math.floor(ty));
    const res = tryAttack(unit, target, 0, { highGround });
    if (res?.kind === 'projectile') { this.projectiles.push(res.projectile); return { x: 0, y: 0 }; }
    if (res?.kind === 'hit') {
      this.events.push({ type: 'hit', attacker: unit.id, target: target.id, damage: res.damage });
      if (res.died) this._onDeath(target, unit);
      return { x: 0, y: 0 };
    }
    if (res?.kind === 'tooClose' || (unit.range > 2 && d < 2.0 && !target.isBuilding && target.range <= 2)) {
      const k = kiteDirection(unit, target);
      return k.mode === 'retreat' ? k : { x: 0, y: 0 };
    }
    if (holdPosition) return { x: 0, y: 0 };
    // chase via flow field when far
    if (d > 6) {
      const field = this.flowCache.get(tx, ty);
      if (field.reachable(unit.x, unit.y)) return field.sample(unit.x, unit.y);
    }
    return arriveDirection(unit, { x: tx, y: ty }, 1.2);
  }
  _harvestTick(unit, dt) {
    const eco = this.economies.get(unit.owner);
    const node = this.grid.resourceNodes.find(n => n.id === unit.order.nodeId)
      || this.grid.nearestResource(unit.x, unit.y, unit.order.resourceKind || 'gold');
    if (node) unit.order.nodeId = node.id;
    const dropoff = nearestDropoff(unit, this.buildingsOf(unit.owner));
    const ev = harvestStep(unit, node, dropoff, dt, eco, this.time);
    if (ev === 'nodeDepleted') {
      const next = this.grid.nearestResource(unit.x, unit.y, unit.order.resourceKind || 'gold');
      if (next) { unit.order.nodeId = next.id; unit.order.phase = 'toNode'; }
      else if (unit.order.resourceKind === 'gold') { unit.order.resourceKind = 'wood'; unit.order.nodeId = null; }
      else unit.order = { kind: 'idle' };
    }
    if (ev && ev.startsWith('deposited'))
      this.events.push({ type: 'deposit', unitId: unit.id, amount: +ev.split(':')[1], owner: unit.owner });
    if (unit.stuckTimer > 2.5 && unit.order.phase === 'toNode') {
      const alt = this.grid.resourceNodes.filter(n => n.kind === unit.order.resourceKind && n.amount > 0 && n.id !== unit.order.nodeId)
        .sort((a, b) => Math.hypot(a.x - unit.x, a.y - unit.y) - Math.hypot(b.x - unit.x, b.y - unit.y))[0];
      if (alt) unit.order.nodeId = alt.id;
      unit.stuckTimer = 0;
    }
    const target = harvestTarget(unit, this.grid, this.buildingsOf(unit.owner));
    if (!target) return { x: 0, y: 0 };
    if (unit.order.phase === 'mining') return { x: 0, y: 0 };
    return this._moveDesired(unit, { x: target.x, y: target.y, goalX: target.x, goalY: target.y });
  }
  _projectileTick(dt) {
    const byId = new Map(this.allEntities().map(e => [e.id, e]));
    for (const p of this.projectiles) {
      const res = p.step(dt, byId);
      if (!res?.hit) continue;
      const target = byId.get(p.targetId);
      if (p.splash > 0) {
        for (const hit of splashDamage({ x: res.x, y: res.y }, p.splash, p.damage, this.allEntities(), p.owner, p.damageType)) {
          const r = applyDamage(hit.entity, hit.damage, this.units.get(p.sourceId));
          this.events.push({ type: 'splashHit', target: hit.entity.id, damage: hit.damage });
          if (r.died) this._onDeath(hit.entity, this.units.get(p.sourceId));
        }
      } else if (target && target.alive) {
        const r = applyDamage(target, p.damage, this.units.get(p.sourceId));
        this.events.push({ type: 'projectileHit', target: target.id, damage: p.damage });
        if (r.died) this._onDeath(target, this.units.get(p.sourceId));
      }
    }
    this.projectiles = this.projectiles.filter(p => p.alive);
  }
  _buildingTick(dt) {
    for (const b of [...this.buildings.values()].sort((a, c) => a.id - c.id)) {
      if (!b.alive || !b.complete) continue;
      const researched = tickResearch(b, dt);
      if (researched) {
        const eco = this.economies.get(b.owner);
        eco.upgrades.add(researched);
        const affected = applyUpgradeToArmy(this.unitsOf(b.owner), this.buildingsOf(b.owner), researched);
        this.events.push({ type: 'researchComplete', upgrade: researched, owner: b.owner, affected });
      }
      const trained = tickProduction(b, dt);
      if (trained) {
        const spot = this.grid.nearestPassable(b.rally.x, b.rally.y, 6) || { x: b.cx, y: b.cy + b.h };
        const u = applySpawnBonuses(this.addUnit(trained, b.owner, b.cx, b.cy + b.h / 2 + 0.6), this.economies.get(b.owner).upgrades);
        u.order = { kind: 'move', x: spot.x + 0.5, y: spot.y + 0.5, goalX: spot.x, goalY: spot.y };
        this.stats.get(b.owner).trained++;
        this.events.push({ type: 'trained', unitId: u.id, unit: trained, owner: b.owner });
      }
      if (b.damage > 0) {
        b.cooldownLeft = Math.max(0, b.cooldownLeft - dt);
        const enemies = this.unitsOf(1 - b.owner).concat(
          this.players.filter(p => p.id !== b.owner).flatMap(p => this.unitsOf(p.id)));
        const t = chooseTarget({ ...b, x: b.cx, y: b.cy }, enemies, 'nearest', { aggroRange: b.range });
        if (t && b.cooldownLeft <= 0) {
          b.cooldownLeft = b.cooldown;
          const fake = { id: b.id, owner: b.owner, x: b.cx, y: b.cy, damage: b.damage, damageType: 'pierce', type: 'tower', range: b.range };
          // direct projectile construction via combat helper path
          this.projectiles.push(makeTowerProjectile(fake, t));
        }
      }
    }
  }
  _onDeath(entity, killer) {
    if (entity._deathRecorded) return;
    entity._deathRecorded = true;
    entity.alive = false;
    if (killer && this.stats.has(killer.owner)) this.stats.get(killer.owner).kills++;
    if (entity.isBuilding) {
      this.grid.vacate(entity.id);
      this.flowCache.invalidate();
      if (this.stats.has(entity.owner)) this.stats.get(entity.owner).buildingsLost++;
      this.events.push({ type: 'buildingDestroyed', buildingId: entity.id, building: entity.type, owner: entity.owner });
    } else {
      if (this.stats.has(entity.owner)) this.stats.get(entity.owner).lost++;
      const eco = this.economies.get(entity.owner);
      if (eco) eco.supplyUsed = Math.max(0, eco.supplyUsed - entity.supply);
      this.events.push({ type: 'unitDied', unitId: entity.id, unit: entity.type, owner: entity.owner });
    }
    this.fog.forgetEntity(entity.id);
  }
  _cleanup() {
    for (const [id, u] of this.units) if (!u.alive) this.units.delete(id);
    for (const [id, b] of this.buildings) if (!b.alive) this.buildings.delete(id);
    this.grid.pruneResources();
  }
  _updateFog() {
    const sources = [
      ...[...this.units.values()].filter(u => u.alive),
      ...[...this.buildings.values()].filter(b => b.alive),
    ];
    this.fog.update(sources, this.grid);
    for (const p of this.players)
      this.fog.recordSeen(p.id, this.allEntities(), this.time);
  }
  _checkWin() {
    // only players who ever had presence can lose (sandbox/arena safety)
    for (const p of this.players)
      if (this.unitsOf(p.id).length || this.buildingsOf(p.id).length) this._hadPresence.add(p.id);
    if (this._hadPresence.size < 2) return;
    const contenders = this.players.filter(p => this._hadPresence.has(p.id));
    const alive = contenders.filter(p =>
      this.buildingsOf(p.id).some(b => b.type === 'townHall') || this.unitsOf(p.id).length > 0);
    const withBase = contenders.filter(p => this.buildingsOf(p.id).length > 0);
    if (withBase.length === 1 && this.tick > 10) {
      this.winner = withBase[0].id;
      this.events.push({ type: 'victory', player: this.winner });
    } else if (alive.length === 1) {
      this.winner = alive[0].id;
    }
  }
  viewFor(playerId) {
    const visible = this.fog.filterVisible(playerId, this.allEntities());
    return {
      time: this.time, tick: this.tick,
      ownUnits: this.unitsOf(playerId),
      ownBuildings: this.buildingsOf(playerId),
      visibleEnemies: visible.filter(e => e.owner !== playerId),
      ghosts: this.fog.ghosts(playerId, this.time),
      economy: this.economies.get(playerId),
      grid: this.grid, fog: this.fog, rng: this.rng,
      enemyStart: (() => { const s = this.grid.startPositions; return s ? { x: s[1 - playerId]?.x ?? this.grid.w / 2, y: s[1 - playerId]?.y ?? this.grid.h / 2 } : null; })(),
    };
  }
  hashState() { return hashGameState(this); }
  snapshot() {
    return {
      tick: this.tick, time: +this.time.toFixed(1), winner: this.winner, hash: this.hashState(),
      players: this.players.map(p => ({
        id: p.id, name: p.name, units: this.unitsOf(p.id).length,
        buildings: this.buildingsOf(p.id).length,
        economy: this.economies.get(p.id).serialize(),
        stats: this.stats.get(p.id),
      })),
      projectiles: this.projectiles.length,
    };
  }
  run(ticks, commandSource = null) {
    for (let i = 0; i < ticks; i++) {
      const cmds = commandSource ? commandSource(this) : [];
      this.step(cmds);
      if (this.winner !== null) break;
    }
    return this.snapshot();
  }
}
import { Projectile } from './combat.mjs';
function makeTowerProjectile(fake, target) {
  const p = new Projectile(fake, target, { damage: fake.damage, speed: 16 });
  p.damageType = 'pierce';
  return p;
}
export function createSkirmish(seed = 1, opts = {}) {
  return new Game({ seed, mapStyle: opts.mapStyle || 'plain', ...opts });
}
