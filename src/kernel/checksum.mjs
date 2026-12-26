// Checksums and canonical serialization. Journal records and snapshots are
// only trusted after their checksum verifies, so these must be deterministic
// across processes: no Date, no key-order dependence, no locale.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function toBytes(data) {
  if (typeof data === "string") return encoder.encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw new TypeError(`cannot convert ${typeof data} to bytes`);
}
export function bytesToString(bytes) { return decoder.decode(toBytes(bytes)); }
export function crc32(data, seed = 0) {
  const bytes = toBytes(data);
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function fnv1a32(data, seed = 0x811c9dc5) {
  const bytes = toBytes(data);
  let hash = seed >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function fnv1a64(data) {
  const bytes = toBytes(data);
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = (1n << 64n) - 1n;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]);
    hash = (hash * prime) & mask;
  }
  return hash;
}
export function adler32(data) {
  const bytes = toBytes(data);
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
// Two independent hashes: a torn write that fools CRC32 by chance is very
// unlikely to also fool FNV-1a over the same bytes.
export function checksum(data) {
  const bytes = toBytes(data);
  return { crc32: crc32(bytes), fnv1a: fnv1a32(bytes), length: bytes.length };
}
export function checksumHex(data) {
  const c = checksum(data);
  return `${c.crc32.toString(16).padStart(8, "0")}.${c.fnv1a.toString(16).padStart(8, "0")}.${c.length}`;
}
export function verifyChecksum(data, expected) {
  if (!expected || typeof expected !== "object") return false;
  const actual = checksum(data);
  return actual.crc32 === expected.crc32 && actual.fnv1a === expected.fnv1a && actual.length === expected.length;
}
export function verifyChecksumHex(data, hex) {
  return typeof hex === "string" && checksumHex(data) === hex;
}
// Canonical JSON: object keys sorted recursively, undefined dropped like
// JSON, BigInt tagged, Uint8Array tagged as base64. Two structurally equal
// states always canonicalize to the same string.
export function canonicalStringify(value) {
  if (value === null) return "null";
  if (value === undefined) return undefined;
  const t = typeof value;
  if (t === "number") {
    if (!Number.isFinite(value)) throw new TypeError("non-finite number is not serializable");
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (t === "boolean") return value ? "true" : "false";
  if (t === "string") return JSON.stringify(value);
  if (t === "bigint") return JSON.stringify({ $bigint: value.toString() });
  if (value instanceof Uint8Array) return JSON.stringify({ $bytes: bytesToBase64(value) });
  if (value instanceof Date) return JSON.stringify({ $date: value.toISOString() });
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalStringify(v) ?? "null").join(",")}]`;
  }
  if (t === "object") {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined && typeof value[k] !== "function").sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(",")}}`;
  }
  throw new TypeError(`value of type ${t} is not serializable`);
}
export function canonicalParse(text) {
  return revive(JSON.parse(text));
}
function revive(value) {
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "$bigint") return BigInt(value.$bigint);
    if (keys.length === 1 && keys[0] === "$bytes") return base64ToBytes(value.$bytes);
    if (keys.length === 1 && keys[0] === "$date") return new Date(value.$date);
    const out = {};
    for (const k of keys) out[k] = revive(value[k]);
    return out;
  }
  return value;
}
export function bytesToBase64(bytes) {
  const b = toBytes(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < b.length; i += chunk) binary += String.fromCharCode(...b.subarray(i, i + chunk));
  return btoa(binary);
}
export function base64ToBytes(b64) {
  if (typeof b64 !== "string") throw new TypeError("base64 input must be a string");
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
export function objectChecksum(value) { return checksum(canonicalStringify(value)); }
export function objectChecksumHex(value) { return checksumHex(canonicalStringify(value)); }
export function verifyObjectChecksum(value, expected) {
  return verifyChecksum(canonicalStringify(value), expected);
}
// Salted iterated hash for demo credentials inside the toy OS. Not a
// substitute for a real KDF; the kernel has no real secrets to protect.
export function hashPassword(password, salt, iterations = 4096) {
  let acc = `${salt}\0${password}`;
  for (let i = 0; i < iterations; i++) acc = `${fnv1a64(acc).toString(16)}:${crc32(acc).toString(16)}:${salt}`;
  return acc;
}
export function timingSafeEqual(a, b) {
  const ba = toBytes(String(a)), bb = toBytes(String(b));
  let diff = ba.length ^ bb.length;
  const len = Math.max(ba.length, bb.length);
  for (let i = 0; i < len; i++) diff |= (ba[i % Math.max(ba.length, 1)] ?? 0) ^ (bb[i % Math.max(bb.length, 1)] ?? 0);
  return diff === 0 && ba.length === bb.length;
}
export function rollingChecksumWindow(data, windowSize) {
  const bytes = toBytes(data);
  if (!Number.isInteger(windowSize) || windowSize <= 0) throw new TypeError("windowSize must be a positive integer");
  const out = [];
  for (let i = 0; i + windowSize <= bytes.length; i++) out.push(crc32(bytes.subarray(i, i + windowSize)));
  return out;
}
