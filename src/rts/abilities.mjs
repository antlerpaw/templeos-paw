// Abilities: mana, cooldowns, targeted/AoE/buff casts, autocast rules.
import { applyEffect, hpFraction } from './units.mjs';
import { applyDamage, splashDamage } from './combat.mjs';
import { clamp } from './rng.mjs';
export const ABILITIES = {
  fireball: { mana: 50, cooldown: 12, range: 7, radius: 2.0, damage: 55, damageType: 'magic', target: 'point', casters: ['mage'] },
  frostNova: { mana: 40, cooldown: 14, range: 0, radius: 3.2, damage: 25, damageType: 'magic', slow: 0.45, slowDuration: 3, target: 'self', casters: ['mage'] },
  healWave: { mana: 45, cooldown: 10, range: 6, radius: 2.6, heal: 70, target: 'point', casters: ['medic'] },
  haste: { mana: 30, cooldown: 16, range: 6, radius: 3.0, haste: 0.35, duration: 6, target: 'point', casters: ['medic', 'mage'] },
  shield: { mana: 35, cooldown: 18, range: 6, radius: 0, armorBonus: 6, duration: 8, target: 'unit', casters: ['medic'] },
  blink: { mana: 40, cooldown: 10, range: 7, radius: 0, target: 'point', casters: ['mage', 'scout'] },
  rallyCry: { mana: 0, cooldown: 30, range: 0, radius: 5, haste: 0.2, duration: 5, heal: 15, target: 'self', casters: ['infantry', 'cavalry'] },
  poisonArrow: { mana: 20, cooldown: 8, range: 6.5, radius: 0, damage: 12, damageType: 'pierce', poison: 4, poisonDuration: 5, target: 'unit', casters: ['archer'] },
  charge: { mana: 0, cooldown: 14, range: 0, radius: 0, haste: 0.6, duration: 2.5, target: 'self', casters: ['cavalry'] },
  repair: { mana: 0, cooldown: 2, range: 2, radius: 0, heal: 25, target: 'unit', casters: ['worker'] },
};
export const MANA_POOL = { mage: 120, medic: 100, archer: 50, scout: 60, infantry: 30, cavalry: 30, worker: 0, siege: 0 };
export const MANA_REGEN = 2.2; // per second
export function initCaster(unit) {
  if (unit.mana === undefined) {
    unit.maxMana = MANA_POOL[unit.type] ?? 0;
    unit.mana = unit.maxMana;
    unit.abilityCooldowns = {};
    unit.autocast = {};
  }
  return unit;
}
export function abilitiesFor(unit) {
  return Object.entries(ABILITIES).filter(([, d]) => d.casters.includes(unit.type)).map(([k]) => k);
}
export function canCast(unit, abilityName, target = null) {
  const def = ABILITIES[abilityName];
  if (!def) return { ok: false, reason: 'unknown-ability' };
  initCaster(unit);
  if (!def.casters.includes(unit.type)) return { ok: false, reason: 'wrong-caster' };
  if (!unit.alive) return { ok: false, reason: 'dead' };
  if ((unit.abilityCooldowns[abilityName] || 0) > 0) return { ok: false, reason: 'cooldown', left: unit.abilityCooldowns[abilityName] };
  if (unit.mana < def.mana) return { ok: false, reason: 'mana', need: def.mana, have: unit.mana };
  if (target && def.target !== 'self') {
    const tx = target.cx ?? target.x, ty = target.cy ?? target.y;
    if (Math.hypot(tx - unit.x, ty - unit.y) > def.range + 0.5) return { ok: false, reason: 'out-of-range' };
  }
  if (def.target === 'unit' && !target) return { ok: false, reason: 'needs-target' };
  return { ok: true };
}
// entities: all alive entities. Returns result describing effects applied.
export function castAbility(unit, abilityName, target, entities, grid = null) {
  const check = canCast(unit, abilityName, target);
  if (!check.ok) return check;
  const def = ABILITIES[abilityName];
  initCaster(unit);
  unit.mana -= def.mana;
  unit.abilityCooldowns[abilityName] = def.cooldown;
  const center = def.target === 'self' ? { x: unit.x, y: unit.y }
    : { x: target.cx ?? target.x, y: target.cy ?? target.y };
  const result = { ok: true, ability: abilityName, center, hitIds: [], totalDamage: 0, totalHealing: 0, deaths: [] };
  const inRadius = entities.filter(e => e.alive &&
    Math.hypot((e.cx ?? e.x) - center.x, (e.cy ?? e.y) - center.y) <= def.radius + (e.radius || 0));
  if (abilityName === 'blink') {
    const dest = grid ? grid.nearestPassable(center.x, center.y, 4) : null;
    unit.x = dest ? dest.x + 0.5 : center.x;
    unit.y = dest ? dest.y + 0.5 : center.y;
    unit.vx = 0; unit.vy = 0;
    result.hitIds.push(unit.id);
    return result;
  }
  if (def.damage && def.radius > 0) {
    for (const hit of splashDamage(center, def.radius, def.damage, entities, unit.owner, def.damageType)) {
      const r = applyDamage(hit.entity, hit.damage, unit);
      result.hitIds.push(hit.entity.id); result.totalDamage += hit.damage;
      if (r.died) result.deaths.push(hit.entity.id);
      if (def.slow && hit.entity.alive && !hit.entity.isBuilding)
        applyEffect(hit.entity, { kind: 'slow', duration: def.slowDuration, magnitude: def.slow });
    }
  } else if (def.damage && target) {
    const r = applyDamage(target, def.damage, unit);
    result.hitIds.push(target.id); result.totalDamage += def.damage;
    if (r.died) result.deaths.push(target.id);
    if (def.poison && target.alive)
      applyEffect(target, { kind: 'poison', duration: def.poisonDuration, magnitude: def.poison });
  }
  if (def.heal) {
    const allies = (def.radius > 0 ? inRadius : [target]).filter(e => e && e.owner === unit.owner && e.alive);
    for (const a of allies) {
      const amount = Math.min(def.heal, a.maxHp - a.hp);
      if (amount > 0) { a.hp += amount; result.totalHealing += amount; result.hitIds.push(a.id); }
    }
  }
  if (def.haste) {
    for (const a of inRadius.filter(e => e.owner === unit.owner && !e.isBuilding)) {
      applyEffect(a, { kind: 'haste', duration: def.duration, magnitude: def.haste });
      result.hitIds.push(a.id);
    }
  }
  if (def.armorBonus && target) {
    target.armor = (target.armor || 0) + def.armorBonus;
    applyEffect(target, { kind: 'shield', duration: def.duration, magnitude: def.armorBonus });
    result.hitIds.push(target.id);
    result.armorGranted = def.armorBonus;
  }
  result.hitIds = [...new Set(result.hitIds)];
  return result;
}
export function tickCaster(unit, dt) {
  initCaster(unit);
  if (unit.maxMana > 0) unit.mana = clamp(unit.mana + MANA_REGEN * dt, 0, unit.maxMana);
  for (const k of Object.keys(unit.abilityCooldowns))
    unit.abilityCooldowns[k] = Math.max(0, unit.abilityCooldowns[k] - dt);
  // shield expiry removes armor bonus
  const shield = unit.effects.find(e => e.kind === 'shield');
  if (unit._shieldArmor && (!shield || shield.duration <= dt)) {
    unit.armor -= unit._shieldArmor; unit._shieldArmor = 0;
  } else if (shield && !unit._shieldArmor) unit._shieldArmor = shield.magnitude;
}
// Autocast policy: returns {ability,target} or null.
export function autocastDecision(unit, entities) {
  initCaster(unit);
  const enemies = entities.filter(e => e.owner !== unit.owner && e.alive && !e.isBuilding);
  const allies = entities.filter(e => e.owner === unit.owner && e.alive && !e.isBuilding);
  for (const ability of abilitiesFor(unit)) {
    if (unit.autocast[ability] === false) continue;
    const def = ABILITIES[ability];
    if (!canCast(unit, ability, def.target === 'self' ? unit : { x: unit.x, y: unit.y }).ok &&
        def.target === 'self') continue;
    if (ability === 'fireball') {
      // best cluster: enemy with most neighbours in radius
      let best = null, bestCount = 2;
      for (const e of enemies) {
        if (Math.hypot(e.x - unit.x, e.y - unit.y) > def.range) continue;
        const count = enemies.filter(o => Math.hypot(o.x - e.x, o.y - e.y) <= def.radius).length;
        if (count > bestCount) { bestCount = count; best = e; }
      }
      if (best && canCast(unit, ability, best).ok) return { ability, target: best };
    }
    if (ability === 'frostNova') {
      const near = enemies.filter(e => Math.hypot(e.x - unit.x, e.y - unit.y) <= def.radius);
      if (near.length >= 3 && canCast(unit, ability, unit).ok) return { ability, target: unit };
    }
    if (ability === 'healWave') {
      const wounded = allies.filter(a => hpFraction(a) < 0.6 && Math.hypot(a.x - unit.x, a.y - unit.y) <= def.range);
      if (wounded.length >= 2) {
        wounded.sort((a, b) => hpFraction(a) - hpFraction(b));
        if (canCast(unit, ability, wounded[0]).ok) return { ability, target: wounded[0] };
      }
    }
    if (ability === 'poisonArrow') {
      const t = enemies.find(e => Math.hypot(e.x - unit.x, e.y - unit.y) <= def.range && e.hp > 40);
      if (t && canCast(unit, ability, t).ok) return { ability, target: t };
    }
    if (ability === 'rallyCry' || ability === 'charge') {
      const nearFoes = enemies.some(e => Math.hypot(e.x - unit.x, e.y - unit.y) < 5);
      if (nearFoes && canCast(unit, ability, unit).ok) return { ability, target: unit };
    }
  }
  return null;
}
export function abilityValue(abilityName, expectedTargets = 1) {
  const d = ABILITIES[abilityName];
  if (!d) return 0;
  return ((d.damage || 0) + (d.heal || 0)) * expectedTargets / Math.max(1, d.cooldown);
}
