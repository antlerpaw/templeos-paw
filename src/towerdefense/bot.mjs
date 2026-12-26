import { TOWER_TYPES } from "./config.mjs";
import { dist } from "./rng.mjs";
import { availableUpgrades, coverageScore } from "./towers.mjs";
import { bestMeteorTarget } from "./abilities.mjs";
export const BOT_BUILD_ORDER = [
  "arrow", "arrow", "frost", "cannon", "arrow", "lightning", "poison",
  "arrow", "sniper", "cannon", "frost", "tesla", "mortar", "lightning",
  "arrow", "poison", "sniper", "tesla", "cannon", "mortar",
];
export function scoreCell(sim, type, x, y) {
  const def = TOWER_TYPES[type];
  const cx = x + 0.5;
  const cy = y + 0.5;
  let score = 0;
  for (const p of sim.currentPath) {
    const d = dist(cx, cy, p.x + 0.5, p.y + 0.5);
    if (d <= def.range && d >= (def.minRange || 0)) score += 2 - d / def.range;
  }
  for (const t of sim.towers) {
    const d = dist(cx, cy, t.cx, t.cy);
    if (d < 1.5) score -= 2.5;
    else if (d < 2.5) score -= 0.7;
  }
  if (sim.grid.isHighGround(x, y)) score += 3;
  const exitDist = dist(cx, cy, sim.cfg.exit.x, sim.cfg.exit.y);
  score += Math.max(0, 2 - exitDist * 0.08);
  if (type === "frost" || type === "poison") {
    const nearSpawn = dist(cx, cy, sim.cfg.spawn.x, sim.cfg.spawn.y);
    score += Math.max(0, 2.5 - nearSpawn * 0.15);
  }
  if (type === "sniper" || type === "mortar") score += def.range * 0.15;
  return score;
}
export function bestCells(sim, type, limit = 12) {
  const cells = [];
  for (const cell of sim.grid.buildableCells()) {
    cells.push({ x: cell.x, y: cell.y, score: scoreCell(sim, type, cell.x, cell.y) });
  }
  return cells.sort((a, b) => b.score - a.score).slice(0, limit);
}
export function botPlaceOne(sim, type) {
  for (const cell of bestCells(sim, type, 40)) {
    if (cell.score <= 0) break;
    const result = sim.placeTower(type, cell.x, cell.y);
    if (result.ok) {
      assignTargeting(sim, result.tower);
      return result.tower;
    }
  }
  return null;
}
export function assignTargeting(sim, tower) {
  if (tower.type === "sniper") sim.setTargeting(tower.id, "strong");
  else if (tower.type === "frost" || tower.type === "poison") sim.setTargeting(tower.id, "first");
  else if (tower.type === "cannon" || tower.type === "mortar") sim.setTargeting(tower.id, "close");
  else sim.setTargeting(tower.id, "first");
}
export function cheapestUpgrade(sim) {
  let best = null;
  for (const tower of sim.towers) {
    for (const up of availableUpgrades(tower)) {
      const value = tower.stats.dps / up.cost;
      if (!best || up.cost < best.up.cost) best = { tower, up, value };
    }
  }
  return best;
}
export function bestValueUpgrade(sim) {
  let best = null;
  for (const tower of sim.towers) {
    for (const up of availableUpgrades(tower)) {
      if (up.cost > sim.gold) continue;
      const score = (tower.stats.dps + tower.kills) / up.cost;
      if (!best || score > best.score) best = { tower, up, score };
    }
  }
  return best;
}
export function botBuildPhase(sim, options = {}) {
  const reserve = options.reserve ?? 0;
  const actions = [];
  let guard = 0;
  while (guard++ < 60) {
    const nextType = BOT_BUILD_ORDER[sim.towers.length % BOT_BUILD_ORDER.length];
    const nextCost = TOWER_TYPES[nextType].cost;
    const upgrade = bestValueUpgrade(sim);
    const shouldUpgrade = sim.towers.length >= 6 && upgrade && sim.gold - upgrade.up.cost >= reserve &&
      (sim.gold < nextCost + 120 || guard % 3 === 0);
    if (shouldUpgrade) {
      const result = sim.upgradeTower(upgrade.tower.id, upgrade.up.branchIndex);
      if (result.ok) { actions.push({ kind: "upgrade", towerId: upgrade.tower.id }); continue; }
    }
    if (sim.gold - nextCost >= reserve) {
      const tower = botPlaceOne(sim, nextType);
      if (tower) { actions.push({ kind: "place", type: nextType, towerId: tower.id }); continue; }
    }
    if (upgrade && sim.gold - upgrade.up.cost >= reserve && sim.towers.length >= 4) {
      const result = sim.upgradeTower(upgrade.tower.id, upgrade.up.branchIndex);
      if (result.ok) { actions.push({ kind: "upgrade", towerId: upgrade.tower.id }); continue; }
    }
    if (sim.gold - TOWER_TYPES.arrow.cost >= reserve && sim.towers.length < 28) {
      const tower = botPlaceOne(sim, "arrow");
      if (tower) { actions.push({ kind: "place", type: "arrow", towerId: tower.id }); continue; }
    }
    break;
  }
  return actions;
}
export function botUseAbilities(sim) {
  const used = [];
  const alive = sim.aliveEnemies();
  if (!alive.length) return used;
  const advanced = alive.filter((e) => e.progress > 0.55);
  const boss = alive.find((e) => e.boss);
  if (sim.abilities.isReady("freeze") && (advanced.length >= 4 || (boss && boss.progress > 0.4))) {
    if (sim.castAbility("freeze").ok) used.push("freeze");
  }
  if (sim.abilities.isReady("meteor")) {
    const target = bestMeteorTarget(alive);
    if (target && (target.score >= 5 || boss)) {
      if (sim.castAbility("meteor", { x: target.x, y: target.y }).ok) used.push("meteor");
    }
  }
  if (sim.abilities.isReady("goldRush") && alive.length >= 6) {
    if (sim.castAbility("goldRush").ok) used.push("goldRush");
  }
  if (sim.abilities.isReady("overcharge") && (alive.length >= 8 || boss)) {
    if (sim.castAbility("overcharge").ok) used.push("overcharge");
  }
  return used;
}
export function runBot(sim, targetWavesCleared, options = {}) {
  const maxTicks = options.maxTicks ?? 120000;
  let ticks = 0;
  const log = [];
  while (sim.stats.wavesCleared < targetWavesCleared && sim.state !== "gameover" && sim.state !== "victory" && ticks < maxTicks) {
    if (sim.state === "build") {
      const built = botBuildPhase(sim, options);
      log.push({ wave: sim.wave, built: built.length, gold: sim.gold, towers: sim.towers.length });
      const started = sim.startWave();
      if (!started.ok) break;
    }
    let waveTicks = 0;
    while (sim.state === "wave" && ticks < maxTicks) {
      sim.tick();
      ticks++;
      waveTicks++;
      if (waveTicks % 40 === 0) botUseAbilities(sim);
      if (waveTicks % 160 === 0 && sim.gold >= 130) botBuildPhase(sim, { reserve: 20 });
    }
    log.push({ waveCleared: sim.stats.wavesCleared, lives: sim.lives, gold: sim.gold, kills: sim.stats.kills, leaks: sim.stats.leaks });
  }
  return {
    survived: sim.stats.wavesCleared >= targetWavesCleared && sim.state !== "gameover",
    wavesCleared: sim.stats.wavesCleared, lives: sim.lives, gold: sim.gold,
    kills: sim.stats.kills, leaks: sim.stats.leaks, ticks, state: sim.state, log,
  };
}
export function evaluateDefense(sim) {
  const totalDps = sim.towers.reduce((a, t) => a + t.stats.dps, 0);
  const coverage = sim.towers.reduce((a, t) => a + coverageScore(t, sim.currentPath), 0);
  const slowTowers = sim.towers.filter((t) => t.stats.slowFactor > 0).length;
  const splashTowers = sim.towers.filter((t) => t.stats.splash > 0).length;
  const chainTowers = sim.towers.filter((t) => t.stats.chain > 0).length;
  return { totalDps, coverage, slowTowers, splashTowers, chainTowers, towerCount: sim.towers.length, pathLength: sim.currentPath.length };
}
