// Hand-rolled LZ77 + delta encoding for save-states and replay payloads.
// No zlib: the format must be identical in browser, node and wasm builds.
//
// Token stream (after a small header):
//   tag < 128   literal run, length = tag + 1, followed by raw bytes
//   tag >= 128  match, length = (tag - 128) + MIN_MATCH, followed by a
//               varuint distance (1..window). Length 127+MIN_MATCH is an
//               escape: a varuint extra length follows the distance.

import { ByteWriter, ByteReader } from './serialize.mjs';

export const LZ_MAGIC = Object.freeze([0x50, 0x41, 0x57, 0x5a]); // "PAWZ"
export const LZ_VERSION = 1;
export const MIN_MATCH = 3;
export const MAX_MATCH = 4096;
export const WINDOW_SIZE = 65536;
const HASH_BITS = 15;
const HASH_SIZE = 1 << HASH_BITS;
const MAX_CHAIN = 64;

function hash3(buf, i) {
  const v = (buf[i] << 16) ^ (buf[i + 1] << 8) ^ buf[i + 2];
  return (Math.imul(v, 0x9e3779b1) >>> (32 - HASH_BITS)) & (HASH_SIZE - 1);
}

function matchLength(buf, a, b, maxLen) {
  let len = 0;
  while (len < maxLen && buf[a + len] === buf[b + len]) len++;
  return len;
}

export function lzCompress(input) {
  const buf = input instanceof Uint8Array ? input : Uint8Array.from(input);
  const w = new ByteWriter(buf.length + 16);
  w.bytes(LZ_MAGIC);
  w.byte(LZ_VERSION);
  w.varuint(buf.length);
  if (buf.length === 0) return w.finish();

  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(buf.length).fill(-1);
  const insert = (pos) => {
    if (pos + MIN_MATCH > buf.length) return;
    const h = hash3(buf, pos);
    prev[pos] = head[h];
    head[h] = pos;
  };

  let literalStart = 0;
  let i = 0;
  const flushLiterals = (end) => {
    let start = literalStart;
    while (start < end) {
      const run = Math.min(end - start, 128);
      w.byte(run - 1);
      w.bytes(buf.subarray(start, start + run));
      start += run;
    }
  };

  while (i < buf.length) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + MIN_MATCH <= buf.length) {
      let candidate = head[hash3(buf, i)];
      let chain = 0;
      const maxLen = Math.min(MAX_MATCH, buf.length - i);
      while (candidate >= 0 && chain < MAX_CHAIN) {
        const dist = i - candidate;
        if (dist > WINDOW_SIZE) break;
        // Cheap reject: a longer match must agree at bestLen.
        if (bestLen === 0 || buf[candidate + bestLen] === buf[i + bestLen]) {
          const len = matchLength(buf, candidate, i, maxLen);
          if (len > bestLen) {
            bestLen = len;
            bestDist = dist;
            if (len >= maxLen) break;
          }
        }
        candidate = prev[candidate];
        chain++;
      }
    }
    if (bestLen >= MIN_MATCH) {
      flushLiterals(i);
      const coded = bestLen - MIN_MATCH;
      if (coded < 127) {
        w.byte(128 + coded);
        w.varuint(bestDist);
      } else {
        w.byte(255);
        w.varuint(bestDist);
        w.varuint(coded - 127);
      }
      // Index positions inside the match sparsely: every position for short
      // matches, strided for long ones, keeping compression near-linear.
      const stride = bestLen > 64 ? 4 : 1;
      for (let p = i; p < i + bestLen; p += stride) insert(p);
      i += bestLen;
      literalStart = i;
    } else {
      insert(i);
      i++;
    }
  }
  flushLiterals(buf.length);
  return w.finish();
}

export function lzDecompress(input, expectedLength = -1) {
  const r = new ByteReader(input);
  const magic = r.bytes(4);
  for (let i = 0; i < 4; i++) if (magic[i] !== LZ_MAGIC[i]) throw new RangeError('bad LZ magic');
  const version = r.byte();
  if (version !== LZ_VERSION) throw new RangeError(`unsupported LZ version ${version}`);
  const originalLength = r.varuint();
  if (expectedLength >= 0 && originalLength !== expectedLength) {
    throw new RangeError(`LZ length mismatch: header ${originalLength}, expected ${expectedLength}`);
  }
  if (originalLength > 64 * 1024 * 1024) throw new RangeError('LZ payload unreasonably large');
  const out = new Uint8Array(originalLength);
  let pos = 0;
  while (pos < originalLength) {
    const tag = r.byte();
    if (tag < 128) {
      const run = tag + 1;
      if (pos + run > originalLength) throw new RangeError('literal run overflows output');
      out.set(r.bytes(run), pos);
      pos += run;
    } else {
      let len = tag - 128 + MIN_MATCH;
      const dist = r.varuint();
      if (tag === 255) len += r.varuint();
      if (dist < 1 || dist > WINDOW_SIZE || dist > pos) {
        throw new RangeError(`invalid match distance ${dist} at output ${pos}`);
      }
      if (pos + len > originalLength) throw new RangeError('match overflows output');
      // Byte-by-byte on purpose: overlapping matches (dist < len) are the
      // run-length encoding case and must repeat the pattern.
      for (let k = 0; k < len; k++) {
        out[pos] = out[pos - dist];
        pos++;
      }
    }
  }
  r.expectEnd();
  return out;
}

export function isLzCompressed(buf) {
  return buf.length >= 5
    && buf[0] === LZ_MAGIC[0] && buf[1] === LZ_MAGIC[1]
    && buf[2] === LZ_MAGIC[2] && buf[3] === LZ_MAGIC[3];
}

// ---- delta encoding -------------------------------------------------------
// deltaEncode(base, current): byte-wise difference (mod 256) over the common
// length, then the tail. Long unchanged spans become zero runs, which LZ77
// crushes. This is what makes consecutive save-states tiny.

export function deltaEncode(base, current) {
  const b = base instanceof Uint8Array ? base : Uint8Array.from(base);
  const c = current instanceof Uint8Array ? current : Uint8Array.from(current);
  const w = new ByteWriter(c.length + 8);
  w.varuint(b.length);
  w.varuint(c.length);
  const common = Math.min(b.length, c.length);
  const diff = new Uint8Array(c.length);
  for (let i = 0; i < common; i++) diff[i] = (c[i] - b[i]) & 0xff;
  for (let i = common; i < c.length; i++) diff[i] = c[i];
  w.bytes(diff);
  return w.finish();
}

export function deltaDecode(base, delta) {
  const b = base instanceof Uint8Array ? base : Uint8Array.from(base);
  const r = new ByteReader(delta);
  const baseLength = r.varuint();
  const currentLength = r.varuint();
  if (baseLength !== b.length) {
    throw new RangeError(`delta base length ${baseLength} != supplied base ${b.length}`);
  }
  const diff = r.bytes(currentLength);
  r.expectEnd();
  const out = new Uint8Array(currentLength);
  const common = Math.min(b.length, currentLength);
  for (let i = 0; i < common; i++) out[i] = (b[i] + diff[i]) & 0xff;
  for (let i = common; i < currentLength; i++) out[i] = diff[i];
  return out;
}

// XOR delta: better when fields flip bits (checksums, rng words) rather
// than increment; offered so callers can pick per payload.
export function xorDeltaEncode(base, current) {
  const b = base instanceof Uint8Array ? base : Uint8Array.from(base);
  const c = current instanceof Uint8Array ? current : Uint8Array.from(current);
  const w = new ByteWriter(c.length + 8);
  w.varuint(b.length);
  w.varuint(c.length);
  const diff = new Uint8Array(c.length);
  for (let i = 0; i < c.length; i++) diff[i] = c[i] ^ (i < b.length ? b[i] : 0);
  w.bytes(diff);
  return w.finish();
}

export function xorDeltaDecode(base, delta) {
  const b = base instanceof Uint8Array ? base : Uint8Array.from(base);
  const r = new ByteReader(delta);
  const baseLength = r.varuint();
  const currentLength = r.varuint();
  if (baseLength !== b.length) throw new RangeError('xor delta base length mismatch');
  const diff = r.bytes(currentLength);
  r.expectEnd();
  const out = new Uint8Array(currentLength);
  for (let i = 0; i < currentLength; i++) out[i] = diff[i] ^ (i < b.length ? b[i] : 0);
  return out;
}

// ---- save-state level API -------------------------------------------------
// Frame: [mode byte][payload]. Mode 0 = raw, 1 = LZ, 2 = delta+LZ,
// 3 = xor-delta+LZ. The encoder tries candidates and keeps the smallest,
// so compression never expands a snapshot by more than the mode byte.

export const SAVE_MODE = Object.freeze({ RAW: 0, LZ: 1, DELTA_LZ: 2, XOR_DELTA_LZ: 3 });

export function compressSaveState(current, base = null) {
  const c = current instanceof Uint8Array ? current : Uint8Array.from(current);
  let bestMode = SAVE_MODE.RAW;
  let bestPayload = c;
  const consider = (mode, payload) => {
    if (payload.length < bestPayload.length) {
      bestMode = mode;
      bestPayload = payload;
    }
  };
  consider(SAVE_MODE.LZ, lzCompress(c));
  if (base && base.length) {
    consider(SAVE_MODE.DELTA_LZ, lzCompress(deltaEncode(base, c)));
    consider(SAVE_MODE.XOR_DELTA_LZ, lzCompress(xorDeltaEncode(base, c)));
  }
  const out = new Uint8Array(bestPayload.length + 1);
  out[0] = bestMode;
  out.set(bestPayload, 1);
  return out;
}

export function decompressSaveState(packed, base = null) {
  if (!packed.length) throw new RangeError('empty compressed save-state');
  const mode = packed[0];
  const payload = packed.subarray(1);
  switch (mode) {
    case SAVE_MODE.RAW:
      return Uint8Array.from(payload);
    case SAVE_MODE.LZ:
      return lzDecompress(payload);
    case SAVE_MODE.DELTA_LZ:
      if (!base) throw new RangeError('delta save-state needs a base');
      return deltaDecode(base, lzDecompress(payload));
    case SAVE_MODE.XOR_DELTA_LZ:
      if (!base) throw new RangeError('xor-delta save-state needs a base');
      return xorDeltaDecode(base, lzDecompress(payload));
    default:
      throw new RangeError(`unknown save-state mode ${mode}`);
  }
}

// A chain of snapshots where each entry is delta-compressed against the
// previous raw entry: the storage format for replay keyframes and for
// rollback snapshot rings that spill to disk.
export class SnapshotChain {
  constructor() {
    this.entries = [];
    this.lastRaw = null;
    this.rawBytes = 0;
    this.storedBytes = 0;
  }
  get length() {
    return this.entries.length;
  }
  push(raw) {
    const packed = compressSaveState(raw, this.lastRaw);
    this.entries.push(packed);
    this.rawBytes += raw.length;
    this.storedBytes += packed.length;
    this.lastRaw = Uint8Array.from(raw);
    return packed;
  }
  // Random access replays deltas from the start; chains are kept short
  // (keyframe intervals), so this stays cheap. Callers needing frequent
  // access should materialize with toArray().
  get(index) {
    if (index < 0 || index >= this.entries.length) throw new RangeError(`chain index ${index} out of range`);
    let raw = null;
    for (let i = 0; i <= index; i++) raw = decompressSaveState(this.entries[i], raw);
    return raw;
  }
  toArray() {
    const out = [];
    let raw = null;
    for (const entry of this.entries) {
      raw = decompressSaveState(entry, raw);
      out.push(raw);
    }
    return out;
  }
  compressionRatio() {
    return this.rawBytes === 0 ? 1 : this.storedBytes / this.rawBytes;
  }
  encode() {
    const w = new ByteWriter(this.storedBytes + 8);
    w.varuint(this.entries.length);
    for (const entry of this.entries) {
      w.varuint(entry.length);
      w.bytes(entry);
    }
    return w.finish();
  }
  static decode(buf) {
    const r = new ByteReader(buf);
    const count = r.varuint();
    const chain = new SnapshotChain();
    let raw = null;
    for (let i = 0; i < count; i++) {
      const len = r.varuint();
      const packed = r.bytes(len);
      raw = decompressSaveState(packed, raw);
      chain.entries.push(packed);
      chain.rawBytes += raw.length;
      chain.storedBytes += packed.length;
    }
    chain.lastRaw = raw;
    r.expectEnd();
    return chain;
  }
}

// RLE for input streams: runs of the same byte. Replay inputs are mostly
// "keep going straight", so this beats generic LZ on that payload.
export function rleEncode(input) {
  const buf = input instanceof Uint8Array ? input : Uint8Array.from(input);
  const w = new ByteWriter(buf.length + 8);
  w.varuint(buf.length);
  let i = 0;
  while (i < buf.length) {
    let run = 1;
    while (i + run < buf.length && buf[i + run] === buf[i] && run < 0xffffffff) run++;
    if (run >= 3) {
      w.byte(0xff);
      w.byte(buf[i]);
      w.varuint(run);
      i += run;
    } else {
      // Gather a literal span until a run of 3+ starts.
      const start = i;
      i += run;
      while (i < buf.length) {
        if (i + 2 < buf.length && buf[i] === buf[i + 1] && buf[i] === buf[i + 2]) break;
        i++;
        if (i - start >= 254) break;
      }
      const litLen = i - start;
      w.byte(litLen);
      w.bytes(buf.subarray(start, i));
    }
  }
  return w.finish();
}

export function rleDecode(input) {
  const r = new ByteReader(input);
  const total = r.varuint();
  const out = new Uint8Array(total);
  let pos = 0;
  while (pos < total) {
    const tag = r.byte();
    if (tag === 0xff) {
      const value = r.byte();
      const run = r.varuint();
      if (pos + run > total) throw new RangeError('RLE run overflows output');
      out.fill(value, pos, pos + run);
      pos += run;
    } else if (tag === 0) {
      throw new RangeError('RLE zero-length literal');
    } else {
      if (pos + tag > total) throw new RangeError('RLE literal overflows output');
      out.set(r.bytes(tag), pos);
      pos += tag;
    }
  }
  r.expectEnd();
  return out;
}
