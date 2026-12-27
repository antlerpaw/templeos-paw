import { globMatch } from './util.mjs';

let nextClientId = 1;
export class PubSubClient {
  constructor({ id = null, name = null } = {}) {
    this.id = id ?? nextClientId++;
    this.name = name;
    this.channels = new Set();
    this.patterns = new Set();
    this.shardChannels = new Set();
    this.inbox = [];
    this.handlers = new Set();
    this.connected = true;
    this.subscribedAt = Date.now();
    this.messagesReceived = 0;
  }
  get subscriptionCount() {
    return this.channels.size + this.patterns.size + this.shardChannels.size;
  }
  onMessage(handler) {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }
  deliver(message) {
    if (!this.connected) return false;
    this.inbox.push(message);
    if (this.inbox.length > 10000) this.inbox.shift();
    this.messagesReceived += 1;
    for (const handler of this.handlers) handler(message);
    return true;
  }
  drain() {
    const out = this.inbox;
    this.inbox = [];
    return out;
  }
  disconnect() {
    this.connected = false;
    this.channels.clear();
    this.patterns.clear();
    this.shardChannels.clear();
    this.handlers.clear();
  }
}
export class PubSubBroker {
  constructor({ keyspaceNotifications = '' } = {}) {
    this.clients = new Map();
    this.channelSubscribers = new Map();
    this.patternSubscribers = new Map();
    this.shardSubscribers = new Map();
    this.publishedMessages = 0;
    this.deliveredMessages = 0;
    this.keyspaceNotifications = keyspaceNotifications;
    this.history = [];
    this.historyLimit = 256;
  }
  createClient(options = {}) {
    const client = new PubSubClient(options);
    this.clients.set(client.id, client);
    return client;
  }
  registerClient(client) {
    this.clients.set(client.id, client);
    for (const channel of client.channels) this.indexAdd(this.channelSubscribers, channel, client);
    for (const pattern of client.patterns) this.indexAdd(this.patternSubscribers, pattern, client);
    for (const channel of client.shardChannels) this.indexAdd(this.shardSubscribers, channel, client);
    return client;
  }
  removeClient(client) {
    this.unsubscribe(client);
    this.punsubscribe(client);
    this.sunsubscribe(client);
    this.clients.delete(client.id);
    client.disconnect();
  }
  indexAdd(index, key, client) {
    let set = index.get(key);
    if (!set) { set = new Set(); index.set(key, set); }
    set.add(client);
  }
  indexRemove(index, key, client) {
    const set = index.get(key);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) index.delete(key);
  }
  subscribe(client, channels) {
    const replies = [];
    for (const channel of channels) {
      const name = String(channel);
      if (!client.channels.has(name)) {
        client.channels.add(name);
        this.indexAdd(this.channelSubscribers, name, client);
      }
      replies.push(['subscribe', name, client.subscriptionCount]);
    }
    return replies;
  }
  unsubscribe(client, channels = null) {
    const targets = channels === null || channels.length === 0 ? [...client.channels] : channels.map(String);
    const replies = [];
    if (targets.length === 0) {
      replies.push(['unsubscribe', null, client.subscriptionCount]);
      return replies;
    }
    for (const channel of targets) {
      if (client.channels.delete(channel)) this.indexRemove(this.channelSubscribers, channel, client);
      replies.push(['unsubscribe', channel, client.subscriptionCount]);
    }
    return replies;
  }
  psubscribe(client, patterns) {
    const replies = [];
    for (const pattern of patterns) {
      const name = String(pattern);
      if (!client.patterns.has(name)) {
        client.patterns.add(name);
        this.indexAdd(this.patternSubscribers, name, client);
      }
      replies.push(['psubscribe', name, client.subscriptionCount]);
    }
    return replies;
  }
  punsubscribe(client, patterns = null) {
    const targets = patterns === null || patterns.length === 0 ? [...client.patterns] : patterns.map(String);
    const replies = [];
    if (targets.length === 0) {
      replies.push(['punsubscribe', null, client.subscriptionCount]);
      return replies;
    }
    for (const pattern of targets) {
      if (client.patterns.delete(pattern)) this.indexRemove(this.patternSubscribers, pattern, client);
      replies.push(['punsubscribe', pattern, client.subscriptionCount]);
    }
    return replies;
  }
  ssubscribe(client, channels) {
    const replies = [];
    for (const channel of channels) {
      const name = String(channel);
      if (!client.shardChannels.has(name)) {
        client.shardChannels.add(name);
        this.indexAdd(this.shardSubscribers, name, client);
      }
      replies.push(['ssubscribe', name, client.subscriptionCount]);
    }
    return replies;
  }
  sunsubscribe(client, channels = null) {
    const targets = channels === null || channels.length === 0 ? [...client.shardChannels] : channels.map(String);
    const replies = [];
    if (targets.length === 0) {
      replies.push(['sunsubscribe', null, client.subscriptionCount]);
      return replies;
    }
    for (const channel of targets) {
      if (client.shardChannels.delete(channel)) this.indexRemove(this.shardSubscribers, channel, client);
      replies.push(['sunsubscribe', channel, client.subscriptionCount]);
    }
    return replies;
  }
  publish(channel, message) {
    const name = String(channel);
    const payload = String(message);
    this.publishedMessages += 1;
    let receivers = 0;
    const direct = this.channelSubscribers.get(name);
    if (direct) {
      for (const client of [...direct]) {
        if (client.deliver(['message', name, payload])) receivers += 1;
      }
    }
    for (const [pattern, clients] of this.patternSubscribers) {
      if (!globMatch(pattern, name)) continue;
      for (const client of [...clients]) {
        if (client.deliver(['pmessage', pattern, name, payload])) receivers += 1;
      }
    }
    this.deliveredMessages += receivers;
    this.history.push({ channel: name, message: payload, receivers, at: Date.now() });
    if (this.history.length > this.historyLimit) this.history.shift();
    return receivers;
  }
  spublish(channel, message) {
    const name = String(channel);
    const payload = String(message);
    this.publishedMessages += 1;
    let receivers = 0;
    const direct = this.shardSubscribers.get(name);
    if (direct) {
      for (const client of [...direct]) {
        if (client.deliver(['smessage', name, payload])) receivers += 1;
      }
    }
    this.deliveredMessages += receivers;
    return receivers;
  }
  channels(pattern = null) {
    const names = [...this.channelSubscribers.keys()];
    if (pattern === null) return names;
    return names.filter((name) => globMatch(pattern, name));
  }
  shardChannels(pattern = null) {
    const names = [...this.shardSubscribers.keys()];
    if (pattern === null) return names;
    return names.filter((name) => globMatch(pattern, name));
  }
  numSub(channels) {
    const out = [];
    for (const channel of channels) {
      const name = String(channel);
      out.push(name);
      out.push(this.channelSubscribers.get(name)?.size ?? 0);
    }
    return out;
  }
  numShardSub(channels) {
    const out = [];
    for (const channel of channels) {
      const name = String(channel);
      out.push(name);
      out.push(this.shardSubscribers.get(name)?.size ?? 0);
    }
    return out;
  }
  numPat() {
    let total = 0;
    for (const clients of this.patternSubscribers.values()) total += clients.size;
    return total;
  }
  setKeyspaceNotifications(flags) {
    const allowed = 'KEg$lshzxeA';
    for (const ch of String(flags)) {
      if (!allowed.includes(ch)) throw new Error(`invalid keyspace notification flag: ${ch}`);
    }
    this.keyspaceNotifications = String(flags);
    return this.keyspaceNotifications;
  }
  notifyKeyspace(dbIndex, event, key) {
    const flags = this.keyspaceNotifications;
    if (!flags) return 0;
    const wantsAll = flags.includes('A');
    const eventClass = classifyEvent(event);
    if (!wantsAll && !flags.includes(eventClass)) return 0;
    let receivers = 0;
    if (flags.includes('K')) receivers += this.publish(`__keyspace@${dbIndex}__:${key}`, event);
    if (flags.includes('E')) receivers += this.publish(`__keyevent@${dbIndex}__:${event}`, key);
    return receivers;
  }
  stats() {
    return {
      clients: this.clients.size,
      channels: this.channelSubscribers.size,
      shardChannels: this.shardSubscribers.size,
      patterns: this.patternSubscribers.size,
      patternSubscriptions: this.numPat(),
      publishedMessages: this.publishedMessages,
      deliveredMessages: this.deliveredMessages,
      keyspaceNotifications: this.keyspaceNotifications,
    };
  }
}
function classifyEvent(event) {
  const map = {
    set: 'g', del: 'g', deleted: 'g', expire: 'g', persist: 'g', rename_from: 'g', rename_to: 'g',
    expired: 'x', evicted: 'e',
    hset: 'h', hdel: 'h',
    lpush: 'l', rpush: 'l', lpop: 'l', rpop: 'l', lset: 'l', lrem: 'l', ltrim: 'l', linsert: 'l',
    sadd: 's', srem: 's', spop: 's',
    zadd: 'z', zrem: 'z', zincrby: 'z',
    xadd: 't', xdel: 't', xtrim: 't',
    incrby: '$', incrbyfloat: '$', append: '$', setrange: '$',
  };
  return map[event] || 'g';
}
