import { Resolver, checkResolution, diffResolutions } from "./resolver.js";
import { createRegistry } from "./registry.js";
import { generateLockfile, serializeLockfile, parseLockfile, checkLockfileFreshness, lockedVersions } from "./lockfile.js";
import { planInstall, renderPlan, simulateInstall } from "./planner.js";
import { PackageCache } from "./cache.js";
import { auditResolution, renderAuditReport, auditFixPlan, VulnerabilityDatabase } from "./audit.js";
import { WorkspaceManager } from "./workspaces.js";
import { normalizeManifest, parsePackageSpec } from "./manifest.js";
import { computeIntegrity } from "./integrity.js";
import { PkgError } from "./errors.js";

export class PackageManager {
  constructor(options = {}) {
    this.registry = createRegistry(options.registry);
    this.cache = options.cache ?? new PackageCache(options.cacheOptions);
    this.vulnDb = options.vulnDb instanceof VulnerabilityDatabase
      ? options.vulnDb
      : new VulnerabilityDatabase(options.advisories ?? []);
    this.manifest = options.manifest
      ? normalizeManifest(options.manifest, { allowMissingVersion: true, lenient: true })
      : { name: options.name ?? "root", version: options.version ?? "0.0.0", dependencies: {}, devDependencies: {}, optionalDependencies: {} };
    this.lockfile = options.lockfile ? parseLockfile(options.lockfile) : null;
    this.installed = options.installed ?? {};
    this.workspaces = options.workspaces instanceof WorkspaceManager
      ? options.workspaces
      : new WorkspaceManager(this.manifest, { catalogs: options.catalogs });
    if (Array.isArray(options.workspaceManifests)) {
      this.workspaces.addWorkspaces(options.workspaceManifests);
    }
    this.resolverOptions = options.resolverOptions ?? {};
  }

  publish(manifest, options) { return this.registry.publish(manifest, options); }

  resolve(rootDeps, options = {}) {
    const deps = rootDeps ?? {
      ...(this.manifest.dependencies ?? {}),
      ...Object.fromEntries(
        Object.entries(this.manifest.optionalDependencies ?? {})
          .map(([name, range]) => [name, { range, optional: true }]),
      ),
      ...(options.includeDev ? (this.manifest.devDependencies ?? {}) : {}),
    };
    const resolver = new Resolver(this.registry, this.resolverOptions);
    return resolver.resolve(deps, {
      rootName: `${this.manifest.name}@${this.manifest.version}`,
      overrides: options.overrides ?? this.manifest.overrides ?? {},
      locked: options.frozen && this.lockfile ? lockedVersions(this.lockfile) : (options.locked ?? {}),
      workspaces: this.workspaces.asResolverWorkspaces(),
      catalogs: this.workspaces.catalogs,
      ...options,
    });
  }

  install(rootDeps, options = {}) {
    if (options.frozen) {
      if (!this.lockfile) throw new PkgError("Frozen install requires an existing lockfile", "EFROZEN");
      const freshness = checkLockfileFreshness(this.lockfile, this.manifest, options);
      if (!freshness.fresh) {
        throw new PkgError(
          `Lockfile is not up to date: ${freshness.problems.join("; ")}`,
          "EFROZEN",
          freshness,
        );
      }
    }
    const resolution = this.resolve(rootDeps, options);
    const check = checkResolution(resolution, rootDeps ?? this.manifest.dependencies ?? {}, {
      ...options,
      overrides: options.overrides ?? this.manifest.overrides ?? {},
    });
    if (!check.ok && options.strict !== false) {
      throw new PkgError(`Resolution failed verification: ${check.problems.join("; ")}`, "EVERIFY", check);
    }
    const plan = planInstall(resolution, this.installed, options);
    const downloads = [];
    if (options.fetch !== false) {
      for (const action of plan.actions) {
        if (!action.needsDownload) continue;
        const record = resolution.resolved[action.name];
        const contents = options.contentsFor
          ? options.contentsFor(action.name, action.toVersion)
          : `${action.name}@${action.toVersion}\n${JSON.stringify(record?.dependencies ?? {})}`;
        const cached = this.cache.get(action.name, action.toVersion, { asBuffer: true });
        if (!cached) {
          this.cache.put(action.name, action.toVersion, contents, {
            integrity: options.verifyIntegrity === false ? undefined : action.integrity ?? undefined,
          });
          downloads.push(action.name);
        }
      }
    }
    const simulation = simulateInstall(plan, this.installed);
    if (!simulation.ok) {
      throw new PkgError(`Install failed at ${simulation.failedAt}`, "EINSTALL", simulation);
    }
    const previousInstalled = this.installed;
    this.installed = Object.fromEntries(
      Object.entries(resolution.resolved).map(([name, record]) => [name, structuredClone(record)]),
    );
    this.lockfile = generateLockfile(resolution, {
      rootName: this.manifest.name,
      rootVersion: this.manifest.version,
      rootDeps: rootDeps ?? this.manifest.dependencies ?? {},
      devDependencies: options.includeDev ? this.manifest.devDependencies : {},
      workspaces: this.workspaces.list(),
    });
    return {
      resolution,
      plan,
      planText: renderPlan(plan),
      downloads,
      diff: diffResolutions(previousInstalled, this.installed),
      lockfile: this.lockfile,
      lockfileText: serializeLockfile(this.lockfile),
      installed: this.installed,
    };
  }

  add(spec, options = {}) {
    const parsed = typeof spec === "string" ? parsePackageSpec(spec) : spec;
    const field = options.dev ? "devDependencies" : options.optional ? "optionalDependencies" : "dependencies";
    let range = parsed.range;
    if (range === "*" || range === "latest") {
      const latest = this.registry.resolveTag(parsed.name, "latest")
        ?? this.registry.listVersions(parsed.name)[0];
      if (!latest) throw new PkgError(`Package not found: ${parsed.name}`, "ENOTFOUND");
      range = options.exact ? latest : `^${latest}`;
    }
    this.manifest[field] = { ...(this.manifest[field] ?? {}), [parsed.name]: range };
    if (options.install === false) return { manifest: this.manifest, added: { name: parsed.name, range } };
    const result = this.install(null, options);
    return { ...result, added: { name: parsed.name, range } };
  }

  remove(name, options = {}) {
    let removed = false;
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
      if (this.manifest[field]?.[name]) {
        delete this.manifest[field][name];
        removed = true;
      }
    }
    if (!removed && options.strict) throw new PkgError(`${name} is not a direct dependency`, "ENOTFOUND");
    if (options.install === false) return { manifest: this.manifest, removed };
    const result = this.install(null, options);
    return { ...result, removed };
  }

  update(name, options = {}) {
    const locked = this.lockfile ? lockedVersions(this.lockfile) : {};
    if (name) delete locked[name];
    else for (const key of Object.keys(locked)) delete locked[key];
    return this.install(null, { ...options, locked, preferLocked: false });
  }

  outdated() {
    const rows = [];
    const direct = {
      ...(this.manifest.dependencies ?? {}),
      ...(this.manifest.devDependencies ?? {}),
    };
    for (const [name, range] of Object.entries(direct)) {
      const current = this.installed[name]?.version ?? null;
      const wanted = this.registry.bestVersion(name, range);
      const latest = this.registry.resolveTag(name, "latest") ?? this.registry.listVersions(name)[0] ?? null;
      rows.push({
        name, range, current, wanted, latest,
        updateAvailable: Boolean(current && wanted && wanted !== current),
        majorAvailable: Boolean(current && latest && latest.split(".")[0] !== current.split(".")[0]),
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }

  audit(options = {}) {
    const report = auditResolution(this.installed, this.vulnDb, {
      registry: this.registry,
      rootDeps: this.manifest.dependencies ?? {},
      rootName: this.manifest.name,
      ...options,
    });
    return { ...report, text: renderAuditReport(report), fixPlan: auditFixPlan(report, options) };
  }

  auditFix(options = {}) {
    const report = this.audit(options);
    const overrides = {
      ...(this.manifest.overrides ?? {}),
      ...report.fixPlan.overrides,
    };
    for (const upgrade of report.fixPlan.upgrades) {
      if (upgrade.direct && this.manifest.dependencies?.[upgrade.name]) {
        this.manifest.dependencies[upgrade.name] = `^${upgrade.toVersion}`;
      }
    }
    this.manifest.overrides = overrides;
    if (options.install === false) return { report, overrides, manifest: this.manifest };
    const result = this.install(null, { ...options, overrides });
    return { report, ...result };
  }

  list(options = {}) {
    return Object.entries(this.installed)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, record]) => ({
        name,
        version: record.version,
        direct: name in (this.manifest.dependencies ?? {}),
        workspace: Boolean(record.workspace),
        deprecated: record.deprecated ?? null,
        integrity: options.showIntegrity ? record.dist?.integrity ?? null : undefined,
      }));
  }

  verifyInstalled(contentsFor) {
    const problems = [];
    for (const [name, record] of Object.entries(this.installed)) {
      if (record.workspace) continue;
      const contents = contentsFor
        ? contentsFor(name, record.version)
        : this.cache.get(name, record.version, { asBuffer: true });
      if (!contents) {
        problems.push(`${name}@${record.version} is not in the cache`);
        continue;
      }
      if (record.dist?.integrity) {
        const actual = computeIntegrity(contents);
        if (actual !== record.dist.integrity) {
          problems.push(`${name}@${record.version} integrity mismatch`);
        }
      }
    }
    return { ok: problems.length === 0, problems, checked: Object.keys(this.installed).length };
  }

  snapshotState() {
    return {
      manifest: structuredClone(this.manifest),
      lockfile: this.lockfile ? serializeLockfile(this.lockfile) : null,
      installed: Object.fromEntries(
        Object.entries(this.installed).map(([name, record]) => [name, record.version]),
      ),
      cache: this.cache.stats(),
      registry: this.registry.stats(),
    };
  }
}

export function createPackageManager(options) { return new PackageManager(options); }
