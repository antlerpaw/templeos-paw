import test from "node:test";
import assert from "node:assert/strict";
import * as cafe from "../src/cafe/index.mjs";

test("rng is deterministic and bounded", () => {
  const a = new cafe.Rng("sata");
  const b = new cafe.Rng("sata");
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
  const rng = new cafe.Rng(42);
  for (let i = 0; i < 100; i += 1) {
    const v = rng.int(2, 5);
    assert.ok(v >= 2 && v <= 5);
  }
});

test("hash and checksum are stable and sensitive", () => {
  assert.equal(cafe.hashHex("chmurka"), cafe.hashHex("chmurka"));
  assert.notEqual(cafe.hashHex("chmurka"), cafe.hashHex("jelonek"));
  assert.equal(cafe.checksum({ b: 1, a: 2 }), cafe.checksum({ a: 2, b: 1 }));
  assert.notEqual(cafe.checksum({ a: 2 }), cafe.checksum({ a: 3 }));
});

test("catalog validates and sata andagi is signature", () => {
  const result = cafe.validateCatalog();
  assert.equal(result.ok, true, result.errors.join(","));
  assert.ok(result.counts.recipes >= 25);
  assert.ok(result.counts.ingredients >= 28);
  const sata = cafe.getRecipe("sata-andagi");
  assert.ok(sata.tags.includes("signature"));
  assert.ok(cafe.recipeMargin(sata).gross > 0);
  assert.ok(cafe.recipesByTag("cloud").length >= 4);
  assert.ok(cafe.recipesByTag("jelonek").length >= 2);
});

test("seasons, weather and festivals align", () => {
  assert.equal(cafe.seasonForDay(1), "spring");
  assert.equal(cafe.seasonForDay(100), "summer");
  assert.equal(cafe.seasonForDay(200), "autumn");
  assert.equal(cafe.seasonForDay(300), "winter");
  const weather = cafe.weatherForDay(12, "x");
  assert.ok(weather.id);
  const calendar = cafe.festivalCalendar(360);
  assert.ok(calendar.length >= 6);
  assert.ok(calendar.some((f) => f.id === "sata-festival"));
});

test("menu pricing, discounts and unlocks", () => {
  const menu = cafe.createMenu(1);
  assert.equal(menu.items["sata-andagi"].available, true);
  assert.equal(menu.items["jelonek-parfait"].available, false);
  const unlocked = cafe.unlockForLevel(menu, 3);
  assert.ok(unlocked.includes("jelonek-parfait"));
  const price = cafe.setPrice(menu, "sata-andagi", 999);
  assert.ok(price < 30);
  cafe.setDiscount(menu, "sata-andagi", 0.2);
  assert.ok(cafe.effectivePrice(menu, "sata-andagi") < price);
  assert.ok(cafe.effectivePrice(menu, "sata-cloud", { festivalTag: "cloud", festivalBonus: 1.2 }) > cafe.effectivePrice(menu, "sata-cloud"));
});

test("menu canCook, missing and combos", () => {
  const inventory = cafe.createInventory({ flour: 10, sugar: 5, egg: 5, milk: 5 });
  assert.equal(cafe.canCook("sata-andagi", inventory), true);
  assert.equal(cafe.maxServings("sata-andagi", inventory), 5);
  const missing = cafe.missingIngredients("jelonek-parfait", inventory);
  assert.ok(missing.cream > 0);
  const menu = cafe.createMenu(3);
  const combos = cafe.comboSuggestions(menu, cafe.createInventory(cafe.defaultStartingStock()));
  assert.ok(combos.length > 0);
  assert.ok(combos[0].bundlePrice > 0);
});

test("custom recipe scoring rejects nonsense", () => {
  const good = cafe.scoreCustomRecipe({ name: "sata chmurka test", price: 11, time: 7, tags: ["cloud", "cute"], needs: { flour: 2, sugar: 1, egg: 1, cream: 1 } });
  assert.ok(good.score > 40);
  const bad = cafe.validateCustomRecipe({ name: "x", price: 1, time: 5, needs: { flour: 50 } });
  assert.equal(bad.ok, false);
});

test("inventory batches spoil and audit stays clean", () => {
  const inventory = cafe.createInventory({ milk: 10, flour: 10 });
  assert.equal(cafe.auditInventory(inventory).ok, true);
  const spoiled = cafe.spoilExpired(inventory, 20);
  assert.ok(spoiled.some((item) => item.id === "milk"));
  assert.equal(inventory.stock.milk, 0);
  assert.equal(cafe.auditInventory(inventory).ok, true);
  assert.ok(cafe.wasteValue(inventory) > 0);
});

test("inventory orders quote, deliver and reorder plan", () => {
  const inventory = cafe.createInventory(cafe.defaultStartingStock());
  const quote = cafe.quoteOrder("cloud-market", { flour: 40, sugar: 20 });
  assert.ok(quote.total > quote.subtotal - 0.01);
  const placed = cafe.placeOrder(inventory, "night-bakery", { flour: 60, sugar: 40 }, 1);
  assert.equal(placed.ok, true);
  assert.equal(placed.order.status, "delivered");
  const plan = cafe.reorderPlan(inventory, { "sata-andagi": 20 }, { days: 3, safety: 10 });
  assert.ok(plan.estimatedCost >= 0);
  assert.ok(cafe.bestSupplierFor("flour", 30).length === 6);
});

test("customers: satisfaction, tip, stamps, loyalty", () => {
  const customer = cafe.customerFromArchetype("jelonek-fan", { visits: 9 });
  const happy = cafe.satisfactionFor(customer, "jelonek-parfait", 14, 5, { jelonekPresent: true, decorCute: 40, comfort: 30, stampGiven: true });
  const sad = cafe.satisfactionFor(customer, "jelonek-parfait", 30, 45, { wrongOrder: true });
  assert.ok(happy > sad);
  assert.ok(happy <= 5 && sad >= 0.5);
  assert.ok(cafe.tipFor(customer, 14, 4.8) > cafe.tipFor(customer, 14, 2));
  const card = cafe.createStampCard("Momo");
  cafe.addStamps(card, 8, "test", 1);
  assert.equal(cafe.claimStampReward(card).ok, true);
  assert.equal(card.rewardsClaimed, 1);
  assert.ok(cafe.loyaltyTier(20, 20).discount > 0);
  assert.match(cafe.stampCardView(card), /○|●/);
});

test("customer generation and queue priority", () => {
  const rng = new cafe.Rng("guests");
  const customers = Array.from({ length: 30 }, (_, i) => cafe.createCustomer(rng, `c${i}`, { hour: 12 }));
  assert.ok(customers.every((c) => c.budget > 0 && c.patience > 0));
  const sorted = cafe.sortQueue(customers);
  assert.equal(sorted.length, 30);
  const arrivals = cafe.arrivalCount(new cafe.Rng("a"), { base: 30 });
  assert.ok(arrivals > 0);
  const hours = cafe.hourlyDistribution(60, new cafe.Rng("h"));
  assert.equal(hours.reduce((acc, h) => acc + h.count, 0), 60);
});

test("npc jelonek schedule, talk, gift, dialogue", () => {
  assert.equal(cafe.jelonekPresentAt(11, 3), true);
  assert.equal(cafe.jelonekPresentAt(3, 3), false);
  const jelonek = cafe.createNpc("jelonek");
  const talk = cafe.talkTo(jelonek, new cafe.Rng("talk"), { day: 1 });
  assert.ok(talk.line.length > 3);
  assert.ok(jelonek.affection > 10);
  const gift = cafe.giveGift(jelonek, "jelonek-parfait");
  assert.equal(gift.loved, true);
  const walk = cafe.walkDialogue("osaka", [1, 0]);
  assert.equal(walk.endedAt, "bye");
  const staff = cafe.createStaff();
  assert.ok(cafe.staffWageTotal(staff) > 0);
  assert.ok(cafe.staffMorale(staff) >= 0);
  const assignments = cafe.autoAssignStaff(staff, { fryer: 3, bar: 2, oven: 1 });
  assert.ok(assignments.length >= 3);
});

test("economy ledger, loan, close day, audit", () => {
  const economy = cafe.createEconomy(1000);
  cafe.recordSaleEconomy(economy, 50, 5, "sata-andagi");
  const loan = cafe.takeLoan(economy, 300);
  assert.equal(loan.ok, true);
  assert.ok(cafe.outstandingDebt(economy) >= 300);
  const summary = cafe.closeDay(economy, { wages: 100, served: 10, lost: 1 });
  assert.equal(summary.day, 1);
  assert.equal(economy.day, 2);
  assert.equal(cafe.auditEconomy(economy).ok, true);
  const repay = cafe.repayLoan(economy, loan.loan.id, 100);
  assert.equal(repay.ok, true);
  assert.ok(cafe.financialHealth(economy).score >= 0);
  assert.ok(cafe.breakEven(200, 12, 4).customers === 25);
});

test("quests progress, claim and festival tick", () => {
  const state = cafe.createQuestState();
  cafe.startInitialQuests(state, 1);
  for (let i = 0; i < 10; i += 1) cafe.recordSaleQuest(state, cafe.getRecipe("sata-andagi"), { satisfaction: 4.5, stamps: 1 });
  const economy = cafe.createEconomy(500);
  const claimed = cafe.claimCompletedQuests(state, economy, 2);
  assert.ok(claimed.some((q) => q.id === "first-sata"));
  assert.ok(economy.cash > 500);
  const festival = cafe.startFestival(state, "cloud-week", 10);
  assert.equal(festival.themeTag, "cloud");
  assert.ok(cafe.festivalBonusFor(state, cafe.getRecipe("sata-cloud")) > 1);
  const challenge = cafe.dailyChallenge(3, new cafe.Rng("ch"));
  assert.ok(challenge.target > 0);
});

test("simulation runs a day with served guests", () => {
  const state = cafe.createCafeState({ seed: "day-test" });
  const result = cafe.runDay(state, { arrivals: 42 });
  assert.equal(result.day, 1);
  assert.ok(result.served > 10, `served=${result.served}`);
  assert.ok(result.averageSatisfaction > 2.5);
  assert.equal(state.day, 2);
  const snap = cafe.cafeSnapshot(state);
  assert.equal(snap.servedTotal, result.served);
});

test("simulation is deterministic for same seed", () => {
  const a = cafe.createCafe({ seed: "same-seed", bot: "balanced" });
  const b = cafe.createCafe({ seed: "same-seed", bot: "balanced" });
  const ra = a.runDays(5);
  const rb = b.runDays(5);
  assert.deepEqual(ra.map((r) => [r.served, r.profit, r.cash]), rb.map((r) => [r.served, r.profit, r.cash]));
  assert.equal(a.replay.head, b.replay.head);
});

test("bot personalities act and explain", () => {
  for (const personality of ["balanced", "cute", "profit", "cozy"]) {
    const instance = cafe.createCafe({ seed: `bot-${personality}`, bot: personality });
    const decision = instance.actBot();
    assert.ok(decision.actions.length > 0);
    assert.match(cafe.explainDecision(decision), /dzień 1/);
    const results = instance.runDays(4);
    assert.ok(results.every((r) => r.served >= 0));
    assert.ok(instance.evaluateBot().daysActed >= 5);
  }
  const advice = cafe.botAdvice(cafe.createCafeState({ seed: "advice" }), cafe.createBot("cute"));
  assert.ok(advice.advice.length > 0);
});

test("replay hash chain verifies and detects tamper", () => {
  const replay = cafe.createReplay("chain");
  cafe.appendEvent(replay, "day", { served: 10 }, 1);
  cafe.appendEvent(replay, "day", { served: 12 }, 2);
  assert.equal(cafe.verifyReplay(replay).ok, true);
  const fork = cafe.forkReplay(replay, 1);
  assert.equal(fork.events.length, 1);
  assert.equal(cafe.diffReplays(replay, fork).same, false);
  replay.events[0].payload.served = 999;
  assert.equal(cafe.verifyReplay(replay).ok, false);
});

test("save checksum roundtrip and tamper detection", () => {
  const instance = cafe.createCafe({ seed: "save-test", bot: "cute" });
  instance.runDays(3);
  const save = instance.save();
  assert.equal(cafe.verifySave(save).ok, true);
  const loaded = cafe.loadCafe(save, { bot: "cute" });
  assert.equal(loaded.state.day, instance.state.day);
  assert.equal(loaded.state.economy.cash, instance.state.economy.cash);
  assert.equal(cafe.tamperDetectionDemo(save).ok, false);
  const text = cafe.saveToString(instance.state, instance.replay);
  const fromText = cafe.loadFromString(text);
  assert.equal(fromText.state.counters.served, instance.state.counters.served);
  const next = loaded.runDay();
  assert.ok(next.served >= 0);
});

test("render ascii, menu board, canvas headless, svg", () => {
  const instance = cafe.createCafe({ seed: "render", bot: "cute" });
  instance.runDays(2);
  const ascii = instance.render();
  assert.match(ascii, /Kawiarnia Chmurka/);
  assert.match(ascii, /jelonek|sata andagi/);
  assert.match(cafe.renderMenuBoard(instance.state), /menu/);
  const headless = cafe.renderCanvasHeadless(instance.state);
  assert.ok(headless.callCount > 20);
  assert.ok(headless.scene.commands.some((c) => c.op === "jelonek"));
  const svg = cafe.svgScene(instance.state);
  assert.match(svg, /<svg/);
  assert.match(cafe.dashboardText(instance.state), /spiżarnia/);
});

test("analytics report and digest", () => {
  const instance = cafe.createCafe({ seed: "analytics", bot: "balanced" });
  instance.runDays(9);
  const report = cafe.fullReport(instance.state);
  assert.ok(report.recipes.length > 0);
  assert.ok(report.stations.length >= 3);
  assert.ok(report.forecast.rows.length === 7);
  assert.match(cafe.reportText(instance.state), /raport kawiarni/);
  assert.match(cafe.digestText(instance.state), /tydzień 1/);
  assert.ok(cafe.menuEngineering(instance.state).length > 0);
  assert.ok(cafe.bottleneckAdvice(instance.state).length > 0);
});

test("minigames frying, latte, stamp rally, memory, tournament", () => {
  const rng = new cafe.Rng("games");
  const frying = cafe.createFryingGame(rng, 6);
  cafe.turnPiece(frying, 1, 25);
  const fried = cafe.finishFrying(frying, 55);
  assert.ok(fried.score >= 0 && fried.score <= 106);
  const latte = cafe.createLatteArtGame("jelonek");
  const latteScore = cafe.autoLatteStrokes(latte, rng, 0.95);
  assert.ok(latteScore.score > 30);
  const rally = cafe.createStampRally(rng, 4);
  for (const stop of [...rally.stops]) cafe.visitRallyStop(rally, stop.place);
  assert.equal(rally.completed, true);
  const memory = cafe.createMemoryGame(rng, 4);
  const first = memory.deck[0];
  const pair = memory.deck.find((card) => card.id !== first.id && card.symbol === first.symbol);
  cafe.flipMemoryCard(memory, first.id);
  assert.equal(cafe.flipMemoryCard(memory, pair.id).matched, true);
  const tourney = cafe.tournament(new cafe.Rng("tourney"), ["Osaka", "Momo"], 2);
  assert.ok(tourney.winner);
});

test("cloud watching game", () => {
  const game = cafe.createCloudWatching(new cafe.Rng("clouds"), 3);
  for (const round of [...game.rounds]) cafe.guessCloud(game, round.answer);
  const result = cafe.cloudWatchingResult(game);
  assert.equal(result.correct, 3);
  assert.ok(result.score > 0);
});

test("random events, forecast, holidays, community board", () => {
  const state = cafe.createCafeState({ seed: "events" });
  const rolled = cafe.rollAndApplyEvent(state, new cafe.Rng("ev"));
  assert.ok(rolled.event.id);
  assert.equal(cafe.eventHistory(state).length, 1);
  const front = cafe.createWeatherFront(new cafe.Rng("front"), 7, 1);
  assert.equal(front.length, 7);
  assert.match(cafe.forecastText(front), /dzień 1/);
  assert.ok(cafe.nextHoliday(1).inDays >= 0);
  assert.ok(cafe.communityBoard(state, new cafe.Rng("board")).length >= 3);
  assert.ok(cafe.seasonalMenuAdvice("spring").tags.includes("sakura"));
});

test("decorations change cute stats", () => {
  const state = cafe.createCafeState({ seed: "decor", cash: 2000 });
  const before = cafe.decorStats(state);
  const bought = cafe.buyDecoration(state, "cloud-rug");
  assert.equal(bought.ok, true);
  assert.ok(cafe.decorStats(state).cute > before.cute);
  assert.equal(cafe.buyDecoration(state, "cloud-rug").ok, false);
});

test("long bot run stays solvent-ish and progresses", () => {
  const instance = cafe.createCafe({ seed: "long-run", bot: "cute" });
  const results = instance.runDays(21);
  assert.equal(results.length, 21);
  assert.ok(instance.state.counters.served > 500);
  assert.ok(instance.state.level >= 2);
  assert.equal(cafe.verifyReplay(instance.replay).ok, true);
  assert.equal(cafe.auditEconomy(instance.state.economy).ok, true);
  assert.equal(cafe.auditInventory(instance.state.inventory).ok, true);
});

test("quickSim facade", () => {
  const sim = cafe.quickSim("quick", 4, "cozy");
  assert.equal(sim.results.length, 4);
  assert.ok(sim.snapshot.servedTotal > 0);
  assert.match(sim.ascii, /Kawiarnia/);
  assert.ok(sim.replayHead.length >= 16);
});

test("state fingerprint changes after a day", () => {
  const state = cafe.createCafeState({ seed: "finger" });
  const before = cafe.stateFingerprint(state);
  cafe.runDay(state, { arrivals: 30 });
  const after = cafe.stateFingerprint(state);
  assert.notEqual(before, after);
  assert.equal(cafe.compareStates(state, state).same, true);
});
