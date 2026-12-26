export const EQUIPMENT_SLOTS = Object.freeze([
  "weapon", "offhand", "head", "body", "hands", "feet", "amulet", "ring1", "ring2", "cloak",
]);
export function isStackable(item) {
  return item.stackable === true || item.type === "consumable" || item.type === "ammo" || item.type === "currency";
}
export function itemWeight(item) {
  return (item.weight ?? 1) * (item.qty ?? 1);
}
export function itemValue(item) {
  return (item.value ?? 0) * (item.qty ?? 1);
}
export class Inventory {
  constructor(options = {}) {
    this.items = [];
    this.capacity = options.capacity ?? 26;
    this.maxWeight = options.maxWeight ?? 120;
  }
  get size() {
    return this.items.length;
  }
  totalWeight() {
    return this.items.reduce((sum, item) => sum + itemWeight(item), 0);
  }
  totalValue() {
    return this.items.reduce((sum, item) => sum + itemValue(item), 0);
  }
  isFull() {
    return this.items.length >= this.capacity;
  }
  canAdd(item) {
    if (isStackable(item) && this.findStack(item)) return true;
    if (this.isFull()) return false;
    return this.totalWeight() + itemWeight(item) <= this.maxWeight;
  }
  findStack(item) {
    if (!isStackable(item)) return null;
    return this.items.find(
      (entry) => entry.defId === item.defId && entry.rarity === item.rarity && !entry.equipped,
    ) ?? null;
  }
  add(item) {
    const stack = this.findStack(item);
    if (stack) {
      stack.qty = (stack.qty ?? 1) + (item.qty ?? 1);
      return { added: true, stacked: true, item: stack };
    }
    if (this.isFull()) return { added: false, reason: "full" };
    if (this.totalWeight() + itemWeight(item) > this.maxWeight) {
      return { added: false, reason: "too-heavy" };
    }
    this.items.push(item);
    return { added: true, stacked: false, item };
  }
  addMany(items) {
    const results = [];
    for (const item of items) results.push(this.add(item));
    return results;
  }
  getById(itemId) {
    return this.items.find((item) => item.id === itemId) ?? null;
  }
  findByDef(defId) {
    return this.items.filter((item) => item.defId === defId);
  }
  countOf(defId) {
    return this.findByDef(defId).reduce((sum, item) => sum + (item.qty ?? 1), 0);
  }
  remove(itemId, qty = null) {
    const index = this.items.findIndex((item) => item.id === itemId);
    if (index < 0) return null;
    const item = this.items[index];
    if (qty !== null && (item.qty ?? 1) > qty) {
      item.qty -= qty;
      return { ...item, qty, id: `${item.id}-split` };
    }
    this.items.splice(index, 1);
    return item;
  }
  removeByDef(defId, qty = 1) {
    let remaining = qty;
    const removed = [];
    for (const item of [...this.items]) {
      if (remaining <= 0) break;
      if (item.defId !== defId) continue;
      const take = Math.min(remaining, item.qty ?? 1);
      const piece = this.remove(item.id, take);
      if (piece) removed.push(piece);
      remaining -= take;
    }
    return { removed, missing: remaining };
  }
  consume(itemId) {
    const item = this.getById(itemId);
    if (!item) return null;
    if ((item.qty ?? 1) > 1) {
      item.qty--;
      return { ...item, qty: 1 };
    }
    return this.remove(itemId);
  }
  byType(type) {
    return this.items.filter((item) => item.type === type);
  }
  consumables() {
    return this.byType("consumable");
  }
  weapons() {
    return this.items.filter((item) => item.slot === "weapon");
  }
  sortBy(mode = "type") {
    const rank = { weapon: 0, armor: 1, consumable: 2, scroll: 3, wand: 4, ammo: 5, misc: 6 };
    if (mode === "value") this.items.sort((a, b) => itemValue(b) - itemValue(a));
    else if (mode === "weight") this.items.sort((a, b) => itemWeight(b) - itemWeight(a));
    else if (mode === "name") this.items.sort((a, b) => a.name.localeCompare(b.name));
    else {
      this.items.sort(
        (a, b) => (rank[a.type] ?? 9) - (rank[b.type] ?? 9) || a.name.localeCompare(b.name),
      );
    }
    return this.items;
  }
  encumbrance(strength = 10) {
    const ratio = this.totalWeight() / Math.max(1, this.maxWeight);
    const strengthBonus = Math.max(0, strength - 10) * 0.02;
    const adjusted = ratio - strengthBonus;
    if (adjusted < 0.5) return { level: "unburdened", speedPenalty: 0, ratio };
    if (adjusted < 0.75) return { level: "burdened", speedPenalty: 10, ratio };
    if (adjusted < 0.95) return { level: "strained", speedPenalty: 25, ratio };
    return { level: "overloaded", speedPenalty: 50, ratio };
  }
  toJSON() {
    return {
      capacity: this.capacity,
      maxWeight: this.maxWeight,
      items: JSON.parse(JSON.stringify(this.items)),
    };
  }
  static fromJSON(data) {
    const inventory = new Inventory({
      capacity: data.capacity,
      maxWeight: data.maxWeight,
    });
    inventory.items = data.items ?? [];
    return inventory;
  }
}
export function emptyEquipment() {
  const equipment = {};
  for (const slot of EQUIPMENT_SLOTS) equipment[slot] = null;
  return equipment;
}
export function slotForItem(item, actor) {
  if (!item.slot) return null;
  if (item.slot === "ring") {
    if (!actor.equipment.ring1) return "ring1";
    if (!actor.equipment.ring2) return "ring2";
    return "ring1";
  }
  return item.slot;
}
export function canEquip(actor, item) {
  if (!item.slot) return { ok: false, reason: "not-equippable" };
  if (item.requiredLevel && actor.level < item.requiredLevel) {
    return { ok: false, reason: "level-too-low" };
  }
  if (item.requiredStr && actor.stats.str < item.requiredStr) {
    return { ok: false, reason: "too-weak" };
  }
  if (item.cursed && item.equipped) return { ok: false, reason: "cursed" };
  return { ok: true };
}
export function equipItem(actor, inventory, itemId) {
  const item = inventory.getById(itemId);
  if (!item) return { ok: false, reason: "not-found" };
  const check = canEquip(actor, item);
  if (!check.ok) return check;
  const slot = slotForItem(item, actor);
  if (!slot) return { ok: false, reason: "no-slot" };
  const previous = actor.equipment[slot] ?? null;
  if (previous && previous.cursed) return { ok: false, reason: "cursed-equipped" };
  if (item.twoHanded && actor.equipment.offhand) {
    const offhand = actor.equipment.offhand;
    offhand.equipped = false;
    inventory.add(offhand);
    actor.equipment.offhand = null;
  }
  if (slot === "offhand" && actor.equipment.weapon?.twoHanded) {
    return { ok: false, reason: "two-handed-weapon" };
  }
  inventory.remove(itemId);
  if (previous) {
    previous.equipped = false;
    inventory.add(previous);
  }
  item.equipped = true;
  actor.equipment[slot] = item;
  return { ok: true, slot, item, previous };
}
export function unequipItem(actor, inventory, slot) {
  const item = actor.equipment[slot];
  if (!item) return { ok: false, reason: "empty-slot" };
  if (item.cursed) return { ok: false, reason: "cursed" };
  if (inventory.isFull()) return { ok: false, reason: "inventory-full" };
  actor.equipment[slot] = null;
  item.equipped = false;
  inventory.add(item);
  return { ok: true, slot, item };
}
export function equippedItems(actor) {
  return EQUIPMENT_SLOTS.map((slot) => actor.equipment[slot]).filter(Boolean);
}
export function equipmentBonuses(actor) {
  const bonuses = {
    armor: 0, damage: 0, accuracy: 0, crit: 0, speed: 0, sight: 0,
    str: 0, dex: 0, int: 0, vit: 0, wis: 0, cha: 0,
    maxHp: 0, maxMp: 0, resistances: {},
  };
  for (const item of equippedItems(actor)) {
    const source = item.bonuses ?? {};
    for (const keyName of Object.keys(bonuses)) {
      if (keyName === "resistances") continue;
      bonuses[keyName] += source[keyName] ?? 0;
    }
    bonuses.armor += item.armor ?? 0;
    if (item.resistances) {
      for (const [type, value] of Object.entries(item.resistances)) {
        bonuses.resistances[type] = (bonuses.resistances[type] ?? 0) + value;
      }
    }
    for (const affix of item.affixes ?? []) {
      for (const [stat, value] of Object.entries(affix.bonuses ?? {})) {
        if (stat in bonuses && typeof bonuses[stat] === "number") bonuses[stat] += value;
      }
    }
  }
  return bonuses;
}
export function equippedWeapon(actor) {
  return actor.equipment?.weapon ?? null;
}
export function totalArmor(actor) {
  return (actor.baseArmor ?? 0) + equipmentBonuses(actor).armor;
}
export function describeItem(item) {
  const qty = (item.qty ?? 1) > 1 ? ` x${item.qty}` : "";
  const rarity = item.rarity && item.rarity !== "common" ? `${item.rarity} ` : "";
  const plus = item.enchant ? ` +${item.enchant}` : "";
  return `${rarity}${item.name}${plus}${qty}`;
}
