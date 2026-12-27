import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../src/school/index.mjs";

test("rng is deterministic and bounded", () => {
  const a = new S.Rng(123);
  const b = new S.Rng(123);
  for (let i = 0; i < 50; i++) assert.equal(a.next(), b.next());
  const r = new S.Rng("sata");
  for (let i = 0; i < 200; i++) {
    const v = r.int(2, 7);
    assert.ok(v >= 2 && v <= 7);
  }
  assert.equal(r.shuffle([1, 2, 3]).sort().join(","), "1,2,3");
  assert.ok(S.hashHex("cloud", 24).length === 24);
  assert.equal(S.stableStringify({ b: 1, a: 2 }), S.stableStringify({ a: 2, b: 1 }));
});

test("timetable covers 25 periods with quotas and decent score", () => {
  const tt = S.generateTimetable(42);
  assert.equal(tt.grid.length, 5);
  assert.ok(tt.grid.every((row) => row.length === 5));
  const load = S.subjectLoad(tt.grid);
  assert.equal(load.reduce((a, x) => a + x.periods, 0), 25);
  assert.ok(tt.score > 55, "score " + tt.score);
  const improved = S.improveTimetable(tt.grid, 200, 5);
  assert.ok(improved.score >= tt.score - 4);
  assert.match(S.formatTimetable(tt.grid), /Mon/);
  const plan = S.dayPlan(tt, 44, 42, "rainbow");
  assert.equal(plan.lessons.length, 5);
  assert.ok(plan.events.some((e) => e.kind === "festival"));
  assert.equal(S.daysUntilFestival(44), 0);
  assert.equal(S.calendarLabel(0), "Term 1 Week 1 Mon");
});

test("subjects: prereq DAG, learning, forgetting, study plan", () => {
  const order = S.topologicalOrder();
  assert.ok(order.indexOf("math") < order.indexOf("science"));
  assert.ok(order.indexOf("science") < order.indexOf("astronomy"));
  assert.ok(S.prerequisitesOf("coding").includes("math"));
  const mastery = S.createMastery(7);
  const before = mastery.math.level;
  const r = S.applyLesson(mastery, "math", { focus: 0.9, energy: 90, mood: 80, day: 1 });
  assert.ok(r.gain > 0 && mastery.math.level > before);
  S.applyStudy(mastery, "language", 75, { day: 1 });
  assert.ok(mastery.language.level > 20);
  const plan = S.studyPlan(mastery, 150, 6);
  assert.ok(plan.length >= 2 && plan[0].minutes >= 10);
  const week = S.studyWeekPlan(mastery, 600, 5);
  assert.equal(week.totalMinutes, 600);
  mastery.art.lastStudiedDay = 0;
  const lvl = mastery.art.level;
  S.forgetting(mastery, 30);
  assert.ok(mastery.art.level <= lvl);
});

test("grades: gradebook, gpa, report card, curve", () => {
  const book = S.createGradeBook();
  S.addGrade(book, { subjectId: "math", score: 92, kind: "exam", day: 10 });
  S.addGrade(book, { subjectId: "math", score: 80, kind: "quiz", day: 12 });
  S.addGrade(book, { subjectId: "art", score: 98, kind: "project", day: 12 });
  assert.ok(S.subjectAverage(book, "math") > 84);
  assert.ok(S.gpa(book) > 3);
  const card = S.reportCard(book, S.createMastery(1));
  assert.equal(card.rows.length, S.SUBJECT_DEFS.length);
  assert.match(S.formatReportCard(card), /Report Card/);
  const curved = S.curveScores([40, 55, 70, 85], 75, 12);
  assert.ok(Math.abs(S.mean(curved) - 75) <= 2);
  assert.equal(S.gradeLetter(95), "S");
  assert.equal(S.gradeLetter(20), "F");
});

test("npcs: class generation, friendship, graph", () => {
  const npcs = S.generateClass(42, 18);
  assert.equal(npcs.length, 18);
  assert.equal(new Set(npcs.map((n) => n.name)).size, 18);
  const target = npcs[0];
  const before = target.affinity;
  for (let d = 0; d < 12; d++) S.interact(target, d % 2 ? "help" : "chat", { day: d, playerTraits: ["dreamy", "kind"] });
  assert.ok(target.affinity > before + 20, "affinity " + target.affinity);
  assert.ok(["friend", "close friend", "best friend", "friendly"].includes(S.affinityBand(target.affinity)));
  const edges = S.friendshipGraph(npcs, 42);
  const stats = S.graphStats(npcs, edges);
  assert.equal(stats.nodes, 18);
  assert.ok(S.suggestSocialTarget(npcs, 3));
  const proj = S.friendshipProjection(42, 30, 2);
  assert.ok(proj.avgAffinity > 20);
});

test("clubs: join limits, attendance, projects, recommendation", () => {
  const npcs = S.generateClass(3, 18);
  const state = S.createClubState(3, npcs);
  assert.equal(S.joinClub(state, "cloud-watch", 500).ok, true);
  assert.equal(S.joinClub(state, "cloud-watch", 500).ok, false);
  const att = S.attendClub(state, "cloud-watch", { day: 1, rng: new S.Rng(9) });
  assert.equal(att.ok, true);
  assert.ok(att.xpGain > 0 && att.activity.length > 3);
  assert.equal(S.totalAttendance(state), 1);
  const proj = S.startProject(state, "cloud-watch", "roof mural", 200, 3);
  assert.equal(proj.ok, true);
  for (let i = 0; i < 4; i++) S.advanceProjects(state, new S.Rng(i));
  assert.ok(state["cloud-watch"].projects[0].done);
  assert.ok(S.recommendClub(state, S.createMastery(3), npcs).length === S.CLUB_DEFS.length);
  assert.ok(S.clubLeaderboard(state)[0].score >= S.clubLeaderboard(state).at(-1).score);
});

test("festival: help, pricing, festival day", () => {
  const festival = S.createFestival(42);
  const start = festival.readiness;
  for (let i = 0; i < 14; i++) {
    const r = S.helpFestival(festival, ["decorate", "rehearse", "cook", "stamp", "invite"][i % 5], { rng: new S.Rng(i), day: i });
    assert.equal(r.ok, true);
  }
  assert.ok(festival.readiness > start + 25);
  assert.equal(festival.deerInvited, true);
  const stall = S.stallById(festival, "sata-stall");
  const opt = S.optimalPrice(stall, festival.readiness);
  assert.ok(opt.price >= 10 && opt.expectedRevenue > 0);
  S.setStallPrice(festival, "sata-stall", opt.price);
  const result = S.runFestivalDay(festival, { rng: new S.Rng(5), weather: { id: "sunny", outdoor: 1.2, mood: 4 } });
  assert.ok(result.visitors > 100);
  assert.ok(result.totalRevenue > 0);
  assert.ok(result.happiness >= 0 && result.happiness <= 100);
  assert.equal(S.runFestivalDay(festival), result);
  const sens = S.festivalSensitivity(42);
  assert.ok(sens.at(-1).readiness > sens[0].readiness);
});

test("economy: wallet, shop, dynamic prices, advice", () => {
  const wallet = S.createWallet(500);
  const shop = S.createShop(1);
  S.refreshShop(shop, 0);
  const bought = S.buyItem(wallet, shop, "sata-andagi", 0, 2);
  assert.equal(bought.ok, true);
  assert.equal(wallet.inventory["sata-andagi"], 2);
  const used = S.useItem(wallet, "sata-andagi");
  assert.ok(used.energy > 0);
  assert.equal(S.spend(wallet, 99999).ok, false);
  S.earn(wallet, 800, "quest", 1);
  assert.ok(S.savingsGoalProgress(wallet, 1000).ratio > 0.8);
  assert.ok(S.budgetAdvice(wallet).advice.length > 5);
  assert.ok(S.cheapestFood(shop));
  assert.ok(S.giftSuggestions(shop, 200).length > 0);
  const series = S.simulatePrices(2, 15);
  assert.equal(series.length, 15);
  assert.ok(S.inventoryValue(wallet, shop) >= 0);
});

test("quests and stamps", () => {
  const state = S.createQuestState();
  const offered = S.offerQuests(state, 42, 0, 3);
  assert.equal(offered.length, 3);
  const q = offered[0];
  let result;
  for (let i = 0; i < q.goal; i++) result = S.progressQuest(state, q.id, 1, 1);
  assert.equal(result.done, true);
  assert.ok(result.rewardCoins > 0);
  state.counters.sataEaten = 5;
  state.counters.cloud = 7;
  const awarded = S.checkStampRules(state, { daysPlayed: 1, coins: 1500, closeFriends: 3 }, 2);
  assert.ok(awarded.length >= 4);
  assert.ok(S.stampCompletion(state).owned >= 4);
  assert.equal(S.stampBook(state).length, S.STAMP_DEFS.length);
  const expired = S.expireQuests(state, 99);
  assert.ok(expired.length >= 1);
});

test("minigames: all kinds solvable, checking, sessions", () => {
  for (const kind of S.MINIGAME_KINDS) {
    const game = S.generateMinigame(kind, 777, 3);
    assert.ok(game.prompt.length > 3, kind);
    assert.ok(game.choices.map(String).includes(String(game.answer)), kind + " choices contain answer");
    const checked = S.checkAnswer(game, game.answer, 5);
    assert.equal(checked.correct, true);
    assert.ok(checked.score >= 70 && checked.coins > 0);
    assert.equal(S.checkAnswer(game, "__wrong__").correct, false);
  }
  const session = S.minigameSession(42, 8, 0.85);
  assert.equal(session.rounds, 8);
  assert.ok(session.wins >= 3, "wins " + session.wins);
  const mc = S.monteCarloMinigames(42, 160, 0.7);
  assert.ok(mc.winRate > 0.35 && mc.winRate < 0.95);
});

test("replay hash-chain and save checksum detect tampering", () => {
  const replay = S.createReplay(42);
  S.appendEvent(replay, "action", { type: "study" }, 0);
  S.appendEvent(replay, "action", { type: "chat" }, 0);
  assert.equal(S.verifyReplay(replay).ok, true);
  const tampered = S.deepClone(replay);
  tampered.events[0].payload.type = "cheat";
  assert.equal(S.verifyReplay(tampered).ok, false);
  const sim = new S.SchoolSim({ seed: 11 });
  sim.playDay([{ type: "snack" }, { type: "cloud-watch" }]);
  const saved = sim.save();
  const loaded = S.SchoolSim.load(saved);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.sim.day, sim.day);
  assert.equal(loaded.sim.wallet.coins, sim.wallet.coins);
  assert.equal(loaded.sim.verifyReplay().ok, true);
  const bad = saved.replace('"coins":', '"coins":9');
  assert.equal(S.SchoolSim.load(bad).ok, false);
  assert.equal(S.parseSave("not json").ok, false);
});

test("render: ascii hud/day/courtyard and headless canvas", () => {
  const sim = new S.SchoolSim({ seed: 42 });
  sim.act({ type: "snack" });
  const text = sim.render();
  assert.match(text, /Cloudbell School/);
  assert.match(text, /Today at school/);
  assert.match(text, /Subject mastery/);
  assert.match(text, /SCHOOL/);
  assert.match(S.renderStampBook(sim.stampBook()), /Stamp book/);
  const canvas = sim.drawScene(640, 400);
  const commands = canvas.toCommands();
  assert.ok(commands.length > 30);
  assert.ok(commands.some((c) => c.op === "text"));
  assert.ok(commands.some((c) => c.op === "ellipse"));
  const raster = canvas.rasterize(64, 20);
  assert.equal(raster.split("\n").length, 20);
  const calls = [];
  const fakeCtx = new Proxy({}, { get: (t, k) => (typeof k === "string" ? (...a) => calls.push(k) : undefined), set: () => true });
  canvas.applyTo(fakeCtx);
  assert.ok(calls.includes("fillRect") && calls.includes("fillText"));
});

test("planning: dijkstra, knapsack, critical path, staffing", () => {
  const path = S.shortestPath("entrance", "roof");
  assert.equal(path.ok, true);
  assert.equal(path.path[0], "entrance");
  assert.equal(path.path.at(-1), "roof");
  assert.ok(path.distance <= 13);
  const tour = S.twoOptTour(["kitchen", "library", "gym", "roof"]);
  assert.equal(tour.route.length, 5);
  const plan = S.knapsackPlan([{ id: "a", cost: 3, value: 10 }, { id: "b", cost: 4, value: 13 }, { id: "c", cost: 5, value: 15 }], 7);
  assert.equal(plan.totalValue, 23);
  const cp = S.festivalTaskPlan();
  assert.ok(cp.totalDays >= 7 && cp.criticalIds.includes("final-check"));
  const npcs = S.generateClass(5, 12);
  const staffing = S.festivalStaffing(npcs.map((n) => ({ id: n.id, skill: n.skill, clubId: n.clubId })), S.FESTIVAL_STALLS);
  assert.equal(staffing.assignments.length, S.FESTIVAL_STALLS.length);
  const hw = S.homeworkSchedule([{ subjectId: "math", effort: 2, dueDay: 2 }, { subjectId: "art", effort: 1, dueDay: 1 }], 60, 0);
  assert.equal(hw.feasible, true);
});

test("events: garden, library, lost and found, deer chance", () => {
  const garden = S.createGarden(4);
  assert.equal(S.plantCrop(garden, 0, "sunflower").ok, true);
  S.waterGarden(garden, 30);
  let harvested = [];
  for (let i = 0; i < 25 && harvested.length === 0; i++) { if (i % 3 === 0) S.waterGarden(garden, 28); harvested = S.tickGarden(garden, "sunny", new S.Rng(i)).harvested; }
  assert.ok(harvested.length >= 1 && harvested[0].coins > 0);
  const library = S.createLibrary(1);
  const borrowed = S.borrowBook(library, "book-0", "Momo", 0);
  assert.equal(borrowed.ok, true);
  assert.equal(S.borrowBook(library, "book-0", "Sora", 0).ok, false);
  const returned = S.returnBook(library, "book-0", 12);
  assert.ok(returned.fine > 0);
  const box = S.createLostAndFound();
  const entry = S.reportLost(box, "cloud umbrella", "dreamy", 1);
  assert.equal(S.claimLost(box, entry.id, "Momo").ok, true);
  assert.ok(S.deerVisitChance(2, "sunny", true) > S.deerVisitChance(0, "rain", false));
  assert.ok(S.specialDay(44).some((s) => s.id === "festival"));
  assert.ok(S.lunchForDay(0).energy > 15);
});

test("engine: a full day, actions, stamps, summary", () => {
  const sim = new S.SchoolSim({ seed: 42 });
  const day = sim.playDay([
    { type: "snack" },
    { type: "chat", npcId: sim.npcs[0].id },
    { type: "study", subjectId: "math", minutes: 40 },
    { type: "cloud-watch" },
    { type: "minigame", kind: "sequence" },
    { type: "festival", kind: "decorate" },
    { type: "club" },
  ]);
  assert.equal(day.lessons.length, 5);
  assert.equal(sim.day, 1);
  assert.ok(sim.gradeBook.entries.length > 0);
  assert.ok(sim.summary().stamps >= 1);
  assert.equal(sim.verifyReplay().ok, true);
  assert.equal(sim.act({ type: "nope" }).ok, false);
  assert.equal(sim.act(null).ok, false);
  for (let i = 0; i < 5; i++) sim.act({ type: "snack" });
  assert.ok(sim.quests.stamps["sata-friend"], "sata stamp after 5 snacks");
});

test("bot: policies run a term, festival happens, deterministic", () => {
  const a = new S.SchoolSim({ seed: 42 });
  const runA = a.runBot(50, "balanced");
  assert.equal(a.day, 50);
  assert.ok(a.festival.held, "festival held during term");
  assert.ok(runA.summary.averageMastery > 42, "mastery " + runA.summary.averageMastery);
  assert.ok(runA.summary.gpa > 1.2, "gpa " + runA.summary.gpa);
  assert.ok(runA.summary.stamps >= 4);
  assert.equal(a.verifyReplay().ok, true);
  const b = new S.SchoolSim({ seed: 42 });
  b.runBot(50, "balanced");
  assert.equal(b.replay.head, a.replay.head);
  assert.equal(b.wallet.coins, a.wallet.coins);
  const tourney = S.policyTournament(7, 25);
  assert.equal(tourney.rows.length, 6);
  assert.ok(tourney.winner);
  const report = S.termReport(3, "social", 30);
  assert.equal(report.replayValid, true);
  assert.ok(report.evaluation.score > 25);
});

test("analytics helpers", () => {
  const forecast = S.forecastMastery(S.createMastery(2), "math", 20);
  assert.ok(forecast.finalLevel > forecast.series[0].level);
  const dist = S.masteryDistribution(2, 12);
  assert.ok(dist.mean > 30 && dist.p90 >= dist.p10);
  const econ = S.economyProjection(520, 30, 55, 35);
  assert.ok(econ.series.length >= 5);
  const tt = S.timetableAnalysis(42, 6);
  assert.equal(tt.validScore, true);
  const sweep = S.seedSweep([1, 2, 3], 20, "balanced");
  assert.equal(sweep.rows.length, 3);
  assert.ok(sweep.bestSeed >= 1);
});
