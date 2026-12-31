import test from "node:test";
import assert from "node:assert/strict";
import {
  City, CityBot, Grid, Rng, BUILDINGS, astar, connectedComponents, placeableBuildings,
  autoTypeForZone, computeDemand, taxIncome, loanTerms, creditRating, budgetForecast,
  currentTitle, nextMilestone, renderAscii, applyRenderCommands, saveSummary, compareCities,
  buildCityWithBot, botScore, demoCity,
} from "../src/citybuilder/index.mjs";

function manualTown(seed = "manual") {
  const city = new City({ width: 22, height: 22, terrain: false, seed, funds: 40000 });
  city.placeRoadLine(2, 10, 19, 10);
  city.placeRoadLine(10, 2, 10, 19);
  city.placeRoadLine(2, 4, 19, 4);
  city.placeRoadLine(2, 16, 19, 16);
  assert.equal(city.placeBuilding("windTurbine", 2, 2).ok, true);
  assert.equal(city.placeBuilding("windTurbine", 3, 2).ok, true);
  assert.equal(city.placeBuilding("waterTower", 18, 2).ok, true);
  assert.equal(city.placeBuilding("sataBakery", 11, 9).ok, true);
  city.zoneRect("R", 3, 5, 6, 4);
  city.zoneRect("R", 3, 11, 6, 4);
  city.zoneRect("C", 12, 5, 6, 4);
  city.zoneRect("I", 12, 11, 6, 4);
  city.zoneRect("R", 12, 17, 6, 2);
  return city;
}

test("rng is deterministic and snapshot-restorable", () => {
  const a = new Rng("osaka");
  const b = new Rng("osaka");
  const seqA = [a.next(), a.next(), a.int(1, 100), a.pick(["x", "y", "z"])];
  const seqB = [b.next(), b.next(), b.int(1, 100), b.pick(["x", "y", "z"])];
  assert.deepEqual(seqA, seqB);
  const snap = a.snapshot();
  const expected = a.next();
  a.restore(snap);
  assert.equal(a.next(), expected);
  assert.equal(new Rng(7).shuffle([1, 2, 3, 4]).length, 4);
  assert.ok(new Rng(1).chance(1));
  assert.ok(!new Rng(1).chance(0));
});

test("grid terrain generation is deterministic with a buildable core", () => {
  const g1 = new Grid(30, 30);
  const counts1 = g1.generateTerrain(new Rng("terrain"));
  const g2 = new Grid(30, 30);
  const counts2 = g2.generateTerrain(new Rng("terrain"));
  assert.deepEqual(counts1, counts2);
  assert.equal(Object.values(counts1).reduce((a, b) => a + b, 0), 900);
  assert.ok(g1.isBuildable(15, 15) || g1.tile(15, 15).terrain === "forest");
  assert.equal(g1.line(0, 0, 3, 0).length, 4);
  assert.ok(g1.flood(0, 0, () => true).length === 900);
  assert.throws(() => new Grid(2, 2), RangeError);
});

test("astar finds paths around obstacles and reports unreachable goals", () => {
  const grid = new Grid(10, 10);
  for (let y = 0; y < 9; y++) grid.tile(5, y).terrain = "water";
  const passable = (tile) => tile.terrain !== "water";
  const result = astar(grid, { x: 0, y: 0 }, { x: 9, y: 0 }, passable);
  assert.ok(result);
  assert.ok(result.length > 9);
  assert.deepEqual(result.path[0], { x: 0, y: 0 });
  assert.deepEqual(result.path[result.path.length - 1], { x: 9, y: 0 });
  grid.tile(5, 9).terrain = "water";
  assert.equal(astar(grid, { x: 0, y: 0 }, { x: 9, y: 0 }, passable), null);
  const components = connectedComponents(grid, passable);
  assert.equal(components.length, 2);
});

test("catalog exposes placeable buildings and zone growth types", () => {
  const placeable = placeableBuildings(0);
  assert.ok(placeable.some((b) => b.type === "sataBakery" && b.unlocked));
  assert.ok(placeable.some((b) => b.type === "stadium" && !b.unlocked));
  assert.equal(autoTypeForZone("R", 1, 0), "house");
  assert.equal(autoTypeForZone("R", 3, 5000), "tower");
  assert.equal(autoTypeForZone("I", 1, 0), "warehouse");
  assert.ok(BUILDINGS.sataBakery.happiness > BUILDINGS.park.happiness);
});

test("placement validation: roads, zoning, occupancy, funds, unlocks, bulldoze", () => {
  const city = new City({ width: 16, height: 16, terrain: false, seed: "place", funds: 3000 });
  assert.equal(city.placeRoad(4, 4).ok, true);
  assert.equal(city.placeRoad(4, 4).already, true);
  assert.equal(city.zoneTile("R", 4, 4).ok, false);
  assert.equal(city.zoneTile("R", 4, 5).ok, true);
  assert.equal(city.zoneTile("Q", 1, 1).ok, false);
  assert.equal(city.placeBuilding("house", 6, 6).ok, false);
  assert.equal(city.placeBuilding("stadium", 6, 6).ok, false);
  assert.equal(city.placeBuilding("nope", 6, 6).ok, false);
  const bakery = city.placeBuilding("sataBakery", 6, 6);
  assert.equal(bakery.ok, true);
  assert.equal(city.placeBuilding("park", 6, 6).ok, false);
  assert.equal(city.buildingAt(6, 6).type, "sataBakery");
  assert.equal(city.bulldoze(6, 6).removed, "building");
  assert.equal(city.buildingAt(6, 6), null);
  assert.equal(city.bulldoze(4, 4).removed, "road");
  const poor = new City({ width: 12, height: 12, terrain: false, funds: 50 });
  assert.equal(poor.placeBuilding("school", 3, 3).ok, false);
});

test("manual town grows: power, water, jobs, taxes, budget history", () => {
  const city = manualTown();
  const summary = city.tick(18);
  assert.ok(city.population > 60, `population ${city.population}`);
  assert.ok(city.employment.jobs > 30);
  assert.ok(city.networks.power.capacity >= 180);
  assert.ok(city.networks.water.capacity >= 180);
  assert.ok(city.networks.power.coverage > 0.8);
  assert.ok(city.lastBudget.tax.total > 0);
  assert.equal(city.history.length, 18);
  assert.equal(summary.tick, 18);
  assert.ok(city.happiness > 35 && city.happiness <= 100);
  assert.ok(city.coverage.sata.weightedAverage > 0);
  const path = city.findPath({ x: 3, y: 10 }, { x: 18, y: 10 });
  assert.ok(path && path.length >= 15);
});

test("bot builds a real city from scratch", () => {
  const city = new City({ width: 30, height: 30, terrain: false, seed: "bot-town" });
  const { report } = buildCityWithBot(city, 54);
  assert.ok(report.population > 500, `bot population ${report.population}`);
  assert.ok(report.buildings > 120);
  assert.ok(report.funds > 0, `bot funds ${report.funds}`);
  assert.ok(city.countBuildings("sataBakery") >= 1);
  assert.ok(city.countBuildings("school") >= 1);
  assert.ok(city.milestonesAchieved.size >= 2);
  assert.ok(city.employment.unemployment < 0.45);
  assert.ok(botScore(city) > 20);
  assert.ok(report.actions.length > 10);
});

test("bot also copes with generated terrain", () => {
  const city = new City({ width: 32, height: 32, seed: "hilly-sata" });
  const bot = new CityBot(city);
  const report = bot.run(36);
  assert.ok(report.population > 200, `terrain population ${report.population}`);
  assert.ok(report.funds > -2000);
});

test("simulation is deterministic for the same seed and actions", () => {
  const run = (seed) => {
    const city = new City({ width: 24, height: 24, terrain: false, seed });
    new CityBot(city).run(24);
    return { pop: city.population, funds: Math.round(city.funds), buildings: city.buildings.size, happy: Math.round(city.happiness * 100) };
  };
  assert.deepEqual(run("same-seed"), run("same-seed"));
});

test("save/load roundtrip preserves state and deterministic continuation", () => {
  const city = manualTown("save-seed");
  city.tick(14);
  city.setTaxes({ residential: 10 });
  city.setPolicy("sataFestival", true);
  const json = city.save();
  const summary = saveSummary(json);
  assert.equal(summary.population, city.population);
  assert.equal(summary.buildings, city.buildings.size);
  const loaded = City.load(json);
  assert.equal(loaded.population, city.population);
  assert.equal(Math.round(loaded.funds), Math.round(city.funds));
  assert.equal(loaded.taxes.residential, 10);
  assert.equal(loaded.policies.sataFestival, true);
  assert.equal(loaded.tickCount, city.tickCount);
  city.tick(6);
  loaded.tick(6);
  assert.equal(loaded.population, city.population);
  assert.equal(Math.round(loaded.funds), Math.round(city.funds));
  const tampered = JSON.parse(json);
  tampered.funds += 100000;
  assert.throws(() => City.load(JSON.stringify(tampered)), /checksum/);
  assert.throws(() => City.load("{}"), TypeError);
  assert.throws(() => City.load("not json"), SyntaxError);
});

test("disasters damage, sata rain delights, repair restores", () => {
  const city = manualTown("disaster");
  city.tick(12);
  const popBefore = city.population;
  const rain = city.triggerDisaster("sataRain", 10, 10, 1);
  assert.equal(rain.populationLost, 0);
  assert.equal(city.sataRainCount, 1);
  assert.ok(rain.message.includes("🍩"));
  const fire = city.triggerDisaster("fire", 5, 7, 2);
  assert.ok(fire.buildingsAffected > 0);
  assert.ok(city.population <= popBefore + 40);
  const damaged = [...city.buildings.values()].filter((b) => b.condition < 95);
  assert.ok(damaged.length > 0);
  const repaired = city.repairAll(100000);
  assert.ok(repaired.repaired > 0);
  assert.ok([...city.buildings.values()].every((b) => b.condition > 90 || b.abandoned));
  assert.throws(() => city.triggerDisaster("meteor"), RangeError);
});

test("economy helpers: demand, taxes, loans, credit, forecast", () => {
  const demand = computeDemand({
    population: 0,
    employment: { workers: 0, jobs: 0, commercialJobs: 0, industrialJobs: 0 },
    taxes: { residential: 9, commercial: 10, industrial: 10 },
    happiness: 55,
    zonedEmpty: { R: 0, C: 0, I: 0 },
    networks: { power: { coverage: 1 }, water: { coverage: 1 } },
  });
  assert.ok(demand.R > 50);
  assert.ok(demand.I > 20);
  const terms = loanTerms(5000, 80);
  assert.ok(terms.annualRate > 0.03 && terms.annualRate < 0.12);
  assert.ok(creditRating(50000, 1000, 3000, 0) > creditRating(-5000, -1000, 0, 30000));
  const forecast = budgetForecast([{ balance: 100 }, { balance: 200 }, { balance: 300 }], 6);
  assert.ok(forecast.projectedBalance > 600);
  const city = manualTown("loan");
  city.tick(10);
  const loan = city.takeLoan(8000);
  assert.equal(loan.ok, true);
  assert.equal(city.debt, 8000);
  const repaid = city.repayLoan(3000);
  assert.equal(repaid.ok, true);
  assert.equal(city.debt, 5000);
  assert.equal(city.takeLoan(10_000_000).ok, false);
  const income = taxIncome([...city.buildings.values()], city.taxes, 1, () => 50);
  assert.ok(income.total >= 0);
});

test("services and policies move coverage, happiness and pollution", () => {
  const plain = manualTown("services");
  plain.tick(14);
  const served = manualTown("services");
  served.placeBuilding("school", 8, 8);
  served.placeBuilding("clinic", 12, 8);
  served.placeBuilding("park", 8, 12);
  served.placeBuilding("fireStation", 12, 12);
  served.setPolicy("sataFestival", true);
  served.setPolicy("recyclingProgram", true);
  served.tick(14);
  assert.ok(served.coverage.education.weightedAverage > plain.coverage.education.weightedAverage);
  assert.ok(served.coverage.health.weightedAverage > plain.coverage.health.weightedAverage);
  assert.ok(served.pollution.average <= plain.pollution.average + 0.5);
  assert.equal(served.setPolicy("nope", true).ok, false);
  assert.ok(served.advisor().length > 0);
});

test("milestones, titles and goals track progress", () => {
  assert.equal(currentTitle(10), "Outpost");
  assert.equal(currentTitle(300), "Village");
  assert.equal(nextMilestone(300).id, "town");
  const city = manualTown("milestones");
  city.tick(24);
  if (city.population >= 50) assert.ok(city.milestonesAchieved.has("hamlet"));
  const goals = city.goals();
  assert.ok(goals.find((g) => g.id === "firstBakery").done);
  assert.ok(city.stats().milestone.next === null || city.stats().milestone.remaining >= 0);
});

test("rendering: ascii map, overlays, commands and fake canvas", () => {
  const city = manualTown("render");
  city.tick(10);
  const ascii = city.renderAscii();
  assert.ok(ascii.includes("🍩"));
  assert.ok(ascii.includes("legend:"));
  assert.ok(ascii.split("\n").length >= city.grid.height + 3);
  for (const overlay of ["power", "water", "pollution", "landValue", "happiness", "traffic", "services"]) {
    const text = renderAscii(city, { overlay });
    assert.ok(text.includes("legend:"));
  }
  const commands = city.renderCommands({ tileSize: 12 });
  assert.ok(commands.length > city.grid.width * city.grid.height);
  assert.ok(commands.some((c) => c.op === "clear"));
  assert.ok(commands.some((c) => c.op === "text" && String(c.text).includes("🍩")));
  const calls = [];
  const ctx = {
    fillRect: (...args) => calls.push(["fillRect", ...args]),
    strokeRect: (...args) => calls.push(["strokeRect", ...args]),
    fillText: (...args) => calls.push(["fillText", ...args]),
  };
  const drawn = applyRenderCommands(ctx, commands);
  assert.equal(drawn, commands.length);
  assert.ok(calls.length > 100);
  assert.ok(city.report().includes("Population"));
  assert.ok(city.populationSparkline().length > 0);
});

test("analysis: census, districts, audit, utility plan, comparison", () => {
  const city = manualTown("analysis");
  city.tick(16);
  const census = city.census();
  assert.equal(census.total, city.buildings.size);
  assert.ok(census.byZone.R > 0);
  const districts = city.districts();
  assert.equal(districts.length, 9);
  assert.ok(districts[0].population >= districts[8].population);
  assert.ok(districts.some((d) => d.name.includes("Sata Andagi")));
  const audit = city.audit();
  assert.ok(audit.roads.roadTiles > 0);
  assert.ok(audit.roads.connectivity > 0.8);
  assert.ok(audit.utilities.power.options.length > 0);
  assert.ok(audit.landUse.fractions.road > 0);
  assert.ok(Array.isArray(audit.serviceGaps));
  assert.ok(city.forecast(12).projectedPopulation >= 0);
  assert.ok(city.zoningAudit().empty.R >= 0);
  const other = manualTown("analysis-2");
  other.tick(4);
  const comparison = compareCities(city, other);
  assert.ok("population" in comparison && "pollution" in comparison);
});

test("utility shortage is visible and fixable", () => {
  const city = new City({ width: 18, height: 18, terrain: false, seed: "shortage", funds: 30000 });
  city.placeRoadLine(2, 9, 15, 9);
  city.zoneRect("R", 3, 6, 10, 2);
  city.zoneRect("R", 3, 10, 10, 2);
  city.tick(8);
  assert.equal(city.networks.power.capacity, 0);
  assert.ok(city.stats().warnings.some((w) => w.includes("power")));
  assert.equal(city.population, 0);
  city.placeBuilding("windTurbine", 2, 2);
  city.placeBuilding("waterTower", 15, 2);
  city.zoneRect("I", 3, 12, 8, 2);
  city.tick(14);
  assert.ok(city.population > 0, `population after utilities ${city.population}`);
  assert.ok(city.networks.power.coverage > 0.5);
});

test("demoCity produces a cute playable snapshot", () => {
  const demo = demoCity(30);
  assert.ok(demo.city.population > 100);
  assert.ok(demo.ascii.includes("🍩"));
  assert.ok(demo.text.includes("Sata Andagi Town"));
  assert.ok(demo.report.actions.length > 5);
});

test("suwaki podatkow: aria-valuetext w procentach i % na zywo", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../play/city.html", import.meta.url), "utf8");
  assert.ok(html.includes('aria-valuetext="${city.taxes[key]} procent"'));
  assert.ok(html.includes('input.setAttribute("aria-valuetext", input.value + " procent")'));
  assert.ok(html.includes('input.nextElementSibling.textContent = input.value + "%"'));
});
