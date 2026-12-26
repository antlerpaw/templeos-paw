import { RaftCluster, createCluster } from "../raft/cluster.mjs";
import { KvCommands } from "../raft/kv.mjs";
import { majorityPartition } from "../raft/network.mjs";
import { InvariantWatcher, assert, assertConverged, assertEqual, assertNoValue, assertSingleLeaderPerTerm, assertValueEverywhere } from "./assertions.mjs";
import { runChaosWorkload } from "./chaos.mjs";
function baseOptions(seed, extra = {}) {
  return { seed, electionMinMs: 150, electionMaxMs: 300, heartbeatMs: 50, baseLatencyMs: 5, jitterMs: 5, ...extra };
}
export function scenarioBasicReplication(seed = "basic") {
  const cluster = createCluster(3, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(5000);
  assert(leader !== null, "leader elected");
  watcher.check("elected");
  for (let i = 0; i < 20; i++) {
    const result = cluster.put(`key-${i}`, i * 7);
    assert(result.ok && result.committed, `put ${i} committed`, result);
  }
  assert(cluster.incr("counter", 5).ok, "incr committed");
  assert(cluster.incr("counter", 3).ok, "incr2 committed");
  const cas = cluster.cas("counter", 8, 100);
  assert(cas.ok && cas.result.ok, "cas succeeds", cas);
  const casFail = cluster.cas("counter", 8, 999);
  assert(casFail.ok && !casFail.result.ok, "cas fails on stale expected", casFail);
  assert(cluster.delete("key-0").ok, "delete committed");
  assertConverged(cluster, watcher);
  assertValueEverywhere(cluster, "counter", 100);
  assertValueEverywhere(cluster, "key-19", 133);
  assertNoValue(cluster, "key-0");
  const read = cluster.readLinearizable("counter");
  assert(read.ok && read.value === 100, "linearizable read", read);
  assertSingleLeaderPerTerm(cluster);
  watcher.check("final");
  return { scenario: "basic-replication", leader: leader.id, term: cluster.highestTerm(), commitIndex: cluster.waitForLeader(5000)?.commitIndex ?? 0, watcher: watcher.report(), network: cluster.network.summary() };
}
export function scenarioLeaderCrash(seed = "leader-crash") {
  const cluster = createCluster(5, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  const first = cluster.waitForLeader(5000);
  assert(first !== null, "first leader");
  for (let i = 0; i < 10; i++) assert(cluster.put(`before-${i}`, i).ok, `put before ${i}`);
  assertConverged(cluster, watcher);
  const oldLeaderId = first.id;
  const oldTerm = first.currentTerm;
  cluster.crash(oldLeaderId);
  watcher.check("crashed");
  const second = cluster.waitForLeader(8000);
  assert(second !== null, "new leader after crash");
  assert(second.id !== oldLeaderId, "different leader");
  assert(second.currentTerm > oldTerm, "term advanced");
  for (let i = 0; i < 10; i++) assert(cluster.put(`after-${i}`, i + 100).ok, `put after ${i}`);
  cluster.restart(oldLeaderId);
  watcher.runFor(1000, 50, "restarted");
  assertConverged(cluster, watcher, 10000);
  assertValueEverywhere(cluster, "before-9", 9);
  assertValueEverywhere(cluster, "after-9", 109);
  assertSingleLeaderPerTerm(cluster);
  return { scenario: "leader-crash", oldLeader: oldLeaderId, newLeader: second.id, terms: [oldTerm, second.currentTerm], watcher: watcher.report() };
}
export function scenarioPartitionHeal(seed = "partition") {
  const cluster = createCluster(5, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(5000);
  assert(leader !== null, "leader before partition");
  assert(cluster.put("stable", "yes").ok, "stable put");
  assertConverged(cluster, watcher);
  const ids = cluster.allNodes().map((node) => node.id);
  const minority = ids.includes(leader.id) ? [leader.id, ids.find((id) => id !== leader.id)] : ids.slice(0, 2);
  const majority = ids.filter((id) => !minority.includes(id));
  cluster.partition([minority, majority]);
  watcher.runFor(1200, 50, "partitioned");
  const majorityLeader = cluster.leaders().find((node) => majority.includes(node.id));
  assert(majorityLeader !== undefined, "majority side elects leader");
  const majorityPut = (() => {
    const ticket = majorityLeader.propose(KvCommands.put("majority-write", 1), cluster.now);
    const ok = cluster.runUntil(() => ticket.committed, 5000);
    return { ticket, ok };
  })();
  assert(majorityPut.ok, "majority write commits during partition");
  const minorityLeader = cluster.node(leader.id);
  let minorityTicket = null;
  if (minorityLeader.role === "leader") {
    minorityTicket = minorityLeader.propose(KvCommands.put("minority-write", 666), cluster.now);
    watcher.runFor(800, 50, "minority-attempt");
    assert(!minorityTicket.committed, "minority write must not commit");
  }
  cluster.heal();
  watcher.runFor(500, 50, "healed");
  const healedLeader = cluster.waitForLeader(8000);
  assert(healedLeader !== null, "leader after heal");
  assert(cluster.put("after-heal", true).ok, "put after heal");
  assertConverged(cluster, watcher, 12000);
  assertValueEverywhere(cluster, "majority-write", 1);
  assertValueEverywhere(cluster, "stable", "yes");
  assertNoValue(cluster, "minority-write");
  assertSingleLeaderPerTerm(cluster);
  return { scenario: "partition-heal", minority, majority, minorityCommitted: minorityTicket ? minorityTicket.committed : false, watcher: watcher.report() };
}
export function scenarioMinorityCannotCommit(seed = "minority") {
  const cluster = createCluster(3, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(5000);
  assert(cluster.put("x", 1).ok, "initial put");
  const others = cluster.allNodes().map((node) => node.id).filter((id) => id !== leader.id);
  cluster.partition([[leader.id], others]);
  watcher.runFor(600, 50, "isolated-leader");
  const ticket = leader.propose(KvCommands.put("isolated", true), cluster.now);
  watcher.runFor(1000, 50, "isolated-attempt");
  assert(ticket.ok && !ticket.committed, "isolated leader cannot commit");
  const lease = leader.readLease("x", cluster.now);
  assert(!lease.ok, "isolated leader lease expires", lease);
  const newLeader = cluster.leaders().find((node) => others.includes(node.id));
  assert(newLeader !== undefined, "majority elects new leader");
  cluster.heal();
  assert(cluster.waitForLeader(8000) !== null, "leader after heal");
  assert(cluster.put("y", 2).ok, "put after heal");
  assertConverged(cluster, watcher, 10000);
  assertNoValue(cluster, "isolated");
  assertValueEverywhere(cluster, "y", 2);
  return { scenario: "minority-cannot-commit", isolatedLeader: leader.id, newLeader: newLeader.id, watcher: watcher.report() };
}
export function scenarioMembershipChange(seed = "membership") {
  const cluster = createCluster(3, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  assert(cluster.waitForLeader(5000) !== null, "leader");
  for (let i = 0; i < 15; i++) assert(cluster.put(`m-${i}`, i).ok, `put ${i}`);
  const added = cluster.addServer("n4", 15000);
  assert(added.ok, "add n4", added);
  watcher.check("added-n4");
  assertEqual(cluster.waitForLeader(8000)?.members.length, 4, "four members");
  for (let i = 15; i < 25; i++) assert(cluster.put(`m-${i}`, i).ok, `put ${i} after add`);
  const added5 = cluster.addServer("n5", 15000);
  assert(added5.ok, "add n5", added5);
  assertEqual(cluster.waitForLeader(8000)?.members.length, 5, "five members");
  assertConverged(cluster, watcher, 12000);
  assertValueEverywhere(cluster, "m-24", 24);
  const leaderBeforeRemove = cluster.waitForLeader(8000);
  const victim = cluster.allNodes().find((node) => node.id !== leaderBeforeRemove.id && leaderBeforeRemove.members.includes(node.id));
  const removed = cluster.removeServer(victim.id, 15000);
  assert(removed.ok, "remove server", removed);
  assertEqual(cluster.waitForLeader(8000)?.members.length, 4, "back to four members");
  assert(cluster.put("after-remove", 1).ok, "put after remove");
  watcher.runFor(800, 50, "post-remove");
  assertSingleLeaderPerTerm(cluster);
  return { scenario: "membership-change", members: cluster.waitForLeader(8000)?.members ?? [], removed: victim.id, watcher: watcher.report() };
}
export function scenarioSnapshotCatchup(seed = "snapshot") {
  const cluster = createCluster(3, baseOptions(seed, { snapshotThreshold: 30, snapshotChunkSize: 256 }));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(5000);
  assert(leader !== null, "leader");
  const lagging = cluster.allNodes().find((node) => node.id !== leader.id);
  cluster.crash(lagging.id);
  for (let i = 0; i < 80; i++) {
    const result = cluster.put(`snap-key-${i}`, `value-${i}-${"x".repeat(20)}`);
    assert(result.ok, `put ${i} while follower down`);
  }
  const currentLeader = cluster.leader();
  currentLeader.takeSnapshot();
  assert(currentLeader.log.snapshotIndex > 0, "leader compacted log", currentLeader.status());
  cluster.restart(lagging.id);
  const caught = watcher.runUntil(() => lagging.lastApplied >= currentLeader.commitIndex, 15000, "snapshot-catchup");
  assert(caught, "lagging follower caught up", lagging.status());
  assertConverged(cluster, watcher, 12000);
  assertValueEverywhere(cluster, "snap-key-79", `value-79-${"x".repeat(20)}`);
  return {
    scenario: "snapshot-catchup",
    lagging: lagging.id,
    leaderSnapshotIndex: currentLeader.log.snapshotIndex,
    followerSnapshotIndex: lagging.log.snapshotIndex,
    snapshotsInstalled: lagging.stats.snapshotsInstalled,
    watcher: watcher.report(),
  };
}
export function scenarioLinearizableReads(seed = "reads") {
  const cluster = createCluster(3, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  assert(cluster.waitForLeader(5000) !== null, "leader");
  assert(cluster.put("balance", 100).ok, "put balance");
  watcher.runFor(300, 50, "lease-warm");
  const leaseRead = cluster.leader().readLease("balance", cluster.now);
  assert(leaseRead.ok && leaseRead.value === 100, "lease read", leaseRead);
  assert(cluster.put("balance", 80).ok, "update balance");
  const read = cluster.readLinearizable("balance");
  assert(read.ok && read.value === 80, "read sees latest write", read);
  const leader = cluster.leader();
  const readIndex = leader.startReadIndex("balance", cluster.now);
  assert(readIndex.ok, "read-index started");
  const done = cluster.runUntil(() => readIndex.done, 5000);
  assert(done && readIndex.result.value === 80, "read-index result", readIndex);
  assert(cluster.incr("balance", -30).ok, "decrement");
  const final = cluster.readLinearizable("balance");
  assert(final.ok && final.value === 50, "final read", final);
  watcher.check("reads-final");
  return { scenario: "linearizable-reads", leaseMode: leaseRead.mode, readMode: read.mode, watcher: watcher.report() };
}
export function scenarioLogRepair(seed = "log-repair") {
  const cluster = createCluster(5, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(5000);
  for (let i = 0; i < 5; i++) assert(cluster.put(`base-${i}`, i).ok, "base put");
  assertConverged(cluster, watcher);
  const ids = cluster.allNodes().map((node) => node.id);
  const minority = [leader.id, ids.find((id) => id !== leader.id)];
  const majority = ids.filter((id) => !minority.includes(id));
  cluster.partition([minority, majority]);
  watcher.runFor(900, 50, "split");
  const oldLeader = cluster.node(leader.id);
  const divergent = [];
  if (oldLeader.role === "leader") {
    for (let i = 0; i < 4; i++) divergent.push(oldLeader.propose(KvCommands.put(`divergent-${i}`, i), cluster.now));
    watcher.runFor(400, 50, "divergent");
  }
  const majorityLeader = cluster.leaders().find((node) => majority.includes(node.id));
  assert(majorityLeader !== undefined, "majority leader");
  for (let i = 0; i < 6; i++) {
    const ticket = majorityLeader.propose(KvCommands.put(`majority-${i}`, i), cluster.now);
    assert(cluster.runUntil(() => ticket.committed, 5000), `majority put ${i}`);
  }
  cluster.heal();
  assert(cluster.waitForLeader(8000) !== null, "leader after heal");
  assert(cluster.put("repair-done", true).ok, "put after heal");
  assertConverged(cluster, watcher, 15000);
  for (let i = 0; i < 4; i++) assertNoValue(cluster, `divergent-${i}`);
  for (let i = 0; i < 6; i++) assertValueEverywhere(cluster, `majority-${i}`, i);
  assert(divergent.every((ticket) => !ticket.committed), "divergent entries never committed");
  return { scenario: "log-repair", divergent: divergent.length, watcher: watcher.report() };
}
export function scenarioLossyNetwork(seed = "lossy") {
  const cluster = createCluster(5, baseOptions(seed, { dropRate: 0.15, duplicateRate: 0.1, jitterMs: 30 }));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(15000);
  assert(leader !== null, "leader on lossy network");
  let committed = 0;
  for (let i = 0; i < 30; i++) {
    const result = cluster.put(`lossy-${i}`, i, 15000);
    if (result.ok) committed++;
  }
  assertEqual(committed, 30, "all puts commit despite loss");
  assertConverged(cluster, watcher, 20000);
  assertValueEverywhere(cluster, "lossy-29", 29);
  assert(cluster.network.stats.dropped > 0, "drops actually happened", cluster.network.summary());
  return { scenario: "lossy-network", committed, network: cluster.network.summary(), watcher: watcher.report() };
}
export function scenarioChaos(seed = "chaos-e2e") {
  const cluster = createCluster(5, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  assert(cluster.waitForLeader(5000) !== null, "leader before chaos");
  assert(cluster.put("seed-key", 1).ok, "seed put");
  const result = runChaosWorkload(cluster, watcher, { seed: `${seed}:monkey`, durationMs: 25000, proposalEveryMs: 200, chaosIntervalMs: 650 });
  assert(result.proposals > 20, "chaos proposals issued", result);
  assert(result.committed > 10, "chaos proposals committed", result);
  assert(cluster.waitForLeader(15000) !== null, "leader after chaos");
  assert(cluster.put("post-chaos", "alive").ok, "put after chaos");
  assertConverged(cluster, watcher, 20000);
  assertValueEverywhere(cluster, "post-chaos", "alive");
  assertSingleLeaderPerTerm(cluster);
  watcher.check("chaos-final");
  return { scenario: "chaos-monkey", ...result, watcher: watcher.report() };
}
export function scenarioSingleNode(seed = "single") {
  const cluster = new RaftCluster(["solo"], baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(5000);
  assert(leader !== null && leader.id === "solo", "solo leader");
  assert(cluster.put("alone", 42).ok, "solo put");
  const read = cluster.readLinearizable("alone");
  assert(read.ok && read.value === 42, "solo read", read);
  const added = cluster.addServer("partner", 15000);
  assert(added.ok, "grow from single", added);
  assert(cluster.put("duo", 2).ok, "duo put");
  watcher.runFor(600, 50, "duo");
  return { scenario: "single-node-grow", members: cluster.waitForLeader(8000)?.members ?? [], watcher: watcher.report() };
}
export function scenarioLeadershipTransfer(seed = "transfer") {
  const cluster = createCluster(3, baseOptions(seed));
  const watcher = new InvariantWatcher(cluster);
  const leader = cluster.waitForLeader(5000);
  for (let i = 0; i < 8; i++) assert(cluster.put(`t-${i}`, i).ok, "put");
  assertConverged(cluster, watcher);
  const target = cluster.allNodes().find((node) => node.id !== leader.id);
  const result = cluster.transferLeadership(target.id, 10000);
  assert(result.ok && result.leader === target.id, "leadership transferred", result);
  assert(cluster.put("after-transfer", 1).ok, "put after transfer");
  assertConverged(cluster, watcher);
  return { scenario: "leadership-transfer", from: leader.id, to: target.id, watcher: watcher.report() };
}
export const ALL_SCENARIOS = [
  scenarioBasicReplication,
  scenarioLeaderCrash,
  scenarioPartitionHeal,
  scenarioMinorityCannotCommit,
  scenarioMembershipChange,
  scenarioSnapshotCatchup,
  scenarioLinearizableReads,
  scenarioLogRepair,
  scenarioLossyNetwork,
  scenarioChaos,
  scenarioSingleNode,
  scenarioLeadershipTransfer,
];
export function runAllScenarios(seedPrefix = "run5") {
  const reports = [];
  for (const scenario of ALL_SCENARIOS) {
    reports.push(scenario(`${seedPrefix}:${scenario.name}`));
  }
  return { ok: true, count: reports.length, reports };
}
export { majorityPartition };
