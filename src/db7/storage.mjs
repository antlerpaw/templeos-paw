import { memberKey, DictionaryEncoder } from "./schema.mjs";
export class BitSet {
  constructor(capacity = 0) {
    this.words = new Uint32Array(Math.ceil(capacity / 32));
    this.capacity = capacity;
  }
  ensure(index) {
    const needed = Math.floor(index / 32) + 1;
    if (needed > this.words.length) {
      const grown = new Uint32Array(Math.max(needed, this.words.length * 2 || 1));
      grown.set(this.words);
      this.words = grown;
    }
    if (index >= this.capacity) this.capacity = index + 1;
  }
  set(index) {
    this.ensure(index);
    this.words[Math.floor(index / 32)] |= 1 << (index % 32);
    return this;
  }
  clear(index) {
    if (index < this.capacity) {
      this.words[Math.floor(index / 32)] &= ~(1 << (index % 32));
    }
    return this;
  }
  has(index) {
    if (index >= this.capacity) return false;
    return (this.words[Math.floor(index / 32)] & (1 << (index % 32))) !== 0;
  }
  cardinality() {
    let total = 0;
    for (const word of this.words) {
      let w = word;
      while (w) {
        w &= w - 1;
        total++;
      }
    }
    return total;
  }
  and(other) {
    const result = new BitSet(Math.min(this.capacity, other.capacity));
    const len = Math.min(this.words.length, other.words.length);
    result.words = new Uint32Array(len);
    for (let i = 0; i < len; i++) result.words[i] = this.words[i] & other.words[i];
    return result;
  }
  or(other) {
    const capacity = Math.max(this.capacity, other.capacity);
    const result = new BitSet(capacity);
    const len = Math.max(this.words.length, other.words.length);
    result.words = new Uint32Array(len);
    for (let i = 0; i < len; i++) {
      result.words[i] = (this.words[i] || 0) | (other.words[i] || 0);
    }
    return result;
  }
  xor(other) {
    const capacity = Math.max(this.capacity, other.capacity);
    const result = new BitSet(capacity);
    const len = Math.max(this.words.length, other.words.length);
    result.words = new Uint32Array(len);
    for (let i = 0; i < len; i++) {
      result.words[i] = (this.words[i] || 0) ^ (other.words[i] || 0);
    }
    return result;
  }
  andNot(other) {
    const result = new BitSet(this.capacity);
    result.words = new Uint32Array(this.words.length);
    for (let i = 0; i < this.words.length; i++) {
      result.words[i] = this.words[i] & ~(other.words[i] || 0);
    }
    return result;
  }
  not(universeSize) {
    const result = new BitSet(universeSize);
    result.ensure(universeSize - 1);
    for (let i = 0; i < result.words.length; i++) {
      result.words[i] = ~ (this.words[i] || 0);
    }
    const excess = result.words.length * 32 - universeSize;
    if (excess > 0) {
      result.words[result.words.length - 1] &= 0xffffffff >>> excess;
    }
    return result;
  }
  toArray() {
    const out = [];
    for (let i = 0; i < this.capacity; i++) {
      if (this.has(i)) out.push(i);
    }
    return out;
  }
  static fromArray(indices, capacity = null) {
    const max = indices.length ? Math.max(...indices) + 1 : 0;
    const set = new BitSet(capacity ?? max);
    for (const index of indices) set.set(index);
    return set;
  }
  clone() {
    const copy = new BitSet(this.capacity);
    copy.words = new Uint32Array(this.words);
    return copy;
  }
  equals(other) {
    if (this.cardinality() !== other.cardinality()) return false;
    const len = Math.max(this.words.length, other.words.length);
    for (let i = 0; i < len; i++) {
      if ((this.words[i] || 0) !== (other.words[i] || 0)) return false;
    }
    return true;
  }
  isEmpty() {
    return this.words.every((w) => w === 0);
  }
  byteSize() {
    return this.words.byteLength;
  }
  toJSON() {
    return { capacity: this.capacity, indices: this.toArray() };
  }
  static fromJSON(json) {
    return BitSet.fromArray(json.indices || [], json.capacity);
  }
}
export class BitmapIndex {
  constructor(column) {
    this.column = column;
    this.bitmaps = new Map();
    this.values = new Map();
    this.rowCount = 0;
  }
  build(rows) {
    this.bitmaps.clear();
    this.values.clear();
    this.rowCount = rows.length;
    rows.forEach((row, index) => this.addRow(row, index));
    this.rowCount = rows.length;
    return this;
  }
  addRow(row, index) {
    const value = row[this.column];
    const key = memberKey(value);
    if (!this.bitmaps.has(key)) {
      this.bitmaps.set(key, new BitSet(index + 1));
      this.values.set(key, value);
    }
    this.bitmaps.get(key).set(index);
    if (index >= this.rowCount) this.rowCount = index + 1;
    return this;
  }
  removeRow(row, index) {
    const key = memberKey(row[this.column]);
    const bitmap = this.bitmaps.get(key);
    if (bitmap) bitmap.clear(index);
    return this;
  }
  get(value) {
    return this.bitmaps.get(memberKey(value)) || new BitSet(this.rowCount);
  }
  has(value) {
    return this.bitmaps.has(memberKey(value));
  }
  distinctValues() {
    return [...this.values.values()];
  }
  cardinality(value) {
    return this.get(value).cardinality();
  }
  select(values) {
    let result = new BitSet(this.rowCount);
    for (const value of values) {
      result = result.or(this.get(value));
    }
    return result;
  }
  selectNot(value) {
    return this.get(value).not(this.rowCount);
  }
  range(min, max) {
    let result = new BitSet(this.rowCount);
    for (const [key, value] of this.values) {
      if (value >= min && value <= max) {
        result = result.or(this.bitmaps.get(key));
      }
    }
    return result;
  }
  stats() {
    let bytes = 0;
    for (const bitmap of this.bitmaps.values()) bytes += bitmap.byteSize();
    return {
      column: this.column,
      distinct: this.bitmaps.size,
      rowCount: this.rowCount,
      bytes,
      compressionRatio: this.rowCount === 0 ? 0 : bytes / (this.rowCount * 8),
    };
  }
  toJSON() {
    const entries = [];
    for (const [key, bitmap] of this.bitmaps) {
      entries.push({ value: this.values.get(key), indices: bitmap.toArray() });
    }
    return { column: this.column, rowCount: this.rowCount, entries };
  }
  static fromJSON(json) {
    const index = new BitmapIndex(json.column);
    index.rowCount = json.rowCount;
    for (const entry of json.entries || []) {
      const key = memberKey(entry.value);
      index.values.set(key, entry.value);
      index.bitmaps.set(key, BitSet.fromArray(entry.indices, json.rowCount));
    }
    return index;
  }
}
export function intersectBitmaps(bitmaps) {
  if (bitmaps.length === 0) return new BitSet(0);
  let result = bitmaps[0].clone();
  for (let i = 1; i < bitmaps.length; i++) {
    result = result.and(bitmaps[i]);
    if (result.isEmpty()) break;
  }
  return result;
}
export function unionBitmaps(bitmaps) {
  let result = new BitSet(0);
  for (const bitmap of bitmaps) result = result.or(bitmap);
  return result;
}
export function rleEncode(values) {
  const runs = [];
  for (const value of values) {
    const last = runs.at(-1);
    if (last && memberKey(last[0]) === memberKey(value)) {
      last[1]++;
    } else {
      runs.push([value, 1]);
    }
  }
  return runs;
}
export function rleDecode(runs) {
  const out = [];
  for (const [value, count] of runs) {
    for (let i = 0; i < count; i++) out.push(value);
  }
  return out;
}
export function rleRatio(values) {
  if (values.length === 0) return 0;
  return rleEncode(values).length / values.length;
}
export function deltaEncode(numbers) {
  if (numbers.length === 0) return [];
  const out = [numbers[0]];
  for (let i = 1; i < numbers.length; i++) {
    out.push(numbers[i] - numbers[i - 1]);
  }
  return out;
}
export function deltaDecode(deltas) {
  const out = [];
  let current = 0;
  for (let i = 0; i < deltas.length; i++) {
    current = i === 0 ? deltas[0] : current + deltas[i];
    out.push(current);
  }
  return out;
}
export function zigzagEncode(n) {
  return n >= 0 ? n * 2 : -n * 2 - 1;
}
export function zigzagDecode(n) {
  return n % 2 === 0 ? n / 2 : -(n + 1) / 2;
}
export function varintEncode(numbers) {
  const bytes = [];
  for (const raw of numbers) {
    let n = zigzagEncode(raw);
    do {
      let byte = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) byte += 128;
      bytes.push(byte);
    } while (n > 0);
  }
  return new Uint8Array(bytes);
}
export function varintDecode(bytes, count) {
  const out = [];
  let pos = 0;
  while (out.length < count && pos < bytes.length) {
    let value = 0;
    let multiplier = 1;
    let byte;
    do {
      byte = bytes[pos++];
      value += (byte % 128) * multiplier;
      multiplier *= 128;
    } while (byte >= 128 && pos < bytes.length);
    out.push(zigzagDecode(value));
  }
  return out;
}
export function bitPack(values, bits) {
  if (bits < 1 || bits > 32) throw new RangeError("bits 1..32");
  const totalBits = values.length * bits;
  const bytes = new Uint8Array(Math.ceil(totalBits / 8));
  let bitPos = 0;
  for (const value of values) {
    const masked = value & ((1 << bits) - 1 || 0xffffffff);
    for (let b = 0; b < bits; b++) {
      if ((masked >> b) & 1) {
        bytes[Math.floor(bitPos / 8)] |= 1 << (bitPos % 8);
      }
      bitPos++;
    }
  }
  return bytes;
}
export function bitUnpack(bytes, count, bits) {
  const out = [];
  let bitPos = 0;
  for (let i = 0; i < count; i++) {
    let value = 0;
    for (let b = 0; b < bits; b++) {
      const byte = bytes[Math.floor(bitPos / 8)] || 0;
      if ((byte >> (bitPos % 8)) & 1) value |= 1 << b;
      bitPos++;
    }
    out.push(value >>> 0);
  }
  return out;
}
export function dictionaryCompress(values) {
  const encoder = new DictionaryEncoder();
  const codes = encoder.encodeAll(values);
  const bits = encoder.bitsNeeded();
  const packed = bitPack(codes, bits);
  return {
    dictionary: encoder.values,
    codes,
    bits,
    packed,
    originalBytes: JSON.stringify(values).length,
    compressedBytes: packed.byteLength + JSON.stringify(encoder.values).length,
  };
}
export function dictionaryDecompress(compressed) {
  const codes = compressed.codes || bitUnpack(compressed.packed, compressed.count, compressed.bits);
  return codes.map((code) => compressed.dictionary[code]);
}
export function frameOfReferenceEncode(numbers) {
  if (numbers.length === 0) return { base: 0, offsets: [], bits: 0, packed: new Uint8Array(0) };
  const base = Math.min(...numbers);
  const max = Math.max(...numbers);
  const offsets = numbers.map((n) => n - base);
  const range = max - base;
  const bits = range === 0 ? 1 : Math.ceil(Math.log2(range + 1));
  return { base, offsets, bits, packed: bitPack(offsets, bits), count: numbers.length };
}
export function frameOfReferenceDecode(encoded) {
  const offsets = encoded.offsets || bitUnpack(encoded.packed, encoded.count, encoded.bits);
  return offsets.map((o) => o + encoded.base);
}
export function chooseCompression(values) {
  const candidates = [];
  const runs = rleEncode(values);
  candidates.push({ method: "rle", size: runs.length * 2, ratio: values.length ? runs.length / values.length : 0 });
  const dict = dictionaryCompress(values);
  candidates.push({ method: "dictionary", size: dict.compressedBytes, ratio: dict.originalBytes ? dict.compressedBytes / dict.originalBytes : 0 });
  if (values.every((v) => typeof v === "number")) {
    const deltas = deltaEncode(values);
    const varints = varintEncode(deltas);
    candidates.push({ method: "delta-varint", size: varints.byteLength, ratio: values.length ? varints.byteLength / (values.length * 8) : 0 });
    const ints = values.map((v) => Math.round(v));
    const forEnc = frameOfReferenceEncode(ints);
    candidates.push({ method: "frame-of-reference", size: forEnc.packed.byteLength, ratio: values.length ? forEnc.packed.byteLength / (values.length * 8) : 0 });
  }
  candidates.sort((a, b) => a.size - b.size);
  return { best: candidates[0], candidates };
}
export class SparseCellStore {
  constructor() {
    this.cells = new Map();
    this.keyParts = new Map();
  }
  static keyOf(parts) {
    return parts.map((p) => memberKey(p)).join("\u0001");
  }
  set(parts, value) {
    const key = SparseCellStore.keyOf(parts);
    this.cells.set(key, value);
    this.keyParts.set(key, [...parts]);
    return this;
  }
  get(parts) {
    return this.cells.get(SparseCellStore.keyOf(parts));
  }
  has(parts) {
    return this.cells.has(SparseCellStore.keyOf(parts));
  }
  delete(parts) {
    const key = SparseCellStore.keyOf(parts);
    this.keyParts.delete(key);
    return this.cells.delete(key);
  }
  getOrCreate(parts, factory) {
    const key = SparseCellStore.keyOf(parts);
    if (!this.cells.has(key)) {
      this.cells.set(key, factory());
      this.keyParts.set(key, [...parts]);
    }
    return this.cells.get(key);
  }
  size() {
    return this.cells.size;
  }
  clear() {
    this.cells.clear();
    this.keyParts.clear();
  }
  entries() {
    const out = [];
    for (const [key, value] of this.cells) {
      out.push({ key: this.keyParts.get(key), value });
    }
    return out;
  }
  slice(fixed) {
    const out = [];
    for (const entry of this.entries()) {
      let match = true;
      for (const [index, value] of Object.entries(fixed)) {
        if (memberKey(entry.key[Number(index)]) !== memberKey(value)) {
          match = false;
          break;
        }
      }
      if (match) out.push(entry);
    }
    return out;
  }
  density(cardinalities) {
    const total = cardinalities.reduce((a, b) => a * Math.max(1, b), 1);
    return total === 0 ? 0 : this.cells.size / total;
  }
  byteEstimate() {
    let bytes = 0;
    for (const [key] of this.cells) bytes += key.length * 2 + 64;
    return bytes;
  }
}
export class DenseCellStore {
  constructor(cardinalities) {
    this.cardinalities = [...cardinalities];
    this.strides = [];
    let stride = 1;
    for (let i = cardinalities.length - 1; i >= 0; i--) {
      this.strides[i] = stride;
      stride *= Math.max(1, cardinalities[i]);
    }
    this.totalCells = stride;
    if (this.totalCells > 100_000_000) {
      throw new RangeError(`dense cube too large: ${this.totalCells} cells`);
    }
    this.values = new Array(this.totalCells).fill(null);
    this.occupancy = new BitSet(this.totalCells);
  }
  indexOf(coords) {
    if (coords.length !== this.cardinalities.length) {
      throw new RangeError("coordinate arity mismatch");
    }
    let index = 0;
    for (let i = 0; i < coords.length; i++) {
      if (coords[i] < 0 || coords[i] >= this.cardinalities[i]) {
        throw new RangeError(`coordinate ${i} out of range`);
      }
      index += coords[i] * this.strides[i];
    }
    return index;
  }
  coordsOf(index) {
    const coords = [];
    let remainder = index;
    for (let i = 0; i < this.cardinalities.length; i++) {
      coords.push(Math.floor(remainder / this.strides[i]));
      remainder %= this.strides[i];
    }
    return coords;
  }
  set(coords, value) {
    const index = this.indexOf(coords);
    this.values[index] = value;
    this.occupancy.set(index);
    return this;
  }
  get(coords) {
    return this.values[this.indexOf(coords)];
  }
  has(coords) {
    return this.occupancy.has(this.indexOf(coords));
  }
  delete(coords) {
    const index = this.indexOf(coords);
    this.values[index] = null;
    this.occupancy.clear(index);
    return true;
  }
  getOrCreate(coords, factory) {
    const index = this.indexOf(coords);
    if (!this.occupancy.has(index)) {
      this.values[index] = factory();
      this.occupancy.set(index);
    }
    return this.values[index];
  }
  size() {
    return this.occupancy.cardinality();
  }
  density() {
    return this.totalCells === 0 ? 0 : this.size() / this.totalCells;
  }
  entries() {
    const out = [];
    for (const index of this.occupancy.toArray()) {
      out.push({ key: this.coordsOf(index), value: this.values[index], index });
    }
    return out;
  }
  clear() {
    this.values.fill(null);
    this.occupancy = new BitSet(this.totalCells);
  }
  byteEstimate() {
    return this.totalCells * 8 + this.occupancy.byteSize();
  }
}
export function recommendStorage(cardinalities, expectedCells) {
  const total = cardinalities.reduce((a, b) => a * Math.max(1, b), 1);
  const density = total === 0 ? 0 : expectedCells / total;
  if (total > 50_000_000) {
    return { storage: "sparse", totalCells: total, density, reason: "dense array too large" };
  }
  if (density > 0.3) {
    return { storage: "dense", totalCells: total, density, reason: "high density favors dense MOLAP" };
  }
  if (density > 0.05 && total < 1_000_000) {
    return { storage: "dense", totalCells: total, density, reason: "small cube, dense is cache friendly" };
  }
  return { storage: "sparse", totalCells: total, density, reason: "low density favors sparse MOLAP" };
}
export class ColumnChunk {
  constructor(column, values = []) {
    this.column = column;
    this.values = [...values];
    this.encoder = null;
    this.codes = null;
    this.min = null;
    this.max = null;
    this.nullCount = 0;
    this.refreshStats();
  }
  refreshStats() {
    this.nullCount = this.values.filter((v) => v === null || v === undefined).length;
    const present = this.values.filter((v) => v !== null && v !== undefined);
    if (present.length && present.every((v) => typeof v === "number")) {
      this.min = Math.min(...present);
      this.max = Math.max(...present);
    } else {
      this.min = null;
      this.max = null;
    }
    return this;
  }
  append(value) {
    this.values.push(value);
    if (value === null || value === undefined) this.nullCount++;
    if (typeof value === "number") {
      this.min = this.min === null ? value : Math.min(this.min, value);
      this.max = this.max === null ? value : Math.max(this.max, value);
    }
    this.codes = null;
    return this;
  }
  encode() {
    this.encoder = new DictionaryEncoder();
    this.codes = this.encoder.encodeAll(this.values);
    return this;
  }
  distinctCount() {
    return new Set(this.values.map(memberKey)).size;
  }
  canPrune(predicate) {
    if (!predicate || this.min === null) return false;
    if (predicate.op === ">" && this.max <= predicate.value) return true;
    if (predicate.op === ">=" && this.max < predicate.value) return true;
    if (predicate.op === "<" && this.min >= predicate.value) return true;
    if (predicate.op === "<=" && this.min > predicate.value) return true;
    if (predicate.op === "=" && (predicate.value < this.min || predicate.value > this.max)) return true;
    return false;
  }
  byteEstimate() {
    if (this.codes && this.encoder) {
      return Math.ceil((this.codes.length * this.encoder.bitsNeeded()) / 8) + JSON.stringify(this.encoder.values).length;
    }
    return JSON.stringify(this.values).length;
  }
  toJSON() {
    return { column: this.column, values: this.values, min: this.min, max: this.max, nullCount: this.nullCount };
  }
  static fromJSON(json) {
    return new ColumnChunk(json.column, json.values);
  }
}
export class ChunkedTable {
  constructor(columns, chunkSize = 1024) {
    this.columns = [...columns];
    this.chunkSize = chunkSize;
    this.chunks = [];
    this.rowCount = 0;
  }
  appendRow(row) {
    if (this.chunks.length === 0 || this.chunks.at(-1)[0].values.length >= this.chunkSize) {
      this.chunks.push(this.columns.map((c) => new ColumnChunk(c)));
    }
    const chunk = this.chunks.at(-1);
    this.columns.forEach((column, i) => chunk[i].append(row[column] ?? null));
    this.rowCount++;
    return this;
  }
  appendRows(rows) {
    for (const row of rows) this.appendRow(row);
    return this;
  }
  toRows() {
    const rows = [];
    for (const chunk of this.chunks) {
      const length = chunk[0] ? chunk[0].values.length : 0;
      for (let i = 0; i < length; i++) {
        const row = {};
        this.columns.forEach((column, c) => {
          row[column] = chunk[c].values[i];
        });
        rows.push(row);
      }
    }
    return rows;
  }
  pruneChunks(predicates) {
    const kept = [];
    const pruned = [];
    this.chunks.forEach((chunk, index) => {
      let prune = false;
      for (const predicate of predicates) {
        const columnIndex = this.columns.indexOf(predicate.column);
        if (columnIndex >= 0 && chunk[columnIndex].canPrune(predicate)) prune = true;
      }
      (prune ? pruned : kept).push(index);
    });
    return { kept, pruned };
  }
  encodeAll() {
    for (const chunk of this.chunks) {
      for (const column of chunk) column.encode();
    }
    return this;
  }
  byteEstimate() {
    let bytes = 0;
    for (const chunk of this.chunks) {
      for (const column of chunk) bytes += column.byteEstimate();
    }
    return bytes;
  }
  stats() {
    return {
      columns: this.columns,
      rowCount: this.rowCount,
      chunkCount: this.chunks.length,
      chunkSize: this.chunkSize,
      bytes: this.byteEstimate(),
    };
  }
}
