// Win conditions beyond annihilation: score, king-of-the-hill, survival.
export const OBJECTIVES = ['annihilation', 'destroyBase', 'score', 'kingOfHill', 'survival'];
export function scorePlayer(game, playerId) {
  const eco = game.economies.get(playerId);
  const stats = game.stats.get(playerId);
  return Math.round(
    game.unitsOf(playerId).length * 25 +
    game.buildingsOf(playerId).length * 120 +
    (eco.gathered.gold + eco.gathered.wood) / 10 +
    stats.kills * 30 - stats.lost * 10 +
    eco.upgrades.size * 80);
}
export function checkObjective(game, objective = 'annihilation', opts = {}) {
  const players = game.players.map(p => p.id);
  if (objective === 'score' && game.time >= (opts.timeLimit ?? 900)) {
    const scores = players.map(id => ({ id, score: scorePlayer(game, id) }));
    scores.sort((a, b) => b.score - a.score);
    return { winner: scores[0].score === scores[1]?.score ? null : scores[0].id, scores, reason: 'score' };
  }
  if (objective === 'destroyBase') {
    const withHall = players.filter(id => game.buildingsOf(id).some(b => b.type === 'townHall' && b.complete));
    if (players.length > 1 && withHall.length === 1)
      return { winner: withHall[0], reason: 'enemy town hall destroyed' };
    if (withHall.length === 0) return { winner: null, reason: 'mutual destruction' };
    return { winner: undefined, reason: 'ongoing' };
  }
  if (objective === 'kingOfHill') {
    const hill = opts.hill || { x: game.grid.w / 2, y: game.grid.h / 2, r: 6 };
    const holders = players.filter(id =>
      game.unitsOf(id).some(u => Math.hypot(u.x - hill.x, u.y - hill.y) <= hill.r));
    return { winner: undefined, holders, contested: holders.length > 1, reason: 'ongoing' };
  }
  if (objective === 'survival') {
    const defender = opts.defender ?? 0;
    if (!game.buildingsOf(defender).some(b => b.type === 'townHall'))
      return { winner: players.find(id => id !== defender) ?? null, reason: 'base fell' };
    if (game.time >= (opts.surviveSeconds ?? 600))
      return { winner: defender, reason: 'survived' };
    return { winner: undefined, reason: 'ongoing', remaining: (opts.surviveSeconds ?? 600) - game.time };
  }
  // annihilation (default, mirrors Game._checkWin)
  const alive = players.filter(id => game.buildingsOf(id).length > 0 || game.unitsOf(id).length > 0);
  if (players.length > 1 && alive.length === 1) return { winner: alive[0], reason: 'annihilation' };
  if (alive.length === 0) return { winner: null, reason: 'mutual annihilation' };
  return { winner: undefined, reason: 'ongoing' };
}
export class KingOfHillTracker {
  constructor(hill, pointsToWin = 100) {
    this.hill = hill; this.pointsToWin = pointsToWin;
    this.points = new Map();
  }
  tick(game, dt) {
    const result = checkObjective(game, 'kingOfHill', { hill: this.hill });
    if (result.holders.length === 1) {
      const id = result.holders[0];
      this.points.set(id, (this.points.get(id) || 0) + dt);
      if (this.points.get(id) >= this.pointsToWin) return { winner: id, reason: 'king of the hill' };
    }
    return { winner: undefined, holders: result.holders, points: Object.fromEntries(this.points) };
  }
}
export function survivalWave(waveNumber, rng) {
  const comp = { infantry: 4 + waveNumber * 2 };
  if (waveNumber >= 2) comp.archer = waveNumber;
  if (waveNumber >= 3) comp.cavalry = Math.floor(waveNumber / 2);
  if (waveNumber >= 5) comp.siege = Math.floor(waveNumber / 3);
  if (waveNumber >= 4) comp.mage = Math.floor(waveNumber / 2);
  return { wave: waveNumber, composition: comp,
    total: Object.values(comp).reduce((a, b) => a + b, 0),
    delaySeconds: 45 + (rng ? rng.int(0, 15) : 0) };
}
