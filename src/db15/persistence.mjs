export function crc32(text) {
  let crc = 0xffffffff;
  const source = String(text);
  for (let i = 0; i < source.length; i++) {
    crc ^= source.charCodeAt(i) & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const high = (source.charCodeAt(i) >> 8) & 0xff;
    if (high) {
      crc ^= high;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function checksumHex(text) {
  return crc32(text).toString(16).padStart(8, '0');
}
export class WriteAheadLog {
  constructor(options = {}) {
    this.entries = [];
    this.sequence = options.startSequence ?? 0;
    this.maxEntries = options.maxEntries ?? Infinity;
  }
  append(op, payload) {
    this.sequence++;
    const entry = {
      seq: this.sequence,
      op,
      payload,
      checksum: checksumHex(JSON.stringify({ op, payload, seq: this.sequence })),
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
    return entry;
  }
  appendIndex(doc) {
    return this.append('index', { doc });
  }
  appendDelete(id) {
    return this.append('delete', { id: String(id) });
  }
  appendUpdate(doc) {
    return this.append('update', { doc });
  }
  appendRefresh() {
    return this.append('refresh', {});
  }
  appendMerge() {
    return this.append('merge', {});
  }
  since(sequence) {
    return this.entries.filter((entry) => entry.seq > sequence);
  }
  verify() {
    const bad = [];
    for (const entry of this.entries) {
      const expected = checksumHex(JSON.stringify({
        op: entry.op,
        payload: entry.payload,
        seq: entry.seq,
      }));
      if (expected !== entry.checksum) bad.push(entry.seq);
    }
    return { ok: bad.length === 0, bad, checked: this.entries.length };
  }
  truncate(throughSequence) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.seq > throughSequence);
    return before - this.entries.length;
  }
  clear() {
    const count = this.entries.length;
    this.entries = [];
    return count;
  }
  serialize() {
    return this.entries.map((entry) => JSON.stringify(entry)).join('\n');
  }
  static deserialize(text) {
    const wal = new WriteAheadLog();
    const lines = String(text).split('\n').filter((line) => line.trim().length > 0);
    for (const line of lines) {
      const entry = JSON.parse(line);
      wal.entries.push(entry);
      wal.sequence = Math.max(wal.sequence, entry.seq);
    }
    const check = wal.verify();
    if (!check.ok) throw new Error(`WAL checksum mismatch at seq ${check.bad.join(',')}`);
    return wal;
  }
  replay(handlers) {
    let applied = 0;
    let skipped = 0;
    const sorted = [...this.entries].sort((a, b) => a.seq - b.seq);
    for (const entry of sorted) {
      const handler = handlers[entry.op];
      if (!handler) {
        skipped++;
        continue;
      }
      handler(entry.payload, entry);
      applied++;
    }
    return { applied, skipped, lastSequence: this.sequence };
  }
  stats() {
    const byOp = {};
    for (const entry of this.entries) byOp[entry.op] = (byOp[entry.op] ?? 0) + 1;
    return {
      entries: this.entries.length,
      sequence: this.sequence,
      byOp,
      bytes: this.serialize().length,
    };
  }
}
export function makeSnapshot(state) {
  const body = JSON.stringify(state);
  return {
    version: 1,
    createdSequence: state.walSequence ?? 0,
    checksum: checksumHex(body),
    body,
  };
}
export function verifySnapshot(snapshot) {
  if (!snapshot || snapshot.version !== 1) return { ok: false, reason: 'bad version' };
  const expected = checksumHex(snapshot.body);
  if (expected !== snapshot.checksum) {
    return { ok: false, reason: 'checksum mismatch', expected, actual: snapshot.checksum };
  }
  return { ok: true };
}
export function parseSnapshot(snapshot) {
  const check = verifySnapshot(snapshot);
  if (!check.ok) throw new Error(`snapshot invalid: ${check.reason}`);
  return JSON.parse(snapshot.body);
}
export function serializeSnapshot(snapshot) {
  return JSON.stringify(snapshot);
}
export function deserializeSnapshot(text) {
  const snapshot = JSON.parse(text);
  const check = verifySnapshot(snapshot);
  if (!check.ok) throw new Error(`snapshot invalid: ${check.reason}`);
  return snapshot;
}
export class SnapshotStore {
  constructor(options = {}) {
    this.snapshots = new Map();
    this.maxSnapshots = options.maxSnapshots ?? 5;
    this.counter = 0;
  }
  save(state, name) {
    this.counter++;
    const id = name ?? `snapshot-${this.counter}`;
    const snapshot = makeSnapshot(state);
    this.snapshots.set(id, snapshot);
    while (this.snapshots.size > this.maxSnapshots) {
      const oldest = this.snapshots.keys().next().value;
      this.snapshots.delete(oldest);
    }
    return { id, checksum: snapshot.checksum, sequence: snapshot.createdSequence };
  }
  load(id) {
    const snapshot = this.snapshots.get(id);
    if (!snapshot) return null;
    return parseSnapshot(snapshot);
  }
  list() {
    return [...this.snapshots.entries()].map(([id, snapshot]) => ({
      id,
      checksum: snapshot.checksum,
      sequence: snapshot.createdSequence,
      bytes: snapshot.body.length,
    }));
  }
  delete(id) {
    return this.snapshots.delete(id);
  }
  latest() {
    const entries = [...this.snapshots.keys()];
    if (entries.length === 0) return null;
    const id = entries[entries.length - 1];
    return { id, state: this.load(id) };
  }
}
export function diffSnapshots(before, after) {
  const beforeDocs = new Map((before?.docs ?? []).map((d) => [String(d.id), d]));
  const afterDocs = new Map((after?.docs ?? []).map((d) => [String(d.id), d]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [id, doc] of afterDocs) {
    if (!beforeDocs.has(id)) added.push(id);
    else if (JSON.stringify(beforeDocs.get(id)) !== JSON.stringify(doc)) changed.push(id);
  }
  for (const id of beforeDocs.keys()) {
    if (!afterDocs.has(id)) removed.push(id);
  }
  return { added, removed, changed };
}
export function compactWal(wal, snapshotSequence) {
  const removed = wal.truncate(snapshotSequence);
  return { removed, remaining: wal.entries.length, sequence: wal.sequence };
}
