import { globMatch } from "./util.mjs";
import { RespPush } from "./resp.mjs";
export class PubSubBroker {
  constructor() {
    this.channels = new Map();
    this.patterns = new Map();
    this.shardChannels = new Map();
    this.stats = { published: 0, delivered: 0, subscribes: 0, unsubscribes: 0, patternMessages: 0 };
  }
  subscribe(session, channel, shard = false) {
    const map = shard ? this.shardChannels : this.channels;
    let set = map.get(channel);
    if (!set) { set = new Set(); map.set(channel, set); }
    const isNew = !set.has(session);
    set.add(session);
    if (isNew) this.stats.subscribes++;
    session.channels.add(channel);
    return session.channels.size + session.patterns.size + session.shardChannels.size;
  }
  unsubscribe(session, channel, shard = false) {
    const map = shard ? this.shardChannels : this.channels;
    const set = map.get(channel);
    if (set) {
      if (set.delete(session)) this.stats.unsubscribes++;
      if (set.size === 0) map.delete(channel);
    }
    if (shard) session.shardChannels.delete(channel);
    else session.channels.delete(channel);
    return session.channels.size + session.patterns.size + session.shardChannels.size;
  }
  psubscribe(session, pattern) {
    let set = this.patterns.get(pattern);
    if (!set) { set = new Set(); this.patterns.set(pattern, set); }
    const isNew = !set.has(session);
    set.add(session);
    if (isNew) this.stats.subscribes++;
    session.patterns.add(pattern);
    return session.channels.size + session.patterns.size + session.shardChannels.size;
  }
  punsubscribe(session, pattern) {
    const set = this.patterns.get(pattern);
    if (set) {
      if (set.delete(session)) this.stats.unsubscribes++;
      if (set.size === 0) this.patterns.delete(pattern);
    }
    session.patterns.delete(pattern);
    return session.channels.size + session.patterns.size + session.shardChannels.size;
  }
  unsubscribeAll(session) {
    for (const ch of [...session.channels]) this.unsubscribe(session, ch);
    for (const ch of [...session.shardChannels]) this.unsubscribe(session, ch, true);
    for (const p of [...session.patterns]) this.punsubscribe(session, p);
  }
  deliver(session, message) {
    session.outbox.push(message);
    if (session.onMessage) session.onMessage(message);
    this.stats.delivered++;
  }
  publish(channel, message, shard = false) {
    this.stats.published++;
    let receivers = 0;
    const map = shard ? this.shardChannels : this.channels;
    const direct = map.get(channel);
    if (direct) {
      for (const session of [...direct]) {
        const kind = shard ? "smessage" : "message";
        const payload = session.proto >= 3
          ? new RespPush([kind, channel, message])
          : [kind, channel, message];
        this.deliver(session, payload);
        receivers++;
      }
    }
    if (!shard) {
      for (const [pattern, sessions] of this.patterns) {
        if (!globMatch(pattern, channel)) continue;
        for (const session of [...sessions]) {
          const payload = session.proto >= 3
            ? new RespPush(["pmessage", pattern, channel, message])
            : ["pmessage", pattern, channel, message];
          this.deliver(session, payload);
          this.stats.patternMessages++;
          receivers++;
        }
      }
    }
    return receivers;
  }
  channelNames(pattern = null) {
    const names = [...this.channels.keys(), ...this.shardChannels.keys()];
    return pattern ? names.filter((n) => globMatch(pattern, n)) : names;
  }
  numSub(channel) {
    return (this.channels.get(channel)?.size || 0) + (this.shardChannels.get(channel)?.size || 0);
  }
  numPat() { return this.patterns.size; }
  shardChannelNames(pattern = null) {
    const names = [...this.shardChannels.keys()];
    return pattern ? names.filter((n) => globMatch(pattern, n)) : names;
  }
  totalSubscriptions() {
    let n = 0;
    for (const s of this.channels.values()) n += s.size;
    for (const s of this.shardChannels.values()) n += s.size;
    for (const s of this.patterns.values()) n += s.size;
    return n;
  }
  resetStats() {
    this.stats = { published: 0, delivered: 0, subscribes: 0, unsubscribes: 0, patternMessages: 0 };
  }
}
export class KeyspaceNotifier {
  constructor(broker, flags = "KEA") {
    this.broker = broker;
    this.flags = new Set(flags.split(""));
    this.enabled = flags.length > 0;
  }
  setFlags(flags) {
    this.flags = new Set(String(flags).split(""));
    this.enabled = String(flags).length > 0;
  }
  shouldNotify(event) {
    if (!this.enabled) return false;
    if (this.flags.has("A")) return true;
    const classMap = {
      set: "$", del: "g", expired: "x", evicted: "e", expire: "g", persist: "g",
      rename_from: "g", rename_to: "g", flushdb: "g", flushall: "g",
      lpush: "l", rpush: "l", lpop: "l", rpop: "l", linsert: "l", lset: "l", lrem: "l", ltrim: "l",
      sadd: "s", srem: "s", spop: "s",
      hset: "h", hdel: "h", hincrby: "h",
      zadd: "z", zrem: "z", zincr: "z",
      xadd: "t", xdel: "t", xtrim: "t",
      incrby: "$", append: "$", setrange: "$",
    };
    const cls = classMap[event];
    return cls ? this.flags.has(cls) : false;
  }
  notify(dbIndex, event, key) {
    if (!key || !this.shouldNotify(event)) return 0;
    let receivers = 0;
    if (this.flags.has("K") || this.flags.has("A")) {
      receivers += this.broker.publish(`__keyspace@${dbIndex}__:${key}`, event);
    }
    if (this.flags.has("E") || this.flags.has("A")) {
      receivers += this.broker.publish(`__keyevent@${dbIndex}__:${event}`, key);
    }
    return receivers;
  }
}
