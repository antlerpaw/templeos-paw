import { WorkspaceError } from "./errors.js";
import { normalizeManifest, resolveWorkspaceRange } from "./manifest.js";
import { satisfiesRange } from "./range.js";
import { compareVersions } from "./semver.js";

export function matchWorkspaceGlob(glob, path) {
  const normalizedGlob = glob.replace(/\/$/, "");
  const normalizedPath = path.replace(/\/$/, "");
  if (normalizedGlob === normalizedPath) return true;
  const globParts = normalizedGlob.split("/");
  const pathParts = normalizedPath.split("/");
  const matchFrom = (gi, pi) => {
    if (gi === globParts.length) return pi === pathParts.length;
    const part = globParts[gi];
    if (part === "**") {
      for (let skip = pi; skip <= pathParts.length; skip += 1) {
        if (matchFrom(gi + 1, skip)) return true;
      }
      return false;
    }
    if (pi >= pathParts.length) return false;
    if (part === "*") return matchFrom(gi + 1, pi + 1);
    if (part.includes("*")) {
      const regex = new RegExp(`^${part.split("*").map(escapeRegExp).join(".*")}$`);
      if (!regex.test(pathParts[pi])) return false;
      return matchFrom(gi + 1, pi + 1);
    }
    if (part !== pathParts[pi]) return false;
    return matchFrom(gi + 1, pi + 1);
  };
  return matchFrom(0, 0);
}

function escapeRegExp(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

export function discoverWorkspaces(rootManifest, candidatePaths) {
  const config = rootManifest.workspaces;
  const globs = Array.isArray(config) ? config : (config?.packages ?? []);
  const negated = globs.filter((glob) => glob.startsWith("!")).map((glob) => glob.slice(1));
  const positive = globs.filter((glob) => !glob.startsWith("!"));
  return candidatePaths.filter((path) => positive.some((glob) => matchWorkspaceGlob(glob, path))
    && !negated.some((glob) => matchWorkspaceGlob(glob, path)));
}

export class WorkspaceManager {
  constructor(rootManifest = {}, options = {}) {
    this.root = rootManifest.name
      ? normalizeManifest(rootManifest, { allowMissingVersion: true, lenient: true })
      : { name: options.rootName ?? "root", version: "0.0.0", dependencies: {}, devDependencies: {} };
    this.workspaces = new Map();
    this.catalogs = structuredClone(options.catalogs ?? rootManifest.catalogs ?? {});
    if (rootManifest.catalog) this.catalogs.default = structuredClone(rootManifest.catalog);
  }

  addWorkspace(manifest, path) {
    const normalized = normalizeManifest(manifest);
    if (this.workspaces.has(normalized.name)) {
      throw new WorkspaceError(`Duplicate workspace name: ${normalized.name}`, { name: normalized.name });
    }
    const workspace = {
      ...normalized,
      path: path ?? `packages/${normalized.name.split("/").pop()}`,
    };
    this.workspaces.set(normalized.name, workspace);
    return workspace;
  }

  addWorkspaces(list) {
    return list.map((item) => (item.manifest
      ? this.addWorkspace(item.manifest, item.path)
      : this.addWorkspace(item, item.path)));
  }

  get(name) { return this.workspaces.get(name) ?? null; }
  has(name) { return this.workspaces.has(name); }
  list() {
    return [...this.workspaces.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((workspace) => ({
        name: workspace.name, version: workspace.version, path: workspace.path, private: workspace.private,
      }));
  }
  names() { return [...this.workspaces.keys()].sort(); }

  asResolverWorkspaces() {
    const out = {};
    for (const workspace of this.workspaces.values()) out[workspace.name] = workspace;
    return out;
  }

  internalDependencies(workspace) {
    const deps = {};
    const fields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
    for (const field of fields) {
      for (const [name, range] of Object.entries(workspace[field] ?? {})) {
        if (this.workspaces.has(name)) {
          deps[name] = { range, field, localVersion: this.workspaces.get(name).version };
        }
      }
    }
    return deps;
  }

  externalDependencies(workspace) {
    const deps = {};
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const [name, range] of Object.entries(workspace[field] ?? {})) {
        if (!this.workspaces.has(name)) deps[name] = range;
      }
    }
    return deps;
  }

  linkCheck() {
    const problems = [];
    const links = [];
    for (const workspace of this.workspaces.values()) {
      for (const [name, info] of Object.entries(this.internalDependencies(workspace))) {
        const effectiveRange = info.range.startsWith("workspace:")
          ? resolveWorkspaceRange(info.range, info.localVersion)
          : info.range;
        const satisfied = satisfiesRange(info.localVersion, effectiveRange, { includePrerelease: true });
        links.push({
          from: workspace.name, to: name, range: info.range,
          effectiveRange, localVersion: info.localVersion, satisfied, field: info.field,
        });
        if (!satisfied && !info.range.startsWith("workspace:")) {
          problems.push(
            `${workspace.name} wants ${name} ${info.range} but the workspace has ${info.localVersion}; `
            + "it will be fetched from the registry instead of linked",
          );
        }
      }
    }
    return { ok: problems.length === 0, problems, links };
  }

  dependencyGraph() {
    const graph = {};
    for (const workspace of this.workspaces.values()) {
      graph[workspace.name] = {
        name: workspace.name,
        version: workspace.version,
        dependencies: Object.fromEntries(
          Object.keys(this.internalDependencies(workspace)).map((name) => [name, this.workspaces.get(name).version]),
        ),
      };
    }
    return graph;
  }

  buildOrder() {
    const graph = this.dependencyGraph();
    const visited = new Set();
    const visiting = new Set();
    const order = [];
    const cycles = [];
    const visit = (name, stack) => {
      if (visited.has(name)) return;
      if (visiting.has(name)) {
        cycles.push([...stack.slice(stack.indexOf(name)), name]);
        return;
      }
      visiting.add(name);
      for (const dep of Object.keys(graph[name]?.dependencies ?? {}).sort()) {
        visit(dep, [...stack, name]);
      }
      visiting.delete(name);
      visited.add(name);
      order.push(name);
    };
    for (const name of this.names()) visit(name, []);
    if (cycles.length) {
      throw new WorkspaceError(
        `Workspace dependency cycle: ${cycles[0].join(" -> ")}`,
        { cycles },
      );
    }
    return order;
  }

  affected(changedNames) {
    const reverse = new Map(this.names().map((name) => [name, new Set()]));
    for (const workspace of this.workspaces.values()) {
      for (const dep of Object.keys(this.internalDependencies(workspace))) {
        reverse.get(dep)?.add(workspace.name);
      }
    }
    const seen = new Set();
    const queue = [...changedNames].filter((name) => this.workspaces.has(name));
    while (queue.length) {
      const name = queue.shift();
      if (seen.has(name)) continue;
      seen.add(name);
      queue.push(...(reverse.get(name) ?? []));
    }
    const order = (() => {
      try { return this.buildOrder(); } catch { return this.names(); }
    })();
    return order.filter((name) => seen.has(name));
  }

  affectedByFiles(files) {
    const changed = new Set();
    for (const file of files) {
      for (const workspace of this.workspaces.values()) {
        if (file === workspace.path || file.startsWith(`${workspace.path}/`)) {
          changed.add(workspace.name);
        }
      }
    }
    return this.affected([...changed]);
  }

  collectExternalDeps(options = {}) {
    const collected = new Map();
    const add = (name, range, source) => {
      if (!collected.has(name)) collected.set(name, []);
      collected.get(name).push({ range, source });
    };
    for (const [name, range] of Object.entries(this.root.dependencies ?? {})) {
      if (!this.workspaces.has(name)) add(name, range, this.root.name);
    }
    if (options.includeDev) {
      for (const [name, range] of Object.entries(this.root.devDependencies ?? {})) {
        if (!this.workspaces.has(name)) add(name, range, this.root.name);
      }
    }
    for (const workspace of this.workspaces.values()) {
      for (const [name, range] of Object.entries(workspace.dependencies ?? {})) {
        if (!this.workspaces.has(name)) add(name, this.#resolveCatalog(name, range), workspace.name);
      }
      for (const [name, range] of Object.entries(workspace.optionalDependencies ?? {})) {
        if (!this.workspaces.has(name)) add(name, this.#resolveCatalog(name, range), workspace.name);
      }
      if (options.includeDev) {
        for (const [name, range] of Object.entries(workspace.devDependencies ?? {})) {
          if (!this.workspaces.has(name)) add(name, this.#resolveCatalog(name, range), workspace.name);
        }
      }
    }
    return collected;
  }

  hoistingPlan() {
    const collected = this.collectExternalDeps({ includeDev: true });
    const hoisted = [];
    const conflicts = [];
    for (const [name, requests] of [...collected.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const ranges = [...new Set(requests.map((request) => request.range))];
      if (ranges.length === 1) {
        hoisted.push({ name, range: ranges[0], requestedBy: requests.map((r) => r.source) });
      } else {
        conflicts.push({ name, ranges, requestedBy: requests });
      }
    }
    return { hoisted, conflicts };
  }

  rootDepsForResolution(options = {}) {
    const collected = this.collectExternalDeps(options);
    const deps = {};
    for (const [name, requests] of collected) {
      deps[name] = requests.map((request) => request.range).join(" ");
    }
    for (const workspace of this.workspaces.values()) {
      for (const [name, info] of Object.entries(this.internalDependencies(workspace))) {
        if (info.field === "dependencies") {
          deps[name] = info.range.startsWith("workspace:") ? info.range : `workspace:${info.localVersion}`;
        }
      }
    }
    return deps;
  }

  publishOrder() {
    return this.buildOrder().filter((name) => !this.workspaces.get(name).private);
  }

  versionBumpPlan(changedNames, bump = "patch") {
    const affected = this.affected(changedNames);
    return affected.map((name) => {
      const workspace = this.workspaces.get(name);
      const direct = changedNames.includes(name);
      return {
        name,
        currentVersion: workspace.version,
        bump: direct ? bump : "patch",
        reason: direct ? "changed directly" : "depends on a changed workspace",
        private: workspace.private,
      };
    });
  }

  validate() {
    const problems = [];
    const { problems: linkProblems } = this.linkCheck();
    problems.push(...linkProblems);
    try { this.buildOrder(); } catch (error) { problems.push(error.message); }
    for (const workspace of this.workspaces.values()) {
      for (const [name, range] of Object.entries(workspace.dependencies ?? {})) {
        if (range.startsWith("workspace:") && !this.workspaces.has(name)) {
          problems.push(`${workspace.name} uses workspace: protocol for unknown package ${name}`);
        }
        if (range.startsWith("catalog:") && !this.#catalogHas(name, range)) {
          problems.push(`${workspace.name} uses catalog: for ${name}, which is not in the catalog`);
        }
      }
    }
    return { ok: problems.length === 0, problems };
  }

  #catalogHas(name, range) {
    const catalogName = range.slice("catalog:".length) || "default";
    return Boolean(this.catalogs[catalogName]?.[name]);
  }

  #resolveCatalog(name, range) {
    if (!range.startsWith("catalog:")) return range;
    const catalogName = range.slice("catalog:".length) || "default";
    const resolved = this.catalogs[catalogName]?.[name];
    if (!resolved) {
      throw new WorkspaceError(`Catalog ${catalogName} has no entry for ${name}`, { name, catalogName });
    }
    return resolved;
  }
}

export function compareWorkspaceVersions(a, b) { return compareVersions(a.version, b.version); }
