export const CTCP_DELIMITER = "\x01";
export const KNOWN_CTCP = [
  "ACTION",
  "VERSION",
  "TIME",
  "PING",
  "SOURCE",
  "USERINFO",
  "CLIENTINFO",
  "ERRMSG",
  "FINGER",
  "AVATAR",
  "DCC",
  "SED",
  "PAGE",
  "LAG",
];
export function isCtcp(text) {
  const value = String(text ?? "");
  return value.length >= 2 && value.startsWith(CTCP_DELIMITER) && value.endsWith(CTCP_DELIMITER);
}
export function encodeCtcp(command, args = "") {
  const verb = String(command ?? "").toUpperCase().trim();
  const rest = String(args ?? "");
  const body = rest.length > 0 ? `${verb} ${rest}` : verb;
  return `${CTCP_DELIMITER}${body}${CTCP_DELIMITER}`;
}
export function decodeCtcp(text) {
  if (!isCtcp(text)) {
    return null;
  }
  const body = String(text).slice(1, -1);
  const space = body.indexOf(" ");
  if (space === -1) {
    return { command: body.toUpperCase(), args: "", raw: body };
  }
  return {
    command: body.slice(0, space).toUpperCase(),
    args: body.slice(space + 1),
    raw: body,
  };
}
export function extractCtcp(text) {
  const value = String(text ?? "");
  const found = [];
  let plain = "";
  let index = 0;
  while (index < value.length) {
    if (value[index] === CTCP_DELIMITER) {
      const end = value.indexOf(CTCP_DELIMITER, index + 1);
      if (end === -1) {
        plain += value.slice(index);
        break;
      }
      const decoded = decodeCtcp(value.slice(index, end + 1));
      if (decoded) {
        found.push(decoded);
      }
      index = end + 1;
    } else {
      plain += value[index];
      index += 1;
    }
  }
  return { plain, ctcp: found };
}
export function encodeAction(text) {
  return encodeCtcp("ACTION", text);
}
export function decodeAction(text) {
  const decoded = decodeCtcp(text);
  if (!decoded || decoded.command !== "ACTION") {
    return null;
  }
  return decoded.args;
}
export function isAction(text) {
  return decodeAction(text) !== null;
}
export function ctcpReply(command, args = "") {
  return encodeCtcp(command, args);
}
export function defaultCtcpReply(decoded, info = {}) {
  if (!decoded) {
    return null;
  }
  const now = info.now ?? (() => new Date());
  switch (decoded.command) {
    case "VERSION":
      return encodeCtcp("VERSION", info.version ?? "TempleOS-paw IRC 1.0");
    case "TIME":
      return encodeCtcp("TIME", now().toUTCString());
    case "PING":
      return encodeCtcp("PING", decoded.args);
    case "SOURCE":
      return encodeCtcp("SOURCE", info.source ?? "templeos-paw");
    case "USERINFO":
      return encodeCtcp("USERINFO", info.userinfo ?? "");
    case "CLIENTINFO":
      return encodeCtcp("CLIENTINFO", KNOWN_CTCP.join(" "));
    case "FINGER":
      return encodeCtcp("FINGER", info.finger ?? info.realname ?? "");
    case "ERRMSG":
      return encodeCtcp("ERRMSG", `${decoded.args} :no error`);
    case "ACTION":
      return null;
    case "DCC":
      return null;
    default:
      return encodeCtcp("ERRMSG", `${decoded.command} :unknown CTCP`);
  }
}
export function parseDcc(args) {
  const parts = String(args ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return null;
  }
  const kind = parts[0].toUpperCase();
  if (kind === "CHAT") {
    return {
      kind,
      protocol: parts[1] ?? "chat",
      address: parts[2] ?? null,
      port: parts[3] ? Number(parts[3]) : null,
      token: parts[4] ?? null,
    };
  }
  if (kind === "SEND" || kind === "RESUME" || kind === "ACCEPT") {
    return {
      kind,
      filename: parts[1] ?? null,
      address: parts[2] ?? null,
      port: parts[3] ? Number(parts[3]) : null,
      size: parts[4] ? Number(parts[4]) : null,
      token: parts[5] ?? null,
    };
  }
  return { kind, args: parts.slice(1) };
}
export function encodeDccChat(address, port, token = null) {
  const base = `CHAT chat ${address} ${port}`;
  return encodeCtcp("DCC", token === null ? base : `${base} ${token}`);
}
export function encodeDccSend(filename, address, port, size) {
  return encodeCtcp("DCC", `SEND ${filename} ${address} ${port} ${size}`);
}
export function ipToLong(ip) {
  const parts = String(ip ?? "").split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return ((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3];
}
export function longToIp(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 4294967295) {
    return null;
  }
  const a = Math.floor(number / 16777216) % 256;
  const b = Math.floor(number / 65536) % 256;
  const c = Math.floor(number / 256) % 256;
  const d = number % 256;
  return `${a}.${b}.${c}.${d}`;
}
export function lowLevelQuote(text) {
  return String(text ?? "")
    .replace(/\x10/g, "\x10\x10")
    .replace(/\0/g, "\x10" + "0")
    .replace(/\n/g, "\x10" + "n")
    .replace(/\r/g, "\x10" + "r");
}
export function lowLevelUnquote(text) {
  const input = String(text ?? "");
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    if (input[i] === "\x10" && i + 1 < input.length) {
      const next = input[i + 1];
      if (next === "0") {
        out += "\0";
      } else if (next === "n") {
        out += "\n";
      } else if (next === "r") {
        out += "\r";
      } else {
        out += next;
      }
      i += 1;
    } else {
      out += input[i];
    }
  }
  return out;
}
export function ctcpQuote(text) {
  return String(text ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\x01/g, "\\a");
}
export function ctcpUnquote(text) {
  return String(text ?? "")
    .replace(/\\a/g, "\x01")
    .replace(/\\\\/g, "\\");
}
export class CtcpHandler {
  constructor(info = {}) {
    this.info = { ...info };
    this.handlers = new Map();
    this.seen = [];
  }
  register(command, handler) {
    this.handlers.set(String(command).toUpperCase(), handler);
    return this;
  }
  unregister(command) {
    return this.handlers.delete(String(command).toUpperCase());
  }
  handle(fromNick, text, isNotice = false) {
    const decoded = decodeCtcp(text);
    if (!decoded) {
      return null;
    }
    this.seen.push({ fromNick, command: decoded.command, args: decoded.args, isNotice });
    if (isNotice) {
      return null;
    }
    const custom = this.handlers.get(decoded.command);
    if (custom) {
      const result = custom(decoded, fromNick);
      if (result === null || result === undefined) {
        return null;
      }
      return isCtcp(result) ? result : encodeCtcp(decoded.command, result);
    }
    return defaultCtcpReply(decoded, this.info);
  }
  stats() {
    const byCommand = {};
    for (const entry of this.seen) {
      byCommand[entry.command] = (byCommand[entry.command] ?? 0) + 1;
    }
    return { total: this.seen.length, byCommand };
  }
}
