import { inflateSync } from 'node:zlib';
import {
  PdfName, PdfRef, PdfString, PdfHexString, PdfDict, PdfStream, decodeName,
} from './objects.mjs';
import { findStartXref, parseXrefTable, scanForObjects } from './xref.mjs';
import { traversePageTree } from './pagetree.mjs';
import { readInfoDict, parseXmp } from './metadata.mjs';
import { readOutline } from './outline.mjs';
import { describeAnnotation } from './annotations.mjs';
const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIMS = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)));
export class Lexer {
  constructor(buffer, pos = 0) {
    this.buf = buffer;
    this.pos = pos;
  }
  eof() { return this.pos >= this.buf.length; }
  peekByte() { return this.buf[this.pos]; }
  skipWsAndComments() {
    for (;;) {
      while (!this.eof() && WS.has(this.buf[this.pos])) this.pos++;
      if (!this.eof() && this.buf[this.pos] === 0x25) {
        while (!this.eof() && this.buf[this.pos] !== 0x0a && this.buf[this.pos] !== 0x0d) this.pos++;
        continue;
      }
      break;
    }
  }
  readToken() {
    this.skipWsAndComments();
    if (this.eof()) return null;
    const start = this.pos;
    const b = this.buf[this.pos];
    if (b === 0x3c && this.buf[this.pos + 1] === 0x3c) { this.pos += 2; return '<<'; }
    if (b === 0x3e && this.buf[this.pos + 1] === 0x3e) { this.pos += 2; return '>>'; }
    if (DELIMS.has(b) && b !== 0x25) { this.pos++; return String.fromCharCode(b); }
    while (!this.eof() && !WS.has(this.buf[this.pos]) && !DELIMS.has(this.buf[this.pos])) {
      this.pos++;
    }
    return this.buf.subarray(start, this.pos).toString('latin1');
  }
  peekToken() {
    const saved = this.pos;
    const tok = this.readToken();
    this.pos = saved;
    return tok;
  }
  expect(token) {
    const tok = this.readToken();
    if (tok !== token) throw new Error(`expected ${token}, got ${tok} at ${this.pos}`);
    return tok;
  }
}
export function parseValue(lexer) {
  lexer.skipWsAndComments();
  if (lexer.eof()) throw new Error('unexpected EOF while parsing value');
  const b = lexer.peekByte();
  if (b === 0x2f) return parseName(lexer);
  if (b === 0x28) return parseLiteralString(lexer);
  if (b === 0x3c) {
    if (lexer.buf[lexer.pos + 1] === 0x3c) return parseDict(lexer);
    return parseHexString(lexer);
  }
  if (b === 0x5b) return parseArray(lexer);
  const token = lexer.readToken();
  if (token === 'true') return true;
  if (token === 'false') return false;
  if (token === 'null') return null;
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(token)) {
    const first = parseFloat(token);
    if (Number.isInteger(first) && first >= 0) {
      const saved = lexer.pos;
      const second = lexer.readToken();
      if (second !== null && /^\d+$/.test(second)) {
        const third = lexer.readToken();
        if (third === 'R') return new PdfRef(first, parseInt(second, 10));
      }
      lexer.pos = saved;
    }
    return first;
  }
  return new PdfName(token);
}
function parseName(lexer) {
  lexer.pos++;
  const start = lexer.pos;
  while (!lexer.eof() && !WS.has(lexer.buf[lexer.pos]) && !DELIMS.has(lexer.buf[lexer.pos])) {
    lexer.pos++;
  }
  const raw = lexer.buf.subarray(start, lexer.pos).toString('latin1');
  return new PdfName(decodeName(raw));
}
function parseLiteralString(lexer) {
  lexer.pos++;
  const bytes = [];
  let depth = 1;
  while (!lexer.eof() && depth > 0) {
    const b = lexer.buf[lexer.pos++];
    if (b === 0x5c) {
      if (lexer.eof()) break;
      const esc = lexer.buf[lexer.pos++];
      if (esc === 0x6e) bytes.push(0x0a);
      else if (esc === 0x72) bytes.push(0x0d);
      else if (esc === 0x74) bytes.push(0x09);
      else if (esc === 0x62) bytes.push(0x08);
      else if (esc === 0x66) bytes.push(0x0c);
      else if (esc === 0x28 || esc === 0x29 || esc === 0x5c) bytes.push(esc);
      else if (esc === 0x0a) { /* line continuation */ }
      else if (esc === 0x0d) {
        if (lexer.buf[lexer.pos] === 0x0a) lexer.pos++;
      } else if (esc >= 0x30 && esc <= 0x37) {
        let octal = String.fromCharCode(esc);
        for (let i = 0; i < 2; i++) {
          const nb = lexer.buf[lexer.pos];
          if (nb >= 0x30 && nb <= 0x37) { octal += String.fromCharCode(nb); lexer.pos++; }
          else break;
        }
        bytes.push(parseInt(octal, 8) & 0xff);
      } else bytes.push(esc);
    } else if (b === 0x28) {
      depth++;
      bytes.push(b);
    } else if (b === 0x29) {
      depth--;
      if (depth > 0) bytes.push(b);
    } else bytes.push(b);
  }
  return new PdfString(Buffer.from(bytes));
}
function parseHexString(lexer) {
  lexer.pos++;
  let hex = '';
  while (!lexer.eof() && lexer.buf[lexer.pos] !== 0x3e) {
    const c = String.fromCharCode(lexer.buf[lexer.pos++]);
    if (/[0-9A-Fa-f]/.test(c)) hex += c;
  }
  lexer.pos++;
  if (hex.length % 2) hex += '0';
  return new PdfHexString(Buffer.from(hex, 'hex'));
}
function parseArray(lexer) {
  lexer.pos++;
  const items = [];
  for (;;) {
    lexer.skipWsAndComments();
    if (lexer.eof()) throw new Error('unterminated array');
    if (lexer.peekByte() === 0x5d) { lexer.pos++; break; }
    items.push(parseValue(lexer));
  }
  return items;
}
function parseDict(lexer) {
  lexer.pos += 2;
  const d = new PdfDict();
  for (;;) {
    lexer.skipWsAndComments();
    if (lexer.buf[lexer.pos] === 0x3e && lexer.buf[lexer.pos + 1] === 0x3e) {
      lexer.pos += 2;
      break;
    }
    if (lexer.eof()) throw new Error('unterminated dict');
    const key = parseValue(lexer);
    if (!(key instanceof PdfName)) throw new Error('dict key must be a name');
    const value = parseValue(lexer);
    d.set(key.value, value);
  }
  return d;
}
export function decodeStreamData(stream, resolveLength) {
  let data = stream.rawData;
  const filter = stream.dict.get('Filter');
  const filters = filter === undefined ? [] : (Array.isArray(filter) ? filter : [filter]);
  const parms = stream.dict.get('DecodeParms') || stream.dict.get('DP');
  const parmsList = Array.isArray(parms) ? parms : [parms];
  filters.forEach((f, idx) => {
    const fname = f instanceof PdfName ? f.value : String(f);
    if (fname === 'FlateDecode' || fname === 'Fl') {
      data = inflateSync(data);
      const p = parmsList[idx];
      if (p && p.get && p.get('Predictor') > 1) data = applyPredictor(data, p);
    } else if (fname === 'ASCIIHexDecode' || fname === 'AHx') {
      const hex = data.toString('latin1').replace(/[^0-9A-Fa-f>]/g, '').split('>')[0];
      data = Buffer.from(hex.length % 2 ? hex + '0' : hex, 'hex');
    } else if (fname === 'ASCII85Decode' || fname === 'A85') {
      data = decodeAscii85(data);
    } else if (fname === 'RunLengthDecode' || fname === 'RL') {
      data = decodeRunLength(data);
    } else if (fname === 'DCTDecode' || fname === 'CCITTFaxDecode' ||
               fname === 'JBIG2Decode' || fname === 'JPXDecode') {
      // Image codecs: keep raw bytes, caller interprets them.
    } else {
      throw new Error(`unsupported stream filter ${fname}`);
    }
  });
  void resolveLength;
  return data;
}
export function applyPredictor(data, parms) {
  const predictor = parms.get('Predictor');
  const columns = parms.get('Columns') || 1;
  const colors = parms.get('Colors') || 1;
  const bpc = parms.get('BitsPerComponent') || 8;
  const rowSize = Math.ceil((columns * colors * bpc) / 8);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  if (predictor === 2) {
    const out = Buffer.from(data);
    for (let row = 0; row * rowSize < out.length; row++) {
      for (let i = bpp; i < rowSize; i++) {
        const idx = row * rowSize + i;
        if (idx < out.length) out[idx] = (out[idx] + out[idx - bpp]) & 0xff;
      }
    }
    return out;
  }
  const rows = [];
  let pos = 0;
  let prev = Buffer.alloc(rowSize);
  while (pos < data.length) {
    const filterType = data[pos++];
    const row = Buffer.from(data.subarray(pos, pos + rowSize));
    pos += rowSize;
    for (let i = 0; i < row.length; i++) {
      const left = i >= bpp ? row[i - bpp] : 0;
      const up = prev[i] || 0;
      const upLeft = i >= bpp ? (prev[i - bpp] || 0) : 0;
      if (filterType === 1) row[i] = (row[i] + left) & 0xff;
      else if (filterType === 2) row[i] = (row[i] + up) & 0xff;
      else if (filterType === 3) row[i] = (row[i] + Math.floor((left + up) / 2)) & 0xff;
      else if (filterType === 4) row[i] = (row[i] + paeth(left, up, upLeft)) & 0xff;
      else if (filterType !== 0) throw new Error(`bad PNG predictor filter ${filterType}`);
    }
    rows.push(row);
    prev = row;
  }
  return Buffer.concat(rows);
}
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}
export function decodeAscii85(data) {
  const text = data.toString('latin1').replace(/\s/g, '');
  const out = [];
  let group = [];
  const flush = (count) => {
    let value = 0;
    const padded = [...group];
    while (padded.length < 5) padded.push(84);
    for (const v of padded) value = value * 85 + v;
    const bytes = [
      (value >>> 24) & 0xff, (value >>> 16) & 0xff,
      (value >>> 8) & 0xff, value & 0xff,
    ];
    for (let i = 0; i < count; i++) out.push(bytes[i]);
    group = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '~') break;
    if (c === 'z' && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    group.push(c.charCodeAt(0) - 33);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) flush(group.length - 1);
  return Buffer.from(out);
}
export function decodeRunLength(data) {
  const out = [];
  let i = 0;
  while (i < data.length) {
    const len = data[i++];
    if (len === 128) break;
    if (len < 128) {
      for (let j = 0; j <= len && i < data.length; j++) out.push(data[i++]);
    } else {
      const byte = data[i++];
      for (let j = 0; j < 257 - len; j++) out.push(byte);
    }
  }
  return Buffer.from(out);
}
export class PdfParser {
  constructor(buffer) {
    this.buffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.objects = new Map();
    this.xref = new Map();
    this.trailer = null;
    this.version = null;
    this.recovered = false;
  }
  parse() {
    const head = this.buffer.subarray(0, 1024).toString('latin1');
    const headerMatch = /%PDF-(\d+\.\d+)/.exec(head);
    if (!headerMatch) throw new Error('not a PDF file (missing %PDF- header)');
    this.version = headerMatch[1];
    try {
      const xrefOffset = findStartXref(this.buffer);
      this.parseXrefChain(xrefOffset);
    } catch (err) {
      this.recoverByScanning();
      this.recovered = true;
      this.recoveryError = err.message;
    }
    for (const [num, entry] of this.xref) {
      if (!entry.inUse || num === 0) continue;
      try {
        const obj = this.parseIndirectObject(entry.offset, num);
        if (obj) this.objects.set(num, obj);
      } catch {
        // Skip broken objects; recovery scan may fill gaps below.
      }
    }
    if (this.objects.size === 0) {
      this.recoverByScanning();
      for (const [num, entry] of this.xref) {
        if (!entry.inUse || num === 0 || this.objects.has(num)) continue;
        try {
          const obj = this.parseIndirectObject(entry.offset, num);
          if (obj) this.objects.set(num, obj);
        } catch { /* ignore */ }
      }
    }
    return this;
  }
  parseXrefChain(offset) {
    let current = offset;
    const seen = new Set();
    while (current !== undefined && current !== null && !seen.has(current)) {
      seen.add(current);
      const text = this.buffer.subarray(current, current + 4).toString('latin1');
      if (text.startsWith('xref')) {
        const { entries, trailerOffset } = parseXrefTable(this.buffer, current);
        for (const [num, entry] of entries) {
          if (!this.xref.has(num)) this.xref.set(num, entry);
        }
        const lexer = new Lexer(this.buffer, trailerOffset);
        lexer.expect('trailer');
        const trailer = parseValue(lexer);
        if (!this.trailer) this.trailer = trailer;
        current = trailer.get('Prev');
      } else {
        const obj = this.parseIndirectObject(current);
        if (!obj || !(obj.value instanceof PdfStream)) {
          throw new Error(`xref stream expected at ${current}`);
        }
        this.parseXrefStream(obj.value);
        if (!this.trailer) this.trailer = obj.value.dict;
        current = obj.value.dict.get('Prev');
      }
    }
  }
  parseXrefStream(stream) {
    const data = decodeStreamData(stream);
    const w = stream.dict.get('W');
    const size = stream.dict.get('Size');
    const index = stream.dict.get('Index') || [0, size];
    let pos = 0;
    const readField = (len, fallback) => {
      if (len === 0) return fallback;
      let value = 0;
      for (let i = 0; i < len; i++) value = value * 256 + data[pos++];
      return value;
    };
    for (let s = 0; s < index.length; s += 2) {
      const first = index[s];
      const count = index[s + 1];
      for (let i = 0; i < count; i++) {
        const type = readField(w[0], 1);
        const field2 = readField(w[1], 0);
        const field3 = readField(w[2], 0);
        const num = first + i;
        if (this.xref.has(num)) continue;
        if (type === 1) this.xref.set(num, { offset: field2, gen: field3, inUse: true });
        else if (type === 2) {
          this.xref.set(num, { offset: 0, gen: 0, inUse: true, compressedIn: field2, index: field3 });
        } else this.xref.set(num, { offset: 0, gen: field3, inUse: false });
      }
    }
  }
  recoverByScanning() {
    const scanned = scanForObjects(this.buffer);
    for (const [num, entry] of scanned) {
      if (!this.xref.has(num) || !this.xref.get(num).inUse) this.xref.set(num, entry);
    }
    if (!this.trailer) {
      for (const [, entry] of scanned) {
        try {
          const obj = this.parseIndirectObject(entry.offset);
          const dictObj = obj && (obj.value.dict || obj.value);
          if (dictObj && dictObj.get && dictObj.get('Type') &&
              dictObj.get('Type').value === 'Catalog') {
            this.trailer = new PdfDict({ Root: new PdfRef(obj.num, obj.gen) });
            break;
          }
        } catch { /* keep scanning */ }
      }
    }
  }
  parseIndirectObject(offset, expectedNum) {
    const lexer = new Lexer(this.buffer, offset);
    const numToken = lexer.readToken();
    const genToken = lexer.readToken();
    const objToken = lexer.readToken();
    if (!/^\d+$/.test(numToken || '') || objToken !== 'obj') {
      throw new Error(`indirect object expected at ${offset}, got ${numToken} ${genToken} ${objToken}`);
    }
    const num = parseInt(numToken, 10);
    const gen = parseInt(genToken, 10) || 0;
    if (expectedNum !== undefined && num !== expectedNum) {
      throw new Error(`xref offset for ${expectedNum} points at object ${num}`);
    }
    const value = parseValue(lexer);
    lexer.skipWsAndComments();
    let result = value;
    const rest = this.buffer.subarray(lexer.pos, lexer.pos + 6).toString('latin1');
    if (rest.startsWith('stream') && value instanceof PdfDict) {
      let dataStart = lexer.pos + 6;
      if (this.buffer[dataStart] === 0x0d && this.buffer[dataStart + 1] === 0x0a) dataStart += 2;
      else if (this.buffer[dataStart] === 0x0a || this.buffer[dataStart] === 0x0d) dataStart += 1;
      let length = value.get('Length');
      if (length instanceof PdfRef) {
        const lengthObj = this.objects.get(length.num);
        length = lengthObj ? lengthObj.value : undefined;
      }
      let rawData;
      if (typeof length === 'number' && length >= 0 &&
          dataStart + length <= this.buffer.length) {
        rawData = Buffer.from(this.buffer.subarray(dataStart, dataStart + length));
      } else {
        const endIdx = this.buffer.indexOf('endstream', dataStart);
        if (endIdx === -1) throw new Error(`endstream not found for object ${num}`);
        let end = endIdx;
        if (this.buffer[end - 1] === 0x0a) end--;
        if (this.buffer[end - 1] === 0x0d) end--;
        rawData = Buffer.from(this.buffer.subarray(dataStart, end));
      }
      result = new PdfStream(value, rawData);
      try { result.data = decodeStreamData(result); }
      catch { result.data = rawData; result.decodeError = true; }
    }
    return { num, gen, value: result, offset };
  }
  getObject(refOrNum) {
    const num = typeof refOrNum === 'number' ? refOrNum : refOrNum.num;
    const entry = this.objects.get(num);
    if (entry) return entry.value;
    const xrefEntry = this.xref.get(num);
    if (xrefEntry && xrefEntry.compressedIn !== undefined) {
      return this.getCompressedObject(xrefEntry);
    }
    return undefined;
  }
  getCompressedObject(xrefEntry) {
    const container = this.objects.get(xrefEntry.compressedIn);
    if (!container || !(container.value instanceof PdfStream)) return undefined;
    const data = container.value.data;
    const first = container.value.dict.get('First');
    const header = data.subarray(0, first).toString('latin1').trim().split(/\s+/);
    const pairs = [];
    for (let i = 0; i + 1 < header.length; i += 2) {
      pairs.push({ num: parseInt(header[i], 10), offset: parseInt(header[i + 1], 10) });
    }
    const target = pairs[xrefEntry.index];
    if (!target) return undefined;
    const start = first + target.offset;
    const end = xrefEntry.index + 1 < pairs.length
      ? first + pairs[xrefEntry.index + 1].offset : data.length;
    const lexer = new Lexer(data.subarray(start, end));
    return parseValue(lexer);
  }
  resolve(value) {
    if (value instanceof PdfRef) return this.getObject(value);
    return value;
  }
  get catalog() {
    if (!this.trailer) return undefined;
    return this.resolve(this.trailer.get('Root'));
  }
  get info() {
    if (!this.trailer) return {};
    const infoDict = this.resolve(this.trailer.get('Info'));
    return infoDict ? readInfoDict(infoDict) : {};
  }
  get xmpMetadata() {
    const catalog = this.catalog;
    if (!catalog || !catalog.get) return {};
    const meta = this.resolve(catalog.get('Metadata'));
    if (!meta || !(meta instanceof PdfStream)) return {};
    return parseXmp(meta.data);
  }
  get pages() {
    const catalog = this.catalog;
    if (!catalog || !catalog.get) return [];
    const pagesRef = catalog.get('Pages');
    return traversePageTree((ref) => this.getObject(ref), pagesRef);
  }
  get pageCount() { return this.pages.length; }
  get outline() {
    const catalog = this.catalog;
    if (!catalog || !catalog.get) return [];
    const outlinesRef = catalog.get('Outlines');
    if (!outlinesRef) return [];
    return readOutline((ref) => this.getObject(ref), outlinesRef);
  }
  pageContent(page) {
    const contents = this.resolve(page.contents || page.dict.get('Contents'));
    const collect = (value) => {
      const resolved = this.resolve(value);
      if (Array.isArray(resolved)) return Buffer.concat(resolved.map(collect));
      if (resolved instanceof PdfStream) return resolved.data;
      return Buffer.alloc(0);
    };
    return collect(contents);
  }
  pageAnnotations(page) {
    const annots = this.resolve(page.annots || page.dict.get('Annots'));
    if (!Array.isArray(annots)) return [];
    return annots.map((ref) => {
      const dictObj = this.resolve(ref);
      return describeAnnotation(dictObj, (r) => this.resolve(r));
    });
  }
  imagesOnPage(page) {
    const resources = this.resolve(page.resources);
    if (!resources || !resources.get) return [];
    const xobject = this.resolve(resources.get('XObject'));
    if (!xobject || !xobject.entries) return [];
    const out = [];
    for (const [resName, ref] of xobject.entries()) {
      const obj = this.resolve(ref);
      if (obj instanceof PdfStream && obj.dict.get('Subtype') &&
          obj.dict.get('Subtype').value === 'Image') {
        out.push({
          resourceName: resName,
          width: obj.dict.get('Width'),
          height: obj.dict.get('Height'),
          colorSpace: obj.dict.get('ColorSpace')?.value,
          bitsPerComponent: obj.dict.get('BitsPerComponent'),
          data: obj.data,
          rawData: obj.rawData,
        });
      }
    }
    return out;
  }
}
export function parsePdf(buffer) {
  return new PdfParser(buffer).parse();
}
