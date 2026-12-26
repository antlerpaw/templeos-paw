import { chooseEncoding, decodeEncoded, encodedByteSize, serializeEncoded, deserializeEncoded, bitpack, bitunpack } from './encoding.mjs';
import { columnStats, zoneCanMatch, Histogram } from './stats.mjs';
import { compareValues } from './types.mjs';
export function buildNullBitmap(values) {
  const bits = values.map((v) => (v === null ? 1 : 0));
  return bitpack(bits, 1);
}
export function isNullAt(bitmap, index) {
  const byte = bitmap[Math.floor(index / 8)] ?? 0;
  return ((byte >> (index % 8)) & 1) === 1;
}
export function applyPredicate(op, value, target) {
  if (op === 'IS NULL') return value === null;
  if (op === 'IS NOT NULL') return value !== null;
  if (value === null || target === null) return false;
  const c = compareValues(value, target);
  switch (op) {
    case '=': return c === 0;
    case '<>':
    case '!=': return c !== 0;
    case '<': return c < 0;
    case '<=': return c <= 0;
    case '>': return c > 0;
    case '>=': return c >= 0;
    default: throw new Error(`unknown predicate op ${op}`);
  }
}
export class ColumnChunk {
  constructor(name, type, values, options = {}) {
    this.name = name;
    this.type = type;
    this.length = values.length;
    this.nullBitmap = buildNullBitmap(values);
    this.nonNullValues = values.filter((v) => v !== null);
    this.encoded = chooseEncoding(this.nonNullValues, type, options.encoding ?? null);
    this.stats = columnStats(values);
    this.histogram = options.histogram === false ? null : Histogram.equiDepth(values, options.histogramBuckets ?? 16);
    this._decoded = null;
    this._full = null;
  }
  static fromEncoded(name, type, encoded, nullBitmap, length, stats, histogram) {
    const chunk = Object.create(ColumnChunk.prototype);
    chunk.name = name;
    chunk.type = type;
    chunk.length = length;
    chunk.nullBitmap = nullBitmap;
    chunk.encoded = encoded;
    chunk.stats = stats;
    chunk.histogram = histogram;
    chunk.nonNullValues = null;
    chunk._decoded = null;
    chunk._full = null;
    return chunk;
  }
  get encoding() {
    return this.encoded.encoding;
  }
  byteSize() {
    return encodedByteSize(this.encoded) + this.nullBitmap.length + 64;
  }
  rawByteSize() {
    return this.toArray().reduce((s, v) => s + (v === null ? 1 : typeof v === 'string' ? v.length * 2 + 8 : 8), 0);
  }
  decodedNonNull() {
    if (!this._decoded) this._decoded = decodeEncoded(this.encoded);
    return this._decoded;
  }
  toArray() {
    if (this._full) return this._full.slice();
    const nonNull = this.decodedNonNull();
    const out = new Array(this.length);
    let pos = 0;
    for (let i = 0; i < this.length; i++) out[i] = isNullAt(this.nullBitmap, i) ? null : nonNull[pos++];
    this._full = out;
    return out.slice();
  }
  get(index) {
    if (index < 0 || index >= this.length) throw new RangeError(`column index ${index}`);
    if (isNullAt(this.nullBitmap, index)) return null;
    let nonNullIndex = 0;
    for (let i = 0; i < index; i++) if (!isNullAt(this.nullBitmap, i)) nonNullIndex++;
    return this.decodedNonNull()[nonNullIndex];
  }
  materialize(indices) {
    if (!this._full) this.toArray();
    const all = this._full;
    const out = new Array(indices.length);
    for (let i = 0; i < indices.length; i++) out[i] = all[indices[i]];
    return out;
  }
  slice(start, end) {
    return new ColumnChunk(this.name, this.type, this.toArray().slice(start, end));
  }
  canMatch(op, value) {
    return zoneCanMatch(this.stats, op, value);
  }
  filterIndices(op, value, candidateIndices = null) {
    if (!this.canMatch(op, value)) return new Uint32Array(0);
    if (this.encoded.encoding === 'dictionary' && op === '=' && this.stats.nullCount === 0) {
      return this.filterDictionaryEquals(value, candidateIndices);
    }
    if (this.encoded.encoding === 'rle' && this.stats.nullCount === 0) {
      return this.filterRle(op, value, candidateIndices);
    }
    if (!this._full) this.toArray();
    const all = this._full;
    const out = [];
    if (candidateIndices) {
      for (const i of candidateIndices) if (applyPredicate(op, all[i], value)) out.push(i);
    } else {
      for (let i = 0; i < all.length; i++) if (applyPredicate(op, all[i], value)) out.push(i);
    }
    return Uint32Array.from(out);
  }
  filterDictionaryEquals(value, candidateIndices = null) {
    const code = this.encoded.dictionary.indexOf(value);
    if (code === -1) return new Uint32Array(0);
    const codes = this.encoded.codes ?? bitunpack(this.encoded.packed, this.encoded.width, this.encoded.length);
    const out = [];
    if (candidateIndices) {
      for (const i of candidateIndices) if (codes[i] === code) out.push(i);
    } else {
      for (let i = 0; i < codes.length; i++) if (codes[i] === code) out.push(i);
    }
    return Uint32Array.from(out);
  }
  filterRle(op, value, candidateIndices = null) {
    const allowed = candidateIndices ? new Set(candidateIndices) : null;
    const out = [];
    let pos = 0;
    for (const run of this.encoded.runs) {
      if (applyPredicate(op, run.value, value)) {
        for (let i = 0; i < run.count; i++) {
          if (!allowed || allowed.has(pos + i)) out.push(pos + i);
        }
      }
      pos += run.count;
    }
    return Uint32Array.from(out);
  }
  countMatching(op, value) {
    return this.filterIndices(op, value).length;
  }
  distinctValues() {
    if (this.encoded.encoding === 'dictionary') return this.encoded.dictionary.slice();
    return [...new Set(this.toArray().filter((v) => v !== null))];
  }
  appendValues(values, options = {}) {
    return new ColumnChunk(this.name, this.type, this.toArray().concat(values), options);
  }
  concat(other) {
    if (other.name !== this.name || other.type !== this.type) throw new Error('column concat mismatch');
    return new ColumnChunk(this.name, this.type, this.toArray().concat(other.toArray()));
  }
  reencode(encoding) {
    return new ColumnChunk(this.name, this.type, this.toArray(), { encoding });
  }
  bestEncodingReport() {
    const values = this.toArray().filter((v) => v !== null);
    const names = ['plain', 'dictionary', 'rle'];
    if (this.type === 'int') names.push('bitpack', 'delta', 'delta2');
    if (this.type === 'bool') names.push('bool-bitpack');
    return names.map((name) => {
      try {
        const chunk = new ColumnChunk(this.name, this.type, values, { encoding: name, histogram: false });
        return { encoding: name, bytes: chunk.byteSize() };
      } catch {
        return { encoding: name, bytes: Infinity };
      }
    }).sort((a, b) => a.bytes - b.bytes);
  }
  toJSON() {
    return {
      name: this.name,
      type: this.type,
      length: this.length,
      nullBitmap: Array.from(this.nullBitmap),
      encoded: serializeEncoded(this.encoded),
      stats: this.stats,
      histogram: this.histogram ? this.histogram.toJSON() : null,
    };
  }
  static fromJSON(obj) {
    return ColumnChunk.fromEncoded(
      obj.name,
      obj.type,
      deserializeEncoded(obj.encoded),
      Uint8Array.from(obj.nullBitmap),
      obj.length,
      obj.stats,
      obj.histogram ? Histogram.fromJSON(obj.histogram) : null,
    );
  }
  describe() {
    return {
      name: this.name,
      type: this.type,
      length: this.length,
      encoding: this.encoding,
      bytes: this.byteSize(),
      rawBytes: this.rawByteSize(),
      compressionRatio: this.rawByteSize() ? this.byteSize() / this.rawByteSize() : 1,
      min: this.stats.min,
      max: this.stats.max,
      nullCount: this.stats.nullCount,
      distinct: this.stats.distinct,
    };
  }
}
export function intersectIndices(a, b) {
  const set = new Set(b);
  return Uint32Array.from([...a].filter((i) => set.has(i)));
}
export function unionIndices(a, b) {
  return Uint32Array.from([...new Set([...a, ...b])].sort((x, y) => x - y));
}
export function complementIndices(indices, length) {
  const set = new Set(indices);
  const out = [];
  for (let i = 0; i < length; i++) if (!set.has(i)) out.push(i);
  return Uint32Array.from(out);
}
export function allIndices(length) {
  return Uint32Array.from({ length }, (_, i) => i);
}
