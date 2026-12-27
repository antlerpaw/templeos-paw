import { parse } from "./parser.mjs";
import { Runtime, Env, Frame } from "./runtime.mjs";
import { installStdlib } from "./stdlib.mjs";
import {
  PawArray, PawClass, PawHash, PawObject, PawProc, PawRange, PawRegexp,
  PawString, PawSymbol, ReturnSignal, BreakSignal, NextSignal, RetrySignal,
  RedoSignal, PawThrow, internSymbol, isTruthy, inspectBasic,
} from "./values.mjs";
import { PawRubyError, attachLocation } from "./errors.mjs";
export class Interpreter {
  constructor(host = {}) {
    this.host = host || {};
    this.runtime = new Runtime(this.host);
    this.filename = this.host.filename || "(pawruby)";
    this.source = "";
    this.topEnv = new Env();
    this.endBlocks = [];
    installStdlib(this.runtime, this);
    this.runtime.invokeRubyMethod = (entry, receiver, args, kwargs, block, options) => {
      return this.invokeRubyMethod(entry, receiver, args, kwargs, block, options);
    };
    this.runtime.invokeProcBody = (proc, args, kwargs, block, callerFrame) => {
      return this.invokeProcBody(proc, args, kwargs, block, callerFrame);
    };
    this.runtime.evalSource = (source, frame, filename) => {
      return this.evalSource(source, frame, filename);
    };
    this.runtime.evalNode = (node, frame) => this.evalNode(node, frame);
    this.applyHostBindings();
  }
  applyHostBindings() {
    const runtime = this.runtime;
    const globals = this.host.globals || {};
    for (const [name, value] of Object.entries(globals)) {
      const key = name.startsWith("$") ? name : `$${name}`;
      runtime.globals.set(key, runtime.fromJS(value));
    }
    const locals = this.host.locals || {};
    for (const [name, value] of Object.entries(locals)) {
      this.topEnv.define(name, runtime.fromJS(value));
    }
    const methods = this.host.methods || this.host.functions || {};
    const kernel = runtime.classes.get("Kernel");
    for (const [name, fn] of Object.entries(methods)) {
      if (typeof fn !== "function") {
        continue;
      }
      runtime.defineBuiltin(kernel, name, (ctx, self, args, kwargs, block) => {
        const jsArgs = args.map((arg) => runtime.toJS(arg));
        const jsKwargs = {};
        for (const [key, value] of kwargs.entries()) {
          jsKwargs[key] = runtime.toJS(value);
        }
        const result = fn(...jsArgs, jsKwargs, block, self);
        return runtime.fromJS(result === undefined ? null : result);
      });
    }
    const constants = this.host.constants || {};
    for (const [name, value] of Object.entries(constants)) {
      runtime.setConstant(runtime.topLevel, name, runtime.fromJS(value));
    }
  }
  topFrame() {
    const runtime = this.runtime;
    return new Frame({
      selfValue: runtime.mainObject,
      cref: runtime.topLevel,
      crefStack: [runtime.topLevel],
      env: this.topEnv,
      block: null,
      methodName: null,
      returnTarget: null,
    });
  }
  run(source, filename) {
    const previousSource = this.source;
    const previousFilename = this.filename;
    this.source = String(source);
    if (filename) {
      this.filename = filename;
    }
    try {
      const program = parse(this.source, this.filename);
      const frame = this.topFrame();
      let result = this.evalStatements(program.body, frame);
      for (const endBlock of this.endBlocks.splice(0)) {
        this.runtime.callProc(endBlock, [], new Map(), null, frame);
      }
      this.runtime.runAtExitHooks();
      return result;
    } catch (error) {
      throw this.enrichError(error);
    } finally {
      this.source = previousSource;
      this.filename = previousFilename;
    }
  }
  evalSource(source, frame, filename) {
    const previousSource = this.source;
    const previousFilename = this.filename;
    this.source = String(source);
    if (filename) {
      this.filename = filename;
    }
    try {
      const program = parse(this.source, this.filename);
      return this.evalStatements(program.body, frame || this.topFrame());
    } catch (error) {
      throw this.enrichError(error);
    } finally {
      this.source = previousSource;
      this.filename = previousFilename;
    }
  }
  enrichError(error) {
    if (error instanceof PawThrow) {
      const object = error.exceptionObject;
      const className = this.runtime.exceptionClassName(object);
      const message = this.runtime.exceptionMessage(object);
      const wrapped = new PawRubyError(message, {
        name: className,
        rubyClass: className,
        rubyObject: object,
        line: error.node ? error.node.line : null,
        column: error.node ? error.node.column : null,
        source: this.source,
        filename: this.filename,
        output: this.runtime.outputText(),
      });
      wrapped.cause = object instanceof PawObject ? object.ivars.get("@cause") || null : null;
      return wrapped;
    }
    if (error instanceof PawRubyError) {
      if (!error.source) {
        error.source = this.source;
      }
      if (error.output === null) {
        error.output = this.runtime.outputText();
      }
      return error;
    }
    if (error instanceof ReturnSignal || error instanceof BreakSignal || error instanceof NextSignal) {
      const wrapped = new PawRubyError("Invalid return/break/next outside of its target", {
        name: "LocalJumpError",
        rubyClass: "LocalJumpError",
        source: this.source,
        filename: this.filename,
        output: this.runtime.outputText(),
      });
      return wrapped;
    }
    return error;
  }
  evalStatements(statements, frame) {
    let result = null;
    for (const statement of statements) {
      result = this.evalNode(statement, frame);
    }
    return result;
  }
  evalBodyWithRescue(body, rescues, elseBody, ensureBody, frame) {
    let result = null;
    let completed = false;
    let retries = 0;
    while (true) {
      try {
        result = this.evalStatements(body, frame);
        completed = true;
        break;
      } catch (error) {
        if (error instanceof RetrySignal) {
          retries += 1;
          if (retries > 1000) {
            this.runtime.raise("RuntimeError", "retry limit exceeded");
          }
          continue;
        }
        if (!(error instanceof PawThrow) || rescues.length === 0) {
          if (ensureBody) {
            this.evalStatements(ensureBody, frame);
          }
          throw error;
        }
        const matched = this.findRescue(error.exceptionObject, rescues, frame);
        if (!matched) {
          if (ensureBody) {
            this.evalStatements(ensureBody, frame);
          }
          throw error;
        }
        try {
          if (matched.clause.variable) {
            this.assignRescueVariable(matched.clause.variable, error.exceptionObject, frame);
          }
          const previous = this.runtime.globals.get("$!");
          this.runtime.globals.set("$!", error.exceptionObject);
          try {
            result = this.evalStatements(matched.clause.body, frame);
          } finally {
            if (previous === undefined) {
              this.runtime.globals.delete("$!");
            } else {
              this.runtime.globals.set("$!", previous);
            }
          }
          completed = true;
          break;
        } catch (inner) {
          if (inner instanceof RetrySignal) {
            retries += 1;
            if (retries > 1000) {
              this.runtime.raise("RuntimeError", "retry limit exceeded");
            }
            continue;
          }
          if (ensureBody) {
            this.evalStatements(ensureBody, frame);
          }
          throw inner;
        }
      }
    }
    try {
      if (completed && elseBody) {
        result = this.evalStatements(elseBody, frame);
      }
    } finally {
      if (ensureBody) {
        const ensureResult = this.evalStatements(ensureBody, frame);
        void ensureResult;
      }
    }
    return result;
  }
  findRescue(exceptionObject, rescues, frame) {
    const standardError = this.runtime.classes.get("StandardError");
    for (const clause of rescues) {
      if (clause.classes.length === 0) {
        if (this.runtime.isKindOf(exceptionObject, standardError)) {
          return { clause };
        }
        continue;
      }
      for (const item of clause.classes) {
        const value = this.evalNode(item.expr, frame);
        const candidates = item.kind === "splat" ? this.splatToArray(value) : [value];
        for (const candidate of candidates) {
          if (candidate instanceof PawClass && this.runtime.isKindOf(exceptionObject, candidate)) {
            return { clause };
          }
          if (candidate instanceof PawClass && candidate.isModule && this.runtime.isKindOf(exceptionObject, candidate)) {
            return { clause };
          }
        }
      }
    }
    return null;
  }
  assignRescueVariable(name, value, frame) {
    if (name.startsWith("@@")) {
      this.runtime.setClassVariable(frame.cref || this.runtime.topLevel, name, value);
      return;
    }
    if (name.startsWith("@")) {
      this.setIvar(frame.selfValue, name, value);
      return;
    }
    if (name.startsWith("$")) {
      this.runtime.globals.set(name, value);
      return;
    }
    frame.env.assign(name, value);
  }
  evalNode(node, frame) {
    try {
      return this.evalNodeInner(node, frame);
    } catch (error) {
      if (error instanceof PawThrow && !error.node) {
        error.node = node;
      }
      if (error instanceof PawRubyError) {
        attachLocation(error, node, this.source, this.filename);
      }
      throw error;
    }
  }
  evalNodeInner(node, frame) {
    switch (node.type) {
      case "program":
        return this.evalStatements(node.body, frame);
      case "int":
        return node.value;
      case "float":
        return this.runtime.makeFloat(node.value);
      case "string":
        return this.runtime.makeString(this.evalParts(node.parts, frame));
      case "xstring": {
        const command = this.evalNode(node.expr, frame);
        const text = command instanceof PawString ? command.value : "";
        if (typeof this.host.shell === "function") {
          return this.runtime.makeString(String(this.host.shell(text) ?? ""));
        }
        this.runtime.raise("NotImplementedError", "backtick execution needs a host.shell function");
        return null;
      }
      case "symbol":
        return this.runtime.symbol(this.evalParts(node.parts, frame));
      case "regexp":
        return this.runtime.makeRegexp(this.evalParts(node.parts, frame), node.flags);
      case "nil":
        return null;
      case "true":
        return true;
      case "false":
        return false;
      case "self":
        return frame.selfValue;
      case "currentMethod":
        return frame.methodName ? this.runtime.symbol(frame.methodName) : null;
      case "localVar": {
        const found = frame.env.lookup(node.name);
        if (!found.found) {
          this.runtime.raise("NameError", `undefined local variable or method '${node.name}'`, node);
        }
        return found.value;
      }
      case "ivar":
        return this.getIvar(frame.selfValue, node.name);
      case "cvar":
        return this.runtime.getClassVariable(this.classVariableContext(frame), node.name);
      case "gvar":
        return this.getGlobal(node.name, frame);
      case "const":
        return this.evalConstant(node, frame);
      case "constPath": {
        const scope = this.evalNode(node.scope, frame);
        return this.evalScopedConstant(scope, node.name, node, frame);
      }
      case "arrayLiteral":
        return this.evalArrayLiteral(node, frame);
      case "hashLiteral":
        return this.evalHashLiteral(node, frame);
      case "range": {
        const begin = node.begin ? this.evalNode(node.begin, frame) : null;
        const end = node.end ? this.evalNode(node.end, frame) : null;
        return this.runtime.makeRange(begin, end, node.excludeEnd);
      }
      case "splatExpr": {
        const value = this.evalNode(node.expr, frame);
        const items = this.splatToArray(value);
        return this.runtime.makeArray(items);
      }
      case "beginExpr":
        return this.evalStatements(node.body, frame);
      case "beginBlock": {
        const proc = this.makeBlockProc({ params: emptyBlockParams(), body: node.body }, frame, false);
        return this.runtime.callProc(proc, [], new Map(), null, frame);
      }
      case "endBlock": {
        const proc = this.makeBlockProc({ params: emptyBlockParams(), body: node.body }, frame, false);
        this.endBlocks.push(proc);
        return null;
      }
      case "assign":
        return this.evalAssign(node, frame);
      case "opAssign":
        return this.evalOpAssign(node, frame);
      case "multipleAssign":
        return this.evalMultipleAssign(node, frame);
      case "binary":
        return this.evalBinary(node, frame);
      case "logical":
        return this.evalLogical(node, frame);
      case "unary":
        return this.evalUnary(node, frame);
      case "ternary": {
        const condition = this.evalNode(node.condition, frame);
        if (isTruthy(condition)) {
          return this.evalNode(node.thenExpr, frame);
        }
        return this.evalNode(node.elseExpr, frame);
      }
      case "if":
        return this.evalIf(node, frame, false);
      case "unless":
        return this.evalIf(node, frame, true);
      case "while":
        return this.evalWhile(node, frame, false);
      case "until":
        return this.evalWhile(node, frame, true);
      case "for":
        return this.evalFor(node, frame);
      case "case":
        return this.evalCase(node, frame);
      case "beginRescue":
        return this.evalBodyWithRescue(node.body, node.rescues, node.elseBody, node.ensureBody, frame);
      case "modifierRescue": {
        try {
          return this.evalNode(node.expr, frame);
        } catch (error) {
          if (error instanceof PawThrow) {
            const standardError = this.runtime.classes.get("StandardError");
            if (this.runtime.isKindOf(error.exceptionObject, standardError)) {
              return this.evalNode(node.fallback, frame);
            }
          }
          throw error;
        }
      }
      case "call":
      case "safeCall":
        return this.evalCall(node, frame);
      case "index": {
        const receiver = this.evalNode(node.receiver, frame);
        const evaluated = this.evalArguments(node.args, node.kwargs, frame);
        return this.runtime.callMethod(receiver, "[]", evaluated.args, evaluated.kwargs, null, {
          frame,
          node,
          explicitReceiver: true,
        });
      }
      case "superCall":
        return this.evalSuper(node, frame);
      case "yield": {
        if (!frame.block) {
          this.runtime.raise("LocalJumpError", "no block given (yield)", node);
        }
        const evaluated = this.evalArguments(node.args, node.kwargs, frame);
        return this.runtime.callProc(frame.block, evaluated.args, evaluated.kwargs, null, frame);
      }
      case "return": {
        const value = this.evalFlowValues(node.values, frame);
        throw new ReturnSignal(value, frame.returnTarget);
      }
      case "break": {
        const value = this.evalFlowValues(node.values, frame);
        throw new BreakSignal(value);
      }
      case "next": {
        const value = this.evalFlowValues(node.values, frame);
        throw new NextSignal(value);
      }
      case "redo":
        throw new RedoSignal();
      case "retry":
        throw new RetrySignal();
      case "lambda":
        return this.makeBlockProc(node, frame, true);
      case "def":
        return this.evalDef(node, frame);
      case "classDef":
      case "moduleDef":
        return this.evalClassDef(node, frame);
      case "alias":
        return this.evalAlias(node, frame);
      case "undef":
        return this.evalUndef(node, frame);
      case "defined":
        return this.evalDefined(node, frame);
      case "patternMatch": {
        const value = this.evalNode(node.expr, frame);
        const matched = this.matchPattern(node.pattern, value, frame);
        if (!matched && node.raiseOnFail) {
          this.runtime.raise("NoMatchingPatternError", `${this.runtime.inspect(value)}: ${this.runtime.inspect(value)} does not match pattern`, node);
        }
        return matched;
      }
      default:
        this.runtime.raise("RuntimeError", `unknown AST node ${node.type}`, node);
        return null;
    }
  }
  evalParts(parts, frame) {
    let out = "";
    for (const part of parts) {
      if (part.kind === "text") {
        out += part.value;
      } else {
        const value = this.evalNode(part.expr, frame);
        out += this.runtime.toString(value);
      }
    }
    return out;
  }
  getIvar(receiver, name) {
    if (receiver && typeof receiver === "object" && receiver.ivars) {
      if (receiver.ivars.has(name)) {
        return receiver.ivars.get(name);
      }
    }
    return null;
  }
  setIvar(receiver, name, value) {
    if (!receiver || typeof receiver !== "object" || !receiver.ivars) {
      this.runtime.raise("FrozenError", `can't modify frozen ${this.runtime.typeName(receiver)}`);
    }
    this.runtime.checkFrozen(receiver);
    receiver.ivars.set(name, value);
    return value;
  }
  classVariableContext(frame) {
    if (frame.selfValue instanceof PawClass) {
      return frame.selfValue;
    }
    if (frame.cref) {
      return frame.cref;
    }
    return this.runtime.classOf(frame.selfValue);
  }
  getGlobal(name, frame) {
    if (name === "$~") {
      return frame.matchData || null;
    }
    if (/^\$[1-9]$/.test(name)) {
      const match = frame.matchData;
      if (!match) {
        return null;
      }
      return match.group(Number(name.slice(1)));
    }
    if (name === "$&") {
      return frame.matchData ? frame.matchData.group(0) : null;
    }
    if (name === "$`") {
      return frame.matchData ? this.runtime.makeString(frame.matchData.preMatch()) : null;
    }
    if (name === "$'") {
      return frame.matchData ? this.runtime.makeString(frame.matchData.postMatch()) : null;
    }
    if (name === "$+") {
      if (!frame.matchData) {
        return null;
      }
      const captures = frame.matchData.captures();
      for (let i = captures.length - 1; i >= 0; i -= 1) {
        if (captures[i] !== null) {
          return captures[i];
        }
      }
      return null;
    }
    if (this.runtime.globals.has(name)) {
      return this.runtime.globals.get(name);
    }
    return null;
  }
  evalConstant(node, frame) {
    if (node.name === "BasicObject" || node.name === "Object") {
      const direct = this.runtime.classes.get(node.name);
      if (direct && node.scope === "top") {
        return direct;
      }
    }
    const found = this.runtime.constantLookup(node.name, frame.crefStack, node.scope);
    if (found.found) {
      return found.value;
    }
    const cref = frame.cref || this.runtime.topLevel;
    if (this.runtime.hasMethod(cref, "const_missing", true)) {
      const missing = this.runtime.lookupMethod(cref, "const_missing");
      if (missing && !(missing.owner && missing.owner.name === "Module" && missing.entry.kind === "builtin")) {
        return this.runtime.callMethod(cref, "const_missing", [this.runtime.symbol(node.name)], new Map(), null, {
          frame,
          bypassVisibility: true,
        });
      }
    }
    this.runtime.raise("NameError", `uninitialized constant ${node.name}`, node);
    return null;
  }
  evalScopedConstant(scope, name, node, frame) {
    if (!(scope instanceof PawClass)) {
      this.runtime.raise("TypeError", `${this.runtime.inspect(scope)} is not a class/module`, node);
    }
    const found = this.runtime.constantInClass(scope, name, true);
    if (found.found) {
      return found.value;
    }
    if (scope === this.runtime.topLevel) {
      const top = this.runtime.constantLookup(name, [scope], null);
      if (top.found) {
        return top.value;
      }
    }
    const missing = this.runtime.lookupMethod(scope, "const_missing");
    if (missing && !(missing.owner && missing.owner.name === "Module" && missing.entry.kind === "builtin")) {
      return this.runtime.callMethod(scope, "const_missing", [this.runtime.symbol(name)], new Map(), null, {
        frame,
        bypassVisibility: true,
      });
    }
    const prefix = scope.name ? `${scope.name}::` : "";
    this.runtime.raise("NameError", `uninitialized constant ${prefix}${name}`, node);
    return null;
  }
  evalArrayLiteral(node, frame) {
    const items = [];
    for (const element of node.elements) {
      const value = this.evalNode(element.expr, frame);
      if (element.kind === "splat") {
        items.push(...this.splatToArray(value));
      } else {
        items.push(value);
      }
    }
    return this.runtime.makeArray(items);
  }
  evalHashLiteral(node, frame) {
    const hash = this.runtime.makeHash();
    for (const pair of node.pairs) {
      if (pair.kind === "splat") {
        const value = this.evalNode(pair.expr, frame);
        if (value === null) {
          continue;
        }
        if (!(value instanceof PawHash)) {
          const converted = this.runtime.tryConvert(value, "to_hash");
          if (!(converted instanceof PawHash)) {
            this.runtime.raise("TypeError", `no implicit conversion of ${this.runtime.typeName(value)} into Hash`, node);
          }
          for (const [key, item] of converted.pairs()) {
            hash.set(key, item);
          }
          continue;
        }
        for (const [key, item] of value.pairs()) {
          hash.set(key, item);
        }
        continue;
      }
      const key = this.evalNode(pair.key, frame);
      const value = this.evalNode(pair.value, frame);
      hash.set(key, value);
    }
    return hash;
  }
  splatToArray(value) {
    if (value === null || value === undefined) {
      return [];
    }
    if (value instanceof PawArray) {
      return [...value.items];
    }
    const converted = this.runtime.tryConvert(value, "to_ary");
    if (converted instanceof PawArray) {
      return [...converted.items];
    }
    return [value];
  }
  evalAssign(node, frame) {
    if (node.target.type === "localVar") {
      const value = this.evalNode(node.value, frame);
      frame.env.assign(node.target.name, value);
      return value;
    }
    const value = this.evalNode(node.value, frame);
    return this.assignTarget(node.target, value, frame, node);
  }
  assignTarget(target, value, frame, node) {
    switch (target.type) {
      case "localVar":
        frame.env.assign(target.name, value);
        return value;
      case "ivar":
        return this.setIvar(frame.selfValue, target.name, value);
      case "cvar":
        return this.runtime.setClassVariable(this.classVariableContext(frame), target.name, value);
      case "gvar":
        this.runtime.globals.set(target.name, value);
        return value;
      case "const": {
        const scope = target.scope === "top" ? this.runtime.topLevel : (frame.cref || this.runtime.topLevel);
        return this.runtime.setConstant(scope, target.name, value);
      }
      case "constPath": {
        const scope = this.evalNode(target.scope, frame);
        if (!(scope instanceof PawClass)) {
          this.runtime.raise("TypeError", `${this.runtime.inspect(scope)} is not a class/module`, node);
        }
        return this.runtime.setConstant(scope, target.name, value);
      }
      case "index": {
        const receiver = this.evalNode(target.receiver, frame);
        const evaluated = this.evalArguments(target.args, target.kwargs, frame);
        this.runtime.callMethod(receiver, "[]=", [...evaluated.args, value], evaluated.kwargs, null, {
          frame,
          node,
          explicitReceiver: true,
          bypassVisibility: true,
        });
        return value;
      }
      case "call":
      case "safeCall": {
        if (target.receiver) {
          const receiver = this.evalNode(target.receiver, frame);
          if (target.type === "safeCall" && receiver === null) {
            return value;
          }
          this.runtime.callMethod(receiver, `${target.name}=`, [value], new Map(), null, {
            frame,
            node,
            explicitReceiver: true,
            bypassVisibility: true,
          });
          return value;
        }
        this.runtime.callMethod(frame.selfValue, `${target.name}=`, [value], new Map(), null, {
          frame,
          node,
          bypassVisibility: true,
        });
        return value;
      }
      case "destructureTarget": {
        const items = this.splatToArray(value);
        this.assignMultipleTargets(target.targets, target.splatIndex, items, frame, node);
        return value;
      }
      default:
        this.runtime.raise("RuntimeError", `invalid assignment target ${target.type}`, node);
        return null;
    }
  }
  readTarget(target, frame, node) {
    switch (target.type) {
      case "localVar": {
        const found = frame.env.lookup(target.name);
        return found.found ? found.value : null;
      }
      case "ivar":
        return this.getIvar(frame.selfValue, target.name);
      case "cvar":
        try {
          return this.runtime.getClassVariable(this.classVariableContext(frame), target.name);
        } catch (error) {
          if (error instanceof PawThrow) return null;
          throw error;
        }
      case "gvar":
        return this.getGlobal(target.name, frame);
      case "const":
        return this.evalConstant(target, frame);
      case "constPath": {
        const scope = this.evalNode(target.scope, frame);
        return this.evalScopedConstant(scope, target.name, node, frame);
      }
      case "index": {
        const receiver = this.evalNode(target.receiver, frame);
        const evaluated = this.evalArguments(target.args, target.kwargs, frame);
        return this.runtime.callMethod(receiver, "[]", evaluated.args, evaluated.kwargs, null, {
          frame,
          node,
          explicitReceiver: true,
        });
      }
      case "call":
      case "safeCall": {
        const receiver = target.receiver ? this.evalNode(target.receiver, frame) : frame.selfValue;
        if (target.type === "safeCall" && receiver === null) {
          return null;
        }
        return this.runtime.callMethod(receiver, target.name, [], new Map(), null, {
          frame,
          node,
          explicitReceiver: Boolean(target.receiver),
        });
      }
      default:
        return this.evalNode(target, frame);
    }
  }
  evalOpAssign(node, frame) {
    const op = node.op;
    if (op === "||=") {
      const current = this.readTarget(node.target, frame, node);
      if (isTruthy(current)) {
        return current;
      }
      const value = this.evalNode(node.value, frame);
      return this.assignTarget(node.target, value, frame, node);
    }
    if (op === "&&=") {
      const current = this.readTarget(node.target, frame, node);
      if (!isTruthy(current)) {
        return current;
      }
      const value = this.evalNode(node.value, frame);
      return this.assignTarget(node.target, value, frame, node);
    }
    const binaryOp = op.slice(0, -1);
    const current = this.readTarget(node.target, frame, node);
    const right = this.evalNode(node.value, frame);
    const result = this.applyBinary(binaryOp, current, right, frame, node);
    return this.assignTarget(node.target, result, frame, node);
  }
  evalMultipleAssign(node, frame) {
    let values = [];
    for (const item of node.values) {
      const value = this.evalNode(item.expr, frame);
      if (item.kind === "splat") {
        values.push(...this.splatToArray(value));
      } else {
        values.push(value);
      }
    }
    if (node.values.length === 1 && node.values[0].kind === "value") {
      const single = values[0];
      if (single instanceof PawArray) {
        values = [...single.items];
      } else {
        const converted = this.runtime.tryConvert(single, "to_ary");
        if (converted instanceof PawArray) {
          values = [...converted.items];
        }
      }
    }
    this.assignMultipleTargets(node.targets, node.splatIndex, values, frame, node);
    return this.runtime.makeArray(values);
  }
  assignMultipleTargets(targets, splatIndex, values, frame, node) {
    if (splatIndex === -1) {
      for (let i = 0; i < targets.length; i += 1) {
        const value = i < values.length ? values[i] : null;
        this.assignTarget(targets[i], value, frame, node);
      }
      return;
    }
    const before = splatIndex;
    const after = targets.length - splatIndex - 1;
    for (let i = 0; i < before; i += 1) {
      this.assignTarget(targets[i], i < values.length ? values[i] : null, frame, node);
    }
    const middleEnd = Math.max(before, values.length - after);
    const middle = values.slice(before, middleEnd);
    const splatTarget = targets[splatIndex];
    if (splatTarget.type !== "splatTarget") {
      this.assignTarget(splatTarget, this.runtime.makeArray(middle), frame, node);
    }
    for (let i = 0; i < after; i += 1) {
      const targetIndex = splatIndex + 1 + i;
      const valueIndex = middleEnd + i;
      this.assignTarget(targets[targetIndex], valueIndex < values.length ? values[valueIndex] : null, frame, node);
    }
  }
  evalBinary(node, frame) {
    const left = this.evalNode(node.left, frame);
    const right = this.evalNode(node.right, frame);
    return this.applyBinary(node.op, left, right, frame, node);
  }
  applyBinary(op, left, right, frame, node) {
    if (op === "=~" || op === "!~") {
      const result = this.runtime.callMethod(left, "=~", [right], new Map(), null, {
        frame,
        node,
        explicitReceiver: true,
        bypassVisibility: true,
      });
      if (op === "=~") {
        return result;
      }
      return !isTruthy(result);
    }
    if (op === "!=") {
      const equal = this.runtime.callMethod(left, "==", [right], new Map(), null, {
        frame,
        node,
        explicitReceiver: true,
        bypassVisibility: true,
      });
      return !isTruthy(equal);
    }
    return this.runtime.callMethod(left, op, [right], new Map(), null, {
      frame,
      node,
      explicitReceiver: true,
      bypassVisibility: true,
    });
  }
  evalLogical(node, frame) {
    const left = this.evalNode(node.left, frame);
    if (node.op === "&&" || node.op === "and") {
      if (!isTruthy(left)) {
        return left;
      }
      return this.evalNode(node.right, frame);
    }
    if (isTruthy(left)) {
      return left;
    }
    return this.evalNode(node.right, frame);
  }
  evalUnary(node, frame) {
    if (node.op === "!" || node.op === "not") {
      const value = this.evalNode(node.expr, frame);
      return !isTruthy(value);
    }
    const value = this.evalNode(node.expr, frame);
    const methodName = node.op === "-" ? "-@" : node.op === "+" ? "+@" : node.op;
    const found = this.runtime.lookupMethod(value, methodName);
    if (found) {
      return this.runtime.callMethod(value, methodName, [], new Map(), null, {
        frame,
        node,
        bypassVisibility: true,
      });
    }
    if (node.op === "~" && typeof value === "number") {
      return ~value;
    }
    return this.runtime.callMethod(value, methodName, [], new Map(), null, {
      frame,
      node,
      bypassVisibility: true,
    });
  }
  evalIf(node, frame, isUnless) {
    let condition = this.evalNode(node.condition, frame);
    if (isUnless) {
      condition = !isTruthy(condition);
    }
    if (isTruthy(condition)) {
      return this.evalStatements(node.thenBody, frame);
    }
    for (const clause of node.elsifClauses) {
      const clauseCondition = this.evalNode(clause.condition, frame);
      if (isTruthy(clauseCondition)) {
        return this.evalStatements(clause.body, frame);
      }
    }
    if (node.elseBody) {
      return this.evalStatements(node.elseBody, frame);
    }
    return null;
  }
  evalWhile(node, frame, isUntil) {
    let result = null;
    if (node.post) {
      while (true) {
        try {
          result = this.evalStatements(node.body, frame);
        } catch (error) {
          if (error instanceof BreakSignal) {
            return error.value;
          }
          if (error instanceof NextSignal) {
            result = error.value;
          } else if (error instanceof RedoSignal) {
            continue;
          } else {
            throw error;
          }
        }
        let condition = this.evalNode(node.condition, frame);
        if (isUntil) condition = !isTruthy(condition);
        if (!isTruthy(condition)) {
          break;
        }
      }
      return null;
    }
    while (true) {
      let condition = this.evalNode(node.condition, frame);
      if (isUntil) condition = !isTruthy(condition);
      if (!isTruthy(condition)) {
        break;
      }
      try {
        result = this.evalStatements(node.body, frame);
      } catch (error) {
        if (error instanceof BreakSignal) {
          return error.value;
        }
        if (error instanceof NextSignal) {
          result = error.value;
          continue;
        }
        if (error instanceof RedoSignal) {
          continue;
        }
        throw error;
      }
    }
    void result;
    return null;
  }
  evalFor(node, frame) {
    const collection = this.evalNode(node.collection, frame);
    const params = {
      required: node.variables.length === 1 ? [node.variables[0]] : [{ destructure: true, names: node.variables }],
      optional: [],
      rest: null,
      post: [],
      keywords: [],
      keywordRest: null,
      block: null,
      noKeywords: false,
    };
    const proc = this.makeBlockProc({ params, body: node.body }, frame, false);
    proc.env = frame.env;
    try {
      return this.runtime.callMethod(collection, "each", [], new Map(), proc, {
        frame,
        node,
        explicitReceiver: true,
      });
    } catch (error) {
      if (error instanceof BreakSignal) {
        return error.value;
      }
      throw error;
    }
  }
  evalCase(node, frame) {
    const subject = node.subject ? this.evalNode(node.subject, frame) : null;
    for (const clause of node.clauses) {
      if (clause.pattern) {
        if (this.matchPattern(clause.pattern, subject, frame)) {
          let guardOk = true;
          if (clause.guard) {
            const guardValue = this.evalNode(clause.guard, frame);
            guardOk = clause.guardUnless ? !isTruthy(guardValue) : isTruthy(guardValue);
          }
          if (guardOk) {
            return this.evalStatements(clause.body, frame);
          }
        }
        continue;
      }
      for (const item of clause.values) {
        const value = this.evalNode(item.expr, frame);
        const candidates = item.kind === "splat" ? this.splatToArray(value) : [value];
        for (const candidate of candidates) {
          const matched = node.subject
            ? this.runtime.caseEquals(candidate, subject)
            : isTruthy(candidate);
          if (matched) {
            return this.evalStatements(clause.body, frame);
          }
        }
      }
    }
    if (node.elseBody) {
      return this.evalStatements(node.elseBody, frame);
    }
    return null;
  }

  matchPattern(pattern, value, frame) {
    switch (pattern.type) {
      case "patternWildcard":
        return true;
      case "patternBinding":
        frame.env.assign(pattern.name, value);
        return true;
      case "patternValue": {
        const expected = this.evalNode(pattern.expr, frame);
        return this.runtime.caseEquals(expected, value);
      }
      case "patternPin": {
        const expected = this.evalNode(pattern.expr, frame);
        return this.runtime.equals(expected, value);
      }
      case "patternAlt": {
        for (const alternative of pattern.alternatives) {
          const snapshot = new Map(frame.env.vars);
          if (this.matchPattern(alternative, value, frame)) {
            return true;
          }
          frame.env.vars = snapshot;
        }
        return false;
      }
      case "patternArray": {
        const items = this.deconstructValue(value, frame);
        if (items === null) return false;
        if (pattern.rest === null && items.length !== pattern.elements.length) return false;
        if (items.length < pattern.elements.length) return false;
        for (let i = 0; i < pattern.elements.length; i += 1) {
          if (!this.matchPattern(pattern.elements[i], items[i], frame)) return false;
        }
        if (pattern.rest && pattern.rest !== "*" && pattern.rest !== "...") {
          frame.env.assign(pattern.rest, this.runtime.makeArray(items.slice(pattern.elements.length)));
        }
        return true;
      }
      case "patternHash": {
        const hash = this.deconstructKeysValue(value, pattern, frame);
        if (hash === null) return false;
        const matchedKeys = new Set();
        for (const pair of pattern.pairs) {
          const key = this.runtime.symbol(pair.key);
          const entry = hash.getEntry(key);
          if (!entry) return false;
          matchedKeys.add(pair.key);
          if (!this.matchPattern(pair.pattern, entry.value, frame)) return false;
        }
        if (pattern.rest === "**nil") {
          for (const key of hash.keys()) {
            const name = key instanceof PawSymbol ? key.name : null;
            if (!matchedKeys.has(name)) return false;
          }
        } else if (pattern.rest && pattern.rest !== "**") {
          const restHash = this.runtime.makeHash();
          for (const [key, item] of hash.pairs()) {
            const name = key instanceof PawSymbol ? key.name : null;
            if (!matchedKeys.has(name)) restHash.set(key, item);
          }
          frame.env.assign(pattern.rest, restHash);
        }
        return true;
      }
      case "patternClass": {
        const klass = this.evalNode(pattern.classExpr, frame);
        if (klass instanceof PawClass && !this.runtime.isKindOf(value, klass)) {
          return false;
        }
        if (pattern.hashPattern) {
          return this.matchPattern(pattern.hashPattern, value, frame);
        }
        const items = this.deconstructValue(value, frame);
        if (items === null) return false;
        if (items.length < pattern.elements.length) return false;
        for (let i = 0; i < pattern.elements.length; i += 1) {
          if (!this.matchPattern(pattern.elements[i], items[i], frame)) return false;
        }
        return true;
      }
      default:
        return false;
    }
  }
  deconstructValue(value, frame) {
    if (value instanceof PawArray) return value.items;
    const found = this.runtime.lookupMethod(value, "deconstruct");
    if (found) {
      const result = this.runtime.callMethod(value, "deconstruct", [], new Map(), null, {
        frame,
        bypassVisibility: true,
      });
      if (result instanceof PawArray) return result.items;
    }
    return null;
  }
  deconstructKeysValue(value, pattern, frame) {
    if (value instanceof PawHash) return value;
    const found = this.runtime.lookupMethod(value, "deconstruct_keys");
    if (found) {
      const keys = pattern.pairs.map((pair) => this.runtime.symbol(pair.key));
      const result = this.runtime.callMethod(value, "deconstruct_keys", [this.runtime.makeArray(keys)], new Map(), null, {
        frame,
        bypassVisibility: true,
      });
      if (result instanceof PawHash) return result;
    }
    return null;
  }
  evalArguments(argNodes, kwargNodes, frame) {
    const args = [];
    const kwargs = new Map();
    let forwardBlock = null;
    for (const item of argNodes) {
      if (item.kind === "anonSplat") {
        const forward = frame.forwardArgs || { args: frame.args };
        args.push(...forward.args);
      } else if (item.kind === "anonKwSplat") {
        const forward = frame.forwardArgs || { kwargs: frame.kwargs };
        for (const [key, entryValue] of forward.kwargs.entries()) {
          kwargs.set(key, entryValue);
        }
      } else if (item.kind === "forwardAll") {
        const forward = frame.forwardArgs || { args: frame.args, kwargs: frame.kwargs };
        args.push(...forward.args);
        for (const [key, entryValue] of forward.kwargs.entries()) {
          kwargs.set(key, entryValue);
        }
        forwardBlock = forward.block || frame.block || null;
      } else if (item.kind === "splat") {
        const value = this.evalNode(item.expr, frame);
        args.push(...this.splatToArray(value));
      } else if (item.kind === "kwSplat") {
        const value = this.evalNode(item.expr, frame);
        if (value !== null) {
          const hash = value instanceof PawHash ? value : this.runtime.tryConvert(value, "to_hash");
          if (!(hash instanceof PawHash)) {
            this.runtime.raise("TypeError", `no implicit conversion of ${this.runtime.typeName(value)} into Hash`);
          }
          for (const [key, entryValue] of hash.pairs()) {
            const name = key instanceof PawSymbol ? key.name : this.runtime.toString(key);
            kwargs.set(name, entryValue);
          }
        }
      } else if (item.kind === "kwSplatNil") {
        kwargs.clear();
      } else {
        args.push(this.evalNode(item.expr, frame));
      }
    }
    for (const item of kwargNodes) {
      kwargs.set(item.name, this.evalNode(item.expr, frame));
    }
    return { args, kwargs, forwardBlock };
  }
  evalCall(node, frame) {
    let receiver;
    let explicitReceiver = Boolean(node.explicitReceiver);
    if (node.receiver) {
      receiver = this.evalNode(node.receiver, frame);
    } else {
      receiver = frame.selfValue;
      explicitReceiver = false;
      if (node.bare) {
        const found = frame.env.lookup(node.name);
        if (found.found) {
          return found.value;
        }
        if (/^_[1-9]$/.test(node.name) && frame.numberedArgs) {
          const index = Number(node.name.slice(1)) - 1;
          return index < frame.numberedArgs.length ? frame.numberedArgs[index] : null;
        }
        if (node.name === "it" && frame.numberedArgs) {
          return frame.numberedArgs.length > 0 ? frame.numberedArgs[0] : null;
        }
      }
      if (frame.singletonContext && frame.cref) {
        const found = this.runtime.lookupMethod(frame.cref, node.name);
        if (found && found.owner && found.owner.name === "Module") {
          receiver = frame.cref;
        }
      }
    }
    if (node.type === "safeCall" && receiver === null) {
      return null;
    }
    const evaluated = this.evalArguments(node.args, node.kwargs, frame);
    let block = evaluated.forwardBlock || null;
    if (node.block) {
      block = this.makeBlockProc(node.block, frame, false);
    }
    if (node.blockPass) {
      if (node.blockPass.type === "anonBlockPass") {
        block = frame.forwardArgs ? frame.forwardArgs.block : frame.block;
      } else {
        const passed = this.evalNode(node.blockPass, frame);
        block = this.blockPassToProc(passed, frame, node);
      }
    }
    return this.runtime.callMethod(receiver, node.name, evaluated.args, evaluated.kwargs, block, {
      frame,
      node,
      explicitReceiver,
    });
  }
  blockPassToProc(value, frame, node) {
    if (value === null) {
      return null;
    }
    if (value instanceof PawProc) {
      return value;
    }
    if (value instanceof PawSymbol) {
      const name = value.name;
      const proc = this.runtime.makeProc({
        isLambda: true,
        selfValue: frame.selfValue,
        builtin: (ctx, args, kwargs, block) => {
          if (args.length === 0) {
            this.runtime.raise("ArgumentError", "no receiver given for symbol to proc", node);
          }
          const [receiver, ...rest] = args;
          return this.runtime.callMethod(receiver, name, rest, kwargs, block, {
            frame,
            node,
            bypassVisibility: true,
          });
        },
      });
      return proc;
    }
    const converted = this.runtime.tryConvert(value, "to_proc");
    if (converted instanceof PawProc) {
      return converted;
    }
    this.runtime.raise("TypeError", `wrong argument type ${this.runtime.typeName(value)} (expected Proc)`, node);
    return null;
  }
  evalSuper(node, frame) {
    if (!frame.methodName) {
      this.runtime.raise("RuntimeError", "super called outside of method", node);
    }
    let args;
    let kwargs;
    let block;
    if (node.args === null) {
      args = [...frame.args];
      kwargs = new Map(frame.kwargs);
      block = frame.block;
    } else {
      const evaluated = this.evalArguments(node.args, node.kwargs, frame);
      args = evaluated.args;
      kwargs = evaluated.kwargs;
      block = frame.block;
    }
    if (node.block) {
      block = this.makeBlockProc(node.block, frame, false);
    }
    if (node.blockPass) {
      block = this.blockPassToProc(this.evalNode(node.blockPass, frame), frame, node);
    }
    const afterClass = frame.definedClass;
    const found = this.runtime.lookupMethod(frame.selfValue, frame.methodName, afterClass);
    if (!found) {
      this.runtime.raise("NoMethodError", `super: no superclass method '${frame.methodName}' for ${this.runtime.inspect(frame.selfValue)}`, node);
    }
    return this.runtime.callMethod(frame.selfValue, frame.methodName, args, kwargs, block, {
      frame,
      node,
      bypassVisibility: true,
      afterClass,
    });
  }
  evalFlowValues(values, frame) {
    if (!values || values.length === 0) {
      return null;
    }
    const evaluated = [];
    for (const item of values) {
      const value = this.evalNode(item.expr, frame);
      if (item.kind === "splat") {
        evaluated.push(...this.splatToArray(value));
      } else {
        evaluated.push(value);
      }
    }
    if (evaluated.length === 1) {
      return evaluated[0];
    }
    return this.runtime.makeArray(evaluated);
  }
  makeBlockProc(blockNode, frame, isLambda) {
    const proc = this.runtime.makeProc({
      params: blockNode.params,
      body: blockNode.body,
      env: frame.env,
      selfValue: frame.selfValue,
      cref: frame.cref,
      crefStack: frame.crefStack,
      isLambda,
      sourceLocation: [blockNode.line, blockNode.column],
    });
    proc.returnTarget = frame.returnTarget;
    proc.capturedBlock = frame.block;
    proc.capturedMethodName = frame.methodName;
    proc.capturedDefinedClass = frame.definedClass;
    return proc;
  }
  evalDef(node, frame) {
    let owner;
    let visibility;
    if (node.receiver) {
      const receiver = this.evalNode(node.receiver, frame);
      owner = this.runtime.singletonClassOf(receiver);
      if (!owner) {
        this.runtime.raise("TypeError", `can't define singleton method for ${this.runtime.typeName(receiver)}`, node);
      }
      visibility = "public";
    } else if (frame.singletonContext && frame.cref) {
      owner = frame.cref;
      visibility = frame.defaultVisibility;
    } else {
      owner = frame.cref || this.runtime.topLevel;
      visibility = frame.defaultVisibility;
      if (owner === this.runtime.topLevel) {
        visibility = "private";
        owner = this.runtime.classes.get("Object");
      }
    }
    const body = this.wrapDefBody(node);
    this.runtime.defineRubyMethod(
      owner,
      node.name,
      node.params,
      body,
      frame.env,
      frame.cref,
      frame.crefStack,
      visibility,
      node,
    );
    const hookTarget = node.receiver ? this.evalNode(node.receiver, frame) : (frame.cref || this.runtime.topLevel);
    const hookName = node.receiver ? "singleton_method_added" : "method_added";
    const hook = this.runtime.lookupMethod(hookTarget, hookName);
    if (hook && !(hook.owner && hook.owner.name === "Module" && hook.entry.kind === "builtin")
      && !(hook.owner && hook.owner.name === "BasicObject" && hook.entry.kind === "builtin")) {
      try {
        this.runtime.callMethod(hookTarget, hookName, [this.runtime.symbol(node.name)], new Map(), null, {
          frame,
          bypassVisibility: true,
        });
      } catch (error) {
        if (!(error instanceof PawThrow)) {
          throw error;
        }
        throw error;
      }
    }
    return this.runtime.symbol(node.name);
  }
  wrapDefBody(node) {
    if (node.rescues.length === 0 && !node.elseBody && !node.ensureBody) {
      return node.body;
    }
    return [{
      type: "beginRescue",
      line: node.line,
      column: node.column,
      body: node.body,
      rescues: node.rescues,
      elseBody: node.elseBody,
      ensureBody: node.ensureBody,
    }];
  }
  evalClassDef(node, frame) {
    const runtime = this.runtime;
    let klass;
    let singletonContext = false;
    if (node.singletonTarget) {
      const target = this.evalNode(node.singletonTarget, frame);
      klass = runtime.singletonClassOf(target);
      if (!klass) {
        runtime.raise("TypeError", `can't define singleton class for ${runtime.typeName(target)}`, node);
      }
      singletonContext = true;
      const bodyFrame = frame.derive({
        selfValue: target,
        cref: klass,
        crefStack: [klass, ...frame.crefStack],
        env: new Env(frame.env),
        defaultVisibility: "public",
        singletonContext,
      });
      const result = this.evalBodyWithRescue(node.body, node.rescues, node.elseBody, node.ensureBody, bodyFrame);
      return result;
    }
    const isModule = node.type === "moduleDef";
    const path = node.namePath;
    let scope;
    let name;
    if (path.type === "constPath") {
      scope = this.evalNode(path.scope, frame);
      name = path.name;
      if (!(scope instanceof PawClass)) {
        runtime.raise("TypeError", `${runtime.inspect(scope)} is not a class/module`, node);
      }
    } else {
      name = path.name;
      scope = path.scope === "top" ? runtime.topLevel : (frame.cref || runtime.topLevel);
    }
    const existing = scope.constants.get(name);
    if (existing instanceof PawClass) {
      if (existing.isModule !== isModule) {
        runtime.raise("TypeError", `${name} is not a ${isModule ? "module" : "class"}`, node);
      }
      if (node.superclass) {
        const superclass = this.evalNode(node.superclass, frame);
        if (existing.superclass && superclass !== existing.superclass) {
          runtime.raise("TypeError", `superclass mismatch for class ${name}`, node);
        }
      }
      klass = existing;
    } else if (existing !== undefined) {
      runtime.raise("TypeError", `${name} is not a class/module`, node);
    } else {
      let superclass = null;
      if (!isModule) {
        if (node.superclass) {
          superclass = this.evalNode(node.superclass, frame);
          if (!(superclass instanceof PawClass) || superclass.isModule) {
            runtime.raise("TypeError", `superclass must be a Class (${runtime.typeName(superclass)} given)`, node);
          }
        } else {
          superclass = runtime.classes.get("Object");
        }
      }
      klass = new PawClass(null, superclass, isModule);
      klass.klass = isModule ? runtime.classes.get("Module") : runtime.classes.get("Class");
      runtime.setConstant(scope, name, klass);
      if (!isModule && superclass) {
        const inherited = runtime.lookupMethod(superclass, "inherited");
        if (inherited && !(inherited.owner && inherited.owner.name === "Class" && inherited.entry.kind === "builtin")) {
          runtime.callMethod(superclass, "inherited", [klass], new Map(), null, {
            frame,
            bypassVisibility: true,
          });
        }
      }
    }
    const bodyFrame = frame.derive({
      selfValue: klass,
      cref: klass,
      crefStack: [klass, ...frame.crefStack.filter((item) => item !== klass)],
      env: new Env(frame.env),
      defaultVisibility: "public",
      singletonContext: false,
      block: null,
    });
    this.evalBodyWithRescue(node.body, node.rescues, node.elseBody, node.ensureBody, bodyFrame);
    return klass;
  }
  evalAlias(node, frame) {
    const owner = frame.singletonContext && frame.cref
      ? frame.cref
      : (frame.cref || this.runtime.topLevel);
    const targetOwner = owner === this.runtime.topLevel ? this.runtime.classes.get("Object") : owner;
    const found = this.runtime.lookupMethod(frame.selfValue, node.oldName);
    const inOwner = targetOwner.methods.get(node.oldName);
    const entry = inOwner || (found ? found.entry : null);
    if (!entry) {
      this.runtime.raise("NameError", `undefined method '${node.oldName}' for ${this.runtime.inspect(frame.selfValue)}`, node);
    }
    targetOwner.methods.set(node.newName, entry.cloneWith(node.newName));
    return null;
  }
  evalUndef(node, frame) {
    const owner = frame.cref || this.runtime.topLevel;
    const targetOwner = owner === this.runtime.topLevel ? this.runtime.classes.get("Object") : owner;
    for (const name of node.names) {
      targetOwner.methods.delete(name);
    }
    return null;
  }
  evalDefined(node, frame) {
    const expr = node.expr;
    const describe = (text) => this.runtime.makeString(text);
    switch (expr.type) {
      case "localVar":
        return frame.env.defined(expr.name) ? describe("local-variable") : null;
      case "call": {
        if (expr.bare && frame.env.defined(expr.name)) {
          return describe("local-variable");
        }
        const receiver = expr.receiver ? this.safeEval(expr.receiver, frame) : frame.selfValue;
        if (receiver === undefined) {
          return null;
        }
        return this.runtime.hasMethod(receiver, expr.name, true) ? describe("method") : null;
      }
      case "const": {
        const found = this.runtime.constantLookup(expr.name, frame.crefStack, expr.scope);
        return found.found ? describe("constant") : null;
      }
      case "constPath": {
        const scope = this.safeEval(expr.scope, frame);
        if (!(scope instanceof PawClass)) {
          return null;
        }
        const found = this.runtime.constantInClass(scope, expr.name, true);
        return found.found ? describe("constant") : null;
      }
      case "ivar":
        return frame.selfValue && frame.selfValue.ivars && frame.selfValue.ivars.has(expr.name)
          ? describe("instance-variable")
          : null;
      case "gvar":
        return this.runtime.globals.has(expr.name) ? describe("global-variable") : null;
      case "yield":
        return frame.block ? describe("yield") : null;
      case "self":
        return describe("self");
      case "nil":
      case "true":
      case "false":
        return describe(expr.type);
      case "assign":
        return describe("assignment");
      default: {
        const value = this.safeEval(expr, frame);
        return value === undefined ? null : describe("expression");
      }
    }
  }
  safeEval(node, frame) {
    try {
      return this.evalNode(node, frame);
    } catch (error) {
      if (error instanceof PawThrow) {
        return undefined;
      }
      throw error;
    }
  }
  invokeRubyMethod(entry, receiver, args, kwargs, block, options = {}) {
    const env = new Env(entry.env || null);
    const frame = new Frame({
      selfValue: receiver,
      cref: entry.cref || entry.owner || this.runtime.topLevel,
      crefStack: entry.crefStack && entry.crefStack.length > 0
        ? entry.crefStack
        : [entry.owner || this.runtime.topLevel],
      env,
      block: block || null,
      methodName: entry.name,
      definedClass: entry.owner,
      args: [...args],
      kwargs: new Map(kwargs),
      returnTarget: entry,
      defaultVisibility: "public",
      node: options.node || null,
    });
    this.bindParams(entry.params, args, kwargs, block, frame, true, entry.name);
    try {
      return this.evalStatements(entry.body, frame);
    } catch (error) {
      if (error instanceof ReturnSignal && error.target === entry) {
        return error.value;
      }
      if (error instanceof BreakSignal) {
        this.runtime.raise("LocalJumpError", "break from proc-closure", options.node || null);
      }
      throw error;
    }
  }
  invokeProcBody(proc, args, kwargs, block, callerFrame) {
    const env = new Env(proc.env || null);
    const frame = new Frame({
      selfValue: proc.selfValue,
      cref: proc.cref || this.runtime.topLevel,
      crefStack: proc.crefStack && proc.crefStack.length > 0 ? proc.crefStack : [this.runtime.topLevel],
      env,
      block: block || proc.capturedBlock || null,
      methodName: proc.capturedMethodName || null,
      definedClass: proc.capturedDefinedClass || null,
      args: [...args],
      kwargs: new Map(kwargs),
      returnTarget: proc.isLambda ? proc : (proc.returnTarget || null),
      numberedArgs: [...args],
    });
    this.bindParams(proc.params, args, kwargs, block, frame, proc.isLambda, proc.isLambda ? "lambda" : "block");
    let redoCount = 0;
    while (true) {
      try {
        return this.evalStatements(proc.body, frame);
      } catch (error) {
        if (error instanceof ReturnSignal && proc.isLambda && error.target === proc) {
          return error.value;
        }
        if (error instanceof NextSignal) {
          return error.value;
        }
        if (error instanceof BreakSignal) {
          if (proc.isLambda) {
            return error.value;
          }
          throw error;
        }
        if (error instanceof RedoSignal) {
          redoCount += 1;
          if (redoCount > 10000) {
            this.runtime.raise("RuntimeError", "redo limit exceeded");
          }
          continue;
        }
        throw error;
      }
    }
  }
  bindParams(params, args, kwargs, block, frame, strict, name) {
    const runtime = this.runtime;
    let positional = [...args];
    let keywordMap = new Map(kwargs);
    if (params.forwardAll || params.rest === "*" || params.keywordRest === "**" || params.block === "&") {
      frame.forwardArgs = { args: [...args], kwargs: new Map(kwargs), block: block || null };
    }
    const firstParamIsDestructure = params.required.length > 0 && typeof params.required[0] !== "string";
    if (!strict && !firstParamIsDestructure && positional.length === 1 && positional[0] instanceof PawArray) {
      const totalParams = params.required.length + params.optional.length + params.post.length;
      if (totalParams > 1 || params.rest) {
        positional = [...positional[0].items];
      }
    }
    if (keywordMap.size > 0 && params.keywords.length === 0 && !params.keywordRest && !params.noKeywords) {
      if (!strict || params.required.length + params.optional.length > 0 || params.rest) {
        const hash = runtime.makeHash();
        for (const [key, value] of keywordMap.entries()) {
          hash.set(runtime.symbol(key), value);
        }
        positional.push(hash);
        keywordMap = new Map();
      }
    }
    if (positional.length > 0 && params.keywords.length > 0) {
      const last = positional[positional.length - 1];
      if (last instanceof PawHash && keywordMap.size === 0) {
        const symbolKeys = last.keys().every((key) => key instanceof PawSymbol);
        if (symbolKeys) {
          positional.pop();
          for (const [key, value] of last.pairs()) {
            keywordMap.set(key.name, value);
          }
        }
      }
    }
    const requiredCount = params.required.length + params.post.length;
    const maxPositional = params.rest ? Infinity : requiredCount + params.optional.length;
    if (strict) {
      if (positional.length < requiredCount || positional.length > maxPositional) {
        const expected = requiredCount === maxPositional
          ? String(requiredCount)
          : `${requiredCount}..${maxPositional === Infinity ? "" : maxPositional}`;
        runtime.raise("ArgumentError", `wrong number of arguments (given ${positional.length}, expected ${expected}) for ${name}`);
      }
    }
    let index = 0;
    for (const param of params.required) {
      const value = index < positional.length ? positional[index] : null;
      index += 1;
      this.bindOneParam(param, value, frame);
    }
    const remainingForOptional = positional.length - index - params.post.length;
    for (let i = 0; i < params.optional.length; i += 1) {
      const item = params.optional[i];
      if (i < remainingForOptional && index < positional.length) {
        frame.env.define(item.name, positional[index]);
        index += 1;
      } else if (item.default) {
        const value = this.evalNode(item.default, frame);
        frame.env.define(item.name, value);
      } else {
        frame.env.define(item.name, null);
      }
    }
    if (params.rest) {
      const restEnd = Math.max(index, positional.length - params.post.length);
      const restItems = positional.slice(index, restEnd);
      if (params.rest !== "*") {
        frame.env.define(params.rest, runtime.makeArray(restItems));
      }
      index = restEnd;
    }
    for (const param of params.post) {
      const value = index < positional.length ? positional[index] : null;
      index += 1;
      this.bindOneParam(param, value, frame);
    }
    const knownKeywords = new Set(params.keywords.map((item) => item.name));
    if (params.noKeywords && keywordMap.size > 0) {
      runtime.raise("ArgumentError", "no keywords accepted");
    }
    if (strict && !params.keywordRest) {
      for (const key of keywordMap.keys()) {
        if (!knownKeywords.has(key)) {
          runtime.raise("ArgumentError", `unknown keyword: :${key}`);
        }
      }
    }
    for (const item of params.keywords) {
      if (keywordMap.has(item.name)) {
        frame.env.define(item.name, keywordMap.get(item.name));
        keywordMap.delete(item.name);
      } else if (item.default) {
        const value = this.evalNode(item.default, frame);
        frame.env.define(item.name, value);
      } else if (strict) {
        runtime.raise("ArgumentError", `missing keyword: :${item.name}`);
      } else {
        frame.env.define(item.name, null);
      }
    }
    if (params.keywordRest && params.keywordRest !== "**") {
      const hash = runtime.makeHash();
      for (const [key, value] of keywordMap.entries()) {
        hash.set(runtime.symbol(key), value);
      }
      frame.env.define(params.keywordRest, hash);
    }
    if (params.block && params.block !== "&") {
      frame.env.define(params.block, block || null);
    }
  }
  bindOneParam(param, value, frame) {
    if (typeof param === "string") {
      frame.env.define(param, value);
      return;
    }
    const items = this.splatToArray(value);
    for (let i = 0; i < param.names.length; i += 1) {
      frame.env.define(param.names[i], i < items.length ? items[i] : null);
    }
  }
  inspectValue(value) {
    return this.runtime.inspect(value);
  }
}
function emptyBlockParams() {
  return {
    required: [],
    optional: [],
    rest: null,
    post: [],
    keywords: [],
    keywordRest: null,
    block: null,
    noKeywords: false,
  };
}
export { PawString, PawArray, PawHash, PawRange, PawRegexp, PawSymbol, PawObject, PawClass, PawProc, internSymbol, inspectBasic };
