import { Rng, clamp, mean, median, stddev, percentile, deepClone } from "./rng.mjs";
import { SchoolSim } from "./engine.mjs";
import { createMastery, applyLesson, averageMastery } from "./subjects.mjs";
import { generateMinigame, botPlayMinigame, MINIGAME_KINDS } from "./minigames.mjs";
import { createFestival, helpFestival, runFestivalDay, optimalPrice } from "./festival.mjs";
import { interact, generateClass, closeFriends } from "./npcs.mjs";
import { generateTimetable, scoreTimetable, subjectLoad, averageDifficulty } from "./schedule.mjs";
import { evaluateBotRun } from "./bot.mjs";
export function forecastMastery(mastery, subjectId, days = 20, focus = 0.72) {
  const copy = deepClone(mastery);
  const series = [{ day: 0, level: copy[subjectId].level }];
  for (let d = 1; d <= days; d++) {
    applyLesson(copy, subjectId, { focus, energy: 72, mood: 64, day: d });
    if (d % 5 === 0) series.push({ day: d, level: Math.round(copy[subjectId].level * 10) / 10 });
  }
  return { subjectId, series, finalLevel: Math.round(copy[subjectId].level * 10) / 10 };
}
export function monteCarloMinigames(seed = 1, trials = 200, skill = 0.6) {
  const rng = new Rng("mc-mini:" + seed);
  const byKind = {};
  let wins = 0;
  let totalScore = 0;
  for (let i = 0; i < trials; i++) {
    const kind = MINIGAME_KINDS[i % MINIGAME_KINDS.length];
    const game = generateMinigame(kind, seed * 7919 + i, 1 + (i % 5));
    const r = botPlayMinigame(game, skill, rng);
    if (!byKind[kind]) byKind[kind] = { trials: 0, wins: 0, score: 0 };
    byKind[kind].trials++;
    byKind[kind].wins += r.correct ? 1 : 0;
    byKind[kind].score += r.score;
    wins += r.correct ? 1 : 0;
    totalScore += r.score;
  }
  for (const k of Object.keys(byKind)) {
    byKind[k].winRate = Math.round((byKind[k].wins / byKind[k].trials) * 100) / 100;
    byKind[k].avgScore = Math.round(byKind[k].score / byKind[k].trials);
  }
  return { trials, skill, winRate: Math.round((wins / trials) * 100) / 100, avgScore: Math.round(totalScore / trials), byKind };
}
export function friendshipProjection(seed = 1, days = 30, chatsPerDay = 2) {
  const npcs = generateClass(seed, 18);
  const rng = new Rng("friend-proj:" + seed);
  for (let d = 0; d < days; d++) {
    const sorted = [...npcs].sort((a, b) => a.affinity - b.affinity);
    for (let c = 0; c < chatsPerDay; c++) {
      const target = c === 0 ? sorted[sorted.length - 1] : rng.pick(npcs);
      interact(target, rng.pick(["chat", "help", "play", "snack"]), { day: d, playerTraits: ["dreamy", "kind"] });
    }
    for (const n of npcs) n.affinity = clamp(n.affinity - 0.25, 0, 100);
  }
  return { days, closeFriends: closeFriends(npcs).length, avgAffinity: Math.round(mean(npcs, (n) => n.affinity) * 10) / 10, best: Math.max(...npcs.map((n) => n.affinity)) };
}
export function festivalSensitivity(seed = 1) {
  const rows = [];
  for (const helps of [0, 5, 10, 15, 22]) {
    const festival = createFestival(seed);
    const rng = new Rng("sens:" + seed + ":" + helps);
    for (let i = 0; i < helps; i++) helpFestival(festival, ["decorate", "rehearse", "cook", "stamp", "invite"][i % 5], { rng, day: i });
    const result = runFestivalDay(festival, { rng: new Rng("sens-day:" + seed), weather: { id: "sunny", outdoor: 1.15, mood: 4 } });
    rows.push({ helps, readiness: Math.round(festival.readiness), visitors: result.visitors, revenue: result.totalRevenue, happiness: result.happiness, grade: result.grade });
  }
  return rows;
}
export function stallPriceAdvice(seed = 1, readiness = 70) {
  const festival = createFestival(seed);
  festival.readiness = readiness;
  return festival.stalls.map((stall) => ({ stallId: stall.id, name: stall.name, currentPrice: stall.price, ...optimalPrice(stall, readiness) }));
}
export function timetableAnalysis(seed = 1, samples = 12) {
  const scores = [];
  for (let i = 0; i < samples; i++) scores.push(generateTimetable(seed + i).score);
  const main = generateTimetable(seed);
  return {
    seed,
    score: main.score,
    sampleMean: Math.round(mean(scores) * 10) / 10,
    sampleMedian: median(scores),
    sampleStddev: Math.round(stddev(scores) * 10) / 10,
    averageDifficulty: Math.round(averageDifficulty(main.grid) * 100) / 100,
    load: subjectLoad(main.grid),
    validScore: scoreTimetable(main.grid) === main.score,
  };
}
export function policyTournament(seed = 42, days = 35, policies = ["balanced", "studious", "social", "festival", "saver", "dreamy"]) {
  const rows = policies.map((policy) => {
    const sim = new SchoolSim({ seed });
    const run = sim.runBot(days, policy);
    return { policy, score: run.evaluation.score, grade: run.evaluation.grade, summary: run.summary };
  });
  rows.sort((a, b) => b.score - a.score);
  return { seed, days, winner: rows[0].policy, rows };
}
export function seedSweep(seeds = [1, 2, 3, 4, 5], days = 30, policy = "balanced") {
  const rows = seeds.map((seed) => {
    const sim = new SchoolSim({ seed });
    const run = sim.runBot(days, policy);
    return { seed, score: run.evaluation.score, mastery: run.summary.averageMastery, gpa: run.summary.gpa, coins: run.summary.coins, stamps: run.summary.stamps };
  });
  const scores = rows.map((r) => r.score);
  return {
    rows,
    meanScore: Math.round(mean(scores) * 10) / 10,
    medianScore: median(scores),
    p90Score: percentile(scores, 0.9),
    bestSeed: rows.reduce((a, b) => (b.score > a.score ? b : a)).seed,
  };
}
export function masteryDistribution(seed = 1, students = 40) {
  const averages = [];
  for (let i = 0; i < students; i++) {
    const mastery = createMastery(seed + i * 13);
    const rng = new Rng("dist:" + seed + ":" + i);
    for (let d = 0; d < 25; d++) {
      for (const id of Object.keys(mastery)) {
        if (rng.bool(0.42)) applyLesson(mastery, id, { focus: rng.float(0.4, 0.95), energy: rng.float(45, 95), mood: rng.float(40, 90), day: d });
      }
    }
    averages.push(averageMastery(mastery));
  }
  return { students, mean: Math.round(mean(averages) * 10) / 10, median: Math.round(median(averages) * 10) / 10, stddev: Math.round(stddev(averages) * 10) / 10, p10: Math.round(percentile(averages, 0.1)), p90: Math.round(percentile(averages, 0.9)) };
}
export function economyProjection(startCoins = 520, days = 30, dailySpend = 55, questIncome = 35) {
  let coins = startCoins;
  const series = [{ day: 0, coins }];
  for (let d = 1; d <= days; d++) {
    if (d % 5 === 0) coins += 220;
    coins += questIncome;
    coins -= dailySpend;
    if (d % 5 === 0 || d === days) series.push({ day: d, coins });
  }
  return { series, finalCoins: coins, solvent: coins >= 0, saverStampDay: series.find((s) => s.coins >= 1000)?.day ?? null };
}
export function termReport(seed = 42, policy = "balanced", days = 50) {
  const sim = new SchoolSim({ seed });
  const run = sim.runBot(days, policy);
  return {
    seed,
    policy,
    days,
    summary: sim.summary(),
    evaluation: evaluateBotRun(sim.summary()),
    reportCard: sim.reportCard(),
    stampBook: sim.stampBook(),
    replayValid: sim.verifyReplay().ok,
    historyTail: run.history.slice(-5),
  };
}
