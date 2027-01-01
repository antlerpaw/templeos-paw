import test from "node:test";
import assert from "node:assert/strict";
import {
  Rng, hashHex, clamp, formatClock, parseClock, PriorityQueue, sparkline,
  buildCuteNetwork, Network, LINES, expandLine,
  Timetable, buildTripFromLine, estimateWait,
  createPassenger, PassengerQueue, demandFactor, scoreSatisfaction, collectStamp, forecastDemand,
  Economy, Ledger, fareFor, priceElasticity,
  AndagiBakery, CloudSky, StampRally, DeerGuest, Decorations, cutenessScore, ANDAGI_FLAVORS,
  QuestBoard, FestivalPlanner, festivalOnDay, nextFestival,
  NpcCrew, moodLabel,
  TrainUnit, brakingDistanceKm, safeSpeedForDistance, fleetStats,
  DriverBot, signalFor,
  ReplayLog, replayEvents, stateHash, findFork,
  wrapSave, verifySave, unwrapSave, migrateSave, SaveSlots, checksumOf, validateStateShape,
  renderAsciiMap, renderDepartureBoard, renderHud, renderBarChart, canvasCommands, applyCanvasCommands, frameDiff,
  TrainSim, createSim,
} from "../src/train/index.mjs";

test("rng is deterministic and bounded", () => {
  const a = new Rng("osaka");
  const b = new Rng("osaka");
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
  const c = new Rng(7);
  for (let i = 0; i < 100; i++) {
    const v = c.int(2, 5);
    assert.ok(v >= 2 && v <= 5);
  }
  assert.equal(hashHex("sata"), hashHex("sata"));
  assert.notEqual(hashHex("sata"), hashHex("andagi"));
});

test("rng serialize restores the stream", () => {
  const rng = new Rng("cloud");
  rng.next();
  rng.next();
  const restored = Rng.deserialize(rng.serialize());
  assert.equal(restored.next(), rng.next());
  assert.ok(new Rng(1).poisson(0) === 0);
  assert.ok(new Rng(1).weighted([{ value: "x", weight: 1 }]) === "x");
});

test("util clock, clamp, priority queue, sparkline", () => {
  assert.equal(formatClock(65), "01:05");
  assert.equal(formatClock(1440 + 30), "00:30");
  assert.equal(parseClock("23:59"), 1439);
  assert.throws(() => parseClock("99:99"));
  assert.equal(clamp(5, 0, 3), 3);
  const pq = new PriorityQueue();
  pq.push("late", 10);
  pq.push("early", 1);
  pq.push("mid", 5);
  assert.equal(pq.pop(), "early");
  assert.equal(pq.pop(), "mid");
  assert.equal(sparkline([1, 2, 3]).length, 3);
});

test("cute network validates and routes", () => {
  const network = buildCuteNetwork();
  assert.deepEqual(network.validate(), []);
  assert.equal(network.stations.size, 8);
  const path = network.shortestPath("onsen", "harbor");
  assert.ok(path);
  assert.equal(path.stations[0], "onsen");
  assert.equal(path.stations[path.stations.length - 1], "harbor");
  assert.ok(path.minutes > 0);
  assert.ok(path.distanceKm > 0);
  assert.ok(network.demandWeight("mofumofu") > network.demandWeight("hill"));
  assert.equal(network.hubs(1)[0].station.id, "mofumofu");
  assert.equal(network.nearestStation({ x: 0.1, y: 0 }).station.id, "mofumofu");
});

test("network rejects duplicates and closed tracks reroute", () => {
  const network = buildCuteNetwork();
  assert.throws(() => network.addStation({ id: "sata", name: "Again" }));
  assert.throws(() => network.addTrack({ a: "sata", b: "sata" }));
  const direct = network.trackBetween("mofumofu", "sata");
  network.closeTrack(direct.id);
  const path = network.shortestPath("mofumofu", "sata");
  assert.ok(path.stations.length > 2);
  network.closeTrack(direct.id, false);
  const restored = Network.deserialize(network.serialize());
  assert.equal(restored.stations.size, 8);
  assert.equal(restored.tracks.size, network.tracks.size);
});

test("lines expand into legs", () => {
  const network = buildCuteNetwork();
  for (const line of LINES) {
    const expanded = expandLine(network, line);
    assert.equal(expanded.legs.length, line.stops.length - 1);
    assert.ok(expanded.totalMinutes > 0);
    const reversed = expandLine(network, line, true);
    assert.equal(reversed.stops[0], line.stops[line.stops.length - 1]);
  }
});

test("timetable generates departures and journeys", () => {
  const network = buildCuteNetwork();
  const timetable = new Timetable(network, LINES);
  const trips = timetable.generateDay({ headwayMinutes: 30 });
  assert.ok(trips.length > 50);
  assert.deepEqual(timetable.validate(), []);
  const departures = timetable.departuresFrom("mofumofu", 360, 5);
  assert.equal(departures.length, 5);
  assert.ok(departures[0].departure <= departures[1].departure);
  const journey = timetable.findJourney("onsen", "harbor", 360);
  assert.ok(journey);
  assert.ok(journey.arrive > journey.depart);
  const span = timetable.serviceSpan();
  assert.ok(span.spanMinutes > 600);
  assert.ok(estimateWait(30, 1) < estimateWait(30, 0.5));
});

test("timetable delays, cancellations, punctuality, extras", () => {
  const network = buildCuteNetwork();
  const timetable = new Timetable(network, LINES);
  timetable.generateDay({ headwayMinutes: 60 });
  const trip = [...timetable.trips.values()][0];
  timetable.applyDelay(trip.id, 9);
  assert.equal(timetable.punctuality().worstDelay, 9);
  timetable.recoverDelay(trip.id, 4);
  assert.equal(trip.delayMinutes, 5);
  timetable.cancelTrip(trip.id);
  assert.equal(timetable.punctuality().cancelled, 1);
  const extra = timetable.addExtraService("andagi-loop", 700);
  assert.equal(extra.extra, true);
  const festivalExtras = timetable.scaleForFestival(1.9);
  assert.ok(festivalExtras.length > 0);
  const regularity = timetable.headwayRegularity("mofumofu", "harbor-line");
  assert.ok(regularity.averageGap > 0);
});

test("trip builder respects dwell and buffers", () => {
  const network = buildCuteNetwork();
  const trip = buildTripFromLine(network, LINES[1], { departMinute: 360, dwellMinutes: 2, bufferMinutes: 1 });
  for (let i = 1; i < trip.stops.length; i++) {
    assert.ok(trip.stops[i].arrival > trip.stops[i - 1].departure);
  }
});

test("passengers spawn with routes and demand peaks", () => {
  const network = buildCuteNetwork();
  const rng = new Rng("pax");
  const passenger = createPassenger(rng, network, { minute: 480 });
  assert.notEqual(passenger.originId, passenger.destinationId);
  assert.ok(passenger.path.length >= 2);
  assert.ok(demandFactor(480) > demandFactor(180));
  assert.ok(demandFactor(720, { festival: true }) > demandFactor(720));
  const forecast = forecastDemand(network, 480);
  assert.equal(forecast.length, 8);
  assert.ok(forecast[0].expected >= forecast[7].expected);
});

test("passenger queue boards, alights, and loses patience", () => {
  const network = buildCuteNetwork();
  const rng = new Rng("queue");
  const queue = new PassengerQueue();
  const riders = [];
  for (let i = 0; i < 5; i++) {
    riders.push(createPassenger(rng, network, { minute: 360, originId: "mofumofu", destinationId: "sata" }));
  }
  queue.add(riders);
  const boarded = queue.boardAt("mofumofu", 100, 370);
  assert.equal(boarded.length, 5);
  const alighted = queue.alightAt("sata", 385, { cuteness: 9, andagiAvailable: true });
  assert.equal(alighted.length, 5);
  assert.ok(alighted.every((p) => p.satisfaction >= 0 && p.satisfaction <= 100));
  const impatient = createPassenger(rng, network, { minute: 360, originId: "hill", destinationId: "deer", archetype: "child" });
  impatient.patience = 5;
  queue.add([impatient]);
  const left = queue.tickPatience(500, {});
  assert.equal(left.length, 1);
  assert.equal(queue.stats().leftAngry, 1);
});

test("satisfaction rewards deer, stamps and andagi", () => {
  const base = { waitMinutes: 4, cuteLove: 1, stampLove: 1, snackChance: 1, luggage: 0 };
  const plain = scoreSatisfaction(base, { cuteness: 5, scenic: 5 });
  const cute = scoreSatisfaction(base, { cuteness: 10, scenic: 10, deerSeen: true, stampCollected: true, andagiAvailable: true });
  const bad = scoreSatisfaction({ ...base, waitMinutes: 40 }, { delayMinutes: 20, crowding: 1.3 });
  assert.ok(cute > plain);
  assert.ok(bad < plain);
});

test("stamp collection is idempotent per station", () => {
  const network = buildCuteNetwork();
  const passenger = createPassenger(new Rng(3), network, {});
  const station = network.station("sata");
  assert.equal(collectStamp(passenger, station), true);
  assert.equal(collectStamp(passenger, station), false);
  assert.equal(passenger.stamps.length, 1);
});

test("economy fares, ledger, loans and settlement", () => {
  const economy = new Economy({ startingBalance: 1000 });
  const full = fareFor({ fareClass: "full", distanceKm: 10, zones: 3 }, economy.pricing);
  const senior = fareFor({ fareClass: "senior", distanceKm: 10, zones: 3 }, economy.pricing);
  const cat = fareFor({ fareClass: "free", distanceKm: 10, zones: 3 }, economy.pricing);
  assert.ok(full > senior && senior > cat && cat === 0);
  assert.ok(priceElasticity(6, 3) < 1);
  const passenger = { id: "p1", fareClass: "full", distanceKm: 6, zones: 2, groupSize: 2 };
  const paid = economy.sellTicket(passenger, 480);
  assert.ok(paid > 0);
  economy.sellAndagi(10, 480, 1);
  economy.payOperatingCosts(540, { activeTrains: 2, kmTravelled: 40, minutes: 60 });
  economy.takeLoan(500, 540);
  const repaid = economy.repayLoan(200, 541);
  assert.equal(repaid, 200);
  assert.equal(economy.loan, 300);
  const settlement = economy.dailySettlement(600, { stations: 8 });
  assert.ok(settlement.subsidy > 0);
  const health = economy.health();
  assert.equal(health.ticketsSold, 2);
  assert.equal(health.andagiSold, 10);
  const restored = Economy.deserialize(economy.serialize());
  assert.equal(restored.ledger.balance, economy.ledger.balance);
});

test("ledger summary separates income and spending", () => {
  const ledger = new Ledger(100);
  ledger.revenue("tickets", 50, 1);
  ledger.expense("energy", 20, 2);
  const summary = ledger.summary();
  assert.equal(summary.balance, 130);
  assert.equal(summary.income, 50);
  assert.equal(summary.spending, 20);
  assert.equal(ledger.totalByCategory("tickets"), 50);
});

test("andagi bakery bakes, sells freshest policy, expires", () => {
  const bakery = new AndagiBakery();
  assert.ok(ANDAGI_FLAVORS.length >= 5);
  bakery.bake("classic", 50, 360, 0.1);
  bakery.bake("matcha", 20, 400);
  assert.equal(bakery.stock(), 70);
  assert.ok(bakery.averageFreshness(410) > bakery.averageFreshness(800));
  const sold = bakery.sell(30, 420);
  assert.equal(sold.sold, 30);
  assert.equal(bakery.stock(), 40);
  const wasted = bakery.expireOld(2000);
  assert.equal(wasted, 40);
  assert.throws(() => bakery.bake("nope", 1, 0));
  const plan = bakery.recommendBake(200, 720);
  assert.ok(plan.need > 0);
});

test("cloud sky drifts and describes itself", () => {
  const rng = new Rng("sky");
  const sky = new CloudSky(rng);
  assert.ok(sky.clouds.length >= 6);
  for (let i = 0; i < 60; i++) {
    sky.tick(rng, 1);
  }
  assert.ok(sky.clouds.length >= 6);
  assert.ok(sky.cuteness() >= 0 && sky.cuteness() <= 10);
  assert.ok(sky.describe().includes("cloud"));
  const restored = CloudSky.deserialize(sky.serialize());
  assert.equal(restored.clouds.length, sky.clouds.length);
});

test("stamp rally tracks progress and completion", () => {
  const rally = new StampRally(["a", "b", "c"]);
  assert.equal(rally.collect("p1", "a").collected, true);
  assert.equal(rally.collect("p1", "a").collected, false);
  rally.collect("p1", "b");
  const done = rally.collect("p1", "c");
  assert.equal(done.complete, true);
  assert.equal(rally.completions, 1);
  assert.equal(rally.leaderboard(1)[0].passengerId, "p1");
  assert.equal(rally.collect("p2", "nowhere").collected, false);
});

test("jelonek arrives, eats andagi, boosts demand", () => {
  const deer = new DeerGuest();
  const rng = new Rng("deer");
  let arrived = false;
  for (let minute = 420; minute < 420 + 400 && !arrived; minute++) {
    arrived = deer.maybeArrive(rng, minute, { festival: true, weather: "sunny", andagiFresh: true });
  }
  assert.equal(arrived, true);
  assert.ok(deer.demandBoost() > 1);
  const moodBefore = deer.mood;
  const fed = deer.feedAndagi(2);
  assert.equal(fed.fed, true);
  assert.ok(deer.mood >= moodBefore);
  assert.ok(deer.describe().includes("jelonek"));
});

test("decorations and cuteness score", () => {
  const decorations = new Decorations();
  decorations.place("paper-clouds", "mofumofu", 360);
  decorations.place("paw-lanterns", "mofumofu", 360);
  assert.ok(decorations.scoreAt("mofumofu") > 0);
  assert.throws(() => decorations.place("laser", "mofumofu", 0));
  const plain = cutenessScore({ stationCuteness: 5, skyCuteness: 5 });
  const fancy = cutenessScore({ stationCuteness: 10, skyCuteness: 10, andagiFreshness: 1, deerPresent: true, festival: true, decorations: 8, stampDesk: true });
  assert.ok(fancy > plain && fancy <= 10);
});

test("quests progress, complete, expire and pay out", () => {
  const board = new QuestBoard(new Rng("quests"));
  const made = board.generate(3, 1, 1);
  assert.equal(made.length, 3);
  const quest = made[0];
  const completed = board.record(quest.metric, quest.target);
  assert.ok(completed.some((q) => q.id === quest.id));
  const claimed = board.claimRewards();
  assert.ok(claimed.total >= quest.reward);
  assert.equal(board.claimRewards().total, 0);
  const failed = board.expire(100);
  assert.ok(failed.length >= 1);
  assert.ok(board.summary().completed >= 1);
});

test("festivals land on their days", () => {
  assert.equal(festivalOnDay(42).id, "andagi-day");
  assert.equal(festivalOnDay(43), null);
  const next = nextFestival(43);
  assert.ok(next.inDays > 0);
  const planner = new FestivalPlanner();
  planner.checkDay(200);
  assert.equal(planner.activeFestival.id, "deer-picnic");
  assert.ok(planner.demandMultiplier() > 1);
});

test("npc crew speaks, gifts, gossips, tires", () => {
  const crew = new NpcCrew(new Rng("crew"), ["mofumofu", "sata"]);
  assert.equal(crew.npcs.length, 7);
  const line = crew.announcement("deer");
  assert.ok(line.text.length > 0);
  assert.ok(crew.byRole("andagi-baker").length === 1);
  const baker = crew.byRole("andagi-baker")[0];
  const gift = crew.gift(baker.id, baker.favoriteFlavor);
  assert.equal(gift.loved, true);
  const gossip = crew.gossip();
  assert.ok(gossip.topic.length > 0);
  for (let i = 0; i < 30; i++) {
    crew.tick(600, { deerPresent: true, festival: true });
  }
  assert.ok(crew.serviceQuality() > 0);
  assert.equal(moodLabel(0.95), "sparkling");
  assert.equal(moodLabel(0.1), "needs a nap");
});

test("train physics: braking distance and safe speed", () => {
  assert.ok(brakingDistanceKm(60, 38) > brakingDistanceKm(30, 38));
  const safe = safeSpeedForDistance(0.5, 38, 75);
  assert.ok(brakingDistanceKm(safe, 38) <= 0.5 + 1e-9);
  assert.equal(safeSpeedForDistance(0, 38, 75), 0);
});

test("train runs a route, dwells, arrives, reverses", () => {
  const network = buildCuteNetwork();
  const train = new TrainUnit({ id: "t1", stationId: "mofumofu" });
  train.assignRoute(["mofumofu", "sata", "harbor"], "deer-line");
  const bot = new DriverBot({ mode: "punctual" });
  let arrivals = 0;
  for (let minute = 0; minute < 120 && train.state !== "arrived"; minute++) {
    const control = bot.decide(train, { weather: "sunny" });
    const events = train.step(network, control, 1);
    arrivals += events.filter((e) => e.type === "arrived").length;
  }
  assert.equal(train.state, "arrived");
  assert.equal(train.stationId, "harbor");
  assert.equal(arrivals, 2);
  assert.ok(train.kmTravelled > 5);
  train.reverseRoute();
  assert.equal(train.stationId, "harbor");
  assert.equal(train.nextStationId, "sata");
  const stats = fleetStats([train]);
  assert.equal(stats.trains, 1);
});

test("driver bot modes, signals and emergencies", () => {
  const network = buildCuteNetwork();
  const train = new TrainUnit({ id: "t1" });
  train.assignRoute(["mofumofu", "sata"], "x");
  train.state = "running";
  train.legFrom = "mofumofu";
  train.legTo = "sata";
  train.legKm = 4;
  train.legProgressKm = 1;
  train.speedKmh = 50;
  const bot = new DriverBot({ mode: "eco" });
  const eco = bot.decide(train, {});
  bot.setMode("recovery");
  const recovery = bot.decide(train, { delayMinutes: 10 });
  assert.ok(recovery.targetSpeedKmh >= eco.targetSpeedKmh);
  const emergency = bot.decide(train, { obstacleAhead: true });
  assert.equal(emergency.emergency, true);
  const red = bot.decide(train, { signal: "red", signalDistanceKm: 0.3 });
  assert.ok(red.targetSpeedKmh < 50);
  const deer = bot.decide(train, { deerNearTrack: true });
  assert.ok(deer.targetSpeedKmh <= 18);
  assert.throws(() => bot.setMode("warp"));
  const other = new TrainUnit({ id: "t2" });
  other.legFrom = "mofumofu";
  other.legTo = "sata";
  other.legProgressKm = 1.3;
  other.state = "running";
  assert.equal(signalFor(train, [train, other]).signal, "red");
  assert.ok(bot.score({ passengerSatisfaction: 90 }) > 0);
  assert.ok(network.stations.size > 0);
});

test("replay hash chain verifies and detects tampering", () => {
  const log = new ReplayLog("test-seed");
  log.append("init", { a: 1 }, 360);
  log.append("departed", { trainId: "train-1" }, 365);
  log.append("arrived", { stationId: "sata" }, 372);
  assert.equal(log.verify().ok, true);
  assert.equal(log.byType("departed").length, 1);
  const exported = log.exportJson();
  const imported = ReplayLog.importJson(exported);
  assert.equal(imported.headHash, log.headHash);
  const compacted = ReplayLog.importJson(exported);
  compacted.append("extra", {}, 380);
  assert.equal(compacted.compact(2), 2);
  assert.equal(compacted.verify().ok, true);
  compacted.append("after-compact", {}, 390);
  assert.equal(compacted.verify().ok, true);
  log.events[1].payload.trainId = "train-evil";
  const check = log.verify();
  assert.equal(check.ok, false);
  assert.equal(check.at, 1);
});

test("replay reducer, state hash and fork detection", () => {
  const a = new ReplayLog("s");
  const b = new ReplayLog("s");
  a.append("add", { n: 2 }, 1);
  b.append("add", { n: 2 }, 1);
  a.append("add", { n: 3 }, 2);
  b.append("add", { n: 9 }, 2);
  assert.equal(findFork(a, b).forked, true);
  assert.equal(findFork(a, b).at, 1);
  const state = replayEvents(a.events, { total: 0 }, (s, e) => ({ total: s.total + e.payload.n }));
  assert.equal(state.total, 5);
  assert.equal(stateHash({ x: 1, y: 2 }), stateHash({ y: 2, x: 1 }));
});

test("save checksum catches corruption and migrates v1", () => {
  const state = { minute: 600, day: 2, network: {}, trains: [], economy: {}, note: "mofu" };
  const save = wrapSave(state, { label: "test" });
  assert.equal(verifySave(save).ok, true);
  assert.deepEqual(unwrapSave(save).note, "mofu");
  const corrupted = JSON.parse(JSON.stringify(save));
  corrupted.state.minute = 999;
  assert.equal(verifySave(corrupted).ok, false);
  assert.throws(() => unwrapSave(corrupted));
  const v1 = { version: 1, state: { minute: 10, network: {}, trains: [], economy: {} } };
  v1.checksum = checksumOf({ version: 1, state: v1.state });
  const migrated = migrateSave(v1);
  assert.equal(migrated.version, 2);
  assert.equal(verifySave(migrated).ok, true);
  const slots = new SaveSlots(2);
  slots.put("a", save);
  assert.equal(slots.list()[0].slotId, "a");
  assert.throws(() => slots.get("missing"));
});

test("save validation rejects malformed envelopes and incomplete simulation states", () => {
  const base = wrapSave({ minute: 0, day: 1, network: {}, trains: [], economy: {} });
  for (const edit of [
    (save) => { save.version = 0; },
    (save) => { save.savedAtMinute = NaN; },
    (save) => { save.label = 42; },
    (save) => { save.state = { bad: () => 1 }; },
  ]) {
    const malformed = structuredClone(base);
    edit(malformed);
    assert.equal(verifySave(malformed).ok, false);
  }
  assert.deepEqual(validateStateShape(null), ["state is not an object"]);
  assert.ok(validateStateShape({ minute: 1, day: 0, network: [], trains: {}, economy: null }).length >= 4);
});

test("ascii map, departure board, hud and chart render", () => {
  const sim = createSim({ seed: "render", dayOfYear: 100 });
  sim.run(30);
  const map = sim.asciiMap();
  assert.ok(map.includes("Mofumofu Central"));
  assert.ok(map.includes("T=train"));
  const board = sim.departureBoard("mofumofu");
  assert.ok(board.includes("departures from Mofumofu Central"));
  const hud = renderHud(sim.report());
  assert.ok(hud.includes("balance"));
  assert.ok(hud.includes("cuteness"));
  const chart = renderBarChart([3, 9, 5], ["a", "b", "c"]);
  assert.ok(chart.includes("#########") || chart.includes("#"));
  const diff = frameDiff("a\nb", "a\nc");
  assert.equal(diff.length, 1);
  assert.equal(diff[0].line, 1);
});

test("canvas headless commands apply to a fake ctx", () => {
  const sim = createSim({ seed: "canvas", dayOfYear: 100 });
  const commands = sim.canvasFrame();
  assert.ok(commands.length > 40);
  assert.ok(commands.some((c) => c.type === "ellipse"));
  assert.ok(commands.some((c) => c.label === "sata andagi"));
  assert.ok(commands.some((c) => c.label === "stamp"));
  const calls = [];
  const ctx = {
    save() { calls.push("save"); },
    restore() { calls.push("restore"); },
    beginPath() { calls.push("path"); },
    arc() { calls.push("arc"); },
    ellipse() { calls.push("ellipse"); },
    moveTo() {},
    lineTo() {},
    setLineDash() {},
    fill() { calls.push("fill"); },
    stroke() { calls.push("stroke"); },
    fillRect() { calls.push("fillRect"); },
    fillText() { calls.push("fillText"); },
  };
  const applied = applyCanvasCommands(ctx, commands);
  assert.equal(applied, commands.length);
  assert.ok(calls.includes("fillText"));
});

test("full sim runs a morning and stays coherent", () => {
  const sim = createSim({ seed: "morning", dayOfYear: 100 });
  const report = sim.run(360);
  assert.equal(report.minute, 720);
  assert.ok(report.ticketsSold > 50);
  assert.ok(report.andagiSold > 10);
  assert.ok(report.passengersCarried > 20);
  assert.ok(report.stampsCollected > 20);
  assert.ok(report.fleet.totalKm > 100);
  assert.equal(sim.replay.verify().ok, true);
  assert.ok(report.cuteness > 4);
});

test("sim is deterministic for the same seed", () => {
  const a = createSim({ seed: "same-seed", dayOfYear: 100 });
  const b = createSim({ seed: "same-seed", dayOfYear: 100 });
  a.run(180);
  b.run(180);
  assert.equal(a.stateHash(), b.stateHash());
  assert.equal(a.replay.headHash, b.replay.headHash);
  const c = createSim({ seed: "other-seed", dayOfYear: 100 });
  c.run(180);
  assert.notEqual(c.replay.headHash, a.replay.headHash);
});

test("sim save and load round-trips and continues", () => {
  const sim = createSim({ seed: "save-me", dayOfYear: 42 });
  sim.run(240);
  const save = sim.saveGame("morning save");
  assert.equal(verifySave(save).ok, true);
  const loaded = TrainSim.loadGame(save);
  assert.equal(loaded.stateHash(), sim.stateHash());
  assert.equal(loaded.replay.verify().ok, true);
  const report = loaded.run(120);
  assert.equal(report.minute, 720);
  assert.ok(report.ticketsSold >= sim.report().ticketsSold);
});

test("festival day boosts the sim", () => {
  const festival = createSim({ seed: "fest", dayOfYear: 42 });
  assert.equal(festival.festival.id, "andagi-day");
  const plain = createSim({ seed: "fest", dayOfYear: 100 });
  assert.equal(plain.festival, null);
  const festReport = festival.run(240);
  const plainReport = plain.run(240);
  assert.ok(festReport.ticketsSold > plainReport.ticketsSold);
});

test("sim crosses midnight into a new day", () => {
  const sim = createSim({ seed: "night", dayOfYear: 100, startMinute: 1380 });
  const report = sim.run(180);
  assert.equal(report.day, 2);
  assert.equal(report.minute, 120);
  assert.equal(sim.replay.verify().ok, true);
});

test("deer feeding and decorations through the sim", () => {
  const sim = createSim({ seed: "deer-sim", dayOfYear: 200 });
  sim.deer.present = true;
  sim.deer.stationId = "deer";
  sim.deer.leavesMinute = sim.minute + 120;
  const fed = sim.feedDeer(1);
  assert.equal(fed.fed, true);
  const item = sim.placeDecoration("flower-arch", "cloud");
  assert.equal(item.kind, "flower-arch");
  assert.ok(sim.cuteness("cloud") > 0);
  assert.throws(() => sim.placeDecoration("laser-show", "cloud"));
});
