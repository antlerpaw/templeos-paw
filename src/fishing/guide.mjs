import { BAITS, LAKES, LINES, RODS, SPECIES } from './catalog.mjs';
import { bestSpot } from './casting.mjs';
import { expectedValueOfCast } from './fish.mjs';
import { lakeHealth } from './ecology.mjs';
import { forecast, minuteLabel } from './environment.mjs';
import { rngOf } from './session.mjs';
import { shopStock } from './economy.mjs';
import { roundTo } from './rng.mjs';
export function lakeRanking(state) {
  const savedLocation = state.locationId;
  const savedSpot = state.spotId;
  const rows = [];
  for (const lake of LAKES) {
    state.locationId = lake.id;
    state.spotId = lake.spots[0].id;
    const best = bestSpot(state);
    const ev = best ? expectedValueOfCast(state, {
      baitId: state.baitId, spot: best.spot, depth: best.cast.depth,
    }) : { expectedCoins: 0, biteChance: 0, top: [] };
    rows.push({
      lakeId: lake.id, lakeName: lake.name, fee: lake.fee,
      spotId: best?.spot.id, spotName: best?.spot.name,
      expectedCoins: ev.expectedCoins, biteChance: ev.biteChance,
      topSpecies: ev.top?.[0] ?? null,
      health: lakeHealth(state, lake.id).health,
      score: roundTo(ev.expectedCoins + lakeHealth(state, lake.id).health * 4 - lake.fee / 10, 2),
    });
  }
  state.locationId = savedLocation;
  state.spotId = savedSpot;
  return rows.sort((a, b) => b.score - a.score);
}
export function speciesGuide(query = '') {
  const q = query.toLowerCase();
  return SPECIES
    .filter((species) => !q || species.name.includes(q) || species.id.includes(q)
      || species.habitats.some((tag) => tag.includes(q)))
    .map((species) => ({
      id: species.id, name: species.name, rarity: species.rarity,
      habitats: species.habitats, seasons: species.seasons,
      hours: `${species.hours[0]}-${species.hours[1]}`,
      baitTags: species.baitTags,
      size: `${species.minCm}-${species.maxCm} cm`,
      tip: species.rarity >= 4
        ? 'rzadka: cierpliwosc, dobra zylka i sata andagi'
        : 'low spokojnie, patrz na splawik',
    }));
}
export function upgradePath(state) {
  const stock = shopStock(state);
  const priceOf = (kind, id) => stock.find((item) => item.kind === kind && item.id === id)?.price ?? 0;
  const nextRod = RODS.filter((rod) => !state.ownedRods.includes(rod.id))
    .sort((a, b) => a.price - b.price)[0] ?? null;
  const nextLine = LINES.filter((line) => !state.ownedLines.includes(line.id))
    .sort((a, b) => a.price - b.price)[0] ?? null;
  const baitAdvice = BAITS
    .map((bait) => ({ bait, price: priceOf('bait', bait.id),
      value: roundTo(bait.attract / Math.max(1, priceOf('bait', bait.id)), 3) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 3);
  return {
    coins: state.coins,
    nextRod: nextRod ? { ...nextRod, shopPrice: priceOf('rod', nextRod.id),
      affordable: state.coins >= priceOf('rod', nextRod.id) } : null,
    nextLine: nextLine ? { ...nextLine, shopPrice: priceOf('line', nextLine.id),
      affordable: state.coins >= priceOf('line', nextLine.id) } : null,
    baitAdvice: baitAdvice.map((entry) => ({
      id: entry.bait.id, name: entry.bait.name, price: entry.price, value: entry.value,
    })),
  };
}
export function dailyPlan(state) {
  const ranking = lakeRanking(state);
  const rng = rngOf(state);
  const weatherForecast = forecast(state, rng, 3);
  const plan = [
    { at: '06:00', action: 'swit: low w potoku albo przy trzcinach' },
    { at: '09:00', action: `najlepsze miejsce teraz: ${ranking[0].lakeName} (${ranking[0].spotName})` },
    { at: '12:00', action: 'poludnie: sprzedaj ryby, kup sata andagi, napraw wedke' },
    { at: '15:00', action: 'popoludnie z Panią Popoludnie: herbata i slodka przyneta' },
    { at: '18:00', action: 'wieczor: duze ryby wychodza na plytka wode' },
    { at: '21:00', action: 'noc: swiecacy granulat i ploc ksiezycowa, albo sen' },
  ];
  return {
    day: state.day,
    now: minuteLabel(state.minuteOfDay),
    bestLake: ranking[0],
    forecast: weatherForecast,
    plan,
    upgrade: upgradePath(state),
  };
}
export function renderGuide(state) {
  const plan = dailyPlan(state);
  const lines = [
    `przewodnik na dzien ${plan.day} (teraz ${plan.now})`,
    `najlepsze jezioro: ${plan.bestLake.lakeName}, ${plan.bestLake.spotName}, `
      + `oczekiwane ${plan.bestLake.expectedCoins} monet/rzut`,
    'prognoza: ' + plan.forecast.map((f) => `+${f.inHours}h ${f.label}`).join(', '),
  ];
  for (const step of plan.plan) lines.push(`${step.at} ${step.action}`);
  if (plan.upgrade.nextRod) {
    lines.push(`nastepna wedka: ${plan.upgrade.nextRod.name} za ${plan.upgrade.nextRod.shopPrice}`);
  }
  if (plan.upgrade.nextLine) {
    lines.push(`nastepna zylka: ${plan.upgrade.nextLine.name} za ${plan.upgrade.nextLine.shopPrice}`);
  }
  return lines.join('\n');
}
