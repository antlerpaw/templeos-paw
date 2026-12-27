import { formatBytes } from './util.mjs';

export const LATENCY_BUCKETS_US = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, Infinity];
export class CommandStats {
  constructor(name) {
    this.name = name;
    this.calls = 0;
    this.errors = 0;
    this.totalMicros = 0;
    this.maxMicros = 0;
    this.rejectedCalls = 0;
    this.failedCalls = 0;
    this.buckets = new Array(LATENCY_BUCKETS_US.length).fill(0);
  }
  record(micros, ok = true) {
    this.calls += 1;
    if (!ok) { this.errors += 1; this.failedCalls += 1; }
    this.totalMicros += micros;
    if (micros > this.maxMicros) this.maxMicros = micros;
    for (let i = 0; i < LATENCY_BUCKETS_US.length; i += 1) {
      if (micros <= LATENCY_BUCKETS_US[i]) { this.buckets[i] += 1; break; }
    }
  }
  get avgMicros() {
    return this.calls === 0 ? 0 : this.totalMicros / this.calls;
  }
  percentile(p) {
    if (this.calls === 0) return 0;
    const target = Math.ceil((p / 100) * this.calls);
    let seen = 0;
    for (let i = 0; i < this.buckets.length; i += 1) {
      seen += this.buckets[i];
      if (seen >= target) {
        return LATENCY_BUCKETS_US[i] === Infinity ? this.maxMicros : LATENCY_BUCKETS_US[i];
      }
    }
    return this.maxMicros;
  }
  toInfoLine() {
    return `cmdstat_${this.name}:calls=${this.calls},usec=${Math.round(this.totalMicros)},`
      + `usec_per_call=${this.avgMicros.toFixed(2)},rejected_calls=${this.rejectedCalls},failed_calls=${this.failedCalls}`;
  }
  toObject() {
    return {
      name: this.name, calls: this.calls, errors: this.errors,
      totalMicros: Math.round(this.totalMicros), avgMicros: Number(this.avgMicros.toFixed(2)),
      maxMicros: Math.round(this.maxMicros),
      p50Micros: this.percentile(50), p95Micros: this.percentile(95), p99Micros: this.percentile(99),
    };
  }
}
export class SlowLog {
  constructor({ thresholdMicros = 10000, maxEntries = 128 } = {}) {
    this.thresholdMicros = thresholdMicros;
    this.maxEntries = maxEntries;
    this.entries = [];
    this.nextId = 0;
  }
  maybeRecord(command, args, micros, clientName = null, now = Date.now()) {
    if (this.thresholdMicros < 0 || micros < this.thresholdMicros) return null;
    const entry = {
      id: this.nextId++,
      timestamp: Math.floor(now / 1000),
      micros: Math.round(micros),
      command: [command, ...args.map(String)].slice(0, 32),
      clientName,
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.shift();
    return entry;
  }
  get(count = -1) {
    const reversed = [...this.entries].reverse();
    const slice = count < 0 ? reversed : reversed.slice(0, count);
    return slice.map((entry) => [entry.id, entry.timestamp, entry.micros, entry.command, '', entry.clientName || '']);
  }
  length() { return this.entries.length; }
  reset() {
    const count = this.entries.length;
    this.entries = [];
    return count;
  }
}
export class MetricsCollector {
  constructor({ slowLogThresholdMicros = 10000, slowLogMaxEntries = 128, clock = () => Date.now() } = {}) {
    this.clock = clock;
    this.startedAt = clock();
    this.commands = new Map();
    this.totalCommands = 0;
    this.totalErrors = 0;
    this.totalConnections = 0;
    this.currentConnections = 0;
    this.maxConnections = 0;
    this.netInputBytes = 0;
    this.netOutputBytes = 0;
    this.rejectedConnections = 0;
    this.slowLog = new SlowLog({ thresholdMicros: slowLogThresholdMicros, maxEntries: slowLogMaxEntries });
    this.latencySamples = [];
    this.hitRatioWindow = [];
    this.windowSize = 1024;
    this.evictionEvents = 0;
    this.expirationEvents = 0;
    this.pubsubMessages = 0;
    this.transactionCommits = 0;
    this.transactionAborts = 0;
    this.scriptRuns = 0;
  }
  recordCommand(name, micros, { ok = true, args = [], clientName = null } = {}) {
    const key = String(name).toLowerCase();
    let stats = this.commands.get(key);
    if (!stats) { stats = new CommandStats(key); this.commands.set(key, stats); }
    stats.record(micros, ok);
    this.totalCommands += 1;
    if (!ok) this.totalErrors += 1;
    this.latencySamples.push(micros);
    if (this.latencySamples.length > 4096) this.latencySamples.shift();
    this.slowLog.maybeRecord(key, args, micros, clientName, this.clock());
    return stats;
  }
  recordKeyspace(hit) {
    this.hitRatioWindow.push(hit ? 1 : 0);
    if (this.hitRatioWindow.length > this.windowSize) this.hitRatioWindow.shift();
  }
  windowHitRatio() {
    if (this.hitRatioWindow.length === 0) return 1;
    const hits = this.hitRatioWindow.reduce((sum, value) => sum + value, 0);
    return hits / this.hitRatioWindow.length;
  }
  recordConnection(opened) {
    if (opened) {
      this.totalConnections += 1;
      this.currentConnections += 1;
      if (this.currentConnections > this.maxConnections) this.maxConnections = this.currentConnections;
    } else {
      this.currentConnections = Math.max(0, this.currentConnections - 1);
    }
  }
  recordBytes(input, output) {
    this.netInputBytes += input;
    this.netOutputBytes += output;
  }
  uptimeSeconds() {
    return Math.max(0, Math.floor((this.clock() - this.startedAt) / 1000));
  }
  opsPerSecond() {
    const uptime = Math.max(1, this.uptimeSeconds());
    return Number((this.totalCommands / uptime).toFixed(2));
  }
  latencyPercentile(p) {
    if (this.latencySamples.length === 0) return 0;
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Math.round(sorted[Math.max(0, idx)]);
  }
  topCommands(limit = 10) {
    return [...this.commands.values()]
      .sort((a, b) => b.calls - a.calls)
      .slice(0, limit)
      .map((stats) => stats.toObject());
  }
  slowestCommands(limit = 10) {
    return [...this.commands.values()]
      .filter((stats) => stats.calls > 0)
      .sort((a, b) => b.avgMicros - a.avgMicros)
      .slice(0, limit)
      .map((stats) => stats.toObject());
  }
  resetStats() {
    this.commands.clear();
    this.totalCommands = 0;
    this.totalErrors = 0;
    this.netInputBytes = 0;
    this.netOutputBytes = 0;
    this.latencySamples = [];
    this.hitRatioWindow = [];
    this.slowLog.reset();
  }
  snapshot(store, extra = {}) {
    const hits = store ? store.stats.keyspaceHits : 0;
    const misses = store ? store.stats.keyspaceMisses : 0;
    const totalLookups = hits + misses;
    return {
      uptimeSeconds: this.uptimeSeconds(),
      totalCommands: this.totalCommands,
      totalErrors: this.totalErrors,
      errorRate: this.totalCommands === 0 ? 0 : this.totalErrors / this.totalCommands,
      opsPerSecond: this.opsPerSecond(),
      keyspaceHits: hits,
      keyspaceMisses: misses,
      hitRatio: totalLookups === 0 ? 1 : hits / totalLookups,
      windowHitRatio: this.windowHitRatio(),
      expiredKeys: store ? store.stats.expiredKeys : 0,
      evictedKeys: store ? store.stats.evictedKeys : 0,
      usedMemory: store ? store.usedMemory() : 0,
      usedMemoryHuman: formatBytes(store ? store.usedMemory() : 0),
      latencyP50Micros: this.latencyPercentile(50),
      latencyP95Micros: this.latencyPercentile(95),
      latencyP99Micros: this.latencyPercentile(99),
      connectedClients: this.currentConnections,
      totalConnections: this.totalConnections,
      netInputBytes: this.netInputBytes,
      netOutputBytes: this.netOutputBytes,
      slowLogLength: this.slowLog.length(),
      transactionCommits: this.transactionCommits,
      transactionAborts: this.transactionAborts,
      scriptRuns: this.scriptRuns,
      ...extra,
    };
  }
  renderInfo(store, sections = null, extra = {}) {
    const wanted = sections === null || sections.length === 0
      ? ['server', 'clients', 'memory', 'stats', 'keyspace', 'commandstats']
      : sections.map((section) => String(section).toLowerCase());
    const snap = this.snapshot(store, extra);
    const lines = [];
    const pushSection = (name, rows) => {
      lines.push(`# ${name}`);
      for (const [key, value] of rows) lines.push(`${key}:${value}`);
      lines.push('');
    };
    if (wanted.includes('server') || wanted.includes('all') || wanted.includes('default')) {
      pushSection('Server', [
        ['redis_version', '7.2.0-db16'],
        ['db16_version', '2.0.0'],
        ['uptime_in_seconds', snap.uptimeSeconds],
        ['uptime_in_days', Math.floor(snap.uptimeSeconds / 86400)],
        ['tcp_port', extra.port ?? 6379],
        ['config_file', ''],
      ]);
    }
    if (wanted.includes('clients') || wanted.includes('all') || wanted.includes('default')) {
      pushSection('Clients', [
        ['connected_clients', snap.connectedClients],
        ['maxclients', extra.maxClients ?? 10000],
        ['blocked_clients', extra.blockedClients ?? 0],
      ]);
    }
    if (wanted.includes('memory') || wanted.includes('all') || wanted.includes('default')) {
      pushSection('Memory', [
        ['used_memory', snap.usedMemory],
        ['used_memory_human', snap.usedMemoryHuman],
        ['maxmemory', extra.maxMemory ?? 0],
        ['maxmemory_policy', extra.evictionPolicy ?? 'noeviction'],
        ['mem_fragmentation_ratio', '1.00'],
      ]);
    }
    if (wanted.includes('stats') || wanted.includes('all') || wanted.includes('default')) {
      pushSection('Stats', [
        ['total_connections_received', snap.totalConnections],
        ['total_commands_processed', snap.totalCommands],
        ['instantaneous_ops_per_sec', snap.opsPerSecond],
        ['total_net_input_bytes', snap.netInputBytes],
        ['total_net_output_bytes', snap.netOutputBytes],
        ['rejected_connections', this.rejectedConnections],
        ['expired_keys', snap.expiredKeys],
        ['evicted_keys', snap.evictedKeys],
        ['keyspace_hits', snap.keyspaceHits],
        ['keyspace_misses', snap.keyspaceMisses],
        ['keyspace_hit_ratio', snap.hitRatio.toFixed(4)],
        ['pubsub_channels', extra.pubsubChannels ?? 0],
        ['pubsub_patterns', extra.pubsubPatterns ?? 0],
      ]);
    }
    if (wanted.includes('keyspace') || wanted.includes('all') || wanted.includes('default')) {
      const rows = store ? store.keyspaceStats().map((row) => [
        `db${row.db}`, `keys=${row.keys},expires=${row.expires},avg_ttl=${row.avgTtlMs}`,
      ]) : [];
      pushSection('Keyspace', rows);
    }
    if (wanted.includes('commandstats') || wanted.includes('all')) {
      lines.push('# Commandstats');
      for (const stats of [...this.commands.values()].sort((a, b) => a.name.localeCompare(b.name))) {
        lines.push(stats.toInfoLine());
      }
      lines.push('');
    }
    if (wanted.includes('replication') || wanted.includes('all') || wanted.includes('default')) {
      pushSection('Replication', [
        ['role', extra.role ?? 'master'],
        ['connected_slaves', extra.connectedReplicas ?? 0],
        ['master_repl_offset', extra.replicationOffset ?? 0],
      ]);
    }
    if (wanted.includes('cluster') || wanted.includes('all')) {
      pushSection('Cluster', [
        ['cluster_enabled', extra.clusterEnabled ? 1 : 0],
        ['cluster_slots_assigned', extra.slotsAssigned ?? 0],
      ]);
    }
    return lines.join('\r\n');
  }
}
export function measureMicros(fn) {
  const start = performance.now();
  try {
    const value = fn();
    return { value, micros: (performance.now() - start) * 1000, ok: true };
  } catch (err) {
    return { error: err, micros: (performance.now() - start) * 1000, ok: false };
  }
}
