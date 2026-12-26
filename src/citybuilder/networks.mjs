import { buildingDef } from "./catalog.mjs";
import { dijkstraField } from "./pathfinding.mjs";
import { key } from "./grid.mjs";
export function isConductive(tile) {
  return tile.road || tile.buildingId !== null || tile.zone !== null;
}
export function networkPassable(tile) {
  return tile.terrain !== "water" && tile.terrain !== "hill";
}
export function networkStepCost(tile) {
  return isConductive(tile) ? 1 : 4;
}
export const MAX_NETWORK_DISTANCE = 72;
export function buildingTiles(grid, building) {
  return grid.rectTiles(building.x, building.y, building.w, building.h);
}
export function buildingCenter(building) {
  return { x: building.x + Math.floor(building.w / 2), y: building.y + Math.floor(building.h / 2) };
}
function allocateNetwork(grid, buildings, kind) {
  const genKey = kind === "power" ? "powerGen" : "waterGen";
  const useKey = kind === "power" ? "powerUse" : "waterUse";
  const flagKey = kind === "power" ? "powered" : "watered";
  const byKey = kind === "power" ? "poweredBy" : "wateredBy";
  const sources = [];
  let capacity = 0;
  let demand = 0;
  for (const building of buildings) {
    const def = buildingDef(building.type);
    const health = building.condition <= 5 ? 0 : Math.min(1, building.condition / 85);
    if (def[genKey] > 0) {
      const output = Math.round(def[genKey] * health);
      capacity += output;
      building[`${kind}Output`] = output;
      for (const tile of buildingTiles(grid, building)) {
        sources.push({ x: tile.x, y: tile.y, id: building.id });
      }
    } else {
      building[`${kind}Output`] = 0;
    }
    if (def[useKey] > 0) demand += def[useKey];
  }
  const field = dijkstraField(grid, sources, networkPassable, networkStepCost);
  const consumers = [];
  for (const building of buildings) {
    const def = buildingDef(building.type);
    let bestDist = Infinity;
    let sourceId = null;
    for (const tile of buildingTiles(grid, building)) {
      const dist = field.dist.get(key(tile.x, tile.y));
      if (dist !== undefined && dist < bestDist) {
        bestDist = dist;
        sourceId = field.sourceOf.get(key(tile.x, tile.y));
      }
    }
    if (bestDist > MAX_NETWORK_DISTANCE) {
      bestDist = Infinity;
      sourceId = null;
    }
    consumers.push({ building, need: def[useKey], dist: bestDist, sourceId });
  }
  consumers.sort((a, b) => {
    const aGen = buildingDef(a.building.type)[genKey] > 0 ? 0 : 1;
    const bGen = buildingDef(b.building.type)[genKey] > 0 ? 0 : 1;
    if (aGen !== bGen) return aGen - bGen;
    return a.dist - b.dist || a.building.id - b.building.id;
  });
  let remaining = capacity;
  let supplied = 0;
  let suppliedBuildings = 0;
  let shortBuildings = 0;
  const sourceLoad = new Map();
  for (const entry of consumers) {
    const { building, need, dist, sourceId } = entry;
    if (need <= 0) {
      building[flagKey] = dist !== Infinity;
      building[byKey] = building[flagKey] ? sourceId : null;
      continue;
    }
    if (dist === Infinity) {
      building[flagKey] = false;
      building[byKey] = null;
      shortBuildings++;
      continue;
    }
    if (remaining >= need) {
      remaining -= need;
      supplied += need;
      suppliedBuildings++;
      building[flagKey] = true;
      building[byKey] = sourceId;
      sourceLoad.set(sourceId, (sourceLoad.get(sourceId) || 0) + need);
    } else {
      building[flagKey] = false;
      building[byKey] = null;
      shortBuildings++;
    }
  }
  const byId = new Map(buildings.map((b) => [b.id, b]));
  for (const tile of grid.all()) {
    const dist = field.dist.get(key(tile.x, tile.y));
    const sourceId = field.sourceOf.get(key(tile.x, tile.y));
    const sourceBuilding = byId.get(sourceId);
    tile[flagKey] = isConductive(tile) && dist !== undefined && dist <= MAX_NETWORK_DISTANCE && capacity > 0 && (supplied > 0 || demand === 0);
    if (sourceBuilding && !sourceBuilding[flagKey] && buildingDef(sourceBuilding.type)[useKey] > 0) {
      tile[flagKey] = tile.buildingId === sourceId ? false : tile[flagKey];
    }
    tile[byKey] = tile[flagKey] ? sourceId ?? null : null;
  }
  for (const building of buildings) {
    for (const tile of buildingTiles(grid, building)) {
      tile[flagKey] = building[flagKey];
      tile[byKey] = building[byKey];
    }
  }
  return {
    kind,
    capacity,
    demand,
    supplied,
    remaining,
    suppliedBuildings,
    shortBuildings,
    utilization: capacity > 0 ? supplied / capacity : 0,
    coverage: demand > 0 ? supplied / demand : 1,
    sourceLoad: Object.fromEntries(sourceLoad),
  };
}
export function computeNetworks(grid, buildings) {
  const list = [...buildings];
  const power = allocateNetwork(grid, list, "power");
  const water = allocateNetwork(grid, list, "water");
  return { power, water };
}
export function networkSummary(networks) {
  const lines = [];
  for (const kind of ["power", "water"]) {
    const net = networks[kind];
    const pct = Math.round(net.coverage * 100);
    lines.push(`${kind}: ${net.supplied}/${net.demand} supplied (${pct}%), capacity ${net.capacity}, short buildings ${net.shortBuildings}`);
  }
  return lines;
}
export function utilityWarnings(networks) {
  const warnings = [];
  if (networks.power.capacity === 0) warnings.push("No power generation. Build a wind turbine or power plant.");
  else if (networks.power.coverage < 1) warnings.push(`Power shortage: ${networks.power.shortBuildings} building(s) unpowered.`);
  else if (networks.power.utilization > 0.9) warnings.push("Power grid above 90% utilization; add generation soon.");
  if (networks.water.capacity === 0) warnings.push("No water supply. Build a water tower.");
  else if (networks.water.coverage < 1) warnings.push(`Water shortage: ${networks.water.shortBuildings} building(s) without water.`);
  else if (networks.water.utilization > 0.9) warnings.push("Water supply above 90% utilization; add capacity soon.");
  return warnings;
}
export function requiredUtilities(buildings) {
  let power = 0;
  let water = 0;
  for (const building of buildings) {
    const def = buildingDef(building.type);
    power += def.powerUse;
    water += def.waterUse;
  }
  return { power, water };
}
export function generationTotals(buildings) {
  let power = 0;
  let water = 0;
  for (const building of buildings) {
    const def = buildingDef(building.type);
    power += def.powerGen;
    water += def.waterGen;
  }
  return { power, water };
}
