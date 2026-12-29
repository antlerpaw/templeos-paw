// quests.mjs - questy, festiwale, pieczatki i postep poziomu piekarni.
import { FESTIVALS, QUEST_BY_ID, QUESTS, RECIPE_BY_ID, STAMP_KINDS } from "./catalog.mjs";
import { recordLedger } from "./economy.mjs";
import { clamp, round2 } from "./util.mjs";

export function createQuestState() {
  const progress = {};
  const claimed = {};
  for (const quest of QUESTS) {
    progress[quest.id] = 0;
    claimed[quest.id] = false;
  }
  return { progress, claimed, completedAt: {} };
}

export function createStampAlbum() {
  const counts = {};
  for (const stamp of STAMP_KINDS) counts[stamp.id] = 0;
  return { counts, total: 0, value: 0 };
}

export function addStamp(album, stamp) {
  if (!stamp) return album;
  if (album.counts[stamp.id] === undefined) album.counts[stamp.id] = 0;
  album.counts[stamp.id] += 1;
  album.total += 1;
  album.value += stamp.value;
  return album;
}

export function stampAlbumSummary(album) {
  return STAMP_KINDS.map((stamp) => ({
    ...stamp,
    count: album.counts[stamp.id] ?? 0,
  }));
}

export function questProgress(state, questId) {
  return state.quests?.progress?.[questId] ?? 0;
}

export function questDone(state, questId) {
  const quest = QUEST_BY_ID[questId];
  if (!quest) return false;
  return questProgress(state, questId) >= quest.target;
}

export function questClaimed(state, questId) {
  return Boolean(state.quests?.claimed?.[questId]);
}

export function visibleQuests(state) {
  return QUESTS.filter((quest) => quest.level <= state.level).map((quest) => ({
    ...quest,
    progress: Math.min(questProgress(state, quest.id), quest.target),
    done: questDone(state, quest.id),
    claimed: questClaimed(state, quest.id),
    ratio: clamp(questProgress(state, quest.id) / quest.target, 0, 1),
  }));
}

export function claimableQuests(state) {
  return visibleQuests(state).filter((q) => q.done && !q.claimed);
}

function bumpQuest(state, questId, amount, events) {
  if (!state.quests) state.quests = createQuestState();
  const quest = QUEST_BY_ID[questId];
  if (!quest) return;
  if (questClaimed(state, questId)) return;
  const before = questProgress(state, questId);
  const after = before + amount;
  state.quests.progress[questId] = after;
  if (before < quest.target && after >= quest.target) {
    state.quests.completedAt[questId] = state.tick ?? 0;
    events.push({ type: "quest-complete", questId, name: quest.name, emoji: quest.emoji });
  }
}

export function onBakeFinished(state, items) {
  const events = [];
  for (const item of items) {
    const recipe = RECIPE_BY_ID[item.recipeId];
    if (item.grade === "S") {
      for (const quest of QUESTS) {
        if (quest.kind === "gradeS") bumpQuest(state, quest.id, 1, events);
      }
    }
    for (const quest of QUESTS) {
      if (quest.kind !== "bake") continue;
      if (quest.recipeTag && recipe && !recipe.tags.includes(quest.recipeTag)) continue;
      bumpQuest(state, quest.id, 1, events);
    }
  }
  return events;
}

export function onServe(state, result) {
  const events = [];
  if (!result.ok || !result.complete) return events;
  for (const quest of QUESTS) {
    if (quest.kind === "serve") bumpQuest(state, quest.id, 1, events);
    if (quest.kind === "deer" && result.customer.archetypeId === "deer") {
      bumpQuest(state, quest.id, 1, events);
    }
    if (quest.kind === "festival" && state.festival) {
      bumpQuest(state, quest.id, 1, events);
    }
  }
  if (result.stamp) {
    addStamp(state.stamps, result.stamp);
    for (const quest of QUESTS) {
      if (quest.kind === "stamps") bumpQuest(state, quest.id, 1, events);
    }
    events.push({ type: "stamp", stamp: result.stamp });
  }
  return events;
}

export function onCoinsEarned(state, amount) {
  const events = [];
  if (amount <= 0) return events;
  for (const quest of QUESTS) {
    if (quest.kind === "coins") bumpQuest(state, quest.id, amount, events);
  }
  return events;
}

export function onCombo(state, combo) {
  const events = [];
  for (const quest of QUESTS) {
    if (quest.kind === "combo" && combo > questProgress(state, quest.id)) {
      bumpQuest(state, quest.id, combo - questProgress(state, quest.id), events);
    }
  }
  return events;
}

export function claimQuest(state, questId) {
  const quest = QUEST_BY_ID[questId];
  if (!quest) return { ok: false, reason: "nieznany-quest" };
  if (quest.level > state.level) return { ok: false, reason: "za-niski-poziom" };
  if (!questDone(state, questId)) {
    return { ok: false, reason: "nieukonczony", progress: questProgress(state, questId), target: quest.target };
  }
  if (questClaimed(state, questId)) return { ok: false, reason: "juz-odebrany" };
  state.quests.claimed[questId] = true;
  state.coins = round2(state.coins + quest.rewardCoins);
  recordLedger(state, "quest-reward", quest.rewardCoins, questId);
  const stampsGiven = [];
  for (let i = 0; i < quest.rewardStamps; i++) {
    const stamp = STAMP_KINDS[i % 2];
    addStamp(state.stamps, stamp);
    stampsGiven.push(stamp);
  }
  const xp = gainXp(state, 20 + quest.level * 10);
  return {
    ok: true,
    quest,
    rewardCoins: quest.rewardCoins,
    stampsGiven,
    coins: state.coins,
    xp,
  };
}

// --- festiwale ---
export function festivalForDay(day) {
  const active = FESTIVALS.filter((festival) => {
    return day >= festival.offset && (day - festival.offset) % festival.everyDays === 0;
  });
  if (!active.length) return null;
  // Przy kolizji wygrywa ten z wiekszym bonusem footfallu.
  return [...active].sort((a, b) => b.footfallBonus - a.footfallBonus)[0];
}

export function upcomingFestivals(day, horizon = 14) {
  const out = [];
  for (let d = day; d < day + horizon; d++) {
    const festival = festivalForDay(d);
    if (festival) out.push({ day: d, festival, inDays: d - day });
  }
  return out;
}

export function festivalPriceBonus(state, recipe) {
  if (!state.festival || !recipe) return 0;
  if (!recipe.tags.includes(state.festival.tag)) return 0;
  return state.festival.priceBonus;
}

export function festivalBanner(state) {
  if (!state.festival) return null;
  const f = state.festival;
  return `${f.emoji} dzis ${f.name}! wypieki z tagiem ${f.tag} drozsze i bardziej kochane (˶ᵔᵕᵔ˶)♡`;
}

// --- poziom i xp ---
export function xpForLevel(level) {
  // Suma xp potrzebna, zeby osiagnac dany poziom (poziom 1 = 0).
  let total = 0;
  for (let l = 1; l < level; l++) total += 90 + (l - 1) * 55;
  return total;
}

const MAX_LEVEL = 12;

export function levelForXp(xp) {
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpForLevel(level + 1)) level += 1;
  return level;
}

export function gainXp(state, amount, options = {}) {
  const factor = 1 + (options.xpBonus ?? 0);
  const gained = Math.max(0, Math.round(amount * factor));
  const beforeLevel = state.level;
  state.xp = (state.xp ?? 0) + gained;
  state.level = levelForXp(state.xp);
  return {
    gained,
    xp: state.xp,
    level: state.level,
    leveledUp: state.level > beforeLevel,
    levelsGained: state.level - beforeLevel,
  };
}

export function levelProgress(state) {
  const xp = state.xp ?? 0;
  if (state.level >= MAX_LEVEL) {
    return { level: state.level, xp, maxed: true, intoLevel: 0, neededForNext: 0, span: 0, ratio: 1 };
  }
  const currentFloor = xpForLevel(state.level);
  const nextFloor = xpForLevel(state.level + 1);
  const span = nextFloor - currentFloor;
  const intoLevel = clamp(xp - currentFloor, 0, span);
  return {
    level: state.level,
    xp,
    maxed: false,
    intoLevel,
    neededForNext: span - intoLevel,
    span,
    ratio: intoLevel / span,
  };
}

export function unlockedRecipeIds(level) {
  return Object.values(RECIPE_BY_ID)
    .filter((recipe) => recipe.level <= level)
    .map((recipe) => recipe.id);
}

export function nextUnlocks(level) {
  return Object.values(RECIPE_BY_ID)
    .filter((recipe) => recipe.level === level + 1)
    .map((recipe) => ({ id: recipe.id, name: recipe.name, emoji: recipe.emoji }));
}

export function reputationLabel(reputation) {
  if (reputation >= 90) return "legendarna piekarnia chmur 🌟";
  if (reputation >= 75) return "ukochana w okolicy 🌸";
  if (reputation >= 58) return "mila i pachnaca 🍩";
  if (reputation >= 42) return "zwykla, ale swoja ☁️";
  if (reputation >= 25) return "troche zapomniana 🥲";
  return "chmurka bez gosci 🌧️";
}

export function adjustReputation(state, delta) {
  const before = state.reputation;
  state.reputation = round2(clamp(state.reputation + delta, 0, 100));
  return { before, after: state.reputation, delta: round2(state.reputation - before) };
}
