export function assertBytes(value, name) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(name + " must be a Uint8Array");
  }
  return value;
}
export function assertString(value, name) {
  if (typeof value !== "string") {
    throw new TypeError(name + " must be a string");
  }
  return value;
}
export function utf8Encode(text) {
  assertString(text, "text");
  const out = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.codePointAt(i);
    if (code > 0xffff) {
      i++;
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6));
      out.push(0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12));
      out.push(0x80 | ((code >> 6) & 0x3f));
      out.push(0x80 | (code & 0x3f));
    } else {
      out.push(0xf0 | (code >> 18));
      out.push(0x80 | ((code >> 12) & 0x3f));
      out.push(0x80 | ((code >> 6) & 0x3f));
      out.push(0x80 | (code & 0x3f));
    }
  }
  return Uint8Array.from(out);
}
export function utf8Decode(bytes) {
  assertBytes(bytes, "bytes");
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const first = bytes[i];
    let code = 0;
    let extra = 0;
    if (first < 0x80) {
      code = first;
      extra = 0;
    } else if ((first & 0xe0) === 0xc0) {
      code = first & 0x1f;
      extra = 1;
    } else if ((first & 0xf0) === 0xe0) {
      code = first & 0x0f;
      extra = 2;
    } else if ((first & 0xf8) === 0xf0) {
      code = first & 0x07;
      extra = 3;
    } else {
      throw new Error("invalid utf8 leading byte at " + i);
    }
    if (i + extra >= bytes.length && extra > 0) {
      throw new Error("truncated utf8 sequence at " + i);
    }
    for (let j = 1; j <= extra; j++) {
      const cont = bytes[i + j];
      if ((cont & 0xc0) !== 0x80) {
        throw new Error("invalid utf8 continuation at " + (i + j));
      }
      code = (code << 6) | (cont & 0x3f);
    }
    out += String.fromCodePoint(code);
    i += extra + 1;
  }
  return out;
}
export function toBytes(value) {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (typeof value === "string") {
    return utf8Encode(value);
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value);
  }
  throw new TypeError("expected Uint8Array, string, or number array");
}
const HEX_DIGITS = "0123456789abcdef";
export function bytesToHex(bytes) {
  assertBytes(bytes, "bytes");
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += HEX_DIGITS[(bytes[i] >> 4) & 0x0f];
    out += HEX_DIGITS[bytes[i] & 0x0f];
  }
  return out;
}
export function hexToBytes(hex) {
  assertString(hex, "hex");
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0) {
    throw new Error("hex string must have even length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = HEX_DIGITS.indexOf(clean[i * 2]);
    const lo = HEX_DIGITS.indexOf(clean[i * 2 + 1]);
    if (hi < 0 || lo < 0) {
      throw new Error("invalid hex character at " + i * 2);
    }
    out[i] = (hi << 4) | lo;
  }
  return out;
}
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function bytesToBase64(bytes) {
  assertBytes(bytes, "bytes");
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    out += B64_ALPHABET[(a >> 2) & 0x3f];
    out += B64_ALPHABET[((a << 4) | (b >> 4)) & 0x3f];
    out += hasB ? B64_ALPHABET[((b << 2) | (c >> 6)) & 0x3f] : "=";
    out += hasC ? B64_ALPHABET[c & 0x3f] : "=";
  }
  return out;
}
export function base64ToBytes(text) {
  assertString(text, "base64");
  const clean = text.replace(/\s+/g, "");
  if (clean.length % 4 !== 0) {
    throw new Error("base64 length must be a multiple of 4");
  }
  const out = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    const vals = [];
    let padding = 0;
    for (let j = 0; j < 4; j++) {
      if (chunk[j] === "=") {
        vals.push(0);
        padding++;
      } else {
        const v = B64_ALPHABET.indexOf(chunk[j]);
        if (v < 0) {
          throw new Error("invalid base64 character: " + chunk[j]);
        }
        vals.push(v);
      }
    }
    out.push(((vals[0] << 2) | (vals[1] >> 4)) & 0xff);
    if (padding < 2) {
      out.push(((vals[1] << 4) | (vals[2] >> 2)) & 0xff);
    }
    if (padding < 1) {
      out.push(((vals[2] << 6) | vals[3]) & 0xff);
    }
  }
  return Uint8Array.from(out);
}
export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
export function base64UrlToBytes(text) {
  assertString(text, "base64url");
  let clean = text.replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4 !== 0) {
    clean += "=";
  }
  return base64ToBytes(clean);
}
export function concatBytes(...parts) {
  let total = 0;
  for (const part of parts) {
    assertBytes(part, "part");
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export function xorBytes(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  if (a.length !== b.length) {
    throw new Error("xorBytes requires equal lengths");
  }
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}
export function constantTimeEqual(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = i < a.length ? a[i] : 0;
    const bv = i < b.length ? b[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}
export function cloneBytes(bytes) {
  assertBytes(bytes, "bytes");
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  return out;
}
export function wipeBytes(bytes) {
  if (bytes instanceof Uint8Array) {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = 0;
    }
  }
  return bytes;
}
export function readU32BE(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}
export function writeU32BE(out, offset, value) {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
  return out;
}
export function readU32LE(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}
export function writeU32LE(out, offset, value) {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
  return out;
}
export function u32BEBytes(value) {
  const out = new Uint8Array(4);
  writeU32BE(out, 0, value >>> 0);
  return out;
}
export function u32LEBytes(value) {
  const out = new Uint8Array(4);
  writeU32LE(out, 0, value >>> 0);
  return out;
}
export function u64BEBytes(value) {
  let v = BigInt(value);
  const out = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}
export function u64LEBytes(value) {
  let v = BigInt(value);
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}
export function rotateRight32(value, bits) {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}
export function rotateLeft32(value, bits) {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}
let fallbackState = (Date.now() ^ 0x9e3779b9) >>> 0;
export function insecureFallbackBytes(length) {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    fallbackState ^= fallbackState << 13;
    fallbackState ^= fallbackState >>> 17;
    fallbackState ^= fallbackState << 5;
    fallbackState = fallbackState >>> 0;
    out[i] = fallbackState & 0xff;
  }
  return out;
}
export function randomBytes(length, rng) {
  if (!Number.isInteger(length) || length < 0) {
    throw new Error("length must be a non-negative integer");
  }
  if (typeof rng === "function") {
    const produced = rng(length);
    assertBytes(produced, "rng output");
    if (produced.length !== length) {
      throw new Error("rng returned wrong length");
    }
    return cloneBytes(produced);
  }
  const out = new Uint8Array(length);
  const cryptoObject = globalThis.crypto;
  if (cryptoObject && typeof cryptoObject.getRandomValues === "function") {
    let offset = 0;
    while (offset < length) {
      const chunk = Math.min(65536, length - offset);
      cryptoObject.getRandomValues(out.subarray(offset, offset + chunk));
      offset += chunk;
    }
    return out;
  }
  return insecureFallbackBytes(length);
}
export function makeSeededRng(seedBytes) {
  assertBytes(seedBytes, "seed");
  if (seedBytes.length === 0) {
    throw new Error("seed must not be empty");
  }
  let state = 0x811c9dc5;
  for (let i = 0; i < seedBytes.length; i++) {
    state ^= seedBytes[i];
    state = Math.imul(state, 0x01000193) >>> 0;
  }
  let counter = 0;
  return function seededRng(length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      state = (state + counter) >>> 0;
      counter++;
      out[i] = (state >>> 24) & 0xff;
    }
    return out;
  };
}
export function randomIntBelow(bound, rng) {
  if (!Number.isInteger(bound) || bound <= 0) {
    throw new Error("bound must be a positive integer");
  }
  if (bound === 1) {
    return 0;
  }
  const bits = Math.ceil(Math.log2(bound));
  const byteCount = Math.max(1, Math.ceil(bits / 8));
  const maxValue = 2 ** (byteCount * 8);
  const limit = Math.floor(maxValue / bound) * bound;
  for (;;) {
    const bytes = randomBytes(byteCount, rng);
    let value = 0;
    for (let i = 0; i < byteCount; i++) {
      value = value * 256 + bytes[i];
    }
    if (value < limit) {
      return value % bound;
    }
  }
}
export function shuffleArray(items, rng) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomIntBelow(i + 1, rng);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}
export function newId(rng) {
  const bytes = randomBytes(16, rng);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}
export function isValidId(text) {
  return typeof text === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(text);
}
export function maskSecret(text, visible) {
  assertString(text, "text");
  const keep = visible === undefined ? 2 : visible;
  if (text.length <= keep * 2) {
    return "*".repeat(Math.max(4, text.length));
  }
  return text.slice(0, keep) + "*".repeat(text.length - keep * 2) + text.slice(text.length - keep);
}
