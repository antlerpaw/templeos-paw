import { buildingDef, POLICIES, ROAD_UPKEEP } from "./catalog.mjs";
import { clamp } from "./rng.mjs";
export function workforce(population) {
  return Math.round(population * 0.52);
}
export function employmentStats(population, buildings) {
  let jobs = 0;
  let filledJobs = 0;
  let commercialJobs = 0;
  let industrialJobs = 0;
  let serviceJobs = 0;
  for (const building of buildings) {
    const def = buildingDef(building.type);
    const total = building.capacity || 0;
    if (def.zone === "C") commercialJobs += total;
    else if (def.zone === "I") industrialJobs += total;
    else if (def.jobs > 0) serviceJobs += def.jobs;
    if (def.zone === "C" || def.zone === "I") {
      jobs += total;
      filledJobs += building.occupancy || 0;
    } else if (def.jobs > 0) {
      jobs += def.jobs;
      filledJobs += Math.min(def.jobs, building.occupancy || def.jobs);
    }
  }
  const workers = workforce(population);
  const employed = Math.min(workers, filledJobs);
  return {
    workers,
    jobs,
    filledJobs,
    commercialJobs,
    industrialJobs,
    serviceJobs,
    employed,
    unemployed: Math.max(0, workers - employed),
    unemployment: workers > 0 ? Math.max(0, workers - employed) / workers : 0,
    jobFillRate: jobs > 0 ? filledJobs / jobs : 0,
    jobsPerWorker: workers > 0 ? jobs / workers : 0,
  };
}
export function computeDemand(stats) {
  const { population, employment, taxes, happiness, zonedEmpty, networks } = stats;
  const workers = Math.max(1, employment.workers);
  const jobGap = (employment.jobs - workers) / workers;
  const taxPenaltyR = Math.max(0, taxes.residential - 9) * 4;
  const taxPenaltyC = Math.max(0, taxes.commercial - 10) * 4;
  const taxPenaltyI = Math.max(0, taxes.industrial - 10) * 4;
  const utilityFactor = Math.min(networks.power.coverage, networks.water.coverage);
  let residential = 42 + clamp(jobGap, -1, 0.55) * 55 + (happiness - 50) * 0.7 - taxPenaltyR;
  if (population < 30) residential = 78 - taxPenaltyR;
  if (employment.jobs === 0 && population > 60) residential -= 35;
  let commercial = population / 30 - employment.commercialJobs / 12 + 16 - Math.max(0, jobGap) * 34 - taxPenaltyC;
  if (population < 40) commercial = Math.min(commercial, 8);
  let industrial = workers / 16 - employment.industrialJobs / 10 + 22 - Math.max(0, jobGap) * 34 - taxPenaltyI;
  if (population < 20) industrial = 42 - taxPenaltyI;
  const vacancy = (zone) => {
    const empty = zonedEmpty[zone] || 0;
    return empty > 24 ? -Math.min(30, (empty - 24) * 0.7) : 0;
  };
  residential += vacancy("R");
  commercial += vacancy("C");
  industrial += vacancy("I");
  if (utilityFactor < 0.6 && population > 0) {
    residential -= 22;
    commercial -= 16;
    industrial -= 16;
  }
  return {
    R: Math.round(clamp(residential, -100, 100)),
    C: Math.round(clamp(commercial, -100, 100)),
    I: Math.round(clamp(industrial, -100, 100)),
  };
}
export function taxIncome(buildings, taxes, taxFactor = 1, landValueOf = () => 40) {
  let residential = 0;
  let commercial = 0;
  let industrial = 0;
  let other = 0;
  for (const building of buildings) {
    const def = buildingDef(building.type);
    const occupancy = building.occupancy || 0;
    if (occupancy <= 0 && !def.taxBase) continue;
    const landFactor = 0.65 + clamp(landValueOf(building), 0, 120) / 110;
    const conditionFactor = clamp(building.condition / 100, 0, 1);
    if (def.zone === "R") {
      residential += occupancy * def.taxBase * 0.38 * (taxes.residential / 9) * landFactor * conditionFactor;
    } else if (def.zone === "C") {
      commercial += occupancy * def.taxBase * 0.3 * (taxes.commercial / 10) * landFactor * conditionFactor;
    } else if (def.zone === "I") {
      industrial += occupancy * def.taxBase * 0.3 * (taxes.industrial / 10) * landFactor * conditionFactor;
    } else if (def.taxBase > 0) {
      other += def.taxBase * 14 * conditionFactor;
    }
  }
  const total = (residential + commercial + industrial + other) * taxFactor;
  return {
    residential: Math.round(residential * taxFactor),
    commercial: Math.round(commercial * taxFactor),
    industrial: Math.round(industrial * taxFactor),
    other: Math.round(other * taxFactor),
    total: Math.round(total),
  };
}
export function upkeepCosts(buildings, roadTiles, policies, upkeepFactor = 1) {
  let buildingsCost = 0;
  const byCategory = {};
  for (const building of buildings) {
    const def = buildingDef(building.type);
    if (!def.upkeep) continue;
    buildingsCost += def.upkeep;
    byCategory[def.category] = (byCategory[def.category] || 0) + def.upkeep;
  }
  const roads = roadTiles * ROAD_UPKEEP;
  let policyCost = 0;
  for (const [id, enabled] of Object.entries(policies)) {
    if (enabled && POLICIES[id]) policyCost += POLICIES[id].monthlyCost;
  }
  const total = (buildingsCost + roads + policyCost) * upkeepFactor;
  return {
    buildings: Math.round(buildingsCost * upkeepFactor),
    roads: Math.round(roads * upkeepFactor),
    policies: Math.round(policyCost * upkeepFactor),
    byCategory,
    total: Math.round(total),
  };
}
export function policyEffects(policies) {
  let pollutionFactor = 1;
  let trafficFactor = 1;
  let happiness = 0;
  let educationBonus = 0;
  for (const [id, enabled] of Object.entries(policies)) {
    if (!enabled || !POLICIES[id]) continue;
    const policy = POLICIES[id];
    if (policy.pollutionFactor) pollutionFactor *= policy.pollutionFactor;
    if (policy.trafficFactor) trafficFactor *= policy.trafficFactor;
    if (policy.happiness) happiness += policy.happiness;
    if (policy.educationBonus) educationBonus += policy.educationBonus;
  }
  return { pollutionFactor, trafficFactor, happiness, educationBonus };
}
export function loanTerms(amount, creditRating) {
  const rate = clamp(0.11 - creditRating * 0.0006, 0.035, 0.14);
  return { amount, annualRate: rate, monthlyRate: rate / 12, maxAmount: 20000 + creditRating * 900 };
}
export function creditRating(funds, monthlyBalance, population, debt) {
  let score = 55;
  score += clamp(funds / 2500, -18, 18);
  score += clamp(monthlyBalance / 220, -14, 14);
  score += clamp(population / 220, 0, 14);
  score -= clamp(debt / 3500, 0, 22);
  return Math.round(clamp(score, 0, 100));
}
export function budgetForecast(history, months = 6) {
  if (!history.length) return { months, projectedBalance: 0, averageMonthly: 0, trend: 0 };
  const recent = history.slice(-Math.min(6, history.length));
  const balances = recent.map((entry) => entry.balance);
  const averageMonthly = balances.reduce((a, b) => a + b, 0) / balances.length;
  let trend = 0;
  if (balances.length > 1) trend = (balances[balances.length - 1] - balances[0]) / (balances.length - 1);
  let projected = 0;
  for (let i = 1; i <= months; i++) projected += averageMonthly + trend * i;
  return { months, projectedBalance: Math.round(projected), averageMonthly: Math.round(averageMonthly), trend: Math.round(trend) };
}
export function gdpEstimate(population, employment, taxTotal) {
  const workerOutput = employment.employed * 46;
  const commerce = employment.commercialJobs * 22;
  const industry = employment.industrialJobs * 18;
  return Math.round(workerOutput + commerce + industry + taxTotal * 2);
}
export function incomeLevel(landValue, education, happiness) {
  const score = landValue * 0.55 + education * 0.3 + happiness * 0.35;
  if (score >= 82) return "wealthy";
  if (score >= 62) return "middle";
  if (score >= 42) return "working";
  return "struggling";
}
export function validateTaxes(taxes) {
  const out = {};
  for (const keyName of ["residential", "commercial", "industrial"]) {
    const value = Number(taxes ? taxes[keyName] : undefined);
    out[keyName] = Number.isFinite(value) ? clamp(value, 0, 25) : 9;
  }
  return out;
}
