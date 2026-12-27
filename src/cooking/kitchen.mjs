import { STATIONS, STATION_BY_ID, recipe } from './data.mjs';
import { clamp, gaussianScore, requireCondition, round2 } from './util.mjs';

export const QUALITY_GRADES = [
  { min: 0.93, grade: 'S', label: 'chmurkowo idealne', priceFactor: 1.6, stampChance: 0.9 },
  { min: 0.82, grade: 'A', label: 'bardzo pyszne', priceFactor: 1.35, stampChance: 0.6 },
  { min: 0.68, grade: 'B', label: 'smaczne', priceFactor: 1.12, stampChance: 0.3 },
  { min: 0.5, grade: 'C', label: 'w porządku', priceFactor: 0.92, stampChance: 0.1 },
  { min: 0.32, grade: 'D', label: 'trochę smutne', priceFactor: 0.65, stampChance: 0 },
  { min: 0, grade: 'F', label: 'przypalone marzenie', priceFactor: 0.3, stampChance: 0 },
];

export function gradeForQuality(quality) {
  for (const entry of QUALITY_GRADES) {
    if (quality >= entry.min) return entry;
  }
  return QUALITY_GRADES[QUALITY_GRADES.length - 1];
}

export function createStations(upgradeLevels = {}) {
  return STATIONS.map((def) => {
    const level = upgradeLevels[`station:${def.id}`] ?? upgradeLevels[`${def.id}_plus`] ?? 0;
    return {
      id: def.id,
      name: def.name,
      temp: def.defaultTemp,
      targetTemp: def.defaultTemp,
      slots: def.slots + (level >= 3 ? 1 : 0),
      level,
      wear: 0,
      busySlots: 0,
    };
  });
}

export function stationById(state, stationId) {
  const station = state.stations.find((s) => s.id === stationId);
  requireCondition(station, 'no_station', `brak stanowiska: ${stationId}`);
  return station;
}

export function freeSlots(state, stationId) {
  const station = stationById(state, stationId);
  const used = state.cooking.filter((job) => job.stationId === stationId).length;
  return station.slots - used;
}

export function setStationTemp(state, stationId, temp) {
  const station = stationById(state, stationId);
  const limits = { fryer: [80, 220], griddle: [60, 240], oven: [60, 250], stove: [30, 120], drink_bar: [0, 95], prep: [4, 40] };
  const [min, max] = limits[stationId] ?? [0, 250];
  station.targetTemp = clamp(temp, min, max);
  return station.targetTemp;
}

export function stationSpeedFactor(station) {
  return 1 + station.level * 0.12 - clamp(station.wear, 0, 1) * 0.15;
}

export function stationStability(station) {
  return clamp(0.72 + station.level * 0.09 - station.wear * 0.2, 0.4, 1);
}

export function startCookingJob(state, recipeId, options = {}) {
  const def = recipe(recipeId);
  requireCondition(def.unlockLevel <= state.level, 'locked_recipe', `przepis ${def.name} wymaga poziomu ${def.unlockLevel}`);
  const station = stationById(state, def.station);
  requireCondition(freeSlots(state, def.station) > 0, 'station_busy', `stanowisko ${station.name} jest zajęte`);
  for (const [ingId, qty] of Object.entries(def.ingredients)) {
    requireCondition((state.inventory[ingId] ?? 0) >= qty, 'missing_ingredient', `brakuje składnika: ${ingId}`);
  }
  for (const [ingId, qty] of Object.entries(def.ingredients)) {
    state.inventory[ingId] -= qty;
    if (state.inventory[ingId] <= 0) delete state.inventory[ingId];
  }
  if (options.autoTemp !== false) setStationTemp(state, def.station, def.idealTemp);
  const job = {
    id: `job-${state.nextId++}`,
    recipeId,
    stationId: def.station,
    startedTick: state.tick,
    elapsed: 0,
    dishTemp: def.station === 'drink_bar' ? 18 : 20,
    doneness: 0,
    browning: 0,
    moisture: 1,
    tempErrorIntegral: 0,
    tempSamples: 0,
    flips: 0,
    stirred: 0,
    customerId: options.customerId ?? null,
    perfectWindowTicks: 0,
  };
  state.cooking.push(job);
  station.busySlots = state.cooking.filter((j) => j.stationId === station.id).length;
  return job;
}

export function flipJob(state, jobId) {
  const job = state.cooking.find((j) => j.id === jobId);
  requireCondition(job, 'no_job', `brak dania na stanowisku: ${jobId}`);
  job.flips += 1;
  job.browning = clamp(job.browning - 0.04, 0, 2);
  job.moisture = clamp(job.moisture - 0.01, 0, 1);
  return job;
}

export function stirJob(state, jobId) {
  const job = state.cooking.find((j) => j.id === jobId);
  requireCondition(job, 'no_job', `brak dania na stanowisku: ${jobId}`);
  job.stirred += 1;
  job.tempErrorIntegral *= 0.92;
  return job;
}

function heatTransferRate(stationId) {
  const rates = { fryer: 0.16, griddle: 0.11, oven: 0.045, stove: 0.07, drink_bar: 0.22, prep: 0.05 };
  return rates[stationId] ?? 0.08;
}

export function tickKitchen(state, rng, dt = 1) {
  const events = [];
  for (const station of state.stations) {
    const stability = stationStability(station);
    const drift = (rng.next() - 0.5) * (1 - stability) * 6;
    const approach = clamp(dt * 0.25, 0, 1);
    station.temp += (station.targetTemp - station.temp) * approach + drift * dt;
    station.wear = clamp(station.wear + dt * 0.00004 * (station.busySlots > 0 ? 2 : 0.4), 0, 1);
  }
  for (const job of state.cooking) {
    const def = recipe(job.recipeId);
    const station = stationById(state, job.stationId);
    const rate = heatTransferRate(job.stationId) * stationSpeedFactor(station);
    job.elapsed += dt;
    job.dishTemp += (station.temp - job.dishTemp) * clamp(rate * dt, 0, 1);
    const tempRatio = def.idealTemp === 0 ? 1 : job.dishTemp / Math.max(1, def.idealTemp);
    const coldDish = def.idealTemp < 30;
    const cookingPower = coldDish
      ? clamp(1.15 - Math.abs(job.dishTemp - def.idealTemp) / 30, 0.1, 1.2)
      : clamp(tempRatio, 0, 1.8);
    job.doneness += (dt / def.cookTime) * cookingPower;
    if (!coldDish && job.dishTemp > def.idealTemp + def.tempTolerance) {
      job.browning += dt * (job.dishTemp - def.idealTemp) / 900;
      job.moisture = clamp(job.moisture - dt * 0.0012, 0.35, 1);
    }
    if (!coldDish && job.dishTemp > 60) {
      job.moisture = clamp(job.moisture - dt * 0.00035, 0.35, 1);
    }
    job.tempErrorIntegral += Math.abs(station.temp - def.idealTemp) * dt;
    job.tempSamples += dt;
    if (job.doneness >= 0.92 && job.doneness <= 1.12) job.perfectWindowTicks += dt;
    if (job.doneness > 1.55 && !job.warnedBurnt) {
      job.warnedBurnt = true;
      events.push({ type: 'burning', jobId: job.id, recipeId: job.recipeId, message: `${def.name} zaczyna pachnieć zbyt odważnie...` });
    }
    if (job.doneness >= 0.95 && job.doneness < 1.0 && !job.warnedReady) {
      job.warnedReady = true;
      events.push({ type: 'almost_ready', jobId: job.id, recipeId: job.recipeId, message: `${def.name} prawie gotowe (´꒳\`)` });
    }
  }
  for (const dish of state.dishes) {
    dish.age += dt;
    dish.freshness = clamp(dish.freshness - dt * dish.freshnessDecay, 0, 1);
    const def = recipe(dish.recipeId);
    dish.servingTemp += ((def.idealTemp < 30 ? 22 : 24) - dish.servingTemp) * 0.01 * dt;
  }
  return events;
}

export function jobQuality(state, job) {
  const def = recipe(job.recipeId);
  const training = state.upgrades.training ?? 0;
  const donenessScore = gaussianScore(job.doneness, 1, 0.17);
  const meanTempError = job.tempSamples > 0 ? job.tempErrorIntegral / job.tempSamples : 0;
  const tempScore = gaussianScore(meanTempError, 0, def.tempTolerance * 1.6);
  const timeScore = gaussianScore(job.elapsed, def.cookTime, def.timeTolerance * 2.2);
  const browningPenalty = clamp(job.browning, 0, 1) * 0.35;
  const moistureScore = clamp(job.moisture, 0, 1);
  const technique = clamp((job.flips + job.stirred) / Math.max(2, def.difficulty * 2), 0, 1);
  let quality = donenessScore * 0.46 + tempScore * 0.24 + timeScore * 0.14 + moistureScore * 0.1 + technique * 0.06;
  quality -= browningPenalty;
  quality += training * 0.015 - def.difficulty * 0.012;
  return clamp(round2(quality), 0, 1);
}

export function jobProgress(job) {
  const def = recipe(job.recipeId);
  return {
    jobId: job.id,
    recipeId: job.recipeId,
    name: def.name,
    stationId: job.stationId,
    elapsed: job.elapsed,
    cookTime: def.cookTime,
    doneness: round2(job.doneness),
    dishTemp: round2(job.dishTemp),
    idealTemp: def.idealTemp,
    inPerfectWindow: job.doneness >= 0.92 && job.doneness <= 1.12,
    overcooked: job.doneness > 1.3,
    undercooked: job.doneness < 0.75,
  };
}

export function finishCookingJob(state, jobId) {
  const index = state.cooking.findIndex((j) => j.id === jobId);
  requireCondition(index >= 0, 'no_job', `brak dania na stanowisku: ${jobId}`);
  const [job] = state.cooking.splice(index, 1);
  const def = recipe(job.recipeId);
  const quality = jobQuality(state, job);
  const grade = gradeForQuality(quality);
  const dish = {
    id: `dish-${state.nextId++}`,
    recipeId: job.recipeId,
    name: def.name,
    quality,
    grade: grade.grade,
    gradeLabel: grade.label,
    priceFactor: grade.priceFactor,
    doneness: round2(job.doneness),
    cookedTick: state.tick,
    age: 0,
    freshness: 1,
    freshnessDecay: def.tags.includes('cold') ? 0.0022 : 0.0014,
    servingTemp: round2(job.dishTemp),
    idealTemp: def.idealTemp,
    customerId: job.customerId,
    stampShape: def.stampShape,
  };
  state.dishes.push(dish);
  const station = stationById(state, job.stationId);
  station.busySlots = state.cooking.filter((j) => j.stationId === station.id).length;
  state.stats.cooked += 1;
  if (grade.grade === 'S') state.stats.perfect += 1;
  if (grade.grade === 'F') state.stats.burnt += 1;
  return dish;
}

export function discardDish(state, dishId) {
  const index = state.dishes.findIndex((d) => d.id === dishId);
  requireCondition(index >= 0, 'no_dish', `brak dania: ${dishId}`);
  const [dish] = state.dishes.splice(index, 1);
  state.stats.wasted += 1;
  return dish;
}

export function dishEffectiveQuality(dish) {
  const tempGap = Math.abs(dish.servingTemp - dish.idealTemp);
  const tempFactor = gaussianScore(tempGap, 0, dish.idealTemp < 30 ? 14 : 55);
  return clamp(dish.quality * (0.55 + 0.45 * dish.freshness) * (0.7 + 0.3 * tempFactor), 0, 1);
}

export function repairStation(state, stationId, costPerWear = 60) {
  const station = stationById(state, stationId);
  const cost = Math.ceil(station.wear * costPerWear);
  requireCondition(state.coins >= cost, 'no_coins', 'brakuje monet na naprawę');
  state.coins -= cost;
  station.wear = 0;
  return { stationId, cost };
}

export function kitchenSummary(state) {
  return state.stations.map((station) => ({
    id: station.id,
    name: station.name,
    temp: round2(station.temp),
    targetTemp: station.targetTemp,
    slots: station.slots,
    free: freeSlots(state, station.id),
    wear: round2(station.wear),
    level: station.level,
    known: Boolean(STATION_BY_ID.get(station.id)),
  }));
}
