import { derefWith, instantiateBound, isAtom, isCompound, isNumber, isString, isVar } from "./terms.mjs";
export class Env {
  constructor() {
    this.bindings = new Map();
    this.trail = [];
  }
  deref(term) {
    return derefWith(term, (variable) => this.bindings.get(variable.id));
  }
  isBound(variable) {
    return this.bindings.has(variable.id);
  }
  lookup(variable) {
    return this.bindings.get(variable.id);
  }
  bind(variable, term) {
    const resolved = this.deref(variable);
    if (!isVar(resolved)) return false;
    const value = this.deref(term);
    if (isVar(value) && value.id === resolved.id) return true;
    this.bindings.set(resolved.id, value);
    this.trail.push(resolved.id);
    return true;
  }
  mark() {
    return this.trail.length;
  }
  undo(mark) {
    while (this.trail.length > mark) {
      const id = this.trail.pop();
      this.bindings.delete(id);
    }
  }
  snapshotBindings() {
    return new Map(this.bindings);
  }
  restoreBindings(snapshot) {
    this.bindings = new Map(snapshot);
    this.trail = [...snapshot.keys()];
  }
  clone() {
    const copy = new Env();
    copy.bindings = new Map(this.bindings);
    copy.trail = [...this.trail];
    return copy;
  }
  get size() {
    return this.bindings.size;
  }
  instantiate(term) {
    return instantiateBound(term, (t) => this.deref(t));
  }
  solutionFor(namedVars) {
    const varMap = new Map();
    const bindings = new Map();
    for (const variable of namedVars) {
      if (variable.name === "_") continue;
      const instantiated = instantiateBound(variable, (t) => this.deref(t), varMap);
      if (isVar(instantiated) && instantiated.name === variable.name) continue;
      bindings.set(variable.name, instantiated);
    }
    return bindings;
  }
}
export function occursCheck(variable, term, env) {
  const resolved = env.deref(term);
  if (isVar(resolved)) return resolved.id === variable.id;
  if (isCompound(resolved)) return resolved.args.some((arg) => occursCheck(variable, arg, env));
  return false;
}
export function unify(left, right, env, options = {}) {
  const a = env.deref(left);
  const b = env.deref(right);
  if (isVar(a) && isVar(b) && a.id === b.id) return true;
  if (isVar(a)) {
    if (options.occursCheck && occursCheck(a, b, env)) return false;
    return env.bind(a, b);
  }
  if (isVar(b)) {
    if (options.occursCheck && occursCheck(b, a, env)) return false;
    return env.bind(b, a);
  }
  if (a.type !== b.type) return false;
  if (isAtom(a)) return a.name === b.name;
  if (isNumber(a)) return a.value === b.value;
  if (isString(a)) return a.value === b.value;
  if (isCompound(a)) {
    if (a.functor !== b.functor || a.args.length !== b.args.length) return false;
    const mark = env.mark();
    for (let i = 0; i < a.args.length; i++) {
      if (!unify(a.args[i], b.args[i], env, options)) {
        env.undo(mark);
        return false;
      }
    }
    return true;
  }
  return false;
}
export function unifyMany(pairs, env, options = {}) {
  const mark = env.mark();
  for (const [left, right] of pairs) {
    if (!unify(left, right, env, options)) {
      env.undo(mark);
      return false;
    }
  }
  return true;
}
export function tryUnify(left, right, env, options = {}) {
  const mark = env.mark();
  const ok = unify(left, right, env, options);
  if (!ok) env.undo(mark);
  return ok;
}
export function unifiable(left, right, env, options = {}) {
  const mark = env.mark();
  const ok = unify(left, right, env, options);
  env.undo(mark);
  return ok;
}
export function unifyWithOccursCheck(left, right, env) {
  return unify(left, right, env, { occursCheck: true });
}
export function bindVarToTerm(variable, term, env, options = {}) {
  return unify(variable, term, env, options);
}
export function mostGeneralUnifier(left, right) {
  const env = new Env();
  if (!unify(left, right, env)) return null;
  return env;
}
