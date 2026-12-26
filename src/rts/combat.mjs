// Combat: damage matrix, targeting policies, projectiles, focus fire, kiting.
import { clamp, normalize } from './rng.mjs';
import { hpFraction, UNIT_TYPES } from './units.mjs';
// damageType x armorClass multiplier (Warcraft-3 style)
export const DAMAGE_MATRIX = {
  normal: { light: 1.0, heavy: 1.0, fortified: 0.7 },
  pierce: { light: 1.5, heavy: 0.75, fortified: 0.35 },
  siege:  { light: 0.6, heavy: 0.8, fortified: 1.8 },
  magic:  { light: 1.25, heavy: 1.25, fortified: 0.5 },
};
export function effectiveDamage(attacker, defender, opts = {}) {
  const base = (attacker.damage || 0) * (opts.multiplier ?? 1);
  const mult = DAMAGE_MATRIX[attacker.damageType]?.[defender.armorClass] ?? 1;
  const armor = defender.armor || 0;
  // armor: each point ~6% reduction, diminishing (WC3 formula-ish)
  const reduction = armor >= 0 ? (armor * 0.06) / (1 + armor * 0.06) : 2 - Math.pow(0.94, -armor);
  let dmg = base * mult * (1 - reduction);
  if (opts.highGround) dmg *= 1.15;
  if (opts.charge && attacker.chargeDistance > 6) dmg += (UNIT_TYPES[attacker.type]?.chargeBonus || 0);
  return Math.max(base > 0 ? 1 : 0, dmg);
}
export function timeToKill(attacker, defender) {
  const dps = effectiveDamage(attacker, defender) / (attacker.cooldown || 1);
  return dps > 0 ? defender.hp / dps : Infinity;
}
export function threatScore(unit, observer) {
  const dps = (unit.damage || 0) / (unit.cooldown || 1);
  let s = dps * 2 + (unit.hp || 0) * 0.05;
  if (unit.tags?.includes('siege')) s += 30;
  if (unit.tags?.includes('support')) s += 22;
  if (unit.isBuilding && unit.damage) s += 25;
  if (observer) {
    const d = Math.hypot(unit.x - observer.x, unit.y - observer.y);
    s *= 1 / (1 + d * 0.08);
  }
  return s;
}
export const TARGET_POLICIES = ['nearest', 'lowestHp', 'highestThreat', 'focusFire', 'antiAir', 'workersFirst', 'buildingsLast'];
export function chooseTarget(unit, enemies, policy = 'nearest', opts = {}) {
  const inRange = enemies.filter(e => e.alive && e.owner !== unit.owner);
  if (!inRange.length) return null;
  const distTo = e => Math.hypot((e.cx ?? e.x) - unit.x, (e.cy ?? e.y) - unit.y) - (e.radius || 0);
  const aggro = opts.aggroRange ?? Math.max(unit.sight || 8, unit.range + 4);
  const candidates = inRange.filter(e => distTo(e) <= aggro);
  const pool = candidates.length ? candidates : (opts.acquireBeyondAggro ? inRange : []);
  if (!pool.length) return null;
  const score = e => {
    const d = distTo(e);
    switch (policy) {
      case 'lowestHp': return hpFraction(e) * 100 + d * 0.5 - (e.isBuilding ? 0 : 10);
      case 'highestThreat': return -threatScore(e, unit) + d * 0.3;
      case 'focusFire': return hpFraction(e) * 60 + d - (opts.focusId === e.id ? 1000 : 0);
      case 'workersFirst': return (e.type === 'worker' ? -100 : 0) + d;
      case 'buildingsLast': return (e.isBuilding ? 100 : 0) + d;
      default: return d + (e.isBuilding ? 2 : 0);
    }
  };
  return pool.reduce((best, e) => (score(e) < score(best) ? e : best), pool[0]);
}
// Assign attackers to targets avoiding overkill (greedy by efficiency).
export function assignFocusFire(attackers, enemies) {
  const remaining = new Map(enemies.map(e => [e.id, e.hp]));
  const assignments = new Map();
  const sorted = [...attackers].sort((a, b) => (b.damage || 0) - (a.damage || 0));
  for (const a of sorted) {
    let best = null, bestScore = -Infinity;
    for (const e of enemies) {
      if (!e.alive) continue;
      const dmg = effectiveDamage(a, e);
      const overkill = Math.max(0, dmg - (remaining.get(e.id) ?? 0));
      const d = Math.hypot((e.cx ?? e.x) - a.x, (e.cy ?? e.y) - a.y);
      const score = dmg - overkill * 1.5 - d * 0.4 + threatScore(e) * 0.1;
      if (score > bestScore) { bestScore = score; best = e; }
    }
    if (best) {
      assignments.set(a.id, best.id);
      remaining.set(best.id, (remaining.get(best.id) ?? 0) - effectiveDamage(a, best));
    }
  }
  return assignments;
}
export class Projectile {
  constructor(source, target, opts = {}) {
    this.id = opts.id ?? Math.floor(Math.random() * 0) + (Projectile._next = (Projectile._next || 1) + 1);
    this.sourceId = source.id; this.owner = source.owner;
    this.x = source.cx ?? source.x; this.y = source.cy ?? source.y;
    this.targetId = target.id;
    this.tx = target.cx ?? target.x; this.ty = target.cy ?? target.y;
    this.speed = opts.speed ?? UNIT_TYPES[source.type]?.projectileSpeed ?? 12;
    this.damage = opts.damage ?? source.damage;
    this.damageType = source.damageType;
    this.splash = opts.splash ?? UNIT_TYPES[source.type]?.splash ?? 0;
    this.homing = opts.homing ?? true;
    this.alive = true; this.age = 0;
    this.sourceType = source.type;
  }
  step(dt, entitiesById) {
    if (!this.alive) return null;
    this.age += dt;
    const target = entitiesById.get(this.targetId);
    if (this.homing && target && target.alive) { this.tx = target.cx ?? target.x; this.ty = target.cy ?? target.y; }
    const dx = this.tx - this.x, dy = this.ty - this.y;
    const d = Math.hypot(dx, dy);
    const move = this.speed * dt;
    if (d <= Math.max(move, (target?.radius || 0.3))) {
      this.alive = false;
      return { hit: true, x: this.tx, y: this.ty, targetId: this.targetId };
    }
    this.x += (dx / d) * move; this.y += (dy / d) * move;
    if (this.age > 6) { this.alive = false; return { hit: false, expired: true }; }
    return null;
  }
}
export function splashDamage(center, radius, baseDamage, entities, owner, damageType) {
  const hits = [];
  for (const e of entities) {
    if (!e.alive || e.owner === owner) continue;
    const d = Math.hypot((e.cx ?? e.x) - center.x, (e.cy ?? e.y) - center.y);
    if (d > radius + (e.radius || 0)) continue;
    const falloff = clamp(1 - (d / (radius + 0.001)) * 0.6, 0.4, 1);
    const fakeAttacker = { damage: baseDamage * falloff, damageType };
    const dmg = effectiveDamage(fakeAttacker, e);
    hits.push({ entity: e, damage: dmg });
  }
  return hits;
}
export function applyDamage(defender, amount, attacker = null) {
  if (!defender.alive) return { died: false, dealt: 0 };
  const dealt = Math.min(amount, defender.hp);
  defender.hp -= amount;
  if (attacker) defender.lastAttacker = attacker.id;
  if (defender.hp <= 0) {
    defender.hp = 0; defender.alive = false;
    if (attacker && attacker.kills !== undefined) attacker.kills++;
    return { died: true, dealt };
  }
  return { died: false, dealt };
}
// One attack swing; returns projectile or instant hit event.
export function tryAttack(attacker, target, dt, opts = {}) {
  attacker.cooldownLeft = Math.max(0, (attacker.cooldownLeft || 0) - dt);
  if (!target || !target.alive || attacker.damage <= 0) return null;
  const tx = target.cx ?? target.x, ty = target.cy ?? target.y;
  const d = Math.hypot(tx - attacker.x, ty - attacker.y) - (target.radius || 0);
  const minRange = UNIT_TYPES[attacker.type]?.minRange || 0;
  if (d > attacker.range) return { kind: 'outOfRange', distance: d };
  if (d < minRange) return { kind: 'tooClose', distance: d };
  attacker.facing = Math.atan2(ty - attacker.y, tx - attacker.x);
  if (attacker.cooldownLeft > 0) return { kind: 'cooling', left: attacker.cooldownLeft };
  attacker.cooldownLeft = attacker.cooldown;
  const charge = attacker.chargeDistance > 6;
  attacker.chargeDistance = 0;
  const dmg = effectiveDamage(attacker, target, { highGround: opts.highGround, charge });
  if (attacker.range > 2) {
    return { kind: 'projectile', projectile: new Projectile(attacker, target, { damage: dmg }) };
  }
  const res = applyDamage(target, dmg, attacker);
  return { kind: 'hit', damage: dmg, died: res.died, targetId: target.id };
}
export function healTarget(medic, allies, dt) {
  medic.cooldownLeft = Math.max(0, (medic.cooldownLeft || 0) - dt);
  const wounded = allies.filter(a => a.alive && a.owner === medic.owner && a.id !== medic.id && a.hp < a.maxHp && !a.isBuilding);
  if (!wounded.length) return null;
  wounded.sort((a, b) => hpFraction(a) - hpFraction(b));
  const t = wounded[0];
  const d = Math.hypot(t.x - medic.x, t.y - medic.y);
  if (d > medic.range) return { kind: 'moveTo', target: t };
  if (medic.cooldownLeft > 0) return { kind: 'cooling' };
  medic.cooldownLeft = medic.cooldown;
  const amount = Math.min(UNIT_TYPES.medic.heal, t.maxHp - t.hp);
  t.hp += amount;
  return { kind: 'healed', targetId: t.id, amount };
}
// Kiting: ranged unit keeps distance band [minRange+0.5, range-0.3].
export function kiteDirection(unit, enemy) {
  if (!enemy) return { x: 0, y: 0, mode: 'hold' };
  const dx = unit.x - (enemy.cx ?? enemy.x), dy = unit.y - (enemy.cy ?? enemy.y);
  const d = Math.hypot(dx, dy);
  const ideal = unit.range - 0.4;
  if (d < ideal - 0.8) { const n = normalize(dx, dy); return { ...n, mode: 'retreat' }; }
  if (d > unit.range) { const n = normalize(-dx, -dy); return { ...n, mode: 'approach' }; }
  return { x: 0, y: 0, mode: 'fire' };
}
export function shouldRetreat(unit, nearbyEnemies, opts = {}) {
  const hpThresh = opts.hpThreshold ?? 0.25;
  if (hpFraction(unit) > hpThresh) return false;
  const enemyPower = nearbyEnemies.filter(e => e.owner !== unit.owner && e.alive)
    .reduce((s, e) => s + threatScore(e), 0);
  return enemyPower > threatScore(unit) * 0.8;
}
export function counterComposition(enemyComp) {
  // returns desired unit mix weights countering observed enemy
  const total = Object.values(enemyComp).reduce((a, b) => a + b, 0) || 1;
  const frac = t => (enemyComp[t] || 0) / total;
  const mix = { infantry: 0.35, archer: 0.3, cavalry: 0.2, siege: 0.05, mage: 0.1 };
  if (frac('archer') + frac('mage') > 0.4) { mix.cavalry += 0.25; mix.archer -= 0.1; mix.infantry -= 0.1; }
  if (frac('cavalry') > 0.35) { mix.infantry += 0.25; mix.cavalry -= 0.1; }
  if (frac('infantry') > 0.45) { mix.archer += 0.2; mix.mage += 0.1; mix.infantry -= 0.15; }
  if (frac('siege') > 0.15) { mix.cavalry += 0.2; mix.siege -= 0.03; }
  const sum = Object.values(mix).reduce((a, b) => Math.max(0, a) + Math.max(0, b), 0);
  for (const k of Object.keys(mix)) mix[k] = Math.max(0, mix[k]) / sum;
  return mix;
}
export function armyPower(units) {
  return units.filter(u => u.alive && !u.isBuilding)
    .reduce((s, u) => s + threatScore(u) * (0.4 + 0.6 * hpFraction(u)), 0);
}
export function engagementVerdict(own, enemy) {
  const a = armyPower(own), b = armyPower(enemy);
  if (!b) return { verdict: 'no-enemy', ratio: Infinity };
  const ratio = a / b;
  return { ratio, verdict: ratio > 1.4 ? 'crush' : ratio > 1.05 ? 'favored' : ratio > 0.85 ? 'even' : ratio > 0.6 ? 'unfavored' : 'retreat' };
}
