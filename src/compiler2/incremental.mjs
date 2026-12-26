import { parse } from "./parser.mjs";
import { checkTypes } from "./checker.mjs";
import { optimize } from "./optimizer.mjs";
import { compileProgram } from "./compiler.mjs";
import { bytecodeStats, serializeSourceMap, validateChunk } from "./bytecode.mjs";
import { collectImports } from "./ast.mjs";
import { PawRuntimeError } from "./errors.mjs";
export function hashSource(source) {
  let hash1 = 0x811c9dc5;
  let hash2 = 0x01000193;
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    hash1 ^= code;
    hash1 = Math.imul(hash1, 0x01000193) >>> 0;
    hash2 = (Math.imul(hash2 ^ code, 0x85ebca6b) + index) >>> 0;
    hash2 ^= hash2 >>> 13;
  }
  const part1 = hash1.toString(16).padStart(8, "0");
  const part2 = hash2.toString(16).padStart(8, "0");
  return `${part1}${part2}:${source.length}`;
}
export class IncrementalCompiler {
  constructor(options = {}) {
    this.options = options;
    this.sources = new Map();
    this.cache = new Map();
    this.buildCount = 0;
    this.totalCompiled = 0;
    this.totalReused = 0;
    this.lastStats = null;
  }
  addModule(name, source) {
    this.sources.set(name, source);
    return this;
  }
  setModule(name, source) {
    return this.addModule(name, source);
  }
  removeModule(name) {
    this.sources.delete(name);
    this.cache.delete(name);
    return this;
  }
  hasModule(name) {
    return this.sources.has(name);
  }
  moduleNames() {
    return [...this.sources.keys()];
  }
  dependencyGraph() {
    const graph = new Map();
    for (const [name, source] of this.sources) {
      const cached = this.cache.get(name);
      if (cached && cached.hash === hashSource(source)) {
        graph.set(name, [...cached.dependencies]);
        continue;
      }
      const program = parse(source, name);
      const dependencies = collectImports(program).map((entry) => entry.source);
      graph.set(name, dependencies);
    }
    return graph;
  }
  reverseGraph(graph) {
    const reverse = new Map();
    for (const name of graph.keys()) {
      reverse.set(name, []);
    }
    for (const [name, dependencies] of graph) {
      for (const dependency of dependencies) {
        if (!reverse.has(dependency)) {
          reverse.set(dependency, []);
        }
        reverse.get(dependency).push(name);
      }
    }
    return reverse;
  }
  topologicalOrder(graph, entry = null) {
    const order = [];
    const state = new Map();
    const visit = (name, stack) => {
      const current = state.get(name) ?? "unvisited";
      if (current === "done") {
        return;
      }
      if (current === "visiting") {
        const cycle = [...stack, name].join(" -> ");
        throw new PawRuntimeError(`circular import detected: ${cycle}`);
      }
      if (!this.sources.has(name)) {
        throw new PawRuntimeError(`module '${name}' was not provided`);
      }
      state.set(name, "visiting");
      for (const dependency of graph.get(name) ?? []) {
        visit(dependency, [...stack, name]);
      }
      state.set(name, "done");
      order.push(name);
    };
    if (entry !== null) {
      visit(entry, []);
    } else {
      for (const name of graph.keys()) {
        visit(name, []);
      }
    }
    return order;
  }
  affectedModules(graph, changed) {
    const reverse = this.reverseGraph(graph);
    const affected = new Set(changed);
    const queue = [...changed];
    while (queue.length > 0) {
      const current = queue.shift();
      for (const dependent of reverse.get(current) ?? []) {
        if (!affected.has(dependent)) {
          affected.add(dependent);
          queue.push(dependent);
        }
      }
    }
    return affected;
  }
  compileOne(name, source) {
    const started = Date.now();
    const program = parse(source, name);
    const typeResult = checkTypes(program, { sourceName: name });
    const optimized = optimize(program, this.options.optimizer ?? {});
    const compiled = compileProgram(optimized.program, { sourceName: name });
    const problems = validateChunk(compiled.chunk);
    if (problems.length > 0) {
      throw new PawRuntimeError(
        `bytecode validation failed for ${name}: ${problems.join("; ")}`,
      );
    }
    return {
      name,
      source,
      hash: hashSource(source),
      program: optimized.program,
      originalProgram: program,
      chunk: compiled.chunk,
      exports: compiled.exports,
      imports: compiled.imports,
      dependencies: compiled.imports.map((entry) => entry.source),
      typeErrors: typeResult.errors,
      optimizerStats: optimized.stats,
      bytecodeStats: bytecodeStats(compiled.chunk),
      sourceMap: serializeSourceMap(compiled.chunk),
      compileMs: Date.now() - started,
    };
  }
  build(entry = null) {
    this.buildCount += 1;
    const graph = this.dependencyGraph();
    const order = this.topologicalOrder(graph, entry);
    const changed = [];
    for (const name of order) {
      const source = this.sources.get(name);
      const cached = this.cache.get(name);
      if (!cached || cached.hash !== hashSource(source)) {
        changed.push(name);
      }
    }
    const affected = this.affectedModules(graph, changed);
    const compiledNames = [];
    const reusedNames = [];
    const modules = new Map();
    for (const name of order) {
      const source = this.sources.get(name);
      const cached = this.cache.get(name);
      if (cached && !affected.has(name) && cached.hash === hashSource(source)) {
        reusedNames.push(name);
        modules.set(name, cached);
        continue;
      }
      const result = this.compileOne(name, source);
      this.cache.set(name, result);
      compiledNames.push(name);
      modules.set(name, result);
    }
    this.totalCompiled += compiledNames.length;
    this.totalReused += reusedNames.length;
    const stats = {
      build: this.buildCount,
      entry,
      order: [...order],
      changed: [...changed],
      compiled: compiledNames,
      recompiled: compiledNames,
      reused: reusedNames,
      compiledCount: compiledNames.length,
      reusedCount: reusedNames.length,
      totalCompiled: this.totalCompiled,
      totalReused: this.totalReused,
      graph: Object.fromEntries(
        [...graph.entries()].map(([name, deps]) => [name, [...deps]]),
      ),
    };
    this.lastStats = stats;
    return { modules, order, stats };
  }
  stats() {
    return {
      builds: this.buildCount,
      modules: this.sources.size,
      cached: this.cache.size,
      totalCompiled: this.totalCompiled,
      totalReused: this.totalReused,
      last: this.lastStats,
    };
  }
  clearCache() {
    this.cache.clear();
  }
}
