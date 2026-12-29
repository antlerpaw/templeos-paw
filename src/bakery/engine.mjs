// engine.mjs - glowny silnik piekarni: stan, akcje, tick, replay hash-chain, save z checksum.
// Wszystkie mutacje ida przez publiczne metody i trafiaja do replay logu,
// dzieki czemu cala rozgrywke da sie odtworzyc z seeda + listy akcji.
import { ARCHETYPE_BY_ID, INGREDIENT_BY_ID, RECIPE_BY_ID, WEATHERS } from "./catalog.mjs";
import {
  arrivalChancePerMinute,
  bestItemForOrder,
  createCustomer,
  itemAcceptable,
  patienceRatio,
  reputationForLeaving,
  serveOne,
  sortQueueForServing,
} from "./customers.mjs";
import {
  addStock,
  autoRestock,
  buyIngredients,
  buyUpgrade,
  canAffordRecipe,
  closeDayLedger,
  consumeIngredients,
  createInventory,
  createLedger,
  dailyRent,
  expireStock,
  netWorth,
  recordLedger,
  setPriceFactor,
  stockSummary,
  upgradeEffect,
} from "./economy.mjs";
import { botNextAction, botPlan, createNpcMemory, deerVisitChance, onNpcServed, talkToNpc } from "./npc.mjs";
import {
  ageItems,
  createOven,
  finishBatch,
  freeSlots,
  ovenStatus,
  ovenTick,
  setOvenTemp,
  startBatch,
  suggestedPrice,
} from "./oven.mjs";
import {
  adjustReputation,
  claimQuest,
  createQuestState,
  createStampAlbum,
  festivalForDay,
  gainXp,
  levelProgress,
  onBakeFinished,
  onCoinsEarned,
  onCombo,
  onServe,
  reputationLabel,
  visibleQuests,
} from "./quests.mjs";
import { checksumOf, clamp, deepClone, hashHex, makeRng, round2, stableStringify } from "./util.mjs";

export const SAVE_VERSION = 1;
export const OPEN_MINUTE = 7 * 60;
export const CLOSE_MINUTE = 21 * 60;
export const ACTION_TYPES = [
  "buy",
  "bake",
  "finish",
  "serve",
  "tick",
  "buy-upgrade",
  "claim-quest",
  "set-price",
  "set-temp",
  "talk",
  "discard",
  "spawn",
  "end-day",
  "restock",
];

const STARTER_STOCK = {
  flour: 24,
  sugar: 12,
  egg: 12,
  milk: 8,
  butter: 6,
  yeast: 6,
  "baking-powder": 4,
  matcha: 3,
  strawberry: 4,
  honey: 3,
  cinnamon: 3,
  "cloud-cream": 2,
  sakura: 2,
  mochi: 2,
  azuki: 3,
  chocolate: 3,
};

export class Bakery {
  constructor(options = {}) {
    this.initOptions = {
      name: options.name ?? "piekarnia chmurka",
      seed: options.seed ?? 20261227,
      coins: options.coins ?? 140,
      reputation: options.reputation ?? 55,
      ovenSlots: options.ovenSlots ?? 2,
      counterSlots: options.counterSlots ?? 14,
      starterStock: options.starterStock ?? true,
    };
    this.rng = makeRng(this.initOptions.seed);
    this.state = this.freshState();
    if (this.initOptions.starterStock) {
      for (const [id, qty] of Object.entries(STARTER_STOCK)) {
        addStock(this.state.inventory, id, qty, this.state.day);
      }
    }
    this.state.weather = this.pickWeather();
    this.state.festival = festivalForDay(this.state.day);
    this.pushEvent("open", `${this.state.name} otwarta (˶ᵔᵕᵔ˶)♡`);
  }

  freshState() {
    return {
      version: SAVE_VERSION,
      name: this.initOptions.name,
      seed: this.initOptions.seed,
      tick: 0,
      day: 1,
      minute: 8 * 60,
      coins: this.initOptions.coins,
      reputation: this.initOptions.reputation,
      xp: 0,
      level: 1,
      inventory: createInventory(),
      oven: createOven({ slots: this.initOptions.ovenSlots, temp: 170, targetTemp: 170 }),
      counter: [],
      counterSlots: this.initOptions.counterSlots,
      customers: [],
      nextCustomerId: 1,
      upgrades: {},
      priceFactors: {},
      ledger: createLedger(),
      quests: createQuestState(),
      stamps: createStampAlbum(),
      npcMemory: createNpcMemory(),
      weather: WEATHERS[1],
      festival: null,
      combo: 0,
      bestCombo: 0,
      comboTimer: 0,
      stats: freshStats(),
      dayStats: freshDayStats(),
      events: [],
      replay: [],
      lastHash: "genesis",
    };
  }

  pickWeather() {
    return this.rng.weightedPick([
      { value: WEATHERS[0], weight: 3 },
      { value: WEATHERS[1], weight: 4 },
      { value: WEATHERS[2], weight: 2 },
      { value: WEATHERS[3], weight: 1.5 },
      { value: WEATHERS[4], weight: 1 },
    ]);
  }

  pushEvent(kind, text) {
    this.state.events.push({ tick: this.state.tick, day: this.state.day, kind, text });
    if (this.state.events.length > 90) {
      this.state.events.splice(0, this.state.events.length - 90);
    }
  }

  // --- replay hash-chain ---
  record(type, payload) {
    const seq = this.state.replay.length + 1;
    const prevHash = this.state.lastHash;
    const body = { seq, tick: this.state.tick, day: this.state.day, type, payload, prevHash };
    const hash = hashHex(stableStringify(body));
    const entry = { ...body, hash };
    this.state.replay.push(entry);
    this.state.lastHash = hash;
    return entry;
  }

  verifyReplay() {
    return verifyReplayChain(this.state.replay);
  }

  stateHash() {
    const core = { ...this.state, replay: undefined, events: undefined };
    return checksumOf({ core, rngState: this.rng.snapshot() });
  }

  // --- odczyty ---
  snapshot() {
    const s = this.state;
    return {
      name: s.name,
      day: s.day,
      minute: s.minute,
      tick: s.tick,
      coins: s.coins,
      reputation: s.reputation,
      reputationLabel: reputationLabel(s.reputation),
      level: s.level,
      xp: s.xp,
      levelProgress: levelProgress(s),
      weather: s.weather,
      festival: s.festival,
      combo: s.combo,
      bestCombo: s.bestCombo,
      counter: deepClone(s.counter),
      counterSlots: this.counterCapacity(),
      customers: deepClone(s.customers),
      oven: ovenStatus(s.oven),
      stock: stockSummary(s.inventory),
      stamps: deepClone(s.stamps),
      quests: visibleQuests(s),
      stats: deepClone(s.stats),
      dayStats: deepClone(s.dayStats),
      netWorth: netWorth(s),
      replayLength: s.replay.length,
      lastHash: s.lastHash,
    };
  }

  counterCapacity() {
    return this.state.counterSlots + upgradeEffect(this.state, "counterSlots");
  }

  isOpen() {
    return this.state.minute >= OPEN_MINUTE && this.state.minute < CLOSE_MINUTE;
  }

  customerById(customerId) {
    return this.state.customers.find((c) => c.id === customerId) || null;
  }

  // --- akcje gracza (kazda udana trafia do replay) ---
  buy(ingredientId, qty = 1) {
    const result = buyIngredients(this.state, ingredientId, qty);
    if (!result.ok) return result;
    this.record("buy", { ingredientId, qty: result.qty });
    this.pushEvent("buy", `kupiono ${INGREDIENT_BY_ID[ingredientId].name} ×${result.qty} za ${result.total} 🪙`);
    return result;
  }

  restock(plan) {
    const cleanPlan = (plan ?? []).map((p) => ({ recipeId: p.recipeId, qty: Math.max(1, Math.floor(p.qty ?? 1)) }));
    if (!cleanPlan.length) return { ok: false, reason: "pusty-plan" };
    const result = autoRestock(this.state, cleanPlan);
    if (!result.bought.length) return { ok: false, reason: "nic-nie-kupiono", ...result };
    this.record("restock", { plan: cleanPlan });
    return result;
  }

  setTemp(temp) {
    const applied = setOvenTemp(this.state.oven, temp);
    this.record("set-temp", { temp: applied });
    return { ok: true, temp: applied };
  }

  bake(recipeId, qty = 1, options = {}) {
    const recipe = RECIPE_BY_ID[recipeId];
    if (!recipe) return { ok: false, reason: "nieznany-przepis" };
    if (recipe.level > this.state.level) {
      return { ok: false, reason: "za-niski-poziom", needLevel: recipe.level, level: this.state.level };
    }
    const count = Math.max(1, Math.min(8, Math.floor(qty)));
    if (freeSlots(this.state.oven) <= 0) return { ok: false, reason: "piec-pelny" };
    const afford = canAffordRecipe(this.state.inventory, recipe, count);
    if (!afford.ok) return { ok: false, reason: "brak-skladnikow", missing: afford.missing };
    const temp = options.temp ?? recipe.temp;
    this.record("bake", { recipeId, qty: count, temp });
    consumeIngredients(this.state.inventory, recipe, count);
    const started = startBatch(this.state.oven, recipeId, count, {
      temp,
      tick: this.state.tick,
      qualityBonus: upgradeEffect(this.state, "qualityBonus"),
    });
    if (!started.ok) return started;
    this.pushEvent("bake", `${recipe.emoji} ${recipe.name} x${count} w piecu (${temp}C)`);
    return { ok: true, batch: deepClone(started.batch), recipe };
  }

  priceOptions(recipeId) {
    return {
      festivalTag: this.state.festival?.tag,
      festivalBonus: this.state.festival?.priceBonus ?? 0,
      priceFactor: this.state.priceFactors[recipeId] ?? 1,
    };
  }

  unitPrice(recipeId, grade) {
    return suggestedPrice(RECIPE_BY_ID[recipeId], grade, this.priceOptions(recipeId));
  }

  finish(batchId) {
    const batch = this.state.oven.batches.find((b) => b.id === batchId);
    if (!batch) return { ok: false, reason: "brak-partii" };
    if (this.state.counter.length + batch.qty > this.counterCapacity()) {
      return { ok: false, reason: "witryna-pelna", capacity: this.counterCapacity() };
    }
    this.record("finish", { batchId });
    const result = finishBatch(this.state.oven, batchId, {
      tick: this.state.tick,
      tempToleranceBonus: upgradeEffect(this.state, "tempTolerance"),
      sataBonus: upgradeEffect(this.state, "sataBonus"),
      ...this.priceOptions(batch.recipeId),
    });
    if (!result.ok) return result;
    for (const item of result.items) this.state.counter.push(item);
    this.state.stats.baked += result.items.length;
    this.state.dayStats.baked += result.items.length;
    if (result.quality.grade === "S") this.state.stats.gradeS += result.items.length;
    if (result.quality.grade === "F") this.state.stats.burnt += result.items.length;
    const questEvents = onBakeFinished(this.state, result.items);
    for (const event of questEvents) this.pushEvent(event.type, `quest: ${event.name} ${event.emoji}`);
    const xp = gainXp(this.state, 3 * result.items.length + (result.quality.grade === "S" ? 10 : 0), {
      xpBonus: upgradeEffect(this.state, "xpBonus"),
    });
    this.pushEvent(
      "finish",
      `${result.items[0]?.emoji ?? "🍞"} gotowe: ocena ${result.quality.grade} (${result.quality.score})`,
    );
    return { ...result, xp, questEvents };
  }

  finishReady() {
    const ready = this.state.oven.batches.filter((b) => b.doneness >= 0.92 && b.doneness <= 1.15);
    const results = [];
    for (const batch of ready) results.push(this.finish(batch.id));
    return results;
  }

  serve(customerId, options = {}) {
    const customer = this.customerById(customerId);
    if (!customer) return { ok: false, reason: "brak-goscia" };
    let item = null;
    if (options.itemUid) item = this.state.counter.find((i) => i.uid === options.itemUid) || null;
    else item = bestItemForOrder(customer, this.state.counter);
    if (!item) return { ok: false, reason: "brak-wypieku", wanted: customer.order.recipeId };
    // Proba na kopii, zeby nieudana obsluga nie psula stanu ani replay.
    const probeCustomer = deepClone(customer);
    const probe = serveOne(probeCustomer, item, this.rng.fork("probe"), {
      allowBelowGrade: options.allowBelowGrade,
      combo: this.state.combo,
      happyBonus: upgradeEffect(this.state, "happyBonus"),
      festivalTag: this.state.festival?.tag,
      stampBonus: upgradeEffect(this.state, "stampBonus") * 0.1,
    });
    if (!probe.ok) return probe;
    this.record("serve", {
      customerId,
      itemUid: item.uid,
      allowBelowGrade: Boolean(options.allowBelowGrade),
    });
    const result = serveOne(customer, item, this.rng, {
      allowBelowGrade: options.allowBelowGrade,
      combo: this.state.combo,
      happyBonus: upgradeEffect(this.state, "happyBonus"),
      festivalTag: this.state.festival?.tag,
      stampBonus: upgradeEffect(this.state, "stampBonus") * 0.1,
    });
    this.state.counter = this.state.counter.filter((i) => i.uid !== item.uid);
    this.state.coins = round2(this.state.coins + result.total);
    this.state.dayStats.earned = round2(this.state.dayStats.earned + result.total);
    this.state.stats.earned = round2(this.state.stats.earned + result.total);
    recordLedger(this.state, "serve", result.total, `${customer.order.recipeId} ${result.satisfaction.grade}`);
    adjustReputation(this.state, result.reputationDelta);
    const xp = gainXp(this.state, result.xp, { xpBonus: upgradeEffect(this.state, "xpBonus") });
    const questEvents = [
      ...onServe(this.state, result),
      ...onCoinsEarned(this.state, result.total),
    ];
    let npcResult = null;
    if (result.complete && this.state.npcMemory[customer.archetypeId]) {
      npcResult = onNpcServed(this.state, customer.archetypeId, item.recipeId, result.satisfaction.total);
      if (npcResult?.gift?.kind === "coins") {
        this.state.coins = round2(this.state.coins + npcResult.gift.amount);
        recordLedger(this.state, "gift", npcResult.gift.amount, customer.archetypeId);
      }
    }
    if (result.complete) {
      this.state.customers = this.state.customers.filter((c) => c.id !== customer.id);
      this.state.stats.served += 1;
      this.state.dayStats.served += 1;
      this.state.combo += 1;
      this.state.comboTimer = 12;
      this.state.bestCombo = Math.max(this.state.bestCombo, this.state.combo);
      questEvents.push(...onCombo(this.state, this.state.combo));
      if (customer.archetypeId === "deer") this.state.stats.deerVisits += 1;
    }
    if (result.stamp) this.state.stats.stamps += 1;
    for (const event of questEvents) {
      if (event.type === "quest-complete") this.pushEvent(event.type, `quest: ${event.name} ${event.emoji}`);
      if (event.type === "stamp") this.pushEvent("stamp", `pieczątka ${event.stamp.emoji} ${event.stamp.name}`);
    }
    this.pushEvent(
      "serve",
      `${customer.emoji} ${customer.name}: ${result.satisfaction.label} +${result.total} 🪙`,
    );
    return { ...result, xp, questEvents, npcResult, coins: this.state.coins };
  }

  serveBest() {
    const sorted = sortQueueForServing(this.state.customers);
    for (const customer of sorted) {
      const item = bestItemForOrder(customer, this.state.counter);
      if (itemAcceptable(customer, item)) return this.serve(customer.id, { itemUid: item.uid });
    }
    return { ok: false, reason: "nikt-nie-czeka-na-to-co-mamy" };
  }

  serveAll() {
    const results = [];
    let guard = 0;
    while (guard < 40) {
      guard += 1;
      const result = this.serveBest();
      if (!result.ok) break;
      results.push(result);
    }
    return results;
  }

  discard(itemUid) {
    const item = this.state.counter.find((i) => i.uid === itemUid);
    if (!item) return { ok: false, reason: "brak-wypieku" };
    this.record("discard", { itemUid });
    this.state.counter = this.state.counter.filter((i) => i.uid !== itemUid);
    this.state.stats.wasted += 1;
    this.pushEvent("discard", `wyrzucono ${item.emoji} ${item.name}`);
    return { ok: true, item };
  }

  buyUpgrade(upgradeId) {
    const result = buyUpgrade(this.state, upgradeId);
    if (!result.ok) return result;
    this.record("buy-upgrade", { upgradeId });
    this.pushEvent("upgrade", `${result.upgrade.emoji} ${result.upgrade.name} poziom ${result.level}`);
    return result;
  }

  claimQuest(questId) {
    const result = claimQuest(this.state, questId);
    if (!result.ok) return result;
    this.record("claim-quest", { questId });
    this.pushEvent("quest-claim", `odebrano quest ${result.quest.name}: +${result.rewardCoins} 🪙`);
    return result;
  }

  claimAllQuests() {
    const results = [];
    for (const quest of visibleQuests(this.state)) {
      if (quest.done && !quest.claimed) results.push(this.claimQuest(quest.id));
    }
    return results;
  }

  setPrice(recipeId, factor) {
    const result = setPriceFactor(this.state, recipeId, factor);
    if (!result.ok) return result;
    this.record("set-price", { recipeId, factor: result.factor });
    return result;
  }

  talk(npcId) {
    const result = talkToNpc(this.state, npcId, this.rng);
    if (!result.ok) return result;
    this.record("talk", { npcId });
    return result;
  }

  spawnCustomer(archetypeId = undefined) {
    if (archetypeId && !ARCHETYPE_BY_ID[archetypeId]) {
      throw new Error(`nieznany archetyp ${archetypeId}`);
    }
    this.record("spawn", { archetypeId: archetypeId ?? null });
    const customer = this.makeCustomer(archetypeId);
    this.state.customers.push(customer);
    this.pushEvent("arrive", `${customer.emoji} ${customer.name} wchodzi do piekarni`);
    return customer;
  }

  makeCustomer(archetypeId = undefined) {
    const customer = createCustomer(this.rng, {
      id: `guest-${this.state.nextCustomerId}`,
      archetypeId,
      tick: this.state.tick,
      level: this.state.level,
      reputation: this.state.reputation,
      festivalTag: this.state.festival?.tag,
      weatherTag: this.state.weather?.favTag,
      weatherPatience: this.state.weather?.patience ?? 1,
      patienceBonus: upgradeEffect(this.state, "patience"),
      deerCorner: Boolean(this.state.upgrades["deer-corner"]),
      stockedRecipeIds: [...new Set(this.state.counter.map((i) => i.recipeId))],
    });
    this.state.nextCustomerId += 1;
    return customer;
  }

  // --- czas ---
  tick(minutes = 1) {
    const count = Math.max(1, Math.min(720, Math.floor(minutes)));
    this.record("tick", { minutes: count });
    const events = [];
    for (let i = 0; i < count; i++) events.push(...this.tickOneMinute());
    return { ok: true, tick: this.state.tick, minute: this.state.minute, events };
  }

  tickOneMinute() {
    const s = this.state;
    const events = [];
    s.tick += 1;
    s.minute += 1;
    const ovenEvents = ovenTick(s.oven, 1);
    for (const event of ovenEvents) {
      events.push(event);
      if (event.type === "batch-ready") this.pushEvent("ready", `partia #${event.batchId} idealna! wyjmuj (˶ᵔᵕᵔ˶)`);
      if (event.type === "batch-burnt") this.pushEvent("burnt", `partia #${event.batchId} sie pali! 💨`);
      if (event.type === "scorch-warning") this.pushEvent("warning", `partia #${event.batchId} rumieni sie za mocno`);
    }
    const aged = ageItems(s.counter, 1);
    s.counter = aged.kept;
    if (aged.spoiled.length) {
      s.stats.wasted += aged.spoiled.length;
      events.push({ type: "spoiled", count: aged.spoiled.length });
      this.pushEvent("spoiled", `${aged.spoiled.length} wypiekow wyschlo na witrynie`);
    }
    const queueResult = tickQueue(s.customers);
    s.customers = queueResult.staying;
    for (const left of queueResult.left) {
      adjustReputation(s, reputationForLeaving(left));
      s.stats.leftAngry += 1;
      s.dayStats.leftAngry += 1;
      s.combo = 0;
      events.push({ type: "customer-left", customerId: left.id, archetypeId: left.archetypeId });
      this.pushEvent("left", `${left.emoji} ${left.name} wyszla bez sata... 🌧️`);
    }
    if (s.comboTimer > 0) {
      s.comboTimer -= 1;
      if (s.comboTimer === 0) s.combo = 0;
    }
    const arrival = this.maybeArrive();
    if (arrival) events.push({ type: "customer-arrived", customerId: arrival.id, archetypeId: arrival.archetypeId });
    return events;
  }

  maybeArrive() {
    const s = this.state;
    if (!this.isOpen()) return null;
    const maxQueue = 7 + Math.floor(upgradeEffect(s, "footfall") * 4);
    if (s.customers.length >= maxQueue) return null;
    const chance = arrivalChancePerMinute({
      reputation: s.reputation,
      weatherFootfall: s.weather?.footfall ?? 1,
      festivalFootfall: s.festival?.footfallBonus ?? 0,
      footfallBonus: upgradeEffect(s, "footfall"),
      hour: Math.floor(s.minute / 60),
    });
    const deerBoost = deerVisitChance(s) * 0.02;
    if (!this.rng.chance(chance + deerBoost)) return null;
    const customer = this.makeCustomer();
    s.customers.push(customer);
    s.stats.arrived += 1;
    s.dayStats.arrived += 1;
    this.pushEvent("arrive", `${customer.emoji} ${customer.name} wchodzi (kolejka ${s.customers.length})`);
    return customer;
  }

  previewEndDay() {
    const s = this.state;
    return {
      day: s.day,
      rent: dailyRent(s.day, s.reputation),
      rating: dayRating(s.dayStats),
      served: s.dayStats.served,
      earned: s.dayStats.earned,
      leftAtClose: s.customers.length,
      batchesKept: s.oven.batches.length,
      counterKept: s.counter.length,
    };
  }

  endDay() {
    const preview = this.previewEndDay();
    this.record("end-day", {});
    const s = this.state;
    const { rent } = preview;
    s.coins = round2(s.coins - rent);
    recordLedger(s, "rent", -rent, `dzien ${s.day}`);
    const ledgerSummary = closeDayLedger(s);
    const expired = expireStock(s.inventory, s.day + 1);
    // No simulation time passes overnight. Resume active batches at the same heat.
    if (!s.oven.batches.length) s.oven.temp = s.oven.targetTemp = RECIPE_BY_ID["sata-andagi"].temp;
    s.customers = [];
    s.combo = 0;
    s.comboTimer = 0;
    const summary = {
      ...preview,
      ledger: ledgerSummary,
      expiredUnits: expired.units,
      expiredValue: expired.value,
      counterSpoiled: 0,
      counterBefore: preview.counterKept,
      abandonedBatches: 0,
    };
    s.day += 1;
    s.minute = 8 * 60;
    s.dayStats = freshDayStats();
    s.weather = this.pickWeather();
    s.festival = festivalForDay(s.day);
    if (s.festival) this.pushEvent("festival", `${s.festival.emoji} dzis ${s.festival.name}!`);
    this.pushEvent("new-day", `dzien ${s.day}: ${s.weather.emoji} ${s.weather.name}`);
    return { ok: true, summary, weather: s.weather, festival: s.festival };
  }

  // --- bot ---
  botPlan(options = {}) {
    return botPlan(this.state, options);
  }

  botStep() {
    const action = botNextAction(this.state);
    switch (action.type) {
      case "serve": {
        const result = this.serve(action.customerId);
        return { action, result };
      }
      case "finish-batch": {
        const result = this.finish(action.batchId);
        return { action, result };
      }
      case "buy": {
        const result = this.buy(action.ingredientId, action.qty);
        return { action, result };
      }
      case "bake": {
        const result = this.bake(action.recipeId, action.qty, { temp: action.temp });
        return { action, result };
      }
      default: {
        const result = this.tick(5);
        return { action, result };
      }
    }
  }

  botRun(steps = 40) {
    const log = [];
    for (let i = 0; i < steps; i++) {
      const step = this.botStep();
      log.push({ type: step.action.type, note: step.action.note, ok: step.result.ok !== false });
    }
    return log;
  }

  // --- zapis ---
  serialize() {
    const payload = {
      version: SAVE_VERSION,
      initOptions: this.initOptions,
      rngState: this.rng.snapshot(),
      state: deepClone(this.state),
    };
    const checksum = checksumOf(payload);
    return JSON.stringify({ ...payload, checksum });
  }

  static deserialize(json) {
    const parsed = parseSave(json);
    const bakery = Object.create(Bakery.prototype);
    bakery.initOptions = parsed.initOptions;
    bakery.rng = makeRng(parsed.initOptions.seed);
    bakery.rng.restore(parsed.rngState);
    bakery.state = parsed.state;
    return bakery;
  }

  applyAction(action) {
    switch (action.type) {
      case "buy": return this.buy(action.payload.ingredientId, action.payload.qty);
      case "bake": return this.bake(action.payload.recipeId, action.payload.qty, { temp: action.payload.temp });
      case "finish": return this.finish(action.payload.batchId);
      case "serve": return this.serve(action.payload.customerId, {
        itemUid: action.payload.itemUid,
        allowBelowGrade: action.payload.allowBelowGrade,
      });
      case "tick": return this.tick(action.payload.minutes);
      case "buy-upgrade": return this.buyUpgrade(action.payload.upgradeId);
      case "claim-quest": return this.claimQuest(action.payload.questId);
      case "set-price": return this.setPrice(action.payload.recipeId, action.payload.factor);
      case "set-temp": return this.setTemp(action.payload.temp);
      case "talk": return this.talk(action.payload.npcId);
      case "discard": return this.discard(action.payload.itemUid);
      case "spawn": return { ok: true, customer: this.spawnCustomer(action.payload.archetypeId ?? undefined) };
      case "end-day": return this.endDay();
      case "restock": return this.restock(action.payload.plan);
      default: return { ok: false, reason: `nieznana-akcja-${action.type}` };
    }
  }
}

function tickQueue(customers) {
  const staying = [];
  const left = [];
  for (const customer of customers) {
    customer.waited += 1;
    customer.patienceLeft -= 1;
    if (customer.patienceLeft <= 0) {
      customer.mood = "wyszla";
      left.push(customer);
    } else {
      if (patienceRatio(customer) < 0.3) customer.mood = "niecierpliwa";
      staying.push(customer);
    }
  }
  return { staying, left };
}

function freshStats() {
  return {
    baked: 0,
    served: 0,
    arrived: 0,
    leftAngry: 0,
    earned: 0,
    gradeS: 0,
    burnt: 0,
    wasted: 0,
    stamps: 0,
    deerVisits: 0,
  };
}

function freshDayStats() {
  return { baked: 0, served: 0, arrived: 0, leftAngry: 0, earned: 0 };
}

export function dayRating(dayStats) {
  const score = dayStats.served * 10 + dayStats.earned / 12 - dayStats.leftAngry * 14;
  if (score >= 160) return "S";
  if (score >= 110) return "A";
  if (score >= 70) return "B";
  if (score >= 35) return "C";
  if (score >= 12) return "D";
  return "F";
}

export function createBakery(options = {}) {
  return new Bakery(options);
}

export function parseSave(json) {
  let parsed = json;
  if (typeof json === "string") {
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error("save nie jest poprawnym JSON");
    }
  }
  if (!parsed || typeof parsed !== "object") throw new Error("save jest pusty");
  if (parsed.version !== SAVE_VERSION) {
    throw new Error(`nieobslugiwana wersja save: ${parsed.version}`);
  }
  const { checksum, ...payload } = parsed;
  const expected = checksumOf(payload);
  if (checksum !== expected) {
    throw new Error("checksum save sie nie zgadza - plik uszkodzony albo podmieniony");
  }
  validateStateShape(parsed.state);
  return parsed;
}

export function verifySave(json) {
  try {
    parseSave(json);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

function validateStateShape(state) {
  const required = ["name", "day", "minute", "coins", "inventory", "oven", "counter", "customers", "replay"];
  for (const field of required) {
    if (state[field] === undefined) throw new Error(`save brakuje pola ${field}`);
  }
  if (!Array.isArray(state.counter)) throw new Error("save: counter nie jest tablica");
  if (!Array.isArray(state.customers)) throw new Error("save: customers nie jest tablica");
  if (!Array.isArray(state.replay)) throw new Error("save: replay nie jest tablica");
}

export function verifyReplayChain(replay) {
  let prevHash = "genesis";
  for (let i = 0; i < replay.length; i++) {
    const entry = replay[i];
    if (entry.seq !== i + 1) return { ok: false, at: i, reason: "zla-kolejnosc" };
    if (entry.prevHash !== prevHash) return { ok: false, at: i, reason: "zerwany-lancuch" };
    const body = {
      seq: entry.seq,
      tick: entry.tick,
      day: entry.day,
      type: entry.type,
      payload: entry.payload,
      prevHash: entry.prevHash,
    };
    if (hashHex(stableStringify(body)) !== entry.hash) {
      return { ok: false, at: i, reason: "zly-hash" };
    }
    prevHash = entry.hash;
  }
  return { ok: true, length: replay.length, lastHash: prevHash };
}

export function replayBakery(initOptions, replay) {
  const chain = verifyReplayChain(replay);
  if (!chain.ok) return { ok: false, reason: "uszkodzony-replay", chain };
  const bakery = new Bakery(initOptions);
  for (const entry of replay) {
    const result = bakery.applyAction(entry);
    if (result && result.ok === false) {
      return { ok: false, reason: "akcja-nieudana-w-replay", atSeq: entry.seq, result };
    }
  }
  return {
    ok: true,
    bakery,
    stateHash: bakery.stateHash(),
    lastHash: bakery.state.lastHash,
    matchesChain: bakery.state.lastHash === chain.lastHash,
  };
}

export function simulateDay(seed = 1, options = {}) {
  // Headless dzien z botem: do testow balansu i demo w terminalu.
  const bakery = new Bakery({ seed, ...options });
  const steps = options.steps ?? 90;
  bakery.botRun(steps);
  const served = bakery.serveAll();
  const summary = bakery.snapshot();
  return { bakery, servedCount: served.length, summary };
}

export function clampCoins(value) {
  return round2(clamp(value, -99999, 999999));
}
