import {
  ArityError, NoSuchKeyError, NotFloatError, OutOfRangeError, SyntaxErrorDb,
  UnknownCommandError, WrongTypeError, assertArity, clampRange, formatFloat,
  inScoreRange, normalizeIndex, parseFloatStrict, parseInteger,
  parseScoreBound, toKey, toValue,
} from './errors.mjs';
import { RespValue } from './resp.mjs';
import { ValueType, cloneValue, encodingFor, valueSize } from './store.mjs';
import { GeoIndex, HyperLogLog, SortedSet } from './types.mjs';
import { entryToReply, formatStreamId, parseStreamId } from './stream.mjs';
import { Deque } from './types.mjs';
import { SeededRandom, globMatch, parseLexBound } from './util.mjs';

export const WRITE_COMMANDS = new Set([
  'SET', 'GETDEL', 'GETEX', 'MSET', 'SETNX', 'SETEX', 'PSETEX', 'APPEND', 'SETRANGE',
  'INCR', 'INCRBY', 'DECR', 'DECRBY', 'INCRBYFLOAT', 'DEL', 'UNLINK', 'EXPIRE', 'PEXPIRE',
  'EXPIREAT', 'PEXPIREAT', 'PERSIST', 'RENAME', 'RENAMENX', 'COPY', 'MOVE', 'FLUSHDB',
  'FLUSHALL', 'HSET', 'HMSET', 'HDEL', 'HINCRBY', 'HINCRBYFLOAT', 'HSETNX',
  'LPUSH', 'RPUSH', 'LPUSHX', 'RPUSHX', 'LPOP', 'RPOP', 'LSET', 'LREM', 'LTRIM',
  'LINSERT', 'LMOVE', 'BLPOP', 'BRPOP', 'BLMOVE', 'SADD', 'SREM', 'SPOP',
  'SUNIONSTORE', 'SINTERSTORE', 'SDIFFSTORE', 'ZADD', 'ZREM', 'ZINCRBY', 'ZPOPMIN',
  'ZPOPMAX', 'ZUNIONSTORE', 'ZINTERSTORE', 'ZDIFFSTORE', 'ZREMRANGEBYSCORE',
  'ZREMRANGEBYRANK', 'ZREMRANGEBYLEX', 'XADD', 'XDEL', 'XTRIM', 'XGROUP', 'XACK',
  'XCLAIM', 'XAUTOCLAIM', 'PFADD', 'PFMERGE', 'GEOADD', 'RESTORE', 'SORT',
]);
export const READ_COMMANDS = new Set([
  'GET', 'MGET', 'STRLEN', 'GETRANGE', 'EXISTS', 'TYPE', 'KEYS', 'SCAN', 'TTL', 'PTTL',
  'EXPIRETIME', 'PEXPIRETIME', 'RANDOMKEY', 'DBSIZE', 'OBJECT', 'MEMORY', 'TOUCH',
  'HGET', 'HMGET', 'HEXISTS', 'HLEN', 'HKEYS', 'HVALS', 'HGETALL', 'HSCAN', 'HRANDFIELD',
  'HSTRLEN', 'LLEN', 'LRANGE', 'LINDEX', 'LPOS', 'SMEMBERS', 'SISMEMBER', 'SMISMEMBER',
  'SCARD', 'SRANDMEMBER', 'SUNION', 'SINTER', 'SDIFF', 'SSCAN', 'SINTERCARD',
  'ZSCORE', 'ZMSCORE', 'ZCARD', 'ZRANK', 'ZREVRANK', 'ZRANGE', 'ZREVRANGE',
  'ZRANGEBYSCORE', 'ZREVRANGEBYSCORE', 'ZRANGEBYLEX', 'ZREVRANGEBYLEX', 'ZCOUNT',
  'ZLEXCOUNT', 'ZSCAN', 'ZRANDMEMBER', 'XLEN', 'XRANGE', 'XREVRANGE', 'XREAD',
  'XREADGROUP', 'XPENDING', 'XINFO', 'PFCOUNT', 'GEOPOS', 'GEODIST', 'GEOHASH',
  'GEORADIUS', 'GEORADIUSBYMEMBER', 'GEOSEARCH', 'PING', 'ECHO', 'TIME', 'LASTSAVE',
]);
const ok = () => RespValue.simple('OK');
function upperArgs(args) {
  return args.map((arg) => String(arg).toUpperCase());
}
function parseOptions(args, start, spec) {
  const options = {};
  let i = start;
  while (i < args.length) {
    const name = String(args[i]).toUpperCase();
    if (!(name in spec)) throw new SyntaxErrorDb(`unknown option ${args[i]}`);
    const arity = spec[name];
    if (arity === 0) {
      options[name] = true;
      i += 1;
    } else if (arity === 1) {
      if (i + 1 >= args.length) throw new SyntaxErrorDb(`option ${name} requires an argument`);
      options[name] = args[i + 1];
      i += 2;
    } else {
      options[name] = args.slice(i + 1, i + 1 + arity);
      if (options[name].length < arity) throw new SyntaxErrorDb(`option ${name} requires ${arity} arguments`);
      i += 1 + arity;
    }
  }
  return options;
}
export class CommandEngine {
  constructor({ store, pubsub = null, hooks = {} }) {
    this.store = store;
    this.pubsub = pubsub;
    this.hooks = hooks;
    this.random = new SeededRandom(777001);
    this.handlers = new Map();
    this.registerAll();
  }
  register(names, fn) {
    for (const name of names) this.handlers.set(name, fn);
  }
  has(name) { return this.handlers.has(String(name).toUpperCase()); }
  commandNames() { return [...this.handlers.keys()].sort(); }
  isWrite(name) { return WRITE_COMMANDS.has(String(name).toUpperCase()); }
  execute(dbIndex, rawName, rawArgs = [], session = {}) {
    const name = String(rawName).toUpperCase();
    const args = rawArgs.map((arg) => (arg === null || arg === undefined ? '' : String(arg)));
    const handler = this.handlers.get(name);
    if (!handler) throw new UnknownCommandError(name, args);
    const result = handler.call(this, dbIndex, args, session);
    if (this.hooks.onCommand) this.hooks.onCommand(name, args, dbIndex, result, session);
    return result;
  }
  entry(dbIndex, key, type = null) {
    const found = type === null
      ? this.store.lookup(dbIndex, key)
      : this.store.requireType(dbIndex, key, type);
    return found;
  }
  ensure(dbIndex, key, type) {
    return this.store.ensureType(dbIndex, key, type).entry;
  }
  dirty(dbIndex, key, event) {
    this.store.markDirty(dbIndex, key, event);
    if (this.pubsub) this.pubsub.notifyKeyspace(dbIndex, event, key);
  }
  registerAll() {
    this.register(['PING'], (db, args) => {
      assertArity('ping', args, 0, 1);
      return args.length === 0 ? RespValue.simple('PONG') : args[0];
    });
    this.register(['ECHO'], (db, args) => { assertArity('echo', args, 1, 1); return args[0]; });
    this.register(['TIME'], () => {
      const now = this.store.now();
      return [String(Math.floor(now / 1000)), String((now % 1000) * 1000)];
    });
    this.register(['LASTSAVE'], () => Math.floor((this.hooks.lastSaveAt?.() ?? this.store.startedAt) / 1000));
    this.register(['DBSIZE'], (db) => this.store.dbSize(db));
    this.register(['FLUSHDB'], (db, args) => {
      if (args.length > 1) throw new ArityError('flushdb');
      if (args.length === 1 && !['ASYNC', 'SYNC'].includes(args[0].toUpperCase())) throw new SyntaxErrorDb();
      this.store.flushDb(db);
      return ok();
    });
    this.register(['FLUSHALL'], (db, args) => {
      if (args.length > 1) throw new ArityError('flushall');
      if (args.length === 1 && !['ASYNC', 'SYNC'].includes(args[0].toUpperCase())) throw new SyntaxErrorDb();
      this.store.flushAll();
      return ok();
    });
    this.register(['DEL', 'UNLINK'], (db, args) => {
      assertArity('del', args, 1);
      let deleted = 0;
      for (const key of args) {
        if (this.store.peek(db, key) && this.store.deleteEntry(db, key, 'deleted')) {
          deleted += 1;
          if (this.pubsub) this.pubsub.notifyKeyspace(db, 'del', key);
        }
      }
      return deleted;
    });
    this.register(['EXISTS'], (db, args) => {
      assertArity('exists', args, 1);
      let count = 0;
      for (const key of args) if (this.store.lookup(db, key)) count += 1;
      return count;
    });
    this.register(['TYPE'], (db, args) => {
      assertArity('type', args, 1, 1);
      const entry = this.store.peek(db, args[0]);
      const type = entry ? (entry.type === 'hll' || entry.type === 'geo' ? entry.type : entry.type) : 'none';
      return RespValue.simple(type === 'hll' ? 'string' : type === 'geo' ? 'zset' : type);
    });
    this.register(['KEYS'], (db, args) => {
      assertArity('keys', args, 1, 1);
      return this.store.keysMatching(db, args[0]);
    });
    this.register(['SCAN'], (db, args) => {
      assertArity('scan', args, 1);
      const cursor = parseInteger(args[0], { min: 0 });
      const opts = parseOptions(args, 1, { MATCH: 1, COUNT: 1, TYPE: 1 });
      const result = this.store.scan(db, cursor, {
        pattern: opts.MATCH ?? '*',
        count: opts.COUNT !== undefined ? parseInteger(opts.COUNT, { min: 1 }) : 10,
        type: opts.TYPE ? String(opts.TYPE).toLowerCase() : null,
      });
      return [String(result.cursor), result.keys];
    });
    this.register(['RANDOMKEY'], (db) => this.store.randomKey(db));
    this.register(['TOUCH'], (db, args) => {
      assertArity('touch', args, 1);
      let touched = 0;
      for (const key of args) if (this.store.lookup(db, key)) touched += 1;
      return touched;
    });
    this.register(['TTL', 'PTTL', 'EXPIRETIME', 'PEXPIRETIME'], (db, args, session, ) => {
      assertArity('ttl', args, 1, 1);
      const entry = this.store.peek(db, args[0]);
      if (!entry) return -2;
      if (entry.expireAt === null) return -1;
      return entry.expireAt;
    });
    this.handlers.set('TTL', (db, args) => {
      assertArity('ttl', args, 1, 1);
      const ms = this.store.ttlMs(db, args[0]);
      return ms < 0 ? ms : Math.round(ms / 1000);
    });
    this.handlers.set('PTTL', (db, args) => {
      assertArity('pttl', args, 1, 1);
      return this.store.ttlMs(db, args[0]);
    });
    this.handlers.set('EXPIRETIME', (db, args) => {
      assertArity('expiretime', args, 1, 1);
      const entry = this.store.peek(db, args[0]);
      if (!entry) return -2;
      if (entry.expireAt === null) return -1;
      return Math.floor(entry.expireAt / 1000);
    });
    this.handlers.set('PEXPIRETIME', (db, args) => {
      assertArity('pexpiretime', args, 1, 1);
      const entry = this.store.peek(db, args[0]);
      if (!entry) return -2;
      if (entry.expireAt === null) return -1;
      return entry.expireAt;
    });
    this.register(['EXPIRE', 'PEXPIRE', 'EXPIREAT', 'PEXPIREAT'], (db, args) => {
      assertArity('expire', args, 2, 3);
      return this.expireCommon(db, args, 'EXPIRE');
    });
    this.handlers.set('EXPIRE', (db, args) => this.expireCommon(db, args, 'EXPIRE'));
    this.handlers.set('PEXPIRE', (db, args) => this.expireCommon(db, args, 'PEXPIRE'));
    this.handlers.set('EXPIREAT', (db, args) => this.expireCommon(db, args, 'EXPIREAT'));
    this.handlers.set('PEXPIREAT', (db, args) => this.expireCommon(db, args, 'PEXPIREAT'));
    this.register(['PERSIST'], (db, args) => {
      assertArity('persist', args, 1, 1);
      const cleared = this.store.clearExpire(db, args[0]);
      if (cleared && this.pubsub) this.pubsub.notifyKeyspace(db, 'persist', args[0]);
      return cleared ? 1 : 0;
    });
    this.register(['RENAME', 'RENAMENX'], (db, args) => {
      assertArity('rename', args, 2, 2);
      return this.renameCommon(db, args[0], args[1], false);
    });
    this.handlers.set('RENAMENX', (db, args) => {
      assertArity('renamenx', args, 2, 2);
      return this.renameCommon(db, args[0], args[1], true);
    });
    this.register(['COPY'], (db, args) => {
      assertArity('copy', args, 2);
      const opts = parseOptions(args, 2, { DB: 1, REPLACE: 0 });
      const targetDb = opts.DB !== undefined ? parseInteger(opts.DB, { min: 0 }) : db;
      const source = this.store.peek(db, args[0]);
      if (!source) return 0;
      if (targetDb === db && args[0] === args[1]) throw new SyntaxErrorDb('source and destination objects are the same');
      if (!opts.REPLACE && this.store.peek(targetDb, args[1])) return 0;
      this.store.replaceEntry(targetDb, args[1], source.type, cloneValue(source.type, source.value), source.expireAt);
      return 1;
    });
    this.register(['MOVE'], (db, args) => {
      assertArity('move', args, 2, 2);
      const targetDb = parseInteger(args[1], { min: 0 });
      if (targetDb === db) throw new SyntaxErrorDb('source and destination DB are the same');
      const source = this.store.peek(db, args[0]);
      if (!source) return 0;
      if (this.store.peek(targetDb, args[0])) return 0;
      this.store.createEntry(targetDb, args[0], source.type, cloneValue(source.type, source.value), source.expireAt);
      this.store.deleteEntry(db, args[0], 'deleted');
      return 1;
    });
    this.register(['OBJECT'], (db, args) => {
      assertArity('object', args, 2);
      const sub = args[0].toUpperCase();
      const info = this.store.objectInfo(db, args[1]);
      if (sub === 'ENCODING') return info ? info.encoding : null;
      if (sub === 'REFCOUNT') return info ? info.refcount : null;
      if (sub === 'IDLETIME') return info ? info.idleTimeSeconds : null;
      if (sub === 'FREQ') return info ? info.freq : null;
      if (sub === 'HELP') return ['OBJECT ENCODING <key>', 'OBJECT FREQ <key>', 'OBJECT IDLETIME <key>', 'OBJECT REFCOUNT <key>'];
      throw new SyntaxErrorDb(`unknown OBJECT subcommand ${args[0]}`);
    });
    this.register(['MEMORY'], (db, args) => {
      assertArity('memory', args, 1);
      const sub = args[0].toUpperCase();
      if (sub === 'USAGE') {
        assertArity('memory usage', args, 2);
        return this.store.entryMemory(db, args[1]);
      }
      if (sub === 'STATS') {
        return new Map([
          ['peak.allocated', this.store.usedMemory()],
          ['total.allocated', this.store.usedMemory()],
          ['keys.count', this.store.dbSize(db)],
        ]);
      }
      if (sub === 'DOCTOR') return RespValue.simple('Sam, I have no memory problems.');
      if (sub === 'PURGE') return ok();
      throw new SyntaxErrorDb(`unknown MEMORY subcommand ${args[0]}`);
    });
    this.registerStringCommands();
    this.registerHashCommands();
    this.registerListCommands();
    this.registerSetCommands();
    this.registerZSetCommands();
    this.registerStreamCommands();
    this.registerHllGeoCommands();
    this.registerSortCommand();
  }
  expireCommon(db, args, kind) {
    assertArity(kind.toLowerCase(), args, 2, 3);
    const key = args[0];
    const amount = parseInteger(args[1]);
    const entry = this.store.peek(db, key);
    if (!entry) return 0;
    let expireAt;
    if (kind === 'EXPIRE') expireAt = this.store.now() + amount * 1000;
    else if (kind === 'PEXPIRE') expireAt = this.store.now() + amount;
    else if (kind === 'EXPIREAT') expireAt = amount * 1000;
    else expireAt = amount;
    if (args.length === 3) {
      const flag = args[2].toUpperCase();
      const current = entry.expireAt;
      if (flag === 'NX' && current !== null) return 0;
      if (flag === 'XX' && current === null) return 0;
      if (flag === 'GT' && (current === null || expireAt <= current)) return 0;
      if (flag === 'LT' && current !== null && expireAt >= current) return 0;
      if (!['NX', 'XX', 'GT', 'LT'].includes(flag)) throw new SyntaxErrorDb(`unknown expire flag ${args[2]}`);
    }
    const applied = this.store.setExpire(db, key, expireAt);
    if (applied && this.pubsub) this.pubsub.notifyKeyspace(db, 'expire', key);
    return applied ? 1 : 0;
  }
  renameCommon(db, sourceKey, destKey, nx) {
    const source = this.store.peek(db, sourceKey);
    if (!source) throw new NoSuchKeyError();
    if (sourceKey === destKey) return nx ? 0 : ok();
    if (nx && this.store.peek(db, destKey)) return 0;
    this.store.replaceEntry(db, destKey, source.type, cloneValue(source.type, source.value), source.expireAt);
    this.store.deleteEntry(db, sourceKey, 'deleted');
    if (this.pubsub) {
      this.pubsub.notifyKeyspace(db, 'rename_from', sourceKey);
      this.pubsub.notifyKeyspace(db, 'rename_to', destKey);
    }
    return nx ? 1 : ok();
  }
  registerStringCommands() {
    this.register(['SET'], (db, args) => {
      assertArity('set', args, 2);
      const key = toKey(args[0]);
      const value = toValue(args[1]);
      let expireAt = null;
      let keepTtl = false;
      let condition = null;
      let getOld = false;
      let i = 2;
      while (i < args.length) {
        const opt = args[i].toUpperCase();
        if (opt === 'NX' || opt === 'XX') { condition = opt; i += 1; }
        else if (opt === 'GET') { getOld = true; i += 1; }
        else if (opt === 'KEEPTTL') { keepTtl = true; i += 1; }
        else if (opt === 'EX' || opt === 'PX' || opt === 'EXAT' || opt === 'PXAT') {
          if (i + 1 >= args.length) throw new SyntaxErrorDb(`${opt} requires a value`);
          const amount = parseInteger(args[i + 1]);
          if ((opt === 'EX' || opt === 'PX') && amount <= 0) {
            throw new SyntaxErrorDb('invalid expire time in set command');
          }
          if (opt === 'EX') expireAt = this.store.now() + amount * 1000;
          if (opt === 'PX') expireAt = this.store.now() + amount;
          if (opt === 'EXAT') expireAt = amount * 1000;
          if (opt === 'PXAT') expireAt = amount;
          i += 2;
        } else throw new SyntaxErrorDb(`unknown SET option ${args[i]}`);
      }
      const existing = this.store.peek(db, key);
      if (getOld && existing && existing.type !== ValueType.String) throw new WrongTypeError(existing.type);
      const oldValue = existing && existing.type === ValueType.String ? existing.value : null;
      if (condition === 'NX' && existing) return getOld ? oldValue : null;
      if (condition === 'XX' && !existing) return getOld ? null : null;
      const finalExpire = keepTtl && existing ? existing.expireAt : expireAt;
      this.store.replaceEntry(db, key, ValueType.String, value, finalExpire);
      if (this.pubsub) this.pubsub.notifyKeyspace(db, 'set', key);
      return getOld ? oldValue : ok();
    });
    this.register(['SETNX'], (db, args) => {
      assertArity('setnx', args, 2, 2);
      if (this.store.peek(db, args[0])) return 0;
      this.store.createEntry(db, args[0], ValueType.String, args[1]);
      return 1;
    });
    this.register(['SETEX', 'PSETEX'], (db, args) => {
      assertArity('setex', args, 3, 3);
      const amount = parseInteger(args[1]);
      if (amount <= 0) throw new SyntaxErrorDb('invalid expire time in setex command');
      this.store.replaceEntry(db, args[0], ValueType.String, args[2], this.store.now() + amount * 1000);
      return ok();
    });
    this.handlers.set('PSETEX', (db, args) => {
      assertArity('psetex', args, 3, 3);
      const amount = parseInteger(args[1]);
      if (amount <= 0) throw new SyntaxErrorDb('invalid expire time in psetex command');
      this.store.replaceEntry(db, args[0], ValueType.String, args[2], this.store.now() + amount);
      return ok();
    });
    this.register(['GET'], (db, args) => {
      assertArity('get', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.String);
      return entry ? entry.value : null;
    });
    this.register(['GETDEL'], (db, args) => {
      assertArity('getdel', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.String);
      if (!entry) return null;
      const value = entry.value;
      this.store.deleteEntry(db, args[0], 'deleted');
      return value;
    });
    this.register(['GETEX'], (db, args) => {
      assertArity('getex', args, 1);
      const entry = this.entry(db, args[0], ValueType.String);
      if (!entry) return null;
      const value = entry.value;
      if (args.length > 1) {
        const opt = args[1].toUpperCase();
        if (opt === 'PERSIST') this.store.clearExpire(db, args[0]);
        else if (opt === 'EX' || opt === 'PX' || opt === 'EXAT' || opt === 'PXAT') {
          if (args.length !== 3) throw new SyntaxErrorDb();
          const amount = parseInteger(args[2]);
          const expireAt = opt === 'EX' ? this.store.now() + amount * 1000
            : opt === 'PX' ? this.store.now() + amount
              : opt === 'EXAT' ? amount * 1000 : amount;
          this.store.setExpire(db, args[0], expireAt);
        } else throw new SyntaxErrorDb(`unknown GETEX option ${args[1]}`);
      }
      return value;
    });
    this.register(['MSET'], (db, args) => {
      if (args.length === 0 || args.length % 2 !== 0) throw new ArityError('mset');
      for (let i = 0; i < args.length; i += 2) {
        this.store.replaceEntry(db, args[i], ValueType.String, args[i + 1]);
      }
      return ok();
    });
    this.register(['MSETNX'], (db, args) => {
      if (args.length === 0 || args.length % 2 !== 0) throw new ArityError('msetnx');
      for (let i = 0; i < args.length; i += 2) {
        if (this.store.peek(db, args[i])) return 0;
      }
      for (let i = 0; i < args.length; i += 2) {
        this.store.createEntry(db, args[i], ValueType.String, args[i + 1]);
      }
      return 1;
    });
    this.register(['MGET'], (db, args) => {
      assertArity('mget', args, 1);
      return args.map((key) => {
        const entry = this.store.lookup(db, key);
        return entry && entry.type === ValueType.String ? entry.value : null;
      });
    });
    this.register(['APPEND'], (db, args) => {
      assertArity('append', args, 2, 2);
      const entry = this.ensure(db, args[0], ValueType.String);
      entry.value += args[1];
      this.dirty(db, args[0], 'append');
      return entry.value.length;
    });
    this.register(['STRLEN'], (db, args) => {
      assertArity('strlen', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.String);
      return entry ? entry.value.length : 0;
    });
    this.register(['SETRANGE'], (db, args) => {
      assertArity('setrange', args, 3, 3);
      const offset = parseInteger(args[1], { min: 0 });
      if (offset > 512 * 1024 * 1024) throw new OutOfRangeError('string exceeds maximum allowed size (512MB)');
      const entry = this.ensure(db, args[0], ValueType.String);
      let value = entry.value;
      if (value.length < offset) value = value.padEnd(offset, '\0');
      entry.value = value.slice(0, offset) + args[2] + value.slice(offset + args[2].length);
      this.dirty(db, args[0], 'setrange');
      return entry.value.length;
    });
    this.register(['GETRANGE', 'SUBSTR'], (db, args) => {
      assertArity('getrange', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.String);
      if (!entry) return '';
      const range = clampRange(parseInteger(args[1]), parseInteger(args[2]), entry.value.length);
      if (!range) return '';
      return entry.value.slice(range[0], range[1] + 1);
    });
    const incrBy = (db, key, delta) => {
      const entry = this.ensure(db, key, ValueType.String);
      const current = entry.value === '' ? 0 : parseInteger(entry.value);
      const next = current + delta;
      if (!Number.isSafeInteger(next)) throw new SyntaxErrorDb('increment or decrement would overflow');
      entry.value = String(next);
      this.dirty(db, key, 'incrby');
      return next;
    };
    this.register(['INCR'], (db, args) => { assertArity('incr', args, 1, 1); return incrBy(db, args[0], 1); });
    this.register(['DECR'], (db, args) => { assertArity('decr', args, 1, 1); return incrBy(db, args[0], -1); });
    this.register(['INCRBY'], (db, args) => {
      assertArity('incrby', args, 2, 2);
      return incrBy(db, args[0], parseInteger(args[1]));
    });
    this.register(['DECRBY'], (db, args) => {
      assertArity('decrby', args, 2, 2);
      return incrBy(db, args[0], -parseInteger(args[1]));
    });
    this.register(['INCRBYFLOAT'], (db, args) => {
      assertArity('incrbyfloat', args, 2, 2);
      const delta = parseFloatStrict(args[1]);
      const entry = this.ensure(db, args[0], ValueType.String);
      const current = entry.value === '' ? 0 : parseFloatStrict(entry.value);
      const next = current + delta;
      if (Number.isNaN(next) || !Number.isFinite(next)) {
        throw new SyntaxErrorDb('increment would produce NaN or Infinity');
      }
      entry.value = formatFloat(next);
      this.dirty(db, args[0], 'incrbyfloat');
      return entry.value;
    });
    this.register(['LCS'], (db, args) => {
      assertArity('lcs', args, 2);
      const a = this.entry(db, args[0], ValueType.String)?.value ?? '';
      const b = this.entry(db, args[1], ValueType.String)?.value ?? '';
      const subsequence = longestCommonSubsequence(a, b);
      const opts = upperArgs(args.slice(2));
      if (opts.includes('LEN')) return subsequence.length;
      if (opts.includes('IDX')) {
        return new Map([['matches', lcsMatches(a, b)], ['len', subsequence.length]]);
      }
      return subsequence;
    });
  }
  registerHashCommands() {
    this.register(['HSET'], (db, args) => {
      if (args.length < 3 || args.length % 2 === 0) throw new ArityError('hset');
      const entry = this.ensure(db, args[0], ValueType.Hash);
      let added = 0;
      for (let i = 1; i < args.length; i += 2) {
        if (!entry.value.has(args[i])) added += 1;
        entry.value.set(args[i], args[i + 1]);
      }
      this.dirty(db, args[0], 'hset');
      return added;
    });
    this.register(['HMSET'], (db, args) => {
      if (args.length < 3 || args.length % 2 === 0) throw new ArityError('hmset');
      const entry = this.ensure(db, args[0], ValueType.Hash);
      for (let i = 1; i < args.length; i += 2) entry.value.set(args[i], args[i + 1]);
      this.dirty(db, args[0], 'hset');
      return ok();
    });
    this.register(['HSETNX'], (db, args) => {
      assertArity('hsetnx', args, 3, 3);
      const entry = this.ensure(db, args[0], ValueType.Hash);
      if (entry.value.has(args[1])) return 0;
      entry.value.set(args[1], args[2]);
      this.dirty(db, args[0], 'hset');
      return 1;
    });
    this.register(['HGET'], (db, args) => {
      assertArity('hget', args, 2, 2);
      const entry = this.entry(db, args[0], ValueType.Hash);
      return entry && entry.value.has(args[1]) ? entry.value.get(args[1]) : null;
    });
    this.register(['HMGET'], (db, args) => {
      assertArity('hmget', args, 2);
      const entry = this.entry(db, args[0], ValueType.Hash);
      return args.slice(1).map((field) => (entry && entry.value.has(field) ? entry.value.get(field) : null));
    });
    this.register(['HDEL'], (db, args) => {
      assertArity('hdel', args, 2);
      const entry = this.entry(db, args[0], ValueType.Hash);
      if (!entry) return 0;
      let deleted = 0;
      for (const field of args.slice(1)) if (entry.value.delete(field)) deleted += 1;
      if (deleted > 0) {
        this.dirty(db, args[0], 'hdel');
        this.store.deleteIfEmpty(db, args[0]);
      }
      return deleted;
    });
    this.register(['HEXISTS'], (db, args) => {
      assertArity('hexists', args, 2, 2);
      const entry = this.entry(db, args[0], ValueType.Hash);
      return entry && entry.value.has(args[1]) ? 1 : 0;
    });
    this.register(['HLEN'], (db, args) => {
      assertArity('hlen', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.Hash);
      return entry ? entry.value.size : 0;
    });
    this.register(['HKEYS'], (db, args) => {
      assertArity('hkeys', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.Hash);
      return entry ? [...entry.value.keys()] : [];
    });
    this.register(['HVALS'], (db, args) => {
      assertArity('hvals', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.Hash);
      return entry ? [...entry.value.values()] : [];
    });
    this.register(['HGETALL'], (db, args) => {
      assertArity('hgetall', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.Hash);
      if (!entry) return new Map();
      return new Map(entry.value);
    });
    this.register(['HSTRLEN'], (db, args) => {
      assertArity('hstrlen', args, 2, 2);
      const entry = this.entry(db, args[0], ValueType.Hash);
      return entry && entry.value.has(args[1]) ? entry.value.get(args[1]).length : 0;
    });
    this.register(['HINCRBY'], (db, args) => {
      assertArity('hincrby', args, 3, 3);
      const entry = this.ensure(db, args[0], ValueType.Hash);
      const current = entry.value.has(args[1]) ? parseInteger(entry.value.get(args[1])) : 0;
      const next = current + parseInteger(args[2]);
      if (!Number.isSafeInteger(next)) throw new SyntaxErrorDb('hash value is not an integer');
      entry.value.set(args[1], String(next));
      this.dirty(db, args[0], 'hset');
      return next;
    });
    this.register(['HINCRBYFLOAT'], (db, args) => {
      assertArity('hincrbyfloat', args, 3, 3);
      const entry = this.ensure(db, args[0], ValueType.Hash);
      const current = entry.value.has(args[1]) ? parseFloatStrict(entry.value.get(args[1])) : 0;
      const next = current + parseFloatStrict(args[2]);
      if (Number.isNaN(next) || !Number.isFinite(next)) throw new NotFloatError();
      entry.value.set(args[1], formatFloat(next));
      this.dirty(db, args[0], 'hset');
      return entry.value.get(args[1]);
    });
    this.register(['HSCAN'], (db, args) => {
      assertArity('hscan', args, 2);
      const entry = this.entry(db, args[0], ValueType.Hash);
      const cursor = parseInteger(args[1], { min: 0 });
      const opts = parseOptions(args, 2, { MATCH: 1, COUNT: 1, NOVALUES: 0 });
      const fields = entry ? [...entry.value.keys()] : [];
      const count = opts.COUNT !== undefined ? parseInteger(opts.COUNT, { min: 1 }) : 10;
      const matched = [];
      let idx = cursor;
      let examined = 0;
      while (idx < fields.length && examined < count * 10) {
        const field = fields[idx];
        idx += 1;
        examined += 1;
        if (opts.MATCH && !globMatch(opts.MATCH, field)) continue;
        matched.push(field);
        if (!opts.NOVALUES) matched.push(entry.value.get(field));
        if (matched.length >= count * (opts.NOVALUES ? 1 : 2)) break;
      }
      const next = idx >= fields.length ? 0 : idx;
      return [String(next), matched];
    });
    this.register(['HRANDFIELD'], (db, args) => {
      assertArity('hrandfield', args, 1);
      const entry = this.entry(db, args[0], ValueType.Hash);
      if (!entry || entry.value.size === 0) return args.length > 1 ? [] : null;
      const fields = [...entry.value.keys()];
      if (args.length === 1) return this.random.pick(fields);
      const count = parseInteger(args[1]);
      const withValues = args.length > 2 && args[2].toUpperCase() === 'WITHVALUES';
      let picked;
      if (count >= 0) picked = this.random.sample(fields, Math.min(count, fields.length));
      else picked = Array.from({ length: -count }, () => this.random.pick(fields));
      if (!withValues) return picked;
      const out = [];
      for (const field of picked) { out.push(field); out.push(entry.value.get(field)); }
      return out;
    });
  }
  registerListCommands() {
    const push = (db, args, front, onlyIfExists) => {
      assertArity(front ? 'lpush' : 'rpush', args, 2);
      let entry = this.entry(db, args[0], ValueType.List);
      if (!entry) {
        if (onlyIfExists) return 0;
        entry = this.ensure(db, args[0], ValueType.List);
      }
      for (const value of args.slice(1)) {
        if (front) entry.value.pushFront(value);
        else entry.value.pushBack(value);
      }
      this.dirty(db, args[0], front ? 'lpush' : 'rpush');
      return entry.value.length;
    };
    this.register(['LPUSH'], (db, args) => push(db, args, true, false));
    this.register(['RPUSH'], (db, args) => push(db, args, false, false));
    this.register(['LPUSHX'], (db, args) => push(db, args, true, true));
    this.register(['RPUSHX'], (db, args) => push(db, args, false, true));
    const pop = (db, args, front) => {
      assertArity(front ? 'lpop' : 'rpop', args, 1, 2);
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry || entry.value.length === 0) return args.length === 2 ? [] : null;
      if (args.length === 1) {
        const value = front ? entry.value.popFront() : entry.value.popBack();
        this.dirty(db, args[0], front ? 'lpop' : 'rpop');
        this.store.deleteIfEmpty(db, args[0]);
        return value ?? null;
      }
      const count = parseInteger(args[1], { min: 0 });
      const out = [];
      for (let i = 0; i < count && entry.value.length > 0; i += 1) {
        out.push(front ? entry.value.popFront() : entry.value.popBack());
      }
      if (out.length > 0) {
        this.dirty(db, args[0], front ? 'lpop' : 'rpop');
        this.store.deleteIfEmpty(db, args[0]);
      }
      return out;
    };
    this.register(['LPOP'], (db, args) => pop(db, args, true));
    this.register(['RPOP'], (db, args) => pop(db, args, false));
    this.register(['BLPOP', 'BRPOP'], (db, args) => {
      assertArity('blpop', args, 2);
      const timeout = parseFloatStrict(args[args.length - 1]);
      if (timeout < 0) throw new SyntaxErrorDb('timeout is negative');
      const front = true;
      for (const key of args.slice(0, -1)) {
        const entry = this.entry(db, key, ValueType.List);
        if (entry && entry.value.length > 0) {
          const value = front ? entry.value.popFront() : entry.value.popBack();
          this.dirty(db, key, 'lpop');
          this.store.deleteIfEmpty(db, key);
          return [key, value];
        }
      }
      return null;
    });
    this.handlers.set('BRPOP', (db, args) => {
      assertArity('brpop', args, 2);
      const timeout = parseFloatStrict(args[args.length - 1]);
      if (timeout < 0) throw new SyntaxErrorDb('timeout is negative');
      for (const key of args.slice(0, -1)) {
        const entry = this.entry(db, key, ValueType.List);
        if (entry && entry.value.length > 0) {
          const value = entry.value.popBack();
          this.dirty(db, key, 'rpop');
          this.store.deleteIfEmpty(db, key);
          return [key, value];
        }
      }
      return null;
    });
    this.register(['LLEN'], (db, args) => {
      assertArity('llen', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.List);
      return entry ? entry.value.length : 0;
    });
    this.register(['LRANGE'], (db, args) => {
      assertArity('lrange', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry) return [];
      const range = clampRange(parseInteger(args[1]), parseInteger(args[2]), entry.value.length);
      if (!range) return [];
      return entry.value.slice(range[0], range[1]);
    });
    this.register(['LINDEX'], (db, args) => {
      assertArity('lindex', args, 2, 2);
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry) return null;
      return entry.value.at(parseInteger(args[1])) ?? null;
    });
    this.register(['LSET'], (db, args) => {
      assertArity('lset', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry) throw new NoSuchKeyError();
      entry.value.setAt(parseInteger(args[1]), args[2]);
      this.dirty(db, args[0], 'lset');
      return ok();
    });
    this.register(['LREM'], (db, args) => {
      assertArity('lrem', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry) return 0;
      const removed = entry.value.removeMatching(parseInteger(args[1]), args[2]);
      if (removed > 0) {
        this.dirty(db, args[0], 'lrem');
        this.store.deleteIfEmpty(db, args[0]);
      }
      return removed;
    });
    this.register(['LTRIM'], (db, args) => {
      assertArity('ltrim', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry) return ok();
      const range = clampRange(parseInteger(args[1]), parseInteger(args[2]), entry.value.length);
      entry.value.replaceAll(range ? entry.value.slice(range[0], range[1]) : []);
      this.dirty(db, args[0], 'ltrim');
      this.store.deleteIfEmpty(db, args[0]);
      return ok();
    });
    this.register(['LINSERT'], (db, args) => {
      assertArity('linsert', args, 4, 4);
      const where = args[1].toUpperCase();
      if (where !== 'BEFORE' && where !== 'AFTER') throw new SyntaxErrorDb();
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry) return 0;
      const length = entry.value.insertRelative(args[2], args[3], where === 'BEFORE');
      if (length > 0) this.dirty(db, args[0], 'linsert');
      return length;
    });
    this.register(['LMOVE', 'BLMOVE'], (db, args) => {
      const isBlocking = args.length === 5;
      assertArity('lmove', args, isBlocking ? 5 : 4, isBlocking ? 5 : 4);
      const fromSide = args[2].toUpperCase();
      const toSide = args[3].toUpperCase();
      if (!['LEFT', 'RIGHT'].includes(fromSide) || !['LEFT', 'RIGHT'].includes(toSide)) {
        throw new SyntaxErrorDb();
      }
      const source = this.entry(db, args[0], ValueType.List);
      if (!source || source.value.length === 0) return null;
      const value = fromSide === 'LEFT' ? source.value.popFront() : source.value.popBack();
      const dest = args[0] === args[1] ? source : this.ensure(db, args[1], ValueType.List);
      if (toSide === 'LEFT') dest.value.pushFront(value);
      else dest.value.pushBack(value);
      this.dirty(db, args[0], 'lpop');
      if (args[1] !== args[0]) this.dirty(db, args[1], 'lpush');
      this.store.deleteIfEmpty(db, args[0]);
      return value;
    });
    this.register(['LPOS'], (db, args) => {
      assertArity('lpos', args, 2);
      const entry = this.entry(db, args[0], ValueType.List);
      if (!entry) return args.some((a) => a.toUpperCase() === 'COUNT') ? [] : null;
      const opts = parseOptions(args, 2, { RANK: 1, COUNT: 1, MAXLEN: 1 });
      const positions = entry.value.positionsOf(args[1], {
        rank: opts.RANK !== undefined ? parseInteger(opts.RANK) : 1,
        count: opts.COUNT !== undefined ? parseInteger(opts.COUNT, { min: 0 }) : 0,
        maxLen: opts.MAXLEN !== undefined ? parseInteger(opts.MAXLEN, { min: 0 }) : 0,
      });
      if (opts.COUNT === undefined) return positions.length > 0 ? positions[0] : null;
      return positions;
    });
    this.register(['RPOPLPUSH', 'BRPOPLPUSH'], (db, args) => {
      assertArity('rpoplpush', args, 2, 3);
      return this.execute(db, 'LMOVE', [args[0], args[1], 'RIGHT', 'LEFT']);
    });
  }
  registerSetCommands() {
    this.register(['SADD'], (db, args) => {
      assertArity('sadd', args, 2);
      const entry = this.ensure(db, args[0], ValueType.Set);
      let added = 0;
      for (const member of args.slice(1)) {
        if (!entry.value.has(member)) { entry.value.add(member); added += 1; }
      }
      if (added > 0) this.dirty(db, args[0], 'sadd');
      return added;
    });
    this.register(['SREM'], (db, args) => {
      assertArity('srem', args, 2);
      const entry = this.entry(db, args[0], ValueType.Set);
      if (!entry) return 0;
      let removed = 0;
      for (const member of args.slice(1)) if (entry.value.delete(member)) removed += 1;
      if (removed > 0) {
        this.dirty(db, args[0], 'srem');
        this.store.deleteIfEmpty(db, args[0]);
      }
      return removed;
    });
    this.register(['SMEMBERS'], (db, args) => {
      assertArity('smembers', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.Set);
      return entry ? new Set(entry.value) : new Set();
    });
    this.register(['SISMEMBER'], (db, args) => {
      assertArity('sismember', args, 2, 2);
      const entry = this.entry(db, args[0], ValueType.Set);
      return entry && entry.value.has(args[1]) ? 1 : 0;
    });
    this.register(['SMISMEMBER'], (db, args) => {
      assertArity('smismember', args, 2);
      const entry = this.entry(db, args[0], ValueType.Set);
      return args.slice(1).map((member) => (entry && entry.value.has(member) ? 1 : 0));
    });
    this.register(['SCARD'], (db, args) => {
      assertArity('scard', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.Set);
      return entry ? entry.value.size : 0;
    });
    this.register(['SPOP'], (db, args) => {
      assertArity('spop', args, 1, 2);
      const entry = this.entry(db, args[0], ValueType.Set);
      if (!entry || entry.value.size === 0) return args.length === 2 ? [] : null;
      const members = [...entry.value];
      if (args.length === 1) {
        const member = this.random.pick(members);
        entry.value.delete(member);
        this.dirty(db, args[0], 'spop');
        this.store.deleteIfEmpty(db, args[0]);
        return member;
      }
      const count = parseInteger(args[1], { min: 0 });
      const picked = this.random.sample(members, Math.min(count, members.length));
      for (const member of picked) entry.value.delete(member);
      if (picked.length > 0) {
        this.dirty(db, args[0], 'spop');
        this.store.deleteIfEmpty(db, args[0]);
      }
      return picked;
    });
    this.register(['SRANDMEMBER'], (db, args) => {
      assertArity('srandmember', args, 1, 2);
      const entry = this.entry(db, args[0], ValueType.Set);
      if (!entry || entry.value.size === 0) return args.length === 2 ? [] : null;
      const members = [...entry.value];
      if (args.length === 1) return this.random.pick(members);
      const count = parseInteger(args[1]);
      if (count >= 0) return this.random.sample(members, Math.min(count, members.length));
      return Array.from({ length: -count }, () => this.random.pick(members));
    });
    const setAlgebra = (db, keys, operation) => {
      const sets = keys.map((key) => {
        const entry = this.entry(db, key, ValueType.Set);
        return entry ? entry.value : new Set();
      });
      if (sets.length === 0) return new Set();
      if (operation === 'union') {
        const out = new Set();
        for (const set of sets) for (const member of set) out.add(member);
        return out;
      }
      if (operation === 'inter') {
        const [first, ...rest] = sets;
        return new Set([...first].filter((member) => rest.every((set) => set.has(member))));
      }
      const [first, ...rest] = sets;
      return new Set([...first].filter((member) => rest.every((set) => !set.has(member))));
    };
    this.register(['SUNION'], (db, args) => { assertArity('sunion', args, 1); return setAlgebra(db, args, 'union'); });
    this.register(['SINTER'], (db, args) => { assertArity('sinter', args, 1); return setAlgebra(db, args, 'inter'); });
    this.register(['SDIFF'], (db, args) => { assertArity('sdiff', args, 1); return setAlgebra(db, args, 'diff'); });
    const storeAlgebra = (operation) => (db, args) => {
      assertArity(`${operation}store`, args, 2);
      const result = setAlgebra(db, args.slice(1), operation);
      if (result.size === 0) {
        this.store.deleteEntry(db, args[0], 'deleted');
        return 0;
      }
      this.store.replaceEntry(db, args[0], ValueType.Set, result);
      this.dirty(db, args[0], 'sadd');
      return result.size;
    };
    this.register(['SUNIONSTORE'], storeAlgebra('union'));
    this.register(['SINTERSTORE'], storeAlgebra('inter'));
    this.register(['SDIFFSTORE'], storeAlgebra('diff'));
    this.register(['SINTERCARD'], (db, args) => {
      assertArity('sintercard', args, 1);
      const numKeys = parseInteger(args[0], { min: 1 });
      if (args.length < 1 + numKeys) throw new SyntaxErrorDb();
      const keys = args.slice(1, 1 + numKeys);
      const opts = parseOptions(args, 1 + numKeys, { LIMIT: 1 });
      const result = setAlgebra(db, keys, 'inter');
      const limit = opts.LIMIT !== undefined ? parseInteger(opts.LIMIT, { min: 0 }) : 0;
      return limit > 0 ? Math.min(limit, result.size) : result.size;
    });
    this.register(['SSCAN'], (db, args) => {
      assertArity('sscan', args, 2);
      const entry = this.entry(db, args[0], ValueType.Set);
      const cursor = parseInteger(args[1], { min: 0 });
      const opts = parseOptions(args, 2, { MATCH: 1, COUNT: 1 });
      const members = entry ? [...entry.value] : [];
      const count = opts.COUNT !== undefined ? parseInteger(opts.COUNT, { min: 1 }) : 10;
      const matched = [];
      let idx = cursor;
      let examined = 0;
      while (idx < members.length && examined < count * 10 && matched.length < count) {
        const member = members[idx];
        idx += 1;
        examined += 1;
        if (!opts.MATCH || globMatch(opts.MATCH, member)) matched.push(member);
      }
      const next = idx >= members.length ? 0 : idx;
      return [String(next), matched];
    });
  }
  registerZSetCommands() {
    this.register(['ZADD'], (db, args) => {
      assertArity('zadd', args, 3);
      let i = 1;
      const flags = { nx: false, xx: false, gt: false, lt: false, ch: false, incr: false };
      while (i < args.length) {
        const flag = args[i].toUpperCase();
        if (flag === 'NX') flags.nx = true;
        else if (flag === 'XX') flags.xx = true;
        else if (flag === 'GT') flags.gt = true;
        else if (flag === 'LT') flags.lt = true;
        else if (flag === 'CH') flags.ch = true;
        else if (flag === 'INCR') flags.incr = true;
        else break;
        i += 1;
      }
      if (flags.nx && flags.xx) throw new SyntaxErrorDb('NX and XX options at the same time are not compatible');
      if ((flags.gt || flags.lt) && flags.nx) throw new SyntaxErrorDb('GT, LT, and/or NX options at the same time are not compatible');
      const rest = args.slice(i);
      if (rest.length === 0 || rest.length % 2 !== 0) throw new SyntaxErrorDb();
      if (flags.incr && rest.length !== 2) throw new SyntaxErrorDb('INCR option supports a single increment-element pair');
      const entry = this.ensure(db, args[0], ValueType.ZSet);
      let added = 0;
      let changed = 0;
      let incrResult = null;
      for (let j = 0; j < rest.length; j += 2) {
        const score = parseFloatStrict(rest[j]);
        const member = rest[j + 1];
        if (flags.incr) {
          const current = entry.value.score(member);
          if (flags.nx && current !== null) { incrResult = null; continue; }
          if (flags.xx && current === null) { incrResult = null; continue; }
          const next = (current ?? 0) + score;
          if (flags.gt && current !== null && next <= current) { incrResult = null; continue; }
          if (flags.lt && current !== null && next >= current) { incrResult = null; continue; }
          if (Number.isNaN(next)) throw new SyntaxErrorDb('resulting score is not a number (NaN)');
          entry.value.add(member, next);
          incrResult = formatFloat(next);
          changed += 1;
          if (current === null) added += 1;
        } else {
          const result = entry.value.add(member, score, flags);
          if (result.added) added += 1;
          if (result.changed) changed += 1;
        }
      }
      if (changed > 0) this.dirty(db, args[0], 'zadd');
      this.store.deleteIfEmpty(db, args[0]);
      if (flags.incr) return incrResult;
      return flags.ch ? changed : added;
    });
    this.register(['ZREM'], (db, args) => {
      assertArity('zrem', args, 2);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return 0;
      let removed = 0;
      for (const member of args.slice(1)) if (entry.value.remove(member)) removed += 1;
      if (removed > 0) {
        this.dirty(db, args[0], 'zrem');
        this.store.deleteIfEmpty(db, args[0]);
      }
      return removed;
    });
    this.register(['ZSCORE'], (db, args) => {
      assertArity('zscore', args, 2, 2);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      const score = entry ? entry.value.score(args[1]) : null;
      return score === null ? null : formatFloat(score);
    });
    this.register(['ZMSCORE'], (db, args) => {
      assertArity('zmscore', args, 2);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      return args.slice(1).map((member) => {
        const score = entry ? entry.value.score(member) : null;
        return score === null ? null : formatFloat(score);
      });
    });
    this.register(['ZCARD'], (db, args) => {
      assertArity('zcard', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      return entry ? entry.value.size : 0;
    });
    this.register(['ZRANK', 'ZREVRANK'], (db, args) => {
      assertArity('zrank', args, 2, 3);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return null;
      const reverse = false;
      const rank = entry.value.rank(args[1], reverse);
      if (rank === null) return null;
      if (args.length === 3 && args[2].toUpperCase() === 'WITHSCORE') {
        return [rank, formatFloat(entry.value.score(args[1]))];
      }
      return rank;
    });
    this.handlers.set('ZREVRANK', (db, args) => {
      assertArity('zrevrank', args, 2, 3);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return null;
      const rank = entry.value.rank(args[1], true);
      if (rank === null) return null;
      if (args.length === 3 && args[2].toUpperCase() === 'WITHSCORE') {
        return [rank, formatFloat(entry.value.score(args[1]))];
      }
      return rank;
    });
    const formatZEntries = (entries, withScores) => {
      const out = [];
      for (const entry of entries) {
        out.push(entry.member);
        if (withScores) out.push(formatFloat(entry.score));
      }
      return out;
    };
    this.register(['ZRANGE', 'ZREVRANGE'], (db, args) => {
      assertArity('zrange', args, 3);
      return this.zrangeCommon(db, args, false);
    });
    this.handlers.set('ZREVRANGE', (db, args) => {
      assertArity('zrevrange', args, 3);
      const legacy = [...args];
      if (!legacy.some((a) => ['BYSCORE', 'BYLEX', 'REV'].includes(a.toUpperCase()))) {
        legacy.push('REV');
      }
      return this.zrangeCommon(db, legacy, true);
    });
    const byScore = (reverse) => (db, args) => {
      assertArity('zrangebyscore', args, 3);
      const transformed = reverse
        ? [args[0], args[1], args[2], 'BYSCORE', 'REV', ...args.slice(3)]
        : [args[0], args[1], args[2], 'BYSCORE', ...args.slice(3)];
      return this.zrangeCommon(db, transformed, reverse);
    };
    this.register(['ZRANGEBYSCORE'], byScore(false));
    this.register(['ZREVRANGEBYSCORE'], byScore(true));
    const byLex = (reverse) => (db, args) => {
      assertArity('zrangebylex', args, 3);
      const transformed = reverse
        ? [args[0], args[1], args[2], 'BYLEX', 'REV', ...args.slice(3)]
        : [args[0], args[1], args[2], 'BYLEX', ...args.slice(3)];
      return this.zrangeCommon(db, transformed, reverse);
    };
    this.register(['ZRANGEBYLEX'], byLex(false));
    this.register(['ZREVRANGEBYLEX'], byLex(true));
    this.register(['ZCOUNT'], (db, args) => {
      assertArity('zcount', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return 0;
      return entry.value.countByScore(parseScoreBound(args[1]), parseScoreBound(args[2]));
    });
    this.register(['ZLEXCOUNT'], (db, args) => {
      assertArity('zlexcount', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return 0;
      return entry.value.countByLex(parseLexBound(args[1]), parseLexBound(args[2]));
    });
    this.register(['ZINCRBY'], (db, args) => {
      assertArity('zincrby', args, 3, 3);
      const entry = this.ensure(db, args[0], ValueType.ZSet);
      const next = entry.value.incrementBy(args[2], parseFloatStrict(args[1]));
      this.dirty(db, args[0], 'zincrby');
      return formatFloat(next);
    });
    const popZ = (max) => (db, args) => {
      assertArity(max ? 'zpopmax' : 'zpopmin', args, 1, 2);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return [];
      const count = args.length === 2 ? parseInteger(args[1], { min: 0 }) : 1;
      const popped = max ? entry.value.popMax(count) : entry.value.popMin(count);
      if (popped.length > 0) {
        this.dirty(db, args[0], 'zrem');
        this.store.deleteIfEmpty(db, args[0]);
      }
      return formatZEntries(popped, true);
    };
    this.register(['ZPOPMIN'], popZ(false));
    this.register(['ZPOPMAX'], popZ(true));
    this.register(['BZPOPMIN', 'BZPOPMAX'], (db, args) => {
      assertArity('bzpopmin', args, 2);
      const timeout = parseFloatStrict(args[args.length - 1]);
      if (timeout < 0) throw new SyntaxErrorDb('timeout is negative');
      return null;
    });
    const zAlgebra = (operation) => (db, args) => {
      assertArity(`z${operation}`, args, 2);
      const numKeys = parseInteger(args[1], { min: 1 });
      const keys = args.slice(2, 2 + numKeys);
      if (keys.length < numKeys) throw new SyntaxErrorDb();
      let weights = keys.map(() => 1);
      let aggregate = 'SUM';
      let withScores = false;
      let i = 2 + numKeys;
      while (i < args.length) {
        const opt = args[i].toUpperCase();
        if (opt === 'WEIGHTS') {
          weights = args.slice(i + 1, i + 1 + numKeys).map(parseFloatStrict);
          i += 1 + numKeys;
        } else if (opt === 'AGGREGATE') {
          aggregate = args[i + 1].toUpperCase();
          i += 2;
        } else if (opt === 'WITHSCORES') {
          withScores = true;
          i += 1;
        } else throw new SyntaxErrorDb(`unknown option ${args[i]}`);
      }
      const result = combineZSets(keys.map((key, idx) => {
        const entry = this.entry(db, key, ValueType.ZSet);
        const plainEntry = entry || this.store.peek(db, key);
        if (plainEntry && plainEntry.type === ValueType.Set) {
          const asZ = new SortedSet();
          for (const member of plainEntry.value) asZ.add(member, 0);
          return { zset: asZ, weight: weights[idx] };
        }
        return { zset: entry ? entry.value : new SortedSet(), weight: weights[idx] };
      }), operation, aggregate);
      if (args[0] !== null && operation.endsWith('store')) {
        const dest = args[0];
        if (result.size === 0) {
          this.store.deleteEntry(db, dest, 'deleted');
          return 0;
        }
        this.store.replaceEntry(db, dest, ValueType.ZSet, result);
        this.dirty(db, dest, 'zadd');
        return result.size;
      }
      return formatZEntries(result.sortedEntries(), withScores);
    };
    this.register(['ZUNION'], (db, args) => zAlgebra('union')(db, [null, ...args]));
    this.register(['ZINTER'], (db, args) => zAlgebra('inter')(db, [null, ...args]));
    this.register(['ZDIFF'], (db, args) => zAlgebra('diff')(db, [null, ...args]));
    this.register(['ZUNIONSTORE'], zAlgebra('unionstore'));
    this.register(['ZINTERSTORE'], zAlgebra('interstore'));
    this.register(['ZDIFFSTORE'], zAlgebra('diffstore'));
    this.register(['ZINTERCARD'], (db, args) => {
      assertArity('zintercard', args, 2);
      const numKeys = parseInteger(args[0], { min: 1 });
      const keys = args.slice(1, 1 + numKeys);
      const opts = parseOptions(args, 1 + numKeys, { LIMIT: 1 });
      const sets = keys.map((key) => {
        const entry = this.entry(db, key, ValueType.ZSet);
        return entry ? new Set(entry.value.scores.keys()) : new Set();
      });
      const [first, ...rest] = sets;
      const count = [...first].filter((member) => rest.every((set) => set.has(member))).length;
      const limit = opts.LIMIT !== undefined ? parseInteger(opts.LIMIT, { min: 0 }) : 0;
      return limit > 0 ? Math.min(limit, count) : count;
    });
    this.register(['ZREMRANGEBYSCORE'], (db, args) => {
      assertArity('zremrangebyscore', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return 0;
      const removed = entry.value.removeRangeByScore(parseScoreBound(args[1]), parseScoreBound(args[2]));
      if (removed > 0) { this.dirty(db, args[0], 'zrem'); this.store.deleteIfEmpty(db, args[0]); }
      return removed;
    });
    this.register(['ZREMRANGEBYRANK'], (db, args) => {
      assertArity('zremrangebyrank', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return 0;
      const removed = entry.value.removeRangeByRank(parseInteger(args[1]), parseInteger(args[2]));
      if (removed > 0) { this.dirty(db, args[0], 'zrem'); this.store.deleteIfEmpty(db, args[0]); }
      return removed;
    });
    this.register(['ZREMRANGEBYLEX'], (db, args) => {
      assertArity('zremrangebylex', args, 3, 3);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry) return 0;
      const removed = entry.value.removeRangeByLex(parseLexBound(args[1]), parseLexBound(args[2]));
      if (removed > 0) { this.dirty(db, args[0], 'zrem'); this.store.deleteIfEmpty(db, args[0]); }
      return removed;
    });
    this.register(['ZSCAN'], (db, args) => {
      assertArity('zscan', args, 2);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      const cursor = parseInteger(args[1], { min: 0 });
      const opts = parseOptions(args, 2, { MATCH: 1, COUNT: 1 });
      const entries = entry ? entry.value.sortedEntries() : [];
      const count = opts.COUNT !== undefined ? parseInteger(opts.COUNT, { min: 1 }) : 10;
      const matched = [];
      let idx = cursor;
      let examined = 0;
      while (idx < entries.length && examined < count * 10) {
        const item = entries[idx];
        idx += 1;
        examined += 1;
        if (opts.MATCH && !globMatch(opts.MATCH, item.member)) continue;
        matched.push(item.member);
        matched.push(formatFloat(item.score));
        if (matched.length >= count * 2) break;
      }
      const next = idx >= entries.length ? 0 : idx;
      return [String(next), matched];
    });
    this.register(['ZRANDMEMBER'], (db, args) => {
      assertArity('zrandmember', args, 1);
      const entry = this.entry(db, args[0], ValueType.ZSet);
      if (!entry || entry.value.size === 0) return args.length > 1 ? [] : null;
      const entries = entry.value.sortedEntries();
      if (args.length === 1) return this.random.pick(entries).member;
      const count = parseInteger(args[1]);
      const withScores = args.length > 2 && args[2].toUpperCase() === 'WITHSCORES';
      const picked = count >= 0
        ? this.random.sample(entries, Math.min(count, entries.length))
        : Array.from({ length: -count }, () => this.random.pick(entries));
      return formatZEntries(picked, withScores);
    });
    this.register(['ZRANGESTORE'], (db, args) => {
      assertArity('zrangestore', args, 4);
      const result = this.zrangeCommon(db, args.slice(1), false, true);
      if (result.length === 0) {
        this.store.deleteEntry(db, args[0], 'deleted');
        return 0;
      }
      const zset = new SortedSet();
      for (const item of result) zset.add(item.member, item.score);
      this.store.replaceEntry(db, args[0], ValueType.ZSet, zset);
      return zset.size;
    });
  }
  zrangeCommon(db, args, legacyReverse = false, rawEntries = false) {
    const entry = this.entry(db, args[0], ValueType.ZSet);
    if (!entry) return [];
    let mode = 'rank';
    let reverse = legacyReverse;
    let withScores = false;
    let offset = 0;
    let count = -1;
    let i = 3;
    while (i < args.length) {
      const opt = args[i].toUpperCase();
      if (opt === 'BYSCORE') { mode = 'score'; i += 1; }
      else if (opt === 'BYLEX') { mode = 'lex'; i += 1; }
      else if (opt === 'REV') { reverse = true; i += 1; }
      else if (opt === 'WITHSCORES') { withScores = true; i += 1; }
      else if (opt === 'LIMIT') {
        if (i + 2 >= args.length) throw new SyntaxErrorDb('LIMIT requires offset and count');
        offset = parseInteger(args[i + 1]);
        count = parseInteger(args[i + 2]);
        i += 3;
      } else throw new SyntaxErrorDb(`unknown ZRANGE option ${args[i]}`);
    }
    let entries;
    if (mode === 'rank') {
      entries = entry.value.rangeByRank(parseInteger(args[1]), parseInteger(args[2]), reverse);
    } else if (mode === 'score') {
      const minBound = parseScoreBound(reverse ? args[2] : args[1]);
      const maxBound = parseScoreBound(reverse ? args[1] : args[2]);
      entries = entry.value.rangeByScore(minBound, maxBound, { reverse, offset, count });
    } else {
      const minBound = parseLexBound(reverse ? args[2] : args[1]);
      const maxBound = parseLexBound(reverse ? args[1] : args[2]);
      entries = entry.value.rangeByLex(minBound, maxBound, { reverse, offset, count });
    }
    if (rawEntries) return entries;
    const out = [];
    for (const item of entries) {
      out.push(item.member);
      if (withScores) out.push(formatFloat(item.score));
    }
    return out;
  }
  registerStreamCommands() {
    this.register(['XADD'], (db, args) => {
      assertArity('xadd', args, 4);
      let i = 1;
      let noMkStream = false;
      let maxLen = null;
      let minId = null;
      let approximate = false;
      let limit = null;
      while (i < args.length) {
        const opt = args[i].toUpperCase();
        if (opt === 'NOMKSTREAM') { noMkStream = true; i += 1; }
        else if (opt === 'MAXLEN' || opt === 'MINID') {
          let j = i + 1;
          if (args[j] === '~' || args[j] === '=') { approximate = args[j] === '~'; j += 1; }
          if (opt === 'MAXLEN') maxLen = parseInteger(args[j], { min: 0 });
          else minId = parseStreamId(args[j]);
          i = j + 1;
          if (args[i] && args[i].toUpperCase() === 'LIMIT') {
            limit = parseInteger(args[i + 1], { min: 0 });
            i += 2;
          }
        } else break;
      }
      if (i >= args.length) throw new SyntaxErrorDb('XADD requires an ID');
      const idText = args[i];
      const fieldArgs = args.slice(i + 1);
      if (fieldArgs.length === 0 || fieldArgs.length % 2 !== 0) throw new ArityError('xadd');
      const fields = new Map();
      for (let j = 0; j < fieldArgs.length; j += 2) fields.set(fieldArgs[j], fieldArgs[j + 1]);
      let entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) {
        if (noMkStream) return null;
        entry = this.ensure(db, args[0], ValueType.Stream);
      }
      const requested = parseStreamId(idText, { allowStar: true });
      const id = entry.value.add(requested, fields, this.store.now(), { maxLen, minId, approximate, limit });
      this.dirty(db, args[0], 'xadd');
      return id;
    });
    this.register(['XLEN'], (db, args) => {
      assertArity('xlen', args, 1, 1);
      const entry = this.entry(db, args[0], ValueType.Stream);
      return entry ? entry.value.length : 0;
    });
    const xrange = (reverse) => (db, args) => {
      assertArity(reverse ? 'xrevrange' : 'xrange', args, 3);
      const entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) return [];
      const opts = parseOptions(args, 3, { COUNT: 1 });
      const count = opts.COUNT !== undefined ? parseInteger(opts.COUNT, { min: 0 }) : -1;
      let startText = reverse ? args[2] : args[1];
      let endText = reverse ? args[1] : args[2];
      let exclusiveStart = false;
      let exclusiveEnd = false;
      if (startText.startsWith('(')) { exclusiveStart = true; startText = startText.slice(1); }
      if (endText.startsWith('(')) { exclusiveEnd = true; endText = endText.slice(1); }
      const start = parseStreamId(startText, { defaultSeq: 0 });
      const end = parseStreamId(endText, { defaultSeq: Number.MAX_SAFE_INTEGER });
      return entry.value.range(start, end, { count, reverse, exclusiveStart, exclusiveEnd }).map(entryToReply);
    };
    this.register(['XRANGE'], xrange(false));
    this.register(['XREVRANGE'], xrange(true));
    this.register(['XDEL'], (db, args) => {
      assertArity('xdel', args, 2);
      const entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) return 0;
      const deleted = entry.value.deleteIds(args.slice(1).map((id) => parseStreamId(id)));
      if (deleted > 0) this.dirty(db, args[0], 'xdel');
      return deleted;
    });
    this.register(['XTRIM'], (db, args) => {
      assertArity('xtrim', args, 3);
      const entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) return 0;
      const strategy = args[1].toUpperCase();
      let i = 2;
      let approximate = false;
      if (args[i] === '~' || args[i] === '=') { approximate = args[i] === '~'; i += 1; }
      let limit = null;
      if (args[i + 1] && args[i + 1].toUpperCase() === 'LIMIT') limit = parseInteger(args[i + 2], { min: 0 });
      let trimmed = 0;
      if (strategy === 'MAXLEN') trimmed = entry.value.trimMaxLen(parseInteger(args[i], { min: 0 }), approximate, limit);
      else if (strategy === 'MINID') trimmed = entry.value.trimMinId(parseStreamId(args[i]), approximate, limit);
      else throw new SyntaxErrorDb(`unknown XTRIM strategy ${args[1]}`);
      if (trimmed > 0) this.dirty(db, args[0], 'xtrim');
      return trimmed;
    });
    this.register(['XREAD'], (db, args) => {
      assertArity('xread', args, 3);
      let i = 0;
      let count = -1;
      while (i < args.length && args[i].toUpperCase() !== 'STREAMS') {
        const opt = args[i].toUpperCase();
        if (opt === 'COUNT') { count = parseInteger(args[i + 1], { min: 0 }); i += 2; }
        else if (opt === 'BLOCK') {
          const timeout = parseInteger(args[i + 1]);
          if (timeout < 0) throw new SyntaxErrorDb('timeout is negative');
          i += 2;
        } else throw new SyntaxErrorDb(`unknown XREAD option ${args[i]}`);
      }
      if (i >= args.length) throw new SyntaxErrorDb('XREAD requires STREAMS');
      const rest = args.slice(i + 1);
      if (rest.length === 0 || rest.length % 2 !== 0) throw new SyntaxErrorDb('Unbalanced XREAD list of streams');
      const half = rest.length / 2;
      const keys = rest.slice(0, half);
      const ids = rest.slice(half);
      const out = [];
      keys.forEach((key, idx) => {
        const entry = this.entry(db, key, ValueType.Stream);
        if (!entry) return;
        const fromId = ids[idx] === '$' ? entry.value.lastId : parseStreamId(ids[idx]);
        const entries = entry.value.readAfter(fromId, count);
        if (entries.length > 0) out.push([key, entries.map(entryToReply)]);
      });
      return out.length > 0 ? out : null;
    });
    this.register(['XGROUP'], (db, args) => {
      assertArity('xgroup', args, 2);
      const sub = args[0].toUpperCase();
      if (sub === 'CREATE') {
        assertArity('xgroup create', args, 4);
        const mkStream = args.slice(4).some((a) => a.toUpperCase() === 'MKSTREAM');
        let entry = this.entry(db, args[1], ValueType.Stream);
        if (!entry) {
          if (!mkStream) throw new SyntaxErrorDb('The XGROUP subcommand requires the key to exist');
          entry = this.ensure(db, args[1], ValueType.Stream);
        }
        entry.value.createGroup(args[2], args[3]);
        this.dirty(db, args[1], 'xadd');
        return ok();
      }
      if (sub === 'DESTROY') {
        assertArity('xgroup destroy', args, 3, 3);
        const entry = this.entry(db, args[1], ValueType.Stream);
        return entry ? entry.value.destroyGroup(args[2]) : 0;
      }
      if (sub === 'SETID') {
        assertArity('xgroup setid', args, 4);
        const entry = this.entry(db, args[1], ValueType.Stream);
        if (!entry) throw new NoSuchKeyError();
        let entriesRead = null;
        const idx = args.findIndex((a) => a.toUpperCase() === 'ENTRIESREAD');
        if (idx !== -1) entriesRead = parseInteger(args[idx + 1]);
        entry.value.setGroupId(args[2], args[3], entriesRead);
        return ok();
      }
      if (sub === 'CREATECONSUMER') {
        assertArity('xgroup createconsumer', args, 4, 4);
        const entry = this.entry(db, args[1], ValueType.Stream);
        if (!entry) throw new NoSuchKeyError();
        const group = entry.value.requireGroup(args[2], args[1]);
        const { created } = group.ensureConsumer(args[3], this.store.now());
        return created ? 1 : 0;
      }
      if (sub === 'DELCONSUMER') {
        assertArity('xgroup delconsumer', args, 4, 4);
        const entry = this.entry(db, args[1], ValueType.Stream);
        if (!entry) return 0;
        const group = entry.value.requireGroup(args[2], args[1]);
        return group.deleteConsumer(args[3]);
      }
      if (sub === 'HELP') return ['XGROUP CREATE key group id [MKSTREAM]', 'XGROUP DESTROY key group'];
      throw new SyntaxErrorDb(`unknown XGROUP subcommand ${args[0]}`);
    });
    this.register(['XREADGROUP'], (db, args) => {
      assertArity('xreadgroup', args, 6);
      let i = 0;
      let groupName = null;
      let consumerName = null;
      let count = -1;
      let noAck = false;
      while (i < args.length && args[i].toUpperCase() !== 'STREAMS') {
        const opt = args[i].toUpperCase();
        if (opt === 'GROUP') { groupName = args[i + 1]; consumerName = args[i + 2]; i += 3; }
        else if (opt === 'COUNT') { count = parseInteger(args[i + 1], { min: 0 }); i += 2; }
        else if (opt === 'BLOCK') { i += 2; }
        else if (opt === 'NOACK') { noAck = true; i += 1; }
        else throw new SyntaxErrorDb(`unknown XREADGROUP option ${args[i]}`);
      }
      if (!groupName || i >= args.length) throw new SyntaxErrorDb('XREADGROUP requires GROUP and STREAMS');
      const rest = args.slice(i + 1);
      if (rest.length === 0 || rest.length % 2 !== 0) throw new SyntaxErrorDb('Unbalanced XREADGROUP list of streams');
      const half = rest.length / 2;
      const keys = rest.slice(0, half);
      const ids = rest.slice(half);
      const out = [];
      keys.forEach((key, idx) => {
        const entry = this.entry(db, key, ValueType.Stream);
        if (!entry) {
          throw new SyntaxErrorDb(`No such key '${key}' or consumer group '${groupName}'`);
        }
        const entries = entry.value.readGroup(key, groupName, consumerName, ids[idx], {
          count, now: this.store.now(), noAck,
        });
        if (entries.length > 0 || ids[idx] !== '>') out.push([key, entries.map(entryToReply)]);
      });
      return out.length > 0 ? out : null;
    });
    this.register(['XACK'], (db, args) => {
      assertArity('xack', args, 3);
      const entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) return 0;
      return entry.value.ack(args[1], args.slice(2).map((id) => parseStreamId(id)), args[0]);
    });
    this.register(['XPENDING'], (db, args) => {
      assertArity('xpending', args, 2);
      const entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) return [0, null, null, []];
      if (args.length === 2) {
        const summary = entry.value.pendingSummary(args[1], args[0]);
        return [summary.count, summary.minId, summary.maxId,
          summary.consumers.map((consumer) => [consumer.name, String(consumer.count)])];
      }
      let i = 2;
      let idleMs = null;
      if (args[i].toUpperCase() === 'IDLE') { idleMs = parseInteger(args[i + 1], { min: 0 }); i += 2; }
      const start = parseStreamId(args[i] === '-' ? '0-0' : args[i].replace(/^\(/, ''));
      const end = parseStreamId(args[i + 1] === '+' ? '9999999999999-999999' : args[i + 1], {
        defaultSeq: Number.MAX_SAFE_INTEGER,
      });
      const count = parseInteger(args[i + 2], { min: 0 });
      const consumer = args[i + 3] ?? null;
      const rows = entry.value.pendingRange(args[1], start, end, count, {
        consumer, idleMs, now: this.store.now(),
      }, args[0]);
      return rows.map((row) => [row.id, row.consumer, row.idleMs, row.deliveryCount]);
    });
    this.register(['XCLAIM'], (db, args) => {
      assertArity('xclaim', args, 5);
      const entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) return [];
      const minIdle = parseInteger(args[3], { min: 0 });
      const ids = [];
      let justId = false;
      let force = false;
      for (const arg of args.slice(4)) {
        const upper = arg.toUpperCase();
        if (upper === 'JUSTID') justId = true;
        else if (upper === 'FORCE') force = true;
        else if (upper === 'IDLE' || upper === 'TIME' || upper === 'RETRYCOUNT') continue;
        else if (/^[0-9]+(-[0-9]+)?$/.test(arg)) ids.push(parseStreamId(arg));
      }
      const claimed = entry.value.claim(args[1], args[2], minIdle, ids, {
        now: this.store.now(), force, justId,
      }, args[0]);
      return justId ? claimed : claimed.map(entryToReply);
    });
    this.register(['XAUTOCLAIM'], (db, args) => {
      assertArity('xautoclaim', args, 5);
      const entry = this.entry(db, args[0], ValueType.Stream);
      if (!entry) return ['0-0', [], []];
      const opts = parseOptions(args, 5, { COUNT: 1, JUSTID: 0 });
      const result = entry.value.autoClaim(args[1], args[2], parseInteger(args[3], { min: 0 }),
        parseStreamId(args[4]), {
          count: opts.COUNT !== undefined ? parseInteger(opts.COUNT, { min: 1 }) : 100,
          now: this.store.now(),
          justId: Boolean(opts.JUSTID),
        }, args[0]);
      return [result.cursor, opts.JUSTID ? result.claimed : result.claimed.map(entryToReply), result.deleted];
    });
    this.register(['XINFO'], (db, args) => {
      assertArity('xinfo', args, 2);
      const sub = args[0].toUpperCase();
      const entry = this.entry(db, args[1], ValueType.Stream);
      if (!entry) throw new NoSuchKeyError();
      if (sub === 'STREAM') {
        const info = entry.value.info();
        const flat = [];
        for (const [key, value] of Object.entries(info)) {
          flat.push(key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`));
          if (key === 'firstEntry' || key === 'lastEntry') flat.push(value ? entryToReply(value) : null);
          else flat.push(value);
        }
        if (args.slice(2).some((a) => a.toUpperCase() === 'FULL')) {
          flat.push('entries');
          flat.push(entry.value.entries.map(entryToReply));
          flat.push('groups');
          flat.push(entry.value.groupInfo().map((group) => Object.entries(group).flat()));
        }
        return flat;
      }
      if (sub === 'GROUPS') {
        return entry.value.groupInfo().map((group) => [
          'name', group.name, 'consumers', group.consumers, 'pending', group.pending,
          'last-delivered-id', group.lastDeliveredId, 'entries-read', group.entriesRead, 'lag', group.lag,
        ]);
      }
      if (sub === 'CONSUMERS') {
        assertArity('xinfo consumers', args, 3, 3);
        return entry.value.consumerInfo(args[2], args[1]).map((consumer) => [
          'name', consumer.name, 'pending', consumer.pending,
          'idle', consumer.idleMs, 'inactive', consumer.inactiveMs,
        ]);
      }
      throw new SyntaxErrorDb(`unknown XINFO subcommand ${args[0]}`);
    });
  }
  registerHllGeoCommands() {
    this.register(['PFADD'], (db, args) => {
      assertArity('pfadd', args, 1);
      let entry = this.store.peek(db, args[0]);
      if (entry && entry.type !== ValueType.Hll && entry.type !== ValueType.String) {
        throw new WrongTypeError(entry.type);
      }
      if (!entry || entry.type === ValueType.String) {
        entry = this.store.replaceEntry(db, args[0], ValueType.Hll, new HyperLogLog());
      }
      let changed = 0;
      for (const element of args.slice(1)) changed = Math.max(changed, entry.value.add(element));
      if (changed > 0) this.dirty(db, args[0], 'set');
      return changed;
    });
    this.register(['PFCOUNT'], (db, args) => {
      assertArity('pfcount', args, 1);
      if (args.length === 1) {
        const entry = this.store.peek(db, args[0]);
        if (!entry) return 0;
        if (entry.type !== ValueType.Hll) throw new WrongTypeError(entry.type);
        return entry.value.estimate();
      }
      const merged = new HyperLogLog();
      for (const key of args) {
        const entry = this.store.peek(db, key);
        if (!entry) continue;
        if (entry.type !== ValueType.Hll) throw new WrongTypeError(entry.type);
        merged.merge(entry.value);
      }
      return merged.estimate();
    });
    this.register(['PFMERGE'], (db, args) => {
      assertArity('pfmerge', args, 1);
      const merged = new HyperLogLog();
      for (const key of args.slice(1)) {
        const entry = this.store.peek(db, key);
        if (!entry) continue;
        if (entry.type !== ValueType.Hll) throw new WrongTypeError(entry.type);
        merged.merge(entry.value);
      }
      const dest = this.store.peek(db, args[0]);
      if (dest && dest.type === ValueType.Hll) merged.merge(dest.value);
      this.store.replaceEntry(db, args[0], ValueType.Hll, merged);
      this.dirty(db, args[0], 'set');
      return ok();
    });
    this.register(['GEOADD'], (db, args) => {
      assertArity('geoadd', args, 4);
      let i = 1;
      const flags = { nx: false, xx: false, ch: false };
      while (i < args.length && ['NX', 'XX', 'CH'].includes(args[i].toUpperCase())) {
        flags[args[i].toLowerCase()] = true;
        i += 1;
      }
      const rest = args.slice(i);
      if (rest.length === 0 || rest.length % 3 !== 0) throw new SyntaxErrorDb();
      const entry = this.ensure(db, args[0], ValueType.Geo);
      let added = 0;
      let changed = 0;
      for (let j = 0; j < rest.length; j += 3) {
        const result = entry.value.add(rest[j + 2], parseFloatStrict(rest[j]), parseFloatStrict(rest[j + 1]), flags);
        if (result.added) added += 1;
        if (result.changed) changed += 1;
      }
      if (changed > 0) this.dirty(db, args[0], 'zadd');
      return flags.ch ? changed : added;
    });
    this.register(['GEOPOS'], (db, args) => {
      assertArity('geopos', args, 2);
      const entry = this.entry(db, args[0], ValueType.Geo);
      return args.slice(1).map((member) => {
        const pos = entry ? entry.value.position(member) : null;
        return pos ? [formatFloat(pos.longitude), formatFloat(pos.latitude)] : null;
      });
    });
    this.register(['GEODIST'], (db, args) => {
      assertArity('geodist', args, 3, 4);
      const entry = this.entry(db, args[0], ValueType.Geo);
      if (!entry) return null;
      const meters = entry.value.distance(args[1], args[2]);
      if (meters === null) return null;
      const unit = (args[3] || 'm').toLowerCase();
      const divisors = { m: 1, km: 1000, mi: 1609.344, ft: 0.3048 };
      if (!(unit in divisors)) throw new SyntaxErrorDb(`unsupported unit provided. please use M, KM, FT, MI`);
      return formatFloat(meters / divisors[unit]);
    });
    this.register(['GEOHASH'], (db, args) => {
      assertArity('geohash', args, 2);
      const entry = this.entry(db, args[0], ValueType.Geo);
      return args.slice(1).map((member) => (entry ? entry.value.hashOf(member) : null));
    });
    const geoSearch = (db, args, byMemberOnly) => {
      assertArity('geosearch', args, 1);
      const entry = this.entry(db, args[0], ValueType.Geo);
      if (!entry) return [];
      let longitude = null;
      let latitude = null;
      let radiusMeters = null;
      let widthMeters = null;
      let heightMeters = null;
      let count = -1;
      let order = null;
      let withCoord = false;
      let withDist = false;
      let withHash = false;
      let storeKey = null;
      let storeDist = false;
      const unitToMeters = (value, unit) => {
        const multipliers = { m: 1, km: 1000, mi: 1609.344, ft: 0.3048 };
        const key = String(unit).toLowerCase();
        if (!(key in multipliers)) throw new SyntaxErrorDb('unsupported unit provided. please use M, KM, FT, MI');
        return value * multipliers[key];
      };
      let i = 1;
      if (byMemberOnly) {
        const pos = entry.value.position(args[1]);
        if (!pos) throw new SyntaxErrorDb('could not decode requested zset member');
        longitude = pos.longitude;
        latitude = pos.latitude;
        radiusMeters = unitToMeters(parseFloatStrict(args[2]), args[3]);
        i = 4;
      }
      while (i < args.length) {
        const opt = args[i].toUpperCase();
        if (opt === 'FROMMEMBER') {
          const pos = entry.value.position(args[i + 1]);
          if (!pos) throw new SyntaxErrorDb('could not decode requested zset member');
          longitude = pos.longitude; latitude = pos.latitude; i += 2;
        } else if (opt === 'FROMLONLAT') {
          longitude = parseFloatStrict(args[i + 1]); latitude = parseFloatStrict(args[i + 2]); i += 3;
        } else if (opt === 'BYRADIUS') {
          radiusMeters = unitToMeters(parseFloatStrict(args[i + 1]), args[i + 2]); i += 3;
        } else if (opt === 'BYBOX') {
          widthMeters = unitToMeters(parseFloatStrict(args[i + 1]), args[i + 3]);
          heightMeters = unitToMeters(parseFloatStrict(args[i + 2]), args[i + 3]);
          i += 4;
        } else if (opt === 'ASC' || opt === 'DESC') { order = opt; i += 1; }
        else if (opt === 'COUNT') {
          count = parseInteger(args[i + 1], { min: 0 });
          i += 2;
          if (args[i] && args[i].toUpperCase() === 'ANY') i += 1;
        } else if (opt === 'WITHCOORD') { withCoord = true; i += 1; }
        else if (opt === 'WITHDIST') { withDist = true; i += 1; }
        else if (opt === 'WITHHASH') { withHash = true; i += 1; }
        else if (opt === 'STORE') { storeKey = args[i + 1]; i += 2; }
        else if (opt === 'STOREDIST') { storeKey = args[i + 1]; storeDist = true; i += 2; }
        else throw new SyntaxErrorDb(`unknown GEOSEARCH option ${args[i]}`);
      }
      if (longitude === null || (radiusMeters === null && widthMeters === null)) throw new SyntaxErrorDb();
      const results = entry.value.search({
        longitude, latitude, radiusMeters, widthMeters, heightMeters, count, order,
      });
      if (storeKey !== null) {
        if (results.length === 0) {
          this.store.deleteEntry(db, storeKey, 'deleted');
          return 0;
        }
        const zset = new SortedSet();
        for (const result of results) {
          zset.add(result.member, storeDist ? result.distance : 0);
        }
        this.store.replaceEntry(db, storeKey, ValueType.ZSet, zset);
        return results.length;
      }
      if (!withCoord && !withDist && !withHash) return results.map((result) => result.member);
      return results.map((result) => {
        const row = [result.member];
        if (withDist) row.push(formatFloat(result.distance));
        if (withHash) row.push(result.hash);
        if (withCoord) row.push([formatFloat(result.longitude), formatFloat(result.latitude)]);
        return row;
      });
    };
    this.register(['GEOSEARCH'], (db, args) => geoSearch(db, args, false));
    this.register(['GEOSEARCHSTORE'], (db, args) => {
      assertArity('geosearchstore', args, 2);
      const transformed = [args[1], ...args.slice(2), 'STORE', args[0]];
      return geoSearch(db, transformed, false);
    });
    this.register(['GEORADIUS'], (db, args) => {
      assertArity('georadius', args, 5);
      const transformed = [args[0], 'FROMLONLAT', args[1], args[2], 'BYRADIUS', args[3], args[4], ...args.slice(5)];
      return geoSearch(db, transformed, false);
    });
    this.register(['GEORADIUSBYMEMBER'], (db, args) => {
      assertArity('georadiusbymember', args, 4);
      const transformed = [args[0], 'FROMMEMBER', args[1], 'BYRADIUS', args[2], args[3], ...args.slice(4)];
      return geoSearch(db, transformed, false);
    });
  }
  registerSortCommand() {
    this.register(['SORT', 'SORT_RO'], (db, args) => {
      assertArity('sort', args, 1);
      const entry = this.store.peek(db, args[0]);
      if (!entry) return [];
      let members;
      if (entry.type === ValueType.List) members = entry.value.toArray();
      else if (entry.type === ValueType.Set) members = [...entry.value];
      else if (entry.type === ValueType.ZSet) members = entry.value.sortedEntries().map((item) => item.member);
      else throw new WrongTypeError(entry.type);
      let alpha = false;
      let descending = false;
      let offset = 0;
      let count = -1;
      let storeKey = null;
      const getPatterns = [];
      let byPattern = null;
      let i = 1;
      while (i < args.length) {
        const opt = args[i].toUpperCase();
        if (opt === 'ALPHA') { alpha = true; i += 1; }
        else if (opt === 'DESC') { descending = true; i += 1; }
        else if (opt === 'ASC') { descending = false; i += 1; }
        else if (opt === 'LIMIT') { offset = parseInteger(args[i + 1]); count = parseInteger(args[i + 2]); i += 3; }
        else if (opt === 'STORE') { storeKey = args[i + 1]; i += 2; }
        else if (opt === 'GET') { getPatterns.push(args[i + 1]); i += 2; }
        else if (opt === 'BY') { byPattern = args[i + 1]; i += 2; }
        else throw new SyntaxErrorDb(`unknown SORT option ${args[i]}`);
      }
      const weightOf = (member) => {
        if (!byPattern) return member;
        if (byPattern === 'nosort') return 0;
        const key = byPattern.replace('*', member);
        const hashField = key.includes('->') ? key.split('->') : null;
        if (hashField) {
          const hashEntry = this.store.peek(db, hashField[0]);
          return hashEntry && hashEntry.type === ValueType.Hash ? (hashEntry.value.get(hashField[1]) ?? null) : null;
        }
        const weightEntry = this.store.peek(db, key);
        return weightEntry && weightEntry.type === ValueType.String ? weightEntry.value : null;
      };
      if (byPattern !== 'nosort') {
        members.sort((a, b) => {
          const wa = weightOf(a);
          const wb = weightOf(b);
          if (alpha || Number.isNaN(Number(wa)) || Number.isNaN(Number(wb))) {
            return String(wa ?? '').localeCompare(String(wb ?? ''));
          }
          return Number(wa ?? 0) - Number(wb ?? 0);
        });
      }
      if (descending) members.reverse();
      if (offset > 0 || count >= 0) {
        members = members.slice(offset, count >= 0 ? offset + count : undefined);
      }
      if (storeKey !== null) {
        if (members.length === 0) {
          this.store.deleteEntry(db, storeKey, 'deleted');
          return 0;
        }
        this.store.replaceEntry(db, storeKey, ValueType.List, new Deque(members));
        return members.length;
      }
      if (getPatterns.length === 0) return members;
      const out = [];
      for (const member of members) {
        for (const pattern of getPatterns) {
          if (pattern === '#') { out.push(member); continue; }
          const key = pattern.replace('*', member);
          if (key.includes('->')) {
            const [hashKey, field] = key.split('->');
            const hashEntry = this.store.peek(db, hashKey);
            out.push(hashEntry && hashEntry.type === ValueType.Hash ? (hashEntry.value.get(field) ?? null) : null);
          } else {
            const valueEntry = this.store.peek(db, key);
            out.push(valueEntry && valueEntry.type === ValueType.String ? valueEntry.value : null);
          }
        }
      }
      return out;
    });
  }
}
function combineZSets(inputs, operation, aggregate) {
  const result = new SortedSet();
  const baseOperation = operation.replace('store', '');
  if (inputs.length === 0) return result;
  const memberScores = new Map();
  inputs.forEach(({ zset, weight }, inputIndex) => {
    for (const [member, score] of zset.scores) {
      if (!memberScores.has(member)) memberScores.set(member, new Array(inputs.length).fill(null));
      memberScores.get(member)[inputIndex] = score * weight;
    }
  });
  for (const [member, scores] of memberScores) {
    const present = scores.filter((score) => score !== null);
    if (baseOperation === 'inter' && present.length < inputs.length) continue;
    if (baseOperation === 'diff' && scores[0] === null) continue;
    if (baseOperation === 'diff' && present.length > 1) continue;
    let combined;
    if (aggregate === 'MIN') combined = Math.min(...present);
    else if (aggregate === 'MAX') combined = Math.max(...present);
    else combined = present.reduce((sum, score) => sum + score, 0);
    result.add(member, combined);
  }
  return result;
}
function longestCommonSubsequence(a, b) {
  const rows = a.length;
  const cols = b.length;
  const dp = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  let out = '';
  while (i < rows && j < cols) {
    if (a[i] === b[j]) { out += a[i]; i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1;
    else j += 1;
  }
  return out;
}
function lcsMatches(a, b) {
  const rows = a.length;
  const cols = b.length;
  const dp = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const matches = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (a[i] === b[j]) {
      matches.push([[i, i], [j, j]]);
      i += 1; j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1;
    else j += 1;
  }
  return matches;
}
export function describeCommand(name) {
  const upper = String(name).toUpperCase();
  return {
    name: upper.toLowerCase(),
    arity: -1,
    flags: WRITE_COMMANDS.has(upper) ? ['write'] : ['readonly'],
    firstKey: 1, lastKey: 1, step: 1,
  };
}
export { encodingFor, valueSize, normalizeIndex, inScoreRange, GeoIndex };
