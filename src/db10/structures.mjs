import { compareStrings, fnv1a, murmur3, normalizeRange, defaultRng, clamp } from "./util.mjs";
export class Deque {
  constructor(items = []) {
    this.capacity = Math.max(8, items.length * 2);
    this.buf = new Array(this.capacity);
    this.head = 0;
    this.size = 0;
    for (const it of items) this.pushBack(it);
  }
  get length() { return this.size; }
  grow() {
    const next = new Array(this.capacity * 2);
    for (let i = 0; i < this.size; i++) next[i] = this.buf[(this.head + i) % this.capacity];
    this.buf = next;
    this.capacity *= 2;
    this.head = 0;
  }
  shrinkIfNeeded() {
    if (this.capacity > 16 && this.size * 4 < this.capacity) {
      const next = new Array(Math.max(16, this.capacity >> 1));
      for (let i = 0; i < this.size; i++) next[i] = this.buf[(this.head + i) % this.capacity];
      this.buf = next;
      this.capacity = next.length;
      this.head = 0;
    }
  }
  pushBack(v) {
    if (this.size === this.capacity) this.grow();
    this.buf[(this.head + this.size) % this.capacity] = v;
    this.size++;
    return this.size;
  }
  pushFront(v) {
    if (this.size === this.capacity) this.grow();
    this.head = (this.head - 1 + this.capacity) % this.capacity;
    this.buf[this.head] = v;
    this.size++;
    return this.size;
  }
  popBack() {
    if (this.size === 0) return undefined;
    const idx = (this.head + this.size - 1) % this.capacity;
    const v = this.buf[idx];
    this.buf[idx] = undefined;
    this.size--;
    this.shrinkIfNeeded();
    return v;
  }
  popFront() {
    if (this.size === 0) return undefined;
    const v = this.buf[this.head];
    this.buf[this.head] = undefined;
    this.head = (this.head + 1) % this.capacity;
    this.size--;
    this.shrinkIfNeeded();
    return v;
  }
  at(index) {
    const i = index < 0 ? this.size + index : index;
    if (i < 0 || i >= this.size) return undefined;
    return this.buf[(this.head + i) % this.capacity];
  }
  set(index, v) {
    const i = index < 0 ? this.size + index : index;
    if (i < 0 || i >= this.size) return false;
    this.buf[(this.head + i) % this.capacity] = v;
    return true;
  }
  range(start, stop) {
    const r = normalizeRange(this.size, start, stop);
    if (!r) return [];
    const out = [];
    for (let i = r[0]; i <= r[1]; i++) out.push(this.at(i));
    return out;
  }
  toArray() { return this.range(0, -1); }
  insertAt(index, v) {
    const arr = this.toArray();
    arr.splice(index, 0, v);
    this.rebuild(arr);
  }
  removeAt(index) {
    const arr = this.toArray();
    const [v] = arr.splice(index, 1);
    this.rebuild(arr);
    return v;
  }
  rebuild(arr) {
    this.capacity = Math.max(8, arr.length * 2);
    this.buf = new Array(this.capacity);
    this.head = 0;
    this.size = 0;
    for (const it of arr) this.pushBack(it);
  }
  trim(start, stop) {
    const kept = this.range(start, stop);
    this.rebuild(kept);
    return kept.length;
  }
  removeValues(count, value) {
    let arr = this.toArray();
    let removed = 0;
    if (count === 0) {
      const before = arr.length;
      arr = arr.filter((x) => x !== value);
      removed = before - arr.length;
    } else if (count > 0) {
      const out = [];
      for (const x of arr) {
        if (x === value && removed < count) removed++;
        else out.push(x);
      }
      arr = out;
    } else {
      const out = [];
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i] === value && removed < -count) removed++;
        else out.push(arr[i]);
      }
      arr = out.reverse();
    }
    this.rebuild(arr);
    return removed;
  }
  indexOf(value, rank = 1, maxLen = 0) {
    const limit = maxLen > 0 ? Math.min(maxLen, this.size) : this.size;
    let seen = 0;
    if (rank > 0) {
      for (let i = 0; i < limit; i++) {
        if (this.at(i) === value && ++seen === rank) return i;
      }
    } else if (rank < 0) {
      for (let i = this.size - 1; i >= this.size - limit; i--) {
        if (this.at(i) === value && ++seen === -rank) return i;
      }
    }
    return -1;
  }
  clear() { this.rebuild([]); }
  clone() { return new Deque(this.toArray()); }
  [Symbol.iterator]() { return this.toArray()[Symbol.iterator](); }
}
const SKIP_MAX_LEVEL = 32;
class SkipNode {
  constructor(score, member, level) {
    this.score = score;
    this.member = member;
    this.forward = new Array(level).fill(null);
    this.span = new Array(level).fill(0);
    this.backward = null;
  }
}
export class SortedSet {
  constructor() {
    this.dict = new Map();
    this.level = 1;
    this.length = 0;
    this.header = new SkipNode(0, null, SKIP_MAX_LEVEL);
    this.tail = null;
    this.rngState = 0x1234567;
  }
  get size() { return this.length; }
  randomLevel() {
    let level = 1;
    let x = this.rngState;
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    this.rngState = x;
    while ((x & 0xffff) < 0x4000 && level < SKIP_MAX_LEVEL) {
      level++;
      x = (x >>> 2) | ((x << 30) >>> 0);
    }
    return level;
  }
  compareNode(score, member, node) {
    if (score !== node.score) return score < node.score ? -1 : 1;
    return compareStrings(member, node.member);
  }
  insert(score, member) {
    const update = new Array(SKIP_MAX_LEVEL);
    const rank = new Array(SKIP_MAX_LEVEL).fill(0);
    let x = this.header;
    for (let i = this.level - 1; i >= 0; i--) {
      rank[i] = i === this.level - 1 ? 0 : rank[i + 1];
      while (x.forward[i] && this.compareNode(x.forward[i].score, x.forward[i].member, { score, member }) < 0) {
        rank[i] += x.span[i];
        x = x.forward[i];
      }
      update[i] = x;
    }
    const level = this.randomLevel();
    if (level > this.level) {
      for (let i = this.level; i < level; i++) {
        rank[i] = 0;
        update[i] = this.header;
        update[i].span[i] = this.length;
      }
      this.level = level;
    }
    x = new SkipNode(score, member, level);
    for (let i = 0; i < level; i++) {
      x.forward[i] = update[i].forward[i];
      update[i].forward[i] = x;
      x.span[i] = update[i].span[i] - (rank[0] - rank[i]);
      update[i].span[i] = rank[0] - rank[i] + 1;
    }
    for (let i = level; i < this.level; i++) update[i].span[i]++;
    x.backward = update[0] === this.header ? null : update[0];
    if (x.forward[0]) x.forward[0].backward = x;
    else this.tail = x;
    this.length++;
    this.dict.set(member, score);
    return x;
  }
  deleteNode(x, update) {
    for (let i = 0; i < this.level; i++) {
      if (update[i].forward[i] === x) {
        update[i].span[i] += x.span[i] - 1;
        update[i].forward[i] = x.forward[i];
      } else {
        update[i].span[i] -= 1;
      }
    }
    if (x.forward[0]) x.forward[0].backward = x.backward;
    else this.tail = x.backward;
    while (this.level > 1 && this.header.forward[this.level - 1] === null) this.level--;
    this.length--;
  }
  remove(member) {
    const score = this.dict.get(member);
    if (score === undefined) return false;
    const update = new Array(SKIP_MAX_LEVEL);
    let x = this.header;
    for (let i = this.level - 1; i >= 0; i--) {
      while (x.forward[i] && this.compareNode(x.forward[i].score, x.forward[i].member, { score, member }) < 0) {
        x = x.forward[i];
      }
      update[i] = x;
    }
    x = x.forward[0];
    if (x && x.member === member && x.score === score) {
      this.deleteNode(x, update);
      this.dict.delete(member);
      return true;
    }
    return false;
  }
  add(score, member) {
    const existing = this.dict.get(member);
    if (existing !== undefined) {
      if (existing === score) return 0;
      this.remove(member);
      this.insert(score, member);
      return 0;
    }
    this.insert(score, member);
    return 1;
  }
  score(member) {
    const s = this.dict.get(member);
    return s === undefined ? null : s;
  }
  has(member) { return this.dict.has(member); }
  rank(member, reverse = false) {
    const score = this.dict.get(member);
    if (score === undefined) return null;
    let x = this.header;
    let rank = 0;
    for (let i = this.level - 1; i >= 0; i--) {
      while (x.forward[i] && this.compareNode(x.forward[i].score, x.forward[i].member, { score, member }) <= 0) {
        rank += x.span[i];
        x = x.forward[i];
      }
      if (x.member === member) return reverse ? this.length - rank : rank - 1;
    }
    return null;
  }
  nodeByRank(rank1) {
    if (rank1 < 1 || rank1 > this.length) return null;
    let x = this.header;
    let traversed = 0;
    for (let i = this.level - 1; i >= 0; i--) {
      while (x.forward[i] && traversed + x.span[i] <= rank1) {
        traversed += x.span[i];
        x = x.forward[i];
      }
      if (traversed === rank1) return x;
    }
    return null;
  }
  entries() {
    const out = [];
    let x = this.header.forward[0];
    while (x) { out.push([x.member, x.score]); x = x.forward[0]; }
    return out;
  }
  entriesReverse() {
    const out = [];
    let x = this.tail;
    while (x) { out.push([x.member, x.score]); x = x.backward; }
    return out;
  }
  rangeByRank(start, stop, reverse = false) {
    const all = reverse ? this.entriesReverse() : this.entries();
    const r = normalizeRange(all.length, start, stop);
    if (!r) return [];
    return all.slice(r[0], r[1] + 1);
  }
  rangeByScore(min, max, options = {}) {
    const { offset = 0, count = -1, reverse = false } = options;
    let all = this.entries().filter(([, s]) => scoreIn(s, min, max));
    if (reverse) all = all.reverse();
    if (offset > 0) all = all.slice(offset);
    if (count >= 0) all = all.slice(0, count);
    return all;
  }
  countByScore(min, max) {
    let n = 0;
    let x = this.header.forward[0];
    while (x) { if (scoreIn(x.score, min, max)) n++; x = x.forward[0]; }
    return n;
  }
  rangeByLex(min, max, options = {}) {
    const { offset = 0, count = -1, reverse = false } = options;
    const byLex = [...this.dict.keys()].sort(compareStrings);
    let all = byLex.filter((m) => lexIn(m, min, max)).map((m) => [m, this.dict.get(m)]);
    if (reverse) all = all.reverse();
    if (offset > 0) all = all.slice(offset);
    if (count >= 0) all = all.slice(0, count);
    return all;
  }
  countByLex(min, max) { return this.rangeByLex(min, max).length; }
  popMin(count = 1) {
    const out = [];
    while (count-- > 0 && this.length > 0) {
      const first = this.header.forward[0];
      out.push([first.member, first.score]);
      this.remove(first.member);
    }
    return out;
  }
  popMax(count = 1) {
    const out = [];
    while (count-- > 0 && this.length > 0) {
      const last = this.tail;
      out.push([last.member, last.score]);
      this.remove(last.member);
    }
    return out;
  }
  removeRangeByRank(start, stop) {
    const victims = this.rangeByRank(start, stop).map(([m]) => m);
    for (const m of victims) this.remove(m);
    return victims.length;
  }
  removeRangeByScore(min, max) {
    const victims = this.rangeByScore(min, max).map(([m]) => m);
    for (const m of victims) this.remove(m);
    return victims.length;
  }
  removeRangeByLex(min, max) {
    const victims = this.rangeByLex(min, max).map(([m]) => m);
    for (const m of victims) this.remove(m);
    return victims.length;
  }
  randomMembers(count, withScores = false) {
    const all = this.entries();
    if (count >= 0) {
      const picked = defaultRng.sample(all, Math.min(count, all.length));
      return withScores ? picked : picked.map(([m]) => m);
    }
    const out = [];
    for (let i = 0; i < -count && all.length; i++) out.push(defaultRng.pick(all));
    return withScores ? out : out.map(([m]) => m);
  }
  clone() {
    const z = new SortedSet();
    for (const [m, s] of this.entries()) z.add(s, m);
    return z;
  }
  static combine(sets, mode, weights = null, aggregate = "SUM") {
    const result = new SortedSet();
    const agg = (a, b) => aggregate === "MIN" ? Math.min(a, b) : aggregate === "MAX" ? Math.max(a, b) : a + b;
    if (mode === "union") {
      sets.forEach((set, idx) => {
        const w = weights ? weights[idx] : 1;
        for (const [m, s] of set.entries()) {
          const cur = result.score(m);
          result.add(cur === null ? s * w : agg(cur, s * w), m);
        }
      });
    } else if (mode === "inter") {
      if (sets.length === 0) return result;
      const [first, ...rest] = sets;
      for (const [m, s] of first.entries()) {
        let total = s * (weights ? weights[0] : 1);
        let ok = true;
        rest.forEach((set, i) => {
          const other = set.score(m);
          if (other === null) ok = false;
          else total = agg(total, other * (weights ? weights[i + 1] : 1));
        });
        if (ok) result.add(total, m);
      }
    } else if (mode === "diff") {
      if (sets.length === 0) return result;
      const [first, ...rest] = sets;
      for (const [m, s] of first.entries()) {
        if (rest.every((set) => !set.has(m))) result.add(s, m);
      }
    }
    return result;
  }
}
function scoreIn(score, min, max) {
  if (min.exclusive ? score <= min.value : score < min.value) return false;
  if (max.exclusive ? score >= max.value : score > max.value) return false;
  return true;
}
function lexIn(member, min, max) {
  if (!min.minusInf) {
    const c = compareStrings(member, min.value);
    if (min.exclusive ? c <= 0 : c < 0) return false;
  }
  if (!max.plusInf) {
    const c = compareStrings(member, max.value);
    if (max.exclusive ? c >= 0 : c > 0) return false;
  }
  return true;
}
export function parseStreamId(id, allowStar = false) {
  const s = String(id);
  if (allowStar && s === "*") return { ms: null, seq: null, auto: true };
  if (s === "-") return { ms: 0, seq: 0 };
  if (s === "+") return { ms: Number.MAX_SAFE_INTEGER, seq: Number.MAX_SAFE_INTEGER };
  if (s === "$") return { ms: null, seq: null, dollar: true };
  if (s === ">") return { ms: null, seq: null, greater: true };
  const parts = s.split("-");
  if (parts.length === 1) {
    if (!/^\d+$/.test(parts[0])) return null;
    return { ms: Number(parts[0]), seq: 0, seqOmitted: true };
  }
  if (parts.length !== 2) return null;
  if (!/^\d+$/.test(parts[0])) return null;
  if (parts[1] === "*" && allowStar) return { ms: Number(parts[0]), seq: null, autoSeq: true };
  if (!/^\d+$/.test(parts[1])) return null;
  return { ms: Number(parts[0]), seq: Number(parts[1]) };
}
export function formatStreamId(id) { return `${id.ms}-${id.seq}`; }
export function compareStreamId(a, b) {
  if (a.ms !== b.ms) return a.ms < b.ms ? -1 : 1;
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return 0;
}
export class StreamGroup {
  constructor(name, lastDeliveredId) {
    this.name = name;
    this.lastDeliveredId = lastDeliveredId;
    this.consumers = new Map();
    this.pending = new Map();
    this.entriesRead = null;
    this.lag = null;
    this.createdAt = Date.now();
  }
  ensureConsumer(name) {
    let c = this.consumers.get(name);
    if (!c) {
      c = { name, seenTime: Date.now(), activeTime: Date.now(), pending: new Set() };
      this.consumers.set(name, c);
    }
    c.seenTime = Date.now();
    c.activeTime = Date.now();
    return c;
  }
}
export class StreamLog {
  constructor() {
    this.entries = [];
    this.groups = new Map();
    this.lastId = { ms: 0, seq: 0 };
    this.maxDeletedId = { ms: 0, seq: 0 };
    this.entriesAdded = 0;
    this.firstId = null;
  }
  get length() { return this.entries.length; }
  nextId(requested, now = Date.now()) {
    if (!requested || requested.auto) {
      const ms = Math.max(now, this.lastId.ms);
      const seq = ms === this.lastId.ms ? this.lastId.seq + 1 : 0;
      if (ms === 0 && seq === 0) return { ms: 0, seq: 1 };
      return { ms, seq };
    }
    if (requested.autoSeq) {
      const seq = requested.ms === this.lastId.ms ? this.lastId.seq + 1 : 0;
      return { ms: requested.ms, seq };
    }
    return { ms: requested.ms, seq: requested.seq };
  }
  add(fields, requested = null, now = Date.now()) {
    const id = this.nextId(requested, now);
    if (compareStreamId(id, this.lastId) <= 0 && this.entriesAdded > 0) return null;
    if (id.ms === 0 && id.seq === 0) return null;
    const entry = { id, fields: [...fields] };
    this.entries.push(entry);
    this.lastId = id;
    if (!this.firstId) this.firstId = id;
    this.entriesAdded++;
    return entry;
  }
  findIndex(id) {
    let lo = 0;
    let hi = this.entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareStreamId(this.entries[mid].id, id) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  range(start, end, count = -1, reverse = false) {
    let list = this.entries.filter((e) => compareStreamId(e.id, start) >= 0 && compareStreamId(e.id, end) <= 0);
    if (reverse) list = list.reverse();
    if (count >= 0) list = list.slice(0, count);
    return list;
  }
  readAfter(id, count = -1) {
    const idx = this.findIndex({ ms: id.ms, seq: id.seq + 1 });
    let list = this.entries.slice(idx);
    if (count >= 0) list = list.slice(0, count);
    return list;
  }
  delete(ids) {
    let removed = 0;
    const wanted = new Set(ids.map(formatStreamId));
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => !wanted.has(formatStreamId(e.id)));
    removed = before - this.entries.length;
    this.firstId = this.entries.length ? this.entries[0].id : null;
    return removed;
  }
  trimMaxLen(maxLen, approximate = false) {
    if (this.entries.length <= maxLen) return 0;
    let remove = this.entries.length - maxLen;
    if (approximate) remove = Math.floor(remove / 100) * 100;
    if (remove <= 0) return 0;
    const removedEntries = this.entries.splice(0, remove);
    if (removedEntries.length) this.maxDeletedId = removedEntries[removedEntries.length - 1].id;
    this.firstId = this.entries.length ? this.entries[0].id : null;
    return remove;
  }
  trimMinId(minId, approximate = false) {
    const idx = this.findIndex(minId);
    let remove = idx;
    if (approximate) remove = Math.floor(remove / 100) * 100;
    if (remove <= 0) return 0;
    const removedEntries = this.entries.splice(0, remove);
    if (removedEntries.length) this.maxDeletedId = removedEntries[removedEntries.length - 1].id;
    this.firstId = this.entries.length ? this.entries[0].id : null;
    return remove;
  }
  createGroup(name, startId, mkstream = false) {
    if (this.groups.has(name)) return false;
    let last = startId;
    if (startId && startId.dollar) last = { ...this.lastId };
    const group = new StreamGroup(name, last || { ms: 0, seq: 0 });
    this.groups.set(name, group);
    return true;
  }
  destroyGroup(name) { return this.groups.delete(name); }
  readGroup(groupName, consumerName, id, count = -1, noack = false, now = Date.now()) {
    const group = this.groups.get(groupName);
    if (!group) return null;
    const consumer = group.ensureConsumer(consumerName);
    let list;
    if (id && id.greater) {
      list = this.readAfter(group.lastDeliveredId, count);
      if (list.length) group.lastDeliveredId = { ...list[list.length - 1].id };
      if (!noack) {
        for (const entry of list) {
          const key = formatStreamId(entry.id);
          group.pending.set(key, {
            id: entry.id, consumer: consumerName, deliveryTime: now, deliveryCount: 1,
          });
          consumer.pending.add(key);
        }
      }
    } else {
      const startId = id || { ms: 0, seq: 0 };
      list = [];
      for (const [key, pel] of group.pending) {
        if (pel.consumer !== consumerName) continue;
        if (compareStreamId(pel.id, startId) <= 0) continue;
        const entry = this.entries[this.findIndex(pel.id)];
        if (entry && formatStreamId(entry.id) === key) list.push(entry);
        else list.push({ id: pel.id, fields: null });
        if (count >= 0 && list.length >= count) break;
      }
      list.sort((a, b) => compareStreamId(a.id, b.id));
    }
    return list;
  }
  ack(groupName, ids) {
    const group = this.groups.get(groupName);
    if (!group) return 0;
    let acked = 0;
    for (const id of ids) {
      const key = formatStreamId(id);
      const pel = group.pending.get(key);
      if (pel) {
        group.pending.delete(key);
        const consumer = group.consumers.get(pel.consumer);
        if (consumer) consumer.pending.delete(key);
        acked++;
      }
    }
    return acked;
  }
  pendingSummary(groupName) {
    const group = this.groups.get(groupName);
    if (!group) return null;
    const pels = [...group.pending.values()].sort((a, b) => compareStreamId(a.id, b.id));
    const byConsumer = new Map();
    for (const pel of pels) byConsumer.set(pel.consumer, (byConsumer.get(pel.consumer) || 0) + 1);
    return {
      count: pels.length,
      minId: pels.length ? formatStreamId(pels[0].id) : null,
      maxId: pels.length ? formatStreamId(pels[pels.length - 1].id) : null,
      consumers: [...byConsumer.entries()].map(([name, count]) => [name, String(count)]),
    };
  }
  pendingRange(groupName, start, end, count, consumerName = null, idleMs = null, now = Date.now()) {
    const group = this.groups.get(groupName);
    if (!group) return null;
    let list = [...group.pending.values()]
      .filter((p) => compareStreamId(p.id, start) >= 0 && compareStreamId(p.id, end) <= 0)
      .filter((p) => !consumerName || p.consumer === consumerName)
      .filter((p) => idleMs === null || now - p.deliveryTime >= idleMs)
      .sort((a, b) => compareStreamId(a.id, b.id));
    if (count >= 0) list = list.slice(0, count);
    return list.map((p) => [formatStreamId(p.id), p.consumer, now - p.deliveryTime, p.deliveryCount]);
  }
  claim(groupName, consumerName, minIdle, ids, options = {}, now = Date.now()) {
    const group = this.groups.get(groupName);
    if (!group) return null;
    const consumer = group.ensureConsumer(consumerName);
    const out = [];
    for (const id of ids) {
      const key = formatStreamId(id);
      let pel = group.pending.get(key);
      if (!pel && options.force) {
        pel = { id, consumer: consumerName, deliveryTime: now, deliveryCount: 0 };
        group.pending.set(key, pel);
      }
      if (!pel) continue;
      if (now - pel.deliveryTime < minIdle && !options.force) continue;
      const old = group.consumers.get(pel.consumer);
      if (old) old.pending.delete(key);
      pel.consumer = consumerName;
      pel.deliveryTime = options.idle !== undefined ? now - options.idle : now;
      pel.deliveryCount = options.retryCount !== undefined ? options.retryCount : pel.deliveryCount + 1;
      consumer.pending.add(key);
      if (options.justId) out.push(key);
      else {
        const entry = this.entries[this.findIndex(id)];
        out.push(entry && formatStreamId(entry.id) === key ? entry : { id, fields: null });
      }
    }
    return out;
  }
  autoclaim(groupName, consumerName, minIdle, start, count = 100, justId = false, now = Date.now()) {
    const group = this.groups.get(groupName);
    if (!group) return null;
    const pels = [...group.pending.values()]
      .filter((p) => compareStreamId(p.id, start) >= 0)
      .sort((a, b) => compareStreamId(a.id, b.id));
    const slice = pels.slice(0, count);
    const next = pels.length > count ? formatStreamId(pels[count].id) : "0-0";
    const ids = slice.filter((p) => now - p.deliveryTime >= minIdle).map((p) => p.id);
    const claimed = this.claim(groupName, consumerName, minIdle, ids, { justId }, now) || [];
    const deleted = [];
    for (const pel of slice) {
      const entry = this.entries[this.findIndex(pel.id)];
      if (!entry || formatStreamId(entry.id) !== formatStreamId(pel.id)) deleted.push(formatStreamId(pel.id));
    }
    return { next, claimed, deleted };
  }
  setGroupId(groupName, id, entriesRead = null) {
    const group = this.groups.get(groupName);
    if (!group) return false;
    group.lastDeliveredId = id && id.dollar ? { ...this.lastId } : id;
    if (entriesRead !== null) group.entriesRead = entriesRead;
    return true;
  }
  clone() {
    const s = new StreamLog();
    s.entries = this.entries.map((e) => ({ id: { ...e.id }, fields: [...e.fields] }));
    s.lastId = { ...this.lastId };
    s.maxDeletedId = { ...this.maxDeletedId };
    s.entriesAdded = this.entriesAdded;
    s.firstId = this.firstId ? { ...this.firstId } : null;
    for (const [name, g] of this.groups) {
      const ng = new StreamGroup(name, { ...g.lastDeliveredId });
      ng.entriesRead = g.entriesRead;
      for (const [cn, c] of g.consumers) ng.consumers.set(cn, { ...c, pending: new Set(c.pending) });
      for (const [k, p] of g.pending) ng.pending.set(k, { ...p, id: { ...p.id } });
      s.groups.set(name, ng);
    }
    return s;
  }
}
export class CountMinSketch {
  constructor(width = 2048, depth = 4) {
    this.width = width;
    this.depth = depth;
    this.counters = Array.from({ length: depth }, () => new Uint32Array(width));
    this.total = 0;
    this.sampleSize = width * 10;
    this.sinceReset = 0;
  }
  hashes(key) {
    const h1 = fnv1a(key);
    const h2 = murmur3(key, 0x9747b28c);
    const out = [];
    for (let i = 0; i < this.depth; i++) out.push(((h1 + i * h2) >>> 0) % this.width);
    return out;
  }
  add(key, count = 1) {
    const hs = this.hashes(key);
    for (let i = 0; i < this.depth; i++) {
      const idx = hs[i];
      if (this.counters[i][idx] < 0xffffffff) this.counters[i][idx] += count;
    }
    this.total += count;
    this.sinceReset += count;
    if (this.sinceReset >= this.sampleSize) this.age();
  }
  estimate(key) {
    const hs = this.hashes(key);
    let min = Infinity;
    for (let i = 0; i < this.depth; i++) min = Math.min(min, this.counters[i][hs[i]]);
    return min === Infinity ? 0 : min;
  }
  age() {
    for (let i = 0; i < this.depth; i++) {
      for (let j = 0; j < this.width; j++) this.counters[i][j] >>= 1;
    }
    this.sinceReset = 0;
    this.total >>= 1;
  }
  reset() {
    for (const row of this.counters) row.fill(0);
    this.total = 0;
    this.sinceReset = 0;
  }
  merge(other) {
    if (other.width !== this.width || other.depth !== this.depth) return false;
    for (let i = 0; i < this.depth; i++) {
      for (let j = 0; j < this.width; j++) this.counters[i][j] += other.counters[i][j];
    }
    return true;
  }
}
export class HyperLogLog {
  constructor(p = 14) {
    this.p = clamp(p, 4, 18);
    this.m = 1 << this.p;
    this.registers = new Uint8Array(this.m);
  }
  add(value) {
    const h = murmur3(String(value), 0x1234abcd);
    const idx = h >>> (32 - this.p);
    const w = (h << this.p) >>> 0;
    let rank = 1;
    let mask = 0x80000000;
    while (rank <= 32 - this.p && (w & mask) === 0) { rank++; mask >>>= 1; }
    if (rank > this.registers[idx]) { this.registers[idx] = rank; return 1; }
    return 0;
  }
  count() {
    const m = this.m;
    let alpha;
    if (m === 16) alpha = 0.673;
    else if (m === 32) alpha = 0.697;
    else if (m === 64) alpha = 0.709;
    else alpha = 0.7213 / (1 + 1.079 / m);
    let sum = 0;
    let zeros = 0;
    for (let i = 0; i < m; i++) {
      sum += Math.pow(2, -this.registers[i]);
      if (this.registers[i] === 0) zeros++;
    }
    let estimate = alpha * m * m / sum;
    if (estimate <= 2.5 * m && zeros > 0) estimate = m * Math.log(m / zeros);
    else if (estimate > (1 / 30) * Math.pow(2, 32)) {
      estimate = -Math.pow(2, 32) * Math.log(1 - estimate / Math.pow(2, 32));
    }
    return Math.round(estimate);
  }
  merge(other) {
    if (other.m !== this.m) return false;
    for (let i = 0; i < this.m; i++) {
      if (other.registers[i] > this.registers[i]) this.registers[i] = other.registers[i];
    }
    return true;
  }
  toBuffer() { return Buffer.from(this.registers); }
  static fromBuffer(buf, p = 14) {
    const h = new HyperLogLog(p);
    h.registers.set(buf.subarray(0, h.m));
    return h;
  }
  toString() { return "HYLL" + Buffer.from(this.registers).toString("binary"); }
  clone() {
    const h = new HyperLogLog(this.p);
    h.registers.set(this.registers);
    return h;
  }
}
export class BloomFilter {
  constructor(bits = 8192, hashes = 7) {
    this.bits = bits;
    this.hashes = hashes;
    this.data = new Uint8Array(Math.ceil(bits / 8));
    this.inserted = 0;
  }
  positions(key) {
    const h1 = fnv1a(key);
    const h2 = murmur3(key, 99) || 1;
    const out = [];
    for (let i = 0; i < this.hashes; i++) out.push(((h1 + i * h2) >>> 0) % this.bits);
    return out;
  }
  add(key) {
    let changed = false;
    for (const pos of this.positions(key)) {
      const byte = pos >> 3;
      const mask = 1 << (pos & 7);
      if ((this.data[byte] & mask) === 0) changed = true;
      this.data[byte] |= mask;
    }
    if (changed) this.inserted++;
    return changed;
  }
  has(key) {
    for (const pos of this.positions(key)) {
      if ((this.data[pos >> 3] & (1 << (pos & 7))) === 0) return false;
    }
    return true;
  }
  clear() { this.data.fill(0); this.inserted = 0; }
  falsePositiveRate() {
    const ratio = this.inserted * this.hashes / this.bits;
    return Math.pow(1 - Math.exp(-ratio), this.hashes);
  }
}
export class RadixTrie {
  constructor() { this.root = { children: new Map(), terminal: false, key: null }; this.size = 0; }
  insert(key) {
    let node = this.root;
    for (const ch of String(key)) {
      if (!node.children.has(ch)) node.children.set(ch, { children: new Map(), terminal: false, key: null });
      node = node.children.get(ch);
    }
    if (!node.terminal) { node.terminal = true; node.key = String(key); this.size++; return true; }
    return false;
  }
  has(key) {
    let node = this.root;
    for (const ch of String(key)) {
      node = node.children.get(ch);
      if (!node) return false;
    }
    return node.terminal;
  }
  delete(key) {
    const stack = [];
    let node = this.root;
    for (const ch of String(key)) {
      const next = node.children.get(ch);
      if (!next) return false;
      stack.push([node, ch, next]);
      node = next;
    }
    if (!node.terminal) return false;
    node.terminal = false;
    node.key = null;
    this.size--;
    for (let i = stack.length - 1; i >= 0; i--) {
      const [parent, ch, child] = stack[i];
      if (!child.terminal && child.children.size === 0) parent.children.delete(ch);
      else break;
    }
    return true;
  }
  keysWithPrefix(prefix, limit = -1) {
    let node = this.root;
    for (const ch of String(prefix)) {
      node = node.children.get(ch);
      if (!node) return [];
    }
    const out = [];
    const walk = (n) => {
      if (limit >= 0 && out.length >= limit) return;
      if (n.terminal) out.push(n.key);
      for (const child of n.children.values()) walk(child);
    };
    walk(node);
    return out;
  }
  clear() { this.root = { children: new Map(), terminal: false, key: null }; this.size = 0; }
}
export function setUnion(sets) {
  const out = new Set();
  for (const s of sets) for (const v of s) out.add(v);
  return out;
}
export function setInter(sets) {
  if (sets.length === 0) return new Set();
  const sorted = [...sets].sort((a, b) => a.size - b.size);
  const out = new Set();
  for (const v of sorted[0]) if (sorted.every((s) => s.has(v))) out.add(v);
  return out;
}
export function setDiff(sets) {
  if (sets.length === 0) return new Set();
  const out = new Set(sets[0]);
  for (let i = 1; i < sets.length; i++) for (const v of sets[i]) out.delete(v);
  return out;
}
export function hashToFlat(map) {
  const out = [];
  for (const [k, v] of map) out.push(k, v);
  return out;
}
export function estimateValueSize(type, value) {
  if (type === "string") return 32 + Buffer.byteLength(String(value));
  if (type === "hash") {
    let n = 64;
    for (const [k, v] of value) n += 32 + Buffer.byteLength(k) + Buffer.byteLength(String(v));
    return n;
  }
  if (type === "list") {
    let n = 64;
    for (const v of value.toArray()) n += 24 + Buffer.byteLength(String(v));
    return n;
  }
  if (type === "set") {
    let n = 64;
    for (const v of value) n += 32 + Buffer.byteLength(String(v));
    return n;
  }
  if (type === "zset") {
    let n = 96;
    for (const [m] of value.entries()) n += 56 + Buffer.byteLength(m);
    return n;
  }
  if (type === "stream") {
    let n = 128;
    for (const e of value.entries) {
      n += 48;
      for (const f of e.fields) n += 16 + Buffer.byteLength(String(f));
    }
    return n;
  }
  if (type === "hll") return 64 + value.m;
  return 64;
}
export function cloneValue(type, value) {
  if (type === "string") return String(value);
  if (type === "hash") return new Map(value);
  if (type === "list") return value.clone();
  if (type === "set") return new Set(value);
  if (type === "zset") return value.clone();
  if (type === "stream") return value.clone();
  if (type === "hll") return value.clone();
  return value;
}
export function valueLength(type, value) {
  if (type === "string") return Buffer.byteLength(String(value));
  if (type === "hash" || type === "set") return value.size;
  if (type === "list" || type === "stream") return value.length;
  if (type === "zset") return value.size;
  return 0;
}
export function encodingOf(type, value) {
  if (type === "string") {
    if (/^-?\d+$/.test(String(value)) && String(value).length <= 20) return "int";
    return String(value).length <= 44 ? "embstr" : "raw";
  }
  if (type === "hash") return value.size <= 128 ? "listpack" : "hashtable";
  if (type === "list") return "listpack";
  if (type === "set") {
    for (const v of value) if (!/^-?\d+$/.test(String(v))) return value.size <= 128 ? "listpack" : "hashtable";
    return "intset";
  }
  if (type === "zset") return value.size <= 128 ? "listpack" : "skiplist";
  if (type === "stream") return "stream";
  return "raw";
}
