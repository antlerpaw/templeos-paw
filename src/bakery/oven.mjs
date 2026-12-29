// oven.mjs - model pieczenia: temperatura, czas, stopien wypieczenia, jakosc S-F.
// Piec to symulacja krokowa (minuty), zeby bot i testy mogly ja prowadzic deterministycznie.
import { RECIPE_BY_ID } from "./catalog.mjs";
import { clamp, clamp01, gaussian, gradeForScore, gradeMultiplier, round2 } from "./util.mjs";

export const OVEN_MIN_TEMP = 80;
export const OVEN_MAX_TEMP = 260;
export const AMBIENT_TEMP = 24;

export function createOven(options = {}) {
  return {
    slots: options.slots ?? 2,
    temp: options.temp ?? AMBIENT_TEMP,
    targetTemp: options.targetTemp ?? AMBIENT_TEMP,
    batches: [],
    nextBatchId: 1,
    totalBaked: 0,
    totalBurnt: 0,
    totalUnderdone: 0,
    heatRate: options.heatRate ?? 14,
    coolRate: options.coolRate ?? 6,
  };
}

export function freeSlots(oven) {
  return Math.max(0, oven.slots - oven.batches.length);
}

export function setOvenTemp(oven, temp) {
  const clamped = clamp(Math.round(temp), OVEN_MIN_TEMP, OVEN_MAX_TEMP);
  oven.targetTemp = clamped;
  return clamped;
}

export function ovenTick(oven, minutes = 1) {
  const events = [];
  for (let step = 0; step < minutes; step++) {
    moveTempTowardTarget(oven);
    for (const batch of oven.batches) {
      advanceBatch(oven, batch, events);
    }
  }
  return events;
}

function moveTempTowardTarget(oven) {
  if (oven.temp < oven.targetTemp) {
    oven.temp = Math.min(oven.targetTemp, oven.temp + oven.heatRate);
  } else if (oven.temp > oven.targetTemp) {
    oven.temp = Math.max(oven.targetTemp, oven.temp - oven.coolRate);
  }
}

function advanceBatch(oven, batch, events) {
  const recipe = RECIPE_BY_ID[batch.recipeId];
  batch.elapsed += 1;
  batch.tempSum += oven.temp;
  batch.tempSamples += 1;
  const heat = heatExposure(oven.temp, recipe);
  batch.doneness = clamp01(batch.doneness + heat / recipe.minutes);
  if (oven.temp > recipe.temp + recipe.tolerance + 28) {
    batch.scorch = clamp01(batch.scorch + 0.045);
    if (!batch.warnedScorch && batch.scorch > 0.25) {
      batch.warnedScorch = true;
      events.push({ type: "scorch-warning", batchId: batch.id, recipeId: batch.recipeId });
    }
  }
  if (oven.temp < recipe.temp - recipe.tolerance - 35 && batch.elapsed > 4) {
    batch.soggy = clamp01(batch.soggy + 0.02);
  }
  if (!batch.announcedReady && batch.doneness >= 0.92 && batch.doneness <= 1.08) {
    batch.announcedReady = true;
    events.push({ type: "batch-ready", batchId: batch.id, recipeId: batch.recipeId });
  }
  if (batch.doneness > 1.45 && !batch.announcedBurnt) {
    batch.announcedBurnt = true;
    events.push({ type: "batch-burnt", batchId: batch.id, recipeId: batch.recipeId });
  }
}

export function heatExposure(temp, recipe) {
  // 1.0 = idealne tempo wypiekania; zimny piec prawie nie piecze, goracy przyspiesza i pali.
  const ratio = temp / recipe.temp;
  if (ratio < 0.55) return 0.08;
  if (ratio < 0.8) return 0.35 + (ratio - 0.55) * 1.6;
  if (ratio <= 1.12) return 0.75 + (ratio - 0.8) * 0.9;
  return 1.04 + (ratio - 1.12) * 1.8;
}

export function startBatch(oven, recipeId, qty = 1, options = {}) {
  const recipe = RECIPE_BY_ID[recipeId];
  if (!recipe) return { ok: false, reason: "nieznany-przepis" };
  if (freeSlots(oven) <= 0) return { ok: false, reason: "piec-pelny" };
  const count = Math.max(1, Math.floor(qty));
  if (options.temp !== undefined) setOvenTemp(oven, options.temp);
  const batch = {
    id: oven.nextBatchId++,
    recipeId,
    qty: count,
    elapsed: 0,
    doneness: 0,
    scorch: 0,
    soggy: 0,
    tempSum: 0,
    tempSamples: 0,
    startedAtTick: options.tick ?? 0,
    qualityBonus: options.qualityBonus ?? 0,
    announcedReady: false,
    announcedBurnt: false,
    warnedScorch: false,
  };
  oven.batches.push(batch);
  return { ok: true, batch };
}

export function findBatch(oven, batchId) {
  return oven.batches.find((b) => b.id === batchId) || null;
}

export function averageBatchTemp(batch) {
  if (!batch.tempSamples) return AMBIENT_TEMP;
  return batch.tempSum / batch.tempSamples;
}

export function donenessLabel(doneness) {
  if (doneness < 0.45) return "surowe";
  if (doneness < 0.75) return "niedopieczone";
  if (doneness < 0.92) return "prawie gotowe";
  if (doneness <= 1.08) return "idealne";
  if (doneness <= 1.25) return "mocno rumiane";
  if (doneness <= 1.45) return "przypalone";
  return "zweglone";
}

export function qualityBreakdown(batch, options = {}) {
  const recipe = RECIPE_BY_ID[batch.recipeId];
  if (!recipe) throw new Error(`nieznany przepis ${batch.recipeId}`);
  const tolerance = recipe.tolerance + (options.tempToleranceBonus ?? 0);
  const avgTemp = averageBatchTemp(batch);
  const tempScore = 100 * gaussian(avgTemp, recipe.temp, tolerance);
  const donenessScore = 100 * gaussian(batch.doneness, 1, 0.16);
  const timeRatio = batch.elapsed / recipe.minutes;
  const timeScore = 100 * gaussian(timeRatio, 1, 0.38);
  const scorchPenalty = batch.scorch * 55;
  const soggyPenalty = batch.soggy * 30;
  const bonus = (batch.qualityBonus ?? 0) + (options.qualityBonus ?? 0);
  const sataBonus = recipe.tags.includes("osaka") ? (options.sataBonus ?? 0) : 0;
  let score = tempScore * 0.34 + donenessScore * 0.46 + timeScore * 0.2;
  score = score - scorchPenalty - soggyPenalty + bonus + sataBonus;
  score = clamp(score, 0, 100);
  return {
    score: round2(score),
    grade: gradeForScore(score),
    tempScore: round2(tempScore),
    donenessScore: round2(donenessScore),
    timeScore: round2(timeScore),
    scorchPenalty: round2(scorchPenalty),
    soggyPenalty: round2(soggyPenalty),
    bonus: round2(bonus + sataBonus),
    avgTemp: round2(avgTemp),
    doneness: round2(batch.doneness),
    label: donenessLabel(batch.doneness),
  };
}

export function finishBatch(oven, batchId, options = {}) {
  const index = oven.batches.findIndex((b) => b.id === batchId);
  if (index === -1) return { ok: false, reason: "brak-partii" };
  const [batch] = oven.batches.splice(index, 1);
  const quality = qualityBreakdown(batch, options);
  oven.totalBaked += batch.qty;
  if (quality.grade === "F" && batch.doneness > 1.25) oven.totalBurnt += batch.qty;
  if (batch.doneness < 0.75) oven.totalUnderdone += batch.qty;
  const items = [];
  for (let i = 0; i < batch.qty; i++) {
    items.push(makeBakedItem(batch, quality, i, options));
  }
  return { ok: true, batch, quality, items };
}

export function makeBakedItem(batch, quality, index = 0, options = {}) {
  const recipe = RECIPE_BY_ID[batch.recipeId];
  const freshness = clamp01(1 - Math.max(0, batch.doneness - 1.1) * 0.8);
  return {
    uid: `item-${batch.id}-${index}`,
    recipeId: batch.recipeId,
    name: recipe.name,
    emoji: recipe.emoji,
    grade: quality.grade,
    score: quality.score,
    doneness: quality.doneness,
    label: quality.label,
    bakedAtTick: options.tick ?? batch.startedAtTick + batch.elapsed,
    ageMinutes: 0,
    freshness: round2(freshness),
    price: suggestedPrice(recipe, quality.grade, options),
  };
}

export function suggestedPrice(recipe, grade, options = {}) {
  // Both markups use the same graded unit price. The festival never scales the markup.
  const festival = options.festivalTag && recipe.tags.includes(options.festivalTag) ? options.festivalBonus ?? 0 : 0;
  const price = recipe.price * gradeMultiplier(grade) * ((options.priceFactor ?? 1) + festival);
  return Math.max(1, Math.round(price));
}

export function idealBakePlan(recipeId, currentTemp = AMBIENT_TEMP, heatRate = 14) {
  const recipe = RECIPE_BY_ID[recipeId];
  if (!recipe) return null;
  const warmup = Math.max(0, Math.ceil((recipe.temp - currentTemp) / heatRate));
  return {
    recipeId,
    targetTemp: recipe.temp,
    minutes: recipe.minutes,
    warmupMinutes: warmup,
    totalMinutes: warmup + recipe.minutes,
    tolerance: recipe.tolerance,
    hint: `rozgrzej do ${recipe.temp}C i piecz ${recipe.minutes} min (˶ᵔᵕᵔ˶)`,
  };
}

export function simulateBake(recipeId, options = {}) {
  // Szybka symulacja "co jesli" dla bota i UI: nie rusza prawdziwego pieca.
  const recipe = RECIPE_BY_ID[recipeId];
  if (!recipe) return null;
  const oven = createOven({ slots: 1, temp: options.startTemp ?? recipe.temp });
  setOvenTemp(oven, options.temp ?? recipe.temp);
  const started = startBatch(oven, recipeId, options.qty ?? 1, options);
  const minutes = options.minutes ?? recipe.minutes;
  ovenTick(oven, minutes);
  const quality = qualityBreakdown(started.batch, options);
  return { recipe, batch: started.batch, quality, ovenTemp: oven.temp };
}

export function bestTempFor(recipeId, minutes) {
  const recipe = RECIPE_BY_ID[recipeId];
  if (!recipe) return null;
  let best = null;
  for (let temp = recipe.temp - 40; temp <= recipe.temp + 40; temp += 2) {
    const sim = simulateBake(recipeId, { temp, minutes, startTemp: temp });
    if (!best || sim.quality.score > best.quality.score) {
      best = { temp, quality: sim.quality };
    }
  }
  return best;
}

export function ovenStatus(oven) {
  return {
    temp: Math.round(oven.temp),
    targetTemp: oven.targetTemp,
    slots: oven.slots,
    used: oven.batches.length,
    free: freeSlots(oven),
    totalBaked: oven.totalBaked,
    totalBurnt: oven.totalBurnt,
    batches: oven.batches.map((batch) => batchStatus(batch)),
  };
}

export function batchStatus(batch) {
  const recipe = RECIPE_BY_ID[batch.recipeId];
  const quality = qualityBreakdown(batch);
  return {
    id: batch.id,
    recipeId: batch.recipeId,
    name: recipe ? recipe.name : batch.recipeId,
    emoji: recipe ? recipe.emoji : "🍞",
    qty: batch.qty,
    elapsed: batch.elapsed,
    idealMinutes: recipe ? recipe.minutes : 0,
    doneness: round2(batch.doneness),
    label: donenessLabel(batch.doneness),
    projectedGrade: quality.grade,
    projectedScore: quality.score,
    ready: batch.doneness >= 0.92 && batch.doneness <= 1.12,
    danger: batch.doneness > 1.25 || batch.scorch > 0.4,
  };
}

export function ageItems(items, minutes) {
  // Wypieki na witrynie starzeja sie; po ~6h sa juz tylko wspomnieniem.
  const spoiled = [];
  const kept = [];
  for (const item of items) {
    item.ageMinutes = (item.ageMinutes ?? 0) + minutes;
    const decay = minutes / 360;
    // A one-minute tick is smaller than 0.01. Round only for display.
    item.freshness = clamp01((item.freshness ?? 1) - decay);
    if (item.freshness <= 0.05) spoiled.push(item);
    else kept.push(item);
  }
  return { kept, spoiled };
}

export function itemFreshnessLabel(item) {
  const f = item.freshness ?? 1;
  if (f >= 0.85) return "prosto z pieca";
  if (f >= 0.6) return "swieze";
  if (f >= 0.35) return "troche zmeczone";
  if (f >= 0.12) return "suche jak chmurka bez deszczu";
  return "do wyrzucenia";
}

export function effectiveItemScore(item) {
  const freshness = item.freshness ?? 1;
  return round2(item.score * (0.55 + 0.45 * freshness));
}

export function effectiveItemGrade(item) {
  return gradeForScore(effectiveItemScore(item));
}
