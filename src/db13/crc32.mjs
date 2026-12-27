const TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  TABLE[n] = c >>> 0;
}
export function crc32(data, seed = 0) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export class Crc32Stream {
  constructor() { this.crc = 0xffffffff; this.length = 0; }
  update(data) {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    let crc = this.crc;
    for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    this.crc = crc >>> 0;
    this.length += bytes.length;
    return this;
  }
  digest() { return (this.crc ^ 0xffffffff) >>> 0; }
  reset() { this.crc = 0xffffffff; this.length = 0; return this; }
}
export function crc32Hex(data) { return crc32(data).toString(16).padStart(8, "0"); }
export function verifyCrc(data, expected) { return crc32(data) === (expected >>> 0); }
export function combineCrc(parts) {
  const s = new Crc32Stream();
  for (const p of parts) s.update(p);
  return s.digest();
}
