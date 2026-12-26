import { applyRawDamage, heal, isAlive } from "./entity.mjs";

export const EFFECT_DEFS = Object.freeze({
  poison: { name: "poisoned", kind: "dot", damageType: "poison", stackable: true, maxStacks: 5, tickDamage: 2 },
  burn: { name: "burning", kind: "dot", damageType: "fire", stackable: true, maxStacks: 3, tickDamage: 3 },
  bleed: { name: "bleeding", kind: "dot", damageType: "physical", stackable: true, maxStacks: 4, tickDamage: 2 },
  regen: { name: "regenerating", kind: "hot", stackable: false, tickHeal: 2 },
  haste: { name: "hasted", kind: "buff", stackable: false, speedBonus: 40, dexBonus: 2 },
  slow: { name: "slowed", kind: "debuff", stackable: false, speedBonus: -35, dexBonus: -2 },
  stun: { name: "stunned", kind: "control", stackable: false, preventsAction: true },
  sleep: { name: "asleep", kind: "control", stackable: false, preventsAction: true, breaksOnDamage: true },
  blind: { name: "blinded", kind: "debuff", stackable: false, sightBonus: -6, accuracyBonus: -30 },
  bless: { name: "blessed", kind: "buff", stackable: false, accuracyBonus: 12, damageBonus: 1 },
  curse: { name: "cursed", kind: "debuff", stackable: false, accuracyBonus: -12, armorBonus: -2 },
  shield: { name: "shielded", kind: "buff", stackable: false, armorBonus: 4 },
  stoneskin: { name: "stoneskin", kind: "buff", stackable: false, armorBonus: 6, speedBonus: -10 },
  rage: { name: "raging", kind: "buff", stackable: false, damageBonus: 3, armorBonus: -2, strBonus: 3 },
  fear: { name: "frightened", kind: "debuff", stackable: false, accuracyBonus: -15, fleeing: true },
  invisible: { name: "invisible", kind: "buff", stackable: false, stealthBonus: 50 },
  levitate: { name: "levitating", kind: "buff", stackable: false, flying: true },
  weakness: { name: "weakened", kind: "debuff", stackable: false, strBonus: -4, damageBonus: -2 },
  focus: { name: "focused", kind: "buff", stackable: false, critBonus: 15, accuracyBonus: 8 },
  acid: { name: "acid-burned", kind: "dot", damageType: "acid", stackable: true, maxStacks: 3, tickDamage: 2, armorBonus: -1 },
});
export function createEffect(effectId, options = {}) {
  const def = EFFECT_DEFS[effectId];
  if (!def) throw new RangeError(`unknown effect: ${effectId}`);
  return {
    id: effectId,
    name: def.name,
    duration: options.duration ?? 5,
    remaining: options.duration ?? 5,
    potency: options.potency ?? 1,
    stacks: options.stacks ?? 1,
    sourceId: options.sourceId ?? null,
    appliedAt: options.appliedAt ?? null,
  };
}
export function hasEffect(actor, effectId) {
  return actor.effects.some((effect) => effect.id === effectId && effect.remaining > 0);
}
export function getEffect(actor, effectId) {
  return actor.effects.find((effect) => effect.id === effectId) ?? null;
}
export function applyEffect(actor, effectId, options = {}) {
  const def = EFFECT_DEFS[effectId];
  if (!def) throw new RangeError(`unknown effect: ${effectId}`);
  if (!isAlive(actor)) return { applied: false, reason: "dead" };
  const resistance = actor.resistances?.[effectId] ?? 0;
  if (resistance >= 1) return { applied: false, reason: "immune" };
  if (actor.undead && (effectId === "poison" || effectId === "sleep" || effectId === "fear")) {
    return { applied: false, reason: "undead-immune" };
  }
  const existing = getEffect(actor, effectId);
  const duration = Math.max(1, Math.round((options.duration ?? 5) * (1 - resistance)));
  if (existing) {
    if (def.stackable) {
      existing.stacks = Math.min(def.maxStacks ?? 99, existing.stacks + 1);
      existing.remaining = Math.max(existing.remaining, duration);
      existing.potency = Math.max(existing.potency, options.potency ?? 1);
      return { applied: true, stacked: true, effect: existing };
    }
    existing.remaining = Math.max(existing.remaining, duration);
    existing.potency = Math.max(existing.potency, options.potency ?? 1);
    return { applied: true, refreshed: true, effect: existing };
  }
  if (effectId === "haste") removeEffect(actor, "slow");
  if (effectId === "slow") removeEffect(actor, "haste");
  const effect = createEffect(effectId, { ...options, duration });
  actor.effects.push(effect);
  return { applied: true, effect };
}
export function removeEffect(actor, effectId) {
  const before = actor.effects.length;
  actor.effects = actor.effects.filter((effect) => effect.id !== effectId);
  return actor.effects.length < before;
}
export function cleanse(actor, kinds = ["dot", "debuff", "control"]) {
  const removed = [];
  actor.effects = actor.effects.filter((effect) => {
    const def = EFFECT_DEFS[effect.id];
    if (def && kinds.includes(def.kind)) {
      removed.push(effect.id);
      return false;
    }
    return true;
  });
  return removed;
}
export function dispelBuffs(actor) {
  return cleanse(actor, ["buff", "hot"]);
}
export function effectModifiers(actor) {
  const mods = {
    speedBonus: 0, armorBonus: 0, damageBonus: 0, accuracyBonus: 0,
    critBonus: 0, sightBonus: 0, stealthBonus: 0,
    strBonus: 0, dexBonus: 0, preventsAction: false, fleeing: false, flying: false,
  };
  for (const effect of actor.effects) {
    const def = EFFECT_DEFS[effect.id];
    if (!def || effect.remaining <= 0) continue;
    const scale = effect.potency;
    mods.speedBonus += (def.speedBonus ?? 0) * scale;
    mods.armorBonus += (def.armorBonus ?? 0) * scale;
    mods.damageBonus += (def.damageBonus ?? 0) * scale;
    mods.accuracyBonus += (def.accuracyBonus ?? 0) * scale;
    mods.critBonus += (def.critBonus ?? 0) * scale;
    mods.sightBonus += (def.sightBonus ?? 0) * scale;
    mods.stealthBonus += (def.stealthBonus ?? 0) * scale;
    mods.strBonus += (def.strBonus ?? 0) * scale;
    mods.dexBonus += (def.dexBonus ?? 0) * scale;
    if (def.preventsAction) mods.preventsAction = true;
    if (def.fleeing) mods.fleeing = true;
    if (def.flying) mods.flying = true;
  }
  return mods;
}
export function effectiveSpeed(actor) {
  return Math.max(20, actor.speed + effectModifiers(actor).speedBonus);
}
export function effectiveSight(actor) {
  return Math.max(1, actor.sight + effectModifiers(actor).sightBonus);
}
export function canAct(actor) {
  return isAlive(actor) && !effectModifiers(actor).preventsAction;
}
export function tickEffects(actor, rng = null) {
  const events = [];
  if (!isAlive(actor)) return events;
  if (actor.regen > 0 && actor.hp < actor.maxHp) {
    const healed = heal(actor, actor.regen);
    if (healed > 0) events.push({ type: "regen", actorId: actor.id, amount: healed });
  }
  const survivors = [];
  for (const effect of actor.effects) {
    const def = EFFECT_DEFS[effect.id];
    if (!def) continue;
    if (def.kind === "dot") {
      let damage = (def.tickDamage ?? 1) * effect.stacks * effect.potency;
      if (rng) damage += rng.int(0, 1);
      damage = Math.max(1, Math.round(damage));
      applyRawDamage(actor, damage);
      events.push({
        type: "dot", actorId: actor.id, effect: effect.id,
        damageType: def.damageType, amount: damage, hpAfter: actor.hp,
      });
      if (!isAlive(actor)) {
        events.push({ type: "death", actorId: actor.id, cause: effect.id });
      }
    } else if (def.kind === "hot") {
      const amount = Math.round((def.tickHeal ?? 1) * effect.potency);
      const healed = heal(actor, amount);
      if (healed > 0) events.push({ type: "hot", actorId: actor.id, effect: effect.id, amount: healed });
    }
    effect.remaining--;
    if (effect.remaining > 0 && isAlive(actor)) {
      survivors.push(effect);
    } else if (effect.remaining <= 0) {
      events.push({ type: "expired", actorId: actor.id, effect: effect.id });
    }
  }
  actor.effects = isAlive(actor) ? survivors : actor.effects;
  return events;
}
export function onDamageTaken(actor, amount) {
  const events = [];
  if (amount > 0 && hasEffect(actor, "sleep")) {
    removeEffect(actor, "sleep");
    events.push({ type: "woke", actorId: actor.id });
  }
  if (amount > 0 && hasEffect(actor, "invisible")) {
    removeEffect(actor, "invisible");
    events.push({ type: "revealed", actorId: actor.id });
  }
  return events;
}
export function describeEffects(actor) {
  if (actor.effects.length === 0) return "no effects";
  return actor.effects
    .map((effect) => {
      const stacks = effect.stacks > 1 ? ` x${effect.stacks}` : "";
      return `${effect.name}${stacks} (${effect.remaining})`;
    })
    .join(", ");
}
