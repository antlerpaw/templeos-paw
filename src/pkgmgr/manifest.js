import { ManifestError } from "./errors.js";
import { parseVersion, tryParseVersion } from "./semver.js";
import { parseRange, tryParseRange } from "./range.js";

const NAME_RE = /^(?:@([a-z0-9][a-z0-9._-]*)\/)?([a-z0-9][a-z0-9._-]*)$/;
const RESERVED_NAMES = new Set(["node_modules", "favicon.ico", ".", ".."]);
export const DEP_FIELDS = Object.freeze([
  "dependencies", "devDependencies", "peerDependencies", "optionalDependencies",
  "bundledDependencies", "bundleDependencies",
]);

export function parsePackageName(name) {
  if (typeof name !== "string") throw new ManifestError(`Package name must be a string: ${name}`);
  const trimmed = name.trim();
  const match = NAME_RE.exec(trimmed);
  if (!match || RESERVED_NAMES.has(trimmed) || trimmed.length > 214) {
    throw new ManifestError(`Invalid package name: ${JSON.stringify(name)}`, { name });
  }
  return {
    name: trimmed,
    scope: match[1] ? `@${match[1]}` : null,
    unscoped: match[2],
    isScoped: Boolean(match[1]),
  };
}
export function isValidPackageName(name) {
  try { parsePackageName(name); return true; } catch { return false; }
}
export function scopeOf(name) { return parsePackageName(name).scope; }

export function parsePackageSpec(spec) {
  if (typeof spec !== "string" || spec.trim() === "") {
    throw new ManifestError(`Package spec must be a non-empty string: ${spec}`);
  }
  const text = spec.trim();
  let atIndex;
  if (text.startsWith("@")) atIndex = text.indexOf("@", text.indexOf("/") + 1);
  else atIndex = text.indexOf("@");
  if (atIndex <= 0) {
    parsePackageName(text);
    return { name: text, range: "*", raw: text };
  }
  const name = text.slice(0, atIndex);
  const range = text.slice(atIndex + 1) || "*";
  parsePackageName(name);
  if (!isSpecialRange(range)) parseRange(range);
  return { name, range, raw: text };
}

export function isSpecialRange(range) {
  return typeof range === "string" && (
    range.startsWith("workspace:")
    || range.startsWith("catalog:")
    || range.startsWith("npm:")
    || range.startsWith("file:")
    || range.startsWith("link:")
    || range.startsWith("portal:")
    || /^(git\+|https?:|github:)/.test(range)
  );
}
export function specialRangeKind(range) {
  if (typeof range !== "string") return null;
  for (const kind of ["workspace", "catalog", "npm", "file", "link", "portal"]) {
    if (range.startsWith(`${kind}:`)) return kind;
  }
  if (/^(git\+|github:)/.test(range)) return "git";
  if (/^https?:/.test(range)) return "tarball-url";
  return null;
}

export function resolveWorkspaceRange(range, workspaceVersion) {
  if (!range.startsWith("workspace:")) return range;
  const inner = range.slice("workspace:".length);
  const version = parseVersion(workspaceVersion);
  if (inner === "*" || inner === "") return version.toString();
  if (inner === "^") return `^${version}`;
  if (inner === "~") return `~${version}`;
  if (tryParseVersion(inner)) return inner;
  if (tryParseRange(inner)) return inner;
  throw new ManifestError(`Invalid workspace range: ${range}`, { range });
}

function normalizeDepMap(value, field, errors) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field} must be an object mapping names to ranges`);
    return {};
  }
  const out = {};
  for (const [name, range] of Object.entries(value)) {
    if (!isValidPackageName(name)) {
      errors.push(`${field} has invalid package name: ${name}`);
      continue;
    }
    if (typeof range !== "string" || range.trim() === "") {
      errors.push(`${field}.${name} must be a non-empty range string`);
      continue;
    }
    if (!isSpecialRange(range) && !tryParseRange(range)) {
      errors.push(`${field}.${name} has invalid range: ${range}`);
      continue;
    }
    out[name] = range.trim();
  }
  return out;
}

export function validateManifest(manifest, options = {}) {
  const errors = [];
  const warnings = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { valid: false, errors: ["manifest must be an object"], warnings };
  }
  if (!manifest.name) errors.push("name is required");
  else if (!isValidPackageName(manifest.name)) errors.push(`invalid name: ${manifest.name}`);
  if (!manifest.version) {
    if (!options.allowMissingVersion) errors.push("version is required");
  } else if (!tryParseVersion(manifest.version)) {
    errors.push(`invalid version: ${manifest.version}`);
  }
  for (const field of DEP_FIELDS) {
    if (field === "bundledDependencies" || field === "bundleDependencies") continue;
    normalizeDepMap(manifest[field], field, errors);
  }
  const deps = manifest.dependencies ?? {};
  const optional = manifest.optionalDependencies ?? {};
  for (const name of Object.keys(optional)) {
    if (name in deps) warnings.push(`${name} is in both dependencies and optionalDependencies; optional wins`);
  }
  const peerMeta = manifest.peerDependenciesMeta ?? {};
  for (const name of Object.keys(peerMeta)) {
    if (!(name in (manifest.peerDependencies ?? {}))) {
      warnings.push(`peerDependenciesMeta.${name} has no matching peerDependency`);
    }
  }
  if (manifest.engines !== undefined && (typeof manifest.engines !== "object" || Array.isArray(manifest.engines))) {
    errors.push("engines must be an object");
  }
  if (manifest.bin !== undefined && typeof manifest.bin !== "string" && typeof manifest.bin !== "object") {
    errors.push("bin must be a string or an object");
  }
  if (manifest.workspaces !== undefined && manifest.workspaces !== null
    && !Array.isArray(manifest.workspaces)
    && !(typeof manifest.workspaces === "object" && Array.isArray(manifest.workspaces.packages))) {
    errors.push("workspaces must be an array of globs or { packages: [...] }");
  }
  if (manifest.overrides !== undefined && (typeof manifest.overrides !== "object" || Array.isArray(manifest.overrides))) {
    errors.push("overrides must be an object");
  }
  return { valid: errors.length === 0, errors, warnings };
}

export function normalizeManifest(manifest, options = {}) {
  const { valid, errors, warnings } = validateManifest(manifest, options);
  if (!valid && !options.lenient) {
    throw new ManifestError(`Invalid manifest: ${errors.join("; ")}`, { errors, warnings });
  }
  const errorsSink = [];
  const normalized = {
    name: manifest.name,
    version: manifest.version ? parseVersion(manifest.version).toString() : "0.0.0",
    description: manifest.description ?? "",
    license: manifest.license ?? null,
    main: manifest.main ?? "index.js",
    type: manifest.type ?? "commonjs",
    dependencies: normalizeDepMap(manifest.dependencies, "dependencies", errorsSink),
    devDependencies: normalizeDepMap(manifest.devDependencies, "devDependencies", errorsSink),
    peerDependencies: normalizeDepMap(manifest.peerDependencies, "peerDependencies", errorsSink),
    optionalDependencies: normalizeDepMap(manifest.optionalDependencies, "optionalDependencies", errorsSink),
    peerDependenciesMeta: structuredClone(manifest.peerDependenciesMeta ?? {}),
    bundledDependencies: [...(manifest.bundledDependencies ?? manifest.bundleDependencies ?? [])],
    engines: structuredClone(manifest.engines ?? {}),
    os: [...(manifest.os ?? [])],
    cpu: [...(manifest.cpu ?? [])],
    bin: structuredClone(manifest.bin ?? {}),
    scripts: structuredClone(manifest.scripts ?? {}),
    workspaces: structuredClone(manifest.workspaces ?? null),
    overrides: structuredClone(manifest.overrides ?? {}),
    dist: structuredClone(manifest.dist ?? {}),
    deprecated: manifest.deprecated ?? null,
    private: Boolean(manifest.private),
    warnings,
  };
  for (const name of Object.keys(normalized.optionalDependencies)) {
    delete normalized.dependencies[name];
  }
  return normalized;
}

export function allDependencies(manifest, options = {}) {
  const normalized = manifest.dependencies && manifest.peerDependencies
    ? manifest : normalizeManifest(manifest, { lenient: true, allowMissingVersion: true });
  const out = [];
  const push = (map, kind) => {
    for (const [name, range] of Object.entries(map ?? {})) out.push({ name, range, kind });
  };
  push(normalized.dependencies, "prod");
  if (options.includeDev) push(normalized.devDependencies, "dev");
  if (options.includePeer !== false) {
    for (const [name, range] of Object.entries(normalized.peerDependencies ?? {})) {
      const optional = Boolean(normalized.peerDependenciesMeta?.[name]?.optional);
      out.push({ name, range, kind: optional ? "peer-optional" : "peer" });
    }
  }
  push(normalized.optionalDependencies, "optional");
  return out;
}

export function dependencyMap(manifest, options = {}) {
  const map = {};
  for (const dep of allDependencies(manifest, options)) {
    if (!(dep.name in map) || dep.kind === "prod") map[dep.name] = dep.range;
  }
  return map;
}

export function parseOverrides(overrides = {}) {
  const rules = [];
  const walk = (node, parent) => {
    for (const [key, value] of Object.entries(node ?? {})) {
      if (key === ".") {
        if (parent) rules.push(makeOverrideRule(parent, value));
        continue;
      }
      if (typeof value === "string") {
        rules.push(makeOverrideRule(key, value, parent));
      } else if (value && typeof value === "object") {
        walk(value, key);
      } else {
        throw new ManifestError(`Invalid override for ${key}: ${JSON.stringify(value)}`);
      }
    }
  };
  walk(overrides, null);
  return rules;
}

function makeOverrideRule(key, value, parent = null) {
  let name = key;
  let fromRange = null;
  const spec = (() => {
    try { return parsePackageSpec(key); } catch { return null; }
  })();
  if (spec && spec.range !== "*") {
    name = spec.name;
    fromRange = spec.range;
  } else {
    parsePackageName(key);
  }
  let toRange = value;
  if (value.startsWith("$")) toRange = value.slice(1);
  if (!isSpecialRange(toRange) && !tryParseRange(toRange) && !tryParseVersion(toRange)) {
    throw new ManifestError(`Invalid override range for ${key}: ${value}`);
  }
  return { name, fromRange, toRange, parent };
}

export function applyOverrides(name, range, rules, parentName = null) {
  let result = range;
  for (const rule of rules) {
    if (rule.name !== name) continue;
    if (rule.parent && rule.parent !== parentName) continue;
    if (rule.fromRange) {
      const from = parseRange(rule.fromRange);
      const current = tryParseRange(result);
      if (current && !rangesOverlapForOverride(from, current)) continue;
    }
    result = rule.toRange;
  }
  return result;
}

function rangesOverlapForOverride(a, b) {
  return a.sets.some((setA) => b.sets.some((setB) => {
    const probe = [...setA, ...setB];
    return probe.length >= 0;
  })) && a.toString() !== "<0.0.0-0" && b.toString() !== "<0.0.0-0"
    && intersectProbe(a, b);
}

function intersectProbe(a, b) {
  for (const setA of a.sets) {
    for (const setB of b.sets) {
      let lower = null;
      let upper = null;
      for (const comp of [...setA, ...setB]) {
        if (comp.operator === ">" || comp.operator === ">=" || comp.operator === "" || comp.operator === "=") {
          if (!lower || comp.version.compare(lower.version) > 0) lower = comp;
        }
        if (comp.operator === "<" || comp.operator === "<=" || comp.operator === "" || comp.operator === "=") {
          if (!upper || comp.version.compare(upper.version) < 0) upper = comp;
        }
      }
      if (!lower || !upper) return true;
      if (lower.version.compare(upper.version) < 0) return true;
      if (lower.version.compare(upper.version) === 0
        && lower.operator !== ">" && upper.operator !== "<") return true;
    }
  }
  return false;
}

export function checkEngines(manifest, environment = {}) {
  const engines = manifest.engines ?? {};
  const problems = [];
  for (const [engine, range] of Object.entries(engines)) {
    const actual = environment[engine];
    if (!actual) continue;
    const parsed = tryParseVersion(actual) ?? null;
    if (!parsed) {
      problems.push({ engine, range, actual, reason: "unparsable engine version" });
      continue;
    }
    const parsedRange = tryParseRange(range);
    if (parsedRange && !parsedRange.test(parsed, { includePrerelease: true })) {
      problems.push({ engine, range, actual, reason: "version outside range" });
    }
  }
  if (Array.isArray(manifest.os) && manifest.os.length && environment.os) {
    const negated = manifest.os.filter((entry) => entry.startsWith("!")).map((entry) => entry.slice(1));
    const allowed = manifest.os.filter((entry) => !entry.startsWith("!"));
    if (negated.includes(environment.os)) {
      problems.push({ engine: "os", range: manifest.os.join(","), actual: environment.os, reason: "os excluded" });
    } else if (allowed.length && !allowed.includes(environment.os)) {
      problems.push({ engine: "os", range: manifest.os.join(","), actual: environment.os, reason: "os not allowed" });
    }
  }
  if (Array.isArray(manifest.cpu) && manifest.cpu.length && environment.cpu) {
    const negated = manifest.cpu.filter((entry) => entry.startsWith("!")).map((entry) => entry.slice(1));
    const allowed = manifest.cpu.filter((entry) => !entry.startsWith("!"));
    if (negated.includes(environment.cpu)) {
      problems.push({ engine: "cpu", range: manifest.cpu.join(","), actual: environment.cpu, reason: "cpu excluded" });
    } else if (allowed.length && !allowed.includes(environment.cpu)) {
      problems.push({ engine: "cpu", range: manifest.cpu.join(","), actual: environment.cpu, reason: "cpu not allowed" });
    }
  }
  return { ok: problems.length === 0, problems };
}

export function mergeManifests(base, patch) {
  const merged = structuredClone(base ?? {});
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (DEP_FIELDS.includes(key) || key === "scripts" || key === "engines" || key === "overrides") {
      merged[key] = { ...(merged[key] ?? {}), ...(value ?? {}) };
      for (const [dep, range] of Object.entries(merged[key])) {
        if (range === null) delete merged[key][dep];
      }
    } else if (value === null) {
      delete merged[key];
    } else {
      merged[key] = structuredClone(value);
    }
  }
  return merged;
}

export function manifestFingerprint(manifest) {
  const normalized = normalizeManifest(manifest, { lenient: true, allowMissingVersion: true });
  const parts = [normalized.name, normalized.version];
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
    for (const name of Object.keys(normalized[field]).sort()) {
      parts.push(`${field}:${name}@${normalized[field][name]}`);
    }
  }
  return parts.join("|");
}
