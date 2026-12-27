import { Rng, clamp } from "./rng.mjs";
import { weakestSubjects, studyPlan } from "./subjects.mjs";
import { suggestSocialTarget, closeFriends } from "./npcs.mjs";
import { budgetAdvice, cheapestFood } from "./economy.mjs";
import { daysUntilExam, daysUntilFestival } from "./schedule.mjs";
export const BOT_POLICIES = ["balanced", "studious", "social", "festival", "saver", "dreamy"];
export function createBot(policy = "balanced", seed = 1) {
  if (!BOT_POLICIES.includes(policy)) throw new Error("unknown bot policy " + policy);
  return { policy, seed, rng: new Rng("bot:" + policy + ":" + seed), decisions: 0 };
}
export function botWeights(policy) {
  const table = {
    balanced: { study: 1, social: 1, festival: 1, earn: 0.8, rest: 0.8, quest: 0.9 },
    studious: { study: 2.2, social: 0.5, festival: 0.6, earn: 0.5, rest: 0.7, quest: 0.8 },
    social: { study: 0.6, social: 2.3, festival: 1.1, earn: 0.6, rest: 0.8, quest: 1 },
    festival: { study: 0.7, social: 1, festival: 2.4, earn: 0.9, rest: 0.7, quest: 1.1 },
    saver: { study: 1, social: 0.7, festival: 0.7, earn: 2.2, rest: 0.8, quest: 1.6 },
    dreamy: { study: 0.7, social: 1.1, festival: 1.2, earn: 0.4, rest: 1.6, quest: 0.7 },
  };
  return table[policy] ?? table.balanced;
}
export function scoreActions(state, policy = "balanced") {
  const w = botWeights(policy);
  const p = state.player;
  const examIn = daysUntilExam(state.day);
  const festivalIn = daysUntilFestival(state.day);
  const weak = weakestSubjects(state.mastery, 1)[0];
  const weakLevel = state.mastery[weak]?.level ?? 50;
  const target = suggestSocialTarget(state.npcs, state.day);
  const advice = budgetAdvice(state.wallet);
  const actions = [];
  const add = (action, score, reason) => actions.push({ action, score: Math.round(score * 10) / 10, reason });
  add({ type: "study", subjectId: weak, minutes: 45 }, w.study * (46 + (70 - weakLevel) * 0.7 + (examIn < 7 ? 34 : examIn < 14 ? 16 : 0)) * (p.energy / 100), "weakest subject " + weak + ", exam in " + examIn + "d");
  add({ type: "chat", npcId: target?.id }, w.social * (34 + (target ? (100 - target.affinity) * 0.32 : 0) + (closeFriends(state.npcs).length < 3 ? 14 : 0)), "befriend " + (target?.firstName ?? "someone"));
  add({ type: "festival", kind: festivalIn < 8 ? "decorate" : "rehearse" }, w.festival * (30 + (100 - state.festival.readiness) * 0.42 + (festivalIn < 10 ? 26 : 0)), "festival in " + festivalIn + "d, readiness " + Math.round(state.festival.readiness));
  const firstQuest = state.quests.active[0];
  add({ type: "quest", questId: firstQuest?.id }, firstQuest ? w.quest * (38 + firstQuest.rewardCoins / 4) : 2, firstQuest ? "quest: " + firstQuest.title : "no quest");
  add({ type: "rest" }, w.rest * (p.energy < 35 ? 88 : p.energy < 55 ? 42 : 12), "energy " + Math.round(p.energy));
  add({ type: "snack" }, (p.energy < 55 && state.wallet.coins > 70 ? 52 : 10) + (advice.coins > 900 ? 6 : 0), "sata andagi restores energy");
  add({ type: "cloud-watch" }, w.rest * (state.weather.id === "rainbow" ? 70 : 24), "clouds are important research");
  add({ type: "minigame", kind: "sequence" }, w.study * 44 + w.earn * 16, "logic practice plus coins");
  add({ type: "club" }, 36 + w.social * 8, "club time with friends");
  add({ type: "save" }, w.earn * (state.wallet.coins < 1000 ? 26 : 6), "saver stamp at 1000c");
  return actions.sort((a, b) => b.score - a.score);
}
export function chooseAction(state, bot) {
  const scored = scoreActions(state, bot.policy);
  bot.decisions++;
  const top = scored.slice(0, 3);
  const temperature = bot.policy === "dreamy" ? 26 : 12;
  const weights = top.map((a) => Math.exp(a.score / temperature));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = bot.rng.next() * total;
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return { ...top[i], alternatives: scored };
  }
  return { ...top[0], alternatives: scored };
}
export function planDay(state, bot, slots = 3) {
  const plan = [];
  const used = new Set();
  for (let i = 0; i < slots; i++) {
    const scored = scoreActions(state, bot.policy).filter((a) => !used.has(a.action.type));
    if (scored.length === 0) break;
    const pick = i === 0 ? scored[0] : scored[bot.rng.int(0, Math.min(2, scored.length - 1))];
    used.add(pick.action.type);
    plan.push(pick);
  }
  return plan;
}
export function explainPlan(plan) {
  return plan.map((p, i) => (i + 1) + ". " + p.action.type + " (" + p.score + ") — " + p.reason).join("\n");
}
export function botStudyPlan(state) {
  return studyPlan(state.mastery, 120, daysUntilExam(state.day));
}
export function botShoppingList(state) {
  const list = [];
  const food = cheapestFood(state.shop);
  if (state.player.energy < 60 && food) list.push({ itemId: food.id, reason: "cheap energy" });
  if (state.wallet.coins > 700) list.push({ itemId: "deer-cookie", reason: "gift for a friend" });
  if (daysUntilFestival(state.day) < 10 && state.wallet.coins > 500) list.push({ itemId: "festival-ribbon", reason: "festival is near" });
  return list;
}
export function evaluateBotRun(summary) {
  let score = 0;
  score += clamp(summary.averageMastery, 0, 100) * 0.45;
  score += clamp(summary.gpa / 4, 0, 1) * 22;
  score += Math.min(18, summary.closeFriends * 6);
  score += Math.min(10, summary.stamps * 2);
  score += clamp(summary.festivalReadiness / 100, 0, 1) * 8;
  score += clamp(summary.coins / 1200, 0, 1) * 4;
  const grade = score >= 85 ? "sparkling student" : score >= 70 ? "lovely term" : score >= 55 ? "gentle progress" : score >= 40 ? "sleepy but trying" : "mostly cloud watching";
  return { score: Math.round(score * 10) / 10, grade };
}
