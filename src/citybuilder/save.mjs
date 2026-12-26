import { fnv1a } from "./rng.mjs";
import { BUILDINGS, TERRAINS, ZONES } from "./catalog.mjs";
export const SAVE_VERSION = 1;
const TERRAIN_CODES = { land: "l", forest: "f", hill: "h", water: "w", beach: "b" };
const CODE_TERRAINS = Object.fromEntries(Object.entries(TERRAIN_CODES).map(([k, v]) => [v, k]));
export function serializeCity(city) {
  const terrainRows = [];
  const zoneRows = [];
  const roadRows = [];
  const damageRows = [];
  for (let y = 0; y < city.grid.height; y++) {
    let terrain = "";
    let zone = "";
    let road = "";
    const damage = [];
    for (let x = 0; x < city.grid.width; x++) {
      const tile = city.grid.tile(x, y);
      terrain += TERRAIN_CODES[tile.terrain] || "l";
      zone += tile.zone || "-";
      road += tile.road ? "R" : "-";
      damage.push(Math.round(tile.damage));
    }
    terrainRows.push(terrain);
    zoneRows.push(zone);
    roadRows.push(road);
    damageRows.push(damage);
  }
  const data = {
    version: SAVE_VERSION,
    kind: "templeos-paw-citybuilder",
    name: city.name,
    seed: city.seed,
    width: city.grid.width,
    height: city.grid.height,
    difficulty: city.difficulty,
    funds: Math.round(city.funds * 100) / 100,
    debt: city.debt,
    loanRate: city.loanRate,
    taxes: { ...city.taxes },
    policies: { ...city.policies },
    month: city.month,
    year: city.year,
    tickCount: city.tickCount,
    nextBuildingId: city.nextBuildingId,
    rng: city.rng.snapshot(),
    terrainRows,
    zoneRows,
    roadRows,
    damageRows,
    buildings: [...city.buildings.values()].map(serializeBuilding),
    milestonesAchieved: [...city.milestonesAchieved],
    goalsAchieved: [...city.goalsAchieved],
    milestoneHistory: city.milestoneHistory,
    disasterHistory: city.disasterHistory.slice(-40),
    history: city.history.slice(-120),
    eventLog: city.eventLog.slice(-80),
    sataRainCount: city.sataRainCount || 0,
    totalTaxCollected: city.totalTaxCollected,
    totalSpent: city.totalSpent,
  };
  data.checksum = checksumOf(data);
  return data;
}
export function serializeBuilding(building) {
  return {
    id: building.id,
    type: building.type,
    x: building.x,
    y: building.y,
    w: building.w,
    h: building.h,
    level: building.level,
    occupancy: building.occupancy,
    capacity: building.capacity,
    condition: Math.round(building.condition * 10) / 10,
    age: building.age,
    abandoned: Boolean(building.abandoned),
    builtTick: building.builtTick,
  };
}
export function checksumOf(data) {
  const copy = { ...data };
  delete copy.checksum;
  return fnv1a(JSON.stringify(copy));
}
export function saveToJson(city, pretty = false) {
  const data = serializeCity(city);
  return pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
}
export function parseSave(input) {
  let data = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch (error) {
      throw new SyntaxError(`invalid city save JSON: ${error.message}`);
    }
  }
  validateSave(data);
  return data;
}
export function validateSave(data) {
  if (!data || typeof data !== "object") throw new TypeError("city save must be an object");
  if (data.kind !== "templeos-paw-citybuilder") throw new TypeError("not a TempleOS-paw city save");
  if (data.version !== SAVE_VERSION) throw new RangeError(`unsupported city save version: ${data.version}`);
  if (!Number.isInteger(data.width) || !Number.isInteger(data.height)) throw new TypeError("save missing dimensions");
  if (data.width < 4 || data.width > 256 || data.height < 4 || data.height > 256) throw new RangeError("save dimensions out of range");
  for (const field of ["terrainRows", "zoneRows", "roadRows"]) {
    if (!Array.isArray(data[field]) || data[field].length !== data.height) {
      throw new TypeError(`save field ${field} must have ${data.height} rows`);
    }
    for (const row of data[field]) {
      if (typeof row !== "string" || row.length !== data.width) throw new TypeError(`save field ${field} row width mismatch`);
    }
  }
  for (const row of data.terrainRows) {
    for (const ch of row) if (!CODE_TERRAINS[ch]) throw new TypeError(`unknown terrain code: ${ch}`);
  }
  for (const row of data.zoneRows) {
    for (const ch of row) if (ch !== "-" && !ZONES[ch]) throw new TypeError(`unknown zone code: ${ch}`);
  }
  if (!Array.isArray(data.buildings)) throw new TypeError("save buildings must be an array");
  const ids = new Set();
  for (const building of data.buildings) {
    if (!BUILDINGS[building.type]) throw new TypeError(`unknown building in save: ${building.type}`);
    if (ids.has(building.id)) throw new TypeError(`duplicate building id in save: ${building.id}`);
    ids.add(building.id);
    if (building.x < 0 || building.y < 0 || building.x + building.w > data.width || building.y + building.h > data.height) {
      throw new RangeError(`building ${building.id} out of bounds in save`);
    }
  }
  if (data.checksum !== undefined && data.checksum !== checksumOf(data)) {
    throw new Error("city save checksum mismatch (corrupted or tampered save)");
  }
  return true;
}
export function applySaveToCity(city, data) {
  city.name = String(data.name || city.name);
  city.seed = data.seed;
  city.difficulty = data.difficulty || "normal";
  city.funds = Number(data.funds) || 0;
  city.debt = Number(data.debt) || 0;
  city.loanRate = Number(data.loanRate) || 0;
  city.taxes = { residential: 9, commercial: 10, industrial: 10, ...(data.taxes || {}) };
  city.policies = { ...(data.policies || {}) };
  city.month = data.month || 1;
  city.year = data.year || 1;
  city.tickCount = data.tickCount || 0;
  city.nextBuildingId = data.nextBuildingId || 1;
  city.rng.restore(data.rng || { state: 1, calls: 0 });
  city.buildings.clear();
  for (const tile of city.grid.all()) {
    tile.buildingId = null;
    tile.zone = null;
    tile.road = false;
    tile.damage = 0;
  }
  for (let y = 0; y < data.height; y++) {
    for (let x = 0; x < data.width; x++) {
      const tile = city.grid.tile(x, y);
      tile.terrain = CODE_TERRAINS[data.terrainRows[y][x]] || "land";
      const zone = data.zoneRows[y][x];
      tile.zone = zone === "-" ? null : zone;
      tile.road = data.roadRows[y][x] === "R";
      tile.damage = data.damageRows && data.damageRows[y] ? Number(data.damageRows[y][x]) || 0 : 0;
    }
  }
  city.grid.computeFloodRisk();
  for (const saved of data.buildings) {
    const building = {
      ...saved,
      powered: false,
      watered: false,
      poweredBy: null,
      wateredBy: null,
      happiness: 50,
      commute: Infinity,
      powerOutput: 0,
      waterOutput: 0,
    };
    city.buildings.set(building.id, building);
    for (const tile of city.grid.rectTiles(building.x, building.y, building.w, building.h)) {
      tile.buildingId = building.id;
      tile.road = false;
    }
    if (building.id >= city.nextBuildingId) city.nextBuildingId = building.id + 1;
  }
  city.milestonesAchieved = new Set(data.milestonesAchieved || []);
  city.goalsAchieved = new Set(data.goalsAchieved || []);
  city.milestoneHistory = Array.isArray(data.milestoneHistory) ? data.milestoneHistory : [];
  city.disasterHistory = Array.isArray(data.disasterHistory) ? data.disasterHistory : [];
  city.history = Array.isArray(data.history) ? data.history : [];
  city.eventLog = Array.isArray(data.eventLog) ? data.eventLog : [];
  city.sataRainCount = data.sataRainCount || 0;
  city.totalTaxCollected = data.totalTaxCollected || 0;
  city.totalSpent = data.totalSpent || 0;
  city.recomputeDerived();
  return city;
}
export function saveSummary(data) {
  const parsed = typeof data === "string" || (data && data.kind) ? parseSave(data) : data;
  let population = 0;
  for (const building of parsed.buildings) {
    if (BUILDINGS[building.type].zone === "R") population += building.occupancy || 0;
  }
  return {
    name: parsed.name,
    width: parsed.width,
    height: parsed.height,
    funds: parsed.funds,
    month: parsed.month,
    year: parsed.year,
    tickCount: parsed.tickCount,
    buildings: parsed.buildings.length,
    population,
    checksum: parsed.checksum,
  };
}
export { TERRAINS };
