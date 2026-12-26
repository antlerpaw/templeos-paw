import { Database } from "./database.mjs";
import { DatabaseError, deepClone } from "./util.mjs";
import { encodeWalRecord } from "./wal.mjs";

export const REPLICA_ROLES = Object.freeze({
  leader: "leader",
  follower: "follower",
  candidate: "candidate",
  stopped: "stopped",
});

export class ReplicaNode {
  constructor(id, options = {}) {
    this.id = id;
    this.role = options.role ?? REPLICA_ROLES.follower;
    this.term = options.term ?? 1;
    this.database = options.database ?? new Database(options.databaseOptions);
    this.appliedLsn = options.appliedLsn ?? 0;
    this.committedLsn = options.committedLsn ?? 0;
    this.leaderId = options.leaderId ?? null;
    this.lastHeartbeatAt = 0;
    this.log = [];
    this.stats = {
      recordsApplied: 0,
      batchesReceived: 0,
      heartbeats: 0,
      elections: 0,
      promotions: 0,
      truncations: 0,
      rejectedBatches: 0,
    };
  }
  get isLeader() {
    return this.role === REPLICA_ROLES.leader;
  }
  execute(sql, params = []) {
    if (!this.isLeader) {
      const statement = sql.trimStart().slice(0, 6).toUpperCase();
      if (statement !== "SELECT" && statement !== "EXPLAI") {
        throw new DatabaseError(
          `node ${this.id} is ${this.role}; writes go to leader ${this.leaderId}`,
          "REPLICATION",
        );
      }
    }
    const beforeLsn = this.database.wal.lastLsn;
    const result = this.database.execute(sql, params);
    if (this.isLeader) {
      if (this.database.currentTx) {
        if (this.pendingTxStartLsn === undefined) {
          this.pendingTxStartLsn = beforeLsn;
        }
      } else if (result.rolledBack) {
        const fromLsn = this.pendingTxStartLsn ?? beforeLsn;
        for (const record of this.database.wal.recordsSince(fromLsn)) {
          this.log.push(record);
        }
        this.pendingTxStartLsn = undefined;
        this.appliedLsn = this.database.wal.lastLsn;
        this.committedLsn = this.appliedLsn;
      } else {
        const fromLsn = this.pendingTxStartLsn ?? beforeLsn;
        const fresh = this.database.wal.recordsSince(fromLsn);
        for (const record of fresh) {
          this.log.push(record);
        }
        this.pendingTxStartLsn = undefined;
        this.appliedLsn = this.database.wal.lastLsn;
        this.committedLsn = this.appliedLsn;
      }
    }
    return result;
  }
  query(sql, params = []) {
    return this.database.query(sql, params);
  }
  logSince(lsn, limit = 100) {
    const records = this.log.filter((record) => record.lsn > lsn);
    return records.slice(0, limit).map((record) => deepClone(record));
  }
  receiveBatch(batch) {
    if (batch.term < this.term) {
      this.stats.rejectedBatches++;
      throw new DatabaseError(
        `stale leader term ${batch.term} < ${this.term}`,
        "REPLICATION",
      );
    }
    if (this.isLeader && batch.leaderId !== this.id) {
      if (batch.term === this.term) {
        this.stats.rejectedBatches++;
        throw new DatabaseError("two leaders in same term", "REPLICATION");
      }
      this.stepDown(batch.term, batch.leaderId);
    }
    this.term = Math.max(this.term, batch.term);
    this.leaderId = batch.leaderId;
    this.lastHeartbeatAt = batch.sentAt ?? Date.now();
    this.stats.heartbeats++;
    let applied = 0;
    let skipped = 0;
    for (const record of batch.records) {
      if (record.lsn <= this.appliedLsn) {
        skipped++;
        continue;
      }
      if (record.lsn !== this.appliedLsn + 1 && this.appliedLsn !== 0) {
        this.stats.rejectedBatches++;
        throw new DatabaseError(
          `log gap: expected LSN ${this.appliedLsn + 1}, got ${record.lsn}`,
          "REPLICATION",
        );
      }
      this.applyRecord(record);
      this.appliedLsn = record.lsn;
      applied++;
    }
    if (batch.leaderCommitLsn !== undefined) {
      this.committedLsn = Math.min(
        this.appliedLsn,
        Math.max(this.committedLsn, batch.leaderCommitLsn),
      );
    }
    this.stats.batchesReceived++;
    return { applied, skipped, appliedLsn: this.appliedLsn };
  }
  applyRecord(record) {
    const committed = this.committedTxidsInBatch(record);
    if (record.type === "begin" || record.type === "commit" || record.type === "abort") {
      this.log.push(deepClone(record));
      this.syncWal(record);
      return;
    }
    this.database.applyWalRecord(record);
    this.log.push(deepClone(record));
    this.syncWal(record);
    this.stats.recordsApplied++;
    void committed;
  }
  syncWal(record) {
    const wal = this.database.wal;
    if (record.lsn < wal.nextLsn) {
      return;
    }
    wal.records.push(deepClone(record));
    const encoded = encodeWalRecord(record);
    const grown = new Uint8Array(wal.bytes.length + encoded.length);
    grown.set(wal.bytes, 0);
    grown.set(encoded, wal.bytes.length);
    wal.bytes = grown;
    wal.nextLsn = record.lsn + 1;
  }
  committedTxidsInBatch(record) {
    return record.type === "commit" ? new Set([record.txid]) : new Set();
  }
  receiveHeartbeat(heartbeat) {
    if (heartbeat.term < this.term) {
      return { accepted: false, term: this.term };
    }
    if (this.isLeader && heartbeat.leaderId !== this.id && heartbeat.term > this.term) {
      this.stepDown(heartbeat.term, heartbeat.leaderId);
    }
    this.term = Math.max(this.term, heartbeat.term);
    this.leaderId = heartbeat.leaderId;
    this.lastHeartbeatAt = heartbeat.sentAt ?? Date.now();
    this.stats.heartbeats++;
    if (heartbeat.leaderCommitLsn !== undefined) {
      this.committedLsn = Math.min(this.appliedLsn, heartbeat.leaderCommitLsn);
    }
    return { accepted: true, term: this.term, appliedLsn: this.appliedLsn };
  }
  stepDown(term, leaderId) {
    this.role = REPLICA_ROLES.follower;
    this.term = Math.max(this.term, term);
    this.leaderId = leaderId;
  }
  promote(newTerm) {
    this.term = newTerm ?? this.term + 1;
    this.role = REPLICA_ROLES.leader;
    this.leaderId = this.id;
    this.committedLsn = this.appliedLsn;
    if (this.database.wal.nextLsn <= this.appliedLsn) {
      this.database.wal.nextLsn = this.appliedLsn + 1;
    }
    this.stats.promotions++;
    this.stats.elections++;
    return { id: this.id, term: this.term, appliedLsn: this.appliedLsn };
  }
  truncateLogTo(lsn) {
    const before = this.log.length;
    this.log = this.log.filter((record) => record.lsn <= lsn);
    if (this.appliedLsn > lsn) {
      this.appliedLsn = lsn;
    }
    if (this.committedLsn > lsn) {
      this.committedLsn = lsn;
    }
    this.stats.truncations++;
    return before - this.log.length;
  }
  installSnapshot(backup, snapshotLsn, term, leaderId) {
    if (term < this.term) {
      throw new DatabaseError("snapshot from stale term", "REPLICATION");
    }
    this.database.restore(backup);
    this.appliedLsn = snapshotLsn;
    this.committedLsn = snapshotLsn;
    this.term = term;
    this.leaderId = leaderId;
    this.role = REPLICA_ROLES.follower;
    this.log = this.log.filter((record) => record.lsn > snapshotLsn);
    return { appliedLsn: this.appliedLsn };
  }
  lagBehind(leaderLsn) {
    return Math.max(0, leaderLsn - this.appliedLsn);
  }
  snapshotStats() {
    return {
      id: this.id,
      role: this.role,
      term: this.term,
      leaderId: this.leaderId,
      appliedLsn: this.appliedLsn,
      committedLsn: this.committedLsn,
      logRecords: this.log.length,
      lastHeartbeatAt: this.lastHeartbeatAt,
      ...this.stats,
      database: this.database.snapshotStats(),
    };
  }
}

export class ReplicationCluster {
  constructor(nodeIds, options = {}) {
    if (!Array.isArray(nodeIds) || nodeIds.length === 0) {
      throw new DatabaseError("cluster needs at least one node", "REPLICATION");
    }
    this.nodes = new Map();
    this.batchSize = options.batchSize ?? 50;
    this.term = 1;
    for (const id of nodeIds) {
      this.nodes.set(
        id,
        new ReplicaNode(id, { databaseOptions: options.databaseOptions }),
      );
    }
    const first = this.nodes.get(nodeIds[0]);
    first.role = REPLICA_ROLES.leader;
    first.leaderId = first.id;
    first.term = this.term;
    for (const node of this.nodes.values()) {
      if (node.id !== first.id) {
        node.leaderId = first.id;
        node.term = this.term;
      }
    }
    this.stats = { shipments: 0, recordsShipped: 0, failovers: 0, snapshotsSent: 0 };
  }
  leader() {
    for (const node of this.nodes.values()) {
      if (node.isLeader) {
        return node;
      }
    }
    return null;
  }
  node(id) {
    const node = this.nodes.get(id);
    if (!node) {
      throw new DatabaseError(`unknown node ${id}`, "REPLICATION");
    }
    return node;
  }
  executeOnLeader(sql, params = []) {
    const leader = this.leader();
    if (!leader) {
      throw new DatabaseError("cluster has no leader", "REPLICATION");
    }
    return leader.execute(sql, params);
  }
  replicateTo(followerId) {
    const leader = this.leader();
    const follower = this.node(followerId);
    if (follower.isLeader) {
      return { applied: 0, skipped: 0, appliedLsn: follower.appliedLsn };
    }
    let totalApplied = 0;
    let rounds = 0;
    while (follower.appliedLsn < leader.appliedLsn && rounds < 1000) {
      const records = leader.logSince(follower.appliedLsn, this.batchSize);
      if (records.length === 0) {
        break;
      }
      const result = follower.receiveBatch({
        term: this.term,
        leaderId: leader.id,
        records,
        leaderCommitLsn: leader.committedLsn,
        sentAt: Date.now(),
      });
      totalApplied += result.applied;
      this.stats.shipments++;
      this.stats.recordsShipped += records.length;
      rounds++;
      if (result.applied === 0 && result.skipped === 0) {
        break;
      }
    }
    return {
      applied: totalApplied,
      rounds,
      appliedLsn: follower.appliedLsn,
      lag: follower.lagBehind(leader.appliedLsn),
    };
  }
  replicateAll() {
    const leader = this.leader();
    const results = {};
    for (const node of this.nodes.values()) {
      if (node.id === leader.id) {
        continue;
      }
      results[node.id] = this.replicateTo(node.id);
    }
    return results;
  }
  catchUpWithSnapshot(followerId) {
    const leader = this.leader();
    const follower = this.node(followerId);
    const backup = leader.database.backup();
    const result = follower.installSnapshot(
      backup,
      leader.appliedLsn,
      this.term,
      leader.id,
    );
    follower.log = leader.log.map((record) => deepClone(record));
    this.stats.snapshotsSent++;
    return result;
  }
  heartbeatAll() {
    const leader = this.leader();
    const results = {};
    for (const node of this.nodes.values()) {
      if (node.id === leader.id) {
        continue;
      }
      results[node.id] = node.receiveHeartbeat({
        term: this.term,
        leaderId: leader.id,
        leaderCommitLsn: leader.committedLsn,
        sentAt: Date.now(),
      });
    }
    return results;
  }
  failover(excludeNodeId) {
    const oldLeader = this.leader();
    const candidates = [...this.nodes.values()].filter(
      (node) => node.id !== excludeNodeId && node.role !== REPLICA_ROLES.stopped,
    );
    if (candidates.length === 0) {
      throw new DatabaseError("no failover candidate available", "REPLICATION");
    }
    candidates.sort((a, b) => {
      if (b.appliedLsn !== a.appliedLsn) {
        return b.appliedLsn - a.appliedLsn;
      }
      return String(a.id) < String(b.id) ? -1 : 1;
    });
    const winner = candidates[0];
    this.term++;
    if (oldLeader && oldLeader.id !== winner.id) {
      oldLeader.stepDown(this.term, winner.id);
      if (oldLeader.appliedLsn > winner.appliedLsn) {
        oldLeader.truncateLogTo(winner.appliedLsn);
      }
    }
    winner.promote(this.term);
    for (const node of this.nodes.values()) {
      if (node.id !== winner.id) {
        node.stepDown(this.term, winner.id);
      }
    }
    this.stats.failovers++;
    return {
      newLeader: winner.id,
      term: this.term,
      appliedLsn: winner.appliedLsn,
      previousLeader: oldLeader ? oldLeader.id : null,
    };
  }
  stopNode(id) {
    const node = this.node(id);
    node.role = REPLICA_ROLES.stopped;
    return node.snapshotStats();
  }
  restartNode(id) {
    const node = this.node(id);
    const leader = this.leader();
    node.role = REPLICA_ROLES.follower;
    node.leaderId = leader ? leader.id : null;
    node.term = this.term;
    return node.snapshotStats();
  }
  verifyConvergence() {
    const leader = this.leader();
    const leaderRows = this.dumpNode(leader);
    const results = {};
    let converged = true;
    for (const node of this.nodes.values()) {
      const rows = this.dumpNode(node);
      const same = JSON.stringify(rows) === JSON.stringify(leaderRows);
      results[node.id] = {
        converged: same,
        appliedLsn: node.appliedLsn,
        lag: node.lagBehind(leader.appliedLsn),
      };
      if (!same) {
        converged = false;
      }
    }
    return { converged, leader: leader.id, nodes: results };
  }
  dumpNode(node) {
    const dump = {};
    for (const tableName of node.database.listTables()) {
      dump[tableName] = node.database.query(`SELECT * FROM ${tableName}`);
    }
    return dump;
  }
  snapshotStats() {
    const nodes = {};
    for (const node of this.nodes.values()) {
      nodes[node.id] = node.snapshotStats();
    }
    return {
      term: this.term,
      leader: this.leader()?.id ?? null,
      ...this.stats,
      nodes,
    };
  }
}
