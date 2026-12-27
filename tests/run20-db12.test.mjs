import { test } from "node:test";
import assert from "node:assert/strict";
import {
  StreamEngine, createStreamEngine, processEvents, tumbling, sliding, session,
  BoundedOutOfOrdernessWatermark, WatermarkCombiner, TimeWindow,
  CountAggregator, SumAggregator, VarianceAggregator, ApproxDistinctAggregator,
  QuantileAggregator, HistogramAggregator, CompositeAggregator, aggregateEvents,
  KeyValueStateStore, ListStateStore, Changelog, StateStoreRegistry, WindowStateStore,
  WriteAheadLog, TransactionLog, SnapshotManager, CheckpointCoordinator, encodeRecord, decodeRecord,
  CountTrigger, EventTimeTrigger, CompositeTrigger, TriggerResult, createTrigger,
  BoundedQueue, OverflowStrategy, CreditBasedFlowControl, TokenBucketRateLimiter,
  AdaptiveBatcher, MemoryBudget, processWithBackpressure,
  StreamStreamJoin, StreamTableJoin, TemporalTable, TemporalJoin, ChangelogTable,
  hashJoin, intervalJoin, compileQuery, executeSql, parseSql, tokenizeSql,
  DedupStore, IdempotentSink, TransactionalSink, MinHeap, RingBuffer, LruMap,
  parseDuration, formatDuration, hashValue, stableStringify,
} from "../src/db12/index.mjs";

test("watermark bounded out of orderness is monotonic and tracks late", () => {
  const gen = new BoundedOutOfOrdernessWatermark(100);
  assert.equal(gen.onEvent(1000), 899);
  assert.equal(gen.onEvent(950), 899);
  assert.equal(gen.onEvent(2000), 1899);
  assert.equal(gen.onEvent(500), 1899);
  assert.equal(gen.lateCount, 1);
  const snap = gen.snapshot();
  const restored = new BoundedOutOfOrdernessWatermark(100).restore(snap);
  assert.equal(restored.watermark, 1899);
});

test("watermark combiner takes min and ignores idle partitions", () => {
  const combiner = new WatermarkCombiner(2);
  combiner.update(0, 1000);
  assert.equal(combiner.watermark, -8640000000000000);
  combiner.update(1, 500);
  assert.equal(combiner.watermark, 500);
  combiner.update(1, 2000);
  assert.equal(combiner.watermark, 1000);
  combiner.markIdle(0);
  assert.equal(combiner.watermark, 2000);
});

test("tumbling window aggregation fires on watermark", () => {
  const engine = createStreamEngine({ maxOutOfOrderness: 0 });
  const sink = [];
  engine.pipeline("p").keyBy("user").window(tumbling(1000))
    .aggregate({ total: { kind: "sum", field: "amount" }, n: { kind: "count" } })
    .sink((r) => sink.push(r));
  engine.ingest({ user: "a", amount: 10, timestamp: 100 });
  engine.ingest({ user: "a", amount: 5, timestamp: 500 });
  engine.ingest({ user: "b", amount: 7, timestamp: 200 });
  assert.equal(sink.length, 0);
  engine.ingest({ user: "a", amount: 1, timestamp: 1500 });
  assert.equal(sink.length, 2);
  const a = sink.find((r) => r.key === "a");
  assert.deepEqual(a.value, { total: 15, n: 2 });
  assert.deepEqual(a.window, { start: 0, end: 1000 });
  engine.flush();
  assert.equal(sink.length, 3);
});

test("sliding windows assign event to overlapping windows", () => {
  const assigner = sliding(2000, 1000);
  const windows = assigner.assignWindows(1500).map((w) => [w.start, w.end]);
  assert.deepEqual(windows, [[0, 2000], [1000, 3000]]);
  assert.equal(assigner.windowCount(), 2);
});

test("session windows merge nearby events and split on gap", () => {
  const { outputs } = processEvents([
    { user: "a", timestamp: 0 },
    { user: "a", timestamp: 500 },
    { user: "a", timestamp: 3000 },
  ], (p) => p.keyBy("user").window(session(1000)).aggregate({ n: { kind: "count" } }));
  assert.equal(outputs.length, 2);
  assert.deepEqual(outputs[0].window, { start: 0, end: 1500 });
  assert.equal(outputs[0].value.n, 2);
  assert.deepEqual(outputs[1].window, { start: 3000, end: 4000 });
  assert.equal(outputs[1].value.n, 1);
});

test("late data within allowed lateness refires, beyond goes to side output", () => {
  const engine = createStreamEngine({ maxOutOfOrderness: 0, allowedLateness: 5000 });
  const sink = [];
  engine.pipeline("p").keyBy("user").window(tumbling(1000))
    .aggregate({ total: { kind: "sum", field: "amount" } }).sink((r) => sink.push(r));
  engine.ingest({ user: "a", amount: 10, timestamp: 100 });
  engine.ingest({ user: "a", amount: 1, timestamp: 2000 });
  assert.equal(sink.length, 1);
  assert.equal(sink[0].value.total, 10);
  const lateOut = engine.ingest({ user: "a", amount: 5, timestamp: 300 });
  assert.equal(lateOut.length, 1);
  assert.equal(lateOut[0].value.total, 15);
  assert.equal(lateOut[0].pane.kind, "late");
  engine.advanceWatermark(10000);
  const tooLate = engine.ingest({ user: "a", amount: 99, timestamp: 400 });
  assert.equal(tooLate.length, 0);
  assert.equal(engine.sideOutputs.length, 1);
  assert.equal(engine.sideOutputs[0].event.amount, 99);
  assert.equal(engine.stats().metrics.late, 1);
});

test("count trigger fires early panes", () => {
  const engine = createStreamEngine({});
  const sink = [];
  engine.pipeline("p").keyBy("user").window(tumbling(100000))
    .aggregate({ n: { kind: "count" } }).triggerWith(new CountTrigger(2))
    .sink((r) => sink.push(r));
  engine.ingest({ user: "a", timestamp: 1 });
  assert.equal(sink.length, 0);
  engine.ingest({ user: "a", timestamp: 2 });
  assert.equal(sink.length, 1);
  assert.equal(sink[0].value.n, 2);
  assert.equal(sink[0].pane.kind, "early");
  engine.ingest({ user: "a", timestamp: 3 });
  engine.ingest({ user: "a", timestamp: 4 });
  assert.equal(sink.length, 2);
  assert.equal(sink[1].value.n, 4);
});

test("exactly-once lite dedup drops duplicate event ids", () => {
  const engine = createStreamEngine({ exactlyOnce: true });
  const sink = [];
  engine.pipeline("p").keyBy("user").window(tumbling(1000))
    .aggregate({ n: { kind: "count" } }).sink((r) => sink.push(r));
  engine.ingest({ id: "e1", user: "a", timestamp: 10 });
  const dup = engine.ingest({ id: "e1", user: "a", timestamp: 10 });
  assert.deepEqual(dup, []);
  engine.ingest({ id: "e2", user: "a", timestamp: 20 });
  engine.flush();
  assert.equal(sink[0].value.n, 2);
  assert.equal(engine.stats().metrics.duplicates, 1);
  const dedup = new DedupStore({ retentionMs: 100 });
  dedup.checkAndMark({ id: "x" }, 0);
  assert.equal(dedup.checkAndMark({ id: "x" }, 10), false);
  dedup.purge(1000);
  assert.equal(dedup.size, 0);
});

test("transform pipeline filter/map/flatMap without window", () => {
  const { outputs } = processEvents([
    { v: 1, timestamp: 1 }, { v: 2, timestamp: 2 }, { v: 3, timestamp: 3 },
  ], (p) => p.filter((e) => e.v > 1).map((e) => ({ ...e, v: e.v * 10 })).flatMap((e) => [e, e]));
  assert.equal(outputs.length, 4);
  assert.deepEqual(outputs.map((o) => o.value.v), [20, 20, 30, 30]);
});

test("aggregations merge correctly including variance and composite", () => {
  const variance = new VarianceAggregator("v");
  let a = variance.create();
  let b = variance.create();
  for (const v of [2, 4, 4]) a = variance.add(a, { v });
  for (const v of [4, 5, 5, 7, 9]) b = variance.add(b, { v });
  const merged = variance.merge(a, b);
  assert.ok(Math.abs(variance.result(merged) - 4) < 1e-9);
  const composite = new CompositeAggregator({ total: { kind: "sum", field: "v" }, n: { kind: "count" }, avg: { kind: "avg", field: "v" } });
  let acc = composite.create();
  acc = composite.add(acc, { v: 10 });
  acc = composite.add(acc, { v: 20 });
  assert.deepEqual(composite.result(acc), { total: 30, n: 2, avg: 15 });
  const restored = composite.deserialize(JSON.parse(JSON.stringify(composite.serialize(acc))));
  assert.deepEqual(composite.result(restored), { total: 30, n: 2, avg: 15 });
  assert.equal(aggregateEvents([{ v: 3 }, { v: 4 }], { kind: "sum", field: "v" }), 7);
  const sum = new SumAggregator("v");
  assert.equal(sum.result(sum.merge(sum.add(sum.create(), { v: 1 }), sum.add(sum.create(), { v: 2 }))), 3);
  const count = new CountAggregator();
  assert.equal(count.result(count.add(count.create(), {})), 1);
});

test("approx distinct, quantile and histogram aggregators", () => {
  const hll = new ApproxDistinctAggregator("user", 12);
  let acc = hll.create();
  for (let i = 0; i < 1000; i++) acc = hll.add(acc, { user: `u${i}` });
  for (let i = 0; i < 1000; i++) acc = hll.add(acc, { user: `u${i}` });
  const estimate = hll.result(acc);
  assert.ok(estimate > 850 && estimate < 1150, `estimate ${estimate}`);
  const quantile = new QuantileAggregator("v", 0.5);
  let q = quantile.create();
  for (const v of [1, 2, 3, 4, 5]) q = quantile.add(q, { v });
  assert.equal(quantile.result(q), 3);
  const histogram = new HistogramAggregator("v", [10, 20]);
  let h = histogram.create();
  for (const v of [5, 15, 25, 15]) h = histogram.add(h, { v });
  assert.deepEqual(histogram.result(h).map((b) => b.count), [1, 2, 1]);
});

test("state store kv ttl, changelog, registry snapshot and restore", () => {
  let now = 1000;
  const changelog = new Changelog();
  const kv = new KeyValueStateStore("kv", { changelog, clock: () => now, ttlMs: 100 });
  kv.put("a", 1);
  assert.equal(kv.get("a"), 1);
  assert.equal(kv.putIfAbsent("a", 2), false);
  now = 1200;
  assert.equal(kv.get("a"), undefined);
  kv.put("b", { x: 1 });
  kv.put("c", 3);
  assert.deepEqual(kv.prefix("").map((e) => e.key), ["b", "c"]);
  assert.ok(changelog.length >= 3);
  const registry = new StateStoreRegistry();
  registry.kv("main").put("k", "v");
  registry.list("items").append("k", 1);
  registry.list("items").append("k", 2);
  const snap = registry.snapshot();
  const restored = new StateStoreRegistry().restore(JSON.parse(JSON.stringify(snap)));
  assert.equal(restored.kv("main").get("k"), "v");
  assert.deepEqual(restored.list("items").get("k"), [1, 2]);
  const tampered = JSON.parse(JSON.stringify(snap));
  tampered.stores.main.entries[0].value = "evil";
  assert.throws(() => new StateStoreRegistry().restore(tampered), /checksum/);
  const list = new ListStateStore("l");
  list.append("k", 1);
  list.append("k", 2);
  assert.equal(list.removeFirst("k", (v) => v === 1), true);
  assert.deepEqual(list.get("k"), [2]);
  const windows = new WindowStateStore("w", { retentionMs: 0 });
  windows.put("a", new TimeWindow(0, 1000), 42);
  assert.equal(windows.get("a", new TimeWindow(0, 1000)), 42);
  assert.equal(windows.purgeExpired(1000), 1);
});

test("WAL checksum, serialize roundtrip and transaction recovery", () => {
  const wal = new WriteAheadLog();
  wal.append("event", { v: 1 });
  wal.append("event", { v: 2 });
  assert.equal(wal.verifyAll().ok, true);
  const restored = WriteAheadLog.deserialize(wal.serialize());
  assert.equal(restored.length, 2);
  assert.equal(restored.read(2)[0].payload.v, 2);
  assert.throws(() => WriteAheadLog.deserialize('{"lsn":1,"type":"x","payload":{},"checksum":1}\n'), /checksum/);
  const txLog = new TransactionLog(new WriteAheadLog());
  const tx1 = txLog.begin();
  txLog.record(tx1, { op: "put", key: "a", value: 1 });
  txLog.commit(tx1);
  const tx2 = txLog.begin();
  txLog.record(tx2, { op: "put", key: "b", value: 2 });
  txLog.abort(tx2);
  const recoverable = txLog.recoverableOperations();
  assert.equal(recoverable.length, 1);
  assert.equal(recoverable[0].payload.key, "a");
  assert.deepEqual(decodeRecord(encodeRecord({ hello: "world" })), { hello: "world" });
});

test("snapshot manager and checkpoint coordinator recovery", () => {
  const snapshots = new SnapshotManager({ keep: 2 });
  snapshots.create({ v: 1 });
  const second = snapshots.create({ v: 2 });
  snapshots.create({ v: 3 });
  assert.equal(snapshots.list().length, 2);
  assert.deepEqual(snapshots.restore(), { v: 3 });
  assert.equal(snapshots.verify(second), true);
  const coordinator = new CheckpointCoordinator({});
  coordinator.wal.append("event", { v: 1 });
  coordinator.checkpoint({ total: 10 });
  coordinator.wal.append("event", { v: 2 });
  const recovery = coordinator.recover();
  assert.deepEqual(recovery.state, { total: 10 });
  assert.equal(recovery.replayEntries.length, 1);
});

test("engine checkpoint and restore reverts window state and dedup", () => {
  const engine = createStreamEngine({ exactlyOnce: true });
  const sink = [];
  engine.pipeline("p").keyBy("user").window(tumbling(10000))
    .aggregate({ total: { kind: "sum", field: "amount" } }).sink((r) => sink.push(r));
  engine.ingest({ id: "e1", user: "a", amount: 10, timestamp: 100 });
  const snapshot = engine.checkpoint();
  engine.ingest({ id: "e2", user: "a", amount: 5, timestamp: 200 });
  engine.restoreFromCheckpoint(snapshot.id);
  const dup = engine.ingest({ id: "e1", user: "a", amount: 10, timestamp: 100 });
  assert.deepEqual(dup, []);
  engine.ingest({ id: "e3", user: "a", amount: 1, timestamp: 300 });
  engine.flush();
  assert.equal(sink[sink.length - 1].value.total, 11);
});

test("stream-stream interval join with outer expiry", () => {
  const join = new StreamStreamJoin({ key: "user", lowerBound: 100, upperBound: 100, joinType: "left" });
  assert.deepEqual(join.onLeft({ user: "a", timestamp: 1000, v: "L" }), []);
  const matched = join.onRight({ user: "a", timestamp: 1050, v: "R" });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].left.v, "L");
  join.onLeft({ user: "b", timestamp: 1000, v: "orphan" });
  const expired = join.advanceWatermark(2000);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].right, null);
  const batch = intervalJoin(
    [{ user: "x", timestamp: 0 }], [{ user: "x", timestamp: 50 }],
    { key: "user", window: 100 },
  );
  assert.equal(batch.length, 1);
});

test("stream-table, temporal and changelog table joins", () => {
  const table = new Map([["a", { name: "Alice" }]]);
  const join = new StreamTableJoin(table, { key: "user", joinType: "left" });
  assert.equal(join.onEvent({ user: "a", timestamp: 1 }).table.name, "Alice");
  assert.equal(join.onEvent({ user: "z", timestamp: 2 }).matched, false);
  const temporal = new TemporalTable({ key: "user", time: "timestamp" });
  temporal.put({ user: "a", rate: 1, timestamp: 0 });
  temporal.put({ user: "a", rate: 2, timestamp: 1000 });
  assert.equal(temporal.asOf("a", 500).rate, 1);
  assert.equal(temporal.asOf("a", 1500).rate, 2);
  assert.equal(temporal.asOf("a", -1), null);
  const temporalJoin = new TemporalJoin(temporal, { key: "user" });
  assert.equal(temporalJoin.onEvent({ user: "a", timestamp: 1200 }).table.rate, 2);
  const changelogTable = new ChangelogTable({ key: "id" });
  changelogTable.apply({ value: { id: 1, v: "a" } });
  const update = changelogTable.apply({ value: { id: 1, v: "b" } });
  assert.equal(update.op, "update");
  assert.equal(update.previous.v, "a");
  changelogTable.apply({ op: "delete", key: 1 });
  assert.equal(changelogTable.size, 0);
  const hashed = hashJoin([{ id: 1 }, { id: 2 }], [{ id: 1, x: 9 }], { key: "id", joinType: "left" });
  assert.equal(hashed.length, 2);
  assert.equal(hashed[1].right, null);
});

test("SQL lite select where case functions and ordering", () => {
  const rows = executeSql(
    "SELECT user, amount * 2 AS doubled, CASE WHEN amount > 10 THEN 'big' ELSE 'small' END AS size FROM orders WHERE amount >= 5 ORDER BY doubled DESC LIMIT 2",
    [
      { user: "a", amount: 3 }, { user: "b", amount: 20 },
      { user: "c", amount: 10 }, { user: "d", amount: 30 },
    ],
  );
  assert.deepEqual(rows.map((r) => r.user), ["d", "b"]);
  assert.equal(rows[0].size, "big");
  const filtered = executeSql(
    "SELECT UPPER(name) AS name FROM t WHERE name LIKE 'a%' AND age BETWEEN 18 AND 30 AND city IN ('WAW', 'KRK')",
    [{ name: "ala", age: 20, city: "WAW" }, { name: "bob", age: 20, city: "WAW" }],
  );
  assert.deepEqual(filtered, [{ name: "ALA" }]);
  assert.ok(tokenizeSql("SELECT a FROM t").length > 3);
  assert.equal(parseSql("SELECT a FROM t").from, "t");
  assert.throws(() => parseSql("SELECT FROM"), /unexpected|expected/);
});

test("SQL lite group by with tumbling window and having", () => {
  const rows = executeSql(
    "SELECT user, SUM(amount) AS total, COUNT(*) AS n FROM orders GROUP BY user, TUMBLE(timestamp, 1000) HAVING total > 10",
    [
      { user: "a", amount: 10, timestamp: 100 },
      { user: "a", amount: 5, timestamp: 500 },
      { user: "b", amount: 3, timestamp: 200 },
      { user: "a", amount: 20, timestamp: 1500 },
    ],
  );
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { user: "a", total: 15, n: 2, window_start: 0, window_end: 1000 });
  assert.equal(rows[1].total, 20);
  const query = compileQuery("SELECT AVG(v) AS avg FROM t");
  assert.deepEqual(query.execute([{ v: 10 }, { v: 20 }]), [{ avg: 15 }]);
});

test("engine SQL registration for projecting and aggregating queries", () => {
  const engine = createStreamEngine({});
  const projected = [];
  engine.registerQuery("SELECT user, amount FROM orders WHERE amount > 5", (r) => projected.push(r));
  const aggregated = [];
  engine.registerQuery("SELECT user, SUM(amount) AS total FROM orders GROUP BY user", (r) => aggregated.push(r));
  engine.ingest({ user: "a", amount: 10, timestamp: 1 });
  engine.ingest({ user: "a", amount: 2, timestamp: 2 });
  assert.equal(projected.length, 1);
  engine.flush();
  assert.equal(aggregated.length, 1);
  assert.equal(aggregated[0].value.total, 12);
});

test("backpressure queue strategies credits and rate limiter", async () => {
  const dropOldest = new BoundedQueue(2, { strategy: OverflowStrategy.DROP_OLDEST });
  dropOldest.tryEnqueue(1);
  dropOldest.tryEnqueue(2);
  dropOldest.tryEnqueue(3);
  assert.deepEqual(dropOldest.drain(), [2, 3]);
  const failing = new BoundedQueue(1, { strategy: OverflowStrategy.FAIL });
  failing.tryEnqueue(1);
  assert.throws(() => failing.tryEnqueue(2), /queue is full/);
  const blocking = new BoundedQueue(1, { strategy: OverflowStrategy.BLOCK });
  await blocking.enqueue("a");
  const pending = blocking.enqueue("b");
  assert.equal(blocking.tryDequeue(), "a");
  await pending;
  assert.equal(blocking.tryDequeue(), "b");
  const credits = new CreditBasedFlowControl(2);
  assert.equal(credits.tryAcquire(), true);
  assert.equal(credits.tryAcquire(), true);
  assert.equal(credits.tryAcquire(), false);
  credits.release();
  assert.equal(credits.tryAcquire(), true);
  let now = 0;
  const limiter = new TokenBucketRateLimiter(10, 2, { clock: () => now });
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), false);
  now = 1000;
  assert.equal(limiter.tryAcquire(), true);
  const batcher = new AdaptiveBatcher({ initialBatch: 2, maxBatch: 8 });
  assert.equal(batcher.offer(1), null);
  assert.deepEqual(batcher.offer(2), [1, 2]);
  const budget = new MemoryBudget(1000);
  const id = budget.tryAllocate({ a: "hello" });
  assert.ok(id !== null);
  assert.equal(budget.free(id), true);
  const result = await processWithBackpressure([1, 2, 3, 4], async () => {}, { capacity: 2, concurrency: 2 });
  assert.equal(result.processed, 4);
});

test("engine offer applies backpressure when queue is full", () => {
  const engine = createStreamEngine({ queueCapacity: 1 });
  engine.pipeline("p").sink(() => {});
  assert.equal(engine.offer({ timestamp: 1 }), true);
  assert.equal(engine.offer({ timestamp: 2 }), false);
  engine.drainQueue();
  assert.equal(engine.offer({ timestamp: 3 }), true);
});

test("idempotent and transactional sinks", () => {
  const seen = [];
  const idempotent = new IdempotentSink((r) => seen.push(r), (r) => r.id);
  assert.equal(idempotent.emit({ id: 1 }), true);
  assert.equal(idempotent.emit({ id: 1 }), false);
  assert.equal(seen.length, 1);
  const committed = [];
  const transactional = new TransactionalSink((r) => committed.push(r));
  transactional.emit({ v: 1 });
  transactional.abort();
  transactional.emit({ v: 2 });
  assert.equal(committed.length, 0);
  transactional.commit();
  assert.deepEqual(committed, [{ v: 2 }]);
});

test("triggers composite and factory", () => {
  const window = new TimeWindow(0, 1000);
  assert.equal(new EventTimeTrigger().onEventTime(1000, window), TriggerResult.FIRE);
  assert.equal(new EventTimeTrigger().onEventTime(999, window), TriggerResult.CONTINUE);
  const composite = new CompositeTrigger([new CountTrigger(1), new EventTimeTrigger()], "any");
  assert.equal(composite.onElement({}, 0, window, { key: "a" }), TriggerResult.FIRE);
  assert.equal(createTrigger({ kind: "count", count: 3 }).count, 3);
});

test("util heap ring buffer lru durations and hashing", () => {
  const heap = new MinHeap();
  for (const v of [5, 1, 3, 2]) heap.push(v);
  assert.deepEqual(heap.drain(), [1, 2, 3, 5]);
  const ring = new RingBuffer(2);
  ring.push(1);
  ring.push(2);
  ring.push(3);
  assert.deepEqual(ring.toArray(), [2, 3]);
  assert.equal(ring.dropped, 1);
  const lru = new LruMap(2);
  lru.set("a", 1);
  lru.set("b", 2);
  lru.get("a");
  lru.set("c", 3);
  assert.equal(lru.has("b"), false);
  assert.equal(parseDuration("2s"), 2000);
  assert.equal(parseDuration("1m"), 60000);
  assert.equal(formatDuration(65000), "1m 5s");
  assert.equal(hashValue({ a: 1, b: 2 }), hashValue({ b: 2, a: 1 }));
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
});

test("engine stats expose watermark metrics and queue", () => {
  const engine = new StreamEngine({ name: "stats-engine" });
  engine.pipeline("p").sink(() => {});
  engine.ingest({ timestamp: 100 });
  const stats = engine.stats();
  assert.equal(stats.name, "stats-engine");
  assert.equal(stats.metrics.ingested, 1);
  assert.equal(stats.watermark, 99);
  assert.ok(stats.queue.capacity > 0);
});
