// Classic lockstep: nobody advances a frame until every player's input
// for it has arrived. Local inputs are scheduled `inputDelay` frames ahead
// to hide latency; checksums are exchanged to catch desyncs early.

import { createSim, stepSim, checksumState, normalizeInput, INPUT_NONE } from './sim.mjs';

export class LockstepSession {
  constructor(config, { localPlayerId = 0, inputDelay = 3, redundancy = 8 } = {}) {
    if (!Number.isInteger(inputDelay) || inputDelay < 0 || inputDelay > 30) {
      throw new RangeError('inputDelay must be in [0,30]');
    }
    this.state = createSim(config);
    this.config = this.state.config;
    this.localPlayerId = localPlayerId;
    this.inputDelay = inputDelay;
    this.redundancy = redundancy;
    // inputs: Map<frame, Array<input|null>>; null = not yet received.
    this.inputs = new Map();
    this.checksums = new Map(); // frame -> local checksum
    this.remoteChecksums = new Map(); // frame -> Map<playerId, checksum>
    this.desyncs = [];
    this.stallFrames = 0;
    this.localInputHistory = []; // index = frame, for redundancy packets
    // Frames before the delay window are pre-filled with INPUT_NONE for
    // everyone, so the match can start moving immediately.
    for (let f = 1; f <= inputDelay; f++) {
      this.inputs.set(f, new Array(this.config.playerCount).fill(INPUT_NONE));
      this.localInputHistory[f] = INPUT_NONE;
    }
    this.nextLocalFrame = inputDelay + 1;
  }

  get frame() {
    return this.state.frame;
  }
  get finished() {
    return this.state.finished;
  }

  ensureFrame(frame) {
    if (!this.inputs.has(frame)) {
      this.inputs.set(frame, new Array(this.config.playerCount).fill(null));
    }
    return this.inputs.get(frame);
  }

  // Queue the local player's input; it takes effect inputDelay frames from
  // the last scheduled local frame. Returns the frame it was scheduled for.
  submitLocalInput(input) {
    const frame = this.nextLocalFrame++;
    const row = this.ensureFrame(frame);
    row[this.localPlayerId] = normalizeInput(input);
    this.localInputHistory[frame] = row[this.localPlayerId];
    return frame;
  }

  // The payload to send peers: newest local input first, then redundancy.
  localInputPacket() {
    const newest = this.nextLocalFrame - 1;
    const inputs = [];
    for (let f = newest; f >= 1 && inputs.length < this.redundancy; f--) {
      inputs.push(this.localInputHistory[f] ?? INPUT_NONE);
    }
    return { frame: newest, inputs };
  }

  // Record a remote input. Returns false for duplicates / stale frames,
  // throws if a peer contradicts an input already accepted for that frame
  // (that is either a bug or cheating; either way the match is desynced).
  receiveRemoteInput(playerId, frame, input) {
    if (playerId === this.localPlayerId) return false;
    if (frame <= this.state.frame) return false;
    const value = normalizeInput(input);
    const row = this.ensureFrame(frame);
    if (row[playerId] !== null) {
      if (row[playerId] !== value) {
        throw new Error(`conflicting input for player ${playerId} frame ${frame}: ${row[playerId]} vs ${value}`);
      }
      return false;
    }
    row[playerId] = value;
    return true;
  }

  receiveRemoteInputs(playerId, entries) {
    let accepted = 0;
    for (const { frame, input } of entries) {
      if (frame >= 1 && this.receiveRemoteInput(playerId, frame, input)) accepted++;
    }
    return accepted;
  }

  missingPlayers(frame = this.state.frame + 1) {
    const row = this.inputs.get(frame);
    if (!row) return [...Array(this.config.playerCount).keys()];
    const missing = [];
    row.forEach((v, p) => { if (v === null) missing.push(p); });
    return missing;
  }

  canAdvance() {
    return !this.state.finished && this.missingPlayers().length === 0;
  }

  // How many consecutive frames are fully supplied right now.
  readyFrames() {
    let count = 0;
    let frame = this.state.frame + 1;
    while (this.missingPlayers(frame).length === 0 && !this.state.finished) {
      count++;
      frame++;
      if (count > 100000) break;
    }
    return count;
  }

  advance() {
    if (!this.canAdvance()) {
      this.stallFrames++;
      return null;
    }
    const frame = this.state.frame + 1;
    const row = this.inputs.get(frame).slice();
    const events = stepSim(this.state, row);
    const checksum = checksumState(this.state);
    this.checksums.set(frame, checksum);
    this.checkRemoteChecksums(frame);
    // Inputs for simulated frames are only kept in a short window for
    // debugging; the replay recorder keeps the full history separately.
    if (frame > 128) this.inputs.delete(frame - 128);
    return { frame, inputs: row, events, checksum };
  }

  advanceAll() {
    const results = [];
    let result = this.advance();
    while (result) {
      results.push(result);
      result = this.advance();
    }
    return results;
  }

  receiveRemoteChecksum(playerId, frame, checksum) {
    if (!this.remoteChecksums.has(frame)) this.remoteChecksums.set(frame, new Map());
    this.remoteChecksums.get(frame).set(playerId, checksum >>> 0);
    this.checkRemoteChecksums(frame);
  }

  checkRemoteChecksums(frame) {
    const local = this.checksums.get(frame);
    const remote = this.remoteChecksums.get(frame);
    if (local === undefined || !remote) return;
    for (const [playerId, checksum] of remote) {
      if (checksum !== local && !this.desyncs.some((d) => d.frame === frame && d.playerId === playerId)) {
        this.desyncs.push({ frame, playerId, local, remote: checksum });
      }
    }
  }

  get desynced() {
    return this.desyncs.length > 0;
  }

  checksumAt(frame) {
    return this.checksums.get(frame);
  }

  // Suggested input delay for a measured round-trip time at a tick rate:
  // half the RTT (one-way) plus a jitter margin, clamped to sane bounds.
  static suggestInputDelay(rttMs, tickRate = 20, jitterMs = 10) {
    const frameMs = 1000 / tickRate;
    const needed = Math.ceil((rttMs / 2 + jitterMs) / frameMs);
    return Math.max(1, Math.min(12, needed));
  }
}
