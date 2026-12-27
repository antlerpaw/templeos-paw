import { RespParseError } from './errors.mjs';

export const RespType = Object.freeze({
  Simple: 'simple', Error: 'error', Integer: 'integer', Bulk: 'bulk',
  Array: 'array', Null: 'null', Boolean: 'boolean', Double: 'double',
  BigNumber: 'bignumber', Verbatim: 'verbatim', Map: 'map', Set: 'set',
  Push: 'push', BlobError: 'bloberror',
});
export class RespValue {
  constructor(type, value, extra = null) {
    this.type = type;
    this.value = value;
    this.extra = extra;
  }
  static simple(value) { return new RespValue(RespType.Simple, String(value)); }
  static error(value) { return new RespValue(RespType.Error, String(value)); }
  static integer(value) { return new RespValue(RespType.Integer, Number(value)); }
  static bulk(value) { return new RespValue(RespType.Bulk, value === null ? null : String(value)); }
  static array(value) { return new RespValue(RespType.Array, value === null ? null : [...value]); }
  static null() { return new RespValue(RespType.Null, null); }
  static boolean(value) { return new RespValue(RespType.Boolean, Boolean(value)); }
  static double(value) { return new RespValue(RespType.Double, Number(value)); }
  static bigNumber(value) { return new RespValue(RespType.BigNumber, BigInt(value)); }
  static verbatim(format, value) { return new RespValue(RespType.Verbatim, String(value), String(format)); }
  static map(entries) { return new RespValue(RespType.Map, entries instanceof Map ? entries : new Map(entries)); }
  static set(members) { return new RespValue(RespType.Set, members instanceof Set ? members : new Set(members)); }
  static push(items) { return new RespValue(RespType.Push, [...items]); }
  static blobError(value) { return new RespValue(RespType.BlobError, String(value)); }
  unwrap() {
    switch (this.type) {
      case RespType.Array:
      case RespType.Push:
        return this.value === null ? null : this.value.map((item) => (item instanceof RespValue ? item.unwrap() : item));
      case RespType.Map: {
        const out = {};
        for (const [k, v] of this.value) {
          const key = k instanceof RespValue ? k.unwrap() : k;
          out[String(key)] = v instanceof RespValue ? v.unwrap() : v;
        }
        return out;
      }
      case RespType.Set:
        return [...this.value].map((item) => (item instanceof RespValue ? item.unwrap() : item));
      default:
        return this.value;
    }
  }
}
export function wrapPlain(value, protocol = 2) {
  if (value instanceof RespValue) return value;
  if (value === null || value === undefined) return protocol >= 3 ? RespValue.null() : RespValue.bulk(null);
  if (typeof value === 'boolean') return protocol >= 3 ? RespValue.boolean(value) : RespValue.integer(value ? 1 : 0);
  if (typeof value === 'bigint') return protocol >= 3 ? RespValue.bigNumber(value) : RespValue.bulk(value.toString());
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Number.isSafeInteger(value)) return RespValue.integer(value);
    return protocol >= 3 ? RespValue.double(value) : RespValue.bulk(formatDouble(value));
  }
  if (typeof value === 'string') return RespValue.bulk(value);
  if (value instanceof Set) return RespValue.set([...value].map((v) => wrapPlain(v, protocol)));
  if (value instanceof Map) {
    if (protocol >= 3) {
      return RespValue.map([...value].map(([k, v]) => [wrapPlain(k, protocol), wrapPlain(v, protocol)]));
    }
    const flat = [];
    for (const [k, v] of value) { flat.push(wrapPlain(k, protocol)); flat.push(wrapPlain(v, protocol)); }
    return RespValue.array(flat);
  }
  if (Array.isArray(value)) return RespValue.array(value.map((v) => wrapPlain(v, protocol)));
  if (value && typeof value === 'object' && typeof value.error === 'string') {
    return RespValue.error(value.error);
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (protocol >= 3) return RespValue.map(entries.map(([k, v]) => [RespValue.bulk(k), wrapPlain(v, protocol)]));
    const flat = [];
    for (const [k, v] of entries) { flat.push(RespValue.bulk(k)); flat.push(wrapPlain(v, protocol)); }
    return RespValue.array(flat);
  }
  return RespValue.bulk(String(value));
}
function formatDouble(value) {
  if (value === Infinity) return 'inf';
  if (value === -Infinity) return '-inf';
  if (Number.isNaN(value)) return 'nan';
  return String(value);
}
export function encodeResp(value, protocol = 2) {
  const wrapped = value instanceof RespValue ? value : wrapPlain(value, protocol);
  return encodeWrapped(wrapped, protocol);
}
function encodeWrapped(node, protocol) {
  switch (node.type) {
    case RespType.Simple:
      assertNoCrlf(node.value);
      return `+${node.value}\r\n`;
    case RespType.Error:
      assertNoCrlf(node.value);
      return `-${node.value}\r\n`;
    case RespType.Integer:
      return `:${Math.trunc(node.value)}\r\n`;
    case RespType.Bulk:
      if (node.value === null) return protocol >= 3 ? '_\r\n' : '$-1\r\n';
      return `$${byteLen(node.value)}\r\n${node.value}\r\n`;
    case RespType.Null:
      return protocol >= 3 ? '_\r\n' : '$-1\r\n';
    case RespType.Boolean:
      if (protocol < 3) return `:${node.value ? 1 : 0}\r\n`;
      return `#${node.value ? 't' : 'f'}\r\n`;
    case RespType.Double:
      if (protocol < 3) {
        const text = formatDouble(node.value);
        return `$${byteLen(text)}\r\n${text}\r\n`;
      }
      return `,${formatDouble(node.value)}\r\n`;
    case RespType.BigNumber:
      if (protocol < 3) {
        const text = node.value.toString();
        return `$${byteLen(text)}\r\n${text}\r\n`;
      }
      return `(${node.value.toString()}\r\n`;
    case RespType.Verbatim: {
      const payload = `${node.extra || 'txt'}:${node.value}`;
      if (protocol < 3) return `$${byteLen(node.value)}\r\n${node.value}\r\n`;
      return `=${byteLen(payload)}\r\n${payload}\r\n`;
    }
    case RespType.BlobError:
      if (protocol < 3) return `-${node.value.replace(/[\r\n]+/g, ' ')}\r\n`;
      return `!${byteLen(node.value)}\r\n${node.value}\r\n`;
    case RespType.Array:
      if (node.value === null) return protocol >= 3 ? '_\r\n' : '*-1\r\n';
      return `*${node.value.length}\r\n${node.value.map((item) => encodeResp(item, protocol)).join('')}`;
    case RespType.Push:
      if (protocol < 3) return encodeWrapped(RespValue.array(node.value), protocol);
      return `>${node.value.length}\r\n${node.value.map((item) => encodeResp(item, protocol)).join('')}`;
    case RespType.Set:
      if (protocol < 3) return encodeWrapped(RespValue.array([...node.value]), protocol);
      return `~${node.value.size}\r\n${[...node.value].map((item) => encodeResp(item, protocol)).join('')}`;
    case RespType.Map: {
      if (protocol < 3) {
        const flat = [];
        for (const [k, v] of node.value) { flat.push(k); flat.push(v); }
        return encodeWrapped(RespValue.array(flat), protocol);
      }
      let out = `%${node.value.size}\r\n`;
      for (const [k, v] of node.value) out += encodeResp(k, protocol) + encodeResp(v, protocol);
      return out;
    }
    default:
      throw new RespParseError(`cannot encode unknown RESP type ${node.type}`);
  }
}
function assertNoCrlf(text) {
  if (/[\r\n]/.test(String(text))) throw new RespParseError('simple string must not contain CR or LF');
}
function byteLen(text) {
  return new TextEncoder().encode(String(text)).length;
}
export class RespParser {
  constructor({ maxBulkLength = 512 * 1024 * 1024, maxArrayLength = 1024 * 1024, maxDepth = 128 } = {}) {
    this.buffer = '';
    this.maxBulkLength = maxBulkLength;
    this.maxArrayLength = maxArrayLength;
    this.maxDepth = maxDepth;
  }
  feed(chunk) {
    this.buffer += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
    const values = [];
    for (;;) {
      const parsed = this.tryParseOne(this.buffer, 0, 0);
      if (!parsed) break;
      values.push(parsed.value);
      this.buffer = this.buffer.slice(parsed.consumed);
    }
    return values;
  }
  get pendingBytes() { return byteLen(this.buffer); }
  reset() { this.buffer = ''; }
  tryParseOne(text, offset, depth) {
    if (depth > this.maxDepth) throw new RespParseError('nesting too deep', offset);
    if (offset >= text.length) return null;
    const prefix = text[offset];
    if (prefix === '+' || prefix === '-' || prefix === ':' || prefix === ',' || prefix === '(' || prefix === '#') {
      const line = readLine(text, offset + 1);
      if (!line) return null;
      const { content, next } = line;
      if (prefix === '+') return done(RespValue.simple(content), next);
      if (prefix === '-') return done(RespValue.error(content), next);
      if (prefix === ':') return done(RespValue.integer(parseRespInteger(content, offset)), next);
      if (prefix === ',') return done(RespValue.double(parseRespDouble(content, offset)), next);
      if (prefix === '(') return done(RespValue.bigNumber(parseRespBig(content, offset)), next);
      if (content !== 't' && content !== 'f') throw new RespParseError(`invalid boolean '${content}'`, offset);
      return done(RespValue.boolean(content === 't'), next);
    }
    if (prefix === '_') {
      const line = readLine(text, offset + 1);
      if (!line) return null;
      if (line.content !== '') throw new RespParseError('invalid null', offset);
      return done(RespValue.null(), line.next);
    }
    if (prefix === '$' || prefix === '!' || prefix === '=') {
      const line = readLine(text, offset + 1);
      if (!line) return null;
      const length = parseRespInteger(line.content, offset);
      if (length === -1) {
        if (prefix !== '$') throw new RespParseError('null not allowed for this type', offset);
        return done(RespValue.bulk(null), line.next);
      }
      if (length < 0 || length > this.maxBulkLength) throw new RespParseError('invalid bulk length', offset);
      const dataStart = line.next;
      const charLength = charsForBytes(text, dataStart, length);
      if (charLength === null) return null;
      const dataEnd = dataStart + charLength;
      if (text.length < dataEnd + 2) return null;
      if (text[dataEnd] !== '\r' || text[dataEnd + 1] !== '\n') {
        throw new RespParseError('bulk string not terminated by CRLF', dataEnd);
      }
      const payload = text.slice(dataStart, dataEnd);
      if (prefix === '!') return done(RespValue.blobError(payload), dataEnd + 2);
      if (prefix === '=') {
        const colon = payload.indexOf(':');
        if (colon !== 3) throw new RespParseError('invalid verbatim string format', offset);
        return done(RespValue.verbatim(payload.slice(0, 3), payload.slice(4)), dataEnd + 2);
      }
      return done(RespValue.bulk(payload), dataEnd + 2);
    }
    if (prefix === '*' || prefix === '>' || prefix === '~' || prefix === '%') {
      const line = readLine(text, offset + 1);
      if (!line) return null;
      const count = parseRespInteger(line.content, offset);
      if (count === -1) {
        if (prefix !== '*') throw new RespParseError('null aggregate not allowed', offset);
        return done(RespValue.array(null), line.next);
      }
      if (count < 0 || count > this.maxArrayLength) throw new RespParseError('invalid aggregate length', offset);
      const total = prefix === '%' ? count * 2 : count;
      const items = [];
      let cursor = line.next;
      for (let i = 0; i < total; i += 1) {
        const child = this.tryParseOne(text, cursor, depth + 1);
        if (!child) return null;
        items.push(child.value);
        cursor = child.consumed;
      }
      if (prefix === '*') return done(RespValue.array(items), cursor);
      if (prefix === '>') return done(RespValue.push(items), cursor);
      if (prefix === '~') return done(RespValue.set(items), cursor);
      const map = new Map();
      for (let i = 0; i < items.length; i += 2) map.set(items[i], items[i + 1]);
      return done(RespValue.map(map), cursor);
    }
    if (prefix === '\r' || prefix === '\n') {
      const line = readLine(text, offset);
      if (!line) return null;
      if (line.content.trim() === '') return this.tryParseOne(text, line.next, depth);
      throw new RespParseError('unexpected empty line', offset);
    }
    return this.tryParseInline(text, offset);
  }
  tryParseInline(text, offset) {
    const line = readLine(text, offset);
    if (!line) return null;
    const parts = splitInlineCommand(line.content);
    if (parts.length === 0) return this.tryParseOne(text, line.next, 0);
    return done(RespValue.array(parts.map((part) => RespValue.bulk(part))), line.next);
  }
}
function done(value, consumed) {
  return { value, consumed };
}
function readLine(text, start) {
  const idx = text.indexOf('\r\n', start);
  if (idx === -1) return null;
  return { content: text.slice(start, idx), next: idx + 2 };
}
function charsForBytes(text, start, byteCount) {
  let bytes = 0;
  let idx = start;
  while (bytes < byteCount) {
    if (idx >= text.length) return null;
    const codePoint = text.codePointAt(idx);
    const charLength = codePoint > 0xffff ? 2 : 1;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (bytes > byteCount) throw new RespParseError('bulk length splits a UTF-8 sequence', start);
    idx += charLength;
  }
  return idx - start;
}
function parseRespInteger(text, offset) {
  if (!/^[+-]?[0-9]+$/.test(text)) throw new RespParseError(`expected integer, got '${text}'`, offset);
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new RespParseError('integer out of range', offset);
  return value;
}
function parseRespDouble(text, offset) {
  const lower = text.toLowerCase();
  if (lower === 'inf' || lower === '+inf') return Infinity;
  if (lower === '-inf') return -Infinity;
  if (lower === 'nan') return NaN;
  const value = Number(text);
  if (Number.isNaN(value)) throw new RespParseError(`expected double, got '${text}'`, offset);
  return value;
}
function parseRespBig(text, offset) {
  if (!/^[+-]?[0-9]+$/.test(text)) throw new RespParseError(`expected big number, got '${text}'`, offset);
  return BigInt(text);
}
export function splitInlineCommand(line) {
  const parts = [];
  let current = '';
  let quote = null;
  let hasToken = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < line.length) {
        const next = line[i + 1];
        const escapes = { n: '\n', r: '\r', t: '\t', a: '\x07', b: '\b', '"': '"', '\\': '\\' };
        if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(line.slice(i + 2, i + 4))) {
          current += String.fromCharCode(parseInt(line.slice(i + 2, i + 4), 16));
          i += 3;
        } else {
          current += escapes[next] ?? next;
          i += 1;
        }
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
    } else if (quote === "'") {
      if (ch === '\\' && line[i + 1] === "'") {
        current += "'";
        i += 1;
      } else if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
    } else if (ch === ' ' || ch === '\t') {
      if (hasToken || current.length > 0) {
        parts.push(current);
        current = '';
        hasToken = false;
      }
    } else {
      current += ch;
      hasToken = true;
    }
  }
  if (quote !== null) throw new RespParseError('unbalanced quotes in inline command');
  if (hasToken || current.length > 0) parts.push(current);
  return parts;
}
export function decodeResp(text) {
  const parser = new RespParser();
  const values = parser.feed(text);
  if (values.length === 0) throw new RespParseError('incomplete RESP frame');
  if (parser.pendingBytes > 0) throw new RespParseError('trailing bytes after RESP frame');
  return values[0];
}
export function decodeRespAll(text) {
  const parser = new RespParser();
  const values = parser.feed(text);
  if (parser.pendingBytes > 0) throw new RespParseError('incomplete trailing RESP frame');
  return values;
}
export function commandFromResp(value) {
  const plain = value instanceof RespValue ? value.unwrap() : value;
  if (!Array.isArray(plain) || plain.length === 0) {
    throw new RespParseError('command must be a non-empty RESP array');
  }
  return plain.map((part) => (part === null ? '' : String(part)));
}
export function encodeCommand(args) {
  return encodeResp(RespValue.array(args.map((arg) => RespValue.bulk(String(arg)))), 2);
}
