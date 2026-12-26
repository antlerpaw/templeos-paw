import { AuditError } from "./errors.js";
import { satisfiesRange, parseRange } from "./range.js";
import { compareVersions, parseVersion } from "./semver.js";
import { normalizeResolved, dependencyPaths } from "./graph.js";

export const SEVERITIES = Object.freeze(["info", "low", "moderate", "high", "critical"]);
const SEVERITY_RANK = Object.fromEntries(SEVERITIES.map((severity, index) => [severity, index]));

export function normalizeSeverity(severity) {
  const text = String(severity ?? "moderate").toLowerCase();
  if (text === "medium") return "moderate";
  if (!SEVERITIES.includes(text)) throw new AuditError(`Unknown severity: ${severity}`, { severity });
  return text;
}
export function severityAtLeast(severity, threshold) {
  return SEVERITY_RANK[normalizeSeverity(severity)] >= SEVERITY_RANK[normalizeSeverity(threshold)];
}

export function normalizeAdvisory(advisory) {
  if (!advisory?.package && !advisory?.name) {
    throw new AuditError("Advisory must name a package", { advisory });
  }
  const vulnerableRange = advisory.vulnerableRange ?? advisory.range ?? advisory.vulnerable_versions;
  if (!vulnerableRange) throw new AuditError("Advisory must declare a vulnerable range", { advisory });
  parseRange(vulnerableRange);
  return {
    id: advisory.id ?? advisory.ghsa ?? advisory.cve ?? `${advisory.package ?? advisory.name}:${vulnerableRange}`,
    package: advisory.package ?? advisory.name,
    title: advisory.title ?? "Known vulnerability",
    severity: normalizeSeverity(advisory.severity),
    vulnerableRange,
    patchedVersions: advisory.patchedVersions ?? advisory.patched ?? null,
    cves: [...(advisory.cves ?? (advisory.cve ? [advisory.cve] : []))],
    references: [...(advisory.references ?? [])],
    publishedAt: advisory.publishedAt ?? null,
    withdrawn: Boolean(advisory.withdrawn),
    recommendation: advisory.recommendation ?? null,
  };
}

export class VulnerabilityDatabase {
  constructor(advisories = []) {
    this.byPackage = new Map();
    for (const advisory of advisories) this.add(advisory);
  }
  add(advisory) {
    const normalized = normalizeAdvisory(advisory);
    if (!this.byPackage.has(normalized.package)) this.byPackage.set(normalized.package, []);
    this.byPackage.get(normalized.package).push(normalized);
    return normalized;
  }
  addMany(advisories) { return advisories.map((advisory) => this.add(advisory)); }
  forPackage(name) { return [...(this.byPackage.get(name) ?? [])]; }
  all() { return [...this.byPackage.values()].flat(); }
  get size() { return this.all().length; }
  static fromObject(object) {
    const advisories = [];
    for (const [name, list] of Object.entries(object ?? {})) {
      for (const advisory of Array.isArray(list) ? list : [list]) {
        advisories.push({ package: name, ...advisory });
      }
    }
    return new VulnerabilityDatabase(advisories);
  }
}

function suggestedFix(advisory, currentVersion, registry) {
  if (advisory.patchedVersions) {
    const range = advisory.patchedVersions;
    if (registry?.has(advisory.package)) {
      const best = registry.bestVersion(advisory.package, range, { includePrerelease: true });
      if (best) {
        return {
          action: compareVersions(best, currentVersion) > 0 ? "upgrade" : "change",
          toVersion: best,
          range,
          breaking: parseVersion(best).major !== parseVersion(currentVersion).major,
        };
      }
    }
    return { action: "upgrade", toVersion: null, range, breaking: null };
  }
  if (registry?.has(advisory.package)) {
    const safe = registry.listVersions(advisory.package, { includePrerelease: true })
      .filter((version) => !satisfiesRange(version, advisory.vulnerableRange, { includePrerelease: true }))
      .filter((version) => compareVersions(version, currentVersion) > 0)
      .sort((a, b) => compareVersions(a, b));
    if (safe.length) {
      return {
        action: "upgrade",
        toVersion: safe[0],
        range: `>=${safe[0]}`,
        breaking: parseVersion(safe[0]).major !== parseVersion(currentVersion).major,
      };
    }
  }
  return { action: "none", toVersion: null, range: null, breaking: null };
}

export function auditResolution(resolvedInput, database, options = {}) {
  const resolved = normalizeResolved(resolvedInput);
  const db = database instanceof VulnerabilityDatabase
    ? database
    : new VulnerabilityDatabase(Array.isArray(database) ? database : []);
  const threshold = options.severityThreshold ?? options.threshold ?? "info";
  const findings = [];
  for (const [name, record] of Object.entries(resolved)) {
    for (const advisory of db.forPackage(name)) {
      if (advisory.withdrawn && !options.includeWithdrawn) continue;
      if (!severityAtLeast(advisory.severity, threshold)) continue;
      if (!satisfiesRange(record.version, advisory.vulnerableRange, { includePrerelease: true })) continue;
      const paths = dependencyPaths(resolved, name, {
        rootName: options.rootName,
        rootDeps: options.rootDeps,
        maxPaths: options.maxPaths ?? 5,
      });
      const fix = suggestedFix(advisory, record.version, options.registry);
      findings.push({
        advisoryId: advisory.id,
        package: name,
        installedVersion: record.version,
        title: advisory.title,
        severity: advisory.severity,
        vulnerableRange: advisory.vulnerableRange,
        patchedVersions: advisory.patchedVersions,
        cves: advisory.cves,
        references: advisory.references,
        paths,
        direct: options.rootDeps ? name in options.rootDeps : paths.some((path) => path.length <= 2),
        fix,
        recommendation: advisory.recommendation
          ?? (fix.toVersion
            ? `Upgrade ${name} to ${fix.toVersion}${fix.breaking ? " (breaking change)" : ""}`
            : `No patched version of ${name} is known; consider an override or replacement`),
      });
    }
  }
  findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]
    || a.package.localeCompare(b.package));
  const summary = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0]));
  for (const finding of findings) summary[finding.severity] += 1;
  summary.total = findings.length;
  summary.packagesAudited = Object.keys(resolved).length;
  summary.vulnerablePackages = new Set(findings.map((finding) => finding.package)).size;
  return {
    findings,
    summary,
    ok: findings.length === 0,
    exitCode: findings.some((finding) => severityAtLeast(finding.severity, options.failAt ?? "high")) ? 1 : 0,
  };
}

export function renderAuditReport(report) {
  if (report.findings.length === 0) {
    return `Audited ${report.summary.packagesAudited} packages: no vulnerabilities found.`;
  }
  const lines = [];
  for (const finding of report.findings) {
    lines.push(
      `[${finding.severity.toUpperCase()}] ${finding.package}@${finding.installedVersion} — ${finding.title}`,
    );
    lines.push(`  advisory: ${finding.advisoryId}${finding.cves.length ? ` (${finding.cves.join(", ")})` : ""}`);
    lines.push(`  vulnerable: ${finding.vulnerableRange}; patched: ${finding.patchedVersions ?? "none known"}`);
    for (const path of finding.paths) lines.push(`  via: ${path.join(" > ")}`);
    lines.push(`  fix: ${finding.recommendation}`);
  }
  const s = report.summary;
  lines.push(
    `${s.total} vulnerabilities (${s.critical} critical, ${s.high} high, ${s.moderate} moderate, `
    + `${s.low} low, ${s.info} info) in ${s.vulnerablePackages} packages`,
  );
  return lines.join("\n");
}

export function auditFixPlan(report, options = {}) {
  const upgrades = new Map();
  const overrides = {};
  const unfixable = [];
  for (const finding of report.findings) {
    if (finding.fix.toVersion) {
      const existing = upgrades.get(finding.package);
      if (!existing || compareVersions(finding.fix.toVersion, existing.toVersion) > 0) {
        upgrades.set(finding.package, {
          name: finding.package,
          fromVersion: finding.installedVersion,
          toVersion: finding.fix.toVersion,
          breaking: finding.fix.breaking,
          direct: finding.direct,
        });
      }
      if (!finding.direct || options.useOverrides) {
        overrides[finding.package] = `^${finding.fix.toVersion}`;
      }
    } else {
      unfixable.push({ package: finding.package, advisoryId: finding.advisoryId, severity: finding.severity });
    }
  }
  return {
    upgrades: [...upgrades.values()].sort((a, b) => a.name.localeCompare(b.name)),
    overrides,
    unfixable,
    breakingCount: [...upgrades.values()].filter((upgrade) => upgrade.breaking).length,
  };
}

export function checkDeprecated(resolvedInput) {
  const resolved = normalizeResolved(resolvedInput);
  return Object.entries(resolved)
    .filter(([, record]) => record.deprecated)
    .map(([name, record]) => ({ name, version: record.version, message: record.deprecated }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function licenseReport(resolvedInput) {
  const resolved = normalizeResolved(resolvedInput);
  const byLicense = new Map();
  for (const [name, record] of Object.entries(resolved)) {
    const license = record.license ?? "UNKNOWN";
    if (!byLicense.has(license)) byLicense.set(license, []);
    byLicense.get(license).push(`${name}@${record.version}`);
  }
  return [...byLicense.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([license, packages]) => ({ license, count: packages.length, packages: packages.sort() }));
}
