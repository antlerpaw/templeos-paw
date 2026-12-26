import { heal, restoreMp } from "./entity.mjs";

export const CLASS_DEFS = Object.freeze({
  warrior: {
    name: "Warrior", classHp: 14, classMp: 3,
    stats: { str: 15, dex: 11, int: 8, vit: 14, wis: 9, cha: 10 },
    growth: { str: 1, vit: 1 }, hpPerLevel: 7, mpPerLevel: 1,
    startingItems: ["longSword", "shield", "chainmail", "potionHeal"],
  },
  rogue: {
    name: "Rogue", classHp: 10, classMp: 5,
    stats: { str: 11, dex: 16, int: 11, vit: 11, wis: 10, cha: 12 },
    growth: { dex: 1 }, hpPerLevel: 5, mpPerLevel: 2,
    startingItems: ["dagger", "leatherArmor", "hood", "lockpick", "potionHeal"],
  },
  mage: {
    name: "Mage", classHp: 8, classMp: 14,
    stats: { str: 8, dex: 11, int: 16, vit: 10, wis: 13, cha: 10 },
    growth: { int: 1, wis: 1 }, hpPerLevel: 4, mpPerLevel: 5,
    startingItems: ["staff", "robe", "scrollFireball", "potionMana"],
  },
  cleric: {
    name: "Cleric", classHp: 11, classMp: 10,
    stats: { str: 12, dex: 10, int: 11, vit: 13, wis: 15, cha: 12 },
    growth: { wis: 1, vit: 1 }, hpPerLevel: 6, mpPerLevel: 4,
    startingItems: ["mace", "shield", "leatherArmor", "potionHeal", "antidote"],
  },
  ranger: {
    name: "Ranger", classHp: 11, classMp: 6,
    stats: { str: 12, dex: 15, int: 10, vit: 12, wis: 13, cha: 9 },
    growth: { dex: 1, wis: 1 }, hpPerLevel: 6, mpPerLevel: 2,
    startingItems: ["bow", "arrow", "leatherArmor", "boots", "ration"],
  },
  cloudDreamer: {
    name: "Cloud Dreamer", classHp: 10, classMp: 11,
    stats: { str: 10, dex: 12, int: 14, vit: 11, wis: 14, cha: 13 },
    growth: { wis: 1, cha: 1 }, hpPerLevel: 5, mpPerLevel: 4,
    startingItems: ["staff", "cloak", "ration", "potionHeal", "scrollTeleport"],
  },
});
export function xpForLevel(level) {
  if (level <= 1) return 0;
  let total = 0;
  for (let current = 2; current <= level; current++) {
    total += Math.round(80 * Math.pow(current - 1, 1.55) + 40 * (current - 1));
  }
  return total;
}
export function xpToNextLevel(actor) {
  return Math.max(0, xpForLevel(actor.level + 1) - actor.xp);
}
export function levelForXp(xp) {
  let level = 1;
  while (xpForLevel(level + 1) <= xp && level < 50) level++;
  return level;
}
export function xpProgress(actor) {
  const current = xpForLevel(actor.level);
  const next = xpForLevel(actor.level + 1);
  if (next <= current) return 1;
  return Math.max(0, Math.min(1, (actor.xp - current) / (next - current)));
}
export const PERKS = Object.freeze([
  { id: "toughness", name: "Toughness", description: "+14 max HP", minLevel: 2, apply: (a) => { a.maxHp += 14; heal(a, 14); } },
  { id: "fleetFoot", name: "Fleet Foot", description: "+15 speed", minLevel: 2, apply: (a) => { a.speed += 15; } },
  { id: "sharpshooter", name: "Sharpshooter", description: "+2 dexterity", minLevel: 3, apply: (a) => { a.stats.dex += 2; } },
  { id: "brute", name: "Brute Force", description: "+2 strength", minLevel: 3, apply: (a) => { a.stats.str += 2; } },
  { id: "sage", name: "Sage", description: "+2 intelligence, +8 max MP", minLevel: 3, apply: (a) => { a.stats.int += 2; a.maxMp += 8; } },
  { id: "ironSkin", name: "Iron Skin", description: "+2 armor", minLevel: 4, apply: (a) => { a.baseArmor += 2; } },
  { id: "regeneration", name: "Regeneration", description: "regenerate 1 HP per turn", minLevel: 5, apply: (a) => { a.regen += 1; } },
  { id: "eagleEye", name: "Eagle Eye", description: "+2 sight", minLevel: 4, apply: (a) => { a.sight += 2; } },
  { id: "venomWard", name: "Venom Ward", description: "50% poison resistance", minLevel: 4, apply: (a) => { a.resistances.poison = Math.min(0.9, (a.resistances.poison ?? 0) + 0.5); } },
  { id: "fireWard", name: "Fire Ward", description: "40% fire resistance", minLevel: 4, apply: (a) => { a.resistances.fire = Math.min(0.9, (a.resistances.fire ?? 0) + 0.4); } },
  { id: "secondWind", name: "Second Wind", description: "+2 vitality, full heal once now", minLevel: 6, apply: (a) => { a.stats.vit += 2; a.hp = a.maxHp; } },
  { id: "cloudStep", name: "Cloud Step", description: "+1 dex, +1 wis, +10 speed", minLevel: 5, apply: (a) => { a.stats.dex += 1; a.stats.wis += 1; a.speed += 10; } },
]);
export function availablePerks(actor) {
  return PERKS.filter(
    (perk) => actor.level >= perk.minLevel && !actor.perks.includes(perk.id),
  );
}
export function choosePerk(actor, perkId) {
  const perk = PERKS.find((entry) => entry.id === perkId);
  if (!perk) return { ok: false, reason: "unknown-perk" };
  if (actor.perks.includes(perkId)) return { ok: false, reason: "already-owned" };
  if (actor.level < perk.minLevel) return { ok: false, reason: "level-too-low" };
  perk.apply(actor);
  actor.perks.push(perkId);
  return { ok: true, perk: { id: perk.id, name: perk.name } };
}
export function applyClass(actor, classId) {
  const def = CLASS_DEFS[classId];
  if (!def) throw new RangeError(`unknown class: ${classId}`);
  actor.classId = classId;
  actor.stats = { ...def.stats };
  actor.maxHp = def.classHp + Math.max(0, Math.floor((def.stats.vit - 10) / 2)) * 2;
  actor.hp = actor.maxHp;
  actor.maxMp = def.classMp + Math.max(0, Math.floor((def.stats.int - 10) / 2)) * 2;
  actor.mp = actor.maxMp;
  return actor;
}
export function gainXp(actor, amount, rng = null) {
  const gained = Math.max(0, Math.round(amount));
  actor.xp += gained;
  const events = [];
  const def = CLASS_DEFS[actor.classId] ?? {
    hpPerLevel: 5, mpPerLevel: 2, growth: {},
  };
  while (actor.xp >= xpForLevel(actor.level + 1) && actor.level < 50) {
    actor.level++;
    const hpGain = def.hpPerLevel + Math.max(0, Math.floor((actor.stats.vit - 10) / 2));
    const mpGain = def.mpPerLevel + Math.max(0, Math.floor((actor.stats.int - 10) / 2));
    actor.maxHp += hpGain;
    actor.maxMp += mpGain;
    heal(actor, hpGain + Math.floor(actor.maxHp * 0.25));
    restoreMp(actor, mpGain + Math.floor(actor.maxMp * 0.25));
    const growthApplied = {};
    if (actor.level % 2 === 0) {
      for (const [stat, value] of Object.entries(def.growth ?? {})) {
        actor.stats[stat] += value;
        growthApplied[stat] = value;
      }
    }
    if (rng && actor.level % 3 === 0) {
      const stat = rng.pick(["str", "dex", "int", "vit", "wis", "cha"]);
      actor.stats[stat] += 1;
      growthApplied[stat] = (growthApplied[stat] ?? 0) + 1;
    }
    events.push({
      type: "level-up",
      actorId: actor.id,
      level: actor.level,
      hpGain,
      mpGain,
      growth: growthApplied,
      perkChoices: actor.level % 2 === 0
        ? availablePerks(actor).map((perk) => perk.id)
        : [],
    });
  }
  return { gained, levelsGained: events.length, events, xp: actor.xp, level: actor.level };
}
export function xpAwardForKill(killer, victim, options = {}) {
  const base = victim.xpValue ?? 10;
  const levelDiff = (victim.level ?? 1) - (killer.level ?? 1);
  const multiplier = Math.max(0.25, Math.min(2.2, 1 + levelDiff * 0.18));
  const partyShare = options.partySize ? 1 / options.partySize : 1;
  return Math.max(1, Math.round(base * multiplier * partyShare));
}
export function scaledMonsterLevel(depth, rng) {
  return Math.max(1, depth + rng.int(0, 2) - (rng.chance(20) ? 1 : 0));
}
