import { test } from "node:test";
import assert from "node:assert/strict";
import * as G from "../src/garden/index.mjs";

const { Garden, Rng, createGame, dispatch, advanceDay } = G;

test("rng is deterministic and bounded", () => {
  const a = new Rng(42);
  const b = new Rng(42);
  for (let i = 0; i < 50; i++) assert.equal(a.next(), b.next());
  const r = new Rng("sata");
  for (let i = 0; i < 200; i++) {
    const v = r.int(1, 6);
    assert.ok(v >= 1 && v <= 6);
  }
  assert.equal(r.shuffle([1, 2, 3]).length, 3);
  assert.ok(Math.abs(r.gaussian(10, 0.001) - 10) < 0.1);
});

test("hash chain verifies and detects tampering", () => {
  const chain = new G.HashChain("test");
  chain.append({ a: 1 });
  chain.append("hello");
  assert.equal(chain.verify().ok, true);
  const links = chain.links.map((l) => ({ ...l }));
  links[1].body = "tampered";
  assert.equal(chain.verify(links).ok, false);
});

test("catalog validates and has seasonal plants", () => {
  const v = G.validateCatalog();
  assert.equal(v.ok, true, v.problems.join(","));
  assert.ok(G.PLANTS.length >= 20);
  for (const s of G.SEASONS) assert.ok(G.plantsForSeason(s).length >= 4, s);
  assert.ok(G.plantsWithTrait("deer-favourite").length >= 3);
  assert.equal(G.displayName("seed:carrot"), "nasiona: marchewka");
  assert.ok(G.basePrice("crop:pumpkin") > G.basePrice("seed:pumpkin"));
});

test("seasons cycle and weather advances sanely", () => {
  assert.equal(G.seasonForDay(0), "spring");
  assert.equal(G.seasonForDay(28), "summer");
  assert.equal(G.seasonForDay(112), "spring");
  const rng = new Rng(3);
  let w = G.createWeather(0);
  const seen = new Set();
  for (let d = 1; d <= 112; d++) {
    w = G.advanceWeather(w, d, rng);
    seen.add(w.type);
    assert.ok(w.rain >= 0 && w.rain <= 1);
    assert.ok(w.sun >= 0 && w.sun <= 1);
    if (w.season === "summer") assert.notEqual(w.type, "frost");
  }
  assert.ok(seen.size >= 5);
  const fc = G.forecast(w, 4, rng);
  assert.equal(fc.length, 4);
  assert.ok(fc[0].confidence > fc[3].confidence);
});

test("moon phases and almanac advice", () => {
  assert.equal(G.moonPhase(14).isFull, true);
  const advice = G.plantingAdvice(0, G.getPlant("carrot"));
  assert.equal(advice.inSeason, true);
  const win = G.bestPlantingWindow(G.getPlant("tomato"), 0);
  assert.equal(win.advice.inSeason, true);
  assert.equal(G.yearCalendar(1).length, 4);
});

test("soil: till, water, fertilize, quality, diffusion", () => {
  const grid = G.createGrid(4, 3, 9);
  const plot = G.plotAt(grid, 1, 1);
  assert.equal(G.till(plot).ok, true);
  const before = plot.moisture;
  const res = G.waterPlot(plot, 0.4, 0);
  assert.ok(res.moisture > before);
  const nBefore = plot.nutrients.n;
  G.fertilize(plot, { n: 0.3, ph: 0.4 });
  assert.ok(plot.nutrients.n > nBefore);
  assert.ok(G.soilQuality(plot) >= 0 && G.soilQuality(plot) <= 1);
  const stats = G.gridStats(grid);
  assert.equal(stats.plots, 12);
  assert.ok(G.bestEmptyPlot(grid));
  const bigger = G.expandGrid(grid, 1, 1, 9);
  assert.equal(bigger.plots.length, 20);
});

test("soil day tick: rain wets, sun dries, weeds grow", () => {
  const grid = G.createGrid(3, 3, 5);
  const rng = new Rng(5);
  const dry = { ...G.createWeather(30, "sunny"), rain: 0, sun: 1, temp: 28, humidity: 0.2, wind: 0.4 };
  const m0 = grid.plots[4].moisture;
  for (let i = 0; i < 5; i++) G.soilDayTick(grid.plots[4], dry, rng);
  assert.ok(grid.plots[4].moisture < m0);
  const wet = { ...dry, type: "rain", rain: 0.8, sun: 0.2 };
  const m1 = grid.plots[4].moisture;
  G.soilDayTick(grid.plots[4], wet, rng);
  assert.ok(grid.plots[4].moisture > m1);
});

test("irrigation helpers", () => {
  const grid = G.createGrid(5, 5, 2);
  for (const p of grid.plots) G.till(p);
  assert.ok(G.sprinklerCoverage(grid, 2, 2, 1).length === 9);
  assert.ok(G.runSprinkler(grid, 2, 2).watered > 0);
  const barrel = G.createRainBarrel(10);
  G.barrelDayTick(barrel, { rain: 1 });
  assert.ok(barrel.stored > 0);
});

test("plants grow, mature and harvest with grade", () => {
  const garden = new Garden({ seed: 11 });
  assert.equal(garden.till(0, 0).ok, true);
  assert.equal(garden.plant(0, 0, "carrot").ok, true);
  for (let i = 0; i < 14; i++) {
    garden.water(0, 0);
    garden.sleep();
    const plot = garden.state.grid.plots[0];
    if (plot.plant?.progress >= 1) break;
  }
  const plot = garden.state.grid.plots[0];
  assert.equal(plot.plant.progress, 1);
  const res = garden.harvest(0, 0);
  assert.equal(res.ok, true);
  assert.ok(res.qty >= 1);
  assert.ok(["S", "A", "B", "C", "D"].includes(res.grade.grade));
  assert.ok(G.countItem(garden.state.inventory, "crop:carrot") >= 1);
});

test("planting requires tillage and seeds", () => {
  const garden = new Garden({ seed: 1 });
  assert.equal(garden.plant(0, 0, "carrot").ok, false);
  garden.till(0, 0);
  assert.equal(garden.plant(0, 0, "star-fruit").reason, "no-seeds");
  const coinsBefore = garden.coins;
  const bought = garden.plant(0, 0, "star-fruit", true);
  assert.equal(bought.ok, true); // buySeed purchases the missing seed
  assert.ok(garden.coins < coinsBefore);
});

test("genetics: crossbreed and mutation shapes", () => {
  const rng = new Rng(8);
  const a = G.defaultGenes(rng);
  const b = G.defaultGenes(rng);
  const child = G.crossbreed(a, b, rng);
  assert.ok(child.vigor > 0.4 && child.vigor < 1.7);
  assert.ok(child.hue >= 0 && child.hue < 360);
  assert.equal(G.stageForProgress(0), "seed");
  assert.equal(G.stageForProgress(1), "mature");
  assert.equal(G.stageForProgress(0.5, 0), "withered");
});

test("perennial regrows after harvest", () => {
  const grid = G.createGrid(2, 2, 4);
  const plot = G.plotAt(grid, 0, 0);
  G.till(plot);
  const rng = new Rng(4);
  G.sow(plot, "strawberry", 0, rng);
  plot.plant.progress = 1;
  plot.plant.stage = "mature";
  const res = G.harvest(plot, rng);
  assert.equal(res.ok, true);
  assert.equal(res.regrowing, true);
  assert.ok(plot.plant);
});

test("pests infest, scout and treatment cures", () => {
  const grid = G.createGrid(3, 3, 6);
  const plot = G.plotAt(grid, 1, 1);
  G.till(plot);
  const rng = new Rng(6);
  G.sow(plot, "tomato", 0, rng);
  plot.pest = G.createInfestation("aphid", 0.5);
  const scout = G.scoutPlot(plot, 1, rng);
  assert.equal(scout.found, true);
  const rec = G.recommendTreatment(plot);
  assert.ok(rec.treatmentId);
  let cured = false;
  for (let i = 0; i < 6 && !cured; i++) {
    cured = G.treatPlot(plot, "neem-spray", rng).cured;
  }
  assert.equal(cured, true);
  assert.equal(plot.pest, null);
});

test("pest day tick spreads and damages", () => {
  const grid = G.createGrid(3, 3, 7);
  const rng = new Rng(7);
  for (const p of grid.plots) { G.till(p); G.sow(p, "cabbage", 0, rng); }
  grid.plots[4].pest = G.createInfestation("caterpillar", 0.9);
  const weather = { ...G.createWeather(40, "rain"), humidity: 0.9, season: "summer" };
  for (let i = 0; i < 6; i++) G.pestDayTick(grid, weather, rng, []);
  assert.ok(G.infestedPlots(grid).length >= 1);
  assert.ok(G.pestPressure(grid) > 0);
});

test("economy: inventory, shop, sell, dynamic prices", () => {
  const inv = G.createInventory({ "crop:carrot": 5 });
  assert.equal(G.countItem(inv, "crop:carrot"), 5);
  assert.equal(G.removeItem(inv, "crop:carrot", 9), false);
  const market = G.createMarket(0);
  const rng = new Rng(2);
  G.marketDayTick(market, 1, rng, "spring");
  const price = G.priceFor(market, "crop:carrot", "spring");
  assert.ok(price >= 1);
  const wallet = G.createWallet(500);
  const stock = G.generateShopStock(market, "spring", rng, 1);
  assert.ok(stock.length >= 8);
  const entry = stock[0];
  const bought = G.buyFromShop(wallet, inv, stock, entry.id, 1);
  assert.equal(bought.ok, true);
  const sold = G.sellToMarket(wallet, inv, market, "crop:carrot", 5, "spring");
  assert.equal(sold.ok, true);
  assert.ok(sold.net > 0 && sold.fee >= 0);
  assert.ok(G.bestDeals(market, "spring").length === 5);
  assert.ok(G.forecastPrice(market, "crop:carrot", "spring").advice);
});

test("contracts fulfil and expire", () => {
  const rng = new Rng(12);
  const contract = G.generateContract(0, "spring", rng, 1);
  const inv = G.createInventory({ [contract.cropId]: contract.qty });
  const wallet = G.createWallet(0);
  const res = G.fulfillContract(contract, wallet, inv, 1);
  assert.equal(res.ok, true);
  assert.ok(wallet.coins >= contract.reward);
  const c2 = G.generateContract(0, "spring", rng, 1);
  assert.equal(G.expireContracts([c2], c2.dueDay + 1).length, 1);
});

test("npc friendship, gifts, stamps", () => {
  const social = G.createSocial();
  const rng = new Rng(3);
  const talk = G.talkTo(social, "osaka", 0, rng);
  assert.equal(talk.ok, true);
  assert.ok(talk.line.length > 3);
  const inv = G.createInventory({ "crop:cloud-cotton": 1, "crop:chili": 1 });
  const gift = G.giftTo(social, "osaka", inv, "crop:cloud-cotton", 0);
  assert.equal(gift.reaction, "loved");
  assert.ok(gift.gained > 20);
  const bad = G.giftTo(social, "osaka", inv, "crop:chili", 1);
  assert.equal(bad.reaction, "disliked");
  const stamp = G.awardStamp(social, "cloud", 0, "test");
  assert.equal(stamp.ok, true);
  assert.equal(G.stampAlbum(social).length, G.STAMP_KINDS.length);
  assert.ok(G.whoIsInGarden(12).length >= 1);
  assert.ok(G.npcLocation("osaka", 7));
});

test("quests progress and complete", () => {
  const social = G.createSocial();
  const rng = new Rng(15);
  let quest = null;
  for (let i = 0; i < 30 && !quest; i++) {
    const q = G.generateQuest(0, "spring", rng, social);
    if (q.kind === "water") quest = q;
  }
  assert.ok(quest, "water quest generated");
  for (let i = 0; i < quest.qty; i++) G.questProgress([quest], { kind: "water" });
  assert.equal(quest.status, "ready");
  const wallet = G.createWallet(0);
  const res = G.completeQuest(quest, social, wallet, G.createInventory(), 1);
  assert.equal(res.ok, true);
  assert.ok(wallet.coins > 0);
});

test("festivals calendar and contest", () => {
  const upcoming = G.upcomingFestivals(0, 112);
  assert.ok(upcoming.length >= 6);
  const fest = G.FESTIVALS[0];
  const rng = new Rng(1);
  const res = G.enterContest(fest, { quality: 1, qty: 10, friendship: 300 }, rng);
  assert.equal(res.place, 1);
  assert.ok(res.prize > 0);
});

test("deer guest visits and feeding builds trust", () => {
  const garden = new Garden({ seed: 21 });
  garden.till(0, 0);
  garden.plant(0, 0, "carrot");
  let visits = 0;
  for (let i = 0; i < 60; i++) {
    const day = garden.sleep();
    if (day.events.some((e) => e.kind === "deer-visit")) visits++;
  }
  assert.ok(visits >= 1, `deer visited ${visits} times`);
  G.addItem(garden.state.inventory, "deer-snack", 6);
  for (let i = 0; i < 5; i++) garden.do({ type: "feed-deer" });
  assert.ok(garden.state.social.deer.trust >= 60);
  assert.equal(garden.state.social.deer.name, "Mofu");
});

test("recipes: cook sata andagi, eat buff, discovery", () => {
  const inv = G.createInventory({ flour: 4, sugar: 2, egg: 2, oil: 2 });
  const rng = new Rng(9);
  assert.equal(G.canCook(inv, "sata-andagi").ok, true);
  const res = G.cook(inv, "sata-andagi", rng, { skill: 0.9 });
  assert.equal(res.ok, true);
  assert.ok(res.qty >= 2);
  assert.ok(G.countItem(inv, "dish:sata-andagi") >= 1);
  const buffs = G.createBuffs();
  const ate = G.eatDish(buffs, inv, "sata-andagi", 0);
  assert.equal(ate.ok, true);
  assert.ok(G.activeBuff(buffs, "energy", 0) > 0);
  const found = G.discoverRecipe([], ["flour", "sugar", "egg", "oil"]);
  assert.equal(found.discovered, "sata-andagi");
  assert.equal(G.canCook(inv, "star-jelly").ok, false);
});

test("bot pathfinding, routes and planning", () => {
  const grid = G.createGrid(6, 5, 3);
  grid.plots[1 * 6 + 2].blocked = true;
  const path = G.findPath(grid, { x: 0, y: 0 }, { x: 5, y: 4 });
  assert.equal(path.ok, true);
  assert.ok(path.steps >= 9);
  const route = G.planRoute([{ x: 5, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }]);
  assert.deepEqual(route.route.map((p) => p.x), [1, 3, 5]);
  const garden = new Garden({ seed: 5 });
  const plan = garden.bot.decide(garden.state);
  assert.ok(plan.tasks.length > 0);
  assert.ok(plan.energySpent <= 100);
  assert.ok(garden.bot.explain(plan).includes("planuje"));
});

test("bot plays many days profitably and garden evaluates", () => {
  const garden = new Garden({ seed: 7 });
  const log = garden.autoDays(28);
  assert.equal(log.length, 28);
  assert.ok(garden.state.stats.planted > 10);
  assert.ok(garden.state.stats.harvested > 5);
  const ev = garden.evaluate();
  assert.ok(ev.score >= 0 && ev.score <= 1);
  const season = G.planSeason(garden.state);
  assert.ok(season.mix.length > 0);
  assert.ok(Array.isArray(G.diagnose(garden.state)));
  assert.equal(G.wateringSchedule(garden.state, 3).length, 3);
});

test("engine day cycle: weather, shop, quests refresh", () => {
  const state = createGame({ seed: 33 });
  const day0 = state.day;
  const res = advanceDay(state);
  assert.equal(res.ok, true);
  assert.equal(state.day, day0 + 1);
  assert.ok(state.shop.length > 0);
  assert.ok(res.forecast.length === 3);
  assert.equal(state.energy, state.maxEnergy + (res.events ? 0 : 0) || state.energy);
});

test("energy limits actions", () => {
  const garden = new Garden({ seed: 2 });
  garden.state.energy = 3;
  assert.equal(garden.till(0, 0).reason, "tired");
  garden.sleep();
  assert.ok(garden.state.energy >= 100);
});

test("replay hash-chain reproduces digest", () => {
  const garden = new Garden({ seed: 44, width: 4, height: 3 });
  garden.command("zaoraj 0 0");
  garden.command("posadz 0 0 carrot");
  garden.command("podlej 0 0");
  garden.sleep();
  garden.command("rozmawiaj osaka");
  assert.equal(garden.verifyReplay().ok, true);
  const replay = G.replayActions(44, garden.state.actionLog, { width: 4, height: 3 });
  assert.equal(replay.chainOk, true);
  assert.equal(replay.digest, garden.digest());
});

test("save round-trip with checksum; tamper detected", () => {
  const garden = new Garden({ seed: 55 });
  garden.autoDays(10);
  const text = garden.save();
  assert.ok(text.startsWith("SATA-GARDEN."));
  const loaded = Garden.load(text);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.garden.day, garden.day);
  assert.equal(loaded.garden.coins, garden.coins);
  assert.equal(loaded.garden.digest(), garden.digest());
  const tampered = text.slice(0, -4) + "AAAA";
  assert.equal(Garden.load(tampered).ok, false);
  assert.equal(G.decodeSave("nonsense").ok, false);
});

test("save migration from v1", () => {
  const garden = new Garden({ seed: 56 });
  const save = G.serializeGame(garden.state);
  const v1 = { magic: "SATA-GARDEN", version: 1, checksum: "x",
    data: { ...save.data, coins: 777 } };
  delete v1.data.buffs;
  delete v1.data.beneficials;
  delete v1.data.wallet;
  const migrated = G.migrateSave(v1);
  assert.equal(migrated.ok, true);
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.save.data.wallet.coins, 777);
  assert.equal(G.verifySave(migrated.save).ok, true);
});

test("render ascii, hud, canvas commands, draw recorder", () => {
  const garden = new Garden({ seed: 6 });
  garden.autoDays(6);
  const ascii = garden.ascii({ legend: true });
  assert.ok(ascii.includes("ogród sata andagi"));
  assert.ok(ascii.split("\n").length >= 8);
  assert.ok(G.renderHud(garden.state).includes("monety"));
  assert.ok(G.renderInventory(garden.state).length > 3);
  assert.ok(G.renderShop(garden.state).includes("sklepik"));
  assert.ok(G.renderPlotInspector(garden.state, 0, 0).includes("grządka"));
  assert.ok(G.renderSoilMap(garden.state).includes("mapa"));
  const render = garden.canvas();
  assert.ok(render.commands.length > 50);
  assert.ok(render.width > 0 && render.height > 0);
  const calls = [];
  const ctx = { canvas: {}, save() {}, restore() {}, beginPath() {},
    fillRect: (...a) => calls.push(["rect", ...a]),
    fillText: (...a) => calls.push(["text", ...a]),
    arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {} };
  const drawn = G.drawCommands(ctx, render);
  assert.equal(drawn, render.commands.length);
  assert.ok(calls.length > 20);
  assert.ok(G.frameStats(render).commands === render.commands.length);
});

test("text commands in Polish work end to end", () => {
  const garden = new Garden({ seed: 8 });
  assert.equal(garden.command("pomoc").ok, true);
  assert.equal(garden.command("zaoraj 1 1").ok, true);
  assert.equal(garden.command("posadz 1 1 sata-wheat").ok, true);
  assert.equal(garden.command("podlej 1 1").ok, true);
  assert.equal(garden.command("gotuj sata-andagi").ok, true);
  assert.equal(garden.command("stan").ok, true);
  assert.equal(garden.command("bleble").ok, false);
  const bot = garden.command("bot 3");
  assert.equal(bot.ok, true);
  assert.equal(garden.day, 3);
});

test("long simulation stays stable across a year", () => {
  const garden = new Garden({ seed: 99 });
  garden.autoDays(112);
  const s = garden.summary();
  assert.equal(s.day, 112);
  assert.equal(s.season, "spring");
  assert.ok(garden.state.stats.harvested > 20);
  assert.ok(garden.verifyReplay().ok);
  const loaded = Garden.load(garden.save());
  assert.equal(loaded.ok, true);
  assert.equal(loaded.garden.digest(), garden.digest());
});

test("module info lists systems", () => {
  const info = G.moduleInfo();
  assert.equal(info.catalog.ok, true);
  assert.ok(info.systems.includes("jelonek-gość"));
  assert.ok(info.systems.includes("replay hash-chain"));
});
