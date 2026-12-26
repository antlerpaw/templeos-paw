import { KvStateMachine, validateCommand } from "./kv.mjs";
import { RaftLog } from "./log.mjs";
import { SeededRng, deepClone, electionTimeout, isQuorum, quorumSize } from "./rng.mjs";
import { Snapshot, SnapshotAssembler, SnapshotStore, shouldSnapshot } from "./snapshot.mjs";
export const Role = { FOLLOWER: "follower", CANDIDATE: "candidate", LEADER: "leader" };
export class RaftNode {
  constructor(id, members, options = {}) {
    if (typeof id !== "string" || !id) throw new TypeError("node id");
    this.id = id;
    this.members = [...new Set(members)];
    if (!this.members.includes(id)) this.members.push(id);
    this.initialMembers = [...this.members];
    this.learners = new Set(options.learners ?? []);
    this.rng = options.rng ?? new SeededRng(`node:${id}`);
    this.sendFn = options.send ?? (() => {});
    this.electionMinMs = options.electionMinMs ?? 150;
    this.electionMaxMs = options.electionMaxMs ?? 300;
    this.heartbeatMs = options.heartbeatMs ?? 50;
    this.leaseMs = options.leaseMs ?? Math.floor(this.electionMinMs * 0.8);
    this.snapshotThreshold = options.snapshotThreshold ?? 1000;
    this.snapshotChunkSize = options.snapshotChunkSize ?? 4096;
    this.maxEntriesPerAppend = options.maxEntriesPerAppend ?? 128;
    this.currentTerm = 0;
    this.votedFor = null;
    this.log = new RaftLog();
    this.commitIndex = 0;
    this.lastApplied = 0;
    this.role = Role.FOLLOWER;
    this.leaderId = null;
    this.votesReceived = new Set();
    this.nextIndex = new Map();
    this.matchIndex = new Map();
    this.lastAckAt = new Map();
    this.heartbeatSeq = 0;
    this.electionDeadline = 0;
    this.heartbeatDue = 0;
    this.now = 0;
    this.alive = true;
    this.kv = new KvStateMachine();
    this.snapshotStore = new SnapshotStore(3);
    this.snapshotAssembler = new SnapshotAssembler();
    this.snapshotTransfer = new Map();
    this.pendingProposals = new Map();
    this.pendingReads = [];
    this.readSequence = 0;
    this.committedInCurrentTerm = false;
    this.leaderSince = null;
    this.termHistory = [{ term: 0, at: 0 }];
    this.roleHistory = [{ role: this.role, term: 0, at: 0 }];
    this.appliedEntries = new Map();
    this.stats = { electionsStarted: 0, electionsWon: 0, votesGranted: 0, votesDenied: 0, appendsSent: 0, appendsReceived: 0, snapshotsSent: 0, snapshotsInstalled: 0, proposals: 0, readsServed: 0, leaseReads: 0, readIndexReads: 0, stepDowns: 0 };
    this.resetElectionTimer(0);
  }
  isVotingMember(id = this.id) {
    return this.members.includes(id);
  }
  peers() {
    return this.members.filter((member) => member !== this.id);
  }
  replicationTargets() {
    const targets = new Set([...this.peers(), ...this.learners]);
    targets.delete(this.id);
    return [...targets];
  }
  quorum() {
    return quorumSize(this.members.length);
  }
  resetElectionTimer(now) {
    this.electionDeadline = now + electionTimeout(this.rng, this.electionMinMs, this.electionMaxMs);
    return this.electionDeadline;
  }
  setRole(role, now) {
    if (this.role === role) return;
    this.role = role;
    this.roleHistory.push({ role, term: this.currentTerm, at: now });
    if (role !== Role.LEADER) {
      this.leaderSince = null;
      this.failPendingReads("not-leader");
    }
  }
  becomeFollower(term, now, leaderId = null) {
    const wasLeader = this.role === Role.LEADER;
    if (term > this.currentTerm) {
      this.currentTerm = term;
      this.votedFor = null;
      this.termHistory.push({ term, at: now });
    }
    this.setRole(Role.FOLLOWER, now);
    this.leaderId = leaderId;
    this.votesReceived.clear();
    this.committedInCurrentTerm = false;
    if (wasLeader) this.stats.stepDowns++;
    this.resetElectionTimer(now);
  }
  crash() {
    this.alive = false;
  }
  restart(now) {
    this.alive = true;
    this.role = Role.FOLLOWER;
    this.leaderId = null;
    this.votesReceived.clear();
    this.nextIndex.clear();
    this.matchIndex.clear();
    this.pendingReads = [];
    this.snapshotAssembler.reset();
    this.resetElectionTimer(now);
    this.roleHistory.push({ role: this.role, term: this.currentTerm, at: now, restarted: true });
  }
  tick(now) {
    this.now = now;
    if (!this.alive) return;
    if (this.role === Role.LEADER) {
      if (now >= this.heartbeatDue) {
        this.broadcastAppend(now);
        this.heartbeatDue = now + this.heartbeatMs;
      }
      this.expirePendingReads(now);
      return;
    }
    if (!this.isVotingMember()) {
      this.resetElectionTimer(now);
      return;
    }
    if (now >= this.electionDeadline) this.startElection(now);
  }
  startElection(now) {
    if (!this.alive || !this.isVotingMember()) return false;
    this.currentTerm++;
    this.termHistory.push({ term: this.currentTerm, at: now });
    this.setRole(Role.CANDIDATE, now);
    this.leaderId = null;
    this.votedFor = this.id;
    this.votesReceived = new Set([this.id]);
    this.stats.electionsStarted++;
    this.resetElectionTimer(now);
    if (this.votesReceived.size >= this.quorum()) {
      this.becomeLeader(now);
      return true;
    }
    for (const peer of this.peers()) {
      this.sendFn(this.id, peer, {
        type: "RequestVote",
        term: this.currentTerm,
        candidateId: this.id,
        lastLogIndex: this.log.lastIndex(),
        lastLogTerm: this.log.lastTerm(),
      }, now);
    }
    return true;
  }
  becomeLeader(now) {
    this.setRole(Role.LEADER, now);
    this.leaderId = this.id;
    this.leaderSince = now;
    this.committedInCurrentTerm = false;
    this.stats.electionsWon++;
    this.nextIndex.clear();
    this.matchIndex.clear();
    this.lastAckAt.clear();
    for (const target of this.replicationTargets()) {
      this.nextIndex.set(target, this.log.lastIndex() + 1);
      this.matchIndex.set(target, 0);
    }
    this.matchIndex.set(this.id, this.log.lastIndex());
    const noop = this.log.appendLocal(this.currentTerm, "noop", { op: "noop" });
    this.matchIndex.set(this.id, noop.index);
    this.maybeAdvanceCommit(now);
    this.broadcastAppend(now);
    this.heartbeatDue = now + this.heartbeatMs;
  }
  handleMessage(from, message, now) {
    this.now = now;
    if (!this.alive) return null;
    switch (message.type) {
      case "RequestVote": return this.handleRequestVote(from, message, now);
      case "RequestVoteReply": return this.handleRequestVoteReply(from, message, now);
      case "AppendEntries": return this.handleAppendEntries(from, message, now);
      case "AppendEntriesReply": return this.handleAppendEntriesReply(from, message, now);
      case "InstallSnapshot": return this.handleInstallSnapshot(from, message, now);
      case "InstallSnapshotReply": return this.handleInstallSnapshotReply(from, message, now);
      case "TimeoutNow": return this.handleTimeoutNow(from, message, now);
      default: throw new Error(`unknown raft message ${message.type}`);
    }
  }
  handleRequestVote(from, message, now) {
    if (message.term < this.currentTerm) {
      this.reply(from, { type: "RequestVoteReply", term: this.currentTerm, voteGranted: false }, now);
      this.stats.votesDenied++;
      return { voteGranted: false, reason: "stale-term" };
    }
    if (message.term > this.currentTerm) this.becomeFollower(message.term, now);
    const canVote = this.votedFor === null || this.votedFor === message.candidateId;
    const logOk = this.log.isUpToDate(message.lastLogTerm, message.lastLogIndex);
    const memberOk = this.members.includes(message.candidateId);
    const grant = canVote && logOk && memberOk && this.isVotingMember();
    if (grant) {
      this.votedFor = message.candidateId;
      this.resetElectionTimer(now);
      this.stats.votesGranted++;
    } else {
      this.stats.votesDenied++;
    }
    this.reply(from, { type: "RequestVoteReply", term: this.currentTerm, voteGranted: grant }, now);
    return { voteGranted: grant, reason: grant ? "granted" : !memberOk ? "not-member" : !logOk ? "log-behind" : "already-voted" };
  }
  handleRequestVoteReply(from, message, now) {
    if (message.term > this.currentTerm) {
      this.becomeFollower(message.term, now);
      return { steppedDown: true };
    }
    if (this.role !== Role.CANDIDATE || message.term !== this.currentTerm) return { ignored: true };
    if (message.voteGranted && this.members.includes(from)) this.votesReceived.add(from);
    if (this.votesReceived.size >= this.quorum()) this.becomeLeader(now);
    return { votes: this.votesReceived.size, quorum: this.quorum() };
  }
  handleAppendEntries(from, message, now) {
    this.stats.appendsReceived++;
    if (message.term < this.currentTerm) {
      this.reply(from, { type: "AppendEntriesReply", term: this.currentTerm, success: false, seq: message.seq, matchIndex: this.log.lastIndex(), conflictIndex: this.log.lastIndex() + 1, conflictTerm: null }, now);
      return { success: false, reason: "stale-term" };
    }
    this.becomeFollower(message.term, now, message.leaderId);
    this.resetElectionTimer(now);
    const check = this.log.checkConsistency(message.prevLogIndex, message.prevLogTerm);
    if (!check.ok) {
      this.reply(from, { type: "AppendEntriesReply", term: this.currentTerm, success: false, seq: message.seq, matchIndex: this.log.lastIndex(), conflictIndex: check.conflictIndex, conflictTerm: check.conflictTerm }, now);
      return { success: false, reason: "log-mismatch", conflictIndex: check.conflictIndex };
    }
    let appendResult = { truncated: 0, appended: 0, overwritten: [] };
    if (message.entries.length) {
      appendResult = this.log.appendFromLeader(message.prevLogIndex, message.entries);
      for (const overwritten of appendResult.overwritten) {
        this.pendingProposals.delete(overwritten.index);
      }
      this.refreshMembershipFromLog();
    }
    const newCommit = Math.min(message.leaderCommit, this.log.lastIndex());
    if (newCommit > this.commitIndex) {
      this.commitIndex = newCommit;
      this.applyCommitted(now);
    }
    const matchIndex = message.prevLogIndex + message.entries.length;
    this.reply(from, { type: "AppendEntriesReply", term: this.currentTerm, success: true, seq: message.seq, matchIndex: Math.min(matchIndex, this.log.lastIndex()) }, now);
    return { success: true, ...appendResult, commitIndex: this.commitIndex };
  }
  handleAppendEntriesReply(from, message, now) {
    if (message.term > this.currentTerm) {
      this.becomeFollower(message.term, now);
      return { steppedDown: true };
    }
    if (this.role !== Role.LEADER || message.term !== this.currentTerm) return { ignored: true };
    if (message.success) {
      const previousMatch = this.matchIndex.get(from) ?? 0;
      const matched = Math.max(previousMatch, Math.min(message.matchIndex, this.log.lastIndex()));
      this.matchIndex.set(from, matched);
      this.nextIndex.set(from, matched + 1);
      this.lastAckAt.set(from, now);
      this.maybeAdvanceCommit(now);
      this.ackPendingReads(from, message.seq, now);
      if (matched < this.log.lastIndex()) this.sendAppendTo(from, now);
      return { success: true, matchIndex: matched };
    }
    let next = this.nextIndex.get(from) ?? this.log.lastIndex() + 1;
    if (message.conflictTerm !== null && message.conflictTerm !== undefined) {
      const lastOfTerm = this.log.findLastIndexOfTerm(message.conflictTerm);
      next = lastOfTerm !== null ? lastOfTerm + 1 : message.conflictIndex;
    } else if (message.conflictIndex) {
      next = message.conflictIndex;
    } else {
      next = Math.max(1, next - 1);
    }
    next = Math.max(this.log.snapshotIndex + 1, Math.min(next, this.log.lastIndex() + 1));
    if (next === (this.nextIndex.get(from) ?? next) && next > this.log.snapshotIndex + 1) next--;
    this.nextIndex.set(from, next);
    this.sendAppendTo(from, now);
    return { success: false, nextIndex: next };
  }
  handleInstallSnapshot(from, message, now) {
    if (message.term < this.currentTerm) {
      this.reply(from, { type: "InstallSnapshotReply", term: this.currentTerm, success: false, lastIncludedIndex: this.log.snapshotIndex }, now);
      return { success: false, reason: "stale-term" };
    }
    this.becomeFollower(message.term, now, message.leaderId);
    this.resetElectionTimer(now);
    if (message.chunk.lastIncludedIndex <= this.commitIndex) {
      this.reply(from, { type: "InstallSnapshotReply", term: this.currentTerm, success: true, lastIncludedIndex: message.chunk.lastIncludedIndex, alreadyCovered: true }, now);
      return { success: true, alreadyCovered: true };
    }
    const accepted = this.snapshotAssembler.accept(message.chunk);
    if (!accepted.ok) {
      this.reply(from, { type: "InstallSnapshotReply", term: this.currentTerm, success: false, expectedOffset: accepted.expectedOffset, reason: accepted.reason }, now);
      return { success: false, reason: accepted.reason };
    }
    if (!accepted.complete) {
      this.reply(from, { type: "InstallSnapshotReply", term: this.currentTerm, success: true, partial: true, expectedOffset: accepted.expectedOffset }, now);
      return { success: true, partial: true };
    }
    const snapshot = this.snapshotAssembler.build();
    this.installSnapshot(snapshot, now);
    this.snapshotAssembler.reset();
    this.reply(from, { type: "InstallSnapshotReply", term: this.currentTerm, success: true, lastIncludedIndex: snapshot.lastIncludedIndex }, now);
    return { success: true, installed: snapshot.lastIncludedIndex };
  }
  installSnapshot(snapshot, now) {
    this.kv.restore(snapshot.data);
    this.log.installSnapshotMeta(snapshot.lastIncludedIndex, snapshot.lastIncludedTerm, snapshot.lastIncludedHash);
    this.commitIndex = Math.max(this.commitIndex, snapshot.lastIncludedIndex);
    this.lastApplied = Math.max(this.lastApplied, snapshot.lastIncludedIndex);
    this.kv.appliedIndex = Math.max(this.kv.appliedIndex, snapshot.lastIncludedIndex);
    if (snapshot.members.length) this.members = [...snapshot.members];
    this.snapshotStore.put(snapshot);
    this.stats.snapshotsInstalled++;
    this.refreshMembershipFromLog();
    this.applyCommitted(now);
  }
  handleInstallSnapshotReply(from, message, now) {
    if (message.term > this.currentTerm) {
      this.becomeFollower(message.term, now);
      return { steppedDown: true };
    }
    if (this.role !== Role.LEADER) return { ignored: true };
    if (!message.success) {
      const transfer = this.snapshotTransfer.get(from);
      if (transfer && message.expectedOffset !== undefined) transfer.offset = message.expectedOffset;
      this.sendSnapshotTo(from, now);
      return { retry: true };
    }
    this.lastAckAt.set(from, now);
    if (message.partial) {
      const transfer = this.snapshotTransfer.get(from);
      if (transfer) transfer.offset = message.expectedOffset;
      this.sendSnapshotTo(from, now);
      return { partial: true };
    }
    const installed = message.lastIncludedIndex ?? 0;
    this.matchIndex.set(from, Math.max(this.matchIndex.get(from) ?? 0, installed));
    this.nextIndex.set(from, installed + 1);
    this.snapshotTransfer.delete(from);
    this.maybeAdvanceCommit(now);
    this.sendAppendTo(from, now);
    return { success: true, matchIndex: installed };
  }
  handleTimeoutNow(from, message, now) {
    if (message.term < this.currentTerm) return { ignored: true };
    if (this.role === Role.LEADER) return { ignored: true, reason: "already-leader" };
    this.startElection(now);
    return { electionStarted: true, term: this.currentTerm };
  }
  reply(to, message, now) {
    this.sendFn(this.id, to, message, now);
  }
  broadcastAppend(now) {
    if (this.role !== Role.LEADER) return 0;
    let sent = 0;
    for (const target of this.replicationTargets()) {
      this.sendAppendTo(target, now);
      sent++;
    }
    if (this.members.length === 1) this.maybeAdvanceCommit(now);
    return sent;
  }
  sendAppendTo(peer, now) {
    if (this.role !== Role.LEADER) return false;
    if (!this.nextIndex.has(peer)) this.nextIndex.set(peer, this.log.lastIndex() + 1);
    if (!this.matchIndex.has(peer)) this.matchIndex.set(peer, 0);
    const next = this.nextIndex.get(peer);
    if (next <= this.log.snapshotIndex && this.log.snapshotIndex > 0) {
      return this.sendSnapshotTo(peer, now);
    }
    const prevLogIndex = next - 1;
    const prevLogTerm = prevLogIndex === 0 ? 0 : this.log.termAt(prevLogIndex);
    if (prevLogTerm === null) return this.sendSnapshotTo(peer, now);
    const entries = this.log.entriesFrom(next, this.maxEntriesPerAppend);
    this.heartbeatSeq++;
    this.stats.appendsSent++;
    this.sendFn(this.id, peer, {
      type: "AppendEntries",
      term: this.currentTerm,
      leaderId: this.id,
      prevLogIndex,
      prevLogTerm,
      entries,
      leaderCommit: this.commitIndex,
      seq: this.heartbeatSeq,
    }, now);
    return true;
  }
  sendSnapshotTo(peer, now) {
    const snapshot = this.snapshotStore.latest();
    if (!snapshot) {
      this.nextIndex.set(peer, this.log.snapshotIndex + 1);
      return false;
    }
    let transfer = this.snapshotTransfer.get(peer);
    if (!transfer || transfer.index !== snapshot.lastIncludedIndex) {
      transfer = { index: snapshot.lastIncludedIndex, offset: 0 };
      this.snapshotTransfer.set(peer, transfer);
    }
    const chunk = snapshot.chunkAt(transfer.offset, this.snapshotChunkSize);
    this.stats.snapshotsSent++;
    this.sendFn(this.id, peer, { type: "InstallSnapshot", term: this.currentTerm, leaderId: this.id, chunk }, now);
    return true;
  }
  propose(command, now) {
    if (this.role !== Role.LEADER) return { ok: false, reason: "not-leader", leaderId: this.leaderId };
    const errors = validateCommand(command);
    if (errors.length) return { ok: false, reason: "invalid-command", errors };
    const entry = this.log.appendLocal(this.currentTerm, "command", command);
    this.stats.proposals++;
    const ticket = { ok: true, index: entry.index, term: entry.term, committed: false, applied: false, result: null, proposedAt: now, command: deepClone(command) };
    this.pendingProposals.set(entry.index, ticket);
    this.matchIndex.set(this.id, entry.index);
    this.maybeAdvanceCommit(now);
    this.broadcastAppend(now);
    return ticket;
  }
  proposeConfig(members, now) {
    if (this.role !== Role.LEADER) return { ok: false, reason: "not-leader", leaderId: this.leaderId };
    if (this.log.hasUncommittedConfig(this.commitIndex)) return { ok: false, reason: "config-change-pending" };
    const nextMembers = [...new Set(members)];
    if (!nextMembers.length) return { ok: false, reason: "empty-config" };
    const added = nextMembers.filter((member) => !this.members.includes(member));
    const removed = this.members.filter((member) => !nextMembers.includes(member));
    if (added.length + removed.length !== 1) return { ok: false, reason: "single-server-change-only", added, removed };
    const entry = this.log.appendLocal(this.currentTerm, "config", null, nextMembers);
    const ticket = { ok: true, index: entry.index, term: entry.term, committed: false, applied: false, result: null, proposedAt: now, members: [...nextMembers] };
    this.pendingProposals.set(entry.index, ticket);
    this.members = [...nextMembers];
    for (const member of nextMembers) {
      if (member !== this.id && !this.nextIndex.has(member)) {
        this.nextIndex.set(member, this.log.lastIndex() + 1);
        this.matchIndex.set(member, 0);
      }
    }
    this.matchIndex.set(this.id, entry.index);
    this.maybeAdvanceCommit(now);
    this.broadcastAppend(now);
    return ticket;
  }
  addLearner(id, now) {
    if (this.role !== Role.LEADER) return { ok: false, reason: "not-leader" };
    this.learners.add(id);
    if (!this.nextIndex.has(id)) this.nextIndex.set(id, this.log.lastIndex() + 1);
    if (!this.matchIndex.has(id)) this.matchIndex.set(id, 0);
    this.sendAppendTo(id, now);
    return { ok: true, learner: id };
  }
  removeLearner(id) {
    return this.learners.delete(id);
  }
  learnerCaughtUp(id, maxLag = 0) {
    return (this.matchIndex.get(id) ?? 0) >= this.log.lastIndex() - maxLag;
  }
  refreshMembershipFromLog() {
    const config = this.log.latestConfig(this.members);
    if (config.configIndex > 0) this.members = [...config.members];
    for (const member of this.members) this.learners.delete(member);
    return this.members;
  }
  maybeAdvanceCommit(now) {
    if (this.role !== Role.LEADER) return this.commitIndex;
    this.matchIndex.set(this.id, this.log.lastIndex());
    let candidate = this.commitIndex;
    for (let index = this.log.lastIndex(); index > this.commitIndex; index--) {
      if (this.log.termAt(index) !== this.currentTerm) continue;
      let count = 0;
      for (const member of this.members) {
        const matched = member === this.id ? this.log.lastIndex() : this.matchIndex.get(member) ?? 0;
        if (matched >= index) count++;
      }
      if (isQuorum(count, this.members.length)) {
        candidate = index;
        break;
      }
    }
    if (candidate > this.commitIndex) {
      this.commitIndex = candidate;
      if (this.log.termAt(candidate) === this.currentTerm) this.committedInCurrentTerm = true;
      this.applyCommitted(now);
      this.broadcastAppend(now);
    }
    return this.commitIndex;
  }
  applyCommitted(now) {
    let applied = 0;
    while (this.lastApplied < this.commitIndex) {
      const next = this.lastApplied + 1;
      if (next <= this.log.snapshotIndex) {
        this.lastApplied = next;
        continue;
      }
      const entry = this.log.entryAt(next);
      if (!entry) break;
      let result = { ok: true, op: entry.type };
      if (entry.type === "command") result = this.kv.apply(entry.command, entry.index, now);
      else if (entry.type === "noop") result = this.kv.apply({ op: "noop" }, entry.index, now);
      else if (entry.type === "config") {
        this.members = [...entry.members];
        result = { ok: true, op: "config", members: [...entry.members] };
        if (this.role === Role.LEADER && !this.members.includes(this.id)) {
          this.becomeFollower(this.currentTerm, now, null);
        }
      }
      this.lastApplied = next;
      this.appliedEntries.set(next, { term: entry.term, hash: entry.hash, type: entry.type });
      const ticket = this.pendingProposals.get(next);
      if (ticket) {
        ticket.committed = true;
        ticket.applied = true;
        ticket.result = result;
        ticket.committedAt = now;
      }
      applied++;
    }
    for (const [index, ticket] of this.pendingProposals.entries()) {
      if (index <= this.commitIndex) ticket.committed = true;
    }
    this.maybeSnapshot();
    return applied;
  }
  maybeSnapshot() {
    if (!shouldSnapshot(this.log.length, this.snapshotThreshold, this.lastApplied, this.log.snapshotIndex)) return null;
    return this.takeSnapshot();
  }
  takeSnapshot() {
    if (this.lastApplied <= this.log.snapshotIndex) return this.snapshotStore.latest();
    const index = this.lastApplied;
    const snapshot = new Snapshot({
      lastIncludedIndex: index,
      lastIncludedTerm: this.log.termAt(index),
      lastIncludedHash: this.log.hashAt(index),
      data: this.kv.serialize(),
      members: [...this.members],
    });
    this.snapshotStore.put(snapshot);
    this.log.compact(index);
    return snapshot;
  }
  leaseValid(now) {
    if (this.role !== Role.LEADER || !this.committedInCurrentTerm) return false;
    if (this.members.length === 1) return true;
    let fresh = 1;
    for (const peer of this.peers()) {
      const ackAt = this.lastAckAt.get(peer);
      if (ackAt !== undefined && now - ackAt <= this.leaseMs) fresh++;
    }
    return isQuorum(fresh, this.members.length);
  }
  readLease(key, now) {
    if (this.role !== Role.LEADER) return { ok: false, reason: "not-leader", leaderId: this.leaderId };
    if (!this.leaseValid(now)) return { ok: false, reason: "lease-expired", commitIndex: this.commitIndex };
    if (this.lastApplied < this.commitIndex) return { ok: false, reason: "apply-lag", commitIndex: this.commitIndex, lastApplied: this.lastApplied };
    this.stats.readsServed++;
    this.stats.leaseReads++;
    return { ok: true, mode: "lease", ...this.kv.get(key, now), commitIndex: this.commitIndex, term: this.currentTerm };
  }
  startReadIndex(key, now) {
    if (this.role !== Role.LEADER) return { ok: false, reason: "not-leader", leaderId: this.leaderId };
    if (!this.committedInCurrentTerm) return { ok: false, reason: "no-committed-entry-in-term" };
    const read = {
      ok: true,
      id: ++this.readSequence,
      key,
      readIndex: this.commitIndex,
      startedAt: now,
      acks: new Set([this.id]),
      requiredSeq: this.heartbeatSeq + 1,
      done: false,
      failed: false,
      result: null,
    };
    this.pendingReads.push(read);
    this.broadcastAppend(now);
    this.tryCompleteRead(read, now);
    return read;
  }
  ackPendingReads(from, seq, now) {
    for (const read of this.pendingReads) {
      if (!read.done && !read.failed && seq >= read.requiredSeq && this.members.includes(from)) {
        read.acks.add(from);
        this.tryCompleteRead(read, now);
      }
    }
  }
  tryCompleteRead(read, now) {
    if (read.done || read.failed) return false;
    if (!isQuorum(read.acks.size, this.members.length)) return false;
    if (this.lastApplied < read.readIndex) return false;
    read.done = true;
    read.completedAt = now;
    read.result = { ok: true, mode: "read-index", ...this.kv.get(read.key, now), commitIndex: read.readIndex, term: this.currentTerm };
    this.stats.readsServed++;
    this.stats.readIndexReads++;
    return true;
  }
  expirePendingReads(now, timeoutMs = 5000) {
    for (const read of this.pendingReads) {
      if (!read.done && !read.failed && now - read.startedAt > timeoutMs) {
        read.failed = true;
        read.reason = "read-timeout";
      }
    }
    this.pendingReads = this.pendingReads.filter((read) => now - read.startedAt <= timeoutMs * 2);
  }
  failPendingReads(reason) {
    for (const read of this.pendingReads) {
      if (!read.done) {
        read.failed = true;
        read.reason = reason;
      }
    }
  }
  transferLeadership(targetId, now) {
    if (this.role !== Role.LEADER) return { ok: false, reason: "not-leader" };
    if (!this.members.includes(targetId) || targetId === this.id) return { ok: false, reason: "bad-target" };
    if ((this.matchIndex.get(targetId) ?? 0) < this.log.lastIndex()) {
      this.sendAppendTo(targetId, now);
      return { ok: false, reason: "target-behind", matchIndex: this.matchIndex.get(targetId) ?? 0, lastIndex: this.log.lastIndex() };
    }
    this.sendFn(this.id, targetId, { type: "TimeoutNow", term: this.currentTerm, leaderId: this.id }, now);
    return { ok: true, target: targetId };
  }
  status() {
    return {
      id: this.id,
      role: this.role,
      term: this.currentTerm,
      leaderId: this.leaderId,
      alive: this.alive,
      members: [...this.members],
      learners: [...this.learners],
      commitIndex: this.commitIndex,
      lastApplied: this.lastApplied,
      lastIndex: this.log.lastIndex(),
      lastTerm: this.log.lastTerm(),
      snapshotIndex: this.log.snapshotIndex,
      kvSize: this.kv.size(),
      kvHash: this.kv.hash(),
      votedFor: this.votedFor,
      leaseValid: this.leaseValid(this.now),
      stats: { ...this.stats },
    };
  }
  persistentState() {
    return {
      id: this.id,
      currentTerm: this.currentTerm,
      votedFor: this.votedFor,
      members: [...this.members],
      log: this.log.serialize(),
      commitIndex: this.commitIndex,
      lastApplied: this.lastApplied,
      kv: this.kv.serialize(),
      snapshot: this.snapshotStore.latest()?.serialize() ?? null,
    };
  }
  restorePersistentState(state, now = 0) {
    this.currentTerm = state.currentTerm;
    this.votedFor = state.votedFor;
    this.members = [...state.members];
    this.log = RaftLog.deserialize(state.log);
    this.commitIndex = state.commitIndex;
    this.lastApplied = state.lastApplied;
    this.kv.restore(state.kv);
    if (state.snapshot) this.snapshotStore.put(Snapshot.deserialize(state.snapshot));
    this.role = Role.FOLLOWER;
    this.leaderId = null;
    this.resetElectionTimer(now);
    return this;
  }
}
