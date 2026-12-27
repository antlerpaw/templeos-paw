import { FtpProtocolError } from "./errors.mjs";
import { parseMdtm, parseModeString } from "./text.mjs";
import { unquotePathFromReply } from "./paths.mjs";
export function parseCommandLine(line) {
  const raw = String(line).replace(/\r?\n$/, "");
  if (raw.length === 0) {
    throw new FtpProtocolError("Empty command line", { line: raw });
  }
  if (raw.length > 4096) {
    throw new FtpProtocolError("Command line too long", { line: raw.slice(0, 80) });
  }
  const match = raw.match(/^([A-Za-z]{3,4})(?:[ \t]+(.*))?$/s);
  if (!match) {
    const fallback = raw.match(/^(\S+)(?:[ \t]+(.*))?$/s);
    return {
      verb: fallback ? fallback[1].toUpperCase() : raw.toUpperCase(),
      arg: fallback && fallback[2] !== undefined ? fallback[2] : "",
      raw,
      valid: false,
    };
  }
  return {
    verb: match[1].toUpperCase(),
    arg: match[2] !== undefined ? match[2] : "",
    raw,
    valid: true,
  };
}
export function serializeCommand(verb, arg = "") {
  const name = String(verb).toUpperCase();
  if (arg === "" || arg === undefined || arg === null) {
    return `${name}\r\n`;
  }
  return `${name} ${arg}\r\n`;
}
export class Reply {
  constructor(code, text = "", lines = null) {
    this.code = Number(code);
    this.text = text;
    this.lines = lines ?? [text];
    this.multiline = this.lines.length > 1;
  }
  get isPreliminary() {
    return this.code >= 100 && this.code < 200;
  }
  get isSuccess() {
    return this.code >= 200 && this.code < 300;
  }
  get isIntermediate() {
    return this.code >= 300 && this.code < 400;
  }
  get isTransientError() {
    return this.code >= 400 && this.code < 500;
  }
  get isPermanentError() {
    return this.code >= 500 && this.code < 600;
  }
  get isError() {
    return this.isTransientError || this.isPermanentError;
  }
  toString() {
    return `${this.code} ${this.text}`;
  }
  toJSON() {
    return { code: this.code, text: this.text, lines: this.lines };
  }
}
export class ReplyParser {
  constructor() {
    this.pendingCode = null;
    this.pendingLines = [];
  }
  pushLine(line) {
    const raw = String(line).replace(/\r$/, "");
    if (this.pendingCode !== null) {
      const endMatch = raw.match(/^(\d{3}) (.*)$/);
      if (endMatch && Number(endMatch[1]) === this.pendingCode) {
        const lines = [...this.pendingLines, endMatch[2]];
        const reply = new Reply(this.pendingCode, lines.join("\n"), lines);
        this.pendingCode = null;
        this.pendingLines = [];
        return reply;
      }
      const contMatch = raw.match(/^\d{3}-(.*)$/);
      if (contMatch) {
        this.pendingLines.push(contMatch[1]);
        return null;
      }
      this.pendingLines.push(raw.replace(/^ /, ""));
      return null;
    }
    const single = raw.match(/^(\d{3}) (.*)$/);
    if (single) {
      return new Reply(Number(single[1]), single[2], [single[2]]);
    }
    const bare = raw.match(/^(\d{3})$/);
    if (bare) {
      return new Reply(Number(bare[1]), "", [""]);
    }
    const multi = raw.match(/^(\d{3})-(.*)$/);
    if (multi) {
      this.pendingCode = Number(multi[1]);
      this.pendingLines = [multi[2]];
      return null;
    }
    throw new FtpProtocolError(`Malformed FTP reply line: ${raw}`, { line: raw });
  }
  get inMultiline() {
    return this.pendingCode !== null;
  }
  reset() {
    this.pendingCode = null;
    this.pendingLines = [];
  }
}
export function parseReply(text) {
  const parser = new ReplyParser();
  const lines = String(text).split(/\r?\n/).filter((line, index, all) => line !== "" || index < all.length - 1);
  let reply = null;
  for (const line of lines) {
    if (line === "") {
      continue;
    }
    const parsed = parser.pushLine(line);
    if (parsed) {
      reply = parsed;
    }
  }
  if (!reply) {
    throw new FtpProtocolError("Incomplete FTP reply", { line: text });
  }
  return reply;
}
export function serializeReply(code, text = "") {
  const clean = String(text).replace(/\r/g, "");
  const lines = clean.split("\n");
  if (lines.length === 1) {
    return `${code} ${lines[0]}\r\n`;
  }
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (i === lines.length - 1) {
      out.push(`${code} ${lines[i]}`);
    } else if (i === 0) {
      out.push(`${code}-${lines[i]}`);
    } else {
      out.push(` ${lines[i]}`);
    }
  }
  return `${out.join("\r\n")}\r\n`;
}
export function serializeMultilineReply(code, lines) {
  return serializeReply(code, lines.join("\n"));
}
export function parsePasvReply(text) {
  const match = String(text).match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
  if (!match) {
    throw new FtpProtocolError(`Cannot parse PASV reply: ${text}`, { line: text });
  }
  const numbers = match.slice(1).map(Number);
  for (const value of numbers) {
    if (value < 0 || value > 255) {
      throw new FtpProtocolError("PASV value out of range", { line: text });
    }
  }
  const host = numbers.slice(0, 4).join(".");
  const port = numbers[4] * 256 + numbers[5];
  return { host, port };
}
export function formatPasvReply(host, port) {
  const parts = String(host).split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    throw new FtpProtocolError(`Invalid IPv4 host for PASV: ${host}`);
  }
  const high = Math.floor(port / 256);
  const low = port % 256;
  return `Entering Passive Mode (${parts.join(",")},${high},${low})`;
}
export function parseEpsvReply(text) {
  const match = String(text).match(/\((.)\1\1(\d+)\1\)/);
  if (!match) {
    const loose = String(text).match(/\(\|\|\|(\d+)\|\)/);
    if (!loose) {
      throw new FtpProtocolError(`Cannot parse EPSV reply: ${text}`, { line: text });
    }
    return { host: null, port: Number(loose[1]) };
  }
  return { host: null, port: Number(match[2]) };
}
export function formatEpsvReply(port) {
  return `Entering Extended Passive Mode (|||${port}|)`;
}
export function parsePortArgument(arg) {
  const parts = String(arg).trim().split(",").map((part) => Number(part.trim()));
  if (parts.length !== 6 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    throw new FtpProtocolError(`Invalid PORT argument: ${arg}`, { line: arg });
  }
  return {
    host: parts.slice(0, 4).join("."),
    port: parts[4] * 256 + parts[5],
  };
}
export function formatPortArgument(host, port) {
  const parts = String(host).split(".");
  return `${parts.join(",")},${Math.floor(port / 256)},${port % 256}`;
}
export function parseEprtArgument(arg) {
  const text = String(arg).trim();
  if (text.length < 5) {
    throw new FtpProtocolError(`Invalid EPRT argument: ${arg}`, { line: arg });
  }
  const delimiter = text[0];
  const fields = text.split(delimiter);
  if (fields.length < 5) {
    throw new FtpProtocolError(`Invalid EPRT argument: ${arg}`, { line: arg });
  }
  const protocol = Number(fields[1]);
  const host = fields[2];
  const port = Number(fields[3]);
  if (![1, 2].includes(protocol) || !host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new FtpProtocolError(`Invalid EPRT argument: ${arg}`, { line: arg });
  }
  return { protocol, host, port };
}
export function formatEprtArgument(host, port, protocol = 1) {
  return `|${protocol}|${host}|${port}|`;
}
export function parseTypeArgument(arg) {
  const parts = String(arg).trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    throw new FtpProtocolError("Missing TYPE argument");
  }
  const type = parts[0];
  if (type === "I") {
    return { type: "I", format: null, byteSize: 8 };
  }
  if (type === "A") {
    const format = parts[1] ?? "N";
    if (!["N", "T", "C"].includes(format)) {
      throw new FtpProtocolError(`Unsupported TYPE A format: ${format}`);
    }
    return { type: "A", format, byteSize: 8 };
  }
  if (type === "E") {
    return { type: "E", format: parts[1] ?? "N", byteSize: 8 };
  }
  if (type === "L") {
    const byteSize = Number(parts[1] ?? 8);
    if (!Number.isInteger(byteSize) || byteSize < 1) {
      throw new FtpProtocolError(`Invalid TYPE L byte size: ${arg}`);
    }
    return { type: "L", format: null, byteSize };
  }
  throw new FtpProtocolError(`Unknown TYPE: ${type}`);
}
export function parseFeatReply(reply) {
  const lines = reply.lines ?? String(reply.text ?? reply).split("\n");
  const features = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^features:?$/i.test(trimmed) || /^end$/i.test(trimmed)) {
      continue;
    }
    const space = trimmed.indexOf(" ");
    if (space === -1) {
      features.push({ name: trimmed.toUpperCase(), value: "" });
    } else {
      features.push({
        name: trimmed.slice(0, space).toUpperCase(),
        value: trimmed.slice(space + 1).trim(),
      });
    }
  }
  return features;
}
export function hasFeature(features, name) {
  const wanted = String(name).toUpperCase();
  return features.some((feature) => feature.name === wanted);
}
export function parseMlsdLine(line) {
  const raw = String(line).replace(/\r$/, "");
  const spaceIndex = raw.indexOf(" ");
  if (spaceIndex === -1) {
    throw new FtpProtocolError(`Malformed MLSD line: ${raw}`, { line: raw });
  }
  const factsPart = raw.slice(0, spaceIndex);
  const name = raw.slice(spaceIndex + 1);
  const facts = {};
  for (const fact of factsPart.split(";")) {
    if (!fact) {
      continue;
    }
    const equals = fact.indexOf("=");
    if (equals === -1) {
      facts[fact.toLowerCase()] = "";
    } else {
      facts[fact.slice(0, equals).toLowerCase()] = fact.slice(equals + 1);
    }
  }
  const type = (facts.type ?? "file").toLowerCase();
  return {
    name,
    facts,
    type,
    isDirectory: type === "dir" || type === "cdir" || type === "pdir",
    isFile: type === "file",
    size: facts.size !== undefined ? Number(facts.size) : null,
    modify: facts.modify ? parseMdtm(facts.modify) : null,
    perm: facts.perm ?? null,
    unique: facts.unique ?? null,
    mode: facts["unix.mode"] ? parseInt(facts["unix.mode"], 8) : null,
    owner: facts["unix.owner"] ?? null,
    group: facts["unix.group"] ?? null,
  };
}
export function parseMlsd(text) {
  return String(text)
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => parseMlsdLine(line));
}
export function formatMlsdLine(entry) {
  const facts = [];
  const type = entry.isDirectory ? (entry.name === "." ? "cdir" : entry.name === ".." ? "pdir" : "dir") : "file";
  facts.push(`type=${type}`);
  if (entry.isFile && entry.size !== undefined && entry.size !== null) {
    facts.push(`size=${entry.size}`);
  }
  if (entry.mtime) {
    const d = entry.mtime instanceof Date ? entry.mtime : new Date(entry.mtime);
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
    facts.push(`modify=${stamp}`);
  }
  facts.push(`perm=${entry.isDirectory ? "el" : "adfrw"}`);
  if (entry.unique) {
    facts.push(`unique=${entry.unique}`);
  }
  if (entry.mode !== undefined && entry.mode !== null) {
    facts.push(`unix.mode=${entry.mode.toString(8).padStart(4, "0")}`);
  }
  if (entry.owner) {
    facts.push(`unix.owner=${entry.owner}`);
  }
  if (entry.group) {
    facts.push(`unix.group=${entry.group}`);
  }
  return `${facts.join(";")}; ${entry.name}`;
}
export function parseListLine(line) {
  const raw = String(line).replace(/\r$/, "");
  const unix = raw.match(/^([d\-l])([rwx\-]{9})\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(\w{3})\s+(\d{1,2})\s+(\d{4}|\d{1,2}:\d{2})\s+(.+)$/);
  if (unix) {
    const [, kind, perms, links, owner, group, size, month, day, yearOrTime, name] = unix;
    const mode = parseModeString(kind + perms);
    return {
      name: name.split(" -> ")[0],
      type: kind === "d" ? "dir" : kind === "l" ? "link" : "file",
      isDirectory: kind === "d",
      isFile: kind === "-",
      isLink: kind === "l",
      size: Number(size),
      owner,
      group,
      links: Number(links),
      mode,
      month,
      day: Number(day),
      yearOrTime,
      raw,
    };
  }
  const dos = raw.match(/^(\d{2})-(\d{2})-(\d{2,4})\s+(\d{1,2}):(\d{2})(AM|PM)\s+(<DIR>|\d+)\s+(.+)$/i);
  if (dos) {
    const [, month, day, year, hour, minute, ampm, sizePart, name] = dos;
    return {
      name,
      type: sizePart === "<DIR>" ? "dir" : "file",
      isDirectory: sizePart === "<DIR>",
      isFile: sizePart !== "<DIR>",
      isLink: false,
      size: sizePart === "<DIR>" ? 0 : Number(sizePart),
      owner: null,
      group: null,
      links: 1,
      mode: sizePart === "<DIR>" ? 0o755 : 0o644,
      month: Number(month),
      day: Number(day),
      year: Number(year),
      hour: Number(hour),
      minute: Number(minute),
      ampm: ampm.toUpperCase(),
      raw,
    };
  }
  return {
    name: raw.trim(),
    type: "unknown",
    isDirectory: false,
    isFile: false,
    isLink: false,
    size: null,
    raw,
  };
}
export function parseList(text) {
  return String(text)
    .split(/\r?\n/)
    .filter((line) => line.length > 0 && !/^total \d+$/.test(line))
    .map((line) => parseListLine(line));
}
export function parsePwdReply(reply) {
  const text = typeof reply === "string" ? reply : reply.text;
  const quoted = unquotePathFromReply(text);
  if (quoted !== null) {
    return quoted;
  }
  const match = String(text).match(/(\/[^\s]*)/);
  return match ? match[1] : "/";
}
export function parseSizeReply(reply) {
  const text = typeof reply === "string" ? reply : reply.text;
  const match = String(text).match(/(\d+)\s*$/);
  if (!match) {
    throw new FtpProtocolError(`Cannot parse SIZE reply: ${text}`);
  }
  return Number(match[1]);
}
export function parseMdtmReply(reply) {
  const text = typeof reply === "string" ? reply : reply.text;
  const match = String(text).match(/(\d{14}(?:\.\d+)?)/);
  if (!match) {
    throw new FtpProtocolError(`Cannot parse MDTM reply: ${text}`);
  }
  return parseMdtm(match[1]);
}
export function parseRestArgument(arg) {
  const value = Number(String(arg).trim());
  if (!Number.isInteger(value) || value < 0) {
    throw new FtpProtocolError(`Invalid REST offset: ${arg}`);
  }
  return value;
}
