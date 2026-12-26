import { MILESTONES } from "./catalog.mjs";
export function currentTitle(population) {
  let title = "Outpost";
  for (const milestone of MILESTONES) {
    if (population >= milestone.population) title = milestone.title;
  }
  return title;
}
export function nextMilestone(population) {
  for (const milestone of MILESTONES) {
    if (population < milestone.population) return milestone;
  }
  return null;
}
export function milestoneProgress(population) {
  const next = nextMilestone(population);
  if (!next) return { next: null, fraction: 1, remaining: 0 };
  let previous = 0;
  for (const milestone of MILESTONES) {
    if (milestone.population <= population) previous = milestone.population;
  }
  const span = next.population - previous;
  return {
    next,
    fraction: span > 0 ? (population - previous) / span : 1,
    remaining: next.population - population,
  };
}
export function checkMilestones(city) {
  const newly = [];
  for (const milestone of MILESTONES) {
    if (city.population < milestone.population) continue;
    if (city.milestonesAchieved.has(milestone.id)) continue;
    city.milestonesAchieved.add(milestone.id);
    city.funds += milestone.grant;
    const event = {
      id: milestone.id,
      title: milestone.title,
      population: city.population,
      grant: milestone.grant,
      unlocks: [...milestone.unlocks],
      month: city.month,
      year: city.year,
      tick: city.tickCount,
    };
    city.milestoneHistory.push(event);
    newly.push(event);
    city.logEvent(`🎉 ${city.name} is now a ${milestone.title}! Grant +${milestone.grant}.`, "milestone");
    for (const unlock of milestone.unlocks) city.logEvent(`Unlocked: ${unlock}`, "unlock");
  }
  city.title = currentTitle(city.population);
  return newly;
}
export const GOALS = Object.freeze([
  Object.freeze({ id: "firstBakery", text: "Build a sata andagi bakery", test: (c) => c.countBuildings("sataBakery") > 0 }),
  Object.freeze({ id: "pop500", text: "Reach 500 residents", test: (c) => c.population >= 500 }),
  Object.freeze({ id: "pop2000", text: "Reach 2,000 residents", test: (c) => c.population >= 2000 }),
  Object.freeze({ id: "happy70", text: "Average happiness at least 70", test: (c) => c.population > 0 && c.happiness >= 70 }),
  Object.freeze({ id: "surplus", text: "Monthly surplus above 500", test: (c) => c.lastBudget && c.lastBudget.balance > 500 }),
  Object.freeze({ id: "educated", text: "Education index at least 60", test: (c) => c.education >= 60 }),
  Object.freeze({ id: "clean", text: "Average pollution below 4 with 500+ residents", test: (c) => c.population >= 500 && c.pollution.average < 4 }),
  Object.freeze({ id: "sataRain", text: "Witness sata andagi rain", test: (c) => (c.sataRainCount || 0) > 0 }),
  Object.freeze({ id: "rich", text: "Hold 100,000 in funds", test: (c) => c.funds >= 100000 }),
  Object.freeze({ id: "employed", text: "Unemployment below 5% with 500+ residents", test: (c) => c.population >= 500 && c.employment.unemployment < 0.05 }),
]);
export function evaluateGoals(city) {
  const results = [];
  for (const goal of GOALS) {
    let done = false;
    try {
      done = Boolean(goal.test(city));
    } catch {
      done = false;
    }
    results.push({ id: goal.id, text: goal.text, done });
    if (done && !city.goalsAchieved.has(goal.id)) {
      city.goalsAchieved.add(goal.id);
      city.logEvent(`Goal complete: ${goal.text} 🍩`, "goal");
    }
  }
  return results;
}
export function advisorTips(city) {
  const tips = [];
  if (city.buildings.size === 0) tips.push("Start with a wind turbine, a water tower, roads, then residential zoning. A tiny sata andagi bakery helps morale. 🍩");
  if (city.networks.power.capacity === 0 && city.buildings.size > 0) tips.push("No power generation yet.");
  if (city.networks.water.capacity === 0 && city.buildings.size > 0) tips.push("No water supply yet.");
  if (city.networks.power.coverage < 1 && city.networks.power.demand > 0) tips.push("Some buildings lack power; add generation or check network connection through roads/buildings.");
  if (city.networks.water.coverage < 1 && city.networks.water.demand > 0) tips.push("Some buildings lack water; add a tower/pump.");
  if (city.population > 80 && city.employment.unemployment > 0.22) tips.push("Unemployment is high; zone commercial or industrial land near roads.");
  if (city.demand.R > 45) tips.push("Housing demand is strong; zone more residential near services.");
  if (city.demand.C > 45) tips.push("Shops want to open; zone commercial near homes.");
  if (city.demand.I > 45) tips.push("Industry wants land; keep it downwind from homes if you can.");
  if (city.population > 150 && city.coverage.education.weightedAverage < 0.25) tips.push("Children need a school or library.");
  if (city.population > 250 && city.coverage.health.weightedAverage < 0.25) tips.push("Residents need a clinic or hospital.");
  if (city.population > 150 && city.coverage.fire.weightedAverage < 0.25) tips.push("Fire coverage is thin.");
  if (city.population > 100 && city.coverage.sata.weightedAverage < 0.2) tips.push("No sata andagi nearby. This is a quiet emergency. 🍩");
  if (city.pollution.average > 9) tips.push("Pollution is hurting land value and happiness; add parks, recycling, or move industry away.");
  if (city.lastBudget && city.lastBudget.balance < 0) tips.push("Monthly budget is negative; raise taxes slightly, cut upkeep, or grow the tax base.");
  if (city.funds < 0) tips.push("Funds are negative; take a loan or stop building until taxes recover.");
  if (city.congestion > 0.55) tips.push("Roads are congested; add parallel roads or free buses.");
  const progress = milestoneProgress(city.population);
  if (progress.next) tips.push(`Next milestone: ${progress.next.title} at ${progress.next.population} residents (${progress.remaining} to go).`);
  if (!tips.length) tips.push("The city is humming softly. Maybe plant a park and eat a sata andagi. 🍩");
  return tips;
}
