import { RECIPES, getRecipe, recipeCuteness, recipeIngredientCost } from "./catalog.mjs";
import { clamp, roundMoney, summarize, movingAverage, exponentialAverage } from "./rng.mjs";
import { segmentCustomers } from "./customers.mjs";
import { profitStats } from "./economy.mjs";
export function dailySeries(state, field) {
  return state.history.map((day) => day[field] ?? 0);
}
export function trendReport(state) {
  const profits = dailySeries(state, "profit");
  const served = dailySeries(state, "served");
  const satisfaction = state.history.map((day) => day.averageSatisfaction).filter((value) => value !== null);
  const slope = (values) => {
    if (values.length < 2) return 0;
    const n = values.length;
    const meanX = (n - 1) / 2;
    const meanY = values.reduce((a, b) => a + b, 0) / n;
    let numerator = 0;
    let denominator = 0;
    values.forEach((value, index) => {
      numerator += (index - meanX) * (value - meanY);
      denominator += (index - meanX) ** 2;
    });
    return denominator ? numerator / denominator : 0;
  };
  return {
    days: state.history.length,
    profit: { ...summarize(profits), slope: roundMoney(slope(profits)), movingAverage: movingAverage(profits, 3).map(roundMoney) },
    served: { ...summarize(served), slope: Math.round(slope(served) * 100) / 100 },
    satisfaction: summarize(satisfaction),
    reputationEnd: state.economy.reputation,
    cashEnd: state.economy.cash,
  };
}
export function recipeAnalytics(state) {
  const rows = RECIPES.map((recipe) => {
    const item = state.menu.items[recipe.id];
    const cost = recipeIngredientCost(recipe);
    const margin = item.price - cost;
    return {
      recipeId: recipe.id,
      name: recipe.name,
      station: recipe.station,
      sold: item.sold,
      revenue: item.revenue,
      price: item.price,
      cost,
      margin: roundMoney(margin),
      marginRatio: Math.round((margin / item.price) * 1000) / 1000,
      contribution: roundMoney(margin * item.sold),
      cuteness: Math.round(recipeCuteness(recipe) * 100) / 100,
      rating: item.ratingCount ? Math.round((item.ratingSum / item.ratingCount) * 100) / 100 : null,
      available: item.available,
    };
  });
  return rows.sort((a, b) => b.contribution - a.contribution);
}
export function stationAnalytics(state) {
  const stations = {};
  for (const row of recipeAnalytics(state)) {
    stations[row.station] = stations[row.station] ?? { station: row.station, sold: 0, revenue: 0, contribution: 0, recipes: 0 };
    stations[row.station].sold += row.sold;
    stations[row.station].revenue = roundMoney(stations[row.station].revenue + row.revenue);
    stations[row.station].contribution = roundMoney(stations[row.station].contribution + row.contribution);
    stations[row.station].recipes += 1;
  }
  const totalSold = Object.values(stations).reduce((acc, station) => acc + station.sold, 0);
  for (const station of Object.values(stations)) station.share = totalSold ? Math.round((station.sold / totalSold) * 1000) / 1000 : 0;
  return Object.values(stations).sort((a, b) => b.sold - a.sold);
}
export function tagAnalytics(state) {
  const tags = {};
  for (const recipe of RECIPES) {
    const sold = state.salesByRecipe[recipe.id] ?? 0;
    for (const tag of recipe.tags) {
      tags[tag] = tags[tag] ?? { tag, sold: 0, recipes: 0 };
      tags[tag].sold += sold;
      tags[tag].recipes += 1;
    }
  }
  return Object.values(tags).sort((a, b) => b.sold - a.sold);
}
export function customerAnalytics(state) {
  const all = state.customers;
  const segments = segmentCustomers(all);
  const stampTotal = Object.values(state.stampCards).reduce((acc, card) => acc + card.totalStamps, 0);
  const rewards = Object.values(state.stampCards).reduce((acc, card) => acc + card.rewardsClaimed, 0);
  const reviewStats = summarize(state.reviews.map((review) => review.satisfaction));
  return {
    trackedCustomersToday: all.length,
    segments,
    stampCards: Object.keys(state.stampCards).length,
    stampTotal,
    stampRewards: rewards,
    reviews: state.reviews.length,
    reviewStats,
    servedTotal: state.counters.served,
    lostTotal: state.counters.lost,
    conversion: state.counters.served + state.counters.lost ? Math.round((state.counters.served / (state.counters.served + state.counters.lost)) * 1000) / 1000 : 0,
  };
}
export function cohortRetention(state) {
  const byVisits = {};
  for (const card of Object.values(state.stampCards)) {
    const bucket = card.totalStamps >= 16 ? "loyal" : card.totalStamps >= 8 ? "regular" : card.totalStamps >= 3 ? "returning" : "new";
    byVisits[bucket] = (byVisits[bucket] ?? 0) + 1;
  }
  const total = Object.values(byVisits).reduce((a, b) => a + b, 0);
  const shares = {};
  for (const [bucket, count] of Object.entries(byVisits)) shares[bucket] = total ? Math.round((count / total) * 1000) / 1000 : 0;
  return { counts: byVisits, shares, total };
}
export function forecastNextDays(state, days = 7) {
  const profits = dailySeries(state, "profit");
  const served = dailySeries(state, "served");
  const profitEma = exponentialAverage(profits, 0.35);
  const servedEma = exponentialAverage(served, 0.35);
  const baseProfit = profitEma.length ? profitEma[profitEma.length - 1] : 35;
  const baseServed = servedEma.length ? servedEma[servedEma.length - 1] : 32;
  const rows = [];
  let cash = state.economy.cash;
  for (let i = 1; i <= days; i += 1) {
    const weekendBoost = (state.day + i) % 7 === 0 ? 1.18 : 1;
    const profit = baseProfit * weekendBoost;
    cash = roundMoney(cash + profit);
    rows.push({ day: state.day + i - 1, expectedServed: Math.round(baseServed * weekendBoost), expectedProfit: roundMoney(profit), expectedCash: cash });
  }
  return { baseProfit: roundMoney(baseProfit), baseServed: Math.round(baseServed * 10) / 10, rows };
}
export function anomalyDays(state) {
  const profits = dailySeries(state, "profit");
  const stats = summarize(profits);
  if (stats.count < 4) return [];
  const mean = stats.mean;
  const variance = profits.reduce((acc, value) => acc + (value - mean) ** 2, 0) / profits.length;
  const deviation = Math.sqrt(variance) || 1;
  return state.history
    .map((day) => ({ day: day.day, profit: day.profit, z: Math.round(((day.profit - mean) / deviation) * 100) / 100, served: day.served, lost: day.lost }))
    .filter((row) => Math.abs(row.z) >= 1.6);
}
export function menuEngineering(state) {
  const rows = recipeAnalytics(state).filter((row) => row.available);
  const soldStats = summarize(rows.map((row) => row.sold));
  const marginStats = summarize(rows.map((row) => row.marginRatio));
  return rows.map((row) => {
    const popular = row.sold >= soldStats.median;
    const profitable = row.marginRatio >= marginStats.median;
    let quadrant = "dog";
    if (popular && profitable) quadrant = "star";
    else if (popular && !profitable) quadrant = "plowhorse";
    else if (!popular && profitable) quadrant = "puzzle";
    return { recipeId: row.recipeId, quadrant, sold: row.sold, marginRatio: row.marginRatio, advice: adviceForQuadrant(quadrant) };
  });
}
export function adviceForQuadrant(quadrant) {
  if (quadrant === "star") return "promuj i pilnuj składników";
  if (quadrant === "plowhorse") return "lekko podnieś cenę albo obniż koszt";
  if (quadrant === "puzzle") return "daj special i opowiedz o nim gościom";
  return "rozważ wycofanie albo głęboki special";
}
export function priceSensitivityReport(state) {
  return recipeAnalytics(state).slice(0, 10).map((row) => {
    const recipe = getRecipe(row.recipeId);
    const priceGap = (row.price - recipe.price) / recipe.price;
    return {
      recipeId: row.recipeId,
      priceGapPercent: Math.round(priceGap * 1000) / 10,
      sold: row.sold,
      rating: row.rating,
      signal: priceGap > 0.18 && (row.rating ?? 4) < 3.8 ? "za drogo" : priceGap < -0.12 && row.sold > 20 ? "można podnieść" : "spokojnie",
    };
  });
}
export function wasteReport(state) {
  const byIngredient = {};
  for (const item of state.inventory.waste) {
    byIngredient[item.id] = byIngredient[item.id] ?? { id: item.id, qty: 0, value: 0 };
    byIngredient[item.id].qty += item.qty;
    byIngredient[item.id].value = roundMoney(byIngredient[item.id].value + item.value);
  }
  const rows = Object.values(byIngredient).sort((a, b) => b.value - a.value);
  return { rows, totalValue: roundMoney(rows.reduce((acc, row) => acc + row.value, 0)), totalQty: rows.reduce((acc, row) => acc + row.qty, 0) };
}
export function questAnalytics(state) {
  return {
    active: state.quests.active.map((quest) => ({ id: quest.id, percent: Math.round(clamp(quest.progress / quest.target, 0, 1) * 100) })),
    completed: state.quests.completed.map((quest) => quest.id),
    achievements: [...state.quests.achievementsUnlocked],
    festivalHistory: [...state.quests.festivalHistory],
    counters: { ...state.quests.counters },
  };
}
export function fullReport(state) {
  return {
    day: state.day,
    cash: state.economy.cash,
    reputation: state.economy.reputation,
    trend: trendReport(state),
    recipes: recipeAnalytics(state).slice(0, 8),
    stations: stationAnalytics(state),
    tags: tagAnalytics(state).slice(0, 8),
    customers: customerAnalytics(state),
    forecast: forecastNextDays(state, 7),
    anomalies: anomalyDays(state),
    menuEngineering: menuEngineering(state),
    waste: wasteReport(state),
    quests: questAnalytics(state),
    profit: profitStats(state.economy),
  };
}
export function reportText(state) {
  const report = fullReport(state);
  const lines = [];
  lines.push(`raport kawiarni — dzień ${report.day}`);
  lines.push(`kasa ${report.cash} zł, reputacja ${report.reputation}`);
  lines.push(`obsłużeni łącznie ${report.customers.servedTotal}, utraceni ${report.customers.lostTotal}, konwersja ${report.customers.conversion}`);
  lines.push(`pieczątki ${report.customers.stampTotal}, karty ${report.customers.stampCards}`);
  lines.push("top przepisy:");
  for (const row of report.recipes.slice(0, 5)) lines.push(`  ${row.name}: ${row.sold} szt, wkład ${row.contribution} zł`);
  lines.push("stacje:");
  for (const station of report.stations) lines.push(`  ${station.station}: ${station.sold} (${Math.round(station.share * 100)}%)`);
  lines.push(`prognoza 7 dni: kasa ${report.forecast.rows.at(-1)?.expectedCash ?? report.cash} zł`);
  if (report.waste.totalQty) lines.push(`marnotrawstwo: ${report.waste.totalQty} szt, ${report.waste.totalValue} zł`);
  return lines.join("\n");
}
export function compareRuns(a, b) {
  const score = (state) => state.economy.cash + state.economy.reputation * 16 + state.counters.served * 4 - state.counters.lost * 7;
  return {
    a: { cash: a.economy.cash, reputation: a.economy.reputation, served: a.counters.served, lost: a.counters.lost, score: Math.round(score(a)) },
    b: { cash: b.economy.cash, reputation: b.economy.reputation, served: b.counters.served, lost: b.counters.lost, score: Math.round(score(b)) },
    winner: score(a) === score(b) ? "tie" : score(a) > score(b) ? "a" : "b",
  };
}
export function weeklyDigest(state) {
  const weeks = [];
  for (let start = 0; start < state.history.length; start += 7) {
    const chunk = state.history.slice(start, start + 7);
    weeks.push({
      week: weeks.length + 1,
      days: chunk.length,
      served: chunk.reduce((acc, day) => acc + day.served, 0),
      lost: chunk.reduce((acc, day) => acc + day.lost, 0),
      profit: roundMoney(chunk.reduce((acc, day) => acc + day.profit, 0)),
      averageSatisfaction: chunk.some((day) => day.averageSatisfaction !== null)
        ? Math.round((chunk.filter((day) => day.averageSatisfaction !== null).reduce((acc, day) => acc + day.averageSatisfaction, 0) / chunk.filter((day) => day.averageSatisfaction !== null).length) * 100) / 100
        : null,
      festivals: [...new Set(chunk.map((day) => day.festival).filter(Boolean))],
      events: chunk.map((day) => day.event).filter(Boolean),
    });
  }
  return weeks;
}
export function compareWeeks(state) {
  const weeks = weeklyDigest(state);
  if (weeks.length < 2) return { weeks, delta: null };
  const current = weeks[weeks.length - 1];
  const previous = weeks[weeks.length - 2];
  return {
    weeks,
    delta: {
      served: current.served - previous.served,
      lost: current.lost - previous.lost,
      profit: roundMoney(current.profit - previous.profit),
      satisfaction: current.averageSatisfaction !== null && previous.averageSatisfaction !== null
        ? Math.round((current.averageSatisfaction - previous.averageSatisfaction) * 100) / 100
        : null,
    },
  };
}
export function bottleneckAdvice(state) {
  const stations = stationAnalytics(state);
  const advice = [];
  const busiest = stations[0];
  if (busiest && busiest.share > 0.55) advice.push(`stacja ${busiest.station} dźwiga ${Math.round(busiest.share * 100)}% sprzedaży: promuj inne stacje albo zatrudnij pomoc`);
  const quiet = stations[stations.length - 1];
  if (quiet && quiet.share < 0.08 && state.counters.served > 60) advice.push(`stacja ${quiet.station} prawie śpi: daj jej special`);
  const waste = wasteReport(state);
  if (waste.totalValue > 120) advice.push(`marnotrawstwo kosztowało ${waste.totalValue} zł: zamawiaj mniej świeżych składników`);
  const customers = customerAnalytics(state);
  if (customers.conversion < 0.82 && state.counters.served > 40) advice.push("dużo gości odchodzi: skróć kolejkę, dodaj komfort albo uprość menu");
  if (state.economy.reputation >= 88) advice.push("reputacja jest wysoka: możesz lekko podnieść ceny bestsellerów");
  if (!advice.length) advice.push("kawiarnia działa równomiernie, jak chmurka na bezwietrznym niebie");
  return advice;
}
export function digestText(state) {
  const comparison = compareWeeks(state);
  const lines = [`digest kawiarni, dzień ${state.day}`];
  for (const week of comparison.weeks) {
    lines.push(`tydzień ${week.week}: obsłużeni ${week.served}, utraceni ${week.lost}, zysk ${week.profit} zł, ocena ${week.averageSatisfaction ?? "-"}`);
    if (week.festivals.length) lines.push(`  festiwale: ${week.festivals.join(", ")}`);
    if (week.events.length) lines.push(`  wydarzenia: ${week.events.join(", ")}`);
  }
  if (comparison.delta) lines.push(`zmiana tydzień do tygodnia: obsłużeni ${comparison.delta.served}, zysk ${comparison.delta.profit} zł`);
  lines.push("rady:");
  for (const advice of bottleneckAdvice(state)) lines.push(`  - ${advice}`);
  return lines.join("\n");
}
