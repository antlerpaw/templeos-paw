import { readdir, readFile, stat } from "node:fs/promises";
import { join, dirname, resolve, relative, extname, basename } from "node:path";
import { pathToFileURL } from "node:url";
const SOURCE_EXTENSIONS = new Set([".mjs", ".js", ".cjs"]);
export function parseImports(source) {
  const imports = [];
  const text = String(source);
  const staticPattern = /import\s+(?:type\s+)?(?:([\s\S]*?)\s+from\s+)?["']([^"']+)["']/g;
  let match;
  while ((match = staticPattern.exec(text)) !== null) {
    const clause = (match[1] ?? "").trim();
    const specifier = match[2];
    const names = parseImportClause(clause);
    imports.push({ specifier, kind: "static", ...names, raw: match[0].slice(0, 200), position: match.index });
  }
  const dynamicPattern = /import\s*\(\s*["']([^"']+)["']\s*\)/g;
  while ((match = dynamicPattern.exec(text)) !== null) {
    imports.push({ specifier: match[1], kind: "dynamic", defaultName: null, namespaceName: null, named: [], raw: match[0], position: match.index });
  }
  const reexportPattern = /export\s+(?:\*|\{[^}]*\})\s+from\s+["']([^"']+)["']/g;
  while ((match = reexportPattern.exec(text)) !== null) {
    imports.push({ specifier: match[1], kind: "reexport", defaultName: null, namespaceName: null, named: parseExportClause(match[0]), raw: match[0].slice(0, 200), position: match.index });
  }
  const requirePattern = /require\s*\(\s*["']([^"']+)["']\s*\)/g;
  while ((match = requirePattern.exec(text)) !== null) {
    imports.push({ specifier: match[1], kind: "require", defaultName: null, namespaceName: null, named: [], raw: match[0], position: match.index });
  }
  imports.sort((a, b) => a.position - b.position);
  return imports;
}
export function parseImportClause(clause) {
  const result = { defaultName: null, namespaceName: null, named: [] };
  if (!clause) return result;
  const namespaceMatch = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
  if (namespaceMatch) result.namespaceName = namespaceMatch[1];
  const namedMatch = clause.match(/\{([\s\S]*)\}/);
  if (namedMatch) {
    for (const part of namedMatch[1].split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const aliasParts = trimmed.split(/\s+as\s+/);
      result.named.push({ imported: aliasParts[0].trim(), local: (aliasParts[1] ?? aliasParts[0]).trim() });
    }
  }
  const beforeBrace = clause.split("{")[0].replace(/,\s*$/, "").trim();
  if (beforeBrace && !beforeBrace.startsWith("*")) {
    const candidate = beforeBrace.split(",")[0].trim();
    if (/^[A-Za-z_$][\w$]*$/.test(candidate)) result.defaultName = candidate;
  }
  return result;
}
export function parseExports(source) {
  const text = String(source);
  const exportsList = [];
  const declarationPattern = /export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g;
  let match;
  while ((match = declarationPattern.exec(text)) !== null) {
    exportsList.push({ name: match[1], kind: "declaration" });
  }
  const listPattern = /export\s*\{([^}]*)\}(?!\s*from)/g;
  while ((match = listPattern.exec(text)) !== null) {
    for (const part of match[1].split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const aliasParts = trimmed.split(/\s+as\s+/);
      exportsList.push({ name: (aliasParts[1] ?? aliasParts[0]).trim(), local: aliasParts[0].trim(), kind: "list" });
    }
  }
  if (/export\s+default\b/.test(text)) exportsList.push({ name: "default", kind: "default" });
  const starPattern = /export\s+\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s+["']([^"']+)["']/g;
  while ((match = starPattern.exec(text)) !== null) {
    exportsList.push({ name: match[1] ?? "*", kind: "star-reexport", from: match[2] });
  }
  const seen = new Map();
  for (const entry of exportsList) if (!seen.has(entry.name)) seen.set(entry.name, entry);
  return [...seen.values()];
}
function parseExportClause(raw) {
  const inner = raw.match(/\{([^}]*)\}/);
  if (!inner) return [];
  return inner[1]
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const aliasParts = part.split(/\s+as\s+/);
      return { imported: aliasParts[0].trim(), local: (aliasParts[1] ?? aliasParts[0]).trim() };
    });
}
export async function scanSourceTree(srcRoot) {
  const files = [];
  async function walk(directory) {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && !entry.name.startsWith(".")) await walk(full);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
        files.push(full);
      }
    }
  }
  await walk(srcRoot);
  const modules = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    const rel = relative(srcRoot, file);
    const parts = rel.split(/[\\/]/);
    modules.push({
      path: rel,
      absolutePath: file,
      module: parts.length > 1 ? parts[0] : "(root)",
      fileName: basename(file),
      isIndex: basename(file) === "index.mjs" || basename(file) === "index.js",
      imports: parseImports(source),
      exports: parseExports(source),
      bytes: Buffer.byteLength(source, "utf8"),
      lines: source.split("\n").length,
    });
  }
  return modules;
}
export function resolveSpecifier(fromAbsolutePath, specifier) {
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) return null;
  const base = resolve(dirname(fromAbsolutePath), specifier);
  const candidates = [base, `${base}.mjs`, `${base}.js`, join(base, "index.mjs"), join(base, "index.js")];
  return candidates;
}
export function buildImportGraph(modules, srcRoot) {
  const byAbsolute = new Map(modules.map((moduleInfo) => [resolve(moduleInfo.absolutePath), moduleInfo]));
  const edges = [];
  const unresolved = [];
  const external = new Set();
  for (const moduleInfo of modules) {
    for (const importEntry of moduleInfo.imports) {
      const candidates = resolveSpecifier(moduleInfo.absolutePath, importEntry.specifier);
      if (candidates === null) {
        external.add(importEntry.specifier);
        continue;
      }
      const target = candidates.map((candidate) => byAbsolute.get(resolve(candidate))).find(Boolean);
      if (!target) {
        unresolved.push({ from: moduleInfo.path, specifier: importEntry.specifier, kind: importEntry.kind });
        continue;
      }
      edges.push({
        from: moduleInfo.path,
        to: target.path,
        specifier: importEntry.specifier,
        kind: importEntry.kind,
        named: importEntry.named.map((entry) => entry.imported),
        namespace: Boolean(importEntry.namespaceName),
        defaultImport: Boolean(importEntry.defaultName),
      });
    }
  }
  const adjacency = new Map(modules.map((moduleInfo) => [moduleInfo.path, []]));
  for (const edge of edges) adjacency.get(edge.from)?.push(edge.to);
  return { edges, unresolved, external: [...external].sort(), adjacency, srcRoot };
}
export function findCycles(adjacency) {
  const cycles = [];
  const state = new Map();
  const stack = [];
  const seenCycleKeys = new Set();
  function visit(node) {
    state.set(node, "visiting");
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) {
      if (state.get(next) === "visiting") {
        const start = stack.indexOf(next);
        const cycle = [...stack.slice(start), next];
        const key = [...new Set(cycle)].sort().join("->");
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key);
          cycles.push(cycle);
        }
      } else if (!state.has(next)) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, "done");
  }
  for (const node of adjacency.keys()) if (!state.has(node)) visit(node);
  return cycles;
}
export function findDeadExports(modules, graph, options = {}) {
  const importedNames = new Map();
  const namespaceImportedFiles = new Set();
  for (const edge of graph.edges) {
    if (!importedNames.has(edge.to)) importedNames.set(edge.to, new Set());
    for (const name of edge.named) importedNames.get(edge.to).add(name);
    if (edge.defaultImport) importedNames.get(edge.to).add("default");
    if (edge.namespace) namespaceImportedFiles.add(edge.to);
    if (edge.kind === "reexport" && edge.named.length === 0) namespaceImportedFiles.add(edge.to);
  }
  const entryPoints = new Set(options.entryPoints ?? []);
  const dead = [];
  for (const moduleInfo of modules) {
    if (moduleInfo.isIndex && options.treatIndexAsPublic !== false) continue;
    if (entryPoints.has(moduleInfo.path)) continue;
    if (namespaceImportedFiles.has(moduleInfo.path)) continue;
    const used = importedNames.get(moduleInfo.path) ?? new Set();
    for (const exportEntry of moduleInfo.exports) {
      if (exportEntry.name === "*") continue;
      if (!used.has(exportEntry.name)) dead.push({ path: moduleInfo.path, module: moduleInfo.module, exportName: exportEntry.name });
    }
  }
  return dead;
}
export function moduleSummaries(modules, graph) {
  const byModule = new Map();
  for (const moduleInfo of modules) {
    if (!byModule.has(moduleInfo.module)) {
      byModule.set(moduleInfo.module, { module: moduleInfo.module, files: [], exports: 0, hasIndex: false, indexExports: [], bytes: 0 });
    }
    const bucket = byModule.get(moduleInfo.module);
    bucket.files.push(moduleInfo.path);
    bucket.exports += moduleInfo.exports.length;
    bucket.bytes += moduleInfo.bytes;
    if (moduleInfo.isIndex) {
      bucket.hasIndex = true;
      bucket.indexExports = moduleInfo.exports.map((entry) => entry.name);
    }
  }
  for (const bucket of byModule.values()) {
    bucket.incomingEdges = graph.edges.filter((edge) => edge.to.startsWith(`${bucket.module}/`)).length;
    bucket.outgoingEdges = graph.edges.filter((edge) => edge.from.startsWith(`${bucket.module}/`)).length;
    bucket.crossModuleImports = graph.edges.filter(
      (edge) => edge.from.startsWith(`${bucket.module}/`) && !edge.to.startsWith(`${bucket.module}/`),
    ).length;
  }
  return [...byModule.values()].sort((a, b) => a.module.localeCompare(b.module));
}
export async function auditRegistry(srcRoot, options = {}) {
  const modules = await scanSourceTree(srcRoot);
  const graph = buildImportGraph(modules, srcRoot);
  const cycles = findCycles(graph.adjacency);
  const deadExports = findDeadExports(modules, graph, options);
  const summaries = moduleSummaries(modules, graph);
  const missingIndex = summaries.filter((summary) => summary.module !== "(root)" && !summary.hasIndex).map((summary) => summary.module);
  const emptyIndex = summaries.filter((summary) => summary.hasIndex && summary.indexExports.length === 0).map((summary) => summary.module);
  return {
    srcRoot,
    modules: modules.map(({ absolutePath, ...rest }) => rest),
    fileCount: modules.length,
    summaries,
    edges: graph.edges,
    unresolved: graph.unresolved,
    external: graph.external,
    cycles,
    deadExports,
    missingIndex,
    emptyIndex,
    ok: cycles.length === 0 && graph.unresolved.length === 0,
  };
}
export function formatRegistryReport(audit) {
  const lines = [`registry audit: ${audit.fileCount} files, ${audit.summaries.length} modules, ${audit.edges.length} internal edges`];
  for (const summary of audit.summaries) {
    lines.push(
      `  ${summary.module}: ${summary.files.length} files, ${summary.exports} exports, index=${summary.hasIndex ? summary.indexExports.length : "MISSING"}, cross-imports=${summary.crossModuleImports}`,
    );
  }
  lines.push(`external specifiers: ${audit.external.join(", ") || "none"}`);
  lines.push(`unresolved imports: ${audit.unresolved.length}`);
  for (const entry of audit.unresolved.slice(0, 20)) lines.push(`  ? ${entry.from} -> ${entry.specifier}`);
  lines.push(`import cycles: ${audit.cycles.length}`);
  for (const cycle of audit.cycles.slice(0, 20)) lines.push(`  cycle: ${cycle.join(" -> ")}`);
  lines.push(`dead exports (non-index, never imported by name): ${audit.deadExports.length}`);
  for (const dead of audit.deadExports.slice(0, 30)) lines.push(`  dead: ${dead.path} :: ${dead.exportName}`);
  if (audit.missingIndex.length > 0) lines.push(`modules without index.mjs: ${audit.missingIndex.join(", ")}`);
  if (audit.emptyIndex.length > 0) lines.push(`modules with empty index exports: ${audit.emptyIndex.join(", ")}`);
  return lines.join("\n");
}
export async function probeModuleIndex(srcRoot, moduleName) {
  const candidates = [join(srcRoot, moduleName, "index.mjs"), join(srcRoot, moduleName, "index.js")];
  for (const candidate of candidates) {
    const info = await stat(candidate).catch(() => null);
    if (!info?.isFile()) continue;
    try {
      const loaded = await import(pathToFileURL(candidate).href);
      const exportsList = Object.keys(loaded).sort();
      const kinds = {};
      for (const name of exportsList) kinds[name] = typeof loaded[name];
      return { module: moduleName, exists: true, loaded: true, path: candidate, exports: exportsList, kinds, error: null };
    } catch (error) {
      return { module: moduleName, exists: true, loaded: false, path: candidate, exports: [], kinds: {}, error: String(error.message ?? error) };
    }
  }
  return { module: moduleName, exists: false, loaded: false, path: null, exports: [], kinds: {}, error: "index not found (module may not exist yet)" };
}
export async function probeRun3Modules(srcRoot, moduleNames) {
  const probes = [];
  for (const moduleName of moduleNames) probes.push(await probeModuleIndex(srcRoot, moduleName));
  return {
    probes,
    present: probes.filter((probe) => probe.exists).map((probe) => probe.module),
    loadable: probes.filter((probe) => probe.loaded).map((probe) => probe.module),
    missing: probes.filter((probe) => !probe.exists).map((probe) => probe.module),
    broken: probes.filter((probe) => probe.exists && !probe.loaded),
  };
}
export const RUN3_MODULES = ["browser", "perf", "network", "filesystem", "compiler2", "npc", "x86", "e2e"];
