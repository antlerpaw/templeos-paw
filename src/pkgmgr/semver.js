import { SemverError } from "./errors.js";

const VERSION_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const PARTIAL_RE = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9a-zA-Z.-]+))?(?:\+([0-9a-zA-Z.-]+))?$/;
const NUMERIC_RE = /^\d+$/;

export class Version {
  constructor(major, minor, patch, prerelease = [], build = []) {
    for (const [label, value] of [["major", major], ["minor", minor], ["patch", patch]]) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new SemverError(`Invalid ${label} component: ${value}`);
      }
    }
    this.major = major;
    this.minor = minor;
    this.patch = patch;
    this.prerelease = Object.freeze([...prerelease].map(normalizePrereleaseId));
    this.build = Object.freeze([...build].map(String));
    Object.freeze(this);
  }
  get isPrerelease() { return this.prerelease.length > 0; }
  get isStable() { return this.prerelease.length === 0; }
  get tuple() { return [this.major, this.minor, this.patch]; }
  toString() {
    let out = `${this.major}.${this.minor}.${this.patch}`;
    if (this.prerelease.length) out += `-${this.prerelease.join(".")}`;
    if (this.build.length) out += `+${this.build.join(".")}`;
    return out;
  }
  format() { return this.toString(); }
  toJSON() { return this.toString(); }
  compare(other) { return compareVersions(this, other); }
  equals(other) { return compareVersions(this, other) === 0; }
  compareBuild(other) { return compareBuild(this, other); }
  inc(release, identifier) { return incVersion(this, release, identifier); }
  diff(other) { return diffVersions(this, other); }
}

export function normalizePrereleaseId(id) {
  const text = String(id);
  if (text.length === 0) throw new SemverError("Empty prerelease identifier");
  if (!/^[0-9a-zA-Z-]+$/.test(text)) throw new SemverError(`Invalid prerelease identifier: ${text}`);
  if (NUMERIC_RE.test(text)) {
    if (text.length > 1 && text.startsWith("0")) {
      throw new SemverError(`Numeric prerelease identifier has leading zero: ${text}`);
    }
    const num = Number(text);
    if (!Number.isSafeInteger(num)) throw new SemverError(`Prerelease identifier too large: ${text}`);
    return num;
  }
  return text;
}

export function parseVersion(input, options = {}) {
  if (input instanceof Version) return input;
  if (typeof input !== "string") {
    if (options.loose && input != null) return parseVersion(String(input), options);
    throw new SemverError(`Version must be a string, got ${typeof input}`, { input });
  }
  const text = input.trim();
  const match = VERSION_RE.exec(text);
  if (!match) {
    if (options.loose) {
      const coerced = coerceVersion(text);
      if (coerced) return coerced;
    }
    throw new SemverError(`Invalid semantic version: ${JSON.stringify(input)}`, { input });
  }
  const prerelease = match[4] ? match[4].split(".") : [];
  const build = match[5] ? match[5].split(".") : [];
  return new Version(Number(match[1]), Number(match[2]), Number(match[3]), prerelease, build);
}

export function tryParseVersion(input, options = {}) {
  try { return parseVersion(input, options); } catch { return null; }
}
export function validVersion(input) {
  const parsed = tryParseVersion(input);
  return parsed ? parsed.toString() : null;
}
export function isValidVersion(input) { return tryParseVersion(input) !== null; }

export function coerceVersion(input) {
  if (input instanceof Version) return input;
  if (typeof input === "number" && Number.isFinite(input)) {
    return new Version(Math.trunc(Math.abs(input)), 0, 0);
  }
  if (typeof input !== "string") return null;
  const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9a-zA-Z.-]+))?/.exec(input.trim());
  if (!match) return null;
  try {
    return new Version(
      Number(match[1]),
      Number(match[2] ?? 0),
      Number(match[3] ?? 0),
      match[4] ? match[4].split(".").filter(Boolean) : [],
    );
  } catch { return null; }
}

export function parsePartial(input) {
  if (typeof input !== "string") throw new SemverError(`Partial version must be a string: ${input}`);
  const text = input.trim();
  if (text === "" || text === "*" || text.toLowerCase() === "x") {
    return { major: null, minor: null, patch: null, prerelease: [], build: [], raw: text };
  }
  const match = PARTIAL_RE.exec(text);
  if (!match) throw new SemverError(`Invalid partial version: ${JSON.stringify(input)}`, { input });
  const part = (value) => {
    if (value === undefined || value === "*" || value.toLowerCase() === "x") return null;
    return Number(value);
  };
  let major = part(match[1]);
  let minor = part(match[2]);
  let patch = part(match[3]);
  if (major === null) { minor = null; patch = null; }
  if (minor === null) patch = null;
  return {
    major, minor, patch,
    prerelease: match[4] ? match[4].split(".").filter(Boolean) : [],
    build: match[5] ? match[5].split(".").filter(Boolean) : [],
    raw: text,
  };
}

function compareIdentifiers(a, b) {
  const aNum = typeof a === "number";
  const bNum = typeof b === "number";
  if (aNum && bNum) return a === b ? 0 : a < b ? -1 : 1;
  if (aNum) return -1;
  if (bNum) return 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

export function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  for (const key of ["major", "minor", "patch"]) {
    if (va[key] !== vb[key]) return va[key] < vb[key] ? -1 : 1;
  }
  const preA = va.prerelease;
  const preB = vb.prerelease;
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;
  const length = Math.max(preA.length, preB.length);
  for (let i = 0; i < length; i += 1) {
    if (i >= preA.length) return -1;
    if (i >= preB.length) return 1;
    const cmp = compareIdentifiers(preA[i], preB[i]);
    if (cmp !== 0) return cmp;
  }
  return 0;
}

export function compareBuild(a, b) {
  const cmp = compareVersions(a, b);
  if (cmp !== 0) return cmp;
  const va = parseVersion(a);
  const vb = parseVersion(b);
  const length = Math.max(va.build.length, vb.build.length);
  for (let i = 0; i < length; i += 1) {
    if (i >= va.build.length) return -1;
    if (i >= vb.build.length) return 1;
    const part = compareIdentifiers(
      NUMERIC_RE.test(va.build[i]) ? Number(va.build[i]) : va.build[i],
      NUMERIC_RE.test(vb.build[i]) ? Number(vb.build[i]) : vb.build[i],
    );
    if (part !== 0) return part;
  }
  return 0;
}

export function rcompareVersions(a, b) { return compareVersions(b, a); }
export function eqVersion(a, b) { return compareVersions(a, b) === 0; }
export function neqVersion(a, b) { return compareVersions(a, b) !== 0; }
export function gtVersion(a, b) { return compareVersions(a, b) > 0; }
export function gteVersion(a, b) { return compareVersions(a, b) >= 0; }
export function ltVersion(a, b) { return compareVersions(a, b) < 0; }
export function lteVersion(a, b) { return compareVersions(a, b) <= 0; }

export function sortVersions(versions, options = {}) {
  const parsed = [...versions].map((v) => parseVersion(v));
  parsed.sort(options.descending ? rcompareVersions : compareVersions);
  return options.asStrings ? parsed.map(String) : parsed;
}
export function maxVersion(versions) {
  const sorted = sortVersions(versions);
  return sorted.length ? sorted[sorted.length - 1] : null;
}
export function minVersion(versions) {
  const sorted = sortVersions(versions);
  return sorted.length ? sorted[0] : null;
}
export function dedupeVersions(versions) {
  const seen = new Map();
  for (const version of versions) {
    const parsed = parseVersion(version);
    seen.set(parsed.toString(), parsed);
  }
  return sortVersions([...seen.values()]);
}

const RELEASES = new Set([
  "major", "premajor", "minor", "preminor", "patch", "prepatch", "prerelease", "release",
]);

export function incVersion(input, release, identifier = "beta") {
  const version = parseVersion(input);
  if (!RELEASES.has(release)) throw new SemverError(`Unknown release type: ${release}`);
  const id = identifier === undefined || identifier === null ? "beta" : String(identifier);
  switch (release) {
    case "major":
      if (version.minor === 0 && version.patch === 0 && version.isPrerelease) {
        return new Version(version.major, 0, 0);
      }
      return new Version(version.major + 1, 0, 0);
    case "premajor":
      return new Version(version.major + 1, 0, 0, [id, 0]);
    case "minor":
      if (version.patch === 0 && version.isPrerelease) {
        return new Version(version.major, version.minor, 0);
      }
      return new Version(version.major, version.minor + 1, 0);
    case "preminor":
      return new Version(version.major, version.minor + 1, 0, [id, 0]);
    case "patch":
      if (version.isPrerelease) return new Version(version.major, version.minor, version.patch);
      return new Version(version.major, version.minor, version.patch + 1);
    case "prepatch":
      return new Version(version.major, version.minor, version.patch + 1, [id, 0]);
    case "release":
      return new Version(version.major, version.minor, version.patch);
    case "prerelease": {
      if (version.isPrerelease) {
        const pre = [...version.prerelease];
        let bumped = false;
        for (let i = pre.length - 1; i >= 0; i -= 1) {
          if (typeof pre[i] === "number") { pre[i] += 1; bumped = true; break; }
        }
        if (!bumped) pre.push(0);
        if (identifier !== undefined && identifier !== null && pre[0] !== id) {
          return new Version(version.major, version.minor, version.patch, [id, 0]);
        }
        return new Version(version.major, version.minor, version.patch, pre);
      }
      return new Version(version.major, version.minor, version.patch + 1, [id, 0]);
    }
    default:
      throw new SemverError(`Unknown release type: ${release}`);
  }
}

export function diffVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (compareVersions(va, vb) === 0) return null;
  const high = compareVersions(va, vb) > 0 ? va : vb;
  const low = high === va ? vb : va;
  if (high.major !== low.major) return high.isPrerelease && high.minor === 0 && high.patch === 0 ? "premajor" : "major";
  if (high.minor !== low.minor) return high.isPrerelease && high.patch === 0 ? "preminor" : "minor";
  if (high.patch !== low.patch) return high.isPrerelease ? "prepatch" : "patch";
  return "prerelease";
}

export function majorOf(input) { return parseVersion(input).major; }
export function minorOf(input) { return parseVersion(input).minor; }
export function patchOf(input) { return parseVersion(input).patch; }
export function prereleaseOf(input) {
  const version = parseVersion(input);
  return version.prerelease.length ? [...version.prerelease] : null;
}
export function stripBuild(input) {
  const v = parseVersion(input);
  return new Version(v.major, v.minor, v.patch, v.prerelease);
}
export function stripPrerelease(input) {
  const v = parseVersion(input);
  return new Version(v.major, v.minor, v.patch);
}
export function sameTuple(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  return va.major === vb.major && va.minor === vb.minor && va.patch === vb.patch;
}
export function bumpForRange(input, kind) {
  const v = parseVersion(input);
  if (kind === "caret") {
    if (v.major > 0) return new Version(v.major + 1, 0, 0);
    if (v.minor > 0) return new Version(0, v.minor + 1, 0);
    return new Version(0, 0, v.patch + 1);
  }
  if (kind === "tilde") return new Version(v.major, v.minor + 1, 0);
  throw new SemverError(`Unknown range bump kind: ${kind}`);
}
export function versionKey(input) {
  const v = parseVersion(input);
  const pre = v.prerelease.map((id) => (typeof id === "number" ? `0${String(id).padStart(12, "0")}` : `1${id}`)).join(".");
  const base = [v.major, v.minor, v.patch].map((n) => String(n).padStart(12, "0")).join(".");
  return v.prerelease.length ? `${base}-0.${pre}` : `${base}-1`;
}
