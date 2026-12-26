import test from "node:test";
import assert from "node:assert/strict";
import {
  parseVersion, compareVersions, incVersion, diffVersions, coerceVersion, validVersion,
  parseRange, satisfies, maxSatisfying, minSatisfying, rangesIntersect, intersectRanges,
  isSubsetRange, explainRange, validRange,
  InMemoryRegistry, Resolver, resolveDependencies, checkResolution, ConflictError,
  generateLockfile, serializeLockfile, parseLockfile, lockfileToResolved,
  checkLockfileFreshness, diffLockfiles, mergeLockfiles, pruneLockfile,
  computeIntegrity, verifyIntegrity, parseIntegrity, hashPackageContents, IntegrityStore,
  planInstall, renderPlan, rollbackPlan, simulateInstall, parallelBatches,
  PackageCache, WorkspaceManager, matchWorkspaceGlob, discoverWorkspaces,
  auditResolution, renderAuditReport, auditFixPlan, VulnerabilityDatabase,
  PackageManager, parsePackageName, parsePackageSpec, validateManifest, normalizeManifest,
  parseOverrides, applyOverrides, topoSort, findCycles, dependencyPaths, whyInstalled,
} from "../src/pkgmgr/index.js";

function seedRegistry() {
  const registry = new InMemoryRegistry();
  const publish = (name, version, extra = {}) => registry.publish({ name, version, ...extra });
  publish("left-pad", "1.0.0");
  publish("left-pad", "1.1.0");
  publish("left-pad", "1.3.0");
  publish("left-pad", "2.0.0");
  publish("is-odd", "1.0.0", { dependencies: { "is-number": "^1.0.0" } });
  publish("is-odd", "2.0.0", { dependencies: { "is-number": "^2.0.0" } });
  publish("is-number", "1.0.0");
  publish("is-number", "1.5.0");
  publish("is-number", "2.0.0");
  publish("is-number", "2.1.0");
  publish("app-lib", "1.0.0", { dependencies: { "left-pad": "^1.0.0", "is-odd": "^1.0.0" } });
  publish("app-lib", "2.0.0", { dependencies: { "left-pad": "^2.0.0", "is-odd": "^2.0.0" } });
  return registry;
}

test("semver parse, compare, prerelease ordering", () => {
  assert.equal(parseVersion("v1.2.3-beta.1+build.5").toString(), "1.2.3-beta.1+build.5");
  assert.equal(validVersion("1.2"), null);
  assert.equal(coerceVersion("version 2.5").toString(), "2.5.0");
  const ordered = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta",
    "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
  for (let i = 0; i < ordered.length - 1; i += 1) {
    assert.ok(compareVersions(ordered[i], ordered[i + 1]) < 0, `${ordered[i]} < ${ordered[i + 1]}`);
  }
  assert.throws(() => parseVersion("01.2.3"), /Invalid semantic version/);
  assert.throws(() => parseVersion("1.2.3-01"), /leading zero|Invalid/);
});

test("semver inc and diff", () => {
  assert.equal(incVersion("1.2.3", "major").toString(), "2.0.0");
  assert.equal(incVersion("1.2.3", "minor").toString(), "1.3.0");
  assert.equal(incVersion("1.2.3", "patch").toString(), "1.2.4");
  assert.equal(incVersion("1.2.3-beta.1", "patch").toString(), "1.2.3");
  assert.equal(incVersion("1.2.3", "prerelease", "rc").toString(), "1.2.4-rc.0");
  assert.equal(incVersion("1.2.4-rc.0", "prerelease", "rc").toString(), "1.2.4-rc.1");
  assert.equal(incVersion("1.2.3", "premajor", "alpha").toString(), "2.0.0-alpha.0");
  assert.equal(diffVersions("1.2.3", "2.0.0"), "major");
  assert.equal(diffVersions("1.2.3", "1.2.3"), null);
  assert.equal(diffVersions("1.2.3", "1.2.4-beta.1"), "prepatch");
});

test("ranges: caret, tilde, x, hyphen, unions, comparators", () => {
  assert.ok(satisfies("1.9.9", "^1.2.3"));
  assert.ok(!satisfies("2.0.0", "^1.2.3"));
  assert.ok(satisfies("0.2.9", "^0.2.3"));
  assert.ok(!satisfies("0.3.0", "^0.2.3"));
  assert.ok(satisfies("0.0.3", "^0.0.3"));
  assert.ok(!satisfies("0.0.4", "^0.0.3"));
  assert.ok(satisfies("1.2.9", "~1.2.3"));
  assert.ok(!satisfies("1.3.0", "~1.2.3"));
  assert.ok(satisfies("1.5.0", "1.x"));
  assert.ok(satisfies("1.2.7", "1.2.x"));
  assert.ok(satisfies("9.9.9", "*"));
  assert.ok(satisfies("1.5.0", "1.2.3 - 2.3.4"));
  assert.ok(satisfies("2.3.9", "1.2 - 2.3"));
  assert.ok(!satisfies("2.4.0", "1.2 - 2.3"));
  assert.ok(satisfies("3.0.0", "^1.0.0 || ^3.0.0"));
  assert.ok(satisfies("1.5.0", ">=1.0.0 <2.0.0"));
  assert.ok(satisfies("1.5.0", "> 1.0.0 <= 1.5.0"));
  assert.ok(!satisfies("1.0.0-beta", "^1.0.0"));
  assert.ok(satisfies("1.0.0-beta", "^1.0.0-beta"));
  assert.ok(satisfies("1.0.0-beta", "*", { includePrerelease: true }));
  assert.equal(validRange("not-a-range!!"), null);
  assert.equal(maxSatisfying(["1.0.0", "1.5.0", "2.0.0"], "^1.0.0").toString(), "1.5.0");
  assert.equal(minSatisfying(["1.0.0", "1.5.0", "2.0.0"], "^1.0.0").toString(), "1.0.0");
  assert.ok(rangesIntersect("^1.0.0", "~1.2.0"));
  assert.ok(!rangesIntersect("^1.0.0", "^2.0.0"));
  assert.ok(intersectRanges("^1.0.0", ">=1.2.0").test("1.5.0"));
  assert.equal(intersectRanges("^1.0.0", "^2.0.0"), null);
  assert.ok(isSubsetRange("~1.2.0", "^1.0.0"));
  assert.ok(!isSubsetRange("^1.0.0", "~1.2.0"));
  assert.match(explainRange("^1.2.3"), /at least 1\.2\.3/);
  assert.equal(parseRange("1.2.3").exactVersion().toString(), "1.2.3");
});

test("manifest names, specs, validation, overrides", () => {
  assert.deepEqual(parsePackageName("@scope/pkg"), {
    name: "@scope/pkg", scope: "@scope", unscoped: "pkg", isScoped: true,
  });
  assert.throws(() => parsePackageName("Bad Name"), /Invalid package name/);
  assert.deepEqual(parsePackageSpec("@scope/pkg@^1.0.0"), {
    name: "@scope/pkg", range: "^1.0.0", raw: "@scope/pkg@^1.0.0",
  });
  assert.equal(parsePackageSpec("left-pad").range, "*");
  const bad = validateManifest({ name: "ok", version: "nope", dependencies: { x: "???" } });
  assert.equal(bad.valid, false);
  const normalized = normalizeManifest({
    name: "ok", version: "1.0.0",
    dependencies: { a: "^1.0.0" }, optionalDependencies: { a: "^1.0.0" },
  });
  assert.deepEqual(normalized.dependencies, {});
  const rules = parseOverrides({ "left-pad": "1.1.0", "app-lib": { "is-odd": "1.0.0" } });
  assert.equal(applyOverrides("left-pad", "^1.0.0", rules), "1.1.0");
  assert.equal(applyOverrides("is-odd", "^2.0.0", rules, "app-lib"), "1.0.0");
  assert.equal(applyOverrides("is-odd", "^2.0.0", rules, "other"), "^2.0.0");
});

test("registry publish, tags, yank, search, snapshot", () => {
  const registry = seedRegistry();
  assert.deepEqual(registry.listVersions("left-pad"), ["2.0.0", "1.3.0", "1.1.0", "1.0.0"]);
  assert.equal(registry.resolveTag("left-pad", "latest"), "2.0.0");
  assert.equal(registry.bestVersion("left-pad", "^1.0.0"), "1.3.0");
  assert.throws(() => registry.publish({ name: "left-pad", version: "1.0.0" }), /over existing/);
  registry.publish({ name: "left-pad", version: "3.0.0-beta.1" });
  assert.equal(registry.resolveTag("left-pad", "next"), "3.0.0-beta.1");
  assert.equal(registry.resolveTag("left-pad", "latest"), "2.0.0");
  registry.yank("left-pad", "2.0.0");
  assert.ok(!registry.listVersions("left-pad").includes("2.0.0"));
  assert.equal(registry.resolveTag("left-pad", "latest"), "1.3.0");
  assert.equal(registry.search("left")[0].name, "left-pad");
  const restored = InMemoryRegistry.fromSnapshot(registry.snapshot());
  assert.equal(restored.bestVersion("is-number", "^1.0.0"), "1.5.0");
  assert.ok(registry.stats().versions >= 10);
  registry.deprecate("is-odd", "1.0.0", "use v2");
  assert.equal(registry.getVersion("is-odd", "1.0.0").deprecated, "use v2");
});

test("resolver picks highest satisfying and dedupes diamond", () => {
  const registry = seedRegistry();
  const result = resolveDependencies(registry, { "app-lib": "^1.0.0", "left-pad": "^1.1.0" });
  assert.equal(result.resolved["app-lib"].version, "1.0.0");
  assert.equal(result.resolved["left-pad"].version, "1.3.0");
  assert.equal(result.resolved["is-odd"].version, "1.0.0");
  assert.equal(result.resolved["is-number"].version, "1.5.0");
  assert.ok(checkResolution(result, { "app-lib": "^1.0.0" }).ok);
  assert.ok(result.order.indexOf("is-number") < result.order.indexOf("is-odd"));
  assert.ok(result.stats.decisions >= 4);
});

test("resolver backtracks when highest version conflicts", () => {
  const registry = new InMemoryRegistry();
  registry.publish({ name: "a", version: "2.0.0", dependencies: { shared: "^2.0.0" } });
  registry.publish({ name: "a", version: "1.0.0", dependencies: { shared: "^1.0.0" } });
  registry.publish({ name: "b", version: "1.0.0", dependencies: { shared: "^1.0.0" } });
  registry.publish({ name: "shared", version: "1.5.0" });
  registry.publish({ name: "shared", version: "2.0.0" });
  const result = resolveDependencies(registry, { a: "*", b: "*" });
  assert.equal(result.resolved.a.version, "1.0.0");
  assert.equal(result.resolved.shared.version, "1.5.0");
  assert.ok(result.stats.backtracks >= 1);
});

test("resolver conflict explanation is PubGrub-like", () => {
  const registry = seedRegistry();
  const resolver = new Resolver(registry);
  const attempt = resolver.tryResolve({ "app-lib": "2.0.0", "left-pad": "^1.0.0" });
  assert.equal(attempt.ok, false);
  assert.match(attempt.explanation, /left-pad/);
  assert.match(attempt.explanation, /requires/);
  assert.match(attempt.explanation, /Suggestions/);
  assert.throws(
    () => resolveDependencies(registry, { "does-not-exist": "^1.0.0" }),
    (error) => error instanceof ConflictError && /not in the registry/.test(error.explanation),
  );
});

test("peer dependencies constrain and optional peers do not", () => {
  const registry = new InMemoryRegistry();
  registry.publish({ name: "react", version: "17.0.2" });
  registry.publish({ name: "react", version: "18.2.0" });
  registry.publish({
    name: "plugin", version: "1.0.0",
    peerDependencies: { react: "^17.0.0" },
  });
  registry.publish({
    name: "plugin", version: "2.0.0",
    peerDependencies: { react: "^18.0.0", "react-dom": "^18.0.0" },
    peerDependenciesMeta: { "react-dom": { optional: true } },
  });
  const result = resolveDependencies(registry, { plugin: "*", react: "*" });
  assert.equal(result.resolved.plugin.version, "2.0.0");
  assert.equal(result.resolved.react.version, "18.2.0");
  assert.equal(result.resolved["react-dom"], undefined);
  const pinned = resolveDependencies(registry, { plugin: "*", react: "17.0.2" });
  assert.equal(pinned.resolved.plugin.version, "1.0.0");
});

test("optional dependencies are dropped when unsatisfiable or missing", () => {
  const registry = new InMemoryRegistry();
  registry.publish({
    name: "core", version: "1.0.0",
    dependencies: { helper: "^1.0.0" },
    optionalDependencies: { "native-accel": "^9.0.0", "ghost-pkg": "^1.0.0" },
  });
  registry.publish({ name: "helper", version: "1.0.0" });
  registry.publish({ name: "native-accel", version: "1.0.0" });
  const result = resolveDependencies(registry, { core: "^1.0.0" });
  assert.equal(result.resolved.helper.version, "1.0.0");
  assert.equal(result.resolved["native-accel"], undefined);
  assert.ok(result.dropped.includes("native-accel"));
  assert.ok(result.dropped.includes("ghost-pkg"));
});

test("overrides and locked preference", () => {
  const registry = seedRegistry();
  const overridden = resolveDependencies(registry, { "app-lib": "^1.0.0" }, {
    overrides: { "left-pad": "1.1.0" },
  });
  assert.equal(overridden.resolved["left-pad"].version, "1.1.0");
  const locked = resolveDependencies(registry, { "left-pad": "^1.0.0" }, {
    locked: { "left-pad": "1.0.0" },
  });
  assert.equal(locked.resolved["left-pad"].version, "1.0.0");
});

test("integrity hashing and verification", () => {
  const integrity = computeIntegrity("hello templeos");
  assert.match(integrity, /^sha512-/);
  assert.ok(verifyIntegrity("hello templeos", integrity));
  assert.ok(!verifyIntegrity("tampered", integrity));
  assert.equal(parseIntegrity(integrity)[0].algorithm, "sha512");
  assert.throws(() => parseIntegrity("sha512-short"), /bytes/);
  const filesA = hashPackageContents({ "a.js": "1", "b.js": "2" });
  const filesB = hashPackageContents({ "b.js": "2", "a.js": "1" });
  assert.equal(filesA, filesB);
  const store = new IntegrityStore();
  store.record("pkg", "1.0.0", "contents");
  assert.ok(store.verify("pkg", "1.0.0", "contents"));
  assert.throws(() => store.verify("pkg", "1.0.0", "other"), /Integrity check failed/);
});

test("lockfile generate, roundtrip, freshness, diff, prune, merge", () => {
  const registry = seedRegistry();
  const resolution = resolveDependencies(registry, { "app-lib": "^1.0.0" });
  const lockfile = generateLockfile(resolution, {
    rootName: "my-app", rootVersion: "0.1.0", rootDeps: { "app-lib": "^1.0.0" },
  });
  const text = serializeLockfile(lockfile);
  const parsed = parseLockfile(text);
  assert.equal(serializeLockfile(parsed), text);
  const resolved = lockfileToResolved(parsed);
  assert.equal(resolved["left-pad"].version, "1.3.0");
  assert.ok(resolved["left-pad"].dist.integrity.startsWith("sha512-"));
  const fresh = checkLockfileFreshness(parsed, {
    name: "my-app", version: "0.1.0", dependencies: { "app-lib": "^1.0.0" },
  });
  assert.ok(fresh.fresh, fresh.problems.join("; "));
  const stale = checkLockfileFreshness(parsed, {
    name: "my-app", version: "0.1.0", dependencies: { "app-lib": "^2.0.0" },
  });
  assert.equal(stale.fresh, false);
  const resolution2 = resolveDependencies(registry, { "app-lib": "^2.0.0" });
  const lockfile2 = generateLockfile(resolution2, {
    rootName: "my-app", rootVersion: "0.1.0", rootDeps: { "app-lib": "^2.0.0" },
  });
  const diff = diffLockfiles(lockfile, lockfile2);
  assert.ok(diff.upgraded.some((entry) => entry.name === "left-pad"));
  const merged = mergeLockfiles(lockfile, lockfile2);
  assert.ok(merged.conflicts.length >= 1);
  const pruned = pruneLockfile(lockfile, { "left-pad": "^1.0.0" });
  assert.deepEqual(Object.keys(lockfileToResolved(pruned)), ["left-pad"]);
});

test("install plan topological order, batches, rollback, simulate", () => {
  const registry = seedRegistry();
  const resolution = resolveDependencies(registry, { "app-lib": "^1.0.0" });
  const plan = planInstall(resolution, { "left-pad": { name: "left-pad", version: "1.0.0", dependencies: {} },
    "old-pkg": { name: "old-pkg", version: "0.9.0", dependencies: {} } });
  const installIndex = (name) => plan.actions.findIndex((action) => action.name === name);
  assert.ok(installIndex("is-number") < installIndex("is-odd"));
  assert.ok(installIndex("is-odd") < installIndex("app-lib"));
  assert.equal(plan.actions.find((a) => a.name === "left-pad").type, "upgrade");
  assert.equal(plan.actions.find((a) => a.name === "old-pkg").type, "remove");
  assert.match(renderPlan(plan), /Plan:/);
  const batches = parallelBatches(resolution.resolved);
  assert.ok(batches[0].includes("left-pad"));
  const rollback = rollbackPlan(plan, {});
  assert.ok(rollback.actions.some((a) => a.name === "app-lib" && a.type === "remove"));
  const simulated = simulateInstall(plan, {});
  assert.ok(simulated.ok);
  assert.equal(simulated.installed["app-lib"].version, "1.0.0");
  const failed = simulateInstall(plan, {}, { failAt: "is-odd" });
  assert.equal(failed.ok, false);
  assert.ok(failed.rollback.actions.length >= 1);
});

test("cache LRU, TTL, integrity, stats, serialization", () => {
  let now = 1000;
  const cache = new PackageCache({ maxEntries: 2, ttlMs: 100, clock: () => now });
  cache.put("a", "1.0.0", "aaa");
  cache.put("b", "1.0.0", "bbb");
  assert.equal(cache.get("a", "1.0.0"), "aaa");
  cache.put("c", "1.0.0", "ccc");
  assert.equal(cache.has("b", "1.0.0"), false);
  assert.equal(cache.has("a", "1.0.0"), true);
  assert.ok(cache.stats().evictions >= 1);
  now += 200;
  assert.equal(cache.get("a", "1.0.0"), null);
  assert.throws(
    () => cache.put("x", "1.0.0", "data", { integrity: computeIntegrity("other") }),
    /integrity mismatch/,
  );
  const restored = PackageCache.deserialize(cache.serialize());
  assert.equal(restored.get("c", "1.0.0"), "ccc");
  cache.put("d", "2.0.0", "ddd");
  const restored2 = PackageCache.deserialize(cache.serialize());
  assert.equal(restored2.get("d", "2.0.0"), "ddd");
  assert.ok(cache.verifyAll().ok);
});

test("workspaces: globs, linking, order, affected, hoisting", () => {
  assert.ok(matchWorkspaceGlob("packages/*", "packages/core"));
  assert.ok(!matchWorkspaceGlob("packages/*", "packages/core/nested"));
  assert.ok(matchWorkspaceGlob("packages/**", "packages/core/nested"));
  assert.deepEqual(
    discoverWorkspaces({ workspaces: ["packages/*", "!packages/secret"] },
      ["packages/core", "packages/secret", "apps/web"]),
    ["packages/core"],
  );
  const manager = new WorkspaceManager(
    { name: "mono", version: "1.0.0", workspaces: ["packages/*"], catalog: { react: "^18.0.0" } },
  );
  manager.addWorkspace({ name: "@mono/core", version: "1.2.0", dependencies: { "left-pad": "^1.0.0" } }, "packages/core");
  manager.addWorkspace({
    name: "@mono/ui", version: "2.0.0",
    dependencies: { "@mono/core": "workspace:^", react: "catalog:" },
  }, "packages/ui");
  manager.addWorkspace({
    name: "@mono/app", version: "0.1.0", private: true,
    dependencies: { "@mono/ui": "workspace:*", "left-pad": "^1.0.0" },
  }, "packages/app");
  assert.ok(manager.linkCheck().ok);
  assert.deepEqual(manager.buildOrder(), ["@mono/core", "@mono/ui", "@mono/app"]);
  assert.deepEqual(manager.affected(["@mono/core"]), ["@mono/core", "@mono/ui", "@mono/app"]);
  assert.deepEqual(manager.affectedByFiles(["packages/ui/src/index.js"]), ["@mono/ui", "@mono/app"]);
  assert.deepEqual(manager.publishOrder(), ["@mono/core", "@mono/ui"]);
  const hoisting = manager.hoistingPlan();
  assert.ok(hoisting.hoisted.some((entry) => entry.name === "left-pad"));
  assert.ok(manager.validate().ok, manager.validate().problems.join("; "));
});

test("resolver links workspace packages", () => {
  const registry = seedRegistry();
  const manager = new WorkspaceManager({ name: "mono", version: "1.0.0" });
  manager.addWorkspace({ name: "@mono/core", version: "1.2.0", dependencies: { "left-pad": "^1.0.0" } }, "packages/core");
  const result = resolveDependencies(registry, { "@mono/core": "workspace:^" }, {
    workspaces: manager.asResolverWorkspaces(),
  });
  assert.equal(result.resolved["@mono/core"].version, "1.2.0");
  assert.equal(result.resolved["@mono/core"].workspace, true);
  assert.equal(result.resolved["left-pad"].version, "1.3.0");
});

test("audit finds vulnerabilities with paths and fix plan", () => {
  const registry = seedRegistry();
  const resolution = resolveDependencies(registry, { "app-lib": "^1.0.0" });
  const db = new VulnerabilityDatabase([
    {
      id: "GHSA-xxxx", package: "left-pad", title: "Prototype pollution",
      severity: "high", vulnerableRange: "<1.3.0", patchedVersions: ">=1.3.0",
      cves: ["CVE-2026-0001"],
    },
    {
      id: "GHSA-yyyy", package: "is-number", title: "ReDoS",
      severity: "critical", vulnerableRange: "<2.0.0", patchedVersions: ">=2.0.0",
    },
  ]);
  const report = auditResolution(resolution.resolved, db, {
    registry, rootDeps: { "app-lib": "^1.0.0" }, rootName: "my-app",
  });
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].package, "is-number");
  assert.equal(report.summary.critical, 1);
  assert.equal(report.exitCode, 1);
  assert.ok(report.findings[0].paths[0].includes("is-odd"));
  assert.match(renderAuditReport(report), /CRITICAL/);
  const fixPlan = auditFixPlan(report);
  assert.equal(fixPlan.upgrades[0].toVersion, "2.1.0");
  assert.equal(fixPlan.overrides["is-number"], "^2.1.0");
  const clean = auditResolution(resolution.resolved, new VulnerabilityDatabase([]));
  assert.ok(clean.ok);
  assert.match(renderAuditReport(clean), /no vulnerabilities/);
});

test("graph cycles, paths, why", () => {
  const cyclic = {
    a: { name: "a", version: "1.0.0", dependencies: { b: "^1.0.0" } },
    b: { name: "b", version: "1.0.0", dependencies: { a: "^1.0.0" } },
  };
  assert.equal(findCycles(cyclic).length, 1);
  assert.throws(() => topoSort(cyclic), /cycle/);
  assert.deepEqual(topoSort(cyclic, { allowCycles: true }).sort(), ["a", "b"]);
  const registry = seedRegistry();
  const resolution = resolveDependencies(registry, { "app-lib": "^1.0.0" });
  const paths = dependencyPaths(resolution.resolved, "is-number", {
    rootName: "my-app", rootDeps: { "app-lib": "^1.0.0" },
  });
  assert.deepEqual(paths[0], ["my-app", "app-lib", "is-odd", "is-number"]);
  assert.match(whyInstalled(resolution.resolved, "is-number", {
    rootName: "my-app", rootDeps: { "app-lib": "^1.0.0" },
  }).explanation, /is-odd/);
});

test("package manager end-to-end install, add, audit fix, outdated", () => {
  const registry = seedRegistry();
  const manager = new PackageManager({
    registry,
    manifest: { name: "my-app", version: "0.1.0", dependencies: { "app-lib": "^1.0.0" } },
    advisories: [{
      id: "GHSA-yyyy", package: "is-number", title: "ReDoS",
      severity: "critical", vulnerableRange: "<2.0.0", patchedVersions: ">=2.0.0",
    }],
  });
  const installed = manager.install();
  assert.equal(installed.installed["left-pad"].version, "1.3.0");
  assert.ok(installed.lockfileText.includes('"lockfileVersion": 3'));
  assert.ok(installed.downloads.length >= 3);
  assert.ok(manager.verifyInstalled().ok);
  const audit = manager.audit();
  assert.equal(audit.summary.critical, 1);
  const fixed = manager.auditFix();
  assert.equal(fixed.installed["is-number"].version, "2.1.0");
  assert.equal(manager.audit().summary.total, 0);
  const added = manager.add("left-pad@^1.0.0");
  assert.equal(added.added.range, "^1.0.0");
  assert.ok(manager.outdated().some((row) => row.name === "left-pad" && row.latest === "2.0.0"));
  const removed = manager.remove("left-pad");
  assert.ok(removed.removed);
  assert.equal(manager.list().find((row) => row.name === "app-lib").direct, true);
  assert.ok(manager.snapshotState().registry.packages >= 4);
});
