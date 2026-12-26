import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Block,
  BlockBuilder,
  BlockCache,
  BloomFilter,
  Db8,
  SkipList,
  TransactionConflict,
  WriteBatch,
  compareInternal,
  crc32,
  decodeBatchPayload,
  decodeVarint,
  encodeBatchPayload,
  encodeVarint,
  maskCrc,
  pickLeveledCompaction,
  pickSizeTieredCompaction,
  unmaskCrc,
} from "../src/db8/index.mjs";
function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "db8-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function open(t, options = {}) {
  const dir = tmpDir(t);
  const db = Db8.open(dir, { autoCompaction: false, ...options });
  t.after(() => db.close());
  return { db, dir };
}
test("put get overwrite delete", (t) => {
  const { db } = open(t);
  db.put("a", "1");
  db.put("b", "2");
  db.put("a", "3");
  assert.equal(db.get("a"), "3");
  assert.equal(db.get("missing"), undefined);
  db.delete("a");
  assert.equal(db.get("a"), undefined);
  assert.equal(db.get("b"), "2");
  assert.equal(db.exists("b"), true);
});
test("write batch is atomic for snapshots", (t) => {
  const { db } = open(t);
  db.put("x", "old");
  const before = db.snapshot();
  const batch = new WriteBatch();
  batch.put("x", "new").put("y", "new").delete("z");
  db.put("z", "before-batch");
  const mid = db.snapshot();
  db.write(batch);
  assert.equal(db.get("x", { snapshot: before }), "old");
  assert.equal(db.get("x", { snapshot: mid }), "old");
  assert.equal(db.get("z", { snapshot: mid }), "before-batch");
  assert.equal(db.get("x"), "new");
  assert.equal(db.get("y"), "new");
  assert.equal(db.get("z"), undefined);
  before.release();
  mid.release();
});
test("wal recovery after crash without flush", (t) => {
  const dir = tmpDir(t);
  let db = Db8.open(dir, { autoCompaction: false });
  db.put("durable", "yes");
  db.put("also", "here");
  db.close();
  db = Db8.open(dir, { autoCompaction: false });
  t.after(() => db.close());
  assert.equal(db.get("durable"), "yes");
  assert.equal(db.get("also"), "here");
  assert.equal(db.recoveryInfo.walEntriesReplayed, 2);
});
test("torn wal tail is truncated on recovery", (t) => {
  const dir = tmpDir(t);
  let db = Db8.open(dir, { autoCompaction: false });
  db.put("safe", "1");
  db.close();
  const walName = fs.readdirSync(dir).find((name) => name.startsWith("wal-"));
  fs.appendFileSync(path.join(dir, walName), Buffer.from([9, 9, 9]));
  db = Db8.open(dir, { autoCompaction: false });
  assert.equal(db.get("safe"), "1");
  assert.equal(db.recoveryInfo.walCorrupt, true);
  assert.equal(db.recoveryInfo.walStopReason, "torn-header");
  db.put("after", "2");
  db.close();
  db = Db8.open(dir, { autoCompaction: false });
  t.after(() => db.close());
  assert.equal(db.get("after"), "2");
});
test("wal crc mismatch drops corrupt record and everything after", (t) => {
  const dir = tmpDir(t);
  let db = Db8.open(dir, { autoCompaction: false });
  db.put("first", "kept");
  db.put("second", "lost");
  db.close();
  const walName = fs.readdirSync(dir).find((name) => name.startsWith("wal-"));
  const walPath = path.join(dir, walName);
  const data = fs.readFileSync(walPath);
  data[data.length - 1] ^= 0xff;
  fs.writeFileSync(walPath, data);
  db = Db8.open(dir, { autoCompaction: false });
  t.after(() => db.close());
  assert.equal(db.get("first"), "kept");
  assert.equal(db.get("second"), undefined);
  assert.equal(db.recoveryInfo.walStopReason, "crc-mismatch");
});
test("flush writes sstable and reopen reads it", (t) => {
  const dir = tmpDir(t);
  let db = Db8.open(dir, { autoCompaction: false });
  for (let i = 0; i < 100; i++) db.put(`k${String(i).padStart(3, "0")}`, `v${i}`);
  const meta = db.flush();
  assert.equal(meta.entryCount, 100);
  assert.equal(db.stats().levels[0].files, 1);
  db.close();
  db = Db8.open(dir, { autoCompaction: false });
  t.after(() => db.close());
  assert.equal(db.get("k042"), "v42");
  assert.equal(db.recoveryInfo.tablesLoaded, 1);
  assert.equal(db.verify().ok, true);
});
test("mvcc snapshot survives flush and compaction", (t) => {
  const { db } = open(t);
  db.put("a", "v1");
  db.flush();
  const snapshot = db.snapshot();
  db.put("a", "v2");
  db.flush();
  db.compactAll();
  assert.equal(db.get("a", { snapshot }), "v1");
  assert.equal(db.get("a"), "v2");
  snapshot.release();
  db.compactAll();
  assert.equal(db.get("a"), "v2");
  assert.ok(db.stats().compaction.versionsDropped >= 1);
});
test("compaction correctness with overwrites and deletes", (t) => {
  const { db } = open(t);
  const expected = new Map();
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < 200; i++) {
      const key = `key-${String(i).padStart(4, "0")}`;
      if (round === 4 && i % 3 === 0) {
        db.delete(key);
        expected.delete(key);
      } else {
        db.put(key, `round${round}`);
        expected.set(key, `round${round}`);
      }
    }
    db.flush();
  }
  const result = db.compactAll();
  assert.ok(result.outputs.length >= 1);
  for (let i = 0; i < 200; i++) {
    const key = `key-${String(i).padStart(4, "0")}`;
    assert.equal(db.get(key), expected.get(key), key);
  }
  assert.equal(db.rangeScan().length, expected.size);
  assert.ok(db.stats().compaction.tombstonesDropped > 0);
  assert.equal(db.verify().ok, true);
});
test("leveled auto compaction drains L0 at trigger", (t) => {
  const dir = tmpDir(t);
  const db = Db8.open(dir, { l0Trigger: 2 });
  t.after(() => db.close());
  db.put("a", "1");
  db.flush();
  db.put("b", "2");
  db.flush();
  const stats = db.stats();
  assert.equal(stats.levels[0].files, 0);
  assert.equal(stats.levels[1].files, 1);
  assert.equal(db.get("a"), "1");
  assert.equal(db.get("b"), "2");
});
test("size-tiered picker groups similar files", () => {
  const file = (id, size) => ({
    id, size, level: 0, smallest: `a${id}`, largest: `b${id}`,
  });
  const levels = [[file(1, 100), file(2, 110), file(3, 120), file(4, 130)], [], []];
  const plan = pickSizeTieredCompaction(levels, { sizeTieredMinFiles: 4 });
  assert.equal(plan.style, "size-tiered");
  assert.equal(plan.inputs.length, 4);
  assert.equal(plan.outputLevel, 1);
});
test("leveled picker scores level size against budget", () => {
  const levels = [
    [],
    [{ id: 1, size: 5000, level: 1, smallest: "a", largest: "z" }],
    [],
  ];
  const plan = pickLeveledCompaction(levels, { level1BaseBytes: 1000 });
  assert.equal(plan.inputLevel, 1);
  assert.equal(plan.outputLevel, 2);
  assert.ok(plan.score >= 5);
});
test("bloom filter has no false negatives and round-trips", () => {
  const keys = Array.from({ length: 1000 }, (_, i) => `bloom-${i}`);
  const filter = BloomFilter.fromKeys(keys, 10);
  for (const key of keys) assert.equal(filter.mayContain(key), true);
  const restored = BloomFilter.deserialize(filter.serialize());
  for (const key of keys) assert.equal(restored.mayContain(key), true);
  let falsePositives = 0;
  for (let i = 0; i < 1000; i++) {
    if (filter.mayContain(`absent-${i}`)) falsePositives++;
  }
  assert.ok(falsePositives < 50, `false positives: ${falsePositives}`);
});
test("block prefix compression with restart seek", () => {
  const builder = new BlockBuilder(4);
  const entries = [];
  for (let i = 0; i < 100; i++) {
    const key = `shared/prefix/${String(i).padStart(4, "0")}`;
    entries.push([key, `value-${i}`]);
    builder.add(key, Buffer.from(`value-${i}`));
  }
  const block = new Block(builder.finish());
  assert.ok(block.restartCount >= 20);
  for (const [key, value] of [entries[0], entries[37], entries[99]]) {
    const iterator = block.seek(key);
    assert.equal(iterator.valid(), true);
    assert.equal(iterator.key(), key);
    assert.equal(iterator.value().toString(), value);
  }
  const between = block.seek("shared/prefix/0037x");
  assert.equal(between.key(), "shared/prefix/0038");
  assert.equal([...block.entries()].length, 100);
});
test("block cache evicts least recently used", () => {
  const cache = new BlockCache(100);
  cache.put("a", Buffer.alloc(60), 60);
  cache.put("b", Buffer.alloc(40), 40);
  assert.ok(cache.get("a"));
  cache.put("c", Buffer.alloc(40), 40);
  assert.equal(cache.peek("b"), undefined);
  assert.ok(cache.peek("a"));
  assert.ok(cache.peek("c"));
  const stats = cache.stats();
  assert.equal(stats.evictions, 1);
  assert.ok(stats.hits >= 1);
});
test("skiplist ordering, lowerBound and delete", () => {
  const list = new SkipList(compareInternal);
  const entries = [
    { key: "b", seq: 1 }, { key: "a", seq: 2 }, { key: "a", seq: 5 },
    { key: "c", seq: 1 }, { key: "a", seq: 3 },
  ];
  for (const entry of entries) list.insert(entry);
  assert.deepEqual(
    list.toArray().map((entry) => `${entry.key}@${entry.seq}`),
    ["a@5", "a@3", "a@2", "b@1", "c@1"],
  );
  assert.equal(list.lowerBound({ key: "a", seq: 4 }).seq, 3);
  assert.equal(list.delete({ key: "a", seq: 3 }), true);
  assert.equal(list.size, 4);
  assert.equal(list.validate(), true);
});
test("iterators support range, prefix, limit, reverse and seek", (t) => {
  const { db } = open(t);
  for (let i = 0; i < 20; i++) {
    db.put(`user:${String(i).padStart(2, "0")}`, `u${i}`);
  }
  db.put("admin:00", "root");
  db.flush();
  db.put("user:20", "u20");
  assert.equal(db.prefixScan("user:").length, 21);
  assert.deepEqual(
    db.rangeScan({ gte: "user:05", lt: "user:08" }).map((item) => item.key),
    ["user:05", "user:06", "user:07"],
  );
  assert.equal(db.rangeScan({ prefix: "user:", limit: 3 }).length, 3);
  const reversed = db.rangeScan({ prefix: "user:", reverse: true, limit: 3 });
  assert.equal(reversed[0].key, "user:20");
  const iterator = db.iterator();
  assert.equal(iterator.seek("user:10"), true);
  assert.equal(iterator.key(), "user:10");
  iterator.next();
  assert.equal(iterator.value(), "u11");
});
test("prefix bloom allows prefix seek after flush", (t) => {
  const { db } = open(t, { prefixLength: 5 });
  for (let i = 0; i < 50; i++) db.put(`apple:${i}`, "red");
  for (let i = 0; i < 50; i++) db.put(`berry:${i}`, "blue");
  db.flush();
  assert.equal(db.prefixScan("apple:").length, 50);
  assert.equal(db.prefixScan("berry:").length, 50);
  assert.equal(db.prefixScan("cherry:").length, 0);
});
test("ttl expiry hides value and compaction drops it", (t) => {
  let now = 1_000_000;
  const { db } = open(t, { nowFn: () => now });
  db.put("session", "token", { ttlMs: 1000 });
  db.put("forever", "yes");
  assert.equal(db.get("session"), "token");
  now += 1001;
  assert.equal(db.get("session"), undefined);
  assert.equal(db.get("forever"), "yes");
  db.flush();
  db.compactAll();
  assert.ok(db.stats().compaction.expiredDropped >= 1);
  now -= 5000;
  assert.equal(db.get("session"), undefined);
});
test("merge operator appends and compaction resolves", (t) => {
  const { db } = open(t);
  db.put("log", "a");
  db.merge("log", "b");
  db.flush();
  db.merge("log", "c");
  assert.equal(db.get("log"), "abc");
  db.flush();
  db.compactAll();
  assert.equal(db.get("log"), "abc");
  assert.ok(db.stats().compaction.mergesResolved >= 1);
});
test("numeric merge operator", (t) => {
  const { db } = open(t, { mergeOperator: "numeric" });
  db.put("counter", "10");
  db.merge("counter", "5");
  db.merge("counter", "-3");
  assert.equal(db.get("counter"), "12");
  db.flush();
  db.compactAll();
  assert.equal(db.get("counter"), "12");
});
test("transaction commits with read-your-writes", (t) => {
  const { db } = open(t);
  db.put("balance", "100");
  const result = db.transaction((tx) => {
    assert.equal(tx.get("balance"), "100");
    tx.put("balance", "80");
    tx.put("receipt", "r1");
    assert.equal(tx.get("balance"), "80");
    return "done";
  });
  assert.equal(result, "done");
  assert.equal(db.get("balance"), "80");
  assert.equal(db.get("receipt"), "r1");
  assert.equal(db.stats().counters.transactionsCommitted, 1);
});
test("transaction conflict aborts", (t) => {
  const { db } = open(t);
  db.put("k", "v1");
  const tx = db.beginTransaction();
  assert.equal(tx.get("k"), "v1");
  db.put("k", "v2");
  tx.put("other", "x");
  assert.throws(() => tx.commit(), TransactionConflict);
  assert.equal(db.get("other"), undefined);
  assert.equal(db.get("k"), "v2");
});
test("crc32 and varint round-trip", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  assert.equal(unmaskCrc(maskCrc(0xdeadbeef)), 0xdeadbeef);
  for (const value of [0, 1, 127, 128, 16384, 2 ** 35, Number.MAX_SAFE_INTEGER]) {
    const encoded = encodeVarint(value);
    const decoded = decodeVarint(encoded);
    assert.equal(decoded.value, value);
    assert.equal(decoded.nextOffset, encoded.length);
  }
});
test("sstable checksum corruption is detected", (t) => {
  const { db, dir } = open(t);
  for (let i = 0; i < 50; i++) db.put(`key${i}`, `value${i}`);
  db.flush();
  const tableName = fs.readdirSync(dir).find((name) => name.endsWith(".sst"));
  const tablePath = path.join(dir, tableName);
  db.close();
  const data = fs.readFileSync(tablePath);
  data[12] ^= 0xff;
  fs.writeFileSync(tablePath, data);
  const reopened = Db8.open(dir, { autoCompaction: false });
  t.after(() => reopened.close());
  assert.throws(() => reopened.verify(), /checksum mismatch/);
});
test("many versions of one key split across blocks", (t) => {
  const { db } = open(t, { blockSize: 128 });
  let snapshot;
  for (let i = 0; i < 60; i++) {
    db.put("hot", `v${i}-${"x".repeat(20)}`);
    if (i === 10) snapshot = db.snapshot();
  }
  db.flush();
  assert.equal(db.get("hot"), `v59-${"x".repeat(20)}`);
  assert.equal(db.get("hot", { snapshot }), `v10-${"x".repeat(20)}`);
  snapshot.release();
});
test("orphan sstable from crashed flush is removed", (t) => {
  const dir = tmpDir(t);
  let db = Db8.open(dir, { autoCompaction: false });
  db.put("real", "1");
  db.flush();
  db.close();
  fs.writeFileSync(path.join(dir, "999999.sst"), Buffer.from("garbage"));
  db = Db8.open(dir, { autoCompaction: false });
  t.after(() => db.close());
  assert.equal(fs.existsSync(path.join(dir, "999999.sst")), false);
  assert.equal(db.get("real"), "1");
});
test("inspect reports manifest and wal state", (t) => {
  const { db, dir } = open(t);
  db.put("a", "1");
  db.flush();
  db.put("b", "2");
  const info = Db8.inspect(dir);
  assert.equal(info.files.length, 1);
  assert.equal(info.flushCount, 1);
  assert.equal(info.wal.entries, 1);
  assert.ok(info.lastSeq >= 2);
});
test("auto flush at memtable threshold", (t) => {
  const { db } = open(t, { memtableSizeBytes: 200 });
  for (let i = 0; i < 30; i++) db.put(`auto-${i}`, "x".repeat(30));
  assert.ok(db.stats().counters.flushes >= 1);
  assert.equal(db.get("auto-29"), "x".repeat(30));
});
test("getMany, approximateSize and stats shape", (t) => {
  const { db } = open(t);
  db.put("a", "1");
  db.put("b", "2");
  const many = db.getMany(["a", "b", "c"]);
  assert.equal(many.get("a"), "1");
  assert.equal(many.get("c"), undefined);
  assert.ok(db.approximateSize() > 0);
  const stats = db.stats();
  assert.equal(stats.levels.length, 7);
  assert.ok(stats.blockCache.capacityBytes > 0);
  assert.equal(stats.counters.puts, 2);
});
test("wal batch payload encode/decode", () => {
  const ops = [
    { type: 1, key: "a", value: "1", expireAt: 0 },
    { type: 2, key: "b", value: "", expireAt: 0 },
    { type: 3, key: "c", value: "x", expireAt: 123 },
  ];
  const decoded = decodeBatchPayload(encodeBatchPayload(41, ops));
  assert.equal(decoded.baseSeq, 41);
  assert.deepEqual(decoded.ops.map((op) => op.seq), [41, 42, 43]);
  assert.equal(decoded.ops[2].expireAt, 123);
});
test("range compaction only rewrites overlapping files", (t) => {
  const { db } = open(t);
  for (let i = 0; i < 50; i++) db.put(`a-${String(i).padStart(3, "0")}`, "1");
  db.flush();
  for (let i = 0; i < 50; i++) db.put(`z-${String(i).padStart(3, "0")}`, "1");
  db.flush();
  for (let i = 0; i < 50; i++) db.put(`a-${String(i).padStart(3, "0")}`, "2");
  db.flush();
  const result = db.compactRange("a-000", "a-999");
  assert.ok(result.inputs.length >= 2);
  assert.equal(db.get("a-010"), "2");
  assert.equal(db.get("z-010"), "1");
  assert.equal(db.rangeScan().length, 100);
});
test("compaction splits outputs at target file size", (t) => {
  const { db } = open(t, { targetFileSize: 400, blockSize: 256 });
  for (let i = 0; i < 300; i++) {
    db.put(`split-${String(i).padStart(4, "0")}`, "y".repeat(20));
  }
  db.flush();
  db.compactAll();
  const stats = db.stats();
  assert.ok(stats.levels[1].files > 1, `files: ${stats.levels[1].files}`);
  const ranges = stats.levels[1].tables;
  for (let i = 1; i < ranges.length; i++) {
    assert.ok(ranges[i - 1].largest < ranges[i].smallest);
  }
  assert.equal(db.get("split-0299"), "y".repeat(20));
  assert.equal(db.rangeScan().length, 300);
});
test("reopen after compaction keeps data and sequence", (t) => {
  const dir = tmpDir(t);
  let db = Db8.open(dir, { autoCompaction: false });
  db.put("a", "1");
  db.flush();
  db.put("a", "2");
  db.flush();
  db.compactAll();
  const seqBefore = db.lastSeq;
  db.close();
  db = Db8.open(dir, { autoCompaction: false });
  t.after(() => db.close());
  assert.equal(db.get("a"), "2");
  assert.ok(db.lastSeq >= seqBefore);
  db.put("b", "3");
  assert.ok(db.lastSeq > seqBefore);
});
