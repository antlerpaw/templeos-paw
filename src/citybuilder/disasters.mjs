import { DISASTERS, buildingDef } from "./catalog.mjs";
import { clamp } from "./rng.mjs";
export function disasterChance(kind, city) {
  const def = DISASTERS[kind];
  if (!def) throw new RangeError(`unknown disaster: ${kind}`);
  let chance = def.baseChance * city.disasterFactor;
  if (kind === "fire") {
    const fireCover = city.coverage && city.coverage.fire ? city.coverage.fire.weightedAverage : 0;
    chance *= 1.25 - fireCover * 0.75;
    chance *= 1 + Math.min(1, city.buildings.size / 220);
  }
  if (kind === "flood") {
    let risky = 0;
    let total = 0;
    for (const tile of city.grid.all()) {
      if (tile.buildingId === null) continue;
      total++;
      if (tile.floodRisk > 0.45) risky++;
    }
    chance *= total ? 0.25 + (risky / total) * 2.2 : 0.1;
  }
  if (kind === "sataRain") chance *= 1 + (city.coverage && city.coverage.sata ? city.coverage.sata.weightedAverage : 0);
  return clamp(chance, 0, 0.35);
}
export function rollDisaster(city) {
  const kinds = Object.keys(DISASTERS);
  for (const kind of kinds) {
    if (city.rng.chance(disasterChance(kind, city))) return kind;
  }
  return null;
}
function pickEpicenter(city, kind) {
  const buildings = [...city.buildings.values()];
  if (kind === "flood") {
    const risky = buildings.filter((b) => {
      const tile = city.grid.tile(b.x, b.y);
      return tile && tile.floodRisk > 0.35;
    });
    if (risky.length) {
      const chosen = city.rng.pick(risky);
      return { x: chosen.x, y: chosen.y };
    }
  }
  if (buildings.length && kind !== "tornado") {
    const chosen = city.rng.pick(buildings);
    return { x: chosen.x, y: chosen.y };
  }
  return { x: city.rng.int(0, city.grid.width - 1), y: city.rng.int(0, city.grid.height - 1) };
}
export function applyDisaster(city, kind, epicenter = null, intensity = 1) {
  const def = DISASTERS[kind];
  if (!def) throw new RangeError(`unknown disaster: ${kind}`);
  const center = epicenter || pickEpicenter(city, kind);
  const strength = clamp(intensity, 0.25, 3);
  const affected = new Set();
  let tilesDamaged = 0;
  let populationLost = 0;
  let repairCost = 0;
  const path = [];
  if (kind === "tornado") {
    let x = center.x;
    let y = center.y;
    const steps = city.rng.int(6, 14);
    let dx = city.rng.pick([-1, 0, 1]);
    let dy = city.rng.pick([-1, 1]);
    for (let i = 0; i < steps; i++) {
      path.push({ x, y });
      if (city.rng.chance(0.25)) dx = city.rng.pick([-1, 0, 1]);
      x = clamp(x + dx, 0, city.grid.width - 1);
      y = clamp(y + dy, 0, city.grid.height - 1);
    }
  } else {
    path.push(center);
  }
  const radius = Math.max(1, Math.round(def.radius * Math.sqrt(strength)));
  for (const point of path) {
    for (const tile of city.grid.disc(point.x, point.y, radius)) {
      const dist = Math.hypot(tile.x - point.x, tile.y - point.y);
      const falloff = Math.max(0, 1 - dist / (radius + 1));
      let damage = def.damage * strength * falloff;
      if (kind === "fire") {
        const cover = tile.services.fire || 0;
        damage *= 1 - cover * 0.72;
        if (tile.terrain === "forest") damage *= 1.35;
      }
      if (kind === "flood") damage *= 0.25 + tile.floodRisk;
      if (kind === "sataRain") damage = def.damage * falloff;
      if (damage > 1) tilesDamaged++;
      tile.damage = clamp(tile.damage + Math.max(0, damage), 0, 100);
      if (tile.buildingId !== null) affected.add(tile.buildingId);
    }
  }
  for (const id of affected) {
    const building = city.buildings.get(id);
    if (!building) continue;
    const tile = city.grid.tile(building.x, building.y);
    const localDamage = tile ? tile.damage : 0;
    let damage = def.damage * strength * 0.55;
    if (kind === "fire") damage *= 1 - ((tile && tile.services.fire) || 0) * 0.7;
    if (kind === "sataRain") {
      building.condition = clamp(building.condition + 12, 0, 100);
      building.happiness = clamp((building.happiness || 50) + 9, 0, 100);
      continue;
    }
    building.condition = clamp(building.condition - damage, 0, 100);
    const before = building.occupancy || 0;
    const lossRate = clamp((damage / 130) + localDamage / 420, 0, 0.75);
    building.occupancy = Math.max(0, Math.round(before * (1 - lossRate)));
    if (buildingDef(building.type).zone === "R") populationLost += before - building.occupancy;
    repairCost += Math.round(damage * 4 + buildingDef(building.type).cost * 0.04);
    if (building.condition <= 3 && buildingDef(building.type).auto) {
      building.abandoned = true;
      building.occupancy = 0;
    }
  }
  const event = {
    kind,
    name: def.name,
    x: center.x,
    y: center.y,
    radius,
    intensity: strength,
    month: city.month,
    year: city.year,
    tick: city.tickCount,
    buildingsAffected: affected.size,
    tilesDamaged,
    populationLost,
    repairCost: kind === "sataRain" ? 0 : repairCost,
    path: kind === "tornado" ? path : undefined,
    message: disasterMessage(kind, center, affected.size, populationLost),
  };
  city.disasterHistory.push(event);
  city.logEvent(event.message, kind === "sataRain" ? "cute" : "disaster");
  if (kind === "sataRain") city.sataRainCount = (city.sataRainCount || 0) + 1;
  return event;
}
export function disasterMessage(kind, center, affected, populationLost) {
  if (kind === "sataRain") return `🍩 Sata andagi rained softly near (${center.x},${center.y}); everyone smiled and ate one.`;
  if (kind === "fire") return `Fire near (${center.x},${center.y}) affected ${affected} building(s); ${populationLost} resident(s) displaced.`;
  if (kind === "flood") return `Flood near (${center.x},${center.y}) affected ${affected} building(s); ${populationLost} resident(s) displaced.`;
  if (kind === "earthquake") return `Earthquake near (${center.x},${center.y}) shook ${affected} building(s); ${populationLost} resident(s) displaced.`;
  if (kind === "tornado") return `Tornado touched down near (${center.x},${center.y}) and hit ${affected} building(s).`;
  return `${kind} near (${center.x},${center.y})`;
}
export function repairBuilding(city, buildingId) {
  const building = city.buildings.get(buildingId);
  if (!building) return { ok: false, reason: "no such building" };
  const missing = 100 - building.condition;
  if (missing <= 0) return { ok: true, cost: 0, building };
  const cost = Math.ceil(missing * 3 + buildingDef(building.type).cost * 0.08);
  if (city.funds < cost) return { ok: false, reason: "insufficient funds", cost };
  city.funds -= cost;
  building.condition = 100;
  building.abandoned = false;
  for (const tile of city.grid.rectTiles(building.x, building.y, building.w, building.h)) tile.damage = 0;
  city.logEvent(`Repaired ${buildingDef(building.type).name} #${building.id} for ${cost}.`, "repair");
  return { ok: true, cost, building };
}
export function repairAll(city, budget = Infinity) {
  let spent = 0;
  let repaired = 0;
  const damaged = [...city.buildings.values()]
    .filter((b) => b.condition < 92)
    .sort((a, b) => a.condition - b.condition);
  for (const building of damaged) {
    const estimate = Math.ceil((100 - building.condition) * 3 + buildingDef(building.type).cost * 0.08);
    if (spent + estimate > budget) continue;
    const result = repairBuilding(city, building.id);
    if (result.ok) {
      spent += result.cost;
      repaired++;
    }
  }
  return { repaired, spent };
}
