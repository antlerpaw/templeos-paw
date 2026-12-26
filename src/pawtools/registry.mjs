import { createHash } from "node:crypto";
export class RegistryError extends Error {
  constructor(message, code = "registry-error") {
    super(message);
    this.name = "RegistryError";
    this.code = code;
  }
}
export function parseSemver(text) {
  if (typeof text !== "string") {
    throw new RegistryError("version must be a string", "bad-version");
  }
  const match = text.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/);
  if (!match) {
    throw new RegistryError(`invalid semver '${text}'`, "bad-version");
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
    build: match[5] ?? null,
    raw: text.trim(),
  };
}
export function isValidSemver(text) {
  try {
    parseSemver(text);
    return true;
  } catch {
    return false;
  }
}
export function formatSemver(version) {
  let text = `${version.major}.${version.minor}.${version.patch}`;
  if (version.prerelease && version.prerelease.length > 0) {
    text += "-" + version.prerelease.join(".");
  }
  if (version.build) {
    text += "+" + version.build;
  }
  return text;
}
export function compareSemver(a, b) {
  const left = typeof a === "string" ? parseSemver(a) : a;
  const right = typeof b === "string" ? parseSemver(b) : b;
  for (const key of ["major", "minor", "patch"]) {
    if (left[key] !== right[key]) {
      return left[key] < right[key] ? -1 : 1;
    }
  }
  const preA = left.prerelease ?? [];
  const preB = right.prerelease ?? [];
  if (preA.length === 0 && preB.length === 0) {
    return 0;
  }
  if (preA.length === 0) {
    return 1;
  }
  if (preB.length === 0) {
    return -1;
  }
  const length = Math.max(preA.length, preB.length);
  for (let i = 0; i < length; i += 1) {
    if (preA[i] === undefined) {
      return -1;
    }
    if (preB[i] === undefined) {
      return 1;
    }
    const numA = /^\d+$/.test(preA[i]) ? Number(preA[i]) : null;
    const numB = /^\d+$/.test(preB[i]) ? Number(preB[i]) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) {
        return numA < numB ? -1 : 1;
      }
      continue;
    }
    if (numA !== null) {
      return -1;
    }
    if (numB !== null) {
      return 1;
    }
    if (preA[i] !== preB[i]) {
      return preA[i] < preB[i] ? -1 : 1;
    }
  }
  return 0;
}
export function bumpSemver(text, kind) {
  const version = parseSemver(text);
  if (kind === "major") {
    return formatSemver({ major: version.major + 1, minor: 0, patch: 0, prerelease: [] });
  }
  if (kind === "minor") {
    return formatSemver({ major: version.major, minor: version.minor + 1, patch: 0, prerelease: [] });
  }
  if (kind === "patch") {
    return formatSemver({ major: version.major, minor: version.minor, patch: version.patch + 1, prerelease: [] });
  }
  if (kind === "prerelease") {
    const pre = [...version.prerelease];
    if (pre.length === 0) {
      return formatSemver({ ...version, patch: version.patch + 1, prerelease: ["0"] });
    }
    const last = pre[pre.length - 1];
    if (/^\d+$/.test(last)) {
      pre[pre.length - 1] = String(Number(last) + 1);
    } else {
      pre.push("0");
    }
    return formatSemver({ ...version, prerelease: pre });
  }
  throw new RegistryError(`unknown bump '${kind}'`, "bad-bump");
}
function parsePartial(text) {
  const cleaned = text.trim().replace(/^v/, "");
  if (cleaned === "*" || cleaned === "x" || cleaned === "X" || cleaned === "") {
    return { parts: [], prerelease: [] };
  }
  const [core, pre] = cleaned.split("-");
  const parts = core.split(".").map((part) => {
    if (part === "x" || part === "X" || part === "*") {
      return null;
    }
    if (!/^\d+$/.test(part)) {
      throw new RegistryError(`invalid version range '${text}'`, "bad-range");
    }
    return Number(part);
  });
  return {
    parts,
    prerelease: pre ? pre.split(".") : [],
  };
}
function partialToVersion(partial, fill = 0) {
  const parts = [...partial.parts];
  while (parts.length < 3) {
    parts.push(fill);
  }
  return {
    major: parts[0] ?? fill,
    minor: parts[1] ?? fill,
    patch: parts[2] ?? fill,
    prerelease: partial.prerelease,
  };
}
function satisfiesComparator(version, comparator) {
  const text = comparator.trim();
  if (!text || text === "*" || text === "x" || text === "X") {
    return true;
  }
  const match = text.match(/^(\^|~|>=|<=|>|<|=)?\s*(.+)$/);
  const op = match[1] ?? "=";
  const partial = parsePartial(match[2]);
  if (partial.parts.length === 0 || partial.parts[0] === null) {
    return true;
  }
  if (op === "^") {
    const low = partialToVersion(partial);
    let high;
    if (low.major > 0) {
      high = { major: low.major + 1, minor: 0, patch: 0, prerelease: [] };
    } else if (low.minor > 0) {
      high = { major: 0, minor: low.minor + 1, patch: 0, prerelease: [] };
    } else {
      high = { major: 0, minor: 0, patch: low.patch + 1, prerelease: [] };
    }
    return compareSemver(version, low) >= 0 && compareSemver(version, high) < 0;
  }
  if (op === "~") {
    const low = partialToVersion(partial);
    const high = partial.parts.length >= 2 && partial.parts[1] !== null
      ? { major: low.major, minor: low.minor + 1, patch: 0, prerelease: [] }
      : { major: low.major + 1, minor: 0, patch: 0, prerelease: [] };
    return compareSemver(version, low) >= 0 && compareSemver(version, high) < 0;
  }
  if (partial.parts.includes(null) || partial.parts.length < 3) {
    const low = partialToVersion(partial);
    const specified = partial.parts.filter((part) => part !== null).length;
    let high;
    if (specified <= 1) {
      high = { major: low.major + 1, minor: 0, patch: 0, prerelease: [] };
    } else {
      high = { major: low.major, minor: low.minor + 1, patch: 0, prerelease: [] };
    }
    if (op === "=") {
      return compareSemver(version, low) >= 0 && compareSemver(version, high) < 0;
    }
    if (op === ">=") {
      return compareSemver(version, low) >= 0;
    }
    if (op === "<") {
      return compareSemver(version, low) < 0;
    }
    if (op === ">") {
      return compareSemver(version, high) >= 0;
    }
    if (op === "<=") {
      return compareSemver(version, high) < 0;
    }
  }
  const target = partialToVersion(partial);
  const cmp = compareSemver(version, target);
  switch (op) {
    case "=":
      return cmp === 0;
    case ">":
      return cmp > 0;
    case ">=":
      return cmp >= 0;
    case "<":
      return cmp < 0;
    case "<=":
      return cmp <= 0;
    default:
      return false;
  }
}
export function satisfiesRange(versionText, range) {
  const version = typeof versionText === "string" ? parseSemver(versionText) : versionText;
  const alternatives = String(range).split("||").map((part) => part.trim());
  return alternatives.some((alternative) => {
    const hyphen = alternative.match(/^(\S+)\s+-\s+(\S+)$/);
    if (hyphen) {
      return satisfiesComparator(version, `>=${hyphen[1]}`) && satisfiesComparator(version, `<=${hyphen[2]}`);
    }
    const comparators = alternative.split(/\s+/).filter(Boolean);
    if (comparators.length === 0) {
      return true;
    }
    return comparators.every((comparator) => satisfiesComparator(version, comparator));
  });
}
export function maxSatisfying(versions, range) {
  const matching = versions.filter((version) => satisfiesRange(version, range));
  if (matching.length === 0) {
    return null;
  }
  matching.sort(compareSemver);
  return matching[matching.length - 1];
}
export function checksum(data) {
  const hash = createHash("sha256");
  hash.update(typeof data === "string" ? data : JSON.stringify(data));
  return "sha256-" + hash.digest("hex");
}
export function verifyChecksum(data, expected) {
  return checksum(data) === expected;
}
export const PACKAGE_NAME_RE = /^(@[a-z0-9][a-z0-9-]*\/)?[a-z0-9][a-z0-9-]*$/;
export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") {
    return ["manifest must be an object"];
  }
  if (!manifest.name || !PACKAGE_NAME_RE.test(manifest.name)) {
    errors.push(`invalid package name '${manifest.name}'`);
  }
  if (!isValidSemver(manifest.version ?? "")) {
    errors.push(`invalid version '${manifest.version}'`);
  }
  if (manifest.description !== undefined && typeof manifest.description !== "string") {
    errors.push("description must be a string");
  }
  if (manifest.main !== undefined && typeof manifest.main !== "string") {
    errors.push("main must be a string");
  }
  for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
    const deps = manifest[field];
    if (deps === undefined) {
      continue;
    }
    if (!deps || typeof deps !== "object" || Array.isArray(deps)) {
      errors.push(`${field} must be an object`);
      continue;
    }
    for (const [name, range] of Object.entries(deps)) {
      if (!PACKAGE_NAME_RE.test(name)) {
        errors.push(`invalid dependency name '${name}'`);
      }
      try {
        satisfiesRange("0.0.0", range);
      } catch {
        errors.push(`invalid range '${range}' for '${name}'`);
      }
    }
  }
  if (manifest.files !== undefined && !Array.isArray(manifest.files)) {
    errors.push("files must be an array");
  }
  if (manifest.keywords !== undefined && !Array.isArray(manifest.keywords)) {
    errors.push("keywords must be an array");
  }
  return errors;
}
export function parseManifest(text) {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (error) {
    throw new RegistryError(`manifest is not valid JSON: ${error.message}`, "bad-manifest");
  }
  const errors = validateManifest(manifest);
  if (errors.length > 0) {
    throw new RegistryError(errors.join("; "), "bad-manifest");
  }
  return normalizeManifest(manifest);
}
export function normalizeManifest(manifest) {
  return {
    name: manifest.name,
    version: formatSemver(parseSemver(manifest.version)),
    description: manifest.description ?? "",
    main: manifest.main ?? "index.paw",
    license: manifest.license ?? "MIT",
    author: manifest.author ?? null,
    keywords: [...(manifest.keywords ?? [])],
    dependencies: { ...(manifest.dependencies ?? {}) },
    devDependencies: { ...(manifest.devDependencies ?? {}) },
    peerDependencies: { ...(manifest.peerDependencies ?? {}) },
    files: [...(manifest.files ?? [])],
  };
}
export class Registry {
  constructor() {
    this.packages = new Map();
  }
  publish(manifestInput, files = {}) {
    const manifest = normalizeManifest(manifestInput);
    const errors = validateManifest(manifest);
    if (errors.length > 0) {
      throw new RegistryError(errors.join("; "), "bad-manifest");
    }
    if (!this.packages.has(manifest.name)) {
      this.packages.set(manifest.name, new Map());
    }
    const versions = this.packages.get(manifest.name);
    if (versions.has(manifest.version)) {
      throw new RegistryError(`${manifest.name}@${manifest.version} already exists`, "version-exists");
    }
    const fileList = Object.entries(files).map(([path, content]) => ({
      path,
      content: String(content),
      size: String(content).length,
      checksum: checksum(String(content)),
    }));
    const integrity = checksum(fileList.map((file) => `${file.path}:${file.checksum}`).join("\n"));
    const record = {
      manifest,
      files: fileList,
      integrity,
      publishedAt: new Date().toISOString(),
      yanked: false,
      downloads: 0,
    };
    versions.set(manifest.version, record);
    return record;
  }
  yank(name, version) {
    const record = this.getRecord(name, version);
    record.yanked = true;
    return record;
  }
  unyank(name, version) {
    const record = this.getRecord(name, version);
    record.yanked = false;
    return record;
  }
  has(name, version = null) {
    if (!this.packages.has(name)) {
      return false;
    }
    if (version === null) {
      return true;
    }
    return this.packages.get(name).has(version);
  }
  versions(name, includeYanked = false) {
    if (!this.packages.has(name)) {
      return [];
    }
    const records = [...this.packages.get(name).values()];
    const visible = includeYanked ? records : records.filter((record) => !record.yanked);
    return visible.map((record) => record.manifest.version).sort(compareSemver);
  }
  latest(name) {
    const versions = this.versions(name);
    const stable = versions.filter((version) => parseSemver(version).prerelease.length === 0);
    const pool = stable.length > 0 ? stable : versions;
    return pool.length > 0 ? pool[pool.length - 1] : null;
  }
  getRecord(name, version) {
    if (!this.packages.has(name)) {
      throw new RegistryError(`package '${name}' not found`, "not-found");
    }
    const resolved = version ?? this.latest(name);
    const record = this.packages.get(name).get(resolved);
    if (!record) {
      throw new RegistryError(`${name}@${resolved} not found`, "not-found");
    }
    return record;
  }
  metadata(name) {
    if (!this.packages.has(name)) {
      throw new RegistryError(`package '${name}' not found`, "not-found");
    }
    const versions = this.versions(name, true).map((version) => {
      const record = this.packages.get(name).get(version);
      return {
        version,
        yanked: record.yanked,
        integrity: record.integrity,
        downloads: record.downloads,
        dependencies: record.manifest.dependencies,
      };
    });
    return {
      name,
      latest: this.latest(name),
      versions,
    };
  }
  search(query) {
    const needle = String(query).toLowerCase();
    const results = [];
    for (const name of this.packages.keys()) {
      const latest = this.latest(name);
      if (!latest) {
        continue;
      }
      const record = this.getRecord(name, latest);
      const haystack = [name, record.manifest.description, ...record.manifest.keywords].join(" ").toLowerCase();
      if (haystack.includes(needle)) {
        results.push({
          name,
          version: latest,
          description: record.manifest.description,
          keywords: record.manifest.keywords,
          downloads: record.downloads,
        });
      }
    }
    results.sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name));
    return results;
  }
  resolve(rootDeps, options = {}) {
    const constraints = new Map();
    const assignment = new Map();
    const addConstraint = (name, range, from) => {
      if (!constraints.has(name)) {
        constraints.set(name, []);
      }
      constraints.get(name).push({ range, from });
    };
    for (const [name, range] of Object.entries(rootDeps)) {
      addConstraint(name, range, options.rootName ?? "<root>");
    }
    const conflicts = [];
    const solve = () => {
      let nextName = null;
      for (const name of constraints.keys()) {
        if (!assignment.has(name)) {
          nextName = name;
          break;
        }
      }
      if (nextName === null) {
        return true;
      }
      const ranges = constraints.get(nextName);
      const candidates = this.versions(nextName)
        .filter((version) => ranges.every((item) => satisfiesRange(version, item.range)))
        .sort((a, b) => compareSemver(b, a));
      if (candidates.length === 0) {
        conflicts.push({
          name: nextName,
          ranges: ranges.map((item) => `${item.range} (from ${item.from})`),
          available: this.versions(nextName),
        });
        return false;
      }
      for (const candidate of candidates) {
        const record = this.getRecord(nextName, candidate);
        assignment.set(nextName, candidate);
        const added = [];
        let consistent = true;
        for (const [depName, depRange] of Object.entries(record.manifest.dependencies)) {
          addConstraint(depName, depRange, `${nextName}@${candidate}`);
          added.push(depName);
          if (assignment.has(depName) && !satisfiesRange(assignment.get(depName), depRange)) {
            conflicts.push({
              name: depName,
              ranges: [`${depRange} (from ${nextName}@${candidate})`, `=${assignment.get(depName)} (already chosen)`],
              available: this.versions(depName),
            });
            consistent = false;
          }
        }
        if (consistent && solve()) {
          return true;
        }
        for (const depName of added) {
          const list = constraints.get(depName);
          list.pop();
          if (list.length === 0) {
            constraints.delete(depName);
          }
        }
        assignment.delete(nextName);
      }
      return false;
    };
    if (!solve()) {
      const detail = conflicts
        .slice(-3)
        .map((conflict) => `${conflict.name}: needs ${conflict.ranges.join(", ")}; available ${conflict.available.join(", ") || "none"}`)
        .join("; ");
      throw new RegistryError(`dependency conflict: ${detail}`, "conflict");
    }
    const resolved = {};
    for (const [name, version] of [...assignment.entries()].sort()) {
      resolved[name] = version;
    }
    return resolved;
  }
  makeLockfile(rootManifest, resolved) {
    const packages = {};
    for (const [name, version] of Object.entries(resolved).sort()) {
      const record = this.getRecord(name, version);
      packages[name] = {
        version,
        integrity: record.integrity,
        dependencies: record.manifest.dependencies,
      };
    }
    return {
      lockfileVersion: 1,
      name: rootManifest.name,
      version: rootManifest.version,
      packages,
    };
  }
  install(rootManifest, options = {}) {
    const deps = { ...rootManifest.dependencies };
    if (options.includeDev) {
      Object.assign(deps, rootManifest.devDependencies);
    }
    const resolved = options.lockfile
      ? Object.fromEntries(Object.entries(options.lockfile.packages).map(([name, info]) => [name, info.version]))
      : this.resolve(deps, { rootName: rootManifest.name });
    const lockfile = this.makeLockfile(rootManifest, resolved);
    if (options.lockfile) {
      const problems = verifyLockfile(options.lockfile, this);
      if (problems.length > 0) {
        throw new RegistryError(`lockfile verification failed: ${problems.join("; ")}`, "lockfile-mismatch");
      }
    }
    const files = new Map();
    const installed = [];
    for (const [name, version] of Object.entries(resolved)) {
      const record = this.getRecord(name, version);
      record.downloads += 1;
      for (const file of record.files) {
        if (!verifyChecksum(file.content, file.checksum)) {
          throw new RegistryError(`checksum mismatch for ${name}/${file.path}`, "checksum");
        }
        files.set(`paw_modules/${name}/${file.path}`, file.content);
      }
      files.set(
        `paw_modules/${name}/paw.json`,
        JSON.stringify(record.manifest, null, 2) + "\n",
      );
      installed.push({ name, version, integrity: record.integrity });
    }
    return {
      resolved,
      lockfile,
      files,
      installed,
    };
  }
  toJSON() {
    const out = {};
    for (const [name, versions] of this.packages) {
      out[name] = {};
      for (const [version, record] of versions) {
        out[name][version] = {
          manifest: record.manifest,
          files: Object.fromEntries(record.files.map((file) => [file.path, file.content])),
          yanked: record.yanked,
          downloads: record.downloads,
        };
      }
    }
    return out;
  }
  static fromJSON(data) {
    const registry = new Registry();
    for (const versions of Object.values(data)) {
      for (const saved of Object.values(versions)) {
        const record = registry.publish(saved.manifest, saved.files);
        record.yanked = Boolean(saved.yanked);
        record.downloads = saved.downloads ?? 0;
      }
    }
    return registry;
  }
}
export function serializeLockfile(lockfile) {
  return JSON.stringify(lockfile, null, 2) + "\n";
}
export function parseLockfile(text) {
  let lockfile;
  try {
    lockfile = JSON.parse(text);
  } catch (error) {
    throw new RegistryError(`lockfile is not valid JSON: ${error.message}`, "bad-lockfile");
  }
  if (lockfile.lockfileVersion !== 1 || !lockfile.packages || typeof lockfile.packages !== "object") {
    throw new RegistryError("unsupported lockfile format", "bad-lockfile");
  }
  return lockfile;
}
export function verifyLockfile(lockfile, registry) {
  const problems = [];
  for (const [name, info] of Object.entries(lockfile.packages)) {
    if (!registry.has(name, info.version)) {
      problems.push(`${name}@${info.version} missing from registry`);
      continue;
    }
    const record = registry.getRecord(name, info.version);
    if (record.integrity !== info.integrity) {
      problems.push(`${name}@${info.version} integrity mismatch`);
    }
    for (const [depName, depRange] of Object.entries(info.dependencies ?? {})) {
      const locked = lockfile.packages[depName];
      if (!locked) {
        problems.push(`${name} needs ${depName} ${depRange} but it is not locked`);
      } else if (!satisfiesRange(locked.version, depRange)) {
        problems.push(`${name} needs ${depName} ${depRange} but lock has ${locked.version}`);
      }
    }
  }
  return problems;
}
export function diffLockfiles(before, after) {
  const added = [];
  const removed = [];
  const changed = [];
  for (const [name, info] of Object.entries(after.packages)) {
    if (!before.packages[name]) {
      added.push({ name, version: info.version });
    } else if (before.packages[name].version !== info.version) {
      changed.push({ name, from: before.packages[name].version, to: info.version });
    }
  }
  for (const [name, info] of Object.entries(before.packages)) {
    if (!after.packages[name]) {
      removed.push({ name, version: info.version });
    }
  }
  return { added, removed, changed };
}
