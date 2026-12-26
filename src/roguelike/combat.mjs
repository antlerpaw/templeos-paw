import { statModifier, applyRawDamage, isAlive, healthFraction } from "./entity.mjs";
import { effectModifiers, applyEffect, onDamageTaken } from "./effects.mjs";
import { equipmentBonuses, equippedWeapon, totalArmor } from "./inventory.mjs";
import { clamp, chebyshev } from "./grid.mjs";
import { hasLineOfSight } from "./fov.mjs";

export const DAMAGE_TYPES = Object.freeze([
  "physical", "fire", "cold", "lightning", "poison", "acid", "holy", "necrotic", "arcane",
]);
export function attackBonus(attacker, options = {}) {
  const bonuses = equipmentBonuses(attacker);
  const mods = effectModifiers(attacker);
  const stat = options.ranged ? attacker.stats.dex : attacker.stats.str;
  const weaponAccuracy = equippedWeapon(attacker)?.accuracy ?? 0;
  return (
    statModifier(stat) * 4 +
    attacker.level * 2 +
    bonuses.accuracy +
    weaponAccuracy +
    mods.accuracyBonus +
    (options.bonus ?? 0)
  );
}
export function dodgeChance(defender) {
  const bonuses = equipmentBonuses(defender);
  const mods = effectModifiers(defender);
  const base = 5 + statModifier(defender.stats.dex + bonuses.dex + mods.dexBonus) * 3;
  const armorPenalty = Math.max(0, totalArmor(defender) - 4);
  return clamp(base - armorPenalty, 0, 45);
}
export function hitChance(attacker, defender, options = {}) {
  const distance = chebyshev(attacker, defender);
  let chance = 72 + attackBonus(attacker, options) - dodgeChance(defender);
  if (options.ranged) {
    const range = options.range ?? attacker.range ?? 6;
    if (distance > range) return 0;
    if (distance > range * 0.66) chance -= 12;
    if (distance <= 1) chance -= 18;
  }
  if (options.flanking) chance += 15;
  if (options.surprised) chance += 25;
  if (options.cover) chance -= options.cover;
  return clamp(Math.round(chance), 5, 97);
}
export function critChance(attacker, options = {}) {
  const bonuses = equipmentBonuses(attacker);
  const mods = effectModifiers(attacker);
  const weaponCrit = equippedWeapon(attacker)?.crit ?? 0;
  return clamp(
    5 + statModifier(attacker.stats.dex) + bonuses.crit + weaponCrit + mods.critBonus + (options.bonus ?? 0),
    0,
    60,
  );
}
export function weaponDamageRange(attacker) {
  const weapon = equippedWeapon(attacker);
  if (weapon?.damage) return [...weapon.damage];
  return [...(attacker.damageRange ?? [1, 4])];
}
export function rollBaseDamage(attacker, rng, options = {}) {
  const [min, max] = options.damageRange ?? weaponDamageRange(attacker);
  const bonuses = equipmentBonuses(attacker);
  const mods = effectModifiers(attacker);
  const statBonus = options.ranged
    ? Math.max(0, statModifier(attacker.stats.dex))
    : statModifier(attacker.stats.str + bonuses.str + mods.strBonus);
  const enchant = equippedWeapon(attacker)?.enchant ?? 0;
  const rolled = rng.int(min, max);
  return Math.max(1, rolled + statBonus + bonuses.damage + mods.damageBonus + enchant + (options.bonus ?? 0));
}
export function mitigateDamage(rawDamage, defender, damageType = "physical", options = {}) {
  let damage = rawDamage;
  if (damageType === "physical" && !options.ignoreArmor) {
    const armor = totalArmor(defender) + effectModifiers(defender).armorBonus;
    const reduction = Math.floor(armor * (options.armorFactor ?? 0.65));
    damage = Math.max(1, damage - reduction);
    if (options.armorPiercing) {
      damage = Math.max(damage, Math.ceil(rawDamage * options.armorPiercing));
    }
  }
  const bonuses = equipmentBonuses(defender);
  const resistance = clamp(
    (defender.resistances?.[damageType] ?? 0) + (bonuses.resistances[damageType] ?? 0),
    -1,
    0.9,
  );
  const vulnerability = defender.vulnerabilities?.[damageType] ?? 0;
  damage = damage * (1 - resistance) * (1 + vulnerability);
  return Math.max(damage > 0 ? 1 : 0, Math.round(damage));
}
export function dealDamage(defender, rawDamage, options = {}) {
  const damageType = options.damageType ?? "physical";
  const mitigated = options.alreadyMitigated
    ? Math.max(0, Math.round(rawDamage))
    : mitigateDamage(rawDamage, defender, damageType, options);
  const dealt = applyRawDamage(defender, mitigated);
  const events = onDamageTaken(defender, dealt);
  return {
    dealt,
    damageType,
    killed: !isAlive(defender),
    hpAfter: defender.hp,
    events,
  };
}
export function meleeAttack(attacker, defender, rng, options = {}) {
  if (!isAlive(attacker) || !isAlive(defender)) {
    return { hit: false, reason: "dead", damage: 0, killed: false, log: "cannot attack" };
  }
  if (chebyshev(attacker, defender) > 1 && !options.ignoreRange) {
    return { hit: false, reason: "out-of-range", damage: 0, killed: false, log: "too far" };
  }
  const chance = hitChance(attacker, defender, options);
  const roll = rng.int(1, 100);
  if (roll > chance) {
    return {
      hit: false, roll, chance, damage: 0, killed: false,
      log: `${attacker.name} misses ${defender.name}`,
    };
  }
  const critical = rng.int(1, 100) <= critChance(attacker, options);
  let raw = rollBaseDamage(attacker, rng, options);
  if (critical) raw = Math.round(raw * (options.critMultiplier ?? 1.8));
  const result = dealDamage(defender, raw, {
    damageType: options.damageType ?? equippedWeapon(attacker)?.damageType ?? "physical",
    armorPiercing: equippedWeapon(attacker)?.armorPiercing ?? 0,
  });
  const procs = [];
  if (isAlive(defender) && attacker.venom && rng.bool(attacker.venom)) {
    const applied = applyEffect(defender, "poison", { duration: 4, sourceId: attacker.id });
    if (applied.applied) procs.push("poison");
  }
  const weapon = equippedWeapon(attacker);
  if (isAlive(defender) && weapon?.onHitEffect && rng.bool(weapon.onHitChance ?? 0.2)) {
    const applied = applyEffect(defender, weapon.onHitEffect, {
      duration: weapon.onHitDuration ?? 3,
      sourceId: attacker.id,
    });
    if (applied.applied) procs.push(weapon.onHitEffect);
  }
  return {
    hit: true,
    critical,
    roll,
    chance,
    rawDamage: raw,
    damage: result.dealt,
    damageType: result.damageType,
    killed: result.killed,
    procs,
    xpAward: result.killed ? defender.xpValue ?? 0 : 0,
    log: `${attacker.name} ${critical ? "critically hits" : "hits"} ${defender.name} for ${result.dealt}`,
  };
}
export function rangedAttack(attacker, defender, rng, grid = null, options = {}) {
  const range = options.range ?? attacker.range ?? 6;
  const distance = chebyshev(attacker, defender);
  if (distance > range) {
    return { hit: false, reason: "out-of-range", damage: 0, killed: false, log: "out of range" };
  }
  if (grid && !hasLineOfSight(grid, attacker, defender)) {
    return { hit: false, reason: "no-line-of-sight", damage: 0, killed: false, log: "no line of sight" };
  }
  const chance = hitChance(attacker, defender, { ...options, ranged: true, range });
  const roll = rng.int(1, 100);
  if (roll > chance) {
    return {
      hit: false, roll, chance, damage: 0, killed: false,
      log: `${attacker.name} shoots and misses ${defender.name}`,
    };
  }
  const critical = rng.int(1, 100) <= critChance(attacker, options);
  let raw = rollBaseDamage(attacker, rng, { ...options, ranged: true });
  if (distance > range * 0.66) raw = Math.max(1, Math.round(raw * 0.8));
  if (critical) raw = Math.round(raw * 1.7);
  const result = dealDamage(defender, raw, {
    damageType: options.damageType ?? "physical",
  });
  return {
    hit: true,
    critical,
    roll,
    chance,
    rawDamage: raw,
    damage: result.dealt,
    killed: result.killed,
    xpAward: result.killed ? defender.xpValue ?? 0 : 0,
    log: `${attacker.name} shoots ${defender.name} for ${result.dealt}`,
  };
}
export function areaAttack(center, radius, actors, rng, options = {}) {
  const results = [];
  for (const actor of actors) {
    if (!isAlive(actor)) continue;
    const distance = Math.hypot(actor.x - center.x, actor.y - center.y);
    if (distance > radius) continue;
    if (options.excludeId && actor.id === options.excludeId) continue;
    if (options.friendlyFaction && actor.faction === options.friendlyFaction && !options.friendlyFire) continue;
    const falloff = 1 - distance / (radius + 1);
    const raw = Math.round(rng.int(options.minDamage ?? 4, options.maxDamage ?? 12) * (0.5 + falloff * 0.5));
    const result = dealDamage(actor, raw, { damageType: options.damageType ?? "fire" });
    results.push({ actorId: actor.id, name: actor.name, ...result });
  }
  return results;
}
export function backstabDamage(attacker, defender, rng) {
  const unaware = defender.state !== "combat" && !defender.alerted;
  const bonus = unaware ? rng.int(4, 10) + attacker.level * 2 : rng.int(1, 4);
  return meleeAttack(attacker, defender, rng, { bonus, surprised: unaware });
}
export function moraleCheck(actor, rng, context = {}) {
  if (actor.morale >= 100) return { holds: true, roll: 0, threshold: 100 };
  let threshold = actor.morale;
  threshold -= Math.round((1 - healthFraction(actor)) * 35);
  if (context.alliesDead) threshold -= context.alliesDead * 8;
  if (context.leaderDead) threshold -= 20;
  if (context.outnumbered) threshold -= 10;
  const roll = rng.int(1, 100);
  return { holds: roll <= threshold, roll, threshold: clamp(threshold, 0, 100) };
}
export function expectedDamagePerTurn(attacker, defender, options = {}) {
  const [min, max] = weaponDamageRange(attacker);
  const averageRaw = (min + max) / 2 + Math.max(0, statModifier(attacker.stats.str));
  const mitigated = mitigateDamage(Math.round(averageRaw), defender);
  return (hitChance(attacker, defender, options) / 100) * mitigated;
}
export function simulateDuel(a, b, rng, maxRounds = 100) {
  const log = [];
  let rounds = 0;
  const order = a.speed >= b.speed ? [a, b] : [b, a];
  while (isAlive(a) && isAlive(b) && rounds < maxRounds) {
    rounds++;
    for (const attacker of order) {
      const defender = attacker === a ? b : a;
      if (!isAlive(attacker) || !isAlive(defender)) break;
      attacker.x = 0;
      attacker.y = 0;
      defender.x = 1;
      defender.y = 0;
      const result = meleeAttack(attacker, defender, rng);
      log.push({ round: rounds, ...result });
    }
  }
  return {
    winner: isAlive(a) ? a : isAlive(b) ? b : null,
    rounds,
    log,
  };
}
