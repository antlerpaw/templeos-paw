import test from "node:test";
import assert from "node:assert/strict";
import * as pet from "../src/pet/index.mjs";

const fresh = (seed = "test-1") => pet.createPet({ seed, speciesId: "sata-pup", name: "Mofuko" });

test("catalogs are complete and valid", () => {
  assert.deepEqual(pet.validateCatalogs(), []);
  const counts = pet.catalogCounts();
  assert.ok(counts.species >= 12);
  assert.ok(counts.recipes >= 20);
  assert.ok(counts.items >= 36);
  assert.ok(counts.quests >= 20);
  assert.ok(counts.npcs >= 12);
  assert.ok(pet.getRecipe("sata-andagi"));
  assert.ok(pet.getNpc("jelonek"));
});

test("creation is deterministic for a seed", () => {
  const a = pet.createPet({ seed: "abc" });
  const b = pet.createPet({ seed: "abc" });
  assert.equal(a.pet.speciesId, b.pet.speciesId);
  assert.equal(a.pet.personalityId, b.pet.personalityId);
  assert.equal(a.weatherId, b.weatherId);
  assert.equal(a.hash, b.hash);
});

test("needs decay over time and day rolls over", () => {
  const s = fresh();
  const hungerBefore = s.pet.needs.hunger;
  pet.advanceTime(s, 12 * 60);
  assert.ok(s.pet.needs.hunger < hungerBefore);
  pet.advanceDays(s, 2);
  assert.ok(s.day >= 3);
  assert.ok(s.stats.daysLived >= 3);
});

test("feeding sata andagi consumes ingredients and raises hunger", () => {
  const s = fresh();
  s.pet.needs.hunger = 30;
  const flourBefore = pet.countItem(s, "flour");
  const result = pet.feedPet(s, "sata-andagi");
  assert.equal(result.recipeId, "sata-andagi");
  assert.ok(s.pet.needs.hunger > 30);
  assert.equal(pet.countItem(s, "flour"), flourBefore - 2);
  assert.equal(s.stats.sataFed, 1);
});

test("feeding without ingredients throws", () => {
  const s = fresh();
  s.inventory = {};
  assert.throws(() => pet.feedPet(s, "sata-andagi"), /missing ingredients/);
  assert.equal(pet.canCook(s, "sata-andagi").ok, false);
});

test("sleep restores energy, clean restores hygiene", () => {
  const s = fresh();
  s.pet.needs.energy = 20;
  pet.sleepPet(s, 8);
  assert.ok(s.pet.needs.energy > 70);
  s.pet.needs.hygiene = 25;
  pet.cleanPet(s);
  assert.ok(s.pet.needs.hygiene > 60);
});

test("mood reacts to neglected needs", () => {
  const s = fresh();
  s.pet.needs.hunger = 10;
  pet.recomputeMood(s);
  assert.equal(s.pet.mood, "hungry");
  s.pet.needs = { hunger: 95, energy: 95, hygiene: 95, fun: 95, health: 95 };
  pet.recomputeMood(s);
  assert.equal(s.pet.mood, "ecstatic");
});

test("training grants skill xp and pet xp", () => {
  const s = fresh();
  const result = pet.trainSkill(s, "jumping");
  assert.ok(result.skillXp > 0);
  assert.equal(s.stats.trainings, 1);
  assert.ok(pet.skillSummary(s)[0].xp >= result.skillXp);
});

test("evolution progresses through stages with branch form", () => {
  const s = fresh();
  pet.trainSkill(s, "cloud-riding");
  pet.addXp(s, 5000);
  assert.ok(s.pet.level >= 10);
  assert.ok(s.pet.stage >= 3);
  assert.ok(s.pet.branch);
  assert.match(pet.formName(s), /Sata Pup/);
  assert.ok(s.stats.evolutions >= 3);
});

test("cloud catch minigame is deterministic and playable stepwise", () => {
  const a = pet.autoPlayCloudCatch("seed-x", 3, 0.9);
  const b = pet.autoPlayCloudCatch("seed-x", 3, 0.9);
  assert.deepEqual(a, b);
  const session = pet.createCloudCatch("seed-y", 1);
  for (let i = 0; i < 40 && !session.done; i += 1) pet.stepCloudCatch(session, 0);
  assert.ok(session.tick > 0);
});

test("rhythm chart judging grades perfect hits", () => {
  const chart = pet.createRhythmChart("beat", 2);
  const hits = chart.notes.map((note) => ({ time: note.time, lane: note.lane }));
  const result = pet.judgeRhythm(chart, hits);
  assert.equal(result.perfect, chart.notes.length);
  assert.equal(result.grade, "S");
  assert.equal(result.won, true);
});

test("memory game judging counts correct stamps", () => {
  const game = pet.createMemoryGame("mem", 3);
  const result = pet.judgeMemory(game, [...game.sequence]);
  assert.equal(result.correct, game.sequence.length);
  assert.equal(result.won, true);
  const auto = pet.autoPlayMemory("mem", 3, 1);
  assert.equal(auto.accuracy, 1);
});

test("playing a minigame rewards coins, fun and stats", () => {
  const s = fresh();
  s.pet.needs.fun = 30;
  const coinsBefore = s.coins;
  const result = pet.playMinigame(s, "cloud-catch");
  assert.ok(result.score >= 0);
  assert.ok(s.coins > coinsBefore);
  assert.ok(s.pet.needs.fun > 30);
  assert.equal(s.stats.plays, 1);
  assert.ok(s.stats.cloudScore >= result.score);
});

test("shop buy/sell economy with daily prices", () => {
  const s = fresh();
  const price = pet.priceFor(s, "flour");
  assert.ok(price.buy >= 1 && price.sell >= 1 && price.sell <= price.buy);
  const coinsBefore = s.coins;
  const bought = pet.buyItem(s, "flour", 2);
  assert.equal(s.coins, coinsBefore - bought.total);
  const sold = pet.sellItem(s, "flour", 1);
  assert.ok(sold.total >= 1);
  assert.throws(() => pet.buyItem(s, "star-lamp", 999), /not enough coins/);
  assert.ok(pet.shopCatalog(s, "ingredient").length >= 20);
});

test("quests complete, claim rewards and stamps once", () => {
  const s = fresh();
  for (let i = 0; i < 3; i += 1) pet.feedPet(s, "sata-andagi");
  const status = pet.questStatus(s, "feed-3");
  assert.equal(status.complete, true);
  const coinsBefore = s.coins;
  const claimed = pet.claimQuest(s, "feed-3");
  assert.ok(s.coins > coinsBefore);
  assert.ok(s.stamps.includes(claimed.stamp));
  assert.throws(() => pet.claimQuest(s, "feed-3"), /not complete|already claimed/);
});

test("npc visits build friendship and may gift", () => {
  const s = fresh();
  const result = pet.visitNpc(s, "jelonek", "walk");
  assert.ok(result.friendship > 0);
  assert.equal(s.stats.npcVisits, 1);
  assert.ok(pet.listNpcs(s).length >= 12);
  assert.equal(pet.npcStatus(s, "jelonek").name, "Jelonek Gość");
});

test("festival attendance on its day grants stamp and prize", () => {
  const s = fresh();
  const festival = pet.FESTIVALS[0];
  s.day = festival.dayOfMonth;
  assert.equal(pet.todaysFestivals(s)[0].id, festival.id);
  const result = pet.attendFestival(s, festival.id);
  assert.ok(result.prize > festival.entryFee);
  assert.ok(s.stamps.includes(festival.rewardStamp));
  assert.throws(() => pet.attendFestival(s, pet.FESTIVALS[5].id), /not today/);
});

test("illness can be treated with the right cure item", () => {
  const s = fresh();
  const illness = pet.ILLNESSES[0];
  s.pet.illnessId = illness.id;
  s.pet.needs.health = 50;
  pet.addItem(s, illness.cureItem, 1);
  const result = pet.healPet(s, illness.cureItem);
  assert.equal(result.correctCure, true);
  assert.equal(result.cured, true);
  assert.equal(s.pet.illnessId, null);
  assert.throws(() => pet.healPet(s), /not ill/);
});

test("neglect can make the pet ill over simulated days", () => {
  let caught = 0;
  for (let i = 0; i < 12; i += 1) {
    const s = pet.createPet({ seed: `neglect-${i}` });
    s.pet.needs.hygiene = 5;
    s.pet.needs.health = 30;
    s.pet.needs.hunger = 10;
    pet.advanceDays(s, 6);
    caught += s.stats.illnessesCaught;
    assert.ok(s.pet.needs.health >= 0);
  }
  assert.ok(caught > 0);
});

test("bot caretaker keeps pet alive and progressing for 14 days", () => {
  const s = fresh("bot-14");
  const report = pet.runBot(s, { days: 14, maxSteps: 800 });
  assert.ok(s.day >= 15);
  assert.ok(report.steps > 50);
  assert.ok(s.pet.level > 3);
  assert.ok(s.pet.needs.health > 30);
  assert.ok(s.stamps.length > 3);
  assert.match(pet.botReport(s).summary, /level/);
});

test("bot simulation of 30 days evolves the pet", () => {
  const s = pet.createPet({ seed: "bot-30" });
  pet.runBot(s, { days: 30, maxSteps: 1500 });
  assert.ok(s.day >= 31);
  assert.ok(s.pet.stage >= 3);
  assert.ok(s.pet.affection > 50);
});

test("replay from seed and action log reproduces the hash", () => {
  const s = fresh("replay-1");
  pet.feedPet(s, "sata-andagi");
  pet.playMinigame(s, "rhythm-paws");
  pet.trainSkill(s, "singing");
  pet.buyItem(s, "flour", 2);
  pet.visitNpc(s, "jelonek", "chat");
  pet.sleepPet(s, 7);
  pet.cleanPet(s);
  pet.advanceTime(s, 180);
  assert.equal(pet.verifyHashChain(s), true);
  const replay = pet.exportReplay(s);
  const verified = pet.verifyReplay(replay);
  assert.equal(verified.ok, true);
  assert.equal(verified.actualHash, s.hash);
  assert.deepEqual(pet.diffStates(s, pet.replayActions(replay)), []);
});

test("bot run is fully replayable", () => {
  const s = fresh("bot-replay");
  pet.runBot(s, { days: 5, maxSteps: 400 });
  assert.equal(pet.replayFromState(s).ok, true);
});

test("save/load roundtrip with checksum, tampering rejected", () => {
  const s = fresh("save-1");
  pet.feedPet(s, "anko-bun");
  const text = pet.saveToString(s);
  const loaded = pet.loadFromString(text);
  assert.equal(loaded.hash, s.hash);
  assert.equal(loaded.pet.name, s.pet.name);
  const tampered = JSON.parse(text);
  tampered.payload.coins = 999999;
  assert.equal(pet.validateSave(tampered).ok, false);
  assert.throws(() => pet.deserializePet(tampered), /checksum/);
});

test("ascii render shows pet, needs and weather", () => {
  const s = fresh();
  const art = pet.renderAscii(s);
  assert.match(art, /Mofuko/);
  assert.match(art, /Hunger/);
  assert.match(art, /☁/);
  assert.ok(pet.petAscii(s).length >= 5);
  assert.equal(pet.needBar(50).length, 10);
});

test("canvas commands are headless and complete", () => {
  const s = fresh();
  const commands = pet.canvasCommands(s, { width: 640, height: 400 });
  assert.ok(commands.length > 25);
  assert.ok(commands.some((c) => c.op === "cloud"));
  assert.ok(commands.some((c) => c.op === "text"));
  const calls = [];
  const ctx = new Proxy({}, {
    get: (_t, prop) => {
      if (typeof prop === "string") return (...args) => calls.push([prop, ...args]);
      return undefined;
    },
    set: () => true,
  });
  assert.equal(pet.applyCanvasCommands(ctx, commands), commands.length);
  assert.ok(calls.length > 20);
});

test("facade game API works end to end", () => {
  const game = pet.createPetGame({ seed: "facade", speciesId: "chmurka", name: "Kumo" });
  game.feed("cloud-pudding");
  game.play("memory-stamps");
  game.train("stamping");
  game.advance(120);
  const snap = game.snapshot();
  assert.equal(snap.name, "Kumo");
  assert.match(game.ascii(), /Kumo/);
  assert.ok(game.canvas().length > 10);
  assert.equal(game.verifyReplay().ok, true);
  const loaded = pet.loadPetGame(game.save());
  assert.equal(loaded.state.hash, game.state.hash);
});

test("unknown ids and actions fail loudly", () => {
  const s = fresh();
  assert.throws(() => pet.getSpecies("nope"), /unknown species/);
  assert.throws(() => pet.applyAction(s, { type: "explode" }), /unknown action/);
  assert.throws(() => pet.playMinigame(s, "nope"), /unknown minigame/);
  assert.throws(() => pet.renamePet(s, "  "), /empty/);
});

test("rename, petting and care score", () => {
  const s = fresh();
  pet.renamePet(s, "Pudding");
  assert.equal(s.pet.name, "Pudding");
  const affectionBefore = s.pet.affection;
  pet.petPet(s);
  assert.ok(s.pet.affection > affectionBefore);
  const score = pet.careScore(s);
  assert.ok(score.average > 0 && score.grade);
  assert.equal(pet.replayFromState(s).ok, true);
});

test("weather and time labels cover day and night", () => {
  const s = fresh();
  s.minuteOfDay = 3 * 60;
  assert.equal(pet.isNight(s), true);
  assert.equal(pet.timeLabel(s).phase, "night");
  s.minuteOfDay = 10 * 60;
  assert.equal(pet.timeLabel(s).phase, "morning");
  assert.ok(pet.WEATHERS.length >= 8);
});
