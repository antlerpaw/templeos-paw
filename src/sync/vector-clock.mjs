import { ByteReader, ByteWriter, compareStrings, stableStringify } from "./bytes.mjs";
import { sha256Hex, utf8Encode } from "./sha256.mjs";
export function assertNodeId(nodeId) {
  if (typeof nodeId !== "string" || nodeId.length === 0 || nodeId.length > 128) {
    throw new TypeError("nodeId must be non-empty string up to 128 chars");
  }
  if (/[\u0000-\u001f]/.test(nodeId)) {
    throw new TypeError("nodeId contains control characters");
  }
  return nodeId;
}
export class VectorClock {
  constructor(entries = null) {
    this.map = new Map();
    if (entries) {
      if (entries instanceof VectorClock) {
        for (const [node, count] of entries.map) {
          this.map.set(node, count);
        }
      } else if (entries instanceof Map) {
        for (const [node, count] of entries) {
          this.#setChecked(node, count);
        }
      } else if (typeof entries === "object") {
        for (const node of Object.keys(entries)) {
          this.#setChecked(node, entries[node]);
        }
      } else {
        throw new TypeError("entries must be object, Map or VectorClock");
      }
    }
  }
  #setChecked(node, count) {
    assertNodeId(node);
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError(`clock count for ${node} must be non-negative integer`);
    }
    if (count > 0) {
      this.map.set(node, count);
    }
  }
  static empty() {
    return new VectorClock();
  }
  static fromJSON(json) {
    if (!json || typeof json !== "object" || Array.isArray(json)) {
      throw new TypeError("vector clock JSON must be object");
    }
    return new VectorClock(json);
  }
  static decode(bytes) {
    const reader = new ByteReader(bytes);
    const count = reader.readVarint();
    const clock = new VectorClock();
    for (let i = 0; i < count; i++) {
      const node = reader.readString();
      const value = reader.readVarint();
      clock.#setChecked(node, value);
    }
    reader.expectEof();
    return clock;
  }
  clone() {
    return new VectorClock(this);
  }
  get(nodeId) {
    assertNodeId(nodeId);
    return this.map.get(nodeId) || 0;
  }
  has(nodeId) {
    return this.map.has(nodeId);
  }
  nodes() {
    return [...this.map.keys()].sort(compareStrings);
  }
  size() {
    return this.map.size;
  }
  isEmpty() {
    return this.map.size === 0;
  }
  tick(nodeId) {
    assertNodeId(nodeId);
    const next = this.get(nodeId) + 1;
    this.map.set(nodeId, next);
    return next;
  }
  set(nodeId, count) {
    this.#setChecked(nodeId, count);
    if (count === 0) {
      this.map.delete(nodeId);
    }
    return this;
  }
  merge(other) {
    const otherClock = other instanceof VectorClock ? other : new VectorClock(other);
    let changed = false;
    for (const [node, count] of otherClock.map) {
      if (count > this.get(node)) {
        this.map.set(node, count);
        changed = true;
      }
    }
    return changed;
  }
  merged(other) {
    const copy = this.clone();
    copy.merge(other);
    return copy;
  }
  compare(other) {
    const otherClock = other instanceof VectorClock ? other : new VectorClock(other);
    let less = false;
    let greater = false;
    const nodes = new Set([...this.map.keys(), ...otherClock.map.keys()]);
    for (const node of nodes) {
      const a = this.get(node);
      const b = otherClock.get(node);
      if (a < b) {
        less = true;
      }
      if (a > b) {
        greater = true;
      }
    }
    if (less && greater) {
      return "concurrent";
    }
    if (less) {
      return "before";
    }
    if (greater) {
      return "after";
    }
    return "equal";
  }
  equals(other) {
    return this.compare(other) === "equal";
  }
  dominates(other) {
    const result = this.compare(other);
    return result === "after" || result === "equal";
  }
  strictlyDominates(other) {
    return this.compare(other) === "after";
  }
  isConcurrentWith(other) {
    return this.compare(other) === "concurrent";
  }
  happensBefore(other) {
    return this.compare(other) === "before";
  }
  intersection(other) {
    const otherClock = other instanceof VectorClock ? other : new VectorClock(other);
    const out = new VectorClock();
    for (const node of this.nodes()) {
      const value = Math.min(this.get(node), otherClock.get(node));
      if (value > 0) {
        out.map.set(node, value);
      }
    }
    return out;
  }
  diff(other) {
    const otherClock = other instanceof VectorClock ? other : new VectorClock(other);
    const missing = {};
    const extra = {};
    const nodes = new Set([...this.map.keys(), ...otherClock.map.keys()]);
    for (const node of [...nodes].sort(compareStrings)) {
      const a = this.get(node);
      const b = otherClock.get(node);
      if (a < b) {
        missing[node] = b - a;
      }
      if (a > b) {
        extra[node] = a - b;
      }
    }
    return { missing, extra, relation: this.compare(otherClock) };
  }
  totalTicks() {
    let total = 0;
    for (const count of this.map.values()) {
      total += count;
    }
    return total;
  }
  maxTick() {
    let max = 0;
    for (const count of this.map.values()) {
      if (count > max) {
        max = count;
      }
    }
    return max;
  }
  pruneZeros() {
    for (const [node, count] of [...this.map]) {
      if (count === 0) {
        this.map.delete(node);
      }
    }
    return this;
  }
  toJSON() {
    const out = {};
    for (const node of this.nodes()) {
      out[node] = this.map.get(node);
    }
    return out;
  }
  toString() {
    const parts = this.nodes().map((node) => `${node}:${this.map.get(node)}`);
    return `{${parts.join(",")}}`;
  }
  hashHex() {
    return sha256Hex(utf8Encode(stableStringify(this.toJSON())));
  }
  encode() {
    const writer = new ByteWriter();
    const nodes = this.nodes();
    writer.writeVarint(nodes.length);
    for (const node of nodes) {
      writer.writeString(node);
      writer.writeVarint(this.map.get(node));
    }
    return writer.toBytes();
  }
}
export class LamportClock {
  constructor(nodeId, initial = 0) {
    this.nodeId = assertNodeId(nodeId);
    if (!Number.isSafeInteger(initial) || initial < 0) {
      throw new RangeError("initial lamport value invalid");
    }
    this.value = initial;
  }
  tick() {
    this.value += 1;
    return this.stamp();
  }
  observe(remoteValue) {
    if (!Number.isSafeInteger(remoteValue) || remoteValue < 0) {
      throw new RangeError("remote lamport value invalid");
    }
    if (remoteValue >= this.value) {
      this.value = remoteValue + 1;
    } else {
      this.value += 1;
    }
    return this.stamp();
  }
  stamp() {
    return { lamport: this.value, nodeId: this.nodeId };
  }
  static compare(a, b) {
    if (a.lamport !== b.lamport) {
      return a.lamport < b.lamport ? -1 : 1;
    }
    return compareStrings(a.nodeId, b.nodeId);
  }
}
export function compareStamps(a, b) {
  if (!a || !b) {
    throw new TypeError("stamps required");
  }
  if (a.lamport !== b.lamport) {
    return a.lamport < b.lamport ? -1 : 1;
  }
  const byNode = compareStrings(String(a.nodeId), String(b.nodeId));
  if (byNode !== 0) {
    return byNode;
  }
  const aSeq = a.seq || 0;
  const bSeq = b.seq || 0;
  if (aSeq !== bSeq) {
    return aSeq < bSeq ? -1 : 1;
  }
  return 0;
}
export function maxStamp(a, b) {
  return compareStamps(a, b) >= 0 ? a : b;
}
export function minStamp(a, b) {
  return compareStamps(a, b) <= 0 ? a : b;
}
export function isValidStamp(stamp) {
  return Boolean(
    stamp &&
      Number.isSafeInteger(stamp.lamport) &&
      stamp.lamport >= 0 &&
      typeof stamp.nodeId === "string" &&
      stamp.nodeId.length > 0,
  );
}
export function dotKey(nodeId, counter) {
  assertNodeId(nodeId);
  if (!Number.isSafeInteger(counter) || counter < 1) {
    throw new RangeError("dot counter must be positive integer");
  }
  return `${nodeId}@${counter}`;
}
export function parseDotKey(key) {
  if (typeof key !== "string") {
    throw new TypeError("dot key must be string");
  }
  const at = key.lastIndexOf("@");
  if (at <= 0 || at === key.length - 1) {
    throw new RangeError("invalid dot key");
  }
  const nodeId = key.slice(0, at);
  const counter = Number(key.slice(at + 1));
  assertNodeId(nodeId);
  if (!Number.isSafeInteger(counter) || counter < 1) {
    throw new RangeError("invalid dot counter");
  }
  return { nodeId, counter };
}
export class DottedVersionVector {
  constructor() {
    this.clock = new VectorClock();
    this.dots = new Set();
  }
  addDot(nodeId, counter) {
    this.dots.add(dotKey(nodeId, counter));
    if (counter > this.clock.get(nodeId)) {
      this.clock.set(nodeId, counter);
    }
    return this;
  }
  nextDot(nodeId) {
    const counter = this.clock.tick(nodeId);
    this.dots.add(dotKey(nodeId, counter));
    return { nodeId, counter, key: dotKey(nodeId, counter) };
  }
  hasDot(nodeId, counter) {
    return this.dots.has(dotKey(nodeId, counter)) || counter <= this.clock.get(nodeId);
  }
  merge(other) {
    this.clock.merge(other.clock);
    for (const dot of other.dots) {
      this.dots.add(dot);
    }
    return this;
  }
  clone() {
    const copy = new DottedVersionVector();
    copy.clock = this.clock.clone();
    copy.dots = new Set(this.dots);
    return copy;
  }
  toJSON() {
    return { clock: this.clock.toJSON(), dots: [...this.dots].sort(compareStrings) };
  }
  static fromJSON(json) {
    const out = new DottedVersionVector();
    out.clock = VectorClock.fromJSON(json.clock || {});
    for (const dot of json.dots || []) {
      parseDotKey(dot);
      out.dots.add(dot);
    }
    return out;
  }
}
export function causalOrder(events) {
  const sorted = [...events];
  sorted.sort((a, b) => {
    const clockA = a.clock instanceof VectorClock ? a.clock : new VectorClock(a.clock || {});
    const clockB = b.clock instanceof VectorClock ? b.clock : new VectorClock(b.clock || {});
    const relation = clockA.compare(clockB);
    if (relation === "before") {
      return -1;
    }
    if (relation === "after") {
      return 1;
    }
    const stampA = { lamport: a.lamport || clockA.totalTicks(), nodeId: a.nodeId || "" };
    const stampB = { lamport: b.lamport || clockB.totalTicks(), nodeId: b.nodeId || "" };
    return compareStamps(stampA, stampB);
  });
  return sorted;
}
export function frontier(clocks) {
  const merged = new VectorClock();
  for (const clock of clocks) {
    merged.merge(clock);
  }
  return merged;
}
export function commonAncestorClock(clocks) {
  if (clocks.length === 0) {
    return new VectorClock();
  }
  let result = clocks[0] instanceof VectorClock ? clocks[0].clone() : new VectorClock(clocks[0]);
  for (let i = 1; i < clocks.length; i++) {
    result = result.intersection(clocks[i]);
  }
  return result;
}
