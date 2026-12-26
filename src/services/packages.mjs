import { VirtualClock } from "./clock.mjs";
export class PackageError extends Error {
  constructor(message, code = "EPACKAGE") {
    super(message);
    this.name = "PackageError";
    this.code = code;
  }
}
export function parseVersion(version) {
  const text = String(version).trim();
  const match = /^(?:(\d+):)?([0-9][0-9A-Za-z.+~-]*?)(?:-([0-9A-Za-z.+~]+))?$/.exec(text);
  if (!match) throw new PackageError(`bad version: ${version}`, "EINVAL");
  return {
    epoch: match[1] ? Number(match[1]) : 0,
    upstream: match[2],
    revision: match[3] ?? "",
    raw: text,
  };
}
function compareFragment(a, b) {
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    let firstDiff = 0;
    while (
      (i < a.length && !/\d/.test(a[i])) ||
      (j < b.length && !/\d/.test(b[j]))
    ) {
      const orderA = i < a.length ? charOrder(a[i]) : 0;
      const orderB = j < b.length ? charOrder(b[j]) : 0;
      if (orderA !== orderB) return orderA < orderB ? -1 : 1;
      i += 1;
      j += 1;
    }
    while (a[i] === "0") i += 1;
    while (b[j] === "0") j += 1;
    while (i < a.length && /\d/.test(a[i]) && j < b.length && /\d/.test(b[j])) {
      if (firstDiff === 0) firstDiff = a.charCodeAt(i) - b.charCodeAt(j);
      i += 1;
      j += 1;
    }
    if (i < a.length && /\d/.test(a[i])) return 1;
    if (j < b.length && /\d/.test(b[j])) return -1;
    if (firstDiff !== 0) return firstDiff < 0 ? -1 : 1;
  }
  return 0;
}
function charOrder(ch) {
  if (ch === "~") return -1;
  if (/[A-Za-z]/.test(ch)) return ch.charCodeAt(0);
  return ch.charCodeAt(0) + 256;
}
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left.epoch !== right.epoch) return left.epoch < right.epoch ? -1 : 1;
  const upstream = compareFragment(left.upstream, right.upstream);
  if (upstream !== 0) return upstream;
  return compareFragment(left.revision, right.revision);
}
export function satisfiesConstraint(version, constraint) {
  if (!constraint || constraint === "*") return true;
  const match = /^(<<|<=|>=|>>|=|<|>)\s*(.+)$/.exec(String(constraint).trim());
  if (!match) throw new PackageError(`bad constraint: ${constraint}`, "EINVAL");
  const cmp = compareVersions(version, match[2].trim());
  switch (match[1]) {
    case "<<": case "<": return cmp < 0;
    case "<=": return cmp <= 0;
    case "=": return cmp === 0;
    case ">=": return cmp >= 0;
    case ">>": case ">": return cmp > 0;
    default: return false;
  }
}
export function parseDependency(text) {
  const trimmed = String(text).trim();
  const match = /^([A-Za-z0-9][A-Za-z0-9+._-]*)\s*(?:\(([^)]+)\))?$/.exec(trimmed);
  if (!match) throw new PackageError(`bad dependency: ${text}`, "EINVAL");
  return { name: match[1], constraint: match[2]?.trim() ?? null };
}
function normalizeDeps(deps) {
  if (!deps) return [];
  const list = Array.isArray(deps) ? deps : String(deps).split(",");
  return list.map((dep) => {
    if (typeof dep === "string") return parseDependency(dep);
    return { name: dep.name, constraint: dep.constraint ?? null };
  });
}
export class PackageRepository {
  #packages = new Map();
  constructor(name = "main") {
    this.name = name;
  }
  addPackage(spec = {}) {
    if (!spec.name || !spec.version) {
      throw new PackageError("package needs name and version", "EINVAL");
    }
    parseVersion(spec.version);
    const pkg = {
      name: spec.name,
      version: String(spec.version),
      architecture: spec.architecture ?? "all",
      description: spec.description ?? "",
      depends: normalizeDeps(spec.depends),
      conflicts: normalizeDeps(spec.conflicts),
      provides: [...(spec.provides ?? [])],
      sizeBytes: spec.sizeBytes ?? 0,
      installedSizeBytes: spec.installedSizeBytes ?? spec.sizeBytes ?? 0,
      files: [...(spec.files ?? [])],
      section: spec.section ?? "misc",
      maintainer: spec.maintainer ?? "",
      repository: this.name,
    };
    if (!this.#packages.has(pkg.name)) this.#packages.set(pkg.name, []);
    const versions = this.#packages.get(pkg.name);
    const existing = versions.findIndex((entry) => entry.version === pkg.version);
    if (existing >= 0) versions[existing] = pkg;
    else versions.push(pkg);
    versions.sort((a, b) => compareVersions(b.version, a.version));
    return this.#copy(pkg);
  }
  #copy(pkg) {
    return {
      ...pkg,
      depends: pkg.depends.map((dep) => ({ ...dep })),
      conflicts: pkg.conflicts.map((dep) => ({ ...dep })),
      provides: [...pkg.provides],
      files: [...pkg.files],
    };
  }
  candidates(name) {
    const direct = this.#packages.get(name) ?? [];
    if (direct.length) return direct.map((pkg) => this.#copy(pkg));
    const providers = [];
    for (const versions of this.#packages.values()) {
      for (const pkg of versions) {
        if (pkg.provides.includes(name)) providers.push(pkg);
      }
    }
    return providers
      .sort((a, b) => compareVersions(b.version, a.version))
      .map((pkg) => this.#copy(pkg));
  }
  bestCandidate(name, constraint = null) {
    for (const pkg of this.candidates(name)) {
      if (satisfiesConstraint(pkg.version, constraint)) return pkg;
    }
    return null;
  }
  get(name, version) {
    const found = (this.#packages.get(name) ?? []).find((pkg) => pkg.version === version);
    return found ? this.#copy(found) : null;
  }
  has(name) {
    return this.candidates(name).length > 0;
  }
  list() {
    const out = [];
    for (const versions of this.#packages.values()) {
      for (const pkg of versions) out.push(this.#copy(pkg));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || compareVersions(b.version, a.version));
  }
  search(query) {
    const needle = String(query).toLowerCase();
    return this.list().filter(
      (pkg) => pkg.name.toLowerCase().includes(needle) ||
        pkg.description.toLowerCase().includes(needle),
    );
  }
  get size() {
    return this.list().length;
  }
}
export class PackageService {
  #clock;
  #repositories = [];
  #installed = new Map();
  #history = [];
  #journal;
  #holds = new Set();
  #autoInstalled = new Set();
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new PackageError("needs a VirtualClock", "EINVAL");
    this.#clock = clock;
    this.#journal = options.journal ?? null;
  }
  addRepository(repository) {
    if (!(repository instanceof PackageRepository)) {
      throw new PackageError("needs a PackageRepository", "EINVAL");
    }
    this.#repositories.push(repository);
    return repository.name;
  }
  repositories() {
    return this.#repositories.map((repo) => ({ name: repo.name, packages: repo.size }));
  }
  #candidate(name, constraint = null) {
    let best = null;
    for (const repo of this.#repositories) {
      const candidate = repo.bestCandidate(name, constraint);
      if (!candidate) continue;
      if (!best || compareVersions(candidate.version, best.version) > 0) best = candidate;
    }
    return best;
  }
  available(name) {
    const all = [];
    for (const repo of this.#repositories) all.push(...repo.candidates(name));
    return all.sort((a, b) => compareVersions(b.version, a.version));
  }
  search(query) {
    const seen = new Map();
    for (const repo of this.#repositories) {
      for (const pkg of repo.search(query)) {
        const key = `${pkg.name}@${pkg.version}`;
        if (!seen.has(key)) seen.set(key, pkg);
      }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  installed(name = null) {
    if (name !== null) {
      const entry = this.#installed.get(name);
      return entry ? { ...entry, files: [...entry.files] } : null;
    }
    return [...this.#installed.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => ({ ...entry, files: [...entry.files] }));
  }
  isInstalled(name, constraint = null) {
    const entry = this.#installed.get(name);
    if (entry) return satisfiesConstraint(entry.version, constraint);
    for (const installed of this.#installed.values()) {
      if (installed.provides.includes(name)) {
        return satisfiesConstraint(installed.version, constraint);
      }
    }
    return false;
  }
  resolveInstall(names) {
    const plan = new Map();
    const visiting = new Set();
    const visit = (name, constraint, requestedBy) => {
      const candidate = this.#candidate(name, constraint);
      const current = this.#installed.get(name) ??
        [...this.#installed.values()].find((entry) => entry.provides.includes(name));
      if (current && satisfiesConstraint(current.version, constraint) && !plan.has(current.name)) {
        const upgradeAvailable = candidate &&
          compareVersions(candidate.version, current.version) > 0;
        if (requestedBy !== null || !upgradeAvailable) return;
      }
      if (!candidate) {
        throw new PackageError(
          `no candidate for ${name}${constraint ? ` (${constraint})` : ""}` +
          (requestedBy ? ` required by ${requestedBy}` : ""),
          "ENOENT",
        );
      }
      const realName = candidate.name;
      if (plan.has(realName)) {
        const planned = plan.get(realName);
        if (!satisfiesConstraint(planned.version, constraint)) {
          throw new PackageError(`version conflict for ${realName}`, "ECONFLICT");
        }
        return;
      }
      if (visiting.has(realName)) {
        throw new PackageError(`dependency cycle involving ${realName}`, "ELOOP");
      }
      visiting.add(realName);
      for (const dep of candidate.depends) visit(dep.name, dep.constraint, realName);
      visiting.delete(realName);
      for (const conflict of candidate.conflicts) {
        if (plan.has(conflict.name)) {
          throw new PackageError(`${realName} conflicts with ${conflict.name}`, "ECONFLICT");
        }
        const installedConflict = this.#installed.get(conflict.name);
        if (installedConflict && conflict.name !== realName &&
            satisfiesConstraint(installedConflict.version, conflict.constraint)) {
          throw new PackageError(
            `${realName} conflicts with installed ${conflict.name} ${installedConflict.version}`,
            "ECONFLICT",
          );
        }
      }
      plan.set(realName, candidate);
    };
    const requested = Array.isArray(names) ? names : [names];
    for (const entry of requested) {
      const dep = typeof entry === "string" && /[()<>]/.test(entry)
        ? parseDependency(entry)
        : { name: entry, constraint: null };
      visit(dep.name, dep.constraint, null);
    }
    const ordered = [];
    const done = new Set();
    const emit = (pkg) => {
      if (done.has(pkg.name)) return;
      done.add(pkg.name);
      for (const dep of pkg.depends) {
        const depPkg = plan.get(dep.name) ??
          [...plan.values()].find((candidate) => candidate.provides.includes(dep.name));
        if (depPkg) emit(depPkg);
      }
      ordered.push(pkg);
    };
    for (const pkg of plan.values()) emit(pkg);
    return ordered;
  }
  install(names, options = {}) {
    const requested = (Array.isArray(names) ? names : [names]).map((entry) =>
      typeof entry === "string" ? entry.replace(/\s*\(.*\)$/, "") : entry);
    const plan = this.resolveInstall(names);
    const transaction = {
      id: this.#history.length + 1,
      action: "install",
      at: this.#clock.now(),
      packages: [],
    };
    for (const pkg of plan) {
      const previous = this.#installed.get(pkg.name);
      if (previous && previous.version === pkg.version) continue;
      const entry = {
        name: pkg.name,
        version: pkg.version,
        architecture: pkg.architecture,
        description: pkg.description,
        depends: pkg.depends.map((dep) => ({ ...dep })),
        provides: [...pkg.provides],
        files: [...pkg.files],
        installedSizeBytes: pkg.installedSizeBytes,
        installedAt: this.#clock.now(),
        manual: requested.includes(pkg.name),
        repository: pkg.repository,
      };
      this.#installed.set(pkg.name, entry);
      if (entry.manual) this.#autoInstalled.delete(pkg.name);
      else this.#autoInstalled.add(pkg.name);
      transaction.packages.push({
        name: pkg.name,
        version: pkg.version,
        previousVersion: previous?.version ?? null,
        manual: entry.manual,
      });
      if (this.#journal) {
        this.#journal.info(`installed ${pkg.name} ${pkg.version}`, { UNIT: "packagekit.service" });
      }
    }
    if (transaction.packages.length || options.recordEmpty) this.#history.push(transaction);
    return transaction;
  }
  remove(names, options = {}) {
    const requested = Array.isArray(names) ? names : [names];
    for (const name of requested) {
      if (!this.#installed.has(name)) {
        throw new PackageError(`package not installed: ${name}`, "ENOENT");
      }
      if (this.#holds.has(name) && !options.force) {
        throw new PackageError(`package is held: ${name}`, "EPERM");
      }
    }
    const blockers = [];
    for (const entry of this.#installed.values()) {
      if (requested.includes(entry.name)) continue;
      for (const dep of entry.depends) {
        if (requested.includes(dep.name)) {
          blockers.push({ package: entry.name, dependsOn: dep.name });
        }
      }
    }
    if (blockers.length && !options.cascade) {
      const detail = blockers.map((b) => `${b.package} needs ${b.dependsOn}`).join(", ");
      throw new PackageError(`removal blocked: ${detail}`, "EBUSY");
    }
    const removalSet = new Set(requested);
    if (options.cascade) {
      let grew = true;
      while (grew) {
        grew = false;
        for (const entry of this.#installed.values()) {
          if (removalSet.has(entry.name)) continue;
          if (entry.depends.some((dep) => removalSet.has(dep.name))) {
            removalSet.add(entry.name);
            grew = true;
          }
        }
      }
    }
    const transaction = {
      id: this.#history.length + 1,
      action: "remove",
      at: this.#clock.now(),
      packages: [],
    };
    for (const name of removalSet) {
      const entry = this.#installed.get(name);
      if (!entry) continue;
      this.#installed.delete(name);
      this.#autoInstalled.delete(name);
      transaction.packages.push({ name, version: entry.version });
      if (this.#journal) {
        this.#journal.info(`removed ${name} ${entry.version}`, { UNIT: "packagekit.service" });
      }
    }
    this.#history.push(transaction);
    return transaction;
  }
  upgrade(name = null) {
    const targets = name ? [name] : [...this.#installed.keys()];
    const upgrades = [];
    for (const target of targets) {
      const current = this.#installed.get(target);
      if (!current) throw new PackageError(`package not installed: ${target}`, "ENOENT");
      if (this.#holds.has(target)) continue;
      const candidate = this.#candidate(target);
      if (candidate && compareVersions(candidate.version, current.version) > 0) {
        upgrades.push({ name: target, from: current.version, to: candidate.version });
      }
    }
    return upgrades;
  }
  applyUpgrades() {
    const upgrades = this.upgrade();
    if (upgrades.length === 0) return { id: null, action: "upgrade", packages: [] };
    const transaction = this.install(upgrades.map((entry) => entry.name));
    transaction.action = "upgrade";
    return transaction;
  }
  hold(name) {
    if (!this.#installed.has(name)) throw new PackageError(`package not installed: ${name}`, "ENOENT");
    this.#holds.add(name);
    return name;
  }
  unhold(name) {
    return this.#holds.delete(name);
  }
  holds() {
    return [...this.#holds].sort();
  }
  markManual(name) {
    const entry = this.#installed.get(name);
    if (!entry) throw new PackageError(`package not installed: ${name}`, "ENOENT");
    entry.manual = true;
    this.#autoInstalled.delete(name);
    return { ...entry };
  }
  markAuto(name) {
    const entry = this.#installed.get(name);
    if (!entry) throw new PackageError(`package not installed: ${name}`, "ENOENT");
    entry.manual = false;
    this.#autoInstalled.add(name);
    return { ...entry };
  }
  autoremoveCandidates() {
    const needed = new Set();
    const visit = (name) => {
      if (needed.has(name)) return;
      const entry = this.#installed.get(name);
      if (!entry) return;
      needed.add(name);
      for (const dep of entry.depends) {
        if (this.#installed.has(dep.name)) visit(dep.name);
        else {
          for (const candidate of this.#installed.values()) {
            if (candidate.provides.includes(dep.name)) visit(candidate.name);
          }
        }
      }
    };
    for (const entry of this.#installed.values()) {
      if (entry.manual) visit(entry.name);
    }
    return [...this.#autoInstalled].filter((name) => !needed.has(name)).sort();
  }
  autoremove() {
    const candidates = this.autoremoveCandidates();
    if (candidates.length === 0) return { id: null, action: "autoremove", packages: [] };
    const transaction = this.remove(candidates, { cascade: true });
    transaction.action = "autoremove";
    return transaction;
  }
  reverseDependencies(name) {
    const result = [];
    for (const entry of this.#installed.values()) {
      if (entry.depends.some((dep) => dep.name === name)) result.push(entry.name);
    }
    return result.sort();
  }
  fileOwner(path) {
    for (const entry of this.#installed.values()) {
      if (entry.files.includes(path)) return entry.name;
    }
    return null;
  }
  history() {
    return this.#history.map((entry) => ({
      ...entry,
      packages: entry.packages.map((pkg) => ({ ...pkg })),
    }));
  }
  stats() {
    const installed = [...this.#installed.values()];
    return {
      installed: installed.length,
      manual: installed.filter((entry) => entry.manual).length,
      auto: this.#autoInstalled.size,
      holds: this.#holds.size,
      totalInstalledBytes: installed.reduce((sum, e) => sum + e.installedSizeBytes, 0),
      transactions: this.#history.length,
      upgradesAvailable: this.upgrade().length,
    };
  }
}
