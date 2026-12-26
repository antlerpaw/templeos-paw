import { referenceError, typeError } from './errors.mjs';
export class Binding {
  constructor(name, kind) {
    this.name = name;
    this.kind = kind;
    this.value = undefined;
    this.initialized = false;
    this.getter = null;
    this.setter = null;
  }
  read(node = null) {
    if (this.getter) return this.getter();
    if (!this.initialized) {
      throw referenceError(`Cannot access '${this.name}' before initialization`, node);
    }
    return this.value;
  }
  write(value, node = null) {
    if (this.setter) {
      this.setter(value);
      return value;
    }
    if (this.kind === 'const' || this.kind === 'import') {
      throw typeError('Assignment to constant variable.', node);
    }
    if (!this.initialized) {
      throw referenceError(`Cannot access '${this.name}' before initialization`, node);
    }
    this.value = value;
    return value;
  }
  initialize(value) {
    this.value = value;
    this.initialized = true;
    return value;
  }
}
export class Environment {
  constructor(kind = 'block', parent = null) {
    this.kind = kind;
    this.parent = parent;
    this.bindings = new Map();
    this.thisValue = undefined;
    this.hasThis = false;
    this.homeObject = null;
    this.functionName = null;
    this.superInfo = null;
    this.sourceName = parent ? parent.sourceName : '<anonymous>';
  }
  child(kind = 'block') {
    return new Environment(kind, this);
  }
  root() {
    let env = this;
    while (env.parent) env = env.parent;
    return env;
  }
  depth() {
    let count = 0;
    let env = this;
    while (env.parent) {
      count += 1;
      env = env.parent;
    }
    return count;
  }
  declare(name, kind = 'let', node = null) {
    const existing = this.bindings.get(name);
    if (existing) {
      const lexical = kind === 'let' || kind === 'const' || kind === 'class';
      const existingLexical = existing.kind === 'let' || existing.kind === 'const' || existing.kind === 'class';
      if (lexical || existingLexical) {
        throw referenceError(`Identifier '${name}' has already been declared`, node);
      }
      return existing;
    }
    const binding = new Binding(name, kind);
    this.bindings.set(name, binding);
    return binding;
  }
  define(name, value, kind = 'var') {
    let binding = this.bindings.get(name);
    if (!binding) {
      binding = new Binding(name, kind);
      this.bindings.set(name, binding);
    }
    binding.kind = kind;
    binding.initialize(value);
    return binding;
  }
  defineGetter(name, getter, setter = null) {
    const binding = new Binding(name, 'import');
    binding.getter = getter;
    binding.setter = setter;
    binding.initialized = true;
    this.bindings.set(name, binding);
    return binding;
  }
  hasOwn(name) {
    return this.bindings.has(name);
  }
  lookupBinding(name) {
    let env = this;
    while (env) {
      const binding = env.bindings.get(name);
      if (binding) return binding;
      env = env.parent;
    }
    return null;
  }
  lookupEnv(name) {
    let env = this;
    while (env) {
      if (env.bindings.has(name)) return env;
      env = env.parent;
    }
    return null;
  }
  has(name) {
    return this.lookupBinding(name) !== null;
  }
  get(name, node = null) {
    const binding = this.lookupBinding(name);
    if (!binding) throw referenceError(`${name} is not defined`, node);
    return binding.read(node);
  }
  tryGet(name) {
    const binding = this.lookupBinding(name);
    if (!binding || !binding.initialized) return { found: false, value: undefined };
    return { found: true, value: binding.read() };
  }
  set(name, value, node = null) {
    const binding = this.lookupBinding(name);
    if (!binding) throw referenceError(`${name} is not defined`, node);
    return binding.write(value, node);
  }
  initializeHere(name, value, kind = 'let') {
    let binding = this.bindings.get(name);
    if (!binding) binding = this.declare(name, kind);
    binding.initialize(value);
    return value;
  }
  delete(name) {
    const binding = this.bindings.get(name);
    if (!binding) return true;
    if (binding.kind === 'var' || binding.kind === 'function') return false;
    return this.bindings.delete(name);
  }
  resolveThis() {
    let env = this;
    while (env) {
      if (env.hasThis) return env.thisValue;
      env = env.parent;
    }
    return undefined;
  }
  resolveHomeObject() {
    let env = this;
    while (env) {
      if (env.homeObject) return env.homeObject;
      env = env.parent;
    }
    return null;
  }
  resolveSuperInfo() {
    let env = this;
    while (env) {
      if (env.superInfo) return env.superInfo;
      env = env.parent;
    }
    return null;
  }
  snapshot(includeParents = true) {
    const scopes = [];
    let env = this;
    while (env) {
      const vars = {};
      for (const [name, binding] of env.bindings) {
        if (name.startsWith('*')) continue;
        vars[name] = binding.initialized || binding.getter ? safeRead(binding) : '<TDZ>';
      }
      scopes.push({ kind: env.kind, vars });
      if (!includeParents) break;
      env = env.parent;
    }
    return scopes;
  }
  flatSnapshot() {
    const out = {};
    const scopes = this.snapshot(true).reverse();
    for (const scope of scopes) {
      for (const name of Object.keys(scope.vars)) out[name] = scope.vars[name];
    }
    return out;
  }
  names() {
    const seen = new Set();
    let env = this;
    while (env) {
      for (const name of env.bindings.keys()) seen.add(name);
      env = env.parent;
    }
    return [...seen];
  }
}
function safeRead(binding) {
  try {
    return binding.read();
  } catch {
    return '<unavailable>';
  }
}
export function collectVarNames(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectVarNames(item, out);
    return out;
  }
  if (node.type === 'FunctionDecl' || node.type === 'FunctionExpr' || node.type === 'ArrowFunction') return out;
  if (node.type === 'ClassDecl' || node.type === 'ClassExpr') return out;
  if (node.type === 'VarDecl' && node.kind === 'var') {
    for (const decl of node.declarations) collectPatternNames(decl.id, out);
  }
  for (const key of Object.keys(node)) {
    if (key === 'line' || key === 'col') continue;
    collectVarNames(node[key], out);
  }
  return out;
}
export function collectPatternNames(pattern, out = new Set()) {
  if (!pattern) return out;
  if (pattern.type === 'Identifier') out.add(pattern.name);
  else if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') collectPatternNames(prop.argument, out);
      else collectPatternNames(prop.value, out);
    }
  } else if (pattern.type === 'ArrayPattern') {
    for (const el of pattern.elements) collectPatternNames(el, out);
  } else if (pattern.type === 'RestElement') collectPatternNames(pattern.argument, out);
  else if (pattern.type === 'AssignmentPattern') collectPatternNames(pattern.left, out);
  return out;
}
export function collectFunctionDecls(statements) {
  const out = [];
  for (const stmt of statements || []) {
    if (stmt && stmt.type === 'FunctionDecl' && stmt.id) out.push(stmt);
    if (stmt && stmt.type === 'ExportDecl' && stmt.declaration && stmt.declaration.type === 'FunctionDecl') {
      out.push(stmt.declaration);
    }
  }
  return out;
}
export function collectLexicalDecls(statements) {
  const out = [];
  for (const stmt of statements || []) {
    const node = stmt && stmt.type === 'ExportDecl' ? stmt.declaration : stmt;
    if (!node) continue;
    if (node.type === 'VarDecl' && node.kind !== 'var') {
      for (const decl of node.declarations) {
        for (const name of collectPatternNames(decl.id)) out.push({ name, kind: node.kind, node });
      }
    } else if (node.type === 'ClassDecl' && node.id) {
      out.push({ name: node.id.name, kind: 'class', node });
    }
  }
  return out;
}
