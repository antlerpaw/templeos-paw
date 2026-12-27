import assert from "node:assert/strict";
import test from "node:test";
import {
  ManualClock,
  MessageSystem,
  SchemaRegistry,
  WriteAheadLog,
  createMessageSystem,
  decodeBatch,
  encodeBatch,
  validateAgainstSchema,
} from "../src/db11/index.mjs";
function system() {
  const clock = new ManualClock(1000000);
  return { clock, sys: createMessageSystem({ clock, brokerCount: 3 }) };
}
test("produce/fetch preserves per-partition ordering by key", () => {
  const { sys } = system();
  sys.createTopic("orders", { partitions: 4, replicationFactor: 2 });
  for (let i = 0; i < 20; i += 1) sys.produce("orders", { key: "user-1", value: { i } });
  const all = sys.broker.fetchAll("orders");
  assert.equal(all.length, 20);
  const partition = all[0].partition;
  assert.ok(all.every((r) => r.partition === partition));
  assert.deepEqual(all.map((r) => r.value.i), Array.from({ length: 20 }, (_, i) => i));
  assert.deepEqual(all.map((r) => r.offset), Array.from({ length: 20 }, (_, i) => i));
});
test("round-robin partitioner spreads null keys", () => {
  const { sys } = system();
  sys.createTopic("events", { partitions: 3, replicationFactor: 1 });
  const partitions = [];
  for (let i = 0; i < 6; i += 1) partitions.push(sys.produce("events", { value: i, partitioner: "round-robin" }).partition);
  assert.deepEqual(partitions, [0, 1, 2, 0, 1, 2]);
});
test("idempotent producer deduplicates retries", () => {
  const { sys } = system();
  sys.createTopic("payments", { partitions: 1, replicationFactor: 1 });
  const producer = sys.producer({ producerId: "p1" });
  const first = producer.send("payments", { key: "a", value: 1 });
  const retry = sys.produce("payments", { key: "a", value: 1, partition: 0, producerId: "p1", sequence: 0, epoch: producer.epoch });
  assert.equal(retry.duplicate, true);
  assert.equal(retry.offset, first.offset);
  assert.equal(sys.fetch("payments", 0, 0, 10).length, 1);
});
test("out-of-order sequence is rejected", () => {
  const { sys } = system();
  sys.createTopic("seq", { partitions: 1, replicationFactor: 1 });
  sys.produce("seq", { value: 1, partition: 0, producerId: "p", sequence: 0 });
  assert.throws(() => sys.produce("seq", { value: 2, partition: 0, producerId: "p", sequence: 5 }), /out of order/);
});
test("fenced producer epoch is rejected", () => {
  const { sys } = system();
  sys.createTopic("fence", { partitions: 1, replicationFactor: 1 });
  const first = sys.producer({ producerId: "p" });
  sys.producer({ producerId: "p" });
  assert.throws(() => sys.produce("fence", { value: 1, partition: 0, producerId: "p", sequence: 0, epoch: first.epoch }), /fenced/);
});
test("consumer group rebalance splits partitions and tracks generation", () => {
  const { sys } = system();
  sys.createTopic("jobs", { partitions: 4, replicationFactor: 1 });
  const a = sys.consumer({ groupId: "g", memberId: "a" });
  a.subscribe(["jobs"]);
  assert.equal(a.assignment.length, 4);
  const genBefore = sys.coordinator.getGroup("g").generation;
  const b = sys.consumer({ groupId: "g", memberId: "b" });
  b.subscribe(["jobs"]);
  a.refreshAssignment();
  assert.equal(a.assignment.length, 2);
  assert.equal(b.assignment.length, 2);
  assert.ok(sys.coordinator.getGroup("g").generation > genBefore);
  const owned = [...a.assignment, ...b.assignment].map((p) => p.partition).sort();
  assert.deepEqual(owned, [0, 1, 2, 3]);
});
test("sticky assignor keeps partitions on rebalance", () => {
  const { sys } = system();
  sys.createTopic("sticky-topic", { partitions: 4, replicationFactor: 1 });
  const a = sys.consumer({ groupId: "sg", memberId: "a", assignor: "sticky" });
  const b = sys.consumer({ groupId: "sg", memberId: "b", assignor: "sticky" });
  a.subscribe(["sticky-topic"]);
  b.subscribe(["sticky-topic"]);
  a.refreshAssignment();
  const beforeA = a.assignment.map((p) => p.partition);
  const c = sys.consumer({ groupId: "sg", memberId: "c", assignor: "sticky" });
  c.subscribe(["sticky-topic"]);
  a.refreshAssignment();
  assert.ok(a.assignment.every((p) => beforeA.includes(p.partition)));
});
test("commit offsets and lag metrics", () => {
  const { sys } = system();
  sys.createTopic("lag-topic", { partitions: 1, replicationFactor: 1 });
  for (let i = 0; i < 5; i += 1) sys.produce("lag-topic", { value: i });
  const consumer = sys.consumer({ groupId: "lg", memberId: "m" });
  consumer.subscribe(["lag-topic"]);
  const records = consumer.poll(3);
  assert.equal(records.length, 3);
  consumer.commitSync();
  const lag = sys.lag("lg");
  assert.equal(lag.summary.totalLag, 2);
  assert.equal(consumer.committed("lag-topic", 0), 3);
  const rest = consumer.poll(10);
  assert.deepEqual(rest.map((r) => r.value), [3, 4]);
});
test("new consumer resumes from committed offset", () => {
  const { sys } = system();
  sys.createTopic("resume", { partitions: 1, replicationFactor: 1 });
  for (let i = 0; i < 4; i += 1) sys.produce("resume", { value: i });
  const first = sys.consumer({ groupId: "rg", memberId: "m1" });
  first.subscribe(["resume"]);
  first.poll(2);
  first.commitSync();
  first.close();
  const second = sys.consumer({ groupId: "rg", memberId: "m2" });
  second.subscribe(["resume"]);
  assert.deepEqual(second.poll(10).map((r) => r.value), [2, 3]);
});
test("session timeout expires members and rebalances", () => {
  const { clock, sys } = system();
  sys.createTopic("timeout-topic", { partitions: 2, replicationFactor: 1 });
  const a = sys.consumer({ groupId: "tg", memberId: "a", sessionTimeoutMs: 5000 });
  const b = sys.consumer({ groupId: "tg", memberId: "b", sessionTimeoutMs: 5000 });
  a.subscribe(["timeout-topic"]);
  b.subscribe(["timeout-topic"]);
  clock.advance(6000);
  sys.coordinator.heartbeat("tg", "a");
  const expired = sys.coordinator.expireMembers(clock.now());
  assert.deepEqual(expired, [{ groupId: "tg", memberId: "b" }]);
  a.refreshAssignment();
  assert.equal(a.assignment.length, 2);
});
test("retention by time deletes old records", () => {
  const { clock, sys } = system();
  sys.createTopic("retention", { partitions: 1, replicationFactor: 1, retentionMs: 10000 });
  sys.produce("retention", { value: "old" });
  clock.advance(20000);
  sys.produce("retention", { value: "new" });
  sys.broker.applyRetention("retention", clock.now());
  const records = sys.broker.fetchAll("retention");
  assert.deepEqual(records.map((r) => r.value), ["new"]);
});
test("retention by size trims log", () => {
  const { sys } = system();
  sys.createTopic("size-retention", { partitions: 1, replicationFactor: 1, retentionBytes: 400, retentionMs: -1 });
  for (let i = 0; i < 20; i += 1) sys.produce("size-retention", { value: `value-${i}-padding` });
  sys.broker.applyRetention("size-retention");
  const description = sys.describeTopic("size-retention");
  assert.ok(description.partitions[0].sizeBytes <= 400);
  assert.ok(description.partitions[0].logStartOffset > 0);
});
test("compaction keeps latest value per key and tombstones expire", () => {
  const { clock, sys } = system();
  sys.createTopic("changelog", { partitions: 1, replicationFactor: 1, cleanupPolicy: "compact", retentionMs: -1, deleteRetentionMs: 1000 });
  sys.produce("changelog", { key: "a", value: 1 });
  sys.produce("changelog", { key: "b", value: 1 });
  sys.produce("changelog", { key: "a", value: 2 });
  sys.produce("changelog", { key: "b", value: null });
  let result = sys.broker.compactTopic("changelog", clock.now());
  assert.equal(result[0].removedRecords, 2);
  let records = sys.broker.fetchAll("changelog");
  assert.deepEqual(records.map((r) => [r.key, r.value]), [["a", 2], ["b", null]]);
  clock.advance(2000);
  result = sys.broker.compactTopic("changelog", clock.now());
  records = sys.broker.fetchAll("changelog");
  assert.deepEqual(records.map((r) => r.key), ["a"]);
  const next = sys.produce("changelog", { key: "c", value: 3 });
  assert.equal(next.offset, 4);
});
test("delayed messages become visible after delay", () => {
  const { clock, sys } = system();
  sys.createTopic("delayed", { partitions: 1, replicationFactor: 1 });
  const result = sys.produce("delayed", { value: "later", delayMs: 5000 });
  assert.equal(result.delayed, true);
  assert.equal(sys.fetch("delayed", 0, 0, 10).length, 0);
  clock.advance(5000);
  const records = sys.fetch("delayed", 0, 0, 10);
  assert.equal(records.length, 1);
  assert.equal(records[0].value, "later");
});
test("priority ordering topic returns high priority first", () => {
  const { sys } = system();
  sys.createTopic("prio", { partitions: 1, replicationFactor: 1, priorityOrdering: true });
  sys.produce("prio", { value: "low", priority: 1 });
  sys.produce("prio", { value: "high", priority: 10 });
  sys.produce("prio", { value: "mid", priority: 5 });
  assert.deepEqual(sys.fetch("prio", 0, 0, 10).map((r) => r.value), ["high", "mid", "low"]);
});
test("FIFO queue preserves group ordering and blocks inflight group", () => {
  const { sys } = system();
  sys.createQueue("work.fifo", { fifo: true });
  sys.sendToQueue("work.fifo", { body: "a1", groupId: "a", dedupId: "1" });
  sys.sendToQueue("work.fifo", { body: "a2", groupId: "a", dedupId: "2" });
  sys.sendToQueue("work.fifo", { body: "b1", groupId: "b", dedupId: "3" });
  const first = sys.receiveFromQueue("work.fifo", { maxMessages: 10 });
  assert.deepEqual(first.map((m) => m.body), ["a1", "b1"]);
  sys.deleteFromQueue("work.fifo", first[0].receiptHandle);
  const second = sys.receiveFromQueue("work.fifo", { maxMessages: 10 });
  assert.deepEqual(second.map((m) => m.body), ["a2"]);
});
test("FIFO deduplication by dedup id and content", () => {
  const { clock, sys } = system();
  sys.createQueue("dedup.fifo", { fifo: true, deduplicationWindowMs: 10000 });
  const first = sys.sendToQueue("dedup.fifo", { body: "x", groupId: "g", dedupId: "same" });
  const second = sys.sendToQueue("dedup.fifo", { body: "x", groupId: "g", dedupId: "same" });
  assert.equal(second.deduplicated, true);
  assert.equal(second.messageId, first.messageId);
  clock.advance(11000);
  const third = sys.sendToQueue("dedup.fifo", { body: "x", groupId: "g", dedupId: "same" });
  assert.equal(third.deduplicated, false);
  sys.createQueue("content.fifo", { fifo: true, contentBasedDeduplication: true });
  sys.sendToQueue("content.fifo", { body: { n: 1 }, groupId: "g" });
  const dup = sys.sendToQueue("content.fifo", { body: { n: 1 }, groupId: "g" });
  assert.equal(dup.deduplicated, true);
});
test("visibility timeout redelivers unacked message", () => {
  const { clock, sys } = system();
  sys.createQueue("vis", { visibilityTimeoutMs: 5000 });
  sys.sendToQueue("vis", { body: "hello" });
  const first = sys.receiveFromQueue("vis", { maxMessages: 1 });
  assert.equal(first.length, 1);
  assert.equal(sys.receiveFromQueue("vis", { maxMessages: 1 }).length, 0);
  clock.advance(5001);
  const second = sys.receiveFromQueue("vis", { maxMessages: 1 });
  assert.equal(second.length, 1);
  assert.equal(second[0].receiveCount, 2);
  sys.deleteFromQueue("vis", second[0].receiptHandle);
  clock.advance(10000);
  assert.equal(sys.receiveFromQueue("vis", { maxMessages: 1 }).length, 0);
});
test("changeVisibility extends and nacks", () => {
  const { clock, sys } = system();
  sys.createQueue("vis2", { visibilityTimeoutMs: 1000 });
  sys.sendToQueue("vis2", { body: "m" });
  const [message] = sys.receiveFromQueue("vis2");
  sys.queues.changeVisibility("vis2", message.receiptHandle, 10000);
  clock.advance(2000);
  assert.equal(sys.receiveFromQueue("vis2").length, 0);
  const queue = sys.queues.getQueue("vis2");
  queue.nack(message.receiptHandle);
  assert.equal(sys.receiveFromQueue("vis2").length, 1);
});
test("DLQ after maxReceiveCount and redrive", () => {
  const { clock, sys } = system();
  sys.createQueue("dlq-target", {});
  sys.createQueue("main", { visibilityTimeoutMs: 1000, maxReceiveCount: 2, deadLetterQueue: "dlq-target" });
  sys.sendToQueue("main", { body: "poison" });
  let [message] = sys.receiveFromQueue("main");
  assert.equal(message.receiveCount, 1);
  clock.advance(1001);
  [message] = sys.receiveFromQueue("main");
  assert.equal(message.receiveCount, 2);
  clock.advance(1001);
  const moved = sys.sweepDeadLetters("main");
  assert.equal(moved.length, 1);
  assert.equal(sys.receiveFromQueue("main").length, 0);
  const dead = sys.receiveFromQueue("dlq-target");
  assert.equal(dead[0].body, "poison");
  assert.equal(dead[0].attributes.originalQueue, "main");
  sys.deleteFromQueue("dlq-target", dead[0].receiptHandle);
  sys.sendToQueue("dlq-target", { body: "retry-me" });
  const redriven = sys.queues.redrive("dlq-target", "main");
  assert.equal(redriven.length, 1);
  assert.equal(sys.receiveFromQueue("main")[0].body, "retry-me");
});
test("queue delay and priority with aging", () => {
  const { clock, sys } = system();
  sys.createQueue("prio-q", {});
  sys.sendToQueue("prio-q", { body: "low", priority: 1 });
  sys.sendToQueue("prio-q", { body: "high", priority: 9 });
  sys.sendToQueue("prio-q", { body: "delayed", priority: 99, delayMs: 5000 });
  const received = sys.receiveFromQueue("prio-q", { maxMessages: 2 });
  assert.deepEqual(received.map((m) => m.body), ["high", "low"]);
  assert.equal(sys.receiveFromQueue("prio-q", { maxMessages: 1 }).length, 0);
  clock.advance(5000);
  assert.equal(sys.receiveFromQueue("prio-q", { maxMessages: 1 })[0].body, "delayed");
});
test("schema registry validates and enforces backward compatibility", () => {
  const { sys } = system();
  sys.registerSchema("user-value", {
    type: "object",
    required: ["id", "name"],
    properties: { id: { type: "integer", minimum: 1 }, name: { type: "string", minLength: 1 }, email: { type: "string", format: "email" } },
    additionalProperties: false,
  });
  sys.createTopic("users", { partitions: 1, replicationFactor: 1, schemaSubject: "user-value" });
  sys.produce("users", { key: "1", value: { id: 1, name: "Osaka" } });
  assert.throws(() => sys.produce("users", { key: "2", value: { id: 0, name: "x" } }), /schema validation/);
  assert.throws(() => sys.produce("users", { key: "3", value: { id: 3 } }), /schema validation/);
  assert.throws(
    () => sys.registerSchema("user-value", { type: "object", required: ["id", "name", "age"], properties: { id: { type: "integer" }, name: { type: "string" }, age: { type: "integer" } } }),
    /incompatible/,
  );
  const ok = sys.registerSchema("user-value", {
    type: "object",
    required: ["id", "name"],
    properties: { id: { type: "integer", minimum: 1 }, name: { type: "string" }, nickname: { type: "string", default: "" } },
  });
  assert.equal(ok.version, 2);
});
test("JSON schema subset combinators and refs", () => {
  const schema = {
    $defs: { positive: { type: "integer", minimum: 1 } },
    type: "object",
    properties: {
      count: { $ref: "#/$defs/positive" },
      tags: { type: "array", items: { type: "string" }, uniqueItems: true },
      kind: { enum: ["a", "b"] },
    },
    anyOf: [{ required: ["count"] }, { required: ["kind"] }],
  };
  assert.equal(validateAgainstSchema(schema, { count: 2, tags: ["x"], kind: "a" }).length, 0);
  assert.ok(validateAgainstSchema(schema, { count: 0 }).length > 0);
  assert.ok(validateAgainstSchema(schema, { tags: ["x", "x"], kind: "c" }).length > 0);
  const registry = new SchemaRegistry();
  registry.register("s", schema);
  assert.equal(registry.validate("s", { kind: "b" }).valid, true);
});
test("transaction commit is atomic and abort discards staged records", () => {
  const { sys } = system();
  sys.createTopic("tx-in", { partitions: 1, replicationFactor: 1 });
  sys.createTopic("tx-out", { partitions: 1, replicationFactor: 1 });
  const aborted = sys.beginTransaction("tx-1");
  sys.transactions.produce(aborted.txId, "tx-out", { key: "a", value: 1 });
  sys.abortTransaction(aborted.txId);
  assert.equal(sys.fetch("tx-out", 0, 0, 10).length, 0);
  const committed = sys.beginTransaction("tx-1");
  sys.transactions.produce(committed.txId, "tx-out", { key: "a", value: 2 });
  sys.transactions.produce(committed.txId, "tx-out", { key: "b", value: 3 });
  const result = sys.commitTransaction(committed.txId);
  assert.equal(result.produced.length, 2);
  assert.deepEqual(sys.fetch("tx-out", 0, 0, 10).map((r) => r.value), [2, 3]);
});
test("exactly-once consume-process-produce commits offsets with output", () => {
  const { sys } = system();
  sys.createTopic("eo-in", { partitions: 1, replicationFactor: 1 });
  sys.createTopic("eo-out", { partitions: 1, replicationFactor: 1 });
  for (let i = 0; i < 3; i += 1) sys.produce("eo-in", { key: String(i), value: i });
  const consumer = sys.consumer({ groupId: "eo-g", memberId: "m", isolationLevel: "read_committed" });
  consumer.subscribe(["eo-in"]);
  const result = sys.exactlyOnce({
    consumer,
    transactionalId: "eo-tx",
    outputTopic: "eo-out",
    transform: (record) => ({ key: record.key, value: record.value * 10 }),
  });
  assert.equal(result.processed, 3);
  assert.deepEqual(sys.fetch("eo-out", 0, 0, 10).map((r) => r.value), [0, 10, 20]);
  assert.equal(consumer.committed("eo-in", 0), 3);
  assert.equal(sys.lag("eo-g").summary.totalLag, 0);
});
test("broker failure elects ISR leader and recovery rejoins ISR", () => {
  const { sys } = system();
  sys.createTopic("replicated", { partitions: 1, replicationFactor: 3, minInsyncReplicas: 2 });
  sys.produce("replicated", { value: 1 });
  const before = sys.describeTopic("replicated").partitions[0];
  assert.equal(before.isr.length, 3);
  const failed = sys.failBroker(before.leader);
  assert.equal(failed.elections.length, 1);
  assert.notEqual(failed.elections[0].newLeader, before.leader);
  sys.produce("replicated", { value: 2 });
  const during = sys.describeTopic("replicated").partitions[0];
  assert.equal(during.isr.length, 2);
  assert.equal(during.underReplicated, true);
  sys.recoverBroker(before.leader);
  const after = sys.describeTopic("replicated").partitions[0];
  assert.equal(after.isr.length, 3);
  assert.deepEqual(sys.fetch("replicated", 0, 0, 10).map((r) => r.value), [1, 2]);
});
test("acks=all fails when ISR below minInsyncReplicas", () => {
  const { sys } = system();
  sys.createTopic("isr-topic", { partitions: 1, replicationFactor: 3, minInsyncReplicas: 2 });
  const leader = sys.describeTopic("isr-topic").partitions[0].leader;
  for (const broker of sys.broker.brokers) {
    if (broker.id !== leader) sys.failBroker(broker.id);
  }
  assert.throws(() => sys.produce("isr-topic", { value: 1, acks: "all" }), /not enough replicas/);
  const ok = sys.produce("isr-topic", { value: 1, acks: 1 });
  assert.equal(ok.offset, 0);
});
test("follower lag shrinks ISR", () => {
  const { sys } = system();
  sys.createTopic("lag-repl", { partitions: 1, replicationFactor: 2, minInsyncReplicas: 1 });
  const info = sys.describeTopic("lag-repl").partitions[0];
  const follower = info.replicas.find((r) => r.brokerId !== info.leader).brokerId;
  sys.broker.setFollowerLag(follower, 5);
  for (let i = 0; i < 3; i += 1) sys.produce("lag-repl", { value: i, acks: 1 });
  const after = sys.describeTopic("lag-repl").partitions[0];
  assert.ok(!after.isr.includes(follower));
  sys.broker.setFollowerLag(follower, 0);
  sys.produce("lag-repl", { value: 3, acks: 1 });
  assert.ok(sys.describeTopic("lag-repl").partitions[0].isr.includes(follower));
});
test("snapshot serialize/restore recovers topics queues offsets schemas", () => {
  const { clock, sys } = system();
  sys.registerSchema("snap-value", { type: "object", required: ["n"], properties: { n: { type: "integer" } } });
  sys.createTopic("snap", { partitions: 2, replicationFactor: 2, schemaSubject: "snap-value" });
  sys.produce("snap", { key: "a", value: { n: 1 } });
  sys.produce("snap", { key: "b", value: { n: 2 } });
  sys.createQueue("snap-q", {});
  sys.sendToQueue("snap-q", { body: "queued" });
  const consumer = sys.consumer({ groupId: "snap-g", memberId: "m" });
  consumer.subscribe(["snap"]);
  consumer.poll(10);
  consumer.commitSync();
  const serialized = sys.serialize();
  const restored = MessageSystem.deserialize(serialized, { clock });
  assert.equal(restored.broker.fetchAll("snap").length, 2);
  assert.equal(restored.receiveFromQueue("snap-q")[0].body, "queued");
  assert.equal(restored.schemas.get("snap-value").version, 1);
  assert.equal(restored.lag("snap-g").summary.totalLag, 0);
  assert.throws(() => MessageSystem.deserialize(serialized.slice(0, -4) + "AAAA", { clock }), /checksum|decode|snapshot/);
});
test("WAL records events, verifies checksums, replays", () => {
  const { sys } = system();
  sys.createTopic("wal-topic", { partitions: 1, replicationFactor: 1 });
  sys.produce("wal-topic", { value: 1 });
  assert.ok(sys.wal.size >= 2);
  assert.equal(sys.wal.verify().valid, true);
  const restoredWal = WriteAheadLog.deserialize(sys.wal.serialize());
  assert.equal(restoredWal.size, sys.wal.size);
  const corrupted = WriteAheadLog.deserialize(sys.wal.serialize());
  corrupted.entries[0].payload = { tampered: true };
  assert.equal(corrupted.verify().valid, false);
});
test("record batch codec round-trips with CRC", () => {
  const records = [
    { topic: "t", partition: 0, offset: 0, key: "a", value: { n: 1 }, headers: { h: "v" }, timestamp: 123, producerId: "p", sequence: 0, priority: 1 },
    { topic: "t", partition: 0, offset: 1, key: null, value: "text", headers: {}, timestamp: 124, producerId: null, sequence: null, priority: 0 },
  ];
  const decoded = decodeBatch(encodeBatch(records));
  assert.deepEqual(decoded, records);
});
test("offset out of range and seek behaviours", () => {
  const { sys } = system();
  sys.createTopic("seek-topic", { partitions: 1, replicationFactor: 1 });
  for (let i = 0; i < 3; i += 1) sys.produce("seek-topic", { value: i });
  assert.throws(() => sys.fetch("seek-topic", 0, 99, 1), /out of range/);
  const consumer = sys.consumer({ groupId: "seek-g", memberId: "m" });
  consumer.subscribe(["seek-topic"]);
  consumer.seekToEnd();
  assert.equal(consumer.poll(10).length, 0);
  consumer.seekToBeginning();
  assert.equal(consumer.poll(10).length, 3);
  consumer.seek("seek-topic", 0, 1);
  assert.deepEqual(consumer.poll(10).map((r) => r.value), [1, 2]);
});
test("metrics and health expose lag and cluster state", () => {
  const { sys } = system();
  sys.createTopic("metrics-topic", { partitions: 2, replicationFactor: 2 });
  sys.produce("metrics-topic", { key: "a", value: 1 });
  const consumer = sys.consumer({ groupId: "metrics-g", memberId: "m" });
  consumer.subscribe(["metrics-topic"]);
  const metrics = sys.metrics();
  assert.equal(metrics.broker.counters["produce.records"], 1);
  assert.equal(metrics.groups[0].lag.totalLag, 1);
  const health = sys.health();
  assert.equal(health.status, "healthy");
  assert.ok(health.score >= 90);
});
test("admin templates, addPartitions, alter config", async () => {
  const { sys } = system();
  const { topicConfigFromTemplate, partitionSkew } = await import("../src/db11/index.mjs");
  sys.createTopic("templated", topicConfigFromTemplate("event-stream", { partitions: 2, replicationFactor: 2, minInsyncReplicas: 1 }));
  sys.produce("templated", { key: "x", value: 1 });
  sys.broker.addPartitions("templated", 4);
  assert.equal(sys.describeTopic("templated").config.partitions, 4);
  sys.broker.alterTopicConfig("templated", { retentionMs: 1000 });
  assert.equal(sys.describeTopic("templated").config.retentionMs, 1000);
  const skew = partitionSkew(sys.broker, "templated");
  assert.equal(skew.totalRecords, 1);
});
