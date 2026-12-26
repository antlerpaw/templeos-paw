// Replay recording and playback. A replay is just config + seed + the
// per-frame input matrix + a checksum chain; playback resimulates and
// verifies every frame, so a replay doubles as a determinism proof.
// Keyframe snapshots (delta+LZ compressed) allow seeking.

import { createSim, stepSim, checksumState, cloneState, restoreInto, normalizeInput } from './sim.mjs';
import { ByteWriter, ByteReader, writeConfig, readConfig, serializeState, deserializeState, packInputs, unpackInputs, transposeInputs, untransposeInputs } from './serialize.mjs';
import { compressSaveState, decompressSaveState, lzCompress, lzDecompress } from './compress.mjs';
import { crc32 } from './packet.mjs';
import { mixChecksum } from './rng.mjs';

export const REPLAY_MAGIC = Object.freeze([0x50, 0x41, 0x57, 0x52]); // "PAWR"
export const REPLAY_VERSION = 1;
export const DEFAULT_KEYFRAME_INTERVAL = 120;

export class ReplayRecorder {
  constructor(config, { playerNames = [], keyframeInterval = DEFAULT_KEYFRAME_INTERVAL, createdAt = 0 } = {}) {
    this.state = createSim(config);
    this.config = this.state.config;
    this.playerNames = playerNames.slice();
    this.keyframeInterval = keyframeInterval;
    this.createdAt = createdAt;
    this.frames = []; // Array<Array<input>>
    this.checksums = []; // per frame, index frame-1
    this.chainChecksum = checksumState(this.state);
    this.keyframes = []; // {frame, packed} delta-chained serialized states
    this.lastKeyframeRaw = null;
    this.recordKeyframe();
  }

  get frame() {
    return this.state.frame;
  }
  get finished() {
    return this.state.finished;
  }

  recordKeyframe() {
    const raw = serializeState(this.state);
    const packed = compressSaveState(raw, this.lastKeyframeRaw);
    this.keyframes.push({ frame: this.state.frame, packed });
    this.lastKeyframeRaw = raw;
  }

  // Step the underlying sim with these inputs and record them.
  recordFrame(inputs) {
    const row = inputs.map(normalizeInput);
    const events = stepSim(this.state, row);
    this.frames.push(row);
    const checksum = checksumState(this.state);
    this.checksums.push(checksum);
    this.chainChecksum = mixChecksum(this.chainChecksum, checksum);
    if (this.keyframeInterval > 0 && this.state.frame % this.keyframeInterval === 0) {
      this.recordKeyframe();
    }
    return { frame: this.state.frame, events, checksum };
  }

  // Record inputs for a frame simulated elsewhere (lockstep/rollback
  // confirmed frames): the recorder resimulates to stay authoritative and
  // asserts the caller's checksum matches.
  recordConfirmedFrame(inputs, expectedChecksum) {
    const result = this.recordFrame(inputs);
    if (expectedChecksum !== undefined && result.checksum !== expectedChecksum) {
      throw new Error(`replay checksum mismatch at frame ${result.frame}`);
    }
    return result;
  }

  encode() {
    return encodeReplay({
      config: this.config,
      playerNames: this.playerNames,
      createdAt: this.createdAt,
      keyframeInterval: this.keyframeInterval,
      frames: this.frames,
      checksums: this.checksums,
      chainChecksum: this.chainChecksum,
      keyframes: this.keyframes,
      finalChecksum: this.checksums.length ? this.checksums[this.checksums.length - 1] : checksumState(this.state),
      winner: this.state.winner,
    });
  }
}

export function encodeReplay(replay) {
  const cfg = replay.config;
  const w = new ByteWriter(1024);
  w.bytes(REPLAY_MAGIC);
  w.byte(REPLAY_VERSION);
  writeConfig(w, cfg);
  w.varuint(replay.createdAt ?? 0);
  w.varuint(replay.keyframeInterval ?? DEFAULT_KEYFRAME_INTERVAL);
  w.varint(replay.winner ?? -1);
  w.uint32(replay.chainChecksum ?? 0);
  w.uint32(replay.finalChecksum ?? 0);
  const names = replay.playerNames ?? [];
  w.varuint(cfg.playerCount);
  for (let p = 0; p < cfg.playerCount; p++) w.string(names[p] ?? `player-${p}`);
  // Inputs: player-major streams, each packed 3 bits/input, then LZ.
  const streams = transposeInputs(replay.frames, cfg.playerCount);
  w.varuint(replay.frames.length);
  for (const stream of streams) {
    const packed = lzCompress(packInputs(stream));
    w.varuint(packed.length);
    w.bytes(packed);
  }
  // Checksums: delta-xor against previous, LZ compressed. Identical
  // neighbouring checksums (finished game) collapse to zero runs.
  const checksumBytes = new ByteWriter(replay.checksums.length * 4 + 4);
  let prev = 0;
  for (const c of replay.checksums) {
    checksumBytes.uint32((c ^ prev) >>> 0);
    prev = c;
  }
  const packedChecksums = lzCompress(checksumBytes.finish());
  w.varuint(packedChecksums.length);
  w.bytes(packedChecksums);
  // Keyframes.
  const keyframes = replay.keyframes ?? [];
  w.varuint(keyframes.length);
  for (const kf of keyframes) {
    w.varuint(kf.frame);
    w.varuint(kf.packed.length);
    w.bytes(kf.packed);
  }
  const body = w.finish();
  const out = new Uint8Array(body.length + 4);
  out.set(body);
  const crc = crc32(body);
  out[body.length] = crc & 0xff;
  out[body.length + 1] = (crc >>> 8) & 0xff;
  out[body.length + 2] = (crc >>> 16) & 0xff;
  out[body.length + 3] = (crc >>> 24) & 0xff;
  return out;
}

export function decodeReplay(buf) {
  const data = buf instanceof Uint8Array ? buf : Uint8Array.from(buf);
  if (data.length < 9) throw new RangeError('replay too short');
  const storedCrc = (data[data.length - 4]
    | (data[data.length - 3] << 8)
    | (data[data.length - 2] << 16)
    | (data[data.length - 1] << 24)) >>> 0;
  if (crc32(data.subarray(0, data.length - 4)) !== storedCrc) {
    throw new RangeError('replay CRC mismatch: file is corrupt');
  }
  const r = new ByteReader(data.subarray(0, data.length - 4));
  const magic = r.bytes(4);
  for (let i = 0; i < 4; i++) if (magic[i] !== REPLAY_MAGIC[i]) throw new RangeError('bad replay magic');
  const version = r.byte();
  if (version !== REPLAY_VERSION) throw new RangeError(`unsupported replay version ${version}`);
  const config = readConfig(r);
  const createdAt = r.varuint();
  const keyframeInterval = r.varuint();
  const winner = r.varint();
  const chainChecksum = r.uint32();
  const finalChecksum = r.uint32();
  const nameCount = r.varuint();
  const playerNames = [];
  for (let i = 0; i < nameCount; i++) playerNames.push(r.string());
  const frameCount = r.varuint();
  const streams = [];
  for (let p = 0; p < config.playerCount; p++) {
    const len = r.varuint();
    const packed = lzDecompress(r.bytes(len));
    const { inputs } = unpackInputs(packed);
    if (inputs.length !== frameCount) {
      throw new RangeError(`input stream ${p} has ${inputs.length} frames, expected ${frameCount}`);
    }
    streams.push(inputs);
  }
  const frames = untransposeInputs(streams);
  const checksumLen = r.varuint();
  const checksumRaw = lzDecompress(r.bytes(checksumLen), frameCount * 4);
  const cr = new ByteReader(checksumRaw);
  const checksums = [];
  let prev = 0;
  for (let i = 0; i < frameCount; i++) {
    const c = (cr.uint32() ^ prev) >>> 0;
    checksums.push(c);
    prev = c;
  }
  const keyframeCount = r.varuint();
  const keyframes = [];
  for (let i = 0; i < keyframeCount; i++) {
    const frame = r.varuint();
    const len = r.varuint();
    keyframes.push({ frame, packed: r.bytes(len) });
  }
  r.expectEnd();
  return {
    config, createdAt, keyframeInterval, winner, chainChecksum, finalChecksum,
    playerNames, frames, checksums, keyframes, frameCount,
  };
}

export class ReplayPlayer {
  constructor(replay) {
    this.replay = typeof replay === 'object' && replay.frames ? replay : decodeReplay(replay);
    this.state = createSim(this.replay.config);
    this.verifiedUpTo = 0;
    this.mismatches = [];
  }

  get frame() {
    return this.state.frame;
  }
  get frameCount() {
    return this.replay.frameCount;
  }
  get atEnd() {
    return this.state.frame >= this.replay.frameCount;
  }

  // Step one frame, verifying the recorded checksum.
  step() {
    if (this.atEnd) return null;
    const inputs = this.replay.frames[this.state.frame];
    const events = stepSim(this.state, inputs);
    const checksum = checksumState(this.state);
    const expected = this.replay.checksums[this.state.frame - 1];
    const ok = checksum === expected;
    if (!ok) this.mismatches.push({ frame: this.state.frame, expected, actual: checksum });
    else this.verifiedUpTo = this.state.frame;
    return { frame: this.state.frame, inputs: inputs.slice(), events, checksum, expected, ok };
  }

  playTo(targetFrame) {
    const target = Math.max(0, Math.min(targetFrame, this.frameCount));
    if (target < this.state.frame) this.seek(target);
    let last = null;
    while (this.state.frame < target) {
      last = this.step();
      if (!last) break;
    }
    return last;
  }

  playAll() {
    return this.playTo(this.frameCount);
  }

  // Seek via the nearest keyframe at or before the target, then resimulate
  // forward. Keyframes are delta-chained, so decoding walks the chain.
  seek(targetFrame) {
    const target = Math.max(0, Math.min(targetFrame, this.frameCount));
    let best = null;
    for (const kf of this.replay.keyframes) {
      if (kf.frame <= target && (!best || kf.frame > best.frame)) best = kf;
    }
    if (best && best.frame >= this.state.frame - 1 || (best && target < this.state.frame)) {
      let raw = null;
      for (const kf of this.replay.keyframes) {
        raw = decompressSaveState(kf.packed, raw);
        if (kf.frame === best.frame) break;
      }
      restoreInto(this.state, deserializeState(raw));
    } else if (target < this.state.frame) {
      this.state = createSim(this.replay.config);
    }
    while (this.state.frame < target) {
      const inputs = this.replay.frames[this.state.frame];
      stepSim(this.state, inputs);
    }
    return this.state;
  }

  // Full verification pass on a fresh sim; does not disturb playback state.
  verify() {
    const sim = createSim(this.replay.config);
    let chain = checksumState(sim);
    const mismatches = [];
    for (let f = 0; f < this.replay.frameCount; f++) {
      stepSim(sim, this.replay.frames[f]);
      const checksum = checksumState(sim);
      chain = mixChecksum(chain, checksum);
      if (checksum !== this.replay.checksums[f]) {
        mismatches.push({ frame: f + 1, expected: this.replay.checksums[f], actual: checksum });
        if (mismatches.length >= 16) break;
      }
    }
    return {
      ok: mismatches.length === 0 && chain === this.replay.chainChecksum,
      framesChecked: this.replay.frameCount,
      mismatches,
      chainChecksum: chain,
      expectedChainChecksum: this.replay.chainChecksum,
      finalChecksum: checksumState(sim),
      winner: sim.winner,
    };
  }

  stateAt(frame) {
    const saved = cloneState(this.state);
    this.seek(frame);
    const snapshot = cloneState(this.state);
    restoreInto(this.state, saved);
    return snapshot;
  }

  summary() {
    return {
      frameCount: this.frameCount,
      playerNames: this.replay.playerNames.slice(),
      winner: this.replay.winner,
      winnerName: this.replay.winner >= 0 ? this.replay.playerNames[this.replay.winner] : null,
      keyframes: this.replay.keyframes.map((k) => k.frame),
      seed: this.replay.config.seed,
      arena: `${this.replay.config.width}x${this.replay.config.height}`,
    };
  }
}

export function verifyReplayBytes(buf) {
  return new ReplayPlayer(decodeReplay(buf)).verify();
}
