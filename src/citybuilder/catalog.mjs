export const ZONES = Object.freeze({
  R: Object.freeze({ id: "R", name: "Residential", color: "#57b368", glyph: "r", taxKey: "residential" }),
  C: Object.freeze({ id: "C", name: "Commercial", color: "#4a90d9", glyph: "c", taxKey: "commercial" }),
  I: Object.freeze({ id: "I", name: "Industrial", color: "#e0a32e", glyph: "i", taxKey: "industrial" }),
});
export const TERRAINS = Object.freeze({
  land: Object.freeze({ id: "land", glyph: ".", buildable: true, roadable: true, landBonus: 0 }),
  forest: Object.freeze({ id: "forest", glyph: "T", buildable: true, roadable: true, landBonus: 8 }),
  hill: Object.freeze({ id: "hill", glyph: "^", buildable: false, roadable: false, landBonus: 5 }),
  water: Object.freeze({ id: "water", glyph: "~", buildable: false, roadable: false, landBonus: 12 }),
  beach: Object.freeze({ id: "beach", glyph: ",", buildable: true, roadable: true, landBonus: 10 }),
});
function def(fields) {
  return Object.freeze({
    w: 1, h: 1, cost: 0, upkeep: 0, powerUse: 0, powerGen: 0, waterUse: 0, waterGen: 0,
    capacity: 0, jobs: 0, pollution: 0, radius: 0, service: null, zone: null,
    taxBase: 0, happiness: 0, unlockPop: 0, auto: false, glyph: "?", category: "misc",
    ...fields,
  });
}
export const BUILDINGS = Object.freeze({
  house: def({ name: "House", category: "residential", zone: "R", auto: true, glyph: "H", cost: 0, upkeep: 0, powerUse: 1, waterUse: 1, capacity: 6, taxBase: 1.1 }),
  apartment: def({ name: "Apartment", category: "residential", zone: "R", auto: true, glyph: "A", powerUse: 3, waterUse: 3, capacity: 24, taxBase: 1.0 }),
  tower: def({ name: "Residential Tower", category: "residential", zone: "R", auto: true, glyph: "W", powerUse: 7, waterUse: 6, capacity: 64, taxBase: 0.95, unlockPop: 800 }),
  shop: def({ name: "Shop", category: "commercial", zone: "C", auto: true, glyph: "S", powerUse: 2, waterUse: 1, jobs: 6, taxBase: 2.4 }),
  office: def({ name: "Office", category: "commercial", zone: "C", auto: true, glyph: "O", powerUse: 5, waterUse: 2, jobs: 18, taxBase: 2.8, unlockPop: 400 }),
  mall: def({ name: "Mall", category: "commercial", zone: "C", auto: true, glyph: "M", powerUse: 10, waterUse: 4, jobs: 42, taxBase: 3.0, pollution: 2, unlockPop: 1500 }),
  factory: def({ name: "Factory", category: "industrial", zone: "I", auto: true, glyph: "F", powerUse: 5, waterUse: 3, jobs: 12, taxBase: 2.0, pollution: 14 }),
  warehouse: def({ name: "Warehouse", category: "industrial", zone: "I", auto: true, glyph: "D", powerUse: 3, waterUse: 1, jobs: 8, taxBase: 1.6, pollution: 5 }),
  techplant: def({ name: "Tech Plant", category: "industrial", zone: "I", auto: true, glyph: "X", powerUse: 9, waterUse: 3, jobs: 26, taxBase: 3.4, pollution: 4, unlockPop: 1000 }),
  coalPlant: def({ name: "Coal Plant", category: "utility", glyph: "P", cost: 2200, upkeep: 90, powerGen: 420, waterUse: 6, jobs: 12, pollution: 34, w: 2, h: 2 }),
  windTurbine: def({ name: "Wind Turbine", category: "utility", glyph: "Y", cost: 850, upkeep: 18, powerGen: 90, jobs: 1, pollution: 0 }),
  solarFarm: def({ name: "Solar Farm", category: "utility", glyph: "☀", cost: 1400, upkeep: 24, powerGen: 170, jobs: 2, unlockPop: 250 }),
  sataGenerator: def({ name: "Sata Andagi Sugar Generator", category: "utility", glyph: "🍩", cost: 2600, upkeep: 40, powerGen: 320, waterUse: 2, jobs: 8, pollution: -4, happiness: 6, radius: 7, unlockPop: 600 }),
  waterTower: def({ name: "Water Tower", category: "utility", glyph: "U", cost: 650, upkeep: 16, powerUse: 2, waterGen: 180, jobs: 2 }),
  waterPump: def({ name: "Water Pump", category: "utility", glyph: "u", cost: 1100, upkeep: 30, powerUse: 5, waterGen: 420, jobs: 4, unlockPop: 300 }),
  school: def({ name: "School", category: "service", glyph: "E", cost: 1500, upkeep: 70, powerUse: 4, waterUse: 3, jobs: 14, service: "education", radius: 9, capacity: 420, happiness: 4 }),
  university: def({ name: "University", category: "service", glyph: "V", cost: 5200, upkeep: 220, powerUse: 10, waterUse: 6, jobs: 55, service: "education", radius: 14, capacity: 1600, happiness: 6, unlockPop: 1200, w: 2, h: 2 }),
  hospital: def({ name: "Hospital", category: "service", glyph: "+", cost: 2800, upkeep: 150, powerUse: 8, waterUse: 6, jobs: 38, service: "health", radius: 11, capacity: 1200, happiness: 5 }),
  clinic: def({ name: "Clinic", category: "service", glyph: "h", cost: 1100, upkeep: 55, powerUse: 3, waterUse: 2, jobs: 10, service: "health", radius: 7, capacity: 380, happiness: 3 }),
  fireStation: def({ name: "Fire Station", category: "service", glyph: "!", cost: 1300, upkeep: 65, powerUse: 3, waterUse: 2, jobs: 12, service: "fire", radius: 10, capacity: 900, happiness: 2 }),
  policeStation: def({ name: "Police Station", category: "service", glyph: "★", cost: 1300, upkeep: 65, powerUse: 3, waterUse: 2, jobs: 14, service: "safety", radius: 10, capacity: 900, happiness: 3 }),
  park: def({ name: "Park", category: "amenity", glyph: "♣", cost: 320, upkeep: 9, waterUse: 1, jobs: 1, service: "park", radius: 6, capacity: 500, happiness: 7, pollution: -8 }),
  plaza: def({ name: "Plaza", category: "amenity", glyph: "◇", cost: 550, upkeep: 14, powerUse: 1, jobs: 2, service: "park", radius: 7, capacity: 700, happiness: 8, unlockPop: 350 }),
  library: def({ name: "Library", category: "service", glyph: "L", cost: 950, upkeep: 42, powerUse: 3, waterUse: 1, jobs: 7, service: "education", radius: 8, capacity: 300, happiness: 5 }),
  sataBakery: def({ name: "Sata Andagi Bakery", category: "amenity", glyph: "🍩", cost: 700, upkeep: 20, powerUse: 2, waterUse: 2, jobs: 6, service: "sata", radius: 8, capacity: 800, happiness: 12, taxBase: 1.5 }),
  stadium: def({ name: "Stadium", category: "amenity", glyph: "◎", cost: 6500, upkeep: 260, powerUse: 12, waterUse: 6, jobs: 45, service: "park", radius: 13, capacity: 3000, happiness: 9, unlockPop: 2000, w: 2, h: 2 }),
  landfill: def({ name: "Landfill", category: "utility", glyph: "G", cost: 800, upkeep: 35, jobs: 5, service: "waste", radius: 16, capacity: 2500, pollution: 22 }),
  recycling: def({ name: "Recycling Center", category: "utility", glyph: "♻", cost: 1900, upkeep: 80, powerUse: 6, waterUse: 2, jobs: 16, service: "waste", radius: 16, capacity: 2500, pollution: -6, unlockPop: 500 }),
});
export const ROAD_COST = 10;
export const ROAD_UPKEEP = 0.35;
export const ZONE_COST = 5;
export const BULLDOZE_COST = 8;
export const POLICIES = Object.freeze({
  recyclingProgram: Object.freeze({ name: "Recycling Program", monthlyCost: 120, pollutionFactor: 0.78, happiness: 2 }),
  freeBuses: Object.freeze({ name: "Free Buses", monthlyCost: 180, trafficFactor: 0.72, happiness: 3 }),
  greenEnergy: Object.freeze({ name: "Green Energy Subsidy", monthlyCost: 150, pollutionFactor: 0.9, happiness: 2 }),
  sataFestival: Object.freeze({ name: "Monthly Sata Andagi Festival", monthlyCost: 90, happiness: 5 }),
  strictZoning: Object.freeze({ name: "Strict Zoning", monthlyCost: 60, pollutionFactor: 0.92, happiness: 1 }),
  nightSchool: Object.freeze({ name: "Night School", monthlyCost: 100, educationBonus: 0.15, happiness: 1 }),
});
export const MILESTONES = Object.freeze([
  Object.freeze({ id: "hamlet", title: "Hamlet", population: 50, grant: 800, unlocks: [] }),
  Object.freeze({ id: "village", title: "Village", population: 250, grant: 1500, unlocks: ["solarFarm"] }),
  Object.freeze({ id: "town", title: "Town", population: 600, grant: 3000, unlocks: ["sataGenerator"] }),
  Object.freeze({ id: "borough", title: "Borough", population: 1200, grant: 5000, unlocks: ["university"] }),
  Object.freeze({ id: "city", title: "City", population: 2500, grant: 9000, unlocks: ["stadium"] }),
  Object.freeze({ id: "metropolis", title: "Metropolis", population: 6000, grant: 18000, unlocks: [] }),
  Object.freeze({ id: "sataCapital", title: "Sata Andagi Capital", population: 12000, grant: 35000, unlocks: [] }),
]);
export const DISASTERS = Object.freeze({
  fire: Object.freeze({ name: "Fire", baseChance: 0.012, radius: 2, damage: 55 }),
  flood: Object.freeze({ name: "Flood", baseChance: 0.006, radius: 4, damage: 35 }),
  earthquake: Object.freeze({ name: "Earthquake", baseChance: 0.004, radius: 7, damage: 45 }),
  tornado: Object.freeze({ name: "Tornado", baseChance: 0.005, radius: 2, damage: 70 }),
  sataRain: Object.freeze({ name: "Sata Andagi Rain", baseChance: 0.008, radius: 5, damage: -10 }),
});
export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({ funds: 75000, taxFactor: 1.15, disasterFactor: 0.5, upkeepFactor: 0.85 }),
  normal: Object.freeze({ funds: 50000, taxFactor: 1, disasterFactor: 1, upkeepFactor: 1 }),
  hard: Object.freeze({ funds: 32000, taxFactor: 0.9, disasterFactor: 1.6, upkeepFactor: 1.15 }),
});
export function buildingDef(type) {
  const found = BUILDINGS[type];
  if (!found) throw new RangeError(`unknown building type: ${type}`);
  return found;
}
export function isAutoBuilding(type) {
  return Boolean(BUILDINGS[type] && BUILDINGS[type].auto);
}
export function placeableBuildings(population = 0) {
  return Object.entries(BUILDINGS)
    .filter(([, d]) => !d.auto)
    .map(([type, d]) => ({ type, ...d, unlocked: population >= d.unlockPop }));
}
export function autoTypeForZone(zone, level, population) {
  if (zone === "R") {
    if (level >= 3 && population >= BUILDINGS.tower.unlockPop) return "tower";
    if (level >= 2) return "apartment";
    return "house";
  }
  if (zone === "C") {
    if (level >= 3 && population >= BUILDINGS.mall.unlockPop) return "mall";
    if (level >= 2 && population >= BUILDINGS.office.unlockPop) return "office";
    return "shop";
  }
  if (zone === "I") {
    if (level >= 3 && population >= BUILDINGS.techplant.unlockPop) return "techplant";
    if (level >= 2) return "factory";
    return "warehouse";
  }
  throw new RangeError(`unknown zone: ${zone}`);
}
export function levelCapacity(type, level) {
  const d = buildingDef(type);
  const base = d.zone === "R" ? d.capacity : d.jobs;
  return Math.round(base * (1 + (level - 1) * 0.25));
}
export function serviceTypes() {
  const seen = new Set();
  for (const d of Object.values(BUILDINGS)) if (d.service) seen.add(d.service);
  return [...seen].sort();
}
