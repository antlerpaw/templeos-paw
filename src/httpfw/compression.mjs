import { adler32, crc32 } from "./crypto.mjs";
import { parseAccept, toBytes } from "./utils.mjs";
export const SUPPORTED_ENCODINGS = ["gzip", "deflate", "identity"];
export function negotiateEncoding(acceptEncoding, supported = SUPPORTED_ENCODINGS) {
  if (!acceptEncoding) return "identity";
  const entries = parseAccept(acceptEncoding);
  const quality = new Map();
  let wildcardQuality = null;
  for (const entry of entries) {
    if (entry.type === "*") wildcardQuality = entry.quality;
    else quality.set(entry.type, entry.quality);
  }
  let best = null;
  let bestQuality = -1;
  for (const encoding of supported) {
    let q;
    if (quality.has(encoding)) q = quality.get(encoding);
    else if (wildcardQuality !== null) q = wildcardQuality;
    else if (encoding === "identity") q = 0.001;
    else q = 0;
    if (q > bestQuality) {
      best = encoding;
      bestQuality = q;
    }
  }
  if (bestQuality <= 0) return null;
  return best;
}
function storedDeflateBlocks(bytes) {
  const chunks = [];
  if (bytes.length === 0) {
    chunks.push(new Uint8Array([1, 0, 0, 255, 255]));
    return chunks;
  }
  let offset = 0;
  while (offset < bytes.length) {
    const length = Math.min(65535, bytes.length - offset);
    const isFinal = offset + length >= bytes.length;
    const header = new Uint8Array(5);
    header[0] = isFinal ? 1 : 0;
    header[1] = length & 255;
    header[2] = (length >> 8) & 255;
    const complement = (~length) & 0xffff;
    header[3] = complement & 255;
    header[4] = (complement >> 8) & 255;
    chunks.push(header);
    chunks.push(bytes.slice(offset, offset + length));
    offset += length;
  }
  return chunks;
}
function joinChunks(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
export function gzipEncode(value) {
  const bytes = toBytes(value);
  const header = new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
  const footer = new Uint8Array(8);
  const view = new DataView(footer.buffer);
  view.setUint32(0, crc32(bytes), true);
  view.setUint32(4, bytes.length >>> 0, true);
  return joinChunks([header, ...storedDeflateBlocks(bytes), footer]);
}
export function deflateEncode(value) {
  const bytes = toBytes(value);
  const header = new Uint8Array([0x78, 0x01]);
  const footer = new Uint8Array(4);
  const view = new DataView(footer.buffer);
  view.setUint32(0, adler32(bytes), false);
  return joinChunks([header, ...storedDeflateBlocks(bytes), footer]);
}
function inflateStored(bytes, offset) {
  const chunks = [];
  let cursor = offset;
  let final = false;
  while (!final) {
    if (cursor + 5 > bytes.length) throw new Error("Truncated deflate stream");
    const header = bytes[cursor];
    final = (header & 1) === 1;
    const blockType = (header >> 1) & 3;
    if (blockType !== 0) throw new Error("Only stored deflate blocks are supported by the pure JS decoder");
    const length = bytes[cursor + 1] | (bytes[cursor + 2] << 8);
    const complement = bytes[cursor + 3] | (bytes[cursor + 4] << 8);
    if (((length ^ complement) & 0xffff) !== 0xffff) throw new Error("Invalid stored block length");
    cursor += 5;
    chunks.push(bytes.slice(cursor, cursor + length));
    cursor += length;
  }
  return { data: joinChunks(chunks), nextOffset: cursor };
}
export function gzipDecode(value) {
  const bytes = toBytes(value);
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 8) {
    throw new Error("Invalid gzip header");
  }
  const flags = bytes[3];
  let cursor = 10;
  if (flags & 0x04) {
    const extraLength = bytes[cursor] | (bytes[cursor + 1] << 8);
    cursor += 2 + extraLength;
  }
  if (flags & 0x08) {
    while (cursor < bytes.length && bytes[cursor] !== 0) cursor++;
    cursor++;
  }
  if (flags & 0x10) {
    while (cursor < bytes.length && bytes[cursor] !== 0) cursor++;
    cursor++;
  }
  if (flags & 0x02) cursor += 2;
  const inflated = inflateStored(bytes, cursor);
  const footerOffset = inflated.nextOffset;
  if (footerOffset + 8 > bytes.length) throw new Error("Truncated gzip footer");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const expectedCrc = view.getUint32(footerOffset, true);
  const expectedSize = view.getUint32(footerOffset + 4, true);
  if (crc32(inflated.data) !== expectedCrc) throw new Error("Gzip CRC mismatch");
  if ((inflated.data.length >>> 0) !== expectedSize) throw new Error("Gzip size mismatch");
  return inflated.data;
}
export function deflateDecode(value) {
  const bytes = toBytes(value);
  if (bytes.length < 6) throw new Error("Invalid deflate stream");
  const inflated = inflateStored(bytes, 2);
  const footerOffset = inflated.nextOffset;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const expectedAdler = view.getUint32(footerOffset, false);
  if (adler32(inflated.data) !== expectedAdler) throw new Error("Deflate Adler-32 mismatch");
  return inflated.data;
}
export function encodeContent(value, encoding) {
  const bytes = toBytes(value);
  if (encoding === "gzip" || encoding === "x-gzip") return gzipEncode(bytes);
  if (encoding === "deflate") return deflateEncode(bytes);
  if (encoding === "identity" || !encoding) return bytes;
  throw new Error(`Unsupported content encoding: ${encoding}`);
}
export function decodeContent(value, encoding) {
  const bytes = toBytes(value);
  if (encoding === "gzip" || encoding === "x-gzip") return gzipDecode(bytes);
  if (encoding === "deflate") return deflateDecode(bytes);
  if (encoding === "identity" || !encoding) return bytes;
  throw new Error(`Unsupported content encoding: ${encoding}`);
}
export function isCompressibleType(contentType) {
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!type) return false;
  if (type.startsWith("text/")) return true;
  if (type === "application/json" || type.endsWith("+json")) return true;
  if (type === "application/xml" || type.endsWith("+xml")) return true;
  if (type === "application/javascript" || type === "text/javascript") return true;
  if (type === "image/svg+xml") return true;
  if (type === "application/yaml" || type === "application/toml") return true;
  return false;
}
export function compression(options = {}) {
  const threshold = options.threshold ?? 1024;
  const supported = options.encodings || SUPPORTED_ENCODINGS;
  const filter = options.filter || ((ctx) => isCompressibleType(ctx.res.get("content-type")));
  return async function compressionMiddleware(ctx, next) {
    await next();
    if (ctx.res.statusCode === 204 || ctx.res.statusCode === 304) return;
    if (ctx.res.get("content-encoding")) return;
    if (ctx.req.method === "HEAD") return;
    const body = ctx.res.body;
    if (!body || body.length < threshold) return;
    if (!filter(ctx)) return;
    const encoding = negotiateEncoding(ctx.req.get("accept-encoding"), supported);
    if (!encoding || encoding === "identity") return;
    const encoded = encodeContent(body, encoding);
    ctx.res.body = encoded;
    ctx.res.set("content-encoding", encoding);
    ctx.res.set("content-length", String(encoded.length));
    ctx.res.vary("Accept-Encoding");
    ctx.res.remove("etag");
    ctx.state.compressedWith = encoding;
  };
}
export function decompressRequestBody(request) {
  const encoding = request.get("content-encoding");
  if (!encoding || encoding === "identity") return request.rawBody;
  const decoded = decodeContent(request.rawBody, encoding.trim().toLowerCase());
  request.rawBody = decoded;
  request.headers["content-length"] = String(decoded.length);
  delete request.headers["content-encoding"];
  return decoded;
}
export function compressionRatio(original, encoded) {
  const originalSize = toBytes(original).length;
  const encodedSize = toBytes(encoded).length;
  if (originalSize === 0) return 0;
  return encodedSize / originalSize;
}
