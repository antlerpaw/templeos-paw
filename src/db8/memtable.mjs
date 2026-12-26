import { SkipList } from "./skiplist.mjs";
import {
  compareInternal,
  compareKeys,
  estimateEntryBytes,
} from "./encoding.mjs";
export class MemTable {
  #list = new SkipList(compareInternal);
  #approxBytes = 0;
  #minSeq = Number.POSITIVE_INFINITY;
  #maxSeq = 0;
  #smallestKey = undefined;
  #largestKey = undefined;
  #counts = { put: 0, delete: 0, merge: 0 };
  constructor(id = 0) {
    this.id = id;
    this.createdAt = Date.now();
  }
  get size() {
    return this.#list.size;
  }
  get approxBytes() {
    return this.#approxBytes;
  }
  get isEmpty() {
    return this.#list.isEmpty;
  }
  get minSeq() {
    return this.#list.isEmpty ? 0 : this.#minSeq;
  }
  get maxSeq() {
    return this.#maxSeq;
  }
  get smallestKey() {
    return this.#smallestKey;
  }
  get largestKey() {
    return this.#largestKey;
  }
  get counts() {
    return { ...this.#counts };
  }
  add(entry) {
    const replaced = this.#list.insert(entry);
    if (replaced !== undefined) {
      this.#approxBytes -= estimateEntryBytes(replaced);
    }
    this.#approxBytes += estimateEntryBytes(entry);
    this.#minSeq = Math.min(this.#minSeq, entry.seq);
    this.#maxSeq = Math.max(this.#maxSeq, entry.seq);
    if (this.#smallestKey === undefined || compareKeys(entry.key, this.#smallestKey) < 0) {
      this.#smallestKey = entry.key;
    }
    if (this.#largestKey === undefined || compareKeys(entry.key, this.#largestKey) > 0) {
      this.#largestKey = entry.key;
    }
    if (entry.type === 1) this.#counts.put++;
    if (entry.type === 2) this.#counts.delete++;
    if (entry.type === 3) this.#counts.merge++;
    return entry;
  }
  versionsOf(key, snapshotSeq = Number.POSITIVE_INFINITY) {
    const versions = [];
    const probe = { key, seq: Number.MAX_SAFE_INTEGER };
    for (const entry of this.#list.entriesFrom(probe)) {
      if (entry.key !== key) break;
      if (entry.seq <= snapshotSeq) versions.push(entry);
    }
    return versions;
  }
  latestSeqOf(key) {
    const probe = { key, seq: Number.MAX_SAFE_INTEGER };
    const entry = this.#list.lowerBound(probe);
    if (entry === undefined || entry.key !== key) return 0;
    return entry.seq;
  }
  hasKey(key) {
    return this.latestSeqOf(key) !== 0;
  }
  *entries(fromKey = undefined) {
    if (fromKey === undefined) {
      yield* this.#list.entries();
      return;
    }
    const probe = { key: fromKey, seq: Number.MAX_SAFE_INTEGER };
    yield* this.#list.entriesFrom(probe);
  }
  toArray() {
    return this.#list.toArray();
  }
  clear() {
    this.#list.clear();
    this.#approxBytes = 0;
    this.#minSeq = Number.POSITIVE_INFINITY;
    this.#maxSeq = 0;
    this.#smallestKey = undefined;
    this.#largestKey = undefined;
    this.#counts = { put: 0, delete: 0, merge: 0 };
  }
  validate() {
    return this.#list.validate();
  }
  stats() {
    return {
      id: this.id,
      entries: this.size,
      approxBytes: this.#approxBytes,
      minSeq: this.minSeq,
      maxSeq: this.#maxSeq,
      smallestKey: this.#smallestKey,
      largestKey: this.#largestKey,
      counts: this.counts,
      skiplistHeight: this.#list.height,
      levelHistogram: this.#list.levelHistogram(),
    };
  }
}
export class MemTableQueue {
  #active;
  #immutable = [];
  #nextId = 1;
  constructor() {
    this.#active = new MemTable(this.#nextId++);
  }
  get active() {
    return this.#active;
  }
  get immutable() {
    return [...this.#immutable];
  }
  get all() {
    return [this.#active, ...this.#immutable];
  }
  rotate() {
    const frozen = this.#active;
    if (!frozen.isEmpty) this.#immutable.push(frozen);
    this.#active = new MemTable(this.#nextId++);
    return frozen;
  }
  dropImmutable(table) {
    const index = this.#immutable.indexOf(table);
    if (index >= 0) this.#immutable.splice(index, 1);
    return index >= 0;
  }
  totalBytes() {
    return this.all.reduce((sum, table) => sum + table.approxBytes, 0);
  }
  totalEntries() {
    return this.all.reduce((sum, table) => sum + table.size, 0);
  }
}
