// Scenarios + headless AI-vs-AI match runner (e2e harness).
import { Game, createSkirmish } from './game.mjs';
import { Commander, pickBuildOrder } from './commander.mjs';
import { CommandLog, recordGame } from './replay.mjs';
import { Rng } from './rng.mjs';
import { armyPower } from './combat.mjs';
export const SCENARIOS = {
  skirmish: { mapStyle: 'plain', description: 'standard 1v1' },
  riverCrossing: { mapStyle: 'river', description: 'bridges are chokepoints' },
  chokePoint: { mapStyle: 'choke', description: 'mountain pass defense' },
  forestAmbush: { mapStyle: 'forest', description: 'low visibility, archer friendly' },
};
export function runMatch(opts = {}) {
  const seed = opts.seed ?? 42;
  const maxTicks = opts.maxTicks ?? 6000; // 10 min at 10Hz
  const game = createSkirmish(seed, { mapStyle: opts.mapStyle || 'plain' });
  const rng = new Rng(seed ^ 0xabcdef);
  const commanders = [
    new Commander(0, opts.difficultyA || 'normal', { rng: rng.fork('a'), buildOrder: opts.buildOrderA || pickBuildOrder(opts.difficultyA || 'normal', rng) }),
    new Commander(1, opts.difficultyB || 'normal', { rng: rng.fork('b'), buildOrder: opts.buildOrderB || pickBuildOrder(opts.difficultyB || 'normal', rng) }),
  ];
  const log = opts.record ? new CommandLog(seed, { mapStyle: opts.mapStyle || 'plain' }) : null;
  const timeline = [];
  for (let i = 0; i < maxTicks; i++) {
    const cmds = [];
    for (const c of commanders) cmds.push(...c.think(game.viewFor(c.playerId), 0.1));
    if (log) log.record(game.tick, cmds);
    game.step(cmds);
    if (log && game.tick % 10 === 0) log.recordHash(game.tick, game.hashState());
    if (game.tick % 600 === 0) timeline.push({
      minute: game.tick / 600,
      units: [game.unitsOf(0).length, game.unitsOf(1).length],
      gold: [Math.round(game.economies.get(0).stock.gold), Math.round(game.economies.get(1).stock.gold)],
      armyPower: [Math.round(armyPower(game.unitsOf(0))), Math.round(armyPower(game.unitsOf(1)))],
    });
    if (game.winner !== null) break;
  }
  if (log) log.recordHash(game.tick, game.hashState());
  const score = p => game.unitsOf(p).length * 10 + game.buildingsOf(p).length * 50 +
    game.economies.get(p).gathered.gold / 20 + game.stats.get(p).kills * 15;
  return {
    seed, ticks: game.tick, minutes: +(game.time / 60).toFixed(2),
    winner: game.winner, decidedByScore: game.winner === null,
    scoreWinner: score(0) === score(1) ? null : (score(0) > score(1) ? 0 : 1),
    snapshot: game.snapshot(), timeline,
    commanders: commanders.map(c => c.summary()),
    log, game,
  };
}
export function runTournament(opts = {}) {
  const matches = opts.matches ?? 4;
  const results = [];
  let wins = [0, 0], draws = 0;
  for (let i = 0; i < matches; i++) {
    const r = runMatch({ ...opts, seed: (opts.seed ?? 1) + i * 101, maxTicks: opts.maxTicks ?? 3600 });
    const w = r.winner ?? r.scoreWinner;
    if (w === null) draws++; else wins[w]++;
    results.push({ seed: r.seed, winner: w, minutes: r.minutes, ticks: r.ticks });
  }
  return { matches, wins, draws, results };
}
// Scripted micro scenario: N vs M in an arena, no economy. For balance tests.
export function arenaBattle(opts = {}) {
  const game = new Game({ seed: opts.seed ?? 7, setup: false, w: 40, h: 40 });
  game.grid.fillRect(0, 0, 39, 39, 0);
  game.grid.resourceNodes = [];
  const spawn = (comp, owner, cx, cy) => {
    const units = [];
    let i = 0;
    for (const [type, count] of Object.entries(comp))
      for (let k = 0; k < count; k++, i++)
        units.push(game.addUnit(type, owner, cx + (i % 6) - 2.5, cy + Math.floor(i / 6) * 1.2));
    return units;
  };
  const a = spawn(opts.a || { infantry: 10 }, 0, 10, 20);
  const b = spawn(opts.b || { infantry: 10 }, 1, 30, 20);
  game.step([
    { player: 0, kind: 'attackMove', unitIds: a.map(u => u.id), x: 28, y: 20, formation: opts.formationA || 'box' },
    { player: 1, kind: 'attackMove', unitIds: b.map(u => u.id), x: 12, y: 20, formation: opts.formationB || 'box' },
  ]);
  let ticks = 1;
  while (ticks < (opts.maxTicks ?? 3000) && game.unitsOf(0).length && game.unitsOf(1).length) {
    let cmds = [];
    if (ticks % 50 === 0) { // re-issue attack-move at enemy centroid, like a player
      const centroid = us => ({ x: us.reduce((s, u) => s + u.x, 0) / us.length, y: us.reduce((s, u) => s + u.y, 0) / us.length });
      const ca = centroid(game.unitsOf(0)), cb = centroid(game.unitsOf(1));
      cmds = [
        { player: 0, kind: 'attackMove', unitIds: game.unitsOf(0).map(u => u.id), x: cb.x, y: cb.y },
        { player: 1, kind: 'attackMove', unitIds: game.unitsOf(1).map(u => u.id), x: ca.x, y: ca.y },
      ];
    }
    game.step(cmds); ticks++;
  }
  return {
    winner: game.unitsOf(0).length && !game.unitsOf(1).length ? 0
      : game.unitsOf(1).length && !game.unitsOf(0).length ? 1 : null,
    survivors: [game.unitsOf(0).length, game.unitsOf(1).length],
    ticks, seconds: +(ticks / 10).toFixed(1), game,
  };
}
export { recordGame };
