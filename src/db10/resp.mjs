export class SimpleString {
  constructor(value) { this.value = String(value); }
  toString() { return this.value; }
}
export class RedisError extends Error {
  constructor(message, code = null) {
    super(String(message));
    this.name = "RedisError";
    this.code = code || String(message).split(" ")[0] || "ERR";
  }
}
export class RespDouble {
  constructor(value) { this.value = Number(value); }
  toString() { return formatDouble(this.value); }
}
export class RespBool {
  constructor(value) { this.value = Boolean(value); }
}
export class RespMap {
  constructor(entries = []) { this.map = new Map(entries); }
  get(k) { return this.map.get(k); }
  set(k, v) { this.map.set(k, v); return this; }
  get size() { return this.map.size; }
  entries() { return this.map.entries(); }
}
export class RespSet {
  constructor(values = []) { this.set = new Set(values); }
  get size() { return this.set.size; }
  values() { return this.set.values(); }
}
export class RespPush {
  constructor(values = []) { this.values = values; }
}
export class VerbatimString {
  constructor(format, value) { this.format = format; this.value = String(value); }
}
export class BigNumber {
  constructor(value) { this.value = BigInt(value); }
  toString() { return this.value.toString(); }
}
export function simple(v) { return new SimpleString(v); }
export function err(msg, code) { return new RedisError(msg, code); }
export const OK = new SimpleString("OK");
export const QUEUED = new SimpleString("QUEUED");
export const PONG = new SimpleString("PONG");
export function wrongType() {
  return new RedisError("WRONGTYPE Operation against a key holding the wrong kind of value");
}
export function syntaxError() { return new RedisError("ERR syntax error"); }
export function arityError(cmd) {
  return new RedisError(`ERR wrong number of arguments for '${String(cmd).toLowerCase()}' command`);
}
export function notInteger() { return new RedisError("ERR value is not an integer or out of range"); }
export function notFloat() { return new RedisError("ERR value is not a valid float"); }
export function formatDouble(n) {
  if (Number.isNaN(n)) return "nan";
  if (n === Infinity) return "inf";
  if (n === -Infinity) return "-inf";
  if (Object.is(n, -0)) return "-0";
  if (Number.isInteger(n) && Math.abs(n) < 1e17) return String(n);
  let s = n.toPrecision(17);
  if (s.includes("e") || s.includes("E")) {
    s = s.replace(/\.?0+(e[+-]?\d+)$/i, "$1");
    return s;
  }
  s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}
const CRLF = "\r\n";
export function encodeReply(value, proto = 2) {
  const chunks = [];
  encodeInto(value, proto, chunks);
  return Buffer.concat(chunks);
}
function pushStr(chunks, s) { chunks.push(Buffer.from(s, "utf8")); }
function encodeInto(value, proto, chunks) {
  if (value === null || value === undefined) {
    pushStr(chunks, proto >= 3 ? `_${CRLF}` : `$-1${CRLF}`);
    return;
  }
  if (value instanceof SimpleString) {
    pushStr(chunks, `+${sanitizeInline(value.value)}${CRLF}`);
    return;
  }
  if (value instanceof RedisError) {
    pushStr(chunks, `-${sanitizeInline(value.message)}${CRLF}`);
    return;
  }
  if (value instanceof Error) {
    pushStr(chunks, `-ERR ${sanitizeInline(value.message)}${CRLF}`);
    return;
  }
  if (value instanceof RespDouble) {
    if (proto >= 3) pushStr(chunks, `,${formatDouble(value.value)}${CRLF}`);
    else encodeBulk(formatDouble(value.value), chunks);
    return;
  }
  if (value instanceof RespBool) {
    if (proto >= 3) pushStr(chunks, `#${value.value ? "t" : "f"}${CRLF}`);
    else pushStr(chunks, `:${value.value ? 1 : 0}${CRLF}`);
    return;
  }
  if (typeof value === "boolean") {
    if (proto >= 3) pushStr(chunks, `#${value ? "t" : "f"}${CRLF}`);
    else pushStr(chunks, `:${value ? 1 : 0}${CRLF}`);
    return;
  }
  if (value instanceof BigNumber) {
    pushStr(chunks, `(${value.value.toString()}${CRLF}`);
    return;
  }
  if (typeof value === "bigint") {
    pushStr(chunks, `(${value.toString()}${CRLF}`);
    return;
  }
  if (value instanceof VerbatimString) {
    const body = `${value.format}:${value.value}`;
    if (proto >= 3) {
      const b = Buffer.from(body, "utf8");
      pushStr(chunks, `=${b.length}${CRLF}`);
      chunks.push(b);
      pushStr(chunks, CRLF);
    } else encodeBulk(value.value, chunks);
    return;
  }
  if (value instanceof RespPush) {
    pushStr(chunks, `>${value.values.length}${CRLF}`);
    for (const v of value.values) encodeInto(v, proto, chunks);
    return;
  }
  if (value instanceof RespMap) {
    if (proto >= 3) {
      pushStr(chunks, `%${value.size}${CRLF}`);
      for (const [k, v] of value.entries()) {
        encodeInto(k, proto, chunks);
        encodeInto(v, proto, chunks);
      }
    } else {
      pushStr(chunks, `*${value.size * 2}${CRLF}`);
      for (const [k, v] of value.entries()) {
        encodeInto(k, proto, chunks);
        encodeInto(v, proto, chunks);
      }
    }
    return;
  }
  if (value instanceof Map) {
    encodeInto(new RespMap([...value.entries()]), proto, chunks);
    return;
  }
  if (value instanceof RespSet) {
    const vals = [...value.values()];
    if (proto >= 3) pushStr(chunks, `~${vals.length}${CRLF}`);
    else pushStr(chunks, `*${vals.length}${CRLF}`);
    for (const v of vals) encodeInto(v, proto, chunks);
    return;
  }
  if (value instanceof Set) {
    encodeInto(new RespSet([...value.values()]), proto, chunks);
    return;
  }
  if (Array.isArray(value)) {
    pushStr(chunks, `*${value.length}${CRLF}`);
    for (const v of value) encodeInto(v, proto, chunks);
    return;
  }
  if (Buffer.isBuffer(value)) {
    pushStr(chunks, `$${value.length}${CRLF}`);
    chunks.push(value);
    pushStr(chunks, CRLF);
    return;
  }
  if (typeof value === "number") {
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      pushStr(chunks, `:${value}${CRLF}`);
    } else if (proto >= 3) {
      pushStr(chunks, `,${formatDouble(value)}${CRLF}`);
    } else {
      encodeBulk(formatDouble(value), chunks);
    }
    return;
  }
  if (typeof value === "string") {
    encodeBulk(value, chunks);
    return;
  }
  encodeBulk(String(value), chunks);
}
function encodeBulk(str, chunks) {
  const b = Buffer.from(str, "utf8");
  pushStr(chunks, `$${b.length}${CRLF}`);
  chunks.push(b);
  pushStr(chunks, CRLF);
}
function sanitizeInline(s) {
  return String(s).replace(/[\r\n]+/g, " ");
}
export function encodeCommand(args) {
  const chunks = [Buffer.from(`*${args.length}${CRLF}`, "utf8")];
  for (const a of args) {
    if (a === null || a === undefined) {
      chunks.push(Buffer.from(`$-1${CRLF}`, "utf8"));
    } else if (Buffer.isBuffer(a)) {
      chunks.push(Buffer.from(`$${a.length}${CRLF}`, "utf8"), a, Buffer.from(CRLF));
    } else {
      encodeBulk(String(a), chunks);
    }
  }
  return Buffer.concat(chunks);
}
export function encodeInline(args) {
  return args.map(quoteInlineArg).join(" ") + CRLF;
}
function quoteInlineArg(a) {
  const s = String(a);
  if (s.length === 0) return '""';
  if (!/[\s"'\\]/.test(s)) return s;
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t") + '"';
}
export function parseInline(line) {
  const args = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    while (i < n && (line[i] === " " || line[i] === "\t")) i++;
    if (i >= n) break;
    let arg = "";
    if (line[i] === '"' || line[i] === "'") {
      const quote = line[i++];
      let closed = false;
      while (i < n) {
        const c = line[i++];
        if (c === quote) { closed = true; break; }
        if (c === "\\" && i < n) {
          const e = line[i++];
          if (e === "n") arg += "\n";
          else if (e === "r") arg += "\r";
          else if (e === "t") arg += "\t";
          else if (e === "a") arg += "\x07";
          else if (e === "b") arg += "\b";
          else if (e === "x" && i + 1 < n) {
            arg += String.fromCharCode(parseInt(line.substr(i, 2), 16) || 0);
            i += 2;
          } else arg += e;
        } else arg += c;
      }
      if (!closed) throw new RedisError("ERR Protocol error: unbalanced quotes in request");
    } else {
      while (i < n && line[i] !== " " && line[i] !== "\t") arg += line[i++];
    }
    args.push(arg);
  }
  return args;
}
const INCOMPLETE = Symbol("incomplete");
export class RespParser {
  constructor(options = {}) {
    this.buffer = Buffer.alloc(0);
    this.maxBulk = options.maxBulk ?? 512 * 1024 * 1024;
    this.maxArray = options.maxArray ?? 1024 * 1024;
    this.maxDepth = options.maxDepth ?? 128;
    this.parsedCount = 0;
    this.bytesConsumed = 0;
  }
  get bufferedBytes() { return this.buffer.length; }
  reset() { this.buffer = Buffer.alloc(0); }
  push(chunk) {
    if (typeof chunk === "string") chunk = Buffer.from(chunk, "utf8");
    if (!Buffer.isBuffer(chunk)) chunk = Buffer.from(chunk);
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const out = [];
    for (;;) {
      if (this.buffer.length === 0) break;
      const first = String.fromCharCode(this.buffer[0]);
      if (!"*+$:-_,#%~>=(!".includes(first)) {
        const nl = this.buffer.indexOf(0x0a);
        if (nl === -1) {
          if (this.buffer.length > 65536) throw new RedisError("ERR Protocol error: too big inline request");
          break;
        }
        let line = this.buffer.subarray(0, nl).toString("utf8");
        if (line.endsWith("\r")) line = line.slice(0, -1);
        this.consume(nl + 1);
        if (line.trim().length === 0) continue;
        out.push(parseInline(line));
        this.parsedCount++;
        continue;
      }
      const res = this.tryParse(this.buffer, 0, 0);
      if (res === INCOMPLETE) break;
      this.consume(res.next);
      out.push(res.value);
      this.parsedCount++;
    }
    return out;
  }
  consume(n) {
    this.bytesConsumed += n;
    this.buffer = this.buffer.subarray(n);
  }
  readLine(buf, pos) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl === -1) return INCOMPLETE;
    if (nl === pos || buf[nl - 1] !== 0x0d) {
      throw new RedisError("ERR Protocol error: expected CRLF");
    }
    return { line: buf.subarray(pos, nl - 1).toString("utf8"), next: nl + 1 };
  }
  tryParse(buf, pos, depth) {
    if (depth > this.maxDepth) throw new RedisError("ERR Protocol error: nesting too deep");
    if (pos >= buf.length) return INCOMPLETE;
    const type = String.fromCharCode(buf[pos]);
    if (type === "+" || type === "-" || type === ":" || type === "," || type === "(" || type === "#" || type === "_") {
      const r = this.readLine(buf, pos + 1);
      if (r === INCOMPLETE) return INCOMPLETE;
      if (type === "+") return { value: new SimpleString(r.line), next: r.next };
      if (type === "-") return { value: new RedisError(r.line), next: r.next };
      if (type === "_") return { value: null, next: r.next };
      if (type === "#") {
        if (r.line !== "t" && r.line !== "f") throw new RedisError("ERR Protocol error: invalid boolean");
        return { value: r.line === "t", next: r.next };
      }
      if (type === ",") return { value: new RespDouble(parseRespDouble(r.line)), next: r.next };
      if (type === "(") {
        try { return { value: new BigNumber(BigInt(r.line)), next: r.next }; }
        catch { throw new RedisError("ERR Protocol error: invalid big number"); }
      }
      const num = Number(r.line);
      if (!Number.isInteger(num)) throw new RedisError("ERR Protocol error: invalid integer");
      return { value: num, next: r.next };
    }
    if (type === "$" || type === "=" || type === "!") {
      const r = this.readLine(buf, pos + 1);
      if (r === INCOMPLETE) return INCOMPLETE;
      const len = Number(r.line);
      if (!Number.isInteger(len) || len < -1) throw new RedisError("ERR Protocol error: invalid bulk length");
      if (len === -1) {
        if (type !== "$") throw new RedisError("ERR Protocol error: invalid null bulk");
        return { value: null, next: r.next };
      }
      if (len > this.maxBulk) throw new RedisError("ERR Protocol error: invalid bulk length");
      if (buf.length < r.next + len + 2) return INCOMPLETE;
      if (buf[r.next + len] !== 0x0d || buf[r.next + len + 1] !== 0x0a) {
        throw new RedisError("ERR Protocol error: invalid bulk string terminator");
      }
      const body = buf.subarray(r.next, r.next + len).toString("utf8");
      const next = r.next + len + 2;
      if (type === "=") {
        const colon = body.indexOf(":");
        if (colon !== 3) throw new RedisError("ERR Protocol error: invalid verbatim string");
        return { value: new VerbatimString(body.slice(0, 3), body.slice(4)), next };
      }
      if (type === "!") return { value: new RedisError(body), next };
      return { value: body, next };
    }
    if (type === "*" || type === "%" || type === "~" || type === ">") {
      const r = this.readLine(buf, pos + 1);
      if (r === INCOMPLETE) return INCOMPLETE;
      const len = Number(r.line);
      if (!Number.isInteger(len) || len < -1) throw new RedisError("ERR Protocol error: invalid multibulk length");
      if (len === -1) {
        if (type !== "*") throw new RedisError("ERR Protocol error: invalid null array");
        return { value: null, next: r.next };
      }
      if (len > this.maxArray) throw new RedisError("ERR Protocol error: invalid multibulk length");
      const count = type === "%" ? len * 2 : len;
      const items = [];
      let cur = r.next;
      for (let i = 0; i < count; i++) {
        const item = this.tryParse(buf, cur, depth + 1);
        if (item === INCOMPLETE) return INCOMPLETE;
        items.push(item.value);
        cur = item.next;
      }
      if (type === "%") {
        const entries = [];
        for (let i = 0; i < items.length; i += 2) entries.push([items[i], items[i + 1]]);
        return { value: new RespMap(entries), next: cur };
      }
      if (type === "~") return { value: new RespSet(items), next: cur };
      if (type === ">") return { value: new RespPush(items), next: cur };
      return { value: items, next: cur };
    }
    throw new RedisError(`ERR Protocol error: unknown type byte '${type}'`);
  }
}
export function parseRespDouble(s) {
  if (s === "inf") return Infinity;
  if (s === "-inf") return -Infinity;
  if (s === "nan") return NaN;
  const n = Number(s);
  if (Number.isNaN(n)) throw new RedisError("ERR Protocol error: invalid double");
  return n;
}
export function parseAll(buffer) {
  const p = new RespParser();
  const out = p.push(buffer);
  if (p.bufferedBytes > 0) throw new RedisError("ERR Protocol error: trailing incomplete data");
  return out;
}
export function replyToPlain(value) {
  if (value instanceof SimpleString) return value.value;
  if (value instanceof RespDouble) return value.value;
  if (value instanceof RespBool) return value.value;
  if (value instanceof BigNumber) return value.value;
  if (value instanceof VerbatimString) return value.value;
  if (value instanceof RespMap) {
    const obj = {};
    for (const [k, v] of value.entries()) obj[String(replyToPlain(k))] = replyToPlain(v);
    return obj;
  }
  if (value instanceof RespSet) return [...value.values()].map(replyToPlain);
  if (value instanceof RespPush) return value.values.map(replyToPlain);
  if (Array.isArray(value)) return value.map(replyToPlain);
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return value;
}
export function isErrorReply(v) { return v instanceof RedisError || v instanceof Error; }
