import { Rng, clamp, mean, round2 } from "./rng.mjs";
import { SHOP_DEFS, shopById } from "./content.mjs";
export function createWallet(startCoins = 500) {
  return { coins: startCoins, ledger: [{ day: 0, kind: "start", amount: startCoins, balance: startCoins, note: "first pocket money" }], inventory: {}, totalEarned: startCoins, totalSpent: 0 };
}
export function earn(wallet, amount, kind = "earn", day = 0, note = "") {
  const amt = Math.max(0, Math.round(amount));
  wallet.coins += amt;
  wallet.totalEarned += amt;
  wallet.ledger.push({ day, kind, amount: amt, balance: wallet.coins, note });
  return wallet.coins;
}
export function spend(wallet, amount, kind = "spend", day = 0, note = "") {
  const amt = Math.max(0, Math.round(amount));
  if (wallet.coins < amt) return { ok: false, reason: "not enough coins", coins: wallet.coins, needed: amt };
  wallet.coins -= amt;
  wallet.totalSpent += amt;
  wallet.ledger.push({ day, kind, amount: -amt, balance: wallet.coins, note });
  return { ok: true, coins: wallet.coins, spent: amt };
}
export function weeklyAllowance(dayIndex) {
  return dayIndex % 5 === 0 ? 220 : 0;
}
export function createShop(seed = 1) {
  const rng = new Rng("shop:" + seed);
  return {
    seed,
    items: SHOP_DEFS.map((d) => ({ ...d, basePrice: d.price, price: d.price, sold: 0 })),
    day: 0,
    rngState: rng.snapshot(),
  };
}
export function shopItem(shop, itemId) {
  return shop.items.find((i) => i.id === itemId) ?? null;
}
export function dynamicPrice(item, day = 0) {
  const scarcity = item.stock <= 3 ? 1.28 : item.stock <= 7 ? 1.12 : item.stock >= 18 ? 0.92 : 1;
  const weekend = day % 5 === 4 ? 1.06 : 1;
  const popularity = 1 + Math.min(0.22, item.sold * 0.008);
  return Math.max(5, Math.round(item.basePrice * scarcity * weekend * popularity / 5) * 5);
}
export function refreshShop(shop, day, rng = new Rng("shop-day:" + shop.seed + ":" + day)) {
  shop.day = day;
  for (const item of shop.items) {
    if (day % 5 === 0) item.stock = Math.min(shopById(item.id).stock + 6, item.stock + rng.int(4, 10));
    item.price = dynamicPrice(item, day);
  }
  return shop;
}
export function buyItem(wallet, shop, itemId, day = 0, qty = 1) {
  const item = shopItem(shop, itemId);
  if (!item) return { ok: false, reason: "unknown item" };
  if (item.stock < qty) return { ok: false, reason: "out of stock" };
  const price = dynamicPrice(item, day) * qty;
  const paid = spend(wallet, price, "shop", day, item.name);
  if (!paid.ok) return paid;
  item.stock -= qty;
  item.sold += qty;
  wallet.inventory[itemId] = (wallet.inventory[itemId] ?? 0) + qty;
  return { ok: true, itemId, qty, price, coins: wallet.coins, item: { ...item } };
}
export function useItem(wallet, itemId) {
  const def = shopById(itemId);
  if (!def) return { ok: false, reason: "unknown item" };
  if ((wallet.inventory[itemId] ?? 0) <= 0) return { ok: false, reason: "not in bag" };
  wallet.inventory[itemId]--;
  if (wallet.inventory[itemId] === 0) delete wallet.inventory[itemId];
  return { ok: true, itemId, energy: def.energy, mood: def.mood, kind: def.kind, name: def.name };
}
export function inventoryList(wallet) {
  return Object.entries(wallet.inventory).map(([id, qty]) => ({ id, qty, name: shopById(id)?.name ?? id, kind: shopById(id)?.kind ?? "misc" }));
}
export function inventoryValue(wallet, shop = null) {
  let total = 0;
  for (const [id, qty] of Object.entries(wallet.inventory)) {
    const price = shop ? dynamicPrice(shopItem(shop, id) ?? shopById(id)) : shopById(id)?.price ?? 0;
    total += price * qty;
  }
  return total;
}
export function savingsGoalProgress(wallet, goal = 1000) {
  return { coins: wallet.coins, goal, ratio: clamp(wallet.coins / goal, 0, 1), remaining: Math.max(0, goal - wallet.coins), reached: wallet.coins >= goal };
}
export function spendingByKind(wallet) {
  const out = {};
  for (const e of wallet.ledger) {
    if (!out[e.kind]) out[e.kind] = { earned: 0, spent: 0, count: 0 };
    if (e.amount >= 0) out[e.kind].earned += e.amount;
    else out[e.kind].spent += -e.amount;
    out[e.kind].count++;
  }
  return out;
}
export function dailyNet(wallet) {
  const byDay = {};
  for (const e of wallet.ledger) byDay[e.day] = (byDay[e.day] ?? 0) + e.amount;
  return Object.entries(byDay).map(([day, net]) => ({ day: Number(day), net })).sort((a, b) => a.day - b.day);
}
export function budgetAdvice(wallet, daysLeft = 10) {
  const recent = wallet.ledger.slice(-14);
  const spent = recent.filter((e) => e.amount < 0).reduce((a, e) => a - e.amount, 0);
  const earnedAmt = recent.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const burn = spent / Math.max(1, Math.min(14, wallet.ledger.length));
  const runway = burn > 0 ? wallet.coins / burn : Infinity;
  let advice = "calm pocket, like a slow cloud";
  if (wallet.coins < 80) advice = "very light pocket: do a quest or wait for allowance";
  else if (runway < daysLeft * 0.5) advice = "spending a bit fast for the days left";
  else if (wallet.coins > 1200) advice = "rich cloud: consider a gift or festival ribbon";
  return { coins: wallet.coins, recentSpent: spent, recentEarned: earnedAmt, dailyBurn: round2(burn), runwayDays: runway === Infinity ? null : Math.round(runway), advice };
}
export function priceIndex(shop) {
  return mean(shop.items, (i) => dynamicPrice(i, shop.day) / i.basePrice);
}
export function cheapestFood(shop) {
  const foods = shop.items.filter((i) => i.kind === "food" && i.stock > 0);
  if (foods.length === 0) return null;
  return foods.sort((a, b) => dynamicPrice(a, shop.day) / Math.max(1, a.energy) - dynamicPrice(b, shop.day) / Math.max(1, b.energy))[0];
}
export function giftSuggestions(shop, budget = 200) {
  return shop.items.filter((i) => (i.kind === "gift" || i.kind === "food") && dynamicPrice(i, shop.day) <= budget && i.stock > 0).sort((a, b) => b.mood - a.mood);
}
export function simulatePrices(seed = 1, days = 20) {
  const shop = createShop(seed);
  const wallet = createWallet(5000);
  const rng = new Rng("price-sim:" + seed);
  const series = [];
  for (let d = 0; d < days; d++) {
    refreshShop(shop, d, rng);
    const item = rng.pick(shop.items);
    if (rng.bool(0.7)) buyItem(wallet, shop, item.id, d, 1);
    series.push({ day: d, index: round2(priceIndex(shop)), sataPrice: dynamicPrice(shopItem(shop, "sata-andagi"), d) });
  }
  return series;
}
