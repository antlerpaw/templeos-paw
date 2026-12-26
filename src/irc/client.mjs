import {
  casemap,
  formatMessage,
  isChannelName,
  parseIsupport,
  parseMessage,
  sanitizeNick,
  splitTargets,
  tryParseMessage,
} from "./parser.mjs";
import { numericName } from "./numerics.mjs";
import { CtcpHandler, decodeCtcp, encodeAction, encodeCtcp } from "./ctcp.mjs";
import { SendQueue } from "./flood.mjs";
import { HistoryBuffer } from "./history.mjs";
export class ClientChannel {
  constructor(name) {
    this.name = name;
    this.topic = null;
    this.topicBy = null;
    this.topicTime = null;
    this.members = new Map();
    this.modes = new Set();
    this.key = null;
    this.limit = null;
    this.createdAt = null;
    this.joined = false;
    this.unread = 0;
    this.mentions = 0;
    this.history = new HistoryBuffer({ capacity: 500 });
  }
  memberNicks() {
    return [...this.members.values()].map((member) => member.nick).sort();
  }
  isOp(nick) {
    return Boolean(this.members.get(casemap(nick))?.modes.has("o"));
  }
  hasVoice(nick) {
    return Boolean(this.members.get(casemap(nick))?.modes.has("v"));
  }
  snapshot() {
    return {
      name: this.name,
      topic: this.topic,
      modes: [...this.modes].sort(),
      members: [...this.members.values()]
        .map((member) => ({ nick: member.nick, modes: [...member.modes].sort() }))
        .sort((a, b) => a.nick.localeCompare(b.nick)),
      unread: this.unread,
      mentions: this.mentions,
    };
  }
}
export class IrcClient {
  constructor(options = {}) {
    this.desiredNick = options.nick ?? "guest";
    this.nick = this.desiredNick;
    this.username = options.username ?? options.user ?? sanitizeNick(this.desiredNick).toLowerCase();
    this.realname = options.realname ?? this.desiredNick;
    this.password = options.password ?? null;
    this.serverName = null;
    this.network = null;
    this.registered = false;
    this.channels = new Map();
    this.users = new Map();
    this.isupport = {};
    this.motd = [];
    this.awayMessage = null;
    this.modes = new Set();
    this.account = null;
    this.handlers = new Map();
    this.eventLog = [];
    this.outbox = [];
    this.sendFn = options.send ?? null;
    this.queue = new SendQueue(options.queue ?? {});
    this.ctcp = new CtcpHandler({
      version: options.version ?? "TempleOS-paw client 1.0",
      realname: this.realname,
      now: options.now ? () => new Date(options.now()) : undefined,
    });
    this.autoCtcpReply = options.autoCtcpReply ?? true;
    this.nickRetries = 0;
    this.maxNickRetries = options.maxNickRetries ?? 5;
    this.currentChannel = null;
    this.lastError = null;
    this.whoisBuffer = new Map();
    this.listBuffer = [];
    this.namesBuffer = new Map();
    this.now = options.now ?? (() => Date.now());
    this.idleSince = this.now();
    this.connectedAt = null;
  }
  on(event, handler) {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, []);
    }
    this.handlers.get(event).push(handler);
    return () => this.off(event, handler);
  }
  off(event, handler) {
    const list = this.handlers.get(event) ?? [];
    this.handlers.set(event, list.filter((entry) => entry !== handler));
  }
  emitEvent(event, payload) {
    const entry = { event, payload, time: this.now() };
    this.eventLog.push(entry);
    for (const handler of this.handlers.get(event) ?? []) {
      handler(payload);
    }
    for (const handler of this.handlers.get("*") ?? []) {
      handler(event, payload);
    }
    return entry;
  }
  sendRaw(line) {
    this.outbox.push(line);
    if (this.sendFn) {
      this.sendFn(line);
    }
    return line;
  }
  queueRaw(line, priority = 0) {
    return this.queue.enqueue(line, priority);
  }
  flushQueue(now = this.now()) {
    const lines = this.queue.drain(now);
    for (const line of lines) {
      this.sendRaw(line);
    }
    return lines;
  }
  registrationLines() {
    const lines = [];
    if (this.password) {
      lines.push(formatMessage({ command: "PASS", params: [this.password] }));
    }
    lines.push(formatMessage({ command: "NICK", params: [this.desiredNick] }));
    lines.push(formatMessage({
      command: "USER",
      params: [this.username, "0", "*", this.realname],
    }));
    return lines;
  }
  register() {
    this.connectedAt = this.now();
    const lines = this.registrationLines();
    for (const line of lines) {
      this.sendRaw(line);
    }
    return lines;
  }
  capLs() {
    return this.sendRaw("CAP LS 302");
  }
  capReq(caps) {
    return this.sendRaw(formatMessage({ command: "CAP", params: ["REQ", caps.join(" ")] }));
  }
  capEnd() {
    return this.sendRaw("CAP END");
  }
  nickCommand(nick) {
    this.desiredNick = nick;
    return this.sendRaw(formatMessage({ command: "NICK", params: [nick] }));
  }
  join(channel, key = null) {
    const params = key ? [channel, key] : [channel];
    return this.sendRaw(formatMessage({ command: "JOIN", params }));
  }
  joinMany(channels) {
    return this.sendRaw(formatMessage({ command: "JOIN", params: [channels.join(",")] }));
  }
  part(channel, reason = "") {
    const params = reason ? [channel, reason] : [channel];
    return this.sendRaw(formatMessage({ command: "PART", params }));
  }
  privmsg(target, text) {
    this.idleSince = this.now();
    return this.sendRaw(formatMessage({ command: "PRIVMSG", params: [target, text] }));
  }
  notice(target, text) {
    return this.sendRaw(formatMessage({ command: "NOTICE", params: [target, text] }));
  }
  action(target, text) {
    return this.privmsg(target, encodeAction(text));
  }
  ctcp(target, command, args = "") {
    return this.privmsg(target, encodeCtcp(command, args));
  }
  topic(channel, topic = null) {
    const params = topic === null ? [channel] : [channel, topic];
    return this.sendRaw(formatMessage({ command: "TOPIC", params }));
  }
  mode(target, modestring = null, args = []) {
    const params = modestring ? [target, modestring, ...args] : [target];
    return this.sendRaw(formatMessage({ command: "MODE", params }));
  }
  kick(channel, nick, reason = "") {
    const params = reason ? [channel, nick, reason] : [channel, nick];
    return this.sendRaw(formatMessage({ command: "KICK", params }));
  }
  invite(nick, channel) {
    return this.sendRaw(formatMessage({ command: "INVITE", params: [nick, channel] }));
  }
  whois(nick) {
    return this.sendRaw(formatMessage({ command: "WHOIS", params: [nick] }));
  }
  who(mask) {
    return this.sendRaw(formatMessage({ command: "WHO", params: [mask] }));
  }
  names(channel) {
    return this.sendRaw(formatMessage({ command: "NAMES", params: [channel] }));
  }
  list() {
    return this.sendRaw("LIST");
  }
  away(message = null) {
    this.awayMessage = message;
    if (message === null) {
      return this.sendRaw("AWAY");
    }
    return this.sendRaw(formatMessage({ command: "AWAY", params: [message] }));
  }
  ping(token = "ping") {
    return this.sendRaw(formatMessage({ command: "PING", params: [token] }));
  }
  quit(reason = "bye") {
    return this.sendRaw(formatMessage({ command: "QUIT", params: [reason] }));
  }
  ison(nicks) {
    return this.sendRaw(formatMessage({ command: "ISON", params: nicks }));
  }
  userhost(nicks) {
    return this.sendRaw(formatMessage({ command: "USERHOST", params: nicks }));
  }
  chathistory(subcommand, target, args = []) {
    return this.sendRaw(formatMessage({
      command: "CHATHISTORY",
      params: [subcommand, target, ...args.map(String)],
    }));
  }
  channel(name) {
    const key = casemap(name);
    if (!this.channels.has(key)) {
      this.channels.set(key, new ClientChannel(name));
    }
    return this.channels.get(key);
  }
  getChannel(name) {
    return this.channels.get(casemap(name)) ?? null;
  }
  rememberUser(nick, user = null, host = null) {
    const key = casemap(nick);
    const existing = this.users.get(key) ?? { nick, user: null, host: null, away: null, account: null };
    existing.nick = nick;
    if (user) {
      existing.user = user;
    }
    if (host) {
      existing.host = host;
    }
    this.users.set(key, existing);
    return existing;
  }
  receive(rawLine) {
    const parsed = tryParseMessage(rawLine);
    if (!parsed.ok) {
      this.lastError = parsed.error;
      this.emitEvent("parse-error", { line: rawLine, error: parsed.error.message });
      return null;
    }
    const message = parsed.message;
    this.emitEvent("raw", message);
    if (message.prefix?.nick) {
      this.rememberUser(message.prefix.nick, message.prefix.user, message.prefix.host);
    }
    if (message.isNumeric) {
      this.handleNumeric(message);
    } else {
      this.handleCommand(message);
    }
    return message;
  }
  handleNumeric(message) {
    const code = message.command;
    const params = message.params;
    const name = numericName(code);
    this.emitEvent("numeric", { code, name, params });
    if (name) {
      this.emitEvent(name, { code, params });
    }
    switch (code) {
      case "001":
        this.registered = true;
        this.nick = params[0] ?? this.nick;
        this.serverName = message.prefix?.server ?? message.prefix?.raw ?? null;
        this.emitEvent("registered", { nick: this.nick, server: this.serverName });
        break;
      case "002":
      case "003":
        this.serverName = message.prefix?.server ?? this.serverName;
        break;
      case "004":
        this.serverName = params[1] ?? this.serverName;
        break;
      case "005": {
        const support = parseIsupport(params.slice(1, -1));
        Object.assign(this.isupport, support);
        if (support.NETWORK) {
          this.network = support.NETWORK;
        }
        this.emitEvent("isupport", { support: { ...this.isupport } });
        break;
      }
      case "221":
        this.modes = new Set([...(params[1] ?? "").replace("+", "")]);
        break;
      case "301":
        this.rememberUser(params[1]).away = params[2] ?? "";
        this.emitEvent("away", { nick: params[1], message: params[2] ?? "" });
        break;
      case "303":
        this.emitEvent("ison", { nicks: (params[1] ?? "").split(/\s+/).filter(Boolean) });
        break;
      case "305":
        this.awayMessage = null;
        break;
      case "306":
        this.awayMessage = this.awayMessage ?? "away";
        break;
      case "311":
        this.whoisBuffer.set(casemap(params[1]), {
          nick: params[1],
          user: params[2],
          host: params[3],
          realname: params[5] ?? "",
          channels: [],
          server: null,
          idle: null,
          signon: null,
          oper: false,
          account: null,
        });
        this.rememberUser(params[1], params[2], params[3]);
        break;
      case "312": {
        const entry = this.whoisBuffer.get(casemap(params[1]));
        if (entry) {
          entry.server = params[2];
          entry.serverInfo = params[3] ?? "";
        }
        break;
      }
      case "313": {
        const entry = this.whoisBuffer.get(casemap(params[1]));
        if (entry) {
          entry.oper = true;
        }
        break;
      }
      case "317": {
        const entry = this.whoisBuffer.get(casemap(params[1]));
        if (entry) {
          entry.idle = Number(params[2]);
          entry.signon = Number(params[3]);
        }
        break;
      }
      case "318": {
        const entry = this.whoisBuffer.get(casemap(params[1])) ?? { nick: params[1] };
        this.emitEvent("whois", entry);
        this.whoisBuffer.delete(casemap(params[1]));
        break;
      }
      case "319": {
        const entry = this.whoisBuffer.get(casemap(params[1]));
        if (entry) {
          entry.channels = (params[2] ?? "").split(/\s+/).filter(Boolean);
        }
        break;
      }
      case "321":
        this.listBuffer = [];
        break;
      case "322":
        this.listBuffer.push({
          channel: params[1],
          users: Number(params[2]),
          topic: params[3] ?? "",
        });
        break;
      case "323":
        this.emitEvent("list", { channels: [...this.listBuffer] });
        break;
      case "324": {
        const channel = this.channel(params[1]);
        channel.modes = new Set([...(params[2] ?? "").replace("+", "")].filter((ch) => !"kl".includes(ch)));
        const modeChars = [...(params[2] ?? "")];
        let argIndex = 3;
        for (const ch of modeChars) {
          if (ch === "k") {
            channel.key = params[argIndex++];
          } else if (ch === "l") {
            channel.limit = Number(params[argIndex++]);
          }
        }
        this.emitEvent("channel-modes", { channel: channel.name, modes: [...channel.modes] });
        break;
      }
      case "329": {
        const channel = this.channel(params[1]);
        channel.createdAt = Number(params[2]);
        break;
      }
      case "330": {
        const entry = this.whoisBuffer.get(casemap(params[1]));
        if (entry) {
          entry.account = params[2];
        }
        this.rememberUser(params[1]).account = params[2];
        break;
      }
      case "331": {
        const channel = this.channel(params[1]);
        channel.topic = null;
        break;
      }
      case "332": {
        const channel = this.channel(params[1]);
        channel.topic = params[2] ?? "";
        this.emitEvent("topic", { channel: channel.name, topic: channel.topic });
        break;
      }
      case "333": {
        const channel = this.channel(params[1]);
        channel.topicBy = params[2];
        channel.topicTime = Number(params[3]);
        break;
      }
      case "341":
        this.emitEvent("inviting", { nick: params[1], channel: params[2] });
        break;
      case "353": {
        const channel = this.channel(params[2]);
        const names = (params[3] ?? "").split(/\s+/).filter(Boolean);
        for (const rawName of names) {
          const parsedName = parseNamesEntry(rawName);
          channel.members.set(casemap(parsedName.nick), {
            nick: parsedName.nick,
            modes: new Set(parsedName.modes),
          });
          this.rememberUser(parsedName.nick, parsedName.user, parsedName.host);
        }
        this.emitEvent("names", { channel: channel.name, names: channel.memberNicks() });
        break;
      }
      case "366":
        this.emitEvent("names-end", { channel: params[1] });
        break;
      case "372":
        this.motd.push((params[1] ?? "").replace(/^- /, ""));
        break;
      case "375":
        this.motd = [];
        break;
      case "376":
        this.emitEvent("motd", { lines: [...this.motd] });
        break;
      case "433": {
        this.emitEvent("nick-in-use", { nick: params[1] });
        if (!this.registered && this.nickRetries < this.maxNickRetries) {
          this.nickRetries += 1;
          const alternative = `${this.desiredNick}${"_".repeat(this.nickRetries)}`.slice(0, 30);
          this.nick = alternative;
          this.sendRaw(formatMessage({ command: "NICK", params: [alternative] }));
        }
        break;
      }
      default:
        if (Number(code) >= 400) {
          this.lastError = { code, name, params, text: params.at(-1) ?? "" };
          this.emitEvent("error", this.lastError);
        }
        break;
    }
  }
  handleCommand(message) {
    const from = message.prefix?.nick ?? message.prefix?.server ?? null;
    switch (message.command) {
      case "PING": {
        const token = message.params[0] ?? "";
        this.sendRaw(formatMessage({ command: "PONG", params: [token] }));
        this.emitEvent("ping", { token });
        break;
      }
      case "PONG":
        this.emitEvent("pong", { params: message.params });
        break;
      case "JOIN": {
        const channelName = message.params[0];
        const channel = this.channel(channelName);
        channel.members.set(casemap(from), { nick: from, modes: new Set() });
        if (casemap(from) === casemap(this.nick)) {
          channel.joined = true;
          this.currentChannel = channelName;
        }
        this.emitEvent("join", { nick: from, channel: channelName });
        break;
      }
      case "PART": {
        const channelName = message.params[0];
        const channel = this.getChannel(channelName);
        channel?.members.delete(casemap(from));
        if (casemap(from) === casemap(this.nick) && channel) {
          channel.joined = false;
          channel.members.clear();
        }
        this.emitEvent("part", { nick: from, channel: channelName, reason: message.params[1] ?? "" });
        break;
      }
      case "QUIT": {
        for (const channel of this.channels.values()) {
          channel.members.delete(casemap(from));
        }
        this.users.delete(casemap(from));
        this.emitEvent("quit", { nick: from, reason: message.params[0] ?? "" });
        break;
      }
      case "NICK": {
        const newNick = message.params[0];
        for (const channel of this.channels.values()) {
          const member = channel.members.get(casemap(from));
          if (member) {
            channel.members.delete(casemap(from));
            member.nick = newNick;
            channel.members.set(casemap(newNick), member);
          }
        }
        const user = this.users.get(casemap(from));
        if (user) {
          this.users.delete(casemap(from));
          user.nick = newNick;
          this.users.set(casemap(newNick), user);
        }
        if (casemap(from) === casemap(this.nick)) {
          this.nick = newNick;
          this.desiredNick = newNick;
        }
        this.emitEvent("nick", { oldNick: from, newNick });
        break;
      }
      case "KICK": {
        const channelName = message.params[0];
        const target = message.params[1];
        const channel = this.getChannel(channelName);
        channel?.members.delete(casemap(target));
        if (casemap(target) === casemap(this.nick) && channel) {
          channel.joined = false;
        }
        this.emitEvent("kick", {
          channel: channelName,
          nick: target,
          by: from,
          reason: message.params[2] ?? "",
        });
        break;
      }
      case "INVITE":
        this.emitEvent("invite", { from, nick: message.params[0], channel: message.params[1] });
        break;
      case "TOPIC": {
        const channel = this.channel(message.params[0]);
        channel.topic = message.params[1] ?? "";
        channel.topicBy = from;
        this.emitEvent("topic", { channel: channel.name, topic: channel.topic, by: from });
        break;
      }
      case "MODE":
        this.handleModeMessage(message, from);
        break;
      case "PRIVMSG":
      case "NOTICE":
        this.handleChatMessage(message, from);
        break;
      case "AWAY": {
        const user = this.rememberUser(from);
        user.away = message.params[0] ?? null;
        this.emitEvent("away-notify", { nick: from, message: user.away });
        break;
      }
      case "CAP":
        this.emitEvent("cap", { params: message.params });
        break;
      case "ERROR":
        this.registered = false;
        this.emitEvent("error", { text: message.params[0] ?? "" });
        break;
      case "WALLOPS":
        this.emitEvent("wallops", { from, text: message.params[0] ?? "" });
        break;
      case "BATCH":
        this.emitEvent("batch", { params: message.params });
        break;
      default:
        this.emitEvent("unknown", { command: message.command, params: message.params });
        break;
    }
  }
  handleModeMessage(message, from) {
    const target = message.params[0];
    const modestring = message.params[1] ?? "";
    const args = message.params.slice(2);
    if (!isChannelName(target)) {
      if (casemap(target) === casemap(this.nick)) {
        let sign = "+";
        for (const ch of modestring) {
          if (ch === "+" || ch === "-") {
            sign = ch;
          } else if (sign === "+") {
            this.modes.add(ch);
          } else {
            this.modes.delete(ch);
          }
        }
      }
      this.emitEvent("user-mode", { target, modestring, by: from });
      return;
    }
    const channel = this.channel(target);
    let sign = "+";
    let argIndex = 0;
    for (const ch of modestring) {
      if (ch === "+" || ch === "-") {
        sign = ch;
        continue;
      }
      if (["o", "h", "v"].includes(ch)) {
        const nick = args[argIndex++];
        const member = channel.members.get(casemap(nick ?? ""));
        if (member) {
          if (sign === "+") {
            member.modes.add(ch);
          } else {
            member.modes.delete(ch);
          }
        }
      } else if (["b", "e", "I"].includes(ch)) {
        argIndex += 1;
      } else if (ch === "k") {
        channel.key = sign === "+" ? args[argIndex++] : null;
        if (sign === "-") {
          argIndex += 1;
        }
        if (sign === "+") {
          channel.modes.add("k");
        } else {
          channel.modes.delete("k");
        }
      } else if (ch === "l") {
        channel.limit = sign === "+" ? Number(args[argIndex++]) : null;
        if (sign === "+") {
          channel.modes.add("l");
        } else {
          channel.modes.delete("l");
        }
      } else if (sign === "+") {
        channel.modes.add(ch);
      } else {
        channel.modes.delete(ch);
      }
    }
    this.emitEvent("mode", { channel: target, modestring, args, by: from });
  }
  handleChatMessage(message, from) {
    const target = message.params[0];
    const text = message.params[1] ?? "";
    const isNotice = message.command === "NOTICE";
    const ctcp = decodeCtcp(text);
    if (ctcp) {
      this.emitEvent("ctcp", { from, target, command: ctcp.command, args: ctcp.args, isNotice });
      if (ctcp.command === "ACTION") {
        this.emitEvent("action", { from, target, text: ctcp.args });
      }
      if (this.autoCtcpReply && !isNotice && ctcp.command !== "ACTION") {
        const reply = this.ctcp.handle(from, text, isNotice);
        if (reply && from) {
          this.notice(from, reply);
        }
      }
    }
    const isChannel = isChannelName(target);
    if (isChannel) {
      const channel = this.channel(target);
      channel.history.push({
        time: this.now(),
        from,
        target,
        command: message.command,
        text,
      });
      if (casemap(from) !== casemap(this.nick)) {
        channel.unread += 1;
        if (text.toLowerCase().includes(this.nick.toLowerCase())) {
          channel.mentions += 1;
        }
      }
    }
    this.emitEvent(isNotice ? "notice" : "message", {
      from,
      target,
      text,
      isChannel,
      ctcp,
      tags: message.tags,
    });
  }
  markRead(channelName) {
    const channel = this.getChannel(channelName);
    if (channel) {
      channel.unread = 0;
      channel.mentions = 0;
    }
  }
  joinedChannels() {
    return [...this.channels.values()].filter((channel) => channel.joined).map((channel) => channel.name);
  }
  snapshot() {
    return {
      nick: this.nick,
      username: this.username,
      registered: this.registered,
      serverName: this.serverName,
      network: this.network,
      modes: [...this.modes].sort(),
      away: this.awayMessage,
      isupport: { ...this.isupport },
      motd: [...this.motd],
      channels: [...this.channels.values()]
        .filter((channel) => channel.joined)
        .map((channel) => channel.snapshot())
        .sort((a, b) => a.name.localeCompare(b.name)),
      users: [...this.users.values()].map((user) => user.nick).sort(),
    };
  }
}
export function parseNamesEntry(raw) {
  let rest = String(raw ?? "");
  const modes = [];
  const symbolToMode = { "@": "o", "%": "h", "+": "v", "~": "q", "&": "a" };
  while (rest.length > 0 && symbolToMode[rest[0]]) {
    modes.push(symbolToMode[rest[0]]);
    rest = rest.slice(1);
  }
  const bang = rest.indexOf("!");
  const at = rest.indexOf("@");
  if (bang !== -1 && at > bang) {
    return {
      nick: rest.slice(0, bang),
      user: rest.slice(bang + 1, at),
      host: rest.slice(at + 1),
      modes,
    };
  }
  return { nick: rest, user: null, host: null, modes };
}
export function createClient(options = {}) {
  return new IrcClient(options);
}
export { parseMessage, splitTargets };
