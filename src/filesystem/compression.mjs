import {
  assertFs, concatBytes, fail, readMagic, readU32, toBytes,
  writeMagic, writeU32,
} from "./util.mjs";

export const COMPRESSION_MAGIC = "PAWZ";
export const COMPRESSION_HEADER_SIZE = 16;
export const METHOD_STORE = 0;
export const METHOD_RLE = 1;
export const METHOD_LZ77 = 2;
export const METHOD_HUFFMAN = 3;
export const METHOD_LZ_HUFFMAN = 4;
const METHOD_NAMES = ["store", "rle", "lz77", "huffman", "lz77+huffman"];

export class BitWriter {
  constructor() {
    this.bytes = [];
    this.current = 0;
    this.bitsFilled = 0;
    this.totalBits = 0;
  }
  writeBit(bit) {
    if (bit) this.current |= 1 << (7 - this.bitsFilled);
    this.bitsFilled++;
    this.totalBits++;
    if (this.bitsFilled === 8) {
      this.bytes.push(this.current);
      this.current = 0;
      this.bitsFilled = 0;
    }
  }
  writeBits(value, count) {
    for (let i = count - 1; i >= 0; i--) {
      this.writeBit((value >>> i) & 1);
    }
  }
  finish() {
    if (this.bitsFilled > 0) {
      this.bytes.push(this.current);
      this.current = 0;
      this.bitsFilled = 0;
    }
    return Uint8Array.from(this.bytes);
  }
}
export class BitReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.position = 0;
  }
  readBit() {
    const byteIndex = Math.floor(this.position / 8);
    if (byteIndex >= this.bytes.length) fail("EBADMSG", "huffman stream overrun");
    const bit = (this.bytes[byteIndex] >>> (7 - (this.position % 8))) & 1;
    this.position++;
    return bit;
  }
  readBits(count) {
    let value = 0;
    for (let i = 0; i < count; i++) value = (value << 1) | this.readBit();
    return value;
  }
  get exhausted() {
    return this.position >= this.bytes.length * 8;
  }
}
export function rleEncode(data) {
  const bytes = toBytes(data);
  const parts = [];
  let i = 0;
  while (i < bytes.length) {
    let run = 1;
    while (i + run < bytes.length && bytes[i + run] === bytes[i] && run < 65535) {
      run++;
    }
    if (run >= 4) {
      const header = new Uint8Array(4);
      header[0] = 1;
      header[1] = bytes[i];
      header[2] = run & 0xff;
      header[3] = (run >>> 8) & 0xff;
      parts.push(header);
      i += run;
      continue;
    }
    const literalStart = i;
    i += run;
    while (i < bytes.length && i - literalStart < 65535) {
      let nextRun = 1;
      while (i + nextRun < bytes.length &&
        bytes[i + nextRun] === bytes[i] && nextRun < 4) nextRun++;
      if (nextRun >= 4) break;
      i += nextRun;
    }
    const length = i - literalStart;
    const header = new Uint8Array(3);
    header[0] = 0;
    header[1] = length & 0xff;
    header[2] = (length >>> 8) & 0xff;
    parts.push(header, bytes.slice(literalStart, i));
  }
  return concatBytes(parts);
}
export function rleDecode(data, expectedLength) {
  const bytes = toBytes(data);
  const out = new Uint8Array(expectedLength);
  let input = 0;
  let output = 0;
  while (input < bytes.length) {
    const tag = bytes[input++];
    if (tag === 1) {
      assertFs(input + 3 <= bytes.length, "EBADMSG", "truncated rle run");
      const value = bytes[input];
      const run = bytes[input + 1] | (bytes[input + 2] << 8);
      input += 3;
      assertFs(output + run <= expectedLength, "EBADMSG", "rle output overrun");
      out.fill(value, output, output + run);
      output += run;
    } else if (tag === 0) {
      assertFs(input + 2 <= bytes.length, "EBADMSG", "truncated rle literal");
      const length = bytes[input] | (bytes[input + 1] << 8);
      input += 2;
      assertFs(input + length <= bytes.length, "EBADMSG", "rle literal overrun");
      assertFs(output + length <= expectedLength, "EBADMSG", "rle output overrun");
      out.set(bytes.subarray(input, input + length), output);
      input += length;
      output += length;
    } else {
      fail("EBADMSG", `unknown rle tag ${tag}`);
    }
  }
  assertFs(output === expectedLength, "EBADMSG", "rle length mismatch");
  return out;
}
const LZ_WINDOW = 32768;
const LZ_MIN_MATCH = 4;
const LZ_MAX_MATCH = 258;
const LZ_HASH_SIZE = 16384;
function lzHash(bytes, position) {
  const value = (bytes[position] << 16) ^
    (bytes[position + 1] << 8) ^ bytes[position + 2];
  return (value * 2654435761 >>> 0) & (LZ_HASH_SIZE - 1);
}
export function lz77Encode(data) {
  const bytes = toBytes(data);
  const parts = [];
  const heads = new Int32Array(LZ_HASH_SIZE).fill(-1);
  const previous = new Int32Array(bytes.length).fill(-1);
  let literalStart = 0;
  let position = 0;
  const flushLiterals = (end) => {
    let start = literalStart;
    while (start < end) {
      const length = Math.min(65535, end - start);
      const header = new Uint8Array(3);
      header[0] = 0;
      header[1] = length & 0xff;
      header[2] = (length >>> 8) & 0xff;
      parts.push(header, bytes.slice(start, start + length));
      start += length;
    }
  };
  const insertPosition = (pos) => {
    if (pos + 2 >= bytes.length) return;
    const hash = lzHash(bytes, pos);
    previous[pos] = heads[hash];
    heads[hash] = pos;
  };
  while (position < bytes.length) {
    let bestLength = 0;
    let bestOffset = 0;
    if (position + LZ_MIN_MATCH <= bytes.length) {
      let candidate = heads[lzHash(bytes, position)];
      let attempts = 0;
      while (candidate >= 0 && attempts < 64) {
        const offset = position - candidate;
        if (offset > LZ_WINDOW) break;
        let length = 0;
        const maxLength = Math.min(LZ_MAX_MATCH, bytes.length - position);
        while (length < maxLength &&
          bytes[candidate + length] === bytes[position + length]) length++;
        if (length > bestLength) {
          bestLength = length;
          bestOffset = offset;
          if (length >= LZ_MAX_MATCH) break;
        }
        candidate = previous[candidate];
        attempts++;
      }
    }
    if (bestLength >= LZ_MIN_MATCH) {
      flushLiterals(position);
      const token = new Uint8Array(5);
      token[0] = 1;
      token[1] = bestOffset & 0xff;
      token[2] = (bestOffset >>> 8) & 0xff;
      token[3] = (bestLength - LZ_MIN_MATCH) & 0xff;
      token[4] = ((bestLength - LZ_MIN_MATCH) >>> 8) & 0xff;
      parts.push(token);
      for (let i = 0; i < bestLength; i++) insertPosition(position + i);
      position += bestLength;
      literalStart = position;
    } else {
      insertPosition(position);
      position++;
    }
  }
  flushLiterals(bytes.length);
  return concatBytes(parts);
}
export function lz77Decode(data, expectedLength) {
  const bytes = toBytes(data);
  const out = new Uint8Array(expectedLength);
  let input = 0;
  let output = 0;
  while (input < bytes.length) {
    const tag = bytes[input++];
    if (tag === 0) {
      assertFs(input + 2 <= bytes.length, "EBADMSG", "truncated lz literal");
      const length = bytes[input] | (bytes[input + 1] << 8);
      input += 2;
      assertFs(input + length <= bytes.length, "EBADMSG", "lz literal overrun");
      assertFs(output + length <= expectedLength, "EBADMSG", "lz output overrun");
      out.set(bytes.subarray(input, input + length), output);
      input += length;
      output += length;
    } else if (tag === 1) {
      assertFs(input + 4 <= bytes.length, "EBADMSG", "truncated lz match");
      const offset = bytes[input] | (bytes[input + 1] << 8);
      const length = (bytes[input + 2] | (bytes[input + 3] << 8)) + LZ_MIN_MATCH;
      input += 4;
      assertFs(offset >= 1 && offset <= output, "EBADMSG", "lz offset out of range");
      assertFs(output + length <= expectedLength, "EBADMSG", "lz output overrun");
      for (let i = 0; i < length; i++) {
        out[output] = out[output - offset];
        output++;
      }
    } else {
      fail("EBADMSG", `unknown lz tag ${tag}`);
    }
  }
  assertFs(output === expectedLength, "EBADMSG", "lz length mismatch");
  return out;
}
export function byteFrequencies(data) {
  const frequencies = new Uint32Array(256);
  for (const byte of toBytes(data)) frequencies[byte]++;
  return frequencies;
}
export function shannonEntropy(data) {
  const bytes = toBytes(data);
  if (bytes.length === 0) return 0;
  const frequencies = byteFrequencies(bytes);
  let entropy = 0;
  for (let i = 0; i < 256; i++) {
    if (frequencies[i] === 0) continue;
    const probability = frequencies[i] / bytes.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}
function buildHuffmanLengths(frequencies) {
  const nodes = [];
  for (let symbol = 0; symbol < 256; symbol++) {
    if (frequencies[symbol] > 0) {
      nodes.push({ weight: frequencies[symbol], symbol, left: null, right: null });
    }
  }
  const lengths = new Uint8Array(256);
  if (nodes.length === 0) return lengths;
  if (nodes.length === 1) {
    lengths[nodes[0].symbol] = 1;
    return lengths;
  }
  const queue = [...nodes];
  const byWeight = (a, b) => a.weight - b.weight;
  while (queue.length > 1) {
    queue.sort(byWeight);
    const left = queue.shift();
    const right = queue.shift();
    queue.push({
      weight: left.weight + right.weight,
      symbol: -1,
      left,
      right,
    });
  }
  const walk = (node, depth) => {
    if (node.symbol >= 0) {
      lengths[node.symbol] = depth;
      return;
    }
    walk(node.left, depth + 1);
    walk(node.right, depth + 1);
  };
  walk(queue[0], 0);
  return lengths;
}
export function canonicalCodes(lengths) {
  const maxLength = Math.max(...lengths);
  const blCount = new Uint32Array(maxLength + 1);
  for (const length of lengths) if (length > 0) blCount[length]++;
  const nextCode = new Uint32Array(maxLength + 1);
  let code = 0;
  for (let bits = 1; bits <= maxLength; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  const codes = new Array(256).fill(null);
  for (let symbol = 0; symbol < 256; symbol++) {
    const length = lengths[symbol];
    if (length > 0) {
      codes[symbol] = { code: nextCode[length]++, length };
    }
  }
  return codes;
}
export function huffmanEncode(data) {
  const bytes = toBytes(data);
  if (bytes.length === 0) return null;
  const frequencies = byteFrequencies(bytes);
  const lengths = buildHuffmanLengths(frequencies);
  const maxLength = Math.max(...lengths);
  if (maxLength > 24) return null;
  const codes = canonicalCodes(lengths);
  const writer = new BitWriter();
  for (const byte of bytes) {
    const entry = codes[byte];
    writer.writeBits(entry.code, entry.length);
  }
  const payload = writer.finish();
  const header = new Uint8Array(4 + 256);
  writeU32(header, 0, writer.totalBits);
  header.set(lengths, 4);
  return concatBytes([header, payload]);
}
export function huffmanDecode(data, expectedLength) {
  const bytes = toBytes(data);
  assertFs(bytes.length >= 260, "EBADMSG", "truncated huffman header");
  const totalBits = readU32(bytes, 0);
  const lengths = bytes.slice(4, 260);
  const codes = canonicalCodes(lengths);
  const decodeMap = new Map();
  let maxLength = 0;
  for (let symbol = 0; symbol < 256; symbol++) {
    if (!codes[symbol]) continue;
    maxLength = Math.max(maxLength, codes[symbol].length);
    const key = `${codes[symbol].length}:${codes[symbol].code}`;
    decodeMap.set(key, symbol);
  }
  assertFs(maxLength > 0 || expectedLength === 0, "EBADMSG", "empty huffman table");
  const reader = new BitReader(bytes.subarray(260));
  const out = new Uint8Array(expectedLength);
  for (let i = 0; i < expectedLength; i++) {
    let code = 0;
    let length = 0;
    let symbol = undefined;
    while (length < maxLength) {
      code = (code << 1) | reader.readBit();
      length++;
      symbol = decodeMap.get(`${length}:${code}`);
      if (symbol !== undefined) break;
    }
    assertFs(symbol !== undefined, "EBADMSG", "invalid huffman code");
    out[i] = symbol;
  }
  assertFs(reader.position <= totalBits, "EBADMSG", "huffman bit overrun");
  return out;
}
function wrapCompressed(method, originalLength, payload, intermediateLength) {
  const header = new Uint8Array(COMPRESSION_HEADER_SIZE);
  writeMagic(header, 0, COMPRESSION_MAGIC);
  header[4] = method;
  header[5] = 1;
  writeU32(header, 8, originalLength);
  writeU32(header, 12, intermediateLength || 0);
  return concatBytes([header, payload]);
}
export function compressData(data, options = {}) {
  const bytes = toBytes(data);
  const candidates = [];
  candidates.push({
    method: METHOD_STORE,
    payload: bytes.slice(),
    intermediateLength: 0,
  });
  if (bytes.length >= 8) {
    candidates.push({
      method: METHOD_RLE,
      payload: rleEncode(bytes),
      intermediateLength: 0,
    });
    const lzPayload = lz77Encode(bytes);
    candidates.push({
      method: METHOD_LZ77,
      payload: lzPayload,
      intermediateLength: 0,
    });
    const huffmanPayload = huffmanEncode(bytes);
    if (huffmanPayload) {
      candidates.push({
        method: METHOD_HUFFMAN,
        payload: huffmanPayload,
        intermediateLength: 0,
      });
    }
    const lzHuffmanPayload = huffmanEncode(lzPayload);
    if (lzHuffmanPayload) {
      candidates.push({
        method: METHOD_LZ_HUFFMAN,
        payload: lzHuffmanPayload,
        intermediateLength: lzPayload.length,
      });
    }
  }
  let forced = null;
  if (options.method !== undefined) {
    forced = candidates.find((candidate) => candidate.method === options.method);
    assertFs(forced, "EINVAL", `compression method ${options.method} unavailable`);
  }
  const best = forced || candidates.reduce((a, b) =>
    b.payload.length < a.payload.length ? b : a);
  const wrapped = wrapCompressed(
    best.method, bytes.length, best.payload, best.intermediateLength);
  return {
    data: wrapped,
    method: best.method,
    methodName: METHOD_NAMES[best.method],
    originalSize: bytes.length,
    compressedSize: wrapped.length,
    payloadSize: best.payload.length,
    ratio: bytes.length === 0 ? 1 : wrapped.length / bytes.length,
    savedBytes: bytes.length - wrapped.length,
    entropy: shannonEntropy(bytes),
    candidates: candidates.map((candidate) => ({
      method: candidate.method,
      methodName: METHOD_NAMES[candidate.method],
      payloadSize: candidate.payload.length,
    })),
  };
}
export function parseCompressionHeader(data) {
  const bytes = toBytes(data);
  if (bytes.length < COMPRESSION_HEADER_SIZE) return null;
  if (readMagic(bytes, 0) !== COMPRESSION_MAGIC) return null;
  return {
    method: bytes[4],
    methodName: METHOD_NAMES[bytes[4]] || "unknown",
    version: bytes[5],
    originalLength: readU32(bytes, 8),
    intermediateLength: readU32(bytes, 12),
    payloadLength: bytes.length - COMPRESSION_HEADER_SIZE,
  };
}
export function decompressData(data) {
  const bytes = toBytes(data);
  const header = parseCompressionHeader(bytes);
  if (!header) fail("EINVAL", "not a PawFS compressed payload");
  if (header.version !== 1) fail("EINVAL", "unsupported compression version");
  const payload = bytes.subarray(COMPRESSION_HEADER_SIZE);
  switch (header.method) {
    case METHOD_STORE:
      assertFs(payload.length === header.originalLength,
        "EBADMSG", "stored payload length mismatch");
      return payload.slice();
    case METHOD_RLE:
      return rleDecode(payload, header.originalLength);
    case METHOD_LZ77:
      return lz77Decode(payload, header.originalLength);
    case METHOD_HUFFMAN:
      return huffmanDecode(payload, header.originalLength);
    case METHOD_LZ_HUFFMAN: {
      const lzPayload = huffmanDecode(payload, header.intermediateLength);
      return lz77Decode(lzPayload, header.originalLength);
    }
    default:
      fail("EBADMSG", `unknown compression method ${header.method}`);
  }
}
export function analyzeCompression(data) {
  const bytes = toBytes(data);
  const result = compressData(bytes);
  const frequencies = byteFrequencies(bytes);
  let distinct = 0;
  let mostCommon = -1;
  let mostCommonCount = 0;
  for (let symbol = 0; symbol < 256; symbol++) {
    if (frequencies[symbol] > 0) distinct++;
    if (frequencies[symbol] > mostCommonCount) {
      mostCommonCount = frequencies[symbol];
      mostCommon = symbol;
    }
  }
  let longestRun = 0;
  let currentRun = 0;
  let previousByte = -1;
  for (const byte of bytes) {
    currentRun = byte === previousByte ? currentRun + 1 : 1;
    previousByte = byte;
    longestRun = Math.max(longestRun, currentRun);
  }
  return {
    size: bytes.length,
    distinctBytes: distinct,
    entropyBitsPerByte: result.entropy,
    theoreticalMinimumBytes: Math.ceil(bytes.length * result.entropy / 8),
    mostCommonByte: mostCommon,
    mostCommonCount,
    longestRun,
    bestMethod: result.methodName,
    compressedSize: result.compressedSize,
    ratio: result.ratio,
    candidates: result.candidates,
  };
}
export function isCompressedPayload(data) {
  return parseCompressionHeader(data) !== null;
}
