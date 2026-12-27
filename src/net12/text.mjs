const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: false });
export function encodeText(text) {
  return encoder.encode(String(text));
}
export function decodeText(bytes) {
  if (typeof bytes === "string") {
    return bytes;
  }
  return decoder.decode(toUint8Array(bytes));
}
export function toUint8Array(data) {
  if (data === null || data === undefined) {
    return new Uint8Array(0);
  }
  if (typeof data === "string") {
    return encodeText(data);
  }
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    return Uint8Array.from(data);
  }
  throw new TypeError("Unsupported data type for byte conversion");
}
export function concatBytes(chunks) {
  let total = 0;
  const arrays = [];
  for (const chunk of chunks) {
    const bytes = toUint8Array(chunk);
    arrays.push(bytes);
    total += bytes.length;
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const bytes of arrays) {
    result.set(bytes, offset);
    offset += bytes.length;
  }
  return result;
}
export function chunkBytes(data, chunkSize = 16384) {
  const bytes = toUint8Array(data);
  const size = Math.max(1, Math.floor(chunkSize) || 16384);
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(bytes.slice(offset, offset + size));
  }
  if (bytes.length === 0) {
    chunks.push(new Uint8Array(0));
  }
  return chunks;
}
export function* iterateChunks(data, chunkSize = 16384) {
  const bytes = toUint8Array(data);
  const size = Math.max(1, Math.floor(chunkSize) || 16384);
  if (bytes.length === 0) {
    yield new Uint8Array(0);
    return;
  }
  for (let offset = 0; offset < bytes.length; offset += size) {
    yield bytes.slice(offset, offset + size);
  }
}
export function asciiToWire(data) {
  const bytes = toUint8Array(data);
  const out = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte === 10 && (i === 0 || bytes[i - 1] !== 13)) {
      out.push(13);
      out.push(10);
    } else {
      out.push(byte);
    }
  }
  return Uint8Array.from(out);
}
export function wireToAscii(data) {
  const bytes = toUint8Array(data);
  const out = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte === 13 && i + 1 < bytes.length && bytes[i + 1] === 10) {
      continue;
    }
    out.push(byte);
  }
  return Uint8Array.from(out);
}
export function convertForType(data, type, direction) {
  if (type === "A") {
    if (direction === "send") {
      return asciiToWire(data);
    }
    return wireToAscii(data);
  }
  return toUint8Array(data);
}
export function normalizeNewlines(text) {
  return String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}
export function toCrlf(text) {
  return normalizeNewlines(text).replace(/\n/g, "\r\n");
}
export function splitLines(text) {
  return normalizeNewlines(text).split("\n");
}
export function bytesEqual(a, b) {
  const left = toUint8Array(a);
  const right = toUint8Array(b);
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}
export function fnv1aHash(data) {
  const bytes = toUint8Array(data);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
export function simpleChecksum(data) {
  const bytes = toUint8Array(data);
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    sum = (sum + bytes[i] * (i + 1)) >>> 0;
  }
  return sum;
}
export function formatBytes(count) {
  const value = Number(count) || 0;
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KiB`;
  }
  if (value < 1024 * 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
  }
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}
export function formatMdtm(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  const year = d.getUTCFullYear();
  const month = pad(d.getUTCMonth() + 1);
  const day = pad(d.getUTCDate());
  const hour = pad(d.getUTCHours());
  const minute = pad(d.getUTCMinutes());
  const second = pad(d.getUTCSeconds());
  return `${year}${month}${day}${hour}${minute}${second}`;
}
export function parseMdtm(text) {
  const match = String(text).trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\.\d+)?$/);
  if (!match) {
    return null;
  }
  const [, y, mo, da, h, mi, s] = match;
  const date = new Date(Date.UTC(+y, +mo - 1, +da, +h, +mi, +s));
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date;
}
export function formatUnixDate(date, now = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const month = months[d.getUTCMonth()];
  const day = String(d.getUTCDate()).padStart(2, " ");
  const ageMs = Math.abs(now.getTime() - d.getTime());
  const sixMonths = 180 * 24 * 60 * 60 * 1000;
  if (ageMs < sixMonths) {
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    return `${month} ${day} ${hh}:${mm}`;
  }
  return `${month} ${day}  ${d.getUTCFullYear()}`;
}
export function modeToString(mode, isDirectory) {
  const bits = [
    [0o400, "r"], [0o200, "w"], [0o100, "x"],
    [0o040, "r"], [0o020, "w"], [0o010, "x"],
    [0o004, "r"], [0o002, "w"], [0o001, "x"],
  ];
  let result = isDirectory ? "d" : "-";
  for (const [bit, char] of bits) {
    result += mode & bit ? char : "-";
  }
  return result;
}
export function parseModeString(text) {
  if (typeof text !== "string" || text.length < 10) {
    return null;
  }
  const chars = text.slice(1, 10);
  const values = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
  let mode = 0;
  for (let i = 0; i < 9; i += 1) {
    if (chars[i] !== "-") {
      mode |= values[i];
    }
  }
  return mode;
}
export function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
export function truncateText(text, maxLength) {
  const value = String(text);
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}
