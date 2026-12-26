// Rollback netcode (GGPO-style): simulate immediately, predict remote
// inputs by repeating the last known one, and when the real input arrives
// late, restore the snapshot from before that frame and resimulate.
// After every input is confirmed the state is bit-identical to lockstep.

import {
  createSim, stepSim, checksumState, cloneState, restoreInto,
  normalizeInput, INPUT_NONE,
} from './sim.mjs';

export class RollbackTooFarError extends Error {
  constructor(frame, currentFrame, maxRollback) {
    super(`input for frame ${frame} arrived at frame ${currentFrame}, beyond max rollback ${maxRollback}; resync needed`);
    this.name = 'RollbackTooFarError';
    this.frame = frame;
    this.currentFrame = currentFrame;
  }
}

export class RollbackSession {
  constructor(config, {
    localPlayerId = 0,
    inputDelay = 2,
    maxRollback = 240,
    snapshotKeep = 0,
  } = {}) {
    if (!Number.isInteger(inputDelay) || inputDelay < 0 || inputDelay > 30) {
      throw new RangeError('inputDelay must be in [0,30]');
    }
    if (!Number.isInteger(maxRollback) || maxRollback < 1) {
      throw new RangeError('maxRollback must be a positive integer');
    }
    this.state = createSim(config);
    this.config = this.state.config;
    this.localPlayerId = localPlayerId;
    this.inputDelay = inputDelay;
    this.maxRollback = maxRollback;
    this.snapshotKeep = snapshotKeep > 0 ? snapshotKeep : maxRollback + inputDelay + 32;

    this.knownInputs = new Map(); // frame -> Array<input|null> (confirmed)
    this.usedInputs = new Map(); // frame -> Array<input> (current timeline)
    this.predicted = new Map(); // frame -> Array<bool> per player
    this.snapshots = new Map(); // frame -> cloned state AFTER that frame
    this.checksums = new Map(); // frame -> checksum of current timeline
    this.snapshots.set(0, cloneState(this.state));
    this.checksums.set(0, checksumState(this.state));

    this.confirmedFrame = 0;
    this.nextLocalFrame = inputDelay + 1;
    this.localInputHistory = [];
    this.stats = {
      rollbacks: 0,
      resimulatedFrames: 0,
      maxRollbackDepth: 0,
      predictions: 0,
      correctPredictions: 0,
      wrongPredictions: 0,
      confirmedInputs: 0,
    };
    for (let f = 1; f <= inputDelay; f++) {
      this.recordKnown(this.localPlayerId, f, INPUT_NONE);
      this.localInputHistory[f] = INPUT_NONE;
    }
  }

  get frame() {
    return this.state.frame;
  }
  get finished() {
    return this.state.finished;
  }

  ensureKnownRow(frame) {
    if (!this.knownInputs.has(frame)) {
      this.knownInputs.set(frame, new Array(this.config.playerCount).fill(null));
    }
    return this.knownInputs.get(frame);
  }

  recordKnown(playerId, frame, input) {
    const row = this.ensureKnownRow(frame);
    if (row[playerId] !== null) {
      if (row[playerId] !== input) {
        throw new Error(`conflicting confirmed input player ${playerId} frame ${frame}`);
      }
      return false;
    }
    row[playerId] = input;
    this.stats.confirmedInputs++;
    this.updateConfirmedFrame();
    return true;
  }

  updateConfirmedFrame() {
    for (;;) {
      const row = this.knownInputs.get(this.confirmedFrame + 1);
      if (!row || row.some((v) => v === null)) break;
      this.confirmedFrame++;
    }
  }

  knownInput(playerId, frame) {
    const row = this.knownInputs.get(frame);
    return row ? row[playerId] : null;
  }

  // Prediction: repeat the most recent confirmed input before `frame`.
  predictInput(playerId, frame) {
    for (let f = frame - 1; f >= 1; f--) {
      const known = this.knownInput(playerId, f);
      if (known !== null) return known;
    }
    return INPUT_NONE;
  }

  buildRow(frame) {
    const row = [];
    const predictedFlags = [];
    for (let p = 0; p < this.config.playerCount; p++) {
      const known = this.knownInput(p, frame);
      if (known !== null) {
        row.push(known);
        predictedFlags.push(false);
      } else {
        row.push(this.predictInput(p, frame));
        predictedFlags.push(true);
      }
    }
    return { row, predictedFlags };
  }

  submitLocalInput(input) {
    const frame = this.nextLocalFrame++;
    const value = normalizeInput(input);
    this.localInputHistory[frame] = value;
    // Local inputs are scheduled in the future, so this never rolls back;
    // route through receiveInput anyway to keep one code path.
    this.receiveInput(this.localPlayerId, frame, value);
    return frame;
  }

  localInputPacket(redundancy = 8) {
    const newest = this.nextLocalFrame - 1;
    const inputs = [];
    for (let f = newest; f >= 1 && inputs.length < redundancy; f--) {
      inputs.push(this.localInputHistory[f] ?? INPUT_NONE);
    }
    return { frame: newest, inputs };
  }

  receiveRemoteInput(playerId, frame, input) {
    if (playerId === this.localPlayerId) return { accepted: false, rolledBack: false };
    return this.receiveInput(playerId, frame, input);
  }

  receiveRemoteInputs(playerId, entries) {
    let rollbacks = 0;
    let accepted = 0;
    // Oldest first so a batch triggers at most one deep rollback, then the
    // rest land on the already-corrected timeline.
    const sorted = entries.slice().sort((a, b) => a.frame - b.frame);
    for (const { frame, input } of sorted) {
      if (frame < 1) continue;
      const result = this.receiveRemoteInput(playerId, frame, input);
      if (result.accepted) accepted++;
      if (result.rolledBack) rollbacks++;
    }
    return { accepted, rollbacks };
  }

  receiveInput(playerId, frame, rawInput) {
    const input = normalizeInput(rawInput);
    const already = this.knownInput(playerId, frame);
    if (already !== null) {
      if (already !== input) {
        throw new Error(`conflicting input player ${playerId} frame ${frame}: ${already} vs ${input}`);
      }
      return { accepted: false, rolledBack: false };
    }
    if (frame <= this.frame && this.frame - frame + 1 > this.maxRollback) {
      throw new RollbackTooFarError(frame, this.frame, this.maxRollback);
    }
    const wasPredicted = frame <= this.frame
      && this.predicted.get(frame)?.[playerId] === true;
    const usedBefore = frame <= this.frame ? this.usedInputs.get(frame)?.[playerId] : undefined;
    this.recordKnown(playerId, frame, input);

    if (frame > this.frame) return { accepted: true, rolledBack: false };
    if (usedBefore === input) {
      // Prediction was right (or it was already known): timeline stands.
      if (wasPredicted) this.stats.correctPredictions++;
      const flags = this.predicted.get(frame);
      if (flags) flags[playerId] = false;
      return { accepted: true, rolledBack: false };
    }
    if (wasPredicted) this.stats.wrongPredictions++;
    this.rollbackTo(frame);
    return { accepted: true, rolledBack: true };
  }

  rollbackTo(frame) {
    const targetFrame = this.frame;
    const snapshot = this.snapshots.get(frame - 1);
    if (!snapshot) throw new RollbackTooFarError(frame, targetFrame, this.maxRollback);
    restoreInto(this.state, snapshot);
    this.stats.rollbacks++;
    const depth = targetFrame - frame + 1;
    this.stats.resimulatedFrames += depth;
    if (depth > this.stats.maxRollbackDepth) this.stats.maxRollbackDepth = depth;
    for (let f = frame; f <= targetFrame; f++) this.simulateFrame(f);
  }

  simulateFrame(frame) {
    const { row, predictedFlags } = this.buildRow(frame);
    const events = stepSim(this.state, row);
    this.usedInputs.set(frame, row);
    this.predicted.set(frame, predictedFlags);
    this.snapshots.set(frame, cloneState(this.state));
    this.checksums.set(frame, checksumState(this.state));
    return { frame, inputs: row.slice(), predicted: predictedFlags.slice(), events, checksum: this.checksums.get(frame) };
  }

  advance() {
    if (this.state.finished) return null;
    const frame = this.frame + 1;
    const result = this.simulateFrame(frame);
    this.stats.predictions += result.predicted.filter(Boolean).length;
    this.prune();
    return result;
  }

  advanceWithLocalInput(input) {
    this.submitLocalInput(input);
    return this.advance();
  }

  prune() {
    const floor = this.frame - this.snapshotKeep;
    if (floor <= 0) return;
    for (const f of this.snapshots.keys()) if (f < floor) this.snapshots.delete(f);
    for (const f of this.usedInputs.keys()) if (f < floor) this.usedInputs.delete(f);
    for (const f of this.predicted.keys()) if (f < floor) this.predicted.delete(f);
    for (const f of this.checksums.keys()) if (f < floor) this.checksums.delete(f);
    // knownInputs are kept: predictInput scans backwards and confirmed
    // history is the replay source. They are one small row per frame.
  }

  checksumAt(frame) {
    return this.checksums.get(frame);
  }

  currentChecksum() {
    return checksumState(this.state);
  }

  // State as of the last fully-confirmed frame: safe to compare with peers.
  confirmedState() {
    const snapshot = this.snapshots.get(this.confirmedFrame);
    return snapshot ? cloneState(snapshot) : null;
  }

  confirmedChecksum() {
    return this.checksums.get(this.confirmedFrame);
  }

  isFrameConfirmed(frame) {
    return frame <= this.confirmedFrame;
  }

  predictedFrameCount() {
    return Math.max(0, this.frame - this.confirmedFrame);
  }

  predictionAccuracy() {
    const total = this.stats.correctPredictions + this.stats.wrongPredictions;
    return total === 0 ? 1 : this.stats.correctPredictions / total;
  }

  // Hard resync from a host snapshot (serialized state object). Used when a
  // rollback would be too deep or a desync was detected.
  resyncFromState(snapshotState) {
    restoreInto(this.state, snapshotState);
    const frame = this.state.frame;
    for (const f of [...this.snapshots.keys()]) if (f > frame) this.snapshots.delete(f);
    for (const f of [...this.usedInputs.keys()]) if (f > frame) this.usedInputs.delete(f);
    for (const f of [...this.predicted.keys()]) if (f > frame) this.predicted.delete(f);
    for (const f of [...this.checksums.keys()]) if (f > frame) this.checksums.delete(f);
    this.snapshots.set(frame, cloneState(this.state));
    this.checksums.set(frame, checksumState(this.state));
    if (this.confirmedFrame > frame) this.confirmedFrame = frame;
    if (this.nextLocalFrame <= frame + this.inputDelay) {
      this.nextLocalFrame = frame + this.inputDelay + 1;
    }
  }
}
