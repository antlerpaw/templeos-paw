import { createHash, timingSafeEqual } from "node:crypto";
import { IntegrityError } from "./errors.js";

export const SUPPORTED_ALGORITHMS = Object.freeze(["sha512", "sha384", "sha256", "sha1"]);
const DIGEST_LENGTHS = { sha512: 64, sha384: 48, sha256: 32, sha1: 20 };

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data === null || data === undefined) return Buffer.alloc(0);
  return Buffer.from(canonicalStringify(data), "utf8");
}

export function canonicalStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(",")}]`;
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  const keys = Object.keys(value).sort();
  const parts = [];
  for (const key of keys) {
    if (value[key] === undefined || typeof value[key] === "function") continue;
    parts.push(`${JSON.stringify(key)}:${canonicalStringify(value[key])}`);
  }
  return `{${parts.join(",")}}`;
}

export function computeDigest(data, algorithm = "sha512", encoding = "base64") {
  if (!SUPPORTED_ALGORITHMS.includes(algorithm)) {
    throw new IntegrityError(`Unsupported integrity algorithm: ${algorithm}`, { algorithm });
  }
  return createHash(algorithm).update(toBuffer(data)).digest(encoding);
}

export function computeIntegrity(data, algorithm = "sha512") {
  return `${algorithm}-${computeDigest(data, algorithm, "base64")}`;
}

export function computeIntegritySet(data, algorithms = ["sha512", "sha256"]) {
  return algorithms.map((algorithm) => computeIntegrity(data, algorithm)).join(" ");
}

export function parseIntegrity(input) {
  if (typeof input !== "string" || input.trim() === "") {
    throw new IntegrityError("Integrity value must be a non-empty string", { input });
  }
  const entries = [];
  for (const token of input.trim().split(/\s+/)) {
    const dash = token.indexOf("-");
    if (dash <= 0) throw new IntegrityError(`Malformed integrity token: ${token}`, { token });
    const algorithm = token.slice(0, dash);
    let digest = token.slice(dash + 1);
    let options = "";
    const query = digest.indexOf("?");
    if (query >= 0) {
      options = digest.slice(query + 1);
      digest = digest.slice(0, query);
    }
    if (!SUPPORTED_ALGORITHMS.includes(algorithm)) {
      throw new IntegrityError(`Unsupported integrity algorithm: ${algorithm}`, { algorithm });
    }
    let decoded;
    try { decoded = Buffer.from(digest, "base64"); } catch {
      throw new IntegrityError(`Integrity digest is not valid base64: ${token}`, { token });
    }
    if (decoded.length !== DIGEST_LENGTHS[algorithm]) {
      throw new IntegrityError(
        `Integrity digest for ${algorithm} must decode to ${DIGEST_LENGTHS[algorithm]} bytes, got ${decoded.length}`,
        { algorithm, token },
      );
    }
    entries.push({ algorithm, digest, options, raw: token });
  }
  return entries;
}

export function tryParseIntegrity(input) {
  try { return parseIntegrity(input); } catch { return null; }
}
export function isValidIntegrity(input) { return tryParseIntegrity(input) !== null; }

export function strongestAlgorithm(entries) {
  const order = ["sha512", "sha384", "sha256", "sha1"];
  for (const algorithm of order) {
    if (entries.some((entry) => entry.algorithm === algorithm)) return algorithm;
  }
  return null;
}

export function verifyIntegrity(data, integrity, options = {}) {
  const entries = parseIntegrity(integrity);
  const algorithm = options.algorithm ?? strongestAlgorithm(entries);
  const relevant = entries.filter((entry) => entry.algorithm === algorithm);
  if (relevant.length === 0) {
    throw new IntegrityError(`No ${algorithm} entry in integrity value`, { integrity });
  }
  const actual = Buffer.from(computeDigest(data, algorithm, "base64"), "base64");
  for (const entry of relevant) {
    const expected = Buffer.from(entry.digest, "base64");
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) return true;
  }
  return false;
}

export function assertIntegrity(data, integrity, label = "package") {
  if (!verifyIntegrity(data, integrity)) {
    const entries = parseIntegrity(integrity);
    const algorithm = strongestAlgorithm(entries);
    throw new IntegrityError(
      `Integrity check failed for ${label}: expected ${integrity}, `
      + `computed ${computeIntegrity(data, algorithm)}`,
      { label, expected: integrity, actual: computeIntegrity(data, algorithm) },
    );
  }
  return true;
}

export function integrityFromHex(hex, algorithm = "sha256") {
  if (!SUPPORTED_ALGORITHMS.includes(algorithm)) {
    throw new IntegrityError(`Unsupported integrity algorithm: ${algorithm}`);
  }
  const buffer = Buffer.from(String(hex).replace(/^0x/, ""), "hex");
  if (buffer.length !== DIGEST_LENGTHS[algorithm]) {
    throw new IntegrityError(`Hex digest length mismatch for ${algorithm}`);
  }
  return `${algorithm}-${buffer.toString("base64")}`;
}

export function integrityToHex(integrity) {
  const entries = parseIntegrity(integrity);
  const algorithm = strongestAlgorithm(entries);
  const entry = entries.find((candidate) => candidate.algorithm === algorithm);
  return Buffer.from(entry.digest, "base64").toString("hex");
}

export function hashObject(value, algorithm = "sha256") {
  return computeDigest(canonicalStringify(value), algorithm, "hex");
}

export function hashPackageContents(files, algorithm = "sha512") {
  const hash = createHash(algorithm);
  const names = Object.keys(files).sort();
  for (const name of names) {
    hash.update(name, "utf8");
    hash.update("\0", "utf8");
    hash.update(toBuffer(files[name]));
    hash.update("\0", "utf8");
  }
  return `${algorithm}-${hash.digest("base64")}`;
}

export function fingerprint(name, version, integrity) {
  return hashObject({ name, version: String(version), integrity }, "sha256").slice(0, 32);
}

export function compareIntegrity(a, b) {
  const entriesA = parseIntegrity(a);
  const entriesB = parseIntegrity(b);
  const setA = new Set(entriesA.map((entry) => `${entry.algorithm}-${entry.digest}`));
  return entriesB.some((entry) => setA.has(`${entry.algorithm}-${entry.digest}`));
}

export class IntegrityStore {
  constructor() { this.records = new Map(); }
  record(name, version, data, algorithm = "sha512") {
    const integrity = computeIntegrity(data, algorithm);
    this.records.set(`${name}@${version}`, { name, version: String(version), integrity });
    return integrity;
  }
  expect(name, version, integrity) {
    parseIntegrity(integrity);
    this.records.set(`${name}@${version}`, { name, version: String(version), integrity });
    return integrity;
  }
  get(name, version) { return this.records.get(`${name}@${version}`)?.integrity ?? null; }
  has(name, version) { return this.records.has(`${name}@${version}`); }
  verify(name, version, data) {
    const integrity = this.get(name, version);
    if (!integrity) throw new IntegrityError(`No integrity recorded for ${name}@${version}`);
    return assertIntegrity(data, integrity, `${name}@${version}`);
  }
  remove(name, version) { return this.records.delete(`${name}@${version}`); }
  entries() { return [...this.records.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`)); }
  toJSON() { return { records: this.entries() }; }
  static fromJSON(json) {
    const store = new IntegrityStore();
    for (const record of json?.records ?? []) store.expect(record.name, record.version, record.integrity);
    return store;
  }
}
