import { ByteReader, ByteWriter } from "./encoding.mjs";
import { hashPair } from "./crc32.mjs";
const BLOOM_MAGIC = 0x626c6f6f;
export function optimalHashCount(bitsPerKey) {
  const k = Math.round(bitsPerKey * Math.LN2);
  return Math.max(1, Math.min(30, k));
}
export function expectedFalsePositiveRate(bitsPerKey, hashCount) {
  return Math.pow(1 - Math.exp(-hashCount / bitsPerKey), hashCount);
}
export class BloomFilter {
  #bits;
  #hashCount;
  #insertions = 0;
  constructor(bitCount, hashCount) {
    if (!Number.isInteger(bitCount) || bitCount <= 0) {
      throw new RangeError("bloom bitCount must be a positive integer");
    }
    this.#bits = Buffer.alloc(Math.ceil(bitCount / 8));
    this.#bitCount = bitCount;
    this.#hashCount = hashCount;
  }
  #bitCount;
  static forCapacity(expectedKeys, bitsPerKey = 10) {
    const keys = Math.max(1, expectedKeys);
    const bitCount = Math.max(64, Math.ceil(keys * bitsPerKey));
    return new BloomFilter(bitCount, optimalHashCount(bitsPerKey));
  }
  static fromKeys(keys, bitsPerKey = 10) {
    const filter = BloomFilter.forCapacity(keys.length, bitsPerKey);
    for (const key of keys) filter.add(key);
    return filter;
  }
  get bitCount() {
    return this.#bitCount;
  }
  get hashCount() {
    return this.#hashCount;
  }
  get insertions() {
    return this.#insertions;
  }
  get byteLength() {
    return this.#bits.length;
  }
  #positions(key) {
    const buffer = Buffer.isBuffer(key) ? key : Buffer.from(key, "utf8");
    const [h1, h2] = hashPair(buffer);
    const positions = new Array(this.#hashCount);
    for (let i = 0; i < this.#hashCount; i++) {
      positions[i] = ((h1 + Math.imul(i, h2)) >>> 0) % this.#bitCount;
    }
    return positions;
  }
  add(key) {
    for (const position of this.#positions(key)) {
      this.#bits[position >> 3] |= 1 << (position & 7);
    }
    this.#insertions++;
    return this;
  }
  mayContain(key) {
    for (const position of this.#positions(key)) {
      if ((this.#bits[position >> 3] & (1 << (position & 7))) === 0) {
        return false;
      }
    }
    return true;
  }
  setBitCount() {
    let count = 0;
    for (const byte of this.#bits) {
      let value = byte;
      while (value !== 0) {
        count += value & 1;
        value >>= 1;
      }
    }
    return count;
  }
  fillRatio() {
    return this.setBitCount() / this.#bitCount;
  }
  estimatedCardinality() {
    const set = this.setBitCount();
    if (set === 0) return 0;
    if (set >= this.#bitCount) return Number.POSITIVE_INFINITY;
    return Math.round(
      -(this.#bitCount / this.#hashCount) * Math.log(1 - set / this.#bitCount),
    );
  }
  union(other) {
    if (other.#bitCount !== this.#bitCount || other.#hashCount !== this.#hashCount) {
      throw new TypeError("cannot union bloom filters with different shapes");
    }
    const merged = new BloomFilter(this.#bitCount, this.#hashCount);
    for (let i = 0; i < this.#bits.length; i++) {
      merged.#bits[i] = this.#bits[i] | other.#bits[i];
    }
    merged.#insertions = this.#insertions + other.#insertions;
    return merged;
  }
  serialize() {
    const writer = new ByteWriter();
    writer.fixed32(BLOOM_MAGIC);
    writer.varint(this.#bitCount);
    writer.varint(this.#hashCount);
    writer.varint(this.#insertions);
    writer.raw(this.#bits);
    return writer.finish();
  }
  static deserialize(buffer) {
    const reader = new ByteReader(buffer);
    const magic = reader.fixed32();
    if (magic !== BLOOM_MAGIC) throw new RangeError("bad bloom filter magic");
    const bitCount = reader.varint();
    const hashCount = reader.varint();
    const insertions = reader.varint();
    const filter = new BloomFilter(bitCount, hashCount);
    const bits = reader.raw(filter.#bits.length);
    bits.copy(filter.#bits);
    filter.#insertions = insertions;
    if (!reader.exhausted) throw new RangeError("trailing bytes in bloom filter");
    return filter;
  }
}
export class BloomBuilder {
  #keys = [];
  #prefixes = new Set();
  #bitsPerKey;
  #prefixLength;
  constructor(bitsPerKey = 10, prefixLength = 0) {
    this.#bitsPerKey = bitsPerKey;
    this.#prefixLength = prefixLength;
  }
  add(key) {
    this.#keys.push(key);
    if (this.#prefixLength > 0 && key.length >= this.#prefixLength) {
      this.#prefixes.add(key.slice(0, this.#prefixLength));
    }
    return this;
  }
  get keyCount() {
    return this.#keys.length;
  }
  get prefixCount() {
    return this.#prefixes.size;
  }
  finish() {
    const total = this.#keys.length + this.#prefixes.size;
    const filter = BloomFilter.forCapacity(total, this.#bitsPerKey);
    for (const key of this.#keys) filter.add(key);
    for (const prefix of this.#prefixes) filter.add(prefix);
    return filter;
  }
}
