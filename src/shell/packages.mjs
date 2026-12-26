import { checksumHex, verifyChecksumHex } from "../kernel/checksum.mjs";
import { sha256Hex } from "../stdlib/crypto.mjs";
import { normalizePath, joinPath, dirname } from "../kernel/vfs.mjs";
export function parseSemver(version) {
  const match = String(version).trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
    build: match[5] ?? null,
    raw: String(version).trim(),
  };
}
export function formatSemver(version) {
  const parsed = typeof version === "string" ? parseSemver(version) : version;
  if (!parsed) throw new Error(`invalid semver ${version}`);
  const pre = parsed.prerelease.length ? `-${parsed.prerelease.join(".")}` : "";
  return `${parsed.major}.${parsed.minor}.${parsed.patch}${pre}`;
}
export function compareSemver(a, b) {
  const left = typeof a === "string" ? parseSemver(a) : a;
  const right = typeof b === "string" ? parseSemver(b) : b;
  if (!left || !right) throw new Error(`invalid semver comparison ${a} vs ${b}`);
  for (const key of ["major", "minor", "patch"]) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;
  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < length; i++) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const lNum = /^\d+$/.test(l) ? Number(l) : null;
    const rNum = /^\d+$/.test(r) ? Number(r) : null;
    if (lNum !== null && rNum !== null) {
      if (lNum !== rNum) return lNum < rNum ? -1 : 1;
    } else if (lNum !== null) return -1;
    else if (rNum !== null) return 1;
    else if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}
export function satisfiesRange(version, range) {
  const text = String(range ?? "*").trim();
  if (text === "" || text === "*" || text === "latest") return true;
  return text.split("||").some((alternative) =>
    alternative.trim().split(/\s+/).filter(Boolean).every((part) => satisfiesComparator(version, part)));
}
function satisfiesComparator(version, comparator) {
  if (comparator === "*" || comparator === "x" || comparator === "X") return true;
  const wildcard = comparator.match(/^v?(\d+)(?:\.(\d+|x|X|\*))?(?:\.(\d+|x|X|\*))?$/);
  if (wildcard && /[xX*]/.test(comparator)) {
    const parsed = parseSemver(version);
    if (!parsed) return false;
    if (parsed.major !== Number(wildcard[1])) return false;
    if (wildcard[2] !== undefined && !/[xX*]/.test(wildcard[2]) && parsed.minor !== Number(wildcard[2])) return false;
    return true;
  }
  const match = comparator.match(/^(\^|~|>=|<=|>|<|=)?\s*(.+)$/);
  if (!match) return false;
  const op = match[1] ?? "=";
  const targetText = match[2];
  const target = parseSemver(targetText.includes(".") && targetText.split(".").length < 3
    ? `${targetText}${".0".repeat(3 - targetText.split(".").length)}` : targetText);
  if (!target) return false;
  const cmp = compareSemver(version, target);
  switch (op) {
    case "=": return cmp === 0;
    case ">": return cmp > 0;
    case ">=": return cmp >= 0;
    case "<": return cmp < 0;
    case "<=": return cmp <= 0;
    case "~": {
      const parsed = parseSemver(version);
      return cmp >= 0 && parsed.major === target.major && parsed.minor === target.minor;
    }
    case "^": {
      const parsed = parseSemver(version);
      if (cmp < 0) return false;
      if (target.major > 0) return parsed.major === target.major;
      if (target.minor > 0) return parsed.major === 0 && parsed.minor === target.minor;
      return parsed.major === 0 && parsed.minor === 0 && parsed.patch === target.patch;
    }
    default: return false;
  }
}
export function packageChecksum(pkg) {
  const files = Object.keys(pkg.files ?? {}).sort()
    .map((path) => `${path}\0${pkg.files[path]}`).join("\0");
  return sha256Hex(`${pkg.name}@${pkg.version}\0${files}`);
}
export function validatePackage(pkg) {
  const problems = [];
  if (!pkg || typeof pkg !== "object") return ["package must be an object"];
  if (!/^[a-z][a-z0-9_-]*$/.test(pkg.name ?? "")) problems.push(`bad package name ${pkg.name}`);
  if (!parseSemver(pkg.version ?? "")) problems.push(`bad version ${pkg.version}`);
  if (!pkg.files || typeof pkg.files !== "object" || Object.keys(pkg.files).length === 0) {
    problems.push("package has no files");
  } else {
    for (const [path, content] of Object.entries(pkg.files)) {
      if (path.startsWith("/") || path.split("/").includes("..")) problems.push(`unsafe file path ${path}`);
      if (typeof content !== "string") problems.push(`file ${path} content must be a string`);
    }
  }
  for (const [dep, range] of Object.entries(pkg.dependencies ?? {})) {
    if (!/^[a-z][a-z0-9_-]*$/.test(dep)) problems.push(`bad dependency name ${dep}`);
    if (typeof range !== "string" || range === "") problems.push(`bad range for ${dep}`);
  }
  if (pkg.bin !== undefined) {
    for (const [command, path] of Object.entries(pkg.bin)) {
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(command)) problems.push(`bad bin name ${command}`);
      if (!pkg.files?.[path]) problems.push(`bin ${command} points at missing file ${path}`);
    }
  }
  return problems;
}
export const BUILTIN_PACKAGES = Object.freeze([
  {
    name: "sata-andagi",
    version: "1.2.0",
    description: "warm okinawan doughnut dispenser for the temple",
    dependencies: { "cloud-lib": "^1.0.0" },
    files: {
      "bin/sata-andagi.paw": "print(\"sata andagi for \" + env[\"USER\"] + \" (´꒳`)\")\nreturn 0\n",
      "share/sata-andagi/recipe.txt": "flour, sugar, eggs, baking powder, fry slowly, dream\n",
    },
    bin: { "sata-andagi": "bin/sata-andagi.paw" },
  },
  {
    name: "cloud-lib",
    version: "1.1.0",
    description: "tiny cloud helpers shared by temple snacks",
    dependencies: {},
    files: {
      "lib/cloud.paw": "fn cloud_name(n) { return \"cloud-\" + str(n) }\n",
      "share/cloud-lib/README.txt": "clouds are soft and slow\n",
    },
    bin: {},
  },
  {
    name: "cloud-lib",
    version: "1.0.0",
    description: "tiny cloud helpers shared by temple snacks",
    dependencies: {},
    files: {
      "lib/cloud.paw": "fn cloud_name(n) { return \"cloud\" }\n",
      "share/cloud-lib/README.txt": "clouds\n",
    },
    bin: {},
  },
  {
    name: "cloud-lib",
    version: "2.0.0",
    description: "tiny cloud helpers, breaking sky edition",
    dependencies: {},
    files: {
      "lib/cloud.paw": "fn cloud_name(n) { return \"sky-\" + str(n) }\n",
    },
    bin: {},
  },
  {
    name: "azumanga-quotes",
    version: "0.3.1",
    description: "slow quotes for slower afternoons",
    dependencies: { "cloud-lib": "~1.1.0" },
    files: {
      "bin/quote.paw": "print(\"the clouds... they look like sata andagi today\")\nreturn 0\n",
      "share/azumanga-quotes/quotes.txt": "sata andagi\nclouds\nslow afternoons\n",
    },
    bin: { quote: "bin/quote.paw" },
  },
  {
    name: "temple-tools",
    version: "3.0.0",
    description: "extra temple maintenance paw scripts",
    dependencies: { "sata-andagi": ">=1.0.0 <2.0.0" },
    files: {
      "bin/temple-check.paw": "print(\"temple ok, snacks present\")\nreturn 0\n",
    },
    bin: { "temple-check": "bin/temple-check.paw" },
  },
]);
export class PackageManager {
  constructor(vfs, opts = {}) {
    this.vfs = vfs;
    this.registryPath = opts.registryPath ?? "/var/lib/pawpkg/registry.json";
    this.installedPath = opts.installedPath ?? "/var/lib/pawpkg/installed.json";
    this.prefix = opts.prefix ?? "/usr/local";
    this.seed = opts.seed ?? BUILTIN_PACKAGES;
  }
  ensureLayout() {
    for (const dir of [dirname(this.registryPath), this.prefix, joinPath(this.prefix, "bin"),
      joinPath(this.prefix, "lib"), joinPath(this.prefix, "share")]) {
      if (!this.vfs.exists(dir)) this.vfs.mkdirp(dir);
    }
  }
  readJson(path, fallback) {
    try {
      if (!this.vfs.exists(path)) return structuredClone(fallback);
      return JSON.parse(this.vfs.readText(path));
    } catch {
      return structuredClone(fallback);
    }
  }
  writeJson(path, value) {
    this.ensureLayout();
    this.vfs.writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
  }
  registry() {
    this.ensureLayout();
    let data = this.readJson(this.registryPath, null);
    if (!data || !Array.isArray(data.packages)) {
      data = { packages: this.seed.map((pkg) => this.withChecksum(pkg)) };
      this.writeJson(this.registryPath, data);
    }
    return data;
  }
  withChecksum(pkg) {
    return { ...structuredClone(pkg), checksum: packageChecksum(pkg) };
  }
  publish(pkg) {
    const problems = validatePackage(pkg);
    if (problems.length > 0) throw new Error(`invalid package: ${problems.join("; ")}`);
    const data = this.registry();
    const existing = data.packages.findIndex((p) => p.name === pkg.name && p.version === pkg.version);
    const stored = this.withChecksum(pkg);
    if (existing >= 0) data.packages[existing] = stored;
    else data.packages.push(stored);
    this.writeJson(this.registryPath, data);
    return stored;
  }
  available(name = null) {
    const packages = this.registry().packages
      .filter((pkg) => name === null || pkg.name === name)
      .sort((a, b) => a.name.localeCompare(b.name) || compareSemver(b.version, a.version));
    return structuredClone(packages);
  }
  search(query) {
    const needle = String(query ?? "").toLowerCase();
    const seen = new Map();
    for (const pkg of this.available()) {
      if (seen.has(pkg.name)) continue;
      if (needle === "" || pkg.name.includes(needle)
        || String(pkg.description ?? "").toLowerCase().includes(needle)) {
        seen.set(pkg.name, pkg);
      }
    }
    return [...seen.values()];
  }
  info(name) {
    const versions = this.available(name);
    if (versions.length === 0) return null;
    const installed = this.installed()[name] ?? null;
    return {
      name,
      latest: versions[0].version,
      versions: versions.map((pkg) => pkg.version),
      description: versions[0].description ?? "",
      dependencies: versions[0].dependencies ?? {},
      installed: installed ? installed.version : null,
      checksum: versions[0].checksum,
    };
  }
  installed() {
    this.ensureLayout();
    const data = this.readJson(this.installedPath, { packages: {} });
    return data.packages ?? {};
  }
  saveInstalled(packages) {
    this.writeJson(this.installedPath, { packages });
  }
  resolve(name, range = "*", visiting = new Set(), plan = new Map()) {
    if (visiting.has(name)) throw new Error(`dependency cycle involving ${name}`);
    const candidates = this.available(name)
      .filter((pkg) => satisfiesRange(pkg.version, range));
    if (candidates.length === 0) {
      throw new Error(`no version of ${name} satisfies ${range}`);
    }
    const chosen = candidates[0];
    const already = plan.get(name);
    if (already) {
      if (!satisfiesRange(already.version, range)) {
        throw new Error(`conflicting requirements for ${name}: ${already.version} vs ${range}`);
      }
      return plan;
    }
    visiting.add(name);
    for (const [dep, depRange] of Object.entries(chosen.dependencies ?? {})) {
      this.resolve(dep, depRange, visiting, plan);
    }
    visiting.delete(name);
    plan.set(name, chosen);
    return plan;
  }
  verify(pkg) {
    const expected = pkg.checksum;
    const actual = packageChecksum(pkg);
    return { ok: expected === actual, expected, actual };
  }
  install(name, range = "*") {
    const plan = this.resolve(name, range);
    const installed = this.installed();
    const results = [];
    for (const pkg of plan.values()) {
      const check = this.verify(pkg);
      if (!check.ok) throw new Error(`checksum mismatch for ${pkg.name}@${pkg.version}`);
      const current = installed[pkg.name];
      if (current && current.version === pkg.version) {
        results.push({ name: pkg.name, version: pkg.version, action: "already-installed" });
        continue;
      }
      if (current) this.removeFiles(current);
      const written = [];
      for (const [relative, content] of Object.entries(pkg.files)) {
        const target = normalizePath(joinPath(this.prefix, relative));
        const parent = dirname(target);
        if (!this.vfs.exists(parent)) this.vfs.mkdirp(parent);
        this.vfs.writeFile(target, content);
        written.push(target);
      }
      const bins = [];
      for (const [command, relative] of Object.entries(pkg.bin ?? {})) {
        const source = normalizePath(joinPath(this.prefix, relative));
        const linkPath = joinPath(this.prefix, "bin", command);
        if (this.vfs.lexists(linkPath)) this.vfs.rmRecursive(linkPath);
        this.vfs.symlink(source, linkPath);
        bins.push(linkPath);
      }
      installed[pkg.name] = {
        name: pkg.name,
        version: pkg.version,
        description: pkg.description ?? "",
        dependencies: pkg.dependencies ?? {},
        files: written,
        bins,
        checksum: pkg.checksum,
        fileChecksums: Object.fromEntries(written.map((path) => [path, checksumHex(this.vfs.readText(path))])),
      };
      results.push({
        name: pkg.name, version: pkg.version,
        action: current ? "upgraded" : "installed", files: written, bins,
      });
    }
    this.saveInstalled(installed);
    return results;
  }
  removeFiles(record) {
    for (const path of [...(record.bins ?? []), ...(record.files ?? [])]) {
      if (this.vfs.lexists(path)) this.vfs.rmRecursive(path);
    }
  }
  dependents(name, installed = this.installed()) {
    return Object.values(installed)
      .filter((pkg) => pkg.name !== name && Object.hasOwn(pkg.dependencies ?? {}, name))
      .map((pkg) => pkg.name)
      .sort();
  }
  remove(name, { force = false } = {}) {
    const installed = this.installed();
    const record = installed[name];
    if (!record) throw new Error(`package ${name} is not installed`);
    const dependents = this.dependents(name, installed);
    if (dependents.length > 0 && !force) {
      throw new Error(`cannot remove ${name}: needed by ${dependents.join(", ")}`);
    }
    this.removeFiles(record);
    delete installed[name];
    this.saveInstalled(installed);
    return { name, version: record.version, removedFiles: record.files?.length ?? 0, dependents };
  }
  listInstalled() {
    return Object.values(this.installed())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((pkg) => ({
        name: pkg.name, version: pkg.version,
        description: pkg.description ?? "", dependencies: pkg.dependencies ?? {},
      }));
  }
  verifyInstalled(name = null) {
    const installed = this.installed();
    const names = name === null ? Object.keys(installed).sort() : [name];
    const results = [];
    for (const pkgName of names) {
      const record = installed[pkgName];
      if (!record) {
        results.push({ name: pkgName, ok: false, problems: ["not installed"] });
        continue;
      }
      const problems = [];
      for (const [path, expected] of Object.entries(record.fileChecksums ?? {})) {
        if (!this.vfs.exists(path)) problems.push(`missing ${path}`);
        else if (!verifyChecksumHex(this.vfs.readText(path), expected)) problems.push(`modified ${path}`);
      }
      for (const bin of record.bins ?? []) {
        if (!this.vfs.lexists(bin)) problems.push(`missing bin ${bin}`);
      }
      results.push({ name: pkgName, version: record.version, ok: problems.length === 0, problems });
    }
    return results;
  }
  outdated() {
    const out = [];
    for (const record of Object.values(this.installed())) {
      const versions = this.available(record.name);
      if (versions.length > 0 && compareSemver(versions[0].version, record.version) > 0) {
        out.push({ name: record.name, installed: record.version, latest: versions[0].version });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
}
