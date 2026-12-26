import { casemap } from "./parser.mjs";
export class HistoryBuffer {
  constructor(options = {}) {
    this.capacity = options.capacity ?? 500;
    this.entries = [];
    this.nextId = 1;
  }
  push(entry) {
    const stored = {
      id: this.nextId,
      time: entry.time ?? 0,
      from: entry.from ?? "",
      target: entry.target ?? "",
      command: entry.command ?? "PRIVMSG",
      text: entry.text ?? "",
      tags: entry.tags ?? {},
    };
    this.nextId += 1;
    this.entries.push(stored);
    while (this.entries.length > this.capacity) {
      this.entries.shift();
    }
    return stored;
  }
  get size() {
    return this.entries.length;
  }
  all() {
    return [...this.entries];
  }
  latest(limit = 50) {
    if (limit <= 0) {
      return [];
    }
    return this.entries.slice(-limit);
  }
  before(idOrTime, limit = 50, byTime = false) {
    const filtered = this.entries.filter((entry) => {
      return byTime ? entry.time < idOrTime : entry.id < idOrTime;
    });
    return limit > 0 ? filtered.slice(-limit) : [];
  }
  after(idOrTime, limit = 50, byTime = false) {
    const filtered = this.entries.filter((entry) => {
      return byTime ? entry.time > idOrTime : entry.id > idOrTime;
    });
    return limit > 0 ? filtered.slice(0, limit) : [];
  }
  between(start, end, limit = 100) {
    const filtered = this.entries.filter((entry) => entry.id > start && entry.id < end);
    return filtered.slice(0, limit);
  }
  around(id, limit = 50) {
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index === -1) {
      return [];
    }
    const half = Math.floor(limit / 2);
    const start = Math.max(0, index - half);
    return this.entries.slice(start, start + limit);
  }
  search(query, options = {}) {
    const needle = String(query ?? "").toLowerCase();
    const limit = options.limit ?? 50;
    const from = options.from ? casemap(options.from) : null;
    const results = [];
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const entry = this.entries[i];
      if (from && casemap(entry.from) !== from) {
        continue;
      }
      if (needle && !entry.text.toLowerCase().includes(needle)) {
        continue;
      }
      results.push(entry);
      if (results.length >= limit) {
        break;
      }
    }
    return results.reverse();
  }
  clear() {
    const count = this.entries.length;
    this.entries.length = 0;
    return count;
  }
  pruneOlderThan(time) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.time >= time);
    return before - this.entries.length;
  }
  stats() {
    const byFrom = {};
    for (const entry of this.entries) {
      byFrom[entry.from] = (byFrom[entry.from] ?? 0) + 1;
    }
    return {
      size: this.entries.length,
      capacity: this.capacity,
      nextId: this.nextId,
      oldestId: this.entries[0]?.id ?? null,
      newestId: this.entries.at(-1)?.id ?? null,
      byFrom,
    };
  }
}
export class ChannelHistoryStore {
  constructor(options = {}) {
    this.capacityPerChannel = options.capacityPerChannel ?? 500;
    this.buffers = new Map();
    this.privateBuffers = new Map();
  }
  bufferFor(channel) {
    const key = casemap(channel);
    if (!this.buffers.has(key)) {
      this.buffers.set(key, new HistoryBuffer({ capacity: this.capacityPerChannel }));
    }
    return this.buffers.get(key);
  }
  record(channel, entry) {
    return this.bufferFor(channel).push({ ...entry, target: channel });
  }
  recordPrivate(from, to, entry) {
    const key = [casemap(from), casemap(to)].sort().join("|");
    if (!this.privateBuffers.has(key)) {
      this.privateBuffers.set(key, new HistoryBuffer({ capacity: this.capacityPerChannel }));
    }
    return this.privateBuffers.get(key).push({ ...entry, from, target: to });
  }
  latest(channel, limit = 50) {
    return this.bufferFor(channel).latest(limit);
  }
  query(channel, subcommand, args = []) {
    const buffer = this.bufferFor(channel);
    const verb = String(subcommand ?? "LATEST").toUpperCase();
    const limit = clampLimit(args.at(-1));
    if (verb === "LATEST") {
      const marker = args[0] ?? "*";
      if (marker === "*") {
        return buffer.latest(limit);
      }
      return buffer.after(parseMarker(marker), limit, isTimeMarker(marker));
    }
    if (verb === "BEFORE") {
      const marker = args[0] ?? "*";
      if (marker === "*") {
        return buffer.latest(limit);
      }
      return buffer.before(parseMarker(marker), limit, isTimeMarker(marker));
    }
    if (verb === "AFTER") {
      const marker = args[0] ?? "*";
      if (marker === "*") {
        return [];
      }
      return buffer.after(parseMarker(marker), limit, isTimeMarker(marker));
    }
    if (verb === "AROUND") {
      return buffer.around(parseMarker(args[0] ?? "0"), limit);
    }
    if (verb === "BETWEEN") {
      return buffer.between(parseMarker(args[0] ?? "0"), parseMarker(args[1] ?? "0"), limit);
    }
    return [];
  }
  search(channel, query, options = {}) {
    return this.bufferFor(channel).search(query, options);
  }
  forgetChannel(channel) {
    return this.buffers.delete(casemap(channel));
  }
  channelNames() {
    return [...this.buffers.keys()];
  }
  totalEntries() {
    let total = 0;
    for (const buffer of this.buffers.values()) {
      total += buffer.size;
    }
    for (const buffer of this.privateBuffers.values()) {
      total += buffer.size;
    }
    return total;
  }
  snapshot() {
    const out = {};
    for (const [key, buffer] of this.buffers) {
      out[key] = buffer.stats();
    }
    return out;
  }
}
export function clampLimit(value, fallback = 50, max = 500) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    return fallback;
  }
  return Math.min(number, max);
}
export function parseMarker(marker) {
  const value = String(marker ?? "");
  if (value.startsWith("msgid=")) {
    return Number(value.slice(6)) || 0;
  }
  if (value.startsWith("timestamp=")) {
    const parsed = Date.parse(value.slice(10));
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  const number = Number(value);
  return Number.isNaN(number) ? 0 : number;
}
export function isTimeMarker(marker) {
  return String(marker ?? "").startsWith("timestamp=");
}
export function formatHistoryEntry(entry, serverTimeTag = true) {
  const tags = {};
  if (serverTimeTag) {
    tags.time = new Date(entry.time).toISOString();
  }
  tags.msgid = String(entry.id);
  return {
    tags,
    prefix: entry.from,
    command: entry.command,
    params: [entry.target, entry.text],
  };
}
export class SeenTracker {
  constructor() {
    this.seen = new Map();
  }
  mark(nick, channel, id) {
    const key = `${casemap(nick)}|${casemap(channel)}`;
    const previous = this.seen.get(key) ?? 0;
    if (id > previous) {
      this.seen.set(key, id);
      return id;
    }
    return previous;
  }
  lastSeen(nick, channel) {
    return this.seen.get(`${casemap(nick)}|${casemap(channel)}`) ?? 0;
  }
  unreadCount(nick, channel, buffer) {
    const last = this.lastSeen(nick, channel);
    return buffer.all().filter((entry) => entry.id > last).length;
  }
  forget(nick) {
    const prefix = `${casemap(nick)}|`;
    for (const key of [...this.seen.keys()]) {
      if (key.startsWith(prefix)) {
        this.seen.delete(key);
      }
    }
  }
}
