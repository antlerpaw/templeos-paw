import { INGREDIENTS, RECIPES, getIngredient, getRecipe, getSupplier } from "./catalog.mjs";
import { clamp, roundMoney } from "./rng.mjs";
export function createInventory(starting = {}) {
  const stock = {};
  const batches = {};
  for (const ingredient of INGREDIENTS) {
    stock[ingredient.id] = 0;
    batches[ingredient.id] = [];
  }
  const inventory = { stock, batches, orders: [], waste: [], day: 1, nextOrder: 1 };
  for (const [id, qty] of Object.entries(starting)) addStock(inventory, id, qty, 1);
  return inventory;
}
export function defaultStartingStock(scale = 1) {
  const stock = {};
  for (const ingredient of INGREDIENTS) {
    const base = ingredient.shelf <= 7 ? 30 : ingredient.shelf <= 30 ? 42 : 34;
    stock[ingredient.id] = Math.round(base * scale);
  }
  stock.flour = Math.round(170 * scale);
  stock.sugar = Math.round(115 * scale);
  stock.egg = Math.round(115 * scale);
  stock.milk = Math.round(105 * scale);
  stock.cream = Math.round(62 * scale);
  return stock;
}
export function addStock(inventory, ingredientId, qty, day = inventory.day) {
  const ingredient = getIngredient(ingredientId);
  if (!(qty > 0)) return 0;
  const amount = Math.floor(qty);
  if (amount <= 0) return 0;
  inventory.stock[ingredientId] = (inventory.stock[ingredientId] ?? 0) + amount;
  inventory.batches[ingredientId] = inventory.batches[ingredientId] ?? [];
  inventory.batches[ingredientId].push({ qty: amount, receivedDay: day, expiresDay: day + ingredient.shelf });
  inventory.batches[ingredientId].sort((a, b) => a.expiresDay - b.expiresDay);
  return amount;
}
export function removeStock(inventory, ingredientId, qty) {
  getIngredient(ingredientId);
  const have = inventory.stock[ingredientId] ?? 0;
  if (have < qty) return false;
  let remaining = qty;
  const batches = inventory.batches[ingredientId] ?? [];
  while (remaining > 0 && batches.length) {
    const batch = batches[0];
    const taken = Math.min(batch.qty, remaining);
    batch.qty -= taken;
    remaining -= taken;
    if (batch.qty <= 0) batches.shift();
  }
  inventory.stock[ingredientId] = have - qty;
  return true;
}
export function consumeRecipe(inventory, recipeId, servings = 1) {
  const recipe = getRecipe(recipeId);
  for (const [id, qty] of Object.entries(recipe.needs)) {
    if ((inventory.stock[id] ?? 0) < qty * servings) return false;
  }
  for (const [id, qty] of Object.entries(recipe.needs)) removeStock(inventory, id, qty * servings);
  return true;
}
export function refundRecipe(inventory, recipeId, servings = 1) {
  const recipe = getRecipe(recipeId);
  for (const [id, qty] of Object.entries(recipe.needs)) addStock(inventory, id, qty * servings);
  return true;
}
export function stockValue(inventory) {
  let total = 0;
  for (const ingredient of INGREDIENTS) total += (inventory.stock[ingredient.id] ?? 0) * ingredient.cost;
  return roundMoney(total);
}
export function stockUnits(inventory) {
  return Object.values(inventory.stock).reduce((a, b) => a + b, 0);
}
export function lowStock(inventory, threshold = 8) {
  return INGREDIENTS.filter((i) => (inventory.stock[i.id] ?? 0) <= threshold)
    .map((i) => ({ id: i.id, name: i.name, qty: inventory.stock[i.id] ?? 0, shelf: i.shelf }))
    .sort((a, b) => a.qty - b.qty);
}
export function expiringSoon(inventory, withinDays = 2) {
  const result = [];
  for (const ingredient of INGREDIENTS) {
    for (const batch of inventory.batches[ingredient.id] ?? []) {
      const left = batch.expiresDay - inventory.day;
      if (left <= withinDays) result.push({ id: ingredient.id, qty: batch.qty, daysLeft: left, expiresDay: batch.expiresDay });
    }
  }
  return result.sort((a, b) => a.daysLeft - b.daysLeft);
}
export function spoilExpired(inventory, day = inventory.day) {
  inventory.day = day;
  const spoiled = [];
  for (const ingredient of INGREDIENTS) {
    const batches = inventory.batches[ingredient.id] ?? [];
    const kept = [];
    for (const batch of batches) {
      if (batch.expiresDay <= day) {
        spoiled.push({ id: ingredient.id, qty: batch.qty, value: roundMoney(batch.qty * ingredient.cost), day });
        inventory.stock[ingredient.id] = Math.max(0, (inventory.stock[ingredient.id] ?? 0) - batch.qty);
      } else {
        kept.push(batch);
      }
    }
    inventory.batches[ingredient.id] = kept;
  }
  inventory.waste.push(...spoiled);
  return spoiled;
}
export function wasteValue(inventory) {
  return roundMoney(inventory.waste.reduce((acc, item) => acc + item.value, 0));
}
export function supplierPrice(supplierId, ingredientId, qty = 1) {
  const supplier = getSupplier(supplierId);
  const ingredient = getIngredient(ingredientId);
  let markup = supplier.markup;
  const matchesTag = supplier.tags.includes("all") || ingredient.tags.some((tag) => supplier.tags.includes(tag));
  if (matchesTag) markup *= 0.96;
  if (qty >= 50) markup *= 0.92;
  else if (qty >= 25) markup *= 0.96;
  else if (qty < 5) markup *= 1.08;
  return roundMoney(ingredient.cost * markup);
}
export function bestSupplierFor(ingredientId, qty = 20) {
  const options = [];
  for (const supplierId of ["cloud-market", "okinawa-box", "farm-soft", "sakura-import", "night-bakery", "jelonek-garden"]) {
    const supplier = getSupplier(supplierId);
    const unit = supplierPrice(supplierId, ingredientId, qty);
    const score = unit * (2 - supplier.reliability) + supplier.deliveryDays * 0.04;
    options.push({ supplierId, unit, total: roundMoney(unit * qty), deliveryDays: supplier.deliveryDays, reliability: supplier.reliability, score });
  }
  return options.sort((a, b) => a.score - b.score);
}
export function quoteOrder(supplierId, items) {
  const supplier = getSupplier(supplierId);
  const lines = [];
  let subtotal = 0;
  for (const [id, qty] of Object.entries(items)) {
    if (!(qty > 0)) continue;
    const unit = supplierPrice(supplierId, id, qty);
    const lineTotal = roundMoney(unit * qty);
    lines.push({ id, qty, unit, lineTotal });
    subtotal += lineTotal;
  }
  subtotal = roundMoney(subtotal);
  const deliveryFee = subtotal >= 150 ? 0 : subtotal >= 75 ? 4 : 8;
  return {
    supplierId,
    lines,
    subtotal,
    deliveryFee,
    total: roundMoney(subtotal + deliveryFee),
    deliveryDays: supplier.deliveryDays,
    meetsMinimum: subtotal >= supplier.minOrder,
    minOrder: supplier.minOrder,
  };
}
export function placeOrder(inventory, supplierId, items, day = inventory.day) {
  const quote = quoteOrder(supplierId, items);
  if (!quote.lines.length) return { ok: false, reason: "empty", quote };
  if (!quote.meetsMinimum) return { ok: false, reason: "below-minimum", quote };
  const order = {
    id: `order-${inventory.nextOrder}`,
    supplierId,
    items: { ...items },
    quote,
    placedDay: day,
    arriveDay: day + quote.deliveryDays,
    status: quote.deliveryDays === 0 ? "arrived" : "pending",
  };
  inventory.nextOrder += 1;
  inventory.orders.push(order);
  if (order.status === "arrived") deliverOrder(inventory, order, day);
  return { ok: true, order, quote };
}
export function deliverOrder(inventory, order, day = inventory.day, rng = null) {
  if (order.status === "delivered") return { delivered: {}, shorted: {} };
  const supplier = getSupplier(order.supplierId);
  const delivered = {};
  const shorted = {};
  for (const [id, qty] of Object.entries(order.items)) {
    let amount = qty;
    if (rng && !rng.chance(supplier.reliability)) {
      amount = Math.floor(qty * rng.range(0.55, 0.9));
      shorted[id] = qty - amount;
    }
    if (amount > 0) {
      addStock(inventory, id, amount, day);
      delivered[id] = amount;
    }
  }
  order.status = "delivered";
  order.deliveredDay = day;
  return { delivered, shorted };
}
export function receiveDueOrders(inventory, day = inventory.day, rng = null) {
  inventory.day = day;
  const results = [];
  for (const order of inventory.orders) {
    if (order.status === "pending" && order.arriveDay <= day) {
      results.push({ orderId: order.id, ...deliverOrder(inventory, order, day, rng) });
    }
  }
  return results;
}
export function pendingOrders(inventory) {
  return inventory.orders.filter((order) => order.status === "pending");
}
export function forecastDemand(salesByRecipe, days = 3) {
  const needed = {};
  for (const [recipeId, sold] of Object.entries(salesByRecipe)) {
    let recipe;
    try {
      recipe = getRecipe(recipeId);
    } catch {
      continue;
    }
    const expectedServings = Math.ceil(sold * days * 1.15);
    for (const [id, qty] of Object.entries(recipe.needs)) {
      needed[id] = (needed[id] ?? 0) + qty * expectedServings;
    }
  }
  return needed;
}
export function reorderPlan(inventory, salesByRecipe, options = {}) {
  const days = options.days ?? 3;
  const safety = options.safety ?? 10;
  const dailySales = {};
  for (const [id, sold] of Object.entries(salesByRecipe)) dailySales[id] = sold / Math.max(1, options.elapsedDays ?? 1);
  const needed = forecastDemand(dailySales, days);
  const incoming = {};
  for (const order of pendingOrders(inventory)) {
    for (const [id, qty] of Object.entries(order.items)) incoming[id] = (incoming[id] ?? 0) + qty;
  }
  const plan = {};
  const reasons = {};
  for (const ingredient of INGREDIENTS) {
    const usable = inventory.batches[ingredient.id].reduce((sum, batch) =>
      sum + (batch.expiresDay > inventory.day ? batch.qty : 0), 0);
    const have = usable + (incoming[ingredient.id] ?? 0);
    const want = (needed[ingredient.id] ?? 0) + safety;
    const shortfall = want - have;
    if (shortfall > 0) {
      const capped = ingredient.shelf <= 5 ? Math.min(shortfall, 45) : shortfall;
      plan[ingredient.id] = Math.ceil(capped / 5) * 5;
      reasons[ingredient.id] = { have, want, shortfall };
    }
  }
  return { plan, reasons, estimatedCost: roundMoney(Object.entries(plan).reduce((acc, [id, qty]) => acc + getIngredient(id).cost * qty, 0)) };
}
export function coverageDays(inventory, salesByRecipe) {
  const daily = forecastDemand(salesByRecipe, 1);
  const result = {};
  for (const ingredient of INGREDIENTS) {
    const use = daily[ingredient.id] ?? 0;
    result[ingredient.id] = use > 0 ? Math.round(((inventory.stock[ingredient.id] ?? 0) / use) * 10) / 10 : Infinity;
  }
  return result;
}
export function bottleneckIngredients(inventory, limit = 6) {
  const usage = {};
  for (const recipe of RECIPES) {
    for (const [id, qty] of Object.entries(recipe.needs)) usage[id] = (usage[id] ?? 0) + qty;
  }
  return INGREDIENTS.map((ingredient) => ({
    id: ingredient.id,
    qty: inventory.stock[ingredient.id] ?? 0,
    usageWeight: usage[ingredient.id] ?? 0,
    pressure: (usage[ingredient.id] ?? 0) / Math.max(1, inventory.stock[ingredient.id] ?? 0),
  }))
    .sort((a, b) => b.pressure - a.pressure)
    .slice(0, limit);
}
export function inventoryHealth(inventory) {
  const low = lowStock(inventory, 6).length;
  const expiring = expiringSoon(inventory, 2).reduce((acc, item) => acc + item.qty, 0);
  const value = stockValue(inventory);
  const units = stockUnits(inventory);
  let score = 100;
  score -= low * 4;
  score -= Math.min(25, expiring * 0.35);
  if (units < 150) score -= 18;
  if (units > 1400) score -= 10;
  score -= Math.min(15, wasteValue(inventory) * 0.08);
  return { score: Math.round(clamp(score, 0, 100)), lowCount: low, expiringUnits: expiring, value, units, waste: wasteValue(inventory) };
}
export function transferStock(from, to, ingredientId, qty) {
  if (!removeStock(from, ingredientId, qty)) return false;
  addStock(to, ingredientId, qty, to.day);
  return true;
}
export function auditInventory(inventory) {
  const errors = [];
  for (const ingredient of INGREDIENTS) {
    const batchSum = (inventory.batches[ingredient.id] ?? []).reduce((acc, b) => acc + b.qty, 0);
    const stock = inventory.stock[ingredient.id] ?? 0;
    if (batchSum !== stock) errors.push(`${ingredient.id}: stock ${stock} batches ${batchSum}`);
    if (stock < 0) errors.push(`${ingredient.id}: negative`);
  }
  return { ok: errors.length === 0, errors };
}
export function serializeInventory(inventory) {
  return JSON.parse(JSON.stringify(inventory));
}
export function deserializeInventory(data) {
  const inventory = createInventory();
  if (!data) return inventory;
  inventory.day = data.day ?? 1;
  inventory.nextOrder = data.nextOrder ?? 1;
  inventory.orders = Array.isArray(data.orders) ? data.orders : [];
  inventory.waste = Array.isArray(data.waste) ? data.waste : [];
  for (const ingredient of INGREDIENTS) {
    inventory.stock[ingredient.id] = data.stock?.[ingredient.id] ?? 0;
    inventory.batches[ingredient.id] = Array.isArray(data.batches?.[ingredient.id]) ? data.batches[ingredient.id] : [];
    if (inventory.stock[ingredient.id] > 0 && inventory.batches[ingredient.id].length === 0) {
      inventory.batches[ingredient.id].push({ qty: inventory.stock[ingredient.id], receivedDay: inventory.day, expiresDay: inventory.day + ingredient.shelf });
    }
  }
  return inventory;
}
