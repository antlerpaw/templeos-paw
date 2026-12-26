const POLYNOMIAL = 0xedb88320;
const TABLE = buildTable();
function buildTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? POLYNOMIAL ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}
export function crc32(buffer, seed = 0) {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buffer.length; i++) {
    crc = TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function crc32Update(state, buffer) {
  let crc = state >>> 0;
  for (let i = 0; i < buffer.length; i++) {
    crc = TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}
export function crc32Start() {
  return 0xffffffff;
}
export function crc32Finish(state) {
  return (state ^ 0xffffffff) >>> 0;
}
export function maskCrc(crc) {
  const rotated = ((crc >>> 15) | (crc << 17)) >>> 0;
  return (rotated + 0xa282ead8) >>> 0;
}
export function unmaskCrc(masked) {
  const rotated = (masked - 0xa282ead8) >>> 0;
  return ((rotated >>> 17) | (rotated << 15)) >>> 0;
}
export function crc32OfString(text) {
  return crc32(Buffer.from(text, "utf8"));
}
export function crc32Hex(buffer) {
  return crc32(buffer).toString(16).padStart(8, "0");
}
export class Crc32Stream {
  #state = crc32Start();
  #bytes = 0;
  update(chunk) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.#state = crc32Update(this.#state, buffer);
    this.#bytes += buffer.length;
    return this;
  }
  digest() {
    return crc32Finish(this.#state);
  }
  maskedDigest() {
    return maskCrc(this.digest());
  }
  get bytesHashed() {
    return this.#bytes;
  }
  reset() {
    this.#state = crc32Start();
    this.#bytes = 0;
    return this;
  }
  clone() {
    const copy = new Crc32Stream();
    copy.#state = this.#state;
    copy.#bytes = this.#bytes;
    return copy;
  }
}
export function verifyCrc(buffer, expected) {
  return crc32(buffer) === (expected >>> 0);
}
export function verifyMaskedCrc(buffer, expectedMasked) {
  return maskCrc(crc32(buffer)) === (expectedMasked >>> 0);
}
export function fnv1a32(buffer, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < buffer.length; i++) {
    hash ^= buffer[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function murmur3Finalizer(hash) {
  let h = hash >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}
export function hash32(buffer, seed = 0) {
  let h = (seed ^ buffer.length) >>> 0;
  let i = 0;
  while (i + 4 <= buffer.length) {
    const word = buffer.readUInt32LE(i);
    h = Math.imul(h ^ word, 0x5bd1e995) >>> 0;
    h ^= h >>> 15;
    i += 4;
  }
  let tail = 0;
  let shift = 0;
  while (i < buffer.length) {
    tail |= buffer[i] << shift;
    shift += 8;
    i++;
  }
  if (shift > 0) {
    h = Math.imul(h ^ tail, 0x5bd1e995) >>> 0;
    h ^= h >>> 13;
  }
  return murmur3Finalizer(h);
}
export function hashPair(buffer) {
  const first = hash32(buffer, 0x9747b28c);
  const second = hash32(buffer, 0x5bd1e995) | 1;
  return [first, second >>> 0];
}
