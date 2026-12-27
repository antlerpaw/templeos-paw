// Plant lifecycle: sowing, growth stages, stress, genetics, pollination,
// harvest quality and perennial regrowth.
import { clamp, round2 } from "./rng.mjs";
import { getPlant, seasonFit, temperatureFit } from "./catalog.mjs";
import { consumeNutrients, fixNitrogen, nutrientFit } from "./soil.mjs";
import { cloudShade, growthSunFactor } from "./weather.mjs";

export const STAGES = ["seed", "sprout", "young", "growing", "budding", "mature", "withered"];
export const STAGE_GLYPHS = { seed: "·", sprout: "🌱", young: "🌿", growing: "🪴",
  budding: "🌷", mature: "✨", withered: "🥀" };

let nextPlantUid = 1;

export function stageForProgress(progress, health = 1) {
  if (health <= 0) return "withered";
  if (progress >= 1) return "mature";
  if (progress >= 0.75) return "budding";
  if (progress >= 0.45) return "growing";
  if (progress >= 0.2) return "young";
  if (progress >= 0.05) return "sprout";
  return "seed";
}

export function defaultGenes(rng) {
  return {
    vigor: round2(rng.range(0.8, 1.25)),
    sweetness: round2(rng.range(0.7, 1.3)),
    hardiness: round2(rng.range(0.7, 1.3)),
    size: round2(rng.range(0.8, 1.2)),
    hue: Math.floor(rng.range(0, 360)),
    mutation: null,
  };
}

const MUTATIONS = [
  { id: "golden", name: "złota mutacja", priceMult: 3, yieldMult: 1 },
  { id: "giant", name: "gigant", priceMult: 1.8, yieldMult: 2 },
  { id: "sparkly", name: "błyszcząca", priceMult: 2.2, yieldMult: 1 },
  { id: "cloudy", name: "chmurowa", priceMult: 2.5, yieldMult: 1.2 },
  { id: "tiny-cute", name: "maleńka urocza", priceMult: 1.6, yieldMult: 0.6 },
];

export function maybeMutate(genes, rng, luck = 0) {
  const chance = 0.012 + luck * 0.01;
  if (!rng.chance(chance)) return genes;
  const m = rng.pick(MUTATIONS);
  return { ...genes, mutation: m.id, vigor: round2(genes.vigor * 1.1) };
}

export function mutationDef(id) {
  return MUTATIONS.find((m) => m.id === id) || null;
}

export function crossbreed(a, b, rng) {
  const mix = (x, y) => round2(clamp((x + y) / 2 + rng.gaussian(0, 0.07), 0.5, 1.6));
  const child = {
    vigor: mix(a.vigor, b.vigor),
    sweetness: mix(a.sweetness, b.sweetness),
    hardiness: mix(a.hardiness, b.hardiness),
    size: mix(a.size, b.size),
    hue: Math.floor((a.hue + b.hue) / 2 + rng.range(-20, 20) + 360) % 360,
    mutation: rng.chance(0.06) ? (a.mutation || b.mutation) : null,
  };
  return maybeMutate(child, rng, 0.5);
}

export function sow(plot, plantId, day, rng, genes = null) {
  const def = getPlant(plantId);
  if (plot.plant) return { ok: false, reason: "occupied" };
  if (plot.blocked) return { ok: false, reason: "blocked" };
  if (!plot.tilled) return { ok: false, reason: "untilled" };
  const g = maybeMutate(genes || defaultGenes(rng), rng);
  plot.plant = {
    uid: nextPlantUid++, plantId, plantedDay: day, age: 0, progress: 0,
    health: 1, stage: "seed", genes: g, waterStressDays: 0, fedDays: 0,
    pollinated: false, harvestedCount: 0, qualitySum: 0, qualityDays: 0,
    namedBy: null, nickname: null,
  };
  return { ok: true, plant: plot.plant, def };
}

export function moistureFit(plot, def) {
  const ideal = def.waterNeed;
  const diff = Math.abs(plot.moisture - ideal);
  if (def.traits.includes("flood-lover") && plot.moisture > 0.7) return 1;
  return clamp(1 - diff * 1.7, 0.05, 1);
}

export function phFit(plot, def) {
  return clamp(1 - Math.abs(plot.ph - def.phIdeal) / 2.2, 0.1, 1);
}

// Stress factors for one day; returns a breakdown so UI/bot can explain.
export function stressBreakdown(plot, weather, opts = {}) {
  const plant = plot.plant;
  if (!plant) return null;
  const def = getPlant(plant.plantId);
  const shade = opts.shade ?? 0;
  const factors = {
    season: seasonFit(def, weather.season),
    temperature: temperatureFit(def, weather.temp),
    moisture: moistureFit(plot, def),
    sun: growthSunFactor({ ...weather, sun: clamp(weather.sun - shade, 0, 1) }, def.sunNeed),
    nutrients: clamp(nutrientFit(plot, def.nutrients), 0, 1),
    ph: phFit(plot, def),
    weeds: clamp(1 - plot.weed * 0.55, 0.3, 1),
    compaction: clamp(1 - plot.compaction * 0.35, 0.5, 1),
  };
  if (def.traits.includes("frost-hardy") && weather.type === "frost") {
    factors.temperature = Math.max(factors.temperature, 0.75);
  }
  if (def.traits.includes("shade-lover")) factors.sun = Math.max(factors.sun, 0.85);
  const weights = { season: 1.4, temperature: 1.2, moisture: 1.5, sun: 1,
    nutrients: 1.1, ph: 0.6, weeds: 0.7, compaction: 0.5 };
  let sum = 0;
  let wsum = 0;
  for (const [k, v] of Object.entries(factors)) {
    sum += v * weights[k];
    wsum += weights[k];
  }
  const overall = clamp(sum / wsum, 0, 1);
  const worst = Object.entries(factors).sort((a, b) => a[1] - b[1])[0];
  return { factors, overall: round2(overall), worst: worst[0], worstValue: round2(worst[1]) };
}

export function plantDayTick(plot, weather, rng, opts = {}) {
  const plant = plot.plant;
  if (!plant) return [];
  const def = getPlant(plant.plantId);
  const events = [];
  plant.age++;
  const shade = opts.cloudShade ?? cloudShade(opts.seed ?? 1, weather.day, plot.x, plot.y, weather.cloud);
  const stress = stressBreakdown(plot, weather, { shade });
  const rainbowBonus = weather.type === "rainbow" ? 1.35 : 1;
  const moonBonus = opts.fullMoon && def.traits.includes("night") ? 1.5 : 1;
  const beeBonus = opts.pollination && def.traits.includes("bee-magnet") ? 1.12 : 1;
  const growth = (1 / def.growDays) * stress.overall * plant.genes.vigor
    * rainbowBonus * moonBonus * beeBonus;
  const wasStage = plant.stage;
  if (plant.progress < 1) plant.progress = round2(clamp(plant.progress + growth, 0, 1));
  plant.qualitySum += stress.overall;
  plant.qualityDays++;
  // Health drifts toward conditions, buffered by hardiness genes.
  const target = clamp(stress.overall * 1.15, 0, 1);
  const rate = target < plant.health ? 0.22 / plant.genes.hardiness : 0.12;
  plant.health = round2(clamp(plant.health + (target - plant.health) * rate, 0, 1));
  if (plot.moisture < def.waterNeed * 0.45) {
    plant.waterStressDays++;
    if (plant.waterStressDays === 3) events.push({ kind: "thirsty", x: plot.x, y: plot.y,
      text: `${def.name} jest spragniona…` });
  } else {
    plant.waterStressDays = 0;
  }
  if (weather.type === "frost" && !def.traits.includes("frost-hardy")) {
    const dmg = rng.range(0.05, 0.2) / plant.genes.hardiness;
    plant.health = round2(clamp(plant.health - dmg, 0, 1));
    events.push({ kind: "frost-damage", x: plot.x, y: plot.y, amount: round2(dmg) });
  }
  if (weather.type === "storm" && def.traits.includes("tall") && rng.chance(0.3)) {
    plant.health = round2(clamp(plant.health - 0.15, 0, 1));
    events.push({ kind: "storm-bent", x: plot.x, y: plot.y, text: `${def.name} się pochyliła` });
  }
  consumeNutrients(plot, def.nutrients, 0.05 + plant.progress * 0.05);
  if (def.traits.includes("nitrogen-fixer")) fixNitrogen(plot, 0.035);
  if (opts.pollination && plant.stage === "budding" && rng.chance(0.4 + opts.pollination)) {
    if (!plant.pollinated) events.push({ kind: "pollinated", x: plot.x, y: plot.y });
    plant.pollinated = true;
  }
  plant.stage = stageForProgress(plant.progress, plant.health);
  if (plant.stage !== wasStage) {
    events.push({ kind: "stage", x: plot.x, y: plot.y, from: wasStage, to: plant.stage,
      text: `${def.name}: ${plant.stage}` });
  }
  if (plant.stage === "mature" && wasStage !== "mature") {
    events.push({ kind: "ready", x: plot.x, y: plot.y, text: `${def.glyph} ${def.name} gotowa!` });
  }
  if (plant.health <= 0.02 && plant.stage !== "withered") {
    plant.stage = "withered";
    events.push({ kind: "withered", x: plot.x, y: plot.y, text: `${def.name} uschła…` });
  }
  // Overripe perennials slowly lose quality if left unharvested.
  if (plant.progress >= 1 && plant.age > def.growDays * 2.2 && !def.perennial) {
    plant.health = round2(clamp(plant.health - 0.03, 0, 1));
  }
  return events;
}

export function qualityGrade(score) {
  if (score >= 0.92) return { grade: "S", label: "legendarna", priceMult: 2 };
  if (score >= 0.8) return { grade: "A", label: "wspaniała", priceMult: 1.5 };
  if (score >= 0.65) return { grade: "B", label: "dobra", priceMult: 1.15 };
  if (score >= 0.45) return { grade: "C", label: "zwykła", priceMult: 1 };
  return { grade: "D", label: "marna", priceMult: 0.6 };
}

export function harvest(plot, rng, opts = {}) {
  const plant = plot.plant;
  if (!plant) return { ok: false, reason: "empty" };
  const def = getPlant(plant.plantId);
  if (plant.stage === "withered") {
    plot.plant = null;
    plot.organic = round2(clamp(plot.organic + 0.08, 0, 1));
    return { ok: true, withered: true, items: [{ id: "compost", qty: 1 }] };
  }
  if (plant.progress < 1 && !opts.early) return { ok: false, reason: "not-ready",
    progress: plant.progress };
  const avgCare = plant.qualityDays ? plant.qualitySum / plant.qualityDays : 0.5;
  const qualityScore = clamp(avgCare * 0.55 + plant.health * 0.3
    + (plant.pollinated ? 0.1 : 0) + (opts.qualityBonus || 0), 0, 1);
  const grade = qualityGrade(qualityScore);
  const mut = mutationDef(plant.genes.mutation);
  let qty = def.yieldBase * plant.genes.size * (0.6 + qualityScore * 0.7);
  if (mut) qty *= mut.yieldMult;
  if (opts.early) qty *= plant.progress * 0.6;
  qty = Math.max(1, Math.round(qty * rng.range(0.85, 1.15)));
  const unitValue = Math.round(def.sellPrice * grade.priceMult
    * plant.genes.sweetness * (mut ? mut.priceMult : 1));
  const items = [{ id: `crop:${def.id}`, qty, grade: grade.grade, unitValue }];
  // Chance of bonus seeds, better with pollination / bee-magnet plants.
  const seedChance = 0.25 + (plant.pollinated ? 0.3 : 0)
    + (def.traits.includes("bee-magnet") ? 0.15 : 0);
  if (rng.chance(seedChance)) {
    items.push({ id: `seed:${def.id}`, qty: rng.int(1, 3), grade: grade.grade });
  }
  plant.harvestedCount++;
  let regrowing = false;
  if (def.perennial && plant.health > 0.25 && !opts.uproot) {
    plant.progress = round2(clamp(1 - def.regrowDays / def.growDays, 0.1, 0.9));
    plant.stage = stageForProgress(plant.progress, plant.health);
    plant.pollinated = false;
    plant.qualitySum = 0;
    plant.qualityDays = 0;
    regrowing = true;
  } else {
    plot.plant = null;
    plot.tilled = true;
  }
  return { ok: true, items, qty, grade, qualityScore: round2(qualityScore),
    unitValue, totalValue: unitValue * qty, regrowing, mutation: plant.genes.mutation };
}

export function uproot(plot) {
  if (!plot.plant) return { ok: false, reason: "empty" };
  const name = getPlant(plot.plant.plantId).name;
  plot.plant = null;
  plot.organic = round2(clamp(plot.organic + 0.04, 0, 1));
  return { ok: true, name };
}

export function transplant(fromPlot, toPlot) {
  if (!fromPlot.plant) return { ok: false, reason: "empty" };
  if (toPlot.plant || !toPlot.tilled) return { ok: false, reason: "target" };
  toPlot.plant = fromPlot.plant;
  fromPlot.plant = null;
  toPlot.plant.health = round2(clamp(toPlot.plant.health - 0.12, 0, 1));
  return { ok: true, shock: 0.12 };
}

export function daysToReady(plot, weather) {
  const plant = plot.plant;
  if (!plant) return null;
  if (plant.progress >= 1) return 0;
  const def = getPlant(plant.plantId);
  const stress = stressBreakdown(plot, weather);
  const perDay = Math.max(0.005, (1 / def.growDays) * stress.overall * plant.genes.vigor);
  return Math.ceil((1 - plant.progress) / perDay);
}

export function plantSummary(plot) {
  const plant = plot.plant;
  if (!plant) return null;
  const def = getPlant(plant.plantId);
  return { plantId: def.id, name: def.name, glyph: def.glyph, stage: plant.stage,
    progress: plant.progress, health: plant.health, age: plant.age,
    mutation: plant.genes.mutation, nickname: plant.nickname,
    ready: plant.progress >= 1 && plant.health > 0 };
}

export function companionBonus(grid, plot, neighborsFn) {
  // Some neighbours help: pest-repellent herbs, bee flowers, nitrogen fixers.
  let bonus = 0;
  const reasons = [];
  for (const nb of neighborsFn(grid, plot.x, plot.y)) {
    if (!nb.plant) continue;
    const def = getPlant(nb.plant.plantId);
    if (def.traits.includes("pest-repellent")) { bonus += 0.04; reasons.push("herb-guard"); }
    if (def.traits.includes("bee-magnet")) { bonus += 0.03; reasons.push("bees"); }
    if (def.traits.includes("nitrogen-fixer")) { bonus += 0.03; reasons.push("nitrogen"); }
    if (def.family === getPlant(plot.plant.plantId).family && nb.plant.plantId !== plot.plant.plantId) {
      bonus -= 0.02;
      reasons.push("family-rivalry");
    }
  }
  return { bonus: round2(clamp(bonus, -0.1, 0.2)), reasons };
}

// --- Seed saving and breeding selection. ----------------------------------
export function saveSeeds(plot, rng) {
  const plant = plot.plant;
  if (!plant) return { ok: false, reason: "empty" };
  if (plant.progress < 0.8) return { ok: false, reason: "too-young" };
  const def = getPlant(plant.plantId);
  const qty = Math.max(1, Math.round(rng.range(1, 4) * plant.health
    * (plant.pollinated ? 1.6 : 1)));
  plant.health = round2(clamp(plant.health - 0.08, 0, 1));
  return { ok: true, itemId: `seed:${def.id}`, qty, genes: { ...plant.genes },
    text: `zebrano nasiona: ${def.name} ×${qty}` };
}

export function breedingCandidates(grid) {
  const mature = grid.plots.filter((p) => p.plant && p.plant.progress >= 0.75
    && p.plant.health > 0.5);
  const byFamily = {};
  for (const plot of mature) {
    const def = getPlant(plot.plant.plantId);
    byFamily[def.family] = byFamily[def.family] || [];
    byFamily[def.family].push(plot);
  }
  const pairs = [];
  for (const [family, plots] of Object.entries(byFamily)) {
    for (let i = 0; i < plots.length; i++) {
      for (let j = i + 1; j < plots.length; j++) {
        const a = plots[i].plant;
        const b = plots[j].plant;
        const score = round2((a.genes.vigor + b.genes.vigor
          + a.genes.sweetness + b.genes.sweetness) / 4);
        pairs.push({ family, a: { x: plots[i].x, y: plots[i].y, plantId: a.plantId },
          b: { x: plots[j].x, y: plots[j].y, plantId: b.plantId }, score });
      }
    }
  }
  return pairs.sort((x, y) => y.score - x.score);
}

export function breedPlots(plotA, plotB, rng) {
  if (!plotA.plant || !plotB.plant) return { ok: false, reason: "empty" };
  const famA = getPlant(plotA.plant.plantId).family;
  const famB = getPlant(plotB.plant.plantId).family;
  if (famA !== famB) return { ok: false, reason: "different-family" };
  const genes = crossbreed(plotA.plant.genes, plotB.plant.genes, rng);
  const childPlantId = rng.chance(0.5) ? plotA.plant.plantId : plotB.plant.plantId;
  return { ok: true, itemId: `seed:${childPlantId}`, qty: rng.int(2, 5), genes,
    hybrid: plotA.plant.plantId !== plotB.plant.plantId };
}
