// Unit definitions, steering (seek/arrive/separation), status effects.
import { clamp, normalize, angleLerp } from './rng.mjs';
export const UNIT_TYPES = {
  worker:   { hp: 45,  speed: 3.2, damage: 3,  range: 0.9, cooldown: 1.2, sight: 7,  radius: 0.35, armor: 0, armorClass: 'light',  damageType: 'normal', cost: { gold: 50 }, trainTime: 12, supply: 1, tags: ['worker'] },
  infantry: { hp: 120, speed: 3.0, damage: 11, range: 0.95, cooldown: 1.0, sight: 8,  radius: 0.4,  armor: 2, armorClass: 'heavy',  damageType: 'normal', cost: { gold: 80, wood: 20 }, trainTime: 16, supply: 1, tags: ['melee'] },
  archer:   { hp: 65,  speed: 3.3, damage: 9,  range: 6.0, cooldown: 1.4, sight: 10, radius: 0.35, armor: 0, armorClass: 'light',  damageType: 'pierce', cost: { gold: 70, wood: 40 }, trainTime: 18, supply: 1, tags: ['ranged'], projectileSpeed: 14, minRange: 1.2 },
  cavalry:  { hp: 160, speed: 5.2, damage: 14, range: 1.0, cooldown: 1.1, sight: 9,  radius: 0.5,  armor: 3, armorClass: 'heavy',  damageType: 'normal', cost: { gold: 140, wood: 30 }, trainTime: 24, supply: 2, tags: ['melee', 'fast'], chargeBonus: 12 },
  siege:    { hp: 220, speed: 1.7, damage: 42, range: 8.0, cooldown: 3.2, sight: 9,  radius: 0.65, armor: 4, armorClass: 'fortified', damageType: 'siege', cost: { gold: 200, wood: 120 }, trainTime: 40, supply: 3, tags: ['ranged', 'siege'], projectileSpeed: 10, splash: 1.6, minRange: 2.5 },
  scout:    { hp: 55,  speed: 5.8, damage: 5,  range: 0.9, cooldown: 0.9, sight: 13, radius: 0.32, armor: 0, armorClass: 'light',  damageType: 'pierce', cost: { gold: 60 }, trainTime: 14, supply: 1, tags: ['fast', 'detector'] },
  medic:    { hp: 70,  speed: 3.4, damage: 0,  range: 4.0, cooldown: 1.0, sight: 9,  radius: 0.35, armor: 0, armorClass: 'light',  damageType: 'magic', cost: { gold: 110 }, trainTime: 22, supply: 1, tags: ['support'], heal: 9 },
  mage:     { hp: 75,  speed: 3.0, damage: 18, range: 5.5, cooldown: 1.8, sight: 10, radius: 0.35, armor: 0, armorClass: 'light',  damageType: 'magic', cost: { gold: 160, wood: 20 }, trainTime: 30, supply: 2, tags: ['ranged', 'caster'], projectileSpeed: 12, splash: 1.1 },
};
let _nextId = 1;
export function resetUnitIds(n = 1) { _nextId = n; }
export function createUnit(type, owner, x, y, opts = {}) {
  const def = UNIT_TYPES[type];
  if (!def) throw new Error(`unknown unit type ${type}`);
  return {
    id: opts.id ?? _nextId++, type, owner, x, y,
    vx: 0, vy: 0, facing: opts.facing ?? 0,
    hp: opts.hp ?? def.hp, maxHp: def.hp,
    speed: def.speed, damage: def.damage, range: def.range,
    cooldown: def.cooldown, cooldownLeft: 0, sight: def.sight,
    radius: def.radius, armor: def.armor, armorClass: def.armorClass,
    damageType: def.damageType, supply: def.supply, tags: [...def.tags],
    order: { kind: 'idle' }, targetId: null, slot: null,
    carry: { kind: null, amount: 0 }, harvestTimer: 0,
    effects: [], kills: 0, xp: 0, level: 1, alive: true,
    chargeDistance: 0, lastAttacker: null, stuckTimer: 0, lastX: x, lastY: y,
    stance: opts.stance ?? 'aggressive', groupId: opts.groupId ?? null,
  };
}
export function isWorker(u) { return u.tags.includes('worker'); }
export function isRanged(u) { return u.range > 2; }
export function hpFraction(u) { return u.maxHp ? u.hp / u.maxHp : 0; }
export function applyEffect(unit, effect) {
  const existing = unit.effects.find(e => e.kind === effect.kind);
  if (existing) { existing.duration = Math.max(existing.duration, effect.duration); existing.magnitude = effect.magnitude; return existing; }
  const e = { kind: effect.kind, duration: effect.duration, magnitude: effect.magnitude ?? 1, tick: 0 };
  unit.effects.push(e);
  return e;
}
export function tickEffects(unit, dt) {
  const events = [];
  for (const e of unit.effects) {
    e.duration -= dt; e.tick += dt;
    if (e.kind === 'poison' && e.tick >= 1) { e.tick = 0; unit.hp -= e.magnitude; events.push({ type: 'poison', unitId: unit.id, amount: e.magnitude }); }
    if (e.kind === 'regen' && e.tick >= 1) { e.tick = 0; unit.hp = Math.min(unit.maxHp, unit.hp + e.magnitude); }
  }
  unit.effects = unit.effects.filter(e => e.duration > 0);
  if (unit.hp <= 0) unit.alive = false;
  return events;
}
export function speedMultiplier(unit) {
  let m = 1;
  for (const e of unit.effects) {
    if (e.kind === 'slow') m *= (1 - e.magnitude);
    if (e.kind === 'haste') m *= (1 + e.magnitude);
    if (e.kind === 'stun' || e.kind === 'root') return 0;
  }
  return clamp(m, 0, 2.5);
}
export function damageMultiplier(unit) {
  let m = 1;
  for (const e of unit.effects) if (e.kind === 'weaken') m *= (1 - e.magnitude);
  return m * (1 + (unit.level - 1) * 0.08);
}
export function gainXp(unit, amount) {
  unit.xp += amount;
  const need = unit.level * 100;
  if (unit.xp >= need) {
    unit.xp -= need; unit.level++;
    unit.maxHp = Math.round(unit.maxHp * 1.12);
    unit.hp = Math.min(unit.maxHp, unit.hp + unit.maxHp * 0.25);
    return true;
  }
  return false;
}
// Steering: seek/arrive + separation from neighbours + terrain slide.
export function steer(unit, desired, neighbors, dt, opts = {}) {
  const maxSpeed = unit.speed * speedMultiplier(unit) * (opts.speedScale ?? 1);
  let ax = desired.x, ay = desired.y;
  const sepR = opts.separationRadius ?? 0.9;
  const sepW = opts.separationWeight ?? 1.6;
  for (const n of neighbors) {
    if (n === unit || !n.alive) continue;
    const dx = unit.x - n.x, dy = unit.y - n.y;
    const d2 = dx * dx + dy * dy, minD = sepR * (unit.radius + n.radius) * 1.6;
    if (d2 > 0.0001 && d2 < minD * minD) {
      const d = Math.sqrt(d2), push = (minD - d) / minD * sepW;
      ax += (dx / d) * push; ay += (dy / d) * push;
    } else if (d2 <= 0.0001) {
      ax += ((unit.id % 7) - 3) * 0.1; ay += ((unit.id % 5) - 2) * 0.1;
    }
  }
  const dir = normalize(ax, ay);
  const targetVx = dir.x * maxSpeed, targetVy = dir.y * maxSpeed;
  const accel = opts.accel ?? 14;
  unit.vx += clamp(targetVx - unit.vx, -accel * dt, accel * dt);
  unit.vy += clamp(targetVy - unit.vy, -accel * dt, accel * dt);
  if (Math.hypot(unit.vx, unit.vy) > 0.05)
    unit.facing = angleLerp(unit.facing, Math.atan2(unit.vy, unit.vx), dt * 8);
  return unit;
}
export function arriveDirection(unit, target, slowRadius = 2.2) {
  const dx = target.x - unit.x, dy = target.y - unit.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.05) return { x: 0, y: 0, distance: d, arrived: true };
  const scale = clamp(d / slowRadius, 0.15, 1);
  return { x: (dx / d) * scale, y: (dy / d) * scale, distance: d, arrived: d < 0.35 };
}
export function integrate(unit, dt, grid) {
  if (!unit.alive) return;
  const nx = unit.x + unit.vx * dt, ny = unit.y + unit.vy * dt;
  if (!grid || grid.passableWorld(nx, ny)) { unit.x = nx; unit.y = ny; }
  else if (grid.passableWorld(nx, unit.y)) { unit.x = nx; unit.vy *= 0.4; }
  else if (grid.passableWorld(unit.x, ny)) { unit.y = ny; unit.vx *= 0.4; }
  else { unit.vx *= -0.2; unit.vy *= -0.2; }
  if (grid) {
    unit.x = clamp(unit.x, 0.3, grid.w - 0.3);
    unit.y = clamp(unit.y, 0.3, grid.h - 0.3);
    const terrain = grid.cost(Math.floor(unit.x), Math.floor(unit.y));
    if (isFinite(terrain) && terrain > 1) { /* slow handled via desired scale by caller */ }
  }
  unit.chargeDistance += Math.hypot(unit.vx, unit.vy) * dt;
  // stuck detection for repathing
  if (Math.hypot(unit.x - unit.lastX, unit.y - unit.lastY) < 0.02 && Math.hypot(unit.vx, unit.vy) > 0.5) unit.stuckTimer += dt;
  else unit.stuckTimer = 0;
  unit.lastX = unit.x; unit.lastY = unit.y;
}
export function stopUnit(unit) { unit.vx = 0; unit.vy = 0; unit.order = { kind: 'idle' }; unit.targetId = null; }
// Spatial hash for neighbour queries.
export class SpatialHash {
  constructor(cellSize = 4) { this.cell = cellSize; this.map = new Map(); }
  key(x, y) { return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`; }
  rebuild(units) {
    this.map.clear();
    for (const u of units) {
      if (!u.alive) continue;
      const k = this.key(u.x, u.y);
      if (!this.map.has(k)) this.map.set(k, []);
      this.map.get(k).push(u);
    }
  }
  query(x, y, r) {
    const out = [];
    const c = this.cell;
    for (let gy = Math.floor((y - r) / c); gy <= Math.floor((y + r) / c); gy++)
      for (let gx = Math.floor((x - r) / c); gx <= Math.floor((x + r) / c); gx++) {
        const bucket = this.map.get(`${gx},${gy}`);
        if (!bucket) continue;
        for (const u of bucket) if ((u.x - x) ** 2 + (u.y - y) ** 2 <= r * r) out.push(u);
      }
    return out;
  }
  nearest(x, y, r, filter = () => true) {
    let best = null, bd = Infinity;
    for (const u of this.query(x, y, r)) {
      if (!filter(u)) continue;
      const d = (u.x - x) ** 2 + (u.y - y) ** 2;
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }
}
export function armyValue(units) {
  return units.filter(u => u.alive).reduce((s, u) => {
    const c = UNIT_TYPES[u.type].cost;
    return s + ((c.gold || 0) + (c.wood || 0)) * hpFraction(u);
  }, 0);
}
export function composition(units) {
  const out = {};
  for (const u of units) if (u.alive) out[u.type] = (out[u.type] || 0) + 1;
  return out;
}
export function serializeUnit(u) {
  return { id: u.id, type: u.type, owner: u.owner, x: +u.x.toFixed(4), y: +u.y.toFixed(4),
    hp: +u.hp.toFixed(2), level: u.level, order: u.order.kind, alive: u.alive };
}
