import { SPECIES, SPECIES_BY_ID, STAMPS, rarityOf } from './catalog.mjs';
import { roundTo } from './rng.mjs';
export function emptyCollectionEntry(speciesId) {
  return { speciesId, count: 0, bestCm: 0, bestKg: 0, bestValue: 0,
    firstDay: null, lastDay: null, qualities: {}, lakes: {} };
}
export function recordCatch(state, fish) {
  const entry = state.collection[fish.speciesId] ?? emptyCollectionEntry(fish.speciesId);
  const isNewSpecies = entry.count === 0;
  const isRecordCm = fish.cm > entry.bestCm;
  const isRecordKg = fish.kg > entry.bestKg;
  entry.count += 1;
  entry.bestCm = Math.max(entry.bestCm, fish.cm);
  entry.bestKg = Math.max(entry.bestKg, fish.kg);
  entry.bestValue = Math.max(entry.bestValue, fish.value);
  if (entry.firstDay === null) entry.firstDay = fish.caughtDay;
  entry.lastDay = fish.caughtDay;
  entry.qualities[fish.quality] = (entry.qualities[fish.quality] ?? 0) + 1;
  entry.lakes[fish.lakeId] = (entry.lakes[fish.lakeId] ?? 0) + 1;
  state.collection[fish.speciesId] = entry;
  return { entry, isNewSpecies, isRecordCm, isRecordKg };
}
export function collectionProgress(state) {
  const discovered = Object.values(state.collection).filter((e) => e.count > 0);
  const byRarity = {};
  for (const species of SPECIES) {
    byRarity[species.rarity] ??= { total: 0, found: 0 };
    byRarity[species.rarity].total += 1;
    if (state.collection[species.id]?.count > 0) byRarity[species.rarity].found += 1;
  }
  return {
    found: discovered.length,
    total: SPECIES.length,
    percent: roundTo(discovered.length / SPECIES.length * 100, 1),
    totalCaught: discovered.reduce((sum, e) => sum + e.count, 0),
    byRarity,
    missing: SPECIES.filter((s) => !state.collection[s.id]?.count)
      .map((s) => ({ id: s.id, name: s.name, rarity: s.rarity })),
  };
}
export function encyclopediaPage(state, speciesId) {
  const species = SPECIES_BY_ID.get(speciesId);
  if (!species) return null;
  const entry = state.collection[speciesId];
  const found = Boolean(entry?.count);
  return {
    speciesId,
    name: found ? species.name : '???',
    rarity: rarityOf(species.rarity).label,
    habitats: species.habitats,
    seasons: species.seasons,
    hours: species.hours,
    baitTags: species.baitTags,
    sizeRange: [species.minCm, species.maxCm],
    blurb: found ? species.blurb : 'jeszcze nie spotkana; chmury coś wiedza',
    entry: entry ?? emptyCollectionEntry(speciesId),
    found,
  };
}
export function encyclopedia(state, filter = {}) {
  return SPECIES
    .filter((species) => !filter.rarity || species.rarity === filter.rarity)
    .filter((species) => !filter.habitat || species.habitats.includes(filter.habitat))
    .filter((species) => !filter.onlyMissing || !state.collection[species.id]?.count)
    .filter((species) => !filter.onlyFound || state.collection[species.id]?.count > 0)
    .map((species) => encyclopediaPage(state, species.id));
}
export function stampMetrics(state) {
  const entries = Object.values(state.collection);
  return {
    catches: state.stats.catches,
    bestRarity: state.stats.bestRarity,
    species: entries.filter((e) => e.count > 0).length,
    heaviest: entries.reduce((max, e) => Math.max(max, e.bestKg), 0),
    lakes: Object.keys(state.visitedLakes ?? {}).length,
    earned: state.stats.earned,
    sataCatches: state.stats.sataCatches ?? 0,
    perfectCasts: state.stats.perfectCasts ?? 0,
    nightCatches: state.stats.nightCatches ?? 0,
    friends: Object.values(state.npcFriendship ?? {}).filter((v) => v >= 30).length,
  };
}
export function evaluateStampCondition(condition, metrics) {
  const match = /^([a-zA-Z]+)>=([0-9.]+)$/.exec(condition);
  if (!match) return false;
  return (metrics[match[1]] ?? 0) >= Number(match[2]);
}
export function checkStamps(state) {
  const metrics = stampMetrics(state);
  const newly = [];
  for (const stamp of STAMPS) {
    if (state.stamps[stamp.id]) continue;
    if (evaluateStampCondition(stamp.check, metrics)) {
      state.stamps[stamp.id] = { day: state.day, minute: state.minuteOfDay };
      newly.push(stamp);
    }
  }
  return newly;
}
export function stampAlbum(state) {
  const metrics = stampMetrics(state);
  return STAMPS.map((stamp) => ({
    ...stamp,
    owned: Boolean(state.stamps[stamp.id]),
    earnedOn: state.stamps[stamp.id] ?? null,
    condition: stamp.check,
    progress: metrics[/^([a-zA-Z]+)/.exec(stamp.check)[1]] ?? 0,
    target: Number(/>=([0-9.]+)/.exec(stamp.check)[1]),
  }));
}
export function recordsBoard(state) {
  const entries = Object.values(state.collection).filter((e) => e.count > 0);
  const byCm = [...entries].sort((a, b) => b.bestCm - a.bestCm).slice(0, 5);
  const byKg = [...entries].sort((a, b) => b.bestKg - a.bestKg).slice(0, 5);
  const byCount = [...entries].sort((a, b) => b.count - a.count).slice(0, 5);
  const decorate = (entry, key) => ({
    speciesId: entry.speciesId,
    name: SPECIES_BY_ID.get(entry.speciesId)?.name ?? entry.speciesId,
    value: entry[key],
    count: entry.count,
  });
  return {
    longest: byCm.map((e) => decorate(e, 'bestCm')),
    heaviest: byKg.map((e) => decorate(e, 'bestKg')),
    mostCaught: byCount.map((e) => decorate(e, 'count')),
  };
}
export function missingHints(state, limit = 5) {
  const progress = collectionProgress(state);
  return progress.missing.slice(0, limit).map((missing) => {
    const species = SPECIES_BY_ID.get(missing.id);
    return {
      ...missing,
      hint: `szukaj: ${species.habitats.join('/')}, pora ${species.hours[0]}-${species.hours[1]}, `
        + `przynęta ${species.baitTags.join('/')}, sezon ${species.seasons.join('/')}`,
    };
  });
}
