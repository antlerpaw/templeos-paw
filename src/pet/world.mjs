import {
  ITEMS, QUESTS, NPCS, FESTIVALS, getItem, getQuest, getNpc, getFestival, getWeather, getIllness,
} from "./data.mjs";
import {
  logAction, pushEvent, addCoins, addItem, countItem, addStamp, addXp,
  addAffection, adjustNeeds, advanceInternal, recomputeMood, metricValue,
} from "./core.mjs";
import { hashString, clamp, chance, pick } from "./rng.mjs";

export function priceFor(state, itemId) {
  const item = getItem(itemId);
  const weather = getWeather(state.weatherId);
  const dailySeed = hashString(`${state.seed}:${state.day}:${itemId}`);
  const swing = (parseInt(dailySeed.slice(0, 4), 16) % 41 - 20) / 100;
  const buy = Math.max(1, Math.round(item.basePrice * weather.priceMod * (1 + swing)));
  const sell = Math.max(1, Math.floor(buy * item.sellRatio));
  return { itemId, buy, sell, swing: Math.round(swing * 100) / 100 };
}
export function shopCatalog(state, kind) {
  return ITEMS
    .filter((item) => !kind || item.kind === kind)
    .map((item) => ({
      id: item.id, name: item.name, kind: item.kind,
      description: item.description, owned: countItem(state, item.id),
      ...priceFor(state, item.id),
    }));
}
export function buyItem(state, itemId, qty = 1) {
  const amount = Math.max(1, Math.floor(qty));
  const price = priceFor(state, itemId);
  const total = price.buy * amount;
  if (state.coins < total) {
    throw new Error(`not enough coins: need ${total}, have ${state.coins}`);
  }
  addCoins(state, -total, `bought ${itemId}`);
  addItem(state, itemId, amount);
  state.stats.purchases += amount;
  advanceInternal(state, 10);
  logAction(state, "buy", { itemId, qty: amount }, `bought ${amount} x ${itemId} for ${total}`);
  return { itemId, qty: amount, total, coins: state.coins, owned: countItem(state, itemId) };
}
export function sellItem(state, itemId, qty = 1) {
  const amount = Math.max(1, Math.floor(qty));
  if (countItem(state, itemId) < amount) {
    throw new Error(`not enough ${itemId} to sell`);
  }
  const price = priceFor(state, itemId);
  const total = price.sell * amount;
  addItem(state, itemId, -amount);
  addCoins(state, total, `sold ${itemId}`);
  state.stats.sales += amount;
  advanceInternal(state, 10);
  logAction(state, "sell", { itemId, qty: amount }, `sold ${amount} x ${itemId} for ${total}`);
  return { itemId, qty: amount, total, coins: state.coins, owned: countItem(state, itemId) };
}
export function useItem(state, itemId) {
  const item = getItem(itemId);
  if (countItem(state, itemId) < 1) throw new Error(`no ${itemId} in inventory`);
  if (item.kind === "ingredient") throw new Error(`${itemId} is a cooking ingredient`);
  addItem(state, itemId, -1);
  adjustNeeds(state, item.effect);
  if (item.kind === "toy") addAffection(state, 1.5);
  advanceInternal(state, 15);
  recomputeMood(state);
  logAction(state, "useItem", { itemId }, `used ${itemId}`);
  return { itemId, effect: item.effect, needs: { ...state.pet.needs } };
}
export function questStatus(state, questId) {
  const quest = getQuest(questId);
  const record = state.quests[questId] ?? { claims: 0, baseline: 0 };
  const raw = metricValue(state, quest.metric);
  const progress = Math.max(0, raw - (quest.repeatable ? record.baseline : 0));
  const complete = progress >= quest.target;
  const claimed = !quest.repeatable && record.claims > 0;
  return {
    id: quest.id, name: quest.name, metric: quest.metric,
    progress: Math.min(progress, quest.target), target: quest.target,
    complete, claimed, claims: record.claims,
    rewardCoins: quest.rewardCoins, rewardStamp: quest.rewardStamp,
    repeatable: quest.repeatable, description: quest.description,
  };
}
export function listQuests(state) {
  return QUESTS.map((quest) => questStatus(state, quest.id));
}
export function claimQuest(state, questId) {
  const quest = getQuest(questId);
  const status = questStatus(state, questId);
  if (status.claimed) throw new Error(`quest already claimed: ${questId}`);
  if (!status.complete) {
    throw new Error(`quest not complete: ${questId} ${status.progress}/${status.target}`);
  }
  const record = state.quests[questId] ?? { claims: 0, baseline: 0 };
  record.claims += 1;
  if (quest.repeatable) record.baseline = metricValue(state, quest.metric);
  state.quests[questId] = record;
  state.stats.questsClaimed += 1;
  addCoins(state, quest.rewardCoins, `quest ${questId}`);
  const newStamp = addStamp(state, quest.rewardStamp);
  addXp(state, 10);
  logAction(state, "claimQuest", { questId }, `claimed quest ${questId}`);
  return { questId, rewardCoins: quest.rewardCoins, stamp: quest.rewardStamp, newStamp, coins: state.coins };
}
export function autoClaimQuests(state) {
  const claimed = [];
  for (const quest of QUESTS) {
    const status = questStatus(state, quest.id);
    if (status.complete && !status.claimed) {
      claimed.push(claimQuest(state, quest.id));
    }
  }
  return claimed;
}
export function npcStatus(state, npcId) {
  const npc = getNpc(npcId);
  const friendship = state.npcFriendship[npcId] ?? 0;
  const level = friendship >= 80 ? "bestie" : friendship >= 50 ? "close"
    : friendship >= 25 ? "friend" : friendship >= 10 ? "acquaintance" : "stranger";
  return { ...npc, friendship, level };
}
export function listNpcs(state) {
  return NPCS.map((npc) => npcStatus(state, npc.id));
}
export function visitNpc(state, npcId, activity) {
  const npc = getNpc(npcId);
  const chosen = activity ?? npc.favoriteActivity;
  const liked = chosen === npc.favoriteActivity;
  const gain = Math.round((liked ? 7 : 4) * npc.friendshipRate);
  state.npcFriendship[npcId] = clamp((state.npcFriendship[npcId] ?? 0) + gain, 0, 100);
  state.stats.npcVisits += 1;
  let gift = null;
  if (chance(state, liked ? 0.45 : 0.2)) {
    gift = npc.giftItem;
    addItem(state, gift, 1);
    state.stats.giftsReceived += 1;
    pushEvent(state, "gift", `${npc.name} gave ${gift}. "${npc.catchphrase}"`);
  }
  if (chosen === "snack") adjustNeeds(state, { hunger: 8, fun: 5 });
  else if (chosen === "play") adjustNeeds(state, { fun: 12, energy: -5 });
  else if (chosen === "walk") adjustNeeds(state, { fun: 7, hygiene: -4, energy: -4 });
  else adjustNeeds(state, { fun: 6 });
  addAffection(state, liked ? 2 : 1);
  addXp(state, 5);
  advanceInternal(state, 45);
  recomputeMood(state);
  logAction(state, "visitNpc", { npcId, activity: chosen }, `visited ${npc.name} (${chosen})`);
  return {
    npcId, activity: chosen, liked, friendship: state.npcFriendship[npcId],
    gift, catchphrase: npc.catchphrase,
  };
}
export function todaysFestivals(state) {
  const dayOfMonth = ((state.day - 1) % 28) + 1;
  return FESTIVALS.filter((festival) => festival.dayOfMonth === dayOfMonth);
}
export function listFestivals(state) {
  const dayOfMonth = ((state.day - 1) % 28) + 1;
  return FESTIVALS.map((festival) => ({
    ...festival,
    today: festival.dayOfMonth === dayOfMonth,
    inDays: (festival.dayOfMonth - dayOfMonth + 28) % 28,
  }));
}
export function attendFestival(state, festivalId) {
  const festival = festivalId ? getFestival(festivalId) : todaysFestivals(state)[0];
  if (!festival) throw new Error("no festival today");
  const dayOfMonth = ((state.day - 1) % 28) + 1;
  if (festival.dayOfMonth !== dayOfMonth) {
    throw new Error(`${festival.name} is not today (day ${festival.dayOfMonth})`);
  }
  if (state.coins < festival.entryFee) throw new Error("not enough coins for festival entry");
  addCoins(state, -festival.entryFee, `festival ${festival.id}`);
  const prize = festival.rewardCoins + Math.floor(state.pet.level * 1.5);
  addCoins(state, prize, `festival prize ${festival.id}`);
  const newStamp = addStamp(state, festival.rewardStamp);
  adjustNeeds(state, { fun: festival.funGain, hunger: 10, energy: -10, hygiene: -5 });
  addAffection(state, 3);
  addXp(state, 18);
  state.stats.festivals += 1;
  const metNpc = pick(state, NPCS);
  state.npcFriendship[metNpc.id] = clamp((state.npcFriendship[metNpc.id] ?? 0) + 5, 0, 100);
  advanceInternal(state, 120);
  recomputeMood(state);
  logAction(state, "festival", { festivalId: festival.id }, `attended ${festival.name}`);
  return { festivalId: festival.id, prize, entryFee: festival.entryFee, newStamp, metNpc: metNpc.id };
}
export function healPet(state, itemId) {
  if (!state.pet.illnessId) throw new Error("pet is not ill");
  const illness = getIllness(state.pet.illnessId);
  const cure = itemId ?? illness.cureItem;
  if (countItem(state, cure) < 1) throw new Error(`need ${cure} to treat ${illness.name}`);
  addItem(state, cure, -1);
  const correctCure = cure === illness.cureItem;
  adjustNeeds(state, { health: correctCure ? 25 : 10, energy: 5 });
  let cured = false;
  if (correctCure || chance(state, 0.4)) {
    cured = true;
    state.pet.illnessId = null;
    state.pet.illnessDays = 0;
    state.stats.heals += 1;
    pushEvent(state, "recovery", `${state.pet.name} recovered from ${illness.name}.`);
  }
  addAffection(state, 2);
  advanceInternal(state, 30);
  recomputeMood(state);
  logAction(state, "heal", { itemId: cure }, `treated ${illness.id} with ${cure}`);
  return { illness: illness.id, cure, correctCure, cured, health: state.pet.needs.health };
}
export function renamePet(state, name) {
  const clean = String(name ?? "").trim().slice(0, 24);
  if (!clean) throw new Error("name must not be empty");
  const previous = state.pet.name;
  state.pet.name = clean;
  logAction(state, "rename", { name: clean }, `renamed ${previous} to ${clean}`);
  return { previous, name: clean };
}
