import { CROPS } from "./data-crops.mjs";
import { ANIMAL_SPECIES } from "./data-animals.mjs";
import { FISH, ORES, SUPPLIES } from "./data-nature.mjs";
import { RECIPES } from "./data-recipes.mjs";
import { clamp } from "./rng.mjs";

export const QUALITIES = [
  { id: "zwykla", name: "zwykła", multiplier: 1, icon: "." },
  { id: "srebrna", name: "srebrna", multiplier: 1.25, icon: "+" },
  { id: "zlota", name: "złota", multiplier: 1.6, icon: "*" },
  { id: "chmurkowa", name: "chmurkowa", multiplier: 2.2, icon: "@" },
];
export const QUALITY_BY_ID = Object.fromEntries(QUALITIES.map((q) => [q.id, q]));

function buildCatalog() {
  const catalog = {};
  for (const crop of CROPS) {
    catalog[crop.id] = {
      id: crop.id,
      name: crop.name,
      kind: "crop",
      basePrice: crop.sellPrice,
      buyPrice: null,
      icon: crop.icon,
      color: crop.color,
      seasons: crop.seasons,
      edibleEnergy: 6,
    };
    catalog[`seed:${crop.id}`] = {
      id: `seed:${crop.id}`,
      name: `nasiona: ${crop.name}`,
      kind: "seed",
      basePrice: Math.ceil(crop.seedPrice / 2),
      buyPrice: crop.seedPrice,
      icon: ".",
      color: "#b08968",
      seasons: crop.seasons,
      edibleEnergy: 0,
    };
  }
  for (const species of ANIMAL_SPECIES) {
    if (species.productPrice <= 0 && species.id !== "deer") continue;
    catalog[species.productId] = {
      id: species.productId,
      name: species.productName,
      kind: "animalProduct",
      basePrice: species.id === "deer" ? 220 : species.productPrice,
      buyPrice: null,
      icon: species.icon,
      color: species.color,
      seasons: ["spring", "summer", "autumn", "winter"],
      edibleEnergy: species.productId === "egg" ? 10 : species.productId === "milk" ? 12 : 0,
    };
  }
  for (const fish of FISH) {
    catalog[fish.id] = {
      id: fish.id,
      name: fish.name,
      kind: "fish",
      basePrice: Math.max(1, fish.sellPrice),
      buyPrice: null,
      icon: fish.icon,
      color: fish.color,
      seasons: ["spring", "summer", "autumn", "winter"],
      edibleEnergy: fish.energyRestore,
    };
  }
  for (const ore of ORES) {
    catalog[ore.id] = {
      id: ore.id,
      name: ore.name,
      kind: "ore",
      basePrice: ore.sellPrice,
      buyPrice: null,
      icon: ore.icon,
      color: ore.color,
      seasons: ["spring", "summer", "autumn", "winter"],
      edibleEnergy: 0,
    };
  }
  for (const supply of SUPPLIES) {
    catalog[supply.id] = {
      id: supply.id,
      name: supply.name,
      kind: "supply",
      basePrice: supply.sellPrice,
      buyPrice: supply.buyPrice,
      icon: supply.icon,
      color: "#c89b7b",
      seasons: ["spring", "summer", "autumn", "winter"],
      edibleEnergy: 0,
    };
  }
  for (const recipe of RECIPES) {
    catalog[recipe.id] = {
      id: recipe.id,
      name: recipe.name,
      kind: "dish",
      basePrice: recipe.sellPrice,
      buyPrice: null,
      icon: recipe.icon,
      color: "#f2b880",
      seasons: ["spring", "summer", "autumn", "winter"],
      edibleEnergy: recipe.energyRestore,
    };
  }
  return catalog;
}
export const ITEMS = buildCatalog();
export function itemInfo(itemId) {
  return ITEMS[itemId] ?? null;
}
export function isSeed(itemId) {
  return typeof itemId === "string" && itemId.startsWith("seed:");
}
export function seedCropId(itemId) {
  return isSeed(itemId) ? itemId.slice(5) : null;
}
export function qualityForScore(score) {
  if (score >= 0.92) return QUALITY_BY_ID.chmurkowa;
  if (score >= 0.72) return QUALITY_BY_ID.zlota;
  if (score >= 0.45) return QUALITY_BY_ID.srebrna;
  return QUALITY_BY_ID.zwykla;
}
export function seasonalDemand(item, season) {
  if (!item) return 1;
  if (item.kind === "crop" || item.kind === "seed") {
    return item.seasons.includes(season) ? 0.92 : 1.45;
  }
  if (item.kind === "dish" && season === "summer") return 1.18;
  if (item.kind === "ore" && season === "winter") return 1.12;
  if (item.kind === "fish" && season === "summer") return 1.1;
  return 1;
}
export function dynamicPrice(itemId, market, context = {}) {
  const item = itemInfo(itemId);
  if (!item) return 0;
  const entry = market?.[itemId] ?? { drift: 1, soldRecently: 0, boughtRecently: 0 };
  const supplyFactor = clamp(1 - entry.soldRecently * 0.012, 0.55, 1.25);
  const demandFactor = clamp(1 + entry.boughtRecently * 0.008, 0.9, 1.3);
  const seasonFactor = seasonalDemand(item, context.season ?? "spring");
  const festivalFactor = 1 + (context.festivalBonus ?? 0);
  const weatherFactor = context.weather === "storm" ? 1.08 : context.weather === "rainbow" ? 1.05 : 1;
  const stallFactor = 1 + (context.stallBonus ?? 0);
  const quality = QUALITY_BY_ID[context.quality ?? "zwykla"] ?? QUALITY_BY_ID.zwykla;
  const raw = item.basePrice * entry.drift * supplyFactor * demandFactor;
  const priced = raw * seasonFactor * festivalFactor * weatherFactor * stallFactor * quality.multiplier;
  return Math.max(1, Math.round(priced));
}
export function buyPriceFor(itemId, market, context = {}) {
  const item = itemInfo(itemId);
  if (!item || item.buyPrice === null) return null;
  const entry = market?.[itemId] ?? { drift: 1 };
  const seasonFactor = item.kind === "seed" && !item.seasons.includes(context.season ?? "spring") ? 1.3 : 1;
  return Math.max(1, Math.round(item.buyPrice * entry.drift * seasonFactor));
}
export function describeItem(itemId) {
  const item = itemInfo(itemId);
  if (!item) return `nieznany przedmiot: ${itemId}`;
  return `${item.icon} ${item.name} (${item.kind}, baza ${item.basePrice})`;
}
