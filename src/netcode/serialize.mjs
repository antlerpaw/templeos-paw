// Binary save-state serialization. Snake bodies are stored as a head
// position plus 2-bit direction steps, which makes snapshots small and
// gives the LZ77 layer long, compressible runs.

import { normalizeConfig, DIR_DX, DIR_DY } from './sim.mjs';

export const SAVE_MAGIC = Object.freeze([0x50, 0x41, 0x57, 0x53]); // "PAWS"
export const SAVE_VERSION = 1;

export class ByteWriter {
  constructor(capacity = 256) {
    this.buf = new Uint8Array(capacity);
    this.len = 0;
  }
  ensure(extra) {
    if (this.len + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  byte(b) {
    this.ensure(1);
    this.buf[this.len++] = b & 0xff;
    return this;
  }
  bytes(arr) {
    this.ensure(arr.length);
    this.buf.set(arr, this.len);
    this.len += arr.length;
    return this;
  }
  uint16(v) {
    this.byte(v);
    this.byte(v >>> 8);
    return this;
  }
  uint32(v) {
    const x = v >>> 0;
    this.byte(x);
    this.byte(x >>> 8);
    this.byte(x >>> 16);
    this.byte(x >>> 24);
    return this;
  }
  int32(v) {
    return this.uint32(v | 0);
  }
  varuint(v) {
    let x = v >>> 0;
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new RangeError(`varuint out of range: ${v}`);
    do {
      let b = x & 0x7f;
      x >>>= 7;
      if (x) b |= 0x80;
      this.byte(b);
    } while (x);
    return this;
  }
  varint(v) {
    if (!Number.isInteger(v)) throw new TypeError(`varint needs integer, got ${v}`);
    return this.varuint(((v << 1) ^ (v >> 31)) >>> 0);
  }
  bool(v) {
    return this.byte(v ? 1 : 0);
  }
  string(str) {
    const encoded = new TextEncoder().encode(String(str));
    this.varuint(encoded.length);
    return this.bytes(encoded);
  }
  finish() {
    return this.buf.slice(0, this.len);
  }
  get length() {
    return this.len;
  }
}

export class ByteReader {
  constructor(buf, offset = 0) {
    this.buf = buf instanceof Uint8Array ? buf : Uint8Array.from(buf);
    this.pos = offset;
  }
  remaining() {
    return this.buf.length - this.pos;
  }
  need(n) {
    if (this.pos + n > this.buf.length) {
      throw new RangeError(`unexpected end of buffer at ${this.pos}, need ${n}, have ${this.remaining()}`);
    }
  }
  byte() {
    this.need(1);
    return this.buf[this.pos++];
  }
  bytes(n) {
    this.need(n);
    const out = this.buf.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  uint16() {
    return this.byte() | (this.byte() << 8);
  }
  uint32() {
    return (this.byte() | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24)) >>> 0;
  }
  int32() {
    return this.uint32() | 0;
  }
  varuint() {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.byte();
      result = (result | ((b & 0x7f) << shift)) >>> 0;
      if (!(b & 0x80)) return result >>> 0;
      shift += 7;
      if (shift >= 35) throw new RangeError('varuint too long');
    }
    throw new RangeError('varuint too long');
  }
  varint() {
    const u = this.varuint();
    return (u >>> 1) ^ -(u & 1);
  }
  bool() {
    const b = this.byte();
    if (b > 1) throw new RangeError(`invalid bool byte ${b}`);
    return b === 1;
  }
  string() {
    const len = this.varuint();
    if (len > 1048576) throw new RangeError('string too long');
    return new TextDecoder().decode(this.bytes(len));
  }
  expectEnd() {
    if (this.remaining() !== 0) throw new RangeError(`${this.remaining()} trailing bytes`);
  }
}

const CONFIG_FIELDS = [
  'width', 'height', 'playerCount', 'initialLength', 'foodCount',
  'bonusChanceNum', 'bonusChanceDen', 'bonusLifetime', 'feastEvery',
  'growthPerFood', 'growthPerBonus', 'growthPerFeast', 'scorePerFood',
  'scorePerBonus', 'scorePerFeast', 'killScore', 'surviveScorePerFrame',
  'maxFrames', 'respawnFrames', 'shrinkEvery',
];

export function writeConfig(w, cfg) {
  w.uint32(cfg.seed);
  w.bool(cfg.wrapWalls);
  for (const f of CONFIG_FIELDS) w.varint(cfg[f]);
  return w;
}

export function readConfig(r) {
  const raw = { seed: r.uint32(), wrapWalls: r.bool() };
  for (const f of CONFIG_FIELDS) raw[f] = r.varint();
  return normalizeConfig(raw);
}

function stepDirBetween(cfg, from, to) {
  const fx = from % cfg.width;
  const fy = Math.floor(from / cfg.width);
  const tx = to % cfg.width;
  const ty = Math.floor(to / cfg.width);
  let dx = tx - fx;
  let dy = ty - fy;
  if (cfg.wrapWalls) {
    if (dx > 1) dx -= cfg.width;
    if (dx < -1) dx += cfg.width;
    if (dy > 1) dy -= cfg.height;
    if (dy < -1) dy += cfg.height;
  }
  for (let d = 0; d < 4; d++) if (DIR_DX[d] === dx && DIR_DY[d] === dy) return d;
  return -1;
}

export function encodeBody(w, cfg, body) {
  w.varuint(body.length);
  if (!body.length) return w;
  w.varuint(body[0]);
  // Pack four 2-bit steps per byte; a step of 0..3 is the direction from
  // segment i to segment i+1. Non-adjacent segments (should not happen in a
  // live snake) fall back to an escape marker handled by encodeBodyRaw.
  let acc = 0;
  let bits = 0;
  for (let i = 0; i + 1 < body.length; i++) {
    const d = stepDirBetween(cfg, body[i], body[i + 1]);
    if (d < 0) throw new RangeError(`non-adjacent body segments at ${i}: ${body[i]} -> ${body[i + 1]}`);
    acc |= d << bits;
    bits += 2;
    if (bits === 8) {
      w.byte(acc);
      acc = 0;
      bits = 0;
    }
  }
  if (bits > 0) w.byte(acc);
  return w;
}

export function decodeBody(r, cfg) {
  const len = r.varuint();
  if (len > cfg.width * cfg.height) throw new RangeError(`body length ${len} exceeds arena`);
  if (len === 0) return [];
  const head = r.varuint();
  if (head >= cfg.width * cfg.height) throw new RangeError(`head position ${head} out of arena`);
  const body = [head];
  const packedBytes = Math.ceil((len - 1) / 4);
  const packed = r.bytes(packedBytes);
  let x = head % cfg.width;
  let y = Math.floor(head / cfg.width);
  for (let i = 0; i + 1 < len; i++) {
    const d = (packed[Math.floor(i / 4)] >> ((i % 4) * 2)) & 3;
    x += DIR_DX[d];
    y += DIR_DY[d];
    if (cfg.wrapWalls) {
      x = ((x % cfg.width) + cfg.width) % cfg.width;
      y = ((y % cfg.height) + cfg.height) % cfg.height;
    } else if (x < 0 || y < 0 || x >= cfg.width || y >= cfg.height) {
      throw new RangeError('body segment out of arena');
    }
    body.push(y * cfg.width + x);
  }
  return body;
}

export function serializeState(state) {
  const cfg = state.config;
  const w = new ByteWriter(512);
  w.bytes(SAVE_MAGIC);
  w.byte(SAVE_VERSION);
  writeConfig(w, cfg);
  w.varuint(state.frame);
  for (let i = 0; i < 4; i++) w.uint32(state.rng[i]);
  w.varuint(state.nextFoodId);
  w.varuint(state.totalFoodEaten);
  w.bool(state.finished);
  w.varint(state.winner);
  w.varuint(state.snakes.length);
  for (const s of state.snakes) {
    w.varuint(s.id);
    w.bool(s.alive);
    w.byte(s.dir);
    w.varuint(s.growPending);
    w.varint(s.score);
    w.varuint(s.kills);
    w.varuint(s.deaths);
    w.varuint(s.foodEaten);
    w.varuint(s.bestLength);
    w.varint(s.deathFrame);
    w.varint(s.respawnAt);
    w.varint(s.lastInputFrame);
    encodeBody(w, cfg, s.body);
  }
  const foods = state.foods.slice().sort((a, b) => a.id - b.id);
  w.varuint(foods.length);
  for (const f of foods) {
    w.varuint(f.id);
    w.varuint(f.pos);
    w.byte(f.kind);
    w.varint(f.expiresAt);
    w.varuint(f.spawnedAt);
  }
  return w.finish();
}

export function deserializeState(buf) {
  const r = new ByteReader(buf);
  const magic = r.bytes(4);
  for (let i = 0; i < 4; i++) {
    if (magic[i] !== SAVE_MAGIC[i]) throw new RangeError('bad save-state magic');
  }
  const version = r.byte();
  if (version !== SAVE_VERSION) throw new RangeError(`unsupported save-state version ${version}`);
  const cfg = readConfig(r);
  const state = {
    config: cfg,
    frame: r.varuint(),
    rng: [r.uint32(), r.uint32(), r.uint32(), r.uint32()],
    nextFoodId: r.varuint(),
    totalFoodEaten: r.varuint(),
    finished: r.bool(),
    winner: r.varint(),
    snakes: [],
    foods: [],
  };
  const snakeCount = r.varuint();
  if (snakeCount !== cfg.playerCount) {
    throw new RangeError(`snake count ${snakeCount} != playerCount ${cfg.playerCount}`);
  }
  for (let i = 0; i < snakeCount; i++) {
    const snake = {
      id: r.varuint(),
      alive: r.bool(),
      dir: r.byte(),
      growPending: r.varuint(),
      score: r.varint(),
      kills: r.varuint(),
      deaths: r.varuint(),
      foodEaten: r.varuint(),
      bestLength: r.varuint(),
      deathFrame: r.varint(),
      respawnAt: r.varint(),
      lastInputFrame: r.varint(),
      body: [],
    };
    if (snake.dir > 3) throw new RangeError(`invalid snake dir ${snake.dir}`);
    snake.body = decodeBody(r, cfg);
    if (snake.alive && snake.body.length === 0) throw new RangeError('alive snake with empty body');
    state.snakes.push(snake);
  }
  state.snakes.sort((a, b) => a.id - b.id);
  const foodCount = r.varuint();
  if (foodCount > cfg.width * cfg.height) throw new RangeError('food count exceeds arena');
  for (let i = 0; i < foodCount; i++) {
    const food = {
      id: r.varuint(),
      pos: r.varuint(),
      kind: r.byte(),
      expiresAt: r.varint(),
      spawnedAt: r.varuint(),
    };
    if (food.pos >= cfg.width * cfg.height) throw new RangeError('food out of arena');
    if (food.kind > 2) throw new RangeError(`invalid food kind ${food.kind}`);
    state.foods.push(food);
  }
  r.expectEnd();
  return state;
}

// Input stream packing: each input is 3 bits (0..3 direction, 4 = none).
export function packInputs(inputs) {
  const w = new ByteWriter(Math.ceil((inputs.length * 3) / 8) + 2);
  w.varuint(inputs.length);
  let acc = 0;
  let bits = 0;
  for (const input of inputs) {
    const code = input === -1 ? 4 : input;
    if (!Number.isInteger(code) || code < 0 || code > 4) throw new RangeError(`bad input ${input}`);
    acc |= code << bits;
    bits += 3;
    if (bits >= 8) {
      w.byte(acc & 0xff);
      acc >>>= 8;
      bits -= 8;
    }
  }
  if (bits > 0) w.byte(acc & 0xff);
  return w.finish();
}

export function unpackInputs(buf, offset = 0) {
  const r = new ByteReader(buf, offset);
  const count = r.varuint();
  const byteCount = Math.ceil((count * 3) / 8);
  const packed = r.bytes(byteCount);
  const inputs = [];
  let acc = 0;
  let bits = 0;
  let idx = 0;
  for (let i = 0; i < count; i++) {
    while (bits < 3) {
      acc |= packed[idx++] << bits;
      bits += 8;
    }
    const code = acc & 7;
    acc >>>= 3;
    bits -= 3;
    if (code > 4) throw new RangeError(`bad packed input code ${code}`);
    inputs.push(code === 4 ? -1 : code);
  }
  return { inputs, bytesRead: r.pos - offset };
}

// Frame-major input matrix <-> flat player-major streams, used by replay
// (player-major compresses far better because directions repeat).
export function transposeInputs(frames, playerCount) {
  const streams = Array.from({ length: playerCount }, () => []);
  for (const frameInputs of frames) {
    for (let p = 0; p < playerCount; p++) streams[p].push(frameInputs[p]);
  }
  return streams;
}

export function untransposeInputs(streams) {
  const playerCount = streams.length;
  const frameCount = playerCount ? streams[0].length : 0;
  for (const s of streams) if (s.length !== frameCount) throw new RangeError('ragged input streams');
  const frames = [];
  for (let f = 0; f < frameCount; f++) {
    const row = [];
    for (let p = 0; p < playerCount; p++) row.push(streams[p][f]);
    frames.push(row);
  }
  return frames;
}

export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function bytesToHex(buf) {
  let out = '';
  for (const b of buf) out += b.toString(16).padStart(2, '0');
  return out;
}

export function hexToBytes(hex) {
  if (hex.length % 2) throw new RangeError('odd-length hex string');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const v = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(v)) throw new RangeError(`bad hex at ${i * 2}`);
    out[i] = v;
  }
  return out;
}
