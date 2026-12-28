import test from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../src/fishing/index.mjs';

test('catalog is valid and cute', () => {
  assert.deepEqual(F.validateCatalog(), []);
  assert.ok(F.SPECIES.length >= 30);
  assert.ok(F.LAKES.length >= 8);
  assert.ok(F.BAITS.some((b) => b.id === 'sata-andagi'));
  assert.ok(F.NPCS.some((n) => n.id === 'pani-popoldnie'));
  assert.ok(F.SPECIES.some((s) => s.id === 'sata-andagi-king'));
});

test('rng is deterministic', () => {
  const a = new F.Rng('cloud');
  const b = new F.Rng('cloud');
  assert.deepEqual([a.next(), a.int(1, 100), a.pick([1, 2, 3])],
    [b.next(), b.int(1, 100), b.pick([1, 2, 3])]);
  assert.notEqual(new F.Rng('a').next(), new F.Rng('b').next());
});

test('checksum and stable stringify ignore key order', () => {
  assert.equal(F.checksum({ a: 1, b: 2 }), F.checksum({ b: 2, a: 1 }));
  assert.notEqual(F.checksum({ a: 1 }), F.checksum({ a: 2 }));
});

test('environment phases, seasons, weather', () => {
  assert.equal(F.dayPhase(15 * 60), 'afternoon');
  assert.equal(F.dayPhase(2 * 60), 'night');
  assert.equal(F.seasonOfDay(1).id, 'spring');
  assert.equal(F.seasonOfDay(29).id, 'summer');
  assert.equal(F.minuteLabel(9 * 60 + 5), '09:05');
  const rng = new F.Rng('weather');
  for (let i = 0; i < 50; i++) {
    const w = F.rollWeather(rng, 'winter', 'cloudy', 600);
    assert.ok(F.WEATHER_BY_ID.has(w.id));
  }
  assert.ok(F.moonPhase(14).illumination > 0.9);
  assert.equal(F.hourInWindow(1, [19, 4]), true);
  assert.equal(F.hourInWindow(12, [19, 4]), false);
});

test('create game defaults', () => {
  const s = F.createGame({ seed: 'x' });
  assert.equal(s.locationId, 'cloud-pond');
  assert.equal(s.phase, 'idle');
  assert.ok(s.baitInventory['sata-andagi'] > 0);
  assert.ok(s.ecology['cloud-pond']);
  assert.match(F.stateSummary(s).environment, /dzień 1/);
});

test('cast timing grades', () => {
  assert.equal(F.timingQuality(0.72).grade, 'perfect');
  assert.equal(F.timingQuality(0.1).grade, 'poor');
  const s = F.createGame({ seed: 'cast' });
  const cast = F.evaluateCast(s, { power: 0.68, timing: 0.72 });
  assert.equal(cast.perfect, true);
  assert.ok(cast.distance > 0 && cast.depth > 0);
});

test('full catch loop via bot catches fish', () => {
  const s = F.createGame({ seed: 'test' });
  const run = F.runBot(s, 400);
  assert.ok(run.catches >= 5, `catches=${run.catches}`);
  assert.ok(Object.keys(s.collection).length >= 3);
  assert.ok(s.catchHistory.length >= 5);
  assert.match(F.botReport(s, run), /bot:/);
});

test('deterministic simulation: same seed same checksum', () => {
  const run = () => {
    const s = F.createGame({ seed: 'same' });
    F.runBot(s, 250);
    return F.stateChecksum(s);
  };
  assert.equal(run(), run());
});

test('manual cast-wait-hook-fight flow', () => {
  const s = F.createGame({ seed: 'manual', coins: 500 });
  let caught = false;
  for (let attempt = 0; attempt < 30 && !caught; attempt++) {
    if (F.totalBait(s) === 0) F.buyItem(s, 'bait', 'sata-andagi', 10);
    const cast = F.castLine(s, { power: 0.68, timing: 0.72 });
    assert.equal(cast.ok, true);
    let guard = 0;
    while (s.phase === 'waiting' && guard++ < 100) F.waitTick(s);
    if (s.phase !== 'bite') continue;
    const hook = F.hookFish(s, 0);
    if (!hook.hooked) continue;
    guard = 0;
    while (s.phase === 'fight' && guard++ < 300) {
      const result = F.fightMove(s, F.fightAdvice(s.fight, F.tackleStats(s)));
      if (result.event === 'caught') caught = true;
    }
  }
  assert.equal(caught, true);
  assert.ok(s.bag.length >= 1);
  assert.match(F.describeFish(s.bag[0]), /cm/);
});

test('fight tension zones and advice', () => {
  assert.equal(F.tensionZone(5, 50), 'slack');
  assert.equal(F.tensionZone(48, 50), 'danger');
  assert.equal(F.fightAdvice({ tension: 49, direction: 0, stamina: 10, maxStamina: 100 },
    { lineStrength: 50 }), 'give');
});

test('species selection respects habitat and bait', () => {
  const s = F.createGame({ seed: 'habitat' });
  const candidates = F.candidateSpecies(s, { baitId: 'sata-andagi' });
  assert.ok(candidates.length > 0);
  for (const entry of candidates) {
    assert.ok(entry.species.habitats.includes('pond'));
  }
  const ev = F.expectedValueOfCast(s, { baitId: 'sata-andagi' });
  assert.ok(ev.biteChance > 0 && ev.top.length > 0);
});

test('fish generation size weight value', () => {
  const s = F.createGame({ seed: 'fish' });
  const rng = new F.Rng('fish');
  const species = F.SPECIES_BY_ID.get('cloud-koi');
  for (let i = 0; i < 30; i++) {
    const fish = F.generateFish(s, rng, { species, baitId: 'sata-andagi', serial: i });
    assert.ok(fish.cm >= species.minCm && fish.cm <= species.maxCm);
    assert.ok(fish.kg > 0 && fish.value >= 1);
    assert.ok(fish.fightProfile.power > 0);
  }
});

test('economy buy sell shop', () => {
  const s = F.createGame({ seed: 'shop', coins: 1000 });
  const stock = F.shopStock(s);
  assert.ok(stock.length > 20);
  const before = F.baitCount(s, 'sata-andagi');
  const bought = F.buyItem(s, 'bait', 'sata-andagi', 3);
  assert.equal(bought.ok, true);
  assert.equal(F.baitCount(s, 'sata-andagi'), before + 3);
  const rod = F.buyItem(s, 'rod', 'bamboo');
  assert.equal(rod.ok, true);
  assert.equal(F.buyItem(s, 'rod', 'bamboo').ok, false);
  assert.equal(F.equipRod(s, 'bamboo').ok, true);
  const fish = F.generateFish(s, new F.Rng('sell'),
    { species: F.SPECIES_BY_ID.get('mud-carp'), serial: 99 });
  s.bag.push(fish);
  const coins = s.coins;
  const sold = F.sellFish(s, fish.uid);
  assert.equal(sold.ok, true);
  assert.ok(s.coins > coins);
  assert.ok(F.netWorth(s) > 0);
  assert.ok(F.priceTrend(s, 'sata-andagi').days.length === 7);
});

test('tackle wear repair equip warnings', () => {
  const s = F.createGame({ seed: 'tackle', coins: 500 });
  F.wearRod(s, 20);
  assert.ok(F.tackleStats(s).condition < 1);
  assert.ok(F.repairCost(s) > 0);
  assert.equal(F.repairRod(s).ok, true);
  assert.equal(s.rodWear, 0);
  assert.match(F.describeTackle(s), /wędka/);
  s.baitInventory = {};
  assert.ok(F.tackleWarnings(s).length > 0);
});

test('collection encyclopedia stamps', () => {
  const s = F.createGame({ seed: 'collection' });
  F.runBot(s, 400);
  const progress = F.collectionProgress(s);
  assert.ok(progress.found >= 3 && progress.percent > 0);
  assert.equal(F.encyclopedia(s).length, F.SPECIES.length);
  assert.ok(F.stampAlbum(s).some((stamp) => stamp.owned));
  assert.ok(F.recordsBoard(s).longest.length > 0);
  assert.ok(F.missingHints(s).length > 0);
});

test('quests accept progress claim', () => {
  const s = F.createGame({ seed: 'quest' });
  assert.equal(F.acceptQuest(s, 'ten-fish').ok, true);
  F.runBot(s, 600);
  const log = F.questLog(s).find((q) => q.id === 'ten-fish');
  assert.ok(log.progress >= 5);
  assert.ok(F.nextQuestSuggestion(s));
});

test('npc talk gift trade directory', () => {
  const s = F.createGame({ seed: 'npc', minuteOfDay: 15 * 60, coins: 500 });
  F.travel(s, 'afternoon-lake');
  const here = F.npcsHere(s);
  assert.ok(here.some((n) => n.id === 'pani-popoldnie'));
  const talk = F.applyAction(s, { type: 'talk', npcId: 'pani-popoldnie' });
  assert.equal(talk.ok, true);
  assert.ok(talk.line.length > 0);
  assert.ok(F.friendship(s, 'pani-popoldnie').points > 0);
  const fish = F.generateFish(s, new F.Rng('gift'),
    { species: F.SPECIES_BY_ID.get('afternoon-tench'), serial: 7 });
  s.bag.push(fish);
  const gift = F.giftFishToNpc(s, 'pani-popoldnie', fish.uid);
  assert.equal(gift.ok, true);
  assert.ok(gift.points >= 18);
  assert.ok(F.npcDirectory(s).length === F.NPCS.length);
  const offer = F.tradeOffer(s, 'pani-popoldnie');
  assert.ok(offer.amount > 0);
});

test('travel sleep spot', () => {
  const s = F.createGame({ seed: 'travel', coins: 200 });
  const result = F.travel(s, 'jelonek-lake');
  assert.equal(result.ok, true);
  assert.equal(s.locationId, 'jelonek-lake');
  assert.equal(F.chooseSpot(s, 'lily-field').ok, true);
  assert.equal(s.spotId, 'lily-field');
  const day = s.day;
  F.sleep(s, 30);
  assert.ok(s.day > day);
});

test('replay matches and save load roundtrip', () => {
  const actions = [
    { type: 'accept-quest', questId: 'first-cloud' },
    { type: 'cast', power: 0.68, timing: 0.72 },
    ...Array.from({ length: 12 }, () => ({ type: 'wait' })),
    { type: 'hook', reactionTicks: 0 },
    ...Array.from({ length: 20 }, () => ({ type: 'fight', move: 'reel' })),
  ];
  const recording = F.recordSession({ seed: 'replay' }, actions);
  const replay = F.replaySession(recording);
  assert.equal(replay.ok, true, JSON.stringify(replay.mismatches));
  const s = F.createGame({ seed: 'save' });
  F.runBot(s, 120);
  const loaded = F.deserializeGame(F.serializeGame(s));
  assert.equal(F.stateChecksum(loaded), F.stateChecksum(s));
  assert.throws(() => F.deserializeGame('{"format":"nope"}'));
  const tampered = JSON.parse(F.serializeGame(s));
  tampered.state.coins += 999;
  assert.throws(() => F.deserializeGame(JSON.stringify(tampered)), /checksum/);
});

test('render ascii canvas hud pages', () => {
  const s = F.createGame({ seed: 'render' });
  F.castLine(s, { power: 0.68, timing: 0.72 });
  const ascii = F.renderAscii(s, 64, 18);
  assert.match(ascii, /Staw Chmurny/);
  assert.ok(ascii.split('\n').length > 15);
  const commands = F.renderCanvasCommands(s);
  assert.ok(commands.some((c) => c.op === 'cloud'));
  assert.ok(commands.some((c) => c.op === 'angler'));
  assert.match(F.renderHud(s), /monety/);
  assert.match(F.renderShop(s), /sklep/);
  assert.match(F.renderEncyclopedia(s), /cm/);
  assert.match(F.renderStamps(s), /pierwsza ryba/);
  assert.match(F.renderQuests(s), /pierwsza chmurka/);
  assert.match(F.renderNpcs(s), /Pani Popołudnie/);
});

test('ecology depletion recovery stocking', () => {
  const s = F.createGame({ seed: 'eco', coins: 1000 });
  const before = F.populationOf(s, 'cloud-pond', 'cloud-minnow');
  const fish = { speciesId: 'cloud-minnow', lakeId: 'cloud-pond', rarity: 1, kg: 0.1 };
  F.depleteOnCatch(s, fish);
  assert.ok(F.populationOf(s, 'cloud-pond', 'cloud-minnow') < before);
  F.recoverEcology(s, 5);
  assert.ok(F.lakeHealth(s, 'cloud-pond').health > 0);
  assert.equal(F.stockLake(s, 'cloud-pond').ok, true);
  assert.ok(F.ecologyReport(s).length === F.LAKES.length);
  assert.ok(F.bestLakeForSpecies(s, 'cloud-koi'));
});

test('tournament enter submit finish', () => {
  const s = F.createGame({ seed: 'cup', coins: 500 });
  F.runBot(s, 300);
  const tournament = F.createTournament(s, 'sata-cup');
  assert.equal(F.enterTournament(s, tournament).ok, true);
  if (s.bag.length === 0) {
    s.bag.push(F.generateFish(s, new F.Rng('cup'),
      { species: F.SPECIES_BY_ID.get('sata-guppy'), baitId: 'sata-andagi', serial: 1 }));
  }
  const submitted = F.submitBestTournamentFish(s, tournament);
  assert.equal(submitted.ok, true);
  const standings = F.tournamentStandings(tournament);
  assert.equal(standings[0].place, 1);
  const finished = F.finishTournament(s, tournament);
  assert.equal(finished.ok, true);
  assert.match(F.renderTournament(tournament), /turniej/);
});

test('journal analytics guide hints', () => {
  const s = F.createGame({ seed: 'journal' });
  F.runBot(s, 400);
  const analytics = F.catchAnalytics(s);
  assert.ok(analytics.total >= 5);
  assert.match(F.diaryText(s), /dziennik/);
  assert.ok(F.nextMilestones(s).length > 0);
  assert.ok(F.contextualHint(s).length > 0);
  const ranking = F.lakeRanking(s);
  assert.equal(ranking.length, F.LAKES.length);
  assert.ok(ranking[0].score >= ranking[ranking.length - 1].score);
  assert.match(F.renderGuide(s), /przewodnik/);
  assert.ok(F.speciesGuide('koi').length >= 1);
  assert.ok(F.upgradePath(s).baitAdvice.length === 3);
});

test('release fish and applyAction dispatch errors', () => {
  const s = F.createGame({ seed: 'release' });
  const fish = F.generateFish(s, new F.Rng('rel'),
    { species: F.SPECIES_BY_ID.get('cloud-minnow'), serial: 3 });
  s.bag.push(fish);
  assert.equal(F.applyAction(s, { type: 'release', uid: fish.uid }).ok, true);
  assert.equal(s.bag.length, 0);
  assert.throws(() => F.applyAction(s, { type: 'nope' }));
  assert.equal(F.castLine(s, { baitId: 'royal-sata' }).ok, false);
});
