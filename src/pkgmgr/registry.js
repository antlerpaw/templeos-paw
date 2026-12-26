import { RegistryError } from "./errors.js";
import { parseVersion, compareVersions } from "./semver.js";
import { parseRange, satisfiesRange, maxSatisfying } from "./range.js";
import { normalizeManifest, parsePackageName } from "./manifest.js";
import { computeIntegrity } from "./integrity.js";

function clone(value) { return structuredClone(value); }

export class InMemoryRegistry {
  constructor(options = {}) {
    this.packages = new Map();
    this.defaultTag = options.defaultTag ?? "latest";
    this.allowOverwrite = Boolean(options.allowOverwrite);
    this.clock = options.clock ?? (() => new Date().toISOString());
  }

  publish(manifest, options = {}) {
    const normalized = normalizeManifest(manifest);
    const name = normalized.name;
    const version = normalized.version;
    let entry = this.packages.get(name);
    if (!entry) {
      entry = {
        name,
        created: this.clock(),
        modified: this.clock(),
        versions: new Map(),
        distTags: {},
        maintainers: [...(options.maintainers ?? [])],
      };
      this.packages.set(name, entry);
    }
    if (entry.versions.has(version) && !this.allowOverwrite && !options.overwrite) {
      throw new RegistryError(`Cannot publish ${name}@${version} over existing version`, { name, version });
    }
    const tarball = options.tarball ?? manifest.dist?.tarball
      ?? `https://registry.invalid/${name}/-/${name.split("/").pop()}-${version}.tgz`;
    const integrity = options.integrity ?? manifest.dist?.integrity
      ?? computeIntegrity(options.contents ?? `${name}@${version}\n${JSON.stringify(normalized.dependencies)}`);
    const record = {
      ...normalized,
      dist: {
        tarball,
        integrity,
        shasum: manifest.dist?.shasum ?? null,
        fileCount: manifest.dist?.fileCount ?? options.fileCount ?? 1,
        unpackedSize: manifest.dist?.unpackedSize ?? options.unpackedSize ?? 0,
      },
      publishedAt: this.clock(),
      yanked: false,
      deprecated: normalized.deprecated,
    };
    entry.versions.set(version, record);
    entry.modified = this.clock();
    const tag = options.tag ?? (parseVersion(version).isPrerelease ? "next" : this.defaultTag);
    if (tag) this.setDistTag(name, tag, version, { force: true });
    return clone(record);
  }

  publishMany(manifests, options = {}) {
    return manifests.map((manifest) => this.publish(manifest, options));
  }

  has(name, version) {
    const entry = this.packages.get(name);
    if (!entry) return false;
    if (version === undefined) return true;
    return entry.versions.has(parseVersion(version).toString());
  }

  getPackage(name) {
    parsePackageName(name);
    const entry = this.packages.get(name);
    if (!entry) throw new RegistryError(`Package not found: ${name}`, { name });
    return {
      name: entry.name,
      created: entry.created,
      modified: entry.modified,
      distTags: { ...entry.distTags },
      maintainers: [...entry.maintainers],
      versions: Object.fromEntries(
        [...entry.versions.entries()].map(([version, record]) => [version, clone(record)]),
      ),
    };
  }

  tryGetPackage(name) {
    try { return this.getPackage(name); } catch { return null; }
  }

  listVersions(name, options = {}) {
    const entry = this.packages.get(name);
    if (!entry) {
      if (options.throwOnMissing) throw new RegistryError(`Package not found: ${name}`, { name });
      return [];
    }
    let versions = [...entry.versions.values()]
      .filter((record) => options.includeYanked || !record.yanked)
      .filter((record) => options.includeDeprecated !== false || !record.deprecated)
      .map((record) => record.version);
    versions.sort((a, b) => compareVersions(a, b));
    if (options.descending !== false) versions.reverse();
    if (!options.includePrerelease) {
      const stable = versions.filter((version) => !parseVersion(version).isPrerelease);
      if (stable.length || !options.prereleaseFallback) versions = stable;
    }
    return versions;
  }

  getVersion(name, versionOrTag) {
    const entry = this.packages.get(name);
    if (!entry) throw new RegistryError(`Package not found: ${name}`, { name });
    let version = versionOrTag;
    if (version === undefined || version === null) version = entry.distTags[this.defaultTag];
    if (entry.distTags[version]) version = entry.distTags[version];
    const record = entry.versions.get(version);
    if (!record) {
      throw new RegistryError(`Version not found: ${name}@${versionOrTag}`, { name, version: versionOrTag });
    }
    return clone(record);
  }

  tryGetVersion(name, versionOrTag) {
    try { return this.getVersion(name, versionOrTag); } catch { return null; }
  }

  resolveTag(name, tag = this.defaultTag) {
    const entry = this.packages.get(name);
    if (!entry) return null;
    return entry.distTags[tag] ?? null;
  }

  setDistTag(name, tag, version, options = {}) {
    const entry = this.packages.get(name);
    if (!entry) throw new RegistryError(`Package not found: ${name}`, { name });
    const normalizedVersion = parseVersion(version).toString();
    if (!entry.versions.has(normalizedVersion)) {
      throw new RegistryError(`Cannot tag missing version ${name}@${version}`, { name, version });
    }
    if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(tag)) {
      throw new RegistryError(`Invalid dist-tag: ${tag}`, { tag });
    }
    if (!options.force && tag === this.defaultTag) {
      const current = entry.distTags[tag];
      if (current && compareVersions(normalizedVersion, current) < 0
        && !parseVersion(normalizedVersion).isPrerelease) {
        throw new RegistryError(`Refusing to move ${tag} backwards for ${name}`, { name, tag, version });
      }
    }
    entry.distTags[tag] = normalizedVersion;
    entry.modified = this.clock();
    return normalizedVersion;
  }

  removeDistTag(name, tag) {
    const entry = this.packages.get(name);
    if (!entry) return false;
    return delete entry.distTags[tag];
  }

  yank(name, version, reason = "yanked") {
    const record = this.#record(name, version);
    record.yanked = true;
    record.yankReason = reason;
    const entry = this.packages.get(name);
    for (const [tag, tagged] of Object.entries(entry.distTags)) {
      if (tagged === record.version) {
        const fallback = this.listVersions(name)[0];
        if (fallback) entry.distTags[tag] = fallback;
        else delete entry.distTags[tag];
      }
    }
    return clone(record);
  }

  unyank(name, version) {
    const record = this.#record(name, version);
    record.yanked = false;
    delete record.yankReason;
    return clone(record);
  }

  deprecate(name, versionOrRange, message) {
    const entry = this.packages.get(name);
    if (!entry) throw new RegistryError(`Package not found: ${name}`, { name });
    const affected = [];
    for (const record of entry.versions.values()) {
      const matches = versionOrRange === "*"
        || record.version === versionOrRange
        || (() => {
          try { return satisfiesRange(record.version, parseRange(versionOrRange), { includePrerelease: true }); }
          catch { return false; }
        })();
      if (matches) {
        record.deprecated = message;
        affected.push(record.version);
      }
    }
    return affected;
  }

  unpublish(name, version) {
    const entry = this.packages.get(name);
    if (!entry) return false;
    if (version === undefined) return this.packages.delete(name);
    const removed = entry.versions.delete(parseVersion(version).toString());
    if (entry.versions.size === 0) this.packages.delete(name);
    else {
      for (const [tag, tagged] of Object.entries(entry.distTags)) {
        if (tagged === version) delete entry.distTags[tag];
      }
    }
    return removed;
  }

  candidates(name, range, options = {}) {
    const parsedRange = parseRange(range);
    const versions = this.listVersions(name, {
      includeYanked: options.includeYanked,
      includePrerelease: true,
      includeDeprecated: options.includeDeprecated,
    });
    return versions.filter((version) => satisfiesRange(version, parsedRange, {
      includePrerelease: options.includePrerelease,
    }));
  }

  bestVersion(name, range, options = {}) {
    const versions = this.listVersions(name, { includePrerelease: true, includeYanked: options.includeYanked });
    const best = maxSatisfying(versions, range, { includePrerelease: options.includePrerelease });
    return best ? best.toString() : null;
  }

  search(query, options = {}) {
    const needle = String(query ?? "").toLowerCase();
    const results = [];
    for (const entry of this.packages.values()) {
      const latestVersion = entry.distTags[this.defaultTag] ?? this.listVersions(entry.name)[0];
      const latest = latestVersion ? entry.versions.get(latestVersion) : null;
      const haystack = `${entry.name} ${latest?.description ?? ""}`.toLowerCase();
      if (needle && !haystack.includes(needle)) continue;
      results.push({
        name: entry.name,
        version: latestVersion ?? null,
        description: latest?.description ?? "",
        versions: entry.versions.size,
        distTags: { ...entry.distTags },
      });
    }
    results.sort((a, b) => a.name.localeCompare(b.name));
    return results.slice(0, options.limit ?? 50);
  }

  listPackages() { return [...this.packages.keys()].sort(); }

  stats() {
    let versions = 0;
    let yanked = 0;
    let deprecated = 0;
    let unpackedSize = 0;
    for (const entry of this.packages.values()) {
      for (const record of entry.versions.values()) {
        versions += 1;
        if (record.yanked) yanked += 1;
        if (record.deprecated) deprecated += 1;
        unpackedSize += record.dist?.unpackedSize ?? 0;
      }
    }
    return { packages: this.packages.size, versions, yanked, deprecated, unpackedSize };
  }

  snapshot() {
    return {
      format: "templeos-paw-registry",
      version: 1,
      packages: [...this.packages.values()].map((entry) => ({
        name: entry.name,
        created: entry.created,
        modified: entry.modified,
        distTags: { ...entry.distTags },
        maintainers: [...entry.maintainers],
        versions: [...entry.versions.values()].map(clone),
      })),
    };
  }

  static fromSnapshot(snapshot, options = {}) {
    if (!snapshot || snapshot.format !== "templeos-paw-registry") {
      throw new RegistryError("Invalid registry snapshot format");
    }
    const registry = new InMemoryRegistry(options);
    for (const pkg of snapshot.packages ?? []) {
      const entry = {
        name: pkg.name,
        created: pkg.created,
        modified: pkg.modified,
        versions: new Map(),
        distTags: { ...pkg.distTags },
        maintainers: [...(pkg.maintainers ?? [])],
      };
      for (const record of pkg.versions ?? []) entry.versions.set(record.version, clone(record));
      registry.packages.set(pkg.name, entry);
    }
    return registry;
  }

  static fromObject(object, options = {}) {
    const registry = new InMemoryRegistry(options);
    for (const [name, versions] of Object.entries(object ?? {})) {
      const list = Array.isArray(versions) ? versions : [versions];
      for (const item of list) {
        if (typeof item === "string") registry.publish({ name, version: item });
        else registry.publish({ name, ...item });
      }
    }
    return registry;
  }

  merge(other, options = {}) {
    let added = 0;
    for (const pkg of other.snapshot().packages) {
      for (const record of pkg.versions) {
        if (this.has(record.name, record.version) && !options.overwrite) continue;
        this.publish(record, { overwrite: true, tag: null, integrity: record.dist?.integrity });
        added += 1;
      }
      for (const [tag, version] of Object.entries(pkg.distTags)) {
        if (this.has(pkg.name, version)) this.setDistTag(pkg.name, tag, version, { force: true });
      }
    }
    return added;
  }

  #record(name, version) {
    const entry = this.packages.get(name);
    if (!entry) throw new RegistryError(`Package not found: ${name}`, { name });
    const record = entry.versions.get(parseVersion(version).toString());
    if (!record) throw new RegistryError(`Version not found: ${name}@${version}`, { name, version });
    return record;
  }
}

export function createRegistry(seed, options) {
  if (!seed) return new InMemoryRegistry(options);
  if (seed instanceof InMemoryRegistry) return seed;
  return InMemoryRegistry.fromObject(seed, options);
}
