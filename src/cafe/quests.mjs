import { FESTIVALS, getFestival, seasonForDay } from "./catalog.mjs";
import { clamp, roundMoney } from "./rng.mjs";
export const QUEST_TEMPLATES = [
  { id: "first-sata", name: "Pierwsze sata andagi", metric: "sold:sata-andagi", target: 10, rewardCash: 40, rewardRep: 2, text: "Sprzedaj 10 klasycznych sata andagi." },
  { id: "cloud-orders", name: "Chmurkowy poranek", metric: "tag:cloud", target: 25, rewardCash: 80, rewardRep: 3, text: "Sprzedaj 25 chmurkowych pozycji." },
  { id: "stamp-friends", name: "Przyjaciele pieczątek", metric: "stamps", target: 40, rewardCash: 60, rewardRep: 4, text: "Wydaj 40 pieczątek." },
  { id: "jelonek-day", name: "Dzień jelonek", metric: "tag:jelonek", target: 12, rewardCash: 120, rewardRep: 6, text: "Sprzedaj 12 pozycji jelonek." },
  { id: "happy-guests", name: "Szczęśliwi goście", metric: "happy", target: 60, rewardCash: 90, rewardRep: 5, text: "60 gości z oceną co najmniej 4.2." },
  { id: "no-waste", name: "Czysta spiżarnia", metric: "cleanDays", target: 5, rewardCash: 70, rewardRep: 3, text: "5 dni bez marnowania składników." },
  { id: "matcha-master", name: "Mistrzyni matchy", metric: "tag:matcha", target: 30, rewardCash: 85, rewardRep: 3, text: "Sprzedaj 30 pozycji matcha." },
  { id: "pink-week", name: "Różowy tydzień", metric: "tag:pink", target: 35, rewardCash: 95, rewardRep: 4, text: "Sprzedaj 35 różowych pozycji." },
  { id: "regulars", name: "Stali goście", metric: "returning", target: 25, rewardCash: 75, rewardRep: 5, text: "Obsłuż 25 powracających gości." },
  { id: "big-day", name: "Wielki dzień", metric: "servedDay", target: 55, rewardCash: 150, rewardRep: 6, text: "Obsłuż 55 gości jednego dnia." },
  { id: "profit-cloud", name: "Chmurka zysku", metric: "profit", target: 800, rewardCash: 100, rewardRep: 4, text: "Zarabiaj łącznie 800 zysku dziennego." },
  { id: "festival-star", name: "Gwiazda festiwalu", metric: "festivalSales", target: 45, rewardCash: 160, rewardRep: 7, text: "Sprzedaj 45 pozycji festiwalowych." },
];
export const ACHIEVEMENTS = [
  { id: "first-day", name: "Pierwszy dzień", metric: "days", target: 1, icon: "☁" },
  { id: "week-soft", name: "Miękki tydzień", metric: "days", target: 7, icon: "◍" },
  { id: "sata-100", name: "Sto sata andagi", metric: "sold:sata-andagi", target: 100, icon: "●" },
  { id: "stamp-100", name: "Sto pieczątek", metric: "stamps", target: 100, icon: "✦" },
  { id: "jelonek-friend", name: "Przyjaciółka jelonek", metric: "tag:jelonek", target: 50, icon: "♡" },
  { id: "cloud-200", name: "Dwieście chmurek", metric: "tag:cloud", target: 200, icon: "☁" },
  { id: "rich-soft", name: "Miękka poduszka finansowa", metric: "cash", target: 5000, icon: "◐" },
  { id: "beloved", name: "Kochana kawiarnia", metric: "reputation", target: 90, icon: "♥" },
];
export function createQuestState() {
  return {
    active: [],
    completed: [],
    counters: {},
    achievementsUnlocked: [],
    festival: null,
    festivalHistory: [],
  };
}
export function startQuest(state, templateId, day = 1) {
  const template = QUEST_TEMPLATES.find((item) => item.id === templateId);
  if (!template) throw new RangeError(`unknown quest: ${templateId}`);
  if (state.active.some((quest) => quest.id === templateId)) return null;
  if (state.completed.some((quest) => quest.id === templateId)) return null;
  const quest = { ...template, startedDay: day, progress: state.counters[template.metric] ?? 0, done: false };
  state.active.push(quest);
  return quest;
}
export function startInitialQuests(state, day = 1) {
  const started = [];
  for (const id of ["first-sata", "stamp-friends", "happy-guests"]) {
    const quest = startQuest(state, id, day);
    if (quest) started.push(quest.id);
  }
  return started;
}
export function recordMetric(state, metric, amount = 1) {
  state.counters[metric] = (state.counters[metric] ?? 0) + amount;
  const newlyDone = [];
  for (const quest of state.active) {
    if (quest.metric === metric) quest.progress = state.counters[metric];
    if (!quest.done && quest.progress >= quest.target) {
      quest.done = true;
      newlyDone.push(quest.id);
    }
  }
  return newlyDone;
}
export function setMetric(state, metric, value) {
  state.counters[metric] = value;
  const newlyDone = [];
  for (const quest of state.active) {
    if (quest.metric === metric) quest.progress = value;
    if (!quest.done && quest.progress >= quest.target) {
      quest.done = true;
      newlyDone.push(quest.id);
    }
  }
  return newlyDone;
}
export function recordSaleQuest(state, recipe, context = {}) {
  const done = [];
  done.push(...recordMetric(state, `sold:${recipe.id}`, 1));
  for (const tag of recipe.tags) done.push(...recordMetric(state, `tag:${tag}`, 1));
  if (context.festivalTag && recipe.tags.includes(context.festivalTag)) done.push(...recordMetric(state, "festivalSales", 1));
  if (context.satisfaction >= 4.2) done.push(...recordMetric(state, "happy", 1));
  if (context.returning) done.push(...recordMetric(state, "returning", 1));
  done.push(...recordMetric(state, "stamps", context.stamps ?? 1));
  return [...new Set(done)];
}
export function claimCompletedQuests(state, economy = null, day = 1) {
  const claimed = [];
  const remaining = [];
  for (const quest of state.active) {
    if (quest.done) {
      const reward = { id: quest.id, name: quest.name, rewardCash: quest.rewardCash, rewardRep: quest.rewardRep, claimedDay: day };
      claimed.push(reward);
      state.completed.push({ ...quest, claimedDay: day });
      if (economy) {
        economy.cash = roundMoney(economy.cash + quest.rewardCash);
        economy.ledger.push({ day, type: "quest", amount: quest.rewardCash, note: quest.id, balanceAfter: economy.cash });
        economy.reputation = clamp(economy.reputation + quest.rewardRep, 0, 100);
      }
    } else {
      remaining.push(quest);
    }
  }
  state.active = remaining;
  return claimed;
}
export function suggestNextQuests(state, limit = 3) {
  const doneIds = new Set([...state.active.map((q) => q.id), ...state.completed.map((q) => q.id)]);
  return QUEST_TEMPLATES.filter((template) => !doneIds.has(template.id))
    .map((template) => ({ ...template, current: state.counters[template.metric] ?? 0, closeness: (state.counters[template.metric] ?? 0) / template.target }))
    .sort((a, b) => b.closeness - a.closeness)
    .slice(0, limit);
}
export function questProgressView(state) {
  return state.active.map((quest) => ({
    id: quest.id,
    name: quest.name,
    progress: quest.progress,
    target: quest.target,
    percent: Math.round(clamp(quest.progress / quest.target, 0, 1) * 100),
    done: quest.done,
    text: quest.text,
  }));
}
export function checkAchievements(state, context = {}) {
  const unlocked = [];
  const values = { ...state.counters, cash: context.cash ?? 0, reputation: context.reputation ?? 0, days: context.days ?? state.counters.days ?? 0 };
  for (const achievement of ACHIEVEMENTS) {
    if (state.achievementsUnlocked.includes(achievement.id)) continue;
    if ((values[achievement.metric] ?? 0) >= achievement.target) {
      state.achievementsUnlocked.push(achievement.id);
      unlocked.push(achievement);
    }
  }
  return unlocked;
}
export function festivalForDay(day, rng = null) {
  const season = seasonForDay(day);
  const dayInSeason = ((day % 90) + 90) % 90;
  const candidates = FESTIVALS.filter((festival) => festival.season === season);
  for (let i = 0; i < candidates.length; i += 1) {
    const start = 8 + i * 24;
    const festival = candidates[i];
    if (dayInSeason >= start && dayInSeason < start + festival.days) {
      return { ...festival, startDay: day - (dayInSeason - start), endDay: day - (dayInSeason - start) + festival.days - 1, dayIndex: dayInSeason - start + 1 };
    }
  }
  if (rng && rng.chance(0.03)) {
    const festival = rng.pick(candidates.length ? candidates : FESTIVALS);
    return { ...festival, startDay: day, endDay: day + festival.days - 1, dayIndex: 1, surprise: true };
  }
  return null;
}
export function startFestival(state, festivalId, day = 1) {
  const festival = getFestival(festivalId);
  state.festival = { ...festival, startDay: day, endDay: day + festival.days - 1, dayIndex: 1, sales: 0 };
  state.festivalHistory.push({ id: festivalId, startDay: day });
  return state.festival;
}
export function tickFestival(state, day) {
  if (!state.festival) {
    const found = festivalForDay(day);
    if (found) {
      state.festival = { ...found, sales: 0 };
      state.festivalHistory.push({ id: found.id, startDay: found.startDay });
      return { started: found.id, active: state.festival };
    }
    return { started: null, active: null };
  }
  if (day > state.festival.endDay) {
    const ended = state.festival.id;
    state.festival = null;
    const found = festivalForDay(day);
    if (found) state.festival = { ...found, sales: 0 };
    return { ended, active: state.festival };
  }
  state.festival.dayIndex = day - state.festival.startDay + 1;
  return { active: state.festival };
}
export function festivalBonusFor(state, recipe) {
  if (!state.festival) return 1;
  return recipe.tags.includes(state.festival.themeTag) ? state.festival.bonus : 1;
}
export function festivalCalendar(yearDays = 360) {
  const calendar = [];
  let current = null;
  for (let day = 1; day <= yearDays; day += 1) {
    const festival = festivalForDay(day);
    if (festival && (!current || current.id !== festival.id || current.endDay < day)) {
      current = festival;
      calendar.push({ id: festival.id, name: festival.name, season: festival.season, startDay: festival.startDay, endDay: festival.endDay, themeTag: festival.themeTag });
    }
  }
  return calendar;
}
export function dailyChallenge(day, rng) {
  const challenges = [
    { id: "cloud-day", text: "Sprzedaj 8 chmurkowych pozycji", metric: "tag:cloud", target: 8, reward: 35 },
    { id: "sata-day", text: "Sprzedaj 10 sata andagi (dowolnych)", metric: "tag:signature", target: 10, reward: 40 },
    { id: "stamp-day", text: "Wydaj 15 pieczątek", metric: "stamps", target: 15, reward: 30 },
    { id: "happy-day", text: "10 gości z oceną 4.2+", metric: "happy", target: 10, reward: 38 },
    { id: "pink-day", text: "Sprzedaj 7 różowych pozycji", metric: "tag:pink", target: 7, reward: 32 },
    { id: "matcha-day", text: "Sprzedaj 6 pozycji matcha", metric: "tag:matcha", target: 6, reward: 32 },
  ];
  const chosen = rng ? rng.pick(challenges) : challenges[day % challenges.length];
  return { ...chosen, day, progress: 0, done: false };
}
export function updateDailyChallenge(challenge, state, baseline = {}) {
  if (!challenge) return null;
  const current = state.counters[challenge.metric] ?? 0;
  challenge.progress = Math.max(0, current - (baseline[challenge.metric] ?? 0));
  challenge.done = challenge.progress >= challenge.target;
  return challenge;
}
export function rewardForChallenge(challenge, economy, day) {
  if (!challenge?.done || challenge.claimed) return null;
  challenge.claimed = true;
  if (economy) {
    economy.cash = roundMoney(economy.cash + challenge.reward);
    economy.ledger.push({ day, type: "challenge", amount: challenge.reward, note: challenge.id, balanceAfter: economy.cash });
  }
  return { id: challenge.id, reward: challenge.reward };
}
export function questSummary(state) {
  return {
    active: state.active.length,
    completed: state.completed.length,
    achievements: state.achievementsUnlocked.length,
    festival: state.festival ? state.festival.id : null,
    counters: { ...state.counters },
  };
}
export function serializeQuests(state) {
  return JSON.parse(JSON.stringify(state));
}
export function deserializeQuests(data) {
  const state = createQuestState();
  if (!data) return state;
  Object.assign(state, JSON.parse(JSON.stringify(data)));
  return state;
}
