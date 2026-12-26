const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function fnv1a(bytes) {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
export function textToBytes(text) {
  return new TextEncoder().encode(text);
}
export function bytesToText(bytes) {
  return new TextDecoder().decode(bytes);
}
export function bytesToBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}
export function base64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export function compressLZ(input) {
  const out = [];
  const index = new Map();
  const keyAt = (i) => (input[i] << 16) | (input[i + 1] << 8) | input[i + 2];
  let i = 0;
  let literalStart = 0;
  const flushLiterals = (end) => {
    let pos = literalStart;
    while (pos < end) {
      const len = Math.min(128, end - pos);
      out.push(len - 1);
      for (let j = 0; j < len; j++) out.push(input[pos + j]);
      pos += len;
    }
  };
  while (i + 2 < input.length) {
    const key = keyAt(i);
    const candidates = index.get(key) ?? [];
    let bestLen = 0;
    let bestDist = 0;
    for (let c = candidates.length - 1; c >= 0 && c >= candidates.length - 8; c--) {
      const pos = candidates[c];
      const dist = i - pos;
      if (dist === 0 || dist > 65535) continue;
      let len = 0;
      while (i + len < input.length && len < 130 && input[pos + len] === input[i + len]) len++;
      if (len > bestLen) {
        bestLen = len;
        bestDist = dist;
      }
    }
    candidates.push(i);
    if (candidates.length > 32) candidates.shift();
    index.set(key, candidates);
    if (bestLen >= 4) {
      flushLiterals(i);
      out.push(128 + (bestLen - 4));
      out.push((bestDist >> 8) & 255);
      out.push(bestDist & 255);
      for (let j = 1; j < bestLen && i + j + 2 < input.length; j++) {
        const k = keyAt(i + j);
        const arr = index.get(k) ?? [];
        arr.push(i + j);
        if (arr.length > 32) arr.shift();
        index.set(k, arr);
      }
      i += bestLen;
      literalStart = i;
    } else {
      i++;
    }
  }
  flushLiterals(input.length);
  return Uint8Array.from(out);
}
export function decompressLZ(input, expectedLength = null) {
  const out = [];
  let i = 0;
  while (i < input.length) {
    const tag = input[i++];
    if (tag < 128) {
      const len = tag + 1;
      for (let j = 0; j < len; j++) {
        if (i >= input.length) throw new Error('truncated literal in LZ stream');
        out.push(input[i++]);
      }
    } else {
      const len = tag - 128 + 4;
      if (i + 1 >= input.length) throw new Error('truncated match in LZ stream');
      const dist = (input[i] << 8) | input[i + 1];
      i += 2;
      if (dist === 0 || dist > out.length) throw new Error(`invalid LZ distance ${dist}`);
      const start = out.length - dist;
      for (let j = 0; j < len; j++) out.push(out[start + j]);
    }
  }
  const bytes = Uint8Array.from(out);
  if (expectedLength !== null && bytes.length !== expectedLength) throw new Error('LZ length mismatch');
  return bytes;
}
export function compressRleBytes(input) {
  const out = [];
  let i = 0;
  while (i < input.length) {
    const b = input[i];
    let run = 1;
    while (i + run < input.length && input[i + run] === b && run < 255) run++;
    out.push(run, b);
    i += run;
  }
  return Uint8Array.from(out);
}
export function decompressRleBytes(input) {
  if (input.length % 2 !== 0) throw new Error('odd RLE byte stream');
  const out = [];
  for (let i = 0; i < input.length; i += 2) {
    for (let j = 0; j < input[i]; j++) out.push(input[i + 1]);
  }
  return Uint8Array.from(out);
}
export function writeU32(out, value) {
  out.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
}
export function readU32(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}
export function frameCompress(bytes) {
  const compressed = compressLZ(bytes);
  const useCompressed = compressed.length < bytes.length;
  const payload = useCompressed ? compressed : bytes;
  const out = [];
  out.push(0x44, 0x42, 0x35, useCompressed ? 1 : 0);
  writeU32(out, bytes.length);
  writeU32(out, crc32(bytes));
  writeU32(out, payload.length);
  const header = Uint8Array.from(out);
  const result = new Uint8Array(header.length + payload.length);
  result.set(header, 0);
  result.set(payload, header.length);
  return result;
}
export function frameDecompress(frame) {
  if (frame.length < 16) throw new Error('frame too short');
  if (frame[0] !== 0x44 || frame[1] !== 0x42 || frame[2] !== 0x35) throw new Error('bad DB5 frame magic');
  const compressed = frame[3] === 1;
  const originalLength = readU32(frame, 4);
  const expectedCrc = readU32(frame, 8);
  const payloadLength = readU32(frame, 12);
  const payload = frame.subarray(16, 16 + payloadLength);
  if (payload.length !== payloadLength) throw new Error('truncated DB5 frame');
  const bytes = compressed ? decompressLZ(payload, originalLength) : Uint8Array.from(payload);
  if (bytes.length !== originalLength) throw new Error('frame length mismatch');
  if (crc32(bytes) !== expectedCrc) throw new Error('frame CRC mismatch');
  return bytes;
}
export function compressionRatio(original, compressed) {
  if (original === 0) return 1;
  return compressed / original;
}
export function huffmanFrequencies(bytes) {
  const freq = new Uint32Array(256);
  for (const b of bytes) freq[b]++;
  return freq;
}
export function shannonEntropy(bytes) {
  if (bytes.length === 0) return 0;
  const freq = huffmanFrequencies(bytes);
  let entropy = 0;
  for (const f of freq) {
    if (f === 0) continue;
    const p = f / bytes.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}
