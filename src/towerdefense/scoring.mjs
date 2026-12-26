export const ACHIEVEMENTS = [
  { id: "firstBlood", name: "First Blood", description: "Kill 1 enemy", check: (s) => s.stats.kills >= 1 },
  { id: "centurion", name: "Centurion", description: "Kill 100 enemies", check: (s) => s.stats.kills >= 100 },
  { id: "exterminator", name: "Exterminator", description: "Kill 1000 enemies", check: (s) => s.stats.kills >= 1000 },
  { id: "flawless5", name: "Flawless Five", description: "Clear 5 waves without leaks", check: (s) => s.stats.wavesCleared >= 5 && s.stats.leaks === 0 },
  { id: "flawless10", name: "Flawless Ten", description: "Clear 10 waves without leaks", check: (s) => s.stats.wavesCleared >= 10 && s.stats.leaks === 0 },
  { id: "bossSlayer", name: "Boss Slayer", description: "Clear a boss wave", check: (s) => s.stats.wavesCleared >= 10 },
  { id: "tycoon", name: "Tycoon", description: "Hold 1000 gold", check: (s) => s.gold >= 1000 },
  { id: "banker", name: "Banker", description: "Earn 500 interest", check: (s) => s.economy.totalInterest >= 500 },
  { id: "architect", name: "Architect", description: "Build 15 towers", check: (s) => s.stats.towersBuilt >= 15 },
  { id: "engineer", name: "Engineer", description: "Buy 20 upgrades", check: (s) => s.stats.upgrades >= 20 },
  { id: "meteorologist", name: "Meteorologist", description: "Cast 5 abilities", check: (s) => s.stats.abilitiesCast >= 5 },
  { id: "diverse", name: "Full Arsenal", description: "Field 6 tower types at once", check: (s) => new Set(s.towers.map((t) => t.type)).size >= 6 },
  { id: "maxed", name: "Masterwork", description: "Fully upgrade a branch", check: (s) => s.towers.some((t) => t.branchLevels.some((l) => l >= 3)) },
  { id: "survivor", name: "Survivor", description: "Clear 25 waves", check: (s) => s.stats.wavesCleared >= 25 },
  { id: "champion", name: "Champion", description: "Win the game", check: (s) => s.state === "victory" },
];
export function unlockedAchievements(sim) {
  return ACHIEVEMENTS.filter((a) => a.check(sim)).map(({ id, name, description }) => ({ id, name, description }));
}
export function lockedAchievements(sim) {
  return ACHIEVEMENTS.filter((a) => !a.check(sim)).map(({ id, name, description }) => ({ id, name, description }));
}
export function computeScore(sim) {
  const waveScore = sim.stats.wavesCleared * 1000;
  const killScore = sim.stats.kills * 10;
  const livesScore = Math.max(0, sim.lives) * 150;
  const goldScore = sim.gold;
  const leakPenalty = sim.stats.leaks * 120;
  const interestScore = sim.economy.totalInterest * 2;
  const total = Math.max(0, waveScore + killScore + livesScore + goldScore + interestScore - leakPenalty);
  return { total, waveScore, killScore, livesScore, goldScore, interestScore, leakPenalty };
}
export function scoreGrade(sim) {
  const { total } = computeScore(sim);
  if (sim.state === "victory") return "S";
  if (total >= 30000) return "A";
  if (total >= 20000) return "B";
  if (total >= 12000) return "C";
  if (total >= 6000) return "D";
  return "E";
}
export function combatLogSummary(sim) {
  const counts = {};
  for (const event of sim.events) counts[event.type] = (counts[event.type] || 0) + 1;
  return counts;
}
export function towerLeaderboard(sim) {
  return sim.towers.slice()
    .sort((a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt)
    .map((t) => ({ id: t.id, type: t.type, kills: t.kills, damageDealt: Math.round(t.damageDealt), shots: t.shots, level: t.level }));
}
export function efficiencyReport(sim) {
  const spent = Math.max(1, sim.economy.totalSpent);
  return {
    damagePerGold: sim.stats.damageDealt / spent,
    killsPerTower: sim.towers.length ? sim.stats.kills / sim.towers.length : 0,
    leakRate: sim.stats.kills + sim.stats.leaks ? sim.stats.leaks / (sim.stats.kills + sim.stats.leaks) : 0,
    goldEfficiency: sim.economy.totalEarned / spent,
    score: computeScore(sim),
    grade: scoreGrade(sim),
    achievements: unlockedAchievements(sim),
  };
}
export function endGameReport(sim) {
  return {
    state: sim.state, wave: sim.wave, wavesCleared: sim.stats.wavesCleared,
    kills: sim.stats.kills, leaks: sim.stats.leaks, lives: sim.lives, gold: sim.gold,
    towers: sim.towers.length, ticks: sim.tickCount,
    score: computeScore(sim), grade: scoreGrade(sim),
    achievements: unlockedAchievements(sim),
    leaderboard: towerLeaderboard(sim).slice(0, 5),
    checksum: sim.checksum(),
  };
}
