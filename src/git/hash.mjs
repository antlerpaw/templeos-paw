import { createHash } from 'node:crypto';

export const OID_HEX_LENGTH = 40;
export const OID_BYTE_LENGTH = 20;
export const ZERO_OID = '0'.repeat(OID_HEX_LENGTH);
export const OBJECT_TYPES = Object.freeze(['blob', 'tree', 'commit', 'tag']);
export const TYPE_CODES = Object.freeze({ commit: 1, tree: 2, blob: 3, tag: 4, ofsDelta: 6, refDelta: 7 });
export const CODE_TYPES = Object.freeze({ 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag', 6: 'ofs-delta', 7: 'ref-delta' });

export function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  if (value === null || value === undefined) return Buffer.alloc(0);
  throw new TypeError(`cannot convert ${typeof value} to Buffer`);
}

export function sha1Buffer(data) {
  return createHash('sha1').update(toBuffer(data)).digest();
}

export function sha1Hex(data) {
  return createHash('sha1').update(toBuffer(data)).digest('hex');
}

export function isOid(value) {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
}

export function isShortOid(value) {
  return typeof value === 'string' && /^[0-9a-f]{4,40}$/.test(value);
}

export function assertOid(value, label = 'oid') {
  if (!isOid(value)) throw new TypeError(`invalid ${label}: ${String(value)}`);
  return value;
}

export function oidToBuffer(oid) {
  assertOid(oid);
  return Buffer.from(oid, 'hex');
}

export function bufferToOid(buffer) {
  const bytes = toBuffer(buffer);
  if (bytes.length !== OID_BYTE_LENGTH) throw new RangeError(`oid buffer must be 20 bytes, got ${bytes.length}`);
  return bytes.toString('hex');
}

export function compareOid(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function assertObjectType(type) {
  if (!OBJECT_TYPES.includes(type)) throw new TypeError(`invalid object type: ${String(type)}`);
  return type;
}

export function objectHeader(type, size) {
  assertObjectType(type);
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError(`invalid object size: ${size}`);
  return Buffer.from(`${type} ${size}\0`, 'utf8');
}

export function frameObject(type, payload) {
  const body = toBuffer(payload);
  return Buffer.concat([objectHeader(type, body.length), body]);
}

export function hashObject(type, payload) {
  return sha1Hex(frameObject(type, payload));
}

export function parseObjectFrame(framed) {
  const bytes = toBuffer(framed);
  const nul = bytes.indexOf(0);
  if (nul < 0) throw new Error('corrupt object: missing header terminator');
  const header = bytes.subarray(0, nul).toString('utf8');
  const match = /^(blob|tree|commit|tag) ([0-9]+)$/.exec(header);
  if (!match) throw new Error(`corrupt object header: ${JSON.stringify(header)}`);
  const type = match[1];
  const size = Number(match[2]);
  const payload = bytes.subarray(nul + 1);
  if (payload.length !== size) throw new Error(`corrupt object: header size ${size}, actual ${payload.length}`);
  return { type, size, payload: Buffer.from(payload) };
}

export function verifyObjectFrame(framed, expectedOid) {
  const parsed = parseObjectFrame(framed);
  const oid = sha1Hex(framed);
  if (expectedOid !== undefined && oid !== expectedOid) {
    throw new Error(`object hash mismatch: expected ${expectedOid}, got ${oid}`);
  }
  return { ...parsed, oid };
}

export const EMPTY_BLOB_OID = hashObject('blob', Buffer.alloc(0));
export const EMPTY_TREE_OID = hashObject('tree', Buffer.alloc(0));

export function crc32(data, initial = 0) {
  const bytes = toBuffer(data);
  let crc = (initial ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function commonPrefixLength(a, b) {
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while (index < limit && a[index] === b[index]) index += 1;
  return index;
}

export function abbreviateOid(oid, candidates = [], minimum = 7) {
  assertOid(oid);
  let length = Math.max(4, minimum);
  while (length < OID_HEX_LENGTH) {
    const prefix = oid.slice(0, length);
    const collisions = candidates.filter((candidate) => candidate !== oid && candidate.startsWith(prefix));
    if (collisions.length === 0) break;
    length += 1;
  }
  return oid.slice(0, length);
}

export function findByPrefix(prefix, candidates) {
  if (!isShortOid(prefix)) throw new TypeError(`invalid oid prefix: ${String(prefix)}`);
  const matches = [...new Set(candidates)].filter((oid) => oid.startsWith(prefix)).sort();
  if (matches.length === 0) throw new Error(`object not found for prefix ${prefix}`);
  if (matches.length > 1 && prefix.length < OID_HEX_LENGTH) {
    throw new Error(`short object ID ${prefix} is ambiguous: ${matches.join(', ')}`);
  }
  return matches[0];
}
