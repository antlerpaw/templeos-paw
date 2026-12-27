import { LAKES, LAKES_BY_ID, SPECIES, SPECIES_BY_ID, seasonOfDay } from './catalog.mjs';
import { clamp, hashString, roundTo } from './rng.mjs';
export function initialPopulation(lake, species) {
  if (!species.habitats.some((tag) => lake.tags.includes(tag))) return 0;
  const seed = hashString(`${lake.id}:${species.id}`) % 1000 / 1000;
  const rarityBase = [0, 0.86, 0.68, 0.46, 0.28, 0.16][species.rarity];
  return roundTo(clamp(rarityBase + (seed - 0.5) * 0.22, 0.05, 1), 3);
}
export function initEcology() {
  const ecology = {};
  for (const lake of LAKES) {
    ecology[lake.id] = {};
    for (const species of SPECIES) {
      const population = initialPopulation(lake, species);
      if (population > 0) ecology[lake.id][species.id] = population;
    }
  }
  return ecology;
}
export function populationOf(state, lakeId, speciesId) {
  if (!state.ecology) return 0.75;
  return state.ecology[lakeId]?.[speciesId] ?? 0;
}
export function populationFactor(state, speciesId, lakeId = state.locationId) {
  if (!state.ecology) return 1;
  const population = populationOf(state, lakeId, speciesId);
  return clamp(0.18 + population * 1.15, 0.18, 1.33);
}
export function depleteOnCatch(state, fish) {
  if (!state.ecology?.[fish.lakeId]) return null;
  const species = SPECIES_BY_ID.get(fish.speciesId);
  const current = populationOf(state, fish.lakeId, fish.speciesId);
  const pressure = 0.012 + fish.rarity * 0.008 + fish.kg * 0.004;
  const next = clamp(current - pressure, 0.02, 1);
  state.ecology[fish.lakeId][fish.speciesId] = roundTo(next, 4);
  return { speciesId: fish.speciesId, lakeId: fish.lakeId,
    before: current, after: next, speciesName: species?.name };
}
export function releaseFish(state, fish) {
  if (!state.ecology?.[fish.lakeId]) return null;
  const current = populationOf(state, fish.lakeId, fish.speciesId);
  const next = clamp(current + 0.02 + fish.rarity * 0.006, 0, 1);
  state.ecology[fish.lakeId][fish.speciesId] = roundTo(next, 4);
  return { before: current, after: next };
}
export function recoverEcology(state, days = 1) {
  if (!state.ecology) state.ecology = initEcology();
  const season = seasonOfDay(state.day);
  const seasonGrowth = { spring: 1.35, summer: 1.1, autumn: 0.95, winter: 0.55 }[season.id];
  let changed = 0;
  for (const lake of LAKES) {
    for (const species of SPECIES) {
      const current = state.ecology[lake.id]?.[species.id];
      if (current === undefined) continue;
      const carrying = initialPopulation(lake, species) + 0.12;
      const growthRate = (0.05 / species.rarity) * seasonGrowth * days;
      const logistic = growthRate * current * Math.max(0, 1 - current / carrying);
      const next = clamp(current + logistic, 0.02, 1);
      if (Math.abs(next - current) > 0.0001) changed += 1;
      state.ecology[lake.id][species.id] = roundTo(next, 4);
    }
  }
  return { changed, season: season.id };
}
export function lakeHealth(state, lakeId) {
  const populations = Object.values(state.ecology?.[lakeId] ?? {});
  if (!populations.length) return { lakeId, health: 0, label: 'puste', species: 0 };
  const average = populations.reduce((sum, value) => sum + value, 0) / populations.length;
  const low = populations.filter((value) => value < 0.2).length;
  const health = roundTo(clamp(average - low * 0.015, 0, 1), 3);
  const label = health > 0.68 ? 'kwitnace' : health > 0.48 ? 'zdrowe'
    : health > 0.3 ? 'zmeczone' : 'potrzebuje odpoczynku';
  return { lakeId, lakeName: LAKES_BY_ID.get(lakeId)?.name, health, label,
    species: populations.length, lowPopulations: low };
}
export function ecologyReport(state) {
  return LAKES.map((lake) => lakeHealth(state, lake.id))
    .sort((a, b) => b.health - a.health);
}
export function rarestPopulations(state, lakeId, limit = 5) {
  const entries = Object.entries(state.ecology?.[lakeId] ?? {});
  return entries
    .map(([speciesId, population]) => ({
      speciesId, population,
      name: SPECIES_BY_ID.get(speciesId)?.name ?? speciesId,
      rarity: SPECIES_BY_ID.get(speciesId)?.rarity ?? 1,
    }))
    .sort((a, b) => a.population - b.population)
    .slice(0, limit);
}
export function abundantSpecies(state, lakeId, limit = 5) {
  return rarestPopulations(state, lakeId, 999)
    .sort((a, b) => b.population - a.population)
    .slice(0, limit);
}
export function stockLake(state, lakeId, amount = 0.12) {
  const lake = LAKES_BY_ID.get(lakeId);
  if (!lake) return { ok: false, reason: 'unknown-lake' };
  const cost = Math.round(40 + amount * 300);
  if (state.coins < cost) return { ok: false, reason: 'not-enough-coins', cost };
  if (!state.ecology) state.ecology = initEcology();
  state.coins -= cost;
  state.stats.spent += cost;
  let stocked = 0;
  for (const speciesId of Object.keys(state.ecology[lakeId])) {
    const species = SPECIES_BY_ID.get(speciesId);
    const boost = amount / species.rarity;
    state.ecology[lakeId][speciesId] = roundTo(
      clamp(state.ecology[lakeId][speciesId] + boost, 0, 1), 4);
    stocked += 1;
  }
  return { ok: true, cost, stocked, health: lakeHealth(state, lakeId) };
}
export function migrationEvent(state, rng) {
  const season = seasonOfDay(state.day);
  if (season.id !== 'spring' && season.id !== 'autumn') return null;
  if (!rng.chance(0.35)) return null;
  const lake = rng.pick(LAKES);
  const species = rng.pick(SPECIES.filter((item) => item.rarity >= 2
    && item.habitats.some((tag) => lake.tags.includes(tag))));
  if (!species) return null;
  if (!state.ecology) state.ecology = initEcology();
  const current = populationOf(state, lake.id, species.id);
  state.ecology[lake.id][species.id] = roundTo(clamp(current + 0.18, 0, 1), 4);
  return { lakeId: lake.id, lakeName: lake.name, speciesId: species.id,
    speciesName: species.name,
    message: `migracja: ${species.name} przyplywa do ${lake.name}` };
}
export function bestLakeForSpecies(state, speciesId) {
  const species = SPECIES_BY_ID.get(speciesId);
  if (!species) return null;
  return LAKES
    .filter((lake) => species.habitats.some((tag) => lake.tags.includes(tag)))
    .map((lake) => ({ lake, population: populationOf(state, lake.id, speciesId),
      health: lakeHealth(state, lake.id).health }))
    .sort((a, b) => b.population - a.population)[0] ?? null;
}
