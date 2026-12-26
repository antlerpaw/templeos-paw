import { formatValue } from './values.mjs';
export class Debugger {
  constructor(options = {}) {
    this.breakpoints = new Set(options.breakpoints || []);
    this.pauseHandler = options.onPause || null;
    this.mode = 'continue';
    this.stepDepth = 0;
    this.hits = [];
    this.pauses = [];
    this.enabled = options.enabled !== false;
    this.lastNode = null;
    this.lastEnv = null;
    this.lastStack = [];
    this.pauseOnDebuggerStatement = options.pauseOnDebuggerStatement !== false;
  }
  setBreakpoint(line) {
    this.breakpoints.add(line);
    return line;
  }
  clearBreakpoint(line) {
    return this.breakpoints.delete(line);
  }
  clearAllBreakpoints() {
    const count = this.breakpoints.size;
    this.breakpoints.clear();
    return count;
  }
  hasBreakpoint(line) {
    return this.breakpoints.has(line);
  }
  listBreakpoints() {
    return [...this.breakpoints].sort((a, b) => a - b);
  }
  stepInto() {
    this.mode = 'stepInto';
  }
  stepOver(depth = this.lastStack.length) {
    this.mode = 'stepOver';
    this.stepDepth = depth;
  }
  stepOut(depth = this.lastStack.length) {
    this.mode = 'stepOut';
    this.stepDepth = depth;
  }
  continueExecution() {
    this.mode = 'continue';
  }
  shouldPause(node, depth) {
    if (!this.enabled || !node) return false;
    if (this.breakpoints.has(node.line)) return true;
    if (this.mode === 'stepInto') return true;
    if (this.mode === 'stepOver') return depth <= this.stepDepth;
    if (this.mode === 'stepOut') return depth < this.stepDepth;
    return false;
  }
  onStatement(node, env, stack, depth) {
    this.lastNode = node;
    this.lastEnv = env;
    this.lastStack = stack;
    if (!this.shouldPause(node, depth)) return null;
    if (this.breakpoints.has(node.line)) {
      this.hits.push({ line: node.line, col: node.col, type: node.type, depth });
    }
    return this.pause(node, env, stack, depth, this.breakpoints.has(node.line) ? 'breakpoint' : 'step');
  }
  onDebuggerStatement(node, env, stack) {
    this.lastNode = node;
    this.lastEnv = env;
    this.lastStack = stack;
    if (!this.enabled || !this.pauseOnDebuggerStatement) return null;
    return this.pause(node, env, stack, stack.length, 'debugger');
  }
  pause(node, env, stack, depth, reason) {
    const snapshot = this.snapshot(node, env, stack, reason);
    this.pauses.push(snapshot);
    this.mode = 'continue';
    if (this.pauseHandler) {
      const action = this.pauseHandler(snapshot, this);
      this.applyAction(action, depth);
    }
    return snapshot;
  }
  applyAction(action, depth) {
    if (!action || action === 'continue') {
      this.mode = 'continue';
      return;
    }
    if (action === 'stepInto' || action === 'step') {
      this.mode = 'stepInto';
      return;
    }
    if (action === 'stepOver' || action === 'next') {
      this.mode = 'stepOver';
      this.stepDepth = depth;
      return;
    }
    if (action === 'stepOut' || action === 'finish') {
      this.mode = 'stepOut';
      this.stepDepth = depth;
    }
  }
  snapshot(node = this.lastNode, env = this.lastEnv, stack = this.lastStack, reason = 'pause') {
    const scopes = env ? env.snapshot(true) : [];
    const formattedScopes = scopes.map((scope) => {
      const vars = {};
      for (const [name, value] of Object.entries(scope.vars)) {
        vars[name] = value === '<TDZ>' || value === '<unavailable>' ? value : formatValue(value);
      }
      return { kind: scope.kind, vars };
    });
    return {
      reason,
      line: node ? node.line : 0,
      col: node ? node.col : 0,
      nodeType: node ? node.type : null,
      stack: stack.map((frame) => ({ ...frame })),
      scopes: formattedScopes,
      locals: env ? formatFlat(env.flatSnapshot()) : {},
    };
  }
  evaluateInScope(name, env = this.lastEnv) {
    if (!env) return { found: false, value: undefined };
    const result = env.tryGet(name);
    return { found: result.found, value: result.value, formatted: result.found ? formatValue(result.value) : undefined };
  }
  inspectVariable(name, env = this.lastEnv) {
    const result = this.evaluateInScope(name, env);
    if (!result.found) return `${name} is not defined in scope`;
    return `${name} = ${result.formatted}`;
  }
  callStackText(stack = this.lastStack) {
    if (!stack.length) return '<top level>';
    return stack
      .slice()
      .reverse()
      .map((frame, index) => `#${index} ${frame.name} at ${frame.line}:${frame.col}`)
      .join('\n');
  }
  reset() {
    this.hits = [];
    this.pauses = [];
    this.mode = 'continue';
    this.lastNode = null;
    this.lastEnv = null;
    this.lastStack = [];
  }
  stats() {
    return {
      breakpoints: this.listBreakpoints(),
      hits: this.hits.length,
      pauses: this.pauses.length,
      mode: this.mode,
      enabled: this.enabled,
    };
  }
}
function formatFlat(flat) {
  const out = {};
  for (const [name, value] of Object.entries(flat)) {
    out[name] = value === '<TDZ>' || value === '<unavailable>' ? value : formatValue(value);
  }
  return out;
}
export function createDebugger(options = {}) {
  return new Debugger(options);
}
