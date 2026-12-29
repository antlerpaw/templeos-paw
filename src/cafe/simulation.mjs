import { DECORATIONS, STATIONS, getDecoration, getRecipe, seasonForDay, weatherForDay } from "./catalog.mjs";
import { Rng, clamp, roundMoney } from "./rng.mjs";
import { createMenu, chooseRecipe, effectivePrice, recordSale, tickSpecials, unlockForLevel } from "./menu.mjs";
import { createInventory, defaultStartingStock, consumeRecipe, spoilExpired, receiveDueOrders, inventoryHealth } from "./inventory.mjs";
import { createCustomer, satisfactionFor, tipFor, reviewText, tickPatience, arrivalCount, hourlyDistribution, createStampCard, addStamps, loyaltyTier } from "./customers.mjs";
import { createStaff, jelonekPresentAt, staffWageTotal, workTick, restNpc, dailyNpcEvents, autoAssignStaff } from "./npc.mjs";
import { createEconomy, recordSaleEconomy, closeDay, updateReputation, reputationFactor, payExpense } from "./economy.mjs";
import { rollAndApplyEvent } from "./events.mjs";
import { createQuestState, startInitialQuests, recordSaleQuest, claimCompletedQuests, tickFestival, checkAchievements, recordMetric, setMetric, dailyChallenge, updateDailyChallenge, rewardForChallenge } from "./quests.mjs";
export function createCafeState(options = {}) {
  const seed = options.seed ?? "osaka-cafe";
  const rng = new Rng(seed);
  const state = {
    version: 1,
    name: options.name ?? "Kawiarnia Chmurka",
    seed: String(seed),
    rng,
    day: options.day ?? 1,
    minute: 8 * 60,
    level: options.level ?? 1,
    xp: 0,
    menu: createMenu(options.level ?? 1),
    inventory: createInventory(defaultStartingStock(options.stockScale ?? 1)),
    economy: createEconomy(options.cash ?? 1400),
    staff: createStaff(),
    quests: createQuestState(),
    decorations: options.decorations ?? ["cloud-lamp", "jelonek-plush", "stamp-wall"],
    seats: createSeats(options.seats ?? 14),
    customers: [],
    orders: [],
    queue: [],
    stampCards: {},
    reviews: [],
    events: [],
    counters: { customer: 1, order: 1, served: 0, lost: 0, sales: 0 },
    salesByRecipe: {},
    weather: weatherForDay(options.day ?? 1, seed),
    season: seasonForDay(options.day ?? 1),
    challenge: null,
    challengeBaseline: {},
    history: [],
  };
  state.inventory.day = state.day;
  state.economy.day = state.day;
  startInitialQuests(state.quests, state.day);
  tickFestival(state.quests, state.day);
  return state;
}
export function createSeats(count = 14) {
  const kinds = ["window", "sofa", "table", "counter", "cloud-corner"];
  const seats = [];
  for (let i = 0; i < count; i += 1) {
    seats.push({ id: `seat-${i + 1}`, kind: kinds[i % kinds.length], capacity: i % 5 === 2 ? 4 : 2, occupiedBy: null, comfort: 4 + (i % 5) });
  }
  return seats;
}
export function decorStats(state) {
  let cute = 0;
  let comfort = 0;
  const themes = {};
  for (const id of state.decorations) {
    const decor = getDecoration(id);
    cute += decor.cute;
    comfort += decor.comfort;
    themes[decor.theme] = (themes[decor.theme] ?? 0) + 1;
  }
  const synergy = Object.values(themes).reduce((acc, count) => acc + (count >= 2 ? (count - 1) * 2 : 0), 0);
  return { cute: cute + synergy, comfort, themes, count: state.decorations.length };
}
export function buyDecoration(state, decorationId) {
  const decor = getDecoration(decorationId);
  if (state.decorations.includes(decorationId)) return { ok: false, reason: "owned" };
  if (state.economy.cash < decor.cost) return { ok: false, reason: "no-cash", cost: decor.cost };
  payExpense(state.economy, "decoration", decor.cost, decorationId);
  state.decorations.push(decorationId);
  state.events.push({ day: state.day, type: "decoration", text: `Nowa dekoracja: ${decor.name}` });
  return { ok: true, decoration: decor, stats: decorStats(state) };
}
export function availableDecorations(state) {
  return DECORATIONS.filter((decor) => !state.decorations.includes(decor.id));
}
export function freeSeats(state, groupSize = 1) {
  return state.seats.filter((seat) => !seat.occupiedBy && seat.capacity >= Math.min(groupSize, 4));
}
export function seatCustomer(state, customer) {
  const candidates = freeSeats(state, customer.groupSize);
  if (!candidates.length) return null;
  const preferred = candidates.sort((a, b) => {
    const score = (seat) => seat.comfort + (seat.kind === "window" && customer.tags.includes("cloud") ? 4 : 0) + (seat.kind === "sofa" ? 2 : 0);
    return score(b) - score(a);
  })[0];
  preferred.occupiedBy = customer.id;
  customer.seatId = preferred.id;
  customer.state = "seated";
  return preferred;
}
export function releaseSeat(state, customer) {
  const seat = state.seats.find((item) => item.id === customer.seatId);
  if (seat) seat.occupiedBy = null;
  customer.seatId = null;
}
export function stationLoad(state) {
  const load = {};
  for (const station of STATIONS) load[station.id] = { slots: station.slots, busy: 0, queued: 0, speed: station.speed };
  for (const order of state.orders) {
    if (order.status === "cooking") load[order.station].busy += 1;
    if (order.status === "queued") load[order.station].queued += 1;
  }
  return load;
}
export function staffSpeedFactor(state, stationId) {
  const assigned = state.staff.filter((npc) => npc.station === stationId && npc.present);
  if (!assigned.length) {
    const anyHuman = state.staff.filter((npc) => npc.species === "człowiek" && npc.present);
    if (!anyHuman.length) return 0.45;
    const avg = anyHuman.reduce((acc, npc) => acc + npc.speed * npc.skill, 0) / anyHuman.length;
    return clamp(avg * 0.82, 0.35, 1.25);
  }
  const avg = assigned.reduce((acc, npc) => acc + npc.speed * npc.skill * clamp(npc.energy / 100, 0.3, 1), 0) / assigned.length;
  return clamp(avg + assigned.length * 0.07, 0.35, 1.45);
}
export function placeCustomerOrder(state, customer, context = {}) {
  const jelonek = context.jelonekPresent ?? jelonekPresentAt(Math.floor(state.minute / 60), state.day);
  const festivalTag = state.quests.festival?.themeTag ?? null;
  const recipeId = context.recipeId ?? chooseRecipe(state.menu, customer, state.rng, {
    festivalTag,
    festivalBonus: state.quests.festival?.bonus,
    weatherTags: state.weather.tags,
    jelonekPresent: jelonek,
  }, state.inventory);
  if (!recipeId) return null;
  const recipe = getRecipe(recipeId);
  if (!consumeRecipe(state.inventory, recipeId, 1)) return null;
  const card = state.stampCards[customer.name] ?? createStampCard(customer.name);
  state.stampCards[customer.name] = card;
  const tier = loyaltyTier(customer.visits, card.totalStamps);
  let price = effectivePrice(state.menu, recipeId, { festivalTag, festivalBonus: state.quests.festival?.bonus, jelonekPresent: jelonek });
  price = roundMoney(price * (1 - tier.discount));
  const order = {
    id: `ord-${state.counters.order}`,
    customerId: customer.id,
    recipeId,
    station: recipe.station,
    status: "queued",
    placedMinute: state.minute,
    readyMinute: null,
    servedMinute: null,
    workLeft: recipe.time,
    totalWork: recipe.time,
    price,
    jelonekPresent: jelonek,
  };
  state.counters.order += 1;
  state.orders.push(order);
  customer.orderId = order.id;
  customer.state = "waiting-food";
  return order;
}
export function advanceKitchen(state, minutes = 1) {
  const completed = [];
  const load = stationLoad(state);
  for (const station of STATIONS) {
    let slots = station.slots;
    const cooking = state.orders.filter((order) => order.station === station.id && order.status === "cooking");
    slots -= cooking.length;
    if (slots > 0) {
      const queued = state.orders.filter((order) => order.station === station.id && order.status === "queued");
      for (const order of queued.slice(0, slots)) order.status = "cooking";
    }
    const speed = station.speed * staffSpeedFactor(state, station.id);
    for (const order of state.orders.filter((o) => o.station === station.id && o.status === "cooking")) {
      order.workLeft -= minutes * speed;
      if (order.workLeft <= 0) {
        order.status = "ready";
        order.readyMinute = state.minute;
        completed.push(order);
      }
    }
    load[station.id].busy = state.orders.filter((o) => o.station === station.id && o.status === "cooking").length;
  }
  return completed;
}
export function serveReadyOrders(state) {
  const served = [];
  const decor = decorStats(state);
  for (const order of state.orders.filter((item) => item.status === "ready")) {
    const customer = state.customers.find((item) => item.id === order.customerId);
    if (!customer || customer.state === "left") {
      order.status = "wasted";
      continue;
    }
    const wait = state.minute - order.placedMinute;
    const satisfaction = satisfactionFor(customer, order.recipeId, order.price, wait, {
      festivalTag: state.quests.festival?.themeTag,
      jelonekPresent: order.jelonekPresent,
      decorCute: decor.cute,
      comfort: decor.comfort,
      stampGiven: true,
    });
    const tip = tipFor(customer, order.price, satisfaction);
    customer.satisfaction = satisfaction;
    customer.spent = roundMoney(order.price + tip);
    customer.state = "eating";
    customer.servedAt = state.minute;
    order.status = "served";
    order.servedMinute = state.minute;
    order.satisfaction = satisfaction;
    order.tip = tip;
    recordSale(state.menu, order.recipeId, order.price, satisfaction);
    recordSaleEconomy(state.economy, order.price, tip, order.recipeId);
    state.salesByRecipe[order.recipeId] = (state.salesByRecipe[order.recipeId] ?? 0) + 1;
    state.counters.served += 1;
    state.counters.sales += 1;
    const card = state.stampCards[customer.name] ?? createStampCard(customer.name);
    state.stampCards[customer.name] = card;
    const stampCount = order.price >= 14 ? 2 : 1;
    addStamps(card, stampCount, order.recipeId, state.day);
    customer.stampsEarned += stampCount;
    recordSaleQuest(state.quests, getRecipe(order.recipeId), {
      festivalTag: state.quests.festival?.themeTag,
      satisfaction,
      returning: customer.visits > 1,
      stamps: stampCount,
    });
    if (state.quests.festival && getRecipe(order.recipeId).tags.includes(state.quests.festival.themeTag)) state.quests.festival.sales = (state.quests.festival.sales ?? 0) + 1;
    const review = reviewText(customer, order.recipeId, satisfaction, state.rng);
    state.reviews.push({ day: state.day, customer: customer.name, recipeId: order.recipeId, satisfaction, text: review });
    state.xp += Math.round(1 + satisfaction);
    served.push({ orderId: order.id, customerId: customer.id, recipeId: order.recipeId, price: order.price, tip, satisfaction });
  }
  return served;
}
export function spawnCustomer(state, context = {}) {
  const hour = Math.floor(state.minute / 60);
  const customer = createCustomer(state.rng, `cust-${state.counters.customer}`, {
    hour,
    festivalTag: state.quests.festival?.themeTag,
    jelonekPresent: jelonekPresentAt(hour, state.day),
    weatherId: state.weather.id,
    moodBonus: state.weather.mood,
    returning: true,
    ...context,
  });
  state.counters.customer += 1;
  state.customers.push(customer);
  const seat = seatCustomer(state, customer);
  if (!seat) {
    customer.state = "queued";
    state.queue.push(customer.id);
  } else {
    placeCustomerOrder(state, customer);
    if (!customer.orderId) customer.state = "seated-no-order";
  }
  return customer;
}
export function processQueue(state) {
  const seated = [];
  const stillQueued = [];
  for (const customerId of state.queue) {
    const customer = state.customers.find((item) => item.id === customerId);
    if (!customer || customer.state === "left" || customer.state === "leaving") continue;
    const seat = seatCustomer(state, customer);
    if (seat) {
      placeCustomerOrder(state, customer);
      seated.push(customer.id);
    } else {
      stillQueued.push(customerId);
    }
  }
  state.queue = stillQueued;
  return seated;
}
export function tickMinute(state, arrivalsThisMinute = 0) {
  state.minute += 1;
  const decor = decorStats(state);
  for (let i = 0; i < arrivalsThisMinute; i += 1) spawnCustomer(state);
  processQueue(state);
  const completed = advanceKitchen(state, 1);
  const served = serveReadyOrders(state);
  let left = 0;
  for (const customer of state.customers) {
    if (["queued", "seated", "waiting-food", "seated-no-order"].includes(customer.state)) {
      tickPatience(customer, 1, decor.comfort);
      if (customer.state === "leaving") {
        customer.state = "left";
        releaseSeat(state, customer);
        state.counters.lost += 1;
        left += 1;
        const order = state.orders.find((item) => item.id === customer.orderId);
        if (order && ["queued", "cooking"].includes(order.status)) order.status = "cancelled";
      }
    }
    if (customer.state === "eating" && state.minute - (customer.servedAt ?? state.minute) >= 18) {
      customer.state = "done";
      releaseSeat(state, customer);
    }
  }
  state.queue = state.queue.filter((id) => {
    const customer = state.customers.find((item) => item.id === id);
    return customer && customer.state === "queued";
  });
  processQueue(state);
  return { minute: state.minute, completed: completed.length, served: served.length, left, queue: state.queue.length };
}
export function expectedArrivals(state, options = {}) {
  const decor = decorStats(state);
  const base = options.base ?? 25;
  const traffic = (0.82 + decor.cute / 110) * (options.traffic ?? 1) * (state.eventTraffic ?? 1);
  return arrivalCount(state.rng, {
    base,
    traffic,
    weatherTraffic: state.weather.traffic,
    reputationFactor: reputationFactor(state.economy),
    weekend: state.day % 7 === 0 || state.day % 7 === 6,
    festival: state.quests.festival,
    jelonekPresent: true,
  });
}
export function prepareDay(state) {
  state.weather = weatherForDay(state.day, state.seed);
  state.season = seasonForDay(state.day);
  state.inventory.day = state.day;
  state.economy.day = state.day;
  const spoiled = spoilExpired(state.inventory, state.day);
  const deliveries = receiveDueOrders(state.inventory, state.day, state.rng);
  tickFestival(state.quests, state.day);
  state.challenge = dailyChallenge(state.day, state.rng);
  state.challengeBaseline = { ...state.quests.counters };
  const demand = {};
  for (const station of STATIONS) demand[station.id] = 1;
  demand.fryer = 3;
  demand.bar = 2;
  const assignments = autoAssignStaff(state.staff, demand);
  const npcEvents = dailyNpcEvents(state.staff, state.rng, {});
  state.todayEvent = null;
  state.eventTraffic = 1;
  if (state.rng.chance(0.55)) {
    const rolled = rollAndApplyEvent(state, state.rng);
    state.todayEvent = rolled.event.id;
    state.eventTraffic = rolled.event.traffic;
  }
  state.events.push(...npcEvents.map((event) => ({ day: state.day, ...event })));
  return { weather: state.weather, season: state.season, spoiled, deliveries, assignments, npcEvents, festival: state.quests.festival, challenge: state.challenge, event: state.todayEvent };
}
export function runDay(state, options = {}) {
  const prep = prepareDay(state);
  const startServed = state.counters.served;
  const startLost = state.counters.lost;
  const startSales = state.counters.sales;
  const totalArrivals = options.arrivals ?? expectedArrivals(state, options);
  const distribution = hourlyDistribution(totalArrivals, state.rng);
  state.minute = 8 * 60;
  state.customers = [];
  state.orders = [];
  state.queue = [];
  for (const seat of state.seats) seat.occupiedBy = null;
  let spawned = 0;
  for (const hourSlot of distribution) {
    for (let minute = 0; minute < 60; minute += 1) {
      let arrivals = 0;
      if (hourSlot.count > 0) {
        const remainingMinutes = 60 - minute;
        const probability = hourSlot.count / remainingMinutes;
        if (state.rng.chance(Math.min(1, probability))) {
          arrivals = 1;
          hourSlot.count -= 1;
          if (hourSlot.count > 0 && state.rng.chance(0.18)) {
            arrivals += 1;
            hourSlot.count -= 1;
          }
        }
      }
      spawned += arrivals;
      tickMinute(state, arrivals);
    }
  }
  for (let extra = 0; extra < 45; extra += 1) tickMinute(state, 0);
  for (const customer of state.customers) {
    if (["queued", "seated", "waiting-food", "seated-no-order", "eating"].includes(customer.state)) {
      if (customer.state !== "eating") {
        customer.state = "left";
        state.counters.lost += 1;
      } else {
        customer.state = "done";
      }
      releaseSeat(state, customer);
    }
  }
  state.queue = [];
  for (const npc of state.staff) {
    workTick(npc, 420, 0.85);
    restNpc(npc, 10);
  }
  const servedToday = state.counters.served - startServed;
  const lostToday = state.counters.lost - startLost;
  const salesToday = state.counters.sales - startSales;
  const todaysReviews = state.reviews.filter((review) => review.day === state.day);
  const avgSatisfaction = todaysReviews.length ? todaysReviews.reduce((acc, r) => acc + r.satisfaction, 0) / todaysReviews.length : null;
  updateReputation(state.economy, avgSatisfaction, servedToday, lostToday);
  recordMetric(state.quests, "days", 1);
  setMetric(state.quests, "servedDay", Math.max(state.quests.counters.servedDay ?? 0, servedToday));
  if (prep.spoiled.length === 0) recordMetric(state.quests, "cleanDays", 1);
  updateDailyChallenge(state.challenge, state.quests, state.challengeBaseline);
  const challengeReward = rewardForChallenge(state.challenge, state.economy, state.day);
  const claimedQuests = claimCompletedQuests(state.quests, state.economy, state.day);
  const wages = staffWageTotal(state.staff);
  const summary = closeDay(state.economy, { wages, served: servedToday, lost: lostToday });
  if (summary.profit > 0) recordMetric(state.quests, "profit", summary.profit);
  const achievements = checkAchievements(state.quests, { cash: state.economy.cash, reputation: state.economy.reputation, days: state.quests.counters.days });
  const levelUps = checkLevelUp(state);
  const result = {
    day: summary.day,
    season: prep.season,
    weather: prep.weather.id,
    festival: prep.festival ? prep.festival.id : null,
    event: prep.event ?? null,
    arrivals: spawned,
    served: servedToday,
    lost: lostToday,
    sales: salesToday,
    averageSatisfaction: avgSatisfaction === null ? null : Math.round(avgSatisfaction * 100) / 100,
    income: summary.income,
    expenses: summary.expenses,
    profit: summary.profit,
    financing: summary.financing,
    cash: state.economy.cash,
    reputation: state.economy.reputation,
    spoiled: prep.spoiled,
    deliveries: prep.deliveries,
    claimedQuests,
    challenge: state.challenge,
    challengeReward,
    achievements: achievements.map((a) => a.id),
    levelUps,
    inventoryHealth: inventoryHealth(state.inventory),
  };
  state.history.push(result);
  tickSpecials(state.menu);
  state.day += 1;
  state.inventory.day = state.day;
  state.weather = weatherForDay(state.day, state.seed);
  state.season = seasonForDay(state.day);
  tickFestival(state.quests, state.day);
  state.minute = 8 * 60;
  return result;
}
export function checkLevelUp(state) {
  const ups = [];
  while (state.xp >= state.level * 650) {
    state.xp -= state.level * 650;
    state.level += 1;
    const unlocked = unlockForLevel(state.menu, Math.min(3, state.level));
    ups.push({ level: state.level, unlocked });
    state.events.push({ day: state.day, type: "level", text: `Kawiarnia osiągnęła poziom ${state.level}` });
  }
  return ups;
}
export function runDays(state, days, options = {}) {
  const results = [];
  for (let i = 0; i < days; i += 1) {
    if (typeof options.beforeDay === "function") options.beforeDay(state, i);
    results.push(runDay(state, options));
    if (typeof options.afterDay === "function") options.afterDay(state, results[results.length - 1], i);
  }
  return results;
}
export function cafeSnapshot(state) {
  const decor = decorStats(state);
  return {
    name: state.name,
    day: state.day,
    minute: state.minute,
    level: state.level,
    xp: state.xp,
    cash: state.economy.cash,
    reputation: state.economy.reputation,
    weather: state.weather.id,
    season: state.season,
    festival: state.quests.festival?.id ?? null,
    decor,
    servedTotal: state.counters.served,
    lostTotal: state.counters.lost,
    salesTotal: state.counters.sales,
    seatsFree: state.seats.filter((seat) => !seat.occupiedBy).length,
    queue: state.queue.length,
    activeOrders: state.orders.filter((order) => ["queued", "cooking", "ready"].includes(order.status)).length,
    inventoryHealth: inventoryHealth(state.inventory),
  };
}
export function topReviews(state, limit = 5) {
  return [...state.reviews].sort((a, b) => b.satisfaction - a.satisfaction).slice(0, limit);
}
export function worstReviews(state, limit = 5) {
  return [...state.reviews].sort((a, b) => a.satisfaction - b.satisfaction).slice(0, limit);
}
export function salesReport(state) {
  const entries = Object.entries(state.salesByRecipe).map(([recipeId, sold]) => ({ recipeId, sold, name: getRecipe(recipeId).name }));
  return entries.sort((a, b) => b.sold - a.sold);
}
