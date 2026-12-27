import { CUSTOMER_ARCHETYPES, RECIPES, ARCHETYPE_BY_ID, GREETINGS, recipe } from './data.mjs';
import { menuPrice } from './economy.mjs';
import { dishEffectiveQuality } from './kitchen.mjs';
import { clamp, requireCondition, round2 } from './util.mjs';

const NAMES = [
  'Momo', 'Sora', 'Hina', 'Yuki', 'Aoi', 'Ren', 'Kiko', 'Nana', 'Poko', 'Mimi',
  'Taro', 'Umi', 'Fuyu', 'Haru', 'Natsu', 'Aki', 'Suzu', 'Piyo', 'Mochi', 'Anko',
  'Kuma', 'Usagi', 'Neko', 'Shika', 'Tori', 'Kaeru', 'Kame', 'Hoshi', 'Tsuki', 'Kumo',
];

export function archetypeWeights(state) {
  return CUSTOMER_ARCHETYPES.map((arch) => {
    let weight = 1;
    if (arch.id === 'deer_guest') weight = state.festival?.id === 'deer_visit' ? 4 : 0.55 + (state.upgrades.deer_cushion ?? 0) * 0.35;
    if (arch.id === 'frog_rain' && state.weather.id === 'rainy') weight = 3;
    if (arch.id === 'cloud_watcher' && state.weather.id === 'cloudy') weight = 2.4;
    if (arch.id === 'star_gazer' && state.tickInDay > 420) weight = 2.2;
    if (arch.id === 'sleepy_student' && state.tickInDay < 120) weight = 2;
    if (arch.kind !== 'human') weight *= 0.8;
    return { value: arch, weight };
  });
}

export function chooseOrder(state, rng, arch) {
  const available = RECIPES.filter((r) => r.unlockLevel <= state.level);
  const entries = available.map((def) => {
    let weight = 1;
    for (const tag of def.tags) {
      if (arch.likes.includes(tag)) weight += 2.2;
    }
    if (state.festival && def.tags.some((t) => state.festival.boostTags.includes(t))) weight += 2.5;
    if (state.weather.id === 'rainy' && def.tags.includes('warm')) weight += 1.4;
    if (state.weather.id === 'sunny' && def.tags.includes('cold')) weight += 1.4;
    if (state.weather.id === 'snowy' && def.tags.includes('warm')) weight += 1.8;
    const price = menuPrice(state, def.id);
    weight *= clamp(30 / Math.max(8, price), 0.35, 1.6);
    if (def.id === 'sata_andagi') weight += 1.6;
    return { value: def, weight };
  });
  return rng.weighted(entries);
}

export function spawnCustomer(state, rng, options = {}) {
  requireCondition(state.customers.length < state.seats, 'no_seats', 'brak wolnych stolików');
  const arch = options.archetypeId
    ? ARCHETYPE_BY_ID.get(options.archetypeId)
    : rng.weighted(archetypeWeights(state));
  requireCondition(arch, 'no_archetype', `nieznany gość: ${options.archetypeId}`);
  const order = options.recipeId ? recipe(options.recipeId) : chooseOrder(state, rng, arch);
  const awning = state.upgrades.awning ?? 0;
  const patience = Math.round(
    arch.basePatience * state.weather.patience * (1 + awning * 0.12) * rng.range(0.85, 1.2),
  );
  const regular = state.regulars[arch.id] ?? { visits: 0, happiness: 0 };
  const customer = {
    id: `cust-${state.nextId++}`,
    archetypeId: arch.id,
    name: arch.id === 'deer_guest' ? 'jelonek-gość' : rng.pick(NAMES),
    kind: arch.kind,
    face: arch.face,
    orderRecipeId: order.id,
    orderName: order.name,
    patience,
    maxPatience: patience,
    mood: clamp(0.65 + regular.happiness * 0.01, 0.3, 1),
    arrivedTick: state.tick,
    greeted: false,
    tipFactor: arch.tipFactor,
    likes: [...arch.likes],
    regularVisits: regular.visits,
    greeting: rng.pick(GREETINGS),
  };
  state.customers.push(customer);
  state.stats.customersArrived += 1;
  return customer;
}

export function customerById(state, customerId) {
  const customer = state.customers.find((c) => c.id === customerId);
  requireCondition(customer, 'no_customer', `brak gościa: ${customerId}`);
  return customer;
}

export function greetCustomer(state, customerId) {
  const customer = customerById(state, customerId);
  if (!customer.greeted) {
    customer.greeted = true;
    customer.mood = clamp(customer.mood + 0.08, 0, 1);
    customer.patience += 25;
    customer.maxPatience += 25;
  }
  return customer;
}

export function patienceRatio(customer) {
  return clamp(customer.patience / Math.max(1, customer.maxPatience), 0, 1);
}

export function moodLabel(customer) {
  const ratio = patienceRatio(customer);
  if (ratio > 0.75) return 'spokojnie marzy';
  if (ratio > 0.5) return 'czeka z uśmiechem';
  if (ratio > 0.3) return 'trochę się wierci';
  if (ratio > 0.12) return 'patrzy na zegar';
  return 'prawie wychodzi...';
}

export function tickCustomers(state, dt = 1) {
  const events = [];
  const staying = [];
  for (const customer of state.customers) {
    customer.patience -= dt;
    const ratio = patienceRatio(customer);
    customer.mood = clamp(customer.mood - dt * (ratio < 0.3 ? 0.0012 : 0.00025), 0, 1);
    if (customer.patience <= 0) {
      state.stats.customersLeft += 1;
      state.reputation = clamp(state.reputation - 2.5, 0, 100);
      events.push({
        type: 'customer_left',
        customerId: customer.id,
        archetypeId: customer.archetypeId,
        message: `${customer.name} wyszedł bez ${customer.orderName}...`,
      });
    } else {
      staying.push(customer);
    }
  }
  state.customers = staying;
  return events;
}

export function evaluateDishForCustomer(state, customer, dish) {
  const def = recipe(dish.recipeId);
  const correct = dish.recipeId === customer.orderRecipeId;
  const sharedTags = def.tags.filter((tag) => customer.likes.includes(tag)).length;
  const quality = dishEffectiveQuality(dish);
  const waitRatio = 1 - patienceRatio(customer);
  let satisfaction = quality * 0.62 + (correct ? 0.3 : -0.18) + sharedTags * 0.035;
  satisfaction += customer.mood * 0.08 - waitRatio * 0.12;
  if (customer.archetypeId === 'deer_guest' && def.tags.includes('sweet')) satisfaction += 0.06;
  satisfaction = clamp(round2(satisfaction), 0, 1);
  const stars = satisfaction >= 0.9 ? 5 : satisfaction >= 0.75 ? 4 : satisfaction >= 0.58 ? 3 : satisfaction >= 0.4 ? 2 : 1;
  return { correct, quality: round2(quality), satisfaction, stars, sharedTags };
}

export function computePayment(state, customer, dish, evaluation, rng) {
  const base = menuPrice(state, dish.recipeId);
  const qualityFactor = 0.55 + evaluation.quality * 0.75;
  const correctFactor = evaluation.correct ? 1 : 0.45;
  let amount = Math.round(base * qualityFactor * correctFactor);
  let tip = 0;
  if (evaluation.satisfaction >= 0.72) {
    const deerBonus = customer.archetypeId === 'deer_guest' ? 1 + (state.upgrades.deer_cushion ?? 0) * 0.25 : 1;
    tip = Math.round(amount * 0.22 * customer.tipFactor * deerBonus * rng.range(0.7, 1.3));
  }
  if (evaluation.satisfaction < 0.35) amount = Math.max(1, Math.round(amount * 0.5));
  return { amount, tip, total: amount + tip, basePrice: base };
}

export function serveDishToCustomer(state, customerId, dishId, rng) {
  const customer = customerById(state, customerId);
  const dishIndex = state.dishes.findIndex((d) => d.id === dishId);
  requireCondition(dishIndex >= 0, 'no_dish', `brak dania: ${dishId}`);
  const [dish] = state.dishes.splice(dishIndex, 1);
  const evaluation = evaluateDishForCustomer(state, customer, dish);
  const payment = computePayment(state, customer, dish, evaluation, rng);
  state.coins += payment.total;
  state.stats.served += 1;
  state.stats.earned += payment.total;
  state.stats.earnedToday += payment.total;
  state.stats.tips += payment.tip;
  state.stats.starsTotal += evaluation.stars;
  if (evaluation.correct) state.stats.correctOrders += 1;
  const reputationDelta = (evaluation.satisfaction - 0.55) * 6;
  state.reputation = clamp(round2(state.reputation + reputationDelta), 0, 100);
  const regular = state.regulars[customer.archetypeId] ?? { visits: 0, happiness: 0 };
  regular.visits += 1;
  regular.happiness = round2(clamp(regular.happiness + (evaluation.satisfaction - 0.5) * 2, -5, 10));
  state.regulars[customer.archetypeId] = regular;
  state.customers = state.customers.filter((c) => c.id !== customerId);
  const stampEarned = evaluation.stars >= 4 || (dish.grade === 'S' && evaluation.correct);
  return { customer, dish, evaluation, payment, stampEarned, reputationDelta: round2(reputationDelta) };
}

export function customerSummary(state) {
  return state.customers.map((customer) => ({
    id: customer.id,
    name: customer.name,
    archetypeId: customer.archetypeId,
    face: customer.face,
    orderRecipeId: customer.orderRecipeId,
    orderName: customer.orderName,
    patience: Math.max(0, Math.round(customer.patience)),
    patienceRatio: round2(patienceRatio(customer)),
    mood: moodLabel(customer),
    greeted: customer.greeted,
  }));
}

export function mostUrgentCustomer(state) {
  if (!state.customers.length) return null;
  return [...state.customers].sort((a, b) => patienceRatio(a) - patienceRatio(b))[0];
}

export function ordersWaiting(state) {
  const counts = {};
  for (const customer of state.customers) {
    counts[customer.orderRecipeId] = (counts[customer.orderRecipeId] ?? 0) + 1;
  }
  return counts;
}
