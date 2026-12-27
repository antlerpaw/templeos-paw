// Browser shim for node:zlib. Sync deflate/inflate cannot use the async
// CompressionStream API, so these throw a clear error; engines still load
// and every other path works. Stored-block deflate is real (valid zlib
// stream, no compression) so round-trips through node inflate succeed.
import { PawBuffer } from "../_engine.mjs";

function adler32(bytes) {
  let a = 1, b = 0;
  for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}
function crc32(bytes) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = Array.from({ length: 256 }, (_, n) => {
      let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
    });
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function storedDeflate(bytes) {
  const chunks = [];
  for (let off = 0; off < bytes.length || off === 0; off += 65535) {
    const chunk = bytes.subarray(off, off + 65535);
    const last = off + chunk.length >= bytes.length ? 1 : 0;
    const head = new PawBuffer(5);
    head[0] = last; head.writeUInt16LE(chunk.length, 1); head.writeUInt16LE(~chunk.length & 0xffff, 3);
    chunks.push(head, PawBuffer.from(chunk));
    if (last) break;
  }
  return PawBuffer.concat(chunks);
}
const toBytes = (d) => typeof d === "string" ? PawBuffer.from(d) : PawBuffer.from(d);
export function deflateRawSync(data) { return storedDeflate(toBytes(data)); }
export function deflateSync(data) {
  const bytes = toBytes(data);
  const tail = new PawBuffer(4); tail.writeUInt32BE(adler32(bytes));
  return PawBuffer.concat([PawBuffer.from([0x78, 0x01]), storedDeflate(bytes), tail]);
}
export function gzipSync(data) {
  const bytes = toBytes(data);
  const head = PawBuffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
  const tail = new PawBuffer(8); tail.writeUInt32LE(crc32(bytes), 0); tail.writeUInt32LE(bytes.length >>> 0, 4);
  return PawBuffer.concat([head, storedDeflate(bytes), tail]);
}
const noInflate = (name) => () => { throw new Error(`node:zlib shim: ${name} niedostępne synchronicznie w przeglądarce (deflate/gzip działają)`); };
export const inflateSync = noInflate("inflateSync");
export const inflateRawSync = noInflate("inflateRawSync");
export const gunzipSync = noInflate("gunzipSync");
export const unzipSync = noInflate("unzipSync");
export const constants = { Z_NO_FLUSH: 0, Z_FINISH: 4, Z_DEFAULT_COMPRESSION: -1, Z_BEST_COMPRESSION: 9, Z_BEST_SPEED: 1 };
export default { deflateSync, deflateRawSync, gzipSync, inflateSync, inflateRawSync, gunzipSync, unzipSync, constants };
