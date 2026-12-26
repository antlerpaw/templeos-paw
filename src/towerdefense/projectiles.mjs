import { applyDamage } from "./enemies.mjs";
import { applyStatus } from "./status.mjs";
import { dist } from "./rng.mjs";
export function createProjectile(tower, target, rng, id, aimPos = null) {
  const s = tower.stats;
  const crit = rng.chance(s.critChance);
  return {
    id, towerId: tower.id, towerType: tower.type,
    x: tower.cx, y: tower.cy,
    targetId: target ? target.id : null,
    targetX: aimPos ? aimPos.x : target ? target.x : tower.cx,
    targetY: aimPos ? aimPos.y : target ? target.y : tower.cy,
    speed: s.projectileSpeed * 0.1,
    damage: s.damage * (crit ? s.critMultiplier : 1),
    crit, splash: s.splash, chain: s.chain, chainRange: s.chainRange,
    chainFalloff: s.chainFalloff, slowFactor: s.slowFactor, slowTicks: s.slowTicks,
    dotDps: s.dotDps, dotTicks: s.dotTicks, stunTicks: s.stunTicks,
    vulnerability: s.vulnerability, pierce: s.pierce, arcing: s.arcing,
    age: 0, maxAge: 300, alive: true, hitIds: [],
  };
}
export function applyHitEffects(enemy, proj, damageScale = 1) {
  const events = [];
  const result = applyDamage(enemy, proj.damage * damageScale, { sourceId: proj.towerId });
  events.push({ type: "hit", enemyId: enemy.id, dealt: result.dealt, killed: result.killed, crit: proj.crit });
  if (enemy.alive) {
    if (proj.slowFactor > 0 && proj.slowTicks > 0) {
      applyStatus(enemy, { kind: "slow", factor: proj.slowFactor, ticks: proj.slowTicks, sourceId: proj.towerId });
      events.push({ type: "slow", enemyId: enemy.id, factor: proj.slowFactor });
    }
    if (proj.dotDps > 0 && proj.dotTicks > 0) {
      applyStatus(enemy, { kind: proj.towerType === "frost" ? "burn" : "poison", dps: proj.dotDps, ticks: proj.dotTicks, sourceId: proj.towerId, maxStacks: 6 });
      events.push({ type: "dot", enemyId: enemy.id, dps: proj.dotDps });
    }
    if (proj.stunTicks > 0) {
      applyStatus(enemy, { kind: "stun", ticks: proj.stunTicks, sourceId: proj.towerId });
      events.push({ type: "stun", enemyId: enemy.id, ticks: proj.stunTicks });
    }
    if (proj.vulnerability > 0) {
      applyStatus(enemy, { kind: "vulnerability", factor: proj.vulnerability, ticks: 60, sourceId: proj.towerId });
      events.push({ type: "vulnerability", enemyId: enemy.id });
    }
  }
  return events;
}
export function splashTargets(centerX, centerY, radius, enemies, excludeId = null) {
  return enemies
    .filter((e) => e.alive && e.id !== excludeId && dist(centerX, centerY, e.x, e.y) <= radius)
    .sort((a, b) => dist(centerX, centerY, a.x, a.y) - dist(centerX, centerY, b.x, b.y));
}
export function chainTargets(fromEnemy, enemies, chainCount, chainRange) {
  const visited = new Set([fromEnemy.id]);
  const out = [];
  let current = fromEnemy;
  for (let i = 0; i < chainCount; i++) {
    let best = null;
    let bestD = Infinity;
    for (const e of enemies) {
      if (!e.alive || visited.has(e.id)) continue;
      const d = dist(current.x, current.y, e.x, e.y);
      if (d <= chainRange && d < bestD) { bestD = d; best = e; }
    }
    if (!best) break;
    visited.add(best.id);
    out.push(best);
    current = best;
  }
  return out;
}
export function resolveImpact(proj, primary, enemies) {
  const events = [];
  const hitX = primary ? primary.x : proj.targetX;
  const hitY = primary ? primary.y : proj.targetY;
  if (primary && primary.alive) {
    events.push(...applyHitEffects(primary, proj, 1));
    proj.hitIds.push(primary.id);
  }
  if (proj.splash > 0) {
    for (const e of splashTargets(hitX, hitY, proj.splash, enemies, primary ? primary.id : null)) {
      const d = dist(hitX, hitY, e.x, e.y);
      const scale = Math.max(0.35, 1 - (d / proj.splash) * 0.55);
      events.push(...applyHitEffects(e, proj, scale));
      proj.hitIds.push(e.id);
      events.push({ type: "splash", enemyId: e.id, scale });
    }
  }
  if (proj.chain > 0 && primary) {
    const chained = chainTargets(primary, enemies, proj.chain, proj.chainRange);
    let scale = proj.chainFalloff;
    for (const e of chained) {
      events.push(...applyHitEffects(e, proj, scale));
      proj.hitIds.push(e.id);
      events.push({ type: "chain", enemyId: e.id, scale });
      scale *= proj.chainFalloff;
    }
  }
  if (proj.pierce > 0 && primary) {
    const others = splashTargets(hitX, hitY, 1.4, enemies, primary.id).slice(0, proj.pierce);
    for (const e of others) {
      if (proj.hitIds.includes(e.id)) continue;
      events.push(...applyHitEffects(e, proj, 0.75));
      proj.hitIds.push(e.id);
      events.push({ type: "pierce", enemyId: e.id });
    }
  }
  return events;
}
export function stepProjectile(proj, enemiesById, enemies) {
  if (!proj.alive) return [];
  proj.age++;
  if (proj.age > proj.maxAge) { proj.alive = false; return [{ type: "expired", projectileId: proj.id }]; }
  let tx = proj.targetX;
  let ty = proj.targetY;
  let target = null;
  if (!proj.arcing && proj.targetId != null) {
    target = enemiesById.get(proj.targetId);
    if (target && target.alive && !target.leaked) {
      tx = target.x;
      ty = target.y;
      proj.targetX = tx;
      proj.targetY = ty;
    } else if (proj.splash <= 0 && proj.chain <= 0) {
      proj.alive = false;
      return [{ type: "fizzle", projectileId: proj.id }];
    }
  }
  const d = dist(proj.x, proj.y, tx, ty);
  const step = proj.speed;
  if (d <= Math.max(step, 0.22)) {
    proj.x = tx;
    proj.y = ty;
    proj.alive = false;
    const primary = target && target.alive ? target : nearestEnemy(tx, ty, 0.45, enemies);
    return resolveImpact(proj, primary, enemies);
  }
  proj.x += ((tx - proj.x) / d) * step;
  proj.y += ((ty - proj.y) / d) * step;
  return [];
}
export function nearestEnemy(x, y, radius, enemies) {
  let best = null;
  let bestD = radius;
  for (const e of enemies) {
    if (!e.alive) continue;
    const d = dist(x, y, e.x, e.y);
    if (d <= bestD) { bestD = d; best = e; }
  }
  return best;
}
export function serializeProjectile(p) {
  return { ...p, hitIds: p.hitIds.slice() };
}
export function deserializeProjectile(data) {
  return { ...data, hitIds: (data.hitIds || []).slice() };
}
export class ProjectilePool {
  constructor() {
    this.items = [];
  }
  add(p) {
    this.items.push(p);
    return p;
  }
  stepAll(enemiesById, enemies) {
    const events = [];
    for (const p of this.items) events.push(...stepProjectile(p, enemiesById, enemies));
    this.items = this.items.filter((p) => p.alive);
    return events;
  }
  clear() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
}
