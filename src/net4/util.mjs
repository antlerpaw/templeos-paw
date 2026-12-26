export class Net4Error extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "Net4Error";
    this.code = code;
    this.details = details;
  }
}
export function fail(code, message, details) {
  throw new Net4Error(code, message, details);
}
export function assert(cond, code, message, details) {
  if (!cond) fail(code, message, details);
  return cond;
}
export function isBytes(v) {
  return v instanceof Uint8Array;
}
export function toBytes(v) {
  if (v instanceof Uint8Array) return new Uint8Array(v);
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v)) return Uint8Array.from(v.map((x) => x & 255));
  if (typeof v === "string") return new TextEncoder().encode(v);
  fail("BAD_BYTES", "expected bytes, string, array or ArrayBuffer");
}
export function concatBytes(parts) {
  let total = 0;
  const list = parts.map((p) => toBytes(p));
  for (const p of list) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of list) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}
export function bytesEqual(a, b) {
  const x = toBytes(a);
  const y = toBytes(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
export function timingSafeEqual(a, b) {
  return bytesEqual(a, b);
}
export function xorBytes(a, b) {
  const x = toBytes(a);
  const y = toBytes(b);
  const n = Math.min(x.length, y.length);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = x[i] ^ y[i];
  return out;
}
export function hexEncode(bytes) {
  return [...toBytes(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function hexDecode(text) {
  assert(typeof text === "string", "BAD_HEX", "hex must be string");
  const clean = text.replace(/[\s:_-]/g, "");
  assert(clean.length % 2 === 0, "BAD_HEX", "hex length must be even");
  assert(/^[0-9a-fA-F]*$/.test(clean), "BAD_HEX", "invalid hex character");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function base64Encode(bytes) {
  const b = toBytes(bytes);
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const a = b[i];
    const c = i + 1 < b.length ? b[i + 1] : 0;
    const d = i + 2 < b.length ? b[i + 2] : 0;
    const n = (a << 16) | (c << 8) | d;
    out += B64[(n >> 18) & 63];
    out += B64[(n >> 12) & 63];
    out += i + 1 < b.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < b.length ? B64[n & 63] : "=";
  }
  return out;
}
export function base64Decode(text) {
  assert(typeof text === "string", "BAD_B64", "base64 must be string");
  const clean = text.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
  assert(clean.length % 4 === 0, "BAD_B64", "base64 length must be multiple of 4");
  const rev = new Map([...B64].map((c, i) => [c, i]));
  const out = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    const pad = chunk.endsWith("==") ? 2 : chunk.endsWith("=") ? 1 : 0;
    let n = 0;
    for (let j = 0; j < 4; j++) {
      const ch = chunk[j];
      if (ch === "=") n <<= 6;
      else {
        assert(rev.has(ch), "BAD_B64", "invalid base64 character", { ch });
        n = (n << 6) | rev.get(ch);
      }
    }
    out.push((n >> 16) & 255);
    if (pad < 2) out.push((n >> 8) & 255);
    if (pad < 1) out.push(n & 255);
  }
  return Uint8Array.from(out);
}
export function utf8(text) {
  return new TextEncoder().encode(String(text));
}
export function fromUtf8(bytes) {
  return new TextDecoder().decode(toBytes(bytes));
}
export function u16be(v) {
  return Uint8Array.from([(v >>> 8) & 255, v & 255]);
}
export function u32be(v) {
  return Uint8Array.from([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
}
export function u64be(v) {
  let x = BigInt(v);
  const out = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(x & 255n);
    x >>= 8n;
  }
  return out;
}
export function readU16be(b, off = 0) {
  assert(off + 2 <= b.length, "TRUNCATED", "u16 out of range");
  return ((b[off] << 8) | b[off + 1]) >>> 0;
}
export function readU32be(b, off = 0) {
  assert(off + 4 <= b.length, "TRUNCATED", "u32 out of range");
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}
export function readU64be(b, off = 0) {
  assert(off + 8 <= b.length, "TRUNCATED", "u64 out of range");
  let x = 0n;
  for (let i = 0; i < 8; i++) x = (x << 8n) | BigInt(b[off + i]);
  return x;
}
export function writeU16be(b, off, v) {
  b[off] = (v >>> 8) & 255;
  b[off + 1] = v & 255;
}
export function writeU32be(b, off, v) {
  b[off] = (v >>> 24) & 255;
  b[off + 1] = (v >>> 16) & 255;
  b[off + 2] = (v >>> 8) & 255;
  b[off + 3] = v & 255;
}
export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function mean(values) {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}
export class DeterministicRandom {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 0x9e3779b9;
    this.counter = 0;
  }
  nextU32() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.counter++;
    return this.state;
  }
  nextFloat() {
    return this.nextU32() / 4294967296;
  }
  int(min, max) {
    assert(max >= min, "BAD_RANGE", "max < min");
    return min + (this.nextU32() % (max - min + 1));
  }
  bytes(n) {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 4) {
      const v = this.nextU32();
      for (let j = 0; j < 4 && i + j < n; j++) out[i + j] = (v >>> (j * 8)) & 255;
    }
    return out;
  }
  token(n = 16) {
    const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let out = "";
    for (let i = 0; i < n; i++) out += alphabet[this.nextU32() % alphabet.length];
    return out;
  }
  shuffle(list) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.nextU32() % (i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  pick(list) {
    assert(list.length > 0, "EMPTY_PICK", "cannot pick from empty list");
    return list[this.nextU32() % list.length];
  }
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(bytes, init = 0xffffffff) {
  const b = toBytes(bytes);
  let c = init >>> 0;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}
function rotl(x, n) {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
export function sha256(input) {
  const msg = toBytes(input);
  const bitLen = BigInt(msg.length) * 8n;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  padded.set(u64be(bitLen), paddedLen - 8);
  let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  for (let chunk = 0; chunk < paddedLen; chunk += 64) {
    for (let i = 0; i < 16; i++) w[i] = readU32be(padded, chunk + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h = h.map((v, i) => (v + [a, b, c, d, e, f, g, hh][i]) >>> 0);
  }
  const out = new Uint8Array(32);
  h.forEach((v, i) => writeU32be(out, i * 4, v));
  return out;
}
export function sha1(input) {
  const msg = toBytes(input);
  const bitLen = BigInt(msg.length) * 8n;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  padded.set(u64be(bitLen), paddedLen - 8);
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  for (let chunk = 0; chunk < paddedLen; chunk += 64) {
    for (let i = 0; i < 16; i++) w[i] = readU32be(padded, chunk + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      let f;
      let k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const tmp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = tmp;
    }
    h = h.map((v, i) => (v + [a, b, c, d, e][i]) >>> 0);
  }
  const out = new Uint8Array(20);
  h.forEach((v, i) => writeU32be(out, i * 4, v));
  return out;
}
export function hmac(hashFn, blockSize, key, data) {
  let k = toBytes(key);
  if (k.length > blockSize) k = hashFn(k);
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(k);
  const innerPad = paddedKey.map((b) => b ^ 0x36);
  const outerPad = paddedKey.map((b) => b ^ 0x5c);
  return hashFn(concatBytes([outerPad, hashFn(concatBytes([innerPad, toBytes(data)]))]));
}
export function hmacSha256(key, data) {
  return hmac(sha256, 64, key, data);
}
export function hmacSha1(key, data) {
  return hmac(sha1, 64, key, data);
}
export function hkdfExpand(prk, info, length) {
  const out = [];
  let previous = new Uint8Array(0);
  let counter = 1;
  while (out.length * 32 < length) {
    previous = hmacSha256(prk, concatBytes([previous, toBytes(info), Uint8Array.from([counter])]));
    out.push(previous);
    counter++;
    assert(counter < 256, "HKDF_TOO_LONG", "hkdf output too long");
  }
  return concatBytes(out).slice(0, length);
}
export function hkdf(ikm, salt, info, length) {
  const actualSalt = salt && toBytes(salt).length ? toBytes(salt) : new Uint8Array(32);
  const prk = hmacSha256(actualSalt, toBytes(ikm));
  return hkdfExpand(prk, info, length);
}
export function prfExpand(secret, label, seed, length) {
  const labelSeed = concatBytes([utf8(label), toBytes(seed)]);
  let a = hmacSha256(secret, labelSeed);
  const chunks = [];
  let total = 0;
  while (total < length) {
    const chunk = hmacSha256(secret, concatBytes([a, labelSeed]));
    chunks.push(chunk);
    total += chunk.length;
    a = hmacSha256(secret, a);
  }
  return concatBytes(chunks).slice(0, length);
}
function quarterRound(state, a, b, c, d) {
  state[a] = (state[a] + state[b]) >>> 0; state[d] ^= state[a]; state[d] = rotl(state[d], 16);
  state[c] = (state[c] + state[d]) >>> 0; state[b] ^= state[c]; state[b] = rotl(state[b], 12);
  state[a] = (state[a] + state[b]) >>> 0; state[d] ^= state[a]; state[d] = rotl(state[d], 8);
  state[c] = (state[c] + state[d]) >>> 0; state[b] ^= state[c]; state[b] = rotl(state[b], 7);
}
export function chacha20Block(key, nonce, counter = 0) {
  const k = toBytes(key);
  const n = toBytes(nonce);
  assert(k.length === 32, "BAD_KEY", "chacha20 key must be 32 bytes");
  assert(n.length === 12, "BAD_NONCE", "chacha20 nonce must be 12 bytes");
  const constants = utf8("expand 32-byte k");
  const state = new Uint32Array(16);
  const readLe = (b, off) => (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
  for (let i = 0; i < 4; i++) state[i] = readLe(constants, i * 4);
  for (let i = 0; i < 8; i++) state[4 + i] = readLe(k, i * 4);
  state[12] = counter >>> 0;
  for (let i = 0; i < 3; i++) state[13 + i] = readLe(n, i * 4);
  const working = new Uint32Array(state);
  for (let round = 0; round < 10; round++) {
    quarterRound(working, 0, 4, 8, 12);
    quarterRound(working, 1, 5, 9, 13);
    quarterRound(working, 2, 6, 10, 14);
    quarterRound(working, 3, 7, 11, 15);
    quarterRound(working, 0, 5, 10, 15);
    quarterRound(working, 1, 6, 11, 12);
    quarterRound(working, 2, 7, 8, 13);
    quarterRound(working, 3, 4, 9, 14);
  }
  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    const v = (working[i] + state[i]) >>> 0;
    out[i * 4] = v & 255;
    out[i * 4 + 1] = (v >>> 8) & 255;
    out[i * 4 + 2] = (v >>> 16) & 255;
    out[i * 4 + 3] = (v >>> 24) & 255;
  }
  return out;
}
export function chacha20(key, nonce, data, counter = 0) {
  const input = toBytes(data);
  const out = new Uint8Array(input.length);
  let blockCounter = counter >>> 0;
  for (let off = 0; off < input.length; off += 64) {
    const stream = chacha20Block(key, nonce, blockCounter);
    blockCounter = (blockCounter + 1) >>> 0;
    const n = Math.min(64, input.length - off);
    for (let i = 0; i < n; i++) out[off + i] = input[off + i] ^ stream[i];
  }
  return out;
}
export function parseIpv4(text) {
  assert(typeof text === "string", "BAD_IP", "ipv4 must be string");
  const parts = text.trim().split(".");
  assert(parts.length === 4, "BAD_IP", "ipv4 needs 4 octets", { text });
  const out = new Uint8Array(4);
  parts.forEach((part, i) => {
    assert(/^(0|[1-9][0-9]*)$/.test(part), "BAD_IP", "bad ipv4 octet", { part });
    const value = Number(part);
    assert(value >= 0 && value <= 255, "BAD_IP", "ipv4 octet out of range");
    out[i] = value;
  });
  return out;
}
export function formatIpv4(bytes) {
  const b = toBytes(bytes);
  assert(b.length === 4, "BAD_IP", "ipv4 bytes must be 4");
  return [...b].join(".");
}
export function parseIpv6(text) {
  assert(typeof text === "string", "BAD_IP", "ipv6 must be string");
  let input = text.trim().toLowerCase();
  if (input.startsWith("[") && input.endsWith("]")) input = input.slice(1, -1);
  const zoneIndex = input.indexOf("%");
  if (zoneIndex >= 0) input = input.slice(0, zoneIndex);
  let v4Tail = null;
  if (input.includes(".")) {
    const lastColon = input.lastIndexOf(":");
    assert(lastColon >= 0, "BAD_IP", "bad ipv6 ipv4 tail");
    v4Tail = parseIpv4(input.slice(lastColon + 1));
    input = input.slice(0, lastColon + 1) + "0:0";
  }
  const halves = input.split("::");
  assert(halves.length <= 2, "BAD_IP", "ipv6 has multiple ::");
  const parseGroups = (s) => {
    if (!s) return [];
    return s.split(":").filter((x) => x.length > 0).map((g) => {
      assert(/^[0-9a-f]{1,4}$/.test(g), "BAD_IP", "bad ipv6 group", { g });
      return parseInt(g, 16);
    });
  };
  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  let groups;
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    assert(missing >= 1, "BAD_IP", "ipv6 :: compresses nothing");
    groups = [...left, ...Array(missing).fill(0), ...right];
  } else {
    groups = left;
    assert(groups.length === 8, "BAD_IP", "ipv6 needs 8 groups without ::");
  }
  const out = new Uint8Array(16);
  groups.forEach((g, i) => writeU16be(out, i * 2, g));
  if (v4Tail) out.set(v4Tail, 12);
  return out;
}
export function formatIpv6(bytes) {
  const b = toBytes(bytes);
  assert(b.length === 16, "BAD_IP", "ipv6 bytes must be 16");
  const groups = [];
  for (let i = 0; i < 8; i++) groups.push(readU16be(b, i * 2));
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart < 0) curStart = i;
      curLen++;
      if (curLen > bestLen) { bestLen = curLen; bestStart = curStart; }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) return groups.map((g) => g.toString(16)).join(":");
  const left = groups.slice(0, bestStart).map((g) => g.toString(16)).join(":");
  const right = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(":");
  return `${left}::${right}`;
}
export function parseIp(text) {
  const clean = String(text).trim();
  if (clean.includes(":")) return { family: 6, bytes: parseIpv6(clean), text: formatIpv6(parseIpv6(clean)) };
  return { family: 4, bytes: parseIpv4(clean), text: formatIpv4(parseIpv4(clean)) };
}
export function isPrivateIp(text) {
  try {
    const ip = parseIp(text);
    if (ip.family === 4) {
      const [a, b] = ip.bytes;
      return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0;
    }
    const b = ip.bytes;
    return (b[0] & 0xfe) === 0xfc || (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) || bytesEqual(b, new Uint8Array(16)) || (b[15] === 1 && b.slice(0, 15).every((x) => x === 0));
  } catch {
    return false;
  }
}
export function seqDiff16(a, b) {
  let diff = (a - b) & 0xffff;
  if (diff >= 0x8000) diff -= 0x10000;
  return diff;
}
export function seqDiff32(a, b) {
  let diff = (a - b) >>> 0;
  if (diff >= 0x80000000) diff -= 0x100000000;
  return diff;
}
export class Emitter {
  constructor() {
    this.listeners = new Map();
  }
  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.off(event, fn);
  }
  off(event, fn) {
    const set = this.listeners.get(event);
    if (set) set.delete(fn);
  }
  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return 0;
    let count = 0;
    for (const fn of [...set]) {
      fn(payload);
      count++;
    }
    return count;
  }
}
export function fingerprintSha256(bytes) {
  const digest = sha256(bytes);
  return [...digest].map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(":");
}
export function parseFingerprint(text) {
  const clean = String(text).trim().replace(/\s+/g, "");
  const bytes = hexDecode(clean);
  assert(bytes.length === 32, "BAD_FINGERPRINT", "sha-256 fingerprint must be 32 bytes");
  return bytes;
}
const MD5_S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
const MD5_K = Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*4294967296)>>>0);
export function md5(input) {
  const msg = toBytes(input);
  const bitLen = BigInt(msg.length) * 8n;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  for (let i = 0; i < 8; i++) padded[paddedLen - 8 + i] = Number((bitLen >> BigInt(i * 8)) & 255n);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const readLe = (b, off) => (b[off] | (b[off+1]<<8) | (b[off+2]<<16) | (b[off+3]<<24)) >>> 0;
  for (let chunk = 0; chunk < paddedLen; chunk += 64) {
    const m = Array.from({length:16},(_,i)=>readLe(padded, chunk+i*4));
    let a=a0,b=b0,c=c0,d=d0;
    for (let i=0;i<64;i++) {
      let f,g;
      if (i<16){ f=(b&c)|(~b&d); g=i; }
      else if (i<32){ f=(d&b)|(~d&c); g=(5*i+1)%16; }
      else if (i<48){ f=b^c^d; g=(3*i+5)%16; }
      else { f=c^(b|~d); g=(7*i)%16; }
      const tmp=d; d=c; c=b;
      const sum=(a+f+MD5_K[i]+m[g])>>>0;
      b=(b+rotl(sum,MD5_S[i]))>>>0; a=tmp;
    }
    a0=(a0+a)>>>0; b0=(b0+b)>>>0; c0=(c0+c)>>>0; d0=(d0+d)>>>0;
  }
  const out=new Uint8Array(16);
  [a0,b0,c0,d0].forEach((v,i)=>{ out[i*4]=v&255; out[i*4+1]=(v>>>8)&255; out[i*4+2]=(v>>>16)&255; out[i*4+3]=(v>>>24)&255; });
  return out;
}
