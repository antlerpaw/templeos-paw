import { deepClone, hashHex, stableStringify } from "./rng.mjs";
export function entryHash(previousHash, entry) {
  const body = stableStringify({ index: entry.index, term: entry.term, type: entry.type, command: entry.command ?? null, members: entry.members ?? null });
  return hashHex(`${previousHash}|${body}`);
}
export function makeEntry(index, term, type, command = null, members = null) {
  const entry = { index, term, type, command: deepClone(command) };
  if (members) entry.members = [...members];
  entry.hash = "";
  return entry;
}
export class RaftLog {
  constructor() {
    this.snapshotIndex = 0;
    this.snapshotTerm = 0;
    this.snapshotHash = hashHex("raft-genesis");
    this.entries = [];
  }
  get length() {
    return this.entries.length;
  }
  lastIndex() {
    return this.snapshotIndex + this.entries.length;
  }
  lastTerm() {
    return this.entries.length ? this.entries[this.entries.length - 1].term : this.snapshotTerm;
  }
  firstIndex() {
    return this.snapshotIndex + 1;
  }
  hasIndex(index) {
    return index === this.snapshotIndex || (index > this.snapshotIndex && index <= this.lastIndex());
  }
  termAt(index) {
    if (index === 0) return 0;
    if (index === this.snapshotIndex) return this.snapshotTerm;
    if (index < this.snapshotIndex || index > this.lastIndex()) return null;
    return this.entries[index - this.snapshotIndex - 1].term;
  }
  entryAt(index) {
    if (index <= this.snapshotIndex || index > this.lastIndex()) return null;
    return this.entries[index - this.snapshotIndex - 1];
  }
  hashAt(index) {
    if (index === 0) return hashHex("raft-genesis");
    if (index === this.snapshotIndex) return this.snapshotHash;
    const entry = this.entryAt(index);
    return entry ? entry.hash : null;
  }
  entriesFrom(index, maxCount = Infinity) {
    const start = Math.max(index, this.firstIndex());
    if (start > this.lastIndex()) return [];
    const offset = start - this.snapshotIndex - 1;
    return this.entries.slice(offset, offset + maxCount).map((entry) => deepClone(entry));
  }
  entriesBetween(from, to) {
    const result = [];
    for (let index = Math.max(from, this.firstIndex()); index <= Math.min(to, this.lastIndex()); index++) {
      result.push(deepClone(this.entryAt(index)));
    }
    return result;
  }
  appendLocal(term, type, command = null, members = null) {
    const entry = makeEntry(this.lastIndex() + 1, term, type, command, members);
    entry.hash = entryHash(this.hashAt(this.lastIndex()), entry);
    this.entries.push(entry);
    return deepClone(entry);
  }
  checkConsistency(prevLogIndex, prevLogTerm) {
    if (prevLogIndex === 0) return { ok: prevLogTerm === 0, conflictIndex: 1, conflictTerm: null };
    if (prevLogIndex < this.snapshotIndex) return { ok: true, conflictIndex: null, conflictTerm: null, coveredBySnapshot: true };
    if (prevLogIndex > this.lastIndex()) {
      return { ok: false, conflictIndex: this.lastIndex() + 1, conflictTerm: null };
    }
    const term = this.termAt(prevLogIndex);
    if (term !== prevLogTerm) {
      let conflictIndex = prevLogIndex;
      while (conflictIndex > this.firstIndex() && this.termAt(conflictIndex - 1) === term) conflictIndex--;
      if (conflictIndex <= this.snapshotIndex) conflictIndex = this.snapshotIndex + 1;
      return { ok: false, conflictIndex, conflictTerm: term };
    }
    return { ok: true, conflictIndex: null, conflictTerm: null };
  }
  appendFromLeader(prevLogIndex, incoming) {
    let truncated = 0;
    let appended = 0;
    let overwritten = [];
    for (const raw of incoming) {
      const entry = deepClone(raw);
      if (entry.index <= this.snapshotIndex) continue;
      const existing = this.entryAt(entry.index);
      if (existing && existing.term === entry.term && existing.hash === entry.hash) continue;
      if (existing) {
        overwritten = this.entriesFrom(entry.index);
        truncated = overwritten.length;
        this.truncateFrom(entry.index);
      }
      if (entry.index !== this.lastIndex() + 1) {
        throw new Error(`log gap: appending ${entry.index} after ${this.lastIndex()}`);
      }
      entry.hash = entryHash(this.hashAt(this.lastIndex()), entry);
      this.entries.push(entry);
      appended++;
    }
    return { truncated, appended, overwritten, lastIndex: this.lastIndex() };
  }
  truncateFrom(index) {
    if (index <= this.snapshotIndex) throw new Error("cannot truncate into snapshot");
    if (index > this.lastIndex()) return [];
    const offset = index - this.snapshotIndex - 1;
    return this.entries.splice(offset);
  }
  isUpToDate(candidateLastTerm, candidateLastIndex) {
    const myTerm = this.lastTerm();
    if (candidateLastTerm !== myTerm) return candidateLastTerm > myTerm;
    return candidateLastIndex >= this.lastIndex();
  }
  latestConfig(initialMembers) {
    let members = [...initialMembers];
    let configIndex = 0;
    for (const entry of this.entries) {
      if (entry.type === "config" && entry.members) {
        members = [...entry.members];
        configIndex = entry.index;
      }
    }
    return { members, configIndex };
  }
  hasUncommittedConfig(commitIndex) {
    return this.entries.some((entry) => entry.type === "config" && entry.index > commitIndex);
  }
  compact(upToIndex) {
    if (upToIndex <= this.snapshotIndex) return false;
    if (upToIndex > this.lastIndex()) throw new Error("compact beyond log end");
    const term = this.termAt(upToIndex);
    const hash = this.hashAt(upToIndex);
    const drop = upToIndex - this.snapshotIndex;
    this.entries.splice(0, drop);
    this.snapshotIndex = upToIndex;
    this.snapshotTerm = term;
    this.snapshotHash = hash;
    return true;
  }
  installSnapshotMeta(index, term, hash) {
    if (index <= this.snapshotIndex) return false;
    const existingTerm = this.termAt(index);
    if (existingTerm === term) {
      const keepHash = this.hashAt(index);
      const drop = index - this.snapshotIndex;
      this.entries.splice(0, drop);
      this.snapshotIndex = index;
      this.snapshotTerm = term;
      this.snapshotHash = hash ?? keepHash;
      return true;
    }
    this.entries = [];
    this.snapshotIndex = index;
    this.snapshotTerm = term;
    this.snapshotHash = hash ?? hashHex(`snapshot:${index}:${term}`);
    return true;
  }
  verifyHashChain() {
    let previous = this.snapshotHash;
    let expectedIndex = this.snapshotIndex + 1;
    for (const entry of this.entries) {
      if (entry.index !== expectedIndex) return { ok: false, at: entry.index, reason: "index-gap" };
      if (entryHash(previous, entry) !== entry.hash) return { ok: false, at: entry.index, reason: "hash-mismatch" };
      previous = entry.hash;
      expectedIndex++;
    }
    return { ok: true, at: null, reason: null, headHash: previous };
  }
  countByType() {
    const counts = {};
    for (const entry of this.entries) counts[entry.type] = (counts[entry.type] ?? 0) + 1;
    return counts;
  }
  countByTerm() {
    const counts = {};
    for (const entry of this.entries) counts[entry.term] = (counts[entry.term] ?? 0) + 1;
    return counts;
  }
  findLastIndexOfTerm(term) {
    for (let index = this.lastIndex(); index > this.snapshotIndex; index--) {
      if (this.termAt(index) === term) return index;
      if (this.termAt(index) < term) return null;
    }
    return this.snapshotTerm === term ? this.snapshotIndex : null;
  }
  serialize() {
    return {
      snapshotIndex: this.snapshotIndex,
      snapshotTerm: this.snapshotTerm,
      snapshotHash: this.snapshotHash,
      entries: this.entries.map((entry) => deepClone(entry)),
    };
  }
  static deserialize(data) {
    const log = new RaftLog();
    log.snapshotIndex = data.snapshotIndex;
    log.snapshotTerm = data.snapshotTerm;
    log.snapshotHash = data.snapshotHash;
    log.entries = data.entries.map((entry) => deepClone(entry));
    const check = log.verifyHashChain();
    if (!check.ok) throw new Error(`deserialized log corrupt at ${check.at}: ${check.reason}`);
    return log;
  }
  clone() {
    return RaftLog.deserialize(this.serialize());
  }
  summary() {
    return {
      snapshotIndex: this.snapshotIndex,
      snapshotTerm: this.snapshotTerm,
      lastIndex: this.lastIndex(),
      lastTerm: this.lastTerm(),
      length: this.length,
      headHash: this.hashAt(this.lastIndex()),
      byType: this.countByType(),
    };
  }
}
export function logsMatchAt(logA, logB, index) {
  if (index === 0) return true;
  const termA = logA.termAt(index);
  const termB = logB.termAt(index);
  if (termA === null || termB === null) return false;
  if (termA !== termB) return false;
  const hashA = logA.hashAt(index);
  const hashB = logB.hashAt(index);
  if (hashA && hashB && index > Math.max(logA.snapshotIndex, logB.snapshotIndex)) return hashA === hashB;
  return true;
}
export function commonPrefixLength(logA, logB) {
  const limit = Math.min(logA.lastIndex(), logB.lastIndex());
  let index = Math.max(logA.snapshotIndex, logB.snapshotIndex);
  if (index > 0 && logA.termAt(index) !== logB.termAt(index)) {
    while (index > 0 && logA.termAt(index) !== logB.termAt(index)) index--;
    return index;
  }
  while (index < limit && logsMatchAt(logA, logB, index + 1)) index++;
  return index;
}
