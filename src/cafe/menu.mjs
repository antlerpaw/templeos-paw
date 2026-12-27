import { RECIPES, getRecipe, recipeCuteness, recipeIngredientCost, recipeSweetness } from "./catalog.mjs";
import { clamp, roundMoney } from "./rng.mjs";
export function createMenu(level = 1) {
  const items = {};
  for (const recipe of RECIPES) {
    items[recipe.id] = {
      recipeId: recipe.id,
      price: recipe.price,
      available: recipe.level <= level,
      featured: recipe.tags.includes("signature"),
      discount: 0,
      sold: 0,
      revenue: 0,
      ratingSum: 0,
      ratingCount: 0,
    };
  }
  return { level, items, specials: [], history: [] };
}
export function menuItem(menu, recipeId) {
  const item = menu.items[recipeId];
  if (!item) throw new RangeError(`menu missing ${recipeId}`);
  return item;
}
export function effectivePrice(menu, recipeId, context = {}) {
  const item = menuItem(menu, recipeId);
  const recipe = getRecipe(recipeId);
  let price = item.price;
  price *= 1 - clamp(item.discount, 0, 0.6);
  if (context.festivalTag && recipe.tags.includes(context.festivalTag)) {
    price *= context.festivalBonus ?? 1.15;
  }
  if (context.happyHour) price *= 0.85;
  if (context.stampReward) price *= 0.5;
  if (context.jelonekPresent && recipe.tags.includes("jelonek")) price *= 1.1;
  return roundMoney(Math.max(0.5, price));
}
export function setPrice(menu, recipeId, price) {
  const recipe = getRecipe(recipeId);
  const floor = recipeIngredientCost(recipe) * 1.15;
  const ceiling = recipe.price * 2.4;
  const item = menuItem(menu, recipeId);
  const before = item.price;
  item.price = roundMoney(clamp(price, floor, ceiling));
  menu.history.push({ type: "price", recipeId, before, after: item.price });
  return item.price;
}
export function adjustPrice(menu, recipeId, percent) {
  const item = menuItem(menu, recipeId);
  return setPrice(menu, recipeId, item.price * (1 + percent));
}
export function setDiscount(menu, recipeId, discount) {
  const item = menuItem(menu, recipeId);
  item.discount = clamp(discount, 0, 0.6);
  menu.history.push({ type: "discount", recipeId, discount: item.discount });
  return item.discount;
}
export function setAvailable(menu, recipeId, available) {
  const item = menuItem(menu, recipeId);
  item.available = Boolean(available);
  return item.available;
}
export function setFeatured(menu, recipeId, featured = true) {
  const item = menuItem(menu, recipeId);
  item.featured = Boolean(featured);
  return item.featured;
}
export function unlockForLevel(menu, level) {
  menu.level = Math.max(menu.level, level);
  const unlocked = [];
  for (const recipe of RECIPES) {
    if (recipe.level <= level && !menu.items[recipe.id].available) {
      menu.items[recipe.id].available = true;
      unlocked.push(recipe.id);
    }
  }
  if (unlocked.length) menu.history.push({ type: "unlock", level, unlocked });
  return unlocked;
}
export function availableRecipes(menu, inventory = null) {
  return RECIPES.filter((recipe) => {
    if (!menu.items[recipe.id].available) return false;
    if (!inventory) return true;
    return canCook(recipe.id, inventory);
  });
}
export function canCook(recipeId, inventory, servings = 1) {
  const recipe = getRecipe(recipeId);
  const stock = inventory.stock ?? inventory;
  for (const [id, qty] of Object.entries(recipe.needs)) {
    if ((stock[id] ?? 0) < qty * servings) return false;
  }
  return true;
}
export function maxServings(recipeId, inventory) {
  const recipe = getRecipe(recipeId);
  const stock = inventory.stock ?? inventory;
  let best = Infinity;
  for (const [id, qty] of Object.entries(recipe.needs)) {
    best = Math.min(best, Math.floor((stock[id] ?? 0) / qty));
  }
  return Number.isFinite(best) ? best : 0;
}
export function missingIngredients(recipeId, inventory, servings = 1) {
  const recipe = getRecipe(recipeId);
  const stock = inventory.stock ?? inventory;
  const missing = {};
  for (const [id, qty] of Object.entries(recipe.needs)) {
    const need = qty * servings;
    const have = stock[id] ?? 0;
    if (have < need) missing[id] = need - have;
  }
  return missing;
}
export function recordSale(menu, recipeId, price, rating = null) {
  const item = menuItem(menu, recipeId);
  item.sold += 1;
  item.revenue = roundMoney(item.revenue + price);
  if (rating !== null && rating !== undefined) {
    item.ratingSum += clamp(rating, 0, 5);
    item.ratingCount += 1;
  }
  return item;
}
export function averageRating(menu, recipeId) {
  const item = menuItem(menu, recipeId);
  return item.ratingCount ? item.ratingSum / item.ratingCount : null;
}
export function popularityScore(menu, recipeId) {
  const item = menuItem(menu, recipeId);
  const recipe = getRecipe(recipeId);
  const rating = averageRating(menu, recipeId) ?? 3.6;
  const salesPart = Math.log1p(item.sold) * 1.6;
  const cutePart = recipeCuteness(recipe) * 2.2;
  const featuredPart = item.featured ? 0.8 : 0;
  const discountPart = item.discount * 2;
  return salesPart + cutePart + featuredPart + discountPart + (rating - 3) * 0.7;
}
export function demandScore(menu, recipeId, customer = {}, context = {}) {
  const recipe = getRecipe(recipeId);
  const price = effectivePrice(menu, recipeId, context);
  const budget = customer.budget ?? 20;
  if (price > budget * 1.25) return -Infinity;
  let score = popularityScore(menu, recipeId);
  const sweetGap = Math.abs(recipeSweetness(recipe) - (customer.sweet ?? 0.55));
  score -= sweetGap * 2.4;
  const cuteGap = Math.abs(recipeCuteness(recipe) - (customer.cute ?? 0.7));
  score -= cuteGap * 1.5;
  for (const tag of customer.tags ?? []) {
    if (recipe.tags.includes(tag)) score += 1.1;
  }
  if (context.festivalTag && recipe.tags.includes(context.festivalTag)) score += 1.8;
  if (context.weatherTags) {
    for (const tag of context.weatherTags) {
      if (recipe.tags.includes(tag)) score += 0.55;
    }
  }
  if (context.jelonekPresent && recipe.tags.includes("jelonek")) score += 2.2;
  score -= Math.max(0, price - budget * 0.62) * 0.16;
  score += (customer.moodValue ?? 0) * 0.8;
  return score;
}
export function rankForCustomer(menu, customer, context = {}, inventory = null) {
  return availableRecipes(menu, inventory)
    .map((recipe) => ({ recipeId: recipe.id, score: demandScore(menu, recipe.id, customer, context), price: effectivePrice(menu, recipe.id, context) }))
    .filter((entry) => Number.isFinite(entry.score))
    .sort((a, b) => b.score - a.score || a.recipeId.localeCompare(b.recipeId));
}
export function chooseRecipe(menu, customer, rng, context = {}, inventory = null) {
  const ranked = rankForCustomer(menu, customer, context, inventory);
  if (!ranked.length) return null;
  const top = ranked.slice(0, Math.min(5, ranked.length));
  const minScore = Math.min(...top.map((entry) => entry.score));
  const entries = top.map((entry) => ({ value: entry.recipeId, weight: Math.exp(entry.score - minScore) }));
  return rng.weighted(entries);
}
export function addSpecial(menu, recipeId, days, discount = 0.15) {
  getRecipe(recipeId);
  const special = { recipeId, daysLeft: days, discount: clamp(discount, 0, 0.5) };
  menu.specials = menu.specials.filter((s) => s.recipeId !== recipeId);
  menu.specials.push(special);
  setDiscount(menu, recipeId, special.discount);
  setFeatured(menu, recipeId, true);
  return special;
}
export function tickSpecials(menu) {
  const expired = [];
  for (const special of menu.specials) {
    special.daysLeft -= 1;
    if (special.daysLeft <= 0) expired.push(special.recipeId);
  }
  menu.specials = menu.specials.filter((s) => s.daysLeft > 0);
  for (const recipeId of expired) setDiscount(menu, recipeId, 0);
  return expired;
}
export function comboSuggestions(menu, inventory = null) {
  const available = availableRecipes(menu, inventory);
  const drinks = available.filter((r) => r.tags.includes("drink"));
  const sweets = available.filter((r) => !r.tags.includes("drink"));
  const combos = [];
  for (const sweet of sweets) {
    for (const drink of drinks) {
      const shared = sweet.tags.filter((tag) => drink.tags.includes(tag));
      const cute = recipeCuteness(sweet) + recipeCuteness(drink);
      const price = effectivePrice(menu, sweet.id) + effectivePrice(menu, drink.id);
      combos.push({
        items: [sweet.id, drink.id],
        name: `${sweet.name} + ${drink.name}`,
        sharedTags: shared,
        score: shared.length * 1.4 + cute - price * 0.03,
        bundlePrice: roundMoney(price * 0.92),
      });
    }
  }
  return combos.sort((a, b) => b.score - a.score).slice(0, 12);
}
export function menuHealth(menu, inventory = null) {
  const available = availableRecipes(menu);
  const cookable = inventory ? availableRecipes(menu, inventory) : available;
  const margins = available.map((recipe) => {
    const price = effectivePrice(menu, recipe.id);
    return (price - recipeIngredientCost(recipe)) / price;
  });
  const avgMargin = margins.length ? margins.reduce((a, b) => a + b, 0) / margins.length : 0;
  const stations = {};
  for (const recipe of available) stations[recipe.station] = (stations[recipe.station] ?? 0) + 1;
  const soldTotal = Object.values(menu.items).reduce((acc, item) => acc + item.sold, 0);
  return {
    available: available.length,
    cookable: cookable.length,
    coverage: available.length ? cookable.length / available.length : 0,
    averageMargin: Math.round(avgMargin * 1000) / 1000,
    stations,
    soldTotal,
    featured: Object.values(menu.items).filter((i) => i.featured).length,
  };
}
export function recommendPrice(menu, recipeId, context = {}) {
  const recipe = getRecipe(recipeId);
  const item = menuItem(menu, recipeId);
  const cost = recipeIngredientCost(recipe);
  const rating = averageRating(menu, recipeId) ?? 3.8;
  let target = cost * 3.1;
  target *= 0.92 + recipeCuteness(recipe) * 0.22;
  target *= 0.9 + (rating / 5) * 0.28;
  if (item.sold > 40) target *= 1.08;
  if (item.sold === 0 && menu.history.length > 5) target *= 0.9;
  if (context.festivalTag && recipe.tags.includes(context.festivalTag)) target *= 1.12;
  if (context.competitorPrice) target = target * 0.65 + context.competitorPrice * 0.35;
  return roundMoney(clamp(target, cost * 1.4, recipe.price * 2));
}
export function applyRecommendedPrices(menu, context = {}) {
  const changes = [];
  for (const recipe of RECIPES) {
    if (!menu.items[recipe.id].available) continue;
    const before = menu.items[recipe.id].price;
    const after = setPrice(menu, recipe.id, recommendPrice(menu, recipe.id, context));
    if (before !== after) changes.push({ recipeId: recipe.id, before, after });
  }
  return changes;
}
export function bestSellers(menu, limit = 5) {
  return Object.values(menu.items)
    .sort((a, b) => b.sold - a.sold || b.revenue - a.revenue)
    .slice(0, limit)
    .map((item) => ({ recipeId: item.recipeId, sold: item.sold, revenue: item.revenue, rating: averageRating(menu, item.recipeId) }));
}
export function worstSellers(menu, limit = 5) {
  return Object.values(menu.items)
    .filter((item) => item.available)
    .sort((a, b) => a.sold - b.sold || a.revenue - b.revenue)
    .slice(0, limit)
    .map((item) => ({ recipeId: item.recipeId, sold: item.sold, revenue: item.revenue }));
}
export function validateCustomRecipe(candidate) {
  const errors = [];
  if (!candidate || typeof candidate !== "object") return { ok: false, errors: ["not object"] };
  if (!candidate.name || String(candidate.name).trim().length < 3) errors.push("name too short");
  if (!candidate.needs || Object.keys(candidate.needs).length === 0) errors.push("needs empty");
  if (!(candidate.price > 0)) errors.push("price");
  if (!(candidate.time > 0)) errors.push("time");
  let cost = 0;
  for (const [id, qty] of Object.entries(candidate.needs ?? {})) {
    try {
      cost += recipeIngredientCost({ needs: { [id]: qty } });
    } catch {
      errors.push(`unknown ingredient ${id}`);
    }
    if (!(qty > 0)) errors.push(`qty ${id}`);
  }
  if (cost >= (candidate.price ?? 0)) errors.push("unprofitable");
  const cute = candidate.needs ? recipeCuteness({ needs: candidate.needs, tags: candidate.tags ?? [] }) : 0;
  return { ok: errors.length === 0, errors, cost: roundMoney(cost), cuteness: Math.round(cute * 100) / 100 };
}
export function scoreCustomRecipe(candidate) {
  const validation = validateCustomRecipe(candidate);
  if (!validation.ok) return { score: 0, validation };
  const margin = (candidate.price - validation.cost) / candidate.price;
  const timeScore = clamp(1 - candidate.time / 30, 0, 1);
  const tagScore = Math.min(0.25, (candidate.tags?.length ?? 0) * 0.05);
  const score = validation.cuteness * 45 + margin * 35 + timeScore * 15 + tagScore * 20;
  return { score: Math.round(score * 10) / 10, validation, margin: Math.round(margin * 1000) / 1000 };
}
export function serializeMenu(menu) {
  return JSON.parse(JSON.stringify(menu));
}
export function deserializeMenu(data) {
  const menu = createMenu(data?.level ?? 1);
  if (!data?.items) return menu;
  for (const [id, item] of Object.entries(data.items)) {
    if (menu.items[id]) Object.assign(menu.items[id], item);
  }
  menu.specials = Array.isArray(data.specials) ? data.specials : [];
  menu.history = Array.isArray(data.history) ? data.history : [];
  return menu;
}
