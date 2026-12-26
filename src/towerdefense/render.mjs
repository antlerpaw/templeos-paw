import { CELL } from "./grid.mjs";
import { formatNumber } from "./rng.mjs";
export function renderAscii(sim, options = {}) {
  const grid = sim.grid;
  const rows = [];
  const enemyAt = new Map();
  for (const e of sim.enemies) {
    if (!e.alive) continue;
    const key = Math.floor(e.x) + "," + Math.floor(e.y);
    const prev = enemyAt.get(key);
    if (!prev || e.boss || e.progress > prev.progress) enemyAt.set(key, e);
  }
  const towerAt = new Map(sim.towers.map((t) => [t.x + "," + t.y, t]));
  const pathSet = new Set((sim.currentPath || []).map((p) => p.x + "," + p.y));
  for (let y = 0; y < grid.height; y++) {
    let row = "";
    for (let x = 0; x < grid.width; x++) {
      const key = x + "," + y;
      const enemy = enemyAt.get(key);
      if (enemy) { row += enemy.glyph; continue; }
      const tower = towerAt.get(key);
      if (tower) { row += tower.glyph; continue; }
      const cell = grid.get(x, y);
      if (cell === CELL.SPAWN) row += ">";
      else if (cell === CELL.EXIT) row += "X";
      else if (cell === CELL.OBSTACLE) row += "#";
      else if (cell === CELL.HIGH) row += "^";
      else if (options.showPath && pathSet.has(key)) row += "·";
      else row += ".";
    }
    rows.push(row);
  }
  if (options.hud !== false) rows.push(...renderHud(sim));
  return rows.join("\n");
}
export function renderHud(sim) {
  const lines = [];
  lines.push(
    "wave " + sim.wave + "/" + sim.cfg.maxWaves +
    " gold " + sim.economy.gold +
    " lives " + sim.economy.lives +
    " enemies " + sim.enemies.filter((e) => e.alive).length +
    " towers " + sim.towers.length +
    " tick " + sim.tickCount +
    " state " + sim.state,
  );
  const abilities = sim.abilities.status();
  lines.push(Object.entries(abilities).map(([name, s]) => name + (s.ready ? ":ready" : ":" + s.cooldownLeft)).join(" "));
  if (sim.state === "wave" && sim.spawner) {
    lines.push("spawning left " + sim.spawner.remaining + " killed " + sim.stats.kills + " leaked " + sim.stats.leaks);
  }
  return lines;
}
export function hpBar(enemy, width = 12) {
  const frac = Math.max(0, Math.min(1, enemy.hp / Math.max(1, enemy.maxHp)));
  const filled = Math.round(frac * width);
  return "[" + "#".repeat(filled) + "-".repeat(width - filled) + "] " + Math.ceil(enemy.hp) + "/" + enemy.maxHp;
}
export function waveProgressBar(sim, width = 24) {
  if (!sim.spawner && sim.state !== "wave") return "[" + "-".repeat(width) + "]";
  const total = sim.waveDef ? sim.waveDef.totalEnemies : 1;
  const done = total - (sim.spawner ? sim.spawner.remaining : 0) - sim.enemies.filter((e) => e.alive).length;
  const frac = Math.max(0, Math.min(1, done / Math.max(1, total)));
  const filled = Math.round(frac * width);
  return "[" + "=".repeat(filled) + "-".repeat(width - filled) + "] " + Math.round(frac * 100) + "%";
}
export function renderTowerList(sim) {
  if (!sim.towers.length) return "(no towers)";
  return sim.towers.map((t) =>
    t.glyph + " " + t.name + " @(" + t.x + "," + t.y + ") lv" + t.level +
    " [" + t.branchLevels.join("/") + "] " + t.targeting +
    " dps " + t.stats.dps.toFixed(1) + " kills " + t.kills +
    " invested " + t.invested,
  ).join("\n");
}
export function renderEnemyList(sim, limit = 12) {
  const alive = sim.enemies.filter((e) => e.alive).sort((a, b) => b.progress - a.progress);
  if (!alive.length) return "(no enemies)";
  return alive.slice(0, limit).map((e) =>
    e.glyph + " " + e.name + " " + hpBar(e) + " prog " + Math.round(e.progress * 100) + "%" +
    (e.shield > 0 ? " shield " + Math.ceil(e.shield) : ""),
  ).join("\n");
}
export function renderStats(sim) {
  const s = sim.stats;
  const lines = [
    "kills " + s.kills + " leaks " + s.leaks + " shots " + s.shots,
    "damage " + formatNumber(s.damageDealt) + " gold earned " + formatNumber(sim.economy.totalEarned),
    "interest " + sim.economy.totalInterest + " bounty " + sim.economy.totalBounty,
    "waves cleared " + s.wavesCleared + " best wave " + s.bestWave,
  ];
  return lines.join("\n");
}
export function legend() {
  return [
    "> spawn  X exit  # rock  ^ high ground  · path",
    "A arrow C cannon F frost L lightning S sniper P poison M mortar T tesla",
    "g grunt r runner s swarm K tank a armored h shielded v flyer Ω boss",
  ].join("\n");
}
export function renderFull(sim) {
  return [renderAscii(sim, { showPath: true }), legend(), renderTowerList(sim), renderEnemyList(sim), renderStats(sim)].join("\n");
}
