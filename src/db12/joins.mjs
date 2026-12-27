import { ValidationError } from "./errors.mjs";
import { clone, getPath, stableStringify } from "./util.mjs";
import { parseDuration } from "./util.mjs";

function keyOf(event, extractor) {
  if (typeof extractor === "function") return extractor(event);
  if (typeof extractor === "string") return getPath(event, extractor);
  return event.key ?? event.id;
}
function tsOf(event, extractor) {
  if (typeof extractor === "function") return extractor(event);
  if (typeof extractor === "string") return getPath(event, extractor);
  return event.timestamp ?? event.ts ?? event.eventTime ?? 0;
}
export class StreamStreamJoin {
  constructor(options = {}) {
    this.leftKey = options.leftKey ?? options.key;
    this.rightKey = options.rightKey ?? options.key;
    this.leftTime = options.leftTime;
    this.rightTime = options.rightTime;
    this.lowerBound = parseDuration(options.lowerBound ?? options.before ?? 0);
    this.upperBound = parseDuration(options.upperBound ?? options.after ?? 0);
    if (options.window !== undefined) {
      this.lowerBound = parseDuration(options.window);
      this.upperBound = parseDuration(options.window);
    }
    this.joinType = options.joinType ?? "inner";
    if (!["inner", "left", "right", "outer"].includes(this.joinType)) {
      throw new ValidationError(`invalid joinType ${this.joinType}`);
    }
    this.leftBuffer = new Map();
    this.rightBuffer = new Map();
    this.stats = { leftSeen: 0, rightSeen: 0, matched: 0, expiredLeft: 0, expiredRight: 0 };
    this.watermark = -Infinity;
  }
  _buffer(map, key, event, ts) {
    const ks = stableStringify(key);
    if (!map.has(ks)) map.set(ks, { key: clone(key), events: [] });
    const entry = { event: clone(event), ts, matched: false };
    map.get(ks).events.push(entry);
    return entry;
  }
  _candidates(map, key) {
    const bucket = map.get(stableStringify(key));
    return bucket ? bucket.events : [];
  }
  onLeft(event) {
    const key = keyOf(event, this.leftKey);
    const ts = tsOf(event, this.leftTime);
    this.stats.leftSeen++;
    const self = this._buffer(this.leftBuffer, key, event, ts);
    const outputs = [];
    for (const right of this._candidates(this.rightBuffer, key)) {
      if (right.ts >= ts - this.lowerBound && right.ts <= ts + this.upperBound) {
        self.matched = true;
        right.matched = true;
        this.stats.matched++;
        outputs.push({ key: clone(key), left: clone(event), right: clone(right.event), leftTime: ts, rightTime: right.ts });
      }
    }
    return outputs;
  }
  onRight(event) {
    const key = keyOf(event, this.rightKey);
    const ts = tsOf(event, this.rightTime);
    this.stats.rightSeen++;
    const self = this._buffer(this.rightBuffer, key, event, ts);
    const outputs = [];
    for (const left of this._candidates(this.leftBuffer, key)) {
      if (ts >= left.ts - this.lowerBound && ts <= left.ts + this.upperBound) {
        self.matched = true;
        left.matched = true;
        this.stats.matched++;
        outputs.push({ key: clone(key), left: clone(left.event), right: clone(event), leftTime: left.ts, rightTime: ts });
      }
    }
    return outputs;
  }
  advanceWatermark(watermark) {
    this.watermark = Math.max(this.watermark, watermark);
    const outputs = [];
    const expire = (map, side, otherBound) => {
      for (const [ks, bucket] of map) {
        const remaining = [];
        for (const entry of bucket.events) {
          const expiry = entry.ts + otherBound;
          if (this.watermark > expiry) {
            if (!entry.matched) {
              if (side === "left" && (this.joinType === "left" || this.joinType === "outer")) {
                outputs.push({ key: clone(bucket.key), left: clone(entry.event), right: null, leftTime: entry.ts, rightTime: null });
              }
              if (side === "right" && (this.joinType === "right" || this.joinType === "outer")) {
                outputs.push({ key: clone(bucket.key), left: null, right: clone(entry.event), leftTime: null, rightTime: entry.ts });
              }
            }
            if (side === "left") this.stats.expiredLeft++;
            else this.stats.expiredRight++;
          } else {
            remaining.push(entry);
          }
        }
        if (remaining.length === 0) map.delete(ks);
        else bucket.events = remaining;
      }
    };
    expire(this.leftBuffer, "left", this.upperBound);
    expire(this.rightBuffer, "right", this.lowerBound);
    return outputs;
  }
  bufferedCounts() {
    let left = 0;
    let right = 0;
    for (const bucket of this.leftBuffer.values()) left += bucket.events.length;
    for (const bucket of this.rightBuffer.values()) right += bucket.events.length;
    return { left, right };
  }
  snapshot() {
    const dump = (map) => [...map.values()].map((b) => ({ key: clone(b.key), events: clone(b.events) }));
    return { left: dump(this.leftBuffer), right: dump(this.rightBuffer), stats: { ...this.stats }, watermark: this.watermark };
  }
  restore(snap) {
    const load = (rows) => {
      const map = new Map();
      for (const row of rows ?? []) map.set(stableStringify(row.key), { key: clone(row.key), events: clone(row.events) });
      return map;
    };
    this.leftBuffer = load(snap.left);
    this.rightBuffer = load(snap.right);
    this.stats = { ...this.stats, ...snap.stats };
    this.watermark = snap.watermark ?? -Infinity;
    return this;
  }
  clear() {
    this.leftBuffer.clear();
    this.rightBuffer.clear();
  }
}
export class StreamTableJoin {
  constructor(table, options = {}) {
    this.table = table;
    this.key = options.key;
    this.joinType = options.joinType ?? "left";
    if (!["inner", "left"].includes(this.joinType)) throw new ValidationError("stream-table joinType must be inner|left");
    this.select = options.select ?? null;
    this.stats = { seen: 0, matched: 0, unmatched: 0 };
  }
  _lookup(key) {
    if (this.table instanceof Map) {
      if (this.table.has(key)) return this.table.get(key);
      return this.table.get(stableStringify(key));
    }
    if (typeof this.table.get === "function") return this.table.get(key);
    if (this.table && typeof this.table === "object") return this.table[key];
    return undefined;
  }
  onEvent(event) {
    this.stats.seen++;
    const key = keyOf(event, this.key);
    const row = this._lookup(key);
    if (row === undefined || row === null) {
      this.stats.unmatched++;
      if (this.joinType === "inner") return null;
      return { key: clone(key), event: clone(event), table: null, matched: false };
    }
    this.stats.matched++;
    const projected = this.select ? this.select(clone(row), clone(event)) : clone(row);
    return { key: clone(key), event: clone(event), table: projected, matched: true };
  }
  joinAll(events) {
    const out = [];
    for (const event of events) {
      const joined = this.onEvent(event);
      if (joined !== null) out.push(joined);
    }
    return out;
  }
}
export class TemporalTable {
  constructor(options = {}) {
    this.key = options.key;
    this.time = options.time;
    this.versions = new Map();
    this.stats = { puts: 0, lookups: 0, hits: 0 };
  }
  put(row) {
    const key = keyOf(row, this.key);
    const ts = tsOf(row, this.time);
    const ks = stableStringify(key);
    if (!this.versions.has(ks)) this.versions.set(ks, { key: clone(key), rows: [] });
    const bucket = this.versions.get(ks);
    bucket.rows.push({ ts, row: clone(row) });
    bucket.rows.sort((a, b) => a.ts - b.ts);
    this.stats.puts++;
    return bucket.rows.length;
  }
  asOf(key, timestamp) {
    this.stats.lookups++;
    const bucket = this.versions.get(stableStringify(key));
    if (!bucket) return null;
    let best = null;
    for (const entry of bucket.rows) {
      if (entry.ts <= timestamp) best = entry;
      else break;
    }
    if (best) this.stats.hits++;
    return best ? clone(best.row) : null;
  }
  latest(key) { return this.asOf(key, Infinity); }
  history(key) {
    const bucket = this.versions.get(stableStringify(key));
    return bucket ? bucket.rows.map((e) => ({ ts: e.ts, row: clone(e.row) })) : [];
  }
  prune(beforeTimestamp) {
    let removed = 0;
    for (const bucket of this.versions.values()) {
      const keepFrom = bucket.rows.findIndex((e) => e.ts > beforeTimestamp);
      if (keepFrom === -1) {
        const last = bucket.rows[bucket.rows.length - 1];
        removed += Math.max(0, bucket.rows.length - 1);
        bucket.rows = last ? [last] : [];
      } else if (keepFrom > 1) {
        removed += keepFrom - 1;
        bucket.rows = bucket.rows.slice(keepFrom - 1);
      }
    }
    return removed;
  }
  keys() { return [...this.versions.values()].map((b) => clone(b.key)); }
  snapshot() {
    return { entries: [...this.versions.values()].map((b) => clone(b)) };
  }
  restore(snap) {
    this.versions.clear();
    for (const bucket of snap.entries ?? []) this.versions.set(stableStringify(bucket.key), clone(bucket));
    return this;
  }
}
export class TemporalJoin {
  constructor(temporalTable, options = {}) {
    this.table = temporalTable;
    this.key = options.key;
    this.time = options.time;
    this.joinType = options.joinType ?? "left";
    this.stats = { seen: 0, matched: 0 };
  }
  onEvent(event) {
    this.stats.seen++;
    const key = keyOf(event, this.key);
    const ts = tsOf(event, this.time);
    const row = this.table.asOf(key, ts);
    if (row === null && this.joinType === "inner") return null;
    if (row !== null) this.stats.matched++;
    return { key: clone(key), event: clone(event), table: row, eventTime: ts, matched: row !== null };
  }
}
export class ChangelogTable {
  constructor(options = {}) {
    this.key = options.key;
    this.rows = new Map();
    this.changelog = [];
    this.stats = { inserts: 0, updates: 0, deletes: 0 };
  }
  apply(change) {
    const op = change.op ?? (change.value === null ? "delete" : "upsert");
    const key = change.key ?? keyOf(change.value ?? change.row, this.key);
    const ks = stableStringify(key);
    const previous = this.rows.get(ks)?.row ?? null;
    if (op === "delete") {
      this.rows.delete(ks);
      this.stats.deletes++;
      this.changelog.push({ op: "delete", key: clone(key), previous: clone(previous), value: null });
      return { op, key, previous };
    }
    const value = clone(change.value ?? change.row ?? change);
    const isUpdate = previous !== null;
    this.rows.set(ks, { key: clone(key), row: value });
    if (isUpdate) this.stats.updates++;
    else this.stats.inserts++;
    const record = { op: isUpdate ? "update" : "insert", key: clone(key), previous: clone(previous), value: clone(value) };
    this.changelog.push(record);
    return clone(record);
  }
  get(key) {
    const entry = this.rows.get(stableStringify(key));
    return entry ? clone(entry.row) : undefined;
  }
  all() { return [...this.rows.values()].map((e) => clone(e.row)); }
  get size() { return this.rows.size; }
  drainChangelog() {
    const out = this.changelog;
    this.changelog = [];
    return out;
  }
  snapshot() { return { rows: [...this.rows.values()].map((e) => clone(e)) }; }
  restore(snap) {
    this.rows.clear();
    for (const entry of snap.rows ?? []) this.rows.set(stableStringify(entry.key), clone(entry));
    return this;
  }
}
export function hashJoin(left, right, options = {}) {
  const leftKey = options.leftKey ?? options.key;
  const rightKey = options.rightKey ?? options.key;
  const joinType = options.joinType ?? "inner";
  const index = new Map();
  for (const row of right) {
    const ks = stableStringify(keyOf(row, rightKey));
    if (!index.has(ks)) index.set(ks, []);
    index.get(ks).push(row);
  }
  const out = [];
  const matchedRight = new Set();
  for (const leftRow of left) {
    const key = keyOf(leftRow, leftKey);
    const matches = index.get(stableStringify(key)) ?? [];
    if (matches.length === 0) {
      if (joinType === "left" || joinType === "outer") out.push({ key: clone(key), left: clone(leftRow), right: null });
      continue;
    }
    for (const rightRow of matches) {
      matchedRight.add(rightRow);
      out.push({ key: clone(key), left: clone(leftRow), right: clone(rightRow) });
    }
  }
  if (joinType === "right" || joinType === "outer") {
    for (const rightRow of right) {
      if (!matchedRight.has(rightRow)) {
        out.push({ key: clone(keyOf(rightRow, rightKey)), left: null, right: clone(rightRow) });
      }
    }
  }
  return out;
}
export function intervalJoin(left, right, options = {}) {
  const join = new StreamStreamJoin(options);
  const events = [
    ...left.map((event) => ({ side: "left", event, ts: tsOf(event, options.leftTime) })),
    ...right.map((event) => ({ side: "right", event, ts: tsOf(event, options.rightTime) })),
  ].sort((a, b) => a.ts - b.ts);
  const out = [];
  for (const item of events) {
    if (item.side === "left") out.push(...join.onLeft(item.event));
    else out.push(...join.onRight(item.event));
  }
  out.push(...join.advanceWatermark(Infinity));
  return out;
}
export class LookupJoinCache {
  constructor(fetchFn, options = {}) {
    if (typeof fetchFn !== "function") throw new ValidationError("fetchFn must be a function");
    this.fetchFn = fetchFn;
    this.ttlMs = options.ttlMs ?? 60000;
    this.maxSize = options.maxSize ?? 1000;
    this.cache = new Map();
    this.clock = options.clock ?? (() => Date.now());
    this.stats = { hits: 0, misses: 0, fetches: 0 };
  }
  async lookup(key) {
    const ks = stableStringify(key);
    const cached = this.cache.get(ks);
    if (cached && this.clock() - cached.at < this.ttlMs) {
      this.stats.hits++;
      this.cache.delete(ks);
      this.cache.set(ks, cached);
      return clone(cached.value);
    }
    this.stats.misses++;
    this.stats.fetches++;
    const value = await this.fetchFn(key);
    this.cache.set(ks, { key: clone(key), value: clone(value), at: this.clock() });
    while (this.cache.size > this.maxSize) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }
    return clone(value);
  }
  invalidate(key) { return this.cache.delete(stableStringify(key)); }
  clear() { this.cache.clear(); }
}
