import { PawVM } from "../vm/vm.mjs";
import { OutputConsole } from "./runner.mjs";
export function hotFunctionRows(report, limit = 10) {
  const functions = report?.hotFunctions ?? [];
  const max = Math.max(1, ...functions.map((f) => f.instructions));
  return functions.slice(0, limit).map((fn, index) => ({
    rank: index + 1,
    name: fn.name,
    calls: fn.calls,
    instructions: fn.instructions,
    percent: fn.percent,
    bar: fn.instructions / max,
    selfPercent: fn.percent,
  }));
}
export function hotOpcodeRows(report, limit = 10) {
  const opcodes = report?.hotOpcodes ?? [];
  const max = Math.max(1, ...opcodes.map((o) => o.count));
  return opcodes.slice(0, limit).map((op, index) => ({
    rank: index + 1,
    name: op.name,
    count: op.count,
    percent: op.percent,
    bar: op.count / max,
  }));
}
export function callGraph(report) {
  const edges = report?.hotEdges ?? [];
  const nodes = new Map();
  const ensure = (name) => {
    if (!nodes.has(name)) nodes.set(name, { name, callsIn: 0, callsOut: 0, callees: [], callers: [] });
    return nodes.get(name);
  };
  for (const fn of report?.hotFunctions ?? []) ensure(fn.name);
  for (const edge of edges) {
    const caller = ensure(edge.caller);
    const callee = ensure(edge.callee);
    caller.callsOut += edge.count;
    caller.callees.push({ name: edge.callee, count: edge.count });
    callee.callsIn += edge.count;
    callee.callers.push({ name: edge.caller, count: edge.count });
  }
  for (const node of nodes.values()) {
    node.callees.sort((a, b) => b.count - a.count);
    node.callers.sort((a, b) => b.count - a.count);
  }
  return { nodes: [...nodes.values()].sort((a, b) => b.callsIn - a.callsIn), edges };
}
export function flameRows(report, rootName = "<main>") {
  const graph = callGraph(report);
  const byName = new Map(graph.nodes.map((node) => [node.name, node]));
  const instructions = new Map((report?.hotFunctions ?? []).map((fn) => [fn.name, fn.instructions]));
  const rows = [];
  const walk = (name, depth, seen) => {
    const node = byName.get(name);
    rows.push({
      name,
      depth,
      instructions: instructions.get(name) ?? 0,
      callsIn: node?.callsIn ?? 0,
      recursive: seen.has(name),
    });
    if (!node || seen.has(name) || depth > 12) return;
    const nextSeen = new Set(seen).add(name);
    for (const callee of node.callees) walk(callee.name, depth + 1, nextSeen);
  };
  const roots = graph.nodes.filter((node) => node.callers.length === 0).map((node) => node.name);
  for (const root of roots.length ? roots : [rootName]) walk(root, 0, new Set());
  return rows;
}
export function coverageRows(source, coverage) {
  const lines = String(source ?? "").split("\n");
  const executable = new Set(coverage?.executable ?? []);
  const hits = coverage?.hits ?? {};
  return lines.map((text, index) => {
    const line = index + 1;
    const isExecutable = executable.has(line);
    const count = hits[line] ?? 0;
    return {
      line,
      text,
      executable: isExecutable,
      hits: count,
      covered: isExecutable && count > 0,
      status: !isExecutable ? "none" : count > 0 ? "covered" : "uncovered",
      heat: count === 0 ? 0 : Math.min(1, Math.log10(count + 1) / 3),
    };
  });
}
export function coverageSummary(coverage) {
  if (!coverage) return { percent: 0, covered: 0, total: 0, uncovered: [] };
  return {
    percent: coverage.percent,
    covered: coverage.coveredCount,
    total: coverage.totalLines,
    uncovered: coverage.uncovered,
    functions: (coverage.functions ?? []).map((fn) => ({
      name: fn.name,
      declaredLine: fn.declaredLine,
      percent: fn.percent,
      covered: fn.covered.length,
      total: fn.executable.length,
      uncovered: fn.uncovered,
    })),
  };
}
export function compareProfiles(before, after) {
  const beforeFns = new Map((before?.hotFunctions ?? []).map((fn) => [fn.name, fn]));
  const afterFns = new Map((after?.hotFunctions ?? []).map((fn) => [fn.name, fn]));
  const names = [...new Set([...beforeFns.keys(), ...afterFns.keys()])];
  const functions = names.map((name) => {
    const a = beforeFns.get(name);
    const b = afterFns.get(name);
    return {
      name,
      instructionsBefore: a?.instructions ?? 0,
      instructionsAfter: b?.instructions ?? 0,
      delta: (b?.instructions ?? 0) - (a?.instructions ?? 0),
      callsBefore: a?.calls ?? 0,
      callsAfter: b?.calls ?? 0,
    };
  }).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  return {
    totalBefore: before?.totalInstructions ?? 0,
    totalAfter: after?.totalInstructions ?? 0,
    totalDelta: (after?.totalInstructions ?? 0) - (before?.totalInstructions ?? 0),
    functions,
  };
}
export class ProfilerView {
  constructor(consoleOut = new OutputConsole()) {
    this.console = consoleOut;
    this.runs = [];
    this.last = null;
  }
  profile(source, options = {}) {
    const started = performance.now();
    const vm = new PawVM(this.console.host(options.host ?? {}), {
      profile: true,
      coverage: true,
      maxSteps: options.maxSteps ?? 50000000,
    });
    let result = null;
    let error = null;
    try {
      result = vm.run(String(source ?? ""));
    } catch (err) {
      error = { message: err.message, line: err.line ?? null };
      this.console.error(err.message);
    }
    const report = vm.profiler.report();
    const coverage = vm.coverage.report();
    const run = {
      ok: !error && result?.state === "done",
      path: options.path ?? null,
      value: result?.value ?? null,
      output: [...vm.output],
      ms: performance.now() - started,
      steps: vm.steps,
      error,
      report,
      coverage,
      hotFunctions: hotFunctionRows(report, options.limit ?? 10),
      hotOpcodes: hotOpcodeRows(report, options.limit ?? 10),
      coverageRows: coverageRows(source, coverage),
      coverageSummary: coverageSummary(coverage),
      callGraph: callGraph(report),
      flame: flameRows(report),
      disassembly: vm.proto ? vm.disassemble() : "",
    };
    this.last = run;
    this.runs.push(run);
    if (this.runs.length > 20) this.runs.shift();
    this.console.info(
      `profile: ${report.totalInstructions} instructions, coverage ${coverage.percent.toFixed(1)}% `
      + `(${coverage.coveredCount}/${coverage.totalLines} lines)`,
    );
    return run;
  }
  compareWithPrevious() {
    if (this.runs.length < 2) return null;
    const [before, after] = this.runs.slice(-2);
    return compareProfiles(before.report, after.report);
  }
  formatReport(run = this.last) {
    if (!run) return "(no profile yet)";
    const lines = [];
    lines.push(`instructions: ${run.report.totalInstructions}  steps: ${run.steps}  time: ${run.ms.toFixed(1)}ms`);
    lines.push(`max call depth: ${run.report.maxCallDepth}  max stack depth: ${run.report.maxStackDepth}`);
    lines.push(`allocations: ${run.report.allocations}  native calls: ${run.report.nativeCalls}`);
    lines.push("hot functions:");
    for (const fn of run.hotFunctions) {
      const bar = "#".repeat(Math.max(1, Math.round(fn.bar * 24)));
      lines.push(`  ${fn.name.padEnd(20, " ")} calls=${String(fn.calls).padStart(6, " ")} instr=${String(fn.instructions).padStart(8, " ")} ${fn.percent.toFixed(1).padStart(5, " ")}% ${bar}`);
    }
    lines.push("hot opcodes:");
    for (const op of run.hotOpcodes) {
      lines.push(`  ${op.name.padEnd(20, " ")} ${String(op.count).padStart(8, " ")} ${op.percent.toFixed(1)}%`);
    }
    lines.push(`coverage: ${run.coverageSummary.covered}/${run.coverageSummary.total} lines (${run.coverageSummary.percent.toFixed(1)}%)`);
    if (run.coverageSummary.uncovered.length) {
      lines.push(`uncovered: ${run.coverageSummary.uncovered.join(", ")}`);
    }
    return lines.join("\n");
  }
  formatCoverage(source, run = this.last) {
    if (!run) return "(no profile yet)";
    return run.coverageRows.map((row) => {
      const mark = row.status === "covered" ? "x" : row.status === "uncovered" ? "!" : " ";
      const hits = row.hits ? ` (${row.hits})` : "";
      return `${mark} ${String(row.line).padStart(4, " ")}${hits} ${row.text}`;
    }).join("\n");
  }
}
export function createProfilerView(consoleOut) {
  return new ProfilerView(consoleOut);
}
