import { WEATHERS, recipe } from './data.mjs';
import { createMarket, driftMarket, spoilExpired, chargeDailyCosts, applyDailyInterest, buyIngredient, sellIngredient, setMenuPriceAdjustment, takeLoan, repayLoan } from './economy.mjs';
import { createStations, startCookingJob, finishCookingJob, tickKitchen, setStationTemp, flipJob, stirJob, discardDish, repairStation } from './kitchen.mjs';
import { spawnCustomer, tickCustomers, greetCustomer, serveDishToCustomer } from './customers.mjs';
import { buyUpgrade, claimQuest, claimAllQuests, awardStamps, recordServeStats, festivalForDay, startFestival, endFestival, reputationTitle } from './progression.mjs';
import { clamp, createRng, requireCondition, seasonForDay, formatClock } from './util.mjs';

export const DAY_LENGTH = 600;
export const STARTING_COINS = 220;

export function emptyStats() {
  return {
    cooked: 0, perfect: 0, burnt: 0, wasted: 0, served: 0, correctOrders: 0,
    customersArrived: 0, customersLeft: 0, earned: 0, earnedToday: 0, bestDayEarnings: 0,
    spent: 0, tips: 0, starsTotal: 0, spoiled: 0, daysNoSpoil: 0, festivalServed: 0,
    servedByRecipe: {}, servedByTag: {}, servedByArchetype: {},
  };
}

export function pickWeather(rng, season) {
  const entries = WEATHERS.map((weather) => {
    let weight = 1;
    if (weather.id === 'snowy') weight = season === 'winter' ? 2.4 : 0.05;
    if (weather.id === 'sunny') weight = season === 'summer' ? 2.2 : 1.1;
    if (weather.id === 'rainy') weight = season === 'spring' ? 1.6 : 0.9;
    if (weather.id === 'cloudy') weight = 1.5;
    return { value: weather, weight };
  });
  return { ...rng.weighted(entries) };
}

export function createGame(seed = 42, options = {}) {
  const rng = createRng(seed);
  const state = {
    version: 1,
    seed,
    rngState: rng.state,
    tick: 0,
    tickInDay: 0,
    day: 1,
    season: 'spring',
    weather: pickWeather(rng, 'spring'),
    coins: options.coins ?? STARTING_COINS,
    debt: 0,
    level: options.level ?? 1,
    xp: 0,
    reputation: 55,
    seats: 6,
    inventory: {},
    batches: [],
    stations: createStations({}),
    cooking: [],
    dishes: [],
    customers: [],
    upgrades: {},
    priceAdjustments: {},
    market: createMarket(rng),
    festival: null,
    stamps: { total: 0, byShape: {}, album: [] },
    questsClaimed: {},
    regulars: {},
    ledger: [],
    log: [],
    stats: emptyStats(),
    nextId: 1,
    spawnCooldown: 20,
    gameOver: false,
    actions: [],
  };
  const starter = { flour: 12, egg: 8, brown_sugar: 6, baking_powder: 4, milk: 6, sugar: 6, strawberry: 4, soda: 4, ice: 4, tea: 3, rice: 6, seaweed: 3 };
  for (const [ingId, qty] of Object.entries(starter)) state.inventory[ingId] = qty;
  state.rngState = rng.state;
  logEvent(state, 'start', 'kuchnia chmurkowa otwiera drzwi... powoli');
  return state;
}

export function rngFromState(state) {
  const rng = createRng(state.seed);
  rng.state = state.rngState;
  return rng;
}

export function syncRng(state, rng) {
  state.rngState = rng.state;
}

export function logEvent(state, type, message) {
  state.log.push({ tick: state.tick, day: state.day, type, message });
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
}

export function trafficRate(state) {
  const hourFactor = state.tickInDay < 60 ? 0.5
    : state.tickInDay < 240 ? 1.15
      : state.tickInDay < 420 ? 0.85
        : 1.25;
  const reputationFactor = 0.6 + clamp(state.reputation, 0, 100) / 90;
  const festivalFactor = state.festival ? 1.7 : 1;
  const menuBoard = 1 + (state.upgrades.menu_board ?? 0) * 0.08;
  return hourFactor * reputationFactor * festivalFactor * menuBoard * state.weather.traffic;
}

export function tickGame(state, dt = 1) {
  requireCondition(!state.gameOver, 'game_over', 'gra zakończona');
  const rng = rngFromState(state);
  const events = [];
  for (let step = 0; step < dt; step++) {
    state.tick += 1;
    state.tickInDay += 1;
    events.push(...tickKitchen(state, rng, 1));
    events.push(...tickCustomers(state, 1));
    state.spawnCooldown -= trafficRate(state);
    if (state.spawnCooldown <= 0) {
      state.spawnCooldown = rng.range(55, 120);
      if (state.customers.length < state.seats && state.tickInDay < DAY_LENGTH - 40) {
        const customer = spawnCustomer(state, rng);
        events.push({ type: 'customer_arrived', customerId: customer.id, message: `${customer.face} ${customer.name} zamawia: ${customer.orderName}` });
      }
    }
    const stale = state.dishes.filter((dish) => dish.freshness <= 0.02);
    for (const dish of stale) {
      discardDish(state, dish.id);
      events.push({ type: 'dish_stale', dishId: dish.id, message: `${dish.name} straciło świeżość...` });
    }
    if (state.tickInDay >= DAY_LENGTH) {
      events.push(...advanceDay(state, rng));
    }
  }
  syncRng(state, rng);
  for (const event of events) {
    if (event.message) logEvent(state, event.type, event.message);
  }
  return events;
}

export function advanceDay(state, rng) {
  const events = [];
  state.stats.bestDayEarnings = Math.max(state.stats.bestDayEarnings, state.stats.earnedToday);
  const spoiled = spoilExpired(state);
  const spoiledTotal = Object.values(spoiled).reduce((a, b) => a + b, 0);
  if (spoiledTotal > 0) events.push({ type: 'spoiled', message: `zepsuło się składników: ${spoiledTotal}` });
  const costs = chargeDailyCosts(state);
  const interest = applyDailyInterest(state);
  events.push({ type: 'day_costs', message: `koszty dnia: ${costs.total}${interest ? `, odsetki ${interest}` : ''}` });
  for (const customer of state.customers) state.stats.customersLeft += 1;
  state.customers = [];
  if (state.dishes.length) events.push({ type: 'day_dishes_discarded', message: `koniec dnia: nieserwowane gotowe dania (${state.dishes.length}) znikają z półki.` });
  for (const dish of state.dishes) state.stats.wasted += 1;
  state.dishes = [];
  state.cooking = [];
  state.day += 1;
  state.tickInDay = 0;
  state.season = seasonForDay(state.day);
  state.weather = pickWeather(rng, state.season);
  state.stats.earnedToday = 0;
  driftMarket(state, rng);
  const festival = festivalForDay(state.day, rng);
  if (festival) {
    startFestival(state, festival.id);
    events.push({ type: 'festival_start', message: `dziś ${state.festival.name}! ✿` });
  } else if (state.festival) {
    endFestival(state);
    events.push({ type: 'festival_end', message: 'festiwal się skończył, latarnie gasną powoli' });
  }
  if (state.coins < -200) {
    state.gameOver = true;
    events.push({ type: 'game_over', message: 'chmurka odpływa... brak monet' });
  }
  events.push({ type: 'new_day', message: `dzień ${state.day}, ${state.season}, ${state.weather.name}` });
  return events;
}

export function serve(state, customerId, dishId) {
  const rng = rngFromState(state);
  const result = serveDishToCustomer(state, customerId, dishId, rng);
  const levelUps = recordServeStats(state, result);
  let stamps = 0;
  if (result.stampEarned) {
    stamps = awardStamps(state, result.dish.grade === 'S' ? 2 : 1, result.dish.stampShape);
  }
  syncRng(state, rng);
  logEvent(state, 'served', `${result.customer.name} dostał ${result.dish.name} (${result.dish.grade}), +${result.payment.total} monet${stamps ? `, pieczątka x${stamps}` : ''}`);
  return { ...result, levelUps, stampsAwarded: stamps };
}

export function cookForCustomer(state, customerId) {
  const customer = state.customers.find((c) => c.id === customerId);
  requireCondition(customer, 'no_customer', `brak gościa: ${customerId}`);
  return startCookingJob(state, customer.orderRecipeId, { customerId });
}

export function applyAction(state, action) {
  requireCondition(action && typeof action.type === 'string', 'bad_action', 'akcja musi mieć type');
  const rng = rngFromState(state);
  let result;
  switch (action.type) {
    case 'tick': result = tickGame(state, action.dt ?? 1); break;
    case 'buy': result = buyIngredient(state, action.ingredientId, action.qty); break;
    case 'sell': result = sellIngredient(state, action.ingredientId, action.qty); break;
    case 'cook': result = startCookingJob(state, action.recipeId, { customerId: action.customerId ?? null, autoTemp: action.autoTemp }); break;
    case 'cook_for': result = cookForCustomer(state, action.customerId); break;
    case 'finish': result = finishCookingJob(state, action.jobId); break;
    case 'serve': result = serve(state, action.customerId, action.dishId); break;
    case 'greet': result = greetCustomer(state, action.customerId); break;
    case 'spawn': result = spawnCustomer(state, rng, { archetypeId: action.archetypeId, recipeId: action.recipeId }); syncRng(state, rng); break;
    case 'set_temp': result = setStationTemp(state, action.stationId, action.temp); break;
    case 'flip': result = flipJob(state, action.jobId); break;
    case 'stir': result = stirJob(state, action.jobId); break;
    case 'discard': result = discardDish(state, action.dishId); break;
    case 'upgrade': result = buyUpgrade(state, action.upgradeId); break;
    case 'repair': result = repairStation(state, action.stationId); break;
    case 'price': result = setMenuPriceAdjustment(state, action.recipeId, action.factor); break;
    case 'claim_quest': result = claimQuest(state, action.questId); break;
    case 'claim_all': result = claimAllQuests(state); break;
    case 'festival': result = startFestival(state, action.festivalId); break;
    case 'loan': result = takeLoan(state, action.amount); break;
    case 'repay': result = repayLoan(state, action.amount); break;
    default: throw new Error(`unknown action: ${action.type}`);
  }
  state.actions.push({ tick: state.tick, ...action });
  return result;
}

export function gameSummary(state) {
  return {
    day: state.day,
    season: state.season,
    weather: state.weather.name,
    clock: formatClock(state.tickInDay),
    coins: state.coins,
    debt: state.debt,
    level: state.level,
    xp: state.xp,
    reputation: state.reputation,
    reputationTitle: reputationTitle(state.reputation),
    seats: state.seats,
    customers: state.customers.length,
    cooking: state.cooking.length,
    dishesReady: state.dishes.length,
    stamps: state.stamps.total,
    festival: state.festival ? state.festival.name : null,
    served: state.stats.served,
    perfect: state.stats.perfect,
    earned: state.stats.earned,
    gameOver: state.gameOver,
  };
}

export function score(state) {
  const avgStars = state.stats.served ? state.stats.starsTotal / state.stats.served : 0;
  return Math.round(
    state.coins
    + state.level * 120
    + state.stamps.total * 25
    + state.reputation * 4
    + state.stats.served * 8
    + state.stats.perfect * 30
    + avgStars * 40
    - state.debt
    - state.stats.customersLeft * 15,
  );
}

export function snapshot(state) {
  const copy = JSON.parse(JSON.stringify(state));
  delete copy.actions;
  return copy;
}

export function recipeName(recipeId) {
  return recipe(recipeId).name;
}
