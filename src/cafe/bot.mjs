import { RECIPES, getRecipe, getDecoration, getSupplier } from "./catalog.mjs";
import { availableRecipes, bestSellers, menuHealth, recommendPrice, setPrice, addSpecial, worstSellers } from "./menu.mjs";
import { lowStock, reorderPlan, placeOrder, quoteOrder, bestSupplierFor, expiringSoon, bottleneckIngredients } from "./inventory.mjs";
import { payExpense, financialHealth, marketingCampaign, takeLoan, repayLoan, outstandingDebt } from "./economy.mjs";
import { availableDecorations, buyDecoration, decorStats } from "./simulation.mjs";
import { QUEST_TEMPLATES, suggestNextQuests, startQuest } from "./quests.mjs";
import { money } from "./render.mjs";
import { clamp, roundMoney } from "./rng.mjs";
export const BOT_PERSONALITIES = {
  balanced: { name: "równowaga", priceAggression: 0.5, stockSafety: 12, decorBudgetRatio: 0.08, marketingRatio: 0.02, risk: 0.5 },
  cute: { name: "urok", priceAggression: 0.35, stockSafety: 14, decorBudgetRatio: 0.16, marketingRatio: 0.04, risk: 0.65 },
  profit: { name: "zysk", priceAggression: 0.85, stockSafety: 8, decorBudgetRatio: 0.03, marketingRatio: 0.01, risk: 0.35 },
  cozy: { name: "przytulność", priceAggression: 0.25, stockSafety: 16, decorBudgetRatio: 0.12, marketingRatio: 0.025, risk: 0.45 },
};
export function createBot(personality = "balanced") {
  const config = BOT_PERSONALITIES[personality];
  if (!config) throw new RangeError(`unknown bot personality: ${personality}`);
  return { personality, config, decisions: [], day: 0 };
}
export function analyzeCafe(state) {
  const health = financialHealth(state.economy);
  const menu = menuHealth(state.menu, state.inventory);
  const low = lowStock(state.inventory, 10);
  const expiring = expiringSoon(state.inventory, 2);
  const bottlenecks = bottleneckIngredients(state.inventory, 5);
  const decor = decorStats(state);
  const recent = state.history.slice(-5);
  const avgProfit = recent.length ? recent.reduce((acc, d) => acc + d.profit, 0) / recent.length : 0;
  const avgServed = recent.length ? recent.reduce((acc, d) => acc + d.served, 0) / recent.length : 0;
  const avgLost = recent.length ? recent.reduce((acc, d) => acc + d.lost, 0) / recent.length : 0;
  const issues = [];
  if (menu.coverage < 0.65) issues.push("menu-coverage");
  if (low.length >= 6) issues.push("low-stock");
  if (expiring.length >= 4) issues.push("expiring");
  if (health.cash < 250) issues.push("cash-low");
  if (avgLost > 8) issues.push("losing-customers");
  if (state.economy.reputation < 50) issues.push("reputation-low");
  if (decor.cute < 24) issues.push("not-cute-enough");
  if (avgProfit < 0 && recent.length >= 3) issues.push("unprofitable");
  return { health, menu, low, expiring, bottlenecks, decor, avgProfit: roundMoney(avgProfit), avgServed, avgLost, issues };
}
export function planOrders(state, bot) {
  return reorderPlan(state.inventory, state.salesByRecipe, {
    days: 3, safety: bot.config.stockSafety, elapsedDays: state.history.length,
  });
}
export function executeOrders(state, bot, plan) {
  const actions = [];
  const items = { ...plan.plan };
  if (!Object.keys(items).length) return actions;
  const supplierVotes = {};
  for (const id of Object.keys(items)) {
    const best = bestSupplierFor(id, items[id])[0];
    supplierVotes[best.supplierId] = (supplierVotes[best.supplierId] ?? 0) + 1;
  }
  let supplierId = Object.entries(supplierVotes).sort((a, b) => b[1] - a[1])[0][0];
  const coverage = menuHealth(state.menu, state.inventory).coverage;
  if (coverage < 0.45) supplierId = "night-bakery";
  let quote = quoteOrder(supplierId, items);
  const budget = Math.max(0, state.economy.cash * (0.55 + bot.config.risk * 0.25));
  if (quote.total > budget) {
    const scale = budget / quote.total;
    for (const id of Object.keys(items)) items[id] = Math.max(0, Math.floor(items[id] * scale / 5) * 5);
    for (const id of Object.keys(items)) if (items[id] <= 0) delete items[id];
    quote = quoteOrder(supplierId, items);
  }
  if (!quote.meetsMinimum) {
    supplierId = "night-bakery";
    quote = quoteOrder(supplierId, items);
  }
  if (!quote.meetsMinimum || quote.total > budget) return actions;
  const result = placeOrder(state.inventory, supplierId, items, state.day);
  if (result.ok) {
    payExpense(state.economy, "ingredients", result.quote.total, result.order.id);
    actions.push({ type: "order", supplierId, total: result.quote.total, items, arriveDay: result.order.arriveDay });
  }
  return actions;
}
export function helperPrice(state, bot, recipeId) {
  const recipe = getRecipe(recipeId);
  const current = state.menu.items[recipeId].price;
  const recommended = recommendPrice(state.menu, recipeId, { festivalTag: state.quests.festival?.themeTag });
  const blended = current + (recommended - current) * bot.config.priceAggression;
  // Keep automatic prices close to the catalogue, in steps of 50 groszy.
  return clamp(Math.round(blended * 2), Math.ceil(recipe.price * 0.85 * 2), Math.floor(recipe.price * 1.5 * 2)) / 2;
}
export function tunePrices(state, bot) {
  // Recommendations use menu history, so calculate all of them before changing it.
  const prices = availableRecipes(state.menu).map(({ id }) => [id, helperPrice(state, bot, id)]);
  const actions = [];
  for (const [recipeId, price] of prices) {
    const before = state.menu.items[recipeId].price;
    if (price === before) continue;
    const after = setPrice(state.menu, recipeId, price);
    actions.push({ type: "price", recipeId, before, after });
  }
  return actions;
}
export function chooseSpecial(state, bot) {
  const expiring = expiringSoon(state.inventory, 3);
  if (expiring.length) {
    const expiringIds = new Set(expiring.map((item) => item.id));
    const candidate = RECIPES.filter((recipe) => state.menu.items[recipe.id].available)
      .map((recipe) => ({ recipe, hits: Object.keys(recipe.needs).filter((id) => expiringIds.has(id)).length }))
      .filter((entry) => entry.hits > 0)
      .sort((a, b) => b.hits - a.hits)[0];
    if (candidate) {
      addSpecial(state.menu, candidate.recipe.id, 2, 0.18);
      return { type: "special", recipeId: candidate.recipe.id, reason: "expiring", discount: 0.18 };
    }
  }
  const worst = worstSellers(state.menu, 5).filter((item) => item.sold >= 0);
  if (worst.length && state.history.length >= 2) {
    const recipeId = worst[0].recipeId;
    addSpecial(state.menu, recipeId, 3, bot.personality === "cute" ? 0.2 : 0.12);
    return { type: "special", recipeId, reason: "slow-seller", discount: bot.personality === "cute" ? 0.2 : 0.12 };
  }
  const best = bestSellers(state.menu, 1)[0];
  if (best && best.sold > 0) {
    addSpecial(state.menu, best.recipeId, 2, 0.08);
    return { type: "special", recipeId: best.recipeId, reason: "popular", discount: 0.08 };
  }
  const signature = availableRecipes(state.menu).find((recipe) => recipe.tags.includes("signature"));
  if (!signature) return null;
  addSpecial(state.menu, signature.id, 3, 0.12);
  return { type: "special", recipeId: signature.id, reason: "signature", discount: 0.12 };
}
export function maybeBuyDecoration(state, bot, analysis) {
  const cooldown = bot.personality === "cute" ? 3 : 5;
  if (state.day % cooldown !== 0) return null;
  const budget = state.economy.cash * bot.config.decorBudgetRatio;
  if (budget < 55) return null;
  if (analysis.decor.cute >= 55 && bot.personality !== "cute") return null;
  const candidates = availableDecorations(state)
    .filter((decor) => decor.cost <= Math.max(budget, 90) && decor.cost < state.economy.cash * 0.35)
    .sort((a, b) => (b.cute + b.comfort * 0.7) / b.cost - (a.cute + a.comfort * 0.7) / a.cost);
  if (!candidates.length) return null;
  const chosen = candidates[0];
  const result = buyDecoration(state, chosen.id);
  return result.ok ? { type: "decoration", decorationId: chosen.id, cost: chosen.cost } : null;
}
export function maybeMarketing(state, bot, analysis) {
  if (state.economy.reputation >= 82) return null;
  const spend = Math.round(state.economy.cash * bot.config.marketingRatio);
  if (spend < 25) return null;
  const channel = analysis.decor.cute >= 30 ? "jelonek-photo" : "stamp-rally";
  const result = marketingCampaign(state.economy, spend, channel);
  return result.ok ? { type: "marketing", channel, spend, reach: result.reach } : null;
}
export function manageDebt(state, bot) {
  const actions = [];
  const debt = outstandingDebt(state.economy);
  if (state.economy.cash < 180 && debt < 900) {
    const loan = takeLoan(state.economy, 450);
    if (loan.ok) actions.push({ type: "loan", amount: 450, loanId: loan.loan.id });
  }
  if (state.economy.cash > 1600 && debt > 0) {
    const loan = state.economy.loans.find((item) => item.remaining > 0);
    if (loan) {
      const repayment = repayLoan(state.economy, loan.id, Math.min(loan.remaining, state.economy.cash * 0.25));
      if (repayment.ok) actions.push({ type: "repay", loanId: loan.id, payment: repayment.payment });
    }
  }
  return actions;
}
export function manageQuests(state, bot) {
  const actions = [];
  const suggestions = suggestNextQuests(state.quests, 3);
  for (const suggestion of suggestions) {
    if (state.quests.active.length >= 4) break;
    const started = startQuest(state.quests, suggestion.id, state.day);
    if (started) actions.push({ type: "quest-start", questId: suggestion.id });
  }
  return actions;
}
export function botAct(state, bot) {
  bot.day = state.day;
  const analysis = analyzeCafe(state);
  const actions = [];
  actions.push(...manageDebt(state, bot));
  const plan = planOrders(state, bot);
  actions.push(...executeOrders(state, bot, plan));
  actions.push(...tunePrices(state, bot));
  const special = chooseSpecial(state, bot);
  if (special) actions.push(special);
  const decoration = maybeBuyDecoration(state, bot, analysis);
  if (decoration) actions.push(decoration);
  const marketing = maybeMarketing(state, bot, analysis);
  if (marketing) actions.push(marketing);
  actions.push(...manageQuests(state, bot));
  const decision = { day: state.day, personality: bot.personality, issues: analysis.issues, actions };
  bot.decisions.push(decision);
  return decision;
}
export function botRunDays(state, bot, days, runDayFn) {
  const results = [];
  for (let i = 0; i < days; i += 1) {
    botAct(state, bot);
    results.push(runDayFn(state));
  }
  return results;
}
export function evaluateBot(bot, state) {
  const totalActions = bot.decisions.reduce((acc, decision) => acc + decision.actions.length, 0);
  const orders = bot.decisions.flatMap((d) => d.actions).filter((a) => a.type === "order");
  const orderSpend = orders.reduce((acc, action) => acc + action.total, 0);
  const health = financialHealth(state.economy);
  return {
    personality: bot.personality,
    daysActed: bot.decisions.length,
    totalActions,
    orders: orders.length,
    orderSpend: roundMoney(orderSpend),
    cash: state.economy.cash,
    reputation: state.economy.reputation,
    healthScore: health.score,
    served: state.counters.served,
    lost: state.counters.lost,
  };
}
export function comparePersonalities(results) {
  return [...results].sort((a, b) => {
    const scoreA = a.cash + a.reputation * 18 + a.served * 4 - a.lost * 6;
    const scoreB = b.cash + b.reputation * 18 + b.served * 4 - b.lost * 6;
    return scoreB - scoreA;
  }).map((result, index) => ({ rank: index + 1, ...result, score: Math.round(result.cash + result.reputation * 18 + result.served * 4 - result.lost * 6) }));
}
const issueNames = {
  "menu-coverage": "brak składników do części dań", "low-stock": "małe zapasy",
  expiring: "krótkie terminy ważności", "cash-low": "mało gotówki",
  "losing-customers": "goście odchodzą", "reputation-low": "niska reputacja",
  "not-cute-enough": "mało dekoracji", unprofitable: "straty",
};
export function explainDecision(decision) {
  const lines = [`dzień ${decision.day} · pomocnik — ${BOT_PERSONALITIES[decision.personality].name}`];
  if (decision.issues.length) lines.push(decision.issues.map((id) => issueNames[id]).join(", "));
  for (const action of decision.actions) {
    if (action.type === "order") lines.push(`zamówienie — ${getSupplier(action.supplierId).name} · ${money(action.total)}`);
    else if (action.type === "price") lines.push(`${getRecipe(action.recipeId).name} · ${money(action.before)} → ${money(action.after)}`);
    else if (action.type === "special") lines.push(`promocja — ${getRecipe(action.recipeId).name} −${Math.round(action.discount * 100)}%`);
    else if (action.type === "decoration") lines.push(`${getDecoration(action.decorationId).name} · ${money(action.cost)}`);
    else if (action.type === "marketing") lines.push(`reklama · ${money(action.spend)}`);
    else if (action.type === "loan") lines.push(`pożyczka · ${money(action.amount)}`);
    else if (action.type === "repay") lines.push(`spłata · ${money(action.payment)}`);
    else if (action.type === "quest-start") lines.push(`zadanie — ${QUEST_TEMPLATES.find((q) => q.id === action.questId)?.name}`);
  }
  return lines.join("\n");
}
export function botAdvice(state, bot) {
  const analysis = analyzeCafe(state);
  const advice = [];
  if (analysis.issues.includes("menu-coverage")) advice.push("zamów składniki, bo część menu nie da się ugotować");
  if (analysis.issues.includes("expiring")) advice.push("zrób promocję na dania ze składników bliskich końca ważności");
  if (analysis.issues.includes("losing-customers")) advice.push("kolejka jest za długa: uprość menu albo dodaj komfortowe miejsca");
  if (analysis.issues.includes("not-cute-enough")) advice.push("dokup dekorację chmurkową albo jelonka");
  if (analysis.issues.includes("cash-low")) advice.push("ogranicz wydatki i rozważ małą pożyczkę");
  if (analysis.issues.includes("unprofitable")) advice.push("podnieś ceny bestsellerów i tnij marnotrawstwo");
  if (!advice.length) advice.push("kawiarnia płynie spokojnie jak chmurka (´▽`)");
  return { personality: bot.personality, issues: analysis.issues, advice, clampCheck: clamp(analysis.health.score, 0, 100) };
}
