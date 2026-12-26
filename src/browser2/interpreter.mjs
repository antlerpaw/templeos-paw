import { Heap } from './heap.mjs';
import { Environment, collectVarNames, collectPatternNames, collectFunctionDecls, collectLexicalDecls } from './environment.mjs';
import { parse, parseExpressionSource } from './parser.mjs';
import {
  createGlobals, drainMicrotasks, runTimers, getIterator, iteratorNext, iteratorToArray,
  makePromise, settlePromise, promiseResolveValue, defProp,
} from './builtins.mjs';
import {
  isPawObject, isCallable, isArrayValue, isSymbolValue, typeName, truthy,
  toNumber, toStringValue, toPrimitive, strictEqual, looseEqual, getProp, setProp,
  hasProp, deleteProp, ownKeys, normalizeKey, isInstanceOf, formatValue,
  dataDescriptor, accessorDescriptor,
} from './values.mjs';
import {
  ThrowSignal, ReturnSignal, BreakSignal, ContinueSignal, PawRuntimeError,
  PawSyntaxError, typeError, referenceError, rangeError, formatGuestStack, cloneFrames,
} from './errors.mjs';
const EMPTY = Symbol('empty-completion');
export class GuestThrowError extends Error {
  constructor(value) {
    super(guestErrorMessage(value));
    this.name = 'GuestThrowError';
    this.value = value;
  }
}
export function guestErrorMessage(value) {
  if (isPawObject(value) && value.kind === 'error') {
    const name = value.slots.errorName || 'Error';
    const message = value.slots.message || '';
    return message ? `${name}: ${message}` : name;
  }
  return formatValue(value);
}
export class Interpreter {
  constructor(options = {}) {
    this.heap = options.heap || new Heap();
    this.output = options.output || [];
    this.debugger = options.debugger || null;
    this.callStack = [];
    this.modules = null;
    this.sourceName = options.sourceName || '<anonymous>';
    this.runtime = {
      heap: this.heap,
      output: this.output,
      onOutput: options.onOutput || null,
      microtasks: [],
      timers: [],
      timerSeq: 0,
      clock: 0,
      protos: {},
      symbols: {},
      errorCtors: {},
      call: (fn, thisArg, args, node) => this.callValue(fn, thisArg, args, node),
      construct: (fn, args, node) => this.constructValue(fn, args, node),
      convertError: (err) => this.convertError(err),
      evalSource: (source) => this.evalSource(source),
      createFunctionFromSource: (params, body) => this.createFunctionFromSource(params, body),
    };
    const globals = createGlobals(this.runtime);
    this.globalEnv = new Environment('global', null);
    this.globalEnv.hasThis = true;
    this.globalEnv.thisValue = this.runtime.globalThisObject;
    this.globalEnv.sourceName = this.sourceName;
    for (const [name, value] of globals) {
      const kind = name === 'undefined' || name === 'NaN' || name === 'Infinity' ? 'const' : 'var';
      this.globalEnv.define(name, value, kind);
    }
    this.callHook = (fn, thisArg, args) => this.callValue(fn, thisArg, args, null);
  }
  defineGlobal(name, value) {
    this.globalEnv.define(name, value, 'var');
    defProp(this.runtime.globalThisObject, name, value, true);
    return value;
  }
  getGlobal(name) {
    return this.globalEnv.get(name);
  }
  run(source, options = {}) {
    const sourceType = options.sourceType || 'script';
    const ast = parse(source, { sourceType, sourceName: options.sourceName || this.sourceName });
    return this.runAst(ast, options);
  }
  runAst(ast, options = {}) {
    try {
      let result;
      if (ast.sourceType === 'module') {
        result = this.execModuleAst(ast, options);
      } else {
        this.hoistFunctionScope(ast.body, this.globalEnv);
        this.declareLexicals(ast.body, this.globalEnv);
        result = this.execStatements(ast.body, this.globalEnv);
      }
      this.drainMicrotasksOrThrow();
      return result === EMPTY ? undefined : result;
    } catch (err) {
      throw this.wrapUncaught(err);
    }
  }
  evalExpression(source, env = this.globalEnv) {
    const ast = parseExpressionSource(source, { sourceName: this.sourceName });
    try {
      const value = this.evalExpr(ast, env);
      this.drainMicrotasksOrThrow();
      return value;
    } catch (err) {
      throw this.wrapUncaught(err);
    }
  }
  evalSource(source) {
    const ast = parse(source, { sourceName: '<eval>' });
    this.hoistFunctionScope(ast.body, this.globalEnv);
    const result = this.execStatements(ast.body, this.globalEnv);
    return result === EMPTY ? undefined : result;
  }
  createFunctionFromSource(params, body) {
    const source = `(function anonymous(${params}) {\n${body}\n})`;
    const ast = parseExpressionSource(source, { sourceName: '<Function>' });
    return this.evalExpr(ast, this.globalEnv);
  }
  wrapUncaught(err) {
    if (err instanceof GuestThrowError) return err;
    if (err instanceof ThrowSignal) return new GuestThrowError(this.attachStack(err.value));
    if (err instanceof PawSyntaxError) return err;
    if (err instanceof PawRuntimeError) return new GuestThrowError(this.convertError(err));
    return err;
  }
  drainMicrotasksOrThrow() {
    const errors = drainMicrotasks(this.runtime);
    if (errors.length > 0) throw errors[0];
  }
  pump(maxTimerSteps = 10000) {
    try {
      this.drainMicrotasksOrThrow();
      const result = runTimers(this.runtime, maxTimerSteps);
      if (result.errors.length > 0) throw result.errors[0];
      this.drainMicrotasksOrThrow();
      return result;
    } catch (err) {
      throw this.wrapUncaught(err);
    }
  }
  gc() {
    const roots = [this.globalEnv, this.runtime.globalThisObject];
    if (this.modules) {
      for (const record of this.modules.records.values()) {
        if (record.env) roots.push(record.env);
        if (record.namespace) roots.push(record.namespace);
      }
    }
    return this.heap.collect(roots);
  }
  stats() {
    return {
      heap: this.heap.stats(),
      microtasks: this.runtime.microtasks.length,
      timers: this.runtime.timers.length,
      clock: this.runtime.clock,
      callDepth: this.callStack.length,
      outputLines: this.output.length,
    };
  }
  attachStack(value) {
    if (isPawObject(value) && value.kind === 'error' && !hasProp(value, 'stack', this.callHook)) {
      const stack = formatGuestStack(value.slots.errorName || 'Error', value.slots.message || '', cloneFrames(this.callStack));
      defProp(value, 'stack', stack, false);
    }
    return value;
  }
  convertError(err) {
    if (err instanceof ThrowSignal) return this.attachStack(err.value);
    if (err instanceof PawSyntaxError) {
      const guest = this.runtime.makeError('SyntaxError', err.message);
      defProp(guest, 'stack', err.format(), false);
      return guest;
    }
    if (err instanceof PawRuntimeError) {
      const guest = this.runtime.makeError(err.errorName, err.message);
      const frames = cloneFrames(this.callStack);
      if (err.line) frames.push({ name: '<current>', line: err.line, col: err.col, sourceName: this.sourceName });
      defProp(guest, 'stack', formatGuestStack(err.errorName, err.message, frames), false);
      return guest;
    }
    if (err instanceof Error) {
      const guest = this.runtime.makeError('Error', err.message);
      defProp(guest, 'stack', formatGuestStack('Error', err.message, cloneFrames(this.callStack)), false);
      return guest;
    }
    return err;
  }
  debuggerHook(node, env) {
    if (!this.debugger) return;
    this.debugger.onStatement(node, env, cloneFrames(this.callStack), this.callStack.length);
  }
  hoistFunctionScope(statements, env) {
    for (const name of collectVarNames(statements)) {
      if (!env.hasOwn(name)) env.define(name, undefined, 'var');
    }
    for (const decl of collectFunctionDecls(statements)) {
      const fn = this.makeFunction(decl, env, decl.id.name, null);
      env.define(decl.id.name, fn, 'function');
    }
  }
  declareLexicals(statements, env) {
    for (const entry of collectLexicalDecls(statements)) {
      if (!env.hasOwn(entry.name)) env.declare(entry.name, entry.kind, entry.node);
    }
    for (const decl of collectFunctionDecls(statements)) {
      if (env.kind === 'block' && !env.hasOwn(decl.id.name)) {
        env.define(decl.id.name, this.makeFunction(decl, env, decl.id.name, null), 'function');
      }
    }
  }
  execStatements(statements, env) {
    let completion = EMPTY;
    for (const stmt of statements) {
      const value = this.execStatement(stmt, env);
      if (value !== EMPTY) completion = value;
    }
    return completion;
  }
  execBlock(block, env, label = null) {
    const blockEnv = env.child('block');
    this.declareLexicals(block.body, blockEnv);
    return this.execStatements(block.body, blockEnv);
  }
  execStatement(node, env, label = null) {
    this.debuggerHook(node, env);
    switch (node.type) {
      case 'Empty':
        return EMPTY;
      case 'Block':
        return this.execBlock(node, env);
      case 'ExprStmt':
        return this.evalExpr(node.expression, env);
      case 'VarDecl':
        this.execVarDecl(node, env);
        return EMPTY;
      case 'FunctionDecl': {
        if (!env.hasOwn(node.id.name)) {
          env.define(node.id.name, this.makeFunction(node, env, node.id.name, null), 'function');
        }
        return EMPTY;
      }
      case 'ClassDecl': {
        const cls = this.evalClass(node, env);
        if (env.hasOwn(node.id.name)) env.initializeHere(node.id.name, cls, 'class');
        else env.define(node.id.name, cls, 'class');
        return EMPTY;
      }
      case 'If':
        if (truthy(this.evalExpr(node.test, env))) return this.execStatement(node.consequent, env);
        if (node.alternate) return this.execStatement(node.alternate, env);
        return EMPTY;
      case 'While':
        return this.execWhile(node, env, label);
      case 'DoWhile':
        return this.execDoWhile(node, env, label);
      case 'For':
        return this.execFor(node, env, label);
      case 'ForOf':
        return this.execForOf(node, env, label);
      case 'ForIn':
        return this.execForIn(node, env, label);
      case 'Return':
        throw new ReturnSignal(node.argument ? this.evalExpr(node.argument, env) : undefined);
      case 'Break':
        throw new BreakSignal(node.label);
      case 'Continue':
        throw new ContinueSignal(node.label);
      case 'Throw': {
        const value = this.evalExpr(node.argument, env);
        throw new ThrowSignal(this.attachStack(value));
      }
      case 'Try':
        return this.execTry(node, env);
      case 'Switch':
        return this.execSwitch(node, env);
      case 'Labeled': {
        try {
          return this.execStatement(node.body, env, node.label);
        } catch (err) {
          if (err instanceof BreakSignal && err.label === node.label) return EMPTY;
          throw err;
        }
      }
      case 'Debugger':
        if (this.debugger) this.debugger.onDebuggerStatement(node, env, cloneFrames(this.callStack));
        return EMPTY;
      case 'ImportDecl':
        return EMPTY;
      case 'ExportDecl':
        return this.execStatement(node.declaration, env);
      case 'ExportList':
        return EMPTY;
      case 'ExportDefault':
        return this.execExportDefault(node, env);
      default:
        throw typeError(`Cannot execute statement ${node.type}`, node);
    }
  }
  execExportDefault(node, env) {
    const decl = node.declaration;
    let value;
    if (decl.type === 'FunctionDecl' || decl.type === 'ClassDecl') {
      if (decl.id) {
        this.execStatement(decl, env);
        value = env.get(decl.id.name, node);
      } else if (decl.type === 'FunctionDecl') {
        value = this.makeFunction(decl, env, 'default', null);
      } else {
        value = this.evalClass(decl, env, 'default');
      }
    } else {
      value = this.evalExpr(decl, env);
      if (isCallable(value) && !value.slots.name) value.slots.name = 'default';
    }
    if (env.hasOwn('*default*')) env.initializeHere('*default*', value, 'const');
    else env.define('*default*', value, 'const');
    return EMPTY;
  }
  execVarDecl(node, env) {
    for (const decl of node.declarations) {
      const value = decl.init ? this.evalExpr(decl.init, env) : undefined;
      if (decl.init && isCallable(value) && decl.id.type === 'Identifier' && !value.slots.name) {
        value.slots.name = decl.id.name;
      }
      if (node.kind === 'var') this.bindPattern(decl.id, value, env, 'var', node.kind, decl);
      else this.bindPattern(decl.id, value, env, 'declare', node.kind, decl);
    }
  }
  findVarEnv(env) {
    let current = env;
    while (current && current.kind === 'block') current = current.parent;
    return current || env.root();
  }
  execWhile(node, env, label) {
    let completion = EMPTY;
    while (truthy(this.evalExpr(node.test, env))) {
      try {
        const value = this.execStatement(node.body, env);
        if (value !== EMPTY) completion = value;
      } catch (err) {
        if (err instanceof BreakSignal && (!err.label || err.label === label)) break;
        if (err instanceof ContinueSignal && (!err.label || err.label === label)) continue;
        throw err;
      }
    }
    return completion;
  }
  execDoWhile(node, env, label) {
    let completion = EMPTY;
    for (;;) {
      try {
        const value = this.execStatement(node.body, env);
        if (value !== EMPTY) completion = value;
      } catch (err) {
        if (err instanceof BreakSignal && (!err.label || err.label === label)) return completion;
        if (!(err instanceof ContinueSignal && (!err.label || err.label === label))) throw err;
      }
      if (!truthy(this.evalExpr(node.test, env))) break;
    }
    return completion;
  }
  copyLoopEnv(env, names) {
    const copy = new Environment('block', env.parent);
    for (const name of names) {
      const binding = env.bindings.get(name);
      if (binding) copy.define(name, binding.read(), binding.kind);
    }
    return copy;
  }
  execFor(node, env, label) {
    let completion = EMPTY;
    const isLexical = node.init && node.init.type === 'VarDecl' && node.init.kind !== 'var';
    if (!isLexical) {
      if (node.init) {
        if (node.init.type === 'VarDecl') this.execVarDecl(node.init, env);
        else this.evalExpr(node.init, env);
      }
      for (;;) {
        if (node.test && !truthy(this.evalExpr(node.test, env))) break;
        try {
          const value = this.execStatement(node.body, env);
          if (value !== EMPTY) completion = value;
        } catch (err) {
          if (err instanceof BreakSignal && (!err.label || err.label === label)) break;
          if (!(err instanceof ContinueSignal && (!err.label || err.label === label))) throw err;
        }
        if (node.update) this.evalExpr(node.update, env);
      }
      return completion;
    }
    const headEnv = env.child('block');
    for (const decl of node.init.declarations) {
      for (const name of collectPatternNames(decl.id)) headEnv.declare(name, node.init.kind, decl);
    }
    this.execVarDecl(node.init, headEnv);
    const names = [];
    for (const decl of node.init.declarations) names.push(...collectPatternNames(decl.id));
    let currentEnv = headEnv;
    for (;;) {
      const iterEnv = this.copyLoopEnv(currentEnv, names);
      if (node.test && !truthy(this.evalExpr(node.test, iterEnv))) break;
      let broke = false;
      try {
        const value = this.execStatement(node.body, iterEnv);
        if (value !== EMPTY) completion = value;
      } catch (err) {
        if (err instanceof BreakSignal && (!err.label || err.label === label)) broke = true;
        else if (!(err instanceof ContinueSignal && (!err.label || err.label === label))) throw err;
      }
      if (broke) break;
      currentEnv = this.copyLoopEnv(iterEnv, names);
      if (node.update) this.evalExpr(node.update, currentEnv);
    }
    return completion;
  }
  execForOf(node, env, label) {
    const iterable = this.evalExpr(node.right, env);
    const iter = getIterator(this.runtime, iterable, node);
    let completion = EMPTY;
    for (;;) {
      const step = iteratorNext(this.runtime, iter, node);
      if (step.done) break;
      const iterEnv = env.child('block');
      this.bindForHead(node.left, step.value, env, iterEnv, node);
      try {
        const value = this.execStatement(node.body, iterEnv);
        if (value !== EMPTY) completion = value;
      } catch (err) {
        if (err instanceof BreakSignal && (!err.label || err.label === label)) break;
        if (err instanceof ContinueSignal && (!err.label || err.label === label)) continue;
        throw err;
      }
    }
    return completion;
  }
  execForIn(node, env, label) {
    const target = this.evalExpr(node.right, env);
    if (target === null || target === undefined) return EMPTY;
    const obj = isPawObject(target) ? target : this.boxPrimitive(target);
    const keys = [];
    const seen = new Set();
    let current = obj;
    while (current) {
      for (const key of ownKeys(current, true)) {
        if (typeof key !== 'string' || seen.has(key)) continue;
        seen.add(key);
        keys.push(key);
      }
      for (const key of ownKeys(current, false)) {
        if (typeof key === 'string') seen.add(key);
      }
      current = current.proto;
    }
    let completion = EMPTY;
    for (const key of keys) {
      const iterEnv = env.child('block');
      this.bindForHead(node.left, key, env, iterEnv, node);
      try {
        const value = this.execStatement(node.body, iterEnv);
        if (value !== EMPTY) completion = value;
      } catch (err) {
        if (err instanceof BreakSignal && (!err.label || err.label === label)) break;
        if (err instanceof ContinueSignal && (!err.label || err.label === label)) continue;
        throw err;
      }
    }
    return completion;
  }
  bindForHead(left, value, env, iterEnv, node) {
    if (left.type === 'VarDecl') {
      const decl = left.declarations[0];
      if (left.kind === 'var') this.bindPattern(decl.id, value, env, 'var', 'var', node);
      else this.bindPattern(decl.id, value, iterEnv, 'declare', left.kind, node);
    } else {
      this.bindPattern(left, value, env, 'assign', 'let', node);
    }
  }
  execTry(node, env) {
    let completion = EMPTY;
    let pending = null;
    try {
      completion = this.execBlock(node.block, env);
    } catch (err) {
      if (err instanceof ReturnSignal || err instanceof BreakSignal || err instanceof ContinueSignal) {
        pending = err;
      } else if (node.handler) {
        const catchEnv = env.child('block');
        if (node.handler.param) {
          this.bindPattern(node.handler.param, this.convertError(err), catchEnv, 'declare', 'let', node);
        }
        try {
          const value = this.execBlock(node.handler.body, catchEnv);
          if (value !== EMPTY) completion = value;
        } catch (catchErr) {
          pending = catchErr;
        }
      } else {
        pending = err;
      }
    }
    if (node.finalizer) {
      const value = this.execBlock(node.finalizer, env);
      if (value !== EMPTY && !pending) completion = value;
    }
    if (pending) throw pending;
    return completion;
  }
  execSwitch(node, env) {
    const discriminant = this.evalExpr(node.discriminant, env);
    const switchEnv = env.child('block');
    for (const switchCase of node.cases) this.declareLexicals(switchCase.consequent, switchEnv);
    let startIndex = -1;
    let defaultIndex = -1;
    for (let i = 0; i < node.cases.length; i += 1) {
      const switchCase = node.cases[i];
      if (switchCase.test === null) {
        defaultIndex = i;
        continue;
      }
      if (strictEqual(discriminant, this.evalExpr(switchCase.test, switchEnv))) {
        startIndex = i;
        break;
      }
    }
    if (startIndex < 0) startIndex = defaultIndex;
    if (startIndex < 0) return EMPTY;
    let completion = EMPTY;
    try {
      for (let i = startIndex; i < node.cases.length; i += 1) {
        const value = this.execStatements(node.cases[i].consequent, switchEnv);
        if (value !== EMPTY) completion = value;
      }
    } catch (err) {
      if (err instanceof BreakSignal && !err.label) return completion;
      throw err;
    }
    return completion;
  }
  boxPrimitive(value) {
    if (typeof value === 'string') {
      const obj = this.heap.alloc('string', this.runtime.protos.string);
      obj.slots.primitive = value;
      return obj;
    }
    if (typeof value === 'number') {
      const obj = this.heap.alloc('number', this.runtime.protos.number);
      obj.slots.primitive = value;
      return obj;
    }
    if (typeof value === 'boolean') {
      const obj = this.heap.alloc('boolean', this.runtime.protos.boolean);
      obj.slots.primitive = value;
      return obj;
    }
    if (isSymbolValue(value)) {
      const obj = this.heap.alloc('object', this.runtime.protos.symbol);
      obj.slots.primitive = value;
      return obj;
    }
    return value;
  }
  getMember(object, key, node = null) {
    if (object === null || object === undefined) {
      throw typeError(`Cannot read properties of ${object} (reading '${String(key)}')`, node);
    }
    const normalized = normalizeKey(key, this.callHook);
    if (typeof object === 'string') {
      if (normalized === 'length') return object.length;
      const index = typeof normalized === 'string' && /^(0|[1-9][0-9]*)$/.test(normalized) ? Number(normalized) : null;
      if (index !== null && index < object.length) return object[index];
      return getProp(this.runtime.protos.string, normalized, this.callHook, object);
    }
    if (typeof object === 'number') return getProp(this.runtime.protos.number, normalized, this.callHook, object);
    if (typeof object === 'boolean') return getProp(this.runtime.protos.boolean, normalized, this.callHook, object);
    if (isSymbolValue(object)) return getProp(this.runtime.protos.symbol, normalized, this.callHook, object);
    return getProp(object, normalized, this.callHook, object);
  }
  setMember(object, key, value, node = null) {
    if (object === null || object === undefined) {
      throw typeError(`Cannot set properties of ${object} (setting '${String(key)}')`, node);
    }
    if (!isPawObject(object)) return value;
    return setProp(object, normalizeKey(key, this.callHook), value, this.callHook, object);
  }
  evalExpr(node, env) {
    switch (node.type) {
      case 'Literal':
        return node.value;
      case 'Identifier': {
        if (env.has(node.name)) return env.get(node.name, node);
        if (hasProp(this.runtime.globalThisObject, node.name, this.callHook)) {
          return getProp(this.runtime.globalThisObject, node.name, this.callHook, this.runtime.globalThisObject);
        }
        return env.get(node.name, node);
      }
      case 'This':
        return env.resolveThis();
      case 'ArrayLiteral':
        return this.evalArrayLiteral(node, env);
      case 'ObjectLiteral':
        return this.evalObjectLiteral(node, env);
      case 'FunctionExpr':
        return this.makeFunction(node, env, node.id ? node.id.name : '', null);
      case 'ArrowFunction':
        return this.makeFunction(node, env, '', null);
      case 'ClassExpr':
        return this.evalClass(node, env);
      case 'TemplateLiteral': {
        let out = node.quasis[0];
        for (let i = 0; i < node.expressions.length; i += 1) {
          out += toStringValue(this.evalExpr(node.expressions[i], env), this.callHook);
          out += node.quasis[i + 1];
        }
        return out;
      }
      case 'TaggedTemplate':
        return this.evalTaggedTemplate(node, env);
      case 'Member': {
        const { object, key } = this.evalMemberRef(node, env);
        return this.getMember(object, key, node);
      }
      case 'Chain':
        return this.evalChain(node, env);
      case 'Call':
        return this.evalCall(node, env);
      case 'New': {
        const callee = this.evalExpr(node.callee, env);
        const args = this.evalArguments(node.arguments, env);
        return this.constructValue(callee, args, node);
      }
      case 'Unary':
        return this.evalUnary(node, env);
      case 'Update':
        return this.evalUpdate(node, env);
      case 'Binary':
        return this.evalBinary(node, env);
      case 'Logical': {
        const left = this.evalExpr(node.left, env);
        if (node.operator === '&&') return truthy(left) ? this.evalExpr(node.right, env) : left;
        if (node.operator === '||') return truthy(left) ? left : this.evalExpr(node.right, env);
        return left === null || left === undefined ? this.evalExpr(node.right, env) : left;
      }
      case 'Conditional':
        return truthy(this.evalExpr(node.test, env)) ? this.evalExpr(node.consequent, env) : this.evalExpr(node.alternate, env);
      case 'Assignment':
        return this.evalAssignment(node, env);
      case 'Sequence': {
        let value = undefined;
        for (const expr of node.expressions) value = this.evalExpr(expr, env);
        return value;
      }
      case 'ImportExpr':
        return this.evalDynamicImport(node, env);
      case 'Super':
        throw typeError('super is only valid as a member base or constructor call', node);
      default:
        throw typeError(`Cannot evaluate expression ${node.type}`, node);
    }
  }
  evalDynamicImport(node, env) {
    const specifier = this.evalExpr(node.source, env);
    if (!this.modules) {
      const promise = makePromise(this.runtime);
      settlePromise(this.runtime, promise, 'rejected', this.runtime.makeError('Error', 'Dynamic import requires a module system'));
      return promise;
    }
    try {
      const namespace = this.modules.import(toStringValue(specifier, this.callHook));
      return promiseResolveValue(this.runtime, namespace);
    } catch (err) {
      const promise = makePromise(this.runtime);
      settlePromise(this.runtime, promise, 'rejected', this.convertError(err));
      return promise;
    }
  }
  evalArrayLiteral(node, env) {
    const elements = [];
    for (const element of node.elements) {
      if (element === null) {
        elements.length += 1;
        continue;
      }
      if (element.type === 'Spread') {
        const items = iteratorToArray(this.runtime, this.evalExpr(element.argument, env), element);
        elements.push(...items);
      } else {
        elements.push(this.evalExpr(element, env));
      }
    }
    const arr = this.heap.alloc('array', this.runtime.protos.array);
    arr.elements = elements;
    return arr;
  }
  evalObjectLiteral(node, env) {
    const obj = this.heap.alloc('object', this.runtime.protos.object);
    for (const prop of node.properties) {
      if (prop.type === 'Spread') {
        const source = this.evalExpr(prop.argument, env);
        if (source === null || source === undefined) continue;
        const sourceObj = isPawObject(source) ? source : this.boxPrimitive(source);
        for (const key of ownKeys(sourceObj, true)) {
          setProp(obj, key, this.getMember(source, key, prop), this.callHook, obj);
        }
        continue;
      }
      const key = prop.computed ? normalizeKey(this.evalExpr(prop.key, env), this.callHook) : this.staticKey(prop.key);
      if (prop.kind === 'get' || prop.kind === 'set') {
        const fn = this.makeFunction(prop.value, env, `${prop.kind} ${String(key)}`, obj);
        const existing = obj.props.get(key);
        const getter = prop.kind === 'get' ? fn : existing && existing.accessor ? existing.get : undefined;
        const setter = prop.kind === 'set' ? fn : existing && existing.accessor ? existing.set : undefined;
        obj.props.set(key, accessorDescriptor(getter, setter, true));
        continue;
      }
      if (prop.kind === 'method') {
        const fn = this.makeFunction(prop.value, env, typeof key === 'string' ? key : '', obj);
        obj.props.set(key, dataDescriptor(fn, true));
        continue;
      }
      const value = this.evalExpr(prop.value, env);
      if (key === '__proto__' && !prop.computed && (isPawObject(value) || value === null)) {
        obj.proto = value;
        continue;
      }
      if (isCallable(value) && !value.slots.name && typeof key === 'string') value.slots.name = key;
      setProp(obj, key, value, this.callHook, obj);
    }
    return obj;
  }
  staticKey(keyNode) {
    if (keyNode.type === 'Identifier') return keyNode.name;
    return String(keyNode.value);
  }
  evalTaggedTemplate(node, env) {
    let tag;
    let thisArg = undefined;
    if (node.tag.type === 'Member') {
      const ref = this.evalMemberRef(node.tag, env);
      thisArg = ref.object;
      tag = this.getMember(ref.object, ref.key, node.tag);
    } else {
      tag = this.evalExpr(node.tag, env);
    }
    const strings = this.heap.alloc('array', this.runtime.protos.array);
    strings.elements = node.quasi.quasis.slice();
    const raw = this.heap.alloc('array', this.runtime.protos.array);
    raw.elements = node.quasi.raw.slice();
    raw.frozen = true;
    defProp(strings, 'raw', raw, false);
    strings.frozen = true;
    const values = node.quasi.expressions.map((expr) => this.evalExpr(expr, env));
    return this.callValue(tag, thisArg, [strings, ...values], node);
  }
  evalMemberRef(node, env) {
    if (node.object.type === 'Super') {
      const home = env.resolveHomeObject();
      if (!home) throw typeError('super is not available here', node);
      const superProto = home.proto;
      const key = node.computed ? this.evalExpr(node.property, env) : node.property.name;
      return { object: superProto, key, receiver: env.resolveThis(), isSuper: true };
    }
    const object = this.evalExpr(node.object, env);
    const key = node.computed ? this.evalExpr(node.property, env) : node.property.name;
    return { object, key, receiver: object, isSuper: false };
  }
  getMemberRef(ref, node) {
    if (ref.isSuper) {
      if (!ref.object) return undefined;
      return getProp(ref.object, normalizeKey(ref.key, this.callHook), this.callHook, ref.receiver);
    }
    return this.getMember(ref.object, ref.key, node);
  }
  evalChain(node, env) {
    let value;
    let thisArg = undefined;
    if (node.base.type === 'Member') {
      const ref = this.evalMemberRef(node.base, env);
      thisArg = ref.isSuper ? ref.receiver : ref.object;
      value = this.getMemberRef(ref, node.base);
    } else {
      value = this.evalExpr(node.base, env);
    }
    for (const link of node.links) {
      if (link.optional && (value === null || value === undefined)) return undefined;
      if (link.kind === 'member') {
        const key = link.computed ? this.evalExpr(link.property, env) : link.property.name;
        thisArg = value;
        value = this.getMember(value, key, link);
      } else if (link.kind === 'call') {
        const args = this.evalArguments(link.arguments, env);
        value = this.callValue(value, thisArg, args, link);
        thisArg = undefined;
      } else if (link.kind === 'tagged') {
        const fakeNode = { type: 'TaggedTemplate', tag: null, quasi: link.quasi, line: link.line, col: link.col };
        const strings = this.heap.alloc('array', this.runtime.protos.array);
        strings.elements = link.quasi.quasis.slice();
        const raw = this.heap.alloc('array', this.runtime.protos.array);
        raw.elements = link.quasi.raw.slice();
        defProp(strings, 'raw', raw, false);
        const values = link.quasi.expressions.map((expr) => this.evalExpr(expr, env));
        void fakeNode;
        value = this.callValue(value, thisArg, [strings, ...values], link);
        thisArg = undefined;
      }
    }
    return value;
  }
  evalArguments(argNodes, env) {
    const args = [];
    for (const arg of argNodes) {
      if (arg.type === 'Spread') {
        args.push(...iteratorToArray(this.runtime, this.evalExpr(arg.argument, env), arg));
      } else {
        args.push(this.evalExpr(arg, env));
      }
    }
    return args;
  }
  evalCall(node, env) {
    if (node.callee.type === 'Super') {
      const args = this.evalArguments(node.arguments, env);
      return this.callSuperConstructor(env, args, node);
    }
    let fn;
    let thisArg = undefined;
    if (node.callee.type === 'Member') {
      const ref = this.evalMemberRef(node.callee, env);
      thisArg = ref.isSuper ? ref.receiver : ref.object;
      fn = this.getMemberRef(ref, node.callee);
    } else if (node.callee.type === 'Identifier' && node.callee.name === 'eval') {
      fn = this.evalExpr(node.callee, env);
      thisArg = undefined;
    } else {
      fn = this.evalExpr(node.callee, env);
    }
    const args = this.evalArguments(node.arguments, env);
    return this.callValue(fn, thisArg, args, node);
  }
  callSuperConstructor(env, args, node) {
    const info = env.resolveSuperInfo();
    if (!info) throw typeError('super() is only valid in a derived class constructor', node);
    if (info.called) throw referenceError('Super constructor may only be called once', node);
    info.called = true;
    if (info.superClass.slots.isClass) this.runClassConstructor(info.superClass, info.thisValue, args, node);
    else this.constructSuperNative(info.superClass, info.thisValue, args, node);
    info.initFields();
    return info.thisValue;
  }
  evalUnary(node, env) {
    const operator = node.operator;
    if (operator === 'typeof') {
      if (node.argument.type === 'Identifier' && !env.has(node.argument.name)) return 'undefined';
      return typeName(this.evalExpr(node.argument, env));
    }
    if (operator === 'delete') {
      if (node.argument.type === 'Member') {
        const ref = this.evalMemberRef(node.argument, env);
        if (!isPawObject(ref.object)) return true;
        return deleteProp(ref.object, normalizeKey(ref.key, this.callHook));
      }
      if (node.argument.type === 'Identifier') return false;
      this.evalExpr(node.argument, env);
      return true;
    }
    const value = this.evalExpr(node.argument, env);
    if (operator === '!') return !truthy(value);
    if (operator === '~') return ~toNumber(value, this.callHook);
    if (operator === '+') return toNumber(value, this.callHook);
    if (operator === '-') return -toNumber(value, this.callHook);
    if (operator === 'void') return undefined;
    throw typeError(`Unknown unary operator ${operator}`, node);
  }
  evalUpdate(node, env) {
    const target = node.argument;
    const delta = node.operator === '++' ? 1 : -1;
    let oldValue;
    let setValue;
    if (target.type === 'Identifier') {
      oldValue = toNumber(env.get(target.name, target), this.callHook);
      setValue = (value) => env.set(target.name, value, target);
    } else if (target.type === 'Member') {
      const ref = this.evalMemberRef(target, env);
      oldValue = toNumber(this.getMemberRef(ref, target), this.callHook);
      setValue = (value) => {
        if (ref.isSuper) setProp(ref.receiver, normalizeKey(ref.key, this.callHook), value, this.callHook, ref.receiver);
        else this.setMember(ref.object, ref.key, value, target);
      };
    } else {
      throw referenceError('Invalid left-hand side expression in update operation', node);
    }
    const newValue = oldValue + delta;
    setValue(newValue);
    return node.prefix ? newValue : oldValue;
  }
  evalBinary(node, env) {
    const operator = node.operator;
    if (operator === 'in') {
      const key = this.evalExpr(node.left, env);
      const object = this.evalExpr(node.right, env);
      if (!isPawObject(object)) throw typeError(`Cannot use 'in' operator to search for '${String(key)}' in ${formatValue(object)}`, node);
      return hasProp(object, normalizeKey(key, this.callHook), this.callHook);
    }
    if (operator === 'instanceof') {
      const value = this.evalExpr(node.left, env);
      const ctor = this.evalExpr(node.right, env);
      if (isPawObject(ctor)) {
        const handler = getProp(ctor, this.runtime.symbols.hasInstance, this.callHook, ctor);
        if (isCallable(handler) && handler.slots.native) {
          void handler;
        } else if (isCallable(handler)) {
          return truthy(this.callValue(handler, ctor, [value], node));
        }
      }
      return isInstanceOf(value, ctor, this.callHook);
    }
    const left = this.evalExpr(node.left, env);
    const right = this.evalExpr(node.right, env);
    return this.applyBinary(operator, left, right, node);
  }
  applyBinary(operator, left, right, node = null) {
    const call = this.callHook;
    switch (operator) {
      case '+': {
        const lPrim = toPrimitive(left, 'default', call);
        const rPrim = toPrimitive(right, 'default', call);
        if (typeof lPrim === 'string' || typeof rPrim === 'string') {
          return toStringValue(lPrim, call) + toStringValue(rPrim, call);
        }
        return toNumber(lPrim, call) + toNumber(rPrim, call);
      }
      case '-': return toNumber(left, call) - toNumber(right, call);
      case '*': return toNumber(left, call) * toNumber(right, call);
      case '/': return toNumber(left, call) / toNumber(right, call);
      case '%': return toNumber(left, call) % toNumber(right, call);
      case '**': return toNumber(left, call) ** toNumber(right, call);
      case '==': return looseEqual(left, right, call);
      case '!=': return !looseEqual(left, right, call);
      case '===': return strictEqual(left, right);
      case '!==': return !strictEqual(left, right);
      case '<': case '>': case '<=': case '>=': {
        const lPrim = toPrimitive(left, 'number', call);
        const rPrim = toPrimitive(right, 'number', call);
        if (typeof lPrim === 'string' && typeof rPrim === 'string') {
          if (operator === '<') return lPrim < rPrim;
          if (operator === '>') return lPrim > rPrim;
          if (operator === '<=') return lPrim <= rPrim;
          return lPrim >= rPrim;
        }
        const lNum = toNumber(lPrim, call);
        const rNum = toNumber(rPrim, call);
        if (operator === '<') return lNum < rNum;
        if (operator === '>') return lNum > rNum;
        if (operator === '<=') return lNum <= rNum;
        return lNum >= rNum;
      }
      case '&': return toNumber(left, call) & toNumber(right, call);
      case '|': return toNumber(left, call) | toNumber(right, call);
      case '^': return toNumber(left, call) ^ toNumber(right, call);
      case '<<': return toNumber(left, call) << toNumber(right, call);
      case '>>': return toNumber(left, call) >> toNumber(right, call);
      case '>>>': return toNumber(left, call) >>> toNumber(right, call);
      default:
        throw typeError(`Unknown binary operator ${operator}`, node);
    }
  }
  evalAssignment(node, env) {
    const operator = node.operator;
    if (operator === '=') {
      const value = this.evalExpr(node.right, env);
      this.bindPattern(node.left, value, env, 'assign', 'let', node);
      return value;
    }
    if (operator === '&&=' || operator === '||=' || operator === '??=') {
      const current = this.readTarget(node.left, env, node);
      const shouldAssign = operator === '&&=' ? truthy(current) : operator === '||=' ? !truthy(current) : current === null || current === undefined;
      if (!shouldAssign) return current;
      const value = this.evalExpr(node.right, env);
      this.writeTarget(node.left, value, env, node);
      return value;
    }
    const current = this.readTarget(node.left, env, node);
    const right = this.evalExpr(node.right, env);
    const value = this.applyBinary(operator.slice(0, -1), current, right, node);
    this.writeTarget(node.left, value, env, node);
    return value;
  }
  readTarget(target, env, node) {
    if (target.type === 'Identifier') return env.get(target.name, target);
    if (target.type === 'Member') {
      const ref = this.evalMemberRef(target, env);
      return this.getMemberRef(ref, target);
    }
    throw referenceError('Invalid assignment target', node);
  }
  writeTarget(target, value, env, node) {
    if (target.type === 'Identifier') return env.set(target.name, value, target);
    if (target.type === 'Member') {
      const ref = this.evalMemberRef(target, env);
      if (ref.isSuper) return setProp(ref.receiver, normalizeKey(ref.key, this.callHook), value, this.callHook, ref.receiver);
      return this.setMember(ref.object, ref.key, value, target);
    }
    throw referenceError('Invalid assignment target', node);
  }
  bindPattern(pattern, value, env, mode, kind, node = null) {
    switch (pattern.type) {
      case 'Identifier': {
        if (mode === 'declare' || mode === 'param') {
          if (!env.hasOwn(pattern.name)) env.declare(pattern.name, kind, pattern);
          env.initializeHere(pattern.name, value, kind);
        } else if (mode === 'var') {
          const varEnv = this.findVarEnv(env);
          if (!varEnv.hasOwn(pattern.name)) varEnv.define(pattern.name, value, 'var');
          else varEnv.initializeHere(pattern.name, value, 'var');
          if (varEnv === this.globalEnv) defProp(this.runtime.globalThisObject, pattern.name, value, true);
        } else {
          env.set(pattern.name, value, pattern);
        }
        return value;
      }
      case 'Member': {
        const ref = this.evalMemberRef(pattern, env);
        if (ref.isSuper) setProp(ref.receiver, normalizeKey(ref.key, this.callHook), value, this.callHook, ref.receiver);
        else this.setMember(ref.object, ref.key, value, pattern);
        return value;
      }
      case 'AssignmentPattern': {
        const actual = value === undefined ? this.evalExpr(pattern.right, env) : value;
        return this.bindPattern(pattern.left, actual, env, mode, kind, node);
      }
      case 'RestElement':
        return this.bindPattern(pattern.argument, value, env, mode, kind, node);
      case 'ObjectPattern': {
        if (value === null || value === undefined) {
          throw typeError(`Cannot destructure '${formatValue(value)}' as it is ${value}.`, node);
        }
        const picked = new Set();
        for (const prop of pattern.properties) {
          if (prop.type === 'RestElement') {
            const rest = this.heap.alloc('object', this.runtime.protos.object);
            const sourceObj = isPawObject(value) ? value : this.boxPrimitive(value);
            for (const key of ownKeys(sourceObj, true)) {
              if (picked.has(key)) continue;
              setProp(rest, key, this.getMember(value, key, prop), this.callHook, rest);
            }
            this.bindPattern(prop.argument, rest, env, mode, kind, node);
            continue;
          }
          const key = prop.computed ? normalizeKey(this.evalExpr(prop.key, env), this.callHook) : this.staticKey(prop.key);
          picked.add(key);
          const propValue = this.getMember(value, key, prop);
          this.bindPattern(prop.value, propValue, env, mode, kind, node);
        }
        return value;
      }
      case 'ArrayPattern': {
        const items = iteratorToArray(this.runtime, value, node);
        for (let i = 0; i < pattern.elements.length; i += 1) {
          const element = pattern.elements[i];
          if (element === null) continue;
          if (element.type === 'RestElement') {
            const rest = this.heap.alloc('array', this.runtime.protos.array);
            rest.elements = items.slice(i);
            this.bindPattern(element.argument, rest, env, mode, kind, node);
          } else {
            this.bindPattern(element, items[i], env, mode, kind, node);
          }
        }
        return value;
      }
      default:
        throw typeError(`Invalid binding pattern ${pattern.type}`, node);
    }
  }
  makeFunction(node, env, name = '', homeObject = null) {
    const isArrow = node.type === 'ArrowFunction';
    const fn = this.heap.alloc('function', this.runtime.protos.function);
    fn.slots.name = name || (node.id ? node.id.name : '');
    fn.slots.params = node.params;
    fn.slots.body = node.body;
    fn.slots.expression = Boolean(node.expression);
    fn.slots.env = env;
    fn.slots.isArrow = isArrow;
    fn.slots.isClass = false;
    fn.slots.homeObject = homeObject;
    fn.slots.native = null;
    let arity = 0;
    for (const param of node.params) {
      if (param.type === 'RestElement' || param.type === 'AssignmentPattern') break;
      arity += 1;
    }
    defProp(fn, 'length', arity, false);
    defProp(fn, 'name', fn.slots.name, false);
    if (!isArrow) {
      const proto = this.heap.alloc('object', this.runtime.protos.object);
      defProp(proto, 'constructor', fn, false);
      defProp(fn, 'prototype', proto, false);
    }
    return fn;
  }
  bindParams(fn, env, args) {
    const params = fn.slots.params;
    for (let i = 0; i < params.length; i += 1) {
      const param = params[i];
      if (param.type === 'RestElement') {
        const rest = this.heap.alloc('array', this.runtime.protos.array);
        rest.elements = args.slice(i);
        this.bindPattern(param.argument, rest, env, 'param', 'param');
        break;
      }
      this.bindPattern(param, args[i], env, 'param', 'param');
    }
    const argumentsObj = this.heap.alloc('array', this.runtime.protos.array);
    argumentsObj.elements = args.slice();
    if (!env.hasOwn('arguments')) env.define('arguments', argumentsObj, 'var');
  }
  callValue(fn, thisArg, args, node = null) {
    if (!isCallable(fn)) {
      throw typeError(`${formatValue(fn)} is not a function`, node);
    }
    if (fn.slots.boundTarget) {
      return this.callValue(fn.slots.boundTarget, fn.slots.boundThis, [...fn.slots.boundArgs, ...args], node);
    }
    if (fn.slots.isClass) {
      throw typeError(`Class constructor ${fn.slots.name || ''} cannot be invoked without 'new'`, node);
    }
    if (this.callStack.length > 1000) throw rangeError('Maximum call stack size exceeded', node);
    const frame = {
      name: fn.slots.name || '<anonymous>',
      line: node ? node.line || 0 : 0,
      col: node ? node.col || 0 : 0,
      sourceName: this.sourceName,
    };
    this.callStack.push(frame);
    try {
      if (fn.slots.native) return fn.slots.native(this.runtime, thisArg, args, node);
      return this.callGuestFunction(fn, thisArg, args, node, null);
    } finally {
      this.callStack.pop();
    }
  }
  callGuestFunction(fn, thisArg, args, node, superInfo) {
    const env = new Environment('function', fn.slots.env);
    env.functionName = fn.slots.name || '<anonymous>';
    env.homeObject = fn.slots.homeObject || null;
    if (superInfo) env.superInfo = superInfo;
    if (!fn.slots.isArrow) {
      env.hasThis = true;
      env.thisValue = thisArg;
    }
    this.bindParams(fn, env, args);
    if (fn.slots.expression) return this.evalExpr(fn.slots.body, env);
    this.hoistFunctionScope(fn.slots.body.body, env);
    this.declareLexicals(fn.slots.body.body, env);
    try {
      this.execStatements(fn.slots.body.body, env);
      return undefined;
    } catch (err) {
      if (err instanceof ReturnSignal) return err.value;
      throw err;
    }
  }
  constructValue(fn, args, node = null) {
    if (!isCallable(fn)) throw typeError(`${formatValue(fn)} is not a constructor`, node);
    if (fn.slots.boundTarget) {
      return this.constructValue(fn.slots.boundTarget, [...fn.slots.boundArgs, ...args], node);
    }
    if (fn.slots.isClass) {
      const proto = getProp(fn, 'prototype', this.callHook, fn);
      const obj = this.heap.alloc('object', isPawObject(proto) ? proto : this.runtime.protos.object);
      this.runClassConstructor(fn, obj, args, node);
      return obj;
    }
    if (fn.slots.native) {
      if (!fn.slots.constructNative) throw typeError(`${fn.slots.name || 'value'} is not a constructor`, node);
      const proto = getProp(fn, 'prototype', this.callHook, fn);
      const obj = this.heap.alloc(fn.slots.instanceKind || 'object', isPawObject(proto) ? proto : this.runtime.protos.object);
      if (obj.kind === 'array') obj.elements = [];
      const frame = { name: fn.slots.name || '<anonymous>', line: node ? node.line || 0 : 0, col: node ? node.col || 0 : 0, sourceName: this.sourceName };
      this.callStack.push(frame);
      try {
        const result = fn.slots.constructNative(this.runtime, obj, args, node);
        return isPawObject(result) ? result : obj;
      } finally {
        this.callStack.pop();
      }
    }
    if (fn.slots.isArrow) throw typeError(`${fn.slots.name || 'arrow function'} is not a constructor`, node);
    const proto = getProp(fn, 'prototype', this.callHook, fn);
    const obj = this.heap.alloc('object', isPawObject(proto) ? proto : this.runtime.protos.object);
    const frame = { name: fn.slots.name || '<anonymous>', line: node ? node.line || 0 : 0, col: node ? node.col || 0 : 0, sourceName: this.sourceName };
    this.callStack.push(frame);
    let result;
    try {
      result = this.callGuestFunction(fn, obj, args, node, null);
    } finally {
      this.callStack.pop();
    }
    return isPawObject(result) ? result : obj;
  }
  evalClass(node, env, fallbackName = '') {
    const name = node.id ? node.id.name : fallbackName;
    const classEnv = env.child('block');
    let superClass = null;
    if (node.superClass) {
      superClass = this.evalExpr(node.superClass, env);
      if (superClass !== null && !isCallable(superClass)) {
        throw typeError(`Class extends value ${formatValue(superClass)} is not a constructor or null`, node);
      }
    }
    const ctor = this.heap.alloc('function', superClass || this.runtime.protos.function);
    ctor.slots.name = name;
    ctor.slots.isClass = true;
    ctor.slots.isArrow = false;
    ctor.slots.native = null;
    ctor.slots.env = classEnv;
    ctor.slots.superClass = superClass;
    ctor.slots.constructorNode = null;
    ctor.slots.instanceFields = [];
    const protoParent = superClass ? getProp(superClass, 'prototype', this.callHook, superClass) : this.runtime.protos.object;
    const proto = this.heap.alloc('object', isPawObject(protoParent) ? protoParent : this.runtime.protos.object);
    defProp(proto, 'constructor', ctor, false);
    ctor.props.set('prototype', { value: proto, writable: false, enumerable: false, configurable: false, accessor: false });
    defProp(ctor, 'name', name, false);
    if (name) classEnv.define(name, ctor, 'const');
    const staticBlocks = [];
    for (const member of node.body.body) {
      const key = member.computed ? normalizeKey(this.evalExpr(member.key, classEnv), this.callHook) : this.staticKey(member.key);
      member.resolvedKey = key;
      if (member.type === 'MethodDef' && member.kind === 'constructor') {
        ctor.slots.constructorNode = member.value;
        ctor.slots.params = member.value.params;
        continue;
      }
      if (member.type === 'MethodDef' && member.kind === 'staticBlock') {
        staticBlocks.push(member);
        continue;
      }
      if (member.type === 'FieldDef') {
        if (member.static) {
          const value = member.value ? this.evalFieldInitializer(member, classEnv, ctor, ctor) : undefined;
          setProp(ctor, key, value, this.callHook, ctor);
        } else {
          ctor.slots.instanceFields.push({ key, initializer: member.value, env: classEnv });
        }
        continue;
      }
      const target = member.static ? ctor : proto;
      const fn = this.makeFunction(member.value, classEnv, typeof key === 'string' ? key : '', target);
      if (member.kind === 'get' || member.kind === 'set') {
        const existing = target.props.get(key);
        const getter = member.kind === 'get' ? fn : existing && existing.accessor ? existing.get : undefined;
        const setter = member.kind === 'set' ? fn : existing && existing.accessor ? existing.set : undefined;
        target.props.set(key, { get: getter, set: setter, enumerable: false, configurable: true, accessor: true });
      } else {
        target.props.set(key, { value: fn, writable: true, enumerable: false, configurable: true, accessor: false });
      }
    }
    if (!ctor.slots.params) {
      ctor.slots.params = superClass && superClass.slots.params ? superClass.slots.params : [];
    }
    let arity = 0;
    for (const param of ctor.slots.params) {
      if (param.type === 'RestElement' || param.type === 'AssignmentPattern') break;
      arity += 1;
    }
    defProp(ctor, 'length', arity, false);
    for (const block of staticBlocks) {
      const fn = this.makeFunction(block.value, classEnv, '*staticBlock*', ctor);
      this.callGuestFunction(fn, ctor, [], block, null);
    }
    return ctor;
  }
  evalFieldInitializer(member, env, thisValue, homeObject) {
    const fieldEnv = new Environment('function', env);
    fieldEnv.hasThis = true;
    fieldEnv.thisValue = thisValue;
    fieldEnv.homeObject = homeObject;
    return this.evalExpr(member.value, fieldEnv);
  }
  initInstanceFields(ctor, obj) {
    if (!obj.slots.fieldsInitialized) obj.slots.fieldsInitialized = new Set();
    if (obj.slots.fieldsInitialized.has(ctor)) return;
    obj.slots.fieldsInitialized.add(ctor);
    const proto = getProp(ctor, 'prototype', this.callHook, ctor);
    for (const field of ctor.slots.instanceFields || []) {
      const value = field.initializer ? this.evalFieldInitializer({ value: field.initializer }, field.env, obj, proto) : undefined;
      setProp(obj, field.key, value, this.callHook, obj);
    }
  }
  runClassConstructor(ctor, obj, args, node) {
    const superClass = ctor.slots.superClass;
    const ctorNode = ctor.slots.constructorNode;
    const frame = { name: ctor.slots.name || '<anonymous>', line: node ? node.line || 0 : 0, col: node ? node.col || 0 : 0, sourceName: this.sourceName };
    this.callStack.push(frame);
    try {
      if (superClass) {
        if (ctorNode) {
          const fn = this.makeFunction(ctorNode, ctor.slots.env, ctor.slots.name, getProp(ctor, 'prototype', this.callHook, ctor));
          const info = {
            superClass,
            thisValue: obj,
            called: false,
            initFields: () => this.initInstanceFields(ctor, obj),
          };
          this.callGuestFunction(fn, obj, args, node, info);
          if (!info.called) {
            throw referenceError('Must call super constructor in derived class before accessing this or returning from derived constructor', node);
          }
        } else {
          if (superClass.slots.isClass) this.runClassConstructor(superClass, obj, args, node);
          else this.constructSuperNative(superClass, obj, args, node);
          this.initInstanceFields(ctor, obj);
        }
      } else {
        this.initInstanceFields(ctor, obj);
        if (ctorNode) {
          const fn = this.makeFunction(ctorNode, ctor.slots.env, ctor.slots.name, getProp(ctor, 'prototype', this.callHook, ctor));
          this.callGuestFunction(fn, obj, args, node, null);
        }
      }
    } finally {
      this.callStack.pop();
    }
  }
  constructSuperNative(superClass, obj, args, node) {
    if (superClass.slots.native && superClass.slots.constructNative) {
      const result = superClass.slots.constructNative(this.runtime, obj, args, node);
      if (isPawObject(result) && result !== obj) {
        for (const [key, desc] of result.props) obj.props.set(key, desc);
        if (result.kind === 'error') {
          obj.kind = 'error';
          obj.slots.errorName = result.slots.errorName;
          obj.slots.message = result.slots.message;
        }
        if (result.elements) obj.elements = result.elements;
        if (result.slots.entries) obj.slots.entries = result.slots.entries;
      }
      return obj;
    }
    const result = this.callGuestFunction(superClass, obj, args, node, null);
    return isPawObject(result) ? result : obj;
  }
  execModuleAst(ast, options = {}) {
    const moduleEnv = new Environment('module', this.globalEnv);
    moduleEnv.hasThis = true;
    moduleEnv.thisValue = undefined;
    moduleEnv.sourceName = options.sourceName || this.sourceName;
    this.hoistFunctionScope(ast.body, moduleEnv);
    this.declareLexicals(ast.body, moduleEnv);
    const result = this.execStatements(ast.body, moduleEnv);
    return result;
  }
  execModuleBody(record) {
    const ast = record.ast;
    this.hoistFunctionScope(ast.body, record.env);
    this.declareLexicals(ast.body, record.env);
    return this.execStatements(ast.body, record.env);
  }
}
export function createInterpreter(options = {}) {
  return new Interpreter(options);
}
