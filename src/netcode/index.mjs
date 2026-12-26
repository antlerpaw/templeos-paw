// TempleOS-paw netcode: deterministic multiplayer snake with lockstep,
// rollback, replays, compressed save-states, packet protocol and ELO.

export * from './rng.mjs';
export * from './sim.mjs';
export * from './serialize.mjs';
export * from './compress.mjs';
export * from './packet.mjs';
export * from './lockstep.mjs';
export * from './rollback.mjs';
export * from './replay.mjs';
export * from './elo.mjs';

import { createSim, stepSim, checksumState, botInput } from './sim.mjs';
import { serializeState, deserializeState } from './serialize.mjs';
import { compressSaveState, decompressSaveState } from './compress.mjs';

// Snapshot helpers tying sim + serialization + compression together, the
// exact path a host uses for resync and a client uses to accept it.
export function makeSnapshotPacket(state, baseRaw = null) {
  const raw = serializeState(state);
  return { frame: state.frame, checksum: checksumState(state), raw, packed: compressSaveState(raw, baseRaw) };
}

export function applySnapshotPacket(packed, baseRaw = null) {
  const raw = decompressSaveState(packed, baseRaw);
  const state = deserializeState(raw);
  return { state, raw, frame: state.frame, checksum: checksumState(state) };
}

// Run a bot-vs-bot match headlessly; used by demos and smoke tests.
export function simulateBotMatch(config, maxFrames = 5000) {
  const state = createSim(config);
  const checksums = [];
  while (!state.finished && state.frame < maxFrames) {
    const inputs = state.snakes.map((s) => botInput(state, s.id));
    stepSim(state, inputs);
    checksums.push(checksumState(state));
  }
  return { state, checksums, winner: state.winner, frames: state.frame };
}
