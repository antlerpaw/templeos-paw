import { KvCommands } from "./kv.mjs";
import { NetworkSimulator } from "./network.mjs";
import { RaftNode, Role } from "./node.mjs";
import { SeededRng } from "./rng.mjs";
export class RaftCluster {
  constructor(ids, options = {}) {
    if (!Array.isArray(ids) || !ids.length) throw new TypeError("cluster ids");
    if (new Set(ids).size !== ids.length) throw new TypeError("duplicate ids");
    this.seed = options.seed ?? "cluster";
    this.rng = new SeededRng(`${this.seed}:cluster`);
    this.network = options.network ?? new NetworkSimulator({
      seed: `${this.seed}:network`,
      baseLatencyMs: options.baseLatencyMs ?? 5,
      jitterMs: options.jitterMs ?? 5,
      dropRate: options.dropRate ?? 0,
      duplicateRate: options.duplicateRate ?? 0,
    });
    this.nodeOptions = {
      electionMinMs: options.electionMinMs ?? 150,
      electionMaxMs: options.electionMaxMs ?? 300,
      heartbeatMs: options.heartbeatMs ?? 50,
      snapshotThreshold: options.snapshotThreshold ?? 1000,
      snapshotChunkSize: options.snapshotChunkSize ?? 4096,
      maxEntriesPerAppend: options.maxEntriesPerAppend ?? 128,
    };
    this.now = 0;
    this.nodes = new Map();
    this.initialIds = [...ids];
    for (const id of ids) this.createNode(id, ids);
    this.leaderHistory = [];
    this.lastKnownLeader = null;
  }
  createNode(id, members) {
    const node = new RaftNode(id, members, {
      ...this.nodeOptions,
      rng: new SeededRng(`${this.seed}:node:${id}`),
      send: (from, to, message, now) => this.network.send(from, to, message, now),
    });
    this.nodes.set(id, node);
    return node;
  }
  node(id) {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`unknown node ${id}`);
    return node;
  }
  allNodes() {
    return [...this.nodes.values()];
  }
  aliveNodes() {
    return this.allNodes().filter((node) => node.alive);
  }
  leaders() {
    return this.aliveNodes().filter((node) => node.role === Role.LEADER);
  }
  leader() {
    const leaders = this.leaders();
    if (!leaders.length) return null;
    leaders.sort((a, b) => b.currentTerm - a.currentTerm || a.id.localeCompare(b.id));
    return leaders[0];
  }
  highestTerm() {
    return Math.max(0, ...this.allNodes().map((node) => node.currentTerm));
  }
  tick(stepMs = 10) {
    const target = this.now + stepMs;
    while (this.now < target) {
      const nextDelivery = this.network.nextDeliveryTime();
      const stepTo = nextDelivery !== null && nextDelivery <= target ? Math.max(this.now + 1, nextDelivery) : target;
      this.now = stepTo;
      this.network.deliverDue(this.now, (from, to, message, at) => {
        const node = this.nodes.get(to);
        if (node) node.handleMessage(from, message, at);
      });
      for (const node of this.allNodes()) node.tick(this.now);
      this.observeLeader();
      if (stepTo === target) break;
    }
    return this.now;
  }
  runFor(durationMs, stepMs = 10) {
    const end = this.now + durationMs;
    while (this.now < end) this.tick(Math.min(stepMs, end - this.now));
    return this.now;
  }
  runUntil(predicate, timeoutMs = 10000, stepMs = 10) {
    const deadline = this.now + timeoutMs;
    while (!predicate(this)) {
      if (this.now >= deadline) return false;
      this.tick(stepMs);
    }
    return true;
  }
  observeLeader() {
    const leader = this.leader();
    const key = leader ? `${leader.id}@${leader.currentTerm}` : null;
    if (key !== this.lastKnownLeader) {
      this.lastKnownLeader = key;
      if (leader) this.leaderHistory.push({ id: leader.id, term: leader.currentTerm, at: this.now });
    }
  }
  waitForLeader(timeoutMs = 10000) {
    const ok = this.runUntil(() => {
      const leader = this.leader();
      return leader !== null && leader.committedInCurrentTerm && leader.currentTerm >= this.highestTerm();
    }, timeoutMs);
    return ok ? this.leader() : null;
  }
  propose(command, timeoutMs = 10000) {
    const deadline = this.now + timeoutMs;
    let lastTicket = null;
    while (this.now < deadline) {
      const leader = this.leader();
      if (!leader || leader.currentTerm < this.highestTerm() || !leader.committedInCurrentTerm) {
        if (!this.waitForLeader(Math.max(0, deadline - this.now))) break;
        continue;
      }
      const ticket = leader.propose(command, this.now);
      if (!ticket.ok) {
        this.runFor(50);
        continue;
      }
      lastTicket = ticket;
      while (this.now < deadline && !ticket.committed) {
        const changed = this.runUntil(
          () => ticket.committed || this.leader() === null || this.leader().id !== leader.id || leader.role !== Role.LEADER,
          Math.min(2000, deadline - this.now),
        );
        if (ticket.committed) return { ...ticket, ok: true };
        if (!changed) continue;
        if (this.leader()?.id !== leader.id || leader.role !== Role.LEADER) break;
      }
      if (ticket.committed) return { ...ticket, ok: true };
    }
    if (lastTicket) return { ...lastTicket, ok: false, reason: "commit-timeout" };
    return { ok: false, reason: "no-leader" };
  }
  proposeAsync(command) {
    const leader = this.leader();
    if (!leader) return { ok: false, reason: "no-leader" };
    return leader.propose(command, this.now);
  }
  put(key, value, timeoutMs = 10000) {
    return this.propose(KvCommands.put(key, value), timeoutMs);
  }
  delete(key, timeoutMs = 10000) {
    return this.propose(KvCommands.delete(key), timeoutMs);
  }
  cas(key, expected, value, timeoutMs = 10000) {
    return this.propose(KvCommands.cas(key, expected, value), timeoutMs);
  }
  incr(key, delta = 1, timeoutMs = 10000) {
    return this.propose(KvCommands.incr(key, delta), timeoutMs);
  }
  readLinearizable(key, timeoutMs = 10000) {
    const leader = this.leader() ?? this.waitForLeader(timeoutMs);
    if (!leader) return { ok: false, reason: "no-leader" };
    const lease = leader.readLease(key, this.now);
    if (lease.ok) return lease;
    const read = leader.startReadIndex(key, this.now);
    if (!read.ok) return read;
    const done = this.runUntil(() => read.done || read.failed, timeoutMs);
    if (!done || read.failed) return { ok: false, reason: read.reason ?? "read-timeout" };
    return read.result;
  }
  readFrom(nodeId, key) {
    return this.node(nodeId).kv.get(key, this.now);
  }
  waitForCommit(index, timeoutMs = 10000) {
    return this.runUntil(() => {
      const leader = this.leader();
      return leader !== null && leader.commitIndex >= index;
    }, timeoutMs);
  }
  waitForAppliedEverywhere(index, timeoutMs = 10000) {
    return this.runUntil(() => this.aliveNodes().every((node) => node.lastApplied >= index), timeoutMs);
  }
  waitForConvergence(timeoutMs = 10000) {
    return this.runUntil(() => {
      const leader = this.leader();
      if (!leader) return false;
      return this.aliveNodes()
        .filter((node) => leader.members.includes(node.id))
        .every((node) => node.commitIndex >= leader.commitIndex && node.lastApplied >= leader.commitIndex && node.kv.hash() === leader.kv.hash());
    }, timeoutMs);
  }
  crash(id) {
    const node = this.node(id);
    node.crash();
    this.network.setNodeDown(id, true);
    return node;
  }
  restart(id) {
    const node = this.node(id);
    this.network.setNodeDown(id, false);
    node.restart(this.now);
    return node;
  }
  partition(groups) {
    this.network.partition(groups);
  }
  heal() {
    this.network.heal();
  }
  addServer(id, timeoutMs = 15000) {
    if (this.nodes.has(id)) return { ok: false, reason: "already-exists" };
    const leader = this.leader() ?? this.waitForLeader(timeoutMs);
    if (!leader) return { ok: false, reason: "no-leader" };
    const node = this.createNode(id, [...leader.members, id]);
    node.members = [...leader.members];
    leader.addLearner(id, this.now);
    const caught = this.runUntil(() => leader.learnerCaughtUp(id, 0) || node.lastApplied >= leader.commitIndex, timeoutMs);
    if (!caught) return { ok: false, reason: "learner-catchup-timeout", node };
    const ticket = leader.proposeConfig([...leader.members, id], this.now);
    if (!ticket.ok) return ticket;
    const committed = this.runUntil(() => ticket.committed, timeoutMs);
    if (committed) {
      leader.removeLearner(id);
      node.members = [...leader.members];
    }
    return { ...ticket, ok: committed, node };
  }
  removeServer(id, timeoutMs = 15000) {
    const leader = this.leader() ?? this.waitForLeader(timeoutMs);
    if (!leader) return { ok: false, reason: "no-leader" };
    if (!leader.members.includes(id)) return { ok: false, reason: "not-member" };
    if (leader.members.length === 1) return { ok: false, reason: "cannot-remove-last" };
    const ticket = leader.proposeConfig(leader.members.filter((member) => member !== id), this.now);
    if (!ticket.ok) return ticket;
    const committed = this.runUntil(() => ticket.committed, timeoutMs);
    if (committed && id !== leader.id) {
      this.runFor(this.nodeOptions.heartbeatMs * 3);
    }
    if (committed && id === leader.id) this.waitForLeader(timeoutMs);
    return { ...ticket, ok: committed };
  }
  transferLeadership(targetId, timeoutMs = 10000) {
    const leader = this.leader();
    if (!leader) return { ok: false, reason: "no-leader" };
    const result = leader.transferLeadership(targetId, this.now);
    if (!result.ok) {
      const caught = this.runUntil(() => leader.learnerCaughtUp(targetId, 0), timeoutMs);
      if (!caught) return result;
      const retry = leader.transferLeadership(targetId, this.now);
      if (!retry.ok) return retry;
    }
    const moved = this.runUntil(() => {
      const current = this.leader();
      return current !== null && current.id === targetId && current.committedInCurrentTerm;
    }, timeoutMs);
    return { ok: moved, leader: this.leader()?.id ?? null };
  }
  snapshotAll() {
    const results = {};
    for (const node of this.aliveNodes()) {
      const snapshot = node.takeSnapshot();
      results[node.id] = snapshot ? snapshot.summary() : null;
    }
    return results;
  }
  status() {
    return {
      now: this.now,
      leader: this.leader()?.id ?? null,
      term: this.highestTerm(),
      nodes: this.allNodes().map((node) => node.status()),
      network: this.network.summary(),
      leaderHistory: [...this.leaderHistory],
    };
  }
  kvHashes() {
    const hashes = {};
    for (const node of this.allNodes()) hashes[node.id] = node.kv.hash();
    return hashes;
  }
  allKvEqual() {
    const hashes = this.aliveNodes().map((node) => node.kv.hash());
    return hashes.every((hash) => hash === hashes[0]);
  }
}
export function createCluster(size, options = {}) {
  const ids = Array.from({ length: size }, (_, index) => `n${index + 1}`);
  return new RaftCluster(ids, options);
}
