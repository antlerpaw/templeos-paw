// customers.mjs - goscie, zamowienia, cierpliwosc, satysfakcja, napiwki i pieczatki.
import {
  ARCHETYPE_BY_ID,
  CUSTOMER_ARCHETYPES,
  RECIPE_BY_ID,
  RECIPES,
  STAMP_KINDS,
  recipesForLevel,
} from "./catalog.mjs";
import { effectiveItemGrade, effectiveItemScore } from "./oven.mjs";
import { clamp, clamp01, gradeAtLeast, gradeRank, round2 } from "./util.mjs";

let fallbackId = 1;

export function pickArchetype(rng, options = {}) {
  const entries = CUSTOMER_ARCHETYPES.map((arch) => {
    let weight = arch.weight;
    if (arch.id === "deer" && options.deerCorner) weight *= 2.4;
    if (options.festivalTag && arch.favTags.includes(options.festivalTag)) weight *= 1.6;
    if (options.weatherTag && arch.favTags.includes(options.weatherTag)) weight *= 1.3;
    if (options.reputation !== undefined && options.reputation < 25 && arch.minGrade === "A") weight *= 0.4;
    if (options.reputation !== undefined && options.reputation > 75 && arch.minGrade === "A") weight *= 1.5;
    return { value: arch, weight };
  });
  return rng.weightedPick(entries);
}

export function candidateRecipes(arch, options = {}) {
  const level = options.level ?? 1;
  const unlocked = recipesForLevel(level);
  const pool = unlocked.length ? unlocked : RECIPES.filter((r) => r.level === 1);
  return pool.map((recipe) => {
    let weight = 1;
    for (const tag of recipe.tags) {
      if (arch.favTags.includes(tag)) weight += 2.2;
    }
    if (options.festivalTag && recipe.tags.includes(options.festivalTag)) weight += 2.5;
    if (options.weatherTag && recipe.tags.includes(options.weatherTag)) weight += 1.2;
    if (recipe.price > arch.budget) weight *= 0.25;
    if (options.stockedRecipeIds && options.stockedRecipeIds.includes(recipe.id)) weight += 1.5;
    return { value: recipe, weight };
  });
}

export function makeOrder(rng, arch, options = {}) {
  const recipe = rng.weightedPick(candidateRecipes(arch, options));
  const qtyRoll = rng.next();
  let qty = 1;
  if (qtyRoll > 0.86) qty = 3;
  else if (qtyRoll > 0.62) qty = 2;
  if (arch.id === "tomo") qty = Math.max(qty, 2);
  if (recipe.price * qty > arch.budget * 1.6) qty = 1;
  const minGrade = options.minGrade ?? arch.minGrade;
  return {
    recipeId: recipe.id,
    recipeName: recipe.name,
    emoji: recipe.emoji,
    qty,
    served: 0,
    minGrade,
    maxPrice: Math.round(arch.budget / qty),
  };
}

export function createCustomer(rng, options = {}) {
  const arch = options.archetypeId
    ? ARCHETYPE_BY_ID[options.archetypeId]
    : pickArchetype(rng, options);
  if (!arch) throw new Error(`nieznany archetyp ${options.archetypeId}`);
  const patienceBonus = options.patienceBonus ?? 0;
  const weatherFactor = options.weatherPatience ?? 1;
  const jitter = rng.range(0.85, 1.2);
  const patience = Math.max(5, Math.round((arch.patience + patienceBonus) * weatherFactor * jitter));
  const customer = {
    id: options.id ?? `guest-${fallbackId++}`,
    archetypeId: arch.id,
    name: arch.name,
    emoji: arch.emoji,
    patience,
    patienceLeft: patience,
    waited: 0,
    tipFactor: arch.tip,
    budget: arch.budget,
    order: makeOrder(rng, arch, options),
    mood: "czekajaca",
    arrivedAtTick: options.tick ?? 0,
    comboEligible: true,
  };
  return customer;
}

export function patienceRatio(customer) {
  if (customer.patience <= 0) return 0;
  return clamp01(customer.patienceLeft / customer.patience);
}

export function patienceLabel(customer) {
  const ratio = patienceRatio(customer);
  if (ratio > 0.75) return "spokojnie czeka ☁️";
  if (ratio > 0.5) return "zerka na witryne";
  if (ratio > 0.28) return "przestepuje z nogi na noge";
  if (ratio > 0.1) return "prawie wychodzi!";
  return "zaraz zniknie za chmura";
}

export function tickCustomers(customers, minutes = 1) {
  const left = [];
  const staying = [];
  for (const customer of customers) {
    customer.waited += minutes;
    customer.patienceLeft -= minutes;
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

export function orderRemaining(customer) {
  return Math.max(0, customer.order.qty - customer.order.served);
}

export function orderComplete(customer) {
  return orderRemaining(customer) === 0;
}

export function itemMatchesOrder(customer, item) {
  if (!item) return false;
  if (item.recipeId !== customer.order.recipeId) return false;
  return true;
}

export function itemAcceptable(customer, item) {
  if (!itemMatchesOrder(customer, item)) return false;
  const grade = effectiveItemGrade(item);
  return gradeAtLeast(grade, customer.order.minGrade);
}

export function bestItemForOrder(customer, items) {
  const matching = items.filter((item) => itemMatchesOrder(customer, item));
  if (!matching.length) return null;
  const acceptable = matching.filter((item) => itemAcceptable(customer, item));
  const pool = acceptable.length ? acceptable : matching;
  return [...pool].sort((a, b) => effectiveItemScore(b) - effectiveItemScore(a))[0];
}

export function satisfactionFor(customer, item, options = {}) {
  const score = effectiveItemScore(item);
  const grade = effectiveItemGrade(item);
  const patience = patienceRatio(customer);
  const gradeBonus = (5 - gradeRank(grade)) * 4;
  const waitPenalty = (1 - patience) * 22;
  const price = options.price ?? item.price;
  const priceRatio = price / Math.max(1, customer.order.maxPrice);
  let pricePenalty = 0;
  if (priceRatio > 1) pricePenalty = (priceRatio - 1) * 30;
  if (priceRatio < 0.7) pricePenalty = -4;
  const happyBonus = (options.happyBonus ?? 0) * 20;
  const festivalBonus = options.festivalTag && RECIPE_BY_ID[item.recipeId]?.tags.includes(options.festivalTag) ? 5 : 0;
  const total = clamp(score * 0.72 + gradeBonus + patience * 14 - waitPenalty - pricePenalty + happyBonus + festivalBonus, 0, 100);
  return {
    total: round2(total),
    grade,
    score,
    patience: round2(patience),
    label: satisfactionLabel(total),
  };
}

export function satisfactionLabel(total) {
  if (total >= 90) return "zachwycona! 🌟";
  if (total >= 75) return "bardzo zadowolona 🌸";
  if (total >= 58) return "zadowolona 🍩";
  if (total >= 40) return "moze byc ☁️";
  if (total >= 22) return "rozczarowana 🥲";
  return "smutna chmurka 🌧️";
}

export function tipFor(customer, item, satisfaction, options = {}) {
  const price = options.price ?? item.price;
  // Quality already affects satisfaction. Don't compound grade and price bonuses again.
  const base = Math.min(price, RECIPE_BY_ID[item.recipeId]?.price ?? price) * 0.15 * customer.tipFactor;
  const moodFactor = clamp01((satisfaction.total - 45) / 55);
  const comboFactor = options.combo ? 1 + Math.min(0.5, options.combo * 0.05) : 1;
  const tip = base * moodFactor * comboFactor;
  return Math.max(0, Math.round(tip));
}

export function stampFor(rng, customer, satisfaction, options = {}) {
  // Pieczatki: zwykle za dobra obsluge, rzadkie za S / jelonka / festiwal.
  if (satisfaction.total < 55 && !options.force) return null;
  const roll = rng.next();
  const bonus = options.stampBonus ?? 0;
  if (satisfaction.grade === "S" && roll < 0.45 + bonus) return stampById("star");
  if (customer.archetypeId === "deer" && roll < 0.55 + bonus) return stampById("deer");
  if (options.festivalTag && roll < 0.3 + bonus) return stampById("sakura");
  if (itemIsSata(customer) && roll < 0.18 + bonus) return stampById("sata");
  if (roll < 0.5) return stampById("paw");
  return stampById("cloud");
}

function itemIsSata(customer) {
  const recipe = RECIPE_BY_ID[customer.order.recipeId];
  return Boolean(recipe && recipe.tags.includes("osaka"));
}

export function stampById(id) {
  return STAMP_KINDS.find((s) => s.id === id) || STAMP_KINDS[0];
}

export function serveOne(customer, item, rng, options = {}) {
  if (!itemMatchesOrder(customer, item)) {
    return { ok: false, reason: "zly-przepis", customer };
  }
  if (!itemAcceptable(customer, item) && !options.allowBelowGrade) {
    return {
      ok: false,
      reason: "za-niska-jakosc",
      wantedGrade: customer.order.minGrade,
      gotGrade: effectiveItemGrade(item),
      customer,
    };
  }
  const price = options.price ?? item.price;
  const satisfaction = satisfactionFor(customer, item, { ...options, price });
  const tip = tipFor(customer, item, satisfaction, options);
  customer.order.served += 1;
  const complete = orderComplete(customer);
  const stamp = complete ? stampFor(rng, customer, satisfaction, options) : null;
  customer.mood = complete ? "szczesliwa" : "czeka-na-reszte";
  return {
    ok: true,
    customer,
    item,
    price,
    tip,
    total: price + tip,
    satisfaction,
    complete,
    stamp,
    reputationDelta: reputationDelta(satisfaction, complete),
    xp: xpForServe(satisfaction, item),
  };
}

export function reputationDelta(satisfaction, complete) {
  let delta = (satisfaction.total - 60) / 18;
  if (complete) delta += 0.6;
  if (satisfaction.grade === "S") delta += 1.2;
  if (satisfaction.grade === "F") delta -= 2;
  return round2(clamp(delta, -4, 4));
}

export function reputationForLeaving(customer) {
  // Goscie, ktorzy wyszli z pustymi rekami, bola bardziej, jesli czekali dlugo.
  const waitedRatio = clamp01(customer.waited / Math.max(1, customer.patience));
  return round2(-(0.8 + waitedRatio * 1.7));
}

export function xpForServe(satisfaction, item) {
  const recipe = RECIPE_BY_ID[item.recipeId];
  const base = 4 + (recipe ? recipe.level * 2 : 0);
  const gradeBonus = (5 - gradeRank(satisfaction.grade)) * 2;
  return Math.round(base + gradeBonus + satisfaction.total / 25);
}

export function queueSummary(customers) {
  const byRecipe = {};
  let totalRemaining = 0;
  let urgent = 0;
  for (const customer of customers) {
    const remaining = orderRemaining(customer);
    totalRemaining += remaining;
    byRecipe[customer.order.recipeId] = (byRecipe[customer.order.recipeId] || 0) + remaining;
    if (patienceRatio(customer) < 0.3) urgent += 1;
  }
  return {
    guests: customers.length,
    totalRemaining,
    urgent,
    byRecipe,
    avgPatience: customers.length
      ? round2(customers.reduce((a, c) => a + patienceRatio(c), 0) / customers.length)
      : 1,
  };
}

export function mostWantedRecipe(customers) {
  const summary = queueSummary(customers);
  let best = null;
  for (const [recipeId, qty] of Object.entries(summary.byRecipe)) {
    if (!best || qty > best.qty) best = { recipeId, qty };
  }
  return best;
}

export function sortQueueForServing(customers) {
  // Najpierw ci, ktorzy zaraz wyjda; przy remisie dluzsze zamowienia.
  return [...customers].sort((a, b) => {
    const pa = patienceRatio(a);
    const pb = patienceRatio(b);
    if (pa !== pb) return pa - pb;
    return orderRemaining(b) - orderRemaining(a);
  });
}

export function customerLine(customer, rng) {
  const recipe = RECIPE_BY_ID[customer.order.recipeId];
  const ratio = patienceRatio(customer);
  const qtyText = customer.order.qty > 1 ? ` x${customer.order.qty}` : "";
  if (ratio < 0.25) return `${customer.emoji} ${customer.name}: jeszcze chwila i ide... ${recipe?.emoji ?? ""}${qtyText}`;
  const lines = [
    `${customer.emoji} ${customer.name}: poprosze ${recipe?.name ?? customer.order.recipeId}${qtyText} (˶ᵔᵕᵔ˶)`,
    `${customer.emoji} ${customer.name}: pachnie jak chmurka... ${recipe?.name ?? ""}${qtyText}`,
    `${customer.emoji} ${customer.name}: ${recipe?.emoji ?? "🍩"}${qtyText}, powoli, nie spieszy mi sie`,
  ];
  return rng ? rng.pick(lines) : lines[0];
}

export function forecastDemand(options = {}) {
  // Ile gosci spodziewac sie na godzine przy danej reputacji/pogodzie/festiwalu.
  const reputation = options.reputation ?? 50;
  const base = 3 + reputation / 22;
  const weather = options.weatherFootfall ?? 1;
  const festival = 1 + (options.festivalFootfall ?? 0);
  const sign = 1 + (options.footfallBonus ?? 0);
  const hour = options.hour ?? 12;
  let hourFactor = 1;
  if (hour < 7) hourFactor = 0.25;
  else if (hour < 10) hourFactor = 1.25;
  else if (hour < 14) hourFactor = 1.35;
  else if (hour < 18) hourFactor = 1.1;
  else if (hour < 21) hourFactor = 0.8;
  else hourFactor = 0.35;
  return round2(base * weather * festival * sign * hourFactor);
}

export function arrivalChancePerMinute(options = {}) {
  const perHour = forecastDemand(options);
  return clamp01(perHour / 60);
}
