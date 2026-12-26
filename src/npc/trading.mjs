// Items, inventories, profession offers and a supply/demand market.
// Currency is the "pawmark"; every transaction is validated fully before
// anything moves, so a failed trade never leaves half-moved goods.

import { clamp } from './rng.mjs';

export const CURRENCY = 'pawmark';

function item(id, name, basePrice, category, extra = {}) {
  return Object.freeze({
    id, name, basePrice, category,
    stack: extra.stack ?? 64,
    weight: extra.weight ?? 0.2,
    edible: extra.edible ?? 0,
    perishable: extra.perishable ?? false,
  });
}

export const ITEMS = Object.freeze(Object.fromEntries([
  item('wheat-sheaf', 'wheat sheaf', 3, 'crop', { weight: 0.6 }),
  item('rye-sheaf', 'rye sheaf', 3, 'crop', { weight: 0.6 }),
  item('turnip', 'turnip', 2, 'food', { edible: 18, perishable: true }),
  item('pumpkin', 'pumpkin', 5, 'food', { edible: 30, weight: 1.4, perishable: true }),
  item('berry-basket', 'berry basket', 6, 'food', { edible: 22, perishable: true }),
  item('sata-andagi', 'sata andagi', 7, 'food', { edible: 34, perishable: true }),
  item('rye-loaf', 'rye loaf', 6, 'food', { edible: 40, perishable: true }),
  item('cheese-wheel', 'cheese wheel', 14, 'food', { edible: 55, weight: 2.2 }),
  item('dried-fish', 'dried fish', 8, 'food', { edible: 36 }),
  item('honey-jar', 'honey jar', 12, 'food', { edible: 26 }),
  item('iron-ingot', 'iron ingot', 16, 'material', { weight: 1.8 }),
  item('copper-ingot', 'copper ingot', 11, 'material', { weight: 1.5 }),
  item('oak-plank', 'oak plank', 4, 'material', { weight: 0.9 }),
  item('cut-stone', 'cut stone', 6, 'material', { weight: 2.4 }),
  item('wool-bolt', 'wool bolt', 9, 'material', { weight: 0.7 }),
  item('linen-roll', 'linen roll', 10, 'material', { weight: 0.5 }),
  item('herb-bundle', 'herb bundle', 7, 'herb', { perishable: true }),
  item('moss-poultice', 'moss poultice', 13, 'remedy'),
  item('tonic-flask', 'tonic flask', 18, 'remedy', { weight: 0.4 }),
  item('paper-sheet', 'paper sheet', 5, 'paper', { weight: 0.05 }),
  item('ink-pot', 'ink pot', 9, 'paper', { weight: 0.3 }),
  item('bound-ledger', 'bound ledger', 26, 'paper', { weight: 0.8 }),
  item('candle', 'beeswax candle', 5, 'household'),
  item('clay-pot', 'clay pot', 6, 'household', { weight: 0.8 }),
  item('horseshoe', 'horseshoe', 12, 'tool', { weight: 0.7 }),
  item('sickle', 'sickle', 22, 'tool', { weight: 0.9 }),
  item('ploughshare', 'ploughshare', 30, 'tool', { weight: 2.6 }),
  item('wool-scarf', 'wool scarf', 15, 'clothing', { weight: 0.3 }),
  item('bell-charm', 'bell charm', 20, 'charm', { weight: 0.1 }),
  item('river-pearl', 'river pearl', 42, 'treasure', { weight: 0.05 }),
  item('amber-bead', 'amber bead', 24, 'treasure', { weight: 0.05 }),
  item('egg-basket', 'egg basket', 7, 'food', { edible: 24, perishable: true }),
  item('milk-pail', 'milk pail', 8, 'food', { edible: 28, perishable: true, weight: 1.1 }),
  item('charcoal-sack', 'charcoal sack', 6, 'fuel', { weight: 1.6 }),
  item('firewood-bundle', 'firewood bundle', 4, 'fuel', { weight: 1.9 }),
].map((def) => [def.id, def])));

export function itemDef(id) {
  const def = ITEMS[id];
  if (!def) throw new Error(`unknown item: ${id}`);
  return def;
}

export class Inventory {
  constructor(capacityWeight = 60) {
    this.slots = new Map();
    this.capacityWeight = capacityWeight;
  }

  count(id) {
    return this.slots.get(id) ?? 0;
  }

  has(id, qty = 1) {
    return this.count(id) >= qty;
  }

  weight() {
    let total = 0;
    for (const [id, qty] of this.slots) total += ITEMS[id].weight * qty;
    return total;
  }

  freeWeight() {
    return this.capacityWeight - this.weight();
  }

  canAdd(id, qty) {
    return ITEMS[id].weight * qty <= this.freeWeight() + 1e-9;
  }

  add(id, qty = 1) {
    itemDef(id);
    if (qty <= 0) return 0;
    const fits = Math.floor(this.freeWeight() / ITEMS[id].weight);
    const added = Math.min(qty, Math.max(0, fits));
    if (added > 0) this.slots.set(id, this.count(id) + added);
    return added;
  }

  addExact(id, qty = 1) {
    if (!this.canAdd(id, qty)) return false;
    this.slots.set(id, this.count(id) + qty);
    return true;
  }

  remove(id, qty = 1) {
    if (!this.has(id, qty)) return false;
    const left = this.count(id) - qty;
    if (left <= 0) this.slots.delete(id);
    else this.slots.set(id, left);
    return true;
  }

  transferTo(other, id, qty = 1) {
    if (!this.has(id, qty)) return false;
    if (!other.canAdd(id, qty)) return false;
    this.remove(id, qty);
    other.addExact(id, qty);
    return true;
  }

  entries() {
    return [...this.slots.entries()]
      .map(([id, qty]) => ({ id, qty, def: ITEMS[id] }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  totalItems() {
    let total = 0;
    for (const qty of this.slots.values()) total += qty;
    return total;
  }

  baseValue() {
    let total = 0;
    for (const [id, qty] of this.slots) total += ITEMS[id].basePrice * qty;
    return total;
  }

  bestFood() {
    let best = null;
    for (const [id, qty] of this.slots) {
      const def = ITEMS[id];
      if (qty > 0 && def.edible > 0 && (!best || def.edible > best.def.edible)) {
        best = { id, qty, def };
      }
    }
    return best;
  }

  spoilPerishables(rng, fraction = 0.1) {
    let spoiled = 0;
    for (const [id, qty] of [...this.slots]) {
      if (!ITEMS[id].perishable) continue;
      const loss = Math.floor(qty * fraction * rng.range(0.5, 1.5));
      if (loss > 0) {
        this.remove(id, Math.min(loss, qty));
        spoiled += Math.min(loss, qty);
      }
    }
    return spoiled;
  }

  clear() {
    this.slots.clear();
  }

  serialize() {
    return { capacityWeight: this.capacityWeight, slots: [...this.slots.entries()] };
  }

  static deserialize(data) {
    const inv = new Inventory(data.capacityWeight ?? 60);
    for (const [id, qty] of data.slots ?? []) {
      if (ITEMS[id] && qty > 0) inv.slots.set(id, qty);
    }
    return inv;
  }
}

// Offer templates per profession: what they sell to the player and what
// they buy, unlocked by experience level (1..5). qty = stock per restock.
const offer = (itemId, qty, level = 1) => ({ itemId, qty, level });
export const PROFESSION_OFFERS = Object.freeze({
  fieldwarden: {
    sells: [offer('turnip', 8), offer('wheat-sheaf', 10), offer('pumpkin', 4, 2),
      offer('egg-basket', 4, 2), offer('berry-basket', 5, 3), offer('honey-jar', 3, 4)],
    buys: [offer('sickle', 1, 2), offer('oak-plank', 6), offer('firewood-bundle', 6)],
  },
  forgehand: {
    sells: [offer('horseshoe', 4), offer('iron-ingot', 5, 2), offer('sickle', 2, 3),
      offer('ploughshare', 2, 4), offer('copper-ingot', 6, 2)],
    buys: [offer('charcoal-sack', 8), offer('iron-ingot', 6), offer('rye-loaf', 4)],
  },
  pagekeeper: {
    sells: [offer('paper-sheet', 12), offer('ink-pot', 4, 2), offer('bound-ledger', 2, 3),
      offer('candle', 6, 2)],
    buys: [offer('paper-sheet', 10), offer('amber-bead', 1, 3), offer('herb-bundle', 4)],
  },
  bellkeeper: {
    sells: [offer('candle', 8), offer('bell-charm', 2, 3), offer('honey-jar', 3, 2),
      offer('tonic-flask', 2, 4)],
    buys: [offer('candle', 8), offer('berry-basket', 4, 2), offer('honey-jar', 3)],
  },
  coinbroker: {
    sells: [offer('clay-pot', 5), offer('wool-scarf', 3, 2), offer('amber-bead', 2, 3),
      offer('river-pearl', 1, 5), offer('linen-roll', 5, 2)],
    buys: [offer('river-pearl', 2, 3), offer('amber-bead', 3, 2), offer('wool-bolt', 6),
      offer('cheese-wheel', 3, 2)],
  },
  mossmender: {
    sells: [offer('herb-bundle', 8), offer('moss-poultice', 4, 2),
      offer('tonic-flask', 3, 3), offer('berry-basket', 4)],
    buys: [offer('herb-bundle', 10), offer('honey-jar', 3, 2), offer('clay-pot', 3)],
  },
  stonewright: {
    sells: [offer('cut-stone', 8), offer('clay-pot', 4, 2), offer('charcoal-sack', 4, 3)],
    buys: [offer('cut-stone', 10), offer('oak-plank', 8), offer('dried-fish', 4, 2)],
  },
  threadweaver: {
    sells: [offer('wool-bolt', 6), offer('linen-roll', 5, 2), offer('wool-scarf', 4, 3)],
    buys: [offer('wool-bolt', 8), offer('berry-basket', 3, 2), offer('candle', 4)],
  },
  fishcaller: {
    sells: [offer('dried-fish', 8), offer('river-pearl', 1, 4), offer('clay-pot', 3, 2)],
    buys: [offer('rye-loaf', 5), offer('wool-scarf', 2, 3), offer('oak-plank', 6)],
  },
  beasttender: {
    sells: [offer('milk-pail', 6), offer('egg-basket', 6), offer('cheese-wheel', 3, 3),
      offer('wool-bolt', 5, 2)],
    buys: [offer('wheat-sheaf', 10), offer('turnip', 8), offer('horseshoe', 2, 2)],
  },
  ovenkeeper: {
    sells: [offer('rye-loaf', 8), offer('sata-andagi', 6, 2), offer('cheese-wheel', 2, 4)],
    buys: [offer('wheat-sheaf', 10), offer('rye-sheaf', 10), offer('egg-basket', 5, 2),
      offer('firewood-bundle', 8)],
  },
  miller: {
    sells: [offer('rye-sheaf', 8), offer('paper-sheet', 6, 3), offer('oak-plank', 5, 2)],
    buys: [offer('wheat-sheaf', 12), offer('rye-sheaf', 12), offer('charcoal-sack', 4, 2)],
  },
});

export class Market {
  constructor() {
    this.supply = new Map();
    this.demand = new Map();
    this.tradeVolume = new Map();
    this.priceHistory = new Map();
    this.totalTrades = 0;
    this.totalVolumeMarks = 0;
    for (const id of Object.keys(ITEMS)) {
      this.supply.set(id, 20);
      this.demand.set(id, 20);
      this.tradeVolume.set(id, 0);
      this.priceHistory.set(id, []);
    }
  }

  scarcity(id) {
    const supply = Math.max(1, this.supply.get(id) ?? 20);
    const demand = Math.max(1, this.demand.get(id) ?? 20);
    return clamp(demand / supply, 0.35, 2.8);
  }

  priceFor(id, opts = {}) {
    const def = itemDef(id);
    const scarcity = this.scarcity(id);
    const reputation = clamp(opts.reputation ?? 0, -100, 100);
    const repFactor = opts.side === 'buy'
      ? 1 + reputation / 400
      : 1 - reputation / 400;
    const levelFactor = 1 + Math.max(0, (opts.level ?? 1) - 1) * 0.03;
    const eventFactor = opts.eventFactor ?? 1;
    const margin = opts.side === 'buy' ? 0.72 : 1.0;
    const raw = def.basePrice * scarcity * repFactor * levelFactor * eventFactor * margin;
    return Math.max(1, Math.round(raw));
  }

  recordProduction(id, qty) {
    this.supply.set(id, clamp((this.supply.get(id) ?? 20) + qty, 1, 400));
  }

  recordConsumption(id, qty) {
    this.supply.set(id, clamp((this.supply.get(id) ?? 20) - qty * 0.45, 1, 400));
    this.demand.set(id, clamp((this.demand.get(id) ?? 20) + qty * 0.16, 1, 400));
  }

  recordTrade(id, qty, side, priceEach) {
    if (side === 'sell') {
      // Player bought from NPC: stock leaves the village shelves.
      this.supply.set(id, clamp((this.supply.get(id) ?? 20) - qty, 1, 400));
      this.demand.set(id, clamp((this.demand.get(id) ?? 20) + qty * 0.8, 1, 400));
    } else {
      this.supply.set(id, clamp((this.supply.get(id) ?? 20) + qty, 1, 400));
      this.demand.set(id, clamp((this.demand.get(id) ?? 20) - qty * 0.5, 1, 400));
    }
    this.tradeVolume.set(id, (this.tradeVolume.get(id) ?? 0) + qty);
    this.totalTrades += 1;
    this.totalVolumeMarks += priceEach * qty;
  }

  decayTowardEquilibrium(rate = 0.02) {
    for (const id of Object.keys(ITEMS)) {
      const supply = this.supply.get(id);
      const demand = this.demand.get(id);
      this.supply.set(id, supply + (20 - supply) * rate);
      this.demand.set(id, demand + (20 - demand) * rate);
    }
  }

  snapshotPrices(tick) {
    for (const id of Object.keys(ITEMS)) {
      const history = this.priceHistory.get(id);
      history.push({ tick, price: this.priceFor(id) });
      if (history.length > 200) history.shift();
    }
  }

  priceTrend(id) {
    const history = this.priceHistory.get(id) ?? [];
    if (history.length < 2) return 0;
    const first = history[0].price;
    const last = history[history.length - 1].price;
    return first === 0 ? 0 : (last - first) / first;
  }

  mostScarce(count = 5) {
    return Object.keys(ITEMS)
      .map((id) => ({ id, scarcity: this.scarcity(id), price: this.priceFor(id) }))
      .sort((a, b) => b.scarcity - a.scarcity)
      .slice(0, count);
  }

  serialize() {
    return {
      supply: [...this.supply.entries()],
      demand: [...this.demand.entries()],
      totalTrades: this.totalTrades,
      totalVolumeMarks: this.totalVolumeMarks,
    };
  }

  static deserialize(data) {
    const market = new Market();
    market.supply = new Map(data.supply);
    market.demand = new Map(data.demand);
    market.totalTrades = data.totalTrades ?? 0;
    market.totalVolumeMarks = data.totalVolumeMarks ?? 0;
    return market;
  }
}

export class OfferBook {
  // One NPC's shelf: offers with remaining stock and restock timing.
  constructor(profession, level = 1) {
    this.profession = profession;
    this.level = level;
    this.offers = [];
    this.lastRestockTick = -Infinity;
    this.restockInterval = 720;
    this.buildOffers();
  }

  buildOffers() {
    const template = PROFESSION_OFFERS[this.profession];
    this.offers = [];
    if (!template) return;
    for (const entry of template.sells) {
      if (entry.qty > 0 && ITEMS[entry.itemId]) {
        this.offers.push({
          itemId: entry.itemId, side: 'sell', level: entry.level,
          stock: entry.level <= this.level ? entry.qty : 0, maxStock: entry.qty,
        });
      }
    }
    for (const entry of template.buys) {
      if (entry.qty > 0 && ITEMS[entry.itemId]) {
        this.offers.push({
          itemId: entry.itemId, side: 'buy', level: entry.level,
          stock: entry.level <= this.level ? entry.qty : 0, maxStock: entry.qty,
        });
      }
    }
  }

  setLevel(level) {
    if (level === this.level) return;
    this.level = level;
    for (const offerEntry of this.offers) {
      if (offerEntry.level <= level && offerEntry.stock === 0) {
        offerEntry.stock = offerEntry.maxStock;
      }
    }
  }

  available(side = null) {
    return this.offers.filter(
      (o) => o.level <= this.level && o.stock > 0 && (!side || o.side === side),
    );
  }

  find(itemId, side) {
    return this.offers.find((o) => o.itemId === itemId && o.side === side) ?? null;
  }

  needsRestock(tick) {
    return tick - this.lastRestockTick >= this.restockInterval;
  }

  restock(tick, rng, market = null) {
    let restored = 0;
    for (const offerEntry of this.offers) {
      if (offerEntry.level > this.level) continue;
      const jitter = rng ? rng.int(0, 2) : 0;
      const target = offerEntry.maxStock + (offerEntry.side === 'sell' ? jitter : 0);
      restored += Math.max(0, target - offerEntry.stock);
      offerEntry.stock = target;
      if (market && offerEntry.side === 'sell') {
        market.recordProduction(offerEntry.itemId, Math.ceil(offerEntry.maxStock / 2));
      }
    }
    this.lastRestockTick = tick;
    return restored;
  }

  serialize() {
    return {
      profession: this.profession, level: this.level,
      offers: this.offers, lastRestockTick: this.lastRestockTick,
    };
  }

  static deserialize(data) {
    const book = new OfferBook(data.profession, data.level);
    book.offers = data.offers;
    book.lastRestockTick = data.lastRestockTick;
    return book;
  }
}

export function executeTrade(spec) {
  // Atomic: validate everything first; mutate only when all checks pass.
  const { npc, player, market, itemId, qty, side, reputation = 0 } = spec;
  const fail = (reason) => ({ ok: false, reason, itemId, qty, side });
  if (!ITEMS[itemId]) return fail('unknown-item');
  if (!Number.isInteger(qty) || qty <= 0) return fail('bad-quantity');
  const offerEntry = npc.offerBook.find(itemId, side);
  if (!offerEntry || offerEntry.level > npc.level) return fail('not-offered');
  if (offerEntry.stock < qty) return fail('out-of-stock');
  const priceEach = market.priceFor(itemId, { side, reputation, level: npc.level });
  const total = priceEach * qty;

  if (side === 'sell') {
    if (player.pawmarks < total) return fail('player-cannot-afford');
    if (!player.inventory.canAdd(itemId, qty)) return fail('player-inventory-full');
    if (!npc.inventory.has(itemId, qty) && npc.inventory.count(itemId) < qty) {
      // Shelf stock is authoritative; materialise goods if the NPC's
      // personal pack ran dry (they fetch from the back room).
      npc.inventory.addExact(itemId, qty - npc.inventory.count(itemId));
    }
    player.pawmarks -= total;
    npc.pawmarks += total;
    npc.inventory.remove(itemId, qty);
    player.inventory.addExact(itemId, qty);
  } else {
    if (!player.inventory.has(itemId, qty)) return fail('player-lacks-item');
    if (npc.pawmarks < total) return fail('npc-cannot-afford');
    if (!npc.inventory.canAdd(itemId, qty)) return fail('npc-inventory-full');
    player.inventory.remove(itemId, qty);
    npc.inventory.addExact(itemId, qty);
    npc.pawmarks -= total;
    player.pawmarks += total;
  }
  offerEntry.stock -= qty;
  market.recordTrade(itemId, qty, side, priceEach);
  return { ok: true, itemId, qty, side, priceEach, total, currency: CURRENCY };
}

export function hagglePrice(basePrice, rng, reputation = 0, skill = 0) {
  const roll = rng.next() + reputation / 250 + skill * 0.04;
  if (roll > 0.92) return { price: Math.max(1, Math.round(basePrice * 0.8)), outcome: 'great' };
  if (roll > 0.65) return { price: Math.max(1, Math.round(basePrice * 0.9)), outcome: 'good' };
  if (roll < 0.12) return { price: Math.round(basePrice * 1.15), outcome: 'offended' };
  return { price: basePrice, outcome: 'firm' };
}

export function appraiseInventory(inventory, market) {
  return inventory.entries().map((entry) => ({
    id: entry.id,
    qty: entry.qty,
    unitPrice: market.priceFor(entry.id),
    total: market.priceFor(entry.id) * entry.qty,
  }));
}
