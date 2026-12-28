import { LAKES_BY_ID, SPECIES_BY_ID } from './catalog.mjs';
import { collectionProgress, stampAlbum } from './collection.mjs';
import { roundTo } from './rng.mjs';
export function catchHistory(state) {
  return state.catchHistory ?? [];
}
function groupBy(items, keyFn) {
  const groups = {};
  for (const item of items) {
    const key = keyFn(item);
    groups[key] = (groups[key] ?? 0) + 1;
  }
  return groups;
}
function topEntry(groups) {
  const entries = Object.entries(groups).sort((a, b) => b[1] - a[1]);
  return entries.length ? { key: entries[0][0], count: entries[0][1] } : null;
}
export function catchAnalytics(state) {
  const history = catchHistory(state);
  const byLake = groupBy(history, (fish) => fish.lakeId);
  const byBait = groupBy(history, (fish) => fish.baitId ?? 'unknown');
  const byHour = groupBy(history, (fish) => Math.floor((fish.caughtMinute ?? 0) / 60));
  const byRarity = groupBy(history, (fish) => fish.rarity);
  const byDay = groupBy(history, (fish) => fish.caughtDay);
  const bestDay = topEntry(byDay);
  return {
    total: history.length,
    totalKg: roundTo(history.reduce((sum, fish) => sum + fish.kg, 0), 3),
    totalValue: history.reduce((sum, fish) => sum + fish.value, 0),
    averageCm: history.length
      ? roundTo(history.reduce((sum, fish) => sum + fish.cm, 0) / history.length, 1) : 0,
    byLake, byBait, byHour, byRarity,
    favoriteLake: topEntry(byLake),
    favoriteBait: topEntry(byBait),
    bestHour: topEntry(byHour),
    bestDay: bestDay ? { day: Number(bestDay.key), count: bestDay.count } : null,
    rarest: history.length
      ? [...history].sort((a, b) => b.rarity - a.rarity || b.value - a.value)[0] : null,
    longest: history.length ? [...history].sort((a, b) => b.cm - a.cm)[0] : null,
  };
}
export function journalEntries(state) {
  const entries = [];
  const history = catchHistory(state);
  const days = [...new Set(history.map((fish) => fish.caughtDay))].sort((a, b) => a - b);
  for (const day of days) {
    const fishThatDay = history.filter((fish) => fish.caughtDay === day);
    const best = [...fishThatDay].sort((a, b) => b.value - a.value)[0];
    entries.push({
      day,
      title: `dzień ${day}: ${fishThatDay.length} ryb`,
      text: `najlepsza: ${best.name} (${best.cm} cm) nad `
        + `${LAKES_BY_ID.get(best.lakeId)?.name ?? best.lakeId}; `
        + `łącznie ${roundTo(fishThatDay.reduce((s, f) => s + f.kg, 0), 2)} kg`,
    });
  }
  return entries;
}
export function diaryText(state) {
  const analytics = catchAnalytics(state);
  const progress = collectionProgress(state);
  const stamps = stampAlbum(state).filter((stamp) => stamp.owned);
  const lines = [
    `dziennik ${state.playerName}, dzień ${state.day}`,
    `złapane ryby: ${analytics.total}, gatunki: ${progress.found}/${progress.total} (${progress.percent}%)`,
    `pieczątki: ${stamps.length} ${stamps.map((s) => `[${s.icon}]`).join(' ')}`,
  ];
  if (analytics.favoriteLake) {
    lines.push(`ulubione miejsce: ${LAKES_BY_ID.get(analytics.favoriteLake.key)?.name ?? analytics.favoriteLake.key}`);
  }
  if (analytics.favoriteBait) lines.push(`ulubiona przynęta: ${analytics.favoriteBait.key}`);
  if (analytics.rarest) {
    lines.push(`najrzadsza: ${analytics.rarest.name} `
      + `(${SPECIES_BY_ID.get(analytics.rarest.speciesId)?.blurb ?? ''})`);
  }
  lines.push('chmury płyną, sata andagi czeka, pani popołudnie pije herbate');
  for (const entry of journalEntries(state)) lines.push(`${entry.title} — ${entry.text}`);
  return lines.join('\n');
}
export function nextMilestones(state) {
  const milestones = [];
  const catches = state.stats.catches;
  for (const target of [1, 10, 25, 50, 100, 250]) {
    if (catches < target) {
      milestones.push({ kind: 'catches', target, remaining: target - catches,
        label: `złap jeszcze ${target - catches} ryb do ${target}` });
      break;
    }
  }
  const found = collectionProgress(state).found;
  for (const target of [5, 10, 20, 30, 36]) {
    if (found < target) {
      milestones.push({ kind: 'species', target, remaining: target - found,
        label: `odkryj jeszcze ${target - found} gatunków` });
      break;
    }
  }
  const stamps = Object.keys(state.stamps).length;
  milestones.push({ kind: 'stamps', target: stamps + 1, remaining: 1,
    label: `zdobądź kolejna pieczątkę (masz ${stamps})` });
  if (state.stats.bestRarity < 5) {
    milestones.push({ kind: 'rarity', target: 5, remaining: 5 - state.stats.bestRarity,
      label: 'legendarna ryba gdzieś tam pływa' });
  }
  return milestones;
}
export function contextualHint(state) {
  if (state.phase === 'bite') return 'teraz! zacinaj szybko, ale miękko';
  if (state.phase === 'fight' && state.fight) {
    if (state.fight.tension > 70) return 'napięcie wysokie: oddaj trochę żyłki (give)';
    if (state.fight.direction !== 0) return 'prowadź wędkę przeciwnie do ryby';
    return 'zwijaj spokojnie (reel), patrz na napięcie';
  }
  if (state.bag.length >= state.bagCapacity) return 'koszyk pełny: sprzedaj ryby w sklepie';
  const baitTotal = Object.values(state.baitInventory).reduce((s, n) => s + n, 0);
  if (baitTotal === 0) return 'brak przynęty: kup sata andagi';
  const hour = state.minuteOfDay / 60;
  if (hour >= 14 && hour < 18) return 'popołudnie: pani popołudnie i sata andagi działają najlepiej';
  if (state.weather.id === 'rain' || state.weather.id === 'drizzle') {
    return 'deszcz: ryby biorą chętniej, zwłaszcza w potoku';
  }
  if (state.weather.id === 'storm') return 'burza: lepiej przeczekac albo spać';
  return 'rzucaj pod trzciny i patrz na spławik jak na mała chmurę';
}
