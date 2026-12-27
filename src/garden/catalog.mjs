// Catalogues: plants, shop items, fertilisers, tools and decorations.
// Data is intentionally compact; all behaviour lives in the other modules.
import { clamp } from "./rng.mjs";

export const SEASONS = ["spring", "summer", "autumn", "winter"];
export const SEASON_PL = { spring: "wiosna", summer: "lato", autumn: "jesień", winter: "zima" };
export const FAMILIES = ["grain", "veg", "fruit", "flower", "herb", "fungus", "sweet", "cloud"];

function plant(p) {
  return Object.freeze({
    perennial: false, regrowDays: 0, rarity: "common", sunNeed: 0.6,
    waterNeed: 0.5, tempMin: 4, tempMax: 32, phIdeal: 6.5, yieldBase: 2,
    traits: [], glyph: "🌱", color: "#7ec850", ...p,
    nutrients: Object.freeze({ n: 0.3, p: 0.2, k: 0.2, ...(p.nutrients || {}) }),
    seasons: Object.freeze([...p.seasons]),
    traits: Object.freeze([...(p.traits || [])]),
  });
}

export const PLANTS = Object.freeze([
  plant({ id: "sata-wheat", name: "pszenica sata", glyph: "🌾", color: "#e8c860",
    family: "grain", seasons: ["spring", "summer", "autumn"], growDays: 7,
    waterNeed: 0.4, sunNeed: 0.8, yieldBase: 4, seedPrice: 8, sellPrice: 14,
    traits: ["sata", "staple"], nutrients: { n: 0.5, p: 0.2, k: 0.2 } }),
  plant({ id: "cloud-cotton", name: "chmurka bawełniana", glyph: "☁️", color: "#f4f8ff",
    family: "cloud", seasons: ["spring", "summer"], growDays: 9, rarity: "rare",
    waterNeed: 0.7, sunNeed: 0.5, yieldBase: 2, seedPrice: 40, sellPrice: 95,
    traits: ["cloud", "soft", "floaty"], nutrients: { n: 0.2, p: 0.4, k: 0.3 } }),
  plant({ id: "andagi-bean", name: "fasolka andagi", glyph: "🫘", color: "#b56545",
    family: "veg", seasons: ["spring", "summer"], growDays: 6,
    waterNeed: 0.55, sunNeed: 0.7, yieldBase: 5, seedPrice: 10, sellPrice: 16,
    traits: ["sata", "nitrogen-fixer"], nutrients: { n: 0.1, p: 0.3, k: 0.3 } }),
  plant({ id: "sweet-potato", name: "batat", glyph: "🍠", color: "#c97b4a",
    family: "veg", seasons: ["summer", "autumn"], growDays: 10,
    waterNeed: 0.45, sunNeed: 0.75, tempMin: 12, yieldBase: 3, seedPrice: 14,
    sellPrice: 30, traits: ["sata", "hearty"], nutrients: { n: 0.3, p: 0.3, k: 0.6 } }),
  plant({ id: "strawberry", name: "truskawka", glyph: "🍓", color: "#e84855",
    family: "fruit", seasons: ["spring", "summer"], growDays: 8, perennial: true,
    regrowDays: 3, waterNeed: 0.65, yieldBase: 3, seedPrice: 18, sellPrice: 42,
    traits: ["sweet", "deer-favourite"], nutrients: { n: 0.3, p: 0.4, k: 0.5 } }),
  plant({ id: "tomato", name: "pomidor", glyph: "🍅", color: "#e23b2e",
    family: "veg", seasons: ["summer"], growDays: 11, perennial: true, regrowDays: 4,
    waterNeed: 0.7, sunNeed: 0.9, tempMin: 14, yieldBase: 3, seedPrice: 16,
    sellPrice: 38, traits: ["thirsty"], nutrients: { n: 0.5, p: 0.4, k: 0.6 } }),
  plant({ id: "carrot", name: "marchewka", glyph: "🥕", color: "#f08a24",
    family: "veg", seasons: ["spring", "autumn"], growDays: 6,
    waterNeed: 0.5, sunNeed: 0.6, yieldBase: 4, seedPrice: 7, sellPrice: 15,
    traits: ["deer-favourite", "crunchy"], nutrients: { n: 0.2, p: 0.4, k: 0.5 } }),
  plant({ id: "pumpkin", name: "dynia", glyph: "🎃", color: "#e8761e",
    family: "veg", seasons: ["summer", "autumn"], growDays: 14,
    waterNeed: 0.6, sunNeed: 0.85, yieldBase: 1, seedPrice: 22, sellPrice: 80,
    traits: ["giant", "festival"], nutrients: { n: 0.6, p: 0.4, k: 0.7 } }),
  plant({ id: "sunflower", name: "słonecznik", glyph: "🌻", color: "#f7c948",
    family: "flower", seasons: ["summer"], growDays: 10,
    waterNeed: 0.45, sunNeed: 1, yieldBase: 2, seedPrice: 12, sellPrice: 34,
    traits: ["bee-magnet", "tall"], nutrients: { n: 0.5, p: 0.3, k: 0.4 } }),
  plant({ id: "lavender", name: "lawenda", glyph: "🪻", color: "#9b7ed9",
    family: "herb", seasons: ["spring", "summer"], growDays: 12, perennial: true,
    regrowDays: 6, waterNeed: 0.3, sunNeed: 0.85, phIdeal: 7.2, yieldBase: 2,
    seedPrice: 20, sellPrice: 48, traits: ["pest-repellent", "calming"],
    nutrients: { n: 0.2, p: 0.2, k: 0.3 } }),
  plant({ id: "mint", name: "mięta", glyph: "🌿", color: "#3fae6a",
    family: "herb", seasons: ["spring", "summer", "autumn"], growDays: 5,
    perennial: true, regrowDays: 2, waterNeed: 0.65, sunNeed: 0.45, yieldBase: 4,
    seedPrice: 9, sellPrice: 18, traits: ["spreading", "pest-repellent"],
    nutrients: { n: 0.4, p: 0.2, k: 0.3 } }),
  plant({ id: "mushroom", name: "pieczarka chmurowa", glyph: "🍄", color: "#d9c7a7",
    family: "fungus", seasons: ["autumn", "winter", "spring"], growDays: 5,
    waterNeed: 0.8, sunNeed: 0.1, tempMax: 24, yieldBase: 4, seedPrice: 15,
    sellPrice: 36, traits: ["shade-lover", "cloud"], nutrients: { n: 0.3, p: 0.3, k: 0.2 } }),
  plant({ id: "blueberry", name: "borówka", glyph: "🫐", color: "#4a5fc1",
    family: "fruit", seasons: ["summer"], growDays: 13, perennial: true, regrowDays: 5,
    waterNeed: 0.6, phIdeal: 5.2, yieldBase: 3, seedPrice: 26, sellPrice: 64,
    traits: ["acid-lover", "sweet"], nutrients: { n: 0.3, p: 0.3, k: 0.4 } }),
  plant({ id: "apple-sapling", name: "jabłonka", glyph: "🍎", color: "#c93b3b",
    family: "fruit", seasons: ["spring", "summer", "autumn"], growDays: 21,
    perennial: true, regrowDays: 7, rarity: "uncommon", waterNeed: 0.55,
    yieldBase: 5, seedPrice: 55, sellPrice: 120, traits: ["tree", "deer-favourite"],
    nutrients: { n: 0.4, p: 0.3, k: 0.6 } }),
  plant({ id: "sakura", name: "sakura", glyph: "🌸", color: "#f7b7c8",
    family: "flower", seasons: ["spring"], growDays: 18, perennial: true,
    regrowDays: 9, rarity: "rare", waterNeed: 0.5, yieldBase: 2, seedPrice: 70,
    sellPrice: 160, traits: ["tree", "festival", "pretty"],
    nutrients: { n: 0.3, p: 0.4, k: 0.4 } }),
  plant({ id: "rice", name: "ryż", glyph: "🍚", color: "#e8e3c8",
    family: "grain", seasons: ["spring", "summer"], growDays: 12,
    waterNeed: 0.95, sunNeed: 0.8, tempMin: 15, yieldBase: 5, seedPrice: 13,
    sellPrice: 28, traits: ["flood-lover", "staple"], nutrients: { n: 0.6, p: 0.3, k: 0.3 } }),
  plant({ id: "cabbage", name: "kapusta", glyph: "🥬", color: "#8fce62",
    family: "veg", seasons: ["spring", "autumn", "winter"], growDays: 9,
    waterNeed: 0.6, sunNeed: 0.55, tempMax: 26, yieldBase: 2, seedPrice: 11,
    sellPrice: 26, traits: ["frost-hardy"], nutrients: { n: 0.6, p: 0.3, k: 0.4 } }),
  plant({ id: "chili", name: "chili", glyph: "🌶️", color: "#d92b2b",
    family: "veg", seasons: ["summer"], growDays: 11, perennial: true, regrowDays: 4,
    waterNeed: 0.5, sunNeed: 0.95, tempMin: 16, yieldBase: 4, seedPrice: 17,
    sellPrice: 44, traits: ["spicy", "pest-repellent"], nutrients: { n: 0.4, p: 0.4, k: 0.5 } }),
  plant({ id: "honey-flower", name: "kwiat miodowy", glyph: "🌼", color: "#ffd94d",
    family: "flower", seasons: ["spring", "summer", "autumn"], growDays: 6,
    waterNeed: 0.45, yieldBase: 3, seedPrice: 10, sellPrice: 24,
    traits: ["bee-magnet", "pretty"], nutrients: { n: 0.2, p: 0.3, k: 0.3 } }),
  plant({ id: "moon-herb", name: "ziele księżycowe", glyph: "🌙", color: "#b8c7ff",
    family: "herb", seasons: ["autumn", "winter"], growDays: 10, rarity: "rare",
    waterNeed: 0.55, sunNeed: 0.25, yieldBase: 2, seedPrice: 48, sellPrice: 115,
    traits: ["night", "glowing"], nutrients: { n: 0.2, p: 0.5, k: 0.3 } }),
  plant({ id: "sugar-cane", name: "trzcina cukrowa", glyph: "🎋", color: "#a8d86e",
    family: "sweet", seasons: ["summer"], growDays: 12,
    waterNeed: 0.75, sunNeed: 0.9, tempMin: 16, yieldBase: 4, seedPrice: 15,
    sellPrice: 33, traits: ["sata", "sweet"], nutrients: { n: 0.5, p: 0.2, k: 0.5 } }),
  plant({ id: "egg-plant", name: "bakłażan", glyph: "🍆", color: "#7a4a9e",
    family: "veg", seasons: ["summer"], growDays: 10, perennial: true, regrowDays: 4,
    waterNeed: 0.6, sunNeed: 0.85, tempMin: 15, yieldBase: 3, seedPrice: 16,
    sellPrice: 40, traits: ["glossy"], nutrients: { n: 0.5, p: 0.4, k: 0.5 } }),
  plant({ id: "snow-pea", name: "groszek śnieżny", glyph: "🫛", color: "#bfe8c8",
    family: "veg", seasons: ["winter", "spring"], growDays: 7,
    waterNeed: 0.5, sunNeed: 0.5, tempMax: 22, yieldBase: 4, seedPrice: 12,
    sellPrice: 27, traits: ["frost-hardy", "nitrogen-fixer"],
    nutrients: { n: 0.1, p: 0.3, k: 0.3 } }),
  plant({ id: "star-fruit", name: "owoc gwiaździsty", glyph: "⭐", color: "#ffe27a",
    family: "fruit", seasons: ["summer", "autumn"], growDays: 16, rarity: "legendary",
    waterNeed: 0.65, sunNeed: 0.8, yieldBase: 1, seedPrice: 120, sellPrice: 340,
    traits: ["glowing", "festival", "sweet"], nutrients: { n: 0.4, p: 0.6, k: 0.6 } }),
]);

export const PLANT_BY_ID = new Map(PLANTS.map((p) => [p.id, p]));

function item(i) {
  return Object.freeze({ stack: 99, kind: "misc", glyph: "•", ...i });
}

export const ITEMS = Object.freeze([
  item({ id: "compost", name: "kompost", kind: "fertilizer", glyph: "🟤", price: 12,
    effect: { n: 0.25, p: 0.15, k: 0.15, organic: 0.2 } }),
  item({ id: "cloud-ash", name: "popiół chmurowy", kind: "fertilizer", glyph: "☁️", price: 30,
    effect: { n: 0.1, p: 0.35, k: 0.3, ph: 0.3 } }),
  item({ id: "seaweed-tea", name: "herbatka z wodorostów", kind: "fertilizer", glyph: "🫖",
    price: 24, effect: { n: 0.2, p: 0.1, k: 0.35, moisture: 0.15 } }),
  item({ id: "bone-meal", name: "mączka kostna", kind: "fertilizer", glyph: "🦴", price: 20,
    effect: { n: 0.05, p: 0.45, k: 0.05 } }),
  item({ id: "lime", name: "wapno", kind: "amendment", glyph: "🤍", price: 9,
    effect: { ph: 0.6 } }),
  item({ id: "peat", name: "torf", kind: "amendment", glyph: "🟫", price: 11,
    effect: { ph: -0.5, organic: 0.15, moisture: 0.1 } }),
  item({ id: "neem-spray", name: "spray neem", kind: "treatment", glyph: "🧴", price: 26,
    effect: { pestKill: 0.75, organic: true } }),
  item({ id: "ladybug-jar", name: "słoik biedronek", kind: "treatment", glyph: "🐞", price: 34,
    effect: { beneficial: "ladybug", pestKill: 0.4 } }),
  item({ id: "bee-hive", name: "ul pszczeli", kind: "decor", glyph: "🐝", price: 180,
    effect: { pollination: 0.25 }, stack: 4 }),
  item({ id: "scarecrow", name: "strach na wróble", kind: "decor", glyph: "🧑‍🌾", price: 90,
    effect: { birdGuard: 0.6 }, stack: 6 }),
  item({ id: "cloud-lantern", name: "lampion chmurowy", kind: "decor", glyph: "🏮", price: 65,
    effect: { pretty: 3, nightGlow: true }, stack: 12 }),
  item({ id: "stamp-album", name: "album pieczątek", kind: "tool", glyph: "📔", price: 45,
    effect: { stampSlots: 24 }, stack: 1 }),
  item({ id: "watering-can", name: "konewka", kind: "tool", glyph: "🪣", price: 35,
    effect: { waterCapacity: 12 }, stack: 1 }),
  item({ id: "golden-can", name: "złota konewka", kind: "tool", glyph: "✨", price: 420,
    effect: { waterCapacity: 40, qualityBonus: 0.05 }, stack: 1 }),
  item({ id: "hoe", name: "motyka", kind: "tool", glyph: "⛏️", price: 28,
    effect: { tillSpeed: 1 }, stack: 1 }),
  item({ id: "flour", name: "mąka", kind: "ingredient", glyph: "🌫️", price: 10 }),
  item({ id: "sugar", name: "cukier", kind: "ingredient", glyph: "🍬", price: 12 }),
  item({ id: "egg", name: "jajko", kind: "ingredient", glyph: "🥚", price: 8 }),
  item({ id: "milk", name: "mleko", kind: "ingredient", glyph: "🥛", price: 9 }),
  item({ id: "honey", name: "miód", kind: "ingredient", glyph: "🍯", price: 32 }),
  item({ id: "oil", name: "olej", kind: "ingredient", glyph: "🫗", price: 14 }),
  item({ id: "deer-snack", name: "przysmak jelonka", kind: "gift", glyph: "🦌", price: 18 }),
  item({ id: "ribbon", name: "wstążka", kind: "gift", glyph: "🎀", price: 15 }),
  item({ id: "seed-pouch", name: "sakiewka nasion", kind: "gift", glyph: "👝", price: 22 }),
]);

export const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

export function getPlant(id) {
  const p = PLANT_BY_ID.get(id);
  if (!p) throw new Error(`unknown plant: ${id}`);
  return p;
}

export function tryPlant(id) {
  return PLANT_BY_ID.get(id) || null;
}

export function getItem(id) {
  const i = ITEM_BY_ID.get(id);
  if (!i) throw new Error(`unknown item: ${id}`);
  return i;
}

export function seedId(plantId) {
  return `seed:${plantId}`;
}

export function cropId(plantId) {
  return `crop:${plantId}`;
}

export function parseSeedId(id) {
  return id.startsWith("seed:") ? id.slice(5) : null;
}

export function parseCropId(id) {
  return id.startsWith("crop:") ? id.slice(5) : null;
}

export function displayName(id) {
  const seed = parseSeedId(id);
  if (seed && tryPlant(seed)) return `nasiona: ${getPlant(seed).name}`;
  const crop = parseCropId(id);
  if (crop && tryPlant(crop)) return getPlant(crop).name;
  if (ITEM_BY_ID.has(id)) return ITEM_BY_ID.get(id).name;
  return id;
}

export function basePrice(id) {
  const seed = parseSeedId(id);
  if (seed && tryPlant(seed)) return getPlant(seed).seedPrice;
  const crop = parseCropId(id);
  if (crop && tryPlant(crop)) return getPlant(crop).sellPrice;
  if (ITEM_BY_ID.has(id)) return ITEM_BY_ID.get(id).price;
  if (id.startsWith("dish:")) return 60;
  if (id.startsWith("stamp:")) return 0;
  return 1;
}

export function plantsForSeason(season) {
  return PLANTS.filter((p) => p.seasons.includes(season));
}

export function plantsByFamily(family) {
  return PLANTS.filter((p) => p.family === family);
}

export function plantsWithTrait(trait) {
  return PLANTS.filter((p) => p.traits.includes(trait));
}

export function rarityRank(rarity) {
  return { common: 0, uncommon: 1, rare: 2, legendary: 3 }[rarity] ?? 0;
}

export function seasonFit(plantDef, season) {
  if (plantDef.seasons.includes(season)) return 1;
  const idx = SEASONS.indexOf(season);
  const near = plantDef.seasons.some((s) => {
    const d = Math.abs(SEASONS.indexOf(s) - idx);
    return d === 1 || d === 3;
  });
  return near ? 0.45 : 0.12;
}

export function temperatureFit(plantDef, temp) {
  if (temp >= plantDef.tempMin && temp <= plantDef.tempMax) return 1;
  const dist = temp < plantDef.tempMin ? plantDef.tempMin - temp : temp - plantDef.tempMax;
  return clamp(1 - dist / 12, 0, 1);
}

export function validateCatalog() {
  const problems = [];
  const seen = new Set();
  for (const p of PLANTS) {
    if (seen.has(p.id)) problems.push(`dup plant ${p.id}`);
    seen.add(p.id);
    if (!FAMILIES.includes(p.family)) problems.push(`${p.id}: bad family`);
    if (p.growDays <= 0) problems.push(`${p.id}: growDays`);
    if (p.seedPrice <= 0 || p.sellPrice <= 0) problems.push(`${p.id}: price`);
    for (const s of p.seasons) if (!SEASONS.includes(s)) problems.push(`${p.id}: season ${s}`);
    if (p.perennial && p.regrowDays <= 0) problems.push(`${p.id}: regrow`);
    if (p.tempMin >= p.tempMax) problems.push(`${p.id}: temp range`);
  }
  for (const i of ITEMS) {
    if (seen.has(i.id)) problems.push(`dup id ${i.id}`);
    seen.add(i.id);
    if (i.price < 0) problems.push(`${i.id}: price`);
  }
  return { ok: problems.length === 0, problems, plants: PLANTS.length, items: ITEMS.length };
}

export function catalogStats() {
  const byFamily = {};
  const bySeason = {};
  for (const p of PLANTS) {
    byFamily[p.family] = (byFamily[p.family] || 0) + 1;
    for (const s of p.seasons) bySeason[s] = (bySeason[s] || 0) + 1;
  }
  const avgGrow = PLANTS.reduce((a, p) => a + p.growDays, 0) / PLANTS.length;
  const avgMargin = PLANTS.reduce((a, p) => a + (p.sellPrice - p.seedPrice), 0) / PLANTS.length;
  return { byFamily, bySeason, avgGrowDays: Math.round(avgGrow * 10) / 10,
    avgMargin: Math.round(avgMargin), total: PLANTS.length };
}
