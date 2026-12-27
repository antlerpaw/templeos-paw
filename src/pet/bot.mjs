import { RECIPES, SKILLS, NPCS, getSpecies, getIllness } from "./data.mjs";
import { countItem, lowestNeed, isNight, snapshot } from "./core.mjs";
import { feedPet, sleepPet, cleanPet, trainSkill, playMinigame, petPet, canCook } from "./sim.mjs";
import { buyItem, healPet, visitNpc, attendFestival, todaysFestivals, autoClaimQuests, priceFor } from "./world.mjs";
import { clamp } from "./rng.mjs";

export function bestCookableRecipe(state) {
  const species = getSpecies(state.pet.speciesId);
  let best = null;
  for (const recipe of RECIPES) {
    if (!canCook(state, recipe.id).ok) continue;
    let score = recipe.hunger + recipe.fun + recipe.affection * 2;
    if (recipe.id === species.favoriteFood) score += 25;
    if (recipe.id === "sata-andagi") score += 8;
    if (!best || score > best.score) best = { recipe, score };
  }
  return best?.recipe ?? null;
}
export function cheapestIngredientRestock(state) {
  const wanted = ["flour", "sugar", "egg", "milk", "rice", "anko", "yuzu", "honey", "bread", "miso"];
  let best = null;
  for (const itemId of wanted) {
    if (countItem(state, itemId) >= 3) continue;
    const price = priceFor(state, itemId);
    if (!best || price.buy < best.price.buy) best = { itemId, price };
  }
  return best;
}
export function decideAction(state, policy = {}) {
  const needs = state.pet.needs;
  const thresholds = {
    hunger: policy.hunger ?? 45,
    energy: policy.energy ?? 35,
    hygiene: policy.hygiene ?? 40,
    fun: policy.fun ?? 45,
    health: policy.health ?? 55,
  };
  if (state.pet.illnessId) {
    const illness = getIllness(state.pet.illnessId);
    if (countItem(state, illness.cureItem) > 0) {
      return { type: "heal", args: { itemId: illness.cureItem }, reason: `treat ${illness.name}` };
    }
    if (state.coins >= priceFor(state, illness.cureItem).buy) {
      return { type: "buy", args: { itemId: illness.cureItem, qty: 1 }, reason: "buy cure" };
    }
    return { type: "sleep", args: { hours: illness.restHours }, reason: "rest while ill" };
  }
  if (needs.hunger < thresholds.hunger) {
    const recipe = bestCookableRecipe(state);
    if (recipe) return { type: "feed", args: { recipeId: recipe.id }, reason: "hungry" };
    const restock = cheapestIngredientRestock(state);
    if (restock && state.coins >= restock.price.buy) {
      return { type: "buy", args: { itemId: restock.itemId, qty: 2 }, reason: "restock ingredients" };
    }
    return { type: "visitNpc", args: { npcId: "sata-chef", activity: "snack" }, reason: "snack visit" };
  }
  if (needs.energy < thresholds.energy || (isNight(state) && needs.energy < 60)) {
    return { type: "sleep", args: { hours: needs.energy < 25 ? 9 : 7 }, reason: "sleepy" };
  }
  if (needs.hygiene < thresholds.hygiene) {
    return { type: "clean", args: { itemId: "soap-bubbles" }, reason: "needs a bath" };
  }
  const festivals = todaysFestivals(state);
  if (festivals.length > 0 && state.coins >= festivals[0].entryFee && needs.fun < 80) {
    return { type: "festival", args: { festivalId: festivals[0].id }, reason: "festival today" };
  }
  if (needs.fun < thresholds.fun) {
    const species = getSpecies(state.pet.speciesId);
    return { type: "play", args: { kind: species.favoriteGame }, reason: "bored" };
  }
  if (needs.health < thresholds.health) {
    return { type: "sleep", args: { hours: 4 }, reason: "recover health" };
  }
  const rotation = state.log.length % 4;
  if (rotation === 0) {
    const skill = SKILLS[state.log.length % SKILLS.length];
    return { type: "train", args: { skillId: skill.id }, reason: "daily training" };
  }
  if (rotation === 1) {
    const npc = NPCS[state.day % NPCS.length];
    return { type: "visitNpc", args: { npcId: npc.id, activity: npc.favoriteActivity }, reason: "social visit" };
  }
  if (rotation === 2) {
    const species = getSpecies(state.pet.speciesId);
    return { type: "play", args: { kind: species.favoriteGame }, reason: "playtime" };
  }
  return { type: "pet", args: {}, reason: "affection" };
}
export function executeDecision(state, decision) {
  const args = decision.args ?? {};
  switch (decision.type) {
    case "feed": return feedPet(state, args.recipeId);
    case "sleep": return sleepPet(state, args.hours);
    case "clean": return cleanPet(state, args.itemId);
    case "train": return trainSkill(state, args.skillId);
    case "play": return playMinigame(state, args.kind);
    case "pet": return petPet(state);
    case "buy": return buyItem(state, args.itemId, args.qty);
    case "heal": return healPet(state, args.itemId);
    case "visitNpc": return visitNpc(state, args.npcId, args.activity);
    case "festival": return attendFestival(state, args.festivalId);
    default: throw new Error(`bot cannot execute ${decision.type}`);
  }
}
export function runBot(state, options = {}) {
  const maxSteps = clamp(options.maxSteps ?? 200, 1, 5000);
  const targetDay = state.day + clamp(options.days ?? 1, 0, 365);
  const history = [];
  let steps = 0;
  while (steps < maxSteps && state.day < targetDay) {
    const decision = decideAction(state, options.policy);
    try {
      const result = executeDecision(state, decision);
      history.push({ step: steps, day: state.day, decision, ok: true, result });
    } catch (error) {
      history.push({ step: steps, day: state.day, decision, ok: false, error: error.message });
      sleepPet(state, 6);
    }
    autoClaimQuests(state);
    steps += 1;
  }
  return { steps, history, snapshot: snapshot(state) };
}
export function botReport(state) {
  const snap = snapshot(state);
  const worst = lowestNeed(state);
  return {
    ...snap,
    lowestNeed: worst,
    actionsLogged: state.log.length,
    questsClaimed: state.stats.questsClaimed,
    summary: `${snap.name} is level ${snap.level} (${snap.form}), mood ${snap.mood}, `
      + `day ${snap.day}, ${snap.coins} coins, ${snap.stamps.length} stamps.`,
  };
}
