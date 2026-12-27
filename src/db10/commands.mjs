import {
  SimpleString, RedisError, RespDouble, RespMap, RespSet, OK, QUEUED, PONG,
  wrongType, syntaxError, arityError, notInteger, notFloat,
} from "./resp.mjs";
import {
  parseIntStrict, parseFloatStrict, formatFloat, globMatch, defaultRng,
  normalizeRange, parseRangeSpec, closestMatch, parseMemorySize, humanBytes, clamp,
} from "./util.mjs";
import {
  Deque, SortedSet, StreamLog, HyperLogLog, parseStreamId, formatStreamId,
  compareStreamId, setUnion, setInter, setDiff, hashToFlat,
} from "./structures.mjs";
import { dumpEntry, restoreEntry } from "./persistence.mjs";
import { keySlot } from "./cluster.mjs";
export const COMMANDS = new Map();
function def(name, arity, flags, handler, summary = "") {
  COMMANDS.set(name, { name, arity, flags: new Set(flags), handler, summary });
}
function db(ctx) { return ctx.server.keyspace.db(ctx.session.dbIndex); }
function now(ctx) { return ctx.now ?? Date.now(); }
function intArg(v) {
  const n = parseIntStrict(v);
  if (n === null) throw notInteger();
  return n;
}
function floatArg(v) {
  const n = parseFloatStrict(v);
  if (n === null || Number.isNaN(n)) throw notFloat();
  return n;
}
function entry(ctx, key, type = null, create = null) {
  const database = db(ctx);
  let e = database.lookup(key, { now: now(ctx) });
  if (!e) {
    if (create) {
      e = database.set(key, create.type, create.make(), { now: now(ctx) });
      return e;
    }
    return null;
  }
  if (type && e.type !== type) throw wrongType();
  return e;
}
function stringEntry(ctx, key) {
  const e = entry(ctx, key);
  if (e && e.type !== "string" && e.type !== "hll") throw wrongType();
  return e;
}
function ensureEmptyCleanup(ctx, key, e) {
  const empty =
    (e.type === "hash" && e.value.size === 0) ||
    (e.type === "set" && e.value.size === 0) ||
    (e.type === "list" && e.value.length === 0) ||
    (e.type === "zset" && e.value.size === 0);
  if (empty) {
    db(ctx).deleteRaw(key);
    return true;
  }
  return false;
}
function touchWrite(ctx, key, e, event) {
  db(ctx).updateInPlace(key, e, event);
  ensureEmptyCleanup(ctx, key, e);
}
function parseExpireOptions(args, start) {
  const opts = {};
  for (let i = start; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "NX") opts.nx = true;
    else if (opt === "XX") opts.xx = true;
    else if (opt === "GT") opts.gt = true;
    else if (opt === "LT") opts.lt = true;
    else throw syntaxError();
  }
  if (opts.nx && (opts.xx || opts.gt || opts.lt)) throw syntaxError();
  if (opts.gt && opts.lt) throw syntaxError();
  return opts;
}
def("PING", -1, ["fast", "readonly"], (ctx, args) => {
  if (args.length === 1) return ctx.session.channels.size || ctx.session.patterns.size ? ["pong", ""] : PONG;
  if (args.length === 2) return ctx.session.channels.size || ctx.session.patterns.size ? ["pong", args[1]] : args[1];
  throw arityError("ping");
}, "Ping the server");
def("ECHO", 2, ["fast", "readonly"], (ctx, args) => args[1], "Echo the given string");
def("QUIT", 1, ["fast"], (ctx) => { ctx.session.closed = true; return OK; }, "Close the connection");
def("RESET", 1, ["fast"], (ctx) => {
  ctx.server.pubsub.unsubscribeAll(ctx.session);
  ctx.session.dbIndex = 0;
  ctx.session.multi = { active: false, queue: [], error: false };
  ctx.session.watching.clear();
  ctx.session.proto = 2;
  ctx.session.name = null;
  if (ctx.server.config.requirepass) ctx.session.authenticated = false;
  return new SimpleString("RESET");
}, "Reset the connection state");
def("AUTH", -2, ["fast", "noscript", "loading", "stale"], (ctx, args) => {
  let user = "default";
  let pass;
  if (args.length === 2) pass = args[1];
  else if (args.length === 3) { user = args[1]; pass = args[2]; }
  else throw arityError("auth");
  const record = ctx.server.aclUsers.get(user);
  if (!record || !record.enabled) {
    return new RedisError("WRONGPASS invalid username-password pair or user is disabled.");
  }
  if (record.password !== null && record.password !== pass) {
    ctx.server.stats.authFailures++;
    return new RedisError("WRONGPASS invalid username-password pair or user is disabled.");
  }
  ctx.session.authenticated = true;
  ctx.session.user = user;
  return OK;
}, "Authenticate to the server");
def("HELLO", -1, ["fast", "noscript"], (ctx, args) => {
  let proto = 2;
  let i = 1;
  if (i < args.length && /^\d+$/.test(args[i])) {
    proto = intArg(args[i++]);
    if (proto !== 2 && proto !== 3) return new RedisError("NOPROTO unsupported protocol version");
  }
  while (i < args.length) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "AUTH") {
      if (i + 2 >= args.length && i + 1 >= args.length) throw syntaxError();
      if (i + 2 < args.length && ctx.server.aclUsers.has(args[i + 1])) {
        const reply = COMMANDS.get("AUTH").handler(ctx, ["AUTH", args[i + 1], args[i + 2]]);
        if (reply instanceof RedisError) return reply;
        i += 3;
      } else {
        const reply = COMMANDS.get("AUTH").handler(ctx, ["AUTH", args[i + 1]]);
        if (reply instanceof RedisError) return reply;
        i += 2;
      }
    } else if (opt === "SETNAME") {
      ctx.session.name = args[i + 1];
      i += 2;
    } else throw syntaxError();
  }
  ctx.session.proto = proto;
  const info = new RespMap([
    ["server", "pawdb"],
    ["version", ctx.server.version],
    ["proto", proto],
    ["id", ctx.session.id],
    ["mode", ctx.server.cluster.enabled ? "cluster" : "standalone"],
    ["role", ctx.server.replication.isMaster ? "master" : "slave"],
    ["modules", []],
  ]);
  return proto >= 3 ? info : [...info.entries()].flat();
}, "Handshake with the server");
def("SELECT", 2, ["fast", "noscript"], (ctx, args) => {
  const index = intArg(args[1]);
  if (!ctx.server.keyspace.db(index)) return new RedisError("ERR DB index is out of range");
  ctx.session.dbIndex = index;
  return OK;
}, "Change the selected database");
def("DBSIZE", 1, ["fast", "readonly"], (ctx) => db(ctx).size, "Return the number of keys in the selected database");
def("FLUSHDB", -1, ["write"], (ctx, args) => {
  if (args.length > 2) throw arityError("flushdb");
  if (args.length === 2 && !["ASYNC", "SYNC"].includes(String(args[1]).toUpperCase())) throw syntaxError();
  db(ctx).flush();
  return OK;
}, "Remove all keys from the current database");
def("FLUSHALL", -1, ["write"], (ctx, args) => {
  if (args.length > 2) throw arityError("flushall");
  if (args.length === 2 && !["ASYNC", "SYNC"].includes(String(args[1]).toUpperCase())) throw syntaxError();
  ctx.server.keyspace.flushAll();
  ctx.server.pubsub.publish("__keyevent@0__:flushall", "");
  return OK;
}, "Remove all keys from all databases");
def("DEL", -2, ["write", "key"], (ctx, args) => {
  let n = 0;
  for (const key of args.slice(1)) if (db(ctx).delete(key, now(ctx))) n++;
  return n;
}, "Delete a key");
def("UNLINK", -2, ["write", "key", "fast"], (ctx, args) => {
  let n = 0;
  for (const key of args.slice(1)) if (db(ctx).delete(key, now(ctx))) n++;
  return n;
}, "Delete a key asynchronously");
def("EXISTS", -2, ["readonly", "key", "fast"], (ctx, args) => {
  let n = 0;
  for (const key of args.slice(1)) if (db(ctx).exists(key, now(ctx))) n++;
  return n;
}, "Determine if a key exists");
def("TYPE", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const t = db(ctx).typeOf(args[1], now(ctx));
  return new SimpleString(t === "hll" ? "string" : t);
}, "Determine the type stored at key");
def("KEYS", 2, ["readonly", "key"], (ctx, args) => db(ctx).keys(args[1], now(ctx)), "Find all keys matching the given pattern");
def("SCAN", -2, ["readonly"], (ctx, args) => {
  const cursor = intArg(args[1]);
  const opts = { now: now(ctx) };
  for (let i = 2; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "MATCH") opts.match = args[++i];
    else if (opt === "COUNT") opts.count = intArg(args[++i]);
    else if (opt === "TYPE") opts.type = args[++i];
    else throw syntaxError();
  }
  const result = db(ctx).scan(cursor, opts);
  return [String(result.cursor), result.keys];
}, "Incrementally iterate the keys space");
def("RANDOMKEY", 1, ["readonly"], (ctx) => db(ctx).randomKey(now(ctx)), "Return a random key from the keyspace");
def("RENAME", 3, ["write", "key"], (ctx, args) => {
  const result = db(ctx).rename(args[1], args[2], false, now(ctx));
  if (result === null) return new RedisError("ERR no such key");
  return OK;
}, "Rename a key");
def("RENAMENX", 3, ["write", "key"], (ctx, args) => {
  const result = db(ctx).rename(args[1], args[2], true, now(ctx));
  if (result === null) return new RedisError("ERR no such key");
  return result ? 1 : 0;
}, "Rename a key, only if the new key does not exist");
def("COPY", -3, ["write", "key"], (ctx, args) => {
  let targetDb = db(ctx);
  let replace = false;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "DB") {
      const index = intArg(args[++i]);
      targetDb = ctx.server.keyspace.db(index);
      if (!targetDb) return new RedisError("ERR DB index is out of range");
    } else if (opt === "REPLACE") replace = true;
    else throw syntaxError();
  }
  return db(ctx).copyKey(args[1], args[2], targetDb, replace, now(ctx));
}, "Copy a key");
def("MOVE", 3, ["write", "key"], (ctx, args) => {
  const index = intArg(args[2]);
  const target = ctx.server.keyspace.db(index);
  if (!target) return new RedisError("ERR DB index is out of range");
  if (index === ctx.session.dbIndex) return new RedisError("ERR source and destination objects are the same");
  return db(ctx).moveKey(args[1], target, now(ctx));
}, "Move a key to another database");
def("TOUCH", -2, ["readonly", "key", "fast"], (ctx, args) => {
  let n = 0;
  for (const key of args.slice(1)) if (entry(ctx, key)) n++;
  return n;
}, "Alters the last access time of a key");
def("EXPIRE", -3, ["write", "key", "fast"], (ctx, args) => expireGeneric(ctx, args, 1000, false), "Set a key's time to live in seconds");
def("PEXPIRE", -3, ["write", "key", "fast"], (ctx, args) => expireGeneric(ctx, args, 1, false), "Set a key's time to live in milliseconds");
def("EXPIREAT", -3, ["write", "key", "fast"], (ctx, args) => expireGeneric(ctx, args, 1000, true), "Set the expiration for a key as a UNIX timestamp");
def("PEXPIREAT", -3, ["write", "key", "fast"], (ctx, args) => expireGeneric(ctx, args, 1, true), "Set the expiration for a key as a UNIX timestamp in milliseconds");
function expireGeneric(ctx, args, multiplier, absolute) {
  const value = intArg(args[2]);
  const opts = parseExpireOptions(args, 3);
  const expireAt = absolute ? value * multiplier : now(ctx) + value * multiplier;
  const result = db(ctx).setExpire(args[1], expireAt, { ...opts, now: now(ctx) });
  if (result) ctx.propagateArgs = ["PEXPIREAT", args[1], String(expireAt)];
  return result;
}
def("TTL", 2, ["readonly", "key", "fast"], (ctx, args) => db(ctx).ttl(args[1], now(ctx), false), "Get the time to live for a key");
def("PTTL", 2, ["readonly", "key", "fast"], (ctx, args) => db(ctx).ttl(args[1], now(ctx), true), "Get the time to live for a key in milliseconds");
def("EXPIRETIME", 2, ["readonly", "key", "fast"], (ctx, args) => db(ctx).expireTime(args[1], now(ctx), false), "Get the expiration Unix timestamp for a key");
def("PEXPIRETIME", 2, ["readonly", "key", "fast"], (ctx, args) => db(ctx).expireTime(args[1], now(ctx), true), "Get the expiration Unix timestamp for a key in milliseconds");
def("PERSIST", 2, ["write", "key", "fast"], (ctx, args) => db(ctx).persist(args[1], now(ctx)), "Remove the expiration from a key");
def("OBJECT", -3, ["readonly", "key"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "HELP") return ["OBJECT <subcommand> [<arg> [value] [opt] ...]", "ENCODING <key>", "FREQ <key>", "IDLETIME <key>", "REFCOUNT <key>"];
  if (args.length !== 3) throw arityError("object");
  const info = db(ctx).objectInfo(args[2], now(ctx));
  if (!info) return null;
  if (sub === "ENCODING") return info.encoding;
  if (sub === "REFCOUNT") return info.refcount;
  if (sub === "IDLETIME") return info.idletime;
  if (sub === "FREQ") return info.freq;
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try OBJECT HELP.`);
}, "Inspect the internals of Redis objects");
def("DUMP", 2, ["readonly", "key"], (ctx, args) => {
  const payload = dumpEntry(db(ctx), args[1], now(ctx));
  return payload ? payload.toString("binary") : null;
}, "Return a serialized version of the value stored at the specified key");
def("RESTORE", -4, ["write", "key"], (ctx, args) => {
  const ttl = intArg(args[2]);
  let replace = false;
  let absttl = false;
  let idleTime = null;
  let freq = null;
  for (let i = 4; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "REPLACE") replace = true;
    else if (opt === "ABSTTL") absttl = true;
    else if (opt === "IDLETIME") idleTime = intArg(args[++i]);
    else if (opt === "FREQ") freq = intArg(args[++i]);
    else throw syntaxError();
  }
  if (db(ctx).exists(args[1], now(ctx)) && !replace) return new RedisError("BUSYKEY Target key name already exists.");
  let restored;
  try {
    restored = restoreEntry(Buffer.from(String(args[3]), "binary"));
  } catch {
    return new RedisError("ERR DUMP payload version or checksum are wrong");
  }
  const expireAt = ttl === 0 ? null : absttl ? ttl : now(ctx) + ttl;
  const e = db(ctx).set(args[1], restored.type, restored.value, { now: now(ctx), expireAt, event: "restore" });
  if (idleTime !== null) e.lastAccess = now(ctx) - idleTime * 1000;
  if (freq !== null) e.lfuCounter = clamp(freq, 0, 255);
  return OK;
}, "Create a key using the provided serialized value");
def("SORT", -2, ["write", "key"], (ctx, args) => sortCommand(ctx, args), "Sort the elements in a list, set or sorted set");
def("SORT_RO", -2, ["readonly", "key"], (ctx, args) => sortCommand(ctx, args, true), "Sort the elements in a list, set or sorted set (read-only)");
function sortCommand(ctx, args, readOnly = false) {
  const e = entry(ctx, args[1]);
  if (!e) return [];
  let items;
  if (e.type === "list") items = e.value.toArray();
  else if (e.type === "set") items = [...e.value];
  else if (e.type === "zset") items = e.value.entries().map(([m]) => m);
  else throw wrongType();
  let byPattern = null;
  let limitOffset = 0;
  let limitCount = -1;
  const getPatterns = [];
  let desc = false;
  let alpha = false;
  let storeKey = null;
  for (let i = 2; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "BY") byPattern = args[++i];
    else if (opt === "LIMIT") { limitOffset = intArg(args[++i]); limitCount = intArg(args[++i]); }
    else if (opt === "GET") getPatterns.push(args[++i]);
    else if (opt === "ASC") desc = false;
    else if (opt === "DESC") desc = true;
    else if (opt === "ALPHA") alpha = true;
    else if (opt === "STORE") {
      if (readOnly) throw syntaxError();
      storeKey = args[++i];
    } else throw syntaxError();
  }
  const weightOf = (item) => {
    if (!byPattern) return item;
    if (byPattern === "nosort") return 0;
    const key = byPattern.replace("*", item);
    const hashField = key.includes("->") ? key.split("->") : null;
    if (hashField) {
      const he = entry(ctx, hashField[0], "hash");
      return he ? he.value.get(hashField[1]) ?? null : null;
    }
    const se = stringEntry(ctx, key);
    return se ? String(se.value) : null;
  };
  if (byPattern !== "nosort") {
    items.sort((a, b) => {
      const wa = weightOf(a);
      const wb = weightOf(b);
      let cmp;
      if (alpha || Number.isNaN(Number(wa)) || Number.isNaN(Number(wb))) {
        cmp = String(wa ?? "") < String(wb ?? "") ? -1 : String(wa ?? "") > String(wb ?? "") ? 1 : 0;
      } else cmp = Number(wa) - Number(wb);
      return desc ? -cmp : cmp;
    });
  } else if (desc) items.reverse();
  if (limitOffset > 0 || limitCount >= 0) {
    items = items.slice(limitOffset, limitCount >= 0 ? limitOffset + limitCount : undefined);
  }
  let result = items;
  if (getPatterns.length) {
    result = [];
    for (const item of items) {
      for (const pattern of getPatterns) {
        if (pattern === "#") { result.push(item); continue; }
        const key = pattern.replace("*", item);
        if (key.includes("->")) {
          const [hk, field] = key.split("->");
          const he = entry(ctx, hk, "hash");
          result.push(he ? he.value.get(field) ?? null : null);
        } else {
          const se = stringEntry(ctx, key);
          result.push(se ? String(se.value) : null);
        }
      }
    }
  }
  if (storeKey) {
    if (result.length === 0) db(ctx).delete(storeKey, now(ctx));
    else db(ctx).set(storeKey, "list", new Deque(result.map((v) => v ?? "")), { now: now(ctx) });
    return result.length;
  }
  return result;
}
def("SET", -3, ["write", "key"], (ctx, args) => {
  const key = args[1];
  const value = args[2];
  let nx = false; let xx = false; let get = false; let keepTtl = false;
  let expireAt = undefined;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "NX") nx = true;
    else if (opt === "XX") xx = true;
    else if (opt === "GET") get = true;
    else if (opt === "KEEPTTL") keepTtl = true;
    else if (opt === "EX") expireAt = now(ctx) + intArg(args[++i]) * 1000;
    else if (opt === "PX") expireAt = now(ctx) + intArg(args[++i]);
    else if (opt === "EXAT") expireAt = intArg(args[++i]) * 1000;
    else if (opt === "PXAT") expireAt = intArg(args[++i]);
    else throw syntaxError();
  }
  if (nx && xx) throw syntaxError();
  const existing = stringEntry(ctx, key);
  if (nx && existing) return get ? String(existing.value) : null;
  if (xx && !existing) return null;
  const old = existing ? String(existing.value) : null;
  db(ctx).set(key, "string", value, { now: now(ctx), expireAt, keepTtl });
  if (expireAt !== undefined) ctx.propagateArgs = ["SET", key, value, "PXAT", String(expireAt)];
  return get ? old : OK;
}, "Set the string value of a key");
def("GET", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const e = stringEntry(ctx, args[1]);
  return e ? String(e.value) : null;
}, "Get the value of a key");
def("GETSET", 3, ["write", "key"], (ctx, args) => {
  const existing = stringEntry(ctx, args[1]);
  const old = existing ? String(existing.value) : null;
  db(ctx).set(args[1], "string", args[2], { now: now(ctx) });
  return old;
}, "Set the string value of a key and return its old value");
def("GETDEL", 2, ["write", "key"], (ctx, args) => {
  const e = stringEntry(ctx, args[1]);
  if (!e) return null;
  const value = String(e.value);
  db(ctx).deleteRaw(args[1]);
  return value;
}, "Get the value of a key and delete the key");
def("GETEX", -2, ["write", "key"], (ctx, args) => {
  const e = stringEntry(ctx, args[1]);
  if (!e) return null;
  let expireAt;
  let persist = false;
  for (let i = 2; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "EX") expireAt = now(ctx) + intArg(args[++i]) * 1000;
    else if (opt === "PX") expireAt = now(ctx) + intArg(args[++i]);
    else if (opt === "EXAT") expireAt = intArg(args[++i]) * 1000;
    else if (opt === "PXAT") expireAt = intArg(args[++i]);
    else if (opt === "PERSIST") persist = true;
    else throw syntaxError();
  }
  if (persist) db(ctx).persist(args[1], now(ctx));
  else if (expireAt !== undefined) {
    db(ctx).setExpire(args[1], expireAt, { now: now(ctx) });
    ctx.propagateArgs = ["PEXPIREAT", args[1], String(expireAt)];
  }
  return String(e.value);
}, "Get the value of a key and optionally set its expiration");
def("MSET", -3, ["write", "key"], (ctx, args) => {
  if (args.length % 2 === 0) throw arityError("mset");
  for (let i = 1; i < args.length; i += 2) {
    db(ctx).set(args[i], "string", args[i + 1], { now: now(ctx) });
  }
  return OK;
}, "Set multiple keys to multiple values");
def("MSETNX", -3, ["write", "key"], (ctx, args) => {
  if (args.length % 2 === 0) throw arityError("msetnx");
  for (let i = 1; i < args.length; i += 2) {
    if (db(ctx).exists(args[i], now(ctx))) return 0;
  }
  for (let i = 1; i < args.length; i += 2) {
    db(ctx).set(args[i], "string", args[i + 1], { now: now(ctx) });
  }
  return 1;
}, "Set multiple keys to multiple values, only if none of the keys exist");
def("MGET", -2, ["readonly", "key"], (ctx, args) => args.slice(1).map((key) => {
  const e = db(ctx).lookup(key, { now: now(ctx) });
  if (!e || (e.type !== "string" && e.type !== "hll")) return null;
  return String(e.value);
}), "Get the values of all the given keys");
def("SETNX", 3, ["write", "key"], (ctx, args) => {
  if (db(ctx).exists(args[1], now(ctx))) return 0;
  db(ctx).set(args[1], "string", args[2], { now: now(ctx) });
  return 1;
}, "Set the value of a key, only if the key does not exist");
def("SETEX", 4, ["write", "key"], (ctx, args) => {
  const seconds = intArg(args[2]);
  if (seconds <= 0) return new RedisError("ERR invalid expire time in 'setex' command");
  const expireAt = now(ctx) + seconds * 1000;
  db(ctx).set(args[1], "string", args[3], { now: now(ctx), expireAt });
  ctx.propagateArgs = ["SET", args[1], args[3], "PXAT", String(expireAt)];
  return OK;
}, "Set the value and expiration of a key");
def("PSETEX", 4, ["write", "key"], (ctx, args) => {
  const ms = intArg(args[2]);
  if (ms <= 0) return new RedisError("ERR invalid expire time in 'psetex' command");
  const expireAt = now(ctx) + ms;
  db(ctx).set(args[1], "string", args[3], { now: now(ctx), expireAt });
  ctx.propagateArgs = ["SET", args[1], args[3], "PXAT", String(expireAt)];
  return OK;
}, "Set the value and expiration in milliseconds of a key");
def("APPEND", 3, ["write", "key"], (ctx, args) => {
  const e = stringEntry(ctx, args[1]);
  if (!e) {
    db(ctx).set(args[1], "string", args[2], { now: now(ctx) });
    return Buffer.byteLength(args[2]);
  }
  e.value = String(e.value) + args[2];
  touchWrite(ctx, args[1], e, "append");
  return Buffer.byteLength(String(e.value));
}, "Append a value to a key");
def("STRLEN", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const e = stringEntry(ctx, args[1]);
  return e ? Buffer.byteLength(String(e.value)) : 0;
}, "Get the length of the value stored in a key");
function incrBy(ctx, key, delta, isFloat) {
  const e = stringEntry(ctx, key);
  const current = e ? (isFloat ? floatArg(e.value) : intArg(e.value)) : 0;
  if (!isFloat && !Number.isSafeInteger(current + delta)) {
    return new RedisError("ERR increment or decrement would overflow");
  }
  const next = current + delta;
  if (isFloat && (Number.isNaN(next) || !Number.isFinite(next))) {
    return new RedisError("ERR increment would produce NaN or Infinity");
  }
  const str = isFloat ? formatFloat(next) : String(next);
  if (e) {
    e.value = str;
    touchWrite(ctx, key, e, "incrby");
  } else {
    db(ctx).set(key, "string", str, { now: now(ctx) });
  }
  return isFloat ? str : next;
}
def("INCR", 2, ["write", "key", "fast"], (ctx, args) => incrBy(ctx, args[1], 1, false), "Increment the integer value of a key by one");
def("DECR", 2, ["write", "key", "fast"], (ctx, args) => incrBy(ctx, args[1], -1, false), "Decrement the integer value of a key by one");
def("INCRBY", 3, ["write", "key", "fast"], (ctx, args) => incrBy(ctx, args[1], intArg(args[2]), false), "Increment the integer value of a key by the given amount");
def("DECRBY", 3, ["write", "key", "fast"], (ctx, args) => incrBy(ctx, args[1], -intArg(args[2]), false), "Decrement the integer value of a key by the given amount");
def("INCRBYFLOAT", 3, ["write", "key", "fast"], (ctx, args) => incrBy(ctx, args[1], floatArg(args[2]), true), "Increment the float value of a key by the given amount");
def("SETRANGE", 4, ["write", "key"], (ctx, args) => {
  const offset = intArg(args[2]);
  if (offset < 0) return new RedisError("ERR offset is out of range");
  if (offset > 512 * 1024 * 1024) return new RedisError("ERR string exceeds maximum allowed size (512MB)");
  const e = stringEntry(ctx, args[1]);
  let buf = e ? Buffer.from(String(e.value), "utf8") : Buffer.alloc(0);
  const needed = offset + Buffer.byteLength(args[3]);
  if (buf.length < needed) {
    const grown = Buffer.alloc(needed);
    buf.copy(grown);
    buf = grown;
  }
  Buffer.from(args[3], "utf8").copy(buf, offset);
  const str = buf.toString("utf8");
  if (e) { e.value = str; touchWrite(ctx, args[1], e, "setrange"); }
  else db(ctx).set(args[1], "string", str, { now: now(ctx) });
  return buf.length;
}, "Overwrite part of a string at key starting at the specified offset");
def("GETRANGE", 4, ["readonly", "key"], (ctx, args) => {
  const e = stringEntry(ctx, args[1]);
  if (!e) return "";
  const buf = Buffer.from(String(e.value), "utf8");
  const r = normalizeRange(buf.length, intArg(args[2]), intArg(args[3]));
  if (!r) return "";
  return buf.subarray(r[0], r[1] + 1).toString("utf8");
}, "Get a substring of the string stored at a key");
def("SUBSTR", 4, ["readonly", "key"], (ctx, args) => COMMANDS.get("GETRANGE").handler(ctx, args), "Get a substring of the string stored at a key");
def("SETBIT", 4, ["write", "key"], (ctx, args) => {
  const offset = intArg(args[2]);
  const bit = intArg(args[3]);
  if (offset < 0 || offset > 4294967295) return new RedisError("ERR bit offset is not an integer or out of range");
  if (bit !== 0 && bit !== 1) return new RedisError("ERR bit is not an integer or out of range");
  const e = stringEntry(ctx, args[1]);
  const byteIndex = Math.floor(offset / 8);
  let buf = e ? Buffer.from(String(e.value), "binary") : Buffer.alloc(0);
  if (buf.length <= byteIndex) {
    const grown = Buffer.alloc(byteIndex + 1);
    buf.copy(grown);
    buf = grown;
  }
  const mask = 1 << (7 - (offset % 8));
  const old = (buf[byteIndex] & mask) ? 1 : 0;
  if (bit) buf[byteIndex] |= mask;
  else buf[byteIndex] &= ~mask;
  const str = buf.toString("binary");
  if (e) { e.value = str; touchWrite(ctx, args[1], e, "setbit"); }
  else db(ctx).set(args[1], "string", str, { now: now(ctx) });
  return old;
}, "Sets or clears the bit at offset in the string value stored at key");
def("GETBIT", 3, ["readonly", "key"], (ctx, args) => {
  const offset = intArg(args[2]);
  if (offset < 0) return new RedisError("ERR bit offset is not an integer or out of range");
  const e = stringEntry(ctx, args[1]);
  if (!e) return 0;
  const buf = Buffer.from(String(e.value), "binary");
  const byteIndex = Math.floor(offset / 8);
  if (byteIndex >= buf.length) return 0;
  return (buf[byteIndex] & (1 << (7 - (offset % 8)))) ? 1 : 0;
}, "Returns the bit value at offset in the string value stored at key");
def("BITCOUNT", -2, ["readonly", "key"], (ctx, args) => {
  const e = stringEntry(ctx, args[1]);
  if (!e) return 0;
  const buf = Buffer.from(String(e.value), "binary");
  let start = 0; let end = buf.length - 1; let unit = "BYTE";
  if (args.length >= 4) { start = intArg(args[2]); end = intArg(args[3]); }
  if (args.length === 5) unit = String(args[4]).toUpperCase();
  if (unit === "BIT") {
    const r = normalizeRange(buf.length * 8, start, end);
    if (!r) return 0;
    let count = 0;
    for (let i = r[0]; i <= r[1]; i++) {
      if (buf[Math.floor(i / 8)] & (1 << (7 - (i % 8)))) count++;
    }
    return count;
  }
  const r = normalizeRange(buf.length, start, end);
  if (!r) return 0;
  let count = 0;
  for (let i = r[0]; i <= r[1]; i++) {
    let b = buf[i];
    while (b) { count += b & 1; b >>= 1; }
  }
  return count;
}, "Count set bits in a string");
def("BITPOS", -3, ["readonly", "key"], (ctx, args) => {
  const bit = intArg(args[2]);
  if (bit !== 0 && bit !== 1) return new RedisError("ERR The bit argument must be 1 or 0.");
  const e = stringEntry(ctx, args[1]);
  const buf = e ? Buffer.from(String(e.value), "binary") : Buffer.alloc(0);
  let start = 0; let end = buf.length - 1; let hasEnd = false;
  if (args.length >= 4) start = intArg(args[3]);
  if (args.length >= 5) { end = intArg(args[4]); hasEnd = true; }
  const r = normalizeRange(Math.max(buf.length, 1), start, end);
  if (!r && buf.length > 0) return -1;
  const from = r ? r[0] : 0;
  const to = r ? r[1] : -1;
  for (let i = from; i <= to; i++) {
    for (let b = 0; b < 8; b++) {
      const value = (buf[i] & (1 << (7 - b))) ? 1 : 0;
      if (value === bit) return i * 8 + b;
    }
  }
  if (bit === 0 && !hasEnd) return buf.length * 8;
  return -1;
}, "Find first bit set or clear in a string");
def("BITOP", -4, ["write", "key"], (ctx, args) => {
  const op = String(args[1]).toUpperCase();
  if (!["AND", "OR", "XOR", "NOT"].includes(op)) throw syntaxError();
  if (op === "NOT" && args.length !== 4) return new RedisError("ERR BITOP NOT must be called with a single source key.");
  const sources = args.slice(3).map((key) => {
    const e = stringEntry(ctx, key);
    return e ? Buffer.from(String(e.value), "binary") : Buffer.alloc(0);
  });
  const length = op === "NOT" ? sources[0].length : Math.max(0, ...sources.map((b) => b.length));
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) {
    if (op === "NOT") out[i] = ~sources[0][i] & 0xff;
    else if (op === "AND") out[i] = sources.reduce((acc, b) => acc & (b[i] || 0), 0xff);
    else if (op === "OR") out[i] = sources.reduce((acc, b) => acc | (b[i] || 0), 0);
    else out[i] = sources.reduce((acc, b) => acc ^ (b[i] || 0), 0);
  }
  if (length === 0) db(ctx).delete(args[2], now(ctx));
  else db(ctx).set(args[2], "string", out.toString("binary"), { now: now(ctx) });
  return length;
}, "Perform bitwise operations between strings");
def("LCS", -3, ["readonly", "key"], (ctx, args) => {
  const a = stringEntry(ctx, args[1]);
  const b = stringEntry(ctx, args[2]);
  const sa = a ? String(a.value) : "";
  const sb = b ? String(b.value) : "";
  let lenOnly = false; let idx = false; let minMatch = 0; let withMatchLen = false;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "LEN") lenOnly = true;
    else if (opt === "IDX") idx = true;
    else if (opt === "MINMATCHLEN") minMatch = intArg(args[++i]);
    else if (opt === "WITHMATCHLEN") withMatchLen = true;
    else throw syntaxError();
  }
  const dp = Array.from({ length: sa.length + 1 }, () => new Array(sb.length + 1).fill(0));
  for (let i = 1; i <= sa.length; i++) {
    for (let j = 1; j <= sb.length; j++) {
      dp[i][j] = sa[i - 1] === sb[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  const length = dp[sa.length][sb.length];
  if (lenOnly) return length;
  let i = sa.length; let j = sb.length;
  let result = "";
  const matches = [];
  while (i > 0 && j > 0) {
    if (sa[i - 1] === sb[j - 1]) {
      result = sa[i - 1] + result;
      let startI = i - 1; let startJ = j - 1;
      while (startI > 0 && startJ > 0 && sa[startI - 1] === sb[startJ - 1] && dp[startI][startJ] === dp[i][j] - (i - startI)) {
        startI--; startJ--;
      }
      void startI; void startJ;
      i--; j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }
  if (idx) {
    void minMatch; void withMatchLen; void matches;
    return new RespMap([["matches", []], ["len", length]]);
  }
  return result;
}, "Find longest common subsequence");
function hashEntry(ctx, key, create = false) {
  return entry(ctx, key, "hash", create ? { type: "hash", make: () => new Map() } : null);
}
def("HSET", -4, ["write", "key"], (ctx, args) => {
  if (args.length % 2 !== 0) throw arityError("hset");
  const e = hashEntry(ctx, args[1], true);
  let added = 0;
  for (let i = 2; i < args.length; i += 2) {
    if (!e.value.has(args[i])) added++;
    e.value.set(args[i], args[i + 1]);
  }
  touchWrite(ctx, args[1], e, "hset");
  return added;
}, "Set the string value of a hash field");
def("HMSET", -4, ["write", "key"], (ctx, args) => {
  if (args.length % 2 !== 0) throw arityError("hmset");
  const e = hashEntry(ctx, args[1], true);
  for (let i = 2; i < args.length; i += 2) e.value.set(args[i], args[i + 1]);
  touchWrite(ctx, args[1], e, "hset");
  return OK;
}, "Set multiple hash fields to multiple values");
def("HSETNX", 4, ["write", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1], true);
  if (e.value.has(args[2])) return 0;
  e.value.set(args[2], args[3]);
  touchWrite(ctx, args[1], e, "hset");
  return 1;
}, "Set the value of a hash field, only if the field does not exist");
def("HGET", 3, ["readonly", "key", "fast"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  if (!e) return null;
  return e.value.has(args[2]) ? e.value.get(args[2]) : null;
}, "Get the value of a hash field");
def("HMGET", -3, ["readonly", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  return args.slice(2).map((f) => (e && e.value.has(f) ? e.value.get(f) : null));
}, "Get the values of all the given hash fields");
def("HDEL", -3, ["write", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  if (!e) return 0;
  let n = 0;
  for (const f of args.slice(2)) if (e.value.delete(f)) n++;
  if (n) touchWrite(ctx, args[1], e, "hdel");
  return n;
}, "Delete one or more hash fields");
def("HEXISTS", 3, ["readonly", "key", "fast"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  return e && e.value.has(args[2]) ? 1 : 0;
}, "Determine if a hash field exists");
def("HLEN", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  return e ? e.value.size : 0;
}, "Get the number of fields in a hash");
def("HKEYS", 2, ["readonly", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  return e ? [...e.value.keys()] : [];
}, "Get all the fields in a hash");
def("HVALS", 2, ["readonly", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  return e ? [...e.value.values()] : [];
}, "Get all the values in a hash");
def("HGETALL", 2, ["readonly", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  if (!e) return ctx.session.proto >= 3 ? new RespMap() : [];
  if (ctx.session.proto >= 3) return new RespMap([...e.value.entries()]);
  return hashToFlat(e.value);
}, "Get all the fields and values in a hash");
def("HINCRBY", 4, ["write", "key", "fast"], (ctx, args) => {
  const e = hashEntry(ctx, args[1], true);
  const current = e.value.has(args[2]) ? intArg(e.value.get(args[2])) : 0;
  const next = current + intArg(args[3]);
  if (!Number.isSafeInteger(next)) return new RedisError("ERR increment or decrement would overflow");
  e.value.set(args[2], String(next));
  touchWrite(ctx, args[1], e, "hincrby");
  return next;
}, "Increment the integer value of a hash field by the given number");
def("HINCRBYFLOAT", 4, ["write", "key", "fast"], (ctx, args) => {
  const e = hashEntry(ctx, args[1], true);
  const current = e.value.has(args[2]) ? floatArg(e.value.get(args[2])) : 0;
  const next = current + floatArg(args[3]);
  if (Number.isNaN(next) || !Number.isFinite(next)) return new RedisError("ERR increment would produce NaN or Infinity");
  const str = formatFloat(next);
  e.value.set(args[2], str);
  touchWrite(ctx, args[1], e, "hincrby");
  return str;
}, "Increment the float value of a hash field by the given amount");
def("HSTRLEN", 3, ["readonly", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  if (!e || !e.value.has(args[2])) return 0;
  return Buffer.byteLength(e.value.get(args[2]));
}, "Get the length of the value of a hash field");
def("HRANDFIELD", -2, ["readonly", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  if (!e || e.value.size === 0) return null;
  const fields = [...e.value.keys()];
  if (args.length === 2) return defaultRng.pick(fields);
  const count = intArg(args[2]);
  const withValues = args.length >= 4 && String(args[3]).toUpperCase() === "WITHVALUES";
  let picked;
  if (count >= 0) picked = defaultRng.sample(fields, Math.min(count, fields.length));
  else picked = Array.from({ length: -count }, () => defaultRng.pick(fields));
  if (!withValues) return picked;
  const out = [];
  for (const f of picked) out.push(f, e.value.get(f));
  return out;
}, "Get one or multiple random fields from a hash");
def("HSCAN", -3, ["readonly", "key"], (ctx, args) => {
  const e = hashEntry(ctx, args[1]);
  const cursor = intArg(args[2]);
  let match = "*"; let count = 10; let noValues = false;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "MATCH") match = args[++i];
    else if (opt === "COUNT") count = intArg(args[++i]);
    else if (opt === "NOVALUES") noValues = true;
    else throw syntaxError();
  }
  if (!e) return ["0", []];
  const fields = [...e.value.keys()];
  const slice = fields.slice(cursor, cursor + count).filter((f) => globMatch(match, f));
  const next = cursor + count >= fields.length ? 0 : cursor + count;
  const out = [];
  for (const f of slice) {
    out.push(f);
    if (!noValues) out.push(e.value.get(f));
  }
  return [String(next), out];
}, "Incrementally iterate hash fields and associated values");
function listEntry(ctx, key, create = false) {
  return entry(ctx, key, "list", create ? { type: "list", make: () => new Deque() } : null);
}
def("LPUSH", -3, ["write", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1], true);
  for (const v of args.slice(2)) e.value.pushFront(v);
  touchWrite(ctx, args[1], e, "lpush");
  return e.value.length;
}, "Prepend one or multiple elements to a list");
def("RPUSH", -3, ["write", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1], true);
  for (const v of args.slice(2)) e.value.pushBack(v);
  touchWrite(ctx, args[1], e, "rpush");
  return e.value.length;
}, "Append one or multiple elements to a list");
def("LPUSHX", -3, ["write", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return 0;
  for (const v of args.slice(2)) e.value.pushFront(v);
  touchWrite(ctx, args[1], e, "lpush");
  return e.value.length;
}, "Prepend an element to a list, only if the list exists");
def("RPUSHX", -3, ["write", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return 0;
  for (const v of args.slice(2)) e.value.pushBack(v);
  touchWrite(ctx, args[1], e, "rpush");
  return e.value.length;
}, "Append an element to a list, only if the list exists");
function popList(ctx, key, side, countArg) {
  const e = listEntry(ctx, key);
  if (!e) return countArg === undefined ? null : null;
  if (countArg === undefined) {
    const v = side === "left" ? e.value.popFront() : e.value.popBack();
    touchWrite(ctx, key, e, side === "left" ? "lpop" : "rpop");
    return v ?? null;
  }
  const count = intArg(countArg);
  if (count < 0) return new RedisError("ERR value is out of range, must be positive");
  const out = [];
  for (let i = 0; i < count && e.value.length > 0; i++) {
    out.push(side === "left" ? e.value.popFront() : e.value.popBack());
  }
  if (out.length) touchWrite(ctx, key, e, side === "left" ? "lpop" : "rpop");
  return out;
}
def("LPOP", -2, ["write", "key"], (ctx, args) => {
  if (args.length > 3) throw arityError("lpop");
  return popList(ctx, args[1], "left", args[2]);
}, "Remove and get the first element in a list");
def("RPOP", -2, ["write", "key"], (ctx, args) => {
  if (args.length > 3) throw arityError("rpop");
  return popList(ctx, args[1], "right", args[2]);
}, "Remove and get the last element in a list");
def("LLEN", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  return e ? e.value.length : 0;
}, "Get the length of a list");
def("LRANGE", 4, ["readonly", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return [];
  return e.value.range(intArg(args[2]), intArg(args[3]));
}, "Get a range of elements from a list");
def("LINDEX", 3, ["readonly", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return null;
  const v = e.value.at(intArg(args[2]));
  return v === undefined ? null : v;
}, "Get an element from a list by its index");
def("LSET", 4, ["write", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return new RedisError("ERR no such key");
  if (!e.value.set(intArg(args[2]), args[3])) return new RedisError("ERR index out of range");
  touchWrite(ctx, args[1], e, "lset");
  return OK;
}, "Set the value of an element in a list by its index");
def("LINSERT", 5, ["write", "key"], (ctx, args) => {
  const where = String(args[2]).toUpperCase();
  if (where !== "BEFORE" && where !== "AFTER") throw syntaxError();
  const e = listEntry(ctx, args[1]);
  if (!e) return 0;
  const idx = e.value.indexOf(args[3]);
  if (idx === -1) return -1;
  e.value.insertAt(where === "BEFORE" ? idx : idx + 1, args[4]);
  touchWrite(ctx, args[1], e, "linsert");
  return e.value.length;
}, "Insert an element before or after another element in a list");
def("LREM", 4, ["write", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return 0;
  const removed = e.value.removeValues(intArg(args[2]), args[3]);
  if (removed) touchWrite(ctx, args[1], e, "lrem");
  return removed;
}, "Remove elements from a list");
def("LTRIM", 4, ["write", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return OK;
  e.value.trim(intArg(args[2]), intArg(args[3]));
  touchWrite(ctx, args[1], e, "ltrim");
  return OK;
}, "Trim a list to the specified range");
def("LPOS", -3, ["readonly", "key"], (ctx, args) => {
  const e = listEntry(ctx, args[1]);
  if (!e) return null;
  let rank = 1; let count = null; let maxLen = 0;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "RANK") rank = intArg(args[++i]);
    else if (opt === "COUNT") count = intArg(args[++i]);
    else if (opt === "MAXLEN") maxLen = intArg(args[++i]);
    else throw syntaxError();
  }
  if (rank === 0) return new RedisError("ERR RANK can't be zero: use 1 to start from the first match, 2 from the second ... or use negative integers to start from the end of the list");
  if (count === null) {
    const idx = e.value.indexOf(args[2], rank, maxLen);
    return idx === -1 ? null : idx;
  }
  const out = [];
  let currentRank = rank;
  while (out.length < count) {
    const idx = e.value.indexOf(args[2], currentRank, maxLen);
    if (idx === -1) break;
    out.push(idx);
    currentRank += rank > 0 ? 1 : -1;
  }
  return out;
}, "Return the index of matching elements on a list");
function moveList(ctx, source, dest, fromSide, toSide) {
  const src = listEntry(ctx, source);
  if (!src || src.value.length === 0) return null;
  const value = fromSide === "LEFT" ? src.value.popFront() : src.value.popBack();
  touchWrite(ctx, source, src, fromSide === "LEFT" ? "lpop" : "rpop");
  let dst;
  if (source === dest) dst = src;
  else dst = listEntry(ctx, dest, true);
  if (toSide === "LEFT") dst.value.pushFront(value);
  else dst.value.pushBack(value);
  touchWrite(ctx, dest, dst, toSide === "LEFT" ? "lpush" : "rpush");
  return value;
}
def("LMOVE", 5, ["write", "key"], (ctx, args) => {
  const from = String(args[3]).toUpperCase();
  const to = String(args[4]).toUpperCase();
  if (!["LEFT", "RIGHT"].includes(from) || !["LEFT", "RIGHT"].includes(to)) throw syntaxError();
  return moveList(ctx, args[1], args[2], from, to);
}, "Pop an element from a list, push it to another list and return it");
def("RPOPLPUSH", 3, ["write", "key"], (ctx, args) => moveList(ctx, args[1], args[2], "RIGHT", "LEFT"), "Remove the last element in a list, prepend it to another list and return it");
def("BLPOP", -3, ["write", "key", "blocking"], (ctx, args) => blockingPop(ctx, args, "left"), "Remove and get the first element in a list, or block until one is available");
def("BRPOP", -3, ["write", "key", "blocking"], (ctx, args) => blockingPop(ctx, args, "right"), "Remove and get the last element in a list, or block until one is available");
function blockingPop(ctx, args, side) {
  const timeout = floatArg(args[args.length - 1]);
  if (timeout < 0) return new RedisError("ERR timeout is negative");
  for (const key of args.slice(1, -1)) {
    const e = listEntry(ctx, key);
    if (e && e.value.length > 0) {
      const value = side === "left" ? e.value.popFront() : e.value.popBack();
      touchWrite(ctx, key, e, side === "left" ? "lpop" : "rpop");
      ctx.propagateArgs = [side === "left" ? "LPOP" : "RPOP", key];
      return [key, value];
    }
  }
  return null;
}
def("BLMOVE", 6, ["write", "key", "blocking"], (ctx, args) => {
  const from = String(args[3]).toUpperCase();
  const to = String(args[4]).toUpperCase();
  if (!["LEFT", "RIGHT"].includes(from) || !["LEFT", "RIGHT"].includes(to)) throw syntaxError();
  const value = moveList(ctx, args[1], args[2], from, to);
  if (value !== null) ctx.propagateArgs = ["LMOVE", args[1], args[2], from, to];
  return value;
}, "Pop an element from a list, push it to another list and return it; or block until one is available");
def("BRPOPLPUSH", 4, ["write", "key", "blocking"], (ctx, args) => {
  const value = moveList(ctx, args[1], args[2], "RIGHT", "LEFT");
  if (value !== null) ctx.propagateArgs = ["RPOPLPUSH", args[1], args[2]];
  return value;
}, "Pop an element from a list, push it to another list and return it; or block until one is available");
def("LMPOP", -4, ["write", "key"], (ctx, args) => {
  const numKeys = intArg(args[1]);
  const keys = args.slice(2, 2 + numKeys);
  const side = String(args[2 + numKeys]).toUpperCase();
  if (!["LEFT", "RIGHT"].includes(side)) throw syntaxError();
  let count = 1;
  for (let i = 3 + numKeys; i < args.length; i++) {
    if (String(args[i]).toUpperCase() === "COUNT") count = intArg(args[++i]);
    else throw syntaxError();
  }
  for (const key of keys) {
    const e = listEntry(ctx, key);
    if (e && e.value.length > 0) {
      const out = [];
      for (let i = 0; i < count && e.value.length > 0; i++) {
        out.push(side === "LEFT" ? e.value.popFront() : e.value.popBack());
      }
      touchWrite(ctx, key, e, side === "LEFT" ? "lpop" : "rpop");
      ctx.propagateArgs = [side === "LEFT" ? "LPOP" : "RPOP", key, String(out.length)];
      return [key, out];
    }
  }
  return null;
}, "Pop elements from a list");
def("BLMPOP", -5, ["write", "key", "blocking"], (ctx, args) => {
  const rest = args.slice(2);
  const result = COMMANDS.get("LMPOP").handler(ctx, ["LMPOP", ...rest]);
  return result;
}, "Pop elements from a list, or block until one is available");
function setEntry(ctx, key, create = false) {
  return entry(ctx, key, "set", create ? { type: "set", make: () => new Set() } : null);
}
def("SADD", -3, ["write", "key"], (ctx, args) => {
  const e = setEntry(ctx, args[1], true);
  let added = 0;
  for (const member of args.slice(2)) {
    if (!e.value.has(member)) { e.value.add(member); added++; }
  }
  if (added) touchWrite(ctx, args[1], e, "sadd");
  return added;
}, "Add one or more members to a set");
def("SREM", -3, ["write", "key"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  if (!e) return 0;
  let removed = 0;
  for (const member of args.slice(2)) if (e.value.delete(member)) removed++;
  if (removed) touchWrite(ctx, args[1], e, "srem");
  return removed;
}, "Remove one or more members from a set");
def("SMEMBERS", 2, ["readonly", "key"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  if (!e) return ctx.session.proto >= 3 ? new RespSet() : [];
  return ctx.session.proto >= 3 ? new RespSet([...e.value]) : [...e.value];
}, "Get all the members in a set");
def("SISMEMBER", 3, ["readonly", "key", "fast"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  return e && e.value.has(args[2]) ? 1 : 0;
}, "Determine if a given value is a member of a set");
def("SMISMEMBER", -3, ["readonly", "key"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  return args.slice(2).map((m) => (e && e.value.has(m) ? 1 : 0));
}, "Returns the membership associated with the given members for a set");
def("SCARD", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  return e ? e.value.size : 0;
}, "Get the number of members in a set");
def("SPOP", -2, ["write", "key"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  if (!e || e.value.size === 0) return args.length === 3 ? [] : null;
  if (args.length === 2) {
    const member = defaultRng.pick([...e.value]);
    e.value.delete(member);
    touchWrite(ctx, args[1], e, "spop");
    ctx.propagateArgs = ["SREM", args[1], member];
    return member;
  }
  const count = intArg(args[2]);
  if (count < 0) return new RedisError("ERR value is out of range, must be positive");
  const picked = defaultRng.sample([...e.value], Math.min(count, e.value.size));
  for (const member of picked) e.value.delete(member);
  if (picked.length) {
    touchWrite(ctx, args[1], e, "spop");
    ctx.propagateArgs = ["SREM", args[1], ...picked];
  }
  return picked;
}, "Remove and return one or multiple random members from a set");
def("SRANDMEMBER", -2, ["readonly", "key"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  if (!e || e.value.size === 0) return args.length === 3 ? [] : null;
  const members = [...e.value];
  if (args.length === 2) return defaultRng.pick(members);
  const count = intArg(args[2]);
  if (count >= 0) return defaultRng.sample(members, Math.min(count, members.length));
  return Array.from({ length: -count }, () => defaultRng.pick(members));
}, "Get one or multiple random members from a set");
def("SMOVE", 4, ["write", "key"], (ctx, args) => {
  const src = setEntry(ctx, args[1]);
  if (!src || !src.value.has(args[3])) return 0;
  const dst = setEntry(ctx, args[2], true);
  src.value.delete(args[3]);
  dst.value.add(args[3]);
  touchWrite(ctx, args[1], src, "srem");
  touchWrite(ctx, args[2], dst, "sadd");
  return 1;
}, "Move a member from one set to another");
function setAlgebra(ctx, keys, mode) {
  const sets = keys.map((key) => {
    const e = setEntry(ctx, key);
    return e ? e.value : new Set();
  });
  if (mode === "union") return setUnion(sets);
  if (mode === "inter") return setInter(sets);
  return setDiff(sets);
}
def("SUNION", -2, ["readonly", "key"], (ctx, args) => {
  const result = setAlgebra(ctx, args.slice(1), "union");
  return ctx.session.proto >= 3 ? new RespSet([...result]) : [...result];
}, "Add multiple sets");
def("SINTER", -2, ["readonly", "key"], (ctx, args) => {
  const result = setAlgebra(ctx, args.slice(1), "inter");
  return ctx.session.proto >= 3 ? new RespSet([...result]) : [...result];
}, "Intersect multiple sets");
def("SDIFF", -2, ["readonly", "key"], (ctx, args) => {
  const result = setAlgebra(ctx, args.slice(1), "diff");
  return ctx.session.proto >= 3 ? new RespSet([...result]) : [...result];
}, "Subtract multiple sets");
def("SINTERCARD", -3, ["readonly", "key"], (ctx, args) => {
  const numKeys = intArg(args[1]);
  const keys = args.slice(2, 2 + numKeys);
  let limit = 0;
  for (let i = 2 + numKeys; i < args.length; i++) {
    if (String(args[i]).toUpperCase() === "LIMIT") limit = intArg(args[++i]);
    else throw syntaxError();
  }
  const size = setAlgebra(ctx, keys, "inter").size;
  return limit > 0 ? Math.min(size, limit) : size;
}, "Intersect multiple sets and return the cardinality of the result");
function setStore(ctx, args, mode) {
  const result = setAlgebra(ctx, args.slice(2), mode);
  if (result.size === 0) {
    db(ctx).delete(args[1], now(ctx));
    return 0;
  }
  db(ctx).set(args[1], "set", result, { now: now(ctx) });
  return result.size;
}
def("SUNIONSTORE", -3, ["write", "key"], (ctx, args) => setStore(ctx, args, "union"), "Add multiple sets and store the resulting set in a key");
def("SINTERSTORE", -3, ["write", "key"], (ctx, args) => setStore(ctx, args, "inter"), "Intersect multiple sets and store the resulting set in a key");
def("SDIFFSTORE", -3, ["write", "key"], (ctx, args) => setStore(ctx, args, "diff"), "Subtract multiple sets and store the resulting set in a key");
def("SSCAN", -3, ["readonly", "key"], (ctx, args) => {
  const e = setEntry(ctx, args[1]);
  const cursor = intArg(args[2]);
  let match = "*"; let count = 10;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "MATCH") match = args[++i];
    else if (opt === "COUNT") count = intArg(args[++i]);
    else throw syntaxError();
  }
  if (!e) return ["0", []];
  const members = [...e.value];
  const slice = members.slice(cursor, cursor + count).filter((m) => globMatch(match, m));
  const next = cursor + count >= members.length ? 0 : cursor + count;
  return [String(next), slice];
}, "Incrementally iterate Set elements");
function zsetEntry(ctx, key, create = false) {
  return entry(ctx, key, "zset", create ? { type: "zset", make: () => new SortedSet() } : null);
}
function zsetToPlain(ctx, key) {
  const e = entry(ctx, key);
  if (!e) return new SortedSet();
  if (e.type === "zset") return e.value;
  if (e.type === "set") {
    const z = new SortedSet();
    for (const m of e.value) z.add(0, m);
    return z;
  }
  throw wrongType();
}
def("ZADD", -4, ["write", "key"], (ctx, args) => {
  let i = 2;
  let nx = false; let xx = false; let gt = false; let lt = false; let ch = false; let incr = false;
  while (i < args.length) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "NX") { nx = true; i++; }
    else if (opt === "XX") { xx = true; i++; }
    else if (opt === "GT") { gt = true; i++; }
    else if (opt === "LT") { lt = true; i++; }
    else if (opt === "CH") { ch = true; i++; }
    else if (opt === "INCR") { incr = true; i++; }
    else break;
  }
  if (nx && (xx || gt || lt)) throw syntaxError();
  if (gt && lt) throw syntaxError();
  if ((args.length - i) % 2 !== 0 || args.length - i === 0) throw syntaxError();
  if (incr && args.length - i !== 2) return new RedisError("ERR INCR option supports a single increment-element pair");
  const e = zsetEntry(ctx, args[1], true);
  let added = 0; let changed = 0; let incrResult = null;
  for (; i < args.length; i += 2) {
    const score = floatArg(args[i]);
    const member = args[i + 1];
    const existing = e.value.score(member);
    if (incr) {
      if (nx && existing !== null) { incrResult = null; continue; }
      if (xx && existing === null) { incrResult = null; continue; }
      const next = (existing ?? 0) + score;
      if (Number.isNaN(next)) return new RedisError("ERR resulting score is not a number (NaN)");
      if (gt && existing !== null && next <= existing) { incrResult = null; continue; }
      if (lt && existing !== null && next >= existing) { incrResult = null; continue; }
      const wasNew = e.value.add(next, member);
      added += wasNew;
      changed++;
      incrResult = formatFloat(next);
      continue;
    }
    if (nx && existing !== null) continue;
    if (xx && existing === null) continue;
    if (gt && existing !== null && score <= existing) continue;
    if (lt && existing !== null && score >= existing) continue;
    if (existing === score) continue;
    const wasNew = e.value.add(score, member);
    added += wasNew;
    changed++;
  }
  if (changed) touchWrite(ctx, args[1], e, "zadd");
  else ensureEmptyCleanup(ctx, args[1], e);
  if (incr) return incrResult;
  return ch ? changed : added;
}, "Add one or more members to a sorted set, or update its score if it already exists");
def("ZREM", -3, ["write", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return 0;
  let removed = 0;
  for (const member of args.slice(2)) if (e.value.remove(member)) removed++;
  if (removed) touchWrite(ctx, args[1], e, "zrem");
  return removed;
}, "Remove one or more members from a sorted set");
def("ZSCORE", 3, ["readonly", "key", "fast"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return null;
  const score = e.value.score(args[2]);
  return score === null ? null : formatFloat(score);
}, "Get the score associated with the given member in a sorted set");
def("ZMSCORE", -3, ["readonly", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  return args.slice(2).map((m) => {
    if (!e) return null;
    const score = e.value.score(m);
    return score === null ? null : formatFloat(score);
  });
}, "Returns the scores associated with the specified members in a sorted set");
def("ZINCRBY", 4, ["write", "key", "fast"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1], true);
  const next = (e.value.score(args[3]) ?? 0) + floatArg(args[2]);
  if (Number.isNaN(next)) return new RedisError("ERR resulting score is not a number (NaN)");
  e.value.add(next, args[3]);
  touchWrite(ctx, args[1], e, "zincr");
  return formatFloat(next);
}, "Increment the score of a member in a sorted set");
def("ZCARD", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  return e ? e.value.size : 0;
}, "Get the number of members in a sorted set");
def("ZRANK", -3, ["readonly", "key"], (ctx, args) => rankGeneric(ctx, args, false), "Determine the index of a member in a sorted set");
def("ZREVRANK", -3, ["readonly", "key"], (ctx, args) => rankGeneric(ctx, args, true), "Determine the index of a member in a sorted set, with scores ordered from high to low");
function rankGeneric(ctx, args, reverse) {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return null;
  const rank = e.value.rank(args[2], reverse);
  if (rank === null) return null;
  if (args.length >= 4 && String(args[3]).toUpperCase() === "WITHSCORE") {
    return [rank, formatFloat(e.value.score(args[2]))];
  }
  return rank;
}
def("ZRANGE", -4, ["readonly", "key"], (ctx, args) => zrangeGeneric(ctx, args), "Return a range of members in a sorted set");
def("ZREVRANGE", -4, ["readonly", "key"], (ctx, args) => {
  const mapped = ["ZRANGE", args[1], args[2], args[3], "REV", ...args.slice(4)];
  return zrangeGeneric(ctx, mapped);
}, "Return a range of members in a sorted set, with scores ordered from high to low");
function zrangeGeneric(ctx, args) {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return [];
  let mode = "rank";
  let rev = false;
  let withScores = false;
  let offset = 0;
  let count = -1;
  for (let i = 4; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "BYSCORE") mode = "score";
    else if (opt === "BYLEX") mode = "lex";
    else if (opt === "REV") rev = true;
    else if (opt === "WITHSCORES") withScores = true;
    else if (opt === "LIMIT") { offset = intArg(args[++i]); count = intArg(args[++i]); }
    else throw syntaxError();
  }
  let pairs;
  if (mode === "rank") {
    pairs = e.value.rangeByRank(intArg(args[2]), intArg(args[3]), rev);
  } else if (mode === "score") {
    let min = parseRangeSpec(rev ? args[3] : args[2], true);
    let max = parseRangeSpec(rev ? args[2] : args[3], true);
    if (!min || !max) return new RedisError("ERR min or max is not a float");
    pairs = e.value.rangeByScore(min, max, { offset, count, reverse: rev });
  } else {
    let min = parseRangeSpec(rev ? args[3] : args[2], false);
    let max = parseRangeSpec(rev ? args[2] : args[3], false);
    if (!min || !max) return new RedisError("ERR min or max not valid string range item");
    pairs = e.value.rangeByLex(min, max, { offset, count, reverse: rev });
  }
  if (!withScores) return pairs.map(([m]) => m);
  const out = [];
  for (const [m, s] of pairs) out.push(m, formatFloat(s));
  return out;
}
def("ZRANGESTORE", -5, ["write", "key"], (ctx, args) => {
  const result = zrangeGeneric(ctx, ["ZRANGE", args[2], args[3], args[4], "WITHSCORES", ...args.slice(5)]);
  if (result instanceof RedisError) return result;
  const z = new SortedSet();
  for (let i = 0; i < result.length; i += 2) z.add(Number(result[i + 1]), result[i]);
  if (z.size === 0) { db(ctx).delete(args[1], now(ctx)); return 0; }
  db(ctx).set(args[1], "zset", z, { now: now(ctx) });
  return z.size;
}, "Store a range of members from a sorted set into another key");
def("ZRANGEBYSCORE", -4, ["readonly", "key"], (ctx, args) => {
  const extra = [];
  for (let i = 4; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "WITHSCORES") extra.push("WITHSCORES");
    else if (opt === "LIMIT") extra.push("LIMIT", args[++i], args[++i]);
    else throw syntaxError();
  }
  return zrangeGeneric(ctx, ["ZRANGE", args[1], args[2], args[3], "BYSCORE", ...extra]);
}, "Return a range of members in a sorted set, by score");
def("ZREVRANGEBYSCORE", -4, ["readonly", "key"], (ctx, args) => {
  const extra = [];
  for (let i = 4; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "WITHSCORES") extra.push("WITHSCORES");
    else if (opt === "LIMIT") extra.push("LIMIT", args[++i], args[++i]);
    else throw syntaxError();
  }
  return zrangeGeneric(ctx, ["ZRANGE", args[1], args[2], args[3], "BYSCORE", "REV", ...extra]);
}, "Return a range of members in a sorted set, by score, with scores ordered from high to low");
def("ZRANGEBYLEX", -4, ["readonly", "key"], (ctx, args) => {
  const extra = [];
  for (let i = 4; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "LIMIT") extra.push("LIMIT", args[++i], args[++i]);
    else throw syntaxError();
  }
  return zrangeGeneric(ctx, ["ZRANGE", args[1], args[2], args[3], "BYLEX", ...extra]);
}, "Return a range of members in a sorted set, by lexicographical range");
def("ZREVRANGEBYLEX", -4, ["readonly", "key"], (ctx, args) => {
  const extra = [];
  for (let i = 4; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "LIMIT") extra.push("LIMIT", args[++i], args[++i]);
    else throw syntaxError();
  }
  return zrangeGeneric(ctx, ["ZRANGE", args[1], args[2], args[3], "BYLEX", "REV", ...extra]);
}, "Return a range of members in a sorted set, by lexicographical range, ordered from higher to lower strings");
def("ZCOUNT", 4, ["readonly", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return 0;
  const min = parseRangeSpec(args[2], true);
  const max = parseRangeSpec(args[3], true);
  if (!min || !max) return new RedisError("ERR min or max is not a float");
  return e.value.countByScore(min, max);
}, "Count the members in a sorted set with scores within the given values");
def("ZLEXCOUNT", 4, ["readonly", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return 0;
  const min = parseRangeSpec(args[2], false);
  const max = parseRangeSpec(args[3], false);
  if (!min || !max) return new RedisError("ERR min or max not valid string range item");
  return e.value.countByLex(min, max);
}, "Count the number of members in a sorted set between a given lexicographical range");
def("ZPOPMIN", -2, ["write", "key"], (ctx, args) => popZset(ctx, args, "min"), "Remove and return members with the lowest scores in a sorted set");
def("ZPOPMAX", -2, ["write", "key"], (ctx, args) => popZset(ctx, args, "max"), "Remove and return members with the highest scores in a sorted set");
function popZset(ctx, args, side) {
  const e = zsetEntry(ctx, args[1]);
  if (!e || e.value.size === 0) return [];
  const count = args.length >= 3 ? intArg(args[2]) : 1;
  if (count < 0) return new RedisError("ERR value is out of range, must be positive");
  const pairs = side === "min" ? e.value.popMin(count) : e.value.popMax(count);
  if (pairs.length) touchWrite(ctx, args[1], e, "zrem");
  const out = [];
  for (const [m, s] of pairs) out.push(m, formatFloat(s));
  return out;
}
def("BZMPOP", -5, ["write", "key", "blocking"], (ctx, args) => {
  const rest = ["ZMPOP", ...args.slice(2)];
  return COMMANDS.get("ZMPOP").handler(ctx, rest);
}, "Remove and return members with scores in a sorted set or block until one is available");
def("ZMPOP", -4, ["write", "key"], (ctx, args) => {
  const numKeys = intArg(args[1]);
  const keys = args.slice(2, 2 + numKeys);
  const side = String(args[2 + numKeys]).toUpperCase();
  if (!["MIN", "MAX"].includes(side)) throw syntaxError();
  let count = 1;
  for (let i = 3 + numKeys; i < args.length; i++) {
    if (String(args[i]).toUpperCase() === "COUNT") count = intArg(args[++i]);
    else throw syntaxError();
  }
  for (const key of keys) {
    const e = zsetEntry(ctx, key);
    if (e && e.value.size > 0) {
      const pairs = side === "MIN" ? e.value.popMin(count) : e.value.popMax(count);
      touchWrite(ctx, key, e, "zrem");
      const flat = [];
      for (const [m, s] of pairs) flat.push([m, formatFloat(s)]);
      return [key, flat];
    }
  }
  return null;
}, "Remove and return members with scores in a sorted set");
def("BZPOPMIN", -3, ["write", "key", "blocking"], (ctx, args) => blockingZpop(ctx, args, "min"), "Remove and return the member with the lowest score from one or more sorted sets, or block until one is available");
def("BZPOPMAX", -3, ["write", "key", "blocking"], (ctx, args) => blockingZpop(ctx, args, "max"), "Remove and return the member with the highest score from one or more sorted sets, or block until one is available");
function blockingZpop(ctx, args, side) {
  for (const key of args.slice(1, -1)) {
    const e = zsetEntry(ctx, key);
    if (e && e.value.size > 0) {
      const pairs = side === "min" ? e.value.popMin(1) : e.value.popMax(1);
      touchWrite(ctx, key, e, "zrem");
      ctx.propagateArgs = [side === "min" ? "ZPOPMIN" : "ZPOPMAX", key];
      return [key, pairs[0][0], formatFloat(pairs[0][1])];
    }
  }
  return null;
}
def("ZREMRANGEBYRANK", 4, ["write", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return 0;
  const removed = e.value.removeRangeByRank(intArg(args[2]), intArg(args[3]));
  if (removed) touchWrite(ctx, args[1], e, "zrem");
  return removed;
}, "Remove all members in a sorted set within the given indexes");
def("ZREMRANGEBYSCORE", 4, ["write", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return 0;
  const min = parseRangeSpec(args[2], true);
  const max = parseRangeSpec(args[3], true);
  if (!min || !max) return new RedisError("ERR min or max is not a float");
  const removed = e.value.removeRangeByScore(min, max);
  if (removed) touchWrite(ctx, args[1], e, "zrem");
  return removed;
}, "Remove all members in a sorted set within the given scores");
def("ZREMRANGEBYLEX", 4, ["write", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e) return 0;
  const min = parseRangeSpec(args[2], false);
  const max = parseRangeSpec(args[3], false);
  if (!min || !max) return new RedisError("ERR min or max not valid string range item");
  const removed = e.value.removeRangeByLex(min, max);
  if (removed) touchWrite(ctx, args[1], e, "zrem");
  return removed;
}, "Remove all members in a sorted set between the given lexicographical range");
function zsetAlgebra(ctx, args, mode, store) {
  let i = store ? 2 : 1;
  let numKeys;
  let keys;
  if (store || /^\d+$/.test(args[i])) {
    numKeys = intArg(args[i]);
    keys = args.slice(i + 1, i + 1 + numKeys);
    i = i + 1 + numKeys;
  } else {
    keys = [];
    while (i < args.length && !["WEIGHTS", "AGGREGATE", "WITHSCORES"].includes(String(args[i]).toUpperCase())) {
      keys.push(args[i++]);
    }
  }
  let weights = null;
  let aggregate = "SUM";
  let withScores = false;
  for (; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "WEIGHTS") {
      weights = [];
      for (let j = 0; j < keys.length; j++) weights.push(floatArg(args[++i]));
    } else if (opt === "AGGREGATE") {
      aggregate = String(args[++i]).toUpperCase();
      if (!["SUM", "MIN", "MAX"].includes(aggregate)) throw syntaxError();
    } else if (opt === "WITHSCORES") withScores = true;
    else throw syntaxError();
  }
  const sets = keys.map((key) => zsetToPlain(ctx, key));
  const result = SortedSet.combine(sets, mode, weights, aggregate);
  if (store) {
    if (result.size === 0) { db(ctx).delete(args[1], now(ctx)); return 0; }
    db(ctx).set(args[1], "zset", result, { now: now(ctx) });
    return result.size;
  }
  if (!withScores) return result.entries().map(([m]) => m);
  const out = [];
  for (const [m, s] of result.entries()) out.push(m, formatFloat(s));
  return out;
}
def("ZUNION", -2, ["readonly", "key"], (ctx, args) => zsetAlgebra(ctx, args, "union", false), "Add multiple sorted sets");
def("ZINTER", -2, ["readonly", "key"], (ctx, args) => zsetAlgebra(ctx, args, "inter", false), "Intersect multiple sorted sets");
def("ZDIFF", -2, ["readonly", "key"], (ctx, args) => zsetAlgebra(ctx, args, "diff", false), "Subtract multiple sorted sets");
def("ZUNIONSTORE", -3, ["write", "key"], (ctx, args) => zsetAlgebra(ctx, args, "union", true), "Add multiple sorted sets and store the resulting sorted set in a new key");
def("ZINTERSTORE", -3, ["write", "key"], (ctx, args) => zsetAlgebra(ctx, args, "inter", true), "Intersect multiple sorted sets and store the resulting sorted set in a new key");
def("ZDIFFSTORE", -3, ["write", "key"], (ctx, args) => zsetAlgebra(ctx, args, "diff", true), "Subtract multiple sorted sets and store the resulting sorted set in a new key");
def("ZINTERCARD", -3, ["readonly", "key"], (ctx, args) => {
  const numKeys = intArg(args[1]);
  const keys = args.slice(2, 2 + numKeys);
  let limit = 0;
  for (let i = 2 + numKeys; i < args.length; i++) {
    if (String(args[i]).toUpperCase() === "LIMIT") limit = intArg(args[++i]);
    else throw syntaxError();
  }
  const sets = keys.map((key) => zsetToPlain(ctx, key));
  const size = SortedSet.combine(sets, "inter").size;
  return limit > 0 ? Math.min(size, limit) : size;
}, "Intersect multiple sorted sets and return the cardinality of the result");
def("ZSCAN", -3, ["readonly", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  const cursor = intArg(args[2]);
  let match = "*"; let count = 10;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "MATCH") match = args[++i];
    else if (opt === "COUNT") count = intArg(args[++i]);
    else throw syntaxError();
  }
  if (!e) return ["0", []];
  const entries = e.value.entries();
  const slice = entries.slice(cursor, cursor + count).filter(([m]) => globMatch(match, m));
  const next = cursor + count >= entries.length ? 0 : cursor + count;
  const out = [];
  for (const [m, s] of slice) out.push(m, formatFloat(s));
  return [String(next), out];
}, "Incrementally iterate sorted sets elements and associated scores");
def("ZRANDBMEMBER", -2, ["readonly", "key"], (ctx, args) => {
  const e = zsetEntry(ctx, args[1]);
  if (!e || e.value.size === 0) return args.length >= 3 ? [] : null;
  if (args.length === 2) return e.value.randomMembers(1)[0];
  const count = intArg(args[2]);
  const withScores = args.length >= 4 && String(args[3]).toUpperCase() === "WITHSCORES";
  const picked = e.value.randomMembers(count, withScores);
  if (!withScores) return picked;
  const out = [];
  for (const [m, s] of picked) out.push(m, formatFloat(s));
  return out;
}, "Get one or multiple random members from a sorted set");
function streamEntry(ctx, key, create = false) {
  return entry(ctx, key, "stream", create ? { type: "stream", make: () => new StreamLog() } : null);
}
function formatStreamEntries(entries) {
  return entries.map((e) => [formatStreamId(e.id), e.fields === null ? null : [...e.fields]]);
}
def("XADD", -5, ["write", "key"], (ctx, args) => {
  let i = 2;
  let nomkstream = false;
  let trim = null;
  while (i < args.length) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "NOMKSTREAM") { nomkstream = true; i++; }
    else if (opt === "MAXLEN" || opt === "MINID") {
      const kind = opt;
      i++;
      let approximate = false;
      if (args[i] === "~") { approximate = true; i++; }
      else if (args[i] === "=") i++;
      const threshold = args[i++];
      let limit = null;
      if (i < args.length && String(args[i]).toUpperCase() === "LIMIT") {
        limit = intArg(args[++i]);
        i++;
      }
      trim = { kind, threshold, approximate, limit };
    } else break;
  }
  if (i >= args.length) throw arityError("xadd");
  const idArg = args[i++];
  const fields = args.slice(i);
  if (fields.length === 0 || fields.length % 2 !== 0) {
    return new RedisError("ERR wrong number of arguments for 'xadd' command");
  }
  const existing = streamEntry(ctx, args[1]);
  if (!existing && nomkstream) return null;
  const e = existing || streamEntry(ctx, args[1], true);
  const requested = parseStreamId(idArg, true);
  if (!requested) return new RedisError("ERR Invalid stream ID specified as stream command argument");
  const added = e.value.add(fields, requested, now(ctx));
  if (!added) {
    return new RedisError("ERR The ID specified in XADD is equal or smaller than the target stream top item");
  }
  if (trim) applyStreamTrim(e.value, trim);
  touchWrite(ctx, args[1], e, "xadd");
  ctx.propagateArgs = ["XADD", args[1], formatStreamId(added.id), ...fields];
  return formatStreamId(added.id);
}, "Appends a new entry to a stream");
function applyStreamTrim(stream, trim) {
  if (trim.kind === "MAXLEN") {
    return stream.trimMaxLen(intArg(trim.threshold), trim.approximate);
  }
  const minId = parseStreamId(trim.threshold);
  if (!minId) throw new RedisError("ERR Invalid stream ID specified as stream command argument");
  return stream.trimMinId(minId, trim.approximate);
}
def("XLEN", 2, ["readonly", "key", "fast"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  return e ? e.value.length : 0;
}, "Return the number of entries in a stream");
def("XRANGE", -4, ["readonly", "key"], (ctx, args) => xrangeGeneric(ctx, args, false), "Return a range of elements in a stream, with IDs matching the specified IDs interval");
def("XREVRANGE", -4, ["readonly", "key"], (ctx, args) => xrangeGeneric(ctx, args, true), "Return a range of elements in a stream, with IDs matching the specified IDs interval, in reverse order");
function xrangeGeneric(ctx, args, reverse) {
  const e = streamEntry(ctx, args[1]);
  if (!e) return [];
  const startArg = reverse ? args[3] : args[2];
  const endArg = reverse ? args[2] : args[3];
  const start = parseStreamId(startArg);
  let end = parseStreamId(endArg);
  if (!start || !end) return new RedisError("ERR Invalid stream ID specified as stream command argument");
  if (end.seqOmitted) end = { ms: end.ms, seq: Number.MAX_SAFE_INTEGER };
  let count = -1;
  for (let i = 4; i < args.length; i++) {
    if (String(args[i]).toUpperCase() === "COUNT") count = intArg(args[++i]);
    else throw syntaxError();
  }
  return formatStreamEntries(e.value.range(start, end, count, reverse));
}
def("XREAD", -4, ["readonly", "key", "blocking"], (ctx, args) => {
  let count = -1;
  let i = 1;
  while (i < args.length && String(args[i]).toUpperCase() !== "STREAMS") {
    const opt = String(args[i]).toUpperCase();
    if (opt === "COUNT") count = intArg(args[++i]);
    else if (opt === "BLOCK") i++;
    else throw syntaxError();
    i++;
  }
  if (i >= args.length) throw syntaxError();
  i++;
  const rest = args.slice(i);
  if (rest.length % 2 !== 0) return new RedisError("ERR Unbalanced XREAD list of streams: for each stream key an ID or '$' must be specified.");
  const half = rest.length / 2;
  const keys = rest.slice(0, half);
  const ids = rest.slice(half);
  const out = [];
  keys.forEach((key, idx) => {
    const e = streamEntry(ctx, key);
    if (!e) return;
    let id = parseStreamId(ids[idx]);
    if (!id) throw new RedisError("ERR Invalid stream ID specified as stream command argument");
    if (id.dollar) id = e.value.lastId;
    const entries = e.value.readAfter(id, count);
    if (entries.length) out.push([key, formatStreamEntries(entries)]);
  });
  return out.length ? out : null;
}, "Return information about one or multiple streams, only entries with an ID greater than the last received ID reported by the caller");
def("XDEL", -3, ["write", "key"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  if (!e) return 0;
  const ids = args.slice(2).map((s) => {
    const id = parseStreamId(s);
    if (!id) throw new RedisError("ERR Invalid stream ID specified as stream command argument");
    return id;
  });
  const removed = e.value.delete(ids);
  if (removed) touchWrite(ctx, args[1], e, "xdel");
  return removed;
}, "Removes the specified entries from a stream");
def("XTRIM", -4, ["write", "key"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  if (!e) return 0;
  const kind = String(args[2]).toUpperCase();
  if (kind !== "MAXLEN" && kind !== "MINID") throw syntaxError();
  let i = 3;
  let approximate = false;
  if (args[i] === "~") { approximate = true; i++; }
  else if (args[i] === "=") i++;
  const threshold = args[i++];
  let limit = null;
  if (i < args.length && String(args[i]).toUpperCase() === "LIMIT") limit = intArg(args[++i]);
  const removed = applyStreamTrim(e.value, { kind, threshold, approximate, limit });
  if (removed) touchWrite(ctx, args[1], e, "xtrim");
  return removed;
}, "Trims the stream to a given number of items");
def("XGROUP", -2, ["write", "key"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "HELP") return ["XGROUP <subcommand> [<arg> [value] [opt] ...]", "CREATE <key> <groupname> <id or $> [MKSTREAM] [ENTRIESREAD entries_read]", "DESTROY <key> <groupname>", "CREATECONSUMER <key> <groupname> <consumername>", "DELCONSUMER <key> <groupname> <consumername>", "SETID <key> <groupname> <id or $> [ENTRIESREAD entries_read]"];
  if (sub === "CREATE") {
    if (args.length < 5) throw arityError("xgroup|create");
    const mkstream = args.slice(5).some((a) => String(a).toUpperCase() === "MKSTREAM");
    let e = streamEntry(ctx, args[2]);
    if (!e) {
      if (!mkstream) return new RedisError("ERR The XGROUP subcommand requires the key to exist. Note that for CREATE you may want to use the MKSTREAM option to create an empty stream automatically.");
      e = streamEntry(ctx, args[2], true);
    }
    const startId = parseStreamId(args[4]);
    if (!startId) return new RedisError("ERR Invalid stream ID specified as stream command argument");
    if (!e.value.createGroup(args[3], startId, mkstream)) {
      return new RedisError("BUSYGROUP Consumer Group name already exists");
    }
    touchWrite(ctx, args[2], e, "xgroup-create");
    return OK;
  }
  if (sub === "DESTROY") {
    const e = streamEntry(ctx, args[2]);
    if (!e) return 0;
    const destroyed = e.value.destroyGroup(args[3]) ? 1 : 0;
    if (destroyed) touchWrite(ctx, args[2], e, "xgroup-destroy");
    return destroyed;
  }
  if (sub === "CREATECONSUMER") {
    const e = streamEntry(ctx, args[2]);
    if (!e || !e.value.groups.has(args[3])) {
      return new RedisError(`NOGROUP No such key '${args[2]}' or consumer group '${args[3]}' in XGROUP CREATECONSUMER`);
    }
    const group = e.value.groups.get(args[3]);
    const existed = group.consumers.has(args[4]);
    group.ensureConsumer(args[4]);
    touchWrite(ctx, args[2], e, "xgroup-createconsumer");
    return existed ? 0 : 1;
  }
  if (sub === "DELCONSUMER") {
    const e = streamEntry(ctx, args[2]);
    if (!e || !e.value.groups.has(args[3])) return 0;
    const group = e.value.groups.get(args[3]);
    const consumer = group.consumers.get(args[4]);
    if (!consumer) return 0;
    const pendingCount = consumer.pending.size;
    for (const key of consumer.pending) group.pending.delete(key);
    group.consumers.delete(args[4]);
    touchWrite(ctx, args[2], e, "xgroup-delconsumer");
    return pendingCount;
  }
  if (sub === "SETID") {
    const e = streamEntry(ctx, args[2]);
    if (!e || !e.value.groups.has(args[3])) {
      return new RedisError(`NOGROUP No such key '${args[2]}' or consumer group '${args[3]}' in XGROUP SETID`);
    }
    const id = parseStreamId(args[4]);
    if (!id) return new RedisError("ERR Invalid stream ID specified as stream command argument");
    let entriesRead = null;
    for (let i = 5; i < args.length; i++) {
      if (String(args[i]).toUpperCase() === "ENTRIESREAD") entriesRead = intArg(args[++i]);
    }
    e.value.setGroupId(args[3], id, entriesRead);
    touchWrite(ctx, args[2], e, "xgroup-setid");
    return OK;
  }
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try XGROUP HELP.`);
}, "Create, destroy, and manage consumer groups");
def("XREADGROUP", -7, ["write", "key", "blocking"], (ctx, args) => {
  if (String(args[1]).toUpperCase() !== "GROUP") throw syntaxError();
  const groupName = args[2];
  const consumerName = args[3];
  let count = -1;
  let noack = false;
  let i = 4;
  while (i < args.length && String(args[i]).toUpperCase() !== "STREAMS") {
    const opt = String(args[i]).toUpperCase();
    if (opt === "COUNT") count = intArg(args[++i]);
    else if (opt === "BLOCK") i++;
    else if (opt === "NOACK") noack = true;
    else throw syntaxError();
    i++;
  }
  if (i >= args.length) throw syntaxError();
  i++;
  const rest = args.slice(i);
  if (rest.length % 2 !== 0) return new RedisError("ERR Unbalanced XREAD list of streams: for each stream key an ID or '$' must be specified.");
  const half = rest.length / 2;
  const keys = rest.slice(0, half);
  const ids = rest.slice(half);
  const out = [];
  keys.forEach((key, idx) => {
    const e = streamEntry(ctx, key);
    if (!e || !e.value.groups.has(groupName)) {
      throw new RedisError(`NOGROUP No such key '${key}' or consumer group '${groupName}' in XREADGROUP with GROUP option`);
    }
    const id = parseStreamId(ids[idx]);
    if (!id) throw new RedisError("ERR Invalid stream ID specified as stream command argument");
    const entries = e.value.readGroup(groupName, consumerName, id, count, noack, now(ctx));
    touchWrite(ctx, key, e, "xreadgroup");
    out.push([key, entries.length ? formatStreamEntries(entries) : null]);
  });
  return out;
}, "Return information about one or multiple streams using a consumer group");
def("XACK", -4, ["write", "key"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  if (!e) return 0;
  const ids = args.slice(3).map((s) => parseStreamId(s));
  const acked = e.value.ack(args[2], ids.filter(Boolean));
  if (acked) touchWrite(ctx, args[1], e, "xack");
  return acked;
}, "Marks a pending message as correctly processed");
def("XPENDING", -3, ["readonly", "key"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  if (!e || !e.value.groups.has(args[2])) {
    return new RedisError(`NOGROUP No such key '${args[1]}' or consumer group '${args[2]}'`);
  }
  if (args.length === 3) {
    const summary = e.value.pendingSummary(args[2]);
    return [summary.count, summary.minId, summary.maxId, summary.consumers];
  }
  let i = 3;
  let idle = null;
  if (String(args[i]).toUpperCase() === "IDLE") { idle = intArg(args[++i]); i++; }
  const start = parseStreamId(args[i]);
  let end = parseStreamId(args[i + 1]);
  if (end && end.seqOmitted) end = { ms: end.ms, seq: Number.MAX_SAFE_INTEGER };
  const count = intArg(args[i + 2]);
  const consumer = args[i + 3] || null;
  return e.value.pendingRange(args[2], start, end, count, consumer, idle, now(ctx));
}, "Return information and entries from a stream consumer group pending entries list");
def("XCLAIM", -6, ["write", "key"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  if (!e || !e.value.groups.has(args[2])) {
    return new RedisError(`NOGROUP No such key '${args[1]}' or consumer group '${args[2]}' in XCLAIM`);
  }
  const consumer = args[3];
  const minIdle = intArg(args[4]);
  const ids = [];
  const options = {};
  for (let i = 5; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "IDLE") options.idle = intArg(args[++i]);
    else if (opt === "TIME") options.idle = now(ctx) - intArg(args[++i]);
    else if (opt === "RETRYCOUNT") options.retryCount = intArg(args[++i]);
    else if (opt === "FORCE") options.force = true;
    else if (opt === "JUSTID") options.justId = true;
    else {
      const id = parseStreamId(args[i]);
      if (!id) return new RedisError("ERR Invalid stream ID specified as stream command argument");
      ids.push(id);
    }
  }
  const claimed = e.value.claim(args[2], consumer, minIdle, ids, options, now(ctx));
  touchWrite(ctx, args[1], e, "xclaim");
  if (options.justId) return claimed;
  return formatStreamEntries(claimed);
}, "Changes the ownership of a pending message");
def("XAUTOCLAIM", -6, ["write", "key"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  if (!e || !e.value.groups.has(args[2])) {
    return new RedisError(`NOGROUP No such key '${args[1]}' or consumer group '${args[2]}' in XAUTOCLAIM`);
  }
  let count = 100;
  let justId = false;
  for (let i = 6; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "COUNT") count = intArg(args[++i]);
    else if (opt === "JUSTID") justId = true;
    else throw syntaxError();
  }
  const start = parseStreamId(args[5]);
  const result = e.value.autoclaim(args[2], args[3], intArg(args[4]), start, count, justId, now(ctx));
  touchWrite(ctx, args[1], e, "xautoclaim");
  return [result.next, justId ? result.claimed : formatStreamEntries(result.claimed), result.deleted];
}, "Changes the ownership of many pending messages at once");
def("XINFO", -2, ["readonly", "key"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "HELP") return ["XINFO <subcommand> [<arg> [value] [opt] ...]", "STREAM <key> [FULL [COUNT <count>]]", "GROUPS <key>", "CONSUMERS <key> <groupname>"];
  if (sub === "STREAM") {
    const e = streamEntry(ctx, args[2]);
    if (!e) return new RedisError("ERR no such key");
    const s = e.value;
    const full = args.length >= 4 && String(args[3]).toUpperCase() === "FULL";
    const base = [
      "length", s.length,
      "radix-tree-keys", s.length,
      "radix-tree-nodes", s.length + 1,
      "last-generated-id", formatStreamId(s.lastId),
      "max-deleted-entry-id", formatStreamId(s.maxDeletedId),
      "entries-added", s.entriesAdded,
      "recorded-first-entry-id", s.firstId ? formatStreamId(s.firstId) : "0-0",
      "groups", s.groups.size,
      "first-entry", s.entries.length ? formatStreamEntries([s.entries[0]])[0] : null,
      "last-entry", s.entries.length ? formatStreamEntries([s.entries[s.entries.length - 1]])[0] : null,
    ];
    if (!full) return ctx.session.proto >= 3 ? new RespMap(pairUp(base)) : base;
    let count = 10;
    for (let i = 4; i < args.length; i++) {
      if (String(args[i]).toUpperCase() === "COUNT") count = intArg(args[++i]);
    }
    const groups = [...s.groups.values()].map((g) => [
      "name", g.name,
      "last-delivered-id", formatStreamId(g.lastDeliveredId),
      "entries-read", g.entriesRead,
      "lag", g.lag,
      "pel-count", g.pending.size,
      "consumers", [...g.consumers.values()].map((c) => [
        "name", c.name, "seen-time", c.seenTime, "active-time", c.activeTime, "pel-count", c.pending.size,
      ]),
    ]);
    const fullBase = [...base.slice(0, 16), "entries", formatStreamEntries(s.entries.slice(0, count)), "groups", groups];
    return fullBase;
  }
  if (sub === "GROUPS") {
    const e = streamEntry(ctx, args[2]);
    if (!e) return new RedisError("ERR no such key");
    return [...e.value.groups.values()].map((g) => [
      "name", g.name,
      "consumers", g.consumers.size,
      "pending", g.pending.size,
      "last-delivered-id", formatStreamId(g.lastDeliveredId),
      "entries-read", g.entriesRead,
      "lag", g.lag,
    ]);
  }
  if (sub === "CONSUMERS") {
    const e = streamEntry(ctx, args[2]);
    if (!e || !e.value.groups.has(args[3])) {
      return new RedisError(`NOGROUP No such key '${args[2]}' or consumer group '${args[3]}'`);
    }
    const group = e.value.groups.get(args[3]);
    return [...group.consumers.values()].map((c) => [
      "name", c.name,
      "pending", c.pending.size,
      "idle", Math.max(0, now(ctx) - c.seenTime),
      "inactive", Math.max(0, now(ctx) - c.activeTime),
    ]);
  }
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try XINFO HELP.`);
}, "Return information about streams and consumer groups");
function pairUp(flat) {
  const pairs = [];
  for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i], flat[i + 1]]);
  return pairs;
}
def("XSETID", -3, ["write", "key"], (ctx, args) => {
  const e = streamEntry(ctx, args[1]);
  if (!e) return new RedisError("ERR no such key");
  const id = parseStreamId(args[2]);
  if (!id) return new RedisError("ERR Invalid stream ID specified as stream command argument");
  if (compareStreamId(id, e.value.lastId) < 0) {
    return new RedisError("ERR The ID specified in XSETID is smaller than the target stream top item");
  }
  e.value.lastId = id;
  for (let i = 3; i < args.length; i++) {
    const opt = String(args[i]).toUpperCase();
    if (opt === "ENTRIESADDED") e.value.entriesAdded = intArg(args[++i]);
    else if (opt === "MAXDELETEDID") e.value.maxDeletedId = parseStreamId(args[++i]);
    else throw syntaxError();
  }
  touchWrite(ctx, args[1], e, "xsetid");
  return OK;
}, "Set a stream to a specific last delivered ID value");
def("PFADD", -2, ["write", "key"], (ctx, args) => {
  let e = entry(ctx, args[1]);
  if (e && e.type !== "hll") {
    if (e.type === "string" && String(e.value).startsWith("HYLL")) {
      e = db(ctx).set(args[1], "hll", new HyperLogLog(), { now: now(ctx) });
    } else throw wrongType();
  }
  if (!e) e = db(ctx).set(args[1], "hll", new HyperLogLog(), { now: now(ctx) });
  let changed = 0;
  for (const value of args.slice(2)) changed |= e.value.add(value);
  if (args.length > 2) touchWrite(ctx, args[1], e, "pfadd");
  return changed;
}, "Adds the specified elements to the specified HyperLogLog");
def("PFCOUNT", -2, ["readonly", "key"], (ctx, args) => {
  if (args.length === 2) {
    const e = entry(ctx, args[1]);
    if (!e) return 0;
    if (e.type !== "hll") throw wrongType();
    return e.value.count();
  }
  const merged = new HyperLogLog();
  for (const key of args.slice(1)) {
    const e = entry(ctx, key);
    if (!e) continue;
    if (e.type !== "hll") throw wrongType();
    merged.merge(e.value);
  }
  return merged.count();
}, "Return the approximated cardinality of the set observed by the HyperLogLog at key");
def("PFMERGE", -2, ["write", "key"], (ctx, args) => {
  const merged = new HyperLogLog();
  for (const key of args.slice(2)) {
    const e = entry(ctx, key);
    if (!e) continue;
    if (e.type !== "hll") throw wrongType();
    merged.merge(e.value);
  }
  const dest = entry(ctx, args[1]);
  if (dest && dest.type === "hll") merged.merge(dest.value);
  else if (dest) throw wrongType();
  db(ctx).set(args[1], "hll", merged, { now: now(ctx) });
  return OK;
}, "Merge N different HyperLogLogs into a single one");
def("PFDEBUG", -3, ["readonly", "key"], (ctx, args) => {
  const e = entry(ctx, args[2]);
  if (!e || e.type !== "hll") return new RedisError("ERR key is not a valid HyperLogLog string value.");
  if (String(args[1]).toUpperCase() === "ENCODING") return "dense";
  return new RedisError("ERR unknown PFDEBUG subcommand");
}, "Internal commands for debugging HyperLogLog values");
def("SUBSCRIBE", -2, ["pubsub", "noscript"], (ctx, args) => {
  const replies = [];
  for (const channel of args.slice(1)) {
    const count = ctx.server.pubsub.subscribe(ctx.session, channel);
    replies.push(["subscribe", channel, count]);
  }
  ctx.session.outbox.push(...replies.slice(0, -1));
  return replies[replies.length - 1];
}, "Listen for messages published to the given channels");
def("SSUBSCRIBE", -2, ["pubsub", "noscript"], (ctx, args) => {
  const replies = [];
  for (const channel of args.slice(1)) {
    const count = ctx.server.pubsub.subscribe(ctx.session, channel, true);
    ctx.session.shardChannels.add(channel);
    replies.push(["ssubscribe", channel, count]);
  }
  ctx.session.outbox.push(...replies.slice(0, -1));
  return replies[replies.length - 1];
}, "Listen for messages published to the given shard channels");
def("UNSUBSCRIBE", -1, ["pubsub", "noscript"], (ctx, args) => {
  const channels = args.length > 1 ? args.slice(1) : [...ctx.session.channels];
  if (channels.length === 0) return ["unsubscribe", null, 0];
  const replies = [];
  for (const channel of channels) {
    const count = ctx.server.pubsub.unsubscribe(ctx.session, channel);
    replies.push(["unsubscribe", channel, count]);
  }
  ctx.session.outbox.push(...replies.slice(0, -1));
  return replies[replies.length - 1];
}, "Stop listening for messages posted to the given channels");
def("SUNSUBSCRIBE", -1, ["pubsub", "noscript"], (ctx, args) => {
  const channels = args.length > 1 ? args.slice(1) : [...ctx.session.shardChannels];
  if (channels.length === 0) return ["sunsubscribe", null, 0];
  const replies = [];
  for (const channel of channels) {
    const count = ctx.server.pubsub.unsubscribe(ctx.session, channel, true);
    replies.push(["sunsubscribe", channel, count]);
  }
  ctx.session.outbox.push(...replies.slice(0, -1));
  return replies[replies.length - 1];
}, "Stop listening for messages posted to the given shard channels");
def("PSUBSCRIBE", -2, ["pubsub", "noscript"], (ctx, args) => {
  const replies = [];
  for (const pattern of args.slice(1)) {
    const count = ctx.server.pubsub.psubscribe(ctx.session, pattern);
    replies.push(["psubscribe", pattern, count]);
  }
  ctx.session.outbox.push(...replies.slice(0, -1));
  return replies[replies.length - 1];
}, "Listen for messages published to channels matching the given patterns");
def("PUNSUBSCRIBE", -1, ["pubsub", "noscript"], (ctx, args) => {
  const patterns = args.length > 1 ? args.slice(1) : [...ctx.session.patterns];
  if (patterns.length === 0) return ["punsubscribe", null, 0];
  const replies = [];
  for (const pattern of patterns) {
    const count = ctx.server.pubsub.punsubscribe(ctx.session, pattern);
    replies.push(["punsubscribe", pattern, count]);
  }
  ctx.session.outbox.push(...replies.slice(0, -1));
  return replies[replies.length - 1];
}, "Stop listening for messages posted to channels matching the given patterns");
def("PUBLISH", 3, ["pubsub", "fast"], (ctx, args) => ctx.server.pubsub.publish(args[1], args[2]), "Post a message to a channel");
def("SPUBLISH", 3, ["pubsub", "fast"], (ctx, args) => ctx.server.pubsub.publish(args[1], args[2], true), "Post a message to a shard channel");
def("PUBSUB", -2, ["readonly", "noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "CHANNELS") return ctx.server.pubsub.channelNames(args[2] || null);
  if (sub === "SHARDCHANNELS") return ctx.server.pubsub.shardChannelNames(args[2] || null);
  if (sub === "NUMSUB") {
    const out = [];
    for (const channel of args.slice(2)) out.push(channel, ctx.server.pubsub.numSub(channel));
    return out;
  }
  if (sub === "NUMPAT") return ctx.server.pubsub.numPat();
  if (sub === "HELP") return ["PUBSUB <subcommand> [<arg> [value] [opt] ...]", "CHANNELS [pattern]", "NUMPAT", "NUMSUB [channel ...]", "SHARDCHANNELS [pattern]"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try PUBSUB HELP.`);
}, "Inspect the state of the Pub/Sub subsystem");
def("MULTI", 1, ["noscript", "fast"], (ctx) => {
  if (ctx.session.multi.active) return new RedisError("ERR MULTI calls can not be nested");
  ctx.session.multi = { active: true, queue: [], error: false };
  return OK;
}, "Mark the start of a transaction block");
def("DISCARD", 1, ["noscript", "fast"], (ctx) => {
  if (!ctx.session.multi.active) return new RedisError("ERR DISCARD without MULTI");
  ctx.session.multi = { active: false, queue: [], error: false };
  ctx.session.watching.clear();
  return OK;
}, "Discard all commands issued after MULTI");
def("EXEC", 1, ["noscript"], (ctx) => {
  if (!ctx.session.multi.active) return new RedisError("ERR EXEC without MULTI");
  const queue = ctx.session.multi.queue;
  const hadError = ctx.session.multi.error;
  ctx.session.multi = { active: false, queue: [], error: false };
  if (hadError) {
    ctx.session.watching.clear();
    return new RedisError("EXECABORT Transaction discarded because of previous errors.");
  }
  for (const [watchKey, snapshot] of ctx.session.watching) {
    const database = ctx.server.keyspace.db(snapshot.dbIndex);
    if (database.flushVersion !== snapshot.flushVersion || database.versionOf(watchKey) !== snapshot.version) {
      ctx.session.watching.clear();
      ctx.server.stats.txAborts++;
      return null;
    }
  }
  ctx.session.watching.clear();
  const replies = [];
  for (const queued of queue) {
    replies.push(ctx.server.execute(queued, ctx.session, { inExec: true, now: now(ctx) }));
  }
  ctx.server.stats.txExecs++;
  return replies;
}, "Execute all commands issued after MULTI");
def("WATCH", -2, ["noscript", "fast"], (ctx, args) => {
  if (ctx.session.multi.active) return new RedisError("ERR WATCH inside MULTI is not allowed");
  for (const key of args.slice(1)) {
    ctx.session.watching.set(key, {
      dbIndex: ctx.session.dbIndex,
      version: db(ctx).versionOf(key),
      flushVersion: db(ctx).flushVersion,
    });
  }
  return OK;
}, "Watch the given keys to determine execution of the MULTI/EXEC block");
def("UNWATCH", 1, ["noscript", "fast"], (ctx) => {
  ctx.session.watching.clear();
  return OK;
}, "Forget about all watched keys");
def("EVAL", -3, ["noscript", "script"], (ctx, args) => evalGeneric(ctx, args, false), "Execute a Lua script server side");
def("EVALSHA", -3, ["noscript", "script"], (ctx, args) => evalGeneric(ctx, args, true), "Execute a Lua script server side");
def("EVAL_RO", -3, ["readonly", "noscript", "script"], (ctx, args) => evalGeneric(ctx, args, false), "Execute a read-only Lua script server side");
def("EVALSHA_RO", -3, ["readonly", "noscript", "script"], (ctx, args) => evalGeneric(ctx, args, true), "Execute a read-only Lua script server side");
function evalGeneric(ctx, args, bySha) {
  const numKeys = intArg(args[2]);
  if (numKeys < 0) return new RedisError("ERR Number of keys can't be negative");
  if (numKeys > args.length - 3) return new RedisError("ERR Number of keys can't be greater than number of args");
  const keys = args.slice(3, 3 + numKeys);
  const argv = args.slice(3 + numKeys);
  let source;
  if (bySha) {
    source = ctx.server.scripts.get(args[1]);
    if (!source) {
      ctx.server.scripts.stats.evalshaMisses++;
      return new RedisError("NOSCRIPT No matching script. Please use EVAL.");
    }
    ctx.server.scripts.stats.evalshaHits++;
  } else {
    source = args[1];
    ctx.server.scripts.load(source);
  }
  ctx.server.scripts.stats.evals++;
  if ((ctx.session.scriptDepth || 0) > 16) return new RedisError("ERR script recursion limit exceeded");
  ctx.session.scriptDepth = (ctx.session.scriptDepth || 0) + 1;
  try {
    return ctx.server.scriptEngine.run(source, keys, argv, ctx);
  } catch (e) {
    ctx.server.scripts.stats.errors++;
    if (e instanceof RedisError) return e;
    return new RedisError(`ERR ${e.message}`);
  } finally {
    ctx.session.scriptDepth--;
  }
}
def("SCRIPT", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "LOAD") {
    if (args.length !== 3) throw arityError("script|load");
    return ctx.server.scripts.load(args[2]);
  }
  if (sub === "EXISTS") return ctx.server.scripts.exists(args.slice(2));
  if (sub === "FLUSH") {
    ctx.server.scripts.flush();
    return OK;
  }
  if (sub === "DEBUG") return OK;
  if (sub === "KILL") return new RedisError("NOTBUSY No scripts in execution right now.");
  if (sub === "HELP") return ["SCRIPT <subcommand> [<arg> [value] [opt] ...]", "EXISTS <sha1> [<sha1> ...]", "FLUSH [ASYNC|SYNC]", "KILL", "LOAD <script>"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try SCRIPT HELP.`);
}, "Manage the script cache");
def("FCALL", -3, ["noscript", "script"], (ctx, args) => fcallGeneric(ctx, args), "Invoke a function");
def("FCALL_RO", -3, ["readonly", "noscript", "script"], (ctx, args) => fcallGeneric(ctx, args), "Invoke a read-only function");
function fcallGeneric(ctx, args) {
  const source = ctx.server.scripts.functions.get(args[1]);
  if (!source) return new RedisError("ERR Function not found");
  return evalGeneric(ctx, ["EVAL", source, args[2], ...args.slice(3)], false);
}
def("FUNCTION", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "LOAD") {
    const name = args[2];
    const source = args[args.length - 1];
    ctx.server.scripts.registerFunction(name, source);
    return name;
  }
  if (sub === "LIST") {
    return ctx.server.scripts.listFunctions().map((name) => ["name", name, "engine", "LUA", "description", null, "flags", []]);
  }
  if (sub === "DELETE") return ctx.server.scripts.deleteFunction(args[2]) ? OK : new RedisError("ERR Library not found");
  if (sub === "FLUSH") {
    ctx.server.scripts.functions.clear();
    return OK;
  }
  if (sub === "STATS") return ["running_script", null, "engines", ["LUA", ["libraries_count", ctx.server.scripts.functions.size, "functions_count", ctx.server.scripts.functions.size]]];
  if (sub === "HELP") return ["FUNCTION <subcommand> [<arg> [value] [opt] ...]", "LOAD [REPLACE] <function-code>", "LIST [LIBRARYNAME <pattern>] [WITHCODE]", "DELETE <library-name>", "FLUSH [ASYNC|SYNC]", "STATS"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try FUNCTION HELP.`);
}, "Manage functions");
def("INFO", -1, ["readonly", "noscript"], (ctx, args) => ctx.server.info(args[1] || "default"), "Get information and statistics about the server");
def("TIME", 1, ["readonly", "fast", "noscript"], (ctx) => {
  const ms = now(ctx);
  return [String(Math.floor(ms / 1000)), String((ms % 1000) * 1000)];
}, "Return the current server time");
def("COMMAND", -1, ["readonly", "noscript"], (ctx, args) => {
  if (args.length === 1) return commandListReply();
  const sub = String(args[1]).toUpperCase();
  if (sub === "COUNT") return COMMANDS.size;
  if (sub === "LIST") {
    let pattern = null;
    for (let i = 2; i < args.length; i++) {
      if (String(args[i]).toUpperCase() === "FILTERBY") {
        const kind = String(args[++i]).toUpperCase();
        if (kind === "PATTERN") pattern = args[++i];
        else if (kind === "MODULE") i++;
        else if (kind === "ACLCAT") i++;
      }
    }
    const names = [...COMMANDS.keys()].map((n) => n.toLowerCase());
    return pattern ? names.filter((n) => globMatch(pattern, n)) : names;
  }
  if (sub === "INFO") {
    return args.slice(2).map((name) => {
      const cmd = COMMANDS.get(String(name).toUpperCase());
      return cmd ? commandInfoReply(cmd) : null;
    });
  }
  if (sub === "DOCS") {
    const names = args.length > 2 ? args.slice(2) : [...COMMANDS.keys()];
    const out = [];
    for (const name of names) {
      const cmd = COMMANDS.get(String(name).toUpperCase());
      if (!cmd) continue;
      out.push(name.toLowerCase(), ["summary", cmd.summary, "since", "1.0.0", "group", commandGroup(cmd.name), "complexity", "O(1)", "arguments", []]);
    }
    return out;
  }
  if (sub === "GETKEYS" || sub === "GETKEYSANDFLAGS") {
    const inner = args.slice(2);
    const keys = extractKeys(inner);
    if (sub === "GETKEYS") return keys;
    return keys.map((k) => [k, ["RW", "access"]]);
  }
  if (sub === "HELP") return ["COMMAND [subcommand]", "COUNT", "DOCS [<command-name> ...]", "GETKEYS <full-command>", "INFO [<command-name> ...]", "LIST [FILTERBY <filter> <value>]"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try COMMAND HELP.`);
}, "Get array of Redis command details");
function commandGroup(name) {
  if (name.startsWith("H")) return "hash";
  if (name.startsWith("L") || name.startsWith("B") && name.includes("POP")) return "list";
  if (name.startsWith("S") && !name.startsWith("SCRIPT")) return "set";
  if (name.startsWith("Z") || name.startsWith("BZ")) return "sorted-set";
  if (name.startsWith("X")) return "stream";
  if (["SUBSCRIBE", "PUBLISH", "PSUBSCRIBE"].includes(name)) return "pubsub";
  if (["MULTI", "EXEC", "WATCH"].includes(name)) return "transactions";
  if (["EVAL", "SCRIPT", "FCALL"].includes(name)) return "scripting";
  return "generic";
}
function commandInfoReply(cmd) {
  return [
    cmd.name.toLowerCase(),
    cmd.arity,
    [...cmd.flags],
    cmd.flags.has("key") ? 1 : 0,
    cmd.flags.has("key") ? 1 : 0,
    1,
    [],
  ];
}
function commandListReply() {
  return [...COMMANDS.values()].map(commandInfoReply);
}
def("CONFIG", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "GET") {
    const pattern = args[2] || "*";
    const out = [];
    for (const [key, value] of Object.entries(ctx.server.configView())) {
      if (globMatch(pattern, key)) out.push(key, String(value));
    }
    return ctx.session.proto >= 3 ? new RespMap(pairUp(out)) : out;
  }
  if (sub === "SET") {
    if (args.length % 2 !== 0) throw arityError("config|set");
    for (let i = 2; i < args.length; i += 2) {
      const result = ctx.server.setConfig(args[i], args[i + 1]);
      if (result instanceof RedisError) return result;
    }
    return OK;
  }
  if (sub === "RESETSTAT") {
    ctx.server.resetStats();
    return OK;
  }
  if (sub === "REWRITE") return OK;
  if (sub === "HELP") return ["CONFIG <subcommand> [<arg> [value] [opt] ...]", "GET [<pattern>]", "SET <parameter> <value> [<parameter> <value> ...]", "RESETSTAT", "REWRITE"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try CONFIG HELP.`);
}, "Get and set server configuration parameters");
def("CLIENT", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "ID") return ctx.session.id;
  if (sub === "SETNAME") { ctx.session.name = args[2] || null; return OK; }
  if (sub === "GETNAME") return ctx.session.name;
  if (sub === "SETINFO") return OK;
  if (sub === "INFO") return ctx.server.clientInfo(ctx.session);
  if (sub === "LIST") {
    const typeFilter = args.length >= 4 && String(args[2]).toUpperCase() === "TYPE" ? args[3] : null;
    return ctx.server.clientList(typeFilter);
  }
  if (sub === "KILL") {
    let killed = 0;
    for (const session of [...ctx.server.sessions]) {
      if (session === ctx.session) continue;
      session.closed = true;
      ctx.server.closeSession(session);
      killed++;
    }
    return killed;
  }
  if (sub === "PAUSE" || sub === "UNPAUSE" || sub === "TRACKING" || sub === "CACHING" || sub === "REPLY") {
    if (sub === "REPLY") ctx.session.replyMode = String(args[2] || "ON").toUpperCase();
    return OK;
  }
  if (sub === "HELP") return ["CLIENT <subcommand> [<arg> [value] [opt] ...]", "ID", "INFO", "KILL", "LIST [TYPE <type>]", "GETNAME", "SETNAME <name>"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try CLIENT HELP.`);
}, "Manage client connections");
def("ACL", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "WHOAMI") return ctx.session.user || "default";
  if (sub === "USERS") return [...ctx.server.aclUsers.keys()];
  if (sub === "LIST") {
    return [...ctx.server.aclUsers.entries()].map(([name, user]) => {
      const parts = ["user", name, user.enabled ? "on" : "off"];
      parts.push(user.password === null ? "nopass" : `>${user.password}`);
      parts.push(user.keys || "~*");
      parts.push(user.commands === null ? "+@all" : [...user.commands].map((c) => `+${c.toLowerCase()}`).join(" "));
      return parts.join(" ");
    });
  }
  if (sub === "GETUSER") {
    const user = ctx.server.aclUsers.get(args[2]);
    if (!user) return null;
    return ["flags", [user.enabled ? "on" : "off", user.password === null ? "nopass" : "allpass"], "passwords", [], "commands", user.commands === null ? "+@all" : [...user.commands].join(" "), "keys", user.keys || "~*", "channels", "&*", "selectors", []];
  }
  if (sub === "SETUSER") {
    const name = args[2];
    let user = ctx.server.aclUsers.get(name);
    if (!user) {
      user = { password: null, enabled: false, commands: new Set(), keys: "~*" };
      ctx.server.aclUsers.set(name, user);
    }
    for (const rule of args.slice(3)) {
      if (rule === "on") user.enabled = true;
      else if (rule === "off") user.enabled = false;
      else if (rule === "nopass") user.password = null;
      else if (rule.startsWith(">")) user.password = rule.slice(1);
      else if (rule.startsWith("~")) user.keys = rule;
      else if (rule === "+@all" || rule === "allcommands") user.commands = null;
      else if (rule === "-@all" || rule === "nocommands") user.commands = new Set();
      else if (rule.startsWith("+")) {
        if (user.commands === null) user.commands = new Set();
        user.commands.add(rule.slice(1).toUpperCase());
      } else if (rule.startsWith("-") && user.commands) user.commands.delete(rule.slice(1).toUpperCase());
      else if (rule === "reset") {
        user.password = null; user.enabled = false; user.commands = new Set(); user.keys = "~*";
      }
    }
    return OK;
  }
  if (sub === "DELUSER") {
    let n = 0;
    for (const name of args.slice(2)) {
      if (name !== "default" && ctx.server.aclUsers.delete(name)) n++;
    }
    return n;
  }
  if (sub === "CAT") {
    if (args.length === 2) return ["keyspace", "read", "write", "set", "sortedset", "list", "hash", "string", "bitmap", "hyperloglog", "geo", "stream", "pubsub", "admin", "fast", "slow", "blocking", "dangerous", "connection", "transaction", "scripting"];
    const category = String(args[2]).toLowerCase();
    return [...COMMANDS.values()]
      .filter((cmd) => commandGroup(cmd.name) === category || cmd.flags.has(category))
      .map((cmd) => cmd.name.toLowerCase());
  }
  if (sub === "GENPASS") return ctx.server.generatePassword(intArg(args[2] || "256"));
  if (sub === "LOG") return [];
  if (sub === "HELP") return ["ACL <subcommand> [<arg> [value] [opt] ...]", "WHOAMI", "USERS", "LIST", "GETUSER <username>", "SETUSER <username> [<rule> ...]", "DELUSER <username> [<username> ...]", "CAT [<categoryname>]", "GENPASS [<bits>]"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try ACL HELP.`);
}, "Manage ACL users and rules");
def("SLOWLOG", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "GET") {
    const count = args.length >= 3 ? intArg(args[2]) : 10;
    return ctx.server.stats.slowlog.toArray().slice(-count).reverse().map((entry) => [
      entry.id, entry.at, entry.durationUs, entry.args, ctx.server.clientInfo(ctx.session), ctx.session.name || "",
    ]);
  }
  if (sub === "LEN") return ctx.server.stats.slowlog.length;
  if (sub === "RESET") { ctx.server.stats.slowlog.clear(); return OK; }
  if (sub === "HELP") return ["SLOWLOG <subcommand> [<arg> [value] [opt] ...]", "GET [<count>]", "LEN", "RESET"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try SLOWLOG HELP.`);
}, "Manage the slow log");
def("LATENCY", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "LATEST") {
    return [["command", Math.floor(now(ctx) / 1000), Math.round(ctx.server.stats.latency.max / 1000), Math.round(ctx.server.stats.latency.max / 1000)]];
  }
  if (sub === "HISTORY") return [];
  if (sub === "RESET") { ctx.server.stats.latency.reset(); return 1; }
  if (sub === "DOCTOR") return "Dave, I have observed a latency spike. Everything is fine.\n";
  if (sub === "HELP") return ["LATENCY <subcommand> [<arg> [value] [opt] ...]", "DOCTOR", "HISTORY <event>", "LATEST", "RESET [<event> ...]"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try LATENCY HELP.`);
}, "Inspect latency data");
def("MEMORY", -2, ["readonly", "noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "USAGE") {
    const usage = db(ctx).memoryUsage(args[2], now(ctx));
    return usage;
  }
  if (sub === "STATS") {
    const total = ctx.server.keyspace.totalMemory();
    return ["peak.allocated", total, "total.allocated", total, "startup.allocated", 0, "used.lua", 0, "db.0", ["overhead.hashtable.main", 0, "overhead.hashtable.expires", 0], "keys.count", ctx.server.keyspace.totalKeys(), "keys.bytes-per-key", ctx.server.keyspace.totalKeys() ? Math.floor(total / ctx.server.keyspace.totalKeys()) : 0, "dataset.bytes", total, "dataset.percentage", "100", "peak.percentage", "100", "allocator.allocated", total, "allocator.active", total, "allocator.resident", total, "allocator-fragmentation.ratio", "1.00", "allocator-fragmentation.bytes", 0, "allocator-rss.ratio", "1.00", "allocator-rss.bytes", 0, "rss-overhead.ratio", "1.00", "rss-overhead.bytes", 0, "fragmentation", "1.00", "fragmentation.bytes", 0];
  }
  if (sub === "DOCTOR") return `Hi, I am PawDB. Memory usage is ${humanBytes(ctx.server.keyspace.totalMemory())}. Everything looks fine.\n`;
  if (sub === "PURGE") return OK;
  if (sub === "MALLOC-STATS") return "pawdb allocator: no fragmentation\n";
  if (sub === "HELP") return ["MEMORY <subcommand> [<arg> [value] [opt] ...]", "USAGE <key> [SAMPLES <count>]", "STATS", "DOCTOR", "PURGE", "MALLOC-STATS"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try MEMORY HELP.`);
}, "Inspect memory usage");
def("SAVE", 1, ["noscript", "admin"], (ctx) => {
  ctx.server.saveSnapshot();
  return OK;
}, "Synchronously save the dataset to disk");
def("BGSAVE", -1, ["noscript", "admin"], (ctx, args) => {
  if (args.length > 2) throw arityError("bgsave");
  ctx.server.saveSnapshot();
  return new SimpleString("Background saving started");
}, "Asynchronously save the dataset to disk");
def("LASTSAVE", 1, ["readonly", "noscript"], (ctx) => {
  const at = ctx.server.persistence.lastSave || ctx.server.startedAt;
  return Math.floor(at / 1000);
}, "Get the UNIX time stamp of the last successful save to disk");
def("BGREWRITEAOF", 1, ["noscript", "admin"], (ctx) => {
  ctx.server.persistence.aof.rewrite(ctx.server.keyspace);
  return new SimpleString("Background append only file rewriting started");
}, "Asynchronously rewrite the append-only file");
def("ROLE", 1, ["readonly", "noscript"], (ctx) => ctx.server.replication.roleReply(), "Return the role of the instance in the context of replication");
def("REPLICAOF", 3, ["noscript", "admin"], (ctx, args) => {
  if (String(args[1]).toUpperCase() === "NO" && String(args[2]).toUpperCase() === "ONE") {
    ctx.server.replication.becomeMaster();
    return OK;
  }
  ctx.server.replication.becomeReplica(args[1], intArg(args[2]));
  return OK;
}, "Make the server a replica of another instance, or promote it to master");
def("SLAVEOF", 3, ["noscript", "admin"], (ctx, args) => COMMANDS.get("REPLICAOF").handler(ctx, args), "Make the server a replica of another instance, or promote it to master");
def("WAIT", 3, ["noscript"], (ctx, args) => ctx.server.replication.waitForAcks(intArg(args[1]), intArg(args[2])), "Wait for the synchronous replication of all the write commands sent in the context of the current connection");
def("WAITAOF", 4, ["noscript"], (ctx) => ctx.server.persistence.aof.enabled ? 1 : 0, "Wait for the synchronous replication of all the write commands sent in the context of the current connection");
def("PSYNC", 3, ["noscript", "admin"], (ctx, args) => {
  const result = ctx.server.replication.psync(args[1], intArg(args[2]), () => ctx.server.saveSnapshot().buffer);
  return new SimpleString(result.type === "full" ? `FULLRESYNC ${result.replId} ${result.offset}` : `CONTINUE ${result.replId}`);
}, "Internal command used for replication");
def("SYNC", 1, ["noscript", "admin"], (ctx) => {
  ctx.server.replication.stats.fullSyncs++;
  return ctx.server.saveSnapshot().buffer.toString("binary");
}, "Internal command used for replication");
def("CLUSTER", -2, ["noscript"], (ctx, args) => clusterCommand(ctx, args), "Manage cluster nodes and slots");
function clusterCommand(ctx, args) {
  const cluster = ctx.server.cluster;
  const sub = String(args[1]).toUpperCase();
  if (sub === "KEYSLOT") return keySlot(args[2]);
  if (sub === "INFO") return cluster.info();
  if (sub === "NODES") return cluster.nodesDescription();
  if (sub === "SLOTS") return cluster.slotsDescription();
  if (sub === "SHARDS") return cluster.shardsDescription();
  if (sub === "MYID") return cluster.myId;
  if (sub === "MYSHARDID") return cluster.myId;
  if (sub === "ADDSLOTS") {
    const slots = args.slice(2).map(intArg);
    cluster.addSlots(cluster.myId, slots);
    return OK;
  }
  if (sub === "ADDSLOTSRANGE") {
    for (let i = 2; i < args.length; i += 2) cluster.assignSlots(cluster.myId, intArg(args[i]), intArg(args[i + 1]));
    return OK;
  }
  if (sub === "DELSLOTS") {
    cluster.deleteSlots(args.slice(2).map(intArg));
    return OK;
  }
  if (sub === "DELSLOTSRANGE") {
    for (let i = 2; i < args.length; i += 2) {
      const slots = [];
      for (let s = intArg(args[i]); s <= intArg(args[i + 1]); s++) slots.push(s);
      cluster.deleteSlots(slots);
    }
    return OK;
  }
  if (sub === "COUNTKEYSINSLOT") return cluster.countKeysInSlot(intArg(args[2]), ctx.server.keyspace);
  if (sub === "GETKEYSINSLOT") return cluster.keysInSlot(intArg(args[2]), ctx.server.keyspace, intArg(args[3]));
  if (sub === "SETSLOT") {
    const slot = intArg(args[2]);
    const action = String(args[3]).toUpperCase();
    if (action === "NODE") cluster.assignSlots(args[4], slot, slot);
    else if (action === "MIGRATING") cluster.setMigrating(slot, args[4]);
    else if (action === "IMPORTING") cluster.setImporting(slot, args[4]);
    else if (action === "STABLE") cluster.clearSlotState(slot);
    else throw syntaxError();
    return OK;
  }
  if (sub === "MEET") {
    const host = args[2];
    const port = intArg(args[3]);
    cluster.addNode(args[4] || `${host}:${port}`, host, port);
    return OK;
  }
  if (sub === "FORGET") return cluster.forgetNode(args[2]) ? OK : new RedisError("ERR Unknown node");
  if (sub === "REPLICATE") return cluster.replicate(args[2]) ? OK : new RedisError("ERR Unknown node");
  if (sub === "FAILOVER") return cluster.failover() ? OK : new RedisError("ERR You should send CLUSTER FAILOVER to a replica");
  if (sub === "RESET") {
    cluster.reset(String(args[2] || "").toUpperCase() === "HARD");
    return OK;
  }
  if (sub === "BUMPEPOCH") {
    cluster.configEpoch++;
    return new SimpleString(`BUMPED ${cluster.configEpoch}`);
  }
  if (sub === "COUNT-FAILURE-REPORTS") return 0;
  if (sub === "HELP") return ["CLUSTER <subcommand> [<arg> [value] [opt] ...]", "KEYSLOT <key>", "INFO", "NODES", "SLOTS", "SHARDS", "ADDSLOTS <slot> [<slot> ...]", "DELSLOTS <slot> [<slot> ...]", "SETSLOT <slot> <MIGRATING|IMPORTING|STABLE|NODE> [<node-id>]", "MEET <ip> <port> [<node-id>]", "FORGET <node-id>", "REPLICATE <node-id>", "FAILOVER", "RESET [HARD|SOFT]"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try CLUSTER HELP.`);
}
def("ASKING", 1, ["noscript", "fast"], (ctx) => { ctx.session.asking = true; return OK; }, "Cluster ASKING flag");
def("READONLY", 1, ["noscript", "fast"], (ctx) => { ctx.session.readOnlyCluster = true; return OK; }, "Enables read queries for a connection to a cluster replica node");
def("READWRITE", 1, ["noscript", "fast"], (ctx) => { ctx.session.readOnlyCluster = false; return OK; }, "Disables read queries for a connection to a cluster replica node");
def("SHUTDOWN", -1, ["noscript", "admin"], (ctx, args) => {
  const save = !args.some((a) => String(a).toUpperCase() === "NOSAVE");
  if (save) ctx.server.saveSnapshot();
  ctx.server.shuttingDown = true;
  ctx.session.closed = true;
  return OK;
}, "Synchronously save the dataset to disk and then shut down the server");
def("DEBUG", -2, ["noscript", "admin"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "OBJECT") {
    const info = db(ctx).objectInfo(args[2], now(ctx));
    if (!info) return new RedisError("ERR no such key");
    return `Value at:0x0 refcount:${info.refcount} encoding:${info.encoding} serializedlength:${db(ctx).memoryUsage(args[2], now(ctx))} lru:${Math.floor(now(ctx) / 1000)} lru_seconds_idle:${info.idletime}`;
  }
  if (sub === "SLEEP") return OK;
  if (sub === "RELOAD") {
    if (ctx.server.persistence.snapshotBuffer) ctx.server.loadSnapshot(ctx.server.persistence.snapshotBuffer);
    return OK;
  }
  if (sub === "HELP") return ["DEBUG <subcommand> [<arg> [value] [opt] ...]", "OBJECT <key>", "RELOAD", "SLEEP <seconds>"];
  return new RedisError(`ERR unknown subcommand '${args[1]}'. Try DEBUG HELP.`);
}, "A container for debugging commands");
def("MODULE", -2, ["noscript"], (ctx, args) => {
  const sub = String(args[1]).toUpperCase();
  if (sub === "LIST") return [];
  if (sub === "HELP") return ["MODULE <subcommand> [<arg> [value] [opt] ...]", "LIST"];
  return new RedisError("ERR unknown subcommand or wrong number of arguments for 'MODULE'. Try MODULE HELP.");
}, "Manage modules");
export function extractKeys(args) {
  if (!args || args.length === 0) return [];
  const name = String(args[0]).toUpperCase();
  const rest = args.slice(1).map(String);
  const allRest = new Set(["DEL", "UNLINK", "EXISTS", "TOUCH", "MGET", "SUNION", "SINTER", "SDIFF", "PFCOUNT"]);
  if (allRest.has(name)) return rest;
  if (name === "MSET" || name === "MSETNX") return rest.filter((_, i) => i % 2 === 0);
  if (["RENAME", "RENAMENX", "COPY", "LMOVE", "BLMOVE", "RPOPLPUSH", "BRPOPLPUSH", "SMOVE", "ZRANGESTORE"].includes(name)) {
    return rest.slice(0, 2);
  }
  if (["SUNIONSTORE", "SINTERSTORE", "SDIFFSTORE", "ZUNIONSTORE", "ZINTERSTORE", "ZDIFFSTORE", "PFMERGE"].includes(name)) {
    const start = name.startsWith("Z") && name !== "PFMERGE" ? 2 : 1;
    if (name.startsWith("Z")) {
      const numKeys = Number(rest[1]) || 0;
      return [rest[0], ...rest.slice(2, 2 + numKeys)];
    }
    void start;
    return rest;
  }
  if (["ZUNION", "ZINTER", "ZDIFF"].includes(name)) {
    if (/^\d+$/.test(rest[0] || "")) return rest.slice(1, 1 + Number(rest[0]));
    return rest.filter((a) => !["WEIGHTS", "AGGREGATE", "WITHSCORES"].includes(a.toUpperCase()));
  }
  if (name === "SINTERCARD" || name === "ZINTERCARD") {
    return rest.slice(1, 1 + (Number(rest[0]) || 0));
  }
  if (name === "BITOP") return rest.slice(1);
  if (name === "LCS") return rest.slice(0, 2);
  if (name === "SORT" || name === "SORT_RO") {
    const keys = [rest[0]];
    for (let i = 1; i < rest.length; i++) {
      if (rest[i].toUpperCase() === "STORE") keys.push(rest[i + 1]);
    }
    return keys;
  }
  if (["EVAL", "EVALSHA", "EVAL_RO", "EVALSHA_RO", "FCALL", "FCALL_RO"].includes(name)) {
    const numKeys = Number(rest[1]) || 0;
    return rest.slice(2, 2 + numKeys);
  }
  if (name === "XREAD" || name === "XREADGROUP") {
    const streamsAt = rest.findIndex((a) => a.toUpperCase() === "STREAMS");
    if (streamsAt === -1) return [];
    const after = rest.slice(streamsAt + 1);
    return after.slice(0, Math.floor(after.length / 2));
  }
  if (["BLPOP", "BRPOP", "BZPOPMIN", "BZPOPMAX"].includes(name)) return rest.slice(0, -1);
  if (name === "LMPOP" || name === "ZMPOP") return rest.slice(1, 1 + (Number(rest[0]) || 0));
  if (name === "BLMPOP" || name === "BZMPOP") return rest.slice(2, 2 + (Number(rest[1]) || 0));
  const cmd = COMMANDS.get(name);
  if (cmd && cmd.flags.has("key") && rest.length > 0) return [rest[0]];
  return [];
}
const PUBSUB_ALLOWED = new Set([
  "SUBSCRIBE", "SSUBSCRIBE", "UNSUBSCRIBE", "SUNSUBSCRIBE", "PSUBSCRIBE",
  "PUNSUBSCRIBE", "PING", "QUIT", "RESET",
]);
const NO_AUTH_ALLOWED = new Set(["AUTH", "HELLO", "QUIT", "RESET"]);
export function executeCommand(server, session, rawArgs, options = {}) {
  const started = process.hrtime.bigint();
  const args = (rawArgs || []).map((a) => {
    if (a === null || a === undefined) return "";
    if (a instanceof SimpleString) return a.value;
    if (Buffer.isBuffer(a)) return a.toString("utf8");
    return String(a);
  });
  let reply;
  let cmdName = args.length ? args[0].toUpperCase() : "";
  try {
    if (args.length === 0) {
      reply = new RedisError("ERR empty command");
    } else {
      reply = dispatch(server, session, args, cmdName, options);
    }
  } catch (e) {
    if (e instanceof RedisError) reply = e;
    else reply = new RedisError(`ERR ${e.message}`);
  }
  const durationUs = Number(process.hrtime.bigint() - started) / 1000;
  server.recordCommandStats(cmdName, durationUs, args, reply);
  return reply;
}
function dispatch(server, session, args, cmdName, options) {
  const cmd = COMMANDS.get(cmdName);
  if (!cmd) {
    server.stats.rejectedCommands++;
    const suggestion = closestMatch(cmdName, [...COMMANDS.keys()]);
    const hint = suggestion ? `. Did you mean '${suggestion.toLowerCase()}'?` : "";
    const error = new RedisError(`ERR unknown command '${args[0]}', with args beginning with: ${args.slice(1).map((a) => `'${a}'`).join(" ")}${hint}`);
    if (session.multi.active && !options.inExec) session.multi.error = true;
    return error;
  }
  const arityOk = cmd.arity >= 0 ? args.length === cmd.arity : args.length >= -cmd.arity;
  if (!arityOk) {
    if (session.multi.active && !options.inExec && cmdName !== "EXEC" && cmdName !== "DISCARD") {
      session.multi.error = true;
    }
    return arityError(cmdName);
  }
  if (!session.authenticated && !NO_AUTH_ALLOWED.has(cmdName)) {
    return new RedisError("NOAUTH Authentication required.");
  }
  const aclUser = server.aclUsers.get(session.user || "default");
  if (aclUser && aclUser.commands !== null && !aclUser.commands.has(cmdName) && cmdName !== "AUTH" && cmdName !== "HELLO" && cmdName !== "QUIT") {
    server.stats.aclDenied++;
    return new RedisError(`NOPERM User ${session.user || "default"} has no permissions to run the '${cmdName.toLowerCase()}' command`);
  }
  const subscribed = session.channels.size + session.patterns.size + session.shardChannels.size > 0;
  if (subscribed && session.proto < 3 && !PUBSUB_ALLOWED.has(cmdName) && !options.inExec) {
    return new RedisError(`ERR Can't execute '${cmdName.toLowerCase()}': only (P|S)SUBSCRIBE / (P|S)UNSUBSCRIBE / PING / QUIT / RESET are allowed in this context`);
  }
  if (session.multi.active && !options.inExec && !["EXEC", "DISCARD", "MULTI", "WATCH", "UNWATCH"].includes(cmdName)) {
    session.multi.queue.push(args);
    return QUEUED;
  }
  if (cmd.flags.has("write") && !options.replicationApply) {
    if (server.replication.isReplica && server.replication.readOnly) {
      return new RedisError("READONLY You can't write against a read only replica.");
    }
    if (server.replication.minReplicasToWrite > 0 && server.replication.goodReplicas().length < server.replication.minReplicasToWrite) {
      return new RedisError("NOREPLICAS Not enough good replicas to write.");
    }
    const policy = server.config.maxmemoryPolicy || "noeviction";
    if (policy === "noeviction" && server.config.maxmemory > 0 && !["DEL", "UNLINK", "FLUSHDB", "FLUSHALL"].includes(cmdName)) {
      const database = server.keyspace.db(session.dbIndex);
      if (database.memoryBytes > server.config.maxmemory) {
        return new RedisError("OOM command not allowed when used memory > 'maxmemory'.");
      }
    }
  }
  if (server.cluster.enabled && !options.replicationApply) {
    const keys = extractKeys(args);
    const clusterError = server.cluster.checkKeys(keys, session.asking);
    session.asking = false;
    if (clusterError) return clusterError;
  }
  const dirtyBefore = server.keyspace.dbs.reduce((sum, d) => sum + d.dirty, 0);
  const ctx = {
    server,
    session,
    args,
    now: options.now ?? Date.now(),
    propagateArgs: null,
    inExec: Boolean(options.inExec),
  };
  const reply = cmd.handler(ctx, args);
  const dirtyAfter = server.keyspace.dbs.reduce((sum, d) => sum + d.dirty, 0);
  const isWrite = cmd.flags.has("write") || cmdName === "EVAL" || cmdName === "EVALSHA" || cmdName === "FCALL";
  if (isWrite && dirtyAfter > dirtyBefore && !options.replicationApply) {
    const propagate = ctx.propagateArgs || args;
    if (!(cmdName === "EVAL" || cmdName === "EVALSHA" || cmdName === "FCALL")) {
      server.propagateWrite(propagate, session.dbIndex);
    }
  }
  return reply;
}
export function commandNames() { return [...COMMANDS.keys()]; }
export function getCommand(name) { return COMMANDS.get(String(name).toUpperCase()) || null; }
export { parseMemorySize };
