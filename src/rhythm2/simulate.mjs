import { createBot, simulateBotMany } from "./bot.mjs";
import { chartForStage, campaignMap } from "./campaign.mjs";
import { chartStats, estimateDifficulty } from "./chart.mjs";
import { perfectInputsForChart, playInputs } from "./engine.mjs";
import { createReplay, verifyReplay } from "./replay.mjs";
import { mean } from "./util.mjs";

export function simulateParty(chart, players) {
  const entries = players.map((player, index) => {
    const bot = createBot(player.profile ?? "afternoonFriend", player.seed ?? index + 1);
    if (player.experience) bot.experience = player.experience;
    const outcome = bot.play(chart);
    return {
      name: player.name ?? `gracz-${index + 1}`,
      profile: bot.profile.name,
      results: outcome.results,
      hash: outcome.hash,
      inputs: outcome.inputs,
    };
  });
  const ranking = [...entries].sort((a, b) => b.results.score - a.results.score || b.results.accuracy - a.results.accuracy);
  ranking.forEach((entry, index) => {
    entry.rank = index + 1;
  });
  return {
    chartId: chart.id,
    title: chart.title,
    entries,
    ranking,
    winner: ranking[0]?.name ?? null,
    meanAccuracy: mean(entries.map((entry) => entry.results.accuracy)),
    meanScore: mean(entries.map((entry) => entry.results.score)),
  };
}
export function simulateTournament(charts, players) {
  const standings = new Map(players.map((player) => [player.name, { name: player.name, points: 0, totalScore: 0, wins: 0, accuracies: [] }]));
  const rounds = [];
  for (let roundIndex = 0; roundIndex < charts.length; roundIndex += 1) {
    const chart = charts[roundIndex];
    const party = simulateParty(chart, players.map((player, index) => ({ ...player, seed: (player.seed ?? index + 1) + roundIndex * 101 })));
    for (const entry of party.ranking) {
      const standing = standings.get(entry.name);
      const points = Math.max(1, players.length - entry.rank + 1);
      standing.points += points;
      standing.totalScore += entry.results.score;
      standing.accuracies.push(entry.results.accuracy);
      if (entry.rank === 1) standing.wins += 1;
    }
    rounds.push({ round: roundIndex + 1, chartId: chart.id, winner: party.winner, ranking: party.ranking.map((entry) => ({ name: entry.name, rank: entry.rank, score: entry.results.score })) });
  }
  const finalStandings = [...standings.values()]
    .map((standing) => ({ ...standing, meanAccuracy: mean(standing.accuracies) }))
    .sort((a, b) => b.points - a.points || b.totalScore - a.totalScore);
  return { rounds, standings: finalStandings, champion: finalStandings[0]?.name ?? null };
}
export function simulateCampaignRun(progress, profile = "afternoonFriend", seed = 1) {
  const played = [];
  let guard = 0;
  while (guard < 30) {
    guard += 1;
    const stageId = progress.nextStage();
    if (!stageId) break;
    const chart = chartForStage(stageId);
    const bot = createBot(profile, seed + guard * 37);
    bot.experience = played.length * 0.7;
    const outcome = bot.play(chart);
    const record = progress.recordResult(stageId, outcome.results);
    played.push({ stageId, results: outcome.results, record });
    if (!outcome.results.cleared) break;
  }
  return { played, summary: progress.summary(), map: campaignMap(progress) };
}
export function balanceReport(chart, runs = 16) {
  const stats = chartStats(chart);
  const difficulty = estimateDifficulty(chart);
  const profiles = ["sleepyCloud", "afternoonFriend", "sataDreamer", "stampMaster"];
  const byProfile = {};
  for (const profile of profiles) {
    const simulation = simulateBotMany(chart, profile, runs, 1234);
    byProfile[profile] = {
      meanAccuracy: simulation.meanAccuracy,
      clearRate: simulation.clearRate,
      fullComboRate: simulation.fullComboRate,
      grades: simulation.grades,
    };
  }
  const recommendations = [];
  if (byProfile.afternoonFriend.clearRate < 0.35) recommendations.push("chart may be too hard for normal players");
  if (byProfile.sleepyCloud.clearRate > 0.95 && difficulty.level > 6) recommendations.push("difficulty label may be inflated");
  if (stats.longNoteRatio > 0.35) recommendations.push("many long notes; check hold fatigue");
  if (stats.maxSimultaneous >= chart.lanes) recommendations.push("full-lane chords present; check fairness");
  return { chartId: chart.id, stats, difficulty, byProfile, recommendations };
}
export function endToEndDemo(options = {}) {
  const stageId = options.stageId ?? "sata-snack";
  const chart = chartForStage(stageId);
  const perfect = playInputs(chart, perfectInputsForChart(chart));
  const bot = createBot(options.profile ?? "afternoonFriend", options.seed ?? 42);
  const botOutcome = bot.play(chart);
  const replay = createReplay(chart, botOutcome.inputs, { playerName: "demo-bot", seed: options.seed ?? 42 });
  const verification = verifyReplay(chart, replay);
  return {
    chart,
    perfectResults: perfect.results,
    botResults: botOutcome.results,
    replay,
    verification: { valid: verification.valid, problems: verification.problems },
  };
}
export function leaderboard(entries, limit = 10) {
  return [...entries]
    .sort((a, b) => b.score - a.score || b.accuracy - a.accuracy || b.maxCombo - a.maxCombo)
    .slice(0, limit)
    .map((entry, index) => ({ rank: index + 1, ...entry }));
}
export function aggregateResults(resultsList) {
  if (resultsList.length === 0) {
    return { count: 0, meanScore: 0, meanAccuracy: 0, clearRate: 0, grades: {} };
  }
  const grades = {};
  for (const results of resultsList) grades[results.grade] = (grades[results.grade] ?? 0) + 1;
  return {
    count: resultsList.length,
    meanScore: mean(resultsList.map((results) => results.score)),
    bestScore: Math.max(...resultsList.map((results) => results.score)),
    meanAccuracy: mean(resultsList.map((results) => results.accuracy)),
    clearRate: resultsList.filter((results) => results.cleared).length / resultsList.length,
    fullComboRate: resultsList.filter((results) => results.fullCombo).length / resultsList.length,
    grades,
  };
}
export function compareDifficulties(charts) {
  return charts
    .map((chart) => ({ chartId: chart.id, title: chart.title, ...estimateDifficulty(chart), notes: chart.notes.length }))
    .sort((a, b) => a.level - b.level);
}
export function sessionPlan(progress, minutes = 20) {
  const plan = [];
  let remainingSeconds = minutes * 60;
  const map = campaignMap(progress);
  for (const stage of map) {
    if (!stage.unlocked) continue;
    const chart = chartForStage(stage.id);
    const duration = chart.bpmMap.beatToTime(chart.notes.length ? Math.max(...chart.notes.map((note) => note.beat)) : 0);
    if (duration > remainingSeconds && plan.length > 0) continue;
    plan.push({ stageId: stage.id, title: stage.title, estimatedSeconds: Math.round(duration), cleared: stage.cleared });
    remainingSeconds -= duration + 30;
    if (remainingSeconds <= 0) break;
  }
  return { minutes, plan, totalEstimatedSeconds: plan.reduce((total, item) => total + item.estimatedSeconds, 0) };
}
