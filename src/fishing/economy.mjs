import { BAITS, BAITS_BY_ID, LINES, LINES_BY_ID, RODS, RODS_BY_ID } from './catalog.mjs';
import { sellValue } from './fish.mjs';
import { addBait, baitCount } from './tackle.mjs';
import { clamp, hashString, roundTo } from './rng.mjs';
export function dailyPriceIndex(day, itemId) {
  const wave = Math.sin((day % 28) / 28 * Math.PI * 2 + (hashString(itemId) % 628) / 100);
  const jitter = ((hashString(`${day}:${itemId}`) % 21) - 10) / 100;
  return roundTo(clamp(1 + wave * 0.14 + jitter, 0.72, 1.42), 3);
}
export function fishPriceIndex(state) {
  const seasonWave = Math.sin((state.day % 112) / 112 * Math.PI * 2);
  return roundTo(clamp(1 + seasonWave * 0.08 + dailyPriceIndex(state.day, 'fish-market') * 0.12 - 0.12, 0.8, 1.3), 3);
}
export function shopStock(state) {
  const items = [];
  for (const bait of BAITS) {
    const index = dailyPriceIndex(state.day, bait.id);
    items.push({ kind: 'bait', id: bait.id, name: bait.name,
      price: Math.max(1, Math.round(bait.price * index)), basePrice: bait.price,
      index, owned: baitCount(state, bait.id), tags: bait.tags });
  }
  for (const rod of RODS) {
    if (rod.price === 0) continue;
    const index = dailyPriceIndex(state.day, rod.id);
    items.push({ kind: 'rod', id: rod.id, name: rod.name,
      price: Math.round(rod.price * index), basePrice: rod.price, index,
      owned: state.ownedRods.includes(rod.id) ? 1 : 0,
      detail: `moc ${rod.power}, kontrola ${rod.control}` });
  }
  for (const line of LINES) {
    if (line.price === 0) continue;
    const index = dailyPriceIndex(state.day, line.id);
    items.push({ kind: 'line', id: line.id, name: line.name,
      price: Math.round(line.price * index), basePrice: line.price, index,
      owned: state.ownedLines.includes(line.id) ? 1 : 0,
      detail: `wytrzymałość ${line.strength}` });
  }
  return items;
}
export function findShopItem(state, kind, id) {
  return shopStock(state).find((item) => item.kind === kind && item.id === id) ?? null;
}
export function buyItem(state, kind, id, amount = 1) {
  const item = findShopItem(state, kind, id);
  if (!item) return { ok: false, reason: 'not-in-shop' };
  const qty = kind === 'bait' ? clamp(Math.floor(amount), 1, 99) : 1;
  if (kind !== 'bait' && item.owned) return { ok: false, reason: 'already-owned' };
  const total = item.price * qty;
  if (state.coins < total) return { ok: false, reason: 'not-enough-coins', total };
  state.coins -= total;
  state.stats.spent += total;
  if (kind === 'bait') addBait(state, id, qty);
  if (kind === 'rod') {
    state.ownedRods.push(id);
    state.rodWearById[id] = 0;
  }
  if (kind === 'line') state.ownedLines.push(id);
  return { ok: true, item, qty, total, coins: state.coins };
}
export function sellFish(state, uid) {
  const index = state.bag.findIndex((fish) => fish.uid === uid);
  if (index < 0) return { ok: false, reason: 'fish-not-in-bag' };
  const [fish] = state.bag.splice(index, 1);
  const price = sellValue(fish, fishPriceIndex(state));
  state.coins += price;
  state.stats.earned += price;
  state.stats.sold += 1;
  return { ok: true, fish, price, coins: state.coins };
}
export function sellAll(state, filter = null) {
  const toSell = filter ? state.bag.filter(filter) : [...state.bag];
  let total = 0;
  const sold = [];
  for (const fish of toSell) {
    const result = sellFish(state, fish.uid);
    if (result.ok) {
      total += result.price;
      sold.push(result);
    }
  }
  return { ok: true, count: sold.length, total, sold, coins: state.coins };
}
export function sellCommon(state, maxRarity = 2) {
  return sellAll(state, (fish) => fish.rarity <= maxRarity);
}
export function priceTrend(state, itemId, days = 7) {
  const out = [];
  for (let offset = 0; offset < days; offset++) {
    const day = state.day + offset;
    out.push({ day, index: dailyPriceIndex(day, itemId) });
  }
  const first = out[0].index;
  const last = out[out.length - 1].index;
  return { days: out, direction: last > first + 0.03 ? 'up' : last < first - 0.03 ? 'down' : 'flat' };
}
export function bargainAdvice(state) {
  return shopStock(state)
    .filter((item) => item.index < 0.9)
    .sort((a, b) => a.index - b.index)
    .slice(0, 5)
    .map((item) => ({ ...item, saving: item.basePrice - item.price }));
}
export function canAfford(state, kind, id, amount = 1) {
  const item = findShopItem(state, kind, id);
  return Boolean(item && state.coins >= item.price * amount);
}
export function netWorth(state) {
  const bagValue = state.bag.reduce((sum, fish) => sum + sellValue(fish, fishPriceIndex(state)), 0);
  const baitValue = Object.entries(state.baitInventory).reduce((sum, [id, count]) => {
    return sum + (BAITS_BY_ID.get(id)?.price ?? 0) * count;
  }, 0);
  const rodValue = state.ownedRods.reduce((sum, id) => sum + (RODS_BY_ID.get(id)?.price ?? 0) * 0.6, 0);
  const lineValue = state.ownedLines.reduce((sum, id) => sum + (LINES_BY_ID.get(id)?.price ?? 0) * 0.5, 0);
  return Math.round(state.coins + bagValue + baitValue + rodValue + lineValue);
}
export function budgetPlan(state, goalCoins) {
  const missing = Math.max(0, goalCoins - state.coins);
  const bagValue = state.bag.reduce((sum, fish) => sum + sellValue(fish), 0);
  return {
    goalCoins, coins: state.coins, missing,
    bagValue, afterSellingBag: state.coins + bagValue,
    reachableBySelling: state.coins + bagValue >= goalCoins,
    advice: missing === 0 ? 'stać cie na to'
      : state.coins + bagValue >= goalCoins ? 'sprzedaj koszyk ryb'
        : 'łów dalej, najlepiej popołudniem na sata andagi',
  };
}
export function haggle(state, rng, kind, id) {
  const item = findShopItem(state, kind, id);
  if (!item) return { ok: false, reason: 'not-in-shop' };
  const charm = state.stats.catches > 20 ? 0.08 : 0;
  const discount = clamp(rng.range(0, 0.18) + charm, 0, 0.25);
  const price = Math.max(1, Math.round(item.price * (1 - discount)));
  return { ok: true, item, discount: roundTo(discount, 3), price,
    message: discount > 0.12 ? 'sprzedawczyni mruga i obniża cenę' : 'cena prawie bez zmian' };
}
