import { parseSource } from "./parser.mjs";
import { PawError } from "./lexer.mjs";
export class ReturnSignal {
  constructor(value) {
    this.value = value;
  }
}
export class BreakSignal {}
export class ContinueSignal {}
export class PawThrow {
  constructor(value) {
    this.value = value;
  }
}
export class Environment {
  constructor(parent = null) {
    this.parent = parent;
    this.values = new Map();
    this.constants = new Set();
  }
  define(name, value, constant = false) {
    this.values.set(name, value);
    if (constant) {
      this.constants.add(name);
    }
    return value;
  }
  lookupEnv(name) {
    let env = this;
    while (env) {
      if (env.values.has(name)) {
        return env;
      }
      env = env.parent;
    }
    return null;
  }
  get(name, loc = null) {
    const env = this.lookupEnv(name);
    if (!env) {
      throw new PawError(`undefined variable '${name}'`, loc);
    }
    return env.values.get(name);
  }
  set(name, value, loc = null) {
    const env = this.lookupEnv(name);
    if (!env) {
      throw new PawError(`assignment to undefined variable '${name}'`, loc);
    }
    if (env.constants.has(name)) {
      throw new PawError(`cannot assign to const '${name}'`, loc);
    }
    env.values.set(name, value);
    return value;
  }
  has(name) {
    return this.lookupEnv(name) !== null;
  }
  names() {
    const seen = new Set();
    let env = this;
    while (env) {
      for (const name of env.values.keys()) {
        seen.add(name);
      }
      env = env.parent;
    }
    return [...seen].sort();
  }
  child() {
    return new Environment(this);
  }
}
export function truthy(value) {
  return value !== null && value !== undefined && value !== false && value !== 0 && value !== "";
}
export function pawType(value) {
  if (value === null || value === undefined) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  if (value && value.__pawFn) {
    return "fn";
  }
  return typeof value;
}
export function stringify(value, seen = new Set()) {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value && value.__pawFn) {
    return `<fn ${value.name ?? "anonymous"}>`;
  }
  if (seen.has(value)) {
    return "<cycle>";
  }
  seen.add(value);
  if (Array.isArray(value)) {
    const inner = value.map((item) => repr(item, seen)).join(", ");
    seen.delete(value);
    return `[${inner}]`;
  }
  const inner = Object.entries(value)
    .map(([key, item]) => `${key}: ${repr(item, seen)}`)
    .join(", ");
  seen.delete(value);
  return `{ ${inner} }`;
}
export function repr(value, seen = new Set()) {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  return stringify(value, seen);
}
export class Interpreter {
  constructor(options = {}) {
    this.output = [];
    this.maxSteps = options.maxSteps ?? 100000;
    this.steps = 0;
    this.globals = new Environment();
    this.installBuiltins();
  }
  installBuiltins() {
    const define = (name, fn) => {
      this.globals.define(name, { __pawFn: true, name, native: fn }, true);
    };
    define("print", (args) => {
      const text = args.map((arg) => stringify(arg)).join(" ");
      this.output.push(text);
      return null;
    });
    define("len", (args) => {
      const value = args[0];
      if (typeof value === "string" || Array.isArray(value)) {
        return value.length;
      }
      if (value && typeof value === "object") {
        return Object.keys(value).length;
      }
      throw new PawError("len() needs string, array or object");
    });
    define("push", (args) => {
      if (!Array.isArray(args[0])) {
        throw new PawError("push() needs an array");
      }
      args[0].push(args[1]);
      return args[0];
    });
    define("pop", (args) => {
      if (!Array.isArray(args[0])) {
        throw new PawError("pop() needs an array");
      }
      return args[0].pop() ?? null;
    });
    define("str", (args) => stringify(args[0]));
    define("num", (args) => {
      const value = Number(args[0]);
      return Number.isNaN(value) ? null : value;
    });
    define("int", (args) => Math.trunc(Number(args[0])));
    define("abs", (args) => Math.abs(Number(args[0])));
    define("min", (args) => Math.min(...args.map(Number)));
    define("max", (args) => Math.max(...args.map(Number)));
    define("floor", (args) => Math.floor(Number(args[0])));
    define("ceil", (args) => Math.ceil(Number(args[0])));
    define("sqrt", (args) => Math.sqrt(Number(args[0])));
    define("keys", (args) => Object.keys(args[0] ?? {}));
    define("values", (args) => Object.values(args[0] ?? {}));
    define("type", (args) => pawType(args[0]));
    define("range", (args) => {
      const end = args.length === 1 ? args[0] : args[1];
      const start = args.length === 1 ? 0 : args[0];
      const out = [];
      for (let i = start; i < end; i += 1) {
        out.push(i);
      }
      return out;
    });
    define("assert", (args) => {
      if (!truthy(args[0])) {
        throw new PawThrow(args[1] ?? "assertion failed");
      }
      return true;
    });
  }
  step(node) {
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw new PawError("step limit exceeded", node ? node.loc : null);
    }
  }
  run(source) {
    const { program } = parseSource(source);
    this.steps = 0;
    let value = null;
    for (const stmt of program.body) {
      value = this.exec(stmt, this.globals);
    }
    return value;
  }
  execBlock(block, env) {
    let value = null;
    for (const stmt of block.body) {
      value = this.exec(stmt, env);
    }
    return value;
  }
  exec(node, env) {
    this.step(node);
    switch (node.kind) {
      case "program":
        return this.execBlock(node, env);
      case "block":
        return this.execBlock(node, node.implicit ? env : env.child());
      case "decl": {
        let value = null;
        for (const decl of node.decls) {
          value = decl.init ? this.eval(decl.init, env) : null;
          env.define(decl.name, value, node.declKind === "const");
        }
        return value;
      }
      case "fnDecl": {
        const fn = this.makeFunction(node, env);
        env.define(node.name, fn);
        return fn;
      }
      case "struct": {
        const fields = node.fields;
        const ctor = {
          __pawFn: true,
          name: node.name,
          native: (args) => {
            const object = { __type: node.name };
            fields.forEach((field, index) => {
              if (args[index] !== undefined) {
                object[field.name] = args[index];
              } else if (field.def) {
                object[field.name] = this.eval(field.def, env);
              } else {
                object[field.name] = null;
              }
            });
            return object;
          },
        };
        env.define(node.name, ctor);
        return ctor;
      }
      case "enum": {
        const variants = {};
        for (const variant of node.variants) {
          if (variant.params.length > 0) {
            const ctor = {
              __pawFn: true,
              name: variant.name,
              native: (args) => {
                const object = { __tag: variant.name };
                variant.params.forEach((param, index) => {
                  object[param.name] = args[index] ?? null;
                });
                object.__args = args;
                return object;
              },
            };
            variants[variant.name] = ctor;
            env.define(variant.name, ctor);
          } else {
            const value = variant.value ? this.eval(variant.value, env) : { __tag: variant.name };
            variants[variant.name] = value;
            env.define(variant.name, value);
          }
        }
        env.define(node.name, variants);
        return variants;
      }
      case "exprStmt":
        return this.eval(node.expr, env);
      case "if":
        return truthy(this.eval(node.cond, env))
          ? this.execBlock(node.then, env.child())
          : node.els
            ? this.execBlock(node.els, env.child())
            : null;
      case "ifLet": {
        const value = this.eval(node.cond, env);
        if (truthy(value)) {
          const inner = env.child();
          inner.define(node.name, value);
          return this.execBlock(node.then, inner);
        }
        return node.els ? this.execBlock(node.els, env.child()) : null;
      }
      case "while": {
        let value = null;
        while (truthy(this.eval(node.cond, env))) {
          try {
            value = this.execBlock(node.body, env.child());
          } catch (signal) {
            if (signal instanceof BreakSignal) {
              break;
            }
            if (signal instanceof ContinueSignal) {
              continue;
            }
            throw signal;
          }
        }
        return value;
      }
      case "doWhile": {
        let value = null;
        do {
          try {
            value = this.execBlock(node.body, env.child());
          } catch (signal) {
            if (signal instanceof BreakSignal) {
              break;
            }
            if (!(signal instanceof ContinueSignal)) {
              throw signal;
            }
          }
        } while (truthy(this.eval(node.cond, env)));
        return value;
      }
      case "loop": {
        let value = null;
        for (;;) {
          try {
            value = this.execBlock(node.body, env.child());
          } catch (signal) {
            if (signal instanceof BreakSignal) {
              break;
            }
            if (signal instanceof ContinueSignal) {
              continue;
            }
            throw signal;
          }
        }
        return value;
      }
      case "forIn": {
        const iterable = this.eval(node.iterable, env);
        const items = this.iterate(iterable, node);
        let value = null;
        for (const item of items) {
          const inner = env.child();
          inner.define(node.name, item);
          try {
            value = this.execBlock(node.body, inner);
          } catch (signal) {
            if (signal instanceof BreakSignal) {
              break;
            }
            if (signal instanceof ContinueSignal) {
              continue;
            }
            throw signal;
          }
        }
        return value;
      }
      case "for": {
        const inner = env.child();
        if (node.init) {
          this.exec(node.init, inner);
        }
        let value = null;
        while (!node.cond || truthy(this.eval(node.cond, inner))) {
          try {
            value = this.execBlock(node.body, inner.child());
          } catch (signal) {
            if (signal instanceof BreakSignal) {
              break;
            }
            if (!(signal instanceof ContinueSignal)) {
              throw signal;
            }
          }
          if (node.step) {
            this.eval(node.step, inner);
          }
        }
        return value;
      }
      case "return":
        throw new ReturnSignal(node.value ? this.eval(node.value, env) : null);
      case "break":
        throw new BreakSignal();
      case "continue":
        throw new ContinueSignal();
      case "throw":
        throw new PawThrow(this.eval(node.value, env));
      case "try": {
        try {
          return this.execBlock(node.body, env.child());
        } catch (error) {
          if (error instanceof ReturnSignal || error instanceof BreakSignal || error instanceof ContinueSignal) {
            throw error;
          }
          if (!node.catchBody) {
            throw error;
          }
          const inner = env.child();
          if (node.catchParam) {
            inner.define(node.catchParam.name, error instanceof PawThrow ? error.value : error.message);
          }
          return this.execBlock(node.catchBody, inner);
        } finally {
          if (node.finallyBody) {
            this.execBlock(node.finallyBody, env.child());
          }
        }
      }
      case "match":
        return this.execMatch(node, env);
      case "import":
        return null;
      case "export":
        return node.declaration ? this.exec(node.declaration, env) : null;
      default:
        return this.eval(node, env);
    }
  }
  iterate(value, node) {
    if (Array.isArray(value)) {
      return value;
    }
    if (typeof value === "string") {
      return [...value];
    }
    if (value && typeof value === "object") {
      return Object.keys(value);
    }
    throw new PawError("value is not iterable", node.loc);
  }
  matchPattern(pattern, value, env) {
    switch (pattern.type) {
      case "wildcard":
        return true;
      case "bind":
        env.define(pattern.name, value);
        return true;
      case "literal":
        return this.eval(pattern.value, env) === value;
      case "array": {
        if (!Array.isArray(value) || value.length !== pattern.elements.length) {
          return false;
        }
        return pattern.elements.every((element, index) => this.matchPattern(element, value[index], env));
      }
      case "tag": {
        if (!value || value.__tag !== pattern.tag) {
          return false;
        }
        const args = value.__args ?? [];
        return pattern.binds.every((bind, index) => this.matchPattern(bind, args[index], env));
      }
      default:
        return false;
    }
  }
  execMatch(node, env) {
    const subject = this.eval(node.subject, env);
    for (const arm of node.arms) {
      const inner = env.child();
      if (!this.matchPattern(arm.pattern, subject, inner)) {
        continue;
      }
      if (arm.guard && !truthy(this.eval(arm.guard, inner))) {
        continue;
      }
      return this.execBlock(arm.body, inner);
    }
    return null;
  }
  makeFunction(node, env) {
    return {
      __pawFn: true,
      name: node.name ?? null,
      params: node.params,
      body: node.body,
      closure: env,
    };
  }
  callFunction(fn, args, node) {
    if (!fn || !fn.__pawFn) {
      throw new PawError("value is not callable", node ? node.loc : null);
    }
    if (fn.native) {
      return fn.native(args);
    }
    const env = fn.closure.child();
    fn.params.forEach((param, index) => {
      if (param.rest) {
        env.define(param.name, args.slice(index));
      } else if (args[index] !== undefined) {
        env.define(param.name, args[index]);
      } else if (param.def) {
        env.define(param.name, this.eval(param.def, env));
      } else {
        env.define(param.name, null);
      }
    });
    try {
      return this.execBlock(fn.body, env);
    } catch (signal) {
      if (signal instanceof ReturnSignal) {
        return signal.value;
      }
      throw signal;
    }
  }
  eval(node, env) {
    this.step(node);
    switch (node.kind) {
      case "literal":
        return node.value;
      case "ident":
        return env.get(node.name, node.loc);
      case "interp":
        return node.parts
          .map((part) => (part.text !== undefined ? part.text : stringify(this.eval(part.expr, env))))
          .join("");
      case "array": {
        const out = [];
        for (const element of node.elements) {
          if (element.kind === "spread") {
            const value = this.eval(element.value, env);
            out.push(...this.iterate(value, element));
          } else {
            out.push(this.eval(element, env));
          }
        }
        return out;
      }
      case "object": {
        const out = {};
        for (const prop of node.props) {
          if (prop.spread) {
            Object.assign(out, this.eval(prop.value, env));
          } else {
            out[prop.key] = this.eval(prop.value, env);
          }
        }
        return out;
      }
      case "fnExpr":
        return this.makeFunction(node, env);
      case "member": {
        const object = this.eval(node.object, env);
        if (object === null || object === undefined) {
          if (node.optional) {
            return null;
          }
          throw new PawError(`cannot read '${node.name}' of null`, node.loc);
        }
        const value = object[node.name];
        return value === undefined ? null : value;
      }
      case "index": {
        const object = this.eval(node.object, env);
        const index = this.eval(node.index, env);
        if (object === null || object === undefined) {
          throw new PawError("cannot index null", node.loc);
        }
        const value = object[index];
        return value === undefined ? null : value;
      }
      case "call": {
        const callee = this.eval(node.callee, env);
        const args = [];
        for (const arg of node.args) {
          if (arg.kind === "spread") {
            args.push(...this.iterate(this.eval(arg.value, env), arg));
          } else {
            args.push(this.eval(arg, env));
          }
        }
        return this.callFunction(callee, args, node);
      }
      case "unary":
        return this.evalUnary(node, env);
      case "binary":
        return this.evalBinary(node, env);
      case "range": {
        const left = this.eval(node.left, env);
        const right = this.eval(node.right, env);
        const out = [];
        if (left <= right) {
          for (let i = left; node.inclusive ? i <= right : i < right; i += 1) {
            out.push(i);
          }
        } else {
          for (let i = left; node.inclusive ? i >= right : i > right; i -= 1) {
            out.push(i);
          }
        }
        return out;
      }
      case "ternary":
        return truthy(this.eval(node.cond, env)) ? this.eval(node.then, env) : this.eval(node.els, env);
      case "assign":
        return this.evalAssign(node, env);
      case "match":
        return this.execMatch(node, env);
      case "if":
      case "ifLet":
        return this.exec(node, env);
      default:
        throw new PawError(`cannot evaluate '${node.kind}'`, node.loc);
    }
  }
  evalUnary(node, env) {
    if (node.op === "++" || node.op === "--") {
      const delta = node.op === "++" ? 1 : -1;
      const current = this.eval(node.operand, env);
      const next = current + delta;
      this.assignTarget(node.operand, next, env);
      return node.prefix ? next : current;
    }
    const value = this.eval(node.operand, env);
    switch (node.op) {
      case "-":
        return -value;
      case "+":
        return +value;
      case "!":
      case "not":
        return !truthy(value);
      case "~":
        return ~value;
      case "await":
      case "yield":
        return value;
      default:
        throw new PawError(`unknown unary operator '${node.op}'`, node.loc);
    }
  }
  evalBinary(node, env) {
    if (node.op === "and" || node.op === "&&") {
      const left = this.eval(node.left, env);
      return truthy(left) ? this.eval(node.right, env) : left;
    }
    if (node.op === "or" || node.op === "||") {
      const left = this.eval(node.left, env);
      return truthy(left) ? left : this.eval(node.right, env);
    }
    if (node.op === "??") {
      const left = this.eval(node.left, env);
      return left === null || left === undefined ? this.eval(node.right, env) : left;
    }
    const left = this.eval(node.left, env);
    const right = this.eval(node.right, env);
    switch (node.op) {
      case "+":
        if (typeof left === "string" || typeof right === "string") {
          return stringify(left) + stringify(right);
        }
        return left + right;
      case "-":
        return left - right;
      case "*":
        return left * right;
      case "/":
        return left / right;
      case "%":
        return left % right;
      case "**":
      case "^":
        return left ** right;
      case "==":
        return left === right;
      case "!=":
        return left !== right;
      case "<":
        return left < right;
      case ">":
        return left > right;
      case "<=":
        return left <= right;
      case ">=":
        return left >= right;
      case "&":
        return left & right;
      case "|":
        return left | right;
      case "<<":
        return left << right;
      case ">>":
        return left >> right;
      case "in":
        if (Array.isArray(right)) {
          return right.includes(left);
        }
        if (typeof right === "string") {
          return right.includes(left);
        }
        if (right && typeof right === "object") {
          return left in right;
        }
        return false;
      case "not in":
        return !this.evalBinary({ ...node, op: "in" }, env);
      default:
        throw new PawError(`unknown operator '${node.op}'`, node.loc);
    }
  }
  assignTarget(target, value, env) {
    if (target.kind === "ident") {
      return env.set(target.name, value, target.loc);
    }
    if (target.kind === "member") {
      const object = this.eval(target.object, env);
      object[target.name] = value;
      return value;
    }
    if (target.kind === "index") {
      const object = this.eval(target.object, env);
      const index = this.eval(target.index, env);
      object[index] = value;
      return value;
    }
    throw new PawError("invalid assignment target", target.loc);
  }
  evalAssign(node, env) {
    if (node.op === "=") {
      const value = this.eval(node.value, env);
      return this.assignTarget(node.target, value, env);
    }
    const current = this.eval(node.target, env);
    const operand = this.eval(node.value, env);
    const fake = {
      kind: "binary",
      op: node.op.slice(0, -1),
      left: { kind: "literal", value: current, loc: node.loc },
      right: { kind: "literal", value: operand, loc: node.loc },
      loc: node.loc,
    };
    const value = this.evalBinary(fake, env);
    return this.assignTarget(node.target, value, env);
  }
}
export class History {
  constructor(limit = 500) {
    this.limit = limit;
    this.entries = [];
    this.index = 0;
  }
  add(entry) {
    const text = String(entry).trim();
    if (!text) {
      return;
    }
    if (this.entries[this.entries.length - 1] === text) {
      this.index = this.entries.length;
      return;
    }
    this.entries.push(text);
    if (this.entries.length > this.limit) {
      this.entries.splice(0, this.entries.length - this.limit);
    }
    this.index = this.entries.length;
  }
  previous() {
    if (this.entries.length === 0) {
      return null;
    }
    this.index = Math.max(0, this.index - 1);
    return this.entries[this.index];
  }
  next() {
    if (this.index >= this.entries.length - 1) {
      this.index = this.entries.length;
      return "";
    }
    this.index += 1;
    return this.entries[this.index];
  }
  search(query) {
    const needle = String(query).toLowerCase();
    return this.entries.filter((entry) => entry.toLowerCase().includes(needle));
  }
  clear() {
    this.entries = [];
    this.index = 0;
  }
  serialize() {
    return this.entries.join("\n");
  }
  static deserialize(text, limit = 500) {
    const history = new History(limit);
    for (const line of String(text).split("\n")) {
      if (line.trim()) {
        history.add(line);
      }
    }
    return history;
  }
}
export function isCompleteInput(source) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if ("([{".includes(ch)) {
      depth += 1;
    }
    if (")]}".includes(ch)) {
      depth -= 1;
    }
  }
  if (quote) {
    return false;
  }
  if (depth > 0) {
    return false;
  }
  const trimmed = source.trimEnd();
  if (/[+\-*/%=<>!&|?:,.]$/.test(trimmed)) {
    return false;
  }
  return true;
}
export class Repl {
  constructor(options = {}) {
    this.interpreter = new Interpreter(options);
    this.history = new History(options.historyLimit ?? 500);
    this.buffer = "";
    this.prompt = options.prompt ?? "paw> ";
    this.continuationPrompt = options.continuationPrompt ?? "...> ";
  }
  currentPrompt() {
    return this.buffer ? this.continuationPrompt : this.prompt;
  }
  feed(line) {
    const text = String(line);
    if (!this.buffer && text.trim().startsWith(".")) {
      return this.command(text.trim());
    }
    this.buffer = this.buffer ? this.buffer + "\n" + text : text;
    if (!isCompleteInput(this.buffer)) {
      return {
        complete: false,
        value: null,
        output: [],
        error: null,
        prompt: this.currentPrompt(),
      };
    }
    const source = this.buffer;
    this.buffer = "";
    this.history.add(source);
    return this.evaluate(source);
  }
  evaluate(source) {
    const outputBefore = this.interpreter.output.length;
    try {
      const value = this.interpreter.run(source);
      return {
        complete: true,
        value,
        display: value === null || value === undefined ? null : repr(value),
        output: this.interpreter.output.slice(outputBefore),
        error: null,
        prompt: this.currentPrompt(),
      };
    } catch (error) {
      const message = error instanceof PawThrow ? `thrown: ${stringify(error.value)}` : error.message;
      return {
        complete: true,
        value: null,
        display: null,
        output: this.interpreter.output.slice(outputBefore),
        error: message,
        prompt: this.currentPrompt(),
      };
    }
  }
  command(text) {
    const [name, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(" ");
    const reply = (output) => ({
      complete: true,
      value: null,
      display: null,
      output: Array.isArray(output) ? output : [output],
      error: null,
      prompt: this.currentPrompt(),
    });
    switch (name) {
      case "help":
        return reply([
          ".help — show commands",
          ".vars — list variables",
          ".history — show history",
          ".search <text> — search history",
          ".clear — clear history and buffer",
          ".reset — fresh interpreter",
          ".type <expr> — type of expression",
        ]);
      case "vars": {
        const names = this.interpreter.globals.names();
        return reply(names.map((varName) => `${varName}: ${pawType(this.interpreter.globals.get(varName))}`));
      }
      case "history":
        return reply(this.history.entries.map((entry, index) => `${index + 1}  ${entry}`));
      case "search":
        return reply(this.history.search(arg));
      case "clear":
        this.history.clear();
        this.buffer = "";
        return reply("cleared");
      case "reset":
        this.interpreter = new Interpreter();
        this.buffer = "";
        return reply("reset");
      case "type": {
        const result = this.evaluate(arg);
        if (result.error) {
          return { ...result, output: [] };
        }
        return reply(pawType(result.value));
      }
      default:
        return {
          complete: true,
          value: null,
          display: null,
          output: [],
          error: `unknown command .${name}`,
          prompt: this.currentPrompt(),
        };
    }
  }
  completions(prefix) {
    const keywords = ["let", "const", "fn", "if", "else", "while", "for", "return", "match", "true", "false", "null"];
    const names = this.interpreter.globals.names();
    return [...names, ...keywords].filter((name) => name.startsWith(prefix)).sort();
  }
}
