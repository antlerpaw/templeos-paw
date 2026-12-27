import { compareStrings, estimateSetBytes, estimateStringBytes, murmur64 } from './util.mjs';
import { OutOfRangeError, SyntaxErrorDb } from './errors.mjs';

export class Deque {
  constructor(items = []) {
    this.head = [];
    this.tail = [...items];
    this.headOffset = 0;
  }
  get length() {
    return (this.head.length - this.headOffset) + this.tail.length;
  }
  pushBack(value) {
    this.tail.push(value);
    return this.length;
  }
  pushFront(value) {
    if (this.headOffset > 0) {
      this.headOffset -= 1;
      this.head[this.headOffset] = value;
    } else {
      this.head.unshift(value);
    }
    return this.length;
  }
  popBack() {
    if (this.tail.length > 0) return this.tail.pop();
    if (this.head.length - this.headOffset > 0) {
      const value = this.head.pop();
      if (this.head.length === this.headOffset) this.resetHead();
      return value;
    }
    return undefined;
  }
  popFront() {
    if (this.head.length - this.headOffset > 0) {
      const value = this.head[this.headOffset];
      this.head[this.headOffset] = undefined;
      this.headOffset += 1;
      if (this.headOffset > 64 && this.headOffset * 2 >= this.head.length) this.compactHead();
      return value;
    }
    if (this.tail.length > 0) return this.tail.shift();
    return undefined;
  }
  resetHead() {
    this.head = [];
    this.headOffset = 0;
  }
  compactHead() {
    this.head = this.head.slice(this.headOffset);
    this.headOffset = 0;
  }
  at(index) {
    const idx = index < 0 ? this.length + index : index;
    if (idx < 0 || idx >= this.length) return undefined;
    const headSize = this.head.length - this.headOffset;
    if (idx < headSize) return this.head[this.headOffset + idx];
    return this.tail[idx - headSize];
  }
  setAt(index, value) {
    const idx = index < 0 ? this.length + index : index;
    if (idx < 0 || idx >= this.length) throw new OutOfRangeError();
    const headSize = this.head.length - this.headOffset;
    if (idx < headSize) this.head[this.headOffset + idx] = value;
    else this.tail[idx - headSize] = value;
  }
  toArray() {
    return [...this.head.slice(this.headOffset), ...this.tail];
  }
  slice(start, stopInclusive) {
    return this.toArray().slice(start, stopInclusive + 1);
  }
  replaceAll(items) {
    this.head = [];
    this.headOffset = 0;
    this.tail = [...items];
  }
  removeMatching(count, value) {
    const items = this.toArray();
    let removed = 0;
    let kept;
    if (count === 0) {
      kept = items.filter((item) => {
        if (item === value) { removed += 1; return false; }
        return true;
      });
    } else if (count > 0) {
      kept = [];
      for (const item of items) {
        if (item === value && removed < count) removed += 1;
        else kept.push(item);
      }
    } else {
      kept = [];
      const limit = -count;
      for (let i = items.length - 1; i >= 0; i -= 1) {
        if (items[i] === value && removed < limit) removed += 1;
        else kept.unshift(items[i]);
      }
    }
    this.replaceAll(kept);
    return removed;
  }
  insertRelative(pivot, value, before) {
    const items = this.toArray();
    const idx = items.indexOf(pivot);
    if (idx === -1) return -1;
    items.splice(before ? idx : idx + 1, 0, value);
    this.replaceAll(items);
    return this.length;
  }
  positionsOf(value, { rank = 1, count = 0, maxLen = 0 } = {}) {
    const items = this.toArray();
    const limit = maxLen > 0 ? Math.min(maxLen, items.length) : items.length;
    const found = [];
    const direction = rank >= 0 ? 1 : -1;
    let toSkip = Math.abs(rank) - 1;
    const indices = direction === 1
      ? Array.from({ length: limit }, (_, i) => i)
      : Array.from({ length: limit }, (_, i) => items.length - 1 - i);
    for (const idx of indices) {
      if (items[idx] !== value) continue;
      if (toSkip > 0) { toSkip -= 1; continue; }
      found.push(idx);
      if (count > 0 && found.length >= count) break;
      if (count === 0) break;
    }
    return found;
  }
  estimateBytes() {
    let total = 48;
    for (const item of this.toArray()) total += estimateStringBytes(item) + 8;
    return total;
  }
  clone() {
    return new Deque(this.toArray());
  }
}
export class SortedSet {
  constructor() {
    this.scores = new Map();
    this.sortedCache = null;
  }
  get size() { return this.scores.size; }
  invalidate() { this.sortedCache = null; }
  sortedEntries() {
    if (!this.sortedCache) {
      this.sortedCache = [...this.scores.entries()]
        .map(([member, score]) => ({ member, score }))
        .sort((a, b) => (a.score - b.score) || compareStrings(a.member, b.member));
    }
    return this.sortedCache;
  }
  add(member, score, { nx = false, xx = false, gt = false, lt = false } = {}) {
    const exists = this.scores.has(member);
    const current = exists ? this.scores.get(member) : null;
    if (nx && exists) return { added: false, changed: false, score: current };
    if (xx && !exists) return { added: false, changed: false, score: null };
    if (exists && gt && score <= current) return { added: false, changed: false, score: current };
    if (exists && lt && score >= current) return { added: false, changed: false, score: current };
    const changed = !exists || current !== score;
    this.scores.set(member, score);
    if (changed) this.invalidate();
    return { added: !exists, changed, score };
  }
  remove(member) {
    const removed = this.scores.delete(member);
    if (removed) this.invalidate();
    return removed;
  }
  score(member) {
    return this.scores.has(member) ? this.scores.get(member) : null;
  }
  has(member) { return this.scores.has(member); }
  rank(member, reverse = false) {
    if (!this.scores.has(member)) return null;
    const entries = this.sortedEntries();
    const idx = entries.findIndex((entry) => entry.member === member);
    return reverse ? entries.length - 1 - idx : idx;
  }
  rangeByRank(start, stop, reverse = false) {
    const entries = reverse ? [...this.sortedEntries()].reverse() : this.sortedEntries();
    const length = entries.length;
    let from = start < 0 ? length + start : start;
    let to = stop < 0 ? length + stop : stop;
    if (from < 0) from = 0;
    if (to >= length) to = length - 1;
    if (from > to || from >= length || length === 0) return [];
    return entries.slice(from, to + 1);
  }
  rangeByScore(minBound, maxBound, { reverse = false, offset = 0, count = -1 } = {}) {
    let entries = this.sortedEntries().filter((entry) => {
      if (minBound.exclusive ? entry.score <= minBound.score : entry.score < minBound.score) return false;
      if (maxBound.exclusive ? entry.score >= maxBound.score : entry.score > maxBound.score) return false;
      return true;
    });
    if (reverse) entries = entries.reverse();
    if (offset > 0) entries = entries.slice(offset);
    if (count >= 0) entries = entries.slice(0, count);
    return entries;
  }
  rangeByLex(minBound, maxBound, { reverse = false, offset = 0, count = -1 } = {}) {
    const members = [...this.scores.keys()].sort(compareStrings);
    let filtered = members.filter((member) => {
      if (!lexInRange(member, minBound, true)) return false;
      if (!lexInRange(member, maxBound, false)) return false;
      return true;
    });
    if (reverse) filtered = filtered.reverse();
    if (offset > 0) filtered = filtered.slice(offset);
    if (count >= 0) filtered = filtered.slice(0, count);
    return filtered.map((member) => ({ member, score: this.scores.get(member) }));
  }
  countByScore(minBound, maxBound) {
    return this.rangeByScore(minBound, maxBound).length;
  }
  countByLex(minBound, maxBound) {
    return this.rangeByLex(minBound, maxBound).length;
  }
  popMin(count = 1) {
    const entries = this.sortedEntries().slice(0, count);
    for (const entry of entries) this.scores.delete(entry.member);
    if (entries.length > 0) this.invalidate();
    return entries;
  }
  popMax(count = 1) {
    const all = this.sortedEntries();
    const entries = all.slice(Math.max(0, all.length - count)).reverse();
    for (const entry of entries) this.scores.delete(entry.member);
    if (entries.length > 0) this.invalidate();
    return entries;
  }
  removeRangeByRank(start, stop) {
    const victims = this.rangeByRank(start, stop);
    for (const victim of victims) this.scores.delete(victim.member);
    if (victims.length > 0) this.invalidate();
    return victims.length;
  }
  removeRangeByScore(minBound, maxBound) {
    const victims = this.rangeByScore(minBound, maxBound);
    for (const victim of victims) this.scores.delete(victim.member);
    if (victims.length > 0) this.invalidate();
    return victims.length;
  }
  removeRangeByLex(minBound, maxBound) {
    const victims = this.rangeByLex(minBound, maxBound);
    for (const victim of victims) this.scores.delete(victim.member);
    if (victims.length > 0) this.invalidate();
    return victims.length;
  }
  incrementBy(member, delta) {
    const next = (this.scores.get(member) ?? 0) + delta;
    if (Number.isNaN(next)) throw new SyntaxErrorDb('resulting score is not a number (NaN)');
    this.scores.set(member, next);
    this.invalidate();
    return next;
  }
  estimateBytes() {
    let total = 56;
    for (const member of this.scores.keys()) total += estimateStringBytes(member) + 32;
    return total;
  }
  clone() {
    const copy = new SortedSet();
    copy.scores = new Map(this.scores);
    return copy;
  }
}
function lexInRange(member, bound, isMin) {
  if (bound.kind === 'minus') return isMin;
  if (bound.kind === 'plus') return !isMin;
  const cmp = compareStrings(member, bound.value);
  if (isMin) return bound.exclusive ? cmp > 0 : cmp >= 0;
  return bound.exclusive ? cmp < 0 : cmp <= 0;
}
export class HyperLogLog {
  constructor(precision = 14) {
    if (precision < 4 || precision > 18) throw new SyntaxErrorDb('HLL precision must be between 4 and 18');
    this.precision = precision;
    this.m = 1 << precision;
    this.registers = new Uint8Array(this.m);
    this.dirty = true;
    this.cachedEstimate = 0;
  }
  add(value) {
    const hash = murmur64(String(value), 0x9747b28c);
    const index = Number(hash >> BigInt(64 - this.precision));
    const rest = (hash << BigInt(this.precision)) & 0xffffffffffffffffn;
    let rank = 1;
    const maxRank = 64 - this.precision + 1;
    let mask = 1n << 63n;
    while (rank < maxRank && (rest & mask) === 0n) {
      rank += 1;
      mask >>= 1n;
    }
    if (rank > this.registers[index]) {
      this.registers[index] = rank;
      this.dirty = true;
      return 1;
    }
    return 0;
  }
  estimate() {
    if (!this.dirty) return this.cachedEstimate;
    const m = this.m;
    let sum = 0;
    let zeros = 0;
    for (let i = 0; i < m; i += 1) {
      const register = this.registers[i];
      sum += 2 ** (-register);
      if (register === 0) zeros += 1;
    }
    const alpha = m === 16 ? 0.673 : m === 32 ? 0.697 : m === 64 ? 0.709 : 0.7213 / (1 + 1.079 / m);
    let estimate = alpha * m * m / sum;
    if (estimate <= 2.5 * m && zeros > 0) {
      estimate = m * Math.log(m / zeros);
    } else if (estimate > (1 / 30) * 2 ** 64) {
      estimate = -(2 ** 64) * Math.log(1 - estimate / 2 ** 64);
    }
    this.cachedEstimate = Math.round(estimate);
    this.dirty = false;
    return this.cachedEstimate;
  }
  merge(other) {
    if (other.precision !== this.precision) throw new SyntaxErrorDb('HLL precision mismatch on merge');
    let changed = 0;
    for (let i = 0; i < this.m; i += 1) {
      if (other.registers[i] > this.registers[i]) {
        this.registers[i] = other.registers[i];
        changed += 1;
      }
    }
    if (changed > 0) this.dirty = true;
    return changed;
  }
  serialize() {
    return Buffer.from(this.registers).toString('base64');
  }
  static deserialize(text, precision = 14) {
    const hll = new HyperLogLog(precision);
    const bytes = Buffer.from(String(text), 'base64');
    if (bytes.length !== hll.m) throw new SyntaxErrorDb('invalid HLL payload length');
    hll.registers.set(bytes);
    hll.dirty = true;
    return hll;
  }
  estimateBytes() {
    return 32 + this.m;
  }
  clone() {
    const copy = new HyperLogLog(this.precision);
    copy.registers.set(this.registers);
    copy.dirty = this.dirty;
    copy.cachedEstimate = this.cachedEstimate;
    return copy;
  }
}
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export function geohashEncode(longitude, latitude, precision = 11) {
  let lonRange = [-180, 180];
  let latRange = [-90, 90];
  let hash = '';
  let bit = 0;
  let charValue = 0;
  let even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lonRange[0] + lonRange[1]) / 2;
      if (longitude >= mid) { charValue = (charValue << 1) | 1; lonRange[0] = mid; }
      else { charValue <<= 1; lonRange[1] = mid; }
    } else {
      const mid = (latRange[0] + latRange[1]) / 2;
      if (latitude >= mid) { charValue = (charValue << 1) | 1; latRange[0] = mid; }
      else { charValue <<= 1; latRange[1] = mid; }
    }
    even = !even;
    bit += 1;
    if (bit === 5) {
      hash += BASE32[charValue];
      bit = 0;
      charValue = 0;
    }
  }
  return hash;
}
export function geohashDecode(hash) {
  let lonRange = [-180, 180];
  let latRange = [-90, 90];
  let even = true;
  for (const ch of String(hash).toLowerCase()) {
    const value = BASE32.indexOf(ch);
    if (value === -1) throw new SyntaxErrorDb(`invalid geohash character '${ch}'`);
    for (let mask = 16; mask > 0; mask >>= 1) {
      if (even) {
        const mid = (lonRange[0] + lonRange[1]) / 2;
        if ((value & mask) !== 0) lonRange[0] = mid; else lonRange[1] = mid;
      } else {
        const mid = (latRange[0] + latRange[1]) / 2;
        if ((value & mask) !== 0) latRange[0] = mid; else latRange[1] = mid;
      }
      even = !even;
    }
  }
  return {
    longitude: (lonRange[0] + lonRange[1]) / 2,
    latitude: (latRange[0] + latRange[1]) / 2,
    longitudeError: (lonRange[1] - lonRange[0]) / 2,
    latitudeError: (latRange[1] - latRange[0]) / 2,
  };
}
export function haversineMeters(lon1, lat1, lon2, lat2) {
  const earthRadius = 6372797.560856;
  const toRad = (deg) => deg * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(a)));
}
export class GeoIndex {
  constructor() {
    this.members = new Map();
  }
  get size() { return this.members.size; }
  add(member, longitude, latitude, { nx = false, xx = false } = {}) {
    if (longitude < -180 || longitude > 180) throw new SyntaxErrorDb(`invalid longitude,latitude pair ${longitude},${latitude}`);
    if (latitude < -85.05112878 || latitude > 85.05112878) {
      throw new SyntaxErrorDb(`invalid longitude,latitude pair ${longitude},${latitude}`);
    }
    const exists = this.members.has(member);
    if (nx && exists) return { added: false, changed: false };
    if (xx && !exists) return { added: false, changed: false };
    const previous = this.members.get(member);
    const changed = !previous || previous.longitude !== longitude || previous.latitude !== latitude;
    this.members.set(member, {
      longitude, latitude, hash: geohashEncode(longitude, latitude),
    });
    return { added: !exists, changed };
  }
  remove(member) { return this.members.delete(member); }
  position(member) {
    const entry = this.members.get(member);
    return entry ? { longitude: entry.longitude, latitude: entry.latitude } : null;
  }
  hashOf(member) {
    const entry = this.members.get(member);
    return entry ? entry.hash : null;
  }
  distance(memberA, memberB) {
    const a = this.members.get(memberA);
    const b = this.members.get(memberB);
    if (!a || !b) return null;
    return haversineMeters(a.longitude, a.latitude, b.longitude, b.latitude);
  }
  search({ longitude, latitude, radiusMeters = null, widthMeters = null, heightMeters = null, count = -1, order = null } = {}) {
    const results = [];
    for (const [member, entry] of this.members) {
      const distance = haversineMeters(longitude, latitude, entry.longitude, entry.latitude);
      if (radiusMeters !== null && distance > radiusMeters) continue;
      if (widthMeters !== null && heightMeters !== null) {
        const dx = haversineMeters(longitude, latitude, entry.longitude, latitude);
        const dy = haversineMeters(longitude, latitude, longitude, entry.latitude);
        if (dx > widthMeters / 2 || dy > heightMeters / 2) continue;
      }
      results.push({ member, distance, longitude: entry.longitude, latitude: entry.latitude, hash: entry.hash });
    }
    if (order === 'ASC') results.sort((a, b) => a.distance - b.distance);
    if (order === 'DESC') results.sort((a, b) => b.distance - a.distance);
    if (count > 0) return results.slice(0, count);
    return results;
  }
  estimateBytes() {
    let total = 56;
    for (const member of this.members.keys()) total += estimateStringBytes(member) + 48;
    return total;
  }
  clone() {
    const copy = new GeoIndex();
    for (const [member, entry] of this.members) copy.members.set(member, { ...entry });
    return copy;
  }
}
export function estimateHashBytes(map) {
  let total = 56;
  for (const [field, value] of map) total += estimateStringBytes(field) + estimateStringBytes(value) + 16;
  return total;
}
export function estimateSetTypeBytes(set) {
  return estimateSetBytes(set);
}
