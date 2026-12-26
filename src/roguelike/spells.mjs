import { applyEffect } from "./effects.mjs";
import { dealDamage, areaAttack } from "./combat.mjs";
import { heal, spendMp, isAlive } from "./entity.mjs";
import { chebyshev } from "./grid.mjs";
import { hasLineOfSight } from "./fov.mjs";

export const SPELL_DEFS = Object.freeze({
  magicMissile: { name: "Magic Missile", mp: 4, range: 7, damage: [4, 9], damageType: "arcane", school: "arcane" },
  emberBolt: { name: "Ember Bolt", mp: 5, range: 6, damage: [5, 11], damageType: "fire", school: "fire", effect: "burn", effectChance: 0.35 },
  frostShard: { name: "Frost Shard", mp: 5, range: 6, damage: [4, 10], damageType: "cold", school: "cold", effect: "slow", effectChance: 0.4 },
  lightningArc: { name: "Lightning Arc", mp: 8, range: 6, damage: [6, 14], damageType: "lightning", school: "storm", chain: 2 },
  heal: { name: "Mend Wounds", mp: 6, range: 0, heal: [10, 20], school: "holy" },
  greaterHeal: { name: "Greater Mend", mp: 12, range: 0, heal: [24, 42], school: "holy" },
  shield: { name: "Aegis", mp: 5, range: 0, effect: "shield", duration: 8, school: "arcane" },
  haste: { name: "Haste", mp: 7, range: 0, effect: "haste", duration: 10, school: "arcane" },
  invisibility: { name: "Veil", mp: 9, range: 0, effect: "invisible", duration: 12, school: "shadow" },
  poisonCloud: { name: "Poison Cloud", mp: 8, range: 5, damage: [3, 7], damageType: "poison", school: "nature", effect: "poison", effectChance: 0.8, radius: 2 },
  fireball: { name: "Fireball", mp: 11, range: 7, damage: [10, 20], damageType: "fire", school: "fire", radius: 2 },
  stun: { name: "Stunning Word", mp: 7, range: 5, effect: "stun", duration: 2, school: "arcane", resistStat: "wis" },
  sleep: { name: "Lullaby", mp: 6, range: 5, effect: "sleep", duration: 5, school: "shadow", resistStat: "wis" },
  drain: { name: "Drain Life", mp: 8, range: 5, damage: [5, 12], damageType: "necrotic", school: "shadow", lifesteal: 0.5 },
});
export function knownSpellsForClass(classId, level = 1) {
  const byClass = {
    mage: ["magicMissile", "emberBolt", "shield", "frostShard", "fireball", "lightningArc"],
    cleric: ["heal", "shield", "magicMissile", "greaterHeal", "stun"],
    cloudDreamer: ["magicMissile", "sleep", "haste", "invisibility", "heal"],
    cultist: ["emberBolt", "drain", "poisonCloud"],
  };
  const list = byClass[classId] ?? ["magicMissile"];
  const unlocked = Math.min(list.length, 2 + Math.floor(level / 2));
  return list.slice(0, Math.max(2, unlocked));
}
export function castSpell(caster, spellId, world, rng, options = {}) {
  const def = SPELL_DEFS[spellId];
  if (!def) return { ok: false, reason: "unknown-spell", log: "unknown spell" };
  if (!isAlive(caster)) return { ok: false, reason: "dead", log: "dead casters cast nothing" };
  if (caster.mp < def.mp) {
    return { ok: false, reason: "not-enough-mp", log: `${caster.name} lacks mana for ${def.name}` };
  }
  const target = options.target ?? null;
  if (def.range > 0 && !target && !options.center) {
    return { ok: false, reason: "no-target", log: `${def.name} needs a target` };
  }
  const focus = target ?? options.center ?? caster;
  if (def.range > 0 && chebyshev(caster, focus) > def.range) {
    return { ok: false, reason: "out-of-range", log: `${def.name} is out of range` };
  }
  if (world?.grid && def.range > 0 && !hasLineOfSight(world.grid, caster, focus)) {
    return { ok: false, reason: "no-line-of-sight", log: "no line of sight" };
  }
  spendMp(caster, def.mp);
  const intBonus = Math.max(0, Math.floor((caster.stats.int - 10) / 2));
  if (def.heal) {
    const amount = rng.int(def.heal[0], def.heal[1]) + intBonus * 2;
    const healed = heal(target ?? caster, amount);
    return { ok: true, spell: spellId, healed, log: `${caster.name} casts ${def.name}, healing ${healed}` };
  }
  if (def.radius && world) {
    const center = options.center ?? { x: target.x, y: target.y };
    const results = areaAttack(center, def.radius, world.actors, rng, {
      minDamage: def.damage[0] + intBonus,
      maxDamage: def.damage[1] + intBonus,
      damageType: def.damageType,
      excludeId: options.excludeCaster ? caster.id : null,
    });
    if (def.effect) {
      for (const result of results) {
        const victim = world.actors.find((actor) => actor.id === result.actorId);
        if (victim && isAlive(victim) && rng.bool(def.effectChance ?? 0.5)) {
          applyEffect(victim, def.effect, { duration: 3, sourceId: caster.id });
        }
      }
    }
    return {
      ok: true, spell: spellId, results,
      log: `${caster.name} casts ${def.name}, hitting ${results.length} targets`,
    };
  }
  if (def.damage && target) {
    const raw = rng.int(def.damage[0], def.damage[1]) + intBonus;
    const result = dealDamage(target, raw, { damageType: def.damageType });
    let chained = [];
    if (def.chain && world) {
      const nearby = world.actors
        .filter((actor) => isAlive(actor) && actor.id !== target.id && actor.id !== caster.id)
        .filter((actor) => chebyshev(actor, target) <= 2)
        .slice(0, def.chain);
      for (const victim of nearby) {
        const chainRaw = Math.round(raw * 0.55);
        chained.push({ actorId: victim.id, ...dealDamage(victim, chainRaw, { damageType: def.damageType }) });
      }
    }
    if (def.effect && isAlive(target) && rng.bool(def.effectChance ?? 0.35)) {
      applyEffect(target, def.effect, { duration: 3, sourceId: caster.id });
    }
    let healed = 0;
    if (def.lifesteal) healed = heal(caster, Math.round(result.dealt * def.lifesteal));
    return {
      ok: true, spell: spellId, damage: result.dealt, killed: result.killed,
      chained, healed,
      xpAward: result.killed ? target.xpValue ?? 0 : 0,
      log: `${caster.name} casts ${def.name} on ${target.name} for ${result.dealt}`,
    };
  }
  if (def.effect) {
    const recipient = target ?? caster;
    if (def.resistStat) {
      const resistChance = 30 + Math.max(0, recipient.stats[def.resistStat] - 10) * 4;
      if (rng.int(1, 100) <= resistChance) {
        return { ok: true, spell: spellId, resisted: true, log: `${recipient.name} resists ${def.name}` };
      }
    }
    const applied = applyEffect(recipient, def.effect, {
      duration: def.duration ?? 5,
      sourceId: caster.id,
    });
    return {
      ok: applied.applied, spell: spellId, effect: def.effect,
      log: `${caster.name} casts ${def.name} on ${recipient.name}`,
    };
  }
  return { ok: false, reason: "no-effect", log: "the spell fizzles" };
}
