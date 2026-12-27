import { constants as zlibConstants, deflateRawSync, inflateRawSync } from "node:zlib";
import { ERROR_KIND, CLOSE_CODE, WsError, clampInteger, protocolError, toBuffer, tooBigError } from "./constants.mjs";
export const PERMESSAGE_DEFLATE = "permessage-deflate";
export const DEFLATE_TAIL = Buffer.from([0x00, 0x00, 0xff, 0xff]);
export const DEFAULT_DEFLATE_OPTIONS = Object.freeze({
  serverNoContextTakeover: false,
  clientNoContextTakeover: false,
  serverMaxWindowBits: 15,
  clientMaxWindowBits: 15,
  threshold: 1024,
  level: 6,
  memLevel: 8,
  maxInflatedSize: 16777216,
});
export function compressionError(message, cause = null) {
  return new WsError(message, { kind: ERROR_KIND.COMPRESSION, closeCode: CLOSE_CODE.INVALID_PAYLOAD, cause });
}
export function normalizeWindowBits(value, fallback = 15) {
  if (value === undefined || value === null || value === true) return fallback;
  const bits = clampInteger(Number(value), 8, 15, fallback);
  return bits === 8 ? 9 : bits;
}
export function normalizeDeflateOptions(options = {}) {
  const merged = { ...DEFAULT_DEFLATE_OPTIONS, ...options };
  merged.serverNoContextTakeover = Boolean(merged.serverNoContextTakeover);
  merged.clientNoContextTakeover = Boolean(merged.clientNoContextTakeover);
  merged.serverMaxWindowBits = normalizeWindowBits(merged.serverMaxWindowBits);
  merged.clientMaxWindowBits = normalizeWindowBits(merged.clientMaxWindowBits);
  merged.threshold = clampInteger(merged.threshold, 0, 1048576, 1024);
  merged.level = clampInteger(merged.level, 0, 9, 6);
  merged.memLevel = clampInteger(merged.memLevel, 1, 9, 8);
  merged.maxInflatedSize = clampInteger(merged.maxInflatedSize, 1024, 268435456, 16777216);
  return merged;
}
export function parseExtensionList(headerValue) {
  if (!headerValue) return [];
  const extensions = [];
  for (const part of String(headerValue).split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const segments = trimmed.split(";").map((s) => s.trim()).filter(Boolean);
    const name = segments[0].toLowerCase();
    const params = {};
    for (const segment of segments.slice(1)) {
      const eq = segment.indexOf("=");
      if (eq === -1) {
        params[segment.toLowerCase()] = true;
      } else {
        const key = segment.slice(0, eq).trim().toLowerCase();
        let value = segment.slice(eq + 1).trim();
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
        params[key] = value;
      }
    }
    extensions.push({ name, params, raw: trimmed });
  }
  return extensions;
}
export function formatExtension(name, params = {}) {
  const parts = [name];
  for (const [key, value] of Object.entries(params)) {
    if (value === false || value === null || value === undefined) continue;
    if (value === true) parts.push(key);
    else parts.push(`${key}=${value}`);
  }
  return parts.join("; ");
}
export function findExtension(extensions, name) {
  return (extensions ?? []).find((ext) => ext.name === name.toLowerCase()) ?? null;
}
export function parsePermessageDeflateOffer(headerValue) {
  const extensions = typeof headerValue === "string" ? parseExtensionList(headerValue) : headerValue;
  const found = findExtension(extensions, PERMESSAGE_DEFLATE);
  if (!found) return null;
  return parsePermessageDeflateParams(found.params);
}
export function parsePermessageDeflateParams(params = {}) {
  const allowed = new Set([
    "server_no_context_takeover",
    "client_no_context_takeover",
    "server_max_window_bits",
    "client_max_window_bits",
  ]);
  for (const key of Object.keys(params)) {
    if (!allowed.has(key)) throw protocolError(`unknown permessage-deflate parameter: ${key}`);
  }
  const result = { ...DEFAULT_DEFLATE_OPTIONS };
  result.serverNoContextTakeover = params.server_no_context_takeover === true;
  result.clientNoContextTakeover = params.client_no_context_takeover === true;
  if (params.server_max_window_bits !== undefined) {
    const bits = Number(params.server_max_window_bits);
    if (!Number.isInteger(bits) || bits < 8 || bits > 15) {
      throw protocolError(`invalid server_max_window_bits: ${params.server_max_window_bits}`);
    }
    result.serverMaxWindowBits = normalizeWindowBits(bits);
  }
  if (params.client_max_window_bits !== undefined) {
    if (params.client_max_window_bits === true) {
      result.clientMaxWindowBits = 15;
      result.clientMaxWindowBitsOffered = true;
    } else {
      const bits = Number(params.client_max_window_bits);
      if (!Number.isInteger(bits) || bits < 8 || bits > 15) {
        throw protocolError(`invalid client_max_window_bits: ${params.client_max_window_bits}`);
      }
      result.clientMaxWindowBits = normalizeWindowBits(bits);
    }
  }
  return normalizeDeflateOptions(result);
}
export function formatPermessageDeflateParams(options = {}, side = "server") {
  const normalized = normalizeDeflateOptions(options);
  const params = {};
  if (normalized.serverNoContextTakeover) params.server_no_context_takeover = true;
  if (normalized.clientNoContextTakeover) params.client_no_context_takeover = true;
  if (side === "server" || normalized.serverMaxWindowBits !== 15) {
    params.server_max_window_bits = normalized.serverMaxWindowBits;
  }
  if (side === "client" || normalized.clientMaxWindowBits !== 15) {
    params.client_max_window_bits = normalized.clientMaxWindowBits;
  }
  return formatExtension(PERMESSAGE_DEFLATE, params);
}
export function negotiatePermessageDeflate(offerHeader, serverOptions = {}) {
  const offer = parsePermessageDeflateOffer(offerHeader);
  if (!offer) return null;
  if (serverOptions.enabled === false) return null;
  const server = normalizeDeflateOptions(serverOptions);
  const negotiated = normalizeDeflateOptions({
    serverNoContextTakeover: offer.serverNoContextTakeover || server.serverNoContextTakeover,
    clientNoContextTakeover: offer.clientNoContextTakeover || server.clientNoContextTakeover,
    serverMaxWindowBits: Math.min(offer.serverMaxWindowBits, server.serverMaxWindowBits),
    clientMaxWindowBits: Math.min(offer.clientMaxWindowBits, server.clientMaxWindowBits),
    threshold: server.threshold,
    level: server.level,
    memLevel: server.memLevel,
    maxInflatedSize: server.maxInflatedSize,
  });
  return {
    options: negotiated,
    responseHeader: formatPermessageDeflateParams(negotiated, "server"),
    offer,
  };
}
export function buildClientDeflateOffer(options = {}) {
  return formatPermessageDeflateParams(normalizeDeflateOptions(options), "client");
}
export function shouldCompress(payload, options = {}) {
  const normalized = normalizeDeflateOptions(options);
  const buffer = toBuffer(payload);
  if (buffer.length < normalized.threshold) return false;
  if (buffer.length === 0) return false;
  return true;
}
export function stripDeflateTail(buffer) {
  const data = toBuffer(buffer);
  if (data.length >= 4 && data.subarray(data.length - 4).equals(DEFLATE_TAIL)) {
    return Buffer.from(data.subarray(0, data.length - 4));
  }
  return Buffer.from(data);
}
export function appendDeflateTail(buffer) {
  return Buffer.concat([toBuffer(buffer), DEFLATE_TAIL]);
}
export function compressMessage(payload, options = {}) {
  const normalized = normalizeDeflateOptions(options);
  const buffer = toBuffer(payload);
  try {
    const compressed = deflateRawSync(buffer, {
      level: normalized.level,
      memLevel: normalized.memLevel,
      windowBits: normalized.serverMaxWindowBits,
      strategy: zlibConstants.Z_DEFAULT_STRATEGY,
    });
    return stripDeflateTail(compressed);
  } catch (error) {
    throw compressionError(`deflate failed: ${error.message}`, error);
  }
}
export function decompressMessage(payload, options = {}) {
  const normalized = normalizeDeflateOptions(options);
  const buffer = appendDeflateTail(payload);
  try {
    const inflated = inflateRawSync(buffer, {
      windowBits: normalized.clientMaxWindowBits,
      maxOutputLength: normalized.maxInflatedSize,
    });
    if (inflated.length > normalized.maxInflatedSize) {
      throw tooBigError(`inflated message ${inflated.length} exceeds ${normalized.maxInflatedSize}`);
    }
    return inflated;
  } catch (error) {
    if (error instanceof WsError) throw error;
    if (error.code === "ERR_BUFFER_TOO_LARGE" || /maxOutputLength|too large/i.test(error.message)) {
      throw tooBigError(`inflated message exceeds ${normalized.maxInflatedSize}`);
    }
    throw compressionError(`inflate failed: ${error.message}`, error);
  }
}
export function tryCompressMessage(payload, options = {}) {
  const buffer = toBuffer(payload);
  if (!shouldCompress(buffer, options)) {
    return { compressed: false, payload: buffer, originalSize: buffer.length, compressedSize: buffer.length, ratio: 1 };
  }
  const compressed = compressMessage(buffer, options);
  if (compressed.length >= buffer.length && options.onlyIfSmaller !== false) {
    return { compressed: false, payload: buffer, originalSize: buffer.length, compressedSize: buffer.length, ratio: 1 };
  }
  return {
    compressed: true,
    payload: compressed,
    originalSize: buffer.length,
    compressedSize: compressed.length,
    ratio: buffer.length === 0 ? 1 : compressed.length / buffer.length,
  };
}
export class DeflateContext {
  constructor(options = {}) {
    this.options = normalizeDeflateOptions(options);
    this.enabled = options.enabled !== false;
    this.messagesCompressed = 0;
    this.messagesDecompressed = 0;
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.bytesInflated = 0;
    this.contextResets = 0;
    this.dictionary = Buffer.alloc(0);
  }
  setEnabled(value) {
    this.enabled = Boolean(value);
    return this;
  }
  compress(payload) {
    const buffer = toBuffer(payload);
    if (!this.enabled) {
      return { compressed: false, payload: buffer, originalSize: buffer.length, compressedSize: buffer.length, ratio: 1 };
    }
    const result = tryCompressMessage(buffer, this.options);
    if (result.compressed) {
      this.messagesCompressed += 1;
      this.bytesIn += result.originalSize;
      this.bytesOut += result.compressedSize;
      if (this.options.serverNoContextTakeover || this.options.clientNoContextTakeover) {
        this.dictionary = Buffer.alloc(0);
        this.contextResets += 1;
      } else {
        this.dictionary = Buffer.from(buffer.subarray(Math.max(0, buffer.length - 32768)));
      }
    }
    return result;
  }
  decompress(payload) {
    const inflated = decompressMessage(payload, this.options);
    this.messagesDecompressed += 1;
    this.bytesInflated += inflated.length;
    return inflated;
  }
  reset() {
    this.messagesCompressed = 0;
    this.messagesDecompressed = 0;
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.bytesInflated = 0;
    this.contextResets = 0;
    this.dictionary = Buffer.alloc(0);
    return this;
  }
  snapshot() {
    return {
      enabled: this.enabled,
      options: { ...this.options },
      messagesCompressed: this.messagesCompressed,
      messagesDecompressed: this.messagesDecompressed,
      bytesIn: this.bytesIn,
      bytesOut: this.bytesOut,
      bytesInflated: this.bytesInflated,
      contextResets: this.contextResets,
      dictionaryBytes: this.dictionary.length,
      savedBytes: this.bytesIn - this.bytesOut,
      ratio: this.bytesIn === 0 ? 1 : this.bytesOut / this.bytesIn,
    };
  }
}
export function estimateCompressedSize(payload, options = {}) {
  const buffer = toBuffer(payload);
  if (buffer.length === 0) return 0;
  const sample = buffer.length > 8192 ? buffer.subarray(0, 8192) : buffer;
  const compressedSample = compressMessage(sample, options);
  const ratio = compressedSample.length / sample.length;
  return Math.ceil(buffer.length * ratio);
}
export function isLikelyCompressible(payload) {
  const buffer = toBuffer(payload);
  if (buffer.length < 64) return false;
  const counts = new Map();
  for (const byte of buffer) counts.set(byte, (counts.get(byte) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / buffer.length;
    entropy -= p * Math.log2(p);
  }
  return entropy < 7.5;
}
export function shannonEntropy(payload) {
  const buffer = toBuffer(payload);
  if (buffer.length === 0) return 0;
  const counts = new Array(256).fill(0);
  for (const byte of buffer) counts[byte] += 1;
  let entropy = 0;
  for (const count of counts) {
    if (count === 0) continue;
    const p = count / buffer.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}
export function roundTripCheck(payload, options = {}) {
  const buffer = toBuffer(payload);
  const compressed = compressMessage(buffer, options);
  const restored = decompressMessage(compressed, options);
  return {
    ok: restored.equals(buffer),
    originalSize: buffer.length,
    compressedSize: compressed.length,
    ratio: buffer.length === 0 ? 1 : compressed.length / buffer.length,
  };
}
