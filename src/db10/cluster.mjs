import { keySlot, extractHashTag, randomId } from "./util.mjs";
import { RedisError } from "./resp.mjs";
export { keySlot, extractHashTag };
export const CLUSTER_SLOTS = 16384;
export class ClusterNode {
  constructor(id, host = "127.0.0.1", port = 7000, flags = ["master"]) {
    this.id = id || randomId(20);
    this.host = host;
    this.port = port;
    this.busPort = port + 10000;
    this.flags = new Set(flags);
    this.masterId = null;
    this.pingSent = 0;
    this.pongReceived = Date.now();
    this.configEpoch = 0;
    this.linkState = "connected";
    this.slots = new Set();
    this.failReports = new Map();
    this.lastSeen = Date.now();
  }
  get isMaster() { return this.flags.has("master"); }
  get isReplica() { return this.flags.has("slave") || this.flags.has("replica"); }
  get isMyself() { return this.flags.has("myself"); }
  slotRanges() {
    const sorted = [...this.slots].sort((a, b) => a - b);
    const ranges = [];
    for (const slot of sorted) {
      const last = ranges[ranges.length - 1];
      if (last && slot === last[1] + 1) last[1] = slot;
      else ranges.push([slot, slot]);
    }
    return ranges;
  }
  describe() {
    const ranges = this.slotRanges().map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(" ");
    const flags = [...this.flags].join(",");
    return `${this.id} ${this.host}:${this.port}@${this.busPort} ${flags} ${this.masterId || "-"} ${this.pingSent} ${this.pongReceived} ${this.configEpoch} ${this.linkState}${ranges ? " " + ranges : ""}`;
  }
}
export class ClusterManager {
  constructor(options = {}) {
    this.enabled = options.enabled ?? false;
    this.myId = options.nodeId || randomId(20);
    this.me = new ClusterNode(this.myId, options.host || "127.0.0.1", options.port || 7000, ["myself", "master"]);
    this.nodes = new Map([[this.myId, this.me]]);
    this.slotOwners = new Array(CLUSTER_SLOTS).fill(null);
    this.slotMigrating = new Map();
    this.slotImporting = new Map();
    this.configEpoch = 1;
    this.currentEpoch = 1;
    this.state = "fail";
    this.stats = { moved: 0, ask: 0, crossSlot: 0, gossipRounds: 0 };
    if (options.assignAllSlots) this.assignSlots(this.myId, 0, CLUSTER_SLOTS - 1);
  }
  addNode(id, host, port, flags = ["master"]) {
    let node = this.nodes.get(id);
    if (!node) {
      node = new ClusterNode(id, host, port, flags);
      this.nodes.set(id, node);
    } else {
      node.host = host;
      node.port = port;
    }
    this.refreshState();
    return node;
  }
  forgetNode(id) {
    const node = this.nodes.get(id);
    if (!node || id === this.myId) return false;
    for (const slot of node.slots) this.slotOwners[slot] = null;
    this.nodes.delete(id);
    this.refreshState();
    return true;
  }
  assignSlots(nodeId, start, end) {
    const node = this.nodes.get(nodeId);
    if (!node) throw new RedisError("ERR unknown node");
    let assigned = 0;
    for (let slot = start; slot <= end; slot++) {
      const prev = this.slotOwners[slot];
      if (prev && prev !== nodeId) this.nodes.get(prev)?.slots.delete(slot);
      this.slotOwners[slot] = nodeId;
      node.slots.add(slot);
      assigned++;
    }
    this.refreshState();
    return assigned;
  }
  addSlots(nodeId, slots) {
    let n = 0;
    for (const slot of slots) n += this.assignSlots(nodeId, slot, slot);
    return n;
  }
  deleteSlots(slots) {
    let n = 0;
    for (const slot of slots) {
      const owner = this.slotOwners[slot];
      if (owner) {
        this.nodes.get(owner)?.slots.delete(slot);
        this.slotOwners[slot] = null;
        n++;
      }
    }
    this.refreshState();
    return n;
  }
  refreshState() {
    const assigned = this.slotOwners.filter(Boolean).length;
    this.state = assigned === CLUSTER_SLOTS ? "ok" : "fail";
    return this.state;
  }
  assignedSlotCount() { return this.slotOwners.filter(Boolean).length; }
  ownerOfSlot(slot) {
    const id = this.slotOwners[slot];
    return id ? this.nodes.get(id) : null;
  }
  ownerOfKey(key) { return this.ownerOfSlot(keySlot(key)); }
  isMine(key) { return this.slotOwners[keySlot(key)] === this.myId; }
  checkKeys(keys, asking = false) {
    if (!this.enabled || keys.length === 0) return null;
    const slots = new Set(keys.map((k) => keySlot(k)));
    if (slots.size > 1) {
      this.stats.crossSlot++;
      return new RedisError("CROSSSLOT Keys in request don't hash to the same slot");
    }
    const slot = [...slots][0];
    if (this.slotMigrating.has(slot) && !asking) {
      const target = this.nodes.get(this.slotMigrating.get(slot));
      if (target) {
        this.stats.ask++;
        return new RedisError(`ASK ${slot} ${target.host}:${target.port}`);
      }
    }
    const ownerId = this.slotOwners[slot];
    if (ownerId === this.myId) return null;
    if (asking && this.slotImporting.has(slot)) return null;
    if (!ownerId) return new RedisError(`CLUSTERDOWN Hash slot not served`);
    const owner = this.nodes.get(ownerId);
    this.stats.moved++;
    return new RedisError(`MOVED ${slot} ${owner.host}:${owner.port}`);
  }
  setMigrating(slot, targetId) {
    if (!this.nodes.has(targetId)) return false;
    this.slotMigrating.set(slot, targetId);
    return true;
  }
  setImporting(slot, sourceId) {
    if (!this.nodes.has(sourceId)) return false;
    this.slotImporting.set(slot, sourceId);
    return true;
  }
  clearSlotState(slot) {
    this.slotMigrating.delete(slot);
    this.slotImporting.delete(slot);
  }
  migrateSlot(slot, targetId, keyspace, targetKeyspace = null) {
    const target = this.nodes.get(targetId);
    if (!target) throw new RedisError("ERR unknown target node");
    let movedKeys = 0;
    for (const db of keyspace.dbs) {
      for (const key of [...db.map.keys()]) {
        if (keySlot(key) !== slot) continue;
        if (targetKeyspace) {
          const entry = db.peek(key);
          if (entry) {
            targetKeyspace.db(db.index).set(key, entry.type, entry.value, { expireAt: entry.expireAt });
          }
        }
        db.deleteRaw(key);
        movedKeys++;
      }
    }
    this.assignSlots(targetId, slot, slot);
    this.clearSlotState(slot);
    this.configEpoch++;
    return movedKeys;
  }
  keysInSlot(slot, keyspace, count = -1) {
    const out = [];
    for (const db of keyspace.dbs) {
      for (const key of db.map.keys()) {
        if (keySlot(key) === slot && db.peek(key)) out.push(key);
        if (count >= 0 && out.length >= count) return out;
      }
    }
    return out;
  }
  countKeysInSlot(slot, keyspace) { return this.keysInSlot(slot, keyspace).length; }
  replicate(masterId) {
    const master = this.nodes.get(masterId);
    if (!master || masterId === this.myId) return false;
    this.me.flags.delete("master");
    this.me.flags.add("slave");
    this.me.masterId = masterId;
    for (const slot of [...this.me.slots]) {
      this.slotOwners[slot] = masterId;
      master.slots.add(slot);
    }
    this.me.slots.clear();
    this.refreshState();
    return true;
  }
  failover() {
    if (!this.me.isReplica) return false;
    const oldMaster = this.nodes.get(this.me.masterId);
    this.me.flags.delete("slave");
    this.me.flags.delete("replica");
    this.me.flags.add("master");
    this.me.masterId = null;
    this.configEpoch++;
    this.me.configEpoch = this.configEpoch;
    if (oldMaster) {
      for (const slot of [...oldMaster.slots]) {
        this.slotOwners[slot] = this.myId;
        this.me.slots.add(slot);
      }
      oldMaster.slots.clear();
      oldMaster.flags.delete("master");
      oldMaster.flags.add("slave");
      oldMaster.masterId = this.myId;
    }
    this.refreshState();
    return true;
  }
  gossipTick(now = Date.now()) {
    this.stats.gossipRounds++;
    let stale = 0;
    for (const node of this.nodes.values()) {
      if (node.id === this.myId) { node.pongReceived = now; continue; }
      node.pingSent = now;
      if (now - node.pongReceived > 15000) {
        node.flags.add("pfail");
        stale++;
      } else {
        node.flags.delete("pfail");
      }
    }
    return stale;
  }
  info() {
    const lines = [
      `cluster_state:${this.refreshState()}`,
      `cluster_slots_assigned:${this.assignedSlotCount()}`,
      `cluster_slots_ok:${this.assignedSlotCount()}`,
      `cluster_slots_pfail:0`,
      `cluster_slots_fail:${CLUSTER_SLOTS - this.assignedSlotCount()}`,
      `cluster_known_nodes:${this.nodes.size}`,
      `cluster_size:${[...this.nodes.values()].filter((n) => n.isMaster && n.slots.size > 0).length}`,
      `cluster_current_epoch:${this.currentEpoch}`,
      `cluster_my_epoch:${this.configEpoch}`,
      `cluster_stats_messages_sent:${this.stats.gossipRounds}`,
      `cluster_stats_moved:${this.stats.moved}`,
      `cluster_stats_ask:${this.stats.ask}`,
    ];
    return lines.join("\r\n") + "\r\n";
  }
  nodesDescription() {
    return [...this.nodes.values()].map((n) => n.describe()).join("\n") + "\n";
  }
  slotsDescription() {
    const ranges = [];
    let start = 0;
    for (let slot = 1; slot <= CLUSTER_SLOTS; slot++) {
      if (slot === CLUSTER_SLOTS || this.slotOwners[slot] !== this.slotOwners[start]) {
        const owner = this.ownerOfSlot(start);
        if (owner) {
          const replicas = [...this.nodes.values()]
            .filter((n) => n.masterId === owner.id)
            .map((n) => [n.host, n.port, n.id]);
          ranges.push([start, slot - 1, [owner.host, owner.port, owner.id], ...replicas]);
        }
        start = slot;
      }
    }
    return ranges;
  }
  shardsDescription() {
    const shards = [];
    for (const node of this.nodes.values()) {
      if (!node.isMaster || node.slots.size === 0) continue;
      shards.push([
        "slots", node.slotRanges().flatMap(([a, b]) => [a, b]),
        "nodes", [["id", node.id, "endpoint", node.host, "ip", node.host, "port", node.port, "role", "master", "replication-offset", 0, "health", "online"]],
      ]);
    }
    return shards;
  }
  reset(hard = false) {
    for (const node of this.nodes.values()) node.slots.clear();
    this.slotOwners.fill(null);
    this.slotMigrating.clear();
    this.slotImporting.clear();
    if (hard) {
      this.nodes.clear();
      this.myId = randomId(20);
      this.me = new ClusterNode(this.myId, this.me.host, this.me.port, ["myself", "master"]);
      this.nodes.set(this.myId, this.me);
      this.configEpoch = 1;
    }
    this.refreshState();
    return true;
  }
  rebalancePlan(targetCounts) {
    const moves = [];
    const current = new Map();
    for (const node of this.nodes.values()) if (node.isMaster) current.set(node.id, node.slots.size);
    for (const [nodeId, target] of Object.entries(targetCounts)) {
      const diff = target - (current.get(nodeId) || 0);
      if (diff !== 0) moves.push({ nodeId, delta: diff });
    }
    return moves;
  }
}
export class ReplicationManager {
  constructor(options = {}) {
    this.role = options.role || "master";
    this.masterHost = options.masterHost || null;
    this.masterPort = options.masterPort || null;
    this.replId = randomId(20);
    this.replId2 = "0000000000000000000000000000000000000000";
    this.offset = 0;
    this.backlogSize = options.backlogSize ?? 1024 * 1024;
    this.backlog = [];
    this.backlogBytes = 0;
    this.replicas = new Map();
    this.masterLinkStatus = this.role === "slave" ? "down" : "up";
    this.masterLastIo = Date.now();
    this.readOnly = options.readOnly ?? true;
    this.minReplicasToWrite = options.minReplicasToWrite ?? 0;
    this.minReplicasMaxLag = options.minReplicasMaxLag ?? 10;
    this.stats = { fullSyncs: 0, partialSyncs: 0, partialErr: 0, propagated: 0, reconnects: 0 };
    this.applyCallback = null;
  }
  get isMaster() { return this.role === "master"; }
  get isReplica() { return this.role === "slave" || this.role === "replica"; }
  propagate(args, dbIndex = 0) {
    const entry = { offset: this.offset, args: args.map(String), dbIndex, at: Date.now() };
    const approxBytes = args.reduce((sum, a) => sum + String(a).length + 8, 16);
    entry.bytes = approxBytes;
    this.offset += approxBytes;
    entry.endOffset = this.offset;
    this.backlog.push(entry);
    this.backlogBytes += approxBytes;
    while (this.backlogBytes > this.backlogSize && this.backlog.length > 1) {
      const removed = this.backlog.shift();
      this.backlogBytes -= removed.bytes;
    }
    this.stats.propagated++;
    for (const replica of this.replicas.values()) {
      if (replica.state !== "online") continue;
      replica.pending.push(entry);
      if (replica.apply) {
        for (const pending of replica.pending.splice(0)) {
          replica.apply(pending.args, pending.dbIndex);
          replica.offset = pending.endOffset;
          replica.ackOffset = pending.endOffset;
          replica.lastAck = Date.now();
        }
      }
    }
    return entry;
  }
  backlogStartOffset() {
    return this.backlog.length ? this.backlog[0].offset : this.offset;
  }
  canPartialSync(replId, offset) {
    if (replId !== this.replId && replId !== this.replId2) return false;
    if (offset < this.backlogStartOffset() || offset > this.offset) return false;
    return true;
  }
  psync(replId, offset, snapshotProvider) {
    if (replId && offset !== undefined && this.canPartialSync(replId, offset)) {
      this.stats.partialSyncs++;
      const entries = this.backlog.filter((e) => e.endOffset > offset);
      return { type: "partial", replId: this.replId, offset: this.offset, entries };
    }
    this.stats.fullSyncs++;
    if (replId && replId !== "?") this.stats.partialErr++;
    return {
      type: "full",
      replId: this.replId,
      offset: this.offset,
      snapshot: snapshotProvider ? snapshotProvider() : null,
      entries: [],
    };
  }
  attachReplica(id, apply = null) {
    const replica = {
      id, state: "online", offset: this.offset, ackOffset: this.offset,
      lastAck: Date.now(), pending: [], apply, lag: 0, ip: "127.0.0.1", port: 0,
    };
    this.replicas.set(id, replica);
    return replica;
  }
  detachReplica(id) { return this.replicas.delete(id); }
  replicaAck(id, offset) {
    const replica = this.replicas.get(id);
    if (!replica) return false;
    replica.ackOffset = offset;
    replica.offset = offset;
    replica.lastAck = Date.now();
    replica.lag = Math.max(0, Math.floor((Date.now() - replica.lastAck) / 1000));
    return true;
  }
  connectedReplicas() { return [...this.replicas.values()].filter((r) => r.state === "online"); }
  goodReplicas(now = Date.now()) {
    return this.connectedReplicas().filter((r) => (now - r.lastAck) / 1000 <= this.minReplicasMaxLag);
  }
  canWrite(now = Date.now()) {
    if (this.isReplica && this.readOnly) return false;
    if (this.minReplicasToWrite > 0 && this.goodReplicas(now).length < this.minReplicasToWrite) return false;
    return true;
  }
  waitForAcks(count, timeoutMs = 0) {
    const acked = this.connectedReplicas().filter((r) => r.ackOffset >= this.offset).length;
    void timeoutMs;
    return acked >= count ? acked : acked;
  }
  becomeReplica(host, port) {
    this.role = "slave";
    this.masterHost = host;
    this.masterPort = port;
    this.masterLinkStatus = "connect";
    this.replicas.clear();
    return true;
  }
  becomeMaster() {
    this.role = "master";
    this.masterHost = null;
    this.masterPort = null;
    this.masterLinkStatus = "up";
    this.replId2 = this.replId;
    this.replId = randomId(20);
    return true;
  }
  syncFrom(primary, snapshotLoader) {
    const result = primary.psync(this.replId, this.offset, null);
    if (result.type === "full" && snapshotLoader && result.snapshot) {
      snapshotLoader(result.snapshot);
    }
    for (const entry of result.entries) {
      if (this.applyCallback) this.applyCallback(entry.args, entry.dbIndex);
    }
    this.replId = result.replId;
    this.offset = result.offset;
    this.masterLinkStatus = "up";
    this.masterLastIo = Date.now();
    return result;
  }
  roleReply() {
    if (this.isMaster) {
      const replicas = this.connectedReplicas().map((r) => [r.ip, String(r.port), String(r.ackOffset)]);
      return ["master", this.offset, replicas];
    }
    return ["slave", this.masterHost, this.masterPort, this.masterLinkStatus, this.offset];
  }
  info() {
    const lines = [`role:${this.isMaster ? "master" : "slave"}`];
    if (this.isReplica) {
      lines.push(`master_host:${this.masterHost}`);
      lines.push(`master_port:${this.masterPort}`);
      lines.push(`master_link_status:${this.masterLinkStatus}`);
      lines.push(`master_last_io_seconds_ago:${Math.max(0, Math.floor((Date.now() - this.masterLastIo) / 1000))}`);
      lines.push(`slave_read_only:${this.readOnly ? 1 : 0}`);
    }
    lines.push(`connected_slaves:${this.connectedReplicas().length}`);
    this.connectedReplicas().forEach((r, i) => {
      lines.push(`slave${i}:ip=${r.ip},port=${r.port},state=online,offset=${r.ackOffset},lag=${r.lag}`);
    });
    lines.push(`master_replid:${this.replId}`);
    lines.push(`master_replid2:${this.replId2}`);
    lines.push(`master_repl_offset:${this.offset}`);
    lines.push(`repl_backlog_active:1`);
    lines.push(`repl_backlog_size:${this.backlogSize}`);
    lines.push(`repl_backlog_first_byte_offset:${this.backlogStartOffset()}`);
    lines.push(`repl_backlog_histlen:${this.backlogBytes}`);
    lines.push(`sync_full:${this.stats.fullSyncs}`);
    lines.push(`sync_partial_ok:${this.stats.partialSyncs}`);
    lines.push(`sync_partial_err:${this.stats.partialErr}`);
    return lines.join("\r\n") + "\r\n";
  }
}
