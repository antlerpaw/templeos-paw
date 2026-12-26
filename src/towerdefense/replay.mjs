import { TowerDefenseSim } from "./simulation.mjs";
import { checksumHex, deepClone, stableStringify } from "./rng.mjs";
export function replayChecksum(replay) {
  return checksumHex([stableStringify(replay.actions), replay.finalTick, replay.seed]);
}
export function verifyReplay(replay) {
  return TowerDefenseSim.verifyReplay(replay);
}
export function replayToSim(replay) {
  return TowerDefenseSim.replay(replay);
}
export function serializeReplay(replay) {
  return JSON.stringify(replay);
}
export function parseReplay(text) {
  const data = JSON.parse(text);
  if (data.version !== 1 || !Array.isArray(data.actions)) throw new Error("bad replay format");
  return data;
}
export function summarizeReplay(replay) {
  const counts = {};
  for (const action of replay.actions) counts[action.kind] = (counts[action.kind] || 0) + 1;
  return {
    seed: replay.seed, finalTick: replay.finalTick, checksum: replay.checksum,
    actionCounts: counts, totalActions: replay.actions.length, summary: replay.summary,
  };
}
export function truncateReplay(replay, atTick) {
  const copy = deepClone(replay);
  copy.actions = copy.actions.filter((a) => a.tick <= atTick);
  copy.finalTick = atTick;
  const sim = TowerDefenseSim.replay(copy);
  copy.checksum = sim.checksum();
  copy.summary = { wave: sim.wave, gold: sim.gold, lives: sim.lives, kills: sim.stats.kills, wavesCleared: sim.stats.wavesCleared };
  return copy;
}
export function diffChecksums(a, b) {
  return { equal: a === b, a, b };
}
export function checkpointChecksums(replay, everyTicks = 200) {
  const sim = new TowerDefenseSim(replay.seed, replay.cfg);
  const byTick = new Map();
  for (const action of replay.actions) {
    if (!byTick.has(action.tick)) byTick.set(action.tick, []);
    byTick.get(action.tick).push(action);
  }
  const checkpoints = [];
  for (let t = 0; t <= replay.finalTick; t++) {
    for (const action of byTick.get(t) || []) sim.applyAction(action);
    if (t % everyTicks === 0 || t === replay.finalTick) {
      checkpoints.push({ tick: t, checksum: sim.checksum(), gold: sim.gold, lives: sim.lives, wave: sim.wave });
    }
    if (t < replay.finalTick) sim.tick();
  }
  return checkpoints;
}
