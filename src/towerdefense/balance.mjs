import { TOWER_TYPES, ENEMY_TYPES } from "./config.mjs";
import { createTower, computeStats } from "./towers.mjs";
import { generateWave, waveCompositionSummary } from "./waves.mjs";
import { hpScaleForWave } from "./enemies.mjs";
export function towerTable() {
  return Object.entries(TOWER_TYPES).map(([type, def]) => {
    const tower = createTower(type, 0, 0, 1);
    const s = tower.stats;
    return {
      type, name: def.name, cost: def.cost, damage: s.damage, range: s.range,
      fireInterval: s.fireInterval, dps: s.dps, dpsPerGold: s.dps / def.cost,
      splash: s.splash, chain: s.chain, slowFactor: s.slowFactor, dotDps: s.dotDps,
    };
  }).sort((a, b) => b.dpsPerGold - a.dpsPerGold);
}
export function maxedTower(type, branchLevels) {
  const tower = createTower(type, 0, 0, 1);
  tower.branchLevels = branchLevels.slice();
  tower.stats = computeStats(tower);
  let invested = TOWER_TYPES[type].cost;
  TOWER_TYPES[type].branches.forEach((branch, bi) => {
    for (let t = 0; t < branchLevels[bi]; t++) invested += branch.tiers[t].cost;
  });
  tower.invested = invested;
  return tower;
}
export function upgradePaths(type) {
  const paths = [];
  for (let a = 0; a <= 3; a++) {
    for (let b = 0; b <= 3; b++) {
      for (let c = 0; c <= 3; c++) {
        if (a + b + c > 6) continue;
        const tower = maxedTower(type, [a, b, c]);
        paths.push({ branchLevels: [a, b, c], invested: tower.invested, dps: tower.stats.dps, range: tower.stats.range, dpsPerGold: tower.stats.dps / tower.invested });
      }
    }
  }
  return paths.sort((x, y) => y.dpsPerGold - x.dpsPerGold);
}
export function bestUpgradePath(type) {
  return upgradePaths(type)[0];
}
export function timeToKill(towerType, enemyType, wave, cfg, branchLevels = [0, 0, 0]) {
  const tower = maxedTower(towerType, branchLevels);
  const def = ENEMY_TYPES[enemyType];
  const hp = def.hp * hpScaleForWave(wave, cfg) + (def.shield || 0);
  const effectiveDps = Math.max(1, tower.stats.dps - (def.armor || 0) * (10 / tower.stats.fireInterval));
  return hp / effectiveDps;
}
export function waveThreat(wave, seed, cfg) {
  const def = generateWave(wave, seed);
  const composition = waveCompositionSummary(def);
  let totalHp = 0;
  let totalBounty = 0;
  let leakTotal = 0;
  for (const [type, count] of Object.entries(composition)) {
    const e = ENEMY_TYPES[type];
    totalHp += count * (e.hp * hpScaleForWave(wave, cfg) + (e.shield || 0));
    totalBounty += count * e.bounty;
    leakTotal += count * e.leak;
  }
  return { wave, totalEnemies: def.totalEnemies, totalHp: Math.round(totalHp), totalBounty, leakTotal, boss: def.boss, composition, requiredDps: Math.round(totalHp / Math.max(10, def.estimatedDuration / 10)) };
}
export function threatCurve(fromWave, toWave, seed, cfg) {
  const out = [];
  for (let w = fromWave; w <= toWave; w++) out.push(waveThreat(w, seed, cfg));
  return out;
}
export function synergyScore(towers) {
  const types = new Set(towers.map((t) => t.type));
  let score = types.size * 5;
  if (types.has("frost") && (types.has("cannon") || types.has("mortar"))) score += 15;
  if (types.has("poison") && types.has("arrow")) score += 8;
  if (types.has("tesla") && types.has("frost")) score += 12;
  if (types.has("sniper") && types.has("lightning")) score += 8;
  const slow = towers.filter((t) => t.stats.slowFactor > 0).length;
  const splash = towers.filter((t) => t.stats.splash > 0).length;
  score += Math.min(20, slow * 4 + splash * 3);
  return score;
}
export function recommendTower(sim) {
  const types = sim.towers.map((t) => t.type);
  const count = (type) => types.filter((t) => t === type).length;
  if (count("frost") === 0 && sim.gold >= TOWER_TYPES.frost.cost) return "frost";
  if (count("cannon") === 0 && sim.wave >= 3 && sim.gold >= TOWER_TYPES.cannon.cost) return "cannon";
  if (count("lightning") === 0 && sim.wave >= 5 && sim.gold >= TOWER_TYPES.lightning.cost) return "lightning";
  if (sim.gold >= TOWER_TYPES.tesla.cost && sim.wave >= 8) return "tesla";
  if (sim.gold >= TOWER_TYPES.arrow.cost) return "arrow";
  return null;
}
export function balanceReport(seed, cfg) {
  return {
    towers: towerTable(),
    waves: threatCurve(1, 20, seed, cfg),
    bestPaths: Object.keys(TOWER_TYPES).map((type) => ({ type, best: bestUpgradePath(type) })),
  };
}
export const ENEMY_COUNTERS = {
  swarm: ["cannon", "mortar", "tesla", "frost"],
  runner: ["frost", "arrow", "tesla"],
  tank: ["sniper", "poison", "cannon"],
  armored: ["poison", "sniper", "mortar"],
  shielded: ["lightning", "tesla", "arrow"],
  regen: ["poison", "sniper"],
  flyer: ["arrow", "lightning", "sniper"],
  splitter: ["cannon", "frost", "tesla"],
  healer: ["sniper", "lightning"],
  ghost: ["tesla", "lightning", "arrow"],
  brute: ["sniper", "mortar", "poison"],
  boss: ["sniper", "tesla", "poison", "frost"],
  miniboss: ["sniper", "cannon", "frost"],
  finalboss: ["sniper", "tesla", "mortar", "poison", "frost"],
  grunt: ["arrow", "cannon"],
};
export function countersForWave(wave, seed) {
  const def = generateWave(wave, seed);
  const composition = waveCompositionSummary(def);
  const votes = {};
  for (const [type, count] of Object.entries(composition)) {
    for (const tower of ENEMY_COUNTERS[type] || []) {
      votes[tower] = (votes[tower] || 0) + count;
    }
  }
  return Object.entries(votes)
    .map(([tower, score]) => ({ tower, score, cost: TOWER_TYPES[tower].cost }))
    .sort((a, b) => b.score - a.score);
}
export function defenseGaps(sim) {
  const gaps = [];
  const types = new Set(sim.towers.map((t) => t.type));
  if (![...types].some((t) => TOWER_TYPES[t].slowFactor > 0)) gaps.push("no slow tower");
  if (![...types].some((t) => TOWER_TYPES[t].splash > 0)) gaps.push("no splash tower");
  if (![...types].some((t) => (TOWER_TYPES[t].chain || 0) > 0)) gaps.push("no chain tower");
  if (!types.has("sniper") && sim.wave >= 5) gaps.push("no sniper for tanks and bosses");
  if (!types.has("poison") && sim.wave >= 7) gaps.push("no poison for armored and regen");
  if (sim.towers.length && sim.towers.every((t) => t.level === 1) && sim.wave >= 6) gaps.push("no upgrades bought");
  return gaps;
}
