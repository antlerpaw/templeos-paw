import { ConflictError, RegistryError } from "./errors.js";
import { parseRange, satisfiesRange, explainRange } from "./range.js";
import { compareVersions, parseVersion } from "./semver.js";
import {
  parseOverrides, applyOverrides, isSpecialRange, resolveWorkspaceRange, allDependencies,
} from "./manifest.js";
import { createRegistry } from "./registry.js";
import { topoSort, findCycles } from "./graph.js";

let constraintId = 0;

export class Incompatibility {
  constructor(terms, cause = null) {
    this.terms = terms;
    this.cause = cause;
    this.id = ++constraintId;
  }
  toString() {
    const parts = this.terms.map((term) => (term.version
      ? `${term.name}@${term.version}`
      : `${term.name} ${term.range ?? ""}`.trim()));
    return `not (${parts.join(" and ")})${this.cause ? ` because ${this.cause}` : ""}`;
  }
  matches(assignments) {
    return this.terms.every((term) => {
      const assigned = assignments.get(term.name);
      if (!assigned) return false;
      if (term.version) return assigned.version === term.version;
      if (term.range) return satisfiesRange(assigned.version, term.range, { includePrerelease: true });
      return true;
    });
  }
}

export class DerivationNode {
  constructor(kind, message, children = [], data = {}) {
    this.kind = kind;
    this.message = message;
    this.children = children;
    this.data = data;
  }
  render(indent = "") {
    const lines = [`${indent}${this.message}`];
    for (const child of this.children) lines.push(child.render(`${indent}  `));
    return lines.join("\n");
  }
  toJSON() {
    return { kind: this.kind, message: this.message, data: this.data, children: this.children.map((c) => c.toJSON()) };
  }
}

function cloneState(state) {
  return {
    assignments: new Map(state.assignments),
    constraints: state.constraints.map((c) => ({ ...c, chain: [...c.chain] })),
    dropped: new Set(state.dropped),
    decisions: [...state.decisions],
  };
}

export class Resolver {
  constructor(registry, options = {}) {
    this.registry = createRegistry(registry);
    this.options = {
      includePrerelease: false,
      preferLocked: true,
      maxSteps: 100000,
      ...options,
    };
    this.stats = null;
    this.incompatibilities = [];
  }

  resolve(rootDeps, options = {}) {
    const opts = { ...this.options, ...options };
    const started = Date.now();
    this.stats = {
      steps: 0, decisions: 0, backtracks: 0, conflicts: 0,
      learned: 0, candidatesConsidered: 0, durationMs: 0,
    };
    this.incompatibilities = [];
    const overrideRules = parseOverrides(opts.overrides ?? {});
    const context = {
      opts,
      overrideRules,
      locked: opts.locked ?? {},
      prefer: opts.prefer ?? {},
      workspaces: opts.workspaces ?? {},
      rootName: opts.rootName ?? "<root>",
    };
    const initial = { assignments: new Map(), constraints: [], dropped: new Set(), decisions: [] };
    for (const dep of normalizeRootDeps(rootDeps, opts)) {
      this.#addConstraint(initial, dep, context);
    }
    if (opts.rootManifest) {
      for (const dep of allDependencies(opts.rootManifest, { includeDev: opts.includeDev })) {
        if (dep.kind === "peer" || dep.kind === "peer-optional") continue;
        this.#addConstraint(initial, {
          name: dep.name,
          range: dep.range,
          kind: dep.kind === "optional" ? "optional" : "prod",
          source: context.rootName,
          chain: [context.rootName],
        }, context);
      }
    }
    const result = this.#search(initial, context, 0);
    this.stats.durationMs = Date.now() - started;
    this.stats.learned = this.incompatibilities.length;
    if (!result.ok) {
      const explanation = explainConflict(result.derivation, result.conflict);
      throw new ConflictError(
        `Could not resolve dependencies: ${result.conflict?.message ?? "no solution exists"}`,
        explanation,
        {
          derivation: result.derivation?.toJSON() ?? null,
          incompatibilities: this.incompatibilities.map(String),
          conflict: result.conflict,
          stats: { ...this.stats },
        },
      );
    }
    const resolved = {};
    for (const name of [...result.state.assignments.keys()].sort()) {
      const assignment = result.state.assignments.get(name);
      resolved[name] = assignment.record;
    }
    let order = [];
    try { order = topoSort(resolved); } catch { order = Object.keys(resolved).sort(); }
    return {
      resolved,
      packages: resolved,
      order,
      cycles: findCycles(resolved),
      dropped: [...result.state.dropped].sort(),
      decisions: result.state.decisions,
      stats: { ...this.stats },
      incompatibilities: this.incompatibilities.map(String),
      tree: buildTree(context.rootName, rootDeps, resolved),
    };
  }

  tryResolve(rootDeps, options = {}) {
    try {
      return { ok: true, ...this.resolve(rootDeps, options) };
    } catch (error) {
      if (error instanceof ConflictError) {
        return { ok: false, error, explanation: error.explanation, conflict: error.details.conflict };
      }
      throw error;
    }
  }

  #addConstraint(state, dep, context) {
    let range = dep.range ?? "*";
    let workspaceVersion = null;
    if (typeof range === "string" && range.startsWith("workspace:")) {
      const local = context.workspaces[dep.name];
      if (!local) {
        if (dep.kind === "optional") {
          state.dropped.add(dep.name);
          return null;
        }
        range = range.slice("workspace:".length) || "*";
        if (range === "^" || range === "~") range = "*";
      } else {
        workspaceVersion = local.version ?? local;
        range = resolveWorkspaceRange(range, workspaceVersion);
      }
    }
    if (typeof range === "string" && range.startsWith("catalog:")) {
      const catalogName = range.slice("catalog:".length) || "default";
      const catalog = context.opts.catalogs?.[catalogName] ?? context.opts.catalog ?? {};
      if (!(dep.name in catalog)) {
        throw new RegistryError(`Catalog ${catalogName} has no entry for ${dep.name}`, { name: dep.name });
      }
      range = catalog[dep.name];
    }
    if (typeof range === "string" && range.startsWith("npm:")) {
      const inner = range.slice(4);
      const at = inner.startsWith("@") ? inner.indexOf("@", inner.indexOf("/") + 1) : inner.indexOf("@");
      if (at > 0) range = inner.slice(at + 1);
      else range = "*";
    }
    if (isSpecialRange(range) && !range.startsWith("workspace:")) {
      if (dep.kind === "optional") {
        state.dropped.add(dep.name);
        return null;
      }
      throw new RegistryError(
        `Unsupported dependency spec for ${dep.name}: ${range} (only registry/workspace/catalog specs resolve here)`,
        { name: dep.name, range },
      );
    }
    range = applyOverrides(dep.name, range, context.overrideRules, dep.sourceName ?? null);
    const constraint = {
      id: ++constraintId,
      name: dep.name,
      range,
      parsedRange: parseRange(range),
      kind: dep.kind ?? "prod",
      source: dep.source ?? context.rootName,
      sourceName: dep.sourceName ?? null,
      sourceVersion: dep.sourceVersion ?? null,
      chain: dep.chain ?? [dep.source ?? context.rootName],
      workspaceVersion,
    };
    state.constraints.push(constraint);
    return constraint;
  }

  #constraintsFor(state, name) {
    return state.constraints.filter((constraint) => constraint.name === name);
  }

  #isOptionalOnly(state, name) {
    const constraints = this.#constraintsFor(state, name);
    return constraints.length > 0
      && constraints.every((c) => c.kind === "optional" || c.kind === "peer-optional");
  }

  #candidates(state, name, context) {
    const constraints = this.#constraintsFor(state, name);
    const workspace = context.workspaces[name];
    let versions;
    if (workspace && constraints.some((c) => c.workspaceVersion)) {
      versions = [workspace.version ?? workspace];
    } else if (this.registry.has(name)) {
      versions = this.registry.listVersions(name, {
        includePrerelease: true,
        includeYanked: context.opts.includeYanked,
      });
      if (workspace) {
        const localVersion = workspace.version ?? workspace;
        if (!versions.includes(localVersion)) versions = [localVersion, ...versions];
      }
    } else if (workspace) {
      versions = [workspace.version ?? workspace];
    } else {
      return { versions: [], missing: true, constraints };
    }
    const includePrerelease = context.opts.includePrerelease
      || constraints.some((c) => c.parsedRange.sets.flat().some((comp) => comp.version.isPrerelease));
    const satisfying = versions.filter((version) => constraints.every((constraint) => {
      if (constraint.kind === "optional" || constraint.kind === "peer-optional") {
        return true;
      }
      return satisfiesRange(version, constraint.parsedRange, { includePrerelease });
    }));
    const required = constraints.filter((c) => c.kind !== "optional" && c.kind !== "peer-optional");
    const fullySatisfying = versions.filter((version) => constraints.every((constraint) => (
      satisfiesRange(version, constraint.parsedRange, { includePrerelease })
    )));
    const pool = fullySatisfying.length ? fullySatisfying : satisfying;
    pool.sort((a, b) => compareVersions(b, a));
    const preferred = [];
    const lockedVersion = context.locked[name]?.version ?? context.locked[name];
    if (context.opts.preferLocked && lockedVersion && pool.includes(lockedVersion)) {
      preferred.push(lockedVersion);
    }
    const preferVersion = context.prefer[name]?.version ?? context.prefer[name];
    if (preferVersion && pool.includes(preferVersion) && !preferred.includes(preferVersion)) {
      preferred.push(preferVersion);
    }
    const rest = pool.filter((version) => !preferred.includes(version));
    return {
      versions: [...preferred, ...rest],
      missing: false,
      constraints,
      requiredCount: required.length,
      fullySatisfyingCount: fullySatisfying.length,
      allVersions: versions,
    };
  }

  #recordFor(name, version, context) {
    const workspace = context.workspaces[name];
    if (workspace && (workspace.version ?? workspace) === version && workspace.dependencies !== undefined) {
      return {
        name,
        version,
        dependencies: { ...(workspace.dependencies ?? {}) },
        peerDependencies: { ...(workspace.peerDependencies ?? {}) },
        peerDependenciesMeta: structuredClone(workspace.peerDependenciesMeta ?? {}),
        optionalDependencies: { ...(workspace.optionalDependencies ?? {}) },
        dist: { tarball: null, integrity: null, workspace: true },
        workspace: true,
        path: workspace.path ?? null,
      };
    }
    const record = this.registry.tryGetVersion(name, version);
    if (record) return record;
    if (workspace) {
      return {
        name, version,
        dependencies: { ...(workspace.dependencies ?? {}) },
        peerDependencies: {}, peerDependenciesMeta: {}, optionalDependencies: {},
        dist: { tarball: null, integrity: null, workspace: true },
        workspace: true, path: workspace.path ?? null,
      };
    }
    throw new RegistryError(`Package not found: ${name}@${version}`, { name, version });
  }

  #checkAssigned(state, context) {
    for (const [name, assignment] of state.assignments) {
      for (const constraint of this.#constraintsFor(state, name)) {
        const optional = constraint.kind === "optional" || constraint.kind === "peer-optional";
        const includePrerelease = context.opts.includePrerelease
          || constraint.parsedRange.sets.flat().some((comp) => comp.version.isPrerelease);
        if (!satisfiesRange(assignment.version, constraint.parsedRange, { includePrerelease })) {
          if (optional) continue;
          return { name, assignment, constraint };
        }
      }
    }
    return null;
  }

  #learn(terms, cause) {
    const incompatibility = new Incompatibility(terms, cause);
    const key = incompatibility.toString();
    if (!this.incompatibilities.some((existing) => existing.toString() === key)) {
      this.incompatibilities.push(incompatibility);
    }
    return incompatibility;
  }

  #prunedByLearning(state) {
    return this.incompatibilities.find((incompatibility) => incompatibility.matches(state.assignments)) ?? null;
  }

  #search(state, context, depth) {
    this.stats.steps += 1;
    if (this.stats.steps > context.opts.maxSteps) {
      return {
        ok: false,
        conflict: { message: `resolution exceeded ${context.opts.maxSteps} steps`, name: null },
        derivation: new DerivationNode("limit", `Resolution exceeded ${context.opts.maxSteps} steps`),
      };
    }
    const assignedConflict = this.#checkAssigned(state, context);
    if (assignedConflict) {
      this.stats.conflicts += 1;
      const { name, assignment, constraint } = assignedConflict;
      const terms = [{ name, version: assignment.version }];
      if (constraint.sourceName && state.assignments.has(constraint.sourceName)) {
        terms.push({ name: constraint.sourceName, version: state.assignments.get(constraint.sourceName).version });
      }
      this.#learn(terms, `${constraint.source} requires ${name} ${constraint.range}`);
      return {
        ok: false,
        conflict: {
          name,
          message: `${name}@${assignment.version} does not satisfy ${constraint.range} required by ${constraint.source}`,
          constraints: this.#constraintsFor(state, name).map(publicConstraint),
        },
        derivation: new DerivationNode(
          "conflict",
          `${name}@${assignment.version} conflicts with ${constraint.source} requiring ${name} ${explainRange(constraint.range)} (${constraint.range})`,
          constraint.chain.map((step) => new DerivationNode("required-by", `required via ${step}`)),
          { name, version: assignment.version, range: constraint.range, source: constraint.source },
        ),
      };
    }

    const pendingNames = [...new Set(state.constraints.map((c) => c.name))]
      .filter((name) => !state.assignments.has(name) && !state.dropped.has(name));
    if (pendingNames.length === 0) return { ok: true, state };

    let chosen = null;
    let chosenInfo = null;
    for (const name of pendingNames) {
      const info = this.#candidates(state, name, context);
      this.stats.candidatesConsidered += info.versions.length;
      if (!chosen || info.versions.length < chosenInfo.versions.length
        || (info.versions.length === chosenInfo.versions.length && name.localeCompare(chosen) < 0)) {
        chosen = name;
        chosenInfo = info;
        if (info.versions.length === 0) break;
      }
    }

    const optionalOnly = this.#isOptionalOnly(state, chosen);
    if (optionalOnly && (chosenInfo.fullySatisfyingCount ?? chosenInfo.versions.length) === 0) {
      const next = cloneState(state);
      next.dropped.add(chosen);
      next.decisions.push({ action: "drop-optional", name: chosen, reason: "no version satisfies the optional range" });
      return this.#search(next, context, depth + 1);
    }
    if (chosenInfo.versions.length === 0) {
      if (optionalOnly) {
        const next = cloneState(state);
        next.dropped.add(chosen);
        next.decisions.push({ action: "drop-optional", name: chosen, reason: "no satisfying version" });
        return this.#search(next, context, depth + 1);
      }
      this.stats.conflicts += 1;
      const constraints = this.#constraintsFor(state, chosen);
      const terms = constraints
        .filter((c) => c.sourceName && state.assignments.has(c.sourceName))
        .map((c) => ({ name: c.sourceName, version: state.assignments.get(c.sourceName).version }));
      if (terms.length) {
        this.#learn(terms, `together they require incompatible versions of ${chosen}`);
      }
      const available = chosenInfo.allVersions ?? this.registry.listVersions(chosen, { includePrerelease: true });
      const reason = chosenInfo.missing
        ? `${chosen} is not in the registry`
        : `no version of ${chosen} satisfies all constraints (available: ${available.join(", ") || "none"})`;
      return {
        ok: false,
        conflict: {
          name: chosen,
          message: reason,
          constraints: constraints.map(publicConstraint),
          available,
        },
        derivation: new DerivationNode(
          "conflict",
          reason,
          constraints.map((c) => new DerivationNode(
            "constraint",
            `${c.source} requires ${chosen} ${c.range}${c.kind !== "prod" ? ` (${c.kind})` : ""}`,
            c.chain.length > 1
              ? [new DerivationNode("chain", `via ${c.chain.join(" > ")}`)]
              : [],
            publicConstraint(c),
          )),
          { name: chosen, available },
        ),
      };
    }

    const failures = [];
    for (const version of chosenInfo.versions) {
      this.stats.decisions += 1;
      const next = cloneState(state);
      let record;
      try {
        record = this.#recordFor(chosen, version, context);
      } catch (error) {
        failures.push(new DerivationNode("missing", `${chosen}@${version}: ${error.message}`));
        continue;
      }
      if (record.deprecated && context.opts.rejectDeprecated) {
        failures.push(new DerivationNode("deprecated", `${chosen}@${version} is deprecated: ${record.deprecated}`));
        continue;
      }
      next.assignments.set(chosen, { name: chosen, version, record });
      next.decisions.push({ action: "select", name: chosen, version, depth });
      if (this.#prunedByLearning(next)) {
        failures.push(new DerivationNode("learned", `${chosen}@${version} pruned by a learned incompatibility`));
        continue;
      }
      const sourceLabel = `${chosen}@${version}`;
      const parentChain = this.#constraintsFor(state, chosen)[0]?.chain ?? [context.rootName];
      const chain = [...parentChain, sourceLabel];
      let expansionError = null;
      try {
        for (const [depName, range] of Object.entries(record.dependencies ?? {})) {
          this.#addConstraint(next, {
            name: depName, range, kind: "prod", source: sourceLabel, sourceName: chosen, chain,
          }, context);
        }
        for (const [depName, range] of Object.entries(record.optionalDependencies ?? {})) {
          this.#addConstraint(next, {
            name: depName, range, kind: "optional", source: sourceLabel, sourceName: chosen, chain,
          }, context);
        }
        if (context.opts.includePeers !== false) {
          for (const [depName, range] of Object.entries(record.peerDependencies ?? {})) {
            const optionalPeer = Boolean(record.peerDependenciesMeta?.[depName]?.optional);
            this.#addConstraint(next, {
              name: depName,
              range,
              kind: optionalPeer ? "peer-optional" : "peer",
              source: `${sourceLabel} (peer)`,
              sourceName: chosen,
              chain,
            }, context);
          }
        }
      } catch (error) {
        expansionError = error;
      }
      if (expansionError) {
        failures.push(new DerivationNode("error", `${sourceLabel}: ${expansionError.message}`));
        continue;
      }
      const result = this.#search(next, context, depth + 1);
      if (result.ok) return result;
      this.stats.backtracks += 1;
      failures.push(new DerivationNode(
        "tried",
        `${chosen}@${version} leads to a conflict`,
        result.derivation ? [result.derivation] : [],
        { name: chosen, version },
      ));
      if (depth === 0 && context.opts.failFast) break;
    }

    if (optionalOnly) {
      const next = cloneState(state);
      next.dropped.add(chosen);
      next.decisions.push({ action: "drop-optional", name: chosen, reason: "every candidate conflicted" });
      const droppedResult = this.#search(next, context, depth + 1);
      if (droppedResult.ok) return droppedResult;
    }

    const constraints = this.#constraintsFor(state, chosen);
    return {
      ok: false,
      conflict: {
        name: chosen,
        message: `every version of ${chosen} (${chosenInfo.versions.join(", ")}) leads to a conflict`,
        constraints: constraints.map(publicConstraint),
      },
      derivation: new DerivationNode(
        "exhausted",
        `No version of ${chosen} works with: ${constraints.map((c) => `${c.source} requires ${c.range}`).join("; ")}`,
        failures,
        { name: chosen, tried: chosenInfo.versions },
      ),
    };
  }
}

function publicConstraint(constraint) {
  return {
    name: constraint.name,
    range: constraint.range,
    kind: constraint.kind,
    source: constraint.source,
    chain: [...constraint.chain],
  };
}

export function normalizeRootDeps(rootDeps, options = {}) {
  const deps = [];
  if (!rootDeps) return deps;
  if (Array.isArray(rootDeps)) {
    for (const dep of rootDeps) {
      if (typeof dep === "string") deps.push({ name: dep, range: "*", kind: "prod", source: options.rootName ?? "<root>" });
      else deps.push({ kind: "prod", source: options.rootName ?? "<root>", ...dep });
    }
    return deps;
  }
  if (rootDeps.dependencies || rootDeps.devDependencies || rootDeps.optionalDependencies) {
    for (const dep of allDependencies(rootDeps, { includeDev: options.includeDev })) {
      if (dep.kind === "peer" || dep.kind === "peer-optional") continue;
      deps.push({
        name: dep.name,
        range: dep.range,
        kind: dep.kind === "optional" ? "optional" : "prod",
        source: rootDeps.name ? `${rootDeps.name}@${rootDeps.version ?? "0.0.0"}` : (options.rootName ?? "<root>"),
        chain: [rootDeps.name ?? options.rootName ?? "<root>"],
      });
    }
    return deps;
  }
  for (const [name, range] of Object.entries(rootDeps)) {
    if (typeof range === "string") {
      deps.push({ name, range, kind: "prod", source: options.rootName ?? "<root>", chain: [options.rootName ?? "<root>"] });
    } else if (range && typeof range === "object") {
      deps.push({
        name,
        range: range.range ?? range.version ?? "*",
        kind: range.optional ? "optional" : (range.kind ?? "prod"),
        source: options.rootName ?? "<root>",
        chain: [options.rootName ?? "<root>"],
      });
    }
  }
  return deps;
}

export function buildTree(rootName, rootDeps, resolved) {
  const seen = new Set();
  const build = (name, range) => {
    const record = resolved[name];
    if (!record) return { name, range, version: null, missing: true, children: [] };
    if (seen.has(name)) {
      return { name, range, version: record.version, deduped: true, children: [] };
    }
    seen.add(name);
    const children = Object.entries(record.dependencies ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([depName, depRange]) => build(depName, depRange));
    return { name, range, version: record.version, children };
  };
  const roots = normalizeRootDeps(rootDeps).map((dep) => build(dep.name, dep.range));
  return { name: rootName, version: null, children: roots };
}

export function renderTree(tree, indent = "") {
  const label = tree.version ? `${tree.name}@${tree.version}` : tree.name;
  const suffix = tree.deduped ? " (deduped)" : tree.missing ? " (missing)" : "";
  const lines = [`${indent}${label}${suffix}`];
  const children = tree.children ?? [];
  children.forEach((child, index) => {
    const last = index === children.length - 1;
    lines.push(renderTree(child, `${indent}${last ? "└── " : "├── "}`.replace(/├── |└── /, (m) => m)));
  });
  return lines.join("\n");
}

export function explainConflict(derivation, conflict) {
  const lines = [];
  lines.push("Dependency resolution failed (PubGrub-style derivation):");
  if (conflict?.message) lines.push(`  ${conflict.message}`);
  if (derivation) {
    lines.push("");
    lines.push(derivation.render("  "));
  }
  lines.push("");
  lines.push("Suggestions:");
  if (conflict?.name) {
    lines.push(`  - Relax one of the ranges constraining ${conflict.name}, or add an override for ${conflict.name}.`);
    lines.push(`  - Check whether a newer release of a dependent widens its ${conflict.name} range.`);
  } else {
    lines.push("  - Relax a root range or add an override for the conflicting package.");
  }
  return lines.join("\n");
}

export function resolveDependencies(registry, rootDeps, options = {}) {
  return new Resolver(registry, options).resolve(rootDeps, options);
}

export function checkResolution(resolved, rootDeps, options = {}) {
  const problems = [];
  const packages = resolved.resolved ?? resolved;
  for (const dep of normalizeRootDeps(rootDeps, options)) {
    const record = packages[dep.name];
    if (!record) {
      if (dep.kind !== "optional") problems.push(`missing root dependency ${dep.name} ${dep.range}`);
      continue;
    }
    if (!satisfiesRange(record.version, dep.range, { includePrerelease: options.includePrerelease })) {
      problems.push(`${dep.name}@${record.version} does not satisfy root range ${dep.range}`);
    }
  }
  const overrideRules = parseOverrides(options.overrides ?? {});
  for (const [name, record] of Object.entries(packages)) {
    for (const [depName, declaredRange] of Object.entries(record.dependencies ?? {})) {
      const range = applyOverrides(depName, declaredRange, overrideRules, name);
      const dep = packages[depName];
      if (!dep) problems.push(`${name}@${record.version} requires missing ${depName} ${range}`);
      else if (!satisfiesRange(dep.version, range, { includePrerelease: true })) {
        problems.push(`${name}@${record.version} requires ${depName} ${range}, resolved ${dep.version}`);
      }
    }
    for (const [depName, range] of Object.entries(record.peerDependencies ?? {})) {
      const optional = Boolean(record.peerDependenciesMeta?.[depName]?.optional);
      const dep = packages[depName];
      if (!dep) {
        if (!optional) problems.push(`${name}@${record.version} has unmet peer ${depName} ${range}`);
      } else if (!satisfiesRange(dep.version, range, { includePrerelease: true })) {
        problems.push(`${name}@${record.version} peer ${depName} ${range}, resolved ${dep.version}`);
      }
    }
  }
  return { ok: problems.length === 0, problems };
}

export function diffResolutions(before, after) {
  const a = before?.resolved ?? before ?? {};
  const b = after?.resolved ?? after ?? {};
  const added = [];
  const removed = [];
  const changed = [];
  for (const name of Object.keys(b).sort()) {
    if (!(name in a)) added.push({ name, version: b[name].version });
    else if (a[name].version !== b[name].version) {
      changed.push({ name, from: a[name].version, to: b[name].version });
    }
  }
  for (const name of Object.keys(a).sort()) {
    if (!(name in b)) removed.push({ name, version: a[name].version });
  }
  return { added, removed, changed, unchanged: Object.keys(b).filter((n) => a[n]?.version === b[n].version).length };
}

export { parseVersion };
