// Gardener bot: A* pathfinding, task planning, watering routes and a
// rule-based daily brain that can play the garden on its own.
import { clamp, round2 } from "./rng.mjs";
import { getPlant, plantsForSeason, seasonFit } from "./catalog.mjs";
import { countItem } from "./economy.mjs";
import { recommendTreatment } from "./pests.mjs";
import { daysToReady } from "./plants.mjs";
import { soilQuality } from "./soil.mjs";

// --- Pathfinding ----------------------------------------------------------
export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function key(x, y) {
  return `${x},${y}`;
}

export function findPath(grid, start, goal, opts = {}) {
  const blocked = new Set((opts.blocked || []).map((p) => key(p.x, p.y)));
  for (const p of grid.plots) if (p.blocked || p.decor) blocked.add(key(p.x, p.y));
  blocked.delete(key(start.x, start.y));
  blocked.delete(key(goal.x, goal.y));
  const open = [{ x: start.x, y: start.y, g: 0, f: manhattan(start, goal), parent: null }];
  const seen = new Map([[key(start.x, start.y), open[0]]]);
  const closed = new Set();
  while (open.length) {
    open.sort((a, b) => a.f - b.f);
    const cur = open.shift();
    const ck = key(cur.x, cur.y);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (cur.x === goal.x && cur.y === goal.y) {
      const path = [];
      let node = cur;
      while (node) { path.unshift({ x: node.x, y: node.y }); node = node.parent; }
      return { ok: true, path, cost: cur.g, steps: path.length - 1 };
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= grid.width || ny >= grid.height) continue;
      const nk = key(nx, ny);
      if (blocked.has(nk) || closed.has(nk)) continue;
      const plot = grid.plots[ny * grid.width + nx];
      const stepCost = 1 + (plot.weed > 0.6 ? 0.5 : 0) + (plot.moisture > 0.92 ? 0.4 : 0);
      const g = cur.g + stepCost;
      const existing = seen.get(nk);
      if (existing && existing.g <= g) continue;
      const node = { x: nx, y: ny, g, f: g + manhattan({ x: nx, y: ny }, goal), parent: cur };
      seen.set(nk, node);
      open.push(node);
    }
  }
  return { ok: false, path: [], cost: Infinity, steps: 0 };
}

export function reachablePlots(grid, start) {
  const out = [];
  for (const p of grid.plots) {
    if (findPath(grid, start, p).ok) out.push(p);
  }
  return out;
}

// Nearest-neighbour route with 2-opt improvement (watering round).
export function planRoute(points, start = { x: 0, y: 0 }) {
  const remaining = [...points];
  const route = [];
  let cur = start;
  while (remaining.length) {
    let bestIdx = 0;
    let bestDist = Infinity;
    remaining.forEach((p, i) => {
      const d = manhattan(cur, p);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    });
    cur = remaining.splice(bestIdx, 1)[0];
    route.push(cur);
  }
  const tourLength = (r) => {
    let len = 0;
    let prev = start;
    for (const p of r) { len += manhattan(prev, p); prev = p; }
    return len;
  };
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 40) {
    improved = false;
    for (let i = 0; i < route.length - 1; i++) {
      for (let j = i + 1; j < route.length; j++) {
        const candidate = [...route.slice(0, i),
          ...route.slice(i, j + 1).reverse(), ...route.slice(j + 1)];
        if (tourLength(candidate) < tourLength(route)) {
          route.splice(0, route.length, ...candidate);
          improved = true;
        }
      }
    }
  }
  return { route, length: tourLength(route) };
}

// --- Task planning --------------------------------------------------------
export const TASK_KINDS = ["harvest", "treat", "water", "weed", "fertilize",
  "till", "plant", "sell", "cook", "talk", "quest", "sleep"];

export function scorePlotNeeds(state, plot) {
  const needs = [];
  const weather = state.weather;
  if (plot.plant) {
    const def = getPlant(plot.plant.plantId);
    if (plot.plant.progress >= 1 && plot.plant.health > 0) {
      needs.push({ kind: "harvest", x: plot.x, y: plot.y, priority: 95,
        reason: `${def.name} gotowa` });
    }
    if (plot.pest) {
      const rec = recommendTreatment(plot);
      needs.push({ kind: "treat", x: plot.x, y: plot.y,
        priority: 70 + plot.pest.severity * 25, treatment: rec?.treatmentId,
        reason: `szkodniki: ${plot.pest.pestId}` });
    }
    const thirst = def.waterNeed - plot.moisture;
    if (thirst > 0.18 && weather.rain < 0.3) {
      needs.push({ kind: "water", x: plot.x, y: plot.y,
        priority: 55 + thirst * 60, reason: `${def.name} spragniona` });
    }
    if (plot.nutrients.n < 0.15 && plot.plant.progress < 0.9) {
      needs.push({ kind: "fertilize", x: plot.x, y: plot.y, priority: 45,
        reason: "głodna ziemia" });
    }
    if (plot.weed > 0.55) {
      needs.push({ kind: "weed", x: plot.x, y: plot.y, priority: 40,
        reason: "chwasty zagłuszają" });
    }
    const eta = daysToReady(plot, weather);
    if (eta !== null && eta <= 1 && plot.plant.progress < 1) {
      needs.push({ kind: "water", x: plot.x, y: plot.y, priority: 60,
        reason: "ostatni dzień przed zbiorem" });
    }
  } else if (!plot.blocked && !plot.decor) {
    if (!plot.tilled) {
      needs.push({ kind: "till", x: plot.x, y: plot.y, priority: 30,
        reason: "przygotować grządkę" });
    } else if (soilQuality(plot) > 0.35) {
      needs.push({ kind: "plant", x: plot.x, y: plot.y, priority: 50,
        reason: "pusta grządka czeka" });
    }
    if (plot.weed > 0.7) {
      needs.push({ kind: "weed", x: plot.x, y: plot.y, priority: 35, reason: "chwasty" });
    }
  }
  return needs;
}

export function chooseSeedToPlant(state, plot) {
  const season = state.weather.season;
  const owned = Object.keys(state.inventory.items)
    .filter((id) => id.startsWith("seed:") && countItem(state.inventory, id) > 0)
    .map((id) => getPlant(id.slice(5)));
  const pool = owned.length ? owned : plantsForSeason(season);
  let best = null;
  let bestScore = -Infinity;
  for (const def of pool) {
    const margin = def.sellPrice * def.yieldBase - def.seedPrice;
    const fit = seasonFit(def, season);
    const soilFit = 1 - Math.abs(plot.moisture - def.waterNeed);
    const speed = 10 / def.growDays;
    const questBonus = state.quests.some((q) => q.status === "open"
      && q.plantId === def.id) ? 60 : 0;
    const score = margin * fit + soilFit * 30 + speed * 4 + questBonus
      + (owned.length ? 25 : 0);
    if (score > bestScore) { bestScore = score; best = def; }
  }
  return best ? { plantId: best.id, score: round2(bestScore), owned: owned.includes(best) } : null;
}

export function planDay(state, opts = {}) {
  const energy = opts.energy ?? state.energy ?? 100;
  const tasks = [];
  for (const plot of state.grid.plots) tasks.push(...scorePlotNeeds(state, plot));
  // Non-plot tasks.
  const cropsHeld = Object.entries(state.inventory.items)
    .filter(([id]) => id.startsWith("crop:") || id.startsWith("dish:"))
    .reduce((a, [, q]) => a + q, 0);
  if (cropsHeld >= 6) tasks.push({ kind: "sell", priority: 65, reason: "pełny koszyk" });
  const openQuests = state.quests.filter((q) => q.status === "ready");
  for (const q of openQuests) {
    tasks.push({ kind: "quest", questId: q.id, priority: 88, reason: q.title });
  }
  if (state.wallet.coins < 60 && cropsHeld > 0) {
    tasks.push({ kind: "sell", priority: 90, reason: "puste kieszenie" });
  }
  tasks.sort((a, b) => b.priority - a.priority);
  const costs = { harvest: 6, treat: 8, water: 5, weed: 6, fertilize: 6,
    till: 10, plant: 8, sell: 4, cook: 12, talk: 3, quest: 4, sleep: 0 };
  const chosen = [];
  let spent = 0;
  const seenPlotKind = new Set();
  for (const t of tasks) {
    const dedupe = `${t.kind}:${t.x},${t.y}`;
    if (t.x !== undefined && seenPlotKind.has(dedupe)) continue;
    seenPlotKind.add(dedupe);
    const cost = costs[t.kind] ?? 5;
    if (spent + cost > energy) continue;
    if (t.kind === "plant") {
      const plot = state.grid.plots[t.y * state.grid.width + t.x];
      const choice = chooseSeedToPlant(state, plot);
      if (!choice) continue;
      t.plantId = choice.plantId;
      t.buySeed = !choice.owned;
    }
    chosen.push({ ...t, energyCost: cost });
    spent += cost;
  }
  // Order plot tasks into an efficient walking route, keeping urgent first.
  const urgent = chosen.filter((t) => t.priority >= 85);
  const rest = chosen.filter((t) => t.priority < 85 && t.x !== undefined);
  const offPlot = chosen.filter((t) => t.priority < 85 && t.x === undefined);
  const routed = planRoute(rest.map((t) => ({ x: t.x, y: t.y, task: t }))).route
    .map((p) => p.task);
  return { tasks: [...urgent, ...routed, ...offPlot], energySpent: spent,
    energyLeft: energy - spent, considered: tasks.length };
}

export class GardenerBot {
  constructor(name = "Mofu-bot", personality = "balanced") {
    this.name = name;
    this.personality = personality;
    this.stats = { days: 0, tasksDone: 0, harvested: 0, watered: 0, earned: 0 };
    this.memory = { lastPrices: {}, favouritePlant: null, failures: [] };
  }
  decide(state) {
    const energyBias = { lazy: 0.6, balanced: 1, tireless: 1.4 }[this.personality] ?? 1;
    return planDay(state, { energy: Math.round((state.energy ?? 100) * energyBias) });
  }
  explain(plan) {
    if (!plan.tasks.length) return `${this.name}: nic pilnego… można patrzeć w chmury ☁️`;
    const lines = plan.tasks.slice(0, 6).map((t) =>
      `- ${t.kind}${t.x !== undefined ? ` (${t.x},${t.y})` : ""}: ${t.reason}`);
    return `${this.name} planuje:\n${lines.join("\n")}`;
  }
  learn(result) {
    this.stats.tasksDone += result.done || 0;
    this.stats.harvested += result.harvested || 0;
    this.stats.watered += result.watered || 0;
    this.stats.earned += result.earned || 0;
    if (result.failures?.length) {
      this.memory.failures.push(...result.failures);
      this.memory.failures = this.memory.failures.slice(-20);
    }
  }
  efficiency() {
    if (!this.stats.days) return 0;
    return round2(this.stats.tasksDone / this.stats.days);
  }
}

export function simulateBotDay(state, dispatch, bot = new GardenerBot()) {
  const plan = bot.decide(state);
  const result = { done: 0, harvested: 0, watered: 0, earned: 0, failures: [], log: [] };
  for (const task of plan.tasks) {
    const action = taskToAction(task);
    if (!action) continue;
    const before = state.wallet.coins;
    const res = dispatch(state, action);
    if (res?.ok) {
      result.done++;
      if (task.kind === "harvest") result.harvested += res.qty || 0;
      if (task.kind === "water") result.watered++;
      result.earned += Math.max(0, state.wallet.coins - before);
      result.log.push({ task: task.kind, ok: true });
    } else {
      result.failures.push({ task: task.kind, reason: res?.reason || "failed" });
      result.log.push({ task: task.kind, ok: false, reason: res?.reason });
    }
  }
  bot.stats.days++;
  bot.learn(result);
  return { plan, result, explanation: bot.explain(plan) };
}

export function taskToAction(task) {
  switch (task.kind) {
    case "harvest": return { type: "harvest", x: task.x, y: task.y };
    case "water": return { type: "water", x: task.x, y: task.y };
    case "till": return { type: "till", x: task.x, y: task.y };
    case "weed": return { type: "weed", x: task.x, y: task.y };
    case "fertilize": return { type: "fertilize", x: task.x, y: task.y, itemId: "compost" };
    case "treat": return { type: "treat", x: task.x, y: task.y,
      itemId: task.treatment || "neem-spray" };
    case "plant": return { type: "plant", x: task.x, y: task.y,
      plantId: task.plantId, buySeed: task.buySeed };
    case "sell": return { type: "sell-all" };
    case "quest": return { type: "complete-quest", questId: task.questId };
    case "talk": return { type: "talk", npcId: task.npcId || "osaka" };
    case "cook": return { type: "cook", recipeId: task.recipeId || "sata-andagi" };
    default: return null;
  }
}

export function evaluateGarden(state) {
  const plots = state.grid.plots;
  const planted = plots.filter((p) => p.plant);
  const ready = planted.filter((p) => p.plant.progress >= 1);
  const avgHealth = planted.length
    ? planted.reduce((a, p) => a + p.plant.health, 0) / planted.length : 0;
  const avgSoil = plots.reduce((a, p) => a + soilQuality(p), 0) / (plots.length || 1);
  const score = clamp(planted.length / (plots.length || 1) * 0.3 + avgHealth * 0.35
    + avgSoil * 0.25 + Math.min(ready.length / 5, 1) * 0.1, 0, 1);
  const grade = score >= 0.8 ? "S" : score >= 0.65 ? "A" : score >= 0.5 ? "B"
    : score >= 0.35 ? "C" : "D";
  return { score: round2(score), grade, planted: planted.length, ready: ready.length,
    avgHealth: round2(avgHealth), avgSoil: round2(avgSoil),
    advice: ready.length ? "zbierz gotowe plony!" : avgHealth < 0.5
      ? "rośliny cierpią — sprawdź wodę i szkodniki" : "ogród ma się dobrze ☁️" };
}

// --- Crop rotation and season planning. -----------------------------------
const ROTATION_NEXT = { veg: "grain", grain: "herb", herb: "flower",
  flower: "fruit", fruit: "veg", fungus: "veg", sweet: "veg", cloud: "flower" };

export function rotationAdvice(grid, history = {}) {
  const advice = [];
  for (const plot of grid.plots) {
    const lastFamily = history[`${plot.x},${plot.y}`];
    if (!lastFamily) continue;
    const suggested = ROTATION_NEXT[lastFamily] || "veg";
    advice.push({ x: plot.x, y: plot.y, lastFamily, suggestedFamily: suggested,
      reason: lastFamily === "veg"
        ? "po warzywach ziemia chce odpocząć przy zbożu"
        : `rotacja: ${lastFamily} → ${suggested}` });
  }
  return advice;
}

export function planSeason(state, days = 28) {
  const season = state.weather.season;
  const candidates = plantsForSeason(season)
    .map((def) => ({ def, cycles: Math.max(1, Math.floor(days / def.growDays)),
      profitPerCycle: def.sellPrice * def.yieldBase - def.seedPrice }))
    .map((c) => ({ plantId: c.def.id, name: c.def.name, cycles: c.cycles,
      projectedProfit: c.cycles * c.profitPerCycle, growDays: c.def.growDays }))
    .sort((a, b) => b.projectedProfit - a.projectedProfit);
  const emptyPlots = state.grid.plots.filter((p) => !p.plant && !p.decor).length;
  const mix = [];
  let plotsLeft = emptyPlots;
  for (const c of candidates) {
    if (plotsLeft <= 0) break;
    const share = Math.max(1, Math.round(emptyPlots / Math.min(4, candidates.length)));
    const take = Math.min(share, plotsLeft);
    mix.push({ ...c, plots: take });
    plotsLeft -= take;
  }
  return { season, days, emptyPlots, mix,
    projectedTotal: mix.reduce((a, m) => a + m.projectedProfit * m.plots, 0),
    topPick: candidates[0] || null };
}

export function wateringSchedule(state, days = 5) {
  // Which plots will need water on which future day, assuming no rain.
  const schedule = [];
  for (let d = 1; d <= days; d++) {
    const due = [];
    for (const plot of state.grid.plots) {
      if (!plot.plant) continue;
      const def = getPlant(plot.plant.plantId);
      const projected = plot.moisture - d * 0.14;
      if (projected < def.waterNeed * 0.55 && projected + 0.14 >= def.waterNeed * 0.55) {
        due.push({ x: plot.x, y: plot.y, plantId: def.id });
      }
    }
    schedule.push({ inDays: d, due, route: planRoute(due).route });
  }
  return schedule;
}

export function diagnose(state) {
  const problems = [];
  for (const plot of state.grid.plots) {
    if (!plot.plant) continue;
    const def = getPlant(plot.plant.plantId);
    if (plot.moisture < def.waterNeed * 0.4) {
      problems.push({ kind: "thirst", x: plot.x, y: plot.y, severity: 3,
        fix: `podlej (${plot.x},${plot.y})` });
    }
    if (plot.pest) {
      problems.push({ kind: "pest", x: plot.x, y: plot.y,
        severity: plot.pest.severity > 0.6 ? 3 : 2,
        fix: `lecz ${plot.pest.pestId} na (${plot.x},${plot.y})` });
    }
    if (plot.nutrients.n < 0.12) {
      problems.push({ kind: "hungry", x: plot.x, y: plot.y, severity: 2,
        fix: `nawieź kompostem (${plot.x},${plot.y})` });
    }
    if (plot.plant.health < 0.35) {
      problems.push({ kind: "sick", x: plot.x, y: plot.y, severity: 3,
        fix: `${def.name} słabnie — sprawdź wszystko` });
    }
  }
  return problems.sort((a, b) => b.severity - a.severity);
}
