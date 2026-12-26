import { BUILDINGS, buildingDef } from "./catalog.mjs";
import { connectedComponents, roadPassable } from "./pathfinding.mjs";
import { clamp, round2 } from "./rng.mjs";
export function buildingCensus(city) {
  const byType = {};
  const byCategory = {};
  const byZone = { R: 0, C: 0, I: 0, civic: 0 };
  const byLevel = { 1: 0, 2: 0, 3: 0 };
  let abandoned = 0;
  let damaged = 0;
  let unpowered = 0;
  let dry = 0;
  let totalCondition = 0;
  for (const building of city.buildings.values()) {
    const def = buildingDef(building.type);
    byType[building.type] = (byType[building.type] || 0) + 1;
    byCategory[def.category] = (byCategory[def.category] || 0) + 1;
    if (def.zone) byZone[def.zone]++;
    else byZone.civic++;
    byLevel[building.level] = (byLevel[building.level] || 0) + 1;
    if (building.abandoned) abandoned++;
    if (building.condition < 60) damaged++;
    if (def.powerUse > 0 && !building.powered) unpowered++;
    if (def.waterUse > 0 && !building.watered) dry++;
    totalCondition += building.condition;
  }
  return {
    total: city.buildings.size,
    byType,
    byCategory,
    byZone,
    byLevel,
    abandoned,
    damaged,
    unpowered,
    dry,
    averageCondition: city.buildings.size ? round2(totalCondition / city.buildings.size) : 100,
  };
}
export function landUse(city) {
  const counts = { road: 0, zonedR: 0, zonedC: 0, zonedI: 0, built: 0, water: 0, forest: 0, hill: 0, empty: 0 };
  for (const tile of city.grid.all()) {
    if (tile.buildingId !== null) counts.built++;
    else if (tile.road) counts.road++;
    else if (tile.zone === "R") counts.zonedR++;
    else if (tile.zone === "C") counts.zonedC++;
    else if (tile.zone === "I") counts.zonedI++;
    else if (tile.terrain === "water") counts.water++;
    else if (tile.terrain === "forest") counts.forest++;
    else if (tile.terrain === "hill") counts.hill++;
    else counts.empty++;
  }
  const total = city.grid.width * city.grid.height;
  const fractions = {};
  for (const [name, count] of Object.entries(counts)) fractions[name] = round2(count / total);
  return { counts, fractions, totalTiles: total, developedFraction: round2((counts.built + counts.road) / total) };
}
export function districtReport(city, divisions = 3) {
  const districts = [];
  const cellW = Math.ceil(city.grid.width / divisions);
  const cellH = Math.ceil(city.grid.height / divisions);
  for (let dy = 0; dy < divisions; dy++) {
    for (let dx = 0; dx < divisions; dx++) {
      const district = {
        id: `${dx},${dy}`,
        name: districtName(dx, dy, divisions),
        x: dx * cellW,
        y: dy * cellH,
        population: 0,
        jobs: 0,
        buildings: 0,
        happinessWeighted: 0,
        pollutionTotal: 0,
        landValueTotal: 0,
        tiles: 0,
        sataCoverage: 0,
      };
      for (let y = district.y; y < Math.min(city.grid.height, district.y + cellH); y++) {
        for (let x = district.x; x < Math.min(city.grid.width, district.x + cellW); x++) {
          const tile = city.grid.tile(x, y);
          district.tiles++;
          district.pollutionTotal += tile.pollution;
          district.landValueTotal += tile.landValue;
          district.sataCoverage += tile.services.sata || 0;
        }
      }
      for (const building of city.buildings.values()) {
        if (building.x < district.x || building.x >= district.x + cellW) continue;
        if (building.y < district.y || building.y >= district.y + cellH) continue;
        const def = buildingDef(building.type);
        district.buildings++;
        if (def.zone === "R") {
          district.population += building.occupancy || 0;
          district.happinessWeighted += (building.happiness || 50) * (building.occupancy || 0);
        }
        if (def.zone === "C" || def.zone === "I") district.jobs += building.occupancy || 0;
        else district.jobs += def.jobs || 0;
      }
      district.averagePollution = round2(district.pollutionTotal / Math.max(1, district.tiles));
      district.averageLandValue = round2(district.landValueTotal / Math.max(1, district.tiles));
      district.averageSataCoverage = round2(district.sataCoverage / Math.max(1, district.tiles));
      district.happiness = district.population
        ? round2(district.happinessWeighted / district.population)
        : null;
      delete district.pollutionTotal;
      delete district.landValueTotal;
      delete district.happinessWeighted;
      delete district.sataCoverage;
      districts.push(district);
    }
  }
  districts.sort((a, b) => b.population - a.population);
  return districts;
}
export function districtName(dx, dy, divisions) {
  if (divisions === 3) {
    const names = [
      ["Northwest Fields", "North Market", "Northeast Works"],
      ["West Homes", "Sata Andagi Center", "East Shops"],
      ["Southwest Grove", "South Homes", "Southeast Yards"],
    ];
    return names[dy][dx];
  }
  return `District ${dx + 1}-${dy + 1}`;
}
export function roadNetworkAudit(city) {
  const components = connectedComponents(city.grid, roadPassable);
  const roadTiles = components.reduce((sum, component) => sum + component.length, 0);
  const largest = components.length ? components[0].length : 0;
  let intersections = 0;
  let deadEnds = 0;
  let congested = 0;
  let trafficTotal = 0;
  for (const tile of city.grid.all()) {
    if (!tile.road) continue;
    const links = city.grid.neighbors(tile.x, tile.y).filter((t) => t.road).length;
    if (links >= 3) intersections++;
    if (links === 1) deadEnds++;
    if (tile.traffic > 35) congested++;
    trafficTotal += tile.traffic;
  }
  return {
    roadTiles,
    components: components.length,
    largestComponent: largest,
    connectivity: roadTiles ? round2(largest / roadTiles) : 0,
    intersections,
    deadEnds,
    congestedTiles: congested,
    averageTraffic: roadTiles ? round2(trafficTotal / roadTiles) : 0,
    commute: { ...city.commute },
  };
}
export function utilityPlan(city, growthMonths = 12) {
  const plan = {};
  for (const kind of ["power", "water"]) {
    const net = city.networks[kind];
    const monthlyGrowth = estimateUtilityGrowth(city, kind);
    const projectedDemand = Math.round(net.demand + monthlyGrowth * growthMonths);
    const shortfall = Math.max(0, projectedDemand - net.capacity);
    const options = [];
    for (const [type, def] of Object.entries(BUILDINGS)) {
      const gen = kind === "power" ? def.powerGen : def.waterGen;
      if (gen <= 0 || def.auto) continue;
      options.push({
        type,
        name: def.name,
        generation: gen,
        cost: def.cost,
        upkeep: def.upkeep,
        unlocked: city.population >= def.unlockPop,
        unitsForShortfall: shortfall ? Math.ceil(shortfall / gen) : 0,
        costPerUnitCapacity: round2(def.cost / gen),
      });
    }
    options.sort((a, b) => a.costPerUnitCapacity - b.costPerUnitCapacity);
    plan[kind] = {
      capacity: net.capacity,
      demand: net.demand,
      utilization: round2(net.utilization),
      monthlyGrowth: round2(monthlyGrowth),
      projectedDemand,
      shortfall,
      options,
    };
  }
  return plan;
}
export function estimateUtilityGrowth(city, kind) {
  const recent = city.history.slice(-6);
  if (recent.length < 2) return city.population > 0 ? 2 : 0;
  const popGrowth = (recent[recent.length - 1].population - recent[0].population) / (recent.length - 1);
  const perResident = kind === "power" ? 0.32 : 0.2;
  return clamp(popGrowth * perResident, 0, 60);
}
export function serviceGaps(city) {
  const gaps = [];
  const wanted = [
    ["education", "school or library", 0.4],
    ["health", "clinic or hospital", 0.4],
    ["fire", "fire station", 0.4],
    ["safety", "police station", 0.4],
    ["park", "park", 0.35],
    ["sata", "sata andagi bakery", 0.35],
    ["waste", "landfill or recycling center", 0.3],
  ];
  for (const [service, label, threshold] of wanted) {
    const coverage = city.coverage[service] ? city.coverage[service].weightedAverage : 0;
    if (city.population > 60 && coverage < threshold) {
      gaps.push({
        service,
        label,
        coverage: round2(coverage),
        threshold,
        severity: round2(threshold - coverage),
        advice: `Coverage for ${service} is ${Math.round(coverage * 100)}%; consider another ${label}.`,
      });
    }
  }
  gaps.sort((a, b) => b.severity - a.severity);
  return gaps;
}
export function happinessDistribution(city) {
  const buckets = { miserable: 0, unhappy: 0, content: 0, happy: 0, delighted: 0 };
  let population = 0;
  for (const building of city.buildings.values()) {
    if (buildingDef(building.type).zone !== "R") continue;
    const people = building.occupancy || 0;
    population += people;
    const value = building.happiness || 50;
    if (value < 30) buckets.miserable += people;
    else if (value < 45) buckets.unhappy += people;
    else if (value < 60) buckets.content += people;
    else if (value < 75) buckets.happy += people;
    else buckets.delighted += people;
  }
  const fractions = {};
  for (const [name, count] of Object.entries(buckets)) {
    fractions[name] = population ? round2(count / population) : 0;
  }
  return { buckets, fractions, population };
}
export function growthForecast(city, months = 12) {
  const recent = city.history.slice(-8);
  let monthlyPopGrowth = 0;
  let monthlyBalance = city.lastBudget ? city.lastBudget.balance : 0;
  if (recent.length > 1) {
    monthlyPopGrowth = (recent[recent.length - 1].population - recent[0].population) / (recent.length - 1);
    monthlyBalance = recent.reduce((sum, entry) => sum + entry.balance, 0) / recent.length;
  }
  const demandBoost = clamp(city.demand.R, -60, 90) / 90;
  const adjustedGrowth = monthlyPopGrowth * (0.7 + Math.max(0, demandBoost) * 0.5);
  return {
    months,
    monthlyPopulationGrowth: round2(adjustedGrowth),
    projectedPopulation: Math.max(0, Math.round(city.population + adjustedGrowth * months)),
    monthlyBalance: Math.round(monthlyBalance),
    projectedFunds: Math.round(city.funds + monthlyBalance * months),
    assumptions: "linear extrapolation of recent history, nudged by residential demand",
  };
}
export function zoningAudit(city) {
  const empty = city.zonedEmptyCounts();
  const issues = [];
  let zonedWithoutRoad = 0;
  let zonedWithoutPower = 0;
  let zonedWithoutWater = 0;
  let homesNearIndustry = 0;
  for (const tile of city.grid.all()) {
    if (!tile.zone || tile.buildingId !== null) continue;
    if (!city.grid.neighbors(tile.x, tile.y).some((t) => t.road)) zonedWithoutRoad++;
    if (!tile.powered) zonedWithoutPower++;
    if (!tile.watered) zonedWithoutWater++;
  }
  for (const building of city.buildings.values()) {
    if (buildingDef(building.type).zone !== "R") continue;
    const nearIndustry = city.grid.disc(building.x, building.y, 3)
      .some((tile) => tile.zone === "I" && tile.buildingId !== null);
    if (nearIndustry) homesNearIndustry++;
  }
  if (zonedWithoutRoad > 0) issues.push(`${zonedWithoutRoad} zoned tile(s) have no adjacent road and cannot develop.`);
  if (city.demand.R > 40 && empty.R < 10) issues.push("Housing demand is high but few empty residential lots remain.");
  if (city.demand.C > 40 && empty.C < 6) issues.push("Commercial demand is high but few empty commercial lots remain.");
  if (city.demand.I > 40 && empty.I < 6) issues.push("Industrial demand is high but few empty industrial lots remain.");
  if (homesNearIndustry > 8) issues.push(`${homesNearIndustry} homes sit within 3 tiles of industry; pollution may bite.`);
  return {
    empty,
    zonedWithoutRoad,
    zonedWithoutPower,
    zonedWithoutWater,
    homesNearIndustry,
    demand: { ...city.demand },
    issues,
  };
}
export function cityAudit(city) {
  return {
    census: buildingCensus(city),
    landUse: landUse(city),
    roads: roadNetworkAudit(city),
    utilities: utilityPlan(city),
    serviceGaps: serviceGaps(city),
    happiness: happinessDistribution(city),
    zoning: zoningAudit(city),
    forecast: growthForecast(city),
    districts: districtReport(city),
  };
}
export function compareCities(a, b) {
  const fields = ["population", "funds", "happiness", "education", "health"];
  const out = {};
  for (const field of fields) {
    const av = field === "population" ? a.population : a[field];
    const bv = field === "population" ? b.population : b[field];
    out[field] = { a: round2(av), b: round2(bv), delta: round2(av - bv) };
  }
  out.unemployment = {
    a: round2(a.employment.unemployment),
    b: round2(b.employment.unemployment),
    delta: round2(a.employment.unemployment - b.employment.unemployment),
  };
  out.pollution = {
    a: round2(a.pollution.average),
    b: round2(b.pollution.average),
    delta: round2(a.pollution.average - b.pollution.average),
  };
  return out;
}
