// npc.mjs - postacie, rozmowy, pamiec gosci i bot piekarz (planowanie produkcji).
import { NPC_BY_ID, NPCS, RECIPE_BY_ID, recipesForLevel } from "./catalog.mjs";
import { itemAcceptable, queueSummary } from "./customers.mjs";
import { maxBakeable, recipeProfitability, shoppingListFor, stockQty } from "./economy.mjs";
import { idealBakePlan } from "./oven.mjs";
import { clamp, round2 } from "./util.mjs";

export function createNpcMemory() {
  const memory = {};
  for (const npc of NPCS) {
    memory[npc.id] = {
      visits: 0,
      served: 0,
      happiness: 50,
      lastSeenDay: 0,
      favoriteServed: 0,
      giftsGiven: 0,
    };
  }
  return memory;
}

export function npcById(id) {
  return NPC_BY_ID[id] || null;
}

export function talkToNpc(state, npcId, rng) {
  const npc = npcById(npcId);
  if (!npc) return { ok: false, reason: "nieznana-postac" };
  if (!state.npcMemory) state.npcMemory = createNpcMemory();
  const memory = state.npcMemory[npcId];
  memory.visits += 1;
  memory.lastSeenDay = state.day;
  const line = chooseLine(state, npc, memory, rng);
  return {
    ok: true,
    npc: { id: npc.id, name: npc.name, emoji: npc.emoji, role: npc.role },
    line,
    happiness: memory.happiness,
    visits: memory.visits,
    hint: npcHint(state, npc),
  };
}

function chooseLine(state, npc, memory, rng) {
  if (state.festival && rng.chance(0.4)) {
    return `${state.festival.emoji} ${state.festival.name}! ${rng.pick(npc.lines)}`;
  }
  if (memory.happiness >= 80 && rng.chance(0.5)) {
    return `${rng.pick(npc.lines)} (dzieki za ostatnie ${favoriteName(npc)}!)`;
  }
  if (memory.visits === 1) {
    return `o... piekarnia pachnie chmurami. ${rng.pick(npc.lines)}`;
  }
  return rng.pick(npc.lines);
}

function favoriteName(npc) {
  const recipe = RECIPE_BY_ID[npc.likes[0]];
  return recipe ? recipe.name : "sata andagi";
}

export function npcHint(state, npc) {
  const liked = npc.likes
    .map((id) => RECIPE_BY_ID[id])
    .filter(Boolean)
    .filter((recipe) => recipe.level <= state.level);
  if (!liked.length) return null;
  const recipe = liked[0];
  const bakeable = maxBakeable(state.inventory, recipe);
  if (bakeable > 0) return `${npc.emoji} ${npc.name} uwielbia: ${recipe.emoji} ${recipe.name}`;
  return `${npc.emoji} ${npc.name} marzy o ${recipe.name}, ale brakuje skladnikow`;
}

export function onNpcServed(state, npcId, recipeId, satisfactionTotal) {
  if (!state.npcMemory) state.npcMemory = createNpcMemory();
  const npc = npcById(npcId);
  const memory = state.npcMemory[npcId];
  if (!npc || !memory) return null;
  memory.served += 1;
  memory.lastSeenDay = state.day;
  let delta = (satisfactionTotal - 55) / 6;
  if (npc.likes.includes(recipeId)) {
    delta += 6;
    memory.favoriteServed += 1;
  }
  if (npc.dislikes.includes(recipeId)) delta -= 8;
  memory.happiness = round2(clamp(memory.happiness + delta, 0, 100));
  const gift = maybeGift(state, npc, memory);
  return { npcId, happiness: memory.happiness, delta: round2(delta), gift };
}

function maybeGift(state, npc, memory) {
  // Szczesliwi staligiscie czasem zostawiaja drobiazg: monety albo skladnik.
  if (memory.happiness < 85) return null;
  if (memory.served % 5 !== 0) return null;
  memory.giftsGiven += 1;
  if (npc.id === "deer") return { kind: "stamp", stampId: "deer", note: "kopytko na szczescie 🦌" };
  if (npc.id === "osaka") return { kind: "coins", amount: 12, note: "znalazlam monety w chmurce ☁️" };
  return { kind: "coins", amount: 8, note: `${npc.emoji} napiwek z serca` };
}

export function deerVisitChance(state) {
  let chance = 0.1;
  if (state.upgrades?.["deer-corner"]) chance += 0.22;
  if (state.festival?.id === "deer-picnic") chance += 0.35;
  if (state.weather?.id === "cloudy") chance += 0.05;
  const memory = state.npcMemory?.deer;
  if (memory && memory.happiness > 70) chance += 0.1;
  return clamp(chance, 0, 0.9);
}

export function friendshipSummary(state) {
  if (!state.npcMemory) return [];
  return NPCS.map((npc) => {
    const memory = state.npcMemory[npc.id];
    return {
      id: npc.id,
      name: npc.name,
      emoji: npc.emoji,
      visits: memory.visits,
      served: memory.served,
      happiness: memory.happiness,
      hearts: Math.round(memory.happiness / 20),
      lastSeenDay: memory.lastSeenDay,
    };
  }).sort((a, b) => b.happiness - a.happiness);
}

// --- bot piekarz mofu: planuje, co piec, zeby kolejka nie czekala i kasa rosla ---
export function botPlan(state, options = {}) {
  const horizon = options.horizon ?? 6;
  const queue = queueSummary(state.customers ?? []);
  const counterByRecipe = {};
  for (const item of state.counter ?? []) {
    counterByRecipe[item.recipeId] = (counterByRecipe[item.recipeId] || 0) + 1;
  }
  const inOvenByRecipe = {};
  for (const batch of state.oven?.batches ?? []) {
    inOvenByRecipe[batch.recipeId] = (inOvenByRecipe[batch.recipeId] || 0) + batch.qty;
  }
  const profitability = recipeProfitability(state, recipesForLevel(state.level));
  const profitById = Object.fromEntries(profitability.map((p) => [p.recipeId, p]));
  const scored = [];
  for (const recipe of recipesForLevel(state.level)) {
    const wanted = queue.byRecipe[recipe.id] ?? 0;
    const have = (counterByRecipe[recipe.id] ?? 0) + (inOvenByRecipe[recipe.id] ?? 0);
    const shortage = Math.max(0, wanted - have);
    const profit = profitById[recipe.id];
    let score = profit.marginPerMinute;
    score += shortage * 9;
    if (state.festival && recipe.tags.includes(state.festival.tag)) score += 3.5;
    if (recipe.tags.includes("osaka")) score += 1.2;
    if (have > wanted + 4) score -= (have - wanted - 4) * 2;
    scored.push({ recipe, wanted, have, shortage, score: round2(score), profit });
  }
  scored.sort((a, b) => b.score - a.score);
  const plan = [];
  let slotsLeft = options.slots ?? horizon;
  for (const entry of scored) {
    if (slotsLeft <= 0) break;
    if (entry.score <= 0) continue;
    const desired = Math.max(entry.shortage, entry.wanted === 0 && plan.length < 2 ? 2 : 0);
    if (desired <= 0) continue;
    const qty = Math.min(desired, slotsLeft, 6);
    plan.push({
      recipeId: entry.recipe.id,
      name: entry.recipe.name,
      emoji: entry.recipe.emoji,
      qty,
      reason: entry.shortage > 0 ? `kolejka czeka (${entry.shortage})` : "na zapas, dobra marza",
      score: entry.score,
      bake: idealBakePlan(entry.recipe.id, state.oven?.temp),
    });
    slotsLeft -= qty;
  }
  if (!plan.length && scored.length) {
    const top = scored[0];
    plan.push({
      recipeId: top.recipe.id,
      name: top.recipe.name,
      emoji: top.recipe.emoji,
      qty: 2,
      reason: "witryna pusta, pieczemy klasyk",
      score: top.score,
      bake: idealBakePlan(top.recipe.id, state.oven?.temp),
    });
  }
  const shopping = shoppingListFor(state, plan);
  return {
    plan,
    queue,
    shopping,
    advice: botAdvice(state, queue, shopping),
  };
}

export function botAdvice(state, queue, shopping) {
  const advice = [];
  if (queue.urgent > 0) advice.push(`⚡ ${queue.urgent} gosci zaraz wyjdzie - serwuj najpierw ich`);
  if ((state.counter ?? []).length === 0) advice.push("witryna pusta! piecz cos szybkiego, np. sata andagi 🍩");
  if (shopping && !shopping.affordable) advice.push("brakuje monet na skladniki - sprzedaj najpierw to, co masz");
  if (state.festival) advice.push(`${state.festival.emoji} festiwal: piecz tag ${state.festival.tag}`);
  if (state.reputation < 35) advice.push("reputacja niska - celuj w jakosc B+ i krotkie kolejki");
  if (!advice.length) advice.push("wszystko pachnie dobrze. powoli, powoli ☁️");
  return advice;
}

export function botNextAction(state) {
  // Jedna konkretna akcja dla trybu auto / podpowiedzi w UI.
  const queue = queueSummary(state.customers ?? []);
  const counter = state.counter ?? [];
  for (const customer of state.customers ?? []) {
    const item = counter.find((i) => itemAcceptable(customer, i));
    if (item) {
      return { type: "serve", customerId: customer.id, recipeId: item.recipeId, note: "podaj z witryny" };
    }
  }
  const readyBatch = (state.oven?.batches ?? []).find((batch) => batch.doneness >= 0.92 && batch.doneness <= 1.12);
  if (readyBatch) return { type: "finish-batch", batchId: readyBatch.id, note: "partia idealna, wyjmuj!" };
  const dangerBatch = (state.oven?.batches ?? []).find((batch) => batch.doneness > 1.2);
  if (dangerBatch) return { type: "finish-batch", batchId: dangerBatch.id, note: "ratuj, przypala sie!" };
  const plan = botPlan(state, { slots: 4 });
  if (plan.shopping.lines.length && plan.shopping.affordable) {
    const line = plan.shopping.lines[0];
    return { type: "buy", ingredientId: line.ingredientId, qty: line.missing, note: "dokup skladnik do planu" };
  }
  if (plan.plan.length && (state.oven?.batches.length ?? 0) < (state.oven?.slots ?? 2)) {
    const entry = plan.plan[0];
    return {
      type: "bake",
      recipeId: entry.recipeId,
      qty: entry.qty,
      temp: entry.bake.targetTemp,
      note: entry.reason,
    };
  }
  if (queue.guests === 0) return { type: "wait", note: "cicho... chmurki plyna, poczekaj na gosci" };
  return { type: "wait", note: "piec pracuje, kolejka czeka powoli" };
}

export function ingredientShortages(state, recipeIds) {
  const out = [];
  for (const recipeId of recipeIds) {
    const recipe = RECIPE_BY_ID[recipeId];
    if (!recipe) continue;
    for (const [id, need] of Object.entries(recipe.ingredients)) {
      const have = stockQty(state.inventory, id);
      if (have < need) out.push({ recipeId, ingredientId: id, need, have });
    }
  }
  return out;
}
