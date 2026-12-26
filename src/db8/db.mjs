import fs from "node:fs";
import path from "node:path";
import { BlockCache } from "./block_cache.mjs";
import {
  DEFAULT_LEVEL_COUNT,
  mergeForCompaction,
  newCompactionStats,
  overlappingFiles,
  pickCompaction,
  planFullCompaction,
  scoreLevels,
} from "./compaction.mjs";
import {
  TYPE_DELETE,
  TYPE_MERGE,
  TYPE_PUT,
  estimateEntryBytes,
  formatFileId,
  rangeLowerBound,
  validateKey,
  validateValue,
} from "./encoding.mjs";
import {
  DbIterator,
  defaultMergeOperator,
  listAppendMergeOperator,
  numericAddMergeOperator,
  resolveVersions,
  scanResolved,
} from "./iterator.mjs";
import { Manifest, filesByLevel } from "./manifest.mjs";
import { MemTableQueue } from "./memtable.mjs";
import { TableBuilder, TableReader } from "./sstable.mjs";
import { WalWriter, inspectWal, recoverWal, truncateWalToValid } from "./wal.mjs";
import { WriteBatch } from "./write_batch.mjs";
export class TransactionConflict extends Error {
  constructor(key, startSeq, latestSeq) {
    super(`transaction conflict on ${key}: started at ${startSeq}, latest is ${latestSeq}`);
    this.name = "TransactionConflict";
    this.key = key;
    this.startSeq = startSeq;
    this.latestSeq = latestSeq;
  }
}
export class Snapshot {
  #onRelease;
  #released = false;
  constructor(seq, onRelease) {
    this.seq = seq;
    this.createdAt = Date.now();
    this.#onRelease = onRelease;
  }
  get released() {
    return this.#released;
  }
  release() {
    if (this.#released) return false;
    this.#released = true;
    this.#onRelease(this);
    return true;
  }
}
function resolveMergeOperator(option) {
  if (option === undefined || option === "append") return defaultMergeOperator;
  if (option === "numeric" || option === "add") return numericAddMergeOperator;
  if (option === "list") return listAppendMergeOperator(",");
  if (typeof option === "function") return option;
  throw new TypeError(`unknown merge operator: ${option}`);
}
export class Db8 {
  #dir;
  #options;
  #manifest;
  #memtables = new MemTableQueue();
  #levels = [];
  #wal = null;
  #walId = 0;
  #nextFileId = 1;
  #lastSeq = 0;
  #flushedSeq = 0;
  #snapshots = new Set();
  #cache;
  #mergeOperator;
  #closed = true;
  #compactPointers = {};
  #counters = {
    puts: 0,
    deletes: 0,
    merges: 0,
    gets: 0,
    getHits: 0,
    batches: 0,
    flushes: 0,
    userBytesWritten: 0,
    walBytesWritten: 0,
    iteratorScans: 0,
    transactionsCommitted: 0,
    transactionsAborted: 0,
  };
  #compactionStats = newCompactionStats();
  #recoveryInfo = null;
  constructor(dir, options = {}) {
    if (typeof dir !== "string" || dir.length === 0) {
      throw new TypeError("db directory must be a non-empty string");
    }
    this.#dir = dir;
    this.#options = {
      levelCount: options.levelCount ?? DEFAULT_LEVEL_COUNT,
      memtableSizeBytes: options.memtableSizeBytes ?? 1024 * 1024,
      blockSize: options.blockSize ?? 4096,
      restartInterval: options.restartInterval ?? 16,
      blockCacheBytes: options.blockCacheBytes ?? 8 * 1024 * 1024,
      bloomBitsPerKey: options.bloomBitsPerKey ?? 10,
      prefixLength: options.prefixLength ?? 0,
      l0Trigger: options.l0Trigger ?? 4,
      level1BaseBytes: options.level1BaseBytes ?? 1024 * 1024,
      levelMultiplier: options.levelMultiplier ?? 10,
      targetFileSize: options.targetFileSize ?? 2 * 1024 * 1024,
      compactionStyle: options.compactionStyle ?? "leveled",
      sizeTieredMinFiles: options.sizeTieredMinFiles ?? 4,
      sizeTieredRatio: options.sizeTieredRatio ?? 2,
      syncWal: options.syncWal ?? false,
      autoFlush: options.autoFlush ?? true,
      autoCompaction: options.autoCompaction ?? true,
      nowFn: options.nowFn ?? (() => Date.now()),
    };
    this.#mergeOperator = resolveMergeOperator(options.mergeOperator);
    this.#cache = new BlockCache(this.#options.blockCacheBytes);
    this.#manifest = new Manifest(dir);
  }
  static open(dir, options = {}) {
    const db = new Db8(dir, options);
    db.open();
    return db;
  }
  get dir() {
    return this.#dir;
  }
  get lastSeq() {
    return this.#lastSeq;
  }
  get closed() {
    return this.#closed;
  }
  get recoveryInfo() {
    return this.#recoveryInfo === null ? null : { ...this.#recoveryInfo };
  }
  #now() {
    return this.#options.nowFn();
  }
  #assertOpen() {
    if (this.#closed) throw new Error("database is closed");
  }
  #tablePath(fileId) {
    return path.join(this.#dir, `${formatFileId(fileId)}.sst`);
  }
  #walPath(walId) {
    return path.join(this.#dir, `wal-${formatFileId(walId)}.log`);
  }
  #allocFileId() {
    return this.#nextFileId++;
  }
  open() {
    if (!this.#closed) return this;
    fs.mkdirSync(this.#dir, { recursive: true });
    const state = this.#manifest.recover();
    this.#nextFileId = state.nextFileId;
    this.#lastSeq = state.lastSeq;
    this.#flushedSeq = state.flushedSeq;
    this.#walId = state.walId;
    const levelMetas = filesByLevel(state, this.#options.levelCount);
    this.#levels = levelMetas.map((metas) =>
      metas.map((meta) => ({ meta, reader: this.#openReader(meta) })),
    );
    this.#removeOrphans(state);
    if (this.#walId === 0) {
      this.#walId = this.#allocFileId();
      this.#manifest.append({ kind: "setWal", walId: this.#walId });
    }
    const walPath = this.#walPath(this.#walId);
    const recovered = recoverWal(walPath);
    let replayed = 0;
    let skippedFlushed = 0;
    for (const entry of recovered.entries) {
      if (entry.seq <= this.#flushedSeq) {
        skippedFlushed++;
        continue;
      }
      this.#memtables.active.add(entry);
      replayed++;
      this.#lastSeq = Math.max(this.#lastSeq, entry.seq);
    }
    if (recovered.corrupt) {
      truncateWalToValid(walPath, recovered.bytesRead);
    }
    this.#wal = new WalWriter(walPath, {
      append: true,
      sync: this.#options.syncWal,
    });
    this.#recoveryInfo = {
      manifestRecords: state.recordsReplayed,
      manifestCorruptRecords: state.corruptRecords,
      tablesLoaded: state.files.size,
      walRecords: recovered.recordsRead,
      walEntriesReplayed: replayed,
      walEntriesSkippedFlushed: skippedFlushed,
      walCorrupt: recovered.corrupt,
      walStopReason: recovered.stopReason,
      walBytesTruncated: recovered.bytesTruncated,
      lastSeq: this.#lastSeq,
    };
    this.#closed = false;
    return this;
  }
  #openReader(meta) {
    return new TableReader(path.join(this.#dir, meta.fileName), {
      fileId: meta.id,
      cache: this.#cache,
      prefixLength: this.#options.prefixLength,
    });
  }
  #removeOrphans(state) {
    const live = new Set([...state.files.values()].map((file) => file.fileName));
    for (const name of fs.readdirSync(this.#dir)) {
      if (name.endsWith(".sst") && !live.has(name)) {
        fs.rmSync(path.join(this.#dir, name), { force: true });
      }
      if (name.endsWith(".tmp")) {
        fs.rmSync(path.join(this.#dir, name), { force: true });
      }
      if (name.startsWith("wal-") && name !== `wal-${formatFileId(state.walId)}.log`) {
        if (state.walId !== 0) {
          fs.rmSync(path.join(this.#dir, name), { force: true });
        }
      }
    }
  }
  write(batch) {
    this.#assertOpen();
    const ops = batch instanceof WriteBatch ? batch.ops() : batch;
    if (!Array.isArray(ops)) throw new TypeError("write expects a WriteBatch");
    if (ops.length === 0) return this.#lastSeq;
    for (const op of ops) {
      validateKey(op.key);
      if (op.type !== TYPE_DELETE) validateValue(op.value ?? "");
    }
    const baseSeq = this.#lastSeq + 1;
    const walBytes = this.#wal.appendBatch(baseSeq, ops);
    this.#counters.walBytesWritten += walBytes;
    ops.forEach((op, index) => {
      const entry = {
        key: op.key,
        value: op.value ?? "",
        type: op.type,
        expireAt: op.expireAt ?? 0,
        seq: baseSeq + index,
      };
      this.#memtables.active.add(entry);
      this.#counters.userBytesWritten += estimateEntryBytes(entry);
      if (op.type === TYPE_PUT) this.#counters.puts++;
      if (op.type === TYPE_DELETE) this.#counters.deletes++;
      if (op.type === TYPE_MERGE) this.#counters.merges++;
    });
    this.#lastSeq = baseSeq + ops.length - 1;
    this.#counters.batches++;
    if (
      this.#options.autoFlush &&
      this.#memtables.active.approxBytes >= this.#options.memtableSizeBytes
    ) {
      this.flush();
    }
    return baseSeq;
  }
  put(key, value, options = {}) {
    const batch = new WriteBatch();
    let expireAt = options.expireAt ?? 0;
    if (options.ttlMs !== undefined) {
      if (!Number.isFinite(options.ttlMs) || options.ttlMs < 0) {
        throw new TypeError("ttlMs must be a non-negative number");
      }
      expireAt = Math.floor(this.#now() + options.ttlMs);
    }
    batch.put(key, value, { expireAt });
    return this.write(batch);
  }
  delete(key) {
    const batch = new WriteBatch();
    batch.delete(key);
    return this.write(batch);
  }
  merge(key, operand) {
    const batch = new WriteBatch();
    batch.merge(key, operand);
    return this.write(batch);
  }
  #snapshotSeq(options = {}) {
    if (options.snapshot !== undefined) {
      if (options.snapshot.released) throw new Error("snapshot already released");
      return options.snapshot.seq;
    }
    if (options.snapshotSeq !== undefined) return options.snapshotSeq;
    return this.#lastSeq;
  }
  #collectVersions(key, snapshotSeq) {
    const versions = [];
    for (const table of this.#memtables.all) {
      versions.push(...table.versionsOf(key, snapshotSeq));
    }
    for (const level of this.#levels) {
      for (const file of level) {
        versions.push(...file.reader.versionsOf(key, snapshotSeq));
      }
    }
    versions.sort((a, b) => b.seq - a.seq);
    return versions;
  }
  get(key, options = {}) {
    this.#assertOpen();
    validateKey(key);
    this.#counters.gets++;
    const versions = this.#collectVersions(key, this.#snapshotSeq(options));
    const value = resolveVersions(versions, {
      mergeOperator: this.#mergeOperator,
      now: this.#now(),
    });
    if (value !== undefined) this.#counters.getHits++;
    return value;
  }
  exists(key, options = {}) {
    return this.get(key, options) !== undefined;
  }
  getMany(keys, options = {}) {
    const result = new Map();
    for (const key of keys) {
      result.set(key, this.get(key, options));
    }
    return result;
  }
  latestSeqOf(key) {
    this.#assertOpen();
    let latest = 0;
    for (const table of this.#memtables.all) {
      latest = Math.max(latest, table.latestSeqOf(key));
    }
    for (const level of this.#levels) {
      for (const file of level) {
        latest = Math.max(latest, file.reader.latestSeqOf(key));
      }
    }
    return latest;
  }
  snapshot() {
    this.#assertOpen();
    const snapshot = new Snapshot(this.#lastSeq, (released) => {
      this.#snapshots.delete(released);
    });
    this.#snapshots.add(snapshot);
    return snapshot;
  }
  oldestSnapshotSeq() {
    if (this.#snapshots.size === 0) return this.#lastSeq;
    return Math.min(...[...this.#snapshots].map((snapshot) => snapshot.seq));
  }
  #sourcesFor(options) {
    const lower = rangeLowerBound(options);
    const sources = [];
    for (const table of this.#memtables.all) {
      sources.push(table.entries(lower));
    }
    for (const level of this.#levels) {
      for (const file of level) {
        if (
          options.prefix !== undefined &&
          !file.reader.mayContainPrefix(options.prefix)
        ) {
          continue;
        }
        sources.push(file.reader.entries(lower));
      }
    }
    return sources;
  }
  iterator(options = {}) {
    this.#assertOpen();
    const snapshotSeq = this.#snapshotSeq(options);
    const factory = (scanOptions) => {
      this.#counters.iteratorScans++;
      return scanResolved(this.#sourcesFor(scanOptions), {
        ...scanOptions,
        snapshotSeq,
        mergeOperator: this.#mergeOperator,
        now: this.#now(),
      });
    };
    return new DbIterator(factory, options);
  }
  rangeScan(options = {}) {
    return this.iterator(options).collect();
  }
  prefixScan(prefix, options = {}) {
    validateKey(prefix);
    return this.rangeScan({ ...options, prefix });
  }
  flush() {
    this.#assertOpen();
    if (this.#memtables.active.isEmpty) return null;
    const frozen = this.#memtables.rotate();
    const fileId = this.#allocFileId();
    const temporaryPath = `${this.#tablePath(fileId)}.tmp`;
    const builder = new TableBuilder(temporaryPath, {
      blockSize: this.#options.blockSize,
      restartInterval: this.#options.restartInterval,
      bloomBitsPerKey: this.#options.bloomBitsPerKey,
      prefixLength: this.#options.prefixLength,
    });
    let properties;
    try {
      for (const entry of frozen.entries()) {
        builder.add(entry);
      }
      properties = builder.finish();
    } catch (error) {
      builder.abandon();
      throw error;
    }
    fs.renameSync(temporaryPath, this.#tablePath(fileId));
    const meta = {
      id: fileId,
      level: 0,
      fileName: `${formatFileId(fileId)}.sst`,
      size: properties.size,
      smallest: properties.smallest,
      largest: properties.largest,
      minSeq: properties.minSeq,
      maxSeq: properties.maxSeq,
      entryCount: properties.entryCount,
    };
    this.#manifest.append({ kind: "addFile", file: meta });
    this.#manifest.append({ kind: "flush", flushedSeq: frozen.maxSeq });
    this.#manifest.append({ kind: "setSeq", lastSeq: this.#lastSeq });
    this.#flushedSeq = Math.max(this.#flushedSeq, frozen.maxSeq);
    this.#levels[0].push({ meta, reader: this.#openReader(meta) });
    this.#memtables.dropImmutable(frozen);
    this.#rotateWal();
    this.#counters.flushes++;
    if (this.#options.autoCompaction) {
      this.maybeCompact();
    }
    return meta;
  }
  #rotateWal() {
    const oldPath = this.#walPath(this.#walId);
    this.#wal.close();
    this.#walId = this.#allocFileId();
    this.#manifest.append({ kind: "setWal", walId: this.#walId });
    this.#wal = new WalWriter(this.#walPath(this.#walId), {
      sync: this.#options.syncWal,
    });
    fs.rmSync(oldPath, { force: true });
  }
  #levelMetas() {
    return this.#levels.map((level) => level.map((file) => file.meta));
  }
  #findFile(fileId) {
    for (let level = 0; level < this.#levels.length; level++) {
      const index = this.#levels[level].findIndex((file) => file.meta.id === fileId);
      if (index >= 0) return { level, index, file: this.#levels[level][index] };
    }
    return null;
  }
  maybeCompact(maxRuns = 16) {
    this.#assertOpen();
    const results = [];
    for (let run = 0; run < maxRuns; run++) {
      const plan = pickCompaction(this.#levelMetas(), {
        ...this.#options,
        compactPointers: this.#compactPointers,
      });
      if (plan === null) break;
      results.push(this.#executeCompaction(plan));
    }
    return results;
  }
  compactAll() {
    this.#assertOpen();
    let targetLevel = 1;
    this.#levels.forEach((level, index) => {
      if (level.length > 0) targetLevel = Math.max(targetLevel, index);
    });
    targetLevel = Math.min(targetLevel, this.#options.levelCount - 1);
    const plan = planFullCompaction(this.#levelMetas(), targetLevel);
    if (plan === null) return null;
    return this.#executeCompaction(plan);
  }
  compactRange(smallest, largest) {
    this.#assertOpen();
    validateKey(smallest);
    validateKey(largest);
    let targetLevel = 1;
    this.#levels.forEach((level, index) => {
      const overlapping = overlappingFiles(
        level.map((file) => file.meta),
        smallest,
        largest,
      );
      if (overlapping.length > 0) targetLevel = Math.max(targetLevel, index);
    });
    const inputs = [];
    for (let level = 0; level <= targetLevel; level++) {
      inputs.push(
        ...overlappingFiles(this.#levels[level].map((file) => file.meta), smallest, largest),
      );
    }
    if (inputs.length === 0) return null;
    return this.#executeCompaction({
      style: "range",
      reason: `manual range ${smallest}..${largest}`,
      score: 1,
      inputLevel: 0,
      outputLevel: Math.min(targetLevel, this.#options.levelCount - 1),
      inputs,
      primaryInputs: inputs,
      overlappingInputs: [],
      smallest,
      largest,
      inputBytes: inputs.reduce((sum, file) => sum + file.size, 0),
      isTrivialMove: false,
    });
  }
  #executeCompaction(plan) {
    const startedAt = Date.now();
    if (plan.isTrivialMove) {
      return this.#executeTrivialMove(plan, startedAt);
    }
    const inputFiles = plan.inputs
      .map((meta) => this.#findFile(meta.id)?.file)
      .filter((file) => file !== undefined);
    const deeperOverlap = this.#levels
      .slice(plan.outputLevel + 1)
      .some((level) =>
        level.some(
          (file) =>
            file.meta.smallest <= plan.largest && plan.smallest <= file.meta.largest,
        ),
      );
    const runStats = newCompactionStats();
    runStats.bytesRead = plan.inputBytes;
    runStats.filesRead = inputFiles.length;
    const sources = inputFiles.map((file) => file.reader.entries());
    const merged = mergeForCompaction(sources, {
      horizonSeq: this.oldestSnapshotSeq(),
      bottomLevel: !deeperOverlap,
      now: this.#now(),
      mergeOperator: this.#mergeOperator,
      stats: runStats,
    });
    const outputs = this.#writeCompactionOutputs(merged, plan.outputLevel, runStats);
    for (const output of outputs) {
      this.#manifest.append({ kind: "addFile", file: output.meta });
    }
    for (const input of inputFiles) {
      this.#manifest.append({ kind: "deleteFile", fileId: input.meta.id });
    }
    this.#manifest.append({
      kind: "compaction",
      style: plan.style,
      inputLevel: plan.inputLevel,
      outputLevel: plan.outputLevel,
      inputs: inputFiles.map((file) => file.meta.id),
      outputs: outputs.map((output) => output.meta.id),
    });
    const inputIds = new Set(inputFiles.map((file) => file.meta.id));
    this.#levels = this.#levels.map((level) =>
      level.filter((file) => !inputIds.has(file.meta.id)),
    );
    for (const output of outputs) {
      this.#levels[plan.outputLevel].push(output);
    }
    this.#sortLevel(plan.outputLevel);
    for (const input of inputFiles) {
      input.reader.close();
      this.#cache.erasePrefix(`${input.meta.id}:`);
      fs.rmSync(path.join(this.#dir, input.meta.fileName), { force: true });
    }
    this.#compactPointers[plan.inputLevel] = plan.largest;
    runStats.runs = 1;
    this.#absorbCompactionStats(runStats);
    return {
      style: plan.style,
      reason: plan.reason,
      inputLevel: plan.inputLevel,
      outputLevel: plan.outputLevel,
      inputs: inputFiles.map((file) => file.meta.id),
      outputs: outputs.map((output) => output.meta.id),
      stats: runStats,
      durationMs: Date.now() - startedAt,
    };
  }
  #writeCompactionOutputs(merged, outputLevel, runStats) {
    const outputs = [];
    let builder = null;
    let fileId = 0;
    let estimated = 0;
    let previousKey = undefined;
    const startBuilder = () => {
      fileId = this.#allocFileId();
      builder = new TableBuilder(`${this.#tablePath(fileId)}.tmp`, {
        blockSize: this.#options.blockSize,
        restartInterval: this.#options.restartInterval,
        bloomBitsPerKey: this.#options.bloomBitsPerKey,
        prefixLength: this.#options.prefixLength,
      });
      estimated = 0;
    };
    const finishBuilder = () => {
      if (builder === null) return;
      if (builder.entryCount === 0) {
        builder.abandon();
        fs.rmSync(`${this.#tablePath(fileId)}.tmp`, { force: true });
        builder = null;
        return;
      }
      const properties = builder.finish();
      fs.renameSync(`${this.#tablePath(fileId)}.tmp`, this.#tablePath(fileId));
      const meta = {
        id: fileId,
        level: outputLevel,
        fileName: `${formatFileId(fileId)}.sst`,
        size: properties.size,
        smallest: properties.smallest,
        largest: properties.largest,
        minSeq: properties.minSeq,
        maxSeq: properties.maxSeq,
        entryCount: properties.entryCount,
      };
      outputs.push({ meta, reader: this.#openReader(meta) });
      runStats.bytesWritten += properties.size;
      runStats.filesWritten++;
      builder = null;
    };
    for (const entry of merged) {
      if (
        builder !== null &&
        estimated >= this.#options.targetFileSize &&
        entry.key !== previousKey
      ) {
        finishBuilder();
      }
      if (builder === null) startBuilder();
      builder.add(entry);
      estimated += estimateEntryBytes(entry);
      previousKey = entry.key;
    }
    finishBuilder();
    return outputs;
  }
  #executeTrivialMove(plan, startedAt) {
    const located = this.#findFile(plan.inputs[0].id);
    if (located === null) return null;
    const movedMeta = { ...located.file.meta, level: plan.outputLevel };
    this.#manifest.append({ kind: "deleteFile", fileId: movedMeta.id });
    this.#manifest.append({ kind: "addFile", file: movedMeta });
    this.#levels[located.level].splice(located.index, 1);
    this.#levels[plan.outputLevel].push({ meta: movedMeta, reader: located.file.reader });
    this.#sortLevel(plan.outputLevel);
    const runStats = newCompactionStats();
    runStats.runs = 1;
    runStats.filesRead = 1;
    this.#absorbCompactionStats(runStats);
    return {
      style: plan.style,
      reason: "trivial move",
      inputLevel: plan.inputLevel,
      outputLevel: plan.outputLevel,
      inputs: [movedMeta.id],
      outputs: [movedMeta.id],
      stats: runStats,
      durationMs: Date.now() - startedAt,
    };
  }
  #sortLevel(level) {
    this.#levels[level].sort((a, b) => {
      if (a.meta.smallest < b.meta.smallest) return -1;
      if (a.meta.smallest > b.meta.smallest) return 1;
      return a.meta.id - b.meta.id;
    });
  }
  #absorbCompactionStats(runStats) {
    for (const key of Object.keys(this.#compactionStats)) {
      this.#compactionStats[key] += runStats[key] ?? 0;
    }
  }
  beginTransaction() {
    this.#assertOpen();
    return new Transaction(this, this.#lastSeq);
  }
  transaction(fn) {
    const tx = this.beginTransaction();
    try {
      const result = fn(tx);
      tx.commit();
      return result;
    } catch (error) {
      tx.rollback();
      throw error;
    }
  }
  noteTransactionOutcome(committed) {
    if (committed) this.#counters.transactionsCommitted++;
    else this.#counters.transactionsAborted++;
  }
  verify() {
    this.#assertOpen();
    const tables = [];
    for (const level of this.#levels) {
      for (const file of level) {
        tables.push({ fileId: file.meta.id, ...file.reader.verify() });
      }
    }
    for (const table of this.#memtables.all) {
      table.validate();
    }
    return {
      ok: true,
      tables,
      wal: inspectWal(this.#walPath(this.#walId)),
      manifestBytes: this.#manifest.sizeBytes(),
    };
  }
  approximateSize(options = {}) {
    this.#assertOpen();
    let total = this.#memtables.totalBytes();
    for (const level of this.#levels) {
      for (const file of level) {
        if (options.gte !== undefined && file.meta.largest < options.gte) continue;
        if (options.lt !== undefined && file.meta.smallest >= options.lt) continue;
        total += file.meta.size;
      }
    }
    return total;
  }
  stats() {
    this.#assertOpen();
    const levels = this.#levels.map((level, index) => ({
      level: index,
      files: level.length,
      size: level.reduce((sum, file) => sum + file.meta.size, 0),
      entries: level.reduce((sum, file) => sum + file.meta.entryCount, 0),
      tables: level.map((file) => file.reader.stats()),
    }));
    return {
      dir: this.#dir,
      lastSeq: this.#lastSeq,
      flushedSeq: this.#flushedSeq,
      nextFileId: this.#nextFileId,
      walId: this.#walId,
      activeSnapshots: this.#snapshots.size,
      oldestSnapshotSeq: this.oldestSnapshotSeq(),
      memtable: this.#memtables.active.stats(),
      immutableMemtables: this.#memtables.immutable.length,
      levels,
      levelScores: scoreLevels(this.#levelMetas(), this.#options),
      totalTableBytes: levels.reduce((sum, level) => sum + level.size, 0),
      totalTableFiles: levels.reduce((sum, level) => sum + level.files, 0),
      blockCache: this.#cache.stats(),
      compaction: {
        ...this.#compactionStats,
        writeAmplification:
          this.#counters.userBytesWritten === 0
            ? 0
            : this.#compactionStats.bytesWritten / this.#counters.userBytesWritten,
      },
      counters: { ...this.#counters },
      recovery: this.recoveryInfo,
    };
  }
  properties() {
    return {
      dir: this.#dir,
      levelCount: this.#options.levelCount,
      blockSize: this.#options.blockSize,
      restartInterval: this.#options.restartInterval,
      bloomBitsPerKey: this.#options.bloomBitsPerKey,
      prefixLength: this.#options.prefixLength,
      compactionStyle: this.#options.compactionStyle,
      targetFileSize: this.#options.targetFileSize,
      memtableSizeBytes: this.#options.memtableSizeBytes,
    };
  }
  close() {
    if (this.#closed) return;
    this.#wal?.close();
    this.#wal = null;
    for (const level of this.#levels) {
      for (const file of level) file.reader.close();
    }
    this.#manifest.close();
    this.#closed = true;
  }
  destroy() {
    this.close();
    fs.rmSync(this.#dir, { recursive: true, force: true });
  }
  static inspect(dir) {
    const manifest = new Manifest(dir);
    const state = manifest.recover();
    const walPath = path.join(dir, `wal-${formatFileId(state.walId)}.log`);
    const walInfo = state.walId === 0 ? null : inspectWal(walPath);
    return {
      dir,
      exists: fs.existsSync(dir),
      files: [...state.files.values()],
      lastSeq: Math.max(state.lastSeq, walInfo?.maxSeq ?? 0),
      flushedSeq: state.flushedSeq,
      nextFileId: state.nextFileId,
      walId: state.walId,
      flushCount: state.flushCount,
      compactionCount: state.compactionCount,
      wal: walInfo,
      directoryEntries: fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [],
    };
  }
}
export class Transaction {
  #db;
  #startSeq;
  #reads = new Set();
  #overlay = new Map();
  #batch = new WriteBatch();
  #done = false;
  constructor(db, startSeq) {
    this.#db = db;
    this.#startSeq = startSeq;
  }
  get startSeq() {
    return this.#startSeq;
  }
  #assertActive() {
    if (this.#done) throw new Error("transaction already finished");
  }
  get(key) {
    this.#assertActive();
    validateKey(key);
    this.#reads.add(key);
    if (this.#overlay.has(key)) {
      const staged = this.#overlay.get(key);
      return staged.type === TYPE_DELETE ? undefined : staged.value;
    }
    return this.#db.get(key, { snapshotSeq: this.#startSeq });
  }
  put(key, value) {
    this.#assertActive();
    this.#batch.put(key, value);
    this.#overlay.set(key, { type: TYPE_PUT, value });
    return this;
  }
  delete(key) {
    this.#assertActive();
    this.#batch.delete(key);
    this.#overlay.set(key, { type: TYPE_DELETE, value: "" });
    return this;
  }
  merge(key, operand) {
    this.#assertActive();
    const current = this.get(key);
    this.#batch.merge(key, operand);
    this.#overlay.set(key, {
      type: TYPE_PUT,
      value: current === undefined ? operand : current + operand,
    });
    return this;
  }
  commit() {
    this.#assertActive();
    const touched = new Set([...this.#reads, ...this.#batch.keys()]);
    for (const key of touched) {
      const latest = this.#db.latestSeqOf(key);
      if (latest > this.#startSeq) {
        this.#done = true;
        this.#db.noteTransactionOutcome(false);
        throw new TransactionConflict(key, this.#startSeq, latest);
      }
    }
    const baseSeq = this.#db.write(this.#batch);
    this.#done = true;
    this.#db.noteTransactionOutcome(true);
    return baseSeq;
  }
  rollback() {
    if (this.#done) return false;
    this.#done = true;
    this.#batch.clear();
    this.#overlay.clear();
    this.#db.noteTransactionOutcome(false);
    return true;
  }
}
