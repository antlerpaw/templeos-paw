import { clamp } from "./rng.mjs";

export const ITEMS = Object.freeze({
  copper_ore: { id: "copper_ore", name: "Copper Ore", rarity: "common", stackSize: 99, vendorPrice: 3, kind: "material" },
  iron_ore: { id: "iron_ore", name: "Iron Ore", rarity: "common", stackSize: 99, vendorPrice: 7, kind: "material" },
  mithril_ore: { id: "mithril_ore", name: "Mithril Ore", rarity: "rare", stackSize: 50, vendorPrice: 42, kind: "material" },
  gold_ore: { id: "gold_ore", name: "Gold Ore", rarity: "uncommon", stackSize: 50, vendorPrice: 25, kind: "material" },
  oak_log: { id: "oak_log", name: "Oak Log", rarity: "common", stackSize: 99, vendorPrice: 2, kind: "material" },
  herb: { id: "herb", name: "Sun Herb", rarity: "common", stackSize: 99, vendorPrice: 4, kind: "material" },
  mushroom: { id: "mushroom", name: "Cave Mushroom", rarity: "common", stackSize: 99, vendorPrice: 3, kind: "material" },
  crystal: { id: "crystal", name: "Mana Crystal", rarity: "rare", stackSize: 20, vendorPrice: 60, kind: "material" },
  obsidian: { id: "obsidian", name: "Obsidian Shard", rarity: "uncommon", stackSize: 50, vendorPrice: 18, kind: "material" },
  wheat: { id: "wheat", name: "Wheat", rarity: "common", stackSize: 99, vendorPrice: 1, kind: "material" },
  health_potion: { id: "health_potion", name: "Health Potion", rarity: "common", stackSize: 20, vendorPrice: 18, kind: "consumable", heal: 90 },
  mana_potion: { id: "mana_potion", name: "Mana Potion", rarity: "common", stackSize: 20, vendorPrice: 16, kind: "consumable", mana: 70 },
  bread: { id: "bread", name: "Sata Andagi Bread", rarity: "common", stackSize: 20, vendorPrice: 5, kind: "consumable", heal: 25 },
  copper_sword: { id: "copper_sword", name: "Copper Sword", rarity: "common", stackSize: 1, vendorPrice: 45, kind: "weapon", attackPower: 8 },
  iron_sword: { id: "iron_sword", name: "Iron Sword", rarity: "uncommon", stackSize: 1, vendorPrice: 130, kind: "weapon", attackPower: 18 },
  mithril_blade: { id: "mithril_blade", name: "Mithril Blade", rarity: "rare", stackSize: 1, vendorPrice: 620, kind: "weapon", attackPower: 38, critChance: 0.03 },
  oak_staff: { id: "oak_staff", name: "Oak Staff", rarity: "common", stackSize: 1, vendorPrice: 50, kind: "weapon", spellPower: 10 },
  crystal_staff: { id: "crystal_staff", name: "Crystal Staff", rarity: "rare", stackSize: 1, vendorPrice: 700, kind: "weapon", spellPower: 42 },
  leather_armor: { id: "leather_armor", name: "Leather Armor", rarity: "common", stackSize: 1, vendorPrice: 60, kind: "armor", armor: 24 },
  iron_armor: { id: "iron_armor", name: "Iron Armor", rarity: "uncommon", stackSize: 1, vendorPrice: 210, kind: "armor", armor: 55 },
  mithril_armor: { id: "mithril_armor", name: "Mithril Armor", rarity: "epic", stackSize: 1, vendorPrice: 1100, kind: "armor", armor: 105 },
  wolf_pelt: { id: "wolf_pelt", name: "Wolf Pelt", rarity: "common", stackSize: 50, vendorPrice: 6, kind: "material" },
  boar_tusk: { id: "boar_tusk", name: "Boar Tusk", rarity: "common", stackSize: 50, vendorPrice: 5, kind: "material" },
  goblin_ear: { id: "goblin_ear", name: "Goblin Ear", rarity: "common", stackSize: 99, vendorPrice: 2, kind: "quest" },
  dragon_scale: { id: "dragon_scale", name: "Dragon Scale", rarity: "legendary", stackSize: 10, vendorPrice: 2500, kind: "material" },
  pearl: { id: "pearl", name: "Pearl", rarity: "uncommon", stackSize: 20, vendorPrice: 35, kind: "material" },
  sulfur: { id: "sulfur", name: "Sulfur", rarity: "uncommon", stackSize: 50, vendorPrice: 14, kind: "material" },
});
export function getItem(itemId) {
  const item = ITEMS[itemId];
  if (!item) {
    throw new RangeError(`unknown item ${itemId}`);
  }
  return item;
}
export class Wallet {
  constructor(gold = 0, silver = 0, copper = 0) {
    this.copperTotal = Wallet.toCopper(gold, silver, copper);
  }
  static toCopper(gold, silver, copper) {
    return Math.floor(gold) * 10000 + Math.floor(silver) * 100 + Math.floor(copper);
  }
  static fromCopper(total) {
    const sign = total < 0 ? -1 : 1;
    let remaining = Math.abs(Math.floor(total));
    const gold = Math.floor(remaining / 10000);
    remaining -= gold * 10000;
    const silver = Math.floor(remaining / 100);
    const copper = remaining - silver * 100;
    return { gold: sign * gold, silver, copper, totalCopper: total };
  }
  balance() {
    return Wallet.fromCopper(this.copperTotal);
  }
  canAfford(copperAmount) {
    return this.copperTotal >= copperAmount;
  }
  add(copperAmount) {
    if (!Number.isFinite(copperAmount)) {
      throw new TypeError("amount must be finite");
    }
    this.copperTotal += Math.floor(copperAmount);
    return this.balance();
  }
  spend(copperAmount) {
    const amount = Math.floor(copperAmount);
    if (amount < 0) {
      return { ok: false, reason: "negative_amount" };
    }
    if (!this.canAfford(amount)) {
      return { ok: false, reason: "insufficient_funds", have: this.copperTotal, needed: amount };
    }
    this.copperTotal -= amount;
    return { ok: true, balance: this.balance() };
  }
  transferTo(otherWallet, copperAmount) {
    const spent = this.spend(copperAmount);
    if (!spent.ok) {
      return spent;
    }
    otherWallet.add(copperAmount);
    return { ok: true, from: this.balance(), to: otherWallet.balance() };
  }
  format() {
    const parts = this.balance();
    return `${parts.gold}g ${parts.silver}s ${parts.copper}c`;
  }
  serialize() {
    return { copperTotal: this.copperTotal };
  }
  static deserialize(data) {
    const wallet = new Wallet();
    wallet.copperTotal = data.copperTotal | 0;
    return wallet;
  }
}
export class Inventory {
  constructor(capacity = 40) {
    this.capacity = capacity;
    this.slots = new Array(capacity).fill(null);
    this.equipment = { weapon: null, armor: null };
  }
  usedSlots() {
    return this.slots.filter((slot) => slot !== null).length;
  }
  freeSlots() {
    return this.capacity - this.usedSlots();
  }
  countOf(itemId) {
    let total = 0;
    for (const slot of this.slots) {
      if (slot && slot.itemId === itemId) {
        total += slot.count;
      }
    }
    return total;
  }
  has(itemId, count = 1) {
    return this.countOf(itemId) >= count;
  }
  canFit(itemId, count) {
    const item = getItem(itemId);
    let remaining = count;
    for (const slot of this.slots) {
      if (slot && slot.itemId === itemId && slot.count < item.stackSize) {
        remaining -= item.stackSize - slot.count;
        if (remaining <= 0) {
          return true;
        }
      }
    }
    const stacksNeeded = Math.ceil(remaining / item.stackSize);
    return stacksNeeded <= this.freeSlots();
  }
  add(itemId, count = 1) {
    const item = getItem(itemId);
    if (!Number.isInteger(count) || count <= 0) {
      return { ok: false, reason: "invalid_count" };
    }
    if (!this.canFit(itemId, count)) {
      return { ok: false, reason: "inventory_full", freeSlots: this.freeSlots() };
    }
    let remaining = count;
    for (let i = 0; i < this.capacity && remaining > 0; i++) {
      const slot = this.slots[i];
      if (slot && slot.itemId === itemId && slot.count < item.stackSize) {
        const moved = Math.min(item.stackSize - slot.count, remaining);
        slot.count += moved;
        remaining -= moved;
      }
    }
    for (let i = 0; i < this.capacity && remaining > 0; i++) {
      if (this.slots[i] === null) {
        const moved = Math.min(item.stackSize, remaining);
        this.slots[i] = { itemId, count: moved };
        remaining -= moved;
      }
    }
    return { ok: true, added: count, total: this.countOf(itemId) };
  }
  remove(itemId, count = 1) {
    getItem(itemId);
    if (!this.has(itemId, count)) {
      return { ok: false, reason: "not_enough", have: this.countOf(itemId), needed: count };
    }
    let remaining = count;
    for (let i = this.capacity - 1; i >= 0 && remaining > 0; i--) {
      const slot = this.slots[i];
      if (slot && slot.itemId === itemId) {
        const taken = Math.min(slot.count, remaining);
        slot.count -= taken;
        remaining -= taken;
        if (slot.count === 0) {
          this.slots[i] = null;
        }
      }
    }
    return { ok: true, removed: count, total: this.countOf(itemId) };
  }
  moveSlot(fromIndex, toIndex) {
    if (fromIndex < 0 || fromIndex >= this.capacity || toIndex < 0 || toIndex >= this.capacity) {
      return { ok: false, reason: "out_of_bounds" };
    }
    const from = this.slots[fromIndex];
    const to = this.slots[toIndex];
    if (!from) {
      return { ok: false, reason: "empty_source" };
    }
    if (to && to.itemId === from.itemId) {
      const item = getItem(from.itemId);
      const moved = Math.min(item.stackSize - to.count, from.count);
      to.count += moved;
      from.count -= moved;
      if (from.count === 0) {
        this.slots[fromIndex] = null;
      }
      return { ok: true, merged: moved };
    }
    this.slots[toIndex] = from;
    this.slots[fromIndex] = to;
    return { ok: true, swapped: true };
  }
  splitStack(slotIndex, amount) {
    const slot = this.slots[slotIndex];
    if (!slot || amount <= 0 || amount >= slot.count) {
      return { ok: false, reason: "invalid_split" };
    }
    const freeIndex = this.slots.findIndex((s) => s === null);
    if (freeIndex === -1) {
      return { ok: false, reason: "inventory_full" };
    }
    slot.count -= amount;
    this.slots[freeIndex] = { itemId: slot.itemId, count: amount };
    return { ok: true, newSlot: freeIndex };
  }
  equip(slotIndex) {
    const slot = this.slots[slotIndex];
    if (!slot) {
      return { ok: false, reason: "empty_slot" };
    }
    const item = getItem(slot.itemId);
    if (item.kind !== "weapon" && item.kind !== "armor") {
      return { ok: false, reason: "not_equippable" };
    }
    const previous = this.equipment[item.kind];
    this.equipment[item.kind] = slot.itemId;
    this.slots[slotIndex] = previous ? { itemId: previous, count: 1 } : null;
    return { ok: true, equipped: item.id, previous, bonuses: this.equipmentBonuses() };
  }
  unequip(kind) {
    const equipped = this.equipment[kind];
    if (!equipped) {
      return { ok: false, reason: "nothing_equipped" };
    }
    const added = this.add(equipped, 1);
    if (!added.ok) {
      return added;
    }
    this.equipment[kind] = null;
    return { ok: true, unequipped: equipped };
  }
  equipmentBonuses() {
    const bonuses = { attackPower: 0, spellPower: 0, armor: 0, critChance: 0 };
    for (const itemId of Object.values(this.equipment)) {
      if (!itemId) {
        continue;
      }
      const item = getItem(itemId);
      bonuses.attackPower += item.attackPower || 0;
      bonuses.spellPower += item.spellPower || 0;
      bonuses.armor += item.armor || 0;
      bonuses.critChance += item.critChance || 0;
    }
    return bonuses;
  }
  useConsumable(itemId, health, mana) {
    const item = getItem(itemId);
    if (item.kind !== "consumable") {
      return { ok: false, reason: "not_consumable" };
    }
    if (!this.has(itemId, 1)) {
      return { ok: false, reason: "not_in_inventory" };
    }
    this.remove(itemId, 1);
    let healed = 0;
    let manaRestored = 0;
    if (item.heal && health && !health.dead) {
      const before = health.current;
      health.current = Math.min(health.max, health.current + item.heal);
      healed = health.current - before;
    }
    if (item.mana && mana) {
      const before = mana.current;
      mana.current = Math.min(mana.max, mana.current + item.mana);
      manaRestored = mana.current - before;
    }
    return { ok: true, healed, manaRestored };
  }
  totalVendorValue() {
    let total = 0;
    for (const slot of this.slots) {
      if (slot) {
        total += getItem(slot.itemId).vendorPrice * slot.count;
      }
    }
    return total;
  }
  listItems() {
    const totals = new Map();
    for (const slot of this.slots) {
      if (slot) {
        totals.set(slot.itemId, (totals.get(slot.itemId) || 0) + slot.count);
      }
    }
    return [...totals.entries()].map(([itemId, count]) => ({ itemId, count, name: getItem(itemId).name }));
  }
  serialize() {
    return {
      capacity: this.capacity,
      slots: this.slots.map((slot) => (slot ? { ...slot } : null)),
      equipment: { ...this.equipment },
    };
  }
  static deserialize(data) {
    const inventory = new Inventory(data.capacity);
    inventory.slots = data.slots.map((slot) => (slot ? { ...slot } : null));
    inventory.equipment = { ...data.equipment };
    return inventory;
  }
}
export class Shop {
  constructor(name, stock = {}, options = {}) {
    this.name = name;
    this.stock = new Map();
    for (const [itemId, entry] of Object.entries(stock)) {
      getItem(itemId);
      this.stock.set(itemId, {
        quantity: entry.quantity ?? Infinity,
        priceMultiplier: entry.priceMultiplier ?? 1,
      });
    }
    this.buybackRate = options.buybackRate ?? 0.35;
    this.reputationDiscounts = options.reputationDiscounts ?? { neutral: 0, friendly: 0.05, honored: 0.1, exalted: 0.2 };
    this.salesLog = [];
    this.tillCopper = options.tillCopper ?? 100000;
  }
  priceFor(itemId, reputation = "neutral") {
    const item = getItem(itemId);
    const entry = this.stock.get(itemId);
    const multiplier = entry ? entry.priceMultiplier : 1.4;
    const discount = this.reputationDiscounts[reputation] ?? 0;
    return Math.max(1, Math.round(item.vendorPrice * 2.2 * multiplier * (1 - discount)));
  }
  sellPriceFor(itemId) {
    return Math.max(1, Math.floor(getItem(itemId).vendorPrice * this.buybackRate * 2));
  }
  buy(wallet, inventory, itemId, count = 1, reputation = "neutral") {
    const entry = this.stock.get(itemId);
    if (!entry) {
      return { ok: false, reason: "not_sold_here" };
    }
    if (entry.quantity < count) {
      return { ok: false, reason: "out_of_stock", available: entry.quantity };
    }
    const totalPrice = this.priceFor(itemId, reputation) * count;
    if (!wallet.canAfford(totalPrice)) {
      return { ok: false, reason: "insufficient_funds", needed: totalPrice, have: wallet.copperTotal };
    }
    if (!inventory.canFit(itemId, count)) {
      return { ok: false, reason: "inventory_full" };
    }
    wallet.spend(totalPrice);
    this.tillCopper += totalPrice;
    if (Number.isFinite(entry.quantity)) {
      entry.quantity -= count;
    }
    inventory.add(itemId, count);
    this.salesLog.push({ type: "buy", itemId, count, totalPrice });
    return { ok: true, totalPrice, balance: wallet.balance() };
  }
  sell(wallet, inventory, itemId, count = 1) {
    if (!inventory.has(itemId, count)) {
      return { ok: false, reason: "not_in_inventory" };
    }
    const totalPrice = this.sellPriceFor(itemId) * count;
    if (this.tillCopper < totalPrice) {
      return { ok: false, reason: "shop_out_of_money" };
    }
    inventory.remove(itemId, count);
    wallet.add(totalPrice);
    this.tillCopper -= totalPrice;
    const entry = this.stock.get(itemId);
    if (entry && Number.isFinite(entry.quantity)) {
      entry.quantity += count;
    }
    this.salesLog.push({ type: "sell", itemId, count, totalPrice });
    return { ok: true, totalPrice, balance: wallet.balance() };
  }
  restock(itemId, quantity) {
    const entry = this.stock.get(itemId);
    if (!entry) {
      this.stock.set(itemId, { quantity, priceMultiplier: 1 });
      return quantity;
    }
    if (Number.isFinite(entry.quantity)) {
      entry.quantity += quantity;
    }
    return entry.quantity;
  }
  catalog(reputation = "neutral") {
    const out = [];
    for (const [itemId, entry] of this.stock) {
      out.push({
        itemId,
        name: getItem(itemId).name,
        quantity: entry.quantity,
        price: this.priceFor(itemId, reputation),
        sellPrice: this.sellPriceFor(itemId),
      });
    }
    out.sort((a, b) => a.price - b.price);
    return out;
  }
}
export class AuctionHouse {
  constructor(options = {}) {
    this.listings = new Map();
    this.nextListingId = 1;
    this.cutRate = options.cutRate ?? 0.05;
    this.depositRate = options.depositRate ?? 0.02;
    this.defaultDurationTicks = options.defaultDurationTicks ?? 24 * 60 * 20;
    this.mailbox = new Map();
    this.history = [];
  }
  deliverMail(playerId, mail) {
    if (!this.mailbox.has(playerId)) {
      this.mailbox.set(playerId, []);
    }
    this.mailbox.get(playerId).push(mail);
  }
  collectMail(playerId) {
    const mail = this.mailbox.get(playerId) || [];
    this.mailbox.delete(playerId);
    return mail;
  }
  createListing(sellerId, wallet, inventory, itemId, count, buyoutCopper, tick, durationTicks) {
    if (!inventory.has(itemId, count)) {
      return { ok: false, reason: "not_in_inventory" };
    }
    if (buyoutCopper <= 0) {
      return { ok: false, reason: "invalid_price" };
    }
    const deposit = Math.max(1, Math.floor(buyoutCopper * this.depositRate));
    if (!wallet.canAfford(deposit)) {
      return { ok: false, reason: "cannot_afford_deposit", deposit };
    }
    wallet.spend(deposit);
    inventory.remove(itemId, count);
    const id = this.nextListingId++;
    const listing = {
      id,
      sellerId,
      itemId,
      count,
      buyoutCopper,
      currentBid: 0,
      highBidderId: null,
      deposit,
      createdTick: tick,
      expiresTick: tick + (durationTicks ?? this.defaultDurationTicks),
      status: "active",
    };
    this.listings.set(id, listing);
    return { ok: true, listing: { ...listing } };
  }
  placeBid(listingId, bidderId, wallet, bidCopper, tick) {
    const listing = this.listings.get(listingId);
    if (!listing || listing.status !== "active") {
      return { ok: false, reason: "listing_not_active" };
    }
    if (tick >= listing.expiresTick) {
      return { ok: false, reason: "listing_expired" };
    }
    if (bidderId === listing.sellerId) {
      return { ok: false, reason: "cannot_bid_own_listing" };
    }
    const minimumBid = listing.currentBid === 0
      ? Math.max(1, Math.floor(listing.buyoutCopper * 0.5))
      : Math.floor(listing.currentBid * 1.05) + 1;
    if (bidCopper < minimumBid) {
      return { ok: false, reason: "bid_too_low", minimumBid };
    }
    if (bidCopper >= listing.buyoutCopper) {
      return this.buyout(listingId, bidderId, wallet, tick);
    }
    if (!wallet.canAfford(bidCopper)) {
      return { ok: false, reason: "insufficient_funds" };
    }
    wallet.spend(bidCopper);
    if (listing.highBidderId !== null) {
      this.deliverMail(listing.highBidderId, { type: "bid_refund", copper: listing.currentBid, listingId });
    }
    listing.currentBid = bidCopper;
    listing.highBidderId = bidderId;
    return { ok: true, listing: { ...listing } };
  }
  buyout(listingId, buyerId, wallet, tick) {
    const listing = this.listings.get(listingId);
    if (!listing || listing.status !== "active") {
      return { ok: false, reason: "listing_not_active" };
    }
    if (buyerId === listing.sellerId) {
      return { ok: false, reason: "cannot_buy_own_listing" };
    }
    if (!wallet.canAfford(listing.buyoutCopper)) {
      return { ok: false, reason: "insufficient_funds" };
    }
    wallet.spend(listing.buyoutCopper);
    if (listing.highBidderId !== null && listing.highBidderId !== buyerId) {
      this.deliverMail(listing.highBidderId, { type: "bid_refund", copper: listing.currentBid, listingId });
    }
    this.settleSale(listing, buyerId, listing.buyoutCopper, tick);
    return { ok: true, listing: { ...listing } };
  }
  settleSale(listing, buyerId, priceCopper, tick) {
    const cut = Math.floor(priceCopper * this.cutRate);
    const sellerProceeds = priceCopper - cut + listing.deposit;
    this.deliverMail(listing.sellerId, { type: "auction_sale", copper: sellerProceeds, cut, listingId: listing.id, tick });
    this.deliverMail(buyerId, { type: "auction_item", itemId: listing.itemId, count: listing.count, listingId: listing.id, tick });
    listing.status = "sold";
    this.history.push({ listingId: listing.id, itemId: listing.itemId, priceCopper, tick, buyerId });
  }
  cancelListing(listingId, sellerId) {
    const listing = this.listings.get(listingId);
    if (!listing || listing.status !== "active") {
      return { ok: false, reason: "listing_not_active" };
    }
    if (listing.sellerId !== sellerId) {
      return { ok: false, reason: "not_seller" };
    }
    if (listing.highBidderId !== null) {
      return { ok: false, reason: "has_bids" };
    }
    listing.status = "cancelled";
    this.deliverMail(sellerId, { type: "auction_return", itemId: listing.itemId, count: listing.count, listingId });
    return { ok: true };
  }
  processExpirations(tick) {
    const expired = [];
    for (const listing of this.listings.values()) {
      if (listing.status !== "active" || tick < listing.expiresTick) {
        continue;
      }
      if (listing.highBidderId !== null) {
        this.settleSale(listing, listing.highBidderId, listing.currentBid, tick);
        expired.push({ id: listing.id, outcome: "sold_to_bidder" });
      } else {
        listing.status = "expired";
        this.deliverMail(listing.sellerId, { type: "auction_return", itemId: listing.itemId, count: listing.count, listingId: listing.id });
        expired.push({ id: listing.id, outcome: "returned" });
      }
    }
    return expired;
  }
  search(itemId = null, maxPrice = Infinity) {
    const out = [];
    for (const listing of this.listings.values()) {
      if (listing.status !== "active") {
        continue;
      }
      if (itemId && listing.itemId !== itemId) {
        continue;
      }
      if (listing.buyoutCopper > maxPrice) {
        continue;
      }
      out.push({ ...listing });
    }
    out.sort((a, b) => a.buyoutCopper / a.count - b.buyoutCopper / b.count);
    return out;
  }
  averagePrice(itemId) {
    const sales = this.history.filter((sale) => sale.itemId === itemId);
    if (sales.length === 0) {
      return null;
    }
    const total = sales.reduce((sum, sale) => sum + sale.priceCopper, 0);
    return total / sales.length;
  }
}
export const RECIPES = Object.freeze({
  copper_sword: { id: "copper_sword", output: "copper_sword", outputCount: 1, ingredients: { copper_ore: 4, oak_log: 1 }, skill: "blacksmithing", skillLevel: 1, craftTicks: 60 },
  iron_sword: { id: "iron_sword", output: "iron_sword", outputCount: 1, ingredients: { iron_ore: 5, oak_log: 1 }, skill: "blacksmithing", skillLevel: 25, craftTicks: 100 },
  mithril_blade: { id: "mithril_blade", output: "mithril_blade", outputCount: 1, ingredients: { mithril_ore: 6, crystal: 2 }, skill: "blacksmithing", skillLevel: 75, craftTicks: 240 },
  iron_armor: { id: "iron_armor", output: "iron_armor", outputCount: 1, ingredients: { iron_ore: 8, wolf_pelt: 2 }, skill: "blacksmithing", skillLevel: 30, craftTicks: 160 },
  health_potion: { id: "health_potion", output: "health_potion", outputCount: 2, ingredients: { herb: 2, mushroom: 1 }, skill: "alchemy", skillLevel: 1, craftTicks: 40 },
  mana_potion: { id: "mana_potion", output: "mana_potion", outputCount: 2, ingredients: { herb: 1, crystal: 1 }, skill: "alchemy", skillLevel: 10, craftTicks: 40 },
  bread: { id: "bread", output: "bread", outputCount: 3, ingredients: { wheat: 2 }, skill: "cooking", skillLevel: 1, craftTicks: 30 },
  crystal_staff: { id: "crystal_staff", output: "crystal_staff", outputCount: 1, ingredients: { oak_log: 3, crystal: 4 }, skill: "enchanting", skillLevel: 60, craftTicks: 200 },
});
export class CraftingSystem {
  constructor(rng) {
    this.rng = rng;
    this.skillLevels = new Map();
    this.queue = [];
  }
  skillOf(playerId, skill) {
    return this.skillLevels.get(`${playerId}:${skill}`) || 1;
  }
  setSkill(playerId, skill, level) {
    this.skillLevels.set(`${playerId}:${skill}`, clamp(level, 1, 100));
  }
  canCraft(playerId, inventory, recipeId) {
    const recipe = RECIPES[recipeId];
    if (!recipe) {
      return { ok: false, reason: "unknown_recipe" };
    }
    if (this.skillOf(playerId, recipe.skill) < recipe.skillLevel) {
      return { ok: false, reason: "skill_too_low", needed: recipe.skillLevel, have: this.skillOf(playerId, recipe.skill) };
    }
    for (const [itemId, count] of Object.entries(recipe.ingredients)) {
      if (!inventory.has(itemId, count)) {
        return { ok: false, reason: "missing_ingredients", itemId, needed: count, have: inventory.countOf(itemId) };
      }
    }
    if (!inventory.canFit(recipe.output, recipe.outputCount)) {
      return { ok: false, reason: "inventory_full" };
    }
    return { ok: true, recipe };
  }
  craft(playerId, inventory, recipeId, tick) {
    const check = this.canCraft(playerId, inventory, recipeId);
    if (!check.ok) {
      return check;
    }
    const recipe = check.recipe;
    for (const [itemId, count] of Object.entries(recipe.ingredients)) {
      inventory.remove(itemId, count);
    }
    const qualityRoll = this.rng.next();
    const skill = this.skillOf(playerId, recipe.skill);
    const bonusChance = clamp(0.05 + (skill - recipe.skillLevel) * 0.004, 0.05, 0.4);
    const bonusOutput = qualityRoll < bonusChance ? 1 : 0;
    inventory.add(recipe.output, recipe.outputCount + bonusOutput);
    const skillGainChance = clamp(0.9 - (skill - recipe.skillLevel) * 0.02, 0.1, 0.9);
    let skillGained = false;
    if (skill < 100 && this.rng.chance(skillGainChance)) {
      this.setSkill(playerId, recipe.skill, skill + 1);
      skillGained = true;
    }
    return {
      ok: true,
      output: recipe.output,
      outputCount: recipe.outputCount + bonusOutput,
      bonusOutput,
      skillGained,
      skillLevel: this.skillOf(playerId, recipe.skill),
      completesTick: tick + recipe.craftTicks,
    };
  }
  recipesForSkill(skill) {
    return Object.values(RECIPES).filter((recipe) => recipe.skill === skill);
  }
}
export const LOOT_TABLES = Object.freeze({
  default: [
    { itemId: "health_potion", chance: 0.18, min: 1, max: 1 },
    { itemId: "herb", chance: 0.3, min: 1, max: 3 },
  ],
  meadow_boar: [
    { itemId: "boar_tusk", chance: 0.65, min: 1, max: 2 },
    { itemId: "bread", chance: 0.1, min: 1, max: 1 },
  ],
  field_wolf: [
    { itemId: "wolf_pelt", chance: 0.7, min: 1, max: 1 },
    { itemId: "health_potion", chance: 0.08, min: 1, max: 1 },
  ],
  moss_goblin: [
    { itemId: "goblin_ear", chance: 0.85, min: 1, max: 1 },
    { itemId: "copper_ore", chance: 0.35, min: 1, max: 4 },
    { itemId: "iron_sword", chance: 0.02, min: 1, max: 1 },
  ],
  cave_troll: [
    { itemId: "mithril_ore", chance: 0.5, min: 1, max: 3 },
    { itemId: "mithril_armor", chance: 0.04, min: 1, max: 1 },
    { itemId: "crystal", chance: 0.3, min: 1, max: 2 },
  ],
  peak_wyvern: [
    { itemId: "dragon_scale", chance: 0.25, min: 1, max: 1 },
    { itemId: "mithril_blade", chance: 0.08, min: 1, max: 1 },
    { itemId: "crystal_staff", chance: 0.06, min: 1, max: 1 },
  ],
  reef_crab: [
    { itemId: "pearl", chance: 0.22, min: 1, max: 1 },
    { itemId: "bread", chance: 0.15, min: 1, max: 2 },
  ],
});
export function rollLoot(tableId, rng, options = {}) {
  const table = LOOT_TABLES[tableId] || LOOT_TABLES.default;
  const luckBonus = options.luckBonus ?? 0;
  const drops = [];
  for (const entry of table) {
    const chance = clamp(entry.chance * (1 + luckBonus), 0, 1);
    if (rng.chance(chance)) {
      drops.push({ itemId: entry.itemId, count: rng.int(entry.min, entry.max) });
    }
  }
  const goldMin = options.goldMin ?? 0;
  const goldMax = options.goldMax ?? 0;
  const gold = goldMax > goldMin ? rng.int(goldMin, goldMax) : goldMin;
  return { drops, goldCopper: gold };
}
export class TradeSession {
  constructor(playerA, playerB) {
    this.playerA = playerA;
    this.playerB = playerB;
    this.offers = new Map([
      [playerA, { items: new Map(), copper: 0, confirmed: false }],
      [playerB, { items: new Map(), copper: 0, confirmed: false }],
    ]);
    this.status = "open";
  }
  offerItem(playerId, itemId, count) {
    if (this.status !== "open") {
      return { ok: false, reason: "trade_closed" };
    }
    const offer = this.offers.get(playerId);
    if (!offer) {
      return { ok: false, reason: "not_participant" };
    }
    offer.items.set(itemId, (offer.items.get(itemId) || 0) + count);
    this.resetConfirmations();
    return { ok: true };
  }
  offerGold(playerId, copper) {
    const offer = this.offers.get(playerId);
    if (!offer || this.status !== "open") {
      return { ok: false, reason: "not_participant_or_closed" };
    }
    offer.copper = Math.max(0, Math.floor(copper));
    this.resetConfirmations();
    return { ok: true };
  }
  resetConfirmations() {
    for (const offer of this.offers.values()) {
      offer.confirmed = false;
    }
  }
  confirm(playerId) {
    const offer = this.offers.get(playerId);
    if (!offer) {
      return { ok: false, reason: "not_participant" };
    }
    offer.confirmed = true;
    const bothConfirmed = [...this.offers.values()].every((o) => o.confirmed);
    return { ok: true, bothConfirmed };
  }
  execute(wallets, inventories) {
    if (this.status !== "open") {
      return { ok: false, reason: "trade_closed" };
    }
    if (![...this.offers.values()].every((o) => o.confirmed)) {
      return { ok: false, reason: "not_confirmed" };
    }
    for (const [playerId, offer] of this.offers) {
      const wallet = wallets.get(playerId);
      const inventory = inventories.get(playerId);
      if (!wallet.canAfford(offer.copper)) {
        return { ok: false, reason: "insufficient_funds", playerId };
      }
      for (const [itemId, count] of offer.items) {
        if (!inventory.has(itemId, count)) {
          return { ok: false, reason: "missing_item", playerId, itemId };
        }
      }
    }
    const otherOf = (playerId) => (playerId === this.playerA ? this.playerB : this.playerA);
    for (const [playerId, offer] of this.offers) {
      const other = otherOf(playerId);
      wallets.get(playerId).transferTo(wallets.get(other), offer.copper);
      for (const [itemId, count] of offer.items) {
        inventories.get(playerId).remove(itemId, count);
        const added = inventories.get(other).add(itemId, count);
        if (!added.ok) {
          inventories.get(playerId).add(itemId, count);
          this.status = "failed";
          return { ok: false, reason: "receiver_inventory_full", playerId: other };
        }
      }
    }
    this.status = "completed";
    return { ok: true, status: this.status };
  }
  cancel() {
    this.status = "cancelled";
    return { ok: true, status: this.status };
  }
}
