import { ARCHETYPES, getArchetype, getRecipe, recipeCuteness, recipeSweetness } from "./catalog.mjs";
import { clamp, roundMoney } from "./rng.mjs";
const FIRST_NAMES = ["Aoi", "Mika", "Yui", "Hana", "Sora", "Rin", "Momo", "Kiko", "Nana", "Yuki", "Ami", "Saki", "Mei", "Riko", "Chiyo", "Piko", "Mimi", "Noa", "Ema", "Lila", "Zosia", "Maja", "Ola", "Kasia", "Ania", "Basia", "Iga", "Nela", "Pola", "Tosia"];
const MOODS = ["senna", "radosna", "ciekawa", "spokojna", "rozmarzona", "głodna", "zachwycona", "nieśmiała"];
const WISHES = ["chmurka na latte", "ciepłe sata andagi", "pieczątka jelonek", "miejsce przy oknie", "różowy deser", "spokojny kącik", "słodka niespodzianka", "zdjęcie z pluszakiem"];
export function createCustomer(rng, id, context = {}) {
  const weights = ARCHETYPES.map((archetype) => {
    let weight = 10;
    if (context.festivalTag && archetype.tags.includes(context.festivalTag)) weight += 14;
    if (context.jelonekPresent && archetype.id === "jelonek-fan") weight += 22;
    if (context.weatherId === "rainy" && archetype.id === "writer") weight += 8;
    if (context.weatherId === "sunny" && archetype.id === "tourist") weight += 8;
    if (context.hour >= 15 && archetype.id === "student") weight += 10;
    if (context.hour <= 10 && archetype.id === "office") weight += 10;
    return { value: archetype, weight };
  });
  const archetype = rng.weighted(weights);
  const name = rng.pick(FIRST_NAMES);
  const budget = roundMoney(Math.max(6, rng.gaussian(archetype.budget, archetype.budget * 0.22)));
  const patience = Math.max(4, Math.round(rng.gaussian(archetype.patience, 4)));
  return {
    id,
    name,
    archetypeId: archetype.id,
    archetypeName: archetype.name,
    budget,
    patience,
    patienceLeft: patience,
    sweet: clamp(rng.gaussian(archetype.sweet, 0.14), 0, 1),
    cute: clamp(rng.gaussian(archetype.cute, 0.14), 0, 1),
    tipRate: clamp(rng.gaussian(archetype.tip, 0.03), 0, 0.35),
    tags: [...archetype.tags],
    mood: rng.pick(MOODS),
    moodValue: clamp(rng.gaussian(context.moodBonus ?? 0, 0.35), -1, 1),
    wish: rng.pick(WISHES),
    state: "arriving",
    seatId: null,
    orderId: null,
    waited: 0,
    servedAt: null,
    satisfaction: null,
    stampsEarned: 0,
    visits: context.returning && rng.chance(0.35) ? rng.int(2, 18) : 1,
    groupSize: rng.chance(0.22) ? rng.int(2, 4) : 1,
  };
}
export function customerFromArchetype(archetypeId, overrides = {}) {
  const archetype = getArchetype(archetypeId);
  return {
    id: overrides.id ?? `cust-${archetypeId}`,
    name: overrides.name ?? "Gość",
    archetypeId,
    archetypeName: archetype.name,
    budget: overrides.budget ?? archetype.budget,
    patience: overrides.patience ?? archetype.patience,
    patienceLeft: overrides.patience ?? archetype.patience,
    sweet: overrides.sweet ?? archetype.sweet,
    cute: overrides.cute ?? archetype.cute,
    tipRate: overrides.tipRate ?? archetype.tip,
    tags: overrides.tags ?? [...archetype.tags],
    mood: overrides.mood ?? "spokojna",
    moodValue: overrides.moodValue ?? 0,
    wish: overrides.wish ?? WISHES[0],
    state: "arriving",
    seatId: null,
    orderId: null,
    waited: 0,
    servedAt: null,
    satisfaction: null,
    stampsEarned: 0,
    visits: overrides.visits ?? 1,
    groupSize: overrides.groupSize ?? 1,
  };
}
export function tickPatience(customer, minutes = 1, comfort = 0) {
  if (customer.state === "served" || customer.state === "left" || customer.state === "eating") return customer;
  customer.waited += minutes;
  const drain = minutes * clamp(1 - comfort * 0.02, 0.55, 1.2);
  customer.patienceLeft = Math.max(0, customer.patienceLeft - drain);
  if (customer.patienceLeft <= 0 && customer.state !== "eating") customer.state = "leaving";
  else if (customer.patienceLeft < customer.patience * 0.3) customer.mood = "niecierpliwa";
  return customer;
}
export function patienceRatio(customer) {
  return customer.patience ? clamp(customer.patienceLeft / customer.patience, 0, 1) : 0;
}
export function satisfactionFor(customer, recipeId, price, waitMinutes, context = {}) {
  const recipe = getRecipe(recipeId);
  let score = 3.02;
  score += (1 - Math.abs(recipeSweetness(recipe) - customer.sweet)) * 0.42;
  score += (1 - Math.abs(recipeCuteness(recipe) - customer.cute)) * 0.38;
  for (const tag of customer.tags) if (recipe.tags.includes(tag)) score += 0.11;
  if (context.festivalTag && recipe.tags.includes(context.festivalTag)) score += 0.35;
  if (context.jelonekPresent) score += recipe.tags.includes("jelonek") ? 0.3 : 0.1;
  if (context.decorCute) score += clamp(context.decorCute / 170, 0, 0.45);
  if (context.comfort) score += clamp(context.comfort / 220, 0, 0.35);
  score -= clamp(waitMinutes / Math.max(6, customer.patience), 0, 1.6) * 0.9;
  score -= Math.max(0, price - customer.budget * 0.72) * 0.055;
  if (price <= customer.budget * 0.45) score += 0.18;
  score += customer.moodValue * 0.35;
  if (context.wrongOrder) score -= 1.4;
  if (context.coldFood) score -= 0.7;
  if (context.stampGiven) score += 0.11;
  return Math.round(clamp(score, 0.5, 5) * 100) / 100;
}
export function tipFor(customer, price, satisfaction) {
  const satFactor = clamp((satisfaction - 2.4) / 2.6, 0, 1.25);
  const loyalty = customer.visits > 5 ? 1.18 : 1;
  return roundMoney(price * customer.tipRate * satFactor * loyalty);
}
export function willReturn(customer, satisfaction, rng) {
  let probability = 0.18 + satisfaction * 0.13;
  if (customer.visits > 3) probability += 0.12;
  if (satisfaction >= 4.6) probability += 0.14;
  if (satisfaction < 2.5) probability -= 0.16;
  return rng.chance(clamp(probability, 0.02, 0.96));
}
export function reviewText(customer, recipeId, satisfaction, rng) {
  const recipe = getRecipe(recipeId);
  const happy = [
    `${recipe.name} smakowało jak mała chmurka. wrócę po pieczątkę!`,
    `jelonek przy stoliku i ${recipe.name}... dzień uratowany (´▽\`)`,
    `miękko, słodko, spokojnie. ${recipe.name} polecam.`,
    `sata andagi pachniały domem i Okinawą.`,
  ];
  const mid = [
    `${recipe.name} było okej, trochę czekałam.`,
    `ładne miejsce, smak delikatny. może następnym razem więcej chmurki.`,
    `przyjemnie, choć kolejka rosła jak ciasto.`,
  ];
  const sad = [
    `czekałam za długo, a ${recipe.name} wystygło.`,
    `ładnie tu, ale obsługa się pogubiła.`,
    `chciałam pieczątkę, dostałam tylko czekanie...`,
  ];
  if (satisfaction >= 4.2) return rng.pick(happy);
  if (satisfaction >= 3.1) return rng.pick(mid);
  return rng.pick(sad);
}
export function queuePriority(customer) {
  let priority = customer.waited * 1.5;
  priority += (1 - patienceRatio(customer)) * 22;
  if (customer.archetypeId === "child") priority += 5;
  if (customer.groupSize > 1) priority += customer.groupSize;
  if (customer.visits > 8) priority += 3;
  return priority;
}
export function sortQueue(customers) {
  return [...customers].sort((a, b) => queuePriority(b) - queuePriority(a) || String(a.id).localeCompare(String(b.id)));
}
export function arrivalCount(rng, context = {}) {
  let base = context.base ?? 34;
  base *= context.traffic ?? 1;
  base *= context.weatherTraffic ?? 1;
  base *= context.reputationFactor ?? 1;
  if (context.weekend) base *= 1.28;
  if (context.festival) base *= context.festival.traffic;
  if (context.jelonekPresent) base *= 1.22;
  const noisy = rng.gaussian(base, Math.sqrt(Math.max(1, base)) * 1.35);
  return Math.max(0, Math.round(noisy));
}
export function hourlyDistribution(total, rng) {
  const weights = [0.55, 0.8, 1.05, 1.25, 1.45, 1.2, 0.9, 1.05, 1.3, 1.1, 0.75, 0.45];
  const sum = weights.reduce((a, b) => a + b, 0);
  const hours = weights.map((weight, index) => ({ hour: 8 + index, expected: (total * weight) / sum, count: 0 }));
  for (let i = 0; i < total; i += 1) {
    const chosen = rng.weighted(hours.map((h, idx) => ({ value: idx, weight: h.expected + 0.01 })));
    hours[chosen].count += 1;
  }
  return hours;
}
export function segmentCustomers(customers) {
  const segments = {};
  for (const customer of customers) {
    const key = customer.archetypeId;
    segments[key] = segments[key] ?? { count: 0, served: 0, left: 0, satisfactionSum: 0, satisfactionCount: 0, spend: 0 };
    segments[key].count += 1;
    if (customer.state === "served" || customer.state === "eating" || customer.state === "done") segments[key].served += 1;
    if (customer.state === "left" || customer.state === "leaving") segments[key].left += 1;
    if (customer.satisfaction !== null && customer.satisfaction !== undefined) {
      segments[key].satisfactionSum += customer.satisfaction;
      segments[key].satisfactionCount += 1;
    }
    segments[key].spend += customer.spent ?? 0;
  }
  for (const segment of Object.values(segments)) {
    segment.averageSatisfaction = segment.satisfactionCount ? segment.satisfactionSum / segment.satisfactionCount : null;
    segment.averageSpend = segment.count ? roundMoney(segment.spend / segment.count) : 0;
  }
  return segments;
}
export function loyaltyTier(visits, stamps = 0) {
  const points = visits * 2 + stamps;
  if (points >= 60) return { id: "cloud-friend", name: "przyjaciółka chmurek", discount: 0.12, stampBonus: 2 };
  if (points >= 36) return { id: "jelonek-friend", name: "przyjaciółka jelonek", discount: 0.08, stampBonus: 1 };
  if (points >= 18) return { id: "regular", name: "stała gościni", discount: 0.05, stampBonus: 1 };
  if (points >= 6) return { id: "known", name: "znana twarz", discount: 0.02, stampBonus: 0 };
  return { id: "new", name: "nowa gościni", discount: 0, stampBonus: 0 };
}
export function createStampCard(customerId) {
  return { customerId, stamps: 0, totalStamps: 0, rewardsClaimed: 0, history: [] };
}
export function addStamps(card, count, reason = "purchase", day = 1) {
  const before = card.stamps;
  card.stamps += count;
  card.totalStamps += count;
  card.history.push({ day, count, reason, before, after: card.stamps });
  const rewards = Math.floor(card.stamps / 8);
  return { stamps: card.stamps, rewardsReady: rewards };
}
export function claimStampReward(card, day = 1) {
  if (card.stamps < 8) return { ok: false, reason: "not-enough", stamps: card.stamps };
  card.stamps -= 8;
  card.rewardsClaimed += 1;
  card.history.push({ day, count: -8, reason: "reward", after: card.stamps });
  return { ok: true, reward: "free-sata-andagi", stamps: card.stamps };
}
export function stampCardView(card) {
  const slots = [];
  for (let i = 0; i < 8; i += 1) slots.push(i < (card.stamps % 8) || card.stamps >= 8 ? "●" : "○");
  return slots.join(" ");
}
export function estimateLifetimeValue(customer, averageSpend = 12) {
  const tier = loyaltyTier(customer.visits, customer.stampsEarned ?? 0);
  const retention = clamp(0.35 + customer.visits * 0.035 + (customer.satisfaction ?? 3.6) * 0.07, 0, 0.95);
  const expectedVisits = retention / Math.max(0.05, 1 - retention);
  return {
    tier: tier.id,
    retention: Math.round(retention * 1000) / 1000,
    expectedVisits: Math.round(expectedVisits * 10) / 10,
    value: roundMoney(expectedVisits * averageSpend * (1 - tier.discount)),
  };
}
export function churnRisk(customer, daysSinceVisit = 0) {
  let risk = 0.42;
  risk += daysSinceVisit * 0.012;
  risk -= customer.visits * 0.018;
  if (customer.satisfaction !== null && customer.satisfaction !== undefined) risk -= (customer.satisfaction - 3) * 0.09;
  if (customer.state === "left") risk += 0.28;
  return clamp(Math.round(risk * 1000) / 1000, 0.01, 0.98);
}
export function groupOrderPlan(customers, menuPrices = {}) {
  const totalBudget = customers.reduce((acc, c) => acc + c.budget, 0);
  const avgSweet = customers.reduce((acc, c) => acc + c.sweet, 0) / Math.max(1, customers.length);
  const avgCute = customers.reduce((acc, c) => acc + c.cute, 0) / Math.max(1, customers.length);
  return {
    size: customers.length,
    totalBudget: roundMoney(totalBudget),
    perPerson: roundMoney(totalBudget / Math.max(1, customers.length)),
    avgSweet: Math.round(avgSweet * 100) / 100,
    avgCute: Math.round(avgCute * 100) / 100,
    suggestedMaxPrice: roundMoney(Math.min(...customers.map((c) => c.budget)) * 0.9),
    menuItemsConsidered: Object.keys(menuPrices).length,
  };
}
