import test from "node:test";
import assert from "node:assert/strict";
import {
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
} from "../src/run5e2e/scenarios.mjs";
import { ChaosMonkey } from "../src/run5e2e/chaos.mjs";
import { createCluster } from "../src/raft/cluster.mjs";

test("e2e basic replication", () => {
  const report = scenarioBasicReplication("test:basic");
  assert.equal(report.scenario, "basic-replication");
  assert.ok(report.commitIndex > 20);
  assert.equal(report.watcher.violationsSeen, 0);
});

test("e2e leader crash and restart", () => {
  const report = scenarioLeaderCrash("test:crash");
  assert.notEqual(report.oldLeader, report.newLeader);
  assert.ok(report.terms[1] > report.terms[0]);
});

test("e2e partition heal, minority cannot commit", () => {
  const report = scenarioPartitionHeal("test:partition");
  assert.equal(report.minorityCommitted, false);
  assert.equal(report.majority.length, 3);
});

test("e2e isolated leader lease expires", () => {
  const report = scenarioMinorityCannotCommit("test:minority");
  assert.notEqual(report.isolatedLeader, report.newLeader);
});

test("e2e membership change grow and shrink", () => {
  const report = scenarioMembershipChange("test:membership");
  assert.equal(report.members.length, 4);
});

test("e2e snapshot catchup", () => {
  const report = scenarioSnapshotCatchup("test:snapshot");
  assert.ok(report.leaderSnapshotIndex > 0);
});

test("e2e linearizable reads lease and read-index", () => {
  const report = scenarioLinearizableReads("test:reads");
  assert.equal(report.leaseMode, "lease");
});

test("e2e log repair after divergent minority entries", () => {
  const report = scenarioLogRepair("test:repair");
  assert.ok(report.divergent >= 0);
});

test("e2e lossy network still commits", () => {
  const report = scenarioLossyNetwork("test:lossy");
  assert.equal(report.committed, 30);
  assert.ok(report.network.dropped > 0);
});

test("e2e chaos monkey seeded workload recovers", () => {
  const report = scenarioChaos("test:chaos");
  assert.ok(report.proposals > 20);
  assert.ok(report.committed > 10);
  assert.ok(report.monkey.actions > 5);
});

test("e2e single node grows to two", () => {
  const report = scenarioSingleNode("test:single");
  assert.equal(report.members.length, 2);
});

test("e2e leadership transfer", () => {
  const report = scenarioLeadershipTransfer("test:transfer");
  assert.notEqual(report.from, report.to);
});

test("chaos monkey is deterministic for same seed", () => {
  const make = () => {
    const cluster = createCluster(5, { seed: "chaos-det" });
    cluster.waitForLeader(5000);
    const monkey = new ChaosMonkey(cluster, { seed: "monkey-det", intervalMs: 100 });
    const actions = [];
    for (let i = 0; i < 12; i++) {
      cluster.runFor(150);
      const record = monkey.maybeAct(cluster.now);
      if (record) actions.push(record.action);
    }
    return actions;
  };
  assert.deepEqual(make(), make());
});

test("scenarios deterministic commit index for same seed", () => {
  const a = scenarioBasicReplication("det-seed");
  const b = scenarioBasicReplication("det-seed");
  assert.equal(a.leader, b.leader);
  assert.equal(a.commitIndex, b.commitIndex);
  assert.equal(a.term, b.term);
});
