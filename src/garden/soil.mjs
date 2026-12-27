// Garden grid and soil simulation: moisture, NPK, pH, organic matter,
// tillage, compaction, drainage and neighbour diffusion.
import { clamp, fbm2d, round2 } from "./rng.mjs";
import { evaporationRate } from "./weather.mjs";

export const SOIL_TYPES = Object.freeze({
  loam: { name: "glina ogrodowa", drain: 0.5, retain: 0.6, fertility: 0.7 },
  sandy: { name: "piasek", drain: 0.9, retain: 0.3, fertility: 0.4 },
  clay: { name: "iłem ciężki", drain: 0.2, retain: 0.85, fertility: 0.6 },
  peat: { name: "torf", drain: 0.4, retain: 0.9, fertility: 0.55 },
  cloudsoil: { name: "ziemia chmurowa", drain: 0.55, retain: 0.75, fertility: 0.9 },
});

export function createPlot(x, y, seed = 1) {
  const fert = fbm2d(seed, x * 0.45, y * 0.45, 3);
  const typeRoll = fbm2d(seed + 77, x * 0.3, y * 0.3, 2);
  const soilType = typeRoll > 0.78 ? "cloudsoil" : typeRoll > 0.6 ? "loam"
    : typeRoll > 0.42 ? "clay" : typeRoll > 0.25 ? "sandy" : "peat";
  const spec = SOIL_TYPES[soilType];
  return {
    x, y, soilType, tilled: false, blocked: false, decor: null,
    moisture: round2(0.35 + fert * 0.25),
    nutrients: {
      n: round2(0.3 + fert * 0.5 * spec.fertility),
      p: round2(0.25 + fert * 0.4 * spec.fertility),
      k: round2(0.25 + fert * 0.4 * spec.fertility),
    },
    ph: round2(6 + (fert - 0.5) * 1.6),
    organic: round2(0.2 + fert * 0.4),
    compaction: round2(0.3 + (1 - fert) * 0.4),
    mulch: 0, weed: round2(fbm2d(seed + 9, x * 0.6, y * 0.6, 2) * 0.5),
    plant: null, pest: null, lastWateredDay: -99, fallowDays: 0,
  };
}

export function createGrid(width = 6, height = 5, seed = 1) {
  const plots = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) plots.push(createPlot(x, y, seed));
  }
  return { width, height, plots };
}

export function plotAt(grid, x, y) {
  if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) return null;
  return grid.plots[y * grid.width + x];
}

export function neighbors(grid, x, y, diagonal = false) {
  const dirs = diagonal
    ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const out = [];
  for (const [dx, dy] of dirs) {
    const p = plotAt(grid, x + dx, y + dy);
    if (p) out.push(p);
  }
  return out;
}

export function till(plot) {
  if (plot.plant) return { ok: false, reason: "occupied" };
  plot.tilled = true;
  plot.compaction = round2(clamp(plot.compaction - 0.35, 0, 1));
  plot.weed = round2(clamp(plot.weed - 0.5, 0, 1));
  plot.moisture = round2(clamp(plot.moisture - 0.03, 0, 1));
  return { ok: true };
}

export function waterPlot(plot, amount = 0.35, day = 0) {
  const before = plot.moisture;
  const absorbed = amount * (1 - plot.compaction * 0.4) * (plot.mulch > 0 ? 1.05 : 1);
  plot.moisture = round2(clamp(plot.moisture + absorbed, 0, 1));
  plot.lastWateredDay = day;
  return { ok: true, gained: round2(plot.moisture - before), moisture: plot.moisture,
    overwatered: plot.moisture > 0.92 };
}

export function fertilize(plot, effect) {
  if (!effect) return { ok: false, reason: "no-effect" };
  for (const key of ["n", "p", "k"]) {
    if (effect[key]) plot.nutrients[key] = round2(clamp(plot.nutrients[key] + effect[key], 0, 1.5));
  }
  if (effect.organic) plot.organic = round2(clamp(plot.organic + effect.organic, 0, 1));
  if (effect.ph) plot.ph = round2(clamp(plot.ph + effect.ph, 3.5, 9));
  if (effect.moisture) plot.moisture = round2(clamp(plot.moisture + effect.moisture, 0, 1));
  const burn = ["n", "p", "k"].some((k) => plot.nutrients[k] > 1.25);
  return { ok: true, burnRisk: burn };
}

export function applyMulch(plot, amount = 0.5) {
  plot.mulch = round2(clamp(plot.mulch + amount, 0, 1));
  plot.weed = round2(clamp(plot.weed - 0.2, 0, 1));
  return { ok: true, mulch: plot.mulch };
}

export function weedPlot(plot) {
  const removed = plot.weed;
  plot.weed = 0;
  plot.organic = round2(clamp(plot.organic + removed * 0.05, 0, 1));
  return { ok: true, removed: round2(removed) };
}

export function soilQuality(plot) {
  const nut = (Math.min(plot.nutrients.n, 1) + Math.min(plot.nutrients.p, 1)
    + Math.min(plot.nutrients.k, 1)) / 3;
  const phScore = clamp(1 - Math.abs(plot.ph - 6.5) / 2.5, 0, 1);
  const moistScore = clamp(1 - Math.abs(plot.moisture - 0.55) / 0.55, 0, 1);
  const score = nut * 0.35 + phScore * 0.2 + moistScore * 0.2
    + plot.organic * 0.15 + (1 - plot.compaction) * 0.1 - plot.weed * 0.15;
  return round2(clamp(score, 0, 1));
}

export function nutrientFit(plot, need) {
  let fit = 0;
  for (const key of ["n", "p", "k"]) {
    const have = plot.nutrients[key];
    const want = Math.max(need[key], 0.05);
    fit += clamp(have / want, 0, 1.15);
  }
  return round2(clamp(fit / 3, 0, 1.1));
}

export function consumeNutrients(plot, need, scale = 0.08) {
  const taken = {};
  for (const key of ["n", "p", "k"]) {
    const want = need[key] * scale;
    taken[key] = round2(Math.min(plot.nutrients[key], want));
    plot.nutrients[key] = round2(clamp(plot.nutrients[key] - want, 0, 1.5));
  }
  return taken;
}

export function fixNitrogen(plot, amount = 0.06) {
  plot.nutrients.n = round2(clamp(plot.nutrients.n + amount, 0, 1.5));
  return plot.nutrients.n;
}

// One day of soil physics for a single plot.
export function soilDayTick(plot, weather, rng) {
  const spec = SOIL_TYPES[plot.soilType];
  const notes = [];
  if (weather.rain > 0) {
    const gain = weather.rain * (weather.type === "snow" ? 0.35 : 0.75)
      * (0.6 + spec.retain * 0.6);
    plot.moisture = clamp(plot.moisture + gain, 0, 1);
    if (weather.rain > 0.6) {
      // Heavy rain leaches nitrogen.
      plot.nutrients.n = clamp(plot.nutrients.n - 0.05, 0, 1.5);
      notes.push("leaching");
    }
  }
  const evap = evaporationRate(weather) * (1 - plot.mulch * 0.55)
    * (plot.plant ? 1.15 : 0.8) * (1.1 - spec.retain * 0.5);
  plot.moisture = clamp(plot.moisture - evap, 0, 1);
  const excess = Math.max(0, plot.moisture - 0.75);
  plot.moisture = clamp(plot.moisture - excess * spec.drain * 0.7, 0, 1);
  if (plot.moisture > 0.95) notes.push("waterlogged");
  if (plot.moisture < 0.12) notes.push("parched");
  // Organic matter slowly mineralises into nutrients.
  const mineral = plot.organic * 0.012;
  plot.organic = clamp(plot.organic - mineral * 0.5, 0, 1);
  plot.nutrients.n = clamp(plot.nutrients.n + mineral, 0, 1.5);
  plot.nutrients.k = clamp(plot.nutrients.k + mineral * 0.6, 0, 1.5);
  plot.mulch = clamp(plot.mulch - 0.03, 0, 1);
  if (plot.mulch > 0.2) plot.organic = clamp(plot.organic + 0.008, 0, 1);
  // Weeds creep back, faster when moist and untilled/empty.
  const weedGrowth = (plot.plant ? 0.015 : 0.045) * (0.5 + plot.moisture)
    * (weather.season === "winter" ? 0.3 : 1) * (1 - plot.mulch * 0.7);
  plot.weed = clamp(plot.weed + weedGrowth * rng.range(0.6, 1.4), 0, 1);
  plot.compaction = clamp(plot.compaction + (weather.rain > 0.5 ? 0.02 : 0.004), 0, 1);
  if (!plot.plant) {
    plot.fallowDays++;
    if (plot.fallowDays % 7 === 0) {
      plot.nutrients.n = clamp(plot.nutrients.n + 0.03, 0, 1.5);
      notes.push("fallow-recovery");
    }
  } else {
    plot.fallowDays = 0;
  }
  plot.moisture = round2(plot.moisture);
  plot.weed = round2(plot.weed);
  plot.organic = round2(plot.organic);
  plot.compaction = round2(plot.compaction);
  plot.mulch = round2(plot.mulch);
  for (const k of ["n", "p", "k"]) plot.nutrients[k] = round2(plot.nutrients[k]);
  return notes;
}

// Moisture diffuses toward neighbours (water finds its level, slowly).
export function diffuseMoisture(grid, rate = 0.06) {
  const deltas = grid.plots.map(() => 0);
  for (const plot of grid.plots) {
    for (const nb of neighbors(grid, plot.x, plot.y)) {
      const flow = (plot.moisture - nb.moisture) * rate * 0.25;
      deltas[plot.y * grid.width + plot.x] -= flow;
      deltas[nb.y * grid.width + nb.x] += flow;
    }
  }
  let moved = 0;
  grid.plots.forEach((plot, i) => {
    plot.moisture = round2(clamp(plot.moisture + deltas[i], 0, 1));
    moved += Math.abs(deltas[i]);
  });
  return round2(moved);
}

export function gridDayTick(grid, weather, rng) {
  const allNotes = [];
  for (const plot of grid.plots) {
    for (const note of soilDayTick(plot, weather, rng)) {
      allNotes.push({ x: plot.x, y: plot.y, note });
    }
  }
  diffuseMoisture(grid);
  return allNotes;
}

export function gridStats(grid) {
  const n = grid.plots.length || 1;
  const sum = (fn) => grid.plots.reduce((a, p) => a + fn(p), 0);
  return {
    plots: grid.plots.length,
    planted: grid.plots.filter((p) => p.plant).length,
    tilled: grid.plots.filter((p) => p.tilled).length,
    avgMoisture: round2(sum((p) => p.moisture) / n),
    avgQuality: round2(sum((p) => soilQuality(p)) / n),
    avgWeed: round2(sum((p) => p.weed) / n),
    dry: grid.plots.filter((p) => p.moisture < 0.25).length,
    soaked: grid.plots.filter((p) => p.moisture > 0.9).length,
    hungry: grid.plots.filter((p) => p.nutrients.n < 0.15).length,
  };
}

export function bestEmptyPlot(grid) {
  let best = null;
  let bestScore = -1;
  for (const p of grid.plots) {
    if (p.plant || p.blocked) continue;
    const score = soilQuality(p) + (p.tilled ? 0.1 : 0);
    if (score > bestScore) { bestScore = score; best = p; }
  }
  return best;
}

export function expandGrid(grid, addCols, addRows, seed = 1) {
  const width = grid.width + addCols;
  const height = grid.height + addRows;
  const next = createGrid(width, height, seed);
  for (const p of grid.plots) {
    next.plots[p.y * width + p.x] = p;
  }
  return next;
}

export function describePlot(plot) {
  const spec = SOIL_TYPES[plot.soilType];
  return `(${plot.x},${plot.y}) ${spec.name} wilg. ${Math.round(plot.moisture * 100)}% `
    + `NPK ${plot.nutrients.n}/${plot.nutrients.p}/${plot.nutrients.k} pH ${plot.ph} `
    + `jakość ${Math.round(soilQuality(plot) * 100)}%`
    + (plot.plant ? ` rośnie: ${plot.plant.plantId}` : plot.tilled ? " zaorane" : " dzikie");
}

// --- Irrigation helpers: sprinklers, drip lines and rain barrels. ---------
export function sprinklerCoverage(grid, x, y, radius = 1) {
  const covered = [];
  for (const plot of grid.plots) {
    const dist = Math.max(Math.abs(plot.x - x), Math.abs(plot.y - y));
    if (dist <= radius) {
      covered.push({ plot, strength: round2(1 - dist / (radius + 1)) });
    }
  }
  return covered;
}

export function runSprinkler(grid, x, y, day = 0, radius = 1) {
  let watered = 0;
  for (const { plot, strength } of sprinklerCoverage(grid, x, y, radius)) {
    if (plot.plant || plot.tilled) {
      waterPlot(plot, 0.3 * strength, day);
      watered++;
    }
  }
  return { ok: true, watered };
}

export function dripLine(grid, row, day = 0) {
  let watered = 0;
  for (let x = 0; x < grid.width; x++) {
    const plot = plotAt(grid, x, row);
    if (plot?.plant) {
      waterPlot(plot, 0.22, day);
      watered++;
    }
  }
  return { ok: true, watered, row };
}

export function createRainBarrel(capacity = 20) {
  return { capacity, stored: 0 };
}

export function barrelDayTick(barrel, weather) {
  const collected = round2(weather.rain * barrel.capacity * 0.35);
  barrel.stored = round2(clamp(barrel.stored + collected, 0, barrel.capacity));
  return { collected, stored: barrel.stored, full: barrel.stored >= barrel.capacity };
}

export function waterFromBarrel(barrel, grid, day = 0) {
  let watered = 0;
  const thirsty = grid.plots
    .filter((p) => p.plant && p.moisture < 0.55)
    .sort((a, b) => a.moisture - b.moisture);
  for (const plot of thirsty) {
    if (barrel.stored < 1) break;
    barrel.stored = round2(barrel.stored - 1);
    waterPlot(plot, 0.35, day);
    watered++;
  }
  return { ok: true, watered, stored: barrel.stored };
}

export function soilReport(grid) {
  const stats = gridStats(grid);
  const types = {};
  for (const p of grid.plots) types[p.soilType] = (types[p.soilType] || 0) + 1;
  return { ...stats, types,
    advice: stats.dry > 3 ? "dużo suchych grządek — podlej albo ściółkuj"
      : stats.hungry > 3 ? "ziemia głodna — kompost pomoże"
      : stats.soaked > 2 ? "za mokro — korzenie się duszą" : "ziemia szczęśliwa ☁️" };
}
