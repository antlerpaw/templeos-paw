import assert from "node:assert/strict";
import test from "node:test";
import {
  Bakery,
  RECIPES,
  applyCanvasCommands,
  bestTempFor,
  canvasCommands,
  createBakery,
  festivalForDay,
  gradeForScore,
  hitBoxes,
  hitTest,
  makeRng,
  renderAscii,
  replayBakery,
  simulateBake,
  simulateDay,
  validateCatalog,
  verifyReplayChain,
  verifySave,
} from "../src/bakery/index.mjs";

test("katalog jest spojny: przepisy, skladniki, npc, marze", () => {
  assert.deepEqual(validateCatalog(), []);
  assert.ok(RECIPES.length >= 20);
  assert.ok(RECIPES.some((r) => r.id === "sata-andagi"));
  assert.ok(RECIPES.some((r) => r.tags.includes("chmura")));
});

test("rng deterministyczny i oceny S-F", () => {
  const a = makeRng(123);
  const b = makeRng(123);
  assert.deepEqual([a.next(), a.next(), a.int(1, 6)], [b.next(), b.next(), b.int(1, 6)]);
  assert.equal(gradeForScore(99), "S");
  assert.equal(gradeForScore(86), "A");
  assert.equal(gradeForScore(10), "F");
});

test("idealne pieczenie daje wysoka jakosc, zimny/goracy piec psuje", () => {
  const ideal = simulateBake("sata-andagi", { temp: 170, minutes: 12 });
  assert.ok(ideal.quality.score >= 85, `ideal score ${ideal.quality.score}`);
  const cold = simulateBake("sata-andagi", { temp: 110, minutes: 12, startTemp: 110 });
  assert.ok(cold.quality.score < ideal.quality.score - 25);
  const burnt = simulateBake("sata-andagi", { temp: 240, minutes: 30, startTemp: 240 });
  assert.equal(burnt.quality.grade, "F");
  const best = bestTempFor("cloud-bun", 18);
  assert.ok(Math.abs(best.temp - 180) <= 12);
});

test("pelny cykl: piecz sata, obsluz osake, monety i pieczatka/quest rosna", () => {
  const bakery = createBakery({ seed: 42 });
  const baked = bakery.bake("sata-andagi", 3);
  assert.equal(baked.ok, true);
  bakery.tick(12);
  const finished = bakery.finish(baked.batch.id);
  assert.equal(finished.ok, true);
  assert.ok(["S", "A", "B"].includes(finished.quality.grade), finished.quality.grade);
  assert.equal(bakery.state.counter.length, 3);
  const guest = bakery.spawnCustomer("osaka");
  guest.order = { ...guest.order, recipeId: "sata-andagi", recipeName: "sata andagi", qty: 1, served: 0, minGrade: "F" };
  const coinsBefore = bakery.state.coins;
  const served = bakery.serve(guest.id);
  assert.equal(served.ok, true);
  assert.equal(served.complete, true);
  assert.ok(bakery.state.coins > coinsBefore);
  assert.equal(bakery.state.stats.served, 1);
  assert.ok(bakery.state.quests.progress["q-first-sata"] >= 3);
});

test("brak skladnikow / piec pelny / nieznany przepis sa odrzucane bez replay", () => {
  const bakery = createBakery({ seed: 5, starterStock: false, coins: 0 });
  const replayBefore = bakery.state.replay.length;
  assert.equal(bakery.bake("sata-andagi", 1).ok, false);
  assert.equal(bakery.bake("nie-ma-takiego", 1).ok, false);
  assert.equal(bakery.buy("flour", 10).ok, false);
  assert.equal(bakery.state.replay.length, replayBefore);
});

test("sklep, ulepszenia i ceny dzialaja", () => {
  const bakery = createBakery({ seed: 9, coins: 500 });
  const bought = bakery.buy("flour", 10);
  assert.equal(bought.ok, true);
  assert.ok(bakery.snapshot().stock.flour >= 34);
  const upgrade = bakery.buyUpgrade("oven-2");
  assert.equal(upgrade.ok, true);
  assert.equal(bakery.state.oven.slots, 3);
  assert.equal(bakery.setPrice("sata-andagi", 1.2).ok, true);
  assert.equal(bakery.state.priceFactors["sata-andagi"], 1.2);
});

test("goscie traca cierpliwosc i wychodza, reputacja spada", () => {
  const bakery = createBakery({ seed: 11 });
  const guest = bakery.spawnCustomer("salaryman");
  guest.patienceLeft = 2;
  const repBefore = bakery.state.reputation;
  bakery.tick(3);
  assert.ok(!bakery.state.customers.some((c) => c.id === guest.id));
  assert.ok(bakery.state.reputation < repBefore);
  assert.ok(bakery.state.stats.leftAngry >= 1);
});

test("jelonek-gosc i npc: rozmowa, pamiec, hint", () => {
  const bakery = createBakery({ seed: 13 });
  const talk = bakery.talk("deer");
  assert.equal(talk.ok, true);
  assert.match(talk.line, /jelonek|wącha|kiwa|pieczątkę|piekarnia|chmur/i);
  assert.equal(bakery.state.npcMemory.deer.visits, 1);
  assert.equal(bakery.talk("nie-ma").ok, false);
});

test("festiwale sa deterministyczne wg dnia", () => {
  assert.equal(festivalForDay(1)?.id, "sata-day");
  assert.ok(festivalForDay(3));
  const bakery = createBakery({ seed: 3 });
  assert.equal(bakery.state.festival?.id, "sata-day");
});

test("quest mozna odebrac tylko raz po ukonczeniu", () => {
  const bakery = createBakery({ seed: 42 });
  const baked = bakery.bake("sata-andagi", 3);
  bakery.tick(12);
  bakery.finish(baked.batch.id);
  const claimed = bakery.claimQuest("q-first-sata");
  assert.equal(claimed.ok, true);
  assert.ok(claimed.rewardCoins > 0);
  assert.equal(bakery.claimQuest("q-first-sata").ok, false);
});

test("koniec dnia: czynsz, nowy dzien, pogoda i festiwal", () => {
  const bakery = createBakery({ seed: 21, coins: 300 });
  const result = bakery.endDay();
  assert.equal(result.ok, true);
  assert.equal(bakery.state.day, 2);
  assert.equal(bakery.state.minute, 480);
  assert.ok(result.summary.rent > 0);
  assert.ok(bakery.state.weather);
});

test("save checksum: roundtrip zachowuje hash, podmiana jest wykrywana", () => {
  const bakery = createBakery({ seed: 42 });
  bakery.bake("cloud-bun", 2);
  bakery.tick(18);
  const save = bakery.serialize();
  assert.deepEqual(verifySave(save), { ok: true });
  const loaded = Bakery.deserialize(save);
  assert.equal(loaded.stateHash(), bakery.stateHash());
  const tampered = save.replace('"coins":140', '"coins":9999');
  assert.notEqual(tampered, save);
  assert.equal(verifySave(tampered).ok, false);
  assert.throws(() => Bakery.deserialize(tampered), /checksum/);
});

test("replay hash-chain odtwarza stan co do hasha", () => {
  const bakery = createBakery({ seed: 42 });
  bakery.buy("sugar", 5);
  const baked = bakery.bake("sata-andagi", 3);
  bakery.tick(12);
  bakery.finish(baked.batch.id);
  bakery.spawnCustomer("osaka");
  bakery.serveBest();
  bakery.talk("osaka");
  bakery.tick(30);
  assert.equal(bakery.verifyReplay().ok, true);
  const replayed = replayBakery(bakery.initOptions, bakery.state.replay);
  assert.equal(replayed.ok, true, JSON.stringify(replayed));
  assert.equal(replayed.matchesChain, true);
  assert.equal(replayed.stateHash, bakery.stateHash());
  const broken = structuredClone(bakery.state.replay);
  broken[1].payload.qty = 99;
  assert.equal(verifyReplayChain(broken).ok, false);
});

test("bot piekarz planuje i prowadzi dzien headless", () => {
  const bakery = createBakery({ seed: 7 });
  const plan = bakery.botPlan();
  assert.ok(plan.plan.length >= 1);
  assert.ok(plan.advice.length >= 1);
  const sim = simulateDay(7, { steps: 70 });
  assert.ok(sim.summary.stats.baked > 0);
  assert.ok(sim.summary.stats.served > 0, JSON.stringify(sim.summary.stats));
});

test("render ASCII i komendy canvas headless", () => {
  const bakery = createBakery({ seed: 42 });
  bakery.bake("sata-andagi", 2);
  bakery.spawnCustomer("deer");
  const ascii = renderAscii(bakery.state);
  assert.match(ascii, /piekarnia chmurka/);
  assert.match(ascii, /witryna/);
  assert.match(ascii, /jelonek/);
  const cmds = canvasCommands(bakery.state);
  assert.ok(cmds.length > 15);
  assert.ok(cmds.some((c) => c.op === "gradient"));
  assert.ok(cmds.some((c) => c.op === "emoji" && c.text === "🦌"));
  const boxes = hitBoxes(bakery.state);
  assert.equal(hitTest(boxes, 100, 150), "counter");
  let drawn = 0;
  const fakeCtx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect() { drawn += 1; },
    beginPath() {},
    roundRect() {},
    rect() {},
    fill() { drawn += 1; },
    stroke() {},
    strokeRect() {},
    fillText() { drawn += 1; },
  };
  assert.equal(applyCanvasCommands(fakeCtx, cmds), cmds.length);
  assert.ok(drawn > 10);
});

test("determinizm: ten sam seed i akcje = ten sam hash", () => {
  const run = () => {
    const bakery = createBakery({ seed: 99 });
    bakery.tick(120);
    bakery.botRun(25);
    return bakery.stateHash();
  };
  assert.equal(run(), run());
});

test("suwak temperatury: aria-valuetext ze stopniami Celsjusza", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../play/bakery.html", import.meta.url), "utf8");
  assert.ok(html.includes('id="temp" type="range"'));
  assert.ok(html.includes('aria-valuetext="170 stopni Celsjusza"'));
  assert.ok(html.includes('$("temp").setAttribute("aria-valuetext"'));
  assert.ok(html.includes("stopni Celsjusza`);"));
});
