export function normalizeResolved(resolved) {
  if (!resolved) return {};
  if (resolved instanceof Map) return Object.fromEntries(resolved);
  if (resolved.resolved) return normalizeResolved(resolved.resolved);
  if (resolved.packages) return normalizeResolved(resolved.packages);
  return resolved;
}

export function depsOf(record) {
  if (!record) return {};
  const out = {};
  const sources = [
    record.dependencies,
    record.resolvedDependencies,
    record.deps,
  ];
  for (const source of sources) {
    if (!source) continue;
    if (source instanceof Map) {
      for (const [name, value] of source) out[name] = typeof value === "string" ? value : value?.version ?? "*";
    } else if (Array.isArray(source)) {
      for (const dep of source) {
        if (typeof dep === "string") out[dep] = "*";
        else if (dep?.name) out[dep.name] = dep.version ?? dep.range ?? "*";
      }
    } else {
      for (const [name, value] of Object.entries(source)) {
        out[name] = typeof value === "string" ? value : value?.version ?? value?.range ?? "*";
      }
    }
  }
  if (record.peerDependencies && record.includePeersInGraph) {
    for (const [name, range] of Object.entries(record.peerDependencies)) {
      if (!(name in out)) out[name] = range;
    }
  }
  return out;
}

export function buildGraph(resolved, options = {}) {
  const packages = normalizeResolved(resolved);
  const nodes = new Map();
  for (const [name, record] of Object.entries(packages)) {
    nodes.set(name, {
      name,
      version: typeof record === "string" ? record : record?.version ?? null,
      record: typeof record === "string" ? { name, version: record } : record,
      dependencies: new Set(),
      dependents: new Set(),
    });
  }
  if (options.rootName) {
    if (!nodes.has(options.rootName)) {
      nodes.set(options.rootName, {
        name: options.rootName,
        version: options.rootVersion ?? "0.0.0",
        record: { name: options.rootName, version: options.rootVersion ?? "0.0.0" },
        dependencies: new Set(),
        dependents: new Set(),
        isRoot: true,
      });
    } else {
      nodes.get(options.rootName).isRoot = true;
    }
    for (const dep of Object.keys(options.rootDeps ?? {})) {
      if (nodes.has(dep)) {
        nodes.get(options.rootName).dependencies.add(dep);
        nodes.get(dep).dependents.add(options.rootName);
      }
    }
  }
  for (const [name, record] of Object.entries(packages)) {
    for (const dep of Object.keys(depsOf(record))) {
      if (!nodes.has(dep)) {
        if (!options.includeMissing) continue;
        nodes.set(dep, {
          name: dep, version: null, record: null,
          dependencies: new Set(), dependents: new Set(), missing: true,
        });
      }
      nodes.get(name).dependencies.add(dep);
      nodes.get(dep).dependents.add(name);
    }
  }
  return nodes;
}

export function findCycles(resolved, options = {}) {
  const nodes = buildGraph(resolved, options);
  const cycles = [];
  const state = new Map();
  const stack = [];
  const seen = new Set();
  const visit = (name) => {
    state.set(name, "visiting");
    stack.push(name);
    for (const dep of [...nodes.get(name).dependencies].sort()) {
      if (!nodes.has(dep)) continue;
      if (state.get(dep) === "visiting") {
        const start = stack.indexOf(dep);
        const cycle = [...stack.slice(start), dep];
        const key = [...new Set(cycle)].sort().join(">");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      } else if (!state.has(dep)) {
        visit(dep);
      }
    }
    stack.pop();
    state.set(name, "done");
  };
  for (const name of [...nodes.keys()].sort()) {
    if (!state.has(name)) visit(name);
  }
  return cycles;
}

export function topoSort(resolved, options = {}) {
  const nodes = buildGraph(resolved, options);
  const indegree = new Map();
  for (const [name, node] of nodes) {
    indegree.set(name, [...node.dependencies].filter((dep) => nodes.has(dep)).length);
  }
  const ready = [...nodes.keys()].filter((name) => indegree.get(name) === 0).sort();
  const order = [];
  while (ready.length) {
    const name = ready.shift();
    order.push(name);
    for (const dependent of [...nodes.get(name).dependents].sort()) {
      indegree.set(dependent, indegree.get(dependent) - 1);
      if (indegree.get(dependent) === 0) {
        const index = ready.findIndex((candidate) => candidate.localeCompare(dependent) > 0);
        if (index === -1) ready.push(dependent);
        else ready.splice(index, 0, dependent);
      }
    }
  }
  if (order.length !== nodes.size) {
    const remaining = [...nodes.keys()].filter((name) => !order.includes(name));
    if (options.allowCycles) return [...order, ...remaining.sort()];
    const cycles = findCycles(resolved, options);
    const error = new Error(`Dependency cycle detected: ${cycles[0]?.join(" -> ") ?? remaining.join(", ")}`);
    error.code = "ECYCLE";
    error.cycles = cycles;
    error.remaining = remaining;
    throw error;
  }
  return order;
}

export function topoLevels(resolved, options = {}) {
  const nodes = buildGraph(resolved, options);
  const levels = [];
  const placed = new Set();
  let remaining = new Set(nodes.keys());
  while (remaining.size) {
    const level = [...remaining]
      .filter((name) => [...nodes.get(name).dependencies].every((dep) => !nodes.has(dep) || placed.has(dep)))
      .sort();
    if (level.length === 0) {
      if (!options.allowCycles) {
        const cycles = findCycles(resolved, options);
        const error = new Error(`Dependency cycle detected: ${cycles[0]?.join(" -> ")}`);
        error.code = "ECYCLE";
        error.cycles = cycles;
        throw error;
      }
      levels.push([...remaining].sort());
      break;
    }
    levels.push(level);
    for (const name of level) {
      placed.add(name);
      remaining.delete(name);
    }
  }
  return levels;
}

export function reachableFrom(resolved, roots) {
  const nodes = buildGraph(resolved);
  const seen = new Set();
  const queue = [...roots];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name) || !nodes.has(name)) continue;
    seen.add(name);
    queue.push(...nodes.get(name).dependencies);
  }
  return seen;
}

export function reverseDependents(resolved, targets, options = {}) {
  const nodes = buildGraph(resolved, options);
  const seen = new Set();
  const queue = [...targets];
  while (queue.length) {
    const name = queue.shift();
    if (!nodes.has(name)) continue;
    for (const dependent of nodes.get(name).dependents) {
      if (!seen.has(dependent)) {
        seen.add(dependent);
        queue.push(dependent);
      }
    }
  }
  if (!options.includeTargets) {
    for (const target of targets) seen.delete(target);
  }
  return seen;
}

export function dependencyPaths(resolved, target, options = {}) {
  const nodes = buildGraph(resolved, options);
  const maxPaths = options.maxPaths ?? 20;
  const maxDepth = options.maxDepth ?? 32;
  const paths = [];
  const roots = options.rootName && nodes.has(options.rootName)
    ? [options.rootName]
    : [...nodes.values()].filter((node) => node.dependents.size === 0).map((node) => node.name).sort();
  const walk = (name, path, visited) => {
    if (paths.length >= maxPaths || path.length > maxDepth) return;
    if (name === target) {
      paths.push([...path]);
      return;
    }
    for (const dep of [...(nodes.get(name)?.dependencies ?? [])].sort()) {
      if (visited.has(dep) && dep !== target) continue;
      visited.add(dep);
      path.push(dep);
      walk(dep, path, visited);
      path.pop();
      visited.delete(dep);
    }
  };
  for (const root of roots) {
    if (root === target) paths.push([root]);
    else walk(root, [root], new Set([root]));
    if (paths.length >= maxPaths) break;
  }
  if (paths.length === 0 && nodes.has(target) && options.includeOrphan !== false) {
    paths.push([target]);
  }
  return paths;
}

export function shortestPath(resolved, from, to, options = {}) {
  const nodes = buildGraph(resolved, options);
  if (!nodes.has(from) || !nodes.has(to)) return null;
  if (from === to) return [from];
  const queue = [[from]];
  const seen = new Set([from]);
  while (queue.length) {
    const path = queue.shift();
    const last = path[path.length - 1];
    for (const dep of [...nodes.get(last).dependencies].sort()) {
      if (dep === to) return [...path, dep];
      if (!seen.has(dep) && nodes.has(dep)) {
        seen.add(dep);
        queue.push([...path, dep]);
      }
    }
  }
  return null;
}

export function graphStats(resolved, options = {}) {
  const nodes = buildGraph(resolved, options);
  let edges = 0;
  let maxFanOut = 0;
  let maxFanIn = 0;
  for (const node of nodes.values()) {
    edges += node.dependencies.size;
    maxFanOut = Math.max(maxFanOut, node.dependencies.size);
    maxFanIn = Math.max(maxFanIn, node.dependents.size);
  }
  const cycles = findCycles(resolved, options);
  let depth = 0;
  try { depth = topoLevels(resolved, options).length; } catch { depth = -1; }
  return {
    nodes: nodes.size,
    edges,
    maxFanOut,
    maxFanIn,
    cycles: cycles.length,
    depth,
    leaves: [...nodes.values()].filter((node) => node.dependencies.size === 0).length,
    roots: [...nodes.values()].filter((node) => node.dependents.size === 0).length,
  };
}

export function pruneResolved(resolved, roots) {
  const packages = normalizeResolved(resolved);
  const keep = reachableFrom(packages, roots);
  const out = {};
  for (const name of [...keep].sort()) out[name] = packages[name];
  return out;
}

export function whyInstalled(resolved, target, options = {}) {
  const paths = dependencyPaths(resolved, target, options);
  const packages = normalizeResolved(resolved);
  return {
    name: target,
    version: packages[target]?.version ?? null,
    paths,
    explanation: paths.map((path) => path.join(" > ")).join("\n"),
  };
}
