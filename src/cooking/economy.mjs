import { INGREDIENTS, RECIPES, ingredient, recipe, recipeIngredientCost } from './data.mjs';
import { clamp, requireCondition, round2 } from './util.mjs';

export function createMarket(rng) {
  const multipliers = {};
  for (const ing of INGREDIENTS) {
    multipliers[ing.id] = round2(rng.range(0.85, 1.2));
  }
  return { multipliers, demand: {}, lastDay: 1, trend: {} };
}

export function ingredientPrice(state, ingredientId) {
  const ing = ingredient(ingredientId);
  const mult = state.market.multipliers[ingredientId] ?? 1;
  const demand = state.market.demand[ingredientId] ?? 0;
  const festivalBoost = state.festival && state.festival.boostTags.length ? 1.05 : 1;
  return Math.max(1, Math.round(ing.cost * mult * (1 + clamp(demand, 0, 40) * 0.004) * festivalBoost));
}

export function bulkDiscount(qty) {
  if (qty >= 50) return 0.78;
  if (qty >= 25) return 0.85;
  if (qty >= 10) return 0.92;
  if (qty >= 5) return 0.97;
  return 1;
}

export function quotePurchase(state, ingredientId, qty) {
  requireCondition(Number.isInteger(qty) && qty > 0, 'bad_qty', 'ilość musi być dodatnia');
  const unit = ingredientPrice(state, ingredientId);
  const discount = bulkDiscount(qty);
  const total = Math.ceil(unit * qty * discount);
  return { ingredientId, qty, unitPrice: unit, discount, total, affordable: state.coins >= total };
}

export function buyIngredient(state, ingredientId, qty) {
  const quote = quotePurchase(state, ingredientId, qty);
  requireCondition(quote.affordable, 'no_coins', `brakuje monet: potrzeba ${quote.total}`);
  const ing = ingredient(ingredientId);
  const fridgeLevel = state.upgrades.fridge ?? 0;
  state.coins -= quote.total;
  state.inventory[ingredientId] = (state.inventory[ingredientId] ?? 0) + qty;
  state.batches.push({
    ingredientId,
    qty,
    boughtDay: state.day,
    expiresDay: state.day + ing.shelfLifeDays + fridgeLevel * 2,
  });
  state.market.demand[ingredientId] = (state.market.demand[ingredientId] ?? 0) + qty;
  addLedger(state, 'buy', -quote.total, `${ing.name} x${qty}`);
  state.stats.spent += quote.total;
  return quote;
}

export function sellIngredient(state, ingredientId, qty) {
  requireCondition(Number.isInteger(qty) && qty > 0, 'bad_qty', 'ilość musi być dodatnia');
  requireCondition((state.inventory[ingredientId] ?? 0) >= qty, 'missing_ingredient', 'nie masz tylu składników');
  const unit = Math.max(1, Math.floor(ingredientPrice(state, ingredientId) * 0.55));
  const total = unit * qty;
  state.inventory[ingredientId] -= qty;
  if (state.inventory[ingredientId] <= 0) delete state.inventory[ingredientId];
  state.coins += total;
  addLedger(state, 'sell', total, `${ingredient(ingredientId).name} x${qty}`);
  return { ingredientId, qty, unitPrice: unit, total };
}

export function addLedger(state, kind, amount, note) {
  state.ledger.push({ tick: state.tick, day: state.day, kind, amount, note, balance: state.coins });
  if (state.ledger.length > 500) state.ledger.splice(0, state.ledger.length - 500);
}

export function menuPrice(state, recipeId) {
  const def = recipe(recipeId);
  const adjustment = state.priceAdjustments[recipeId] ?? 1;
  let festivalFactor = 1;
  if (state.festival) {
    const boosted = def.tags.some((tag) => state.festival.boostTags.includes(tag));
    if (boosted) festivalFactor = state.festival.multiplier;
  }
  const reputationFactor = 0.9 + clamp(state.reputation, 0, 100) / 500;
  return Math.max(1, Math.round(def.basePrice * adjustment * festivalFactor * reputationFactor));
}

export function setMenuPriceAdjustment(state, recipeId, factor) {
  recipe(recipeId);
  state.priceAdjustments[recipeId] = clamp(factor, 0.5, 2.5);
  return state.priceAdjustments[recipeId];
}

export function suggestedPrice(state, recipeId) {
  const cost = recipeIngredientCost(recipeId);
  const def = recipe(recipeId);
  const targetMargin = 1.9 + def.difficulty * 0.15;
  return Math.max(def.basePrice, Math.ceil(cost * targetMargin));
}

export function menuReport(state) {
  return RECIPES.filter((r) => r.unlockLevel <= state.level).map((r) => {
    const cost = recipeIngredientCost(r.id);
    const price = menuPrice(state, r.id);
    return {
      recipeId: r.id,
      name: r.name,
      station: r.station,
      cost,
      price,
      margin: price - cost,
      marginRatio: round2(price / Math.max(1, cost)),
      suggested: suggestedPrice(state, r.id),
      canCook: canCookRecipe(state, r.id),
      tags: [...r.tags],
    };
  }).sort((a, b) => b.margin - a.margin);
}

export function canCookRecipe(state, recipeId) {
  const def = recipe(recipeId);
  if (def.unlockLevel > state.level) return false;
  for (const [ingId, qty] of Object.entries(def.ingredients)) {
    if ((state.inventory[ingId] ?? 0) < qty) return false;
  }
  return true;
}

export function missingIngredients(state, recipeId, servings = 1) {
  const def = recipe(recipeId);
  const missing = {};
  for (const [ingId, qty] of Object.entries(def.ingredients)) {
    const need = qty * servings - (state.inventory[ingId] ?? 0);
    if (need > 0) missing[ingId] = need;
  }
  return missing;
}

export function shoppingList(state, plan) {
  const needed = {};
  for (const [recipeId, servings] of Object.entries(plan)) {
    for (const [ingId, qty] of Object.entries(missingIngredients(state, recipeId, servings))) {
      needed[ingId] = (needed[ingId] ?? 0) + qty;
    }
  }
  const lines = Object.entries(needed).map(([ingId, qty]) => {
    const quote = quotePurchase(state, ingId, qty);
    return { ingredientId: ingId, name: ingredient(ingId).name, qty, total: quote.total, unitPrice: quote.unitPrice };
  });
  return { lines, total: lines.reduce((sum, line) => sum + line.total, 0) };
}

export function buyShoppingList(state, plan) {
  const list = shoppingList(state, plan);
  requireCondition(state.coins >= list.total, 'no_coins', `lista zakupów kosztuje ${list.total}`);
  const bought = [];
  for (const line of list.lines) bought.push(buyIngredient(state, line.ingredientId, line.qty));
  return { bought, total: list.total };
}

export function inventoryValue(state) {
  let total = 0;
  for (const [ingId, qty] of Object.entries(state.inventory)) {
    total += ingredientPrice(state, ingId) * qty;
  }
  return total;
}

export function inventoryReport(state) {
  return Object.entries(state.inventory)
    .map(([ingId, qty]) => ({
      ingredientId: ingId,
      name: ingredient(ingId).name,
      qty,
      unitPrice: ingredientPrice(state, ingId),
      value: ingredientPrice(state, ingId) * qty,
      category: ingredient(ingId).category,
      expiresSoon: state.batches.some((b) => b.ingredientId === ingId && b.expiresDay - state.day <= 1),
    }))
    .sort((a, b) => b.value - a.value);
}

export function syncBatches(state) {
  const remaining = { ...state.inventory };
  const kept = [];
  const sorted = [...state.batches].sort((a, b) => a.expiresDay - b.expiresDay);
  for (const batch of sorted) {
    const available = remaining[batch.ingredientId] ?? 0;
    if (available <= 0) continue;
    const qty = Math.min(batch.qty, available);
    kept.push({ ...batch, qty });
    remaining[batch.ingredientId] -= qty;
  }
  for (const [ingId, qty] of Object.entries(remaining)) {
    if (qty > 0) {
      kept.push({ ingredientId: ingId, qty, boughtDay: state.day, expiresDay: state.day + ingredient(ingId).shelfLifeDays });
    }
  }
  state.batches = kept;
  return kept;
}

export function spoilExpired(state) {
  syncBatches(state);
  const spoiled = {};
  const kept = [];
  for (const batch of state.batches) {
    if (batch.expiresDay < state.day) {
      spoiled[batch.ingredientId] = (spoiled[batch.ingredientId] ?? 0) + batch.qty;
      state.inventory[batch.ingredientId] = Math.max(0, (state.inventory[batch.ingredientId] ?? 0) - batch.qty);
      if (state.inventory[batch.ingredientId] <= 0) delete state.inventory[batch.ingredientId];
    } else {
      kept.push(batch);
    }
  }
  state.batches = kept;
  const total = Object.values(spoiled).reduce((a, b) => a + b, 0);
  state.stats.spoiled += total;
  if (total === 0) state.stats.daysNoSpoil += 1;
  else state.stats.daysNoSpoil = 0;
  return spoiled;
}

export function driftMarket(state, rng) {
  for (const ing of INGREDIENTS) {
    const current = state.market.multipliers[ing.id] ?? 1;
    const demandPressure = clamp((state.market.demand[ing.id] ?? 0) / 200, 0, 0.25);
    const seasonal = ing.category === 'fruit' && state.season === 'winter' ? 0.08 : 0;
    const next = clamp(current + rng.range(-0.07, 0.07) + demandPressure - seasonal * 0.2, 0.6, 1.9);
    state.market.trend[ing.id] = round2(next - current);
    state.market.multipliers[ing.id] = round2(next);
    state.market.demand[ing.id] = Math.floor((state.market.demand[ing.id] ?? 0) * 0.4);
  }
  state.market.lastDay = state.day;
  return state.market;
}

export function dailyCosts(state) {
  const seats = state.seats ?? 6;
  const rent = 18 + state.level * 2 + seats;
  const utilities = 6 + state.stations.reduce((sum, s) => sum + s.level, 0);
  return { rent, utilities, total: rent + utilities };
}

export function chargeDailyCosts(state) {
  const costs = dailyCosts(state);
  state.coins -= costs.total;
  addLedger(state, 'daily_costs', -costs.total, `czynsz ${costs.rent}, media ${costs.utilities}`);
  return costs;
}

export function takeLoan(state, amount) {
  requireCondition(amount > 0 && amount <= 1000, 'bad_loan', 'pożyczka 1..1000');
  requireCondition(state.debt + amount <= 1500, 'debt_limit', 'za dużo długu, chmurka się martwi');
  state.debt += amount;
  state.coins += amount;
  addLedger(state, 'loan', amount, 'pożyczka od babci z sąsiedztwa');
  return { amount, debt: state.debt };
}

export function repayLoan(state, amount) {
  const pay = Math.min(amount, state.debt, state.coins);
  requireCondition(pay > 0, 'bad_repay', 'nie ma czego spłacać');
  state.debt -= pay;
  state.coins -= pay;
  addLedger(state, 'repay', -pay, 'spłata pożyczki');
  return { paid: pay, debt: state.debt };
}

export function applyDailyInterest(state) {
  if (state.debt <= 0) return 0;
  const interest = Math.ceil(state.debt * 0.02);
  state.debt += interest;
  return interest;
}

export function financesSummary(state) {
  const today = state.ledger.filter((entry) => entry.day === state.day);
  const income = today.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
  const expenses = today.filter((e) => e.amount < 0).reduce((s, e) => s - e.amount, 0);
  return {
    coins: state.coins,
    debt: state.debt,
    inventoryValue: inventoryValue(state),
    netWorth: state.coins - state.debt + inventoryValue(state),
    todayIncome: income,
    todayExpenses: expenses,
    todayProfit: income - expenses,
    dailyCosts: dailyCosts(state),
  };
}
