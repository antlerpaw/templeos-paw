import { AskError, ClusterDownError, CrossSlotError, MovedError, SyntaxErrorDb } from './errors.mjs';
import { crc16, hashTag, keySlot } from './util.mjs';
import { RespParser, commandFromResp, encodeCommand } from './resp.mjs';

export const CLUSTER_SLOTS = 16384;
export { crc16, hashTag, keySlot };
export class ClusterNode {
  constructor({ id, host = '127.0.0.1', port = 6379, role = 'master', masterId = null } = {}) {
    this.id = id;
    this.host = host;
    this.port = port;
    this.role = role;
    this.masterId = masterId;
    this.slots = new Set();
    this.flags = new Set(role === 'master' ? ['master'] : ['slave']);
    this.connected = true;
    this.pingSent = 0;
    this.pongReceived = Date.now();
    this.configEpoch = 0;
    this.linkState = 'connected';
  }
  addSlotRange(start, end) {
    for (let slot = start; slot <= end; slot += 1) this.slots.add(slot);
    return this;
  }
  removeSlotRange(start, end) {
    for (let slot = start; slot <= end; slot += 1) this.slots.delete(slot);
    return this;
  }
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
  describe(myself = false) {
    const flags = [...this.flags];
    if (myself) flags.unshift('myself');
    const ranges = this.slotRanges().map(([start, end]) => (start === end ? String(start) : `${start}-${end}`));
    return [
      this.id,
      `${this.host}:${this.port}@${this.port + 10000}`,
      flags.join(','),
      this.masterId || '-',
      String(this.pingSent),
      String(this.pongReceived),
      String(this.configEpoch),
      this.linkState,
      ...ranges,
    ].join(' ');
  }
  toObject() {
    return {
      id: this.id, host: this.host, port: this.port, role: this.role,
      masterId: this.masterId, slots: this.slotRanges(),
      slotCount: this.slots.size, connected: this.connected,
      configEpoch: this.configEpoch, linkState: this.linkState,
    };
  }
}
export class ClusterManager {
  constructor({ enabled = false, selfId = null, host = '127.0.0.1', port = 6379 } = {}) {
    this.enabled = enabled;
    this.nodes = new Map();
    this.slotOwners = new Array(CLUSTER_SLOTS).fill(null);
    this.migrating = new Map();
    this.importing = new Map();
    this.configEpoch = 0;
    this.state = 'fail';
    this.selfId = selfId || generateNodeId(host, port);
    const self = new ClusterNode({ id: this.selfId, host, port, role: 'master' });
    self.flags.add('myself');
    this.nodes.set(this.selfId, self);
    if (enabled) this.assignAllSlotsToSelf();
  }
  self() { return this.nodes.get(this.selfId); }
  assignAllSlotsToSelf() {
    this.addSlots(this.selfId, 0, CLUSTER_SLOTS - 1);
    this.refreshState();
  }
  addNode(node) {
    this.nodes.set(node.id, node);
    for (const slot of node.slots) this.slotOwners[slot] = node.id;
    this.refreshState();
    return node;
  }
  removeNode(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    for (const slot of node.slots) {
      if (this.slotOwners[slot] === nodeId) this.slotOwners[slot] = null;
    }
    this.nodes.delete(nodeId);
    this.refreshState();
    return true;
  }
  addSlots(nodeId, start, end) {
    const node = this.requireNode(nodeId);
    for (let slot = start; slot <= end; slot += 1) {
      const previousOwner = this.slotOwners[slot];
      if (previousOwner && previousOwner !== nodeId) {
        this.nodes.get(previousOwner)?.slots.delete(slot);
      }
      this.slotOwners[slot] = nodeId;
      node.slots.add(slot);
    }
    this.refreshState();
    return end - start + 1;
  }
  deleteSlots(start, end) {
    let removed = 0;
    for (let slot = start; slot <= end; slot += 1) {
      const owner = this.slotOwners[slot];
      if (owner) {
        this.nodes.get(owner)?.slots.delete(slot);
        this.slotOwners[slot] = null;
        removed += 1;
      }
    }
    this.refreshState();
    return removed;
  }
  requireNode(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node) throw new SyntaxErrorDb(`unknown cluster node ${nodeId}`);
    return node;
  }
  refreshState() {
    const assigned = this.slotOwners.filter((owner) => owner !== null).length;
    this.state = assigned === CLUSTER_SLOTS ? 'ok' : 'fail';
    return this.state;
  }
  slotsAssigned() {
    return this.slotOwners.filter((owner) => owner !== null).length;
  }
  slotForKey(key) {
    return keySlot(key, CLUSTER_SLOTS);
  }
  ownerOfSlot(slot) {
    const ownerId = this.slotOwners[slot];
    return ownerId ? this.nodes.get(ownerId) : null;
  }
  ownerOfKey(key) {
    return this.ownerOfSlot(this.slotForKey(key));
  }
  checkKeys(keys, { asking = false } = {}) {
    if (!this.enabled || keys.length === 0) return { slot: null, owner: this.self() };
    const slots = keys.map((key) => this.slotForKey(key));
    const firstSlot = slots[0];
    if (!slots.every((slot) => slot === firstSlot)) throw new CrossSlotError();
    const owner = this.ownerOfSlot(firstSlot);
    if (!owner) throw new ClusterDownError();
    if (owner.id !== this.selfId) {
      if (asking && this.importing.get(firstSlot) === owner.id) {
        return { slot: firstSlot, owner: this.self(), asking: true };
      }
      if (this.migrating.has(firstSlot)) {
        const target = this.nodes.get(this.migrating.get(firstSlot));
        if (target) throw new AskError(firstSlot, target.host, target.port);
      }
      throw new MovedError(firstSlot, owner.host, owner.port);
    }
    return { slot: firstSlot, owner };
  }
  setSlotMigrating(slot, targetNodeId) {
    this.requireNode(targetNodeId);
    this.migrating.set(slot, targetNodeId);
    return 'OK';
  }
  setSlotImporting(slot, sourceNodeId) {
    this.requireNode(sourceNodeId);
    this.importing.set(slot, sourceNodeId);
    return 'OK';
  }
  setSlotNode(slot, nodeId) {
    this.addSlots(nodeId, slot, slot);
    this.migrating.delete(slot);
    this.importing.delete(slot);
    this.configEpoch += 1;
    return 'OK';
  }
  setSlotStable(slot) {
    this.migrating.delete(slot);
    this.importing.delete(slot);
    return 'OK';
  }
  countKeysInSlot(store, slot, dbIndex = 0) {
    return store.keysMatching(dbIndex, '*')
      .filter((key) => this.slotForKey(key) === slot).length;
  }
  keysInSlot(store, slot, count = 100, dbIndex = 0) {
    return store.keysMatching(dbIndex, '*')
      .filter((key) => this.slotForKey(key) === slot)
      .slice(0, count);
  }
  planReshard(targetNodeId, slotCount) {
    this.requireNode(targetNodeId);
    const masters = [...this.nodes.values()].filter((node) => node.role === 'master' && node.id !== targetNodeId);
    const plan = [];
    let remaining = slotCount;
    for (const master of masters) {
      if (remaining <= 0) break;
      const sorted = [...master.slots].sort((a, b) => a - b);
      const take = Math.min(remaining, Math.ceil(slotCount / Math.max(1, masters.length)), sorted.length);
      for (const slot of sorted.slice(0, take)) {
        plan.push({ slot, from: master.id, to: targetNodeId });
        remaining -= 1;
      }
    }
    return plan;
  }
  executeReshardPlan(plan) {
    for (const step of plan) this.setSlotNode(step.slot, step.to);
    return plan.length;
  }
  splitSlotsEvenly(nodeIds) {
    const masters = nodeIds.map((id) => this.requireNode(id));
    for (const node of masters) node.slots.clear();
    this.slotOwners.fill(null);
    const perNode = Math.floor(CLUSTER_SLOTS / masters.length);
    let cursor = 0;
    masters.forEach((node, index) => {
      const end = index === masters.length - 1 ? CLUSTER_SLOTS - 1 : cursor + perNode - 1;
      this.addSlots(node.id, cursor, end);
      cursor = end + 1;
    });
    this.refreshState();
    return masters.map((node) => node.toObject());
  }
  slotsReply() {
    const reply = [];
    for (const node of this.nodes.values()) {
      if (node.role !== 'master') continue;
      const replicas = [...this.nodes.values()]
        .filter((candidate) => candidate.masterId === node.id)
        .map((replica) => [replica.host, replica.port, replica.id]);
      for (const [start, end] of node.slotRanges()) {
        reply.push([start, end, [node.host, node.port, node.id], ...replicas]);
      }
    }
    return reply.sort((a, b) => a[0] - b[0]);
  }
  shardsReply() {
    return [...this.nodes.values()]
      .filter((node) => node.role === 'master')
      .map((node) => new Map([
        ['slots', node.slotRanges()],
        ['nodes', [
          new Map([
            ['id', node.id], ['endpoint', node.host], ['ip', node.host],
            ['port', node.port], ['role', 'master'], ['replication-offset', 0], ['health', 'online'],
          ]),
          ...[...this.nodes.values()]
            .filter((candidate) => candidate.masterId === node.id)
            .map((replica) => new Map([
              ['id', replica.id], ['endpoint', replica.host], ['ip', replica.host],
              ['port', replica.port], ['role', 'replica'], ['replication-offset', 0], ['health', 'online'],
            ])),
        ]],
      ]));
  }
  nodesReply() {
    return [...this.nodes.values()]
      .map((node) => node.describe(node.id === this.selfId))
      .join('\n');
  }
  info() {
    const knownNodes = this.nodes.size;
    const masters = [...this.nodes.values()].filter((node) => node.role === 'master').length;
    return [
      `cluster_state:${this.refreshState()}`,
      `cluster_slots_assigned:${this.slotsAssigned()}`,
      `cluster_slots_ok:${this.slotsAssigned()}`,
      'cluster_slots_pfail:0',
      'cluster_slots_fail:0',
      `cluster_known_nodes:${knownNodes}`,
      `cluster_size:${masters}`,
      `cluster_current_epoch:${this.configEpoch}`,
      `cluster_my_epoch:${this.configEpoch}`,
      'cluster_stats_messages_sent:0',
      'cluster_stats_messages_received:0',
    ].join('\r\n');
  }
  failover(candidateId = null) {
    const self = this.self();
    if (self.role === 'master') throw new SyntaxErrorDb('You should send CLUSTER FAILOVER to a replica');
    const oldMaster = this.nodes.get(self.masterId);
    const slots = oldMaster ? [...oldMaster.slots] : [];
    self.role = 'master';
    self.flags.delete('slave');
    self.flags.add('master');
    self.masterId = null;
    if (oldMaster) {
      oldMaster.role = 'slave';
      oldMaster.flags.delete('master');
      oldMaster.flags.add('slave');
      oldMaster.masterId = self.id;
      oldMaster.slots.clear();
    }
    for (const slot of slots) this.slotOwners[slot] = self.id;
    self.slots = new Set(slots);
    this.configEpoch += 1;
    void candidateId;
    this.refreshState();
    return 'OK';
  }
  replicate(masterId) {
    const master = this.requireNode(masterId);
    const self = this.self();
    for (const slot of self.slots) this.slotOwners[slot] = null;
    self.slots.clear();
    self.role = 'slave';
    self.flags.delete('master');
    self.flags.add('slave');
    self.masterId = master.id;
    this.refreshState();
    return 'OK';
  }
}
function generateNodeId(host, port) {
  let hash = 0;
  const text = `${host}:${port}:${Math.random()}`;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) >>> 0;
  }
  const parts = [];
  let seed = hash;
  for (let i = 0; i < 5; i += 1) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    parts.push(seed.toString(16).padStart(8, '0'));
  }
  return parts.join('');
}
export class ReplicationBacklog {
  constructor({ capacityBytes = 1024 * 1024 } = {}) {
    this.capacityBytes = capacityBytes;
    this.chunks = [];
    this.totalBytes = 0;
    this.firstOffset = 0;
    this.nextOffset = 0;
  }
  append(text) {
    const bytes = new TextEncoder().encode(text).length;
    this.chunks.push({ offset: this.nextOffset, text, bytes });
    this.nextOffset += bytes;
    this.totalBytes += bytes;
    while (this.totalBytes > this.capacityBytes && this.chunks.length > 1) {
      const removed = this.chunks.shift();
      this.totalBytes -= removed.bytes;
      this.firstOffset = removed.offset + removed.bytes;
    }
    return this.nextOffset;
  }
  canServeFrom(offset) {
    return offset >= this.firstOffset && offset <= this.nextOffset;
  }
  readFrom(offset) {
    if (!this.canServeFrom(offset)) return null;
    let out = '';
    for (const chunk of this.chunks) {
      const chunkEnd = chunk.offset + chunk.bytes;
      if (chunkEnd <= offset) continue;
      if (chunk.offset >= offset) out += chunk.text;
      else out += chunk.text.slice(offset - chunk.offset);
    }
    return out;
  }
  clear() {
    this.chunks = [];
    this.totalBytes = 0;
    this.firstOffset = this.nextOffset;
  }
  stats() {
    return {
      capacityBytes: this.capacityBytes,
      sizeBytes: this.totalBytes,
      firstOffset: this.firstOffset,
      nextOffset: this.nextOffset,
      chunks: this.chunks.length,
    };
  }
}
export class ReplicationManager {
  constructor({ role = 'master', replicationId = null, backlogBytes = 1024 * 1024 } = {}) {
    this.role = role;
    this.replicationId = replicationId || generateNodeId('repl', 6379);
    this.secondaryId = '0000000000000000000000000000000000000000';
    this.offset = 0;
    this.backlog = new ReplicationBacklog({ capacityBytes: backlogBytes });
    this.replicas = new Map();
    this.masterHost = null;
    this.masterPort = null;
    this.masterLinkStatus = role === 'master' ? 'up' : 'down';
    this.minReplicasToWrite = 0;
    this.minReplicasMaxLag = 10;
    this.fullSyncs = 0;
    this.partialSyncs = 0;
    this.partialSyncErrors = 0;
  }
  recordWrite(dbIndex, name, args) {
    const chunk = encodeCommand([name, ...args.map(String)]);
    const selectChunk = dbIndex === 0 ? '' : encodeCommand(['SELECT', String(dbIndex)]);
    const payload = selectChunk + chunk;
    this.offset = this.backlog.append(payload);
    for (const replica of this.replicas.values()) {
      replica.pendingBytes += new TextEncoder().encode(payload).length;
    }
    return this.offset;
  }
  addReplica(id, { host = '127.0.0.1', port = 6380 } = {}) {
    const replica = {
      id, host, port, offset: this.offset, lagSeconds: 0,
      state: 'online', pendingBytes: 0, connectedAt: Date.now(),
    };
    this.replicas.set(id, replica);
    return replica;
  }
  removeReplica(id) {
    return this.replicas.delete(id);
  }
  ackReplica(id, offset, now = Date.now()) {
    const replica = this.replicas.get(id);
    if (!replica) return false;
    replica.offset = offset;
    replica.pendingBytes = Math.max(0, this.offset - offset);
    replica.lagSeconds = replica.pendingBytes === 0 ? 0 : Math.max(0, Math.floor((now - replica.connectedAt) / 1000));
    replica.lastAckAt = now;
    return true;
  }
  psync(requestedId, requestedOffset) {
    if (requestedId === this.replicationId && this.backlog.canServeFrom(requestedOffset)) {
      this.partialSyncs += 1;
      return {
        kind: 'CONTINUE',
        replicationId: this.replicationId,
        offset: this.offset,
        payload: this.backlog.readFrom(requestedOffset),
      };
    }
    if (requestedId !== '?' && requestedId !== this.replicationId) this.partialSyncErrors += 1;
    this.fullSyncs += 1;
    return {
      kind: 'FULLRESYNC',
      replicationId: this.replicationId,
      offset: this.offset,
      payload: null,
    };
  }
  waitForReplicas(count, timeoutMs = 0) {
    const caughtUp = [...this.replicas.values()]
      .filter((replica) => replica.offset >= this.offset).length;
    void timeoutMs;
    return Math.min(caughtUp, Math.max(count, caughtUp));
  }
  goodReplicasCount() {
    return [...this.replicas.values()]
      .filter((replica) => replica.lagSeconds <= this.minReplicasMaxLag).length;
  }
  canAcceptWrites() {
    if (this.role !== 'master') return false;
    if (this.minReplicasToWrite <= 0) return true;
    return this.goodReplicasCount() >= this.minReplicasToWrite;
  }
  becomeReplica(host, port) {
    this.role = 'slave';
    this.masterHost = host;
    this.masterPort = port;
    this.masterLinkStatus = 'up';
    return 'OK';
  }
  becomeMaster() {
    this.role = 'master';
    this.masterHost = null;
    this.masterPort = null;
    this.secondaryId = this.replicationId;
    this.replicationId = generateNodeId('promoted', this.offset);
    this.backlog.clear();
    return 'OK';
  }
  applyReplicaPayload(payload, executor) {
    const parser = new RespParser();
    const values = parser.feed(payload);
    let applied = 0;
    let currentDb = 0;
    for (const value of values) {
      const [name, ...args] = commandFromResp(value);
      if (name.toUpperCase() === 'SELECT') {
        currentDb = Number(args[0]) || 0;
        continue;
      }
      executor(currentDb, name, args);
      applied += 1;
    }
    this.offset += new TextEncoder().encode(payload).length;
    return applied;
  }
  info() {
    const lines = [`role:${this.role === 'master' ? 'master' : 'slave'}`];
    if (this.role !== 'master') {
      lines.push(`master_host:${this.masterHost || ''}`);
      lines.push(`master_port:${this.masterPort || 0}`);
      lines.push(`master_link_status:${this.masterLinkStatus}`);
    }
    lines.push(`connected_slaves:${this.replicas.size}`);
    let index = 0;
    for (const replica of this.replicas.values()) {
      lines.push(`slave${index}:ip=${replica.host},port=${replica.port},state=${replica.state},offset=${replica.offset},lag=${replica.lagSeconds}`);
      index += 1;
    }
    lines.push(`master_replid:${this.replicationId}`);
    lines.push(`master_replid2:${this.secondaryId}`);
    lines.push(`master_repl_offset:${this.offset}`);
    lines.push(`repl_backlog_active:${this.backlog.totalBytes > 0 ? 1 : 0}`);
    lines.push(`repl_backlog_size:${this.backlog.capacityBytes}`);
    lines.push(`repl_backlog_first_byte_offset:${this.backlog.firstOffset}`);
    lines.push(`repl_backlog_histlen:${this.backlog.totalBytes}`);
    return lines.join('\r\n');
  }
  stats() {
    return {
      role: this.role,
      replicationId: this.replicationId,
      offset: this.offset,
      replicas: this.replicas.size,
      fullSyncs: this.fullSyncs,
      partialSyncs: this.partialSyncs,
      partialSyncErrors: this.partialSyncErrors,
      backlog: this.backlog.stats(),
    };
  }
}
