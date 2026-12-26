export class CoverageTracker {
  constructor() {
    this.counters = new Map();
    this.errors = new Map();
    this.totalDurationMs = new Map();
  }
  register(moduleName, exportNames) {
    for (const name of exportNames) {
      const key = `${moduleName}:${name}`;
      if (!this.counters.has(key)) this.counters.set(key, 0);
    }
    return this;
  }
  hit(moduleName, exportName, durationMs = 0, failed = false) {
    const key = `${moduleName}:${exportName}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
    this.totalDurationMs.set(key, (this.totalDurationMs.get(key) ?? 0) + durationMs);
    if (failed) this.errors.set(key, (this.errors.get(key) ?? 0) + 1);
  }
  wrapFunction(moduleName, exportName, fn) {
    const tracker = this;
    const key = `${moduleName}:${exportName}`;
    if (!this.counters.has(key)) this.counters.set(key, 0);
    function wrapped(...args) {
      const start = performance.now();
      try {
        const result = fn.apply(this, args);
        if (result && typeof result.then === "function") {
          return result.then(
            (value) => {
              tracker.hit(moduleName, exportName, performance.now() - start, false);
              return value;
            },
            (error) => {
              tracker.hit(moduleName, exportName, performance.now() - start, true);
              throw error;
            },
          );
        }
        tracker.hit(moduleName, exportName, performance.now() - start, false);
        return result;
      } catch (error) {
        tracker.hit(moduleName, exportName, performance.now() - start, true);
        throw error;
      }
    }
    Object.defineProperty(wrapped, "name", { value: fn.name || exportName });
    wrapped.original = fn;
    return wrapped;
  }
  wrapModule(moduleName, moduleObject, options = {}) {
    const wrapped = {};
    const include = options.include ? new Set(options.include) : null;
    const exclude = new Set(options.exclude ?? []);
    for (const [name, value] of Object.entries(moduleObject)) {
      if (exclude.has(name) || (include && !include.has(name))) {
        wrapped[name] = value;
        continue;
      }
      if (typeof value === "function") {
        const isClass = /^class\s/.test(Function.prototype.toString.call(value));
        wrapped[name] = isClass ? this.wrapClass(moduleName, name, value) : this.wrapFunction(moduleName, name, value);
      } else {
        this.register(moduleName, [name]);
        wrapped[name] = value;
      }
    }
    return wrapped;
  }
  wrapClass(moduleName, exportName, Klass) {
    const tracker = this;
    const key = `${moduleName}:${exportName}`;
    if (!this.counters.has(key)) this.counters.set(key, 0);
    const proto = Klass.prototype;
    for (const methodName of Object.getOwnPropertyNames(proto)) {
      if (methodName === "constructor") continue;
      const descriptor = Object.getOwnPropertyDescriptor(proto, methodName);
      if (descriptor && typeof descriptor.value === "function" && !descriptor.value.__coverageWrapped) {
        const wrappedMethod = tracker.wrapFunction(moduleName, `${exportName}.${methodName}`, descriptor.value);
        wrappedMethod.__coverageWrapped = true;
        Object.defineProperty(proto, methodName, { ...descriptor, value: wrappedMethod });
      }
    }
    return new Proxy(Klass, {
      construct(target, args, newTarget) {
        const start = performance.now();
        try {
          const instance = Reflect.construct(target, args, newTarget);
          tracker.hit(moduleName, exportName, performance.now() - start, false);
          return instance;
        } catch (error) {
          tracker.hit(moduleName, exportName, performance.now() - start, true);
          throw error;
        }
      },
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (typeof value === "function" && property !== "prototype" && property !== "length" && property !== "name") {
          return tracker.wrapFunction(moduleName, `${exportName}.${String(property)}`, value.bind(target));
        }
        return value;
      },
    });
  }
  proxyModule(moduleName, moduleObject) {
    const tracker = this;
    this.register(moduleName, Object.keys(moduleObject));
    return new Proxy(moduleObject, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (typeof property !== "string") return value;
        if (typeof value === "function") return tracker.wrapFunction(moduleName, property, value);
        tracker.hit(moduleName, property, 0, false);
        return value;
      },
    });
  }
  report() {
    const entries = [...this.counters.entries()].map(([key, calls]) => {
      const separator = key.indexOf(":");
      return {
        module: key.slice(0, separator),
        exportName: key.slice(separator + 1),
        calls,
        errors: this.errors.get(key) ?? 0,
        totalDurationMs: this.totalDurationMs.get(key) ?? 0,
        avgDurationMs: calls > 0 ? (this.totalDurationMs.get(key) ?? 0) / calls : 0,
        covered: calls > 0,
      };
    });
    entries.sort((a, b) => a.module.localeCompare(b.module) || a.exportName.localeCompare(b.exportName));
    const covered = entries.filter((entry) => entry.covered).length;
    const byModule = new Map();
    for (const entry of entries) {
      if (!byModule.has(entry.module)) byModule.set(entry.module, { module: entry.module, total: 0, covered: 0, calls: 0 });
      const bucket = byModule.get(entry.module);
      bucket.total += 1;
      bucket.calls += entry.calls;
      if (entry.covered) bucket.covered += 1;
    }
    const modules = [...byModule.values()].map((bucket) => ({
      ...bucket,
      ratio: bucket.total === 0 ? 1 : bucket.covered / bucket.total,
      uncovered: entries.filter((entry) => entry.module === bucket.module && !entry.covered).map((entry) => entry.exportName),
    }));
    return {
      totalExports: entries.length,
      coveredExports: covered,
      ratio: entries.length === 0 ? 1 : covered / entries.length,
      modules,
      entries,
      uncovered: entries.filter((entry) => !entry.covered).map((entry) => `${entry.module}:${entry.exportName}`),
    };
  }
  formatReport() {
    const report = this.report();
    const lines = [`API coverage: ${report.coveredExports}/${report.totalExports} (${(report.ratio * 100).toFixed(1)}%)`];
    for (const moduleReport of report.modules) {
      lines.push(`  ${moduleReport.module}: ${moduleReport.covered}/${moduleReport.total} (${(moduleReport.ratio * 100).toFixed(1)}%), ${moduleReport.calls} calls`);
      if (moduleReport.uncovered.length > 0) lines.push(`    uncovered: ${moduleReport.uncovered.join(", ")}`);
    }
    return lines.join("\n");
  }
  assertCoverage(minRatio, moduleName = null) {
    const report = this.report();
    const ratio = moduleName ? (report.modules.find((m) => m.module === moduleName)?.ratio ?? 0) : report.ratio;
    if (ratio < minRatio) {
      throw new Error(`coverage ${(ratio * 100).toFixed(1)}% below required ${(minRatio * 100).toFixed(1)}%${moduleName ? ` for ${moduleName}` : ""}; uncovered: ${report.uncovered.join(", ")}`);
    }
    return true;
  }
  reset() {
    for (const key of this.counters.keys()) this.counters.set(key, 0);
    this.errors.clear();
    this.totalDurationMs.clear();
  }
  merge(other) {
    for (const [key, calls] of other.counters) this.counters.set(key, (this.counters.get(key) ?? 0) + calls);
    for (const [key, errors] of other.errors) this.errors.set(key, (this.errors.get(key) ?? 0) + errors);
    for (const [key, duration] of other.totalDurationMs) this.totalDurationMs.set(key, (this.totalDurationMs.get(key) ?? 0) + duration);
    return this;
  }
  toJSON() {
    return this.report();
  }
}
export async function loadModuleWithCoverage(moduleName, specifier, tracker = new CoverageTracker()) {
  try {
    const loaded = await import(specifier);
    const wrapped = tracker.wrapModule(moduleName, loaded);
    return { ok: true, moduleName, specifier, exports: Object.keys(loaded).sort(), api: wrapped, tracker, error: null };
  } catch (error) {
    return { ok: false, moduleName, specifier, exports: [], api: null, tracker, error: String(error.message ?? error) };
  }
}
export async function discoverAndLoadModules(candidates, tracker = new CoverageTracker()) {
  const results = [];
  for (const candidate of candidates) {
    const name = typeof candidate === "string" ? candidate : candidate.name;
    const specifier = typeof candidate === "string" ? candidate : candidate.specifier;
    results.push(await loadModuleWithCoverage(name, specifier, tracker));
  }
  return {
    results,
    loaded: results.filter((result) => result.ok).map((result) => result.moduleName),
    missing: results.filter((result) => !result.ok).map((result) => ({ moduleName: result.moduleName, error: result.error })),
    tracker,
  };
}
export function branchCounter(name) {
  const branches = new Map();
  return {
    name,
    hit(branch) {
      branches.set(branch, (branches.get(branch) ?? 0) + 1);
    },
    expect(branch) {
      if (!branches.has(branch)) branches.set(branch, 0);
    },
    report() {
      const entries = [...branches.entries()].map(([branch, hits]) => ({ branch, hits, covered: hits > 0 }));
      const covered = entries.filter((entry) => entry.covered).length;
      return { name, total: entries.length, covered, ratio: entries.length === 0 ? 1 : covered / entries.length, entries };
    },
  };
}
