import { clamp, roundMoney, summarize } from "./rng.mjs";
export function createEconomy(startingCash = 1200) {
  return {
    cash: startingCash,
    ledger: [],
    day: 1,
    rentPerDay: 85,
    utilitiesPerDay: 22,
    taxRate: 0.08,
    reputation: 62,
    loans: [],
    nextLoan: 1,
    daily: [],
    priceIndex: 1,
  };
}
export function post(economy, type, amount, note = "", day = economy.day) {
  const entry = { day, type, amount: roundMoney(amount), note, balanceAfter: roundMoney(economy.cash + amount) };
  economy.cash = entry.balanceAfter;
  economy.ledger.push(entry);
  return entry;
}
export function recordSaleEconomy(economy, price, tip = 0, recipeId = "") {
  post(economy, "sale", price, recipeId);
  if (tip > 0) post(economy, "tip", tip, recipeId);
  return economy.cash;
}
export function payExpense(economy, type, amount, note = "") {
  return post(economy, type, -Math.abs(amount), note);
}
export function ledgerByType(economy, type) {
  return economy.ledger.filter((entry) => entry.type === type);
}
export function sumByType(economy, type, day = null) {
  return roundMoney(economy.ledger.filter((e) => e.type === type && (day === null || e.day === day)).reduce((acc, e) => acc + e.amount, 0));
}
export function dayTotals(economy, day = economy.day) {
  const entries = economy.ledger.filter((entry) => entry.day === day);
  // Loan proceeds and repayments change cash but are not operating profit.
  let income = 0, expenses = 0, financing = 0;
  for (const { type, amount } of entries) {
    if (type === "loan" || type === "loan-repayment") financing += amount;
    else if (amount > 0) income += amount;
    else expenses += amount;
  }
  return {
    day,
    financing: roundMoney(financing),
    income: roundMoney(income),
    expenses: roundMoney(expenses),
    profit: roundMoney(income + expenses),
    sales: sumByType(economy, "sale", day),
    tips: sumByType(economy, "tip", day),
    ingredients: sumByType(economy, "ingredients", day),
    wages: sumByType(economy, "wages", day),
    entries: entries.length,
  };
}
export function closeDay(economy, context = {}) {
  const wages = context.wages ?? 0;
  if (wages > 0) payExpense(economy, "wages", wages, "staff");
  payExpense(economy, "rent", economy.rentPerDay, "daily rent");
  payExpense(economy, "utilities", economy.utilitiesPerDay, "utilities");
  const totalsBeforeTax = dayTotals(economy, economy.day);
  const taxable = Math.max(0, totalsBeforeTax.sales + totalsBeforeTax.tips);
  const tax = roundMoney(taxable * economy.taxRate);
  if (tax > 0) payExpense(economy, "tax", tax, "sales tax");
  for (const loan of economy.loans) {
    if (loan.remaining > 0) {
      const interest = roundMoney(loan.remaining * loan.dailyRate);
      loan.remaining = roundMoney(loan.remaining + interest);
      loan.accruedInterest = roundMoney((loan.accruedInterest ?? 0) + interest);
    }
  }
  const totals = dayTotals(economy, economy.day);
  const summary = { ...totals, tax, cash: economy.cash, reputation: economy.reputation, served: context.served ?? 0, lost: context.lost ?? 0 };
  economy.daily.push(summary);
  economy.day += 1;
  return summary;
}
export function takeLoan(economy, amount, dailyRate = 0.004, termDays = 30) {
  if (!(amount > 0)) return { ok: false, reason: "amount" };
  const maxLoan = 500 + economy.reputation * 18;
  const outstanding = economy.loans.reduce((acc, loan) => acc + loan.remaining, 0);
  if (outstanding + amount > maxLoan) return { ok: false, reason: "credit-limit", maxLoan, outstanding };
  const loan = { id: `loan-${economy.nextLoan}`, principal: amount, remaining: amount, dailyRate, termDays, takenDay: economy.day, dueDay: economy.day + termDays, accruedInterest: 0 };
  economy.nextLoan += 1;
  economy.loans.push(loan);
  post(economy, "loan", amount, loan.id);
  return { ok: true, loan };
}
export function repayLoan(economy, loanId, amount) {
  const loan = economy.loans.find((item) => item.id === loanId);
  if (!loan || loan.remaining <= 0) return { ok: false, reason: "no-loan" };
  const payment = roundMoney(Math.min(amount, loan.remaining, Math.max(0, economy.cash)));
  if (payment <= 0) return { ok: false, reason: "no-cash" };
  loan.remaining = roundMoney(loan.remaining - payment);
  payExpense(economy, "loan-repayment", payment, loanId);
  if (loan.remaining === 0) economy.reputation = clamp(economy.reputation + 2, 0, 100);
  return { ok: true, payment, remaining: loan.remaining };
}
export function outstandingDebt(economy) {
  return roundMoney(economy.loans.reduce((acc, loan) => acc + loan.remaining, 0));
}
export function updateReputation(economy, satisfactionAverage, served, lost) {
  let delta = 0;
  if (satisfactionAverage !== null && satisfactionAverage !== undefined) delta += (satisfactionAverage - 3.6) * 1.15;
  if (served + lost > 0) delta -= (lost / (served + lost)) * 7;
  if (served >= 45) delta += 1.2;
  if (served === 0) delta -= 2;
  economy.reputation = Math.round(clamp(economy.reputation + delta, 0, 100) * 10) / 10;
  return economy.reputation;
}
export function reputationFactor(economy) {
  return 0.68 + (economy.reputation / 100) * 0.52;
}
export function reputationLabel(reputation) {
  if (reputation >= 90) return "legendarna chmurkowa kawiarnia";
  if (reputation >= 75) return "bardzo lubiana";
  if (reputation >= 58) return "przyjemna i znana";
  if (reputation >= 40) return "trochę zapomniana";
  if (reputation >= 22) return "ma kłopoty";
  return "prawie pusta";
}
export function priceElasticity(priceChangePercent, baseDemand = 100) {
  const elasticity = -1.35;
  const demand = baseDemand * Math.pow(1 + priceChangePercent, elasticity);
  const revenueBefore = baseDemand;
  const revenueAfter = demand * (1 + priceChangePercent);
  return {
    demand: Math.round(demand * 10) / 10,
    demandChangePercent: Math.round(((demand - baseDemand) / baseDemand) * 1000) / 10,
    revenueIndex: Math.round((revenueAfter / revenueBefore) * 1000) / 1000,
  };
}
export function breakEven(fixedCosts, averagePrice, averageCost) {
  const contribution = averagePrice - averageCost;
  if (contribution <= 0) return { customers: Infinity, contribution };
  return { customers: Math.ceil(fixedCosts / contribution), contribution: roundMoney(contribution) };
}
export function forecastCash(economy, days = 7, assumptions = {}) {
  const recent = economy.daily.slice(-7);
  const avgProfit = recent.length ? recent.reduce((acc, d) => acc + d.profit, 0) / recent.length : (assumptions.dailyProfit ?? 40);
  const growth = assumptions.growth ?? 0.01;
  const rows = [];
  let cash = economy.cash;
  for (let i = 1; i <= days; i += 1) {
    const profit = avgProfit * Math.pow(1 + growth, i) + (assumptions.extraDaily ?? 0);
    cash = roundMoney(cash + profit);
    rows.push({ day: economy.day + i - 1, profit: roundMoney(profit), cash });
  }
  return { averageDailyProfit: roundMoney(avgProfit), rows, endingCash: cash, solvent: rows.every((row) => row.cash >= 0) };
}
export function cashRunway(economy) {
  const recent = economy.daily.slice(-7);
  if (!recent.length) return { days: Infinity, averageDailyProfit: 0 };
  const avg = recent.reduce((acc, d) => acc + d.profit, 0) / recent.length;
  if (avg >= 0) return { days: Infinity, averageDailyProfit: roundMoney(avg) };
  return { days: Math.floor(economy.cash / Math.abs(avg)), averageDailyProfit: roundMoney(avg) };
}
export function profitStats(economy) {
  const profits = economy.daily.map((day) => day.profit);
  const stats = summarize(profits);
  return {
    ...stats,
    mean: roundMoney(stats.mean),
    median: roundMoney(stats.median),
    bestDay: economy.daily.length ? economy.daily.reduce((a, b) => (b.profit > a.profit ? b : a)) : null,
    worstDay: economy.daily.length ? economy.daily.reduce((a, b) => (b.profit < a.profit ? b : a)) : null,
    profitableDays: profits.filter((p) => p > 0).length,
  };
}
export function budgetAllocation(economy, monthlyBudget) {
  const reputationNeed = clamp((75 - economy.reputation) / 75, 0, 1);
  const debt = outstandingDebt(economy);
  const weights = {
    ingredients: 0.42,
    wages: 0.28,
    decorations: 0.08 + reputationNeed * 0.08,
    marketing: 0.05 + reputationNeed * 0.07,
    reserve: 0.12,
    debt: debt > 0 ? 0.1 : 0,
  };
  const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0);
  const allocation = {};
  for (const [key, weight] of Object.entries(weights)) allocation[key] = roundMoney((monthlyBudget * weight) / totalWeight);
  return allocation;
}
export function marketingCampaign(economy, spend, channel = "stamp-rally") {
  if (spend > economy.cash) return { ok: false, reason: "no-cash" };
  const channels = {
    "stamp-rally": { reachPerCoin: 2.6, reputationPer100: 1.4, trafficBoost: 0.12 },
    "sakura-poster": { reachPerCoin: 3.4, reputationPer100: 0.8, trafficBoost: 0.09 },
    "jelonek-photo": { reachPerCoin: 4.2, reputationPer100: 1.9, trafficBoost: 0.16 },
    "cloud-radio": { reachPerCoin: 5.1, reputationPer100: 0.5, trafficBoost: 0.07 },
  };
  const config = channels[channel];
  if (!config) return { ok: false, reason: "unknown-channel" };
  payExpense(economy, "marketing", spend, channel);
  const diminishing = 1 / (1 + spend / 900);
  economy.reputation = clamp(economy.reputation + (spend / 100) * config.reputationPer100 * diminishing, 0, 100);
  return {
    ok: true,
    channel,
    spend,
    reach: Math.round(spend * config.reachPerCoin * diminishing),
    trafficBoost: Math.round(config.trafficBoost * diminishing * 1000) / 1000,
    reputation: economy.reputation,
  };
}
export function seasonalPriceIndex(day) {
  const seasonDay = day % 360;
  const wave = Math.sin((seasonDay / 360) * Math.PI * 2) * 0.06;
  const festivalSpike = seasonDay % 90 < 5 ? 0.05 : 0;
  return Math.round((1 + wave + festivalSpike) * 1000) / 1000;
}
export function competitorPressure(rng, reputation) {
  const rivals = [
    { name: "Kawiarnia Pod Parasolem", cute: 0.55, price: 0.94 },
    { name: "Matcha & Miau", cute: 0.82, price: 1.08 },
    { name: "Szybka Kawa Express", cute: 0.2, price: 0.78 },
  ];
  return rivals.map((rival) => {
    const threat = clamp(rival.cute * 0.55 + (1.1 - rival.price) * 0.5 + rng.range(-0.06, 0.06) - reputation / 260, 0, 1);
    return { ...rival, threat: Math.round(threat * 1000) / 1000 };
  }).sort((a, b) => b.threat - a.threat);
}
export function financialHealth(economy) {
  const runway = cashRunway(economy);
  const debt = outstandingDebt(economy);
  let score = 55;
  score += clamp(economy.cash / 45, -18, 24);
  score += (economy.reputation - 55) * 0.28;
  score -= clamp(debt / 55, 0, 22);
  if (runway.days !== Infinity) score -= clamp(14 - runway.days, 0, 18);
  const stats = profitStats(economy);
  if (stats.count) score += clamp(stats.mean / 9, -14, 16);
  return {
    score: Math.round(clamp(score, 0, 100)),
    cash: economy.cash,
    debt,
    reputation: economy.reputation,
    reputationLabel: reputationLabel(economy.reputation),
    runwayDays: runway.days,
    averageDailyProfit: stats.count ? stats.mean : 0,
  };
}
export function auditEconomy(economy) {
  const errors = [];
  let balance = null;
  for (const entry of economy.ledger) {
    if (balance !== null && Math.abs(entry.balanceAfter - (balance + entry.amount)) > 0.011) errors.push(`ledger jump day ${entry.day}`);
    balance = entry.balanceAfter;
  }
  if (balance !== null && Math.abs(balance - economy.cash) > 0.011) errors.push("cash mismatch");
  return { ok: errors.length === 0, errors, entries: economy.ledger.length };
}
export function serializeEconomy(economy) {
  return JSON.parse(JSON.stringify(economy));
}
export function deserializeEconomy(data) {
  const economy = createEconomy(data?.cash ?? 1200);
  if (!data) return economy;
  Object.assign(economy, JSON.parse(JSON.stringify(data)));
  return economy;
}
