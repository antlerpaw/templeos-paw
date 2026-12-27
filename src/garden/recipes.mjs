// Cooking (sata andagi first!), crafting, buffs and recipe discovery.
import { clamp, round2 } from "./rng.mjs";
import { addItem, consumeIngredients, countItem, hasIngredients } from "./economy.mjs";

function recipe(r) {
  return Object.freeze({ servings: 1, difficulty: 1, buff: null, ...r,
    ingredients: Object.freeze({ ...r.ingredients }) });
}

export const RECIPES = Object.freeze([
  recipe({ id: "sata-andagi", name: "sata andagi", glyph: "🍩", difficulty: 1,
    ingredients: { flour: 2, sugar: 1, egg: 1, oil: 1 }, servings: 4, price: 70,
    buff: { kind: "energy", amount: 30, days: 1 },
    text: "chrupiące na zewnątrz, miękkie w środku. jak chmurka." }),
  recipe({ id: "cloud-andagi", name: "sata andagi chmurowe", glyph: "☁️", difficulty: 3,
    ingredients: { flour: 2, sugar: 1, egg: 1, "crop:cloud-cotton": 1 }, servings: 4,
    price: 180, buff: { kind: "luck", amount: 0.2, days: 2 },
    text: "lekkie tak, że trzeba je trzymać za sznurek." }),
  recipe({ id: "sweet-potato-andagi", name: "andagi batatowe", glyph: "🍠", difficulty: 2,
    ingredients: { flour: 1, "crop:sweet-potato": 2, sugar: 1, oil: 1 }, servings: 4,
    price: 110, buff: { kind: "energy", amount: 45, days: 1 } }),
  recipe({ id: "spicy-andagi", name: "andagi chili", glyph: "🌶️", difficulty: 2,
    ingredients: { flour: 2, "crop:chili": 1, egg: 1, oil: 1 }, servings: 4, price: 105,
    buff: { kind: "speed", amount: 0.25, days: 1 } }),
  recipe({ id: "strawberry-jam", name: "dżem truskawkowy", glyph: "🍓", difficulty: 1,
    ingredients: { "crop:strawberry": 3, sugar: 2 }, servings: 2, price: 95,
    buff: { kind: "friendship", amount: 1.3, days: 2 } }),
  recipe({ id: "pumpkin-soup", name: "zupa dyniowa", glyph: "🎃", difficulty: 2,
    ingredients: { "crop:pumpkin": 1, milk: 1, "crop:carrot": 2 }, servings: 3, price: 130,
    buff: { kind: "warmth", amount: 1, days: 2 } }),
  recipe({ id: "moon-tea", name: "herbata księżycowa", glyph: "🌙", difficulty: 2,
    ingredients: { "crop:moon-herb": 1, honey: 1 }, servings: 2, price: 150,
    buff: { kind: "luck", amount: 0.15, days: 3 } }),
  recipe({ id: "lavender-cookies", name: "ciasteczka lawendowe", glyph: "🪻", difficulty: 2,
    ingredients: { flour: 2, "crop:lavender": 1, sugar: 1, egg: 1 }, servings: 6, price: 100,
    buff: { kind: "calm", amount: 1, days: 1 } }),
  recipe({ id: "rice-pudding", name: "pudding ryżowy", glyph: "🍚", difficulty: 1,
    ingredients: { "crop:rice": 2, milk: 2, sugar: 1 }, servings: 3, price: 85,
    buff: { kind: "energy", amount: 25, days: 1 } }),
  recipe({ id: "tomato-salad", name: "sałatka pomidorowa", glyph: "🥗", difficulty: 1,
    ingredients: { "crop:tomato": 2, "crop:mint": 1 }, servings: 2, price: 75,
    buff: { kind: "speed", amount: 0.15, days: 1 } }),
  recipe({ id: "honey-cake", name: "ciasto miodowe", glyph: "🍯", difficulty: 3,
    ingredients: { flour: 3, honey: 2, egg: 2, "crop:honey-flower": 1 }, servings: 6,
    price: 210, buff: { kind: "friendship", amount: 1.5, days: 2 } }),
  recipe({ id: "mushroom-pie", name: "pieróg grzybowy", glyph: "🍄", difficulty: 2,
    ingredients: { flour: 2, "crop:mushroom": 3, egg: 1 }, servings: 3, price: 120,
    buff: { kind: "energy", amount: 40, days: 1 } }),
  recipe({ id: "blueberry-muffins", name: "muffinki borówkowe", glyph: "🫐", difficulty: 2,
    ingredients: { flour: 2, "crop:blueberry": 2, sugar: 1, egg: 1 }, servings: 4,
    price: 125, buff: { kind: "luck", amount: 0.1, days: 1 } }),
  recipe({ id: "star-jelly", name: "galaretka gwiaździsta", glyph: "⭐", difficulty: 4,
    ingredients: { "crop:star-fruit": 1, sugar: 2, honey: 1 }, servings: 2, price: 520,
    buff: { kind: "luck", amount: 0.4, days: 3 } }),
  recipe({ id: "sakura-mochi", name: "mochi sakurowe", glyph: "🌸", difficulty: 3,
    ingredients: { "crop:rice": 2, "crop:sakura": 1, sugar: 1 }, servings: 4, price: 190,
    buff: { kind: "friendship", amount: 1.4, days: 2 } }),
  recipe({ id: "cabbage-rolls", name: "gołąbki ogrodowe", glyph: "🥬", difficulty: 2,
    ingredients: { "crop:cabbage": 2, "crop:rice": 1, "crop:carrot": 1 }, servings: 3,
    price: 115, buff: { kind: "warmth", amount: 1, days: 1 } }),
]);

export const RECIPE_BY_ID = new Map(RECIPES.map((r) => [r.id, r]));

export const CRAFTS = Object.freeze([
  recipe({ id: "cloud-lantern", name: "lampion chmurowy", glyph: "🏮", difficulty: 2,
    ingredients: { "crop:cloud-cotton": 2, "crop:sata-wheat": 1 }, price: 65 }),
  recipe({ id: "scarecrow", name: "strach na wróble", glyph: "🧑‍🌾", difficulty: 2,
    ingredients: { "crop:sata-wheat": 4, "crop:pumpkin": 1 }, price: 90 }),
  recipe({ id: "compost", name: "kompost domowy", glyph: "🟤", difficulty: 1,
    ingredients: { "crop:cabbage": 1, "crop:mint": 1 }, servings: 2, price: 12 }),
  recipe({ id: "deer-snack", name: "przysmak jelonka", glyph: "🦌", difficulty: 1,
    ingredients: { "crop:carrot": 2, "crop:apple-sapling": 1 }, servings: 2, price: 18 }),
  recipe({ id: "ribbon", name: "wstążka kwiatowa", glyph: "🎀", difficulty: 1,
    ingredients: { "crop:honey-flower": 2 }, price: 15 }),
  recipe({ id: "bee-hive", name: "ul pszczeli", glyph: "🐝", difficulty: 3,
    ingredients: { "crop:sunflower": 2, honey: 1, "crop:lavender": 1 }, price: 180 }),
]);

export function getRecipe(id) {
  const r = RECIPE_BY_ID.get(id) || CRAFTS.find((c) => c.id === id);
  if (!r) throw new Error(`unknown recipe: ${id}`);
  return r;
}

export function dishId(recipeId) {
  return `dish:${recipeId}`;
}

export function canCook(inv, recipeId, batches = 1) {
  const r = getRecipe(recipeId);
  const needs = scaleNeeds(r.ingredients, batches);
  return { ok: hasIngredients(inv, needs),
    missing: Object.entries(needs)
      .filter(([id, qty]) => countItem(inv, id) < qty)
      .map(([id, qty]) => ({ id, need: qty, have: countItem(inv, id) })) };
}

function scaleNeeds(ingredients, batches) {
  const needs = {};
  for (const [id, qty] of Object.entries(ingredients)) needs[id] = qty * batches;
  return needs;
}

export function cook(inv, recipeId, rng, opts = {}) {
  const r = getRecipe(recipeId);
  const batches = opts.batches || 1;
  const check = canCook(inv, recipeId, batches);
  if (!check.ok) return { ok: false, reason: "missing-ingredients", missing: check.missing };
  consumeIngredients(inv, scaleNeeds(r.ingredients, batches));
  const skill = opts.skill ?? 0.5;
  const qualityRoll = clamp(skill * 0.6 + rng.range(0, 0.55)
    - r.difficulty * 0.06 + (opts.luck || 0), 0, 1.2);
  const grade = qualityRoll >= 0.9 ? "S" : qualityRoll >= 0.72 ? "A"
    : qualityRoll >= 0.5 ? "B" : qualityRoll >= 0.3 ? "C" : "D";
  const burnt = qualityRoll < 0.18;
  const qty = burnt ? Math.max(1, Math.floor(r.servings * batches / 2))
    : r.servings * batches;
  const outId = CRAFTS.some((c) => c.id === recipeId) ? recipeId : dishId(recipeId);
  addItem(inv, outId, qty, grade);
  return { ok: true, recipe: r.name, glyph: r.glyph, qty, grade, burnt,
    quality: round2(qualityRoll), itemId: outId,
    unitValue: Math.round(r.price * ({ S: 2, A: 1.5, B: 1.15, C: 1, D: 0.6 }[grade])),
    text: burnt ? "trochę przypalone… ale nadal urocze?" : (r.text || "gotowe!") };
}

export function createBuffs() {
  return [];
}

export function eatDish(buffs, inv, recipeId, day) {
  const id = dishId(recipeId);
  if (countItem(inv, id) < 1) return { ok: false, reason: "not-owned" };
  const r = getRecipe(recipeId);
  consumeIngredients(inv, { [id]: 1 });
  let applied = null;
  if (r.buff) {
    applied = { kind: r.buff.kind, amount: r.buff.amount,
      expiresDay: day + r.buff.days, source: recipeId };
    const existing = buffs.findIndex((b) => b.kind === applied.kind);
    if (existing >= 0) buffs[existing] = applied;
    else buffs.push(applied);
  }
  return { ok: true, ate: r.name, buff: applied };
}

export function activeBuff(buffs, kind, day) {
  const b = buffs.find((x) => x.kind === kind && x.expiresDay >= day);
  return b ? b.amount : 0;
}

export function expireBuffs(buffs, day) {
  const before = buffs.length;
  for (let i = buffs.length - 1; i >= 0; i--) {
    if (buffs[i].expiresDay < day) buffs.splice(i, 1);
  }
  return before - buffs.length;
}

// Discovery: experimenting with ingredient sets can unlock recipes.
export function discoverRecipe(knownIds, ingredientIds) {
  const set = new Set(ingredientIds);
  for (const r of RECIPES) {
    if (knownIds.includes(r.id)) continue;
    const needed = Object.keys(r.ingredients);
    const overlap = needed.filter((id) => set.has(id)).length;
    if (overlap === needed.length) return { discovered: r.id, exact: true };
    if (overlap >= Math.ceil(needed.length * 0.75) && needed.length > 2) {
      return { discovered: null, hint: `coś pachnie jak ${r.name}… brakuje składnika` };
    }
  }
  return { discovered: null, hint: null };
}

export function cookbook(knownIds, inv) {
  return RECIPES.map((r) => ({
    id: r.id, name: r.name, glyph: r.glyph, known: knownIds.includes(r.id),
    canCook: knownIds.includes(r.id) && canCook(inv, r.id).ok,
    difficulty: r.difficulty, price: r.price,
    ingredients: knownIds.includes(r.id) ? r.ingredients : null,
  }));
}

export function bestDishToCook(inv, knownIds) {
  let best = null;
  for (const r of RECIPES) {
    if (!knownIds.includes(r.id)) continue;
    if (!canCook(inv, r.id).ok) continue;
    const ingredientCost = Object.entries(r.ingredients)
      .reduce((a, [id, qty]) => a + qty * 12, 0);
    const profit = r.price * r.servings - ingredientCost;
    if (!best || profit > best.profit) best = { recipeId: r.id, name: r.name, profit };
  }
  return best;
}

export function recipePrice(id) {
  const r = RECIPE_BY_ID.get(id.replace(/^dish:/, ""));
  return r ? r.price : null;
}
