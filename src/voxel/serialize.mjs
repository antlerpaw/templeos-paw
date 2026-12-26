import { CHUNK_VOLUME, CHUNK_X, CHUNK_Y, CHUNK_Z, Chunk, chunkIndex } from "./chunk.mjs";
export const SERIAL_MAGIC = 0x50565758;
export const SERIAL_VERSION = 1;
export function fnv1a(bytes) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export function writeVarint(out, value) {
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v > 0) {
      byte |= 0x80;
    }
    out.push(byte);
  } while (v > 0);
}
export function readVarint(bytes, offset) {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const byte = bytes[pos];
    pos += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: value >>> 0, next: pos };
    }
    shift += 7;
    if (shift > 35) {
      throw new Error("varint too long");
    }
  }
  throw new Error("unexpected end in varint");
}
export function writeZigzag(out, value) {
  const encoded = value >= 0 ? value * 2 : -value * 2 - 1;
  writeVarint(out, encoded);
}
export function readZigzag(bytes, offset) {
  const { value, next } = readVarint(bytes, offset);
  const decoded = value % 2 === 0 ? value / 2 : -(value + 1) / 2;
  return { value: decoded, next };
}
export function rleEncode(data) {
  const out = [];
  let i = 0;
  while (i < data.length) {
    const value = data[i];
    let run = 1;
    while (i + run < data.length && data[i + run] === value && run < 65535) {
      run += 1;
    }
    writeVarint(out, run);
    out.push(value);
    i += run;
  }
  return new Uint8Array(out);
}
export function rleDecode(bytes, expectedLength) {
  const out = new Uint8Array(expectedLength);
  let pos = 0;
  let written = 0;
  while (pos < bytes.length) {
    const runResult = readVarint(bytes, pos);
    pos = runResult.next;
    if (pos >= bytes.length) {
      throw new Error("truncated RLE stream");
    }
    const value = bytes[pos];
    pos += 1;
    if (written + runResult.value > expectedLength) {
      throw new Error("RLE overflow");
    }
    out.fill(value, written, written + runResult.value);
    written += runResult.value;
  }
  if (written !== expectedLength) {
    throw new Error(`RLE length mismatch: ${written} != ${expectedLength}`);
  }
  return out;
}
export function paletteEncode(data) {
  const palette = [];
  const indexOf = new Map();
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!indexOf.has(v)) {
      indexOf.set(v, palette.length);
      palette.push(v);
    }
  }
  let bits = 1;
  while ((1 << bits) < palette.length) {
    bits += 1;
  }
  if (palette.length <= 1) {
    bits = 0;
  }
  const packed = [];
  if (bits > 0) {
    let accumulator = 0;
    let accBits = 0;
    for (let i = 0; i < data.length; i++) {
      accumulator |= indexOf.get(data[i]) << accBits;
      accBits += bits;
      while (accBits >= 8) {
        packed.push(accumulator & 0xff);
        accumulator >>>= 8;
        accBits -= 8;
      }
    }
    if (accBits > 0) {
      packed.push(accumulator & 0xff);
    }
  }
  return { palette: new Uint8Array(palette), bits, packed: new Uint8Array(packed) };
}
export function paletteDecode(palette, bits, packed, expectedLength) {
  const out = new Uint8Array(expectedLength);
  if (bits === 0) {
    out.fill(palette[0] ?? 0);
    return out;
  }
  const mask = (1 << bits) - 1;
  let accumulator = 0;
  let accBits = 0;
  let bytePos = 0;
  for (let i = 0; i < expectedLength; i++) {
    while (accBits < bits) {
      if (bytePos >= packed.length) {
        throw new Error("palette stream truncated");
      }
      accumulator |= packed[bytePos] << accBits;
      bytePos += 1;
      accBits += 8;
    }
    const idx = accumulator & mask;
    if (idx >= palette.length) {
      throw new Error("palette index out of range");
    }
    out[i] = palette[idx];
    accumulator >>>= bits;
    accBits -= bits;
  }
  return out;
}
export function serializeChunk(chunk) {
  const header = [];
  writeVarint(header, SERIAL_MAGIC);
  writeVarint(header, SERIAL_VERSION);
  writeZigzag(header, chunk.cx);
  writeZigzag(header, chunk.cz);
  const flags = (chunk.generated ? 1 : 0) | (chunk.decorated ? 2 : 0) | (chunk.modified ? 4 : 0);
  writeVarint(header, flags);
  const rle = rleEncode(chunk.blocks);
  const palette = paletteEncode(chunk.blocks);
  const usePalette = palette.packed.length + palette.palette.length + 2 < rle.length;
  writeVarint(header, usePalette ? 1 : 0);
  let body;
  if (usePalette) {
    const meta = [];
    writeVarint(meta, palette.palette.length);
    for (const p of palette.palette) {
      meta.push(p);
    }
    writeVarint(meta, palette.bits);
    writeVarint(meta, palette.packed.length);
    body = concatBytes(new Uint8Array(meta), palette.packed);
  } else {
    const meta = [];
    writeVarint(meta, rle.length);
    body = concatBytes(new Uint8Array(meta), rle);
  }
  const biomeRle = rleEncode(chunk.biomeMap);
  const biomeMeta = [];
  writeVarint(biomeMeta, biomeRle.length);
  const withBiome = concatBytes(body, new Uint8Array(biomeMeta), biomeRle);
  const payload = concatBytes(new Uint8Array(header), withBiome);
  const checksum = fnv1a(payload);
  const tail = new Uint8Array(4);
  tail[0] = checksum & 0xff;
  tail[1] = (checksum >>> 8) & 0xff;
  tail[2] = (checksum >>> 16) & 0xff;
  tail[3] = (checksum >>> 24) & 0xff;
  return concatBytes(payload, tail);
}
export function deserializeChunk(bytes) {
  if (bytes.length < 8) {
    throw new Error("chunk data too short");
  }
  const payload = bytes.subarray(0, bytes.length - 4);
  const stored =
    bytes[bytes.length - 4] |
    (bytes[bytes.length - 3] << 8) |
    (bytes[bytes.length - 2] << 16) |
    (bytes[bytes.length - 1] << 24);
  if ((stored >>> 0) !== fnv1a(payload)) {
    throw new Error("chunk checksum mismatch");
  }
  let pos = 0;
  const magic = readVarint(payload, pos);
  pos = magic.next;
  if (magic.value !== SERIAL_MAGIC) {
    throw new Error("bad chunk magic");
  }
  const version = readVarint(payload, pos);
  pos = version.next;
  if (version.value !== SERIAL_VERSION) {
    throw new Error(`unsupported chunk version ${version.value}`);
  }
  const cxResult = readZigzag(payload, pos);
  pos = cxResult.next;
  const czResult = readZigzag(payload, pos);
  pos = czResult.next;
  const flagsResult = readVarint(payload, pos);
  pos = flagsResult.next;
  const modeResult = readVarint(payload, pos);
  pos = modeResult.next;
  const chunk = new Chunk(cxResult.value, czResult.value);
  if (modeResult.value === 1) {
    const paletteLen = readVarint(payload, pos);
    pos = paletteLen.next;
    const palette = payload.subarray(pos, pos + paletteLen.value);
    pos += paletteLen.value;
    const bitsResult = readVarint(payload, pos);
    pos = bitsResult.next;
    const packedLen = readVarint(payload, pos);
    pos = packedLen.next;
    const packed = payload.subarray(pos, pos + packedLen.value);
    pos += packedLen.value;
    chunk.blocks.set(paletteDecode(palette, bitsResult.value, packed, CHUNK_VOLUME));
  } else {
    const rleLen = readVarint(payload, pos);
    pos = rleLen.next;
    const rle = payload.subarray(pos, pos + rleLen.value);
    pos += rleLen.value;
    chunk.blocks.set(rleDecode(rle, CHUNK_VOLUME));
  }
  const biomeLen = readVarint(payload, pos);
  pos = biomeLen.next;
  const biomeRle = payload.subarray(pos, pos + biomeLen.value);
  chunk.biomeMap.set(rleDecode(biomeRle, CHUNK_X * CHUNK_Z));
  chunk.generated = (flagsResult.value & 1) !== 0;
  chunk.decorated = (flagsResult.value & 2) !== 0;
  chunk.modified = (flagsResult.value & 4) !== 0;
  chunk.recomputeHeightmap();
  chunk.recomputeSectionCounts();
  chunk.dirtyMesh = true;
  chunk.dirtyLight = true;
  return chunk;
}
export function concatBytes(...parts) {
  let total = 0;
  for (const part of parts) {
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
export function deltaEncode(base, current) {
  if (base.blocks.length !== current.blocks.length) {
    throw new Error("delta chunk size mismatch");
  }
  const out = [];
  writeZigzag(out, current.cx);
  writeZigzag(out, current.cz);
  const changes = [];
  for (let i = 0; i < current.blocks.length; i++) {
    if (base.blocks[i] !== current.blocks[i]) {
      changes.push(i, current.blocks[i]);
    }
  }
  writeVarint(out, changes.length / 2);
  let prevIndex = 0;
  for (let i = 0; i < changes.length; i += 2) {
    const index = changes[i];
    writeVarint(out, index - prevIndex);
    out.push(changes[i + 1]);
    prevIndex = index;
  }
  return new Uint8Array(out);
}
export function deltaDecode(base, bytes) {
  let pos = 0;
  const cxResult = readZigzag(bytes, pos);
  pos = cxResult.next;
  const czResult = readZigzag(bytes, pos);
  pos = czResult.next;
  const countResult = readVarint(bytes, pos);
  pos = countResult.next;
  const chunk = base.clone();
  chunk.cx = cxResult.value;
  chunk.cz = czResult.value;
  let index = 0;
  for (let i = 0; i < countResult.value; i++) {
    const gap = readVarint(bytes, pos);
    pos = gap.next;
    index += gap.value;
    if (pos >= bytes.length) {
      throw new Error("delta truncated");
    }
    const value = bytes[pos];
    pos += 1;
    if (index >= CHUNK_VOLUME) {
      throw new Error("delta index out of range");
    }
    const y = Math.floor(index / (CHUNK_X * CHUNK_Z));
    const rest = index % (CHUNK_X * CHUNK_Z);
    const z = Math.floor(rest / CHUNK_X);
    const x = rest % CHUNK_X;
    chunk.blocks[chunkIndex(x, y, z)] = value;
  }
  chunk.recomputeHeightmap();
  chunk.recomputeSectionCounts();
  chunk.dirtyMesh = true;
  chunk.dirtyLight = true;
  chunk.modified = true;
  return chunk;
}
export function diffChunks(a, b) {
  const changes = [];
  for (let y = 0; y < CHUNK_Y; y++) {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        const idx = chunkIndex(x, y, z);
        if (a.blocks[idx] !== b.blocks[idx]) {
          changes.push({ x, y, z, from: a.blocks[idx], to: b.blocks[idx] });
        }
      }
    }
  }
  return changes;
}
export function bytesToBase64(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += alphabet[a >> 2];
    out += alphabet[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? alphabet[c & 63] : "=";
  }
  return out;
}
export function base64ToBytes(text) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Map();
  for (let i = 0; i < alphabet.length; i++) {
    lookup.set(alphabet[i], i);
  }
  const clean = text.replace(/=+$/, "");
  const out = [];
  let accumulator = 0;
  let bits = 0;
  for (const ch of clean) {
    if (!lookup.has(ch)) {
      throw new Error(`invalid base64 character ${ch}`);
    }
    accumulator = (accumulator << 6) | lookup.get(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((accumulator >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}
