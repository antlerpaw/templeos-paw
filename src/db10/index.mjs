import { randomBytes } from "node:crypto";
import { Keyspace, EVICTION_POLICIES } from "./store.mjs";
import { PubSubBroker, KeyspaceNotifier } from "./pubsub.mjs";
import { ScriptCache, ScriptEngine } from "./script.mjs";
import { PersistenceManager, serializeSnapshot, parseSnapshot, applySnapshot, AofLog } from "./persistence.mjs";
import { ClusterManager, ReplicationManager } from "./cluster.mjs";
import { executeCommand, COMMANDS } from "./commands.mjs";
import { RespParser, encodeReply, RedisError, SimpleString } from "./resp.mjs";
import { Histogram, RingBuffer, humanBytes, parseMemorySize, uptimeSeconds, randomId } from "./util.mjs";
export * from "./resp.mjs";
export * from "./util.mjs";
export * from "./structures.mjs";
export * from "./store.mjs";
export * from "./pubsub.mjs";
export * from "./script.mjs";
export * from "./persistence.mjs";
export * from "./cluster.mjs";
export { COMMANDS, executeCommand, extractKeys, commandNames, getCommand } from "./commands.mjs";
let nextSessionId = 1;
export class Session {
  constructor(server, options = {}) {
    this.id = nextSessionId++;
    this.server = server;
    this.dbIndex = options.db ?? 0;
    this.proto = options.proto ?? 2;
    this.user = options.user || "default";
    this.authenticated = !server.config.requirepass && !options.requireAuth;
    this.name = options.name || null;
    this.channels = new Set();
    this.patterns = new Set();
    this.shardChannels = new Set();
    this.outbox = [];
    this.onMessage = options.onMessage || null;
    this.multi = { active: false, queue: [], error: false };
    this.watching = new Map();
    this.asking = false;
    this.readOnlyCluster = false;
    this.closed = false;
    this.createdAt = Date.now();
    this.lastCommandAt = Date.now();
    this.commandCount = 0;
    this.parser = new RespParser();
    this.replyMode = "ON";
    this.scriptDepth = 0;
    this.inScriptCall = false;
    this.addr = options.addr || "127.0.0.1:0";
    this.laddr = `${server.config.bind}:${server.config.port}`;
    this.fd = this.id + 5;
  }
  execute(...args) {
    const flat = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
    return this.server.execute(flat, this);
  }
  drainOutbox() {
    const out = this.outbox;
    this.outbox = [];
    return out;
  }
  close() { this.server.closeSession(this); }
}
export class CacheServer {
  constructor(options = {}) {
    this.version = options.version || "7.2.0-paw";
    this.startedAt = Date.now();
    this.config = {
      bind: options.bind || "127.0.0.1",
      port: options.port ?? 6379,
      databases: options.databases ?? 16,
      maxmemory: options.maxmemory ?? 0,
      maxmemoryPolicy: options.maxmemoryPolicy || "noeviction",
      maxmemorySamples: options.maxmemorySamples ?? 5,
      maxKeys: options.maxKeys ?? 0,
      requirepass: options.requirepass || null,
      appendonly: options.appendonly ? "yes" : "no",
      appendfsync: options.appendfsync || "everysec",
      save: options.save ?? "3600 1 300 100 60 10000",
      timeout: options.timeout ?? 0,
      tcpKeepalive: options.tcpKeepalive ?? 300,
      maxclients: options.maxclients ?? 10000,
      hz: options.hz ?? 10,
      notifyKeyspaceEvents: options.notifyKeyspaceEvents ?? "",
      slowlogLogSlowerThan: options.slowlogLogSlowerThan ?? 10000,
      slowlogMaxLen: options.slowlogMaxLen ?? 128,
      lfuLogFactor: options.lfuLogFactor ?? 10,
      lfuDecayTime: options.lfuDecayTime ?? 1,
      clusterEnabled: options.clusterEnabled ? "yes" : "no",
      protectedMode: options.protectedMode ?? "yes",
      daemonize: "no",
      supervised: "no",
      loglevel: options.loglevel || "notice",
      dir: options.dir || "./",
      dbfilename: options.dbfilename || "dump.rdb",
      appendfilename: options.appendfilename || "appendonly.aof",
      minReplicasToWrite: options.minReplicasToWrite ?? 0,
      minReplicasMaxLag: options.minReplicasMaxLag ?? 10,
    };
    if (!EVICTION_POLICIES.includes(this.config.maxmemoryPolicy)) {
      throw new Error(`invalid maxmemory-policy ${this.config.maxmemoryPolicy}`);
    }
    this.pubsub = new PubSubBroker();
    this.notifier = new KeyspaceNotifier(this.pubsub, this.config.notifyKeyspaceEvents);
    this.keyspace = new Keyspace(this.config.databases, this.config, {
      onKeyspace: (dbIndex, event, key) => this.notifier.notify(dbIndex, event, key),
    });
    this.scripts = new ScriptCache();
    this.scriptEngine = new ScriptEngine((args, ctx) => {
      const previous = ctx.session.inScriptCall;
      ctx.session.inScriptCall = true;
      try {
        return this.execute(args, ctx.session, { now: ctx.now });
      } finally {
        ctx.session.inScriptCall = previous;
      }
    });
    this.persistence = new PersistenceManager(this.keyspace, {
      aof: { enabled: Boolean(options.appendonly), fsync: this.config.appendfsync },
    });
    this.cluster = new ClusterManager({
      enabled: Boolean(options.clusterEnabled),
      host: this.config.bind,
      port: this.config.port,
      assignAllSlots: options.clusterAssignAllSlots ?? Boolean(options.clusterEnabled),
      nodeId: options.clusterNodeId,
    });
    this.replication = new ReplicationManager({
      role: options.replicaOf ? "slave" : "master",
      masterHost: options.replicaOf?.host,
      masterPort: options.replicaOf?.port,
      backlogSize: options.replBacklogSize,
      readOnly: options.replicaReadOnly ?? true,
      minReplicasToWrite: this.config.minReplicasToWrite,
      minReplicasMaxLag: this.config.minReplicasMaxLag,
    });
    this.replication.applyCallback = (args, dbIndex) => this.applyReplication(args, dbIndex);
    this.aclUsers = new Map();
    this.aclUsers.set("default", {
      password: this.config.requirepass,
      enabled: true,
      commands: null,
      keys: "~*",
    });
    if (options.users) {
      for (const [name, user] of Object.entries(options.users)) {
        this.aclUsers.set(name, {
          password: user.password ?? null,
          enabled: user.enabled ?? true,
          commands: user.commands ? new Set(user.commands.map((c) => String(c).toUpperCase())) : null,
          keys: user.keys || "~*",
        });
      }
    }
    this.sessions = new Set();
    this.stats = this.freshStats();
    this.shuttingDown = false;
    this.runId = randomId(20);
    this.configFile = options.configFile || "";
    this.executable = options.executable || "pawdb-server";
    this._tickTimer = null;
  }
  freshStats() {
    return {
      totalCommands: 0,
      totalConnections: 0,
      rejectedCommands: 0,
      authFailures: 0,
      aclDenied: 0,
      txExecs: 0,
      txAborts: 0,
      netInputBytes: 0,
      netOutputBytes: 0,
      commandStats: new Map(),
      latency: new Histogram(),
      slowlog: new RingBuffer(this.config?.slowlogMaxLen ?? 128),
      slowlogId: 0,
      keyspaceHitsAtReset: 0,
    };
  }
  resetStats() {
    const connections = this.stats.totalConnections;
    this.stats = this.freshStats();
    this.stats.totalConnections = connections;
    this.pubsub.resetStats();
    for (const db of this.keyspace.dbs) {
      db.stats = { hits: 0, misses: 0, expired: 0, evicted: 0, writes: 0, reads: 0, deletes: 0 };
    }
  }
  createSession(options = {}) {
    if (this.sessions.size >= this.config.maxclients) {
      throw new RedisError("ERR max number of clients reached");
    }
    const session = new Session(this, options);
    this.sessions.add(session);
    this.stats.totalConnections++;
    return session;
  }
  closeSession(session) {
    if (!this.sessions.has(session)) return false;
    this.pubsub.unsubscribeAll(session);
    session.closed = true;
    this.sessions.delete(session);
    return true;
  }
  execute(args, session = null, options = {}) {
    const ownSession = session || this.createSession();
    ownSession.lastCommandAt = Date.now();
    ownSession.commandCount++;
    const reply = executeCommand(this, ownSession, args, options);
    if (!session) this.closeSession(ownSession);
    return reply;
  }
  pipeline(commands, session = null) {
    const ownSession = session || this.createSession();
    const replies = commands.map((cmd) => this.execute(cmd, ownSession));
    if (!session) this.closeSession(ownSession);
    return replies;
  }
  executeResp(session, chunk) {
    const parsed = session.parser.push(chunk);
    this.stats.netInputBytes += Buffer.byteLength(Buffer.isBuffer(chunk) ? chunk : String(chunk));
    const out = [];
    for (const item of parsed) {
      if (!Array.isArray(item)) {
        out.push(encodeReply(new RedisError("ERR Protocol error: expected array"), session.proto));
        continue;
      }
      const beforeOutbox = session.outbox.length;
      const reply = this.execute(item, session);
      const queued = session.outbox.splice(beforeOutbox);
      for (const message of queued) out.push(encodeReply(message, session.proto));
      if (session.replyMode !== "OFF") out.push(encodeReply(reply, session.proto));
      for (const message of session.drainOutbox()) out.push(encodeReply(message, session.proto));
    }
    const buffer = Buffer.concat(out);
    this.stats.netOutputBytes += buffer.length;
    return buffer;
  }
  recordCommandStats(cmdName, durationUs, args, reply) {
    this.stats.totalCommands++;
    this.stats.latency.record(durationUs);
    const key = cmdName.toLowerCase();
    let entry = this.stats.commandStats.get(key);
    if (!entry) {
      entry = { calls: 0, usec: 0, rejected: 0, failed: 0 };
      this.stats.commandStats.set(key, entry);
    }
    entry.calls++;
    entry.usec += Math.round(durationUs);
    if (reply instanceof RedisError) {
      entry.failed++;
      if (reply.code === "ERR" && reply.message.includes("unknown command")) entry.rejected++;
    }
    const threshold = this.config.slowlogLogSlowerThan;
    if (threshold >= 0 && durationUs >= threshold) {
      this.stats.slowlog.push({
        id: this.stats.slowlogId++,
        at: Math.floor(Date.now() / 1000),
        durationUs: Math.round(durationUs),
        args: args.slice(0, 32),
      });
    }
  }
  propagateWrite(args, dbIndex) {
    this.persistence.noteWrite();
    if (this.persistence.aof.enabled) {
      this.persistence.aof.append(args, dbIndex, 0);
    }
    this.replication.propagate(args, dbIndex);
  }
  applyReplication(args, dbIndex = 0) {
    const session = this.createSession();
    session.dbIndex = dbIndex;
    session.authenticated = true;
    try {
      return this.execute(args, session, { replicationApply: true });
    } finally {
      this.closeSession(session);
    }
  }
  attachReplicaServer(replicaServer, id = null) {
    const replicaId = id || replicaServer.runId;
    const replica = this.replication.attachReplica(replicaId, (args, dbIndex) => {
      replicaServer.applyReplication(args, dbIndex);
    });
    replica.ip = replicaServer.config.bind;
    replica.port = replicaServer.config.port;
    const sync = this.replication.psync(replicaServer.replication.replId, replicaServer.replication.offset, () => this.saveSnapshot().buffer);
    if (sync.type === "full" && sync.snapshot) replicaServer.loadSnapshot(sync.snapshot);
    for (const entry of sync.entries) replicaServer.applyReplication(entry.args, entry.dbIndex);
    replicaServer.replication.replId = sync.replId;
    replicaServer.replication.offset = sync.offset;
    replicaServer.replication.role = "slave";
    replicaServer.replication.masterHost = this.config.bind;
    replicaServer.replication.masterPort = this.config.port;
    replicaServer.replication.masterLinkStatus = "up";
    replica.offset = this.replication.offset;
    replica.ackOffset = this.replication.offset;
    return { replicaId, syncType: sync.type, offset: sync.offset };
  }
  saveSnapshot(aux = {}) {
    const result = this.persistence.save(aux);
    return { ...result, buffer: this.persistence.snapshotBuffer };
  }
  loadSnapshot(buffer) {
    return this.persistence.load(buffer);
  }
  snapshotBuffer() {
    return serializeSnapshot(this.keyspace);
  }
  restoreSnapshotBuffer(buffer) {
    const snapshot = parseSnapshot(buffer);
    return applySnapshot(this.keyspace, snapshot);
  }
  replayAof(buffer = null) {
    const data = buffer || this.persistence.aof.toBuffer();
    const commands = AofLog.parse(data);
    const session = this.createSession();
    let applied = 0;
    try {
      for (const cmd of commands) {
        this.execute(cmd, session, { replicationApply: true });
        applied++;
      }
    } finally {
      this.closeSession(session);
    }
    return applied;
  }
  rewriteAof() {
    return this.persistence.aof.rewrite(this.keyspace);
  }
  tick(now = Date.now()) {
    const expired = this.keyspace.activeExpireAll(now);
    let evicted = 0;
    for (const db of this.keyspace.dbs) evicted += db.evictIfNeeded(null, now);
    const staleNodes = this.cluster.enabled ? this.cluster.gossipTick(now) : 0;
    const saved = this.persistence.maybeSave(now);
    return { expired, evicted, staleNodes, saved: Boolean(saved) };
  }
  startBackground(intervalMs = 100) {
    if (this._tickTimer) return this._tickTimer;
    this._tickTimer = setInterval(() => this.tick(), intervalMs);
    if (this._tickTimer.unref) this._tickTimer.unref();
    return this._tickTimer;
  }
  stopBackground() {
    if (this._tickTimer) clearInterval(this._tickTimer);
    this._tickTimer = null;
  }
  configView() {
    return {
      bind: this.config.bind,
      port: this.config.port,
      databases: this.config.databases,
      maxmemory: this.config.maxmemory,
      "maxmemory-policy": this.config.maxmemoryPolicy,
      "maxmemory-samples": this.config.maxmemorySamples,
      requirepass: this.config.requirepass || "",
      appendonly: this.config.appendonly,
      appendfsync: this.config.appendfsync,
      save: this.config.save,
      timeout: this.config.timeout,
      "tcp-keepalive": this.config.tcpKeepalive,
      maxclients: this.config.maxclients,
      hz: this.config.hz,
      "notify-keyspace-events": this.config.notifyKeyspaceEvents,
      "slowlog-log-slower-than": this.config.slowlogLogSlowerThan,
      "slowlog-max-len": this.config.slowlogMaxLen,
      "lfu-log-factor": this.config.lfuLogFactor,
      "lfu-decay-time": this.config.lfuDecayTime,
      "cluster-enabled": this.config.clusterEnabled,
      "protected-mode": this.config.protectedMode,
      daemonize: this.config.daemonize,
      supervised: this.config.supervised,
      loglevel: this.config.loglevel,
      dir: this.config.dir,
      dbfilename: this.config.dbfilename,
      appendfilename: this.config.appendfilename,
      "min-replicas-to-write": this.config.minReplicasToWrite,
      "min-replicas-max-lag": this.config.minReplicasMaxLag,
    };
  }
  setConfig(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    const intKeys = {
      port: "port", databases: "databases", "maxmemory-samples": "maxmemorySamples",
      timeout: "timeout", "tcp-keepalive": "tcpKeepalive", maxclients: "maxclients",
      hz: "hz", "slowlog-log-slower-than": "slowlogLogSlowerThan",
      "slowlog-max-len": "slowlogMaxLen", "lfu-log-factor": "lfuLogFactor",
      "lfu-decay-time": "lfuDecayTime", "min-replicas-to-write": "minReplicasToWrite",
      "min-replicas-max-lag": "minReplicasMaxLag",
    };
    if (key === "maxmemory") {
      const parsed = parseMemorySize(str);
      if (parsed === null) return new RedisError("ERR Invalid argument '" + str + "' for CONFIG SET 'maxmemory'");
      this.config.maxmemory = parsed;
    } else if (key === "maxmemory-policy") {
      if (!EVICTION_POLICIES.includes(str)) {
        return new RedisError(`ERR Invalid argument '${str}' for CONFIG SET 'maxmemory-policy'`);
      }
      this.config.maxmemoryPolicy = str;
    } else if (key === "requirepass") {
      this.config.requirepass = str || null;
      this.aclUsers.get("default").password = this.config.requirepass;
    } else if (key === "notify-keyspace-events") {
      this.config.notifyKeyspaceEvents = str;
      this.notifier.setFlags(str);
    } else if (key === "appendonly") {
      this.config.appendonly = str;
      this.persistence.aof.enabled = str === "yes";
    } else if (key === "appendfsync") {
      if (!["always", "everysec", "no"].includes(str)) return new RedisError("ERR Invalid argument for CONFIG SET 'appendfsync'");
      this.config.appendfsync = str;
      this.persistence.aof.fsyncPolicy = str;
    } else if (intKeys[key]) {
      const parsed = Number(str);
      if (!Number.isInteger(parsed)) return new RedisError(`ERR Invalid argument '${str}' for CONFIG SET '${key}'`);
      this.config[intKeys[key]] = parsed;
    } else if (["bind", "save", "dir", "dbfilename", "appendfilename", "loglevel", "protected-mode"].includes(key)) {
      const map = { bind: "bind", save: "save", dir: "dir", dbfilename: "dbfilename", appendfilename: "appendfilename", loglevel: "loglevel", "protected-mode": "protectedMode" };
      this.config[map[key]] = str;
    } else {
      return new RedisError(`ERR Unknown option or number of arguments for CONFIG SET - '${key}'`);
    }
    this.keyspace.updateConfig(this.config);
    this.replication.minReplicasToWrite = this.config.minReplicasToWrite;
    this.replication.minReplicasMaxLag = this.config.minReplicasMaxLag;
    return new SimpleString("OK");
  }
  generatePassword(bits = 256) {
    const bytes = Math.max(1, Math.ceil(bits / 8));
    return randomBytes(bytes).toString("hex").slice(0, Math.ceil(bits / 4));
  }
  clientInfo(session) {
    const flags = [];
    if (session.multi.active) flags.push("M");
    if (session.channels.size || session.patterns.size) flags.push("P");
    if (session.watching.size) flags.push("W");
    if (flags.length === 0) flags.push("N");
    const sub = session.channels.size + session.shardChannels.size;
    return [
      `id=${session.id}`,
      `addr=${session.addr}`,
      `laddr=${session.laddr}`,
      `fd=${session.fd}`,
      `name=${session.name || ""}`,
      `age=${Math.max(0, Math.floor((Date.now() - session.createdAt) / 1000))}`,
      `idle=${Math.max(0, Math.floor((Date.now() - session.lastCommandAt) / 1000))}`,
      `flags=${flags.join("")}`,
      `db=${session.dbIndex}`,
      `sub=${sub}`,
      `psub=${session.patterns.size}`,
      `ssub=${session.shardChannels.size}`,
      `multi=${session.multi.active ? session.multi.queue.length : -1}`,
      `watch=${session.watching.size}`,
      `qbuf=0`,
      `qbuf-free=0`,
      `argv-mem=0`,
      `multi-mem=0`,
      `obl=0`,
      `oll=0`,
      `omem=0`,
      `tot-mem=0`,
      `events=r`,
      `cmd=client`,
      `user=${session.user}`,
      `resp=${session.proto}`,
    ].join(" ");
  }
  clientList(typeFilter = null) {
    const sessions = [...this.sessions].filter((session) => {
      if (!typeFilter) return true;
      if (typeFilter === "pubsub") return session.channels.size + session.patterns.size > 0;
      if (typeFilter === "normal") return session.channels.size + session.patterns.size === 0;
      return true;
    });
    return sessions.map((s) => this.clientInfo(s)).join("\n") + (sessions.length ? "\n" : "");
  }
  info(section = "default") {
    const wanted = String(section).toLowerCase();
    const sections = {
      server: () => this.infoServer(),
      clients: () => this.infoClients(),
      memory: () => this.infoMemory(),
      persistence: () => this.infoPersistence(),
      stats: () => this.infoStats(),
      replication: () => `# Replication\r\n${this.replication.info()}`,
      cpu: () => this.infoCpu(),
      commandstats: () => this.infoCommandStats(),
      latencystats: () => this.infoLatencyStats(),
      cluster: () => `# Cluster\r\ncluster_enabled:${this.cluster.enabled ? 1 : 0}\r\n`,
      keyspace: () => this.infoKeyspace(),
    };
    if (wanted === "all" || wanted === "default" || wanted === "everything") {
      const names = wanted === "default"
        ? ["server", "clients", "memory", "persistence", "stats", "replication", "cpu", "cluster", "keyspace"]
        : Object.keys(sections);
      return names.map((name) => sections[name]()).join("\r\n");
    }
    const fn = sections[wanted];
    if (!fn) return "";
    return fn();
  }
  infoServer() {
    return [
      "# Server",
      `redis_version:${this.version}`,
      `redis_git_sha1:00000000`,
      `redis_git_dirty:0`,
      `redis_build_id:pawdb`,
      `redis_mode:${this.cluster.enabled ? "cluster" : "standalone"}`,
      `os:Linux pawdb`,
      `arch_bits:64`,
      `multiplexing_api:epoll`,
      `process_id:${process.pid}`,
      `run_id:${this.runId}`,
      `tcp_port:${this.config.port}`,
      `uptime_in_seconds:${uptimeSeconds(this.startedAt)}`,
      `uptime_in_days:${Math.floor(uptimeSeconds(this.startedAt) / 86400)}`,
      `hz:${this.config.hz}`,
      `configured_hz:${this.config.hz}`,
      `executable:${this.executable}`,
      `config_file:${this.configFile}`,
      "",
    ].join("\r\n");
  }
  infoClients() {
    const blocked = [...this.sessions].filter((s) => s.channels.size + s.patterns.size > 0).length;
    return [
      "# Clients",
      `connected_clients:${this.sessions.size}`,
      `cluster_connections:0`,
      `maxclients:${this.config.maxclients}`,
      `client_recent_max_input_buffer:0`,
      `client_recent_max_output_buffer:0`,
      `blocked_clients:${blocked}`,
      `tracking_clients:0`,
      `clients_in_timeout_table:0`,
      "",
    ].join("\r\n");
  }
  infoMemory() {
    const used = this.keyspace.totalMemory();
    return [
      "# Memory",
      `used_memory:${used}`,
      `used_memory_human:${humanBytes(used)}`,
      `used_memory_rss:${used}`,
      `used_memory_rss_human:${humanBytes(used)}`,
      `used_memory_peak:${used}`,
      `used_memory_peak_human:${humanBytes(used)}`,
      `used_memory_overhead:0`,
      `used_memory_startup:0`,
      `used_memory_dataset:${used}`,
      `allocator_allocated:${used}`,
      `allocator_active:${used}`,
      `allocator_resident:${used}`,
      `total_system_memory:${used * 4}`,
      `total_system_memory_human:${humanBytes(used * 4)}`,
      `used_memory_lua:0`,
      `used_memory_scripts:0`,
      `maxmemory:${this.config.maxmemory}`,
      `maxmemory_human:${humanBytes(this.config.maxmemory)}`,
      `maxmemory_policy:${this.config.maxmemoryPolicy}`,
      `mem_fragmentation_ratio:1.00`,
      `mem_fragmentation_bytes:0`,
      `mem_allocator:jemalloc-5.3.0`,
      "",
    ].join("\r\n");
  }
  infoPersistence() {
    const p = this.persistence.info();
    return [
      "# Persistence",
      `loading:0`,
      `async_loading:0`,
      `current_cow_peak:0`,
      `current_cow_size:0`,
      `rdb_changes_since_last_save:${p.rdbChangesSinceSave}`,
      `rdb_bgsave_in_progress:0`,
      `rdb_last_save_time:${p.rdbLastSave ? Math.floor(p.rdbLastSave / 1000) : Math.floor(this.startedAt / 1000)}`,
      `rdb_last_bgsave_status:ok`,
      `rdb_last_bgsave_time_sec:${Math.floor(p.rdbLastDurationMs / 1000)}`,
      `rdb_current_bgsave_time_sec:-1`,
      `rdb_last_cow_size:0`,
      `aof_enabled:${p.aof.enabled ? 1 : 0}`,
      `aof_rewrite_in_progress:0`,
      `aof_rewrite_scheduled:0`,
      `aof_last_rewrite_time_sec:-1`,
      `aof_current_rewrite_time_sec:-1`,
      `aof_last_bgrewrite_status:ok`,
      `aof_last_write_status:ok`,
      `aof_last_cow_size:0`,
      `aof_current_size:${p.aof.bytes}`,
      `aof_base_size:${p.aof.bytes}`,
      `aof_pending_rewrite:0`,
      `aof_buffer_length:0`,
      `aof_pending_bio_fsync:0`,
      `aof_delayed_fsync:0`,
      "",
    ].join("\r\n");
  }
  infoStats() {
    const agg = this.keyspace.aggregateStats();
    const totalLookups = agg.hits + agg.misses;
    return [
      "# Stats",
      `total_connections_received:${this.stats.totalConnections}`,
      `total_commands_processed:${this.stats.totalCommands}`,
      `instantaneous_ops_per_sec:0`,
      `total_net_input_bytes:${this.stats.netInputBytes}`,
      `total_net_output_bytes:${this.stats.netOutputBytes}`,
      `rejected_connections:0`,
      `sync_full:${this.replication.stats.fullSyncs}`,
      `sync_partial_ok:${this.replication.stats.partialSyncs}`,
      `sync_partial_err:${this.replication.stats.partialErr}`,
      `expired_keys:${agg.expired}`,
      `expired_stale_perc:0.00`,
      `expired_time_cap_reached_count:0`,
      `evicted_keys:${agg.evicted}`,
      `evicted_clients:0`,
      `total_eviction_exceeded_time:0`,
      `keyspace_hits:${agg.hits}`,
      `keyspace_misses:${agg.misses}`,
      `keyspace_hit_ratio:${totalLookups ? (agg.hits / totalLookups).toFixed(2) : "0.00"}`,
      `pubsub_channels:${this.pubsub.channels.size}`,
      `pubsub_patterns:${this.pubsub.patterns.size}`,
      `pubsub_shard_channels:${this.pubsub.shardChannels.size}`,
      `latest_fork_usec:0`,
      `total_forks:0`,
      `migrate_cached_sockets:0`,
      `slave_expires_tracked_keys:0`,
      `active_defrag_hits:0`,
      `active_defrag_misses:0`,
      `tracking_total_keys:0`,
      `tracking_total_items:0`,
      `unexpected_error_replies:${this.stats.rejectedCommands}`,
      `total_error_replies:${this.stats.rejectedCommands}`,
      `dump_payload_sanitizations:0`,
      `total_reads_processed:${agg.reads}`,
      `total_writes_processed:${agg.writes}`,
      `io_threaded_reads_processed:0`,
      `io_threaded_writes_processed:0`,
      "",
    ].join("\r\n");
  }
  infoCpu() {
    const usage = process.cpuUsage();
    return [
      "# CPU",
      `used_cpu_sys:${(usage.system / 1e6).toFixed(6)}`,
      `used_cpu_user:${(usage.user / 1e6).toFixed(6)}`,
      `used_cpu_sys_children:0.000000`,
      `used_cpu_user_children:0.000000`,
      `used_cpu_sys_main_thread:${(usage.system / 1e6).toFixed(6)}`,
      `used_cpu_user_main_thread:${(usage.user / 1e6).toFixed(6)}`,
      "",
    ].join("\r\n");
  }
  infoCommandStats() {
    const lines = ["# Commandstats"];
    for (const [name, entry] of [...this.stats.commandStats.entries()].sort()) {
      const perCall = entry.calls ? (entry.usec / entry.calls).toFixed(2) : "0.00";
      lines.push(`cmdstat_${name}:calls=${entry.calls},usec=${entry.usec},usec_per_call=${perCall},rejected_calls=${entry.rejected},failed_calls=${entry.failed}`);
    }
    lines.push("");
    return lines.join("\r\n");
  }
  infoLatencyStats() {
    const summary = this.stats.latency.summary();
    return [
      "# Latencystats",
      `latency_percentiles_usec_command:p50=${Math.round(summary.p50)},p95=${Math.round(summary.p95)},p99=${Math.round(summary.p99)},p999=${Math.round(summary.max)}`,
      "",
    ].join("\r\n");
  }
  infoKeyspace() {
    const lines = ["# Keyspace"];
    for (const db of this.keyspace.dbs) {
      if (db.size === 0) continue;
      const info = db.keyspaceInfo();
      lines.push(`db${db.index}:keys=${info.keys},expires=${info.expires},avg_ttl=${info.avgTtl}`);
    }
    lines.push("");
    return lines.join("\r\n");
  }
  statsSummary() {
    const agg = this.keyspace.aggregateStats();
    return {
      commands: this.stats.totalCommands,
      connections: this.stats.totalConnections,
      keys: this.keyspace.totalKeys(),
      memoryBytes: this.keyspace.totalMemory(),
      hits: agg.hits,
      misses: agg.misses,
      expired: agg.expired,
      evicted: agg.evicted,
      pubsub: { ...this.pubsub.stats },
      replication: { ...this.replication.stats, offset: this.replication.offset },
      persistence: this.persistence.info(),
      latency: this.stats.latency.summary(),
      commandCount: COMMANDS.size,
    };
  }
}
export function createCache(options = {}) { return new CacheServer(options); }
export default CacheServer;
