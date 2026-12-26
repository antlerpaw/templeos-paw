import { cloneForInspect, formatValue, valueSummary } from "./values.mjs";
export class Breakpoint {
  constructor(id, line, options = {}) {
    this.id = id;
    this.line = line;
    this.functionName = options.functionName ?? null;
    this.enabled = options.enabled ?? true;
    this.condition = options.condition ?? null;
    this.hitCount = 0;
    this.ignoreCount = options.ignoreCount ?? 0;
    this.logMessage = options.logMessage ?? null;
  }
  matches(location) {
    if (!this.enabled) return false;
    if (this.line !== location.line) return false;
    if (this.functionName && this.functionName !== location.functionName) return false;
    return true;
  }
  summary() {
    return {
      id: this.id,
      line: this.line,
      functionName: this.functionName,
      enabled: this.enabled,
      hitCount: this.hitCount,
      ignoreCount: this.ignoreCount,
      hasCondition: typeof this.condition === "function",
      logMessage: this.logMessage,
    };
  }
}
export class PawDebugger {
  constructor(vm) {
    this.vm = vm;
    this.breakpoints = new Map();
    this.nextBreakpointId = 1;
    this.log = [];
    if (vm) vm.attachDebugger(this);
  }
  setBreakpoint(line, options = {}) {
    if (!Number.isInteger(line) || line < 1) {
      throw new Error("breakpoint line must be a positive integer");
    }
    for (const existing of this.breakpoints.values()) {
      if (existing.line === line && existing.functionName === (options.functionName ?? null)) {
        existing.enabled = options.enabled ?? true;
        if (options.condition !== undefined) existing.condition = options.condition;
        if (options.ignoreCount !== undefined) existing.ignoreCount = options.ignoreCount;
        if (options.logMessage !== undefined) existing.logMessage = options.logMessage;
        return existing;
      }
    }
    const breakpoint = new Breakpoint(this.nextBreakpointId++, line, options);
    this.breakpoints.set(breakpoint.id, breakpoint);
    return breakpoint;
  }
  addBreakpoint(line, options) {
    return this.setBreakpoint(line, options);
  }
  getBreakpoint(id) {
    return this.breakpoints.get(id) ?? null;
  }
  findBreakpoint(line, functionName = null) {
    for (const breakpoint of this.breakpoints.values()) {
      if (breakpoint.line === line && breakpoint.functionName === functionName) return breakpoint;
    }
    return null;
  }
  removeBreakpoint(idOrLine) {
    if (this.breakpoints.delete(idOrLine)) return true;
    const byLine = this.findBreakpoint(idOrLine);
    if (byLine) return this.breakpoints.delete(byLine.id);
    return false;
  }
  clearBreakpoint(idOrLine) {
    return this.removeBreakpoint(idOrLine);
  }
  clearAllBreakpoints() {
    const count = this.breakpoints.size;
    this.breakpoints.clear();
    return count;
  }
  enableBreakpoint(id, enabled = true) {
    const breakpoint = this.breakpoints.get(id);
    if (!breakpoint) return false;
    breakpoint.enabled = !!enabled;
    return true;
  }
  disableBreakpoint(id) {
    return this.enableBreakpoint(id, false);
  }
  toggleBreakpoint(line, options = {}) {
    const existing = this.findBreakpoint(line, options.functionName ?? null);
    if (existing) {
      existing.enabled = !existing.enabled;
      return existing;
    }
    return this.setBreakpoint(line, options);
  }
  listBreakpoints() {
    return [...this.breakpoints.values()].map((breakpoint) => breakpoint.summary());
  }
  matchingBreakpoint(location) {
    for (const breakpoint of this.breakpoints.values()) {
      if (!breakpoint.matches(location)) continue;
      if (breakpoint.ignoreCount > 0) {
        breakpoint.ignoreCount--;
        continue;
      }
      if (typeof breakpoint.condition === "function") {
        let passes = false;
        try {
          passes = !!breakpoint.condition(location, this.vm, this);
        } catch {
          passes = false;
        }
        if (!passes) continue;
      }
      breakpoint.hitCount++;
      if (breakpoint.logMessage) {
        this.log.push({
          breakpointId: breakpoint.id,
          line: location.line,
          functionName: location.functionName,
          message: breakpoint.logMessage,
        });
      }
      return breakpoint;
    }
    return null;
  }
  get state() {
    return this.vm.state;
  }
  get isPaused() {
    return this.vm.state === "paused";
  }
  get isDone() {
    return this.vm.state === "done";
  }
  currentLocation() {
    return this.vm.currentLocation();
  }
  load(source, options) {
    return this.vm.load(source, options);
  }
  run(source, options) {
    if (source !== undefined) this.vm.load(source, options);
    return this.continue();
  }
  continue() {
    return this.vm.resume({ mode: "continue" });
  }
  resume() {
    return this.continue();
  }
  stepInto() {
    return this.vm.resume({ mode: "into" });
  }
  step() {
    return this.stepInto();
  }
  stepOver() {
    return this.vm.resume({ mode: "over" });
  }
  next() {
    return this.stepOver();
  }
  stepOut() {
    return this.vm.resume({ mode: "out" });
  }
  finish() {
    return this.stepOut();
  }
  pause() {
    this.vm.requestPause();
    return this.vm.pauseInfo();
  }
  runToLine(line, options = {}) {
    const breakpoint = this.setBreakpoint(line, { ...options, enabled: true });
    const result = this.continue();
    if (options.temporary) this.removeBreakpoint(breakpoint.id);
    return result;
  }
  stackTrace() {
    return this.vm.stackTrace();
  }
  frames() {
    return this.vm.inspectFrames();
  }
  locals(frameIndex = 0) {
    return this.vm.inspectLocals(frameIndex);
  }
  upvalues(frameIndex = 0) {
    return this.vm.inspectUpvalues(frameIndex);
  }
  globals() {
    return this.vm.inspectGlobals();
  }
  stackValues() {
    return this.vm.stack.map((value) => cloneForInspect(value));
  }
  inspect(frameIndex = 0) {
    const location = this.currentLocation();
    return {
      state: this.vm.state,
      location,
      pause: this.vm.pauseInfo(),
      locals: this.locals(frameIndex),
      upvalues: this.upvalues(frameIndex),
      globals: this.globals(),
      stack: this.stackValues(),
      stackTrace: this.stackTrace(),
      breakpoints: this.listBreakpoints(),
      output: [...this.vm.output],
      result: cloneForInspect(this.vm.result),
    };
  }
  variable(name, frameIndex = 0) {
    const locals = this.locals(frameIndex);
    if (Object.prototype.hasOwnProperty.call(locals, name)) return locals[name];
    const upvalues = this.upvalues(frameIndex);
    if (Object.prototype.hasOwnProperty.call(upvalues, name)) return upvalues[name];
    const globals = this.globals();
    if (Object.prototype.hasOwnProperty.call(globals, name)) return globals[name];
    if (this.vm.hasGlobal(name)) return cloneForInspect(this.vm.getGlobal(name));
    return undefined;
  }
  hasVariable(name, frameIndex = 0) {
    return this.variable(name, frameIndex) !== undefined;
  }
  formatInspect(frameIndex = 0) {
    const info = this.inspect(frameIndex);
    const rows = [];
    if (info.location) {
      rows.push(`paused in ${info.location.functionName} at line ${info.location.line} (offset ${info.location.offset})`);
    } else {
      rows.push(`state: ${info.state}`);
    }
    rows.push("locals:");
    const localEntries = Object.entries(info.locals);
    if (localEntries.length === 0) rows.push("  (none)");
    for (const [name, value] of localEntries) rows.push(`  ${name} = ${valueSummary(value)}`);
    const upvalueEntries = Object.entries(info.upvalues);
    if (upvalueEntries.length > 0) {
      rows.push("upvalues:");
      for (const [name, value] of upvalueEntries) rows.push(`  ${name} = ${valueSummary(value)}`);
    }
    rows.push("stack trace:");
    for (const frame of info.stackTrace) {
      rows.push(`  #${frame.index} ${frame.functionName} line ${frame.line} offset ${frame.offset}`);
    }
    rows.push(`stack depth: ${info.stack.length}`);
    if (info.output.length > 0) rows.push(`output: ${info.output.map((line) => formatValue(line)).join(" | ")}`);
    return rows.join("\n");
  }
  formatStackTrace() {
    return this.stackTrace()
      .map((frame) => `#${frame.index} ${frame.functionName} line ${frame.line} offset ${frame.offset}`)
      .join("\n");
  }
  collectGarbage() {
    return this.vm.collectGarbage();
  }
  profilerReport() {
    return this.vm.profiler.report();
  }
  coverageReport() {
    return this.vm.coverage.report();
  }
}
export function createDebugger(vm) {
  return new PawDebugger(vm);
}
