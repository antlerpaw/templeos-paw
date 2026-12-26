import { VirtualClock } from "./clock.mjs";
export const LOG_LEVELS = Object.freeze({
  emerg: 0,
  alert: 1,
  crit: 2,
  err: 3,
  warning: 4,
  notice: 5,
  info: 6,
  debug: 7,
});
export const LEVEL_NAMES = Object.freeze(
  Object.entries(LOG_LEVELS).sort((a, b) => a[1] - b[1]).map(([name]) => name),
);
export class JournalError extends Error {
  constructor(message, code = "EJOURNAL") {
    super(message);
    this.name = "JournalError";
    this.code = code;
  }
}
export function levelValue(level) {
  if (typeof level === "number") {
    if (!Number.isInteger(level) || level < 0 || level > 7) {
      throw new JournalError(`bad log level: ${level}`, "EINVAL");
    }
    return level;
  }
  const aliases = { error: "err", warn: "warning", fatal: "emerg", trace: "debug" };
  const name = aliases[String(level).toLowerCase()] ?? String(level).toLowerCase();
  if (!(name in LOG_LEVELS)) throw new JournalError(`unknown log level: ${level}`, "EINVAL");
  return LOG_LEVELS[name];
}
export function levelName(value) {
  const name = LEVEL_NAMES[levelValue(value)];
  if (!name) throw new JournalError(`bad log level: ${value}`, "EINVAL");
  return name;
}
function estimateBytes(entry) {
  let size = 64 + entry.message.length * 2;
  for (const [key, value] of Object.entries(entry.fields)) {
    size += key.length * 2 + String(value).length * 2 + 8;
  }
  return size;
}
export class Journal {
  #clock;
  #entries = [];
  #archives = [];
  #seq = 0;
  #maxEntries;
  #maxBytes;
  #maxArchives;
  #minLevel;
  #sinks = new Map();
  #nextSinkId = 1;
  #dropped = 0;
  #bootId;
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) {
      throw new JournalError("Journal needs a VirtualClock", "EINVAL");
    }
    this.#clock = clock;
    this.#maxEntries = options.maxEntries ?? 10000;
    this.#maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
    this.#maxArchives = options.maxArchives ?? 4;
    this.#minLevel = options.minLevel === undefined ? 7 : levelValue(options.minLevel);
    this.#bootId = options.bootId ?? "boot-1";
    if (this.#maxEntries <= 0 || this.#maxBytes <= 0 || this.#maxArchives < 0) {
      throw new JournalError("journal limits must be positive", "EINVAL");
    }
  }
  get size() {
    return this.#entries.length;
  }
  get dropped() {
    return this.#dropped;
  }
  get bootId() {
    return this.#bootId;
  }
  setMinLevel(level) {
    this.#minLevel = levelValue(level);
    return LEVEL_NAMES[this.#minLevel];
  }
  get minLevel() {
    return LEVEL_NAMES[this.#minLevel];
  }
  log(level, message, fields = {}) {
    const value = levelValue(level);
    if (value > this.#minLevel) {
      this.#dropped += 1;
      return null;
    }
    if (typeof message !== "string" || message === "") {
      throw new JournalError("message must be a non-empty string", "EINVAL");
    }
    const cleanFields = {};
    for (const [key, fieldValue] of Object.entries(fields ?? {})) {
      const normalized = key.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
      cleanFields[normalized] =
        fieldValue === null || ["string", "number", "boolean"].includes(typeof fieldValue)
          ? fieldValue
          : JSON.stringify(fieldValue);
    }
    const entry = {
      seq: ++this.#seq,
      cursor: `s=${this.#seq};b=${this.#bootId}`,
      time: this.#clock.now(),
      level: value,
      levelName: LEVEL_NAMES[value],
      message,
      fields: cleanFields,
      unit: cleanFields.UNIT ?? cleanFields._SYSTEMD_UNIT ?? null,
      pid: cleanFields.PID ?? cleanFields._PID ?? null,
    };
    entry.bytes = estimateBytes(entry);
    this.#entries.push(entry);
    this.#forward(entry);
    this.#enforceLimits();
    return this.#copy(entry);
  }
  emerg(message, fields) { return this.log("emerg", message, fields); }
  alert(message, fields) { return this.log("alert", message, fields); }
  crit(message, fields) { return this.log("crit", message, fields); }
  err(message, fields) { return this.log("err", message, fields); }
  warning(message, fields) { return this.log("warning", message, fields); }
  notice(message, fields) { return this.log("notice", message, fields); }
  info(message, fields) { return this.log("info", message, fields); }
  debug(message, fields) { return this.log("debug", message, fields); }
  #copy(entry) {
    return { ...entry, fields: { ...entry.fields } };
  }
  #totalBytes(entries = this.#entries) {
    return entries.reduce((sum, entry) => sum + entry.bytes, 0);
  }
  #enforceLimits() {
    while (
      this.#entries.length > this.#maxEntries ||
      this.#totalBytes() > this.#maxBytes
    ) {
      if (this.#entries.length <= 1) break;
      this.rotate(Math.max(1, Math.floor(this.#entries.length / 2)));
    }
  }
  rotate(count = null) {
    if (this.#entries.length === 0) return null;
    const take = count === null ? this.#entries.length : Math.min(count, this.#entries.length);
    const moved = this.#entries.splice(0, take);
    const archive = {
      id: this.#archives.length ? this.#archives[this.#archives.length - 1].id + 1 : 1,
      fromSeq: moved[0].seq,
      toSeq: moved[moved.length - 1].seq,
      fromTime: moved[0].time,
      toTime: moved[moved.length - 1].time,
      entries: moved,
      bytes: this.#totalBytes(moved),
      rotatedAt: this.#clock.now(),
    };
    this.#archives.push(archive);
    while (this.#archives.length > this.#maxArchives) {
      const evicted = this.#archives.shift();
      this.#dropped += evicted.entries.length;
    }
    return this.#archiveSummary(archive);
  }
  #archiveSummary(archive) {
    return {
      id: archive.id,
      fromSeq: archive.fromSeq,
      toSeq: archive.toSeq,
      fromTime: archive.fromTime,
      toTime: archive.toTime,
      count: archive.entries.length,
      bytes: archive.bytes,
      rotatedAt: archive.rotatedAt,
    };
  }
  archives() {
    return this.#archives.map((archive) => this.#archiveSummary(archive));
  }
  vacuum(options = {}) {
    const maxAgeMs = options.maxAgeMs ?? null;
    const keepArchives = options.keepArchives ?? null;
    let removedEntries = 0;
    let removedArchives = 0;
    if (maxAgeMs !== null) {
      const cutoff = this.#clock.now() - maxAgeMs;
      const before = this.#archives.length;
      this.#archives = this.#archives.filter((archive) => {
        if (archive.toTime < cutoff) {
          removedEntries += archive.entries.length;
          return false;
        }
        return true;
      });
      removedArchives += before - this.#archives.length;
      const kept = this.#entries.filter((entry) => entry.time >= cutoff);
      removedEntries += this.#entries.length - kept.length;
      this.#entries = kept;
    }
    if (keepArchives !== null) {
      while (this.#archives.length > keepArchives) {
        const evicted = this.#archives.shift();
        removedEntries += evicted.entries.length;
        removedArchives += 1;
      }
    }
    this.#dropped += removedEntries;
    return { removedEntries, removedArchives };
  }
  #allEntries(includeArchives) {
    if (!includeArchives) return [...this.#entries];
    const archived = this.#archives.flatMap((archive) => archive.entries);
    return [...archived, ...this.#entries].sort((a, b) => a.seq - b.seq);
  }
  query(filter = {}) {
    const includeArchives = filter.includeArchives ?? false;
    let result = this.#allEntries(includeArchives);
    if (filter.level !== undefined) {
      const max = levelValue(filter.level);
      result = result.filter((entry) => entry.level <= max);
    }
    if (filter.minLevel !== undefined) {
      const min = levelValue(filter.minLevel);
      result = result.filter((entry) => entry.level >= min);
    }
    if (filter.unit !== undefined) {
      const units = Array.isArray(filter.unit) ? filter.unit : [filter.unit];
      result = result.filter((entry) => units.includes(entry.unit));
    }
    if (filter.pid !== undefined) {
      result = result.filter((entry) => entry.pid === filter.pid);
    }
    if (filter.since !== undefined) {
      result = result.filter((entry) => entry.time >= filter.since);
    }
    if (filter.until !== undefined) {
      result = result.filter((entry) => entry.time <= filter.until);
    }
    if (filter.afterSeq !== undefined) {
      result = result.filter((entry) => entry.seq > filter.afterSeq);
    }
    if (filter.bootId !== undefined) {
      result = result.filter(() => filter.bootId === this.#bootId);
    }
    if (filter.contains !== undefined) {
      const needle = String(filter.contains).toLowerCase();
      result = result.filter((entry) => entry.message.toLowerCase().includes(needle));
    }
    if (filter.regex !== undefined) {
      const regex = filter.regex instanceof RegExp ? filter.regex : new RegExp(filter.regex);
      result = result.filter((entry) => regex.test(entry.message));
    }
    if (filter.fields !== undefined) {
      for (const [key, expected] of Object.entries(filter.fields)) {
        const normalized = key.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
        result = result.filter((entry) => String(entry.fields[normalized]) === String(expected));
      }
    }
    if (filter.reverse) result.reverse();
    const offset = filter.offset ?? 0;
    if (offset > 0) result = result.slice(offset);
    if (filter.limit !== undefined) result = result.slice(0, filter.limit);
    return result.map((entry) => this.#copy(entry));
  }
  tail(count = 20, filter = {}) {
    const all = this.query({ ...filter, reverse: false });
    return all.slice(Math.max(0, all.length - count));
  }
  head(count = 20, filter = {}) {
    return this.query({ ...filter, limit: count });
  }
  cursorFor(seq) {
    return `s=${seq};b=${this.#bootId}`;
  }
  parseCursor(cursor) {
    const match = /^s=(\d+);b=(.+)$/.exec(String(cursor));
    if (!match) throw new JournalError(`bad cursor: ${cursor}`, "EINVAL");
    return { seq: Number(match[1]), bootId: match[2] };
  }
  sinceCursor(cursor, filter = {}) {
    const parsed = this.parseCursor(cursor);
    if (parsed.bootId !== this.#bootId) return [];
    return this.query({ ...filter, afterSeq: parsed.seq, includeArchives: true });
  }
  follow(listener, filter = {}) {
    if (typeof listener !== "function") {
      throw new JournalError("follow listener must be a function", "EINVAL");
    }
    const sinkId = this.addSink((entry) => {
      const matched = this.query({ ...filter, afterSeq: entry.seq - 1, limit: 1 });
      if (matched.length && matched[0].seq === entry.seq) listener(this.#copy(entry));
    });
    return () => this.removeSink(sinkId);
  }
  addSink(handler, options = {}) {
    if (typeof handler !== "function") {
      throw new JournalError("sink handler must be a function", "EINVAL");
    }
    const id = this.#nextSinkId++;
    this.#sinks.set(id, {
      id,
      handler,
      name: options.name ?? `sink-${id}`,
      maxLevel: options.maxLevel === undefined ? 7 : levelValue(options.maxLevel),
      unit: options.unit ?? null,
      forwarded: 0,
      failures: 0,
      lastError: null,
    });
    return id;
  }
  removeSink(id) {
    return this.#sinks.delete(id);
  }
  sinks() {
    return [...this.#sinks.values()].map((sink) => ({
      id: sink.id,
      name: sink.name,
      maxLevel: LEVEL_NAMES[sink.maxLevel],
      unit: sink.unit,
      forwarded: sink.forwarded,
      failures: sink.failures,
      lastError: sink.lastError,
    }));
  }
  #forward(entry) {
    for (const sink of this.#sinks.values()) {
      if (entry.level > sink.maxLevel) continue;
      if (sink.unit !== null && entry.unit !== sink.unit) continue;
      try {
        sink.handler(this.#copy(entry));
        sink.forwarded += 1;
      } catch (error) {
        sink.failures += 1;
        sink.lastError = String(error?.message ?? error);
      }
    }
  }
  stats() {
    const byLevel = {};
    for (const name of LEVEL_NAMES) byLevel[name] = 0;
    const byUnit = {};
    for (const entry of this.#allEntries(true)) {
      byLevel[entry.levelName] += 1;
      const unit = entry.unit ?? "(none)";
      byUnit[unit] = (byUnit[unit] ?? 0) + 1;
    }
    return {
      entries: this.#entries.length,
      archivedEntries: this.#archives.reduce((sum, a) => sum + a.entries.length, 0),
      archives: this.#archives.length,
      bytes: this.#totalBytes(),
      archivedBytes: this.#archives.reduce((sum, a) => sum + a.bytes, 0),
      dropped: this.#dropped,
      lastSeq: this.#seq,
      byLevel,
      byUnit,
      minLevel: this.minLevel,
      bootId: this.#bootId,
    };
  }
  formatEntry(entry, style = "short") {
    const date = new Date(entry.time).toISOString();
    if (style === "json") return JSON.stringify(entry);
    if (style === "verbose") {
      const lines = [`${date} [${entry.levelName}] ${entry.message}`];
      for (const [key, value] of Object.entries(entry.fields)) {
        lines.push(`    ${key}=${value}`);
      }
      return lines.join("\n");
    }
    if (style === "cat") return entry.message;
    const unit = entry.unit ? `${entry.unit}` : "-";
    const pid = entry.pid !== null && entry.pid !== undefined ? `[${entry.pid}]` : "";
    return `${date} ${unit}${pid}: ${entry.message}`;
  }
  exportText(filter = {}, style = "short") {
    return this.query(filter).map((entry) => this.formatEntry(entry, style)).join("\n");
  }
  verify() {
    const all = this.#allEntries(true);
    const problems = [];
    for (let i = 1; i < all.length; i += 1) {
      if (all[i].seq <= all[i - 1].seq) problems.push(`seq out of order at ${all[i].seq}`);
      if (all[i].time < all[i - 1].time) problems.push(`time goes backwards at seq ${all[i].seq}`);
    }
    const seen = new Set();
    for (const entry of all) {
      if (seen.has(entry.seq)) problems.push(`duplicate seq ${entry.seq}`);
      seen.add(entry.seq);
    }
    return { ok: problems.length === 0, problems, checked: all.length };
  }
  clear() {
    const count = this.#entries.length;
    this.#entries = [];
    return count;
  }
}
export class LogForwarder {
  #journal;
  #queue = [];
  #capacity;
  #batchSize;
  #destination;
  #sent = 0;
  #dropped = 0;
  #sinkId;
  #connected = true;
  constructor(journal, destination, options = {}) {
    if (!(journal instanceof Journal)) throw new JournalError("needs a Journal", "EINVAL");
    if (typeof destination !== "function") throw new JournalError("destination must be a function", "EINVAL");
    this.#journal = journal;
    this.#destination = destination;
    this.#capacity = options.capacity ?? 1000;
    this.#batchSize = options.batchSize ?? 50;
    this.#sinkId = journal.addSink((entry) => this.#enqueue(entry), {
      name: options.name ?? "forwarder",
      maxLevel: options.maxLevel ?? "debug",
      unit: options.unit ?? null,
    });
  }
  #enqueue(entry) {
    if (this.#queue.length >= this.#capacity) {
      this.#queue.shift();
      this.#dropped += 1;
    }
    this.#queue.push(entry);
    if (this.#connected && this.#queue.length >= this.#batchSize) this.flush();
  }
  get pending() {
    return this.#queue.length;
  }
  get connected() {
    return this.#connected;
  }
  disconnect() {
    this.#connected = false;
  }
  reconnect() {
    this.#connected = true;
    return this.flush();
  }
  flush() {
    if (!this.#connected || this.#queue.length === 0) return 0;
    const batch = this.#queue.splice(0, this.#queue.length);
    try {
      this.#destination(batch);
      this.#sent += batch.length;
      return batch.length;
    } catch (error) {
      this.#queue.unshift(...batch);
      throw error;
    }
  }
  stats() {
    return {
      pending: this.#queue.length,
      sent: this.#sent,
      dropped: this.#dropped,
      connected: this.#connected,
      capacity: this.#capacity,
      batchSize: this.#batchSize,
    };
  }
  close() {
    this.flush();
    return this.#journal.removeSink(this.#sinkId);
  }
}
export class RateLimiter {
  #clock;
  #burst;
  #intervalMs;
  #buckets = new Map();
  #suppressed = 0;
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new JournalError("needs a VirtualClock", "EINVAL");
    this.#clock = clock;
    this.#burst = options.burst ?? 20;
    this.#intervalMs = options.intervalMs ?? 10000;
  }
  allow(key) {
    const now = this.#clock.now();
    let bucket = this.#buckets.get(key);
    if (!bucket || now - bucket.windowStart >= this.#intervalMs) {
      bucket = { windowStart: now, count: 0 };
      this.#buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count <= this.#burst) return true;
    this.#suppressed += 1;
    return false;
  }
  suppressedCount() {
    return this.#suppressed;
  }
  reset(key = null) {
    if (key === null) this.#buckets.clear();
    else this.#buckets.delete(key);
  }
  status(key) {
    const bucket = this.#buckets.get(key);
    if (!bucket) return { count: 0, burst: this.#burst, windowStart: null };
    return { count: bucket.count, burst: this.#burst, windowStart: bucket.windowStart };
  }
}
