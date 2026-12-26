import { HistoryRecorder, assertInvariants, checkInvariants } from "../raft/invariants.mjs";
export class ScenarioAssertionError extends Error {
  constructor(message, context = {}) {
    super(message);
    this.name = "ScenarioAssertionError";
    this.context = context;
  }
}
export function assert(condition, message, context = {}) {
  if (!condition) throw new ScenarioAssertionError(message, context);
  return true;
}
export function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new ScenarioAssertionError(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`, { actual, expected });
  }
  return true;
}
export function assertDeepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new ScenarioAssertionError(`${message}: expected ${b}, got ${a}`, { actual, expected });
  return true;
}
export class InvariantWatcher {
  constructor(cluster) {
    this.cluster = cluster;
    this.recorder = new HistoryRecorder();
    this.checks = 0;
    this.violationsSeen = [];
  }
  check(label = "") {
    this.checks++;
    const violations = checkInvariants(this.cluster.allNodes(), this.recorder, this.cluster.now);
    if (violations.length) {
      this.violationsSeen.push({ label, at: this.cluster.now, violations });
      assertInvariants(this.cluster.allNodes(), null, this.cluster.now);
    }
    return { ok: true, label, checks: this.checks };
  }
  runFor(durationMs, stepMs = 50, label = "run") {
    let elapsed = 0;
    while (elapsed < durationMs) {
      const step = Math.min(stepMs, durationMs - elapsed);
      this.cluster.runFor(step);
      elapsed += step;
      this.check(label);
    }
    return this.cluster.now;
  }
  runUntil(predicate, timeoutMs, label = "until") {
    const deadline = this.cluster.now + timeoutMs;
    while (!predicate(this.cluster)) {
      if (this.cluster.now >= deadline) return false;
      this.cluster.tick(10);
      if (this.cluster.now % 50 < 10) this.check(label);
    }
    this.check(label);
    return true;
  }
  report() {
    return {
      checks: this.checks,
      violationsSeen: this.violationsSeen.length,
      recorder: this.recorder.summary(),
    };
  }
}
export function assertConverged(cluster, watcher = null, timeoutMs = 10000) {
  const ok = watcher
    ? watcher.runUntil(() => cluster.waitForConvergence(0) || convergedNow(cluster), timeoutMs, "converge")
    : cluster.waitForConvergence(timeoutMs);
  assert(ok || convergedNow(cluster), "cluster did not converge", cluster.status());
  const leader = cluster.leader();
  assert(leader !== null, "no leader after convergence");
  for (const node of cluster.aliveNodes()) {
    if (!leader.members.includes(node.id)) continue;
    assertEqual(node.kv.hash(), leader.kv.hash(), `kv hash ${node.id} vs leader`);
    assert(node.lastApplied >= leader.commitIndex, `applied lag ${node.id}`, node.status());
  }
  return leader;
}
export function convergedNow(cluster) {
  const leader = cluster.leader();
  if (!leader) return false;
  return cluster.aliveNodes()
    .filter((node) => leader.members.includes(node.id))
    .every((node) => node.lastApplied >= leader.commitIndex && node.kv.hash() === leader.kv.hash());
}
export function assertValueEverywhere(cluster, key, expected) {
  for (const node of cluster.aliveNodes()) {
    const result = node.kv.get(key, cluster.now);
    assert(result.found, `key ${key} missing on ${node.id}`);
    assertDeepEqual(result.value, expected, `key ${key} on ${node.id}`);
  }
  return true;
}
export function assertNoValue(cluster, key) {
  for (const node of cluster.aliveNodes()) {
    assert(!node.kv.get(key, cluster.now).found, `key ${key} unexpectedly present on ${node.id}`);
  }
  return true;
}
export function assertSingleLeaderPerTerm(cluster) {
  const byTerm = new Map();
  for (const record of cluster.leaderHistory) {
    const existing = byTerm.get(record.term);
    assert(!existing || existing === record.id, `two leaders in term ${record.term}: ${existing}, ${record.id}`);
    byTerm.set(record.term, record.id);
  }
  return byTerm;
}
export function countCommittedProposals(tickets) {
  return tickets.filter((ticket) => ticket && ticket.committed).length;
}
