import { opcodeName } from "./opcodes.mjs";
export class Profiler {
  constructor(options = {}) {
    this.enabled = options.enabled ?? true;
    this.reset();
  }
  reset() {
    this.totalInstructions = 0;
    this.opcodeCounts = new Map();
    this.functionStats = new Map();
    this.callEdges = new Map();
    this.maxStackDepth = 0;
    this.maxCallDepth = 0;
    this.nativeCalls = 0;
    this.closureCalls = 0;
    this.allocations = 0;
    this.startedAt = null;
    this.elapsedMs = 0;
  }
  setEnabled(enabled) {
    this.enabled = !!enabled;
    return this.enabled;
  }
  begin() {
    if (this.startedAt === null) this.startedAt = Date.now();
  }
  end() {
    if (this.startedAt !== null) {
      this.elapsedMs += Date.now() - this.startedAt;
      this.startedAt = null;
    }
  }
  functionEntry(name) {
    let entry = this.functionStats.get(name);
    if (!entry) {
      entry = {
        name,
        calls: 0,
        instructions: 0,
        selfInstructions: 0,
        returns: 0,
        maxDepth: 0,
        native: false,
      };
      this.functionStats.set(name, entry);
    }
    return entry;
  }
  recordInstruction(op, functionName, stackDepth, callDepth) {
    if (!this.enabled) return;
    this.totalInstructions++;
    const name = opcodeName(op);
    this.opcodeCounts.set(name, (this.opcodeCounts.get(name) ?? 0) + 1);
    const entry = this.functionEntry(functionName);
    entry.instructions++;
    entry.selfInstructions++;
    if (stackDepth > this.maxStackDepth) this.maxStackDepth = stackDepth;
    if (callDepth > this.maxCallDepth) this.maxCallDepth = callDepth;
    if (callDepth > entry.maxDepth) entry.maxDepth = callDepth;
  }
  recordCall(callerName, calleeName, depth, nativeCall = false) {
    if (!this.enabled) return;
    const entry = this.functionEntry(calleeName);
    entry.calls++;
    entry.native = entry.native || nativeCall;
    if (depth > entry.maxDepth) entry.maxDepth = depth;
    if (depth > this.maxCallDepth) this.maxCallDepth = depth;
    if (nativeCall) this.nativeCalls++;
    else this.closureCalls++;
    if (callerName) {
      const edge = `${callerName} -> ${calleeName}`;
      this.callEdges.set(edge, (this.callEdges.get(edge) ?? 0) + 1);
    }
  }
  recordReturn(functionName) {
    if (!this.enabled) return;
    this.functionEntry(functionName).returns++;
  }
  recordAllocation(count = 1) {
    if (!this.enabled) return;
    this.allocations += count;
  }
  instructionCount(opName) {
    return this.opcodeCounts.get(opName) ?? 0;
  }
  functionCount(name) {
    return this.functionStats.get(name)?.calls ?? 0;
  }
  hotOpcodes(limit = 10) {
    return [...this.opcodeCounts.entries()]
      .map(([name, count]) => ({
        name,
        count,
        percent: this.totalInstructions ? (count / this.totalInstructions) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, limit);
  }
  hotFunctions(limit = 10) {
    return [...this.functionStats.values()]
      .map((entry) => ({
        ...entry,
        percent: this.totalInstructions ? (entry.instructions / this.totalInstructions) * 100 : 0,
      }))
      .sort((a, b) => b.instructions - a.instructions || a.name.localeCompare(b.name))
      .slice(0, limit);
  }
  hotEdges(limit = 10) {
    return [...this.callEdges.entries()]
      .map(([edge, count]) => {
        const [caller, callee] = edge.split(" -> ");
        return { caller, callee, count };
      })
      .sort((a, b) => b.count - a.count || a.caller.localeCompare(b.caller))
      .slice(0, limit);
  }
  report() {
    const elapsed = this.elapsedMs + (this.startedAt === null ? 0 : Date.now() - this.startedAt);
    return {
      enabled: this.enabled,
      totalInstructions: this.totalInstructions,
      opcodeCounts: Object.fromEntries(
        [...this.opcodeCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      ),
      functions: Object.fromEntries(
        [...this.functionStats.entries()].map(([name, entry]) => [name, { ...entry }]),
      ),
      hotOpcodes: this.hotOpcodes(10),
      hotFunctions: this.hotFunctions(10),
      hotEdges: this.hotEdges(10),
      maxStackDepth: this.maxStackDepth,
      maxCallDepth: this.maxCallDepth,
      nativeCalls: this.nativeCalls,
      closureCalls: this.closureCalls,
      allocations: this.allocations,
      elapsedMs: elapsed,
      instructionsPerSecond: elapsed > 0 ? Math.round((this.totalInstructions / elapsed) * 1000) : null,
    };
  }
  formatReport() {
    const report = this.report();
    const rows = [];
    rows.push(`instructions: ${report.totalInstructions}`);
    rows.push(`closure calls: ${report.closureCalls}, native calls: ${report.nativeCalls}`);
    rows.push(`max call depth: ${report.maxCallDepth}, max stack depth: ${report.maxStackDepth}`);
    rows.push("hot opcodes:");
    for (const item of report.hotOpcodes) {
      rows.push(`  ${item.name.padEnd(20, " ")} ${item.count} (${item.percent.toFixed(1)}%)`);
    }
    rows.push("hot functions:");
    for (const item of report.hotFunctions) {
      rows.push(`  ${item.name.padEnd(24, " ")} calls=${item.calls} instructions=${item.instructions} (${item.percent.toFixed(1)}%)`);
    }
    if (report.hotEdges.length > 0) {
      rows.push("call edges:");
      for (const edge of report.hotEdges) rows.push(`  ${edge.caller} -> ${edge.callee}: ${edge.count}`);
    }
    return rows.join("\n");
  }
}
export class Coverage {
  constructor(options = {}) {
    this.enabled = options.enabled ?? true;
    this.functions = new Map();
    this.lineHits = new Map();
  }
  setEnabled(enabled) {
    this.enabled = !!enabled;
    return this.enabled;
  }
  reset() {
    for (const entry of this.functions.values()) entry.hits.clear();
    this.lineHits.clear();
  }
  clear() {
    this.functions.clear();
    this.lineHits.clear();
  }
  registerProto(proto) {
    for (const item of proto.allProtos()) {
      const key = Coverage.keyFor(item);
      if (!this.functions.has(key)) {
        this.functions.set(key, {
          name: item.name,
          declaredLine: item.declaredLine,
          executable: new Set(item.executableLines()),
          hits: new Map(),
        });
      } else {
        const entry = this.functions.get(key);
        for (const line of item.executableLines()) entry.executable.add(line);
      }
    }
  }
  static keyFor(proto) {
    return `${proto.name}@${proto.declaredLine}`;
  }
  recordLine(proto, line) {
    if (!this.enabled) return;
    const key = Coverage.keyFor(proto);
    let entry = this.functions.get(key);
    if (!entry) {
      this.registerProto(proto);
      entry = this.functions.get(key);
    }
    entry.executable.add(line);
    entry.hits.set(line, (entry.hits.get(line) ?? 0) + 1);
    this.lineHits.set(line, (this.lineHits.get(line) ?? 0) + 1);
  }
  hitsForLine(line) {
    return this.lineHits.get(line) ?? 0;
  }
  coveredLines() {
    return [...this.lineHits.keys()].sort((a, b) => a - b);
  }
  executableLines() {
    const lines = new Set();
    for (const entry of this.functions.values()) {
      for (const line of entry.executable) lines.add(line);
    }
    return [...lines].sort((a, b) => a - b);
  }
  uncoveredLines() {
    return this.executableLines().filter((line) => !this.lineHits.has(line));
  }
  functionReport(entry) {
    const executable = [...entry.executable].sort((a, b) => a - b);
    const covered = executable.filter((line) => entry.hits.has(line));
    const uncovered = executable.filter((line) => !entry.hits.has(line));
    return {
      name: entry.name,
      declaredLine: entry.declaredLine,
      executable,
      covered,
      uncovered,
      hits: Object.fromEntries([...entry.hits.entries()].sort((a, b) => a[0] - b[0])),
      percent: executable.length ? (covered.length / executable.length) * 100 : 100,
    };
  }
  report() {
    const executable = this.executableLines();
    const covered = executable.filter((line) => this.lineHits.has(line));
    const uncovered = executable.filter((line) => !this.lineHits.has(line));
    const functions = [...this.functions.values()]
      .map((entry) => this.functionReport(entry))
      .sort((a, b) => a.declaredLine - b.declaredLine || a.name.localeCompare(b.name));
    return {
      enabled: this.enabled,
      executable,
      covered,
      uncovered,
      hits: Object.fromEntries([...this.lineHits.entries()].sort((a, b) => a[0] - b[0])),
      totalLines: executable.length,
      coveredCount: covered.length,
      percent: executable.length ? (covered.length / executable.length) * 100 : 100,
      functions,
    };
  }
  formatReport(source = null) {
    const report = this.report();
    const rows = [];
    rows.push(`line coverage: ${report.coveredCount}/${report.totalLines} (${report.percent.toFixed(1)}%)`);
    if (report.uncovered.length > 0) rows.push(`uncovered lines: ${report.uncovered.join(", ")}`);
    for (const fn of report.functions) {
      rows.push(`  ${fn.name}: ${fn.covered.length}/${fn.executable.length} (${fn.percent.toFixed(1)}%)`);
    }
    if (source) {
      const lines = String(source).split("\n");
      const executable = new Set(report.executable);
      lines.forEach((text, index) => {
        const line = index + 1;
        const mark = !executable.has(line) ? " " : report.hits[line] ? "x" : "!";
        const hits = report.hits[line] ? ` (${report.hits[line]})` : "";
        rows.push(`${mark} ${String(line).padStart(4, " ")}${hits} ${text}`);
      });
    }
    return rows.join("\n");
  }
}
export function createProfiler(options) {
  return new Profiler(options);
}
export function createCoverage(options) {
  return new Coverage(options);
}
