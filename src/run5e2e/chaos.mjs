import { SeededRng, quorumSize } from "../raft/rng.mjs";
import { splitIntoGroups } from "../raft/network.mjs";
export const ChaosAction = {
  CRASH: "crash",
  RESTART: "restart",
  PARTITION: "partition",
  HEAL: "heal",
  DROP_SPIKE: "drop-spike",
  LATENCY_SPIKE: "latency-spike",
  KILL_LEADER: "kill-leader",
  DUPLICATE_SPIKE: "duplicate-spike",
  CALM: "calm",
};
export class ChaosMonkey {
  constructor(cluster, options = {}) {
    this.cluster = cluster;
    this.rng = new SeededRng(options.seed ?? "chaos");
    this.intervalMs = options.intervalMs ?? 700;
    this.nextActionAt = cluster.now + this.intervalMs;
    this.weights = options.weights ?? [3, 3, 2, 3, 1, 1, 2, 1, 2];
    this.actions = Object.values(ChaosAction);
    this.history = [];
    this.maxDown = options.maxDown ?? null;
    this.partitioned = false;
    this.baseDropRate = cluster.network.dropRate;
    this.baseLatency = cluster.network.baseLatencyMs;
    this.baseJitter = cluster.network.jitterMs;
  }
  quorumFloor() {
    const leader = this.cluster.leader();
    const members = leader ? leader.members.length : this.cluster.allNodes().length;
    return quorumSize(members);
  }
  canCrash() {
    const alive = this.cluster.aliveNodes().length;
    const maxDown = this.maxDown ?? Math.max(0, this.cluster.allNodes().length - this.quorumFloor());
    const down = this.cluster.allNodes().length - alive;
    return down < maxDown && alive > this.quorumFloor();
  }
  maybeAct(now) {
    if (now < this.nextActionAt) return null;
    this.nextActionAt = now + this.intervalMs + this.rng.nextInt(0, Math.floor(this.intervalMs / 2) + 1);
    return this.act(now);
  }
  act(now = this.cluster.now) {
    let action = this.rng.pickWeighted(this.actions, this.weights);
    const alive = this.cluster.aliveNodes();
    const down = this.cluster.allNodes().filter((node) => !node.alive);
    if (action === ChaosAction.CRASH && !this.canCrash()) action = ChaosAction.CALM;
    if (action === ChaosAction.KILL_LEADER && (!this.cluster.leader() || !this.canCrash())) action = ChaosAction.CALM;
    if (action === ChaosAction.RESTART && !down.length) action = ChaosAction.CALM;
    if (action === ChaosAction.HEAL && !this.partitioned) action = ChaosAction.CALM;
    if (action === ChaosAction.PARTITION && alive.length < 3) action = ChaosAction.CALM;
    const record = { action, at: now, detail: null };
    switch (action) {
      case ChaosAction.CRASH: {
        const victim = this.rng.pick(alive);
        this.cluster.crash(victim.id);
        record.detail = victim.id;
        break;
      }
      case ChaosAction.KILL_LEADER: {
        const leader = this.cluster.leader();
        this.cluster.crash(leader.id);
        record.detail = leader.id;
        break;
      }
      case ChaosAction.RESTART: {
        const node = this.rng.pick(down);
        this.cluster.restart(node.id);
        record.detail = node.id;
        break;
      }
      case ChaosAction.PARTITION: {
        const ids = alive.map((node) => node.id);
        const groups = splitIntoGroups(ids, this.rng, 2);
        const majorityOk = groups.some((group) => group.length >= this.quorumFloor());
        if (!majorityOk) {
          record.action = ChaosAction.CALM;
          break;
        }
        this.cluster.partition(groups);
        this.partitioned = true;
        record.detail = groups.map((group) => group.join(",")).join(" | ");
        break;
      }
      case ChaosAction.HEAL: {
        this.cluster.heal();
        this.partitioned = false;
        break;
      }
      case ChaosAction.DROP_SPIKE: {
        const rate = this.rng.rangeFloat(0.05, 0.35);
        this.cluster.network.setDropRate(rate);
        record.detail = rate.toFixed(3);
        break;
      }
      case ChaosAction.LATENCY_SPIKE: {
        const latency = this.rng.intInclusive(30, 120);
        this.cluster.network.setLatency(latency, 40);
        record.detail = String(latency);
        break;
      }
      case ChaosAction.DUPLICATE_SPIKE: {
        const rate = this.rng.rangeFloat(0.05, 0.3);
        this.cluster.network.setDuplicateRate(rate);
        record.detail = rate.toFixed(3);
        break;
      }
      default: {
        this.calmNetwork();
        if (this.partitioned && this.rng.bool(0.5)) {
          this.cluster.heal();
          this.partitioned = false;
          record.detail = "healed";
        }
      }
    }
    this.history.push(record);
    return record;
  }
  calmNetwork() {
    this.cluster.network.setDropRate(this.baseDropRate);
    this.cluster.network.setDuplicateRate(0);
    this.cluster.network.setLatency(this.baseLatency, this.baseJitter);
  }
  restoreAll() {
    this.calmNetwork();
    this.cluster.heal();
    this.partitioned = false;
    for (const node of this.cluster.allNodes()) {
      if (!node.alive) this.cluster.restart(node.id);
    }
  }
  summary() {
    const counts = {};
    for (const record of this.history) counts[record.action] = (counts[record.action] ?? 0) + 1;
    return { actions: this.history.length, counts, history: [...this.history] };
  }
}
export function runChaosWorkload(cluster, watcher, options = {}) {
  const durationMs = options.durationMs ?? 20000;
  const proposalEveryMs = options.proposalEveryMs ?? 250;
  const monkey = new ChaosMonkey(cluster, { seed: options.seed ?? "chaos-workload", intervalMs: options.chaosIntervalMs ?? 700 });
  const tickets = [];
  const committedValues = new Map();
  let counter = 0;
  let nextProposalAt = cluster.now;
  const end = cluster.now + durationMs;
  while (cluster.now < end) {
    cluster.tick(10);
    monkey.maybeAct(cluster.now);
    if (cluster.now >= nextProposalAt) {
      nextProposalAt = cluster.now + proposalEveryMs;
      const leader = cluster.leader();
      if (leader && leader.committedInCurrentTerm) {
        const key = `chaos-${counter % 16}`;
        const value = counter;
        const ticket = leader.propose({ op: "put", key, value }, cluster.now);
        if (ticket.ok) {
          ticket.chaosKey = key;
          ticket.chaosValue = value;
          tickets.push(ticket);
        }
        counter++;
      }
    }
    if (cluster.now % 200 < 10 && watcher) watcher.check("chaos");
  }
  for (const ticket of tickets) {
    if (ticket.committed) committedValues.set(ticket.chaosKey, ticket.chaosValue);
  }
  monkey.restoreAll();
  const leader = cluster.waitForLeader(15000);
  const settled = cluster.runUntil(() => {
    const current = cluster.leader();
    return current !== null && tickets.every((ticket) => !ticket.committed || current.lastApplied >= ticket.index);
  }, 15000);
  if (watcher) watcher.check("chaos-final");
  return {
    monkey: monkey.summary(),
    proposals: tickets.length,
    committed: tickets.filter((ticket) => ticket.committed).length,
    leader: leader?.id ?? null,
    settled,
    committedKeys: committedValues.size,
    now: cluster.now,
  };
}
