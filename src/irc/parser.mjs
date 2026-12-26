export class IrcParseError extends Error {
  constructor(message, line = "") {
    super(message);
    this.name = "IrcParseError";
    this.line = line;
  }
}
export const MAX_LINE_LENGTH = 512;
export const MAX_PARAMS = 15;
export const CHANNEL_PREFIXES = ["#", "&", "+", "!"];
export const NICK_SPECIAL = "[]\\`_^{|}-";
const RFC1459_MAP = new Map([
  ["[", "{"],
  ["]", "}"],
  ["\\", "|"],
  ["~", "^"],
]);
const STRICT_RFC1459_MAP = new Map([
  ["[", "{"],
  ["]", "}"],
  ["\\", "|"],
]);
export function casemap(value, mapping = "rfc1459") {
  const input = String(value ?? "");
  if (mapping === "ascii") {
    return input.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
  }
  const table = mapping === "strict-rfc1459" ? STRICT_RFC1459_MAP : RFC1459_MAP;
  let out = "";
  for (const ch of input) {
    if (ch >= "A" && ch <= "Z") {
      out += ch.toLowerCase();
    } else if (table.has(ch)) {
      out += table.get(ch);
    } else {
      out += ch;
    }
  }
  return out;
}
export function nickEqual(a, b, mapping = "rfc1459") {
  return casemap(a, mapping) === casemap(b, mapping);
}
export function channelEqual(a, b, mapping = "rfc1459") {
  return casemap(a, mapping) === casemap(b, mapping);
}
export function isChannelName(value) {
  if (typeof value !== "string" || value.length < 2 || value.length > 50) {
    return false;
  }
  if (!CHANNEL_PREFIXES.includes(value[0])) {
    return false;
  }
  if (value[0] === "!" && !/^![A-Z0-9]{5}/.test(value)) {
    return false;
  }
  for (const ch of value.slice(1)) {
    const code = ch.codePointAt(0);
    if (code <= 0x20 || code === 0x07 || ch === "," || ch === ":") {
      return false;
    }
  }
  return true;
}
export function isValidNick(value, maxLength = 30) {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    return false;
  }
  const first = value[0];
  const firstOk = /[A-Za-z]/.test(first) || "[]\\`_^{|}".includes(first);
  if (!firstOk) {
    return false;
  }
  for (const ch of value.slice(1)) {
    if (!/[A-Za-z0-9]/.test(ch) && !NICK_SPECIAL.includes(ch)) {
      return false;
    }
  }
  return true;
}
export function isValidUsername(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) {
    return false;
  }
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code <= 0x20 || code === 0x7f || ch === "@" || ch === "!") {
      return false;
    }
  }
  return true;
}
export function isValidHostname(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 255) {
    return false;
  }
  if (value.startsWith(".") || value.endsWith(".") || value.includes("..")) {
    return false;
  }
  return value.split(".").every((label) => {
    if (label.length === 0 || label.length > 63) {
      return false;
    }
    if (label.startsWith("-") || label.endsWith("-")) {
      return false;
    }
    return /^[A-Za-z0-9-]+$/.test(label);
  });
}
export function isValidServerName(value) {
  return isValidHostname(value) && value.includes(".");
}
export function sanitizeNick(value, fallback = "guest") {
  let cleaned = String(value ?? "").replace(/[^A-Za-z0-9[\]\\`_^{|}-]/g, "");
  cleaned = cleaned.replace(/^[^A-Za-z[\]\\`_^{|}]+/, "");
  if (cleaned.length === 0) {
    cleaned = fallback;
  }
  return cleaned.slice(0, 30);
}
export function sanitizeChannel(value) {
  let name = String(value ?? "").trim().replace(/[\s,\x07:]/g, "-");
  if (name.length > 0 && !CHANNEL_PREFIXES.includes(name[0])) {
    name = `#${name}`;
  }
  return name.slice(0, 50);
}
export function parsePrefix(raw) {
  if (!raw) {
    return null;
  }
  const bang = raw.indexOf("!");
  const at = raw.indexOf("@");
  if (bang === -1 && at === -1) {
    const looksServer = raw.includes(".");
    return {
      raw,
      nick: looksServer ? null : raw,
      user: null,
      host: null,
      server: looksServer ? raw : null,
    };
  }
  if (bang !== -1 && at !== -1 && at > bang) {
    return {
      raw,
      nick: raw.slice(0, bang),
      user: raw.slice(bang + 1, at),
      host: raw.slice(at + 1),
      server: null,
    };
  }
  if (bang !== -1) {
    return {
      raw,
      nick: raw.slice(0, bang),
      user: raw.slice(bang + 1),
      host: null,
      server: null,
    };
  }
  return {
    raw,
    nick: raw.slice(0, at),
    user: null,
    host: raw.slice(at + 1),
    server: null,
  };
}
export function formatPrefix(prefix) {
  if (!prefix) {
    return "";
  }
  if (typeof prefix === "string") {
    return prefix;
  }
  if (prefix.server && !prefix.nick) {
    return prefix.server;
  }
  let out = prefix.nick ?? "";
  if (prefix.user) {
    out += `!${prefix.user}`;
  }
  if (prefix.host) {
    out += `@${prefix.host}`;
  }
  return out;
}
export function userHostmask(user) {
  if (!user) {
    return "";
  }
  const nick = user.nick ?? "*";
  const username = user.user ?? user.username ?? "*";
  const host = user.host ?? user.hostname ?? "*";
  return `${nick}!${username}@${host}`;
}
const TAG_ESCAPES = new Map([
  [";", "\\:"],
  [" ", "\\s"],
  ["\\", "\\\\"],
  ["\r", "\\r"],
  ["\n", "\\n"],
]);
const TAG_UNESCAPES = new Map([
  [":", ";"],
  ["s", " "],
  ["\\", "\\"],
  ["r", "\r"],
  ["n", "\n"],
]);
export function escapeTagValue(value) {
  let out = "";
  for (const ch of String(value ?? "")) {
    out += TAG_ESCAPES.get(ch) ?? ch;
  }
  return out;
}
export function unescapeTagValue(value) {
  const input = String(value ?? "");
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    if (input[i] === "\\" && i + 1 < input.length) {
      const next = input[i + 1];
      out += TAG_UNESCAPES.get(next) ?? next;
      i += 1;
    } else if (input[i] !== "\\") {
      out += input[i];
    }
  }
  return out;
}
export function parseTags(raw) {
  const tags = {};
  if (!raw) {
    return tags;
  }
  for (const part of raw.split(";")) {
    if (part.length === 0) {
      continue;
    }
    const eq = part.indexOf("=");
    if (eq === -1) {
      tags[part] = null;
    } else {
      tags[part.slice(0, eq)] = unescapeTagValue(part.slice(eq + 1));
    }
  }
  return tags;
}
export function formatTags(tags) {
  if (!tags || typeof tags !== "object") {
    return "";
  }
  const parts = [];
  for (const [key, value] of Object.entries(tags)) {
    if (value === null || value === undefined) {
      parts.push(key);
    } else {
      parts.push(`${key}=${escapeTagValue(value)}`);
    }
  }
  return parts.length > 0 ? `@${parts.join(";")} ` : "";
}
export function stripLineEnding(line) {
  return String(line ?? "").replace(/\r?\n$/, "").replace(/\r$/, "");
}
export function parseMessage(input, options = {}) {
  const raw = stripLineEnding(input);
  const maxLength = options.maxLength ?? MAX_LINE_LENGTH;
  if (raw.length === 0) {
    throw new IrcParseError("empty IRC line", raw);
  }
  if (raw.length > maxLength && !options.allowLong) {
    throw new IrcParseError(`IRC line exceeds ${maxLength} bytes`, raw);
  }
  if (raw.includes("\0")) {
    throw new IrcParseError("IRC line contains NUL", raw);
  }
  let rest = raw;
  let tags = {};
  if (rest.startsWith("@")) {
    const space = rest.indexOf(" ");
    if (space === -1) {
      throw new IrcParseError("message tags without command", raw);
    }
    tags = parseTags(rest.slice(1, space));
    rest = rest.slice(space + 1).replace(/^ +/, "");
  }
  let prefix = null;
  if (rest.startsWith(":")) {
    const space = rest.indexOf(" ");
    if (space === -1) {
      throw new IrcParseError("prefix without command", raw);
    }
    prefix = parsePrefix(rest.slice(1, space));
    rest = rest.slice(space + 1).replace(/^ +/, "");
  }
  if (rest.length === 0) {
    throw new IrcParseError("missing IRC command", raw);
  }
  const params = [];
  let trailing = null;
  while (rest.length > 0) {
    if (rest.startsWith(":")) {
      trailing = rest.slice(1);
      params.push(trailing);
      rest = "";
      break;
    }
    const space = rest.indexOf(" ");
    if (space === -1) {
      params.push(rest);
      rest = "";
      break;
    }
    if (space > 0) {
      params.push(rest.slice(0, space));
    }
    rest = rest.slice(space + 1).replace(/^ +/, "");
    if (params.length > MAX_PARAMS + 1) {
      throw new IrcParseError("too many IRC parameters", raw);
    }
  }
  const command = (params.shift() ?? "").toUpperCase();
  if (!/^[A-Z]+$/.test(command) && !/^[0-9]{3}$/.test(command)) {
    throw new IrcParseError(`invalid IRC command: ${command}`, raw);
  }
  if (params.length > MAX_PARAMS) {
    const head = params.slice(0, MAX_PARAMS - 1);
    const tail = params.slice(MAX_PARAMS - 1).join(" ");
    params.length = 0;
    params.push(...head, tail);
    trailing = tail;
  }
  return {
    raw,
    tags,
    prefix,
    command,
    params,
    trailing,
    isNumeric: /^[0-9]{3}$/.test(command),
  };
}
export function tryParseMessage(input, options = {}) {
  try {
    return { ok: true, message: parseMessage(input, options), error: null };
  } catch (error) {
    return { ok: false, message: null, error };
  }
}
export function needsTrailing(param) {
  const value = String(param ?? "");
  return value.length === 0 || value.includes(" ") || value.startsWith(":");
}
export function formatMessage(message) {
  if (typeof message === "string") {
    return stripLineEnding(message);
  }
  const command = String(message.command ?? "").toUpperCase();
  if (!command) {
    throw new IrcParseError("cannot format message without command");
  }
  const params = [...(message.params ?? [])].map((param) => String(param ?? ""));
  let out = formatTags(message.tags);
  const prefix = formatPrefix(message.prefix);
  if (prefix) {
    out += `:${prefix} `;
  }
  out += command;
  const textCommands = {
    PRIVMSG: 2,
    NOTICE: 2,
    TOPIC: 2,
    PART: 2,
    QUIT: 1,
    KICK: 3,
    AWAY: 1,
    WALLOPS: 1,
    USER: 4,
    ERROR: 1,
    KILL: 2,
  };
  const forceTrailing =
    message.trailing === true ||
    (command === "NICK" && Boolean(prefix)) ||
    (textCommands[command] !== undefined && params.length >= textCommands[command]);
  params.forEach((param, index) => {
    const isLast = index === params.length - 1;
    if (isLast && (forceTrailing || needsTrailing(param))) {
      out += ` :${param}`;
    } else {
      out += ` ${param}`;
    }
  });
  return out;
}
export function buildMessage(command, params = [], prefix = null, tags = null) {
  return formatMessage({ command, params, prefix, tags });
}
export function truncateLine(line, maxLength = MAX_LINE_LENGTH) {
  const clean = stripLineEnding(line);
  const limit = Math.max(0, maxLength - 2);
  if (clean.length <= limit) {
    return clean;
  }
  return clean.slice(0, limit);
}
export function withCrlf(line) {
  return `${truncateLine(line)}\r\n`;
}
export function splitTargets(value) {
  if (!value) {
    return [];
  }
  return String(value)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}
export function parseTarget(target) {
  const value = String(target ?? "");
  if (isChannelName(value)) {
    return { kind: "channel", name: value, nick: null, server: null };
  }
  const at = value.indexOf("@");
  if (at > 0) {
    return {
      kind: "user-at-server",
      name: value,
      nick: value.slice(0, at),
      server: value.slice(at + 1),
    };
  }
  if (value.startsWith("$") || value.startsWith("#") === false && value.includes("*")) {
    return { kind: "mask", name: value, nick: null, server: null };
  }
  return { kind: "nick", name: value, nick: value, server: null };
}
export function wildcardToRegExp(pattern) {
  let source = "^";
  for (const ch of String(pattern ?? "")) {
    if (ch === "*") {
      source += ".*";
    } else if (ch === "?") {
      source += ".";
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source, "i");
}
export function matchMask(mask, hostmask, mapping = "rfc1459") {
  const normalizedMask = normalizeMask(mask);
  const left = casemap(normalizedMask, mapping);
  const right = casemap(hostmask, mapping);
  return wildcardToRegExp(left).test(right);
}
export function normalizeMask(mask) {
  const value = String(mask ?? "").trim();
  if (value.length === 0) {
    return "*!*@*";
  }
  if (!value.includes("!") && !value.includes("@")) {
    return `${value}!*@*`;
  }
  if (!value.includes("!") && value.includes("@")) {
    return `*!${value}`;
  }
  if (value.includes("!") && !value.includes("@")) {
    return `${value}@*`;
  }
  return value;
}
export function isValidMask(mask) {
  const value = String(mask ?? "");
  if (value.length === 0 || value.length > 200 || /\s/.test(value)) {
    return false;
  }
  const normalized = normalizeMask(value);
  const parts = normalized.split("!");
  if (parts.length !== 2) {
    return false;
  }
  const hostParts = parts[1].split("@");
  return hostParts.length === 2 && hostParts.every((part) => part.length > 0);
}
export function parseModeChange(value) {
  const input = String(value ?? "");
  const changes = [];
  let sign = "+";
  for (const ch of input) {
    if (ch === "+" || ch === "-") {
      sign = ch;
    } else if (/[A-Za-z]/.test(ch)) {
      changes.push({ sign, mode: ch });
    }
  }
  return changes;
}
export function formatModeChanges(changes) {
  let out = "";
  let currentSign = null;
  for (const change of changes) {
    if (change.sign !== currentSign) {
      out += change.sign;
      currentSign = change.sign;
    }
    out += change.mode;
  }
  return out;
}
export function parseIsupport(params) {
  const support = {};
  for (const param of params) {
    if (param.includes(" ") || param.startsWith("are supported")) {
      continue;
    }
    const eq = param.indexOf("=");
    if (eq === -1) {
      support[param] = true;
    } else {
      support[param.slice(0, eq)] = param.slice(eq + 1);
    }
  }
  return support;
}
export function parsePrefixModes(value) {
  const match = /^\(([^)]*)\)(.*)$/.exec(String(value ?? ""));
  if (!match) {
    return [];
  }
  const modes = [...match[1]];
  const symbols = [...match[2]];
  return modes.map((mode, index) => ({ mode, symbol: symbols[index] ?? "" }));
}
export function stripFormatting(text) {
  return String(text ?? "")
    .replace(/\x03(?:\d{1,2}(?:,\d{1,2})?)?/g, "")
    .replace(/[\x02\x0f\x16\x1d\x1e\x1f]/g, "");
}
export function hasFormatting(text) {
  return /[\x02\x03\x0f\x16\x1d\x1e\x1f]/.test(String(text ?? ""));
}
export const IRC_COMMANDS = [
  "ADMIN",
  "AWAY",
  "CAP",
  "CHATHISTORY",
  "CONNECT",
  "DIE",
  "ERROR",
  "INFO",
  "INVITE",
  "ISON",
  "JOIN",
  "KICK",
  "KILL",
  "LINKS",
  "LIST",
  "LUSERS",
  "MODE",
  "MOTD",
  "NAMES",
  "NICK",
  "NOTICE",
  "OPER",
  "PART",
  "PASS",
  "PING",
  "PONG",
  "PRIVMSG",
  "QUIT",
  "REHASH",
  "RESTART",
  "SERVER",
  "SERVICE",
  "SERVLIST",
  "SQUERY",
  "SQUIT",
  "STATS",
  "SUMMON",
  "TIME",
  "TOPIC",
  "TRACE",
  "USER",
  "USERHOST",
  "USERS",
  "VERSION",
  "WALLOPS",
  "WHO",
  "WHOIS",
  "WHOWAS",
];
export function isKnownCommand(command) {
  return IRC_COMMANDS.includes(String(command ?? "").toUpperCase());
}
export function compareCasemapped(a, b, mapping = "rfc1459") {
  const left = casemap(a, mapping);
  const right = casemap(b, mapping);
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}
export function uniqueCasemapped(values, mapping = "rfc1459") {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    const key = casemap(value, mapping);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(value);
    }
  }
  return out;
}
