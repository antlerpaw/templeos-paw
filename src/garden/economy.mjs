// Inventory, dynamic market prices, shop stock, contracts and wallet.
import { clamp, round2 } from "./rng.mjs";
import { ITEMS, PLANTS, basePrice, displayName, getPlant, parseCropId, parseSeedId,
  plantsForSeason } from "./catalog.mjs";

export function createInventory(initial = {}) {
  const inv = { items: {}, grades: {} };
  for (const [id, qty] of Object.entries(initial)) addItem(inv, id, qty);
  return inv;
}

export function addItem(inv, id, qty = 1, grade = null) {
  if (qty <= 0) return inv.items[id] || 0;
  inv.items[id] = (inv.items[id] || 0) + qty;
  if (grade) {
    inv.grades[id] = inv.grades[id] || {};
    inv.grades[id][grade] = (inv.grades[id][grade] || 0) + qty;
  }
  return inv.items[id];
}

export function removeItem(inv, id, qty = 1) {
  const have = inv.items[id] || 0;
  if (have < qty) return false;
  inv.items[id] = have - qty;
  if (inv.items[id] === 0) delete inv.items[id];
  if (inv.grades[id]) {
    let left = qty;
    for (const g of ["D", "C", "B", "A", "S"]) {
      const take = Math.min(left, inv.grades[id][g] || 0);
      inv.grades[id][g] -= take;
      left -= take;
      if (!left) break;
    }
  }
  return true;
}

export function countItem(inv, id) {
  return inv.items[id] || 0;
}

export function inventoryList(inv) {
  return Object.entries(inv.items)
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => ({ id, qty, name: displayName(id), baseValue: basePrice(id) * qty }))
    .sort((a, b) => b.baseValue - a.baseValue);
}

export function inventoryValue(inv, market = null) {
  return inventoryList(inv).reduce((sum, e) =>
    sum + (market ? priceFor(market, e.id) * e.qty : e.baseValue), 0);
}

export function hasIngredients(inv, needs) {
  return Object.entries(needs).every(([id, qty]) => countItem(inv, id) >= qty);
}

export function consumeIngredients(inv, needs) {
  if (!hasIngredients(inv, needs)) {
    const missing = Object.entries(needs)
      .filter(([id, qty]) => countItem(inv, id) < qty)
      .map(([id, qty]) => ({ id, need: qty, have: countItem(inv, id) }));
    return { ok: false, missing };
  }
  for (const [id, qty] of Object.entries(needs)) removeItem(inv, id, qty);
  return { ok: true };
}

// --- Market -------------------------------------------------------------
export function createMarket(seedDay = 0) {
  return { day: seedDay, drift: {}, history: {}, soldToday: {}, boughtToday: {},
    festivalBoost: 1 };
}

export function seasonalDemand(id, season) {
  const crop = parseCropId(id);
  if (crop) {
    const def = getPlant(crop);
    if (def.seasons.includes(season)) return 0.9; // plentiful in season
    return 1.45; // out-of-season treats fetch more
  }
  const seed = parseSeedId(id);
  if (seed) {
    const def = getPlant(seed);
    return def.seasons.includes(season) ? 1.15 : 0.8;
  }
  if (id === "deer-snack") return season === "winter" ? 1.3 : 1;
  if (id === "cloud-lantern") return season === "autumn" ? 1.4 : 1;
  return 1;
}

export function priceFor(market, id, season = "spring") {
  const base = basePrice(id);
  const drift = market.drift[id] ?? 1;
  const sold = market.soldToday[id] || 0;
  const saturation = clamp(1 - sold * 0.04, 0.55, 1);
  const price = base * drift * seasonalDemand(id, season) * saturation * market.festivalBoost;
  return Math.max(1, Math.round(price));
}

export function marketDayTick(market, day, rng, season) {
  market.day = day;
  market.soldToday = {};
  market.boughtToday = {};
  const watched = [...PLANTS.map((p) => `crop:${p.id}`),
    ...PLANTS.map((p) => `seed:${p.id}`), ...ITEMS.map((i) => i.id)];
  for (const id of watched) {
    const cur = market.drift[id] ?? 1;
    const meanRevert = (1 - cur) * 0.12;
    const shock = rng.chance(0.03) ? rng.range(-0.25, 0.35) : 0;
    market.drift[id] = round2(clamp(cur + meanRevert + rng.gaussian(0, 0.045) + shock, 0.45, 2.2));
    market.history[id] = market.history[id] || [];
    market.history[id].push(priceFor(market, id, season));
    if (market.history[id].length > 56) market.history[id].shift();
  }
  return market;
}

export function priceTrend(market, id) {
  const h = market.history[id] || [];
  if (h.length < 3) return { trend: "flat", changePct: 0 };
  const recent = h.slice(-3).reduce((a, b) => a + b, 0) / 3;
  const older = h.slice(-8, -3);
  const base = older.length ? older.reduce((a, b) => a + b, 0) / older.length : h[0];
  const changePct = base ? round2(((recent - base) / base) * 100) : 0;
  return { trend: changePct > 4 ? "rising" : changePct < -4 ? "falling" : "flat", changePct };
}

export function bestDeals(market, season, n = 5) {
  const ids = [...PLANTS.map((p) => `seed:${p.id}`), ...ITEMS.map((i) => i.id)];
  return ids.map((id) => ({ id, name: displayName(id), price: priceFor(market, id, season),
    base: basePrice(id), ratio: round2(priceFor(market, id, season) / basePrice(id)) }))
    .sort((a, b) => a.ratio - b.ratio).slice(0, n);
}

// --- Shop ---------------------------------------------------------------
export function generateShopStock(market, season, rng, level = 1) {
  const stock = [];
  const seasonal = plantsForSeason(season);
  const seedPicks = rng.sample(seasonal, Math.min(seasonal.length, 5 + level));
  for (const p of seedPicks) {
    stock.push({ id: `seed:${p.id}`, qty: rng.int(3, 10),
      price: priceFor(market, `seed:${p.id}`, season) });
  }
  const offSeason = PLANTS.filter((p) => !p.seasons.includes(season));
  if (offSeason.length && rng.chance(0.7)) {
    const p = rng.pick(offSeason);
    stock.push({ id: `seed:${p.id}`, qty: rng.int(1, 3),
      price: priceFor(market, `seed:${p.id}`, season) });
  }
  const basics = ITEMS.filter((i) => ["fertilizer", "treatment", "ingredient", "amendment"]
    .includes(i.kind));
  for (const item of rng.sample(basics, 6)) {
    stock.push({ id: item.id, qty: rng.int(2, 8), price: priceFor(market, item.id, season) });
  }
  const fancy = ITEMS.filter((i) => ["tool", "decor", "gift"].includes(i.kind));
  for (const item of rng.sample(fancy, Math.min(3, 1 + level))) {
    stock.push({ id: item.id, qty: rng.int(1, 3), price: priceFor(market, item.id, season) });
  }
  return stock;
}

export function createWallet(coins = 200) {
  return { coins, earned: 0, spent: 0, debt: 0 };
}

export function buyFromShop(wallet, inv, stock, id, qty = 1) {
  const entry = stock.find((s) => s.id === id);
  if (!entry) return { ok: false, reason: "not-stocked" };
  if (entry.qty < qty) return { ok: false, reason: "out-of-stock", have: entry.qty };
  const cost = entry.price * qty;
  if (wallet.coins < cost) return { ok: false, reason: "too-expensive", cost, coins: wallet.coins };
  wallet.coins -= cost;
  wallet.spent += cost;
  entry.qty -= qty;
  addItem(inv, id, qty);
  return { ok: true, cost, coins: wallet.coins };
}

export function sellToMarket(wallet, inv, market, id, qty = 1, season = "spring", opts = {}) {
  if (countItem(inv, id) < qty) return { ok: false, reason: "not-owned" };
  let unit = priceFor(market, id, season);
  if (opts.grade) {
    const mult = { S: 2, A: 1.5, B: 1.15, C: 1, D: 0.6 }[opts.grade] ?? 1;
    unit = Math.round(unit * mult);
  }
  if (opts.unitValue) unit = Math.max(unit, opts.unitValue);
  const gross = unit * qty;
  const fee = Math.floor(gross * (opts.feeRate ?? 0.05));
  const net = gross - fee;
  removeItem(inv, id, qty);
  wallet.coins += net;
  wallet.earned += net;
  market.soldToday[id] = (market.soldToday[id] || 0) + qty;
  return { ok: true, unit, gross, fee, net, coins: wallet.coins };
}

export function sellAllCrops(wallet, inv, market, season) {
  const results = [];
  for (const entry of inventoryList(inv)) {
    if (parseCropId(entry.id) || entry.id.startsWith("dish:")) {
      results.push({ id: entry.id, ...sellToMarket(wallet, inv, market, entry.id, entry.qty, season) });
    }
  }
  return { results, totalNet: results.reduce((a, r) => a + (r.net || 0), 0) };
}

// --- Contracts ----------------------------------------------------------
let nextContractId = 1;
export function generateContract(day, season, rng, level = 1) {
  const crops = plantsForSeason(season);
  const def = rng.pick(crops.length ? crops : PLANTS);
  const qty = rng.int(2, 4 + level * 2);
  const reward = Math.round(def.sellPrice * qty * rng.range(1.25, 1.7));
  const buyers = ["piekarnia Chmurka", "herbaciarnia Osaka", "stołówka jelonków",
    "kawiarnia Pieczątka", "festiwalowa kuchnia"];
  return { id: nextContractId++, cropId: `crop:${def.id}`, plantId: def.id, qty,
    reward, buyer: rng.pick(buyers), issuedDay: day, dueDay: day + rng.int(5, 10),
    status: "open", bonusStamp: rng.chance(0.4) };
}

export function fulfillContract(contract, wallet, inv, day) {
  if (contract.status !== "open") return { ok: false, reason: contract.status };
  if (day > contract.dueDay) { contract.status = "expired"; return { ok: false, reason: "expired" }; }
  if (countItem(inv, contract.cropId) < contract.qty) {
    return { ok: false, reason: "not-enough", have: countItem(inv, contract.cropId) };
  }
  removeItem(inv, contract.cropId, contract.qty);
  const earlyBonus = day < contract.dueDay - 2 ? Math.round(contract.reward * 0.15) : 0;
  wallet.coins += contract.reward + earlyBonus;
  wallet.earned += contract.reward + earlyBonus;
  contract.status = "done";
  return { ok: true, reward: contract.reward, earlyBonus, coins: wallet.coins,
    stamp: contract.bonusStamp };
}

export function expireContracts(contracts, day) {
  const expired = [];
  for (const c of contracts) {
    if (c.status === "open" && day > c.dueDay) { c.status = "expired"; expired.push(c); }
  }
  return expired;
}

export function takeLoan(wallet, amount) {
  if (amount <= 0 || amount > 1000) return { ok: false, reason: "amount" };
  wallet.coins += amount;
  wallet.debt += Math.round(amount * 1.1);
  return { ok: true, debt: wallet.debt, coins: wallet.coins };
}

export function repayLoan(wallet, amount = Infinity) {
  const pay = Math.min(amount, wallet.debt, wallet.coins);
  wallet.coins -= pay;
  wallet.debt -= pay;
  return { ok: true, paid: pay, debt: wallet.debt, coins: wallet.coins };
}

export function netWorth(wallet, inv, market, season) {
  return wallet.coins - wallet.debt + inventoryValue(inv, market);
}

// --- Haggling, price forecasting and portfolio advice. --------------------
export function haggle(market, id, season, rng, skill = 0.5) {
  const list = priceFor(market, id, season);
  const charm = clamp(skill + rng.gaussian(0, 0.15), 0, 1);
  const discount = clamp(charm * 0.22 - 0.03, 0, 0.25);
  const accepted = rng.chance(0.35 + charm * 0.55);
  return { listPrice: list, offered: Math.max(1, Math.round(list * (1 - discount))),
    discount: round2(discount), accepted,
    text: accepted ? "sklepikarz kiwa głową: „dla ciebie, ogrodniczko…”"
      : "sklepikarz kręci głową: „cena to cena, chmurko”" };
}

export function forecastPrice(market, id, season, daysAhead = 7) {
  const trend = priceTrend(market, id);
  const now = priceFor(market, id, season);
  const dailyDrift = clamp(trend.changePct / 100 / 5, -0.04, 0.04);
  const meanReversion = ((market.drift[id] ?? 1) - 1) * -0.1;
  const projected = Math.max(1, Math.round(now
    * Math.pow(1 + dailyDrift + meanReversion, daysAhead)));
  return { now, projected, daysAhead, trend: trend.trend,
    advice: projected > now * 1.08 ? "poczekaj ze sprzedażą"
      : projected < now * 0.92 ? "sprzedawaj teraz" : "cena stabilna" };
}

export function portfolioAdvice(wallet, inv, market, season) {
  const held = inventoryList(inv).filter((e) => parseCropId(e.id) || e.id.startsWith("dish:"));
  const advice = held.map((e) => ({ id: e.id, name: e.name, qty: e.qty,
    ...forecastPrice(market, e.id, season) }));
  const sellNow = advice.filter((a) => a.advice === "sprzedawaj teraz");
  const hold = advice.filter((a) => a.advice === "poczekaj ze sprzedażą");
  return { advice, sellNow: sellNow.map((a) => a.id), hold: hold.map((a) => a.id),
    cashRatio: round2(wallet.coins / Math.max(1, netWorth(wallet, inv, market, season))) };
}

export function bulkDiscount(qty) {
  if (qty >= 20) return 0.15;
  if (qty >= 10) return 0.1;
  if (qty >= 5) return 0.05;
  return 0;
}

export function buyBulk(wallet, inv, stock, id, qty) {
  const entry = stock.find((s) => s.id === id);
  if (!entry) return { ok: false, reason: "not-stocked" };
  const take = Math.min(qty, entry.qty);
  if (take <= 0) return { ok: false, reason: "out-of-stock" };
  const discount = bulkDiscount(take);
  const cost = Math.round(entry.price * take * (1 - discount));
  if (wallet.coins < cost) return { ok: false, reason: "too-expensive", cost };
  wallet.coins -= cost;
  wallet.spent += cost;
  entry.qty -= take;
  addItem(inv, id, take);
  return { ok: true, qty: take, cost, discount, saved: entry.price * take - cost };
}
