import { crc32, deepClone, hashHex } from "./rng.mjs";
export class Snapshot {
  constructor({ lastIncludedIndex, lastIncludedTerm, lastIncludedHash, data, members }) {
    if (!Number.isInteger(lastIncludedIndex) || lastIncludedIndex < 0) throw new RangeError("snapshot index");
    if (!Number.isInteger(lastIncludedTerm) || lastIncludedTerm < 0) throw new RangeError("snapshot term");
    this.lastIncludedIndex = lastIncludedIndex;
    this.lastIncludedTerm = lastIncludedTerm;
    this.lastIncludedHash = lastIncludedHash ?? hashHex(`snapshot:${lastIncludedIndex}:${lastIncludedTerm}`);
    this.data = String(data ?? "");
    this.members = members ? [...members] : [];
    this.checksum = crc32(this.data);
    this.createdForIndex = lastIncludedIndex;
  }
  byteLength() {
    return this.data.length;
  }
  verify() {
    return crc32(this.data) === this.checksum;
  }
  chunks(chunkSize = 1024) {
    if (!Number.isInteger(chunkSize) || chunkSize < 16) throw new RangeError("chunk size");
    const result = [];
    if (this.data.length === 0) {
      result.push(this.chunkAt(0, chunkSize));
      return result;
    }
    for (let offset = 0; offset < this.data.length; offset += chunkSize) {
      result.push(this.chunkAt(offset, chunkSize));
    }
    return result;
  }
  chunkAt(offset, chunkSize = 1024) {
    const slice = this.data.slice(offset, offset + chunkSize);
    return {
      lastIncludedIndex: this.lastIncludedIndex,
      lastIncludedTerm: this.lastIncludedTerm,
      lastIncludedHash: this.lastIncludedHash,
      members: [...this.members],
      offset,
      data: slice,
      done: offset + slice.length >= this.data.length,
      totalLength: this.data.length,
      checksum: this.checksum,
      chunkChecksum: crc32(slice),
    };
  }
  serialize() {
    return JSON.stringify({
      lastIncludedIndex: this.lastIncludedIndex,
      lastIncludedTerm: this.lastIncludedTerm,
      lastIncludedHash: this.lastIncludedHash,
      members: this.members,
      data: this.data,
      checksum: this.checksum,
    });
  }
  static deserialize(text) {
    const data = typeof text === "string" ? JSON.parse(text) : deepClone(text);
    const snapshot = new Snapshot(data);
    if (data.checksum !== undefined && snapshot.checksum !== data.checksum) {
      throw new Error("snapshot checksum mismatch");
    }
    return snapshot;
  }
  summary() {
    return {
      lastIncludedIndex: this.lastIncludedIndex,
      lastIncludedTerm: this.lastIncludedTerm,
      bytes: this.byteLength(),
      members: [...this.members],
      checksum: this.checksum.toString(16),
    };
  }
}
export class SnapshotAssembler {
  constructor() {
    this.reset();
  }
  reset() {
    this.meta = null;
    this.buffer = "";
    this.nextOffset = 0;
    this.complete = false;
  }
  accept(chunk) {
    if (crc32(chunk.data) !== chunk.chunkChecksum) {
      return { ok: false, reason: "chunk-checksum", expectedOffset: this.nextOffset };
    }
    if (!this.meta || this.meta.lastIncludedIndex !== chunk.lastIncludedIndex || chunk.offset === 0) {
      if (chunk.offset !== 0) return { ok: false, reason: "missing-first-chunk", expectedOffset: 0 };
      this.meta = {
        lastIncludedIndex: chunk.lastIncludedIndex,
        lastIncludedTerm: chunk.lastIncludedTerm,
        lastIncludedHash: chunk.lastIncludedHash,
        members: [...(chunk.members ?? [])],
        totalLength: chunk.totalLength,
        checksum: chunk.checksum,
      };
      this.buffer = "";
      this.nextOffset = 0;
      this.complete = false;
    }
    if (chunk.offset < this.nextOffset) {
      return { ok: true, duplicate: true, expectedOffset: this.nextOffset, complete: this.complete };
    }
    if (chunk.offset > this.nextOffset) {
      return { ok: false, reason: "gap", expectedOffset: this.nextOffset };
    }
    this.buffer += chunk.data;
    this.nextOffset += chunk.data.length;
    if (chunk.done) {
      if (this.buffer.length !== this.meta.totalLength) {
        return { ok: false, reason: "length-mismatch", expectedOffset: this.nextOffset };
      }
      if (crc32(this.buffer) !== this.meta.checksum) {
        const meta = this.meta;
        this.reset();
        return { ok: false, reason: "snapshot-checksum", expectedOffset: 0, meta };
      }
      this.complete = true;
    }
    return { ok: true, duplicate: false, expectedOffset: this.nextOffset, complete: this.complete };
  }
  build() {
    if (!this.complete || !this.meta) throw new Error("snapshot not complete");
    return new Snapshot({
      lastIncludedIndex: this.meta.lastIncludedIndex,
      lastIncludedTerm: this.meta.lastIncludedTerm,
      lastIncludedHash: this.meta.lastIncludedHash,
      members: this.meta.members,
      data: this.buffer,
    });
  }
  progress() {
    if (!this.meta) return { received: 0, total: 0, fraction: 0 };
    const total = this.meta.totalLength;
    return { received: this.nextOffset, total, fraction: total === 0 ? 1 : this.nextOffset / total };
  }
}
export class SnapshotStore {
  constructor(keep = 3) {
    this.keep = keep;
    this.snapshots = [];
  }
  put(snapshot) {
    const existing = this.snapshots.findIndex((item) => item.lastIncludedIndex === snapshot.lastIncludedIndex);
    if (existing >= 0) this.snapshots[existing] = snapshot;
    else this.snapshots.push(snapshot);
    this.snapshots.sort((a, b) => a.lastIncludedIndex - b.lastIncludedIndex);
    while (this.snapshots.length > this.keep) this.snapshots.shift();
    return snapshot;
  }
  latest() {
    return this.snapshots.length ? this.snapshots[this.snapshots.length - 1] : null;
  }
  atOrBefore(index) {
    let best = null;
    for (const snapshot of this.snapshots) {
      if (snapshot.lastIncludedIndex <= index) best = snapshot;
    }
    return best;
  }
  summaries() {
    return this.snapshots.map((snapshot) => snapshot.summary());
  }
}
export function shouldSnapshot(logLength, threshold, lastApplied, snapshotIndex) {
  if (!(threshold > 0)) return false;
  return logLength >= threshold && lastApplied > snapshotIndex;
}
export function snapshotDistance(snapshot, log) {
  if (!snapshot) return Infinity;
  return log.lastIndex() - snapshot.lastIncludedIndex;
}
