import fs from "node:fs";
import {
  Block,
  BlockBuilder,
  appendBlockTrailer,
  decodeBlockHandle,
  encodeBlockHandle,
  verifyBlockTrailer,
} from "./block.mjs";
import { BloomBuilder, BloomFilter } from "./bloom.mjs";
import {
  ByteReader,
  ByteWriter,
  TYPE_DELETE,
  TYPE_MERGE,
  TYPE_PUT,
  compareInternal,
  compareKeys,
  decodeEntryValue,
  encodeEntryValue,
  shortestSeparator,
} from "./encoding.mjs";
export const SSTABLE_MAGIC = Buffer.from("db8sst01", "ascii");
export const SSTABLE_VERSION = 1;
export const FOOTER_SIZE = 64;
export class TableBuilder {
  #fd;
  #path;
  #blockSize;
  #restartInterval;
  #block;
  #indexBuilder = new BlockBuilder(1);
  #bloomBuilder;
  #offset = 0;
  #lastKey = "";
  #pendingHandle = null;
  #entryCount = 0;
  #smallestKey = undefined;
  #largestKey = undefined;
  #minSeq = Number.POSITIVE_INFINITY;
  #maxSeq = 0;
  #counts = { put: 0, delete: 0, merge: 0 };
  #dataBlocks = 0;
  #finished = false;
  #previousEntry = null;
  constructor(path, options = {}) {
    this.#path = path;
    this.#blockSize = options.blockSize ?? 4096;
    this.#restartInterval = options.restartInterval ?? 16;
    this.#block = new BlockBuilder(this.#restartInterval);
    this.#bloomBuilder = new BloomBuilder(
      options.bloomBitsPerKey ?? 10,
      options.prefixLength ?? 0,
    );
    this.#fd = fs.openSync(path, "w");
  }
  get entryCount() {
    return this.#entryCount;
  }
  get bytesWritten() {
    return this.#offset;
  }
  #writeRaw(buffer) {
    let written = 0;
    while (written < buffer.length) {
      written += fs.writeSync(this.#fd, buffer, written, buffer.length - written);
    }
    const handle = { offset: this.#offset, length: buffer.length };
    this.#offset += buffer.length;
    return handle;
  }
  #flushBlock() {
    const raw = this.#block.finish();
    const withTrailer = appendBlockTrailer(raw);
    const handle = this.#writeRaw(withTrailer);
    this.#block.reset();
    this.#dataBlocks++;
    return handle;
  }
  add(entry) {
    if (this.#finished) throw new Error("table builder already finished");
    if (this.#previousEntry !== null && compareInternal(this.#previousEntry, entry) > 0) {
      throw new Error(
        `entries out of order: ${this.#previousEntry.key}@${this.#previousEntry.seq} before ${entry.key}@${entry.seq}`,
      );
    }
    if (this.#pendingHandle !== null) {
      const separator = shortestSeparator(this.#lastKey, entry.key);
      this.#indexBuilder.add(separator, encodeBlockHandle(this.#pendingHandle));
      this.#pendingHandle = null;
    }
    this.#bloomBuilder.add(entry.key);
    this.#block.add(entry.key, encodeEntryValue(entry));
    this.#lastKey = entry.key;
    this.#previousEntry = entry;
    this.#entryCount++;
    if (this.#smallestKey === undefined) this.#smallestKey = entry.key;
    this.#largestKey = entry.key;
    this.#minSeq = Math.min(this.#minSeq, entry.seq);
    this.#maxSeq = Math.max(this.#maxSeq, entry.seq);
    if (entry.type === TYPE_PUT) this.#counts.put++;
    if (entry.type === TYPE_DELETE) this.#counts.delete++;
    if (entry.type === TYPE_MERGE) this.#counts.merge++;
    if (this.#block.estimatedSize >= this.#blockSize) {
      this.#pendingHandle = this.#flushBlock();
    }
    return this;
  }
  finish() {
    if (this.#finished) throw new Error("table builder already finished");
    this.#finished = true;
    if (!this.#block.isEmpty) {
      this.#pendingHandle = this.#flushBlock();
    }
    if (this.#pendingHandle !== null) {
      this.#indexBuilder.add(this.#lastKey, encodeBlockHandle(this.#pendingHandle));
      this.#pendingHandle = null;
    }
    const filter = this.#bloomBuilder.finish();
    const filterHandle = this.#writeRaw(appendBlockTrailer(filter.serialize()));
    const indexHandle = this.#writeRaw(appendBlockTrailer(this.#indexBuilder.finish()));
    const metaHandle = this.#writeRaw(appendBlockTrailer(this.#encodeMeta()));
    const footer = Buffer.alloc(FOOTER_SIZE);
    footer.writeBigUInt64LE(BigInt(indexHandle.offset), 0);
    footer.writeBigUInt64LE(BigInt(indexHandle.length), 8);
    footer.writeBigUInt64LE(BigInt(filterHandle.offset), 16);
    footer.writeBigUInt64LE(BigInt(filterHandle.length), 24);
    footer.writeBigUInt64LE(BigInt(metaHandle.offset), 32);
    footer.writeBigUInt64LE(BigInt(metaHandle.length), 40);
    footer.writeUInt32LE(SSTABLE_VERSION, 48);
    SSTABLE_MAGIC.copy(footer, 56);
    this.#writeRaw(footer);
    fs.fsyncSync(this.#fd);
    fs.closeSync(this.#fd);
    return this.properties();
  }
  #encodeMeta() {
    const writer = new ByteWriter();
    writer.varint(this.#entryCount);
    writer.varint(this.#dataBlocks);
    writer.varint(this.#entryCount === 0 ? 0 : this.#minSeq);
    writer.varint(this.#maxSeq);
    writer.varint(this.#counts.put);
    writer.varint(this.#counts.delete);
    writer.varint(this.#counts.merge);
    writer.string(this.#smallestKey ?? "");
    writer.string(this.#largestKey ?? "");
    writer.varint(Date.now());
    return writer.finish();
  }
  properties() {
    return {
      path: this.#path,
      size: this.#offset,
      entryCount: this.#entryCount,
      dataBlocks: this.#dataBlocks,
      smallest: this.#smallestKey,
      largest: this.#largestKey,
      minSeq: this.#entryCount === 0 ? 0 : this.#minSeq,
      maxSeq: this.#maxSeq,
      counts: { ...this.#counts },
    };
  }
  abandon() {
    if (!this.#finished) {
      fs.closeSync(this.#fd);
      this.#finished = true;
    }
  }
}
export function decodeMeta(buffer) {
  const reader = new ByteReader(buffer);
  const meta = {
    entryCount: reader.varint(),
    dataBlocks: reader.varint(),
    minSeq: reader.varint(),
    maxSeq: reader.varint(),
    counts: { put: reader.varint(), delete: reader.varint(), merge: reader.varint() },
    smallest: reader.string(),
    largest: reader.string(),
    createdAt: reader.varint(),
  };
  return meta;
}
export class TableReader {
  #fd;
  #path;
  #fileId;
  #indexEntries = [];
  #filter;
  #meta;
  #size;
  #cache;
  #prefixLength;
  #closed = false;
  #blockReads = 0;
  #cacheHits = 0;
  #bloomChecks = 0;
  #bloomNegatives = 0;
  constructor(path, options = {}) {
    this.#path = path;
    this.#fileId = options.fileId ?? path;
    this.#cache = options.cache ?? null;
    this.#prefixLength = options.prefixLength ?? 0;
    this.#fd = fs.openSync(path, "r");
    this.#size = fs.fstatSync(this.#fd).size;
    try {
      this.#loadFooterAndMeta();
    } catch (error) {
      fs.closeSync(this.#fd);
      throw error;
    }
  }
  #readAt(offset, length) {
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const chunk = fs.readSync(this.#fd, buffer, read, length - read, offset + read);
      if (chunk === 0) throw new RangeError("unexpected end of sstable");
      read += chunk;
    }
    return buffer;
  }
  #readBlock(handle, verify = true) {
    const cacheKey = `${this.#fileId}:${handle.offset}`;
    if (this.#cache !== null) {
      const cached = this.#cache.get(cacheKey);
      if (cached !== undefined) {
        this.#cacheHits++;
        return cached;
      }
    }
    const raw = this.#readAt(handle.offset, handle.length);
    if (verify && !verifyBlockTrailer(raw)) {
      throw new Error(`checksum mismatch in ${this.#path} at ${handle.offset}`);
    }
    const block = new Block(raw.subarray(0, raw.length - 5));
    this.#blockReads++;
    if (this.#cache !== null) {
      this.#cache.put(cacheKey, block, raw.length);
    }
    return block;
  }
  #loadFooterAndMeta() {
    if (this.#size < FOOTER_SIZE) throw new RangeError("sstable smaller than footer");
    const footer = this.#readAt(this.#size - FOOTER_SIZE, FOOTER_SIZE);
    const magic = footer.subarray(56, 64);
    if (!magic.equals(SSTABLE_MAGIC)) throw new RangeError("bad sstable magic");
    const version = footer.readUInt32LE(48);
    if (version !== SSTABLE_VERSION) {
      throw new RangeError(`unsupported sstable version ${version}`);
    }
    const indexHandle = {
      offset: Number(footer.readBigUInt64LE(0)),
      length: Number(footer.readBigUInt64LE(8)),
    };
    const filterHandle = {
      offset: Number(footer.readBigUInt64LE(16)),
      length: Number(footer.readBigUInt64LE(24)),
    };
    const metaHandle = {
      offset: Number(footer.readBigUInt64LE(32)),
      length: Number(footer.readBigUInt64LE(40)),
    };
    const filterRaw = this.#readAt(filterHandle.offset, filterHandle.length);
    if (!verifyBlockTrailer(filterRaw)) throw new Error("filter block checksum mismatch");
    this.#filter = BloomFilter.deserialize(filterRaw.subarray(0, filterRaw.length - 5));
    const metaRaw = this.#readAt(metaHandle.offset, metaHandle.length);
    if (!verifyBlockTrailer(metaRaw)) throw new Error("meta block checksum mismatch");
    this.#meta = decodeMeta(metaRaw.subarray(0, metaRaw.length - 5));
    const indexBlock = this.#readBlock(indexHandle);
    for (const entry of indexBlock.entries()) {
      this.#indexEntries.push({
        separator: entry.key,
        handle: decodeBlockHandle(entry.value),
      });
    }
    if (this.#indexEntries.length === 0 && this.#meta.entryCount > 0) {
      throw new RangeError("sstable index is empty but meta says entries exist");
    }
  }
  get path() {
    return this.#path;
  }
  get fileId() {
    return this.#fileId;
  }
  get size() {
    return this.#size;
  }
  get meta() {
    return { ...this.#meta, counts: { ...this.#meta.counts } };
  }
  get smallest() {
    return this.#meta.smallest;
  }
  get largest() {
    return this.#meta.largest;
  }
  get entryCount() {
    return this.#meta.entryCount;
  }
  mayContain(key) {
    this.#bloomChecks++;
    const present = this.#filter.mayContain(key);
    if (!present) this.#bloomNegatives++;
    return present;
  }
  mayContainPrefix(prefix) {
    if (this.#prefixLength > 0 && prefix.length >= this.#prefixLength) {
      return this.#filter.mayContain(prefix.slice(0, this.#prefixLength));
    }
    return true;
  }
  #blockIndexFor(key) {
    let left = 0;
    let right = this.#indexEntries.length - 1;
    let answer = this.#indexEntries.length;
    while (left <= right) {
      const middle = Math.floor((left + right) / 2);
      if (compareKeys(this.#indexEntries[middle].separator, key) >= 0) {
        answer = middle;
        right = middle - 1;
      } else {
        left = middle + 1;
      }
    }
    return answer;
  }
  versionsOf(key, snapshotSeq = Number.POSITIVE_INFINITY) {
    if (compareKeys(key, this.smallest) < 0) return [];
    if (compareKeys(key, this.largest) > 0) return [];
    if (!this.mayContain(key)) return [];
    const versions = [];
    let seenKey = false;
    for (let i = this.#blockIndexFor(key); i < this.#indexEntries.length; i++) {
      const block = this.#readBlock(this.#indexEntries[i].handle);
      const iterator = block.seek(key);
      let passedKey = false;
      while (iterator.valid()) {
        const currentKey = iterator.key();
        if (currentKey !== key) {
          passedKey = compareKeys(currentKey, key) > 0;
          break;
        }
        seenKey = true;
        const entry = decodeEntryValue(currentKey, iterator.value());
        if (entry.seq <= snapshotSeq) versions.push(entry);
        iterator.next();
      }
      if (passedKey) break;
      const next = this.#indexEntries[i + 1];
      if (next === undefined) break;
      if (seenKey) {
        const nextBlock = this.#readBlock(next.handle);
        const probe = nextBlock.iterator();
        probe.seekToFirst();
        if (!probe.valid() || probe.key() !== key) break;
      } else if (compareKeys(next.separator, key) > 0) {
        const nextBlock = this.#readBlock(next.handle);
        const probe = nextBlock.iterator();
        probe.seekToFirst();
        if (!probe.valid() || compareKeys(probe.key(), key) > 0) break;
      }
    }
    versions.sort((a, b) => b.seq - a.seq);
    return versions;
  }
  latestSeqOf(key) {
    const versions = this.versionsOf(key);
    return versions.length === 0 ? 0 : versions[0].seq;
  }
  *entries(fromKey = undefined) {
    let blockIndex = 0;
    if (fromKey !== undefined) {
      if (compareKeys(fromKey, this.largest) > 0) return;
      blockIndex = this.#blockIndexFor(fromKey);
      if (blockIndex >= this.#indexEntries.length) return;
    }
    for (let i = blockIndex; i < this.#indexEntries.length; i++) {
      const block = this.#readBlock(this.#indexEntries[i].handle);
      const iterator = fromKey === undefined || i > blockIndex
        ? block.iterator()
        : block.seek(fromKey);
      if (fromKey === undefined || i > blockIndex) iterator.seekToFirst();
      while (iterator.valid()) {
        yield decodeEntryValue(iterator.key(), iterator.value());
        iterator.next();
      }
    }
  }
  verify() {
    let counted = 0;
    let previous = null;
    for (const entry of this.entries()) {
      if (previous !== null && compareInternal(previous, entry) > 0) {
        throw new Error(`sstable ${this.#path} entries out of order`);
      }
      previous = entry;
      counted++;
    }
    if (counted !== this.#meta.entryCount) {
      throw new Error(
        `sstable ${this.#path} count mismatch: meta ${this.#meta.entryCount}, actual ${counted}`,
      );
    }
    return { ok: true, entries: counted, size: this.#size };
  }
  stats() {
    return {
      fileId: this.#fileId,
      path: this.#path,
      size: this.#size,
      entryCount: this.#meta.entryCount,
      dataBlocks: this.#meta.dataBlocks,
      smallest: this.smallest,
      largest: this.largest,
      minSeq: this.#meta.minSeq,
      maxSeq: this.#meta.maxSeq,
      counts: { ...this.#meta.counts },
      blockReads: this.#blockReads,
      cacheHits: this.#cacheHits,
      bloomChecks: this.#bloomChecks,
      bloomNegatives: this.#bloomNegatives,
      bloomBits: this.#filter.bitCount,
      bloomFillRatio: this.#filter.fillRatio(),
    };
  }
  close() {
    if (!this.#closed) {
      fs.closeSync(this.#fd);
      this.#closed = true;
    }
  }
}
export function buildTable(path, entries, options = {}) {
  const builder = new TableBuilder(path, options);
  try {
    for (const entry of entries) builder.add(entry);
    return builder.finish();
  } catch (error) {
    builder.abandon();
    throw error;
  }
}
