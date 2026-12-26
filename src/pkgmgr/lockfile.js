import { LockfileError } from "./errors.js";
import { satisfiesRange } from "./range.js";
import { compareVersions } from "./semver.js";
import { isValidIntegrity } from "./integrity.js";
import { normalizeResolved, pruneResolved, reachableFrom } from "./graph.js";
import { normalizeRootDeps } from "./resolver.js";

export const LOCKFILE_VERSION = 3;

function sortedObject(object) {
  const out = {};
  for (const key of Object.keys(object ?? {}).sort()) out[key] = object[key];
  return out;
}

export function nodeModulesPath(name, parentPath = "") {
  return parentPath ? `${parentPath}/node_modules/${name}` : `node_modules/${name}`;
}

export function generateLockfile(resolution, options = {}) {
  const resolved = normalizeResolved(resolution);
  const rootName = options.rootName ?? options.name ?? "root";
  const rootVersion = options.rootVersion ?? options.version ?? "0.0.0";
  const rootDeps = options.rootDeps ?? options.dependencies ?? {};
  const packages = {};
  packages[""] = {
    name: rootName,
    version: rootVersion,
    dependencies: sortedObject(
      Object.fromEntries(normalizeRootDeps(rootDeps, options)
        .filter((dep) => dep.kind === "prod")
        .map((dep) => [dep.name, dep.range])),
    ),
    devDependencies: sortedObject(options.devDependencies ?? {}),
    optionalDependencies: sortedObject(
      Object.fromEntries(normalizeRootDeps(rootDeps, options)
        .filter((dep) => dep.kind === "optional")
        .map((dep) => [dep.name, dep.range])),
    ),
  };
  if (options.workspaces) {
    for (const workspace of options.workspaces) {
      packages[workspace.path ?? workspace.name] = {
        name: workspace.name,
        version: workspace.version,
        dependencies: sortedObject(workspace.dependencies ?? {}),
        devDependencies: sortedObject(workspace.devDependencies ?? {}),
      };
    }
  }
  for (const name of Object.keys(resolved).sort()) {
    const record = resolved[name];
    const path = nodeModulesPath(name);
    packages[path] = {
      name,
      version: record.version,
      resolved: record.dist?.tarball ?? record.resolved ?? null,
      integrity: record.dist?.integrity ?? record.integrity ?? null,
      license: record.license ?? null,
      dependencies: sortedObject(record.dependencies ?? {}),
      peerDependencies: sortedObject(record.peerDependencies ?? {}),
      peerDependenciesMeta: structuredClone(record.peerDependenciesMeta ?? {}),
      optionalDependencies: sortedObject(record.optionalDependencies ?? {}),
      engines: structuredClone(record.engines ?? {}),
      deprecated: record.deprecated ?? null,
      workspace: Boolean(record.workspace),
      dev: Boolean(record.dev),
      optional: Boolean(record.optional),
    };
  }
  return {
    name: rootName,
    version: rootVersion,
    lockfileVersion: LOCKFILE_VERSION,
    requires: true,
    generator: "templeos-paw-pkgmgr",
    packages,
  };
}

export function serializeLockfile(lockfile) {
  const ordered = {
    name: lockfile.name,
    version: lockfile.version,
    lockfileVersion: lockfile.lockfileVersion,
    requires: lockfile.requires ?? true,
    generator: lockfile.generator ?? "templeos-paw-pkgmgr",
    packages: {},
  };
  const paths = Object.keys(lockfile.packages ?? {}).sort((a, b) => {
    if (a === "") return -1;
    if (b === "") return 1;
    return a.localeCompare(b);
  });
  for (const path of paths) {
    const entry = lockfile.packages[path];
    const out = {};
    for (const key of Object.keys(entry).sort()) {
      const value = entry[key];
      out[key] = value && typeof value === "object" && !Array.isArray(value)
        ? sortedObject(value) : value;
    }
    ordered.packages[path] = out;
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

export function parseLockfile(text) {
  let data;
  if (typeof text === "string") {
    try { data = JSON.parse(text); } catch (error) {
      throw new LockfileError(`Lockfile is not valid JSON: ${error.message}`);
    }
  } else {
    data = text;
  }
  return validateLockfile(data);
}

export function validateLockfile(lockfile) {
  if (!lockfile || typeof lockfile !== "object") {
    throw new LockfileError("Lockfile must be an object");
  }
  if (![1, 2, 3].includes(lockfile.lockfileVersion)) {
    throw new LockfileError(`Unsupported lockfileVersion: ${lockfile.lockfileVersion}`);
  }
  if (!lockfile.packages || typeof lockfile.packages !== "object") {
    throw new LockfileError("Lockfile is missing the packages map");
  }
  const problems = [];
  for (const [path, entry] of Object.entries(lockfile.packages)) {
    if (!entry || typeof entry !== "object") {
      problems.push(`${path || "<root>"}: entry must be an object`);
      continue;
    }
    if (path !== "" && !entry.version) problems.push(`${path}: missing version`);
    if (entry.integrity && !isValidIntegrity(entry.integrity)) {
      problems.push(`${path}: invalid integrity ${entry.integrity}`);
    }
  }
  if (problems.length) {
    throw new LockfileError(`Invalid lockfile: ${problems.join("; ")}`, { problems });
  }
  return lockfile;
}

export function lockfileToResolved(lockfile) {
  const parsed = parseLockfile(lockfile);
  const resolved = {};
  for (const [path, entry] of Object.entries(parsed.packages)) {
    if (path === "" || !path.includes("node_modules/")) continue;
    const name = entry.name ?? path.split("node_modules/").pop();
    resolved[name] = {
      name,
      version: entry.version,
      dependencies: { ...(entry.dependencies ?? {}) },
      peerDependencies: { ...(entry.peerDependencies ?? {}) },
      peerDependenciesMeta: structuredClone(entry.peerDependenciesMeta ?? {}),
      optionalDependencies: { ...(entry.optionalDependencies ?? {}) },
      engines: structuredClone(entry.engines ?? {}),
      license: entry.license ?? null,
      deprecated: entry.deprecated ?? null,
      workspace: Boolean(entry.workspace),
      dist: { tarball: entry.resolved ?? null, integrity: entry.integrity ?? null },
    };
  }
  return resolved;
}

export function lockedVersions(lockfile) {
  const resolved = lockfileToResolved(lockfile);
  return Object.fromEntries(Object.entries(resolved).map(([name, record]) => [name, record.version]));
}

export function checkLockfileFreshness(lockfile, manifest, options = {}) {
  const parsed = parseLockfile(lockfile);
  const resolved = lockfileToResolved(parsed);
  const problems = [];
  const rootDeps = {
    ...(manifest.dependencies ?? {}),
    ...(options.includeDev ? (manifest.devDependencies ?? {}) : {}),
  };
  for (const [name, range] of Object.entries(rootDeps)) {
    const record = resolved[name];
    if (!record) problems.push(`lockfile is missing ${name} ${range} from the manifest`);
    else if (!range.startsWith("workspace:") && !satisfiesRange(record.version, range, { includePrerelease: true })) {
      problems.push(`locked ${name}@${record.version} does not satisfy manifest range ${range}`);
    }
  }
  const rootEntry = parsed.packages[""] ?? {};
  const lockedRootDeps = { ...(rootEntry.dependencies ?? {}), ...(rootEntry.devDependencies ?? {}) };
  for (const [name, range] of Object.entries(rootDeps)) {
    if (lockedRootDeps[name] !== range) {
      problems.push(`manifest range for ${name} changed (${lockedRootDeps[name] ?? "none"} -> ${range}); regenerate the lockfile`);
    }
  }
  for (const [name, record] of Object.entries(resolved)) {
    for (const [depName, range] of Object.entries(record.dependencies ?? {})) {
      const dep = resolved[depName];
      if (!dep) problems.push(`${name}@${record.version} requires ${depName} ${range}, absent from lockfile`);
      else if (!satisfiesRange(dep.version, range, { includePrerelease: true })) {
        problems.push(`${name}@${record.version} requires ${depName} ${range}, locked ${dep.version}`);
      }
    }
    if (!record.workspace && !record.dist.integrity && !options.allowMissingIntegrity) {
      problems.push(`${name}@${record.version} has no integrity hash in the lockfile`);
    }
  }
  const reachable = reachableFrom(resolved, Object.keys(rootDeps).filter((name) => resolved[name]));
  const extraneous = Object.keys(resolved).filter((name) => !reachable.has(name)).sort();
  return {
    fresh: problems.length === 0,
    problems,
    extraneous,
    locked: Object.keys(resolved).length,
  };
}

export function diffLockfiles(beforeInput, afterInput) {
  const before = lockfileToResolved(parseLockfile(beforeInput));
  const after = lockfileToResolved(parseLockfile(afterInput));
  const added = [];
  const removed = [];
  const upgraded = [];
  const downgraded = [];
  const integrityChanged = [];
  for (const name of Object.keys(after).sort()) {
    if (!(name in before)) added.push({ name, version: after[name].version });
    else if (before[name].version !== after[name].version) {
      const entry = { name, from: before[name].version, to: after[name].version };
      if (compareVersions(after[name].version, before[name].version) > 0) upgraded.push(entry);
      else downgraded.push(entry);
    } else if (before[name].dist.integrity !== after[name].dist.integrity) {
      integrityChanged.push({
        name,
        version: after[name].version,
        from: before[name].dist.integrity,
        to: after[name].dist.integrity,
      });
    }
  }
  for (const name of Object.keys(before).sort()) {
    if (!(name in after)) removed.push({ name, version: before[name].version });
  }
  return {
    added, removed, upgraded, downgraded, integrityChanged,
    unchanged: Object.keys(after).filter((name) => before[name]?.version === after[name].version).length,
    summary: `+${added.length} -${removed.length} ↑${upgraded.length} ↓${downgraded.length}`,
  };
}

export function mergeLockfiles(baseInput, incomingInput, options = {}) {
  const base = parseLockfile(baseInput);
  const incoming = parseLockfile(incomingInput);
  const merged = structuredClone(base);
  const conflicts = [];
  for (const [path, entry] of Object.entries(incoming.packages)) {
    if (path === "") continue;
    const existing = merged.packages[path];
    if (!existing) {
      merged.packages[path] = structuredClone(entry);
    } else if (existing.version !== entry.version) {
      const preferIncoming = options.strategy === "incoming"
        || (options.strategy !== "base" && compareVersions(entry.version, existing.version) > 0);
      conflicts.push({
        path,
        base: existing.version,
        incoming: entry.version,
        chosen: preferIncoming ? entry.version : existing.version,
      });
      if (preferIncoming) merged.packages[path] = structuredClone(entry);
    }
  }
  return { lockfile: merged, conflicts };
}

export function pruneLockfile(lockfileInput, rootDeps) {
  const lockfile = parseLockfile(lockfileInput);
  const resolved = lockfileToResolved(lockfile);
  const roots = Object.keys(rootDeps ?? lockfile.packages[""]?.dependencies ?? {});
  const pruned = pruneResolved(resolved, roots);
  const out = structuredClone(lockfile);
  for (const path of Object.keys(out.packages)) {
    if (path === "" || !path.includes("node_modules/")) continue;
    const name = out.packages[path].name ?? path.split("node_modules/").pop();
    if (!(name in pruned)) delete out.packages[path];
  }
  return out;
}

export class Lockfile {
  constructor(data) { this.data = validateLockfile(data); }
  static generate(resolution, options) { return new Lockfile(generateLockfile(resolution, options)); }
  static parse(text) { return new Lockfile(parseLockfile(text)); }
  serialize() { return serializeLockfile(this.data); }
  toString() { return this.serialize(); }
  resolved() { return lockfileToResolved(this.data); }
  locked() { return lockedVersions(this.data); }
  check(manifest, options) { return checkLockfileFreshness(this.data, manifest, options); }
  diff(other) { return diffLockfiles(this.data, other instanceof Lockfile ? other.data : other); }
  prune(rootDeps) { return new Lockfile(pruneLockfile(this.data, rootDeps)); }
  get size() { return Object.keys(this.resolved()).length; }
}
