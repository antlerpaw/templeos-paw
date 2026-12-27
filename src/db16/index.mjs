import { CommandEngine, WRITE_COMMANDS, describeCommand } from './commands.mjs';
import { CacheStore, ValueType } from './store.mjs';
import { PubSubBroker } from './pubsub.mjs';
import { MetricsCollector, measureMicros } from './metrics.mjs';
import { ClientSession, ScriptEngine, TransactionManager } from './transaction.mjs';
import { AofLog, PersistenceManager, RdbSnapshot, dumpEntry, restoreDump } from './persistence.mjs';
import { ClusterManager, ReplicationManager } from './cluster.mjs';
import { RespParser, RespValue, commandFromResp, encodeResp } from './resp.mjs';
import {
  ArityError, SyntaxErrorDb, UnknownCommandError, errorReply, parseInteger,
} from './errors.mjs';
import { globMatch, parseMemorySize } from './util.mjs';

export * from './errors.mjs';
export * from './util.mjs';
export * from './resp.mjs';
export * from './eviction.mjs';
export * from './types.mjs';
export * from './stream.mjs';
export * from './store.mjs';
export * from './pubsub.mjs';
export * from './metrics.mjs';
export * from './transaction.mjs';
export * from './persistence.mjs';
export * from './cluster.mjs';
export { CommandEngine, WRITE_COMMANDS, READ_COMMANDS, describeCommand } from './commands.mjs';

const DEFAULT_CONFIG = Object.freeze({
  port: '6379',
  bind: '127.0.0.1',
  databases: '16',
  maxmemory: '0',
  'maxmemory-policy': 'noeviction',
  'maxmemory-samples': '5',
  appendonly: 'yes',
  appendfsync: 'everysec',
  save: '3600 1 300 100 60 10000',
  'notify-keyspace-events': '',
  'slowlog-log-slower-than': '10000',
  'slowlog-max-len': '128',
  'cluster-enabled': 'no',
  'repl-backlog-size': '1048576',
  'min-replicas-to-write': '0',
  'min-replicas-max-lag': '10',
  timeout: '0',
  'tcp-keepalive': '300',
  'hz': '10',
  'active-expire-effort': '1',
});
export class Db16 {
  constructor({
    clock = () => Date.now(),
    maxMemory = 0,
    evictionPolicy = 'noeviction',
    evictionSampleSize = 5,
    databases = 16,
    clusterEnabled = false,
    port = 6379,
    host = '127.0.0.1',
    aofEnabled = true,
    fsyncPolicy = 'everysec',
    keyspaceNotifications = '',
    seed = 20261227,
  } = {}) {
    this.clock = clock;
    this.store = new CacheStore({
      clock, maxMemory, evictionPolicy, evictionSampleSize, databases, seed,
    });
    this.pubsub = new PubSubBroker({ keyspaceNotifications });
    this.metrics = new MetricsCollector({ clock });
    this.persistence = new PersistenceManager(this.store, { aofEnabled, fsyncPolicy });
    this.cluster = new ClusterManager({ enabled: clusterEnabled, host, port });
    this.replication = new ReplicationManager({});
    this.scripts = new ScriptEngine();
    this.transactions = new TransactionManager(this.store);
    this.config = {
      ...DEFAULT_CONFIG,
      port: String(port),
      bind: host,
      databases: String(databases),
      maxmemory: String(maxMemory),
      'maxmemory-policy': evictionPolicy,
      'maxmemory-samples': String(evictionSampleSize),
      appendonly: aofEnabled ? 'yes' : 'no',
      appendfsync: fsyncPolicy,
      'notify-keyspace-events': keyspaceNotifications,
      'cluster-enabled': clusterEnabled ? 'yes' : 'no',
    };
    this.engine = new CommandEngine({
      store: this.store,
      pubsub: this.pubsub,
      hooks: {
        lastSaveAt: () => this.persistence.lastSaveAt,
        onCommand: (name, args, dbIndex) => this.afterCommand(name, args, dbIndex),
      },
    });
    this.defaultSession = this.createSession({ name: 'default' });
    this.sessions = new Map([[this.defaultSession.id, this.defaultSession]]);
    this.nextSessionId = 2;
    this.inScript = false;
    this.inReplicationApply = false;
    this.startedAt = clock();
  }
  createSession({ name = null } = {}) {
    const session = new ClientSession({ id: this.nextSessionId++, name });
    session.pubsubClient = this.pubsub.createClient({ name });
    this.transactions.track(session);
    this.metrics.recordConnection(true);
    if (this.sessions) this.sessions.set(session.id, session);
    return session;
  }
  closeSession(session) {
    if (!session) return;
    this.pubsub.removeClient(session.pubsubClient);
    this.transactions.untrack(session);
    this.sessions.delete(session.id);
    this.metrics.recordConnection(false);
  }
  afterCommand(name, args, dbIndex) {
    if (this.inReplicationApply) return;
    if (WRITE_COMMANDS.has(name)) {
      this.persistence.recordWrite(dbIndex, name, args);
      this.replication.recordWrite(dbIndex, name, args);
    }
  }
  execute(rawName, rawArgs = [], session = this.defaultSession) {
    const name = String(rawName).toUpperCase();
    const args = rawArgs.map((arg) => (arg === null || arg === undefined ? '' : String(arg)));
    const measured = measureMicros(() => this.dispatch(name, args, session));
    this.metrics.recordCommand(name, measured.micros, {
      ok: measured.ok, args, clientName: session?.name ?? null,
    });
    if (session) {
      session.commandsProcessed += 1;
      session.lastCommandAt = this.clock();
    }
    if (!measured.ok) throw measured.error;
    return measured.value;
  }
  executeSafe(rawName, rawArgs = [], session = this.defaultSession) {
    try {
      return this.execute(rawName, rawArgs, session);
    } catch (err) {
      return RespValue.error(errorReply(err).error);
    }
  }
  dispatch(name, args, session) {
    if (session.inMulti && !['EXEC', 'DISCARD', 'MULTI', 'WATCH', 'UNWATCH'].includes(name)) {
      try {
        this.validateCommand(name, args);
      } catch (err) {
        session.noteQueueError(err);
        throw err;
      }
      return session.queueCommand(name, args);
    }
    switch (name) {
      case 'MULTI':
        if (args.length !== 0) throw new ArityError('multi');
        return session.beginMulti();
      case 'EXEC': {
        if (args.length !== 0) throw new ArityError('exec');
        const result = this.transactions.execSession(session, (queuedName, queuedArgs, queuedSession) => (
          this.dispatch(queuedName, queuedArgs, queuedSession)
        ));
        if (result === null) this.metrics.transactionAborts += 1;
        else this.metrics.transactionCommits += 1;
        return result;
      }
      case 'DISCARD':
        if (args.length !== 0) throw new ArityError('discard');
        return session.discard();
      case 'WATCH':
        if (args.length < 1) throw new ArityError('watch');
        if (session.inMulti) throw new SyntaxErrorDb('WATCH inside MULTI is not allowed');
        return session.watch(this.store, args);
      case 'UNWATCH':
        return session.unwatch();
      case 'SELECT': {
        if (args.length !== 1) throw new ArityError('select');
        const index = parseInteger(args[0], { min: 0 });
        if (index >= this.store.databases.length) throw new SyntaxErrorDb('DB index is out of range');
        if (this.cluster.enabled && index !== 0) {
          throw new SyntaxErrorDb('SELECT is not allowed in cluster mode');
        }
        session.db = index;
        return RespValue.simple('OK');
      }
      case 'HELLO':
        return this.hello(args, session);
      case 'AUTH':
        return this.auth(args, session);
      case 'CLIENT':
        return this.clientCommand(args, session);
      case 'RESET':
        session.pubsubClient.channels.clear();
        return session.reset();
      case 'QUIT':
        return RespValue.simple('OK');
      case 'COMMAND':
        return this.commandIntrospection(args);
      case 'INFO':
        return this.info(args);
      case 'CONFIG':
        return this.configCommand(args);
      case 'SUBSCRIBE':
      case 'UNSUBSCRIBE':
      case 'PSUBSCRIBE':
      case 'PUNSUBSCRIBE':
      case 'SSUBSCRIBE':
      case 'SUNSUBSCRIBE':
      case 'PUBLISH':
      case 'SPUBLISH':
      case 'PUBSUB':
        return this.pubsubCommand(name, args, session);
      case 'EVAL':
      case 'EVALSHA':
      case 'EVAL_RO':
      case 'EVALSHA_RO':
        return this.evalCommand(name, args, session);
      case 'SCRIPT':
        return this.scriptCommand(args);
      case 'FUNCTION':
        return this.functionCommand(args);
      case 'BGSAVE':
      case 'SAVE':
      case 'BGSAVEAOF':
      case 'BGREWRITEAOF':
      case 'LASTSAVE':
        return this.persistenceCommand(name, args);
      case 'DUMP':
        return this.dumpCommand(args, session);
      case 'RESTORE':
        return this.restoreCommand(args, session);
      case 'CLUSTER':
        return this.clusterCommand(args, session);
      case 'ASKING':
        session.asking = true;
        return RespValue.simple('OK');
      case 'READONLY':
        session.readonly = true;
        return RespValue.simple('OK');
      case 'READWRITE':
        session.readonly = false;
        return RespValue.simple('OK');
      case 'ROLE':
        return this.roleCommand();
      case 'REPLICAOF':
      case 'SLAVEOF':
        return this.replicaOfCommand(args);
      case 'PSYNC':
        return this.psyncCommand(args);
      case 'WAIT':
        return this.waitCommand(args);
      case 'SLOWLOG':
        return this.slowlogCommand(args);
      case 'LATENCY':
        return this.latencyCommand(args);
      case 'MEMORY':
        if (args[0] && args[0].toUpperCase() === 'STATS') {
          return this.engine.execute(session.db, name, args, session);
        }
        return this.engine.execute(session.db, name, args, session);
      case 'DEBUG':
        return this.debugCommand(args, session);
      case 'SHUTDOWN':
        return RespValue.simple('OK');
      default:
        break;
    }
    if (!this.engine.has(name)) throw new UnknownCommandError(name, args);
    this.checkClusterKeys(name, args, session);
    this.checkReplicaWrite(name);
    const hitsBefore = this.store.stats.keyspaceHits;
    const missesBefore = this.store.stats.keyspaceMisses;
    const result = this.engine.execute(session.db, name, args, session);
    if (this.store.stats.keyspaceHits > hitsBefore) this.metrics.recordKeyspace(true);
    if (this.store.stats.keyspaceMisses > missesBefore) this.metrics.recordKeyspace(false);
    if (session.asking) session.asking = false;
    return result;
  }
  validateCommand(name, args) {
    const special = new Set([
      'SELECT', 'HELLO', 'AUTH', 'CLIENT', 'RESET', 'QUIT', 'COMMAND', 'INFO', 'CONFIG',
      'SUBSCRIBE', 'UNSUBSCRIBE', 'PSUBSCRIBE', 'PUNSUBSCRIBE', 'SSUBSCRIBE', 'SUNSUBSCRIBE',
      'PUBLISH', 'SPUBLISH', 'PUBSUB', 'EVAL', 'EVALSHA', 'SCRIPT', 'FUNCTION', 'BGSAVE',
      'SAVE', 'BGREWRITEAOF', 'DUMP', 'RESTORE', 'CLUSTER', 'ASKING', 'READONLY',
      'READWRITE', 'ROLE', 'REPLICAOF', 'SLAVEOF', 'PSYNC', 'WAIT', 'SLOWLOG', 'LATENCY',
      'DEBUG', 'SHUTDOWN', 'MULTI', 'EXEC', 'DISCARD', 'WATCH', 'UNWATCH',
    ]);
    if (!this.engine.has(name) && !special.has(name)) {
      throw new UnknownCommandError(name, args);
    }
    if (name === 'SET' && args.length < 2) throw new ArityError('set');
    if (name === 'GET' && args.length !== 1) throw new ArityError('get');
  }
  checkClusterKeys(name, args, session) {
    if (!this.cluster.enabled) return;
    const keys = extractKeys(name, args);
    if (keys.length > 0) this.cluster.checkKeys(keys, { asking: Boolean(session.asking) });
  }
  checkReplicaWrite(name) {
    if (this.replication.role !== 'master' && WRITE_COMMANDS.has(name) && !this.inReplicationApply) {
      throw new SyntaxErrorDb("READONLY You can't write against a read only replica.");
    }
    if (this.replication.role === 'master' && WRITE_COMMANDS.has(name)
      && !this.replication.canAcceptWrites() && !this.inReplicationApply) {
      throw new SyntaxErrorDb('NOREPLICAS Not enough good replicas to write.');
    }
  }
  hello(args, session) {
    let protocol = 2;
    let i = 0;
    if (args.length > 0 && /^[0-9]+$/.test(args[0])) {
      protocol = parseInteger(args[0]);
      if (protocol !== 2 && protocol !== 3) throw new SyntaxErrorDb('HELLO version must be 2 or 3');
      i = 1;
    }
    while (i < args.length) {
      const opt = args[i].toUpperCase();
      if (opt === 'AUTH') i += args[i + 1] && args.length > i + 2 && !['SETNAME'].includes(args[i + 2]?.toUpperCase()) ? 3 : 2;
      else if (opt === 'SETNAME') { session.name = args[i + 1]; i += 2; }
      else throw new SyntaxErrorDb(`unknown HELLO option ${args[i]}`);
    }
    session.protocol = protocol;
    return new Map([
      ['server', 'redis'],
      ['version', '7.2.0-db16'],
      ['proto', protocol],
      ['id', session.id],
      ['mode', this.cluster.enabled ? 'cluster' : 'standalone'],
      ['role', this.replication.role === 'master' ? 'master' : 'slave'],
      ['modules', []],
    ]);
  }
  auth(args, session) {
    if (args.length < 1 || args.length > 2) throw new ArityError('auth');
    session.authenticated = true;
    if (args.length === 2) session.name = args[0];
    return RespValue.simple('OK');
  }
  clientCommand(args, session) {
    if (args.length < 1) throw new ArityError('client');
    const sub = args[0].toUpperCase();
    if (sub === 'SETNAME') {
      if (args.length !== 2) throw new ArityError('client setname');
      session.name = args[1];
      return RespValue.simple('OK');
    }
    if (sub === 'GETNAME') return session.name ?? null;
    if (sub === 'ID') return session.id;
    if (sub === 'INFO') return this.clientInfoLine(session);
    if (sub === 'LIST') {
      return [...this.sessions.values()].map((item) => this.clientInfoLine(item)).join('\n');
    }
    if (sub === 'SETINFO') return RespValue.simple('OK');
    if (sub === 'TRACKING') return RespValue.simple('OK');
    if (sub === 'KILL') return 0;
    if (sub === 'PAUSE' || sub === 'UNPAUSE') return RespValue.simple('OK');
    if (sub === 'REPLY') return RespValue.simple('OK');
    if (sub === 'HELP') return ['CLIENT SETNAME name', 'CLIENT GETNAME', 'CLIENT ID', 'CLIENT INFO', 'CLIENT LIST'];
    throw new SyntaxErrorDb(`unknown CLIENT subcommand ${args[0]}`);
  }
  clientInfoLine(session) {
    const age = Math.max(0, Math.floor((this.clock() - session.createdAt) / 1000));
    const idle = Math.max(0, Math.floor((this.clock() - session.lastCommandAt) / 1000));
    return `id=${session.id} addr=127.0.0.1:0 laddr=127.0.0.1:${this.config.port} fd=0 `
      + `name=${session.name || ''} age=${age} idle=${idle} flags=N db=${session.db} `
      + `sub=${session.pubsubClient.channels.size} psub=${session.pubsubClient.patterns.size} `
      + `multi=${session.inMulti ? session.queue.length : -1} resp=${session.protocol} `
      + `cmd=${session.commandsProcessed}`;
  }
  commandIntrospection(args) {
    const names = [...this.engine.commandNames(), 'multi', 'exec', 'discard', 'watch', 'unwatch',
      'subscribe', 'publish', 'eval', 'info', 'config', 'cluster'].sort();
    if (args.length === 0) return names.map((name) => describeCommand(name).name);
    const sub = args[0].toUpperCase();
    if (sub === 'COUNT') return names.length;
    if (sub === 'DOCS') {
      const wanted = args.slice(1).map((name) => name.toLowerCase());
      const selected = wanted.length > 0 ? wanted : names;
      const out = new Map();
      for (const name of selected) {
        out.set(name, new Map([
          ['summary', `db16 implementation of ${name.toUpperCase()}`],
          ['since', '2.0.0'],
          ['group', WRITE_COMMANDS.has(name.toUpperCase()) ? 'generic' : 'generic'],
        ]));
      }
      return out;
    }
    if (sub === 'INFO') {
      return args.slice(1).map((name) => {
        const info = describeCommand(name);
        return [info.name, info.arity, info.flags, info.firstKey, info.lastKey, info.step];
      });
    }
    if (sub === 'GETKEYS' || sub === 'GETKEYSANDFLAGS') {
      if (args.length < 2) throw new ArityError('command getkeys');
      const keys = extractKeys(args[1].toUpperCase(), args.slice(2));
      if (sub === 'GETKEYS') return keys;
      return keys.map((key) => [key, WRITE_COMMANDS.has(args[1].toUpperCase()) ? ['RW', 'access'] : ['RO', 'access']]);
    }
    if (sub === 'HELP') return ['COMMAND COUNT', 'COMMAND DOCS [command]', 'COMMAND INFO command'];
    throw new SyntaxErrorDb(`unknown COMMAND subcommand ${args[0]}`);
  }
  info(args) {
    const sections = args.length > 0 ? args : null;
    return this.metrics.renderInfo(this.store, sections, {
      port: Number(this.config.port),
      maxMemory: this.store.eviction.maxMemory,
      evictionPolicy: this.store.eviction.policy,
      pubsubChannels: this.pubsub.channels().length,
      pubsubPatterns: this.pubsub.numPat(),
      role: this.replication.role === 'master' ? 'master' : 'slave',
      connectedReplicas: this.replication.replicas.size,
      replicationOffset: this.replication.offset,
      clusterEnabled: this.cluster.enabled,
      slotsAssigned: this.cluster.slotsAssigned(),
    }) + `\r\n# Persistence\r\n`
      + `rdb_last_save_time:${Math.floor(this.persistence.lastSaveAt / 1000)}\r\n`
      + `rdb_changes_since_last_save:${this.persistence.dirtySinceSave()}\r\n`
      + `aof_enabled:${this.persistence.aof.enabled ? 1 : 0}\r\n`
      + `aof_current_size:${this.persistence.aof.stats().currentSizeBytes}\r\n`
      + `# Replication\r\n${this.replication.info()}\r\n`;
  }
  configCommand(args) {
    if (args.length < 1) throw new ArityError('config');
    const sub = args[0].toUpperCase();
    if (sub === 'GET') {
      if (args.length < 2) throw new ArityError('config get');
      const out = new Map();
      for (const pattern of args.slice(1)) {
        for (const [key, value] of Object.entries(this.config)) {
          if (globMatchConfig(pattern, key)) out.set(key, value);
        }
      }
      return out;
    }
    if (sub === 'SET') {
      if (args.length < 3 || args.length % 2 === 0) throw new ArityError('config set');
      for (let i = 1; i < args.length; i += 2) {
        this.setConfig(args[i].toLowerCase(), args[i + 1]);
      }
      return RespValue.simple('OK');
    }
    if (sub === 'RESETSTAT') {
      this.metrics.resetStats();
      return RespValue.simple('OK');
    }
    if (sub === 'REWRITE') return RespValue.simple('OK');
    if (sub === 'HELP') return ['CONFIG GET pattern', 'CONFIG SET parameter value', 'CONFIG RESETSTAT'];
    throw new SyntaxErrorDb(`unknown CONFIG subcommand ${args[0]}`);
  }
  setConfig(key, value) {
    const text = String(value);
    switch (key) {
      case 'maxmemory': {
        const bytes = parseMemorySize(text);
        this.store.eviction.configure({ maxMemory: bytes });
        this.config[key] = String(bytes);
        this.store.maybeEvict(0);
        return;
      }
      case 'maxmemory-policy':
        this.store.eviction.configure({ policy: text });
        this.config[key] = text.toLowerCase();
        return;
      case 'maxmemory-samples':
        this.store.eviction.configure({ sampleSize: parseInteger(text, { min: 1 }) });
        this.config[key] = text;
        return;
      case 'notify-keyspace-events':
        this.pubsub.setKeyspaceNotifications(text);
        this.config[key] = text;
        return;
      case 'appendonly':
        this.persistence.aof.enabled = text === 'yes';
        this.config[key] = text;
        return;
      case 'appendfsync':
        if (!['always', 'everysec', 'no'].includes(text)) throw new SyntaxErrorDb('invalid appendfsync');
        this.persistence.aof.fsyncPolicy = text;
        this.config[key] = text;
        return;
      case 'slowlog-log-slower-than':
        this.metrics.slowLog.thresholdMicros = parseInteger(text);
        this.config[key] = text;
        return;
      case 'slowlog-max-len':
        this.metrics.slowLog.maxEntries = parseInteger(text, { min: 0 });
        this.config[key] = text;
        return;
      case 'min-replicas-to-write':
        this.replication.minReplicasToWrite = parseInteger(text, { min: 0 });
        this.config[key] = text;
        return;
      case 'min-replicas-max-lag':
        this.replication.minReplicasMaxLag = parseInteger(text, { min: 0 });
        this.config[key] = text;
        return;
      case 'save': {
        const parts = text.trim() === '' ? [] : text.trim().split(/\s+/).map(Number);
        const points = [];
        for (let i = 0; i + 1 < parts.length; i += 2) points.push([parts[i], parts[i + 1]]);
        this.persistence.savePoints = points;
        this.config[key] = text;
        return;
      }
      default:
        if (!(key in this.config)) throw new SyntaxErrorDb(`unknown CONFIG parameter ${key}`);
        this.config[key] = text;
    }
  }
  pubsubCommand(name, args, session) {
    const client = session.pubsubClient;
    switch (name) {
      case 'SUBSCRIBE':
        if (args.length < 1) throw new ArityError('subscribe');
        session.subscribed = true;
        return this.pubsub.subscribe(client, args);
      case 'UNSUBSCRIBE': {
        const replies = this.pubsub.unsubscribe(client, args.length > 0 ? args : null);
        if (client.subscriptionCount === 0) session.subscribed = false;
        return replies;
      }
      case 'PSUBSCRIBE':
        if (args.length < 1) throw new ArityError('psubscribe');
        session.subscribed = true;
        return this.pubsub.psubscribe(client, args);
      case 'PUNSUBSCRIBE': {
        const replies = this.pubsub.punsubscribe(client, args.length > 0 ? args : null);
        if (client.subscriptionCount === 0) session.subscribed = false;
        return replies;
      }
      case 'SSUBSCRIBE':
        if (args.length < 1) throw new ArityError('ssubscribe');
        return this.pubsub.ssubscribe(client, args);
      case 'SUNSUBSCRIBE':
        return this.pubsub.sunsubscribe(client, args.length > 0 ? args : null);
      case 'PUBLISH': {
        if (args.length !== 2) throw new ArityError('publish');
        const receivers = this.pubsub.publish(args[0], args[1]);
        this.metrics.pubsubMessages += 1;
        return receivers;
      }
      case 'SPUBLISH': {
        if (args.length !== 2) throw new ArityError('spublish');
        return this.pubsub.spublish(args[0], args[1]);
      }
      case 'PUBSUB': {
        if (args.length < 1) throw new ArityError('pubsub');
        const sub = args[0].toUpperCase();
        if (sub === 'CHANNELS') return this.pubsub.channels(args[1] ?? null);
        if (sub === 'SHARDCHANNELS') return this.pubsub.shardChannels(args[1] ?? null);
        if (sub === 'NUMSUB') return this.pubsub.numSub(args.slice(1));
        if (sub === 'NUMSHARDSUB') return this.pubsub.numShardSub(args.slice(1));
        if (sub === 'NUMPAT') return this.pubsub.numPat();
        if (sub === 'HELP') return ['PUBSUB CHANNELS [pattern]', 'PUBSUB NUMSUB [channel]', 'PUBSUB NUMPAT'];
        throw new SyntaxErrorDb(`unknown PUBSUB subcommand ${args[0]}`);
      }
      default:
        throw new UnknownCommandError(name, args);
    }
  }
  evalCommand(name, args, session) {
    if (args.length < 2) throw new ArityError(name.toLowerCase());
    const numKeys = parseInteger(args[1], { min: 0 });
    if (args.length < 2 + numKeys) throw new SyntaxErrorDb('Number of keys can not be greater than number of args');
    const keys = args.slice(2, 2 + numKeys);
    const argv = args.slice(2 + numKeys);
    this.metrics.scriptRuns += 1;
    const callCommand = (commandName, commandArgs) => {
      const upper = String(commandName).toUpperCase();
      if (['EVAL', 'EVALSHA', 'MULTI', 'EXEC', 'SUBSCRIBE', 'PSUBSCRIBE'].includes(upper)) {
        throw new SyntaxErrorDb(`command ${upper} is not allowed from scripts`);
      }
      return this.dispatch(upper, commandArgs.map(String), session);
    };
    if (name === 'EVAL' || name === 'EVAL_RO') {
      return this.scripts.run(args[0], { keys, argv, callCommand });
    }
    return this.scripts.runBySha(args[0], { keys, argv, callCommand });
  }
  scriptCommand(args) {
    if (args.length < 1) throw new ArityError('script');
    const sub = args[0].toUpperCase();
    if (sub === 'LOAD') {
      if (args.length !== 2) throw new ArityError('script load');
      return this.scripts.load(args[1]);
    }
    if (sub === 'EXISTS') {
      return args.slice(1).map((sha) => (this.scripts.exists(sha) ? 1 : 0));
    }
    if (sub === 'FLUSH') {
      this.scripts.flush();
      return RespValue.simple('OK');
    }
    if (sub === 'KILL') return RespValue.simple('OK');
    if (sub === 'DEBUG') return RespValue.simple('OK');
    if (sub === 'HELP') return ['SCRIPT LOAD script', 'SCRIPT EXISTS sha', 'SCRIPT FLUSH'];
    throw new SyntaxErrorDb(`unknown SCRIPT subcommand ${args[0]}`);
  }
  functionCommand(args) {
    if (args.length < 1) throw new ArityError('function');
    const sub = args[0].toUpperCase();
    if (sub === 'LIST') return [];
    if (sub === 'STATS') return new Map([['running_script', null], ['engines', new Map()]]);
    if (sub === 'FLUSH') return RespValue.simple('OK');
    if (sub === 'HELP') return ['FUNCTION LIST', 'FUNCTION STATS'];
    throw new SyntaxErrorDb(`unknown FUNCTION subcommand ${args[0]}`);
  }
  persistenceCommand(name, args) {
    if (name === 'SAVE') {
      this.persistence.save();
      return RespValue.simple('OK');
    }
    if (name === 'BGSAVE') {
      const schedule = args.some((arg) => arg.toUpperCase() === 'SCHEDULE');
      void schedule;
      this.persistence.bgsave();
      return RespValue.simple('Background saving started');
    }
    if (name === 'BGREWRITEAOF' || name === 'BGSAVEAOF') {
      this.persistence.rewriteAof();
      return RespValue.simple('Background append only file rewriting started');
    }
    if (name === 'LASTSAVE') {
      return Math.floor(this.persistence.lastSaveAt / 1000);
    }
    throw new UnknownCommandError(name, args);
  }
  dumpCommand(args, session) {
    if (args.length !== 1) throw new ArityError('dump');
    const entry = this.store.peek(session.db, args[0]);
    if (!entry) return null;
    return dumpEntry(entry);
  }
  restoreCommand(args, session) {
    if (args.length < 3) throw new ArityError('restore');
    const ttlMs = parseInteger(args[1], { min: 0 });
    const replace = args.slice(3).some((arg) => arg.toUpperCase() === 'REPLACE');
    const absttl = args.slice(3).some((arg) => arg.toUpperCase() === 'ABSTTL');
    if (!replace && this.store.peek(session.db, args[0])) {
      throw new SyntaxErrorDb('Target key name already exists.');
    }
    const restored = restoreDump(args[2]);
    let expireAt = null;
    if (ttlMs > 0) expireAt = absttl ? ttlMs : this.clock() + ttlMs;
    else if (restored.expireAt !== null && args.length <= 3) expireAt = restored.expireAt;
    this.store.replaceEntry(session.db, args[0], restored.type, restored.value, expireAt);
    return RespValue.simple('OK');
  }
  clusterCommand(args, session) {
    if (args.length < 1) throw new ArityError('cluster');
    const sub = args[0].toUpperCase();
    const cluster = this.cluster;
    switch (sub) {
      case 'INFO': return cluster.info();
      case 'NODES': return cluster.nodesReply();
      case 'SLOTS': return cluster.slotsReply();
      case 'SHARDS': return cluster.shardsReply();
      case 'MYID': return cluster.selfId;
      case 'KEYSLOT':
        if (args.length !== 2) throw new ArityError('cluster keyslot');
        return cluster.slotForKey(args[1]);
      case 'COUNTKEYSINSLOT':
        return cluster.countKeysInSlot(this.store, parseInteger(args[1], { min: 0, max: 16383 }), session.db);
      case 'GETKEYSINSLOT':
        return cluster.keysInSlot(
          this.store, parseInteger(args[1], { min: 0, max: 16383 }),
          parseInteger(args[2], { min: 0 }), session.db,
        );
      case 'ADDSLOTS': {
        let added = 0;
        for (const slotText of args.slice(1)) {
          added += cluster.addSlots(cluster.selfId, parseInteger(slotText), parseInteger(slotText));
        }
        return RespValue.simple('OK');
      }
      case 'ADDSLOTSRANGE': {
        for (let i = 1; i + 1 < args.length; i += 2) {
          cluster.addSlots(cluster.selfId, parseInteger(args[i]), parseInteger(args[i + 1]));
        }
        return RespValue.simple('OK');
      }
      case 'DELSLOTS': {
        for (const slotText of args.slice(1)) {
          const slot = parseInteger(slotText);
          cluster.deleteSlots(slot, slot);
        }
        return RespValue.simple('OK');
      }
      case 'DELSLOTSRANGE': {
        for (let i = 1; i + 1 < args.length; i += 2) {
          cluster.deleteSlots(parseInteger(args[i]), parseInteger(args[i + 1]));
        }
        return RespValue.simple('OK');
      }
      case 'SETSLOT': {
        const slot = parseInteger(args[1], { min: 0, max: 16383 });
        const action = args[2].toUpperCase();
        if (action === 'MIGRATING') cluster.setSlotMigrating(slot, args[3]);
        else if (action === 'IMPORTING') cluster.setSlotImporting(slot, args[3]);
        else if (action === 'NODE') cluster.setSlotNode(slot, args[3]);
        else if (action === 'STABLE') cluster.setSlotStable(slot);
        else throw new SyntaxErrorDb(`unknown SETSLOT action ${args[2]}`);
        return RespValue.simple('OK');
      }
      case 'FAILOVER':
        cluster.failover();
        this.replication.becomeMaster();
        return RespValue.simple('OK');
      case 'REPLICATE':
        cluster.replicate(args[1]);
        return RespValue.simple('OK');
      case 'RESET': {
        const hard = args[1] && args[1].toUpperCase() === 'HARD';
        if (hard) this.store.flushAll();
        cluster.migrating.clear();
        cluster.importing.clear();
        return RespValue.simple('OK');
      }
      case 'MEET':
      case 'FORGET':
      case 'SAVECONFIG':
      case 'BUMPEPOCH':
        return RespValue.simple('OK');
      case 'HELP':
        return ['CLUSTER INFO', 'CLUSTER NODES', 'CLUSTER SLOTS', 'CLUSTER KEYSLOT key'];
      default:
        throw new SyntaxErrorDb(`unknown CLUSTER subcommand ${args[0]}`);
    }
  }
  roleCommand() {
    if (this.replication.role === 'master') {
      const replicas = [...this.replication.replicas.values()]
        .map((replica) => [replica.host, String(replica.port), String(replica.offset)]);
      return ['master', this.replication.offset, replicas];
    }
    return ['slave', this.replication.masterHost || '', this.replication.masterPort || 0,
      this.replication.masterLinkStatus, this.replication.offset];
  }
  replicaOfCommand(args) {
    if (args.length !== 2) throw new ArityError('replicaof');
    if (args[0].toUpperCase() === 'NO' && args[1].toUpperCase() === 'ONE') {
      this.replication.becomeMaster();
      return RespValue.simple('OK');
    }
    this.replication.becomeReplica(args[0], parseInteger(args[1], { min: 1 }));
    return RespValue.simple('OK');
  }
  psyncCommand(args) {
    if (args.length !== 2) throw new ArityError('psync');
    const result = this.replication.psync(args[0], parseInteger(args[1]));
    if (result.kind === 'CONTINUE') {
      return RespValue.simple(`CONTINUE ${result.replicationId}`);
    }
    return RespValue.simple(`FULLRESYNC ${result.replicationId} ${result.offset}`);
  }
  waitCommand(args) {
    if (args.length !== 2) throw new ArityError('wait');
    const count = parseInteger(args[0], { min: 0 });
    const timeout = parseInteger(args[1], { min: 0 });
    return this.replication.waitForReplicas(count, timeout);
  }
  slowlogCommand(args) {
    if (args.length < 1) throw new ArityError('slowlog');
    const sub = args[0].toUpperCase();
    if (sub === 'GET') {
      const count = args.length > 1 ? parseInteger(args[1]) : -1;
      return this.metrics.slowLog.get(count);
    }
    if (sub === 'LEN') return this.metrics.slowLog.length();
    if (sub === 'RESET') {
      this.metrics.slowLog.reset();
      return RespValue.simple('OK');
    }
    if (sub === 'HELP') return ['SLOWLOG GET [count]', 'SLOWLOG LEN', 'SLOWLOG RESET'];
    throw new SyntaxErrorDb(`unknown SLOWLOG subcommand ${args[0]}`);
  }
  latencyCommand(args) {
    if (args.length < 1) throw new ArityError('latency');
    const sub = args[0].toUpperCase();
    if (sub === 'LATEST') {
      return [['command', Math.floor(this.clock() / 1000), Math.round(this.metrics.latencyPercentile(99) / 1000), Math.round(this.metrics.latencyPercentile(100) / 1000)]];
    }
    if (sub === 'HISTORY') return [];
    if (sub === 'RESET') return 0;
    if (sub === 'DOCTOR') return RespValue.simple('Dave, I have no latency problems.');
    if (sub === 'HELP') return ['LATENCY LATEST', 'LATENCY DOCTOR'];
    throw new SyntaxErrorDb(`unknown LATENCY subcommand ${args[0]}`);
  }
  debugCommand(args, session) {
    if (args.length < 1) throw new ArityError('debug');
    const sub = args[0].toUpperCase();
    if (sub === 'OBJECT') {
      const info = this.store.objectInfo(session.db, args[1]);
      if (!info) throw new SyntaxErrorDb('no such key');
      return RespValue.simple(
        `Value at:0x0 refcount:${info.refcount} encoding:${info.encoding} serializedlength:${info.memoryBytes} lru:${info.idleTimeSeconds} lru_seconds_idle:${info.idleTimeSeconds}`,
      );
    }
    if (sub === 'POPULATE') {
      const count = parseInteger(args[1], { min: 0 });
      const prefix = args[2] || 'key';
      for (let i = 0; i < count; i += 1) {
        this.store.replaceEntry(session.db, `${prefix}:${i}`, ValueType.String, `value:${i}`);
      }
      return RespValue.simple('OK');
    }
    if (sub === 'RELOAD') {
      const snapshot = this.persistence.save();
      this.persistence.loadSnapshot(snapshot);
      return RespValue.simple('OK');
    }
    if (sub === 'SEGFAULT') throw new SyntaxErrorDb('DEBUG SEGFAULT is disabled in db16');
    return RespValue.simple('OK');
  }
  executeResp(input, session = this.defaultSession) {
    const parser = session.respParser || (session.respParser = new RespParser());
    const values = parser.feed(input);
    let output = '';
    for (const value of values) {
      const command = commandFromResp(value);
      const [name, ...args] = command;
      try {
        const result = this.execute(name, args, session);
        output += encodeResp(result, session.protocol);
      } catch (err) {
        output += encodeResp(RespValue.error(errorReply(err).error), session.protocol);
      }
      const pushed = session.pubsubClient.drain();
      for (const message of pushed) {
        output += encodeResp(RespValue.push(message.map((part) => (
          typeof part === 'number' ? RespValue.integer(part) : RespValue.bulk(part)
        ))), session.protocol);
      }
    }
    this.metrics.recordBytes(
      new TextEncoder().encode(String(input)).length,
      new TextEncoder().encode(output).length,
    );
    return output;
  }
  tick({ expireChecks = 20 } = {}) {
    const expired = this.store.activeExpireCycle({ maxChecks: expireChecks });
    const evicted = this.store.maybeEvict(0);
    this.persistence.aof.maybeFsync(this.clock());
    let saved = false;
    if (this.persistence.shouldSave(this.clock())) {
      this.persistence.bgsave();
      saved = true;
    }
    return { ...expired, evicted, saved };
  }
  snapshot() {
    return this.persistence.save();
  }
  snapshotEncoded() {
    return this.persistence.save().encode();
  }
  restoreSnapshot(encoded, { base64 = false } = {}) {
    return this.persistence.loadEncoded(encoded, { base64 });
  }
  aofText() {
    return this.persistence.aof.readAll();
  }
  replayAof(text = null) {
    const source = text === null ? this.persistence.aof : null;
    const executor = (dbIndex, name, args) => {
      const session = this.createSession({ name: 'aof-replay' });
      session.db = dbIndex;
      try {
        this.inReplicationApply = true;
        return this.dispatch(String(name).toUpperCase(), args.map(String), session);
      } finally {
        this.inReplicationApply = false;
        this.closeSession(session);
      }
    };
    if (source) return source.replay(executor);
    const log = new AofLog();
    log.appendRaw(text);
    return log.replay(executor);
  }
  stats() {
    return {
      ...this.metrics.snapshot(this.store),
      persistence: this.persistence.stats(),
      pubsub: this.pubsub.stats(),
      cluster: {
        enabled: this.cluster.enabled,
        state: this.cluster.refreshState(),
        slotsAssigned: this.cluster.slotsAssigned(),
        nodes: this.cluster.nodes.size,
      },
      replication: this.replication.stats(),
      transactions: this.transactions.stats(),
      eviction: this.store.eviction.describe(),
      keyspace: this.store.keyspaceStats(),
      typeCounts: this.store.typeCounts(0),
    };
  }
}
function globMatchConfig(pattern, key) {
  return globMatch(pattern, key);
}
export function extractKeys(name, args) {
  const upper = String(name).toUpperCase();
  if (args.length === 0) return [];
  const noKey = new Set(['PING', 'ECHO', 'TIME', 'INFO', 'CONFIG', 'COMMAND', 'DBSIZE',
    'FLUSHDB', 'FLUSHALL', 'RANDOMKEY', 'LASTSAVE', 'PUBLISH', 'SUBSCRIBE']);
  if (noKey.has(upper)) return [];
  const multiKeyFirst = new Set(['DEL', 'UNLINK', 'EXISTS', 'TOUCH', 'MGET', 'WATCH']);
  if (multiKeyFirst.has(upper)) return [...args];
  if (upper === 'MSET' || upper === 'MSETNX') {
    const keys = [];
    for (let i = 0; i < args.length; i += 2) keys.push(args[i]);
    return keys;
  }
  if (['RENAME', 'RENAMENX', 'COPY', 'LMOVE', 'BLMOVE', 'RPOPLPUSH'].includes(upper)) {
    return args.slice(0, 2);
  }
  if (['SUNION', 'SINTER', 'SDIFF', 'ZUNION', 'ZINTER', 'ZDIFF'].includes(upper)) {
    if (upper.startsWith('Z')) {
      const numKeys = Number(args[0]) || 0;
      return args.slice(1, 1 + numKeys);
    }
    return [...args];
  }
  if (['SUNIONSTORE', 'SINTERSTORE', 'SDIFFSTORE'].includes(upper)) return [...args];
  if (['ZUNIONSTORE', 'ZINTERSTORE', 'ZDIFFSTORE'].includes(upper)) {
    const numKeys = Number(args[1]) || 0;
    return [args[0], ...args.slice(2, 2 + numKeys)];
  }
  if (upper === 'EVAL' || upper === 'EVALSHA') {
    const numKeys = Number(args[1]) || 0;
    return args.slice(2, 2 + numKeys);
  }
  if (upper === 'XREAD' || upper === 'XREADGROUP') {
    const streamsIndex = args.findIndex((arg) => String(arg).toUpperCase() === 'STREAMS');
    if (streamsIndex === -1) return [];
    const rest = args.slice(streamsIndex + 1);
    return rest.slice(0, rest.length / 2);
  }
  return [args[0]];
}
export function createDb16(options = {}) {
  return new Db16(options);
}
export { RdbSnapshot };
