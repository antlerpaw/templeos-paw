import { Grid } from "./grid.mjs";
import { Rng, clamp, round2 } from "./rng.mjs";
import {
  BUILDINGS, BULLDOZE_COST, DIFFICULTIES, POLICIES, ROAD_COST, TERRAINS, ZONE_COST, ZONES,
  autoTypeForZone, buildingDef, levelCapacity,
} from "./catalog.mjs";
import { computeNetworks, networkSummary, utilityWarnings } from "./networks.mjs";
import {
  allServiceCoverage, computeHappiness, computeLandValue, computePollution, computeServices,
  crimeRate, educationIndex, healthIndex,
} from "./fields.mjs";
import {
  budgetForecast, computeDemand, creditRating, employmentStats, gdpEstimate, incomeLevel,
  loanTerms, policyEffects, taxIncome, upkeepCosts, validateTaxes,
} from "./economy.mjs";
import { commuteField, findRoadPath, hasRoadAccess, roadAccessPoints, traceTraffic } from "./pathfinding.mjs";
import { applyDisaster, repairAll, repairBuilding, rollDisaster } from "./disasters.mjs";
import { advisorTips, checkMilestones, currentTitle, evaluateGoals, milestoneProgress } from "./milestones.mjs";
import { renderAscii, renderCommands, reportText, sparkline } from "./render.mjs";
import { applySaveToCity, parseSave, saveToJson, serializeCity } from "./save.mjs";
import { buildingCensus, cityAudit, districtReport, growthForecast, serviceGaps, utilityPlan, zoningAudit } from "./analysis.mjs";
export class City {
  constructor(options = {}) {
    this.name = options.name || "Sata Andagi Town";
    this.seed = options.seed ?? "osaka-🍩";
    this.width = options.width ?? 36;
    this.height = options.height ?? 36;
    this.difficulty = DIFFICULTIES[options.difficulty] ? options.difficulty : "normal";
    const difficulty = DIFFICULTIES[this.difficulty];
    this.rng = new Rng(this.seed);
    this.grid = new Grid(this.width, this.height);
    if (options.terrain !== false) {
      this.grid.generateTerrain(this.rng.fork("terrain"), options.terrainOptions || {});
    } else {
      this.grid.computeFloodRisk();
    }
    this.buildings = new Map();
    this.nextBuildingId = 1;
    this.funds = options.funds ?? difficulty.funds;
    this.debt = 0;
    this.loanRate = 0;
    this.taxFactor = difficulty.taxFactor;
    this.upkeepFactor = difficulty.upkeepFactor;
    this.disasterFactor = options.disasterFactor ?? difficulty.disasterFactor;
    this.taxes = validateTaxes(options.taxes || { residential: 9, commercial: 10, industrial: 10 });
    this.policies = {};
    for (const id of Object.keys(POLICIES)) this.policies[id] = false;
    if (options.policies) {
      for (const [id, enabled] of Object.entries(options.policies)) {
        if (POLICIES[id]) this.policies[id] = Boolean(enabled);
      }
    }
    this.month = 1;
    this.year = options.startYear ?? 1;
    this.tickCount = 0;
    this.title = "Outpost";
    this.happiness = 50;
    this.demand = { R: 70, C: 0, I: 40 };
    this.employment = employmentStats(0, []);
    this.networks = computeNetworks(this.grid, []);
    this.coverage = allServiceCoverage(this.grid, []);
    this.pollution = { average: 0, max: 0, pollutedTiles: 0 };
    this.landValue = { average: 20, max: 20 };
    this.congestion = 0;
    this.education = 20;
    this.health = 55;
    this.crime = 0.1;
    this.credit = 55;
    this.lastBudget = null;
    this.history = [];
    this.eventLog = [];
    this.milestonesAchieved = new Set();
    this.goalsAchieved = new Set();
    this.milestoneHistory = [];
    this.disasterHistory = [];
    this.sataRainCount = 0;
    this.totalTaxCollected = 0;
    this.totalSpent = 0;
    this.commute = { connected: 0, unreachable: 0, averageCommute: 0 };
    this._derivedDirty = false;
    this.logEvent(`Founded ${this.name}. Somewhere, a sata andagi is frying. 🍩`, "founding");
    this.recomputeDerived();
  }
  get population() {
    let total = 0;
    for (const building of this.buildings.values()) {
      if (BUILDINGS[building.type].zone === "R") total += building.occupancy || 0;
    }
    return total;
  }
  markDerivedDirty() {
    this._derivedDirty = true;
  }
  ensureDerived() {
    if (this._derivedDirty) this.recomputeDerived();
  }
  logEvent(message, kind = "info") {
    this.eventLog.push({ tick: this.tickCount, month: this.month, year: this.year, kind, message });
    if (this.eventLog.length > 400) this.eventLog.splice(0, this.eventLog.length - 400);
    return message;
  }
  tile(x, y) {
    return this.grid.tile(x, y);
  }
  buildingAt(x, y) {
    const tile = this.grid.tile(x, y);
    if (!tile || tile.buildingId === null) return null;
    return this.buildings.get(tile.buildingId) || null;
  }
  countBuildings(type = null) {
    if (!type) return this.buildings.size;
    let count = 0;
    for (const building of this.buildings.values()) if (building.type === type) count++;
    return count;
  }
  buildingsOfType(type) {
    return [...this.buildings.values()].filter((b) => b.type === type);
  }
  buildingsInZone(zone) {
    return [...this.buildings.values()].filter((b) => BUILDINGS[b.type].zone === zone);
  }
  roadTileCount() {
    return this.grid.countWhere((tile) => tile.road);
  }
  zonedEmptyCounts() {
    const counts = { R: 0, C: 0, I: 0 };
    for (const tile of this.grid.all()) {
      if (tile.zone && tile.buildingId === null && !tile.road) counts[tile.zone]++;
    }
    return counts;
  }
  charge(amount, what) {
    if (amount > 0 && this.funds < amount) return false;
    this.funds -= amount;
    this.totalSpent += Math.max(0, amount);
    if (what && amount >= 1000) this.logEvent(`Spent ${amount} on ${what}.`, "spending");
    return true;
  }
  placeRoad(x, y) {
    const tile = this.grid.tile(x, y);
    if (!tile) return { ok: false, reason: "out of bounds" };
    if (tile.road) return { ok: true, already: true, cost: 0, tile };
    if (tile.buildingId !== null) return { ok: false, reason: "occupied by building" };
    if (!TERRAINS[tile.terrain].roadable) return { ok: false, reason: `cannot build road on ${tile.terrain}` };
    if (!this.charge(ROAD_COST)) return { ok: false, reason: "insufficient funds", cost: ROAD_COST };
    tile.road = true;
    tile.zone = null;
    if (tile.terrain === "forest") tile.terrain = "land";
    return { ok: true, cost: ROAD_COST, tile };
  }
  placeRoadLine(x0, y0, x1, y1) {
    const points = this.grid.manhattanLine(x0, y0, x1, y1);
    let placed = 0;
    let skipped = 0;
    let cost = 0;
    for (const point of points) {
      const result = this.placeRoad(point.x, point.y);
      if (result.ok && !result.already) {
        placed++;
        cost += result.cost;
      } else if (!result.ok) skipped++;
    }
    return { ok: placed > 0 || skipped === 0, placed, skipped, cost, points };
  }
  zoneTile(zone, x, y) {
    if (!ZONES[zone]) return { ok: false, reason: `unknown zone ${zone}` };
    const tile = this.grid.tile(x, y);
    if (!tile) return { ok: false, reason: "out of bounds" };
    if (tile.road) return { ok: false, reason: "road tile" };
    if (tile.buildingId !== null) return { ok: false, reason: "occupied by building" };
    if (!TERRAINS[tile.terrain].buildable) return { ok: false, reason: `cannot zone ${tile.terrain}` };
    if (tile.zone === zone) return { ok: true, already: true, cost: 0, tile };
    if (!this.charge(ZONE_COST)) return { ok: false, reason: "insufficient funds", cost: ZONE_COST };
    tile.zone = zone;
    return { ok: true, cost: ZONE_COST, tile };
  }
  zoneRect(zone, x, y, w, h) {
    let placed = 0;
    let skipped = 0;
    let cost = 0;
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const result = this.zoneTile(zone, xx, yy);
        if (result.ok && !result.already) {
          placed++;
          cost += result.cost;
        } else if (!result.ok) skipped++;
      }
    }
    return { ok: placed > 0, placed, skipped, cost };
  }
  dezone(x, y) {
    const tile = this.grid.tile(x, y);
    if (!tile) return { ok: false, reason: "out of bounds" };
    if (tile.buildingId !== null) return { ok: false, reason: "bulldoze the building first" };
    const had = tile.zone;
    tile.zone = null;
    return { ok: true, removed: had };
  }
  canPlaceBuilding(type, x, y) {
    const def = BUILDINGS[type];
    if (!def) return { ok: false, reason: `unknown building ${type}` };
    if (def.auto) return { ok: false, reason: `${def.name} grows from zoning; zone ${def.zone} instead` };
    if (this.population < def.unlockPop) return { ok: false, reason: `${def.name} unlocks at population ${def.unlockPop}` };
    if (!this.grid.rectInBounds(x, y, def.w, def.h)) return { ok: false, reason: "out of bounds" };
    for (const tile of this.grid.rectTiles(x, y, def.w, def.h)) {
      if (tile.road) return { ok: false, reason: "road in the way" };
      if (tile.buildingId !== null) return { ok: false, reason: "occupied" };
      if (!TERRAINS[tile.terrain].buildable) return { ok: false, reason: `cannot build on ${tile.terrain}` };
    }
    if (this.funds < def.cost) return { ok: false, reason: "insufficient funds", cost: def.cost };
    return { ok: true, cost: def.cost, def };
  }
  createBuilding(type, x, y, level = 1) {
    const def = buildingDef(type);
    const building = {
      id: this.nextBuildingId++,
      type,
      x,
      y,
      w: def.w,
      h: def.h,
      level,
      occupancy: 0,
      capacity: def.zone ? levelCapacity(type, level) : def.capacity,
      condition: 100,
      age: 0,
      abandoned: false,
      builtTick: this.tickCount,
      powered: false,
      watered: false,
      poweredBy: null,
      wateredBy: null,
      happiness: 50,
      commute: Infinity,
      powerOutput: 0,
      waterOutput: 0,
    };
    this.buildings.set(building.id, building);
    for (const tile of this.grid.rectTiles(x, y, def.w, def.h)) {
      tile.buildingId = building.id;
      tile.road = false;
      if (tile.terrain === "forest") tile.terrain = "land";
      if (!def.zone) tile.zone = null;
    }
    return building;
  }
  placeBuilding(type, x, y) {
    const check = this.canPlaceBuilding(type, x, y);
    if (!check.ok) return check;
    this.charge(check.def.cost, check.def.name);
    const building = this.createBuilding(type, x, y);
    this.markDerivedDirty();
    const roadAccess = hasRoadAccess(this.grid, building);
    this.logEvent(`Built ${check.def.name} at (${x},${y})${roadAccess ? "" : " (no road access yet)"}.`, "build");
    return { ok: true, building, cost: check.def.cost, roadAccess };
  }
  bulldoze(x, y) {
    const tile = this.grid.tile(x, y);
    if (!tile) return { ok: false, reason: "out of bounds" };
    if (tile.buildingId !== null) {
      const building = this.buildings.get(tile.buildingId);
      if (!this.charge(BULLDOZE_COST)) return { ok: false, reason: "insufficient funds" };
      if (building) {
        for (const t of this.grid.rectTiles(building.x, building.y, building.w, building.h)) {
          t.buildingId = null;
          t.damage = 0;
        }
        this.buildings.delete(building.id);
        this.logEvent(`Bulldozed ${buildingDef(building.type).name} #${building.id}.`, "bulldoze");
        this.markDerivedDirty();
        return { ok: true, removed: "building", building, cost: BULLDOZE_COST };
      }
      tile.buildingId = null;
      return { ok: true, removed: "building", cost: BULLDOZE_COST };
    }
    if (tile.road) {
      if (!this.charge(BULLDOZE_COST)) return { ok: false, reason: "insufficient funds" };
      tile.road = false;
      this.markDerivedDirty();
      return { ok: true, removed: "road", cost: BULLDOZE_COST };
    }
    if (tile.zone) {
      tile.zone = null;
      return { ok: true, removed: "zone", cost: 0 };
    }
    return { ok: false, reason: "nothing to bulldoze" };
  }
  setTaxes(partial) {
    this.taxes = validateTaxes({ ...this.taxes, ...partial });
    this.logEvent(`Taxes set to R ${this.taxes.residential}% C ${this.taxes.commercial}% I ${this.taxes.industrial}%.`, "tax");
    return { ...this.taxes };
  }
  setPolicy(id, enabled) {
    if (!POLICIES[id]) return { ok: false, reason: `unknown policy ${id}` };
    this.policies[id] = Boolean(enabled);
    this.markDerivedDirty();
    this.logEvent(`${POLICIES[id].name} ${enabled ? "enabled" : "disabled"}.`, "policy");
    return { ok: true, id, enabled: this.policies[id] };
  }
  takeLoan(amount) {
    const terms = loanTerms(amount, this.credit);
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: "amount must be positive" };
    if (this.debt + amount > terms.maxAmount) return { ok: false, reason: `credit limit ${terms.maxAmount}`, ...terms };
    this.debt += amount;
    this.funds += amount;
    this.loanRate = terms.annualRate;
    this.logEvent(`Took a loan of ${amount} at ${(terms.annualRate * 100).toFixed(1)}% APR.`, "loan");
    return { ok: true, amount, debt: this.debt, funds: this.funds, ...terms };
  }
  repayLoan(amount) {
    const payment = Math.min(amount, this.debt, Math.max(0, this.funds));
    if (payment <= 0) return { ok: false, reason: "nothing to repay or no funds" };
    this.debt -= payment;
    this.funds -= payment;
    if (this.debt === 0) this.loanRate = 0;
    this.logEvent(`Repaid ${Math.round(payment)} of debt.`, "loan");
    return { ok: true, payment, debt: this.debt, funds: this.funds };
  }
  findPath(start, goal) {
    const startRoad = this.grid.tile(start.x, start.y)?.road ? start : roadAccessPoints(this.grid, { x: start.x, y: start.y, w: 1, h: 1 })[0];
    const goalRoad = this.grid.tile(goal.x, goal.y)?.road ? goal : roadAccessPoints(this.grid, { x: goal.x, y: goal.y, w: 1, h: 1 })[0];
    if (!startRoad || !goalRoad) return null;
    return findRoadPath(this.grid, startRoad, goalRoad);
  }
  recomputeDerived() {
    const buildings = [...this.buildings.values()];
    const population = this.population;
    this.networks = computeNetworks(this.grid, buildings);
    const effects = policyEffects(this.policies);
    computeServices(this.grid, buildings, effects.educationBonus);
    this.pollution = computePollution(this.grid, buildings, effects.pollutionFactor);
    this.landValue = computeLandValue(this.grid, buildings);
    this.coverage = allServiceCoverage(this.grid, buildings);
    this.employment = employmentStats(population, buildings);
    const roads = this.grid.findTiles((tile) => tile.road);
    const congested = roads.filter((tile) => tile.traffic > 35).length;
    this.congestion = roads.length ? congested / roads.length : 0;
    const happinessResult = computeHappiness(this.grid, buildings, {
      taxRate: this.taxes.residential,
      unemployment: this.employment.unemployment,
      congestion: this.congestion,
      policyHappiness: effects.happiness,
    });
    this.happiness = happinessResult.average;
    this.demand = computeDemand({
      population,
      employment: this.employment,
      taxes: this.taxes,
      happiness: this.happiness,
      zonedEmpty: this.zonedEmptyCounts(),
      networks: this.networks,
    });
    this.education = educationIndex(this.coverage, effects.educationBonus);
    this.health = healthIndex(this.coverage, this.pollution.average, this.networks.water.coverage);
    this.crime = crimeRate(this.coverage, this.employment.unemployment, this.happiness);
    const balance = this.lastBudget ? this.lastBudget.balance : 0;
    this.credit = creditRating(this.funds, balance, population, this.debt);
    this.title = currentTitle(population);
    this._derivedDirty = false;
    return this.stats();
  }
  updateTraffic() {
    for (const tile of this.grid.all()) tile.traffic = 0;
    const homes = this.buildingsInZone("R").filter((b) => b.occupancy > 0);
    const jobs = [...this.buildings.values()].filter((b) => {
      const def = BUILDINGS[b.type];
      return (def.zone === "C" || def.zone === "I") && b.capacity > 0;
    });
    if (!homes.length || !jobs.length) {
      this.commute = { connected: 0, unreachable: homes.length, averageCommute: 0 };
      return this.commute;
    }
    const field = commuteField(this.grid, jobs);
    this.commute = traceTraffic(this.grid, field, homes);
    const effects = policyEffects(this.policies);
    if (effects.trafficFactor !== 1) {
      for (const tile of this.grid.all()) tile.traffic = Math.round(tile.traffic * effects.trafficFactor);
    }
    return this.commute;
  }
  desirability(building) {
    const def = buildingDef(building.type);
    const tile = this.grid.tile(building.x, building.y);
    if (!tile) return 0;
    let score = 0.55;
    if (def.powerUse > 0) score += building.powered ? 0.18 : -0.42;
    if (def.waterUse > 0) score += building.watered ? 0.15 : -0.38;
    score += hasRoadAccess(this.grid, building) ? 0.12 : -0.45;
    score += clamp((tile.landValue - 35) / 160, -0.12, 0.22);
    score -= clamp(tile.pollution / 160, 0, 0.4);
    if (def.zone === "R") {
      score += (building.happiness - 50) / 220;
      score -= this.employment.unemployment * 0.35;
      score += (tile.services.sata || 0) * 0.08;
      score += (tile.services.education || 0) * 0.05;
    }
    if (def.zone === "C") score += clamp(this.population / 900, 0, 0.25) + this.demand.C / 500;
    if (def.zone === "I") score += this.demand.I / 450;
    if (building.abandoned) score -= 0.5;
    score -= (100 - building.condition) / 260;
    return clamp(score, 0, 1.15);
  }
  growNewBuildings() {
    const spawned = [];
    let powerLeft = this.networks.power.remaining;
    let waterLeft = this.networks.water.remaining;
    const empty = [];
    for (const tile of this.grid.all()) {
      if (tile.zone && tile.buildingId === null && !tile.road) empty.push(tile);
    }
    const ordered = this.rng.shuffle(empty);
    for (const tile of ordered) {
      const demand = this.demand[tile.zone];
      if (demand <= 2) continue;
      const type = autoTypeForZone(tile.zone, 1, this.population);
      const def = buildingDef(type);
      if (powerLeft < def.powerUse || waterLeft < def.waterUse) continue;
      const roadNear = this.grid.neighbors(tile.x, tile.y).some((t) => t.road);
      if (!roadNear) continue;
      let probability = 0.025 + (demand / 100) * 0.19;
      probability += clamp((tile.landValue - 35) / 300, -0.06, 0.1);
      probability -= clamp(tile.pollution / 320, 0, 0.16);
      probability += (tile.services.sata || 0) * 0.03;
      if (!this.rng.chance(clamp(probability, 0.008, 0.4))) continue;
      const building = this.createBuilding(type, tile.x, tile.y, 1);
      building.occupancy = tile.zone === "R" ? this.rng.int(2, 5) : this.rng.int(2, Math.max(3, Math.floor(building.capacity / 2)));
      powerLeft -= def.powerUse;
      waterLeft -= def.waterUse;
      spawned.push(building);
    }
    return spawned;
  }
  updateOccupancy() {
    let movedIn = 0;
    let movedOut = 0;
    let leveledUp = 0;
    let abandonedNow = 0;
    for (const building of [...this.buildings.values()]) {
      const def = buildingDef(building.type);
      building.age++;
      building.condition = clamp(building.condition - 0.12, 0, 100);
      if (!def.zone) {
        building.occupancy = def.jobs;
        continue;
      }
      const score = this.desirability(building);
      if (building.abandoned) {
        if (score > 0.62 && building.powered && building.watered && this.rng.chance(0.2)) {
          building.abandoned = false;
          building.condition = Math.max(building.condition, 45);
          building.occupancy = 1;
        } else {
          building.occupancy = 0;
          continue;
        }
      }
      const target = Math.round(building.capacity * clamp(score, 0, 1));
      const delta = target - building.occupancy;
      const step = Math.sign(delta) * Math.max(delta === 0 ? 0 : 1, Math.round(Math.abs(delta) * 0.3));
      const before = building.occupancy;
      building.occupancy = clamp(building.occupancy + step, 0, building.capacity);
      if (building.occupancy > before) movedIn += building.occupancy - before;
      else movedOut += before - building.occupancy;
      if (score < 0.16 && building.age > 5 && this.rng.chance(0.3)) {
        building.abandoned = true;
        building.occupancy = 0;
        abandonedNow++;
        continue;
      }
      const tile = this.grid.tile(building.x, building.y);
      const canLevel = building.level < 3
        && building.age > 18
        && building.occupancy >= building.capacity * 0.9
        && score > 0.8
        && tile
        && tile.landValue > 54 + building.level * 12
        && this.rng.chance(0.05);
      if (canLevel) {
        building.level++;
        building.type = autoTypeForZone(def.zone, building.level, this.population);
        building.capacity = levelCapacity(building.type, building.level);
        leveledUp++;
      }
    }
    return { movedIn, movedOut, leveledUp, abandonedNow };
  }
  collectBudget() {
    const tax = taxIncome([...this.buildings.values()], this.taxes, this.taxFactor, (building) => {
      const tile = this.grid.tile(building.x, building.y);
      return tile ? tile.landValue : 40;
    });
    const upkeep = upkeepCosts([...this.buildings.values()], this.roadTileCount(), this.policies, this.upkeepFactor);
    const interest = Math.round(this.debt * (this.loanRate / 12));
    const balance = tax.total - upkeep.total - interest;
    this.funds += balance;
    this.totalTaxCollected += tax.total;
    this.lastBudget = { tax, upkeep, interest, balance, month: this.month, year: this.year, tick: this.tickCount };
    return this.lastBudget;
  }
  tick(months = 1) {
    if (!Number.isInteger(months) || months < 1 || months > 1200) throw new RangeError("months must be 1..1200");
    let summary = null;
    for (let i = 0; i < months; i++) summary = this.tickOnce();
    return summary;
  }
  tickOnce() {
    this.tickCount++;
    this.month++;
    if (this.month > 12) {
      this.month = 1;
      this.year++;
    }
    this.recomputeDerived();
    const spawned = this.growNewBuildings();
    if (spawned.length) this.recomputeDerived();
    const occupancy = this.updateOccupancy();
    this.updateTraffic();
    this.recomputeDerived();
    const budget = this.collectBudget();
    let disaster = null;
    if (this.tickCount > 6 && this.buildings.size > 4) {
      const kind = rollDisaster(this);
      if (kind) {
        disaster = applyDisaster(this, kind);
        this.recomputeDerived();
      }
    }
    for (const tile of this.grid.all()) tile.damage = Math.max(0, tile.damage - 2.5);
    const milestones = checkMilestones(this);
    const goals = evaluateGoals(this);
    if (this.funds < -5000) this.logEvent("⚠ Treasury is deeply negative. Creditors are frowning.", "warning");
    const snapshot = {
      tick: this.tickCount,
      month: this.month,
      year: this.year,
      population: this.population,
      funds: Math.round(this.funds),
      balance: budget.balance,
      tax: budget.tax.total,
      upkeep: budget.upkeep.total,
      happiness: round2(this.happiness),
      unemployment: round2(this.employment.unemployment),
      demand: { ...this.demand },
      spawned: spawned.length,
      disaster: disaster ? disaster.kind : null,
    };
    this.history.push(snapshot);
    if (this.history.length > 600) this.history.splice(0, this.history.length - 600);
    return { ...snapshot, occupancy, milestones, goals: goals.filter((g) => g.done).map((g) => g.id), disasterEvent: disaster };
  }
  triggerDisaster(kind, x = null, y = null, intensity = 1) {
    const epicenter = x === null || y === null ? null : { x, y };
    const event = applyDisaster(this, kind, epicenter, intensity);
    this.recomputeDerived();
    return event;
  }
  repair(buildingId) {
    const result = repairBuilding(this, buildingId);
    if (result.ok) this.recomputeDerived();
    return result;
  }
  repairAll(budget = Infinity) {
    const result = repairAll(this, budget);
    if (result.repaired) this.recomputeDerived();
    return result;
  }
  stats() {
    this.ensureDerived();
    return {
      name: this.name,
      title: this.title,
      month: this.month,
      year: this.year,
      tick: this.tickCount,
      population: this.population,
      funds: Math.round(this.funds),
      debt: Math.round(this.debt),
      happiness: round2(this.happiness),
      demand: { ...this.demand },
      employment: { ...this.employment },
      networks: {
        power: { ...this.networks.power, sourceLoad: undefined },
        water: { ...this.networks.water, sourceLoad: undefined },
      },
      pollution: { ...this.pollution },
      landValue: { ...this.landValue },
      congestion: round2(this.congestion),
      commute: { ...this.commute },
      education: round2(this.education),
      health: round2(this.health),
      crime: round2(this.crime),
      credit: this.credit,
      buildings: this.buildings.size,
      roads: this.roadTileCount(),
      zonedEmpty: this.zonedEmptyCounts(),
      taxes: { ...this.taxes },
      policies: { ...this.policies },
      coverage: Object.fromEntries(Object.entries(this.coverage).map(([k, v]) => [k, round2(v.weightedAverage)])),
      gdp: gdpEstimate(this.population, this.employment, this.lastBudget ? this.lastBudget.tax.total : 0),
      incomeLevel: incomeLevel(this.landValue.average, this.education, this.happiness),
      milestone: milestoneProgress(this.population),
      forecast: budgetForecast(this.history, 6),
      lastBudget: this.lastBudget,
      warnings: utilityWarnings(this.networks),
      networkSummary: networkSummary(this.networks),
    };
  }
  advisor() {
    this.ensureDerived();
    return advisorTips(this);
  }
  census() {
    this.ensureDerived();
    return buildingCensus(this);
  }
  districts(divisions = 3) {
    this.ensureDerived();
    return districtReport(this, divisions);
  }
  audit() {
    this.ensureDerived();
    return cityAudit(this);
  }
  utilityPlan(months = 12) {
    this.ensureDerived();
    return utilityPlan(this, months);
  }
  serviceGaps() {
    this.ensureDerived();
    return serviceGaps(this);
  }
  zoningAudit() {
    this.ensureDerived();
    return zoningAudit(this);
  }
  forecast(months = 12) {
    this.ensureDerived();
    return growthForecast(this, months);
  }
  goals() {
    return evaluateGoals(this);
  }
  renderAscii(options = {}) {
    this.ensureDerived();
    return renderAscii(this, options);
  }
  renderCommands(options = {}) {
    this.ensureDerived();
    return renderCommands(this, options);
  }
  report() {
    this.ensureDerived();
    return reportText(this);
  }
  populationSparkline() {
    return sparkline(this.history.map((entry) => entry.population));
  }
  fundsSparkline() {
    return sparkline(this.history.map((entry) => entry.funds));
  }
  serialize() {
    return serializeCity(this);
  }
  save(pretty = false) {
    return saveToJson(this, pretty);
  }
  static load(input) {
    const data = parseSave(input);
    const city = new City({
      name: data.name,
      seed: data.seed,
      width: data.width,
      height: data.height,
      difficulty: data.difficulty,
      terrain: false,
      funds: data.funds,
    });
    applySaveToCity(city, data);
    return city;
  }
  static fromSave(input) {
    return City.load(input);
  }
}
export function createCity(options = {}) {
  return new City(options);
}
