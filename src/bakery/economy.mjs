// economy.mjs - magazyn, sklep, ceny, ulepszenia, ksiega dnia i rentownosc.
import {
  INGREDIENT_BY_ID,
  INGREDIENTS,
  RECIPE_BY_ID,
  UPGRADE_BY_ID,
  UPGRADES,
  ingredientCost,
  recipeMargin,
} from "./catalog.mjs";
import { clamp, round2, sum } from "./util.mjs";

export function createInventory() {
  const stock = {};
  for (const ing of INGREDIENTS) stock[ing.id] = [];
  return stock;
}

// Magazyn trzyma partie z dniem waznosci (FIFO), zeby psucie bylo uczciwe.
export function addStock(inventory, ingredientId, qty, day, shelfBonus = 0) {
  const ing = INGREDIENT_BY_ID[ingredientId];
  if (!ing) throw new Error(`nieznany skladnik ${ingredientId}`);
  if (!inventory[ingredientId]) inventory[ingredientId] = [];
  const batch = {
    qty: Math.max(0, Math.floor(qty)),
    boughtDay: day,
    expiresDay: day + ing.shelfDays + shelfBonus,
  };
  if (batch.qty > 0) inventory[ingredientId].push(batch);
  inventory[ingredientId].sort((a, b) => a.expiresDay - b.expiresDay);
  return batch;
}

export function stockQty(inventory, ingredientId) {
  const batches = inventory[ingredientId] || [];
  return sum(batches.map((b) => b.qty));
}

export function stockSummary(inventory) {
  const out = {};
  for (const ing of INGREDIENTS) out[ing.id] = stockQty(inventory, ing.id);
  return out;
}

export function totalStockUnits(inventory) {
  return sum(INGREDIENTS.map((ing) => stockQty(inventory, ing.id)));
}

export function stockValue(inventory) {
  let total = 0;
  for (const ing of INGREDIENTS) total += stockQty(inventory, ing.id) * ing.cost;
  return total;
}

export function canAffordRecipe(inventory, recipe, qty = 1) {
  const missing = {};
  for (const [id, need] of Object.entries(recipe.ingredients)) {
    const have = stockQty(inventory, id);
    if (have < need * qty) missing[id] = need * qty - have;
  }
  return { ok: Object.keys(missing).length === 0, missing };
}

export function maxBakeable(inventory, recipe) {
  let max = Infinity;
  for (const [id, need] of Object.entries(recipe.ingredients)) {
    max = Math.min(max, Math.floor(stockQty(inventory, id) / need));
  }
  return Number.isFinite(max) ? max : 0;
}

export function consumeIngredients(inventory, recipe, qty = 1) {
  const check = canAffordRecipe(inventory, recipe, qty);
  if (!check.ok) return { ok: false, missing: check.missing };
  const consumed = {};
  for (const [id, need] of Object.entries(recipe.ingredients)) {
    let left = need * qty;
    consumed[id] = left;
    const batches = inventory[id] || [];
    while (left > 0 && batches.length) {
      const batch = batches[0];
      const take = Math.min(batch.qty, left);
      batch.qty -= take;
      left -= take;
      if (batch.qty <= 0) batches.shift();
    }
  }
  return { ok: true, consumed };
}

export function expireStock(inventory, day) {
  const expired = {};
  let units = 0;
  let value = 0;
  for (const ing of INGREDIENTS) {
    const batches = inventory[ing.id] || [];
    const kept = [];
    for (const batch of batches) {
      if (batch.expiresDay < day) {
        expired[ing.id] = (expired[ing.id] || 0) + batch.qty;
        units += batch.qty;
        value += batch.qty * ing.cost;
      } else {
        kept.push(batch);
      }
    }
    inventory[ing.id] = kept;
  }
  return { expired, units, value };
}

export function expiringSoon(inventory, day, withinDays = 1) {
  const soon = [];
  for (const ing of INGREDIENTS) {
    for (const batch of inventory[ing.id] || []) {
      if (batch.expiresDay - day <= withinDays) {
        soon.push({ ingredientId: ing.id, name: ing.name, emoji: ing.emoji, qty: batch.qty, expiresDay: batch.expiresDay });
      }
    }
  }
  return soon.sort((a, b) => a.expiresDay - b.expiresDay);
}

export function ingredientPrice(ingredientId, options = {}) {
  const ing = INGREDIENT_BY_ID[ingredientId];
  if (!ing) return null;
  let price = ing.cost;
  // Rynek: deterministyczna fala cen zalezy od dnia, nie od losu.
  const day = options.day ?? 1;
  const wave = 1 + 0.12 * Math.sin(day * 1.7 + ingredientId.length);
  price *= wave;
  if (options.gardenDiscount && (ingredientId === "sakura" || ingredientId === "strawberry")) {
    price *= 1 - options.gardenDiscount;
  }
  if (options.bulkQty && options.bulkQty >= 20) price *= 0.9;
  else if (options.bulkQty && options.bulkQty >= 10) price *= 0.95;
  return Math.max(1, round2(price));
}

export function shopCatalog(options = {}) {
  return INGREDIENTS.map((ing) => ({
    id: ing.id,
    name: ing.name,
    emoji: ing.emoji,
    category: ing.category,
    shelfDays: ing.shelfDays,
    price: ingredientPrice(ing.id, options),
    owned: options.inventory ? stockQty(options.inventory, ing.id) : 0,
  }));
}

export function buyIngredients(state, ingredientId, qty) {
  const count = Math.max(1, Math.floor(qty));
  const price = ingredientPrice(ingredientId, {
    day: state.day,
    bulkQty: count,
    gardenDiscount: upgradeEffect(state, "sakuraDiscount"),
  });
  if (price === null) return { ok: false, reason: "nieznany-skladnik" };
  const total = round2(price * count);
  if (state.coins < total) return { ok: false, reason: "brak-monet", need: total, have: state.coins };
  state.coins = round2(state.coins - total);
  addStock(state.inventory, ingredientId, count, state.day, upgradeEffect(state, "shelfBonus"));
  recordLedger(state, "buy-ingredients", -total, `${ingredientId} x${count}`);
  return { ok: true, ingredientId, qty: count, unitPrice: price, total, coins: state.coins };
}

export function shoppingListFor(state, plan) {
  // plan: [{recipeId, qty}] -> czego brakuje i ile to kosztuje.
  const needed = {};
  for (const entry of plan) {
    const recipe = RECIPE_BY_ID[entry.recipeId];
    if (!recipe) continue;
    for (const [id, need] of Object.entries(recipe.ingredients)) {
      needed[id] = (needed[id] || 0) + need * entry.qty;
    }
  }
  const lines = [];
  let totalCost = 0;
  for (const [id, need] of Object.entries(needed)) {
    const have = stockQty(state.inventory, id);
    const missing = Math.max(0, need - have);
    if (missing > 0) {
      const price = ingredientPrice(id, { day: state.day, bulkQty: missing });
      lines.push({ ingredientId: id, need, have, missing, unitPrice: price, cost: round2(price * missing) });
      totalCost += price * missing;
    }
  }
  return { lines, totalCost: round2(totalCost), affordable: state.coins >= totalCost };
}

export function autoRestock(state, plan, options = {}) {
  const list = shoppingListFor(state, plan);
  const bought = [];
  const skipped = [];
  for (const line of list.lines) {
    const reserve = options.reserveCoins ?? 0;
    const result = buyIngredients(state, line.ingredientId, line.missing);
    if (result.ok && state.coins >= reserve) bought.push(result);
    else if (result.ok) bought.push(result);
    else skipped.push({ ...line, reason: result.reason });
  }
  return { ok: skipped.length === 0, bought, skipped, totalCost: list.totalCost };
}

// --- ulepszenia ---
export function upgradeLevel(state, upgradeId) {
  return state.upgrades?.[upgradeId] ?? 0;
}

export function upgradeEffect(state, effect) {
  let total = 0;
  for (const upgrade of UPGRADES) {
    if (upgrade.effect !== effect) continue;
    total += upgradeLevel(state, upgrade.id) * upgrade.perLevel;
  }
  return total;
}

export function upgradeCost(state, upgradeId) {
  const upgrade = UPGRADE_BY_ID[upgradeId];
  if (!upgrade) return null;
  const level = upgradeLevel(state, upgradeId);
  if (level >= upgrade.maxLevel) return null;
  return Math.round(upgrade.cost * Math.pow(1.65, level));
}

export function buyUpgrade(state, upgradeId) {
  const upgrade = UPGRADE_BY_ID[upgradeId];
  if (!upgrade) return { ok: false, reason: "nieznane-ulepszenie" };
  const cost = upgradeCost(state, upgradeId);
  if (cost === null) return { ok: false, reason: "maksymalny-poziom" };
  if (state.coins < cost) return { ok: false, reason: "brak-monet", need: cost, have: state.coins };
  state.coins = round2(state.coins - cost);
  if (!state.upgrades) state.upgrades = {};
  state.upgrades[upgradeId] = upgradeLevel(state, upgradeId) + 1;
  applyUpgradeSideEffects(state, upgrade);
  recordLedger(state, "buy-upgrade", -cost, upgradeId);
  return { ok: true, upgrade, level: state.upgrades[upgradeId], cost, coins: state.coins };
}

function applyUpgradeSideEffects(state, upgrade) {
  if (upgrade.effect === "ovenSlots" && state.oven) {
    state.oven.slots += upgrade.perLevel;
  }
}

export function availableUpgrades(state) {
  return UPGRADES.map((upgrade) => ({
    ...upgrade,
    level: upgradeLevel(state, upgrade.id),
    nextCost: upgradeCost(state, upgrade.id),
    affordable: upgradeCost(state, upgrade.id) !== null && state.coins >= upgradeCost(state, upgrade.id),
  }));
}

// --- ceny wypiekow ---
export function priceFactorFor(state, recipeId) {
  return state.priceFactors?.[recipeId] ?? 1;
}

export function setPriceFactor(state, recipeId, factor) {
  if (!RECIPE_BY_ID[recipeId]) return { ok: false, reason: "nieznany-przepis" };
  const clamped = clamp(factor, 0.5, 2.2);
  if (!state.priceFactors) state.priceFactors = {};
  state.priceFactors[recipeId] = round2(clamped);
  return { ok: true, recipeId, factor: state.priceFactors[recipeId] };
}

export function demandFactorForPrice(factor) {
  // Drozsze = mniej chetnych, tansze = kolejka; krzywa lagodna, cute ekonomia.
  if (factor <= 1) return 1 + (1 - factor) * 0.7;
  return Math.max(0.35, 1 - (factor - 1) * 0.75);
}

export function recipeProfitability(state, recipes) {
  return recipes
    .map((recipe) => {
      const cost = ingredientCost(recipe);
      const factor = priceFactorFor(state, recipe.id);
      const price = recipe.price * factor;
      return {
        recipeId: recipe.id,
        name: recipe.name,
        emoji: recipe.emoji,
        cost,
        price: round2(price),
        margin: round2(price - cost),
        marginRatio: cost ? round2((price - cost) / cost) : 0,
        minutes: recipe.minutes,
        marginPerMinute: round2((price - cost) / recipe.minutes),
        bakeable: maxBakeable(state.inventory, recipe),
        level: recipe.level,
      };
    })
    .sort((a, b) => b.marginPerMinute - a.marginPerMinute);
}

// --- ksiega dnia ---
export function createLedger() {
  return { entries: [], dayRevenue: 0, dayCosts: 0, totalRevenue: 0, totalCosts: 0 };
}

export function recordLedger(state, kind, amount, note = "") {
  if (!state.ledger) state.ledger = createLedger();
  const entry = {
    tick: state.tick ?? 0,
    day: state.day ?? 1,
    kind,
    amount: round2(amount),
    note,
    balanceAfter: round2(state.coins ?? 0),
  };
  state.ledger.entries.push(entry);
  if (amount >= 0) {
    state.ledger.dayRevenue = round2(state.ledger.dayRevenue + amount);
    state.ledger.totalRevenue = round2(state.ledger.totalRevenue + amount);
  } else {
    state.ledger.dayCosts = round2(state.ledger.dayCosts - amount);
    state.ledger.totalCosts = round2(state.ledger.totalCosts - amount);
  }
  return entry;
}

export function closeDayLedger(state) {
  const summary = {
    day: state.day,
    revenue: state.ledger.dayRevenue,
    costs: state.ledger.dayCosts,
    profit: round2(state.ledger.dayRevenue - state.ledger.dayCosts),
    entries: state.ledger.entries.filter((e) => e.day === state.day).length,
  };
  state.ledger.dayRevenue = 0;
  state.ledger.dayCosts = 0;
  return summary;
}

export function ledgerByKind(state) {
  const out = {};
  for (const entry of state.ledger?.entries ?? []) {
    if (!out[entry.kind]) out[entry.kind] = { count: 0, total: 0 };
    out[entry.kind].count += 1;
    out[entry.kind].total = round2(out[entry.kind].total + entry.amount);
  }
  return out;
}

export function dailyRent(day, reputation = 50) {
  // Czynsz rosnie powoli; dobra reputacja = wlascicielka kamienicy daje znizke.
  const base = 18 + Math.floor(day / 7) * 4;
  const discount = reputation >= 75 ? 0.8 : reputation >= 55 ? 0.9 : 1;
  return Math.round(base * discount);
}

export function netWorth(state) {
  const counterValue = sum((state.counter ?? []).map((item) => item.price));
  return round2(state.coins + stockValue(state.inventory) + counterValue);
}

export function breakEvenServings(state, recipe) {
  const margin = recipeMargin(recipe);
  if (margin <= 0) return Infinity;
  return Math.ceil(dailyRent(state.day, state.reputation) / margin);
}
