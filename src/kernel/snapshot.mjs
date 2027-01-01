// Whole-OS snapshot envelope: canonical serialization, dual checksum,
// optional gzip compression, version migration and structural diffing.
import { gzipSync, gunzipSync } from "node:zlib";
import { kerr } from "./errors.mjs";
import {
  canonicalStringify, canonicalParse, checksum, verifyChecksum,
  bytesToBase64, base64ToBytes, toBytes,
} from "./checksum.mjs";
export const SNAPSHOT_MAGIC = "TEMPLEOS-PAW-SNAPSHOT";
export const SNAPSHOT_VERSION = 2;
export const DEFAULT_SNAPSHOT_LIMITS = Object.freeze({ maxStoredBytes: 32 * 1024 * 1024, maxExpandedBytes: 128 * 1024 * 1024 });
// v1 snapshots stored sections under `parts` and had no meta block; migrate
// them forward instead of refusing to boot an old save.
export function migrateSnapshot(envelope) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw kerr("EINVAL", "snapshot is not an object");
  if (envelope.magic !== SNAPSHOT_MAGIC) throw kerr("EINVAL", `bad snapshot magic ${envelope.magic}`);
  if (envelope.version === SNAPSHOT_VERSION) {
    if (!envelope.sections || typeof envelope.sections !== "object" || Array.isArray(envelope.sections)) throw kerr("EINVAL", "snapshot sections must be an object");
    if (!envelope.checksum || typeof envelope.checksum !== "object") throw kerr("EINVAL", "snapshot checksum is missing");
    return envelope;
  }
  if (envelope.version === 1) {
    const sections = envelope.parts ?? envelope.sections ?? {};
    const migrated = {
      magic: SNAPSHOT_MAGIC, version: SNAPSHOT_VERSION,
      meta: { migratedFrom: 1, createdTick: envelope.createdTick ?? 0 },
      sections,
    };
    migrated.checksum = checksum(canonicalStringify(sections));
    return migrated;
  }
  throw kerr("EINVAL", `unsupported snapshot version ${envelope.version}`);
}
export function createSnapshot(sections, meta = {}) {
  if (!sections || typeof sections !== "object" || Array.isArray(sections)) {
    throw kerr("EINVAL", "snapshot sections must be an object");
  }
  const names = Object.keys(sections);
  if (names.length === 0) throw kerr("EINVAL", "snapshot has no sections");
  for (const name of names) {
    if (sections[name] === undefined) throw kerr("EINVAL", `section ${name} is undefined`);
  }
  const body = canonicalStringify(sections);
  return {
    magic: SNAPSHOT_MAGIC,
    version: SNAPSHOT_VERSION,
    meta: { createdTick: 0, hostname: "templeos-paw", ...meta, sectionNames: names.sort() },
    sections: canonicalParse(body), // detached deep copy
    checksum: checksum(body),
  };
}
export function verifySnapshot(envelope) {
  try {
    const migrated = migrateSnapshot(envelope);
    const body = canonicalStringify(migrated.sections);
    if (!verifyChecksum(body, migrated.checksum)) {
      return { ok: false, reason: "checksum mismatch", sections: Object.keys(migrated.sections ?? {}) };
    }
    return { ok: true, reason: "checksum verified", sections: Object.keys(migrated.sections), version: migrated.version };
  } catch (e) {
    return { ok: false, reason: e.message, sections: [] };
  }
}
export function parseSnapshot(envelope) {
  const migrated = migrateSnapshot(envelope);
  const check = verifySnapshot(migrated);
  if (!check.ok) throw kerr("EIO", `snapshot corrupt: ${check.reason}`);
  return migrated;
}
export function snapshotToString(envelope) {
  return canonicalStringify(parseSnapshot(envelope));
}
export function snapshotFromString(text) {
  if (typeof text !== "string") throw kerr("EINVAL", "snapshot text must be a string");
  let parsed;
  try { parsed = canonicalParse(text); }
  catch { throw kerr("EINVAL", "snapshot text is not valid canonical JSON"); }
  return parseSnapshot(parsed);
}
export function snapshotToBuffer(envelope, { compress = true, maxExpandedBytes = DEFAULT_SNAPSHOT_LIMITS.maxExpandedBytes, maxStoredBytes = DEFAULT_SNAPSHOT_LIMITS.maxStoredBytes } = {}) {
  const text = snapshotToString(envelope);
  const raw = toBytes(text);
  if (raw.length > maxExpandedBytes) throw kerr("EFBIG", `expanded snapshot exceeds ${maxExpandedBytes} bytes`);
  if (!compress) {
    if (raw.length > maxStoredBytes) throw kerr("EFBIG", `stored snapshot exceeds ${maxStoredBytes} bytes`);
    return { buffer: Buffer.from(raw), compressed: false, originalBytes: raw.length, storedBytes: raw.length };
  }
  const gz = gzipSync(Buffer.from(raw), { level: 9 });
  // Prefix marks compression so restore never has to guess.
  const framed = Buffer.concat([Buffer.from("TPGZ1:"), gz]);
  if (framed.length > maxStoredBytes) throw kerr("EFBIG", `stored snapshot exceeds ${maxStoredBytes} bytes`);
  return { buffer: framed, compressed: true, originalBytes: raw.length, storedBytes: framed.length };
}
export function snapshotFromBuffer(buffer, { maxExpandedBytes = DEFAULT_SNAPSHOT_LIMITS.maxExpandedBytes, maxStoredBytes = DEFAULT_SNAPSHOT_LIMITS.maxStoredBytes } = {}) {
  let buf;
  try { buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(toBytes(buffer)); }
  catch { throw kerr("EINVAL", "snapshot buffer must be bytes"); }
  if (buf.length > maxStoredBytes) throw kerr("EFBIG", `stored snapshot exceeds ${maxStoredBytes} bytes`);
  const prefix = Buffer.from("TPGZ1:");
  if (buf.subarray(0, prefix.length).equals(prefix)) {
    let text;
    try { text = gunzipSync(buf.subarray(prefix.length), { maxOutputLength: maxExpandedBytes }).toString("utf8"); }
    catch { throw kerr("EIO", "snapshot gzip stream corrupt"); }
    if (Buffer.byteLength(text, "utf8") > maxExpandedBytes) throw kerr("EFBIG", `expanded snapshot exceeds ${maxExpandedBytes} bytes`);
    return snapshotFromString(text);
  }
  if (buf.length > maxExpandedBytes) throw kerr("EFBIG", `expanded snapshot exceeds ${maxExpandedBytes} bytes`);
  return snapshotFromString(buf.toString("utf8"));
}
export function snapshotToBase64(envelope, opts = {}) {
  const { buffer, compressed, originalBytes, storedBytes } = snapshotToBuffer(envelope, opts);
  return { base64: bytesToBase64(buffer), compressed, originalBytes, storedBytes };
}
export function snapshotFromBase64(base64) {
  return snapshotFromBuffer(base64ToBytes(base64));
}
// Structural diff between two snapshots: which sections changed, and for
// object sections which top-level keys were added/removed/modified. Used by
// the kernel to report what a restore would roll back.
export function diffSnapshots(a, b) {
  const left = parseSnapshot(a).sections;
  const right = parseSnapshot(b).sections;
  const names = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  const sections = {};
  let changedSections = 0;
  for (const name of names) {
    if (!(name in left)) { sections[name] = { status: "added" }; changedSections++; continue; }
    if (!(name in right)) { sections[name] = { status: "removed" }; changedSections++; continue; }
    if (canonicalStringify(left[name]) === canonicalStringify(right[name])) {
      sections[name] = { status: "unchanged" };
      continue;
    }
    changedSections++;
    const detail = { status: "modified" };
    if (isPlainObject(left[name]) && isPlainObject(right[name])) {
      const keys = [...new Set([...Object.keys(left[name]), ...Object.keys(right[name])])].sort();
      detail.addedKeys = keys.filter((k) => !(k in left[name]));
      detail.removedKeys = keys.filter((k) => !(k in right[name]));
      detail.modifiedKeys = keys.filter((k) =>
        k in left[name] && k in right[name] &&
        canonicalStringify(left[name][k]) !== canonicalStringify(right[name][k]));
    }
    sections[name] = detail;
  }
  return { changedSections, totalSections: names.length, sections };
}
function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Uint8Array);
}
export function snapshotInfo(envelope) {
  const parsed = parseSnapshot(envelope);
  const body = canonicalStringify(parsed.sections);
  return {
    magic: parsed.magic, version: parsed.version, meta: parsed.meta,
    sections: Object.keys(parsed.sections).sort(),
    sectionSizes: Object.fromEntries(
      Object.entries(parsed.sections).map(([k, v]) => [k, canonicalStringify(v).length])),
    bodyBytes: toBytes(body).length,
    checksum: parsed.checksum,
  };
}
// Incremental snapshot: only sections whose checksum changed since the base
// are carried, plus the base checksum so applying it to the wrong base
// fails loudly instead of producing a franken-state.
export function createIncrementalSnapshot(baseEnvelope, sections, meta = {}) {
  const base = parseSnapshot(baseEnvelope);
  const changed = {};
  for (const [name, value] of Object.entries(sections)) {
    if (canonicalStringify(base.sections[name]) !== canonicalStringify(value)) changed[name] = value;
  }
  const removed = Object.keys(base.sections).filter((name) => !(name in sections));
  return {
    magic: SNAPSHOT_MAGIC, version: SNAPSHOT_VERSION, incremental: true,
    baseChecksum: base.checksum,
    meta: { ...meta, changedSections: Object.keys(changed).sort(), removedSections: removed },
    sections: changed, removedSections: removed,
    checksum: checksum(canonicalStringify(changed)),
  };
}
export function applyIncrementalSnapshot(baseEnvelope, incremental) {
  const base = parseSnapshot(baseEnvelope);
  if (!incremental?.incremental) throw kerr("EINVAL", "not an incremental snapshot");
  if (!verifyChecksum(canonicalStringify(base.sections), incremental.baseChecksum)) {
    throw kerr("EINVAL", "incremental snapshot base checksum mismatch");
  }
  if (!verifyChecksum(canonicalStringify(incremental.sections), incremental.checksum)) {
    throw kerr("EIO", "incremental snapshot checksum mismatch");
  }
  const sections = { ...structuredClone(base.sections), ...structuredClone(incremental.sections) };
  for (const name of incremental.removedSections ?? []) delete sections[name];
  return createSnapshot(sections, { ...base.meta, appliedIncremental: true });
}
