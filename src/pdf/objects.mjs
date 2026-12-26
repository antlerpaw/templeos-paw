import { deflateSync } from 'node:zlib';
export class PdfName {
  constructor(value) { this.type = 'name'; this.value = String(value); }
  toString() { return '/' + encodeName(this.value); }
}
export class PdfRef {
  constructor(num, gen = 0) { this.type = 'ref'; this.num = num | 0; this.gen = gen | 0; }
  toString() { return `${this.num} ${this.gen} R`; }
  key() { return `${this.num}:${this.gen}`; }
}
export class PdfString {
  constructor(value) {
    this.type = 'string';
    this.bytes = Buffer.isBuffer(value) ? Buffer.from(value) : encodeWinAnsi(String(value));
    this.value = decodeWinAnsi(this.bytes);
  }
  toString() { return this.value; }
}
export class PdfHexString {
  constructor(value) {
    this.type = 'hexstring';
    this.bytes = Buffer.isBuffer(value) ? Buffer.from(value) : encodeWinAnsi(String(value));
    this.value = decodeWinAnsi(this.bytes);
  }
}
export class PdfDict {
  constructor(entries = {}) {
    this.type = 'dict';
    this.map = new Map();
    for (const [k, v] of Object.entries(entries)) this.set(k, v);
  }
  set(key, value) {
    if (value === undefined || value === null) this.map.delete(key);
    else this.map.set(key, value);
    return this;
  }
  get(key) { return this.map.get(key); }
  has(key) { return this.map.has(key); }
  delete(key) { return this.map.delete(key); }
  keys() { return [...this.map.keys()]; }
  entries() { return [...this.map.entries()]; }
  get size() { return this.map.size; }
  clone() {
    const d = new PdfDict();
    for (const [k, v] of this.map) d.map.set(k, cloneValue(v));
    return d;
  }
}
export class PdfStream {
  constructor(dict, data) {
    this.type = 'stream';
    this.dict = dict instanceof PdfDict ? dict : new PdfDict(dict || {});
    this.rawData = Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(String(data ?? ''), 'latin1');
    this.data = this.rawData;
  }
  decodedData() { return this.data; }
}
export const name = (v) => new PdfName(v);
export const ref = (num, gen = 0) => new PdfRef(num, gen);
export const str = (v) => new PdfString(v);
export const hexStr = (v) => new PdfHexString(v);
export const dict = (o) => new PdfDict(o);
export function isName(v) { return v instanceof PdfName; }
export function isRef(v) { return v instanceof PdfRef; }
export function isDict(v) { return v instanceof PdfDict; }
export function isStream(v) { return v instanceof PdfStream; }
export function isString(v) { return v instanceof PdfString || v instanceof PdfHexString; }
const WINANSI_EXTRA = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84],
  [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88],
  [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c],
  [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93],
  [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
  [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);
const WINANSI_REVERSE = new Map([...WINANSI_EXTRA.entries()].map(([u, b]) => [b, u]));
export function encodeWinAnsi(text) {
  const bytes = [];
  for (const ch of String(text)) {
    const cp = ch.codePointAt(0);
    if (cp < 256) bytes.push(cp);
    else if (WINANSI_EXTRA.has(cp)) bytes.push(WINANSI_EXTRA.get(cp));
    else if (cp === 0x0105) bytes.push(0x61);
    else if (cp === 0x0107) bytes.push(0x63);
    else if (cp === 0x0119) bytes.push(0x65);
    else if (cp === 0x0142) bytes.push(0x6c);
    else if (cp === 0x0144) bytes.push(0x6e);
    else if (cp === 0x00f3) bytes.push(0xf3);
    else if (cp === 0x015b) bytes.push(0x73);
    else if (cp === 0x017a || cp === 0x017c) bytes.push(0x7a);
    else if (cp === 0x0104) bytes.push(0x41);
    else if (cp === 0x0106) bytes.push(0x43);
    else if (cp === 0x0118) bytes.push(0x45);
    else if (cp === 0x0141) bytes.push(0x4c);
    else if (cp === 0x0143) bytes.push(0x4e);
    else if (cp === 0x00d3) bytes.push(0xd3);
    else if (cp === 0x015a) bytes.push(0x53);
    else if (cp === 0x0179 || cp === 0x017b) bytes.push(0x5a);
    else bytes.push(0x3f);
  }
  return Buffer.from(bytes);
}
export function decodeWinAnsi(bytes) {
  let out = '';
  for (const b of bytes) {
    if (WINANSI_REVERSE.has(b)) out += String.fromCodePoint(WINANSI_REVERSE.get(b));
    else out += String.fromCharCode(b);
  }
  return out;
}
export function encodeName(value) {
  let out = '';
  for (const b of Buffer.from(String(value), 'utf8')) {
    const c = String.fromCharCode(b);
    if (b <= 32 || b >= 127 || '#()<>[]{}/%'.includes(c)) {
      out += '#' + b.toString(16).toUpperCase().padStart(2, '0');
    } else out += c;
  }
  return out;
}
export function decodeName(raw) {
  const bytes = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '#' && /^[0-9A-Fa-f]{2}$/.test(raw.slice(i + 1, i + 3))) {
      bytes.push(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(raw.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes).toString('utf8');
}
export function escapePdfString(bytes) {
  let out = '';
  for (const b of bytes) {
    if (b === 0x28) out += '\\(';
    else if (b === 0x29) out += '\\)';
    else if (b === 0x5c) out += '\\\\';
    else if (b === 0x0a) out += '\\n';
    else if (b === 0x0d) out += '\\r';
    else if (b === 0x09) out += '\\t';
    else if (b === 0x08) out += '\\b';
    else if (b === 0x0c) out += '\\f';
    else if (b < 32 || b > 126) out += '\\' + b.toString(8).padStart(3, '0');
    else out += String.fromCharCode(b);
  }
  return out;
}
export function formatNumber(n) {
  if (!Number.isFinite(n)) throw new TypeError(`non-finite PDF number: ${n}`);
  if (Number.isInteger(n)) return String(n);
  let s = n.toFixed(5);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
}
export function serializeValue(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'string') return '(' + escapePdfString(encodeWinAnsi(value)) + ')';
  if (value instanceof PdfName) return '/' + encodeName(value.value);
  if (value instanceof PdfRef) return `${value.num} ${value.gen} R`;
  if (value instanceof PdfString) return '(' + escapePdfString(value.bytes) + ')';
  if (value instanceof PdfHexString) return '<' + value.bytes.toString('hex').toUpperCase() + '>';
  if (Array.isArray(value)) return '[' + value.map(serializeValue).join(' ') + ']';
  if (value instanceof PdfDict) {
    const parts = [];
    for (const [k, v] of value.map) parts.push('/' + encodeName(k) + ' ' + serializeValue(v));
    return '<<' + (parts.length ? ' ' + parts.join(' ') + ' ' : '') + '>>';
  }
  if (value instanceof PdfStream) throw new TypeError('stream must be serialized as indirect object');
  if (typeof value === 'object') return serializeValue(new PdfDict(value));
  throw new TypeError(`cannot serialize ${typeof value}`);
}
export function makeStream(data, dictEntries = {}, options = {}) {
  const raw = Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(String(data), 'latin1');
  const d = new PdfDict(dictEntries);
  let stored = raw;
  if (options.compress && raw.length > 0) {
    stored = deflateSync(raw, { level: options.level ?? 6 });
    d.set('Filter', name('FlateDecode'));
  }
  d.set('Length', stored.length);
  const s = new PdfStream(d, stored);
  s.data = raw;
  s.rawData = stored;
  return s;
}
export function serializeIndirect(num, gen, value) {
  const head = Buffer.from(`${num} ${gen} obj\n`, 'latin1');
  const tail = Buffer.from('\nendobj\n', 'latin1');
  if (value instanceof PdfStream) {
    const dictPart = Buffer.from(serializeValue(value.dict) + '\nstream\n', 'latin1');
    const endPart = Buffer.from('\nendstream', 'latin1');
    return Buffer.concat([head, dictPart, value.rawData, endPart, tail]);
  }
  return Buffer.concat([head, Buffer.from(serializeValue(value), 'latin1'), tail]);
}
export function cloneValue(v) {
  if (Array.isArray(v)) return v.map(cloneValue);
  if (v instanceof PdfDict) return v.clone();
  if (v instanceof PdfName) return new PdfName(v.value);
  if (v instanceof PdfRef) return new PdfRef(v.num, v.gen);
  if (v instanceof PdfString) return new PdfString(v.bytes);
  if (v instanceof PdfHexString) return new PdfHexString(v.bytes);
  if (v instanceof PdfStream) {
    const s = new PdfStream(v.dict.clone(), v.rawData);
    s.data = Buffer.from(v.data);
    return s;
  }
  return v;
}
export function dictGet(dictObj, key) {
  if (dictObj instanceof PdfDict) return dictObj.get(key);
  if (dictObj instanceof PdfStream) return dictObj.dict.get(key);
  return undefined;
}
export function nameValue(v) { return v instanceof PdfName ? v.value : undefined; }
export function stringValue(v) {
  if (v instanceof PdfString || v instanceof PdfHexString) return v.value;
  if (typeof v === 'string') return v;
  return undefined;
}
export function numberArray(v) {
  if (!Array.isArray(v)) return undefined;
  return v.map((x) => (typeof x === 'number' ? x : NaN));
}
export function valuesEqual(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (a instanceof PdfName && b instanceof PdfName) return a.value === b.value;
  if (a instanceof PdfRef && b instanceof PdfRef) return a.num === b.num && a.gen === b.gen;
  if (isString(a) && isString(b)) return a.bytes.equals(b.bytes);
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => valuesEqual(x, b[i]));
  }
  if (a instanceof PdfDict && b instanceof PdfDict) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a.map) if (!valuesEqual(v, b.get(k))) return false;
    return true;
  }
  return false;
}
export function describeValue(v, depth = 0) {
  if (depth > 4) return '...';
  if (v === null || v === undefined) return 'null';
  if (v instanceof PdfName) return '/' + v.value;
  if (v instanceof PdfRef) return `${v.num} ${v.gen} R`;
  if (isString(v)) return JSON.stringify(v.value);
  if (Array.isArray(v)) return '[' + v.map((x) => describeValue(x, depth + 1)).join(' ') + ']';
  if (v instanceof PdfDict) {
    return '<<' + v.entries().map(([k, x]) => `/${k} ${describeValue(x, depth + 1)}`).join(' ') + '>>';
  }
  if (v instanceof PdfStream) return `stream(${v.rawData.length}) ${describeValue(v.dict, depth + 1)}`;
  return String(v);
}
