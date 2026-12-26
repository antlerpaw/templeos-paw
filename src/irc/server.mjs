import {
  casemap,
  formatMessage,
  isChannelName,
  isValidNick,
  isValidUsername,
  matchMask,
  normalizeMask,
  parseMessage,
  splitTargets,
  tryParseMessage,
  userHostmask,
} from "./parser.mjs";
import {
  chunkIsupport,
  defaultNumericText,
  formatNumeric,
  isupportTokens,
  welcomeText,
} from "./numerics.mjs";
import {
  addListEntry,
  applyFlagMode,
  applyUserMode,
  canSpeak,
  channelModeString,
  chanModesToken,
  createChannelModes,
  hasAtLeast,
  parseChannelModeArgs,
  prefixSymbol,
  prefixToken,
  removeListEntry,
  summariseModeChanges,
  userModeString,
  validateKey,
  validateLimit,
} from "./modes.mjs";
import { FloodProtector } from "./flood.mjs";
import { ChannelHistoryStore } from "./history.mjs";
import { decodeCtcp } from "./ctcp.mjs";
export const DEFAULT_MOTD = [
  "Welcome to TempleOS-paw IRC",
  "sata andagi is served in #gadka",
  "Be kind, be cute, swarm hard",
];
export const CAPABILITIES = [
  "multi-prefix",
  "away-notify",
  "account-notify",
  "extended-join",
  "server-time",
  "message-tags",
  "echo-message",
  "chathistory",
  "invite-notify",
  "userhost-in-names",
];
let fallbackId = 1;
export class IrcServer {
  constructor(options = {}) {
    this.serverName = options.serverName ?? "irc.templeos-paw.local";
    this.network = options.network ?? "TempleOS-paw";
    this.version = options.version ?? "TempleOS-paw-ircd-1.0";
    this.createdAt = options.createdAt ?? 0;
    this.now = options.now ?? (() => Date.now());
    this.motd = options.motd ?? [...DEFAULT_MOTD];
    this.maxChannelsPerUser = options.maxChannelsPerUser ?? 50;
    this.maxTargets = options.maxTargets ?? 4;
    this.nickLength = options.nickLength ?? 30;
    this.topicLength = options.topicLength ?? 390;
    this.operPassword = options.operPassword ?? "operpass";
    this.serverPassword = options.serverPassword ?? null;
    this.adminInfo = options.adminInfo ?? ["TempleOS-paw admins", "antlerpaw", "osaka@example.invalid"];
    this.connections = new Map();
    this.users = new Map();
    this.channels = new Map();
    this.whowas = [];
    this.history = new ChannelHistoryStore({
      capacityPerChannel: options.historyCapacity ?? 500,
    });
    this.flood = new FloodProtector(options.flood ?? { enabled: false });
    this.stats = {
      connections: 0,
      messages: 0,
      commands: {},
      numericsSent: 0,
      joins: 0,
      parts: 0,
      kicks: 0,
      quits: 0,
      privmsgs: 0,
      notices: 0,
      nickChanges: 0,
      topicsSet: 0,
      modeChanges: 0,
      invites: 0,
      errors: 0,
    };
    this.nextConnectionId = 1;
    this.peakUsers = 0;
  }
  connect(send = null, meta = {}) {
    const id = meta.id ?? `conn-${this.nextConnectionId}`;
    this.nextConnectionId += 1;
    const connection = {
      id,
      send,
      outbox: [],
      nick: null,
      user: null,
      host: meta.host ?? `host-${id}.local`,
      realname: null,
      registered: false,
      passOk: this.serverPassword === null,
      caps: new Set(),
      capNegotiating: false,
      account: null,
      modes: new Set(["i"]),
      away: null,
      channels: new Set(),
      signon: this.now(),
      lastActive: this.now(),
      idleSince: this.now(),
      pingToken: null,
      oper: false,
      closed: false,
      hostname: meta.host ?? `host-${id}.local`,
    };
    this.connections.set(id, connection);
    this.stats.connections += 1;
    return connection;
  }
  disconnect(id, reason = "Client exited") {
    const connection = this.connections.get(id);
    if (!connection || connection.closed) {
      return false;
    }
    this.handleQuit(connection, [reason], true);
    return true;
  }
  emit(connection, line) {
    if (!connection || connection.closed && !line.startsWith("ERROR")) {
      if (!connection) {
        return;
      }
    }
    connection.outbox.push(line);
    if (connection.send) {
      connection.send(line);
    }
    if (/^:[^ ]+ [0-9]{3} /.test(line)) {
      this.stats.numericsSent += 1;
    }
  }
  numeric(connection, code, params = [], text = null) {
    const target = connection.nick ?? "*";
    const line = formatNumeric(this.serverName, target, code, params, text);
    this.emit(connection, line);
    return line;
  }
  errorNumeric(connection, code, params = [], text = null) {
    this.stats.errors += 1;
    return this.numeric(connection, code, params, text ?? defaultNumericText(code));
  }
  needMoreParams(connection, command) {
    return this.errorNumeric(connection, "461", [command], "Not enough parameters");
  }
  receive(id, rawLine) {
    const connection = this.connections.get(id);
    if (!connection) {
      throw new Error(`unknown connection: ${id}`);
    }
    const before = connection.outbox.length;
    const parsed = tryParseMessage(rawLine);
    if (!parsed.ok) {
      this.errorNumeric(connection, "400", [], parsed.error.message);
      return connection.outbox.slice(before);
    }
    const message = parsed.message;
    connection.lastActive = this.now();
    this.stats.messages += 1;
    this.stats.commands[message.command] = (this.stats.commands[message.command] ?? 0) + 1;
    const flood = this.flood.check(
      id,
      message.command,
      this.now(),
      message.params.join(" ").length,
    );
    if (!flood.allowed) {
      this.emit(connection, formatMessage({
        prefix: this.serverName,
        command: "NOTICE",
        params: [connection.nick ?? "*", "Excess Flood: slow down"],
      }));
      if (flood.disconnect) {
        this.handleQuit(connection, ["Excess Flood"], true);
      }
      return connection.outbox.slice(before);
    }
    this.dispatch(connection, message);
    return connection.outbox.slice(before);
  }
  dispatch(connection, message) {
    const command = message.command;
    const preRegistration = ["CAP", "PASS", "NICK", "USER", "PING", "PONG", "QUIT", "AUTHENTICATE"];
    if (!connection.registered && !preRegistration.includes(command)) {
      this.errorNumeric(connection, "451", [], "You have not registered");
      return;
    }
    switch (command) {
      case "CAP":
        this.handleCap(connection, message.params);
        break;
      case "AUTHENTICATE":
        this.handleAuthenticate(connection, message.params);
        break;
      case "PASS":
        this.handlePass(connection, message.params);
        break;
      case "NICK":
        this.handleNick(connection, message.params);
        break;
      case "USER":
        this.handleUser(connection, message.params);
        break;
      case "OPER":
        this.handleOper(connection, message.params);
        break;
      case "QUIT":
        this.handleQuit(connection, message.params);
        break;
      case "JOIN":
        this.handleJoin(connection, message.params);
        break;
      case "PART":
        this.handlePart(connection, message.params);
        break;
      case "TOPIC":
        this.handleTopic(connection, message.params);
        break;
      case "NAMES":
        this.handleNames(connection, message.params);
        break;
      case "LIST":
        this.handleList(connection, message.params);
        break;
      case "MODE":
        this.handleMode(connection, message.params);
        break;
      case "KICK":
        this.handleKick(connection, message.params);
        break;
      case "INVITE":
        this.handleInvite(connection, message.params);
        break;
      case "PRIVMSG":
        this.handlePrivmsg(connection, message.params, false);
        break;
      case "NOTICE":
        this.handlePrivmsg(connection, message.params, true);
        break;
      case "WHO":
        this.handleWho(connection, message.params);
        break;
      case "WHOIS":
        this.handleWhois(connection, message.params);
        break;
      case "WHOWAS":
        this.handleWhowas(connection, message.params);
        break;
      case "PING":
        this.handlePing(connection, message.params);
        break;
      case "PONG":
        connection.pingToken = null;
        break;
      case "AWAY":
        this.handleAway(connection, message.params);
        break;
      case "ISON":
        this.handleIson(connection, message.params);
        break;
      case "USERHOST":
        this.handleUserhost(connection, message.params);
        break;
      case "LUSERS":
        this.sendLusers(connection);
        break;
      case "MOTD":
        this.sendMotd(connection);
        break;
      case "TIME":
        this.numeric(connection, "391", [this.serverName], new Date(this.now()).toUTCString());
        break;
      case "VERSION":
        this.numeric(connection, "351", [this.version, this.serverName], this.network);
        break;
      case "ADMIN":
        this.handleAdmin(connection);
        break;
      case "INFO":
        this.handleInfo(connection);
        break;
      case "WALLOPS":
        this.handleWallops(connection, message.params);
        break;
      case "KILL":
        this.handleKill(connection, message.params);
        break;
      case "CHATHISTORY":
        this.handleChathistory(connection, message.params);
        break;
      case "KNOCK":
        this.handleKnock(connection, message.params);
        break;
      default:
        this.errorNumeric(connection, "421", [command], "Unknown command");
        break;
    }
  }
  handleCap(connection, params) {
    const sub = String(params[0] ?? "").toUpperCase();
    if (sub === "LS") {
      connection.capNegotiating = true;
      this.emit(connection, formatMessage({
        prefix: this.serverName,
        command: "CAP",
        params: [connection.nick ?? "*", "LS", CAPABILITIES.join(" ")],
      }));
      return;
    }
    if (sub === "REQ") {
      const requested = String(params[1] ?? "").split(/\s+/).filter(Boolean);
      const unknown = requested.filter((cap) => !CAPABILITIES.includes(cap.replace(/^-/, "")));
      if (unknown.length > 0) {
        this.emit(connection, formatMessage({
          prefix: this.serverName,
          command: "CAP",
          params: [connection.nick ?? "*", "NAK", requested.join(" ")],
        }));
        return;
      }
      for (const cap of requested) {
        if (cap.startsWith("-")) {
          connection.caps.delete(cap.slice(1));
        } else {
          connection.caps.add(cap);
        }
      }
      this.emit(connection, formatMessage({
        prefix: this.serverName,
        command: "CAP",
        params: [connection.nick ?? "*", "ACK", requested.join(" ")],
      }));
      return;
    }
    if (sub === "LIST") {
      this.emit(connection, formatMessage({
        prefix: this.serverName,
        command: "CAP",
        params: [connection.nick ?? "*", "LIST", [...connection.caps].join(" ")],
      }));
      return;
    }
    if (sub === "END") {
      connection.capNegotiating = false;
      this.maybeRegister(connection);
      return;
    }
    this.errorNumeric(connection, "410", [sub], "Invalid CAP command");
  }
  handleAuthenticate(connection, params) {
    if (String(params[0] ?? "").toUpperCase() === "PLAIN") {
      this.emit(connection, "AUTHENTICATE +");
      return;
    }
    if (params[0] && params[0] !== "*") {
      connection.account = connection.nick ?? "guest";
      this.numeric(connection, "903", [], "SASL authentication successful");
      return;
    }
    this.errorNumeric(connection, "906", [], "SASL authentication aborted");
  }
  handlePass(connection, params) {
    if (connection.registered) {
      this.errorNumeric(connection, "462", [], "Unauthorized command (already registered)");
      return;
    }
    if (params.length < 1) {
      this.needMoreParams(connection, "PASS");
      return;
    }
    if (this.serverPassword !== null && params[0] !== this.serverPassword) {
      this.errorNumeric(connection, "464", [], "Password incorrect");
      connection.passOk = false;
      return;
    }
    connection.passOk = true;
  }
  handleNick(connection, params) {
    if (params.length < 1 || params[0].length === 0) {
      this.errorNumeric(connection, "431", [], "No nickname given");
      return;
    }
    const newNick = params[0];
    if (!isValidNick(newNick, this.nickLength)) {
      this.errorNumeric(connection, "432", [newNick], "Erroneus nickname");
      return;
    }
    const key = casemap(newNick);
    const existing = this.users.get(key);
    if (existing && existing !== connection) {
      this.errorNumeric(connection, "433", [newNick], "Nickname is already in use");
      return;
    }
    const oldNick = connection.nick;
    if (oldNick && casemap(oldNick) === key) {
      connection.nick = newNick;
      return;
    }
    if (oldNick) {
      this.users.delete(casemap(oldNick));
      this.recordWhowas(connection);
      const line = formatMessage({
        prefix: userHostmask(connection),
        command: "NICK",
        params: [newNick],
      });
      connection.nick = newNick;
      this.users.set(key, connection);
      this.stats.nickChanges += 1;
      const peers = this.peersOf(connection);
      for (const peer of peers) {
        this.emit(peer, line);
      }
      this.emit(connection, line);
      for (const channelName of connection.channels) {
        const channel = this.channels.get(casemap(channelName));
        if (channel?.members.has(casemap(oldNick))) {
          const member = channel.members.get(casemap(oldNick));
          channel.members.delete(casemap(oldNick));
          member.nick = newNick;
          channel.members.set(key, member);
        }
      }
      return;
    }
    connection.nick = newNick;
    this.users.set(key, connection);
    this.peakUsers = Math.max(this.peakUsers, this.users.size);
    this.maybeRegister(connection);
  }
  handleUser(connection, params) {
    if (connection.registered) {
      this.errorNumeric(connection, "462", [], "Unauthorized command (already registered)");
      return;
    }
    if (params.length < 4) {
      this.needMoreParams(connection, "USER");
      return;
    }
    if (!isValidUsername(params[0])) {
      this.errorNumeric(connection, "468", [], "Invalid username");
      return;
    }
    connection.user = params[0];
    connection.realname = params[3];
    this.maybeRegister(connection);
  }
  maybeRegister(connection) {
    if (connection.registered || connection.capNegotiating) {
      return false;
    }
    if (!connection.nick || !connection.user) {
      return false;
    }
    if (!connection.passOk) {
      this.errorNumeric(connection, "464", [], "Password incorrect");
      return false;
    }
    connection.registered = true;
    connection.signon = this.now();
    this.sendWelcome(connection);
    return true;
  }
  sendWelcome(connection) {
    const nick = connection.nick;
    this.numeric(connection, "001", [], welcomeText(nick, connection.user, connection.host, this.network));
    this.numeric(connection, "002", [], `Your host is ${this.serverName}, running version ${this.version}`);
    this.numeric(connection, "003", [], `This server was created ${new Date(this.createdAt).toUTCString()}`);
    this.numeric(connection, "004", [this.serverName, this.version, "iwos", "beIklmnstpohv"]);
    const tokens = isupportTokens({
      network: this.network,
      nickLength: this.nickLength,
      topicLength: this.topicLength,
      maxChannels: this.maxChannelsPerUser,
      maxTargets: this.maxTargets,
      chanModes: chanModesToken(),
      prefix: prefixToken(),
    });
    for (const chunk of chunkIsupport(tokens)) {
      this.numeric(connection, "005", chunk, "are supported by this server");
    }
    this.sendLusers(connection);
    this.sendMotd(connection);
  }
  sendLusers(connection) {
    const users = [...this.connections.values()].filter((conn) => conn.registered).length;
    const invisible = [...this.connections.values()].filter(
      (conn) => conn.registered && conn.modes.has("i"),
    ).length;
    const visible = users - invisible;
    const opers = [...this.connections.values()].filter((conn) => conn.oper).length;
    this.numeric(connection, "251", [], `There are ${visible} users and ${invisible} invisible on 1 servers`);
    this.numeric(connection, "252", [String(opers)], "operator(s) online");
    this.numeric(connection, "254", [String(this.channels.size)], "channels formed");
    this.numeric(connection, "255", [], `I have ${users} clients and 1 servers`);
    this.numeric(connection, "265", [String(users), String(this.peakUsers)], `Current local users ${users}, max ${this.peakUsers}`);
    this.numeric(connection, "266", [String(users), String(this.peakUsers)], `Current global users ${users}, max ${this.peakUsers}`);
  }
  sendMotd(connection) {
    if (this.motd.length === 0) {
      this.errorNumeric(connection, "422", [], "MOTD File is missing");
      return;
    }
    this.numeric(connection, "375", [], `- ${this.serverName} Message of the day -`);
    for (const line of this.motd) {
      this.numeric(connection, "372", [], `- ${line}`);
    }
    this.numeric(connection, "376", [], "End of /MOTD command");
  }
  handleOper(connection, params) {
    if (params.length < 2) {
      this.needMoreParams(connection, "OPER");
      return;
    }
    if (params[1] !== this.operPassword) {
      this.errorNumeric(connection, "464", [], "Password incorrect");
      return;
    }
    connection.oper = true;
    connection.modes.add("o");
    this.numeric(connection, "381", [], "You are now an IRC operator");
    this.emit(connection, formatMessage({
      prefix: connection.nick,
      command: "MODE",
      params: [connection.nick, "+o"],
    }));
  }
  getOrCreateChannel(name, creator) {
    const key = casemap(name);
    if (this.channels.has(key)) {
      return { channel: this.channels.get(key), created: false };
    }
    const channel = {
      name,
      topic: null,
      topicBy: null,
      topicTime: null,
      members: new Map(),
      modes: createChannelModes(),
      createdAt: Math.floor(this.now() / 1000),
      invited: new Set(),
    };
    this.channels.set(key, channel);
    return { channel, created: true };
  }
  handleJoin(connection, params) {
    if (params.length < 1) {
      this.needMoreParams(connection, "JOIN");
      return;
    }
    if (params[0] === "0") {
      for (const channelName of [...connection.channels]) {
        this.partChannel(connection, channelName, "Leaving");
      }
      return;
    }
    const names = splitTargets(params[0]);
    const keys = params[1] ? splitTargets(params[1]) : [];
    names.forEach((name, index) => {
      this.joinChannel(connection, name, keys[index] ?? null);
    });
  }
  joinChannel(connection, name, key = null) {
    if (!isChannelName(name)) {
      this.errorNumeric(connection, "403", [name], "No such channel");
      return false;
    }
    if (connection.channels.has(name) || [...connection.channels].some((chan) => casemap(chan) === casemap(name))) {
      return false;
    }
    if (connection.channels.size >= this.maxChannelsPerUser) {
      this.errorNumeric(connection, "405", [name], "You have joined too many channels");
      return false;
    }
    const { channel, created } = this.getOrCreateChannel(name, connection);
    if (!created) {
      const invited = channel.invited.has(casemap(connection.nick));
      const mask = userHostmask(connection);
      const banned = channel.modes.bans.some((entry) => matchMask(entry.mask, mask));
      const excepted = channel.modes.exceptions.some((entry) => matchMask(entry.mask, mask));
      const inviteExcepted = channel.modes.invites.some((entry) => matchMask(entry.mask, mask));
      if (banned && !excepted && !invited) {
        this.errorNumeric(connection, "474", [name], "Cannot join channel (+b)");
        return false;
      }
      if (channel.modes.flags.has("i") && !invited && !inviteExcepted) {
        this.errorNumeric(connection, "473", [name], "Cannot join channel (+i)");
        return false;
      }
      if (channel.modes.key && channel.modes.key !== key) {
        this.errorNumeric(connection, "475", [name], "Cannot join channel (+k)");
        return false;
      }
      if (channel.modes.limit !== null && channel.members.size >= channel.modes.limit) {
        this.errorNumeric(connection, "471", [name], "Cannot join channel (+l)");
        return false;
      }
    }
    const member = {
      nick: connection.nick,
      modes: new Set(created ? ["o"] : []),
      joinedAt: this.now(),
    };
    channel.members.set(casemap(connection.nick), member);
    connection.channels.add(channel.name);
    channel.invited.delete(casemap(connection.nick));
    this.stats.joins += 1;
    const joinParams = connection.caps.has("extended-join")
      ? [channel.name, connection.account ?? "*", connection.realname ?? ""]
      : [channel.name];
    const line = formatMessage({
      prefix: userHostmask(connection),
      command: "JOIN",
      params: joinParams,
    });
    this.broadcast(channel, line);
    if (channel.topic) {
      this.numeric(connection, "332", [channel.name], channel.topic);
      this.numeric(connection, "333", [channel.name, channel.topicBy ?? this.serverName, String(channel.topicTime ?? channel.createdAt)]);
    } else {
      this.numeric(connection, "331", [channel.name], "No topic is set");
    }
    this.sendNames(connection, channel);
    return true;
  }
  sendNames(connection, channel) {
    const symbol = channel.modes.flags.has("s") ? "@" : channel.modes.flags.has("p") ? "*" : "=";
    const names = [...channel.members.values()].map((member) => {
      const prefix = connection.caps.has("multi-prefix")
        ? ["o", "h", "v"].filter((mode) => member.modes.has(mode)).map((mode) => ({ o: "@", h: "%", v: "+" }[mode])).join("")
        : prefixSymbol(member.modes);
      if (connection.caps.has("userhost-in-names")) {
        const user = this.users.get(casemap(member.nick));
        return `${prefix}${user ? userHostmask(user) : member.nick}`;
      }
      return `${prefix}${member.nick}`;
    });
    const chunks = [];
    let current = [];
    let length = 0;
    for (const name of names) {
      if (length + name.length + 1 > 400 && current.length > 0) {
        chunks.push(current);
        current = [];
        length = 0;
      }
      current.push(name);
      length += name.length + 1;
    }
    if (current.length > 0 || chunks.length === 0) {
      chunks.push(current);
    }
    for (const chunk of chunks) {
      this.numeric(connection, "353", [symbol, channel.name], chunk.join(" "));
    }
    this.numeric(connection, "366", [channel.name], "End of /NAMES list");
  }
  handleNames(connection, params) {
    if (params.length < 1) {
      for (const channel of this.channels.values()) {
        if (!channel.modes.flags.has("s") || channel.members.has(casemap(connection.nick))) {
          this.sendNames(connection, channel);
        }
      }
      return;
    }
    for (const name of splitTargets(params[0])) {
      const channel = this.channels.get(casemap(name));
      if (channel) {
        this.sendNames(connection, channel);
      } else {
        this.numeric(connection, "366", [name], "End of /NAMES list");
      }
    }
  }
  handlePart(connection, params) {
    if (params.length < 1) {
      this.needMoreParams(connection, "PART");
      return;
    }
    const reason = params[1] ?? connection.nick;
    for (const name of splitTargets(params[0])) {
      this.partChannel(connection, name, reason);
    }
  }
  partChannel(connection, name, reason) {
    const channel = this.channels.get(casemap(name));
    if (!channel) {
      this.errorNumeric(connection, "403", [name], "No such channel");
      return false;
    }
    if (!channel.members.has(casemap(connection.nick))) {
      this.errorNumeric(connection, "442", [name], "You're not on that channel");
      return false;
    }
    const line = formatMessage({
      prefix: userHostmask(connection),
      command: "PART",
      params: [channel.name, reason],
    });
    this.broadcast(channel, line);
    channel.members.delete(casemap(connection.nick));
    connection.channels.delete(channel.name);
    this.stats.parts += 1;
    this.maybeDestroyChannel(channel);
    return true;
  }
  maybeDestroyChannel(channel) {
    if (channel.members.size === 0) {
      this.channels.delete(casemap(channel.name));
      return true;
    }
    return false;
  }
  handleTopic(connection, params) {
    if (params.length < 1) {
      this.needMoreParams(connection, "TOPIC");
      return;
    }
    const channel = this.channels.get(casemap(params[0]));
    if (!channel) {
      this.errorNumeric(connection, "403", [params[0]], "No such channel");
      return;
    }
    if (!channel.members.has(casemap(connection.nick))) {
      this.errorNumeric(connection, "442", [params[0]], "You're not on that channel");
      return;
    }
    if (params.length === 1) {
      if (channel.topic) {
        this.numeric(connection, "332", [channel.name], channel.topic);
        this.numeric(connection, "333", [channel.name, channel.topicBy ?? "", String(channel.topicTime ?? 0)]);
      } else {
        this.numeric(connection, "331", [channel.name], "No topic is set");
      }
      return;
    }
    const member = channel.members.get(casemap(connection.nick));
    if (channel.modes.flags.has("t") && !hasAtLeast(member.modes, "h") && !connection.oper) {
      this.errorNumeric(connection, "482", [channel.name], "You're not channel operator");
      return;
    }
    channel.topic = params[1].slice(0, this.topicLength) || null;
    channel.topicBy = userHostmask(connection);
    channel.topicTime = Math.floor(this.now() / 1000);
    this.stats.topicsSet += 1;
    this.broadcast(channel, formatMessage({
      prefix: userHostmask(connection),
      command: "TOPIC",
      params: [channel.name, channel.topic ?? ""],
    }));
  }
  handleList(connection, params) {
    this.numeric(connection, "321", ["Channel", "Users"], "Topic");
    const filter = params[0] ? splitTargets(params[0]).map((name) => casemap(name)) : null;
    const channels = [...this.channels.values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const channel of channels) {
      if (filter && !filter.includes(casemap(channel.name))) {
        continue;
      }
      const isMember = channel.members.has(casemap(connection.nick));
      if ((channel.modes.flags.has("s") || channel.modes.flags.has("p")) && !isMember) {
        continue;
      }
      this.numeric(connection, "322", [channel.name, String(channel.members.size)], channel.topic ?? "");
    }
    this.numeric(connection, "323", [], "End of /LIST");
  }
  handleMode(connection, params) {
    if (params.length < 1) {
      this.needMoreParams(connection, "MODE");
      return;
    }
    const target = params[0];
    if (!isChannelName(target)) {
      this.handleUserMode(connection, params);
      return;
    }
    const channel = this.channels.get(casemap(target));
    if (!channel) {
      this.errorNumeric(connection, "403", [target], "No such channel");
      return;
    }
    if (params.length === 1) {
      const { modestring, params: modeParams } = channelModeString(channel.modes);
      const visibleParams = channel.members.has(casemap(connection.nick))
        ? modeParams
        : modeParams.map((param, index) => (modestring.includes("k") && index === 0 ? "*" : param));
      this.numeric(connection, "324", [channel.name, modestring, ...visibleParams]);
      this.numeric(connection, "329", [channel.name, String(channel.createdAt)]);
      return;
    }
    const modeString = params[1];
    const args = params.slice(2);
    if (/^[+-]?[beI]$/.test(modeString) && args.length === 0) {
      this.sendModeList(connection, channel, modeString.replace(/[+-]/g, ""));
      return;
    }
    const member = channel.members.get(casemap(connection.nick));
    if (!member) {
      this.errorNumeric(connection, "442", [target], "You're not on that channel");
      return;
    }
    if (!hasAtLeast(member.modes, "h") && !connection.oper) {
      this.errorNumeric(connection, "482", [target], "You're not channel operator");
      return;
    }
    const { changes, errors } = parseChannelModeArgs(modeString, args);
    for (const error of errors) {
      this.errorNumeric(connection, error.code, [error.mode], error.text);
    }
    const applied = [];
    for (const change of changes) {
      const result = this.applyChannelMode(connection, channel, change);
      if (result) {
        applied.push(result);
      }
    }
    if (applied.length > 0) {
      this.stats.modeChanges += applied.length;
      const summary = summariseModeChanges(applied);
      this.broadcast(channel, formatMessage({
        prefix: userHostmask(connection),
        command: "MODE",
        params: [channel.name, summary.modestring, ...summary.params],
      }));
    }
  }
  sendModeList(connection, channel, mode) {
    const lists = { b: channel.modes.bans, e: channel.modes.exceptions, I: channel.modes.invites };
    const codes = { b: ["367", "368"], e: ["348", "349"], I: ["346", "347"] };
    const list = lists[mode] ?? [];
    const [itemCode, endCode] = codes[mode] ?? ["367", "368"];
    for (const entry of list) {
      this.numeric(connection, itemCode, [channel.name, entry.mask, entry.setBy, String(Math.floor(entry.time / 1000))]);
    }
    this.numeric(connection, endCode, [channel.name], `End of channel ${mode} list`);
  }
  applyChannelMode(connection, channel, change) {
    const { sign, mode, param } = change;
    if (["o", "h", "v"].includes(mode)) {
      const targetMember = channel.members.get(casemap(param ?? ""));
      if (!targetMember) {
        this.errorNumeric(connection, "441", [param ?? "", channel.name], "They aren't on that channel");
        return null;
      }
      const had = targetMember.modes.has(mode);
      if (sign === "+") {
        targetMember.modes.add(mode);
      } else {
        targetMember.modes.delete(mode);
      }
      if (had === targetMember.modes.has(mode)) {
        return null;
      }
      return { sign, mode, param: targetMember.nick };
    }
    if (["b", "e", "I"].includes(mode)) {
      const lists = { b: channel.modes.bans, e: channel.modes.exceptions, I: channel.modes.invites };
      const list = lists[mode];
      if (sign === "+") {
        const result = addListEntry(list, param, userHostmask(connection), this.now());
        if (result.full) {
          this.errorNumeric(connection, "478", [channel.name, normalizeMask(param)], "Channel ban list is full");
          return null;
        }
        return result.added ? { sign, mode, param: normalizeMask(param) } : null;
      }
      return removeListEntry(list, param) ? { sign, mode, param: normalizeMask(param) } : null;
    }
    if (mode === "k") {
      if (sign === "+") {
        const key = validateKey(param);
        if (!key) {
          this.errorNumeric(connection, "475", [channel.name], "Bad channel key");
          return null;
        }
        if (channel.modes.key && channel.modes.key !== key) {
          this.errorNumeric(connection, "467", [channel.name], "Channel key already set");
          return null;
        }
        channel.modes.key = key;
        return { sign, mode, param: key };
      }
      if (!channel.modes.key) {
        return null;
      }
      channel.modes.key = null;
      return { sign, mode, param: param ?? "*" };
    }
    if (mode === "l") {
      if (sign === "+") {
        const limit = validateLimit(param);
        if (limit === null) {
          this.errorNumeric(connection, "461", ["MODE"], "Invalid user limit");
          return null;
        }
        channel.modes.limit = limit;
        return { sign, mode, param: String(limit) };
      }
      if (channel.modes.limit === null) {
        return null;
      }
      channel.modes.limit = null;
      return { sign, mode, param: null };
    }
    const changed = applyFlagMode(channel.modes, sign, mode);
    return changed ? { sign, mode, param: null } : null;
  }
  handleUserMode(connection, params) {
    const target = params[0];
    if (casemap(target) !== casemap(connection.nick ?? "")) {
      this.errorNumeric(connection, "502", [], "Cannot change mode for other users");
      return;
    }
    if (params.length === 1) {
      this.numeric(connection, "221", [userModeString(connection.modes)]);
      return;
    }
    const changes = [];
    let sign = "+";
    for (const ch of params[1]) {
      if (ch === "+" || ch === "-") {
        sign = ch;
        continue;
      }
      if (!"iworsBgRz".includes(ch)) {
        this.errorNumeric(connection, "501", [], "Unknown MODE flag");
        continue;
      }
      if (ch === "o" && sign === "+" && !connection.oper) {
        continue;
      }
      if (applyUserMode(connection.modes, sign, ch)) {
        changes.push({ sign, mode: ch, param: null });
      }
    }
    if (changes.length > 0) {
      const summary = summariseModeChanges(changes);
      this.emit(connection, formatMessage({
        prefix: connection.nick,
        command: "MODE",
        params: [connection.nick, summary.modestring],
      }));
    }
  }
  handleKick(connection, params) {
    if (params.length < 2) {
      this.needMoreParams(connection, "KICK");
      return;
    }
    const channel = this.channels.get(casemap(params[0]));
    if (!channel) {
      this.errorNumeric(connection, "403", [params[0]], "No such channel");
      return;
    }
    const member = channel.members.get(casemap(connection.nick));
    if (!member) {
      this.errorNumeric(connection, "442", [params[0]], "You're not on that channel");
      return;
    }
    if (!hasAtLeast(member.modes, "h") && !connection.oper) {
      this.errorNumeric(connection, "482", [params[0]], "You're not channel operator");
      return;
    }
    const reason = params[2] ?? connection.nick;
    for (const targetNick of splitTargets(params[1])) {
      const targetMember = channel.members.get(casemap(targetNick));
      if (!targetMember) {
        this.errorNumeric(connection, "441", [targetNick, channel.name], "They aren't on that channel");
        continue;
      }
      const line = formatMessage({
        prefix: userHostmask(connection),
        command: "KICK",
        params: [channel.name, targetMember.nick, reason],
      });
      this.broadcast(channel, line);
      channel.members.delete(casemap(targetNick));
      const targetUser = this.users.get(casemap(targetNick));
      targetUser?.channels.delete(channel.name);
      this.stats.kicks += 1;
    }
    this.maybeDestroyChannel(channel);
  }
  handleInvite(connection, params) {
    if (params.length < 2) {
      this.needMoreParams(connection, "INVITE");
      return;
    }
    const target = this.users.get(casemap(params[0]));
    if (!target) {
      this.errorNumeric(connection, "401", [params[0]], "No such nick/channel");
      return;
    }
    const channel = this.channels.get(casemap(params[1]));
    if (!channel) {
      this.errorNumeric(connection, "403", [params[1]], "No such channel");
      return;
    }
    const member = channel.members.get(casemap(connection.nick));
    if (!member) {
      this.errorNumeric(connection, "442", [params[1]], "You're not on that channel");
      return;
    }
    if (channel.members.has(casemap(params[0]))) {
      this.errorNumeric(connection, "443", [params[0], channel.name], "is already on channel");
      return;
    }
    if (channel.modes.flags.has("i") && !hasAtLeast(member.modes, "h") && !connection.oper) {
      this.errorNumeric(connection, "482", [channel.name], "You're not channel operator");
      return;
    }
    channel.invited.add(casemap(target.nick));
    this.stats.invites += 1;
    this.numeric(connection, "341", [target.nick, channel.name]);
    this.emit(target, formatMessage({
      prefix: userHostmask(connection),
      command: "INVITE",
      params: [target.nick, channel.name],
    }));
  }
  handlePrivmsg(connection, params, isNotice) {
    const command = isNotice ? "NOTICE" : "PRIVMSG";
    if (params.length < 1) {
      if (!isNotice) {
        this.errorNumeric(connection, "411", [], `No recipient given (${command})`);
      }
      return;
    }
    if (params.length < 2 || params[1].length === 0) {
      if (!isNotice) {
        this.errorNumeric(connection, "412", [], "No text to send");
      }
      return;
    }
    const targets = splitTargets(params[0]);
    if (targets.length > this.maxTargets) {
      if (!isNotice) {
        this.errorNumeric(connection, "407", [params[0]], "Too many recipients");
      }
      return;
    }
    const text = params[1];
    connection.idleSince = this.now();
    for (const rawTarget of targets) {
      this.deliverMessage(connection, rawTarget, text, command, isNotice);
    }
  }
  deliverMessage(connection, rawTarget, text, command, isNotice) {
    let target = rawTarget;
    let statusPrefix = null;
    if (["@", "%", "+"].includes(target[0]) && isChannelName(target.slice(1))) {
      statusPrefix = target[0];
      target = target.slice(1);
    }
    if (isChannelName(target)) {
      const channel = this.channels.get(casemap(target));
      if (!channel) {
        if (!isNotice) {
          this.errorNumeric(connection, "403", [target], "No such channel");
        }
        return false;
      }
      const member = channel.members.get(casemap(connection.nick));
      if (!member && channel.modes.flags.has("n")) {
        if (!isNotice) {
          this.errorNumeric(connection, "404", [target], "Cannot send to channel");
        }
        return false;
      }
      if (member && !canSpeak(member.modes, channel.modes) && !connection.oper) {
        if (!isNotice) {
          this.errorNumeric(connection, "404", [target], "Cannot send to channel");
        }
        return false;
      }
      const mask = userHostmask(connection);
      const banned = channel.modes.bans.some((entry) => matchMask(entry.mask, mask));
      const excepted = channel.modes.exceptions.some((entry) => matchMask(entry.mask, mask));
      if (banned && !excepted && member && !hasAtLeast(member.modes, "v")) {
        if (!isNotice) {
          this.errorNumeric(connection, "404", [target], "Cannot send to channel");
        }
        return false;
      }
      if (channel.modes.flags.has("C") && decodeCtcp(text) && decodeCtcp(text).command !== "ACTION") {
        if (!isNotice) {
          this.errorNumeric(connection, "404", [target], "CTCP not allowed in channel");
        }
        return false;
      }
      const line = formatMessage({
        prefix: mask,
        command,
        params: [channel.name, text],
      });
      const minRank = statusPrefix === "@" ? 3 : statusPrefix === "%" ? 2 : statusPrefix === "+" ? 1 : 0;
      for (const chanMember of channel.members.values()) {
        if (casemap(chanMember.nick) === casemap(connection.nick) && !connection.caps.has("echo-message")) {
          continue;
        }
        if (minRank > 0 && !hasAtLeast(chanMember.modes, minRank === 3 ? "o" : minRank === 2 ? "h" : "v")) {
          continue;
        }
        const recipient = this.users.get(casemap(chanMember.nick));
        if (recipient) {
          this.emit(recipient, line);
        }
      }
      this.history.record(channel.name, {
        time: this.now(),
        from: mask,
        command,
        text,
      });
      if (isNotice) {
        this.stats.notices += 1;
      } else {
        this.stats.privmsgs += 1;
      }
      return true;
    }
    const targetNick = target.split("@")[0];
    const recipient = this.users.get(casemap(targetNick));
    if (!recipient || !recipient.registered) {
      if (!isNotice) {
        this.errorNumeric(connection, "401", [target], "No such nick/channel");
      }
      return false;
    }
    if (recipient.modes.has("R") && !connection.account && !connection.oper) {
      if (!isNotice) {
        this.errorNumeric(connection, "486", [target], "You must log in to message this user");
      }
      return false;
    }
    this.emit(recipient, formatMessage({
      prefix: userHostmask(connection),
      command,
      params: [recipient.nick, text],
    }));
    this.history.recordPrivate(userHostmask(connection), recipient.nick, {
      time: this.now(),
      command,
      text,
    });
    if (recipient.away && !isNotice) {
      this.numeric(connection, "301", [recipient.nick], recipient.away);
    }
    if (isNotice) {
      this.stats.notices += 1;
    } else {
      this.stats.privmsgs += 1;
    }
    return true;
  }
  handleWho(connection, params) {
    const mask = params[0] ?? "*";
    const operOnly = params[1] === "o";
    let candidates = [];
    if (isChannelName(mask)) {
      const channel = this.channels.get(casemap(mask));
      if (channel) {
        candidates = [...channel.members.values()]
          .map((member) => ({ user: this.users.get(casemap(member.nick)), member, channel }))
          .filter((entry) => entry.user);
      }
    } else {
      candidates = [...this.users.values()]
        .filter((user) => user.registered)
        .filter((user) => mask === "*" || matchMask(mask, userHostmask(user)) || casemap(user.nick) === casemap(mask))
        .map((user) => ({ user, member: null, channel: null }));
    }
    for (const { user, member, channel } of candidates) {
      if (operOnly && !user.oper) {
        continue;
      }
      if (user.modes.has("i") && !channel && casemap(user.nick) !== casemap(connection.nick) && !connection.oper) {
        const shares = [...user.channels].some((chan) => connection.channels.has(chan));
        if (!shares) {
          continue;
        }
      }
      let flags = user.away ? "G" : "H";
      if (user.oper) {
        flags += "*";
      }
      if (member) {
        flags += prefixSymbol(member.modes);
      }
      this.numeric(connection, "352", [
        channel?.name ?? "*",
        user.user ?? "*",
        user.host,
        this.serverName,
        user.nick,
        flags,
      ], `0 ${user.realname ?? ""}`);
    }
    this.numeric(connection, "315", [mask], "End of /WHO list");
  }
  handleWhois(connection, params) {
    if (params.length < 1) {
      this.errorNumeric(connection, "431", [], "No nickname given");
      return;
    }
    const targetNick = splitTargets(params.at(-1))[0];
    const user = this.users.get(casemap(targetNick));
    if (!user || !user.registered) {
      this.errorNumeric(connection, "401", [targetNick], "No such nick/channel");
      this.numeric(connection, "318", [targetNick], "End of /WHOIS list");
      return;
    }
    this.numeric(connection, "311", [user.nick, user.user, user.host, "*"], user.realname ?? "");
    const channelList = [...user.channels].filter((name) => {
      const channel = this.channels.get(casemap(name));
      if (!channel) {
        return false;
      }
      if (channel.modes.flags.has("s") && !channel.members.has(casemap(connection.nick))) {
        return false;
      }
      return true;
    }).map((name) => {
      const channel = this.channels.get(casemap(name));
      const member = channel.members.get(casemap(user.nick));
      return `${prefixSymbol(member?.modes)}${name}`;
    });
    if (channelList.length > 0) {
      this.numeric(connection, "319", [user.nick], channelList.join(" "));
    }
    this.numeric(connection, "312", [user.nick, this.serverName], this.network);
    if (user.away) {
      this.numeric(connection, "301", [user.nick], user.away);
    }
    if (user.oper) {
      this.numeric(connection, "313", [user.nick], "is an IRC operator");
    }
    if (user.account) {
      this.numeric(connection, "330", [user.nick, user.account], "is logged in as");
    }
    if (user.modes.has("B")) {
      this.numeric(connection, "335", [user.nick], "is a bot");
    }
    const idleSeconds = Math.max(0, Math.floor((this.now() - user.idleSince) / 1000));
    this.numeric(connection, "317", [user.nick, String(idleSeconds), String(Math.floor(user.signon / 1000))], "seconds idle, signon time");
    this.numeric(connection, "318", [user.nick], "End of /WHOIS list");
  }
  handleWhowas(connection, params) {
    if (params.length < 1) {
      this.errorNumeric(connection, "431", [], "No nickname given");
      return;
    }
    const nick = splitTargets(params[0])[0];
    const count = params[1] ? Math.max(1, Number(params[1]) || 1) : 1;
    const matches = this.whowas.filter((entry) => casemap(entry.nick) === casemap(nick)).slice(-count);
    if (matches.length === 0) {
      this.errorNumeric(connection, "406", [nick], "There was no such nickname");
    }
    for (const entry of matches) {
      this.numeric(connection, "314", [entry.nick, entry.user, entry.host, "*"], entry.realname ?? "");
      this.numeric(connection, "312", [entry.nick, this.serverName], new Date(entry.time).toUTCString());
    }
    this.numeric(connection, "369", [nick], "End of WHOWAS");
  }
  handlePing(connection, params) {
    if (params.length < 1) {
      this.errorNumeric(connection, "409", [], "No origin specified");
      return;
    }
    this.emit(connection, formatMessage({
      prefix: this.serverName,
      command: "PONG",
      params: [this.serverName, params[0]],
    }));
  }
  sendPing(connection, token = null) {
    connection.pingToken = token ?? `ping-${fallbackId++}`;
    this.emit(connection, formatMessage({
      command: "PING",
      params: [connection.pingToken],
    }));
    return connection.pingToken;
  }
  handleAway(connection, params) {
    const message = params[0] ?? "";
    if (message.length === 0) {
      connection.away = null;
      connection.modes.delete("a");
      this.numeric(connection, "305", [], "You are no longer marked as being away");
    } else {
      connection.away = message.slice(0, 390);
      connection.modes.add("a");
      this.numeric(connection, "306", [], "You have been marked as being away");
    }
    const line = formatMessage({
      prefix: userHostmask(connection),
      command: "AWAY",
      params: connection.away ? [connection.away] : [],
    });
    for (const peer of this.peersOf(connection)) {
      if (peer.caps.has("away-notify")) {
        this.emit(peer, line);
      }
    }
  }
  handleIson(connection, params) {
    const nicks = params.flatMap((param) => param.split(/\s+/)).filter(Boolean);
    const online = nicks.filter((nick) => {
      const user = this.users.get(casemap(nick));
      return user && user.registered;
    }).map((nick) => this.users.get(casemap(nick)).nick);
    this.numeric(connection, "303", [], online.join(" "));
  }
  handleUserhost(connection, params) {
    const nicks = params.flatMap((param) => param.split(/\s+/)).filter(Boolean).slice(0, 5);
    const replies = [];
    for (const nick of nicks) {
      const user = this.users.get(casemap(nick));
      if (!user || !user.registered) {
        continue;
      }
      const operMark = user.oper ? "*" : "";
      const awayMark = user.away ? "-" : "+";
      replies.push(`${user.nick}${operMark}=${awayMark}${user.user}@${user.host}`);
    }
    this.numeric(connection, "302", [], replies.join(" "));
  }
  handleAdmin(connection) {
    this.numeric(connection, "256", [this.serverName], "Administrative info");
    this.numeric(connection, "257", [], this.adminInfo[0] ?? "");
    this.numeric(connection, "258", [], this.adminInfo[1] ?? "");
    this.numeric(connection, "259", [], this.adminInfo[2] ?? "");
  }
  handleInfo(connection) {
    const lines = [
      `${this.version} running on ${this.serverName}`,
      `Network: ${this.network}`,
      `Users: ${this.users.size}, Channels: ${this.channels.size}`,
      "TempleOS-paw IRC simulation, deterministic in-memory",
    ];
    for (const line of lines) {
      this.numeric(connection, "371", [], line);
    }
    this.numeric(connection, "374", [], "End of /INFO list");
  }
  handleWallops(connection, params) {
    if (!connection.oper) {
      this.errorNumeric(connection, "481", [], "Permission Denied- You're not an IRC operator");
      return;
    }
    const text = params[0] ?? "";
    const line = formatMessage({
      prefix: userHostmask(connection),
      command: "WALLOPS",
      params: [text],
    });
    for (const user of this.users.values()) {
      if (user.modes.has("w") || user.oper) {
        this.emit(user, line);
      }
    }
  }
  handleKill(connection, params) {
    if (!connection.oper) {
      this.errorNumeric(connection, "481", [], "Permission Denied- You're not an IRC operator");
      return;
    }
    if (params.length < 2) {
      this.needMoreParams(connection, "KILL");
      return;
    }
    const target = this.users.get(casemap(params[0]));
    if (!target) {
      this.errorNumeric(connection, "401", [params[0]], "No such nick/channel");
      return;
    }
    this.emit(target, formatMessage({
      prefix: userHostmask(connection),
      command: "KILL",
      params: [target.nick, params[1]],
    }));
    this.handleQuit(target, [`Killed (${connection.nick} (${params[1]}))`], true);
  }
  handleChathistory(connection, params) {
    if (params.length < 2) {
      this.needMoreParams(connection, "CHATHISTORY");
      return;
    }
    const subcommand = params[0].toUpperCase();
    const target = params[1];
    if (isChannelName(target)) {
      const channel = this.channels.get(casemap(target));
      if (!channel || !channel.members.has(casemap(connection.nick))) {
        this.errorNumeric(connection, "442", [target], "You're not on that channel");
        return;
      }
    }
    const entries = this.history.query(target, subcommand, params.slice(2));
    this.emit(connection, formatMessage({
      prefix: this.serverName,
      command: "BATCH",
      params: ["+history", "chathistory", target],
    }));
    for (const entry of entries) {
      this.emit(connection, formatMessage({
        tags: { time: new Date(entry.time).toISOString(), msgid: String(entry.id), batch: "history" },
        prefix: entry.from,
        command: entry.command,
        params: [entry.target, entry.text],
      }));
    }
    this.emit(connection, formatMessage({
      prefix: this.serverName,
      command: "BATCH",
      params: ["-history"],
    }));
  }
  handleKnock(connection, params) {
    if (params.length < 1) {
      this.needMoreParams(connection, "KNOCK");
      return;
    }
    const channel = this.channels.get(casemap(params[0]));
    if (!channel) {
      this.errorNumeric(connection, "403", [params[0]], "No such channel");
      return;
    }
    if (channel.members.has(casemap(connection.nick))) {
      this.errorNumeric(connection, "714", [channel.name], "You are already on that channel");
      return;
    }
    if (!channel.modes.flags.has("i")) {
      this.errorNumeric(connection, "713", [channel.name], "Channel is open");
      return;
    }
    this.numeric(connection, "711", [channel.name], "Your KNOCK has been delivered");
    for (const member of channel.members.values()) {
      if (hasAtLeast(member.modes, "h")) {
        const user = this.users.get(casemap(member.nick));
        if (user) {
          this.numeric(user, "710", [channel.name, userHostmask(connection)], params[1] ?? "has asked for an invite");
        }
      }
    }
  }
  handleQuit(connection, params, forced = false) {
    if (connection.closed) {
      return;
    }
    const reason = params[0] ?? "Client exited";
    const wasRegistered = connection.registered;
    const mask = connection.nick ? userHostmask(connection) : null;
    if (wasRegistered && mask) {
      const line = formatMessage({
        prefix: mask,
        command: "QUIT",
        params: [reason],
      });
      for (const peer of this.peersOf(connection)) {
        this.emit(peer, line);
      }
      this.recordWhowas(connection);
    }
    for (const channelName of [...connection.channels]) {
      const channel = this.channels.get(casemap(channelName));
      if (channel) {
        channel.members.delete(casemap(connection.nick ?? ""));
        this.maybeDestroyChannel(channel);
      }
    }
    connection.channels.clear();
    if (connection.nick && this.users.get(casemap(connection.nick)) === connection) {
      this.users.delete(casemap(connection.nick));
    }
    this.flood.forget(connection.id);
    connection.closed = true;
    connection.registered = false;
    this.stats.quits += 1;
    if (!forced) {
      this.emit(connection, `ERROR :Closing Link: ${connection.host} (${reason})`);
    }
    this.connections.delete(connection.id);
  }
  recordWhowas(connection) {
    if (!connection.nick || !connection.user) {
      return;
    }
    this.whowas.push({
      nick: connection.nick,
      user: connection.user,
      host: connection.host,
      realname: connection.realname,
      time: this.now(),
    });
    while (this.whowas.length > 1000) {
      this.whowas.shift();
    }
  }
  peersOf(connection) {
    const peers = new Map();
    for (const channelName of connection.channels) {
      const channel = this.channels.get(casemap(channelName));
      if (!channel) {
        continue;
      }
      for (const member of channel.members.values()) {
        if (casemap(member.nick) === casemap(connection.nick ?? "")) {
          continue;
        }
        const user = this.users.get(casemap(member.nick));
        if (user) {
          peers.set(user.id, user);
        }
      }
    }
    return [...peers.values()];
  }
  broadcast(channel, line, excludeNick = null) {
    for (const member of channel.members.values()) {
      if (excludeNick && casemap(member.nick) === casemap(excludeNick)) {
        continue;
      }
      const user = this.users.get(casemap(member.nick));
      if (user) {
        this.emit(user, line);
      }
    }
  }
  getUser(nick) {
    return this.users.get(casemap(nick)) ?? null;
  }
  getChannel(name) {
    return this.channels.get(casemap(name)) ?? null;
  }
  channelMembers(name) {
    const channel = this.getChannel(name);
    if (!channel) {
      return [];
    }
    return [...channel.members.values()].map((member) => ({
      nick: member.nick,
      modes: [...member.modes],
      prefix: prefixSymbol(member.modes),
    }));
  }
  snapshot() {
    return {
      serverName: this.serverName,
      network: this.network,
      users: [...this.users.values()]
        .filter((user) => user.registered)
        .map((user) => ({
          nick: user.nick,
          user: user.user,
          host: user.host,
          realname: user.realname,
          modes: [...user.modes].sort(),
          away: user.away,
          oper: user.oper,
          channels: [...user.channels].sort(),
        }))
        .sort((a, b) => a.nick.localeCompare(b.nick)),
      channels: [...this.channels.values()]
        .map((channel) => ({
          name: channel.name,
          topic: channel.topic,
          members: this.channelMembers(channel.name).sort((a, b) => a.nick.localeCompare(b.nick)),
          modes: channelModeString(channel.modes),
          bans: channel.modes.bans.map((entry) => entry.mask),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      stats: { ...this.stats, commands: { ...this.stats.commands } },
    };
  }
}
export function createServer(options = {}) {
  return new IrcServer(options);
}
export { parseMessage };
