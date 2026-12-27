import { RECIPES, CUSTOMER_ARCHETYPES, recipe, recipesForLevel } from './data.mjs';
import { menuPrice, canCookRecipe, missingIngredients, ingredientPrice, financesSummary } from './economy.mjs';
import { trafficRate } from './engine.mjs';
import { clamp, round2, movingAverage } from './util.mjs';

export function demandWeight(state, recipeId) {
  const def = recipe(recipeId);
  let weight = 1;
  if (def.id === 'sata_andagi') weight += 1.6;
  for (const arch of CUSTOMER_ARCHETYPES) {
    const shared = def.tags.filter((tag) => arch.likes.includes(tag)).length;
    weight += shared * 0.14;
  }
  if (state.festival && def.tags.some((t) => state.festival.boostTags.includes(t))) weight += 2.5;
  if (state.weather.id === 'rainy' && def.tags.includes('warm')) weight += 1.2;
  if (state.weather.id === 'sunny' && def.tags.includes('cold')) weight += 1.2;
  if (state.weather.id === 'snowy' && def.tags.includes('warm')) weight += 1.5;
  if (state.weather.id === 'cloudy' && def.tags.includes('cloud')) weight += 1.1;
  const price = menuPrice(state, recipeId);
  weight *= clamp(30 / Math.max(8, price), 0.35, 1.6);
  const servedBefore = state.stats.servedByRecipe[recipeId] ?? 0;
  weight *= 1 + Math.min(0.5, servedBefore * 0.01);
  return weight;
}

export function forecastDemand(state, horizonTicks = 600) {
  const available = recipesForLevel(state.level);
  const weights = available.map((def) => ({ recipeId: def.id, weight: demandWeight(state, def.id) }));
  const totalWeight = weights.reduce((sum, entry) => sum + entry.weight, 0);
  const expectedCustomers = trafficRate(state) * horizonTicks / 85;
  return weights
    .map((entry) => ({
      recipeId: entry.recipeId,
      name: recipe(entry.recipeId).name,
      station: recipe(entry.recipeId).station,
      share: round2(entry.weight / totalWeight),
      expectedOrders: round2(expectedCustomers * entry.weight / totalWeight),
      price: menuPrice(state, entry.recipeId),
      canCookNow: canCookRecipe(state, entry.recipeId),
    }))
    .sort((a, b) => b.expectedOrders - a.expectedOrders);
}

export function expectedProfitAtPrice(state, recipeId, priceFactor) {
  const def = recipe(recipeId);
  const basePrice = menuPrice(state, recipeId);
  const price = basePrice * priceFactor;
  const ingredientCost = Object.entries(def.ingredients)
    .reduce((sum, [ingId, qty]) => sum + ingredientPrice(state, ingId) * qty, 0);
  const demandElasticity = 1.35;
  const demandFactor = Math.pow(1 / priceFactor, demandElasticity);
  const baseDemand = demandWeight(state, recipeId);
  const expectedOrders = baseDemand * demandFactor;
  const margin = price - ingredientCost;
  return {
    recipeId,
    priceFactor: round2(priceFactor),
    price: Math.round(price),
    ingredientCost,
    margin: round2(margin),
    expectedOrders: round2(expectedOrders),
    expectedProfit: round2(margin * expectedOrders),
  };
}

export function optimizePrice(state, recipeId) {
  let best = null;
  for (let factor = 0.6; factor <= 2.21; factor += 0.05) {
    const candidate = expectedProfitAtPrice(state, recipeId, factor);
    if (!best || candidate.expectedProfit > best.expectedProfit) best = candidate;
  }
  const current = expectedProfitAtPrice(state, recipeId, 1);
  return { ...best, currentProfit: current.expectedProfit, gain: round2(best.expectedProfit - current.expectedProfit) };
}

export function optimizeMenuPrices(state, limit = 10) {
  return recipesForLevel(state.level)
    .map((def) => optimizePrice(state, def.id))
    .sort((a, b) => b.gain - a.gain)
    .slice(0, limit);
}

export function stationLoadForecast(state, horizonTicks = 600) {
  const forecast = forecastDemand(state, horizonTicks);
  const load = {};
  for (const station of state.stations) {
    load[station.id] = { stationId: station.id, name: station.name, slots: station.slots, cookTicks: 0, orders: 0, utilization: 0 };
  }
  for (const entry of forecast) {
    const def = recipe(entry.recipeId);
    load[entry.station].cookTicks += entry.expectedOrders * def.cookTime;
    load[entry.station].orders += entry.expectedOrders;
  }
  for (const entry of Object.values(load)) {
    entry.cookTicks = Math.round(entry.cookTicks);
    entry.orders = round2(entry.orders);
    entry.utilization = round2(entry.cookTicks / Math.max(1, horizonTicks * entry.slots));
  }
  return Object.values(load).sort((a, b) => b.utilization - a.utilization);
}

export function bottleneckReport(state) {
  const loads = stationLoadForecast(state);
  const bottleneck = loads[0];
  const advice = [];
  if (bottleneck.utilization > 0.85) advice.push(`${bottleneck.name} będzie wąskim gardłem, rozważ ulepszenie`);
  if (bottleneck.utilization < 0.3) advice.push('kuchnia ma zapas mocy, można przyjąć więcej gości');
  const missing = {};
  for (const entry of forecastDemand(state).slice(0, 8)) {
    for (const [ingId, qty] of Object.entries(missingIngredients(state, entry.recipeId, Math.ceil(entry.expectedOrders)))) {
      missing[ingId] = (missing[ingId] ?? 0) + qty;
    }
  }
  const shortages = Object.entries(missing)
    .map(([ingId, qty]) => ({ ingredientId: ingId, qty, cost: ingredientPrice(state, ingId) * qty }))
    .sort((a, b) => b.cost - a.cost);
  if (shortages.length) advice.push(`największy brak: ${shortages[0].ingredientId} x${shortages[0].qty}`);
  return { loads, bottleneck, shortages, advice };
}

export function prepPlan(state, budget = state.coins) {
  const forecast = forecastDemand(state);
  const candidates = forecast.map((entry) => {
    const def = recipe(entry.recipeId);
    const cost = Object.entries(def.ingredients)
      .reduce((sum, [ingId, qty]) => sum + ingredientPrice(state, ingId) * qty, 0);
    const profitPerTick = (entry.price - cost) / def.cookTime;
    return { ...entry, cost, profitPerTick: round2(profitPerTick), cookTime: def.cookTime };
  }).sort((a, b) => b.profitPerTick * b.expectedOrders - a.profitPerTick * a.expectedOrders);
  const plan = {};
  let spent = 0;
  for (const candidate of candidates) {
    const servings = Math.max(0, Math.floor(candidate.expectedOrders));
    if (servings === 0) continue;
    const missing = missingIngredients(state, candidate.recipeId, servings);
    const missingCost = Object.entries(missing)
      .reduce((sum, [ingId, qty]) => sum + ingredientPrice(state, ingId) * qty, 0);
    if (spent + missingCost <= budget) {
      plan[candidate.recipeId] = servings;
      spent += missingCost;
    }
  }
  return { plan, estimatedSpend: spent, candidates: candidates.slice(0, 8) };
}

export function customerSegmentReport(state) {
  return CUSTOMER_ARCHETYPES.map((arch) => {
    const served = state.stats.servedByArchetype[arch.id] ?? 0;
    const regular = state.regulars[arch.id] ?? { visits: 0, happiness: 0 };
    return {
      archetypeId: arch.id,
      name: arch.name,
      kind: arch.kind,
      served,
      visits: regular.visits,
      happiness: regular.happiness,
      likes: [...arch.likes],
      tipFactor: arch.tipFactor,
    };
  }).sort((a, b) => b.served - a.served);
}

export function salesHistory(state) {
  const byDay = new Map();
  for (const entry of state.ledger) {
    if (!byDay.has(entry.day)) byDay.set(entry.day, { day: entry.day, income: 0, expenses: 0 });
    const bucket = byDay.get(entry.day);
    if (entry.amount > 0) bucket.income += entry.amount;
    else bucket.expenses -= entry.amount;
  }
  return [...byDay.values()]
    .sort((a, b) => a.day - b.day)
    .map((bucket) => ({ ...bucket, profit: bucket.income - bucket.expenses }));
}

export function breakEvenAnalysis(state) {
  const finances = financesSummary(state);
  const avgDishPrice = state.stats.served
    ? state.stats.earned / state.stats.served
    : 22;
  const avgMarginRatio = 0.55;
  const dishesNeeded = Math.ceil(finances.dailyCosts.total / Math.max(1, avgDishPrice * avgMarginRatio));
  const history = salesHistory(state);
  const avgProfit = movingAverage(history.map((h) => h.profit), 7);
  return {
    dailyCosts: finances.dailyCosts.total,
    avgDishPrice: round2(avgDishPrice),
    dishesNeededPerDay: dishesNeeded,
    servedToday: state.stats.earnedToday > 0 ? Math.round(state.stats.earnedToday / avgDishPrice) : 0,
    avgDailyProfit: round2(avgProfit),
    daysOfRunway: avgProfit < 0 ? Math.floor(state.coins / Math.max(1, -avgProfit)) : Infinity,
    netWorth: finances.netWorth,
  };
}

export function menuDiversity(state) {
  const available = recipesForLevel(state.level);
  const tags = {};
  const stations = {};
  for (const def of available) {
    stations[def.station] = (stations[def.station] ?? 0) + 1;
    for (const tag of def.tags) tags[tag] = (tags[tag] ?? 0) + 1;
  }
  const servedKinds = Object.keys(state.stats.servedByRecipe).length;
  return {
    unlocked: available.length,
    total: RECIPES.length,
    tags,
    stations,
    servedKinds,
    diversityRatio: round2(servedKinds / Math.max(1, available.length)),
  };
}

export function dailyReport(state) {
  return {
    day: state.day,
    season: state.season,
    weather: state.weather.name,
    finances: financesSummary(state),
    breakEven: breakEvenAnalysis(state),
    forecastTop: forecastDemand(state).slice(0, 5),
    bottleneck: bottleneckReport(state).bottleneck,
    segments: customerSegmentReport(state).slice(0, 5),
    diversity: menuDiversity(state),
  };
}
