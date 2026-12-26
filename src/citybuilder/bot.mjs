import { buildingDef } from "./catalog.mjs";
import { clamp } from "./rng.mjs";
export class CityBot {
  constructor(city, options = {}) {
    this.city = city;
    this.spacing = options.spacing ?? 5;
    this.actions = [];
    this.initialized = false;
    this.monthsRun = 0;
    this.servicePlan = [
      { type: "sataBakery", atPop: 0, max: 5 },
      { type: "school", atPop: 60, max: 5 },
      { type: "clinic", atPop: 80, max: 4 },
      { type: "fireStation", atPop: 100, max: 4 },
      { type: "policeStation", atPop: 140, max: 4 },
      { type: "park", atPop: 40, max: 8 },
      { type: "library", atPop: 220, max: 3 },
      { type: "hospital", atPop: 700, max: 2 },
      { type: "recycling", atPop: 550, max: 1 },
    ];
  }
  log(action) {
    this.actions.push(action);
    return action;
  }
  usable(tile) {
    return tile && !tile.road && tile.buildingId === null
      && tile.terrain !== "water" && tile.terrain !== "hill";
  }
  roadAdjacent(x, y) {
    return this.city.grid.neighbors(x, y).some((tile) => tile.road);
  }
  findSpot(targetX, targetY, options = {}) {
    let best = null;
    let bestScore = Infinity;
    for (const tile of this.city.grid.all()) {
      if (!this.usable(tile)) continue;
      if (options.requireRoad && !this.roadAdjacent(tile.x, tile.y)) continue;
      if (options.avoidZone && tile.zone) continue;
      let score = Math.abs(tile.x - targetX) + Math.abs(tile.y - targetY);
      if (!this.roadAdjacent(tile.x, tile.y)) score += 6;
      if (tile.zone) score += 14;
      if (tile.floodRisk > 0.45) score += 8;
      if (options.preferEdge) {
        const edge = Math.min(tile.x, tile.y, this.city.grid.width - 1 - tile.x, this.city.grid.height - 1 - tile.y);
        score += edge * 0.7;
      }
      if (score < bestScore) {
        bestScore = score;
        best = tile;
      }
    }
    return best;
  }
  placeNear(type, targetX, targetY, options = {}) {
    const def = buildingDef(type);
    if (this.city.population < def.unlockPop) return null;
    if (this.city.funds < def.cost + (options.reserve ?? 600)) return null;
    const spot = this.findSpot(targetX, targetY, options);
    if (!spot) return null;
    const result = this.city.placeBuilding(type, spot.x, spot.y);
    if (!result.ok) return null;
    this.log(`built ${type} at (${spot.x},${spot.y}) for ${result.cost}`);
    return result.building;
  }
  buildRoadGrid() {
    const { width, height } = this.city.grid;
    let placed = 0;
    for (let x = 1; x < width - 1; x += this.spacing) {
      placed += this.city.placeRoadLine(x, 1, x, height - 2).placed;
    }
    for (let y = 1; y < height - 1; y += this.spacing) {
      placed += this.city.placeRoadLine(1, y, width - 2, y).placed;
    }
    placed += this.city.placeRoadLine(1, 1, width - 2, 1).placed;
    placed += this.city.placeRoadLine(1, height - 2, width - 2, height - 2).placed;
    this.log(`laid road grid: ${placed} new road tiles`);
    return placed;
  }
  zoneDistrict() {
    const { width, height } = this.city.grid;
    let zoned = { R: 0, C: 0, I: 0 };
    for (const tile of this.city.grid.all()) {
      if (!this.usable(tile) || tile.zone) continue;
      if (!this.roadAdjacent(tile.x, tile.y)) continue;
      if (tile.x % this.spacing === 3 && tile.y % this.spacing === 3) continue;
      const fx = tile.x / Math.max(1, width - 1);
      const fy = tile.y / Math.max(1, height - 1);
      let zone = "R";
      if (fx > 0.84) zone = "I";
      else if (fx > 0.64 && fx <= 0.84) zone = fy > 0.78 ? "I" : "C";
      else if (fx > 0.44 && fy > 0.38 && fy < 0.64) zone = "C";
      const result = this.city.zoneTile(zone, tile.x, tile.y);
      if (result.ok && !result.already) zoned[zone]++;
    }
    this.log(`zoned R${zoned.R} C${zoned.C} I${zoned.I}`);
    return zoned;
  }
  ensureUtilities(aggressive = false) {
    const city = this.city;
    let built = 0;
    const cx = Math.floor(city.grid.width / 2);
    const cy = Math.floor(city.grid.height / 2);
    for (let guard = 0; guard < 6; guard++) {
      city.recomputeDerived();
      const power = city.networks.power;
      const water = city.networks.water;
      const powerTight = power.capacity === 0 || power.coverage < 1 || power.utilization > (aggressive ? 0.62 : 0.82);
      const waterTight = water.capacity === 0 || water.coverage < 1 || water.utilization > (aggressive ? 0.62 : 0.82);
      if (!powerTight && !waterTight) break;
      if (powerTight) {
        const type = city.population >= 600 && city.countBuildings("sataGenerator") < 2
          ? "sataGenerator"
          : city.population >= 250 ? "solarFarm" : "windTurbine";
        const building = this.placeNear(type, 2, 2, { preferEdge: true, reserve: 400 })
          || this.placeNear("windTurbine", cx, 2, { preferEdge: true, reserve: 200 });
        if (building) built++;
        else break;
      }
      if (waterTight) {
        const type = city.population >= 300 ? "waterPump" : "waterTower";
        const building = this.placeNear(type, city.grid.width - 3, 2, { preferEdge: true, reserve: 400 })
          || this.placeNear("waterTower", cx, city.grid.height - 3, { preferEdge: true, reserve: 200 });
        if (building) built++;
        else break;
      }
    }
    return built;
  }
  ensureServices() {
    const city = this.city;
    const cx = Math.floor(city.grid.width / 2);
    const cy = Math.floor(city.grid.height / 2);
    const anchors = [
      [cx, cy], [cx - 8, cy - 6], [cx + 8, cy + 6], [cx - 8, cy + 7],
      [cx + 7, cy - 7], [cx, cy - 10], [cx, cy + 10], [cx - 12, cy], [cx + 12, cy],
    ];
    let built = 0;
    for (const plan of this.servicePlan) {
      if (city.population < plan.atPop) continue;
      const existing = city.countBuildings(plan.type);
      if (existing >= plan.max) continue;
      const coverageName = buildingDef(plan.type).service;
      const coverage = coverageName && city.coverage[coverageName]
        ? city.coverage[coverageName].weightedAverage
        : 0;
      if (existing > 0 && coverage > 0.55 && plan.type !== "park") continue;
      const anchor = anchors[(existing + built) % anchors.length];
      if (this.placeNear(plan.type, anchor[0], anchor[1], { reserve: 900 })) built++;
    }
    return built;
  }
  cleanupAbandoned() {
    let cleaned = 0;
    for (const building of [...this.city.buildings.values()]) {
      if (!building.abandoned) continue;
      const zone = buildingDef(building.type).zone;
      const { x, y } = building;
      const result = this.city.bulldoze(x, y);
      if (result.ok) {
        cleaned++;
        if (zone) this.city.zoneTile(zone, x, y);
      }
    }
    if (cleaned) this.log(`bulldozed ${cleaned} abandoned building(s) and rezoned`);
    return cleaned;
  }
  adjustTaxes() {
    const city = this.city;
    const taxes = { ...city.taxes };
    let changed = false;
    if (city.lastBudget && city.lastBudget.balance < -250 && city.funds < 9000) {
      for (const keyName of Object.keys(taxes)) {
        if (taxes[keyName] < 13) {
          taxes[keyName] = Math.round((taxes[keyName] + 0.5) * 10) / 10;
          changed = true;
        }
      }
    } else if (city.happiness < 42 && city.population > 100 && taxes.residential > 7) {
      taxes.residential -= 0.5;
      changed = true;
    } else if (city.funds > 45000 && taxes.residential > 8) {
      taxes.residential -= 0.5;
      changed = true;
    }
    if (changed) {
      city.setTaxes(taxes);
      this.log(`adjusted taxes to R${taxes.residential} C${taxes.commercial} I${taxes.industrial}`);
    }
    return changed;
  }
  managePolicies() {
    const city = this.city;
    if (city.population > 300 && !city.policies.sataFestival && city.funds > 6000) {
      city.setPolicy("sataFestival", true);
      this.log("enabled monthly sata andagi festival 🍩");
    }
    if (city.pollution.average > 6 && !city.policies.recyclingProgram && city.funds > 8000) {
      city.setPolicy("recyclingProgram", true);
      this.log("enabled recycling program");
    }
    if (city.congestion > 0.4 && !city.policies.freeBuses && city.funds > 10000) {
      city.setPolicy("freeBuses", true);
      this.log("enabled free buses");
    }
  }
  expandIfNeeded() {
    const city = this.city;
    const empty = city.zonedEmptyCounts();
    let zoned = 0;
    if (city.demand.R > 35 && empty.R < 14) zoned += this.zoneDistrict().R;
    if (city.demand.C > 35 && empty.C < 8) zoned += this.zoneDistrict().C;
    if (city.demand.I > 35 && empty.I < 8) zoned += this.zoneDistrict().I;
    return zoned;
  }
  initialize() {
    if (this.initialized) return this.actions;
    this.buildRoadGrid();
    const cx = Math.floor(this.city.grid.width / 2);
    const cy = Math.floor(this.city.grid.height / 2);
    this.placeNear("windTurbine", 2, 2, { preferEdge: true, reserve: 0 });
    this.placeNear("windTurbine", 3, this.city.grid.height - 3, { preferEdge: true, reserve: 0 });
    this.placeNear("waterTower", this.city.grid.width - 3, 2, { preferEdge: true, reserve: 0 });
    this.placeNear("sataBakery", cx, cy, { reserve: 0 });
    this.placeNear("park", cx - 4, cy + 4, { reserve: 0 });
    this.zoneDistrict();
    this.city.recomputeDerived();
    this.initialized = true;
    this.log("initial district founded; the first sata andagi is in the fryer 🍩");
    return this.actions;
  }
  step() {
    if (!this.initialized) this.initialize();
    this.ensureUtilities(false);
    this.ensureServices();
    this.cleanupAbandoned();
    const damaged = [...this.city.buildings.values()].filter((b) => b.condition < 55);
    if (damaged.length && this.city.funds > 5000) {
      const repaired = this.city.repairAll(Math.min(4000, this.city.funds * 0.2));
      if (repaired.repaired) this.log(`repaired ${repaired.repaired} damaged building(s) for ${repaired.spent}`);
    }
    this.adjustTaxes();
    this.managePolicies();
    this.expandIfNeeded();
    const summary = this.city.tick(1);
    this.monthsRun++;
    if (summary.disaster) this.log(`disaster this month: ${summary.disaster}`);
    if (summary.milestones.length) {
      for (const milestone of summary.milestones) this.log(`milestone reached: ${milestone.title}`);
    }
    return summary;
  }
  run(months = 60) {
    if (!Number.isInteger(months) || months < 1 || months > 600) throw new RangeError("months must be 1..600");
    if (!this.initialized) this.initialize();
    let summary = null;
    for (let i = 0; i < months; i++) summary = this.step();
    return {
      months,
      population: this.city.population,
      funds: Math.round(this.city.funds),
      happiness: Math.round(this.city.happiness * 10) / 10,
      buildings: this.city.buildings.size,
      title: this.city.title,
      actions: [...this.actions],
      lastSummary: summary,
      stats: this.city.stats(),
    };
  }
}
export function buildCityWithBot(city, months = 60, options = {}) {
  const bot = new CityBot(city, options);
  const report = bot.run(months);
  return { bot, report };
}
export function botScore(city) {
  const stats = city.stats();
  let score = 0;
  score += clamp(city.population / 25, 0, 45);
  score += clamp(city.happiness * 0.3, 0, 30);
  score += clamp(city.funds / 4000, -10, 15);
  score -= city.employment.unemployment * 18;
  score -= clamp(city.pollution.average * 0.8, 0, 12);
  score += (stats.coverage.sata || 0) * 6;
  return Math.round(score * 10) / 10;
}
