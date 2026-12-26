import { logsMatchAt } from "./log.mjs";
import { Role } from "./node.mjs";
export class InvariantViolation extends Error {
  constructor(violations) {
    super(`raft invariant violations: ${violations.map((item) => `${item.rule}@${item.node ?? "-"}:${item.detail}`).join("; ")}`);
    this.name = "InvariantViolation";
    this.violations = violations;
  }
}
export class HistoryRecorder {
  constructor() {
    this.leadersByTerm = new Map();
    this.committedByIndex = new Map();
    this.appliedByIndex = new Map();
    this.maxTermByNode = new Map();
    this.maxCommitByNode = new Map();
    this.observations = 0;
  }
  observe(nodes, now = 0) {
    this.observations++;
    const violations = [];
    for (const node of nodes) {
      const previousTerm = this.maxTermByNode.get(node.id) ?? 0;
      if (node.currentTerm < previousTerm) {
        violations.push({ rule: "term-monotonic", node: node.id, detail: `${previousTerm}->${node.currentTerm}`, at: now });
      }
      this.maxTermByNode.set(node.id, Math.max(previousTerm, node.currentTerm));
      const previousCommit = this.maxCommitByNode.get(node.id) ?? 0;
      if (node.commitIndex < previousCommit) {
        violations.push({ rule: "commit-monotonic", node: node.id, detail: `${previousCommit}->${node.commitIndex}`, at: now });
      }
      this.maxCommitByNode.set(node.id, Math.max(previousCommit, node.commitIndex));
      if (node.alive && node.role === Role.LEADER) {
        const existing = this.leadersByTerm.get(node.currentTerm);
        if (existing && existing !== node.id) {
          violations.push({ rule: "election-safety", node: node.id, detail: `term ${node.currentTerm} leaders ${existing} and ${node.id}`, at: now });
        } else {
          this.leadersByTerm.set(node.currentTerm, node.id);
        }
      }
      for (let index = 1; index <= node.commitIndex; index++) {
        const entry = node.log.entryAt(index);
        const applied = node.appliedEntries.get(index);
        const hash = entry?.hash ?? applied?.hash ?? (index === node.log.snapshotIndex ? node.log.snapshotHash : null);
        if (!hash) continue;
        const known = this.committedByIndex.get(index);
        const term = entry?.term ?? applied?.term ?? node.log.snapshotTerm;
        if (known && known.hash !== hash) {
          violations.push({ rule: "committed-entry-stable", node: node.id, detail: `index ${index} hash changed`, at: now });
        } else if (!known) {
          this.committedByIndex.set(index, { hash, term });
        }
      }
      for (const [index, applied] of node.appliedEntries.entries()) {
        const known = this.appliedByIndex.get(index);
        if (known && known !== applied.hash) {
          violations.push({ rule: "state-machine-safety", node: node.id, detail: `applied index ${index} differs`, at: now });
        } else {
          this.appliedByIndex.set(index, applied.hash);
        }
      }
    }
    return violations;
  }
  summary() {
    return {
      observations: this.observations,
      termsWithLeader: this.leadersByTerm.size,
      committedIndexes: this.committedByIndex.size,
      appliedIndexes: this.appliedByIndex.size,
    };
  }
}
export function checkNodeInvariants(node) {
  const violations = [];
  const add = (rule, detail) => violations.push({ rule, node: node.id, detail });
  if (node.commitIndex > node.log.lastIndex() && node.commitIndex > node.log.snapshotIndex) {
    add("commit-within-log", `commit ${node.commitIndex} last ${node.log.lastIndex()}`);
  }
  if (node.lastApplied > node.commitIndex) add("applied-within-commit", `${node.lastApplied}>${node.commitIndex}`);
  if (node.log.snapshotIndex > node.lastApplied && node.lastApplied > 0) {
    add("snapshot-within-applied", `snapshot ${node.log.snapshotIndex} applied ${node.lastApplied}`);
  }
  if (node.role === Role.LEADER && !node.members.includes(node.id)) add("leader-is-member", "leader not in config");
  if (node.role === Role.CANDIDATE && node.votedFor !== node.id) add("candidate-voted-self", `votedFor=${node.votedFor}`);
  if (node.votedFor !== null && !node.members.includes(node.votedFor) && node.votedFor !== node.id) {
    add("vote-for-member", `votedFor=${node.votedFor}`);
  }
  const chain = node.log.verifyHashChain();
  if (!chain.ok) add("log-hash-chain", `at ${chain.at}: ${chain.reason}`);
  let previousTerm = node.log.snapshotTerm;
  for (const entry of node.log.entries) {
    if (entry.term < previousTerm) add("log-terms-non-decreasing", `index ${entry.index} term ${entry.term}<${previousTerm}`);
    previousTerm = entry.term;
  }
  if (node.role === Role.LEADER) {
    for (const [peer, next] of node.nextIndex.entries()) {
      if (next < 1 || next > node.log.lastIndex() + 1) add("next-index-range", `${peer} next=${next}`);
    }
    for (const [peer, match] of node.matchIndex.entries()) {
      if (match < 0 || match > node.log.lastIndex()) add("match-index-range", `${peer} match=${match}`);
    }
  }
  return violations;
}
export function checkLogMatching(nodes) {
  const violations = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const limit = Math.min(a.log.lastIndex(), b.log.lastIndex());
      for (let index = Math.max(a.log.snapshotIndex, b.log.snapshotIndex) + 1; index <= limit; index++) {
        const termA = a.log.termAt(index);
        const termB = b.log.termAt(index);
        if (termA === termB && !logsMatchAt(a.log, b.log, index)) {
          violations.push({ rule: "log-matching", node: `${a.id}/${b.id}`, detail: `same term different entry at ${index}` });
        }
        if (termA === termB && termA !== null) {
          for (let prefix = Math.max(a.log.snapshotIndex, b.log.snapshotIndex) + 1; prefix < index; prefix++) {
            if (a.log.termAt(prefix) !== b.log.termAt(prefix)) {
              violations.push({ rule: "log-matching-prefix", node: `${a.id}/${b.id}`, detail: `prefix differs at ${prefix} before ${index}` });
              break;
            }
          }
        }
      }
    }
  }
  return violations;
}
export function checkElectionSafety(nodes, recorder = null) {
  const violations = [];
  const byTerm = new Map();
  for (const node of nodes) {
    if (!node.alive || node.role !== Role.LEADER) continue;
    const existing = byTerm.get(node.currentTerm);
    if (existing && existing !== node.id) {
      violations.push({ rule: "election-safety", node: node.id, detail: `two leaders term ${node.currentTerm}: ${existing}, ${node.id}` });
    }
    byTerm.set(node.currentTerm, node.id);
  }
  if (recorder) {
    for (const [term, leader] of recorder.leadersByTerm.entries()) {
      const current = byTerm.get(term);
      if (current && current !== leader) {
        violations.push({ rule: "election-safety-history", node: current, detail: `term ${term} was ${leader}` });
      }
    }
  }
  return violations;
}
export function checkLeaderCompleteness(nodes, recorder = null) {
  const violations = [];
  const leaders = nodes.filter((node) => node.alive && node.role === Role.LEADER);
  let maxCommit = 0;
  const committed = new Map();
  for (const node of nodes) {
    maxCommit = Math.max(maxCommit, node.commitIndex);
    for (let index = 1; index <= node.commitIndex; index++) {
      const entry = node.log.entryAt(index);
      const applied = node.appliedEntries.get(index);
      const hash = entry?.hash ?? applied?.hash;
      if (hash) committed.set(index, { hash, term: entry?.term ?? applied?.term ?? 0 });
    }
  }
  if (recorder) for (const [index, record] of recorder.committedByIndex.entries()) committed.set(index, record);
  for (const leader of leaders) {
    for (const [index, record] of committed.entries()) {
      const hash = record.hash;
      if (leader.currentTerm < record.term) continue;
      if (index > leader.log.lastIndex()) {
        violations.push({ rule: "leader-completeness", node: leader.id, detail: `missing committed index ${index}` });
        continue;
      }
      const leaderHash = leader.log.entryAt(index)?.hash ?? leader.appliedEntries.get(index)?.hash
        ?? (index === leader.log.snapshotIndex ? leader.log.snapshotHash : null);
      if (leaderHash && leaderHash !== hash && index > leader.log.snapshotIndex) {
        violations.push({ rule: "leader-completeness", node: leader.id, detail: `committed index ${index} hash differs` });
      }
    }
  }
  return violations;
}
export function checkStateMachineSafety(nodes) {
  const violations = [];
  const byApplied = new Map();
  for (const node of nodes) {
    const key = node.lastApplied;
    if (!byApplied.has(key)) byApplied.set(key, []);
    byApplied.get(key).push(node);
  }
  for (const [applied, group] of byApplied.entries()) {
    if (applied === 0 || group.length < 2) continue;
    const hashes = new Set(group.map((node) => node.kv.hash()));
    if (hashes.size > 1) {
      violations.push({ rule: "state-machine-safety", node: group.map((node) => node.id).join("/"), detail: `kv differs at applied ${applied}` });
    }
  }
  const appliedHashes = new Map();
  for (const node of nodes) {
    for (const [index, applied] of node.appliedEntries.entries()) {
      const known = appliedHashes.get(index);
      if (known && known.hash !== applied.hash) {
        violations.push({ rule: "state-machine-safety", node: node.id, detail: `index ${index} applied differently than ${known.node}` });
      } else if (!known) {
        appliedHashes.set(index, { hash: applied.hash, node: node.id });
      }
    }
  }
  return violations;
}
export function checkCommitSafety(nodes) {
  const violations = [];
  for (const node of nodes) {
    if (node.role !== Role.LEADER) continue;
    for (let index = 1; index <= node.commitIndex; index++) {
      const term = node.log.termAt(index);
      if (term === null) continue;
    }
    const committedTerm = node.log.termAt(node.commitIndex);
    if (node.commitIndex > 0 && committedTerm !== null && !node.committedInCurrentTerm && committedTerm === node.currentTerm) {
      violations.push({ rule: "commit-current-term-flag", node: node.id, detail: "committed current term but flag unset" });
    }
  }
  return violations;
}
export function checkInvariants(nodes, recorder = null, now = 0) {
  const violations = [];
  for (const node of nodes) violations.push(...checkNodeInvariants(node));
  violations.push(...checkLogMatching(nodes));
  violations.push(...checkElectionSafety(nodes, recorder));
  violations.push(...checkLeaderCompleteness(nodes, recorder));
  violations.push(...checkStateMachineSafety(nodes));
  violations.push(...checkCommitSafety(nodes));
  if (recorder) violations.push(...recorder.observe(nodes, now));
  const seen = new Set();
  return violations.filter((violation) => {
    const key = `${violation.rule}|${violation.node}|${violation.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export function assertInvariants(nodes, recorder = null, now = 0) {
  const violations = checkInvariants(nodes, recorder, now);
  if (violations.length) throw new InvariantViolation(violations);
  return { ok: true, violations: [] };
}
export function invariantReport(nodes, recorder = null, now = 0) {
  const violations = checkInvariants(nodes, recorder, now);
  return {
    ok: violations.length === 0,
    violations,
    leaders: nodes.filter((node) => node.alive && node.role === Role.LEADER).map((node) => `${node.id}@${node.currentTerm}`),
    maxCommit: Math.max(0, ...nodes.map((node) => node.commitIndex)),
    recorder: recorder ? recorder.summary() : null,
  };
}
