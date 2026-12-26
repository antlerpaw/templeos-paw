// Deterministic replay: command log + per-tick hash chain + verification.
// Same seed + same commands => identical hashes, or the replay is desynced.
import { fnv1a, hashNumbers } from './rng.mjs';
export const REPLAY_VERSION = 1;
export class CommandLog {
  constructor(seed = 1, meta = {}) {
    this.seed = seed; this.meta = meta;
    this.entries = []; // {tick, commands:[...]}
    this.hashes = [];  // {tick, hash}
  }
  record(tick, commands) {
    if (commands && commands.length)
      this.entries.push({ tick, commands: commands.map(c => structuredCloneSafe(c)) });
  }
  recordHash(tick, hash) { this.hashes.push({ tick, hash }); }
  commandsAt(tick) {
    const e = this.entries.find(x => x.tick === tick);
    return e ? e.commands.map(c => structuredCloneSafe(c)) : [];
  }
  get totalCommands() { return this.entries.reduce((s, e) => s + e.commands.length, 0); }
  get lastTick() { return Math.max(0, ...this.entries.map(e => e.tick), ...this.hashes.map(h => h.tick)); }
  serialize() {
    return JSON.stringify({ version: REPLAY_VERSION, seed: this.seed, meta: this.meta,
      entries: this.entries, hashes: this.hashes });
  }
  static parse(json) {
    const o = typeof json === 'string' ? JSON.parse(json) : json;
    if (o.version !== REPLAY_VERSION) throw new Error(`unsupported replay version ${o.version}`);
    const log = new CommandLog(o.seed, o.meta);
    log.entries = o.entries || []; log.hashes = o.hashes || [];
    return log;
  }
  checksum() { return fnv1a(this.serialize()); }
}
export function structuredCloneSafe(o) { return JSON.parse(JSON.stringify(o)); }
// Canonical state hash: sorted entities, quantized floats.
export function hashGameState(game) {
  const nums = [game.tick, game.time];
  const units = [...game.units.values()].filter(u => u.alive).sort((a, b) => a.id - b.id);
  for (const u of units) nums.push(u.id, u.owner, u.x, u.y, u.hp);
  const buildings = [...game.buildings.values()].filter(b => b.alive).sort((a, b) => a.id - b.id);
  for (const b of buildings) nums.push(b.id, b.owner, b.hp, b.buildProgress);
  for (const p of game.players) {
    const eco = game.economies.get(p.id);
    if (eco) nums.push(eco.stock.gold, eco.stock.wood, eco.supplyUsed);
  }
  for (const n of game.grid.resourceNodes) nums.push(n.id, n.amount);
  return hashNumbers(nums);
}
// Play back: makeGame(seed, meta) -> game with step(commands) and hashState()
export function verifyReplay(log, makeGame, opts = {}) {
  const game = makeGame(log.seed, log.meta);
  const maxTick = opts.maxTick ?? log.lastTick;
  const expected = new Map(log.hashes.map(h => [h.tick, h.hash]));
  const mismatches = [];
  let checked = 0;
  for (let tick = 0; tick <= maxTick; tick++) {
    game.step(log.commandsAt(tick));
    if (expected.has(game.tick)) {
      checked++;
      const actual = game.hashState();
      if (actual !== expected.get(game.tick))
        mismatches.push({ tick: game.tick, expected: expected.get(game.tick), actual });
      if (mismatches.length > 5 && !opts.full) break;
    }
    if (game.winner !== null && game.winner !== undefined && opts.stopOnWin) break;
  }
  return { ok: mismatches.length === 0, checked, mismatches, finalTick: game.tick, winner: game.winner ?? null, game };
}
export function recordGame(game, log, ticks, commandSource) {
  for (let i = 0; i < ticks; i++) {
    const cmds = commandSource ? commandSource(game) : [];
    log.record(game.tick, cmds);
    game.step(cmds);
    if (game.tick % 10 === 0) log.recordHash(game.tick, game.hashState());
    if (game.winner !== null && game.winner !== undefined) break;
  }
  log.recordHash(game.tick, game.hashState());
  return log;
}
// Desync bisector: first tick where two logs' hashes diverge.
export function firstDivergence(logA, logB) {
  const b = new Map(logB.hashes.map(h => [h.tick, h.hash]));
  for (const h of logA.hashes) if (b.has(h.tick) && b.get(h.tick) !== h.hash) return h.tick;
  return null;
}
export function replayStats(log) {
  const byKind = {}, byPlayer = {};
  for (const e of log.entries) for (const c of e.commands) {
    byKind[c.kind] = (byKind[c.kind] || 0) + 1;
    byPlayer[c.player] = (byPlayer[c.player] || 0) + 1;
  }
  return { seed: log.seed, ticks: log.lastTick, commands: log.totalCommands,
    hashes: log.hashes.length, byKind, byPlayer, checksum: log.checksum(),
    bytes: log.serialize().length };
}
export function compressCommands(commands) {
  // merge same-kind move orders with same destination
  const out = [], seen = new Map();
  for (const c of commands) {
    if ((c.kind === 'move' || c.kind === 'attackMove') && c.unitIds) {
      const key = `${c.player}:${c.kind}:${Math.round(c.x)}:${Math.round(c.y)}`;
      if (seen.has(key)) { seen.get(key).unitIds.push(...c.unitIds); continue; }
      const copy = { ...c, unitIds: [...c.unitIds] };
      seen.set(key, copy); out.push(copy);
    } else out.push(c);
  }
  return out;
}
