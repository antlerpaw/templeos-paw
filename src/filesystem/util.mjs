export class FsError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "FsError";
    this.code = code;
  }
}
export class CrashError extends Error {
  constructor(point) {
    super(`simulated crash at ${point}`);
    this.name = "CrashError";
    this.code = "ECRASH";
    this.point = point;
  }
}
export function fail(code, message) {
  throw new FsError(code, message);
}
export function assertFs(condition, code, message) {
  if (!condition) fail(code, message);
}
export function alignUp(value, alignment) {
  const rem = value % alignment;
  return rem === 0 ? value : value + (alignment - rem);
}
export function alignDown(value, alignment) {
  return value - (value % alignment);
}
export function clamp(value, low, high) {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}
export function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });
export function utf8Encode(text) {
  return textEncoder.encode(String(text));
}
export function utf8Decode(bytes) {
  return textDecoder.decode(bytes);
}
export function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (typeof data === "string") return utf8Encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) return Uint8Array.from(data);
  fail("EINVAL", "expected string, Uint8Array, ArrayBuffer or number[]");
}
export function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
export function bytesToHex(bytes) {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}
export function hexToBytes(hex) {
  assertFs(typeof hex === "string" && hex.length % 2 === 0, "EINVAL", "bad hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const value = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    assertFs(Number.isFinite(value), "EINVAL", "bad hex digit");
    out[i] = value;
  }
  return out;
}
export function compareBytes(a, b) {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  if (a.length === b.length) return 0;
  return a.length < b.length ? -1 : 1;
}
export function fnv1a(bytes, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function formatBytes(count) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = count;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const shown = unit === 0 ? String(value) : value.toFixed(2);
  return `${shown} ${units[unit]}`;
}
export class VirtualClock {
  constructor(startSeconds = 1700000000) {
    this.current = Math.floor(startSeconds);
  }
  now() {
    return this.current;
  }
  tick(seconds = 1) {
    this.current += Math.max(0, Math.floor(seconds));
    return this.current;
  }
  set(seconds) {
    assertFs(Number.isFinite(seconds) && seconds >= 0, "EINVAL", "bad time");
    this.current = Math.floor(seconds);
    return this.current;
  }
  advance(seconds) {
    return this.tick(seconds);
  }
  toDate() {
    return new Date(this.current * 1000);
  }
}
export class SeededRng {
  constructor(seed = 0x9e3779b9) {
    this.state = (seed >>> 0) || 0x2545f491;
  }
  nextU32() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  bytes(length) {
    const out = new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      const value = this.nextU32();
      for (let i = 0; i < 4 && offset < length; i++) {
        out[offset++] = (value >>> (i * 8)) & 0xff;
      }
    }
    return out;
  }
  intBelow(limit) {
    assertFs(limit > 0, "EINVAL", "bad rng limit");
    return this.nextU32() % limit;
  }
}
export function randomBytes(length, rng = null) {
  if (rng && typeof rng.bytes === "function") return rng.bytes(length);
  const out = new Uint8Array(length);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  return new SeededRng(Date.now() & 0xffffffff).bytes(length);
}
export function normalizePath(path, cwd = "/") {
  assertFs(typeof path === "string" && path.length > 0, "EINVAL", "empty path");
  assertFs(!path.includes("\0"), "EINVAL", "NUL in path");
  const joined = path.startsWith("/") ? path : `${cwd.replace(/\/$/, "")}/${path}`;
  const parts = [];
  for (const part of joined.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}
export function splitPath(path) {
  const normalized = normalizePath(path);
  if (normalized === "/") return [];
  return normalized.slice(1).split("/");
}
export function basename(path) {
  const parts = splitPath(path);
  return parts.length ? parts[parts.length - 1] : "/";
}
export function dirname(path) {
  const parts = splitPath(path);
  if (parts.length <= 1) return "/";
  return `/${parts.slice(0, -1).join("/")}`;
}
export function joinPath(base, name) {
  if (base === "/") return `/${name}`;
  return `${base.replace(/\/$/, "")}/${name}`;
}
export function isSubpath(parent, child) {
  const p = normalizePath(parent);
  const c = normalizePath(child);
  if (p === "/") return c !== "/";
  return c.startsWith(`${p}/`);
}
export function validateName(name) {
  assertFs(typeof name === "string" && name.length > 0, "EINVAL", "empty name");
  assertFs(name !== "." && name !== "..", "EINVAL", "reserved name");
  assertFs(!name.includes("/") && !name.includes("\0"), "EINVAL", "bad name");
  assertFs(utf8Encode(name).length <= 255, "ENAMETOOLONG", "name too long");
  return name;
}
export const MODE = {
  ownerRead: 0o400,
  ownerWrite: 0o200,
  ownerExec: 0o100,
  groupRead: 0o040,
  groupWrite: 0o020,
  groupExec: 0o010,
  otherRead: 0o004,
  otherWrite: 0o002,
  otherExec: 0o001,
};
export function modeToString(type, mode) {
  const kind = type === 2 ? "d" : type === 3 ? "l" : type === 1 ? "-" : "?";
  const bits = [
    [0o400, "r"], [0o200, "w"], [0o100, "x"],
    [0o040, "r"], [0o020, "w"], [0o010, "x"],
    [0o004, "r"], [0o002, "w"], [0o001, "x"],
  ];
  let out = kind;
  for (const [bit, letter] of bits) out += mode & bit ? letter : "-";
  return out;
}
export function permissionBitsFor(inode, user) {
  if (!user) return 7;
  if (user.uid === 0) return 7;
  if (inode.uid === user.uid) return (inode.mode >> 6) & 7;
  const groups = user.groups || [user.gid];
  if (groups.includes(inode.gid)) return (inode.mode >> 3) & 7;
  return inode.mode & 7;
}
export function canAccess(inode, user, need) {
  const have = permissionBitsFor(inode, user);
  return (have & need) === need;
}
export function requireAccess(inode, user, need, what = "path") {
  if (!canAccess(inode, user, need)) {
    fail("EACCES", `permission denied: ${what}`);
  }
}
export function readU16(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}
export function readU32(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}
export function writeU16(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}
export function writeU32(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}
export function writeMagic(bytes, offset, magic) {
  const encoded = utf8Encode(magic);
  bytes.set(encoded.subarray(0, 4), offset);
}
export function readMagic(bytes, offset) {
  return utf8Decode(bytes.subarray(offset, offset + 4));
}
export function globToRegExp(pattern) {
  let source = "^";
  for (const ch of pattern) {
    if (ch === "*") source += ".*";
    else if (ch === "?") source += ".";
    else source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  source += "$";
  return new RegExp(source);
}
