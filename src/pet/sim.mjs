import { RECIPES, SKILLS, getRecipe, getSkill, getSpecies } from "./data.mjs";
import {
  logAction, pushEvent, addItem, countItem, addXp, addAffection, addCoins,
  adjustNeeds, advanceInternal, advanceTime, recomputeMood, snapshot, lowestNeed,
} from "./core.mjs";
import { simulateMinigame, minigameReward, MINIGAME_KINDS } from "./minigames.mjs";
import {
  buyItem, sellItem, useItem, claimQuest, visitNpc, attendFestival, healPet, renamePet,
} from "./world.mjs";
import { clamp } from "./rng.mjs";

export function canCook(state, recipeId) {
  const recipe = getRecipe(recipeId);
  const missing = {};
  for (const [ingredient, qty] of Object.entries(recipe.ingredients)) {
    const owned = countItem(state, ingredient);
    if (owned < qty) missing[ingredient] = qty - owned;
  }
  return { ok: Object.keys(missing).length === 0, missing, recipe };
}
export function cookableRecipes(state) {
  return RECIPES.map((recipe) => {
    const check = canCook(state, recipe.id);
    return { id: recipe.id, name: recipe.name, ok: check.ok, missing: check.missing };
  });
}
export function feedPet(state, recipeId = "sata-andagi") {
  const recipe = getRecipe(recipeId);
  const check = canCook(state, recipeId);
  if (!check.ok) {
    const list = Object.entries(check.missing).map(([k, v]) => `${k} x${v}`).join(", ");
    throw new Error(`missing ingredients for ${recipeId}: ${list}`);
  }
  for (const [ingredient, qty] of Object.entries(recipe.ingredients)) {
    addItem(state, ingredient, -qty);
  }
  const species = getSpecies(state.pet.speciesId);
  const favourite = species.favoriteFood === recipeId;
  const bonus = favourite ? 1.35 : 1;
  adjustNeeds(state, {
    hunger: recipe.hunger * bonus,
    energy: recipe.energy,
    fun: recipe.fun * bonus,
    health: recipe.health,
    hygiene: -2,
  });
  addAffection(state, recipe.affection * bonus);
  addXp(state, favourite ? 9 : 6);
  state.stats.feeds += 1;
  state.stats.cooks += 1;
  if (recipeId === "sata-andagi") state.stats.sataFed += 1;
  advanceInternal(state, recipe.cookMinutes + 10);
  recomputeMood(state);
  pushEvent(state, "feed", `${state.pet.name} ate ${recipe.name}${favourite ? " (favourite!)" : ""}.`);
  logAction(state, "feed", { recipeId }, `fed ${recipeId}`);
  return {
    recipeId, favourite, hunger: state.pet.needs.hunger,
    mood: state.pet.mood, affection: state.pet.affection,
  };
}
export function sleepPet(state, hours = 8) {
  const safeHours = clamp(Math.round(hours) || 8, 1, 14);
  const before = state.pet.needs.energy;
  advanceInternal(state, safeHours * 60, "sleep");
  state.stats.sleeps += 1;
  addXp(state, 4);
  recomputeMood(state);
  pushEvent(state, "sleep", `${state.pet.name} slept ${safeHours}h on a cloud pillow.`);
  logAction(state, "sleep", { hours: safeHours }, `slept ${safeHours}h`);
  return { hours: safeHours, energyBefore: before, energy: state.pet.needs.energy, day: state.day };
}
export function cleanPet(state, itemId = "soap-bubbles") {
  let usedItem = null;
  if (itemId && countItem(state, itemId) > 0) {
    addItem(state, itemId, -1);
    usedItem = itemId;
  }
  const species = getSpecies(state.pet.speciesId);
  const funDelta = species.waterLover ? 8 : -2;
  adjustNeeds(state, { hygiene: usedItem ? 45 : 32, fun: funDelta, health: 3 });
  addAffection(state, 1.5);
  addXp(state, 5);
  state.stats.cleans += 1;
  advanceInternal(state, 25);
  recomputeMood(state);
  logAction(state, "clean", { itemId: usedItem }, "bubble bath time");
  return { usedItem, hygiene: state.pet.needs.hygiene, mood: state.pet.mood };
}
export function trainSkill(state, skillId) {
  const skill = getSkill(skillId);
  if (state.pet.needs.energy < skill.energyCost) {
    throw new Error(`too tired to train ${skillId}`);
  }
  const entry = state.pet.skills[skillId] ?? { xp: 0, level: 0, branch: skill.branch, sessions: 0 };
  entry.xp += skill.xpGain;
  entry.sessions += 1;
  const newLevel = Math.min(skill.maxLevel, Math.floor(entry.xp / 30));
  const leveledUp = newLevel > entry.level;
  entry.level = newLevel;
  state.pet.skills[skillId] = entry;
  adjustNeeds(state, { energy: -skill.energyCost, fun: skill.funGain, hunger: -4, hygiene: -3 });
  addXp(state, skill.xpGain);
  addAffection(state, 1);
  state.stats.trainings += 1;
  advanceInternal(state, 40);
  recomputeMood(state);
  logAction(state, "train", { skillId }, `trained ${skillId}`);
  return { skillId, skillXp: entry.xp, skillLevel: entry.level, leveledUp, level: state.pet.level };
}
export function skillSummary(state) {
  return SKILLS.map((skill) => {
    const entry = state.pet.skills[skill.id];
    return {
      id: skill.id, name: skill.name, branch: skill.branch,
      xp: entry?.xp ?? 0, level: entry?.level ?? 0,
      sessions: entry?.sessions ?? 0, maxLevel: skill.maxLevel,
    };
  }).sort((a, b) => b.xp - a.xp);
}
export function playMinigame(state, kind, options = {}) {
  if (!MINIGAME_KINDS.includes(kind)) throw new Error(`unknown minigame: ${kind}`);
  if (state.pet.needs.energy < 8) throw new Error("too tired to play");
  const level = options.level ?? Math.min(10, 1 + Math.floor(state.pet.level / 2));
  const skill = Math.round((options.skill ?? clamp(0.55 + state.pet.level * 0.03 + state.pet.affection * 0.002, 0.3, 0.97)) * 1000) / 1000;
  const gameSeed = `${state.seed}:game:${state.log.length}:${kind}`;
  const result = simulateMinigame(kind, gameSeed, level, skill);
  const reward = minigameReward(result);
  const species = getSpecies(state.pet.speciesId);
  const favourite = species.favoriteGame === kind;
  const coins = Math.round(reward.coins * (favourite ? 1.3 : 1));
  addCoins(state, coins, `minigame ${kind}`);
  adjustNeeds(state, { fun: reward.fun, energy: -reward.energyCost, hunger: -5, hygiene: -3 });
  addXp(state, reward.xp);
  addAffection(state, result.won ? 2.5 : 1.2);
  state.stats.plays += 1;
  state.stats.minutesPlayed += 30;
  if (kind === "cloud-catch") state.stats.cloudScore += result.score;
  if (kind === "rhythm-paws") state.stats.rhythmScore += result.score;
  if (kind === "memory-stamps") state.stats.memoryScore += result.score;
  advanceInternal(state, 30);
  recomputeMood(state);
  logAction(state, "play", { kind, level, skill: Math.round(skill * 1000) / 1000 },
    `played ${kind}, score ${result.score}`);
  return { ...result, kind, level, favourite, coinsEarned: coins, fun: state.pet.needs.fun };
}
export function petPet(state) {
  adjustNeeds(state, { fun: 5 });
  addAffection(state, 2);
  addXp(state, 2);
  advanceInternal(state, 10);
  recomputeMood(state);
  logAction(state, "pet", {}, `petted ${state.pet.name}`);
  return { affection: state.pet.affection, mood: state.pet.mood, cry: getSpecies(state.pet.speciesId).cry };
}
export function careScore(state) {
  const needs = state.pet.needs;
  const average = (needs.hunger + needs.energy + needs.hygiene + needs.fun + needs.health) / 5;
  const grade = average >= 85 ? "S" : average >= 70 ? "A" : average >= 55 ? "B"
    : average >= 40 ? "C" : average >= 25 ? "D" : "F";
  return {
    average: Math.round(average * 100) / 100,
    grade,
    lowest: lowestNeed(state),
    mood: state.pet.mood,
    affection: state.pet.affection,
    level: state.pet.level,
    stamps: state.stamps.length,
  };
}
export function applyAction(state, action) {
  if (!action || typeof action.type !== "string") throw new Error("action needs a type");
  const args = action.args ?? action;
  switch (action.type) {
    case "feed": return feedPet(state, args.recipeId);
    case "sleep": return sleepPet(state, args.hours);
    case "clean": return cleanPet(state, args.itemId);
    case "train": return trainSkill(state, args.skillId);
    case "play": return playMinigame(state, args.kind, { level: args.level, skill: args.skill });
    case "pet": return petPet(state);
    case "buy": return buyItem(state, args.itemId, args.qty);
    case "sell": return sellItem(state, args.itemId, args.qty);
    case "useItem": return useItem(state, args.itemId);
    case "claimQuest": return claimQuest(state, args.questId);
    case "visitNpc": return visitNpc(state, args.npcId, args.activity);
    case "festival": return attendFestival(state, args.festivalId);
    case "heal": return healPet(state, args.itemId);
    case "rename": return renamePet(state, args.name);
    case "advance": return advanceTime(state, args.minutes);
    default: throw new Error(`unknown action type: ${action.type}`);
  }
}
export function runActions(state, actions) {
  const results = [];
  for (const action of actions) results.push(applyAction(state, action));
  return results;
}
export function dailyRoutine(state) {
  const results = [];
  results.push(feedPet(state, canCook(state, "sata-andagi").ok ? "sata-andagi" : "rice-bowl"));
  results.push(playMinigame(state, getSpecies(state.pet.speciesId).favoriteGame));
  results.push(cleanPet(state));
  results.push(petPet(state));
  return results;
}
export { snapshot };
