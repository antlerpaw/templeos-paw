import { Rng, clamp } from "./rng.mjs";
import { QUEST_TEMPLATES, STAMP_DEFS, stampById } from "./content.mjs";
export function createQuestState() {
  return { active: [], completed: [], failed: [], stamps: {}, counters: {}, nextId: 1 };
}
export function generateQuest(rng, day = 0, difficulty = 1) {
  const tpl = rng.pick(QUEST_TEMPLATES);
  const goal = rng.int(1, 2 + Math.floor(difficulty));
  return {
    id: "q-" + day + "-" + rng.int(1000, 9999),
    templateId: tpl.id,
    title: tpl.title,
    kind: tpl.kind,
    goal,
    progress: 0,
    rewardCoins: Math.round(tpl.rewardCoins * (0.8 + goal * 0.25)),
    rewardStamp: tpl.rewardStamp,
    energyCost: tpl.energy * goal,
    createdDay: day,
    deadlineDay: day + rng.int(2, 5),
    status: "active",
  };
}
export function offerQuests(state, seed = 1, day = 0, count = 3) {
  const rng = new Rng("quests:" + seed + ":" + day);
  const offered = [];
  for (let i = 0; i < count; i++) {
    const q = generateQuest(rng, day, 1 + Math.floor(day / 15));
    q.id = "q" + state.nextId++;
    state.active.push(q);
    offered.push(q);
  }
  return offered;
}
export function questById(state, id) {
  return state.active.find((q) => q.id === id) ?? state.completed.find((q) => q.id === id) ?? null;
}
export function progressQuest(state, questId, amount = 1, day = 0) {
  const q = state.active.find((x) => x.id === questId);
  if (!q) return { ok: false, reason: "quest not active" };
  q.progress = clamp(q.progress + amount, 0, q.goal);
  if (q.progress >= q.goal) return completeQuest(state, questId, day);
  return { ok: true, quest: q, done: false };
}
export function progressByKind(state, kind, amount = 1, day = 0) {
  const results = [];
  for (const q of [...state.active]) {
    if (q.kind === kind) results.push(progressQuest(state, q.id, amount, day));
  }
  bumpCounter(state, kind, amount);
  return results;
}
export function completeQuest(state, questId, day = 0) {
  const idx = state.active.findIndex((q) => q.id === questId);
  if (idx < 0) return { ok: false, reason: "quest not active" };
  const q = state.active.splice(idx, 1)[0];
  q.status = "completed";
  q.completedDay = day;
  const late = day > q.deadlineDay;
  const coins = late ? Math.round(q.rewardCoins * 0.5) : q.rewardCoins;
  state.completed.push(q);
  let stamp = null;
  if (q.rewardStamp) stamp = awardStamp(state, q.rewardStamp, day);
  return { ok: true, done: true, quest: q, rewardCoins: coins, late, stamp };
}
export function expireQuests(state, day) {
  const expired = [];
  state.active = state.active.filter((q) => {
    if (day > q.deadlineDay + 2) {
      q.status = "failed";
      state.failed.push(q);
      expired.push(q);
      return false;
    }
    return true;
  });
  return expired;
}
export function bumpCounter(state, key, amount = 1) {
  state.counters[key] = (state.counters[key] ?? 0) + amount;
  return state.counters[key];
}
export function awardStamp(state, stampId, day = 0) {
  const def = stampById(stampId);
  if (!def) return null;
  if (state.stamps[stampId]) return { ...state.stamps[stampId], alreadyHad: true };
  const stamp = { id: stampId, name: def.name, icon: def.icon, day };
  state.stamps[stampId] = stamp;
  return stamp;
}
export function checkStampRules(state, context = {}, day = 0) {
  const awarded = [];
  const rules = [
    ["first-day", (context.daysPlayed ?? 0) >= 1],
    ["sata-friend", (state.counters.sataEaten ?? 0) >= 5],
    ["cloud-watcher", (state.counters.cloud ?? 0) >= 7],
    ["deer-guest", (state.counters.deer ?? 0) >= 3],
    ["quiz-star", (state.counters.minigameWins ?? 0) >= 5],
    ["kind-heart", (context.closeFriends ?? 0) >= 3],
    ["festival-hero", (context.festivalReadiness ?? 0) >= 80],
    ["saver", (context.coins ?? 0) >= 1000],
    ["club-regular", (context.clubAttendance ?? 0) >= 8],
    ["perfect-week", (context.homeworkStreak ?? 0) >= 5],
  ];
  for (const [id, ok] of rules) {
    if (ok && !state.stamps[id]) awarded.push(awardStamp(state, id, day));
  }
  return awarded;
}
export function stampBook(state) {
  return STAMP_DEFS.map((def) => ({ ...def, owned: Boolean(state.stamps[def.id]), day: state.stamps[def.id]?.day ?? null }));
}
export function stampCompletion(state) {
  const owned = Object.keys(state.stamps).length;
  return { owned, total: STAMP_DEFS.length, ratio: owned / STAMP_DEFS.length };
}
export function questSummary(state) {
  return {
    active: state.active.length,
    completed: state.completed.length,
    failed: state.failed.length,
    stamps: stampCompletion(state),
    counters: { ...state.counters },
  };
}
export function dailyQuestRefresh(state, seed, day) {
  const expired = expireQuests(state, day);
  const need = Math.max(0, 3 - state.active.length);
  const offered = need > 0 ? offerQuests(state, seed, day, need) : [];
  return { expired, offered };
}
export function questDifficultyLabel(q) {
  if (q.goal >= 4 || q.energyCost >= 30) return "big cloud quest";
  if (q.goal >= 2) return "medium quest";
  return "tiny quest";
}
