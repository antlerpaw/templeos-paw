import { TOWER_TYPES, TARGETING_MODES } from "./config.mjs";
import { clamp, dist } from "./rng.mjs";
export function createTower(type, x, y, id, highGround = false) {
  const def = TOWER_TYPES[type];
  if (!def) throw new Error("unknown tower " + type);
  const tower = {
    id, type, name: def.name, glyph: def.glyph, x, y,
    cx: x + 0.5, cy: y + 0.5,
    level: 1, branchLevels: [0, 0, 0], invested: def.cost,
    targeting: "first", cooldown: 0, kills: 0, damageDealt: 0, shots: 0,
    highGround, angle: 0, targetId: null, createdTick: 0,
  };
  tower.stats = computeStats(tower);
  return tower;
}
export function computeStats(tower) {
  const def = TOWER_TYPES[tower.type];
  const s = {
    damage: def.damage, range: def.range, minRange: def.minRange || 0,
    fireInterval: def.fireInterval, projectileSpeed: def.projectileSpeed,
    splash: def.splash || 0, chain: def.chain || 0, chainRange: def.chainRange || 0,
    chainFalloff: def.chainFalloff || 0.7, slowFactor: def.slowFactor || 0,
    slowTicks: def.slowTicks || 0, dotDps: def.dotDps || 0, dotTicks: def.dotTicks || 0,
    stunTicks: def.stunTicks || 0, critChance: def.critChance || 0,
    critMultiplier: def.critMultiplier || 1.5, pierce: def.pierce || 0,
    vulnerability: 0, arcing: !!def.arcing,
  };
  def.branches.forEach((branch, bi) => {
    for (let t = 0; t < tower.branchLevels[bi]; t++) {
      applyMods(s, branch.tiers[t].mods);
    }
  });
  if (tower.highGround) {
    s.range += 0.5;
    s.damage *= 1.1;
  }
  s.fireInterval = Math.max(2, Math.round(s.fireInterval));
  s.slowFactor = clamp(s.slowFactor, 0, 0.9);
  s.critChance = clamp(s.critChance, 0, 0.95);
  s.chainFalloff = clamp(s.chainFalloff, 0.1, 0.98);
  s.dps = (s.damage / s.fireInterval) * 10 * (1 + s.critChance * (s.critMultiplier - 1));
  if (s.dotDps > 0) s.dps += s.dotDps * 0.7;
  if (s.chain > 0) s.dps *= 1 + s.chain * 0.35;
  if (s.splash > 0) s.dps *= 1 + s.splash * 0.3;
  return s;
}
function applyMods(s, mods) {
  for (const [key, value] of Object.entries(mods)) {
    if (key === "damageMul") s.damage *= value;
    else if (key === "rangeAdd") s.range += value;
    else if (key === "minRangeMul") s.minRange *= value;
    else if (key === "fireIntervalMul") s.fireInterval *= value;
    else if (key === "splashAdd") s.splash += value;
    else if (key === "chainAdd") s.chain += value;
    else if (key === "chainRangeAdd") s.chainRange += value;
    else if (key === "chainFalloffAdd") s.chainFalloff += value;
    else if (key === "slowFactorAdd") s.slowFactor += value;
    else if (key === "slowTicksAdd") s.slowTicks += value;
    else if (key === "dotDpsMul") s.dotDps *= value;
    else if (key === "dotTicksAdd") s.dotTicks += value;
    else if (key === "stunTicksAdd") s.stunTicks += value;
    else if (key === "critChanceAdd") s.critChance += value;
    else if (key === "critMultiplierAdd") s.critMultiplier += value;
    else if (key === "pierceAdd") s.pierce += value;
    else if (key === "vulnerabilityAdd") s.vulnerability += value;
  }
}
export function nextUpgrade(tower, branchIndex) {
  const def = TOWER_TYPES[tower.type];
  const branch = def.branches[branchIndex];
  if (!branch) return null;
  const lvl = tower.branchLevels[branchIndex];
  if (lvl >= branch.tiers.length) return null;
  const total = tower.branchLevels.reduce((a, b) => a + b, 0);
  if (total >= 6) return null;
  const othersMaxed = tower.branchLevels.some((l, i) => i !== branchIndex && l >= 3);
  if (othersMaxed && lvl >= 2) return null;
  return { branchIndex, branchName: branch.name, tier: lvl + 1, ...branch.tiers[lvl] };
}
export function availableUpgrades(tower) {
  return [0, 1, 2].map((i) => nextUpgrade(tower, i)).filter(Boolean);
}
export function applyUpgrade(tower, branchIndex) {
  const up = nextUpgrade(tower, branchIndex);
  if (!up) return null;
  tower.branchLevels[branchIndex]++;
  tower.level++;
  tower.invested += up.cost;
  tower.stats = computeStats(tower);
  return up;
}
export function sellValue(tower, refundRate) {
  return Math.floor(tower.invested * refundRate);
}
export function inRange(tower, enemy) {
  const d = dist(tower.cx, tower.cy, enemy.x, enemy.y);
  return d <= tower.stats.range && d >= tower.stats.minRange;
}
export function candidatesInRange(tower, enemies) {
  return enemies.filter((e) => e.alive && !e.leaked && inRange(tower, e));
}
export function selectTarget(tower, enemies) {
  const cands = candidatesInRange(tower, enemies);
  if (!cands.length) return null;
  const mode = TARGETING_MODES.includes(tower.targeting) ? tower.targeting : "first";
  const sorted = cands.slice();
  if (mode === "first") sorted.sort((a, b) => b.progress - a.progress || b.distanceTravelled - a.distanceTravelled);
  else if (mode === "last") sorted.sort((a, b) => a.progress - b.progress);
  else if (mode === "strong") sorted.sort((a, b) => (b.hp + b.shield) - (a.hp + a.shield));
  else if (mode === "weak") sorted.sort((a, b) => (a.hp + a.shield) - (b.hp + b.shield));
  else if (mode === "close") sorted.sort((a, b) => dist(tower.cx, tower.cy, a.x, a.y) - dist(tower.cx, tower.cy, b.x, b.y));
  return sorted[0];
}
export function predictPosition(enemy, ticksAhead) {
  if (!enemy.path.length) return { x: enemy.x, y: enemy.y };
  let x = enemy.x;
  let y = enemy.y;
  let idx = enemy.waypointIndex;
  let remaining = enemy.speed * ticksAhead;
  while (remaining > 0 && idx < enemy.path.length) {
    const t = enemy.path[idx];
    const d = Math.hypot(t.x - x, t.y - y);
    if (d <= remaining) { x = t.x; y = t.y; remaining -= d; idx++; }
    else { x += ((t.x - x) / d) * remaining; y += ((t.y - y) / d) * remaining; remaining = 0; }
  }
  return { x, y };
}
export function towerDpsPerGold(tower) {
  return tower.stats.dps / Math.max(1, tower.invested);
}
export function coverageScore(tower, path) {
  let score = 0;
  for (const p of path) {
    const d = dist(tower.cx, tower.cy, p.x + 0.5, p.y + 0.5);
    if (d <= tower.stats.range && d >= tower.stats.minRange) score += 1 - d / (tower.stats.range + 1);
  }
  return score;
}
export function serializeTower(tower) {
  return {
    id: tower.id, type: tower.type, x: tower.x, y: tower.y, level: tower.level,
    branchLevels: tower.branchLevels.slice(), invested: tower.invested,
    targeting: tower.targeting, cooldown: tower.cooldown, kills: tower.kills,
    damageDealt: tower.damageDealt, shots: tower.shots, highGround: tower.highGround,
    createdTick: tower.createdTick,
  };
}
export function deserializeTower(data) {
  const tower = createTower(data.type, data.x, data.y, data.id, data.highGround);
  tower.level = data.level;
  tower.branchLevels = data.branchLevels.slice();
  tower.invested = data.invested;
  tower.targeting = data.targeting;
  tower.cooldown = data.cooldown;
  tower.kills = data.kills;
  tower.damageDealt = data.damageDealt;
  tower.shots = data.shots;
  tower.createdTick = data.createdTick;
  tower.stats = computeStats(tower);
  return tower;
}
export function describeTower(tower) {
  const s = tower.stats;
  const branches = tower.branchLevels.join("/");
  return tower.name + " lv" + tower.level + " [" + branches + "] dmg " + s.damage.toFixed(1) +
    " range " + s.range.toFixed(1) + " dps " + s.dps.toFixed(1) + " kills " + tower.kills;
}
