import { PawVM } from "../vm/vm.mjs";
import { formatValue } from "../pawlang/stdlib.mjs";
import { normalizePath } from "./project.mjs";
import { OutputConsole } from "./runner.mjs";
import { tryEvaluate, inspectScope } from "./expr-eval.mjs";
export class BreakpointStore {
  constructor() {
    this.byKey = new Map();
    this.nextId = 1;
  }
  key(path, line) {
    return `${normalizePath(path)}:${line}`;
  }
  set(path, line, options = {}) {
    if (!Number.isInteger(line) || line < 1) throw new Error("breakpoint line must be a positive integer");
    const key = this.key(path, line);
    const existing = this.byKey.get(key);
    if (existing) {
      Object.assign(existing, {
        enabled: options.enabled ?? existing.enabled,
        condition: options.condition ?? existing.condition,
        logMessage: options.logMessage ?? existing.logMessage,
        ignoreCount: options.ignoreCount ?? existing.ignoreCount,
      });
      return existing;
    }
    const breakpoint = {
      id: this.nextId++,
      path: normalizePath(path),
      line,
      enabled: options.enabled ?? true,
      condition: options.condition ?? null,
      logMessage: options.logMessage ?? null,
      ignoreCount: options.ignoreCount ?? 0,
      hitCount: 0,
    };
    this.byKey.set(key, breakpoint);
    return breakpoint;
  }
  get(path, line) {
    return this.byKey.get(this.key(path, line)) ?? null;
  }
  toggle(path, line, options = {}) {
    const existing = this.get(path, line);
    if (existing && options.removeIfPresent) {
      this.remove(path, line);
      return null;
    }
    if (existing) {
      existing.enabled = !existing.enabled;
      return existing;
    }
    return this.set(path, line, options);
  }
  remove(path, line) {
    return this.byKey.delete(this.key(path, line));
  }
  clear(path = null) {
    if (!path) {
      const count = this.byKey.size;
      this.byKey.clear();
      return count;
    }
    let count = 0;
    for (const [key, bp] of [...this.byKey.entries()]) {
      if (bp.path === normalizePath(path)) {
        this.byKey.delete(key);
        count++;
      }
    }
    return count;
  }
  forFile(path) {
    return this.list().filter((bp) => bp.path === normalizePath(path));
  }
  list() {
    return [...this.byKey.values()].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  }
  toJSON() {
    return this.list().map(({ path, line, enabled, condition, logMessage }) => ({ path, line, enabled, condition, logMessage }));
  }
  loadJSON(items) {
    this.clear();
    for (const item of items ?? []) this.set(item.path, item.line, item);
    return this.list();
  }
}
export class WatchList {
  constructor(expressions = []) {
    this.items = [];
    this.nextId = 1;
    for (const expr of expressions) this.add(expr);
  }
  add(expression) {
    const text = String(expression ?? "").trim();
    if (!text) throw new Error("watch expression must not be empty");
    const existing = this.items.find((item) => item.expression === text);
    if (existing) return existing;
    const item = { id: this.nextId++, expression: text, lastValue: null, lastText: "", lastError: null };
    this.items.push(item);
    return item;
  }
  remove(idOrExpression) {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== idOrExpression && item.expression !== idOrExpression);
    return this.items.length < before;
  }
  clear() {
    const count = this.items.length;
    this.items = [];
    return count;
  }
  list() {
    return this.items.map((item) => ({ ...item }));
  }
  evaluateAll(scope = {}) {
    return this.items.map((item) => {
      const result = tryEvaluate(item.expression, scope);
      item.lastValue = result.value;
      item.lastText = result.text;
      item.lastError = result.error;
      return { id: item.id, expression: item.expression, ...result };
    });
  }
  toJSON() {
    return this.items.map((item) => item.expression);
  }
}
export class DebuggerSession {
  constructor(consoleOut = new OutputConsole(), options = {}) {
    this.console = consoleOut;
    this.options = options;
    this.breakpoints = options.breakpoints ?? new BreakpointStore();
    this.watches = options.watches ?? new WatchList();
    this.vm = null;
    this.debugger = null;
    this.path = null;
    this.source = null;
    this.state = "idle";
    this.lastPause = null;
    this.result = null;
    this.log = [];
  }
  start(source, options = {}) {
    this.path = options.path ? normalizePath(options.path) : "main.paw";
    this.source = String(source ?? "");
    this.vm = new PawVM(this.console.host(options.host ?? {}), {
      profile: true,
      coverage: true,
      maxSteps: options.maxSteps ?? 50000000,
    });
    this.debugger = this.vm.createDebugger();
    for (const bp of this.breakpoints.forFile(this.path)) {
      this.installBreakpoint(bp);
    }
    try {
      this.debugger.load(this.source);
    } catch (error) {
      this.state = "error";
      this.console.error(error.message);
      return { state: "error", error: { message: error.message, line: error.line ?? null } };
    }
    this.state = "ready";
    this.result = null;
    this.lastPause = null;
    if (options.run !== false) return this.continue();
    return this.snapshot();
  }
  installBreakpoint(bp) {
    const condition = bp.condition
      ? () => {
          const scope = this.currentScope();
          const result = tryEvaluate(bp.condition, scope);
          return result.ok && Boolean(result.value);
        }
      : null;
    return this.debugger.setBreakpoint(bp.line, {
      enabled: bp.enabled,
      condition,
      ignoreCount: bp.ignoreCount ?? 0,
      logMessage: bp.logMessage ?? null,
    });
  }
  setBreakpoint(path, line, options = {}) {
    const bp = this.breakpoints.set(path, line, options);
    if (this.debugger && normalizePath(path) === this.path) this.installBreakpoint(bp);
    return bp;
  }
  toggleBreakpoint(path, line, options = {}) {
    const bp = this.breakpoints.toggle(path, line, options);
    if (this.debugger && normalizePath(path) === this.path) {
      if (bp) this.installBreakpoint(bp);
      else this.debugger.removeBreakpoint(line);
    }
    return bp;
  }
  removeBreakpoint(path, line) {
    const removed = this.breakpoints.remove(path, line);
    if (removed && this.debugger && normalizePath(path) === this.path) this.debugger.removeBreakpoint(line);
    return removed;
  }
  syncHitCounts() {
    if (!this.debugger) return;
    for (const installed of this.debugger.listBreakpoints()) {
      const bp = this.breakpoints.get(this.path, installed.line);
      if (bp) bp.hitCount = installed.hitCount;
    }
  }
  afterResume(result) {
    this.syncHitCounts();
    if (this.vm.state === "paused") {
      this.state = "paused";
      this.lastPause = this.vm.pauseInfo();
      const location = this.debugger.currentLocation();
      this.console.info(`paused at ${this.path}:${location?.line} in ${location?.functionName} (${this.lastPause?.reason})`);
      for (const entry of this.debugger.log.splice(0)) {
        this.log.push(entry);
        this.console.info(`logpoint line ${entry.line}: ${entry.message}`);
      }
    } else if (this.vm.state === "done") {
      this.state = "done";
      this.result = this.vm.result;
      this.lastPause = null;
      this.console.info(`program finished, result ${formatValue(this.result)}`);
    }
    return this.snapshot(result);
  }
  guard(action) {
    if (!this.debugger || !this.vm) throw new Error("debugger session not started");
    if (this.vm.state === "done") return this.snapshot();
    return this.afterResume(action());
  }
  continue() {
    return this.guard(() => this.debugger.continue());
  }
  stepInto() {
    return this.guard(() => this.debugger.stepInto());
  }
  stepOver() {
    return this.guard(() => this.debugger.stepOver());
  }
  stepOut() {
    return this.guard(() => this.debugger.stepOut());
  }
  runToLine(line) {
    return this.guard(() => this.debugger.runToLine(line, { temporary: true }));
  }
  restart() {
    if (this.source === null) throw new Error("nothing to restart");
    return this.start(this.source, { path: this.path });
  }
  stop() {
    this.state = "idle";
    this.vm = null;
    this.debugger = null;
    this.lastPause = null;
    return this.snapshot();
  }
  get isPaused() {
    return this.state === "paused";
  }
  get isDone() {
    return this.state === "done";
  }
  location() {
    if (!this.debugger) return null;
    const location = this.debugger.currentLocation();
    if (!location) return null;
    return { path: this.path, ...location };
  }
  callStack() {
    if (!this.debugger) return [];
    return this.debugger.stackTrace().map((frame) => ({
      index: frame.index,
      functionName: frame.functionName,
      path: this.path,
      line: frame.line,
      callLine: frame.callLine,
      offset: frame.offset,
    }));
  }
  currentScope(frameIndex = 0) {
    if (!this.debugger) return {};
    return {
      ...this.debugger.globals(),
      ...this.debugger.upvalues(frameIndex),
      ...this.debugger.locals(frameIndex),
    };
  }
  inspect(frameIndex = 0) {
    if (!this.debugger) return { locals: [], upvalues: [], globals: [], watches: [] };
    return {
      frameIndex,
      location: this.location(),
      locals: inspectScope(this.debugger.locals(frameIndex)),
      upvalues: inspectScope(this.debugger.upvalues(frameIndex)),
      globals: inspectScope(this.debugger.globals()),
      watches: this.watches.evaluateAll(this.currentScope(frameIndex)),
      callStack: this.callStack(),
    };
  }
  variable(name, frameIndex = 0) {
    if (!this.debugger) return undefined;
    return this.debugger.variable(name, frameIndex);
  }
  evaluate(expression, frameIndex = 0) {
    return tryEvaluate(expression, this.currentScope(frameIndex));
  }
  addWatch(expression) {
    const item = this.watches.add(expression);
    return { ...item, result: this.evaluate(expression) };
  }
  removeWatch(idOrExpression) {
    return this.watches.remove(idOrExpression);
  }
  profilerReport() {
    return this.vm ? this.vm.profiler.report() : null;
  }
  coverageReport() {
    return this.vm ? this.vm.coverage.report() : null;
  }
  output() {
    return this.vm ? [...this.vm.output] : [];
  }
  snapshot(raw = null) {
    return {
      state: this.state,
      path: this.path,
      location: this.location(),
      pause: this.lastPause,
      result: this.result,
      resultText: formatValue(this.result),
      output: this.output(),
      callStack: this.callStack(),
      breakpoints: this.breakpoints.list(),
      watches: this.debugger ? this.watches.evaluateAll(this.currentScope()) : this.watches.list(),
      rawState: raw?.state ?? this.vm?.state ?? null,
    };
  }
  formatStack() {
    return this.callStack()
      .map((frame) => `#${frame.index} ${frame.functionName} ${frame.path}:${frame.line}`)
      .join("\n");
  }
}
export function createDebuggerSession(consoleOut, options) {
  return new DebuggerSession(consoleOut, options);
}
