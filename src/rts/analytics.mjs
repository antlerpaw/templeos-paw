// Match analytics: economy curves, trade efficiency, APM, Elo, heatmaps.
import { UNIT_TYPES } from './units.mjs';
import { BUILDING_TYPES } from './economy.mjs';
export function extractBuildOrder(log, player) {
  const order = [];
  for (const entry of log.entries) for (const c of entry.commands) {
    if (c.player !== player) continue;
    if (c.kind === 'build') order.push({ tick: entry.tick, time: entry.tick / 10, action: `build ${c.building}` });
    if (c.kind === 'train') order.push({ tick: entry.tick, time: entry.tick / 10, action: `train ${c.unit}` });
  }
  return order;
}
export function apmStats(log, player, durationTicks) {
  const times = [];
  for (const entry of log.entries) for (const c of entry.commands)
    if (c.player === player) times.push(entry.tick);
  const minutes = Math.max(0.1, durationTicks / 600);
  // rolling 1-minute peak
  let peak = 0, left = 0;
  for (let i = 0; i < times.length; i++) {
    while (times[i] - times[left] > 600) left++;
    peak = Math.max(peak, i - left + 1);
  }
  const gaps = [];
  for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
  return {
    actions: times.length,
    apm: +(times.length / minutes).toFixed(1),
    peakApm: peak,
    medianGapTicks: gaps.length ? gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : null,
  };
}
export function economyReport(economy, minutes) {
  const gathered = economy.gathered.gold + economy.gathered.wood;
  const spent = economy.spent.gold + economy.spent.wood;
  return {
    gathered, spent,
    unspent: economy.stock.gold + economy.stock.wood,
    spendEfficiency: gathered + 800 > 0 ? +(spent / (gathered + 800)).toFixed(3) : 0,
    incomePerMinute: minutes > 0 ? Math.round(gathered / minutes) : 0,
    floatWarning: economy.stock.gold > 800,
  };
}
export function tradeEfficiency(statsA, statsB) {
  // resources destroyed vs lost, approximated from kill/loss counts
  const value = s => s.kills * 95 + s.buildingsLost * 0;
  return {
    a: statsA.lost ? +(statsA.kills / statsA.lost).toFixed(2) : statsA.kills,
    b: statsB.lost ? +(statsB.kills / statsB.lost).toFixed(2) : statsB.kills,
    aValueDestroyed: value(statsA), bValueDestroyed: value(statsB),
  };
}
export function armyCompositionValue(comp) {
  let total = 0, supply = 0;
  for (const [type, count] of Object.entries(comp)) {
    const def = UNIT_TYPES[type];
    if (!def) continue;
    total += ((def.cost.gold || 0) + (def.cost.wood || 0)) * count;
    supply += def.supply * count;
  }
  return { value: total, supply, units: Object.values(comp).reduce((a, b) => a + b, 0) };
}
export function buildingValue(buildings) {
  return buildings.reduce((s, b) => {
    const def = BUILDING_TYPES[b.type];
    return s + ((def?.cost.gold || 0) + (def?.cost.wood || 0)) * (b.hp / b.maxHp);
  }, 0);
}
// Death heatmap from event positions.
export function heatmap(points, w, h, cell = 8) {
  const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (const p of points) {
    const cx = Math.min(cols - 1, Math.max(0, Math.floor(p.x / cell)));
    const cy = Math.min(rows - 1, Math.max(0, Math.floor(p.y / cell)));
    grid[cy][cx]++;
  }
  let hottest = { x: 0, y: 0, count: 0 };
  grid.forEach((row, y) => row.forEach((count, x) => {
    if (count > hottest.count) hottest = { x: x * cell + cell / 2, y: y * cell + cell / 2, count };
  }));
  return { grid, hottest, total: points.length };
}
export function eloUpdate(ratingA, ratingB, scoreA, k = 32) {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  const expectedB = 1 - expectedA;
  return {
    a: Math.round(ratingA + k * (scoreA - expectedA)),
    b: Math.round(ratingB + k * ((1 - scoreA) - expectedB)),
    expectedA: +expectedA.toFixed(3),
  };
}
export class Ladder {
  constructor() { this.players = new Map(); }
  _get(name) {
    if (!this.players.has(name)) this.players.set(name, { name, rating: 1200, wins: 0, losses: 0, draws: 0 });
    return this.players.get(name);
  }
  record(a, b, winner) {
    const pa = this._get(a), pb = this._get(b);
    const scoreA = winner === a ? 1 : winner === b ? 0 : 0.5;
    const { a: ra, b: rb } = eloUpdate(pa.rating, pb.rating, scoreA);
    pa.rating = ra; pb.rating = rb;
    if (scoreA === 1) { pa.wins++; pb.losses++; }
    else if (scoreA === 0) { pb.wins++; pa.losses++; }
    else { pa.draws++; pb.draws++; }
    return this.standings();
  }
  standings() {
    return [...this.players.values()].sort((x, y) => y.rating - x.rating)
      .map(p => ({ ...p, winRate: p.wins + p.losses ? +(p.wins / (p.wins + p.losses)).toFixed(3) : 0 }));
  }
}
export function analyzeMatch(result) {
  const snap = result.snapshot;
  const minutes = result.minutes || snap.time / 60;
  const players = snap.players.map(p => ({
    id: p.id, name: p.name, units: p.units, buildings: p.buildings,
    economy: economyReport({ gathered: p.economy.gathered, spent: p.economy.spent, stock: p.economy.stock }, minutes),
    stats: p.stats,
    kd: p.stats.lost ? +(p.stats.kills / p.stats.lost).toFixed(2) : p.stats.kills,
  }));
  const turningPoint = findTurningPoint(result.timeline || []);
  return {
    winner: result.winner ?? result.scoreWinner ?? null,
    minutes, players, turningPoint,
    summary: players.map(p =>
      `${p.name}: ${p.units}u/${p.buildings}b, gathered ${p.economy.gathered}, K/D ${p.kd}`).join(' | '),
  };
}
export function findTurningPoint(timeline) {
  if (!timeline || timeline.length < 2) return null;
  let best = null, bestSwing = 0;
  for (let i = 1; i < timeline.length; i++) {
    const before = timeline[i - 1].armyPower[0] - timeline[i - 1].armyPower[1];
    const after = timeline[i].armyPower[0] - timeline[i].armyPower[1];
    const swing = Math.abs(after - before);
    if (swing > bestSwing) { bestSwing = swing; best = { minute: timeline[i].minute, swing, leader: after > 0 ? 0 : 1 }; }
  }
  return best;
}
export function efficiencyGrade(report) {
  const score = report.spendEfficiency * 60 + Math.min(40, report.incomePerMinute / 25);
  return score > 85 ? 'S' : score > 70 ? 'A' : score > 55 ? 'B' : score > 40 ? 'C' : 'D';
}
