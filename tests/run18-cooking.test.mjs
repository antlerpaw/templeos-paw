import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INGREDIENTS, RECIPES, CUSTOMER_ARCHETYPES, UPGRADES, FESTIVALS, QUESTS,
  createGame, applyAction, tickGame, gameSummary, score,
  buyIngredient, quotePurchase, menuPrice, menuReport, missingIngredients, shoppingList,
  startCookingJob, finishCookingJob, jobProgress, gradeForQuality, setStationTemp,
  spawnCustomer, greetCustomer, patienceRatio, serve,
  buyUpgrade, upgradeCost, questReport, claimQuest, startFestival, stampAlbumPage,
  simulateBot, compareBots, serializeGame, deserializeGame, encodeSaveBase64, decodeSaveBase64,
  serializeReplay, verifyReplay, replayGame, stateChecksum,
  renderScene, renderHud, renderMenu, renderStampAlbum, canvasCommands, drawCanvasCommands, progressBar, wrapLabel,
  recipeIngredientCost, flavourProfile, createRng, checksum,
  forecastDemand, optimizePrice, bottleneckReport, prepPlan, dailyReport, breakEvenAnalysis,
  applyAfternoonEvent, maybeTriggerEvent, deerFriendship, AFTERNOON_EVENTS,
} from '../src/cooking/index.mjs';

test('catalog is rich and sata andagi leads the menu', () => {
  assert.ok(INGREDIENTS.length >= 55);
  assert.ok(RECIPES.length >= 50);
  assert.ok(CUSTOMER_ARCHETYPES.some((a) => a.id === 'deer_guest'));
  assert.ok(UPGRADES.length >= 12 && FESTIVALS.length >= 8 && QUESTS.length >= 10);
  const sata = RECIPES.find((r) => r.id === 'sata_andagi');
  assert.equal(sata.station, 'fryer');
  assert.ok(sata.tags.includes('cloud'));
  for (const r of RECIPES) {
    assert.ok(recipeIngredientCost(r.id) > 0, r.id);
    assert.ok(r.basePrice > 0, r.id);
  }
  const flavour = flavourProfile('sata_andagi');
  assert.ok(flavour.sweetness > flavour.saltiness);
});

test('rng is deterministic', () => {
  const a = createRng(7);
  const b = createRng(7);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.equal(checksum({ b: 1, a: 2 }), checksum({ a: 2, b: 1 }));
});

test('cooking timing and temperature produce quality grades', () => {
  const state = createGame(11);
  const job = startCookingJob(state, 'sata_andagi');
  assert.equal(state.inventory.flour, 10);
  tickGame(state, 95);
  const progress = jobProgress(state.cooking.find((j) => j.id === job.id) ?? job);
  assert.ok(progress.doneness > 0.7, `doneness ${progress.doneness}`);
  const dish = finishCookingJob(state, job.id);
  assert.ok(dish.quality > 0.55, `quality ${dish.quality} grade ${dish.grade}`);
  assert.ok(['S', 'A', 'B', 'C'].includes(dish.grade));
  assert.equal(gradeForQuality(0.99).grade, 'S');
  assert.equal(gradeForQuality(0.01).grade, 'F');
});

test('wrong temperature ruins a dish', () => {
  const good = createGame(11);
  const goodJob = startCookingJob(good, 'sata_andagi');
  tickGame(good, 95);
  const goodDish = finishCookingJob(good, goodJob.id);

  const bad = createGame(11);
  const badJob = startCookingJob(bad, 'sata_andagi', { autoTemp: false });
  setStationTemp(bad, 'fryer', 220);
  tickGame(bad, 220);
  const badDish = finishCookingJob(bad, badJob.id);
  assert.ok(badDish.quality < goodDish.quality, `${badDish.quality} < ${goodDish.quality}`);
});

test('missing ingredients and busy stations throw', () => {
  const state = createGame(3);
  delete state.inventory.flour;
  assert.throws(() => startCookingJob(state, 'sata_andagi'), /brakuje/);
  assert.deepEqual(Object.keys(missingIngredients(state, 'sata_andagi')), ['flour']);
});

test('economy: buy, bulk discount, menu prices, shopping list', () => {
  const state = createGame(5);
  const before = state.coins;
  const quote = quotePurchase(state, 'flour', 10);
  assert.ok(quote.discount < 1);
  buyIngredient(state, 'flour', 10);
  assert.equal(state.coins, before - quote.total);
  assert.equal(state.inventory.flour, 22);
  assert.throws(() => buyIngredient(state, 'vanilla', 9999), /monet/);
  const list = shoppingList(state, { sata_matcha: 2 });
  assert.ok(list.total > 0);
  assert.ok(menuPrice(state, 'sata_andagi') > 0);
  const report = menuReport(state);
  assert.ok(report.length >= 5);
  assert.ok(report[0].margin >= report[report.length - 1].margin);
});

test('customers order, wait, get greeted and served with stamps', () => {
  const state = createGame(21);
  const rngState = state.rngState;
  assert.ok(rngState !== undefined);
  const customer = applyAction(state, { type: 'spawn', archetypeId: 'deer_guest', recipeId: 'sata_andagi' });
  assert.equal(customer.name, 'jelonek-gość');
  greetCustomer(state, customer.id);
  assert.ok(patienceRatio(customer) <= 1);
  const job = applyAction(state, { type: 'cook_for', customerId: customer.id });
  tickGame(state, 95);
  const dish = finishCookingJob(state, job.id);
  const coinsBefore = state.coins;
  const result = serve(state, customer.id, dish.id);
  assert.equal(result.evaluation.correct, true);
  assert.ok(result.payment.total > 0);
  assert.ok(state.coins > coinsBefore);
  assert.equal(state.stats.served, 1);
  assert.equal(state.customers.find((c) => c.id === customer.id), undefined);
});

test('impatient customers leave and hurt reputation', () => {
  const state = createGame(9);
  const customer = applyAction(state, { type: 'spawn', archetypeId: 'bus_driver', recipeId: 'sata_andagi' });
  customer.patience = 3;
  const repBefore = state.reputation;
  tickGame(state, 10);
  assert.equal(state.customers.find((c) => c.id === customer.id), undefined);
  assert.ok(state.reputation < repBefore);
});

test('upgrades, festivals and quests progress', () => {
  const state = createGame(13, { coins: 2000 });
  const cost = upgradeCost(state, 'extra_seat');
  assert.ok(cost > 0);
  buyUpgrade(state, 'extra_seat');
  assert.ok(state.seats > 6);
  const festival = startFestival(state, 'sata_day');
  assert.equal(festival.name, 'dzień sata andagi');
  const boosted = menuPrice(state, 'sata_andagi');
  state.festival = null;
  assert.ok(boosted > menuPrice(state, 'sata_andagi'));
  const quest = questReport(state).find((q) => q.id === 'first_sata');
  assert.equal(quest.done, false);
  state.stats.servedByRecipe.sata_andagi = 1;
  const claimed = claimQuest(state, 'first_sata');
  assert.ok(claimed.rewardCoins > 0);
  assert.ok(stampAlbumPage(state).total >= 1);
  assert.throws(() => claimQuest(state, 'first_sata'), /już/);
});

test('day advances with costs, weather and spoilage bookkeeping', () => {
  const state = createGame(17);
  tickGame(state, 601);
  assert.equal(state.day, 2);
  assert.ok(state.ledger.some((e) => e.kind === 'daily_costs'));
  assert.ok(gameSummary(state).clock.startsWith('09:'));
});

test('bot runs a profitable multi-day kitchen', () => {
  const result = simulateBot(42, 3, 'gentle');
  assert.ok(result.summary.served > 10, `served ${result.summary.served}`);
  assert.ok(result.summary.earned > 200, `earned ${result.summary.earned}`);
  assert.equal(result.summary.gameOver, false);
  assert.ok(result.score > 0);
  assert.equal(result.daily.length, 3);
  const compared = compareBots(42, 1);
  assert.equal(compared.length, 4);
  assert.ok(compared[0].score >= compared[3].score);
});

test('save roundtrip with checksum and tamper detection', () => {
  const state = createGame(23);
  tickGame(state, 120);
  const text = serializeGame(state);
  const loaded = deserializeGame(text);
  assert.equal(stateChecksum(loaded), stateChecksum(state));
  const encoded = encodeSaveBase64(state);
  assert.equal(decodeSaveBase64(encoded).tick, state.tick);
  const tampered = JSON.parse(text);
  tampered.state.coins += 9999;
  assert.throws(() => deserializeGame(JSON.stringify(tampered)), /checksuma/);
});

test('replay reproduces the exact final state', () => {
  const state = createGame(31);
  applyAction(state, { type: 'buy', ingredientId: 'matcha', qty: 3 });
  const customer = applyAction(state, { type: 'spawn', archetypeId: 'deer_guest', recipeId: 'sata_andagi' });
  applyAction(state, { type: 'greet', customerId: customer.id });
  const job = applyAction(state, { type: 'cook_for', customerId: customer.id });
  applyAction(state, { type: 'tick', dt: 95 });
  const dish = applyAction(state, { type: 'finish', jobId: job.id });
  applyAction(state, { type: 'serve', customerId: customer.id, dishId: dish.id });
  applyAction(state, { type: 'tick', dt: 200 });
  const replayText = serializeReplay(state);
  const verification = verifyReplay(replayText);
  assert.equal(verification.ok, true, JSON.stringify(verification.errors));
  const replayed = replayGame(replayText);
  assert.equal(replayed.summary.coins, gameSummary(state).coins);
  assert.equal(replayed.matches, true);
});

test('render ASCII and canvas commands', () => {
  const state = createGame(37);
  applyAction(state, { type: 'spawn', archetypeId: 'deer_guest', recipeId: 'sata_andagi' });
  startCookingJob(state, 'sata_andagi');
  const scene = renderScene(state);
  assert.ok(scene.includes('kuchnia chmurkowa'));
  assert.ok(scene.includes('jelonek'));
  assert.ok(renderHud(state).includes('pieczątki'));
  assert.ok(renderMenu(state).includes('monet'));
  assert.ok(renderStampAlbum(state).includes('pieczątek'));
  assert.equal(progressBar(0.5, 10).length, 10);
  const commands = canvasCommands(state);
  assert.ok(commands.length > 30);
  assert.ok(commands.some((c) => c.op === 'cloud'));
  assert.ok(commands.some((c) => c.op === 'text' && c.text.includes('jelonek')));
  const calls = [];
  const ctx = {
    set fillStyle(v) { calls.push(['fillStyle', v]); },
    set strokeStyle(v) { calls.push(['strokeStyle', v]); },
    set lineWidth(v) { calls.push(['lineWidth', v]); },
    set font(v) { calls.push(['font', v]); },
    set textAlign(v) { calls.push(['textAlign', v]); },
    fillRect: (...a) => calls.push(['fillRect', ...a]),
    beginPath: () => calls.push(['beginPath']),
    arc: (...a) => calls.push(['arc', ...a]),
    fill: () => calls.push(['fill']),
    stroke: () => calls.push(['stroke']),
    fillText: (...a) => calls.push(['fillText', ...a]),
    rect: (...a) => calls.push(['rect', ...a]),
  };
  const drawn = drawCanvasCommands(ctx, commands);
  assert.equal(drawn, commands.length);
  assert.ok(calls.length > commands.length);
});

test('determinism: same seed same afternoon', () => {
  const a = simulateBot(99, 2, 'deer_friend');
  const b = simulateBot(99, 2, 'deer_friend');
  assert.equal(stateChecksum(a.state), stateChecksum(b.state));
  assert.equal(score(a.state), score(b.state));
});

test('analytics: forecast, price optimization, prep plan', () => {
  const state = createGame(41, { level: 6, coins: 800 });
  const forecast = forecastDemand(state);
  assert.ok(forecast.length >= 20);
  assert.ok(forecast[0].expectedOrders >= forecast[forecast.length - 1].expectedOrders);
  const optimized = optimizePrice(state, 'sata_andagi');
  assert.ok(optimized.price > 0 && optimized.expectedProfit >= optimized.currentProfit - 0.01);
  const bottleneck = bottleneckReport(state);
  assert.ok(bottleneck.loads.length === 6);
  assert.ok(Array.isArray(bottleneck.advice));
  const plan = prepPlan(state, 300);
  assert.ok(plan.estimatedSpend <= 300);
  assert.ok(breakEvenAnalysis(state).dishesNeededPerDay > 0);
  assert.ok(dailyReport(state).forecastTop.length === 5);
});

test('afternoon events: deer, gifts, stamps, friendship', () => {
  const state = createGame(43);
  const rng = createRng(43);
  assert.ok(AFTERNOON_EVENTS.length >= 10);
  const deer = applyAfternoonEvent(state, 'deer_visit', rng);
  assert.ok(deer.effects.customerId);
  assert.ok(state.customers.some((c) => c.archetypeId === 'deer_guest'));
  const flourBefore = state.inventory.flour ?? 0;
  applyAfternoonEvent(state, 'grandma_gift', rng);
  assert.ok((state.inventory.flour ?? 0) > flourBefore);
  const stampsBefore = state.stamps.total;
  applyAfternoonEvent(state, 'stamp_rally_moment', rng);
  assert.ok(state.stamps.total > stampsBefore);
  assert.equal(maybeTriggerEvent(state, rng, 0), null);
  assert.ok(deerFriendship(state).title.includes('jelonek'));
});

test('autosave restores progress and rejects corrupt saves', async () => {
  const { saveSession, loadSession, SAVE_KEY } = await import('../src/cooking/session.mjs');
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  const state = createGame(42);
  state.day = 3; state.coins = 247; state.level = 2; state.inventory.flour = 7;
  saveSession(storage, state);
  const loaded = loadSession(storage);
  assert.equal(loaded.loaded, true);
  assert.equal(loaded.state.day, 3);
  assert.equal(loaded.state.coins, 247);
  assert.equal(loaded.state.level, 2);
  assert.equal(loaded.state.inventory.flour, 7);
  data.set(SAVE_KEY, '{broken');
  const corrupt = loadSession(storage);
  assert.equal(corrupt.corrupt, true);
  assert.equal(corrupt.state.day, 1);
  assert.equal(data.has(SAVE_KEY), false);
  const malformed = createGame(42); malformed.priceAdjustments = null;
  saveSession(storage, malformed);
  assert.equal(loadSession(storage).corrupt, true);
});

test('paused session blocks game actions', async () => {
  const { sessionAction } = await import('../src/cooking/session.mjs');
  const state = createGame(42);
  const before = JSON.stringify(state);
  for (const action of [
    { type: 'greet', customerId: 'x' }, { type: 'cook', recipeId: 'x' },
    { type: 'serve', customerId: 'x', dishId: 'x' }, { type: 'claim_quest', questId: 'x' },
    { type: 'buy', ingredientId: 'flour', qty: 5 }, { type: 'tick', dt: 1 },
  ]) assert.equal(sessionAction(state, true, action), null);
  assert.equal(JSON.stringify(state), before);
  sessionAction(state, false, { type: 'tick', dt: 1 });
  assert.equal(state.tick, 1);
});

test('end of day announces unsold dishes before clearing the shelf', () => {
  const state = createGame(42);
  state.tickInDay = 599;
  state.dishes.push({ id: 'test', recipeId: 'sata_andagi', freshness: 1, freshnessDecay: 0.001, age: 0, servingTemp: 90 });
  const events = applyAction(state, { type: 'tick', dt: 1 });
  assert.equal(state.dishes.length, 0);
  assert.match(events.find((event) => event.type === 'day_dishes_discarded').message, /koniec dnia.*dania.*znikają/);
  assert.ok(state.log.some((entry) => entry.type === 'day_dishes_discarded'));
});

test('order labels wrap so long dish names do not overlap neighbours', () => {
  assert.deepEqual(wrapLabel('sata andagi'), ['sata andagi']);
  const wrapped = wrapLabel('kulki ośmiornicowe bez ośmiornicy');
  assert.equal(wrapped.join(' '), 'kulki ośmiornicowe bez ośmiornicy');
  assert.equal(wrapped.length, 2);
  for (const line of wrapped) assert.ok(line.length <= 18, line);
  for (const r of RECIPES) {
    for (const line of wrapLabel(r.name)) assert.ok(line.length <= 18, `${r.id}: ${line}`);
  }
  const state = createGame(37);
  applyAction(state, { type: 'spawn', archetypeId: 'deer_guest', recipeId: 'takoyaki_like' });
  const texts = canvasCommands(state).filter((c) => c.op === 'text').map((c) => c.text);
  assert.ok(!texts.includes('kulki ośmiornicowe bez ośmiornicy'));
  for (const line of wrapped) assert.ok(texts.includes(line), line);
  // Etykiety gotujących się i gotowych dań też się zawijają, a szeroka
  // twarz kota mieści się w kółku gościa dzięki mniejszej czcionce.
  state.dishes.push({ id: 'd1', recipeId: 'takoyaki_like', name: 'kulki ośmiornicowe bez ośmiornicy', grade: 'S', freshness: 1 });
  state.customers[0].face = '(=^･ω･^=)';
  const cmds = canvasCommands(state).filter((c) => c.op === 'text');
  assert.ok(!cmds.some((c) => c.text.includes('bez ośmiornicy (S)') && c.text.length > 18));
  assert.ok(cmds.some((c) => c.text === 'bez ośmiornicy (S)'));
  assert.equal(cmds.find((c) => c.text === '(=^･ω･^=)').size, 13);
});

test('save round-trips after an ingredient is used up and deleted from inventory', () => {
  const state = createGame(42);
  // Economy deletes inventory keys at zero; the save validator must not
  // then reject the game's own autosave as corrupt on reload.
  delete state.inventory.milk;
  delete state.inventory.soda;
  const loaded = deserializeGame(serializeGame(state));
  assert.equal(loaded.inventory.milk, undefined);
  assert.equal(loaded.day, state.day);
  // A numeric map with a non-numeric entry is still rejected.
  const tampered = createGame(42);
  tampered.inventory.milk = 'dużo';
  assert.throws(() => deserializeGame(serializeGame(tampered)), /nieprawidłowa liczba/);
});
