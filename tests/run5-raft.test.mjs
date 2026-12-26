import test from "node:test";
import assert from "node:assert/strict";
import { SeededRng, quorumSize, crc32 } from "../src/raft/rng.mjs";
import { RaftLog, commonPrefixLength } from "../src/raft/log.mjs";
import { KvStateMachine, KvCommands, validateCommand } from "../src/raft/kv.mjs";
import { Snapshot, SnapshotAssembler } from "../src/raft/snapshot.mjs";
import { NetworkSimulator, majorityPartition, splitIntoGroups } from "../src/raft/network.mjs";
import { createCluster, RaftCluster } from "../src/raft/cluster.mjs";
import { checkInvariants, HistoryRecorder } from "../src/raft/invariants.mjs";
import { MemoryWal, PersistentNodeState, ClientSessionTable } from "../src/raft/persistence.mjs";

test("seeded rng is deterministic and bounded", () => {
  const a = new SeededRng("sata");
  const b = new SeededRng("sata");
  const seqA = Array.from({ length: 50 }, () => a.nextInt(0, 1000));
  const seqB = Array.from({ length: 50 }, () => b.nextInt(0, 1000));
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1000));
  assert.equal(quorumSize(5), 3);
  assert.equal(quorumSize(4), 3);
  assert.equal(quorumSize(1), 1);
  assert.notEqual(crc32("andagi"), crc32("andagj"));
  assert.deepEqual(new SeededRng(7).shuffle([1, 2, 3, 4]), new SeededRng(7).shuffle([1, 2, 3, 4]));
});

test("raft log append, conflict hints, compaction, hash chain", () => {
  const log = new RaftLog();
  log.appendLocal(1, "command", KvCommands.put("a", 1));
  log.appendLocal(1, "command", KvCommands.put("b", 2));
  log.appendLocal(2, "noop", { op: "noop" });
  assert.equal(log.lastIndex(), 3);
  assert.equal(log.termAt(2), 1);
  assert.equal(log.verifyHashChain().ok, true);
  assert.deepEqual(log.checkConsistency(3, 2).ok, true);
  const conflict = log.checkConsistency(2, 5);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflictTerm, 1);
  assert.equal(conflict.conflictIndex, 1);
  assert.equal(log.checkConsistency(9, 2).conflictIndex, 4);
  const clone = log.clone();
  assert.equal(commonPrefixLength(log, clone), 3);
  log.compact(2);
  assert.equal(log.snapshotIndex, 2);
  assert.equal(log.lastIndex(), 3);
  assert.equal(log.termAt(2), 1);
  assert.equal(log.entryAt(3).type, "noop");
  assert.equal(log.verifyHashChain().ok, true);
  const restored = RaftLog.deserialize(log.serialize());
  assert.equal(restored.lastIndex(), 3);
});

test("log appendFromLeader truncates divergent suffix", () => {
  const leader = new RaftLog();
  leader.appendLocal(1, "command", KvCommands.put("a", 1));
  leader.appendLocal(2, "command", KvCommands.put("b", 2));
  const follower = new RaftLog();
  follower.appendLocal(1, "command", KvCommands.put("a", 1));
  follower.appendLocal(1, "command", KvCommands.put("b", 999));
  const result = follower.appendFromLeader(1, leader.entriesFrom(2));
  assert.equal(result.truncated, 1);
  assert.equal(follower.entryAt(2).command.value, 2);
  assert.equal(follower.entryAt(2).hash, leader.entryAt(2).hash);
});

test("kv state machine ops, cas, batch atomicity, snapshot", () => {
  const kv = new KvStateMachine();
  kv.apply(KvCommands.put("x", 10), 1, 0);
  assert.equal(kv.apply(KvCommands.incr("x", 5), 2, 0).value, 15);
  assert.equal(kv.apply(KvCommands.cas("x", 15, 20), 3, 0).ok, true);
  assert.equal(kv.apply(KvCommands.cas("x", 15, 99), 4, 0).ok, false);
  kv.apply(KvCommands.append("list", "a"), 5, 0);
  kv.apply(KvCommands.append("list", "b"), 6, 0);
  assert.deepEqual(kv.get("list").value, ["a", "b"]);
  const batch = kv.apply(KvCommands.batch([KvCommands.put("y", 1), KvCommands.incr("x", 1)]), 7, 0);
  assert.equal(batch.ok, true);
  assert.equal(kv.get("x").value, 21);
  const bad = kv.apply(KvCommands.batch([KvCommands.put("z", 1), { op: "put", key: "", value: 2 }]), 8, 0);
  assert.equal(bad.ok, false);
  assert.equal(kv.has("z"), false);
  const restored = KvStateMachine.deserialize(kv.serialize());
  assert.equal(restored.hash(), kv.hash());
  assert.deepEqual(validateCommand({ op: "bogus" }).length > 0, true);
  kv.apply({ op: "put", key: "ttl", value: 1, ttlMs: 100 }, 9, 1000);
  assert.equal(kv.get("ttl", 1050).found, true);
  assert.equal(kv.get("ttl", 1200).found, false);
});

test("snapshot chunking and assembly with gap detection", () => {
  const data = "sata-andagi-".repeat(200);
  const snapshot = new Snapshot({ lastIncludedIndex: 42, lastIncludedTerm: 3, data, members: ["n1", "n2", "n3"] });
  assert.equal(snapshot.verify(), true);
  const chunks = snapshot.chunks(256);
  assert.ok(chunks.length > 5);
  const assembler = new SnapshotAssembler();
  assert.equal(assembler.accept(chunks[1]).ok, false);
  let last;
  for (const chunk of chunks) last = assembler.accept(chunk);
  assert.equal(last.complete, true);
  const built = assembler.build();
  assert.equal(built.data, data);
  assert.equal(built.lastIncludedIndex, 42);
  const restored = Snapshot.deserialize(snapshot.serialize());
  assert.equal(restored.checksum, snapshot.checksum);
});

test("network simulator latency drop partition duplicate", () => {
  const net = new NetworkSimulator({ seed: "net-test", baseLatencyMs: 10, jitterMs: 0 });
  const delivered = [];
  net.send("a", "b", { type: "Ping" }, 0);
  assert.equal(net.inFlight(), 1);
  net.deliverDue(9, (from, to, msg) => delivered.push(msg.type));
  assert.equal(delivered.length, 0);
  net.deliverDue(10, (from, to, msg) => delivered.push(msg.type));
  assert.deepEqual(delivered, ["Ping"]);
  net.partition([["a"], ["b", "c"]]);
  assert.equal(net.send("a", "b", { type: "Ping" }, 20).queued, false);
  assert.equal(net.send("b", "c", { type: "Ping" }, 20).queued, true);
  net.heal();
  net.setDropRate(1);
  assert.equal(net.send("a", "b", { type: "Ping" }, 30).reason, "dropped");
  net.setDropRate(0);
  net.setDuplicateRate(1);
  const dup = net.send("a", "b", { type: "Ping" }, 40);
  assert.equal(dup.duplicated, true);
  assert.ok(net.stats.duplicated >= 1);
  assert.deepEqual(majorityPartition(["a", "b", "c"], 1), [["a"], ["b", "c"]]);
  const groups = splitIntoGroups(["a", "b", "c", "d", "e"], new SeededRng(3), 2);
  assert.equal(groups.flat().length, 5);
});

test("cluster elects leader, replicates, linearizable read", () => {
  const cluster = createCluster(3, { seed: "raft-basic" });
  const leader = cluster.waitForLeader(5000);
  assert.ok(leader);
  assert.equal(cluster.put("hello", "world").ok, true);
  assert.equal(cluster.waitForConvergence(5000), true);
  assert.equal(cluster.allKvEqual(), true);
  const read = cluster.readLinearizable("hello");
  assert.equal(read.ok, true);
  assert.equal(read.value, "world");
  assert.deepEqual(checkInvariants(cluster.allNodes(), new HistoryRecorder(), cluster.now), []);
});

test("follower rejects stale term and candidate with stale log", () => {
  const cluster = createCluster(3, { seed: "raft-stale" });
  const leader = cluster.waitForLeader(5000);
  cluster.put("k", 1);
  cluster.waitForConvergence(5000);
  const follower = cluster.allNodes().find((n) => n.id !== leader.id);
  const replies = [];
  const originalSend = follower.sendFn;
  follower.sendFn = (from, to, msg, now) => replies.push(msg);
  follower.handleMessage("ghost", { type: "RequestVote", term: leader.currentTerm, candidateId: leader.id, lastLogIndex: 0, lastLogTerm: 0 }, cluster.now);
  follower.sendFn = originalSend;
  assert.equal(replies.at(-1).voteGranted, false);
});

test("membership add and remove single server", () => {
  const cluster = createCluster(3, { seed: "raft-member" });
  cluster.waitForLeader(5000);
  cluster.put("a", 1);
  const added = cluster.addServer("n4", 15000);
  assert.equal(added.ok, true);
  assert.equal(cluster.leader().members.length, 4);
  assert.equal(cluster.put("b", 2).ok, true);
  const victim = cluster.allNodes().find((n) => n.id !== cluster.leader().id && n.id !== "n4");
  const removed = cluster.removeServer(victim.id, 15000);
  assert.equal(removed.ok, true);
  assert.equal(cluster.leader().members.length, 3);
  assert.equal(cluster.put("c", 3).ok, true);
});

test("snapshot compaction and follower catch-up via install", () => {
  const cluster = createCluster(3, { seed: "raft-snap", snapshotThreshold: 20, snapshotChunkSize: 128 });
  const leader = cluster.waitForLeader(5000);
  const lagging = cluster.allNodes().find((n) => n.id !== leader.id);
  cluster.crash(lagging.id);
  for (let i = 0; i < 50; i++) assert.equal(cluster.put(`k${i}`, "v".repeat(30)).ok, true);
  cluster.leader().takeSnapshot();
  assert.ok(cluster.leader().log.snapshotIndex > 0);
  cluster.restart(lagging.id);
  assert.equal(cluster.runUntil(() => lagging.lastApplied >= cluster.leader().commitIndex, 15000), true);
  assert.equal(lagging.kv.get("k49").found, true);
});

test("persistent state round-trip and wal recovery", () => {
  const cluster = createCluster(1, { seed: "raft-persist" });
  const leader = cluster.waitForLeader(5000);
  cluster.put("durable", 123);
  const state = leader.persistentState();
  const fresh = new RaftCluster(["solo2"], { seed: "raft-persist-2" });
  const node = fresh.node("solo2");
  node.id = state.id;
  node.restorePersistentState(state, 0);
  assert.equal(node.kv.get("durable").value, 123);
  assert.equal(node.currentTerm, state.currentTerm);
  const wal = new MemoryWal();
  wal.append("entry", { entry: { index: 1 } });
  wal.append("commit", { commitIndex: 1 });
  assert.equal(wal.verify().ok, true);
  const store = new PersistentNodeState("n1");
  store.saveHardState(2, "n1");
  store.saveEntries([{ index: 1, term: 2, type: "noop" }]);
  store.saveCommit(1, 1);
  const recovered = store.recover();
  assert.equal(recovered.currentTerm, 2);
  assert.equal(recovered.entries.length, 1);
  assert.equal(recovered.commitIndex, 1);
});

test("client session table dedup", () => {
  const table = new ClientSessionTable(2);
  assert.equal(table.check("c1", 1).status, "new");
  table.record("c1", 1, { ok: true, value: 5 });
  assert.equal(table.check("c1", 1).status, "duplicate");
  assert.equal(table.check("c1", 1).result.value, 5);
  assert.equal(table.check("c1", 3).status, "gap");
  assert.equal(table.check("c1", 2).status, "new");
  const restored = ClientSessionTable.deserialize(table.serialize());
  assert.equal(restored.check("c1", 1).status, "duplicate");
});
