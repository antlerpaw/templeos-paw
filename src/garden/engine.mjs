// Game engine: state creation, player actions, day cycle, events,
// achievements and a hash-chained replay log.
import { HashChain, Rng, clamp, round2, stableStringify, checksumOf } from "./rng.mjs";
import { cropId, getItem, getPlant, seedId } from "./catalog.mjs";
import { advanceWeather, createWeather, dateLabel, forecast, moonPhase,
  seasonForDay, weatherEvents } from "./weather.mjs";
import { applyMulch, createGrid, fertilize, gridDayTick, plotAt, till,
  waterPlot, weedPlot, expandGrid } from "./soil.mjs";
import { harvest, plantDayTick, sow, transplant, uproot } from "./plants.mjs";
import { pestDayTick, pollinationLevel, scoutPlot, treatPlot } from "./pests.mjs";
import { addItem, buyFromShop, countItem, createInventory, createMarket,
  createWallet, expireContracts, fulfillContract, generateContract,
  generateShopStock, marketDayTick, priceFor, removeItem, sellAllCrops,
  sellToMarket } from "./economy.mjs";
import { awardStamp, completeQuest, createSocial, expireQuests, feedDeer,
  festivalOn, generateQuest, giftTo, questProgress, rollDeerVisit, talkTo,
  upcomingFestivals, enterContest } from "./npc.mjs";
import { activeBuff, cook, eatDish, expireBuffs } from "./recipes.mjs";

export const ACTION_COSTS = { till: 10, plant: 8, water: 5, fertilize: 6, weed: 6,
  harvest: 6, treat: 8, scout: 3, mulch: 5, uproot: 4, transplant: 10,
  buy: 2, sell: 2, "sell-all": 4, cook: 12, eat: 1, talk: 3, gift: 2,
  "complete-quest": 4, "feed-deer": 3, "enter-contest": 10, sleep: 0 };

export function createGame(opts = {}) {
  const seed = opts.seed ?? 20261227;
  const rng = new Rng(seed);
  const width = opts.width ?? 6;
  const height = opts.height ?? 5;
  const state = {
    version: 2, seed, day: opts.startDay ?? 0,
    rng, weather: createWeather(opts.startDay ?? 0, "sunny"),
    weatherHistory: [], grid: createGrid(width, height, seed),
    inventory: createInventory(opts.inventory || {
      "seed:sata-wheat": 6, "seed:carrot": 4, "seed:strawberry": 3,
      "seed:honey-flower": 3, compost: 3, "neem-spray": 1,
      flour: 4, sugar: 2, egg: 2, oil: 2, "deer-snack": 2,
    }),
    wallet: createWallet(opts.coins ?? 250),
    market: createMarket(0), shop: [], social: createSocial(),
    quests: [], contracts: [], buffs: [], knownRecipes: ["sata-andagi", "strawberry-jam"],
    beneficials: ["bee"], energy: 100, maxEnergy: 100,
    stats: { planted: 0, harvested: 0, watered: 0, earned: 0, cooked: 0,
      talked: 0, questsDone: 0, daysSlept: 0, deerVisits: 0, mutations: 0 },
    achievements: [], events: [], chain: new HashChain(`garden-${seed}`),
    actionLog: [], level: 1, xp: 0,
  };
  state.weather = advanceWeather(state.weather, state.day, rng);
  state.shop = generateShopStock(state.market, state.weather.season, rng, state.level);
  state.quests.push(generateQuest(state.day, state.weather.season, rng, state.social));
  state.contracts.push(generateContract(state.day, state.weather.season, rng, state.level));
  logEvent(state, { kind: "start", text: `nowy ogród ☁️ ${dateLabel(state.day)}` });
  return state;
}

export function logEvent(state, event) {
  const entry = { day: state.day, ...event };
  state.events.push(entry);
  if (state.events.length > 400) state.events.splice(0, state.events.length - 400);
  return entry;
}

function gainXp(state, amount) {
  state.xp += amount;
  const needed = state.level * 120;
  if (state.xp >= needed) {
    state.xp -= needed;
    state.level++;
    state.maxEnergy += 10;
    logEvent(state, { kind: "level-up", text: `poziom ${state.level}! więcej energii ☁️` });
    return true;
  }
  return false;
}

const ACHIEVEMENTS = [
  { id: "first-harvest", name: "pierwszy zbiór", test: (s) => s.stats.harvested >= 1 },
  { id: "andagi-chef", name: "mistrz sata andagi", test: (s) => s.stats.cooked >= 5 },
  { id: "rich", name: "bogaty ogród", test: (s) => s.wallet.coins >= 1500 },
  { id: "deer-friend", name: "przyjaciel jelonka", test: (s) => s.social.deer.trust >= 60 },
  { id: "stamp-collector", name: "kolekcjoner pieczątek", test: (s) => s.social.stamps.length >= 8 },
  { id: "social", name: "dusza towarzystwa", test: (s) => s.stats.talked >= 20 },
  { id: "mutation", name: "cudowna mutacja", test: (s) => s.stats.mutations >= 1 },
  { id: "quester", name: "pomocna dłoń", test: (s) => s.stats.questsDone >= 5 },
  { id: "full-garden", name: "pełny ogród", test: (s) => s.grid.plots.every((p) => p.plant) },
];

export function checkAchievements(state) {
  const fresh = [];
  for (const a of ACHIEVEMENTS) {
    if (state.achievements.includes(a.id)) continue;
    if (a.test(state)) {
      state.achievements.push(a.id);
      fresh.push(a);
      logEvent(state, { kind: "achievement", text: `🏆 ${a.name}` });
      gainXp(state, 30);
    }
  }
  return fresh;
}

function spendEnergy(state, action) {
  const cost = ACTION_COSTS[action.type] ?? 5;
  const speedBuff = activeBuff(state.buffs, "speed", state.day);
  const real = Math.max(0, Math.round(cost * (1 - speedBuff)));
  if (state.energy < real) return { ok: false, reason: "tired", need: real, energy: state.energy };
  state.energy -= real;
  return { ok: true, cost: real };
}

function needPlot(state, action) {
  const plot = plotAt(state.grid, action.x ?? -1, action.y ?? -1);
  return plot;
}

export function dispatch(state, action) {
  if (!action || !action.type) return { ok: false, reason: "bad-action" };
  if (action.type === "sleep") {
    const res = advanceDay(state);
    recordAction(state, action, res);
    return res;
  }
  const energy = spendEnergy(state, action);
  if (!energy.ok) return energy;
  let res;
  try {
    res = doAction(state, action);
  } catch (err) {
    state.energy += energy.cost;
    return { ok: false, reason: "error", message: String(err.message || err) };
  }
  if (!res.ok) state.energy += energy.cost;
  else {
    gainXp(state, 2);
    checkAchievements(state);
  }
  recordAction(state, action, res);
  return res;
}

function recordAction(state, action, res) {
  const entry = { day: state.day, action, ok: !!res.ok };
  state.actionLog.push(entry);
  state.chain.append(stableStringify(entry));
}

function doAction(state, action) {
  const rng = state.rng;
  switch (action.type) {
    case "till": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      return till(plot);
    }
    case "plant": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      const def = getPlant(action.plantId);
      const sid = seedId(def.id);
      if (countItem(state.inventory, sid) < 1) {
        if (!action.buySeed) return { ok: false, reason: "no-seeds", need: sid };
        const price = priceFor(state.market, sid, state.weather.season);
        if (state.wallet.coins < price) return { ok: false, reason: "too-expensive", price };
        state.wallet.coins -= price;
        state.wallet.spent += price;
        addItem(state.inventory, sid, 1);
      }
      const res = sow(plot, def.id, state.day, rng);
      if (!res.ok) return res;
      removeItem(state.inventory, sid, 1);
      state.stats.planted++;
      if (res.plant.genes.mutation) state.stats.mutations++;
      questProgress(state.quests, { kind: "plant", plantId: def.id });
      return { ok: true, plantId: def.id, mutation: res.plant.genes.mutation,
        text: `${def.glyph} posadzono: ${def.name}` };
    }
    case "water": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      const res = waterPlot(plot, action.amount ?? 0.35, state.day);
      state.stats.watered++;
      questProgress(state.quests, { kind: "water" });
      return res;
    }
    case "water-all": {
      let watered = 0;
      for (const plot of state.grid.plots) {
        if (plot.plant && plot.moisture < 0.6) { waterPlot(plot, 0.35, state.day); watered++; }
      }
      state.stats.watered += watered;
      return { ok: true, watered };
    }
    case "fertilize": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      const itemId = action.itemId || "compost";
      if (countItem(state.inventory, itemId) < 1) return { ok: false, reason: "not-owned", itemId };
      const item = getItem(itemId);
      removeItem(state.inventory, itemId, 1);
      return fertilize(plot, item.effect);
    }
    case "weed": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      return weedPlot(plot);
    }
    case "mulch": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      return applyMulch(plot);
    }
    case "harvest": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      const plantId = plot.plant?.plantId;
      const res = harvest(plot, rng, { early: action.early, uproot: action.uproot,
        qualityBonus: countItem(state.inventory, "golden-can") ? 0.05 : 0 });
      if (!res.ok) return res;
      for (const item of res.items) addItem(state.inventory, item.id, item.qty, item.grade);
      state.stats.harvested += res.qty || 0;
      if (plantId) questProgress(state.quests, { kind: "harvest", plantId, qty: res.qty || 1 });
      gainXp(state, 6);
      return res;
    }
    case "harvest-all": {
      const results = [];
      for (const plot of state.grid.plots) {
        if (plot.plant && plot.plant.progress >= 1) {
          results.push(dispatch(state, { type: "harvest", x: plot.x, y: plot.y }));
        }
      }
      return { ok: true, harvested: results.length,
        qty: results.reduce((a, r) => a + (r.qty || 0), 0) };
    }
    case "scout": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      return { ok: true, ...scoutPlot(plot, 0.75, rng) };
    }
    case "treat": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      const itemId = action.itemId || "neem-spray";
      if (itemId !== "handpick" && countItem(state.inventory, itemId) < 1) {
        return { ok: false, reason: "not-owned", itemId };
      }
      const res = treatPlot(plot, itemId, rng);
      if (res.ok && itemId !== "handpick") removeItem(state.inventory, itemId, 1);
      if (res.beneficial && !state.beneficials.includes(res.beneficial)) {
        state.beneficials.push(res.beneficial);
      }
      return res;
    }
    case "uproot": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      return uproot(plot);
    }
    case "transplant": {
      const from = plotAt(state.grid, action.x, action.y);
      const to = plotAt(state.grid, action.toX, action.toY);
      if (!from || !to) return { ok: false, reason: "out-of-bounds" };
      return transplant(from, to);
    }
    case "buy": {
      return buyFromShop(state.wallet, state.inventory, state.shop,
        action.itemId, action.qty || 1);
    }
    case "sell": {
      const res = sellToMarket(state.wallet, state.inventory, state.market,
        action.itemId, action.qty || 1, state.weather.season, { grade: action.grade });
      if (res.ok) state.stats.earned += res.net;
      return res;
    }
    case "sell-all": {
      const res = sellAllCrops(state.wallet, state.inventory, state.market, state.weather.season);
      state.stats.earned += res.totalNet;
      return { ok: true, ...res };
    }
    case "cook": {
      const luck = activeBuff(state.buffs, "luck", state.day);
      const res = cook(state.inventory, action.recipeId, rng,
        { batches: action.batches || 1, skill: 0.45 + state.level * 0.04, luck });
      if (res.ok) {
        state.stats.cooked++;
        if (!state.knownRecipes.includes(action.recipeId)) {
          state.knownRecipes.push(action.recipeId);
        }
        questProgress(state.quests, { kind: "cook" });
      }
      return res;
    }
    case "eat": {
      const res = eatDish(state.buffs, state.inventory, action.recipeId, state.day);
      if (res.ok && res.buff?.kind === "energy") {
        state.energy = clamp(state.energy + res.buff.amount, 0, state.maxEnergy + 50);
      }
      return res;
    }
    case "talk": {
      const res = talkTo(state.social, action.npcId, state.day, rng, state.weather);
      if (res.ok) {
        state.stats.talked++;
        questProgress(state.quests, { kind: "talk" });
      }
      return res;
    }
    case "gift": {
      return giftTo(state.social, action.npcId, state.inventory, action.itemId, state.day);
    }
    case "complete-quest": {
      const quest = state.quests.find((q) => q.id === action.questId)
        || state.quests.find((q) => q.status === "ready");
      if (!quest) return { ok: false, reason: "no-quest" };
      const res = completeQuest(quest, state.social, state.wallet, state.inventory, state.day);
      if (res.ok) state.stats.questsDone++;
      return res;
    }
    case "fulfill-contract": {
      const contract = state.contracts.find((c) => c.id === action.contractId)
        || state.contracts.find((c) => c.status === "open");
      if (!contract) return { ok: false, reason: "no-contract" };
      const res = fulfillContract(contract, state.wallet, state.inventory, state.day);
      if (res.ok && res.stamp) awardStamp(state.social, "andagi", state.day, "contract");
      return res;
    }
    case "feed-deer": {
      return feedDeer(state, state.inventory);
    }
    case "enter-contest": {
      const fest = festivalOn(state.day);
      if (!fest) return { ok: false, reason: "no-festival-today",
        upcoming: upcomingFestivals(state.day, 28) };
      const entry = action.entry || { quality: 0.7, qty: 3, friendship: 100 };
      const res = enterContest(fest, entry, rng);
      state.wallet.coins += res.prize;
      state.wallet.earned += res.prize;
      if (res.stamp) awardStamp(state.social, res.stamp, state.day, fest.id);
      return { ok: true, ...res };
    }
    case "place-decor": {
      const plot = needPlot(state, action);
      if (!plot) return { ok: false, reason: "out-of-bounds" };
      if (plot.plant || plot.decor) return { ok: false, reason: "occupied" };
      if (countItem(state.inventory, action.itemId) < 1) return { ok: false, reason: "not-owned" };
      removeItem(state.inventory, action.itemId, 1);
      plot.decor = action.itemId;
      if (action.itemId === "bee-hive" && !state.beneficials.includes("bee")) {
        state.beneficials.push("bee");
      }
      return { ok: true, decor: action.itemId };
    }
    case "expand": {
      const cost = 300 + state.grid.width * state.grid.height * 10;
      if (state.wallet.coins < cost) return { ok: false, reason: "too-expensive", cost };
      state.wallet.coins -= cost;
      state.wallet.spent += cost;
      state.grid = expandGrid(state.grid, 1, 0, state.seed + state.day);
      return { ok: true, cost, width: state.grid.width, height: state.grid.height };
    }
    default:
      return { ok: false, reason: `unknown-action:${action.type}` };
  }
}

export function advanceDay(state) {
  const rng = state.rng;
  const events = [];
  state.weatherHistory.push(state.weather);
  if (state.weatherHistory.length > 112) state.weatherHistory.shift();
  state.day++;
  state.stats.daysSlept++;
  const prevSeason = state.weather.season;
  state.weather = advanceWeather(state.weather, state.day, rng);
  const weather = state.weather;
  if (weather.season !== prevSeason) {
    events.push({ kind: "season", text: `nowa pora roku: ${weather.season} ☁️` });
    awardStamp(state.social, weather.season === "spring" ? "sakura" : "cloud",
      state.day, "season-change");
  }
  for (const ev of weatherEvents(weather, rng)) events.push(ev);
  const fest = festivalOn(state.day);
  state.market.festivalBoost = fest ? fest.priceBoost : 1;
  if (fest) events.push({ kind: "festival", text: `${fest.glyph} dziś: ${fest.name}!` });
  // Soil, then plants, then pests (order matters: rain before thirst).
  for (const note of gridDayTick(state.grid, weather, rng)) {
    if (note.note === "parched") {
      const plot = plotAt(state.grid, note.x, note.y);
      if (plot?.plant) events.push({ kind: "parched", x: note.x, y: note.y,
        text: "ziemia sucha jak pieprz…" });
    }
  }
  const decorEffects = {};
  for (const plot of state.grid.plots) {
    if (plot.decor === "bee-hive") decorEffects.pollination = 0.25;
  }
  const pollination = pollinationLevel(state.beneficials, state.grid, decorEffects);
  const moon = moonPhase(state.day);
  for (const plot of state.grid.plots) {
    events.push(...plantDayTick(plot, weather, rng,
      { seed: state.seed, pollination, fullMoon: moon.isFull }));
  }
  events.push(...pestDayTick(state.grid, weather, rng, state.beneficials));
  // Birds visit scarecrow-free gardens and snack on caterpillars.
  const hasScarecrow = state.grid.plots.some((p) => p.decor === "scarecrow");
  if (!hasScarecrow && rng.chance(0.25) && !state.beneficials.includes("bird")) {
    state.beneficials.push("bird");
    events.push({ kind: "birds", text: "🐦 ptaszki zamieszkały w ogrodzie" });
  }
  const deer = rollDeerVisit(state, weather, rng);
  if (deer) {
    state.stats.deerVisits++;
    events.push(deer);
  }
  if (weather.type === "rainbow") awardStamp(state.social, "rainbow", state.day, "rainbow");
  if (moon.isFull) awardStamp(state.social, "moon", state.day, "full-moon");
  marketDayTick(state.market, state.day, rng, weather.season);
  state.shop = generateShopStock(state.market, weather.season, rng, state.level);
  for (const q of expireQuests(state.quests, state.day)) {
    events.push({ kind: "quest-expired", text: `quest wygasł: ${q.title}` });
  }
  expireContracts(state.contracts, state.day);
  if (state.quests.filter((q) => q.status === "open" || q.status === "ready").length < 2
      && rng.chance(0.8)) {
    const q = generateQuest(state.day, weather.season, rng, state.social);
    state.quests.push(q);
    events.push({ kind: "quest-new", text: `nowy quest: ${q.title}` });
  }
  if (state.contracts.filter((c) => c.status === "open").length < 2 && rng.chance(0.7)) {
    state.contracts.push(generateContract(state.day, weather.season, rng, state.level));
  }
  expireBuffs(state.buffs, state.day);
  const warmth = activeBuff(state.buffs, "warmth", state.day);
  state.energy = state.maxEnergy + (warmth ? 10 : 0);
  if (state.wallet.debt > 0) {
    state.wallet.debt = Math.round(state.wallet.debt * 1.01);
  }
  for (const ev of events) logEvent(state, ev);
  checkAchievements(state);
  return { ok: true, day: state.day, date: dateLabel(state.day), weather,
    events, festival: fest, forecast: forecast(weather, 3, rng) };
}

export function stateDigest(state) {
  const snapshot = {
    day: state.day, coins: state.wallet.coins, energy: state.energy,
    inventory: state.inventory.items,
    plots: state.grid.plots.map((p) => [p.moisture, p.plant?.plantId || null,
      p.plant?.progress || 0, p.pest?.pestId || null]),
    stats: state.stats, level: state.level,
  };
  return checksumOf(snapshot);
}

export function verifyReplay(state) {
  return state.chain.verify();
}

// Replay a recorded action log on a fresh game; digests must match if the
// log is honest and complete.
export function replayActions(seed, actions, opts = {}) {
  const state = createGame({ ...opts, seed });
  const results = [];
  for (const entry of actions) {
    const action = entry.action || entry;
    results.push(dispatch(state, action));
  }
  return { state, results, digest: stateDigest(state),
    chainOk: verifyReplay(state).ok, head: state.chain.links.at(-1)?.hash || null };
}

export function gameSummary(state) {
  const planted = state.grid.plots.filter((p) => p.plant).length;
  const ready = state.grid.plots.filter((p) => p.plant?.progress >= 1).length;
  return {
    day: state.day, date: dateLabel(state.day), season: seasonForDay(state.day),
    weather: state.weather, coins: state.wallet.coins, debt: state.wallet.debt,
    energy: state.energy, level: state.level, xp: state.xp,
    planted, ready, plots: state.grid.plots.length,
    questsOpen: state.quests.filter((q) => q.status === "open" || q.status === "ready").length,
    contractsOpen: state.contracts.filter((c) => c.status === "open").length,
    stamps: state.social.stamps.length, deerTrust: state.social.deer.trust,
    achievements: state.achievements, stats: state.stats,
    festival: festivalOn(state.day),
    upcoming: upcomingFestivals(state.day, 14),
    digest: stateDigest(state),
  };
}

export function cropValueHeld(state) {
  let total = 0;
  for (const [id, qty] of Object.entries(state.inventory.items)) {
    if (id.startsWith("crop:") || id.startsWith("dish:")) {
      total += priceFor(state.market, id, state.weather.season) * qty;
    }
  }
  return total;
}

export { cropId, seedId };
export function seasonOf(state) {
  return state.weather.season;
}
export function roundState(state) {
  state.energy = round2(state.energy);
  return state;
}
