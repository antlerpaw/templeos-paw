import { BAITS_BY_ID, LAKES_BY_ID, SPECIES, SPECIES_BY_ID, rarityOf, seasonOfDay } from './catalog.mjs';
import { biteMultiplier, depthScore, hourWindowScore, seasonalFishActivity,
  temperatureScore, waterTemperature, goldenAfternoonBonus } from './environment.mjs';
import { clamp, roundTo } from './rng.mjs';
import { populationFactor } from './ecology.mjs';
let fishSerialFallback = 0;
export function speciesWeightFor(state, species, context) {
  const lake = LAKES_BY_ID.get(state.locationId);
  if (!lake) return 0;
  if (!species.habitats.some((tag) => lake.tags.includes(tag))) return 0;
  const season = seasonOfDay(state.day);
  const hour = state.minuteOfDay / 60;
  const bait = BAITS_BY_ID.get(context.baitId);
  const baitMatch = bait && species.baitTags.some((tag) => bait.tags.includes(tag));
  const baitScore = baitMatch ? 2.4 * bait.attract : 0.32;
  const rarity = rarityOf(species.rarity);
  const spotBonus = context.spot?.bonus ?? 1;
  const coverBonus = 1 + (context.spot?.cover ?? 0) * (species.rarity >= 3 ? 0.55 : 0.15);
  const depth = context.depth ?? context.spot?.depth ?? 1.5;
  const weatherBonus = weatherSpeciesBonus(species, state.weather.id);
  const sataBonus = bait?.id?.includes('sata') && species.baitTags.includes('sweet') ? 1.5 : 1;
  const golden = species.id.includes('afternoon') || species.id.includes('sata')
    ? goldenAfternoonBonus(state) : 1;
  return rarity.weightMul
    * seasonalFishActivity(species, season.id)
    * hourWindowScore(hour, species.hours)
    * baitScore
    * depthScore(species, depth)
    * temperatureScore(species, waterTemperature(state))
    * spotBonus * coverBonus * weatherBonus * sataBonus * golden
    * populationFactor(state, species.id);
}
export function weatherSpeciesBonus(species, weatherId) {
  if (weatherId === 'rain' || weatherId === 'drizzle') {
    if (species.id.includes('rain') || species.id.includes('ribbon')) return 1.9;
    if (species.habitats.includes('stream')) return 1.35;
    return 1.1;
  }
  if (weatherId === 'snow' && species.seasons.includes('winter')) return 1.6;
  if (weatherId === 'fog' && species.rarity >= 3) return 1.35;
  if (weatherId === 'golden' && (species.id.includes('golden') || species.id.includes('afternoon'))) return 2;
  if (weatherId === 'storm' && species.id.includes('storm')) return 2.4;
  if (weatherId === 'cloudy' && species.id.includes('cloud')) return 1.55;
  if (weatherId === 'sunny' && species.id.includes('sunbeam')) return 1.7;
  return 1;
}
export function candidateSpecies(state, context) {
  return SPECIES
    .map((species) => ({ species, weight: speciesWeightFor(state, species, context) }))
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight);
}
export function expectedValueOfCast(state, context) {
  const candidates = candidateSpecies(state, context);
  const total = candidates.reduce((sum, entry) => sum + entry.weight, 0);
  if (!(total > 0)) return { expectedCoins: 0, biteChance: 0, top: [] };
  let expected = 0;
  for (const entry of candidates) {
    const p = entry.weight / total;
    const avgCm = (entry.species.minCm + entry.species.maxCm) / 2;
    expected += p * estimateValue(entry.species, avgCm, 'normal');
  }
  const bait = BAITS_BY_ID.get(context.baitId);
  const biteChance = clamp(0.32 * biteMultiplier(state) * (bait?.attract ?? 1)
    * (context.spot?.bonus ?? 1), 0.02, 0.95);
  return {
    expectedCoins: roundTo(expected * biteChance, 2),
    biteChance: roundTo(biteChance, 3),
    top: candidates.slice(0, 5).map((entry) => ({
      speciesId: entry.species.id,
      name: entry.species.name,
      chance: roundTo(entry.weight / total, 4),
    })),
  };
}
export function pickSpecies(state, rng, context) {
  const candidates = candidateSpecies(state, context);
  if (!candidates.length) return null;
  return rng.weighted(candidates.map((entry) => ({ value: entry.species, weight: entry.weight })));
}
export function sizePercentile(rng, luck = 0) {
  const base = (rng.next() + rng.next() + rng.next()) / 3;
  const shifted = clamp(base + luck * 0.08 + rng.normal(0, 0.05), 0.01, 0.999);
  return shifted;
}
export function rollQuality(rng, percentile, rarity) {
  const roll = rng.next() + percentile * 0.25 + rarity * 0.02;
  if (roll > 1.22) return 'cloud';
  if (roll > 1.08) return 'shiny';
  if (roll > 0.88) return 'fine';
  if (roll < 0.12) return 'scruffy';
  return 'normal';
}
export function qualityMultiplier(quality) {
  return { scruffy: 0.7, normal: 1, fine: 1.45, shiny: 2.6, cloud: 4.2 }[quality] ?? 1;
}
export function qualityLabel(quality) {
  return { scruffy: 'trochę potargana', normal: 'zwykła', fine: 'ladna',
    shiny: 'błyszcząca', cloud: 'chmurna jak sen' }[quality] ?? quality;
}
export function weightFor(species, cm) {
  return species.weightCoeff * cm ** 3 / 1000;
}
export function estimateValue(species, cm, quality = 'normal') {
  const sizeRatio = cm / ((species.minCm + species.maxCm) / 2);
  const rarity = rarityOf(species.rarity);
  const value = species.baseValue * rarity.valueMul * sizeRatio ** 1.6
    * qualityMultiplier(quality);
  return Math.max(1, Math.round(value));
}
export function generateFish(state, rng, context) {
  const species = context.species ?? pickSpecies(state, rng, context);
  if (!species) return null;
  const luck = (context.castQuality ?? 0.5) - 0.5 + (context.luck ?? 0);
  const percentile = sizePercentile(rng, luck);
  const cm = roundTo(species.minCm + (species.maxCm - species.minCm) * percentile ** 1.15, 1);
  const kg = roundTo(weightFor(species, cm) * rng.range(0.9, 1.12), 3);
  const quality = rollQuality(rng, percentile, species.rarity);
  const value = estimateValue(species, cm, quality);
  fishSerialFallback += 1;
  const serial = context.serial ?? fishSerialFallback;
  return {
    uid: `fish-${state.day}-${serial}`,
    speciesId: species.id,
    name: species.name,
    rarity: species.rarity,
    cm,
    kg,
    quality,
    value,
    percentile: roundTo(percentile, 3),
    caughtDay: state.day,
    caughtMinute: state.minuteOfDay,
    lakeId: state.locationId,
    baitId: context.baitId ?? null,
    freshness: 100,
    fightProfile: fightProfileFor(species, cm, quality),
  };
}
export function fightProfileFor(species, cm, quality = 'normal') {
  const sizeRatio = cm / species.maxCm;
  const qualityBoost = quality === 'cloud' ? 1.25 : quality === 'shiny' ? 1.12 : 1;
  return {
    power: roundTo(species.fight.power * (0.7 + sizeRatio * 0.7) * qualityBoost, 2),
    stamina: roundTo(species.fight.stamina * (0.75 + sizeRatio * 0.8) * qualityBoost, 2),
    speed: species.fight.speed,
    erratic: species.fight.erratic,
    jumpChance: clamp(species.fight.speed * 0.025 + species.fight.erratic * 0.012, 0, 0.32),
    diveChance: clamp(species.depth.max * 0.03, 0, 0.3),
  };
}
export function describeFish(fish) {
  const species = SPECIES_BY_ID.get(fish.speciesId);
  const rarity = rarityOf(fish.rarity);
  return `${fish.name} (${rarity.label}, ${qualityLabel(fish.quality)}), `
    + `${fish.cm} cm, ${fish.kg} kg, wartość ${fish.value} monet`
    + (species ? ` — ${species.blurb}` : '');
}
export function freshnessDecay(fish, ticks) {
  fish.freshness = clamp(fish.freshness - ticks * 0.35, 5, 100);
  return fish.freshness;
}
export function sellValue(fish, priceIndex = 1) {
  const freshnessMul = 0.45 + (fish.freshness / 100) * 0.65;
  return Math.max(1, Math.round(fish.value * freshnessMul * priceIndex));
}
export function isRecord(fish, collectionEntry) {
  if (!collectionEntry) return true;
  return fish.cm > collectionEntry.bestCm || fish.kg > collectionEntry.bestKg;
}
export function compareFish(a, b) {
  if (a.rarity !== b.rarity) return b.rarity - a.rarity;
  if (a.value !== b.value) return b.value - a.value;
  return b.cm - a.cm;
}
export function sortBag(bag, mode = 'value') {
  const copy = [...bag];
  if (mode === 'value') copy.sort(compareFish);
  else if (mode === 'size') copy.sort((a, b) => b.cm - a.cm);
  else if (mode === 'fresh') copy.sort((a, b) => b.freshness - a.freshness);
  else if (mode === 'name') copy.sort((a, b) => a.name.localeCompare(b.name));
  return copy;
}
export function bagSummary(bag) {
  return {
    count: bag.length,
    totalKg: roundTo(bag.reduce((s, f) => s + f.kg, 0), 3),
    totalValue: bag.reduce((s, f) => s + sellValue(f), 0),
    best: bag.length ? sortBag(bag)[0] : null,
    byRarity: bag.reduce((acc, f) => {
      acc[f.rarity] = (acc[f.rarity] ?? 0) + 1;
      return acc;
    }, {}),
  };
}
