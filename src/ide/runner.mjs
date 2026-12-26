import { runPawLang } from "../pawlang/interpreter.mjs";
import { formatValue } from "../pawlang/stdlib.mjs";
import { compile, moduleInfo } from "../compiler/compiler.mjs";
import { runMainSync } from "../compiler/runtime.mjs";
import { PawVM } from "../vm/vm.mjs";
export class OutputConsole {
  constructor(options = {}) {
    this.entries = [];
    this.limit = options.limit ?? 2000;
    this.listeners = new Set();
    this.sequence = 0;
    this.clock = typeof options.clock === "function" ? options.clock : () => Date.now();
    this.beeps = [];
    this.draws = [];
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  push(kind, text, detail = {}) {
    const entry = {
      seq: ++this.sequence,
      kind,
      text: String(text ?? ""),
      at: this.clock(),
      ...detail,
    };
    this.entries.push(entry);
    if (this.entries.length > this.limit) this.entries.splice(0, this.entries.length - this.limit);
    for (const listener of [...this.listeners]) listener(entry);
    return entry;
  }
  print(text) {
    return this.push("print", text);
  }
  info(text) {
    return this.push("info", text);
  }
  warn(text) {
    return this.push("warn", text);
  }
  error(text, detail = {}) {
    return this.push("error", text, detail);
  }
  result(text) {
    return this.push("result", text);
  }
  beep(freq = 880, ms = 100) {
    const record = { freq, ms };
    this.beeps.push(record);
    return this.push("beep", `beep ${freq}Hz ${ms}ms`, record);
  }
  draw(...args) {
    this.draws.push(args);
    return this.push("draw", `draw ${args.map((a) => formatValue(a)).join(" ")}`, { args });
  }
  clear() {
    const count = this.entries.length;
    this.entries = [];
    this.beeps = [];
    this.draws = [];
    return count;
  }
  lines(kind = null) {
    return this.entries.filter((e) => !kind || e.kind === kind).map((e) => e.text);
  }
  text() {
    return this.lines().join("\n");
  }
  host(extra = {}) {
    return {
      ...extra,
      print: (line) => {
        this.print(line);
        if (typeof extra.print === "function") extra.print(line);
      },
      beep: (freq, ms) => {
        this.beep(freq, ms);
        if (typeof extra.beep === "function") extra.beep(freq, ms);
      },
      draw: (...args) => {
        this.draw(...args);
        if (typeof extra.draw === "function") return extra.draw(...args);
        return null;
      },
    };
  }
  summary() {
    const counts = {};
    for (const entry of this.entries) counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
    return { total: this.entries.length, counts, beeps: this.beeps.length, draws: this.draws.length };
  }
}
function errorInfo(error) {
  return {
    message: String(error?.message ?? error).replace(/^line \d+:\s*/, ""),
    line: error?.line ?? null,
    name: error?.name ?? "Error",
    diagnostics: error?.diagnostics ?? null,
  };
}
export class Runner {
  constructor(consoleOut = new OutputConsole(), options = {}) {
    this.console = consoleOut;
    this.maxSteps = options.maxSteps ?? 5000000;
    this.history = [];
    this.lastRun = null;
  }
  record(run) {
    this.lastRun = run;
    this.history.push(run);
    if (this.history.length > 50) this.history.shift();
    return run;
  }
  runInterpreter(source, options = {}) {
    const started = performance.now();
    const before = this.console.entries.length;
    try {
      const host = this.console.host({ maxSteps: options.maxSteps ?? this.maxSteps, ...(options.host ?? {}) });
      const { value, output } = runPawLang(String(source ?? ""), host);
      const run = {
        engine: "interpreter",
        ok: true,
        value,
        valueText: formatValue(value),
        output: [...output],
        beeps: this.console.beeps.slice(),
        ms: performance.now() - started,
        error: null,
        path: options.path ?? null,
      };
      if (options.echoResult && value !== null && value !== undefined) this.console.result(`=> ${run.valueText}`);
      return this.record(run);
    } catch (error) {
      const info = errorInfo(error);
      this.console.error(info.line ? `line ${info.line}: ${info.message}` : info.message, { line: info.line });
      return this.record({
        engine: "interpreter",
        ok: false,
        value: null,
        valueText: "null",
        output: this.console.entries.slice(before).filter((e) => e.kind === "print").map((e) => e.text),
        beeps: this.console.beeps.slice(),
        ms: performance.now() - started,
        error: info,
        path: options.path ?? null,
      });
    }
  }
  compileWasm(source, options = {}) {
    const started = performance.now();
    try {
      const compiled = compile(String(source ?? ""), options.compile ?? {});
      const info = moduleInfo(compiled.wasm);
      this.console.info(`compiled ${compiled.wasm.length} bytes wasm (${info.sections.length} sections) in ${compiled.compileMs.toFixed(1)}ms`);
      return {
        ok: true,
        wasm: compiled.wasm,
        size: compiled.wasm.length,
        valid: info.valid,
        sections: info.sections,
        exports: compiled.exports,
        imports: compiled.imports,
        signatures: compiled.signatures,
        globals: compiled.globals,
        diagnostics: compiled.diagnostics,
        irText: compiled.irText,
        irNodesBefore: compiled.irNodesBefore,
        irNodesAfter: compiled.irNodesAfter,
        optimizerStats: compiled.optimizerStats,
        compileMs: compiled.compileMs,
        ms: performance.now() - started,
        error: null,
      };
    } catch (error) {
      const info = errorInfo(error);
      this.console.error(`compile failed${info.line ? ` at line ${info.line}` : ""}: ${info.message}`, { line: info.line });
      return { ok: false, wasm: null, size: 0, valid: false, error: info, ms: performance.now() - started };
    }
  }
  runWasm(source, options = {}) {
    const started = performance.now();
    const built = options.wasm
      ? { ok: true, wasm: options.wasm, size: options.wasm.length, valid: true, exports: [], signatures: {} }
      : this.compileWasm(source, options);
    if (!built.ok) {
      return this.record({
        engine: "wasm", ok: false, value: null, valueText: "null", output: [], beeps: [],
        ms: performance.now() - started, error: built.error, build: built, path: options.path ?? null,
      });
    }
    try {
      const runtime = runMainSync(built.wasm, {
        print: (line) => this.console.print(line),
        beep: (freq, ms) => this.console.beep(freq, ms),
        ...(options.host ?? {}),
      });
      const run = {
        engine: "wasm",
        ok: true,
        value: runtime.value,
        valueText: formatValue(runtime.value),
        output: [...runtime.output],
        beeps: [...runtime.beeps],
        ms: performance.now() - started,
        error: null,
        build: built,
        path: options.path ?? null,
      };
      if (options.echoResult) this.console.result(`=> ${run.valueText}`);
      return this.record(run);
    } catch (error) {
      const info = errorInfo(error);
      this.console.error(`wasm trap: ${info.message}`);
      return this.record({
        engine: "wasm", ok: false, value: null, valueText: "null", output: [], beeps: [],
        ms: performance.now() - started, error: info, build: built, path: options.path ?? null,
      });
    }
  }
  runVm(source, options = {}) {
    const started = performance.now();
    const vm = new PawVM(this.console.host(options.host ?? {}), {
      profile: options.profile ?? true,
      coverage: options.coverage ?? true,
      maxSteps: options.maxSteps ?? 50000000,
    });
    try {
      const result = vm.run(String(source ?? ""));
      const run = {
        engine: "vm",
        ok: result.state === "done",
        value: result.value,
        valueText: formatValue(result.value),
        output: [...result.output],
        beeps: this.console.beeps.slice(),
        ms: performance.now() - started,
        steps: vm.steps,
        state: result.state,
        profiler: vm.profiler.report(),
        coverage: vm.coverage.report(),
        disassembly: vm.disassemble(),
        error: null,
        path: options.path ?? null,
        vm,
      };
      if (options.echoResult && result.value !== null && result.value !== undefined) {
        this.console.result(`=> ${run.valueText}`);
      }
      return this.record(run);
    } catch (error) {
      const info = errorInfo(error);
      this.console.error(info.line ? `line ${info.line}: ${info.message}` : info.message, { line: info.line });
      return this.record({
        engine: "vm", ok: false, value: null, valueText: "null", output: [...vm.output],
        beeps: this.console.beeps.slice(), ms: performance.now() - started, steps: vm.steps,
        state: vm.state, profiler: vm.profiler.report(), coverage: vm.coverage.report(),
        error: info, path: options.path ?? null, vm,
      });
    }
  }
  run(source, engine = "interpreter", options = {}) {
    if (engine === "wasm") return this.runWasm(source, options);
    if (engine === "vm" || engine === "bytecode") return this.runVm(source, options);
    return this.runInterpreter(source, options);
  }
  compareEngines(source, options = {}) {
    const engines = options.engines ?? ["interpreter", "vm", "wasm"];
    const runs = engines.map((engine) => this.run(source, engine, options));
    const outputs = runs.map((run) => run.output.join("\n"));
    const values = runs.map((run) => run.valueText);
    return {
      runs,
      outputsAgree: new Set(outputs).size <= 1,
      valuesAgree: new Set(values).size <= 1,
      allOk: runs.every((run) => run.ok),
      fastest: [...runs].sort((a, b) => a.ms - b.ms)[0]?.engine ?? null,
    };
  }
  runProjectFile(project, path, engine = "interpreter", options = {}) {
    const file = project.getFile(path ?? project.config.entry);
    this.console.info(`running ${file.path} on ${engine}`);
    return this.run(file.content, engine, { ...options, path: file.path });
  }
}
export function createRunner(consoleOut, options) {
  return new Runner(consoleOut, options);
}
