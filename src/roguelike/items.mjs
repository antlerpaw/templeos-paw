import { allocateId, heal, restoreMp } from "./entity.mjs";
import { applyEffect, cleanse } from "./effects.mjs";

export const RARITIES = Object.freeze({
  common: { weight: 58, multiplier: 1, affixes: 0, color: "white" },
  uncommon: { weight: 24, multiplier: 1.35, affixes: 1, color: "green" },
  rare: { weight: 11, multiplier: 1.8, affixes: 2, color: "blue" },
  epic: { weight: 5, multiplier: 2.5, affixes: 3, color: "purple" },
  legendary: { weight: 2, multiplier: 3.6, affixes: 4, color: "orange" },
});
export const ITEM_DEFS = Object.freeze({
  dagger: { name: "dagger", type: "weapon", slot: "weapon", damage: [1, 5], accuracy: 8, crit: 8, weight: 1, value: 18 },
  shortSword: { name: "short sword", type: "weapon", slot: "weapon", damage: [2, 7], accuracy: 4, crit: 4, weight: 2, value: 45 },
  longSword: { name: "long sword", type: "weapon", slot: "weapon", damage: [3, 10], accuracy: 2, crit: 5, weight: 3, value: 110, requiredStr: 11 },
  axe: { name: "battle axe", type: "weapon", slot: "weapon", damage: [4, 12], accuracy: -2, crit: 7, weight: 4, value: 130, requiredStr: 13 },
  mace: { name: "mace", type: "weapon", slot: "weapon", damage: [3, 9], accuracy: 0, crit: 3, weight: 3, value: 80, armorPiercing: 0.25 },
  spear: { name: "spear", type: "weapon", slot: "weapon", damage: [2, 9], accuracy: 5, crit: 4, weight: 3, value: 70 },
  bow: { name: "short bow", type: "weapon", slot: "weapon", damage: [2, 8], accuracy: 6, crit: 6, weight: 2, value: 90, ranged: true, range: 7, twoHanded: true },
  crossbow: { name: "crossbow", type: "weapon", slot: "weapon", damage: [4, 11], accuracy: 3, crit: 5, weight: 4, value: 150, ranged: true, range: 8, twoHanded: true, armorPiercing: 0.3 },
  staff: { name: "oak staff", type: "weapon", slot: "weapon", damage: [1, 6], accuracy: 2, crit: 2, weight: 2, value: 60, bonuses: { int: 1 } },
  wandFire: { name: "wand of embers", type: "wand", slot: "weapon", damage: [2, 7], damageType: "fire", weight: 1, value: 180, charges: 6 },
  shield: { name: "wooden shield", type: "armor", slot: "offhand", armor: 2, weight: 3, value: 55 },
  towerShield: { name: "tower shield", type: "armor", slot: "offhand", armor: 4, weight: 6, value: 160, requiredStr: 13 },
  leatherArmor: { name: "leather armor", type: "armor", slot: "body", armor: 2, weight: 4, value: 70 },
  chainmail: { name: "chainmail", type: "armor", slot: "body", armor: 4, weight: 8, value: 220, requiredStr: 12 },
  plateArmor: { name: "plate armor", type: "armor", slot: "body", armor: 7, weight: 13, value: 520, requiredStr: 15 },
  robe: { name: "acolyte robe", type: "armor", slot: "body", armor: 1, weight: 2, value: 65, bonuses: { int: 1, wis: 1 } },
  helmet: { name: "iron helmet", type: "armor", slot: "head", armor: 2, weight: 2, value: 75 },
  hood: { name: "shadow hood", type: "armor", slot: "head", armor: 1, weight: 1, value: 80, bonuses: { dex: 1 } },
  boots: { name: "travel boots", type: "armor", slot: "feet", armor: 1, weight: 1, value: 40, bonuses: { speed: 5 } },
  gloves: { name: "grip gloves", type: "armor", slot: "hands", armor: 1, weight: 1, value: 45, bonuses: { accuracy: 3 } },
  cloak: { name: "travel cloak", type: "armor", slot: "cloak", armor: 1, weight: 1, value: 50 },
  amuletHealth: { name: "amulet of vigor", type: "jewelry", slot: "amulet", weight: 0.2, value: 200, bonuses: { maxHp: 12, vit: 1 } },
  ringAccuracy: { name: "ring of aim", type: "jewelry", slot: "ring", weight: 0.1, value: 170, bonuses: { accuracy: 8 } },
  ringFire: { name: "ember ring", type: "jewelry", slot: "ring", weight: 0.1, value: 210, resistances: { fire: 0.3 } },
  potionHeal: { name: "healing potion", type: "consumable", weight: 0.5, value: 35, stackable: true, use: "heal", power: 18 },
  potionGreaterHeal: { name: "greater healing potion", type: "consumable", weight: 0.5, value: 90, stackable: true, use: "heal", power: 45 },
  potionMana: { name: "mana potion", type: "consumable", weight: 0.5, value: 40, stackable: true, use: "mana", power: 20 },
  potionHaste: { name: "haste potion", type: "consumable", weight: 0.5, value: 85, stackable: true, use: "effect", effect: "haste", duration: 8 },
  potionStrength: { name: "strength potion", type: "consumable", weight: 0.5, value: 80, stackable: true, use: "effect", effect: "rage", duration: 10 },
  antidote: { name: "antidote", type: "consumable", weight: 0.3, value: 30, stackable: true, use: "cleanse" },
  ration: { name: "sata andagi ration", type: "consumable", weight: 0.6, value: 8, stackable: true, use: "food", power: 6 },
  scrollFireball: { name: "scroll of fireball", type: "scroll", weight: 0.2, value: 140, stackable: true, use: "fireball", power: 16 },
  scrollTeleport: { name: "scroll of teleport", type: "scroll", weight: 0.2, value: 120, stackable: true, use: "teleport" },
  scrollIdentify: { name: "scroll of identify", type: "scroll", weight: 0.2, value: 60, stackable: true, use: "identify" },
  arrow: { name: "arrows", type: "ammo", weight: 0.05, value: 1, stackable: true },
  bolt: { name: "bolts", type: "ammo", weight: 0.05, value: 2, stackable: true },
  gold: { name: "gold coins", type: "currency", weight: 0.01, value: 1, stackable: true },
  gem: { name: "cut gem", type: "misc", weight: 0.2, value: 150, stackable: true },
  key: { name: "iron key", type: "misc", weight: 0.1, value: 25, stackable: true },
  lockpick: { name: "lockpicks", type: "misc", weight: 0.1, value: 20, stackable: true },
  torch: { name: "torch", type: "misc", weight: 1, value: 6, stackable: true, lightRadius: 6 },
});
export const AFFIXES = Object.freeze([
  { id: "sharp", prefix: "sharp", bonuses: { damage: 2 }, appliesTo: ["weapon"] },
  { id: "keen", prefix: "keen", bonuses: { crit: 6 }, appliesTo: ["weapon"] },
  { id: "balanced", prefix: "balanced", bonuses: { accuracy: 6 }, appliesTo: ["weapon"] },
  { id: "flaming", prefix: "flaming", bonuses: { damage: 2 }, appliesTo: ["weapon"], onHitEffect: "burn", onHitChance: 0.25 },
  { id: "venomous", prefix: "venomous", bonuses: { damage: 1 }, appliesTo: ["weapon"], onHitEffect: "poison", onHitChance: 0.3 },
  { id: "sturdy", prefix: "sturdy", bonuses: { armor: 1 }, appliesTo: ["armor", "jewelry"] },
  { id: "swift", suffix: "of swiftness", bonuses: { speed: 12, dex: 1 }, appliesTo: ["armor", "jewelry", "weapon"] },
  { id: "wise", suffix: "of wisdom", bonuses: { wis: 2, int: 1 }, appliesTo: ["armor", "jewelry"] },
  { id: "mighty", suffix: "of might", bonuses: { str: 2 }, appliesTo: ["armor", "jewelry", "weapon"] },
  { id: "vital", suffix: "of vitality", bonuses: { vit: 2, maxHp: 8 }, appliesTo: ["armor", "jewelry"] },
  { id: "warding", suffix: "of warding", bonuses: { armor: 2 }, appliesTo: ["armor", "jewelry"] },
  { id: "lucky", suffix: "of luck", bonuses: { crit: 4, accuracy: 4 }, appliesTo: ["jewelry", "weapon", "armor"] },
]);
export function rollRarity(rng, luck = 0, depth = 1) {
  const entries = Object.entries(RARITIES).map(([name, def]) => {
    let weight = def.weight;
    if (name !== "common") weight *= 1 + luck * 0.03 + Math.max(0, depth - 1) * 0.08;
    if (name === "common") weight *= Math.max(0.45, 1 - luck * 0.015);
    return [name, weight];
  });
  return rng.weighted(entries);
}
export function createItem(defId, options = {}) {
  const def = ITEM_DEFS[defId];
  if (!def) throw new RangeError(`unknown item: ${defId}`);
  return {
    id: options.id ?? allocateId("item"),
    defId,
    name: def.name,
    type: def.type,
    slot: def.slot ?? null,
    qty: options.qty ?? 1,
    rarity: options.rarity ?? "common",
    enchant: options.enchant ?? 0,
    affixes: options.affixes ?? [],
    damage: def.damage ? [...def.damage] : null,
    damageType: def.damageType ?? "physical",
    armor: def.armor ?? 0,
    accuracy: def.accuracy ?? 0,
    crit: def.crit ?? 0,
    weight: def.weight ?? 1,
    value: def.value ?? 0,
    stackable: def.stackable ?? false,
    bonuses: { ...(def.bonuses ?? {}) },
    resistances: { ...(def.resistances ?? {}) },
    requiredStr: def.requiredStr ?? null,
    requiredLevel: def.requiredLevel ?? null,
    twoHanded: def.twoHanded ?? false,
    ranged: def.ranged ?? false,
    range: def.range ?? null,
    armorPiercing: def.armorPiercing ?? 0,
    charges: options.charges ?? def.charges ?? null,
    use: def.use ?? null,
    power: def.power ?? null,
    effect: def.effect ?? null,
    duration: def.duration ?? null,
    identified: options.identified ?? true,
    cursed: options.cursed ?? false,
    equipped: false,
    x: options.x ?? null,
    y: options.y ?? null,
  };
}
export function generateItem(rng, options = {}) {
  const depth = options.depth ?? 1;
  const pool = options.pool ?? Object.keys(ITEM_DEFS).filter((id) => ITEM_DEFS[id].type !== "currency");
  const defId = options.defId ?? rng.pick(pool);
  const def = ITEM_DEFS[defId];
  const rarity = options.rarity ?? (def.type === "consumable" ? "common" : rollRarity(rng, options.luck ?? 0, depth));
  const item = createItem(defId, { rarity, qty: options.qty ?? 1 });
  const rarityDef = RARITIES[rarity];
  item.value = Math.round(item.value * rarityDef.multiplier * (1 + depth * 0.04));
  if (item.damage && rarity !== "common") {
    const bonus = Math.floor((rarityDef.multiplier - 1) * 4) + Math.floor(depth / 3);
    item.damage = [item.damage[0] + Math.floor(bonus / 2), item.damage[1] + bonus];
    item.enchant = rng.int(0, Math.min(3, Math.floor(depth / 2) + (rarity === "legendary" ? 2 : 0)));
  }
  if (item.armor && rarity !== "common") {
    item.armor += Math.floor((rarityDef.multiplier - 1) * 3);
  }
  const applicable = AFFIXES.filter((affix) => affix.appliesTo.includes(def.type));
  const chosen = rng.sample(applicable, Math.min(rarityDef.affixes, applicable.length));
  item.affixes = chosen.map((affix) => ({
    id: affix.id,
    prefix: affix.prefix ?? null,
    suffix: affix.suffix ?? null,
    bonuses: { ...affix.bonuses },
  }));
  const prefix = chosen.find((affix) => affix.prefix)?.prefix;
  const suffix = chosen.find((affix) => affix.suffix)?.suffix;
  if (prefix) item.name = `${prefix} ${item.name}`;
  if (suffix) item.name = `${item.name} ${suffix}`;
  const onHit = chosen.find((affix) => affix.onHitEffect);
  if (onHit) {
    item.onHitEffect = onHit.onHitEffect;
    item.onHitChance = onHit.onHitChance;
    item.onHitDuration = 3;
  }
  if (rng.chance(options.curseChance ?? 3) && def.slot) {
    item.cursed = true;
    item.bonuses = { ...item.bonuses, accuracy: (item.bonuses.accuracy ?? 0) - 5 };
  }
  if (rarity === "legendary" || rarity === "epic") item.identified = rng.chance(45);
  return item;
}
export const LOOT_TABLES = Object.freeze({
  beast: [
    { defId: "ration", weight: 18, qty: [1, 2] },
    { defId: "gold", weight: 30, qty: [2, 14] },
    { defId: "potionHeal", weight: 7 },
    { nothing: true, weight: 45 },
  ],
  humanoid: [
    { defId: "gold", weight: 34, qty: [5, 40] },
    { defId: "potionHeal", weight: 12 },
    { defId: "dagger", weight: 8 },
    { defId: "leatherArmor", weight: 6 },
    { defId: "arrow", weight: 10, qty: [4, 16] },
    { defId: "ration", weight: 12, qty: [1, 2] },
    { nothing: true, weight: 18 },
  ],
  undead: [
    { defId: "gold", weight: 22, qty: [4, 30] },
    { defId: "gem", weight: 7 },
    { defId: "scrollIdentify", weight: 8 },
    { defId: "amuletHealth", weight: 3 },
    { nothing: true, weight: 60 },
  ],
  chest: [
    { defId: "gold", weight: 30, qty: [25, 120] },
    { defId: "potionGreaterHeal", weight: 12 },
    { defId: "gem", weight: 14 },
    { defId: "longSword", weight: 8 },
    { defId: "chainmail", weight: 7 },
    { defId: "ringAccuracy", weight: 6 },
    { defId: "scrollFireball", weight: 8 },
    { defId: "key", weight: 6 },
    { defId: "wandFire", weight: 5 },
    { defId: "amuletHealth", weight: 4 },
  ],
  boss: [
    { defId: "gold", weight: 20, qty: [120, 350] },
    { defId: "plateArmor", weight: 10 },
    { defId: "longSword", weight: 14 },
    { defId: "amuletHealth", weight: 12 },
    { defId: "ringFire", weight: 12 },
    { defId: "gem", weight: 16, qty: [1, 3] },
    { defId: "potionGreaterHeal", weight: 16, qty: [1, 2] },
  ],
});
export function lootTableForMonster(monster) {
  if (monster.level >= 6 || monster.xpValue >= 250) return "boss";
  if (monster.undead) return "undead";
  if (monster.faction === "beast" || monster.faction === "ooze") return "beast";
  return "humanoid";
}
export function rollLoot(rng, tableName, options = {}) {
  const table = LOOT_TABLES[tableName];
  if (!table) throw new RangeError(`unknown loot table: ${tableName}`);
  const rolls = options.rolls ?? 1;
  const depth = options.depth ?? 1;
  const items = [];
  for (let i = 0; i < rolls; i++) {
    const entry = rng.weighted(table.map((row) => [row, row.weight]));
    if (!entry || entry.nothing) continue;
    const qty = entry.qty ? rng.int(entry.qty[0], entry.qty[1]) : 1;
    const scaledQty = entry.defId === "gold"
      ? Math.round(qty * (1 + depth * 0.18))
      : qty;
    const item = generateItem(rng, {
      defId: entry.defId,
      depth,
      luck: options.luck ?? 0,
      qty: scaledQty,
      rarity: tableName === "boss" && ITEM_DEFS[entry.defId].slot
        ? rng.weighted([["rare", 45], ["epic", 38], ["legendary", 17]])
        : undefined,
    });
    items.push(item);
  }
  return items;
}
export function useConsumable(actor, item, context = {}) {
  if (!item.use) return { ok: false, reason: "not-usable", log: `${item.name} cannot be used` };
  if (item.use === "heal") {
    const healed = heal(actor, item.power ?? 10);
    return { ok: true, healed, log: `${actor.name} drinks ${item.name}, healing ${healed}` };
  }
  if (item.use === "mana") {
    const restored = restoreMp(actor, item.power ?? 10);
    return { ok: true, restored, log: `${actor.name} restores ${restored} mana` };
  }
  if (item.use === "food") {
    const healed = heal(actor, item.power ?? 4);
    return { ok: true, healed, log: `${actor.name} eats ${item.name} (sweet and warm), healing ${healed}` };
  }
  if (item.use === "effect") {
    const result = applyEffect(actor, item.effect, { duration: item.duration ?? 6 });
    return { ok: result.applied, log: `${actor.name} gains ${item.effect}` };
  }
  if (item.use === "cleanse") {
    const removed = cleanse(actor, ["dot", "debuff"]);
    return { ok: true, removed, log: `${actor.name} cleanses ${removed.join(", ") || "nothing"}` };
  }
  if (item.use === "identify") {
    const target = context.inventory?.items.find((entry) => !entry.identified);
    if (target) target.identified = true;
    return { ok: true, identified: target?.name ?? null, log: target ? `identified ${target.name}` : "nothing to identify" };
  }
  if (item.use === "teleport") {
    return { ok: true, teleport: true, log: `${actor.name} blinks away` };
  }
  if (item.use === "fireball") {
    return { ok: true, fireball: true, power: item.power ?? 14, log: `${actor.name} unleashes a fireball` };
  }
  return { ok: false, reason: "unknown-use", log: "nothing happens" };
}
export function shopPrice(item, options = {}) {
  const charismaDiscount = Math.max(0, (options.cha ?? 10) - 10) * 0.02;
  const markup = options.selling ? 0.45 : 1.25;
  return Math.max(1, Math.round(item.value * (item.qty ?? 1) * markup * (1 - charismaDiscount)));
}
