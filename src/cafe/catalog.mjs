import { clamp, hashString } from "./rng.mjs";
export const INGREDIENTS = [
  { id: "flour", name: "mąka pszenna", cost: 0.32, shelf: 30, sweet: 0.05, cute: 0.2, tags: ["base", "bake"] },
  { id: "sugar", name: "cukier trzcinowy", cost: 0.28, shelf: 60, sweet: 1, cute: 0.3, tags: ["sweet"] },
  { id: "egg", name: "jajko wiejskie", cost: 0.55, shelf: 10, sweet: 0.05, cute: 0.4, tags: ["base", "fresh"] },
  { id: "milk", name: "mleko chmurkowe", cost: 0.48, shelf: 7, sweet: 0.25, cute: 0.6, tags: ["dairy", "fresh"] },
  { id: "butter", name: "masło miękkie", cost: 0.72, shelf: 21, sweet: 0.1, cute: 0.35, tags: ["dairy", "bake"] },
  { id: "cream", name: "śmietanka", cost: 0.8, shelf: 6, sweet: 0.35, cute: 0.8, tags: ["dairy", "fresh", "cloud"] },
  { id: "strawberry", name: "truskawka", cost: 0.95, shelf: 4, sweet: 0.75, cute: 1, tags: ["fruit", "fresh", "pink"] },
  { id: "blueberry", name: "borówka", cost: 1.05, shelf: 5, sweet: 0.55, cute: 0.85, tags: ["fruit", "fresh"] },
  { id: "matcha", name: "matcha", cost: 1.4, shelf: 90, sweet: 0.1, cute: 0.7, tags: ["tea", "green"] },
  { id: "cocoa", name: "kakao", cost: 0.85, shelf: 90, sweet: 0.2, cute: 0.45, tags: ["choco"] },
  { id: "chocolate", name: "czekolada", cost: 1.1, shelf: 60, sweet: 0.85, cute: 0.6, tags: ["choco", "sweet"] },
  { id: "honey", name: "miód akacjowy", cost: 0.9, shelf: 180, sweet: 0.95, cute: 0.55, tags: ["sweet"] },
  { id: "vanilla", name: "wanilia", cost: 1.6, shelf: 180, sweet: 0.4, cute: 0.75, tags: ["spice", "cloud"] },
  { id: "cinnamon", name: "cynamon", cost: 0.65, shelf: 180, sweet: 0.3, cute: 0.4, tags: ["spice", "warm"] },
  { id: "coffee", name: "kawa ziarnista", cost: 1.2, shelf: 45, sweet: 0.02, cute: 0.25, tags: ["drink", "warm"] },
  { id: "tea", name: "herbata jaśminowa", cost: 0.7, shelf: 120, sweet: 0.08, cute: 0.65, tags: ["tea", "drink"] },
  { id: "lemon", name: "cytryna", cost: 0.5, shelf: 14, sweet: 0.15, cute: 0.55, tags: ["fruit", "fresh"] },
  { id: "peach", name: "brzoskwinia", cost: 0.9, shelf: 5, sweet: 0.8, cute: 0.9, tags: ["fruit", "fresh", "pink"] },
  { id: "mochi", name: "mochi ryżowe", cost: 1.15, shelf: 12, sweet: 0.5, cute: 1, tags: ["soft", "cloud"] },
  { id: "anko", name: "pasta anko", cost: 0.95, shelf: 30, sweet: 0.8, cute: 0.7, tags: ["sweet", "soft"] },
  { id: "sesame", name: "sezam", cost: 0.45, shelf: 90, sweet: 0.1, cute: 0.3, tags: ["topping"] },
  { id: "mint", name: "mięta", cost: 0.4, shelf: 3, sweet: 0.1, cute: 0.6, tags: ["fresh", "green"] },
  { id: "sakura", name: "płatki sakury", cost: 1.8, shelf: 20, sweet: 0.45, cute: 1, tags: ["pink", "flower"] },
  { id: "cloud-candy", name: "wata chmurkowa", cost: 0.75, shelf: 15, sweet: 0.9, cute: 1, tags: ["cloud", "sweet", "pink"] },
  { id: "cheese", name: "serek śmietankowy", cost: 0.95, shelf: 14, sweet: 0.2, cute: 0.5, tags: ["dairy"] },
  { id: "caramel", name: "karmel", cost: 0.7, shelf: 45, sweet: 0.95, cute: 0.55, tags: ["sweet", "warm"] },
  { id: "hazelnut", name: "orzech laskowy", cost: 1.0, shelf: 60, sweet: 0.35, cute: 0.4, tags: ["nut"] },
  { id: "apple", name: "jabłko", cost: 0.55, shelf: 14, sweet: 0.6, cute: 0.6, tags: ["fruit"] },
  { id: "pear", name: "gruszka", cost: 0.6, shelf: 10, sweet: 0.65, cute: 0.65, tags: ["fruit", "soft"] },
  { id: "yuzu", name: "yuzu", cost: 1.3, shelf: 12, sweet: 0.3, cute: 0.8, tags: ["fruit", "fresh"] },
];
export const RECIPES = [
  { id: "sata-andagi", name: "sata andagi klasyczne", price: 7.5, time: 6, station: "fryer", level: 1, tags: ["signature", "warm", "okinawa"], needs: { flour: 2, sugar: 1, egg: 1, milk: 1 } },
  { id: "sata-cloud", name: "sata andagi chmurkowe", price: 10.5, time: 8, station: "fryer", level: 2, tags: ["signature", "cloud", "cute"], needs: { flour: 2, sugar: 1, egg: 1, cream: 1, "cloud-candy": 1 } },
  { id: "sata-matcha", name: "sata andagi matcha", price: 9.5, time: 7, station: "fryer", level: 2, tags: ["matcha", "green"], needs: { flour: 2, sugar: 1, egg: 1, matcha: 1 } },
  { id: "sata-sakura", name: "sata andagi sakura", price: 12, time: 9, station: "fryer", level: 3, tags: ["sakura", "pink", "festival"], needs: { flour: 2, sugar: 1, egg: 1, sakura: 1, cream: 1 } },
  { id: "cloud-latte", name: "latte chmurkowe", price: 11, time: 4, station: "bar", level: 1, tags: ["drink", "cloud", "coffee"], needs: { coffee: 1, milk: 2, cream: 1, vanilla: 1 } },
  { id: "matcha-latte", name: "matcha latte", price: 12, time: 4, station: "bar", level: 1, tags: ["drink", "matcha"], needs: { matcha: 1, milk: 2, honey: 1 } },
  { id: "strawberry-milk", name: "mleko truskawkowe", price: 9, time: 3, station: "bar", level: 1, tags: ["drink", "pink", "fruit"], needs: { strawberry: 2, milk: 2, sugar: 1 } },
  { id: "jelonek-parfait", name: "parfait jelonka", price: 16, time: 10, station: "cold", level: 3, tags: ["signature", "jelonek", "cute"], needs: { cream: 2, strawberry: 1, blueberry: 1, mochi: 1, chocolate: 1 } },
  { id: "cloud-cake", name: "ciasto chmura", price: 14, time: 12, station: "oven", level: 2, tags: ["cake", "cloud", "cute"], needs: { flour: 2, egg: 2, cream: 2, vanilla: 1, sugar: 1 } },
  { id: "strawberry-shortcake", name: "torcik truskawkowy", price: 15, time: 11, station: "oven", level: 2, tags: ["cake", "pink"], needs: { flour: 2, egg: 1, cream: 2, strawberry: 2, sugar: 1 } },
  { id: "matcha-roll", name: "rolada matcha", price: 13.5, time: 11, station: "oven", level: 3, tags: ["cake", "matcha"], needs: { flour: 2, egg: 2, matcha: 1, cream: 1, anko: 1 } },
  { id: "honey-toast", name: "tost miodowy", price: 8.5, time: 5, station: "oven", level: 1, tags: ["warm", "sweet"], needs: { flour: 1, butter: 1, honey: 1, cinnamon: 1 } },
  { id: "cocoa-cloud", name: "kakao z chmurką", price: 9.5, time: 4, station: "bar", level: 1, tags: ["drink", "choco", "cloud"], needs: { cocoa: 1, milk: 2, cream: 1, sugar: 1 } },
  { id: "sakura-tea", name: "herbata sakura", price: 10, time: 3, station: "bar", level: 2, tags: ["drink", "sakura", "tea"], needs: { tea: 1, sakura: 1, honey: 1 } },
  { id: "yuzu-soda", name: "soda yuzu", price: 9, time: 3, station: "cold", level: 2, tags: ["drink", "fresh"], needs: { yuzu: 1, lemon: 1, mint: 1, sugar: 1 } },
  { id: "peach-sundae", name: "lody brzoskwiniowe", price: 13, time: 7, station: "cold", level: 2, tags: ["pink", "fruit", "cold"], needs: { peach: 2, cream: 1, mochi: 1, vanilla: 1 } },
  { id: "mochi-plate", name: "talerzyk mochi", price: 11.5, time: 6, station: "cold", level: 2, tags: ["soft", "cute"], needs: { mochi: 2, anko: 1, matcha: 1, strawberry: 1 } },
  { id: "caramel-pudding", name: "pudding karmelowy", price: 10.5, time: 8, station: "cold", level: 1, tags: ["sweet", "soft"], needs: { egg: 1, milk: 2, caramel: 1, vanilla: 1 } },
  { id: "apple-pie", name: "szarlotka mała", price: 11, time: 12, station: "oven", level: 1, tags: ["warm", "fruit"], needs: { flour: 2, apple: 2, butter: 1, cinnamon: 1, sugar: 1 } },
  { id: "pear-tart", name: "tarta gruszkowa", price: 12.5, time: 12, station: "oven", level: 2, tags: ["fruit", "cake"], needs: { flour: 2, pear: 2, butter: 1, honey: 1, hazelnut: 1 } },
  { id: "cheesecake-cloud", name: "sernik chmurkowy", price: 14.5, time: 13, station: "oven", level: 3, tags: ["cake", "cloud"], needs: { cheese: 2, egg: 2, cream: 1, sugar: 1, lemon: 1 } },
  { id: "hazelnut-cocoa", name: "kakao orzechowe", price: 11, time: 5, station: "bar", level: 2, tags: ["drink", "choco"], needs: { cocoa: 1, hazelnut: 1, milk: 2, chocolate: 1 } },
  { id: "sesame-sata", name: "sata andagi sezamowe", price: 8.5, time: 6, station: "fryer", level: 1, tags: ["warm", "okinawa"], needs: { flour: 2, sugar: 1, egg: 1, sesame: 1 } },
  { id: "anko-sata", name: "sata andagi z anko", price: 9.5, time: 7, station: "fryer", level: 2, tags: ["warm", "soft"], needs: { flour: 2, sugar: 1, egg: 1, anko: 1 } },
  { id: "cloud-soda", name: "soda chmurkowa", price: 10, time: 3, station: "cold", level: 2, tags: ["drink", "cloud", "pink"], needs: { "cloud-candy": 1, lemon: 1, mint: 1, cream: 1 } },
  { id: "jelonek-latte-art", name: "latte z jelonkiem", price: 13, time: 6, station: "bar", level: 3, tags: ["drink", "jelonek", "cute"], needs: { coffee: 1, milk: 2, cocoa: 1, cream: 1 } },
  { id: "stamp-cookie", name: "ciastko pieczątkowe", price: 6.5, time: 5, station: "oven", level: 1, tags: ["stamp", "cute"], needs: { flour: 1, butter: 1, sugar: 1, egg: 1 } },
  { id: "mini-set-osaka", name: "zestaw firmowy", price: 18, time: 14, station: "fryer", level: 3, tags: ["signature", "set", "cute"], needs: { flour: 2, sugar: 1, egg: 1, matcha: 1, cream: 1, strawberry: 1 } },
];
export const DECORATIONS = [
  { id: "cloud-lamp", name: "lampa chmurka", cost: 120, cute: 8, comfort: 4, theme: "cloud" },
  { id: "sakura-branch", name: "gałązka sakury", cost: 90, cute: 7, comfort: 2, theme: "sakura" },
  { id: "jelonek-plush", name: "pluszowy jelonek", cost: 150, cute: 12, comfort: 6, theme: "jelonek" },
  { id: "stamp-wall", name: "ściana pieczątek", cost: 70, cute: 6, comfort: 1, theme: "stamp" },
  { id: "soft-sofa", name: "miękka sofa", cost: 300, cute: 5, comfort: 14, theme: "cozy" },
  { id: "window-seat", name: "siedzisko przy oknie", cost: 220, cute: 6, comfort: 10, theme: "cozy" },
  { id: "pastel-curtain", name: "pastelowa firanka", cost: 80, cute: 6, comfort: 3, theme: "pastel" },
  { id: "star-garland", name: "girlanda gwiazdek", cost: 60, cute: 5, comfort: 1, theme: "star" },
  { id: "tiny-bookshelf", name: "mała biblioteczka", cost: 180, cute: 4, comfort: 8, theme: "cozy" },
  { id: "plant-corner", name: "kącik roślin", cost: 110, cute: 5, comfort: 5, theme: "green" },
  { id: "cloud-rug", name: "dywan chmurka", cost: 140, cute: 7, comfort: 7, theme: "cloud" },
  { id: "photo-booth", name: "urocza fotobudka", cost: 260, cute: 11, comfort: 2, theme: "photo" },
];
export const SUPPLIERS = [
  { id: "cloud-market", name: "Chmurkowy Targ", markup: 1, deliveryDays: 1, reliability: 0.95, minOrder: 30, tags: ["all"] },
  { id: "okinawa-box", name: "Okinawa Box", markup: 0.92, deliveryDays: 2, reliability: 0.9, minOrder: 50, tags: ["okinawa", "soft"] },
  { id: "farm-soft", name: "Miękka Farma", markup: 0.88, deliveryDays: 1, reliability: 0.86, minOrder: 40, tags: ["fresh", "dairy", "fruit"] },
  { id: "sakura-import", name: "Sakura Import", markup: 1.15, deliveryDays: 3, reliability: 0.97, minOrder: 80, tags: ["sakura", "tea", "matcha"] },
  { id: "night-bakery", name: "Nocna Piekarnia", markup: 1.05, deliveryDays: 0, reliability: 0.82, minOrder: 20, tags: ["base", "bake"] },
  { id: "jelonek-garden", name: "Ogród Jelonek", markup: 0.8, deliveryDays: 2, reliability: 0.78, minOrder: 25, tags: ["fruit", "green", "fresh"] },
];
export const FESTIVALS = [
  { id: "cloud-week", name: "Tydzień Chmurek", season: "spring", days: 7, traffic: 1.35, themeTag: "cloud", bonus: 1.2 },
  { id: "sakura-days", name: "Dni Sakury", season: "spring", days: 5, traffic: 1.5, themeTag: "sakura", bonus: 1.3 },
  { id: "sata-festival", name: "Festiwal Sata Andagi", season: "summer", days: 3, traffic: 1.7, themeTag: "signature", bonus: 1.4 },
  { id: "stamp-rally", name: "Rajd Pieczątek", season: "autumn", days: 10, traffic: 1.25, themeTag: "stamp", bonus: 1.15 },
  { id: "jelonek-visit", name: "Wizyta Jelonek", season: "winter", days: 2, traffic: 1.8, themeTag: "jelonek", bonus: 1.5 },
  { id: "matcha-matsuri", name: "Matcha Matsuri", season: "summer", days: 4, traffic: 1.3, themeTag: "matcha", bonus: 1.25 },
  { id: "cozy-rain", name: "Przytulny Deszcz", season: "autumn", days: 6, traffic: 1.15, themeTag: "warm", bonus: 1.1 },
  { id: "pink-picnic", name: "Różowy Piknik", season: "spring", days: 4, traffic: 1.4, themeTag: "pink", bonus: 1.25 },
];
export const ARCHETYPES = [
  { id: "student", name: "uczennica", budget: 16, patience: 18, sweet: 0.7, cute: 0.8, tip: 0.06, tags: ["cute", "pink"] },
  { id: "office", name: "pracowniczka biura", budget: 24, patience: 10, sweet: 0.35, cute: 0.4, tip: 0.12, tags: ["coffee", "warm"] },
  { id: "grandma", name: "babcia", budget: 20, patience: 26, sweet: 0.55, cute: 0.6, tip: 0.15, tags: ["tea", "warm"] },
  { id: "artist", name: "artystka", budget: 22, patience: 22, sweet: 0.6, cute: 0.95, tip: 0.1, tags: ["cloud", "cute"] },
  { id: "tourist", name: "turystka", budget: 30, patience: 16, sweet: 0.65, cute: 0.85, tip: 0.14, tags: ["signature", "okinawa"] },
  { id: "child", name: "dziecko z opiekunem", budget: 14, patience: 8, sweet: 0.9, cute: 1, tip: 0.04, tags: ["pink", "soft"] },
  { id: "writer", name: "pisarka", budget: 19, patience: 30, sweet: 0.4, cute: 0.5, tip: 0.09, tags: ["coffee", "tea"] },
  { id: "jelonek-fan", name: "fanka jelonek", budget: 28, patience: 20, sweet: 0.75, cute: 1, tip: 0.16, tags: ["jelonek", "cute"] },
  { id: "matcha-lover", name: "miłośniczka matchy", budget: 26, patience: 18, sweet: 0.45, cute: 0.7, tip: 0.11, tags: ["matcha", "green"] },
  { id: "cloud-watcher", name: "obserwatorka chmur", budget: 21, patience: 34, sweet: 0.6, cute: 0.9, tip: 0.08, tags: ["cloud", "soft"] },
];
export const STATIONS = [
  { id: "fryer", name: "frytownica sata", slots: 2, speed: 1, upkeep: 6 },
  { id: "bar", name: "bar napojów", slots: 2, speed: 1.15, upkeep: 4 },
  { id: "oven", name: "piec pastelowy", slots: 2, speed: 0.85, upkeep: 7 },
  { id: "cold", name: "lada chłodna", slots: 3, speed: 1.05, upkeep: 5 },
];
export const SEASONS = ["spring", "summer", "autumn", "winter"];
export const WEATHERS = [
  { id: "sunny", name: "słonecznie", traffic: 1.12, mood: 0.08, tags: ["fresh", "cold"] },
  { id: "cloudy", name: "chmurkowo", traffic: 1.05, mood: 0.12, tags: ["cloud"] },
  { id: "rainy", name: "deszczowo", traffic: 0.82, mood: -0.02, tags: ["warm", "tea"] },
  { id: "snowy", name: "śnieżnie", traffic: 0.75, mood: 0.05, tags: ["warm", "choco"] },
  { id: "windy", name: "wietrznie", traffic: 0.92, mood: 0, tags: ["warm"] },
  { id: "sakura-wind", name: "wiatr sakury", traffic: 1.25, mood: 0.18, tags: ["sakura", "pink"] },
];
const ingredientById = new Map(INGREDIENTS.map((item) => [item.id, item]));
const recipeById = new Map(RECIPES.map((item) => [item.id, item]));
const decorationById = new Map(DECORATIONS.map((item) => [item.id, item]));
const supplierById = new Map(SUPPLIERS.map((item) => [item.id, item]));
const festivalById = new Map(FESTIVALS.map((item) => [item.id, item]));
const archetypeById = new Map(ARCHETYPES.map((item) => [item.id, item]));
const stationById = new Map(STATIONS.map((item) => [item.id, item]));
export function getIngredient(id) {
  const found = ingredientById.get(id);
  if (!found) throw new RangeError(`unknown ingredient: ${id}`);
  return found;
}
export function getRecipe(id) {
  const found = recipeById.get(id);
  if (!found) throw new RangeError(`unknown recipe: ${id}`);
  return found;
}
export function getDecoration(id) {
  const found = decorationById.get(id);
  if (!found) throw new RangeError(`unknown decoration: ${id}`);
  return found;
}
export function getSupplier(id) {
  const found = supplierById.get(id);
  if (!found) throw new RangeError(`unknown supplier: ${id}`);
  return found;
}
export function getFestival(id) {
  const found = festivalById.get(id);
  if (!found) throw new RangeError(`unknown festival: ${id}`);
  return found;
}
export function getArchetype(id) {
  const found = archetypeById.get(id);
  if (!found) throw new RangeError(`unknown archetype: ${id}`);
  return found;
}
export function getStation(id) {
  const found = stationById.get(id);
  if (!found) throw new RangeError(`unknown station: ${id}`);
  return found;
}
export function hasRecipe(id) {
  return recipeById.has(id);
}
export function hasIngredient(id) {
  return ingredientById.has(id);
}
export function recipesByTag(tag) {
  return RECIPES.filter((recipe) => recipe.tags.includes(tag));
}
export function recipesByStation(station) {
  return RECIPES.filter((recipe) => recipe.station === station);
}
export function recipesForLevel(level) {
  return RECIPES.filter((recipe) => recipe.level <= level);
}
export function ingredientsByTag(tag) {
  return INGREDIENTS.filter((item) => item.tags.includes(tag));
}
export function recipeIngredientCost(recipeOrId) {
  const recipe = typeof recipeOrId === "string" ? getRecipe(recipeOrId) : recipeOrId;
  let total = 0;
  for (const [id, qty] of Object.entries(recipe.needs)) {
    total += getIngredient(id).cost * qty;
  }
  return Math.round(total * 100) / 100;
}
export function recipeSweetness(recipeOrId) {
  const recipe = typeof recipeOrId === "string" ? getRecipe(recipeOrId) : recipeOrId;
  let weighted = 0;
  let qtyTotal = 0;
  for (const [id, qty] of Object.entries(recipe.needs)) {
    weighted += getIngredient(id).sweet * qty;
    qtyTotal += qty;
  }
  return qtyTotal ? weighted / qtyTotal : 0;
}
export function recipeCuteness(recipeOrId) {
  const recipe = typeof recipeOrId === "string" ? getRecipe(recipeOrId) : recipeOrId;
  let weighted = 0;
  let qtyTotal = 0;
  for (const [id, qty] of Object.entries(recipe.needs)) {
    weighted += getIngredient(id).cute * qty;
    qtyTotal += qty;
  }
  const tagBonus = recipe.tags.includes("cute") ? 0.12 : 0;
  const cloudBonus = recipe.tags.includes("cloud") ? 0.08 : 0;
  const jelonekBonus = recipe.tags.includes("jelonek") ? 0.15 : 0;
  return clamp((qtyTotal ? weighted / qtyTotal : 0) + tagBonus + cloudBonus + jelonekBonus, 0, 1.25);
}
export function recipeMargin(recipeOrId, price) {
  const recipe = typeof recipeOrId === "string" ? getRecipe(recipeOrId) : recipeOrId;
  const cost = recipeIngredientCost(recipe);
  price ??= recipe.price;
  const gross = Math.round((price - cost) * 100) / 100;
  return { cost, price, gross, ratio: price ? gross / price : 0 };
}
export function validateCatalog() {
  const errors = [];
  const seen = new Set();
  for (const item of INGREDIENTS) {
    if (seen.has(item.id)) errors.push(`duplicate ingredient ${item.id}`);
    seen.add(item.id);
    if (item.cost <= 0) errors.push(`ingredient ${item.id} cost`);
    if (item.shelf <= 0) errors.push(`ingredient ${item.id} shelf`);
  }
  seen.clear();
  for (const recipe of RECIPES) {
    if (seen.has(recipe.id)) errors.push(`duplicate recipe ${recipe.id}`);
    seen.add(recipe.id);
    if (!stationById.has(recipe.station)) errors.push(`recipe ${recipe.id} station`);
    for (const id of Object.keys(recipe.needs)) {
      if (!ingredientById.has(id)) errors.push(`recipe ${recipe.id} needs ${id}`);
    }
    if (recipeIngredientCost(recipe) >= recipe.price) errors.push(`recipe ${recipe.id} unprofitable`);
  }
  for (const festival of FESTIVALS) {
    if (!SEASONS.includes(festival.season)) errors.push(`festival ${festival.id} season`);
    if (recipesByTag(festival.themeTag).length === 0) errors.push(`festival ${festival.id} theme`);
  }
  return { ok: errors.length === 0, errors, counts: { ingredients: INGREDIENTS.length, recipes: RECIPES.length } };
}
export function seasonForDay(day) {
  const normalized = ((Math.floor(day) % 360) + 360) % 360;
  return SEASONS[Math.floor(normalized / 90)];
}
export function dayOfSeason(day) {
  const normalized = ((Math.floor(day) % 360) + 360) % 360;
  return (normalized % 90) + 1;
}
export function weatherForDay(day, seed = "cafe") {
  const season = seasonForDay(day);
  const roll = (hashString(`${seed}:weather:${day}`) % 1000) / 1000;
  if (season === "spring" && roll > 0.82) return WEATHERS[5];
  if (season === "winter" && roll > 0.68) return WEATHERS[3];
  if (roll < 0.38) return WEATHERS[0];
  if (roll < 0.62) return WEATHERS[1];
  if (roll < 0.82) return WEATHERS[2];
  return WEATHERS[4];
}
export function catalogSummary() {
  const margins = RECIPES.map((recipe) => recipeIngredientCost(recipe) / recipe.price);
  const avgRatio = margins.reduce((a, b) => a + b, 0) / margins.length;
  const cutest = [...RECIPES].sort((a, b) => recipeCuteness(b) - recipeCuteness(a))[0];
  const sweetest = [...RECIPES].sort((a, b) => recipeSweetness(b) - recipeSweetness(a))[0];
  return {
    ingredients: INGREDIENTS.length,
    recipes: RECIPES.length,
    decorations: DECORATIONS.length,
    suppliers: SUPPLIERS.length,
    festivals: FESTIVALS.length,
    archetypes: ARCHETYPES.length,
    averageCostRatio: Math.round(avgRatio * 1000) / 1000,
    cutestRecipe: cutest.id,
    sweetestRecipe: sweetest.id,
  };
}
