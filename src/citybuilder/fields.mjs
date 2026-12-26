import { buildingDef, TERRAINS } from "./catalog.mjs";
import { clamp } from "./rng.mjs";
import { buildingCenter } from "./networks.mjs";
export function spreadField(grid, sources, radius, falloff = 1) {
  const field = new Float64Array(grid.width * grid.height);
  for (const source of sources) {
    const r = Math.ceil(radius(source));
    const amount = source.amount;
    if (!amount) continue;
    for (let y = source.y - r; y <= source.y + r; y++) {
      for (let x = source.x - r; x <= source.x + r; x++) {
        if (!grid.inBounds(x, y)) continue;
        const dist = Math.hypot(x - source.x, y - source.y);
        if (dist > r) continue;
        const weight = Math.pow(Math.max(0, 1 - dist / (r + 1)), falloff);
        field[grid.index(x, y)] += amount * weight;
      }
    }
  }
  return field;
}
export function computePollution(grid, buildings, policyFactor = 1) {
  const sources = [];
  for (const building of buildings) {
    const def = buildingDef(building.type);
    if (!def.pollution) continue;
    const activity = def.zone ? clamp((building.occupancy || 0) / Math.max(1, building.capacity || 1), 0.25, 1) : 1;
    const center = buildingCenter(building);
    sources.push({ ...center, amount: def.pollution * activity, radius: def.pollution > 0 ? 6 : 5 });
  }
  const field = spreadField(grid, sources, (s) => s.radius, 1.4);
  let total = 0;
  let max = 0;
  let pollutedTiles = 0;
  for (const tile of grid.all()) {
    let value = field[grid.index(tile.x, tile.y)] * policyFactor;
    if (tile.terrain === "forest") value *= 0.72;
    if (tile.road && tile.traffic > 25) value += Math.min(10, (tile.traffic - 25) / 8);
    tile.pollution = Math.round(clamp(value, 0, 100) * 10) / 10;
    total += tile.pollution;
    max = Math.max(max, tile.pollution);
    if (tile.pollution > 25) pollutedTiles++;
  }
  const count = grid.width * grid.height;
  return { average: total / count, max, pollutedTiles };
}
export function computeServices(grid, buildings, educationBonus = 0) {
  for (const tile of grid.all()) tile.services = {};
  const providers = [];
  for (const building of buildings) {
    const def = buildingDef(building.type);
    if (!def.service || building.condition <= 10) continue;
    if (def.powerUse > 0 && !building.powered) continue;
    providers.push({ building, def, center: buildingCenter(building) });
  }
  const totals = {};
  for (const provider of providers) {
    const { def, center, building } = provider;
    const strength = clamp(building.condition / 100, 0.2, 1);
    const radius = def.radius;
    for (const tile of grid.disc(center.x, center.y, radius)) {
      const dist = Math.hypot(tile.x - center.x, tile.y - center.y);
      let value = strength * Math.pow(Math.max(0, 1 - dist / (radius + 1)), 0.8);
      if (def.service === "education") value *= 1 + educationBonus;
      const previous = tile.services[def.service] || 0;
      tile.services[def.service] = clamp(previous + value * (1 - previous), 0, 1);
    }
    if (!totals[def.service]) totals[def.service] = { capacity: 0, providers: 0, radius: 0 };
    totals[def.service].capacity += def.capacity;
    totals[def.service].providers++;
    totals[def.service].radius = Math.max(totals[def.service].radius, def.radius);
  }
  return { providers: providers.length, totals };
}
export function serviceCoverage(grid, buildings, service) {
  let covered = 0;
  let population = 0;
  let weighted = 0;
  for (const building of buildings) {
    if (buildingDef(building.type).zone !== "R") continue;
    const tile = grid.tile(building.x, building.y);
    const value = tile ? tile.services[service] || 0 : 0;
    const people = building.occupancy || 0;
    population += people;
    weighted += value * people;
    if (value > 0.25) covered += people;
  }
  return {
    service,
    coveredPopulation: covered,
    population,
    fraction: population > 0 ? covered / population : 0,
    weightedAverage: population > 0 ? weighted / population : 0,
  };
}
export function allServiceCoverage(grid, buildings) {
  const names = ["education", "health", "fire", "safety", "park", "sata", "waste"];
  const out = {};
  for (const name of names) out[name] = serviceCoverage(grid, buildings, name);
  return out;
}
export function computeLandValue(grid, buildings) {
  const cx = grid.width / 2;
  const cy = grid.height / 2;
  const maxDist = Math.hypot(cx, cy) || 1;
  let total = 0;
  let max = 0;
  for (const tile of grid.all()) {
    let value = 26;
    value += TERRAINS[tile.terrain].landBonus;
    value += 16 * (1 - Math.hypot(tile.x - cx, tile.y - cy) / maxDist);
    value -= tile.pollution * 0.55;
    value += (tile.services.park || 0) * 18;
    value += (tile.services.education || 0) * 10;
    value += (tile.services.health || 0) * 8;
    value += (tile.services.sata || 0) * 9;
    value += (tile.services.safety || 0) * 6;
    if (tile.powered) value += 5;
    if (tile.watered) value += 5;
    if (tile.zone === "C") value += 6;
    if (tile.zone === "I") value -= 8;
    for (const near of grid.neighbors(tile.x, tile.y, true)) {
      if (near.terrain === "water") value += 3;
      if (near.terrain === "forest") value += 1.5;
      if (near.zone === "I") value -= 2;
    }
    tile.landValue = Math.round(clamp(value, 0, 120) * 10) / 10;
    total += tile.landValue;
    max = Math.max(max, tile.landValue);
  }
  return { average: total / (grid.width * grid.height), max };
}
export function tileHappiness(tile, context) {
  let value = 48;
  value += (tile.services.education || 0) * 9;
  value += (tile.services.health || 0) * 9;
  value += (tile.services.fire || 0) * 4;
  value += (tile.services.safety || 0) * 7;
  value += (tile.services.park || 0) * 8;
  value += (tile.services.sata || 0) * 9;
  value -= tile.pollution * 0.45;
  value += clamp((tile.landValue - 40) * 0.18, -8, 12);
  value -= Math.max(0, context.taxRate - 9) * 1.6;
  value -= context.unemployment * 28;
  value -= context.congestion * 8;
  value += context.policyHappiness || 0;
  if (!tile.powered) value -= 14;
  if (!tile.watered) value -= 14;
  if (tile.damage > 0) value -= Math.min(25, tile.damage * 0.4);
  return Math.round(clamp(value, 0, 100) * 10) / 10;
}
export function computeHappiness(grid, buildings, context) {
  let weighted = 0;
  let population = 0;
  let happiest = null;
  let saddest = null;
  for (const tile of grid.all()) tile.happiness = tileHappiness(tile, context);
  for (const building of buildings) {
    if (buildingDef(building.type).zone !== "R") continue;
    const tile = grid.tile(building.x, building.y);
    const people = building.occupancy || 0;
    building.happiness = tile ? tile.happiness : 0;
    weighted += building.happiness * people;
    population += people;
    if (people > 0 && (!happiest || building.happiness > happiest.happiness)) happiest = building;
    if (people > 0 && (!saddest || building.happiness < saddest.happiness)) saddest = building;
  }
  return {
    average: population > 0 ? weighted / population : 50,
    happiestId: happiest ? happiest.id : null,
    saddestId: saddest ? saddest.id : null,
  };
}
export function crimeRate(coverage, unemployment, happiness) {
  const safety = coverage.safety ? coverage.safety.weightedAverage : 0;
  return clamp(0.22 - safety * 0.16 + unemployment * 0.25 - (happiness - 50) * 0.0015, 0.01, 0.6);
}
export function healthIndex(coverage, pollutionAverage, waterCoverage) {
  const health = coverage.health ? coverage.health.weightedAverage : 0;
  return clamp(55 + health * 35 - pollutionAverage * 0.7 + (waterCoverage - 0.5) * 20, 0, 100);
}
export function educationIndex(coverage, bonus = 0) {
  const education = coverage.education ? coverage.education.weightedAverage : 0;
  return clamp(20 + education * 75 + bonus * 100, 0, 100);
}
