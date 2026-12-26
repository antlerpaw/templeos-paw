import { TypeErrorPaw } from './errors.mjs';

let nextVarId = 0;
export class TypeVar {
  constructor(id = nextVarId++) {
    this.kind = 'tvar';
    this.id = id;
    this.link = null;
    this.nameHint = null;
  }
}
export class TypeCon {
  constructor(name, args = []) {
    this.kind = 'tcon';
    this.name = name;
    this.args = args;
  }
}
export class TypeApp {
  constructor(fn, args) {
    this.kind = 'tapp';
    this.fn = fn;
    this.args = args;
  }
}
export function freshVar(hint = null) {
  const v = new TypeVar();
  v.nameHint = hint;
  return v;
}
export function resetTypeVars() {
  nextVarId = 0;
}
export const tInt = () => new TypeCon('Int');
export const tFloat = () => new TypeCon('Float');
export const tBool = () => new TypeCon('Bool');
export const tChar = () => new TypeCon('Char');
export const tUnit = () => new TypeCon('Unit');
export const tString = () => tList(tChar());
export const tList = (elem) => new TypeCon('List', [elem]);
export const tMaybe = (elem) => new TypeCon('Maybe', [elem]);
export const tIO = (elem) => new TypeCon('IO', [elem]);
export const tFun = (a, b) => new TypeCon('->', [a, b]);
export const tTuple = (elems) => new TypeCon(`Tuple${elems.length}`, elems);
export function prune(type) {
  if (type.kind === 'tvar' && type.link) {
    type.link = prune(type.link);
    return type.link;
  }
  return type;
}
export function occursIn(variable, type) {
  const t = prune(type);
  if (t.kind === 'tvar') return t.id === variable.id;
  if (t.kind === 'tapp') {
    return occursIn(variable, t.fn) || t.args.some((arg) => occursIn(variable, arg));
  }
  return t.args.some((arg) => occursIn(variable, arg));
}
export function freeTypeVars(type, out = new Map()) {
  const t = prune(type);
  if (t.kind === 'tvar') {
    if (!out.has(t.id)) out.set(t.id, t);
    return out;
  }
  if (t.kind === 'tapp') freeTypeVars(t.fn, out);
  for (const arg of t.args) freeTypeVars(arg, out);
  return out;
}
export function typeHead(type) {
  const t = prune(type);
  if (t.kind === 'tvar') return null;
  if (t.kind === 'tapp') return typeHead(t.fn);
  return t.name;
}
export function appliedType(type) {
  const t = prune(type);
  if (t.kind === 'tapp') {
    const fn = prune(t.fn);
    if (fn.kind === 'tcon') return new TypeCon(fn.name, [...fn.args, ...t.args]);
    return t;
  }
  return t;
}
export function isFunctionType(type) {
  return typeHead(type) === '->';
}
export function functionParts(type) {
  const t = prune(type);
  if (t.kind === 'tcon' && t.name === '->') {
    return { arg: t.args[0], result: t.args[1] };
  }
  return null;
}
export function flattenFunction(type) {
  const parts = [];
  let current = prune(type);
  while (current.kind === 'tcon' && current.name === '->') {
    parts.push(current.args[0]);
    current = prune(current.args[1]);
  }
  return { args: parts, result: current };
}
export function cloneType(type, varMap = new Map()) {
  const t = prune(type);
  if (t.kind === 'tvar') {
    if (!varMap.has(t.id)) {
      const copy = freshVar(t.nameHint);
      varMap.set(t.id, copy);
    }
    return varMap.get(t.id);
  }
  if (t.kind === 'tapp') {
    return new TypeApp(cloneType(t.fn, varMap), t.args.map((a) => cloneType(a, varMap)));
  }
  return new TypeCon(t.name, t.args.map((a) => cloneType(a, varMap)));
}
export class Scheme {
  constructor(vars, type, constraints = []) {
    this.vars = vars;
    this.type = type;
    this.constraints = constraints;
  }
  instantiate(collectConstraint = null, pos = null) {
    const map = new Map();
    for (const id of this.vars) map.set(id, freshVar());
    const copyWith = (type) => {
      const t = prune(type);
      if (t.kind === 'tvar') {
        return map.get(t.id) || t;
      }
      if (t.kind === 'tapp') {
        return new TypeApp(copyWith(t.fn), t.args.map(copyWith));
      }
      return new TypeCon(t.name, t.args.map(copyWith));
    };
    if (collectConstraint) {
      for (const c of this.constraints) {
        collectConstraint({
          className: c.className,
          type: copyWith(c.type),
          pos: pos || c.pos || null,
        });
      }
    }
    return copyWith(this.type);
  }
}
export function monoScheme(type, constraints = []) {
  return new Scheme([], type, constraints);
}
export function generalize(envFreeIds, type, constraints = []) {
  const vars = [];
  for (const [id] of freeTypeVars(type)) {
    if (!envFreeIds.has(id)) vars.push(id);
  }
  const varSet = new Set(vars);
  const kept = [];
  const residual = [];
  const seenConstraints = new Set();
  for (const c of constraints) {
    const key = `${c.className} ${showType(c.type)}`;
    if (seenConstraints.has(key)) continue;
    seenConstraints.add(key);
    const cVars = [...freeTypeVars(c.type).keys()];
    const allQuantified = cVars.length > 0 && cVars.every((id) => varSet.has(id));
    const mentionsQuantified = cVars.some((id) => varSet.has(id));
    if (allQuantified) {
      kept.push(c);
    } else if (!mentionsQuantified) {
      residual.push(c);
    } else {
      kept.push(c);
    }
  }
  return { scheme: new Scheme(vars, type, kept), residual };
}
export function envFreeVarIds(env) {
  const ids = new Set();
  for (const scheme of env.values()) {
    const quantified = new Set(scheme.vars);
    for (const [id] of freeTypeVars(scheme.type)) {
      if (!quantified.has(id)) ids.add(id);
    }
    for (const c of scheme.constraints) {
      for (const [id] of freeTypeVars(c.type)) {
        if (!quantified.has(id)) ids.add(id);
      }
    }
  }
  return ids;
}
export function unify(a, b, pos = null, context = '') {
  const left = prune(a);
  const right = prune(b);
  if (left.kind === 'tvar' && right.kind === 'tvar' && left.id === right.id) {
    return;
  }
  if (left.kind === 'tvar') {
    bindVar(left, right, pos, context);
    return;
  }
  if (right.kind === 'tvar') {
    bindVar(right, left, pos, context);
    return;
  }
  if (left.kind === 'tapp' || right.kind === 'tapp') {
    unifyApplied(left, right, pos, context);
    return;
  }
  if (left.name !== right.name || left.args.length !== right.args.length) {
    throw new TypeErrorPaw(
      `cannot unify ${showType(left)} with ${showType(right)}${context ? ` (${context})` : ''}`,
      pos,
    );
  }
  for (let i = 0; i < left.args.length; i += 1) {
    unify(left.args[i], right.args[i], pos, context);
  }
}
function unifyApplied(left, right, pos, context) {
  const l = appliedType(left);
  const r = appliedType(right);
  if (l.kind === 'tcon' && r.kind === 'tcon') {
    unify(l, r, pos, context);
    return;
  }
  if (l.kind === 'tapp' && r.kind === 'tapp') {
    if (l.args.length !== r.args.length) {
      throw new TypeErrorPaw(
        `cannot unify ${showType(l)} with ${showType(r)}${context ? ` (${context})` : ''}`,
        pos,
      );
    }
    unify(l.fn, r.fn, pos, context);
    for (let i = 0; i < l.args.length; i += 1) unify(l.args[i], r.args[i], pos, context);
    return;
  }
  const appSide = l.kind === 'tapp' ? l : r;
  const conSide = l.kind === 'tapp' ? r : l;
  const fn = prune(appSide.fn);
  if (fn.kind === 'tvar' && conSide.kind === 'tcon') {
    if (conSide.args.length < appSide.args.length) {
      throw new TypeErrorPaw(
        `cannot unify ${showType(l)} with ${showType(r)}${context ? ` (${context})` : ''}`,
        pos,
      );
    }
    const prefix = conSide.args.slice(0, conSide.args.length - appSide.args.length);
    const suffix = conSide.args.slice(conSide.args.length - appSide.args.length);
    bindVar(fn, new TypeCon(conSide.name, prefix), pos, context);
    for (let i = 0; i < suffix.length; i += 1) {
      unify(appSide.args[i], suffix[i], pos, context);
    }
    return;
  }
  throw new TypeErrorPaw(
    `cannot unify ${showType(l)} with ${showType(r)}${context ? ` (${context})` : ''}`,
    pos,
  );
}
function bindVar(variable, type, pos, context) {
  if (occursIn(variable, type)) {
    throw new TypeErrorPaw(
      `occurs check failed: ${showType(variable)} occurs in ${showType(type)}`
      + `${context ? ` (${context})` : ''}; infinite type`,
      pos,
    );
  }
  variable.link = type;
}
export function typesEqual(a, b) {
  const left = prune(a);
  const right = prune(b);
  if (left.kind !== right.kind) return false;
  if (left.kind === 'tvar') return left.id === right.id;
  if (left.kind === 'tapp') {
    return typesEqual(left.fn, right.fn)
      && left.args.length === right.args.length
      && left.args.every((arg, i) => typesEqual(arg, right.args[i]));
  }
  if (left.name !== right.name || left.args.length !== right.args.length) return false;
  return left.args.every((arg, i) => typesEqual(arg, right.args[i]));
}
const VAR_NAMES = 'abcdefghijklmnopqrstuvwxyz';
export function varName(index) {
  if (index < VAR_NAMES.length) return VAR_NAMES[index];
  return `${VAR_NAMES[index % VAR_NAMES.length]}${Math.floor(index / VAR_NAMES.length)}`;
}
export function showType(type, constraints = []) {
  const names = new Map();
  const nameFor = (variable) => {
    if (!names.has(variable.id)) {
      names.set(variable.id, varName(names.size));
    }
    return names.get(variable.id);
  };
  const render = (t, prec = 0) => {
    const current = prune(t);
    if (current.kind === 'tvar') return nameFor(current);
    if (current.kind === 'tapp') {
      const applied = appliedType(current);
      if (applied.kind === 'tcon') return render(applied, prec);
      const text = `${render(current.fn, 2)} ${current.args.map((a) => render(a, 2)).join(' ')}`;
      return prec > 1 ? `(${text})` : text;
    }
    if (current.name === '->') {
      const text = `${render(current.args[0], 1)} -> ${render(current.args[1], 0)}`;
      return prec > 0 ? `(${text})` : text;
    }
    if (current.name === 'List') {
      if (current.args.length === 0) return 'List';
      const elem = prune(current.args[0]);
      if (elem.kind === 'tcon' && elem.name === 'Char') return 'String';
      return `[${render(current.args[0], 0)}]`;
    }
    if (/^Tuple\d+$/.test(current.name)) {
      if (current.args.length === 0) return '()';
      return `(${current.args.map((a) => render(a, 0)).join(', ')})`;
    }
    if (current.name === 'Unit') return '()';
    if (current.args.length === 0) return current.name;
    const text = `${current.name} ${current.args.map((a) => render(a, 2)).join(' ')}`;
    return prec > 1 ? `(${text})` : text;
  };
  let prefix = '';
  if (constraints.length > 0) {
    const parts = constraints.map((c) => `${c.className} ${render(c.type, 2)}`);
    prefix = parts.length === 1 ? `${parts[0]} => ` : `(${parts.join(', ')}) => `;
  }
  return prefix + render(type, 0);
}
export function showScheme(scheme) {
  return showType(scheme.type, scheme.constraints);
}
export const KIND_STAR = Object.freeze({ kind: 'star' });
export function kindFun(a, b) {
  return { kind: 'kfun', left: a, right: b };
}
export function showKind(kind) {
  if (!kind || kind.kind === 'star') return '*';
  const left = kind.left.kind === 'kfun' ? `(${showKind(kind.left)})` : showKind(kind.left);
  return `${left} -> ${showKind(kind.right)}`;
}
export function kindArity(kind) {
  let count = 0;
  let current = kind;
  while (current && current.kind === 'kfun') {
    count += 1;
    current = current.right;
  }
  return count;
}
export function kindForArity(arity) {
  let kind = KIND_STAR;
  for (let i = 0; i < arity; i += 1) {
    kind = kindFun(KIND_STAR, kind);
  }
  return kind;
}
export function kindsEqual(a, b) {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'star') return true;
  return kindsEqual(a.left, b.left) && kindsEqual(a.right, b.right);
}
export class KindEnv {
  constructor() {
    this.constructors = new Map();
    this.register('Int', 0);
    this.register('Float', 0);
    this.register('Bool', 0);
    this.register('Char', 0);
    this.register('Unit', 0);
    this.register('List', 1);
    this.register('Maybe', 1);
    this.register('Either', 2);
    this.register('IO', 1);
    this.register('Ordering', 0);
    this.register('->', 2);
    for (let i = 2; i <= 8; i += 1) this.register(`Tuple${i}`, i);
  }
  register(name, arity, kind = null) {
    this.constructors.set(name, kind || kindForArity(arity));
  }
  lookup(name) {
    return this.constructors.get(name) || null;
  }
  has(name) {
    return this.constructors.has(name);
  }
  clone() {
    const copy = new KindEnv();
    copy.constructors = new Map(this.constructors);
    return copy;
  }
}
export function checkKindOfTypeExpr(typeExpr, kindEnv, varKinds = new Map(), aliases = new Map()) {
  if (!typeExpr) return KIND_STAR;
  switch (typeExpr.kind) {
    case 'tvar':
      return varKinds.get(typeExpr.name) || KIND_STAR;
    case 'tlist': {
      const elemKind = checkKindOfTypeExpr(typeExpr.elem, kindEnv, varKinds, aliases);
      if (!kindsEqual(elemKind, KIND_STAR)) {
        throw new TypeErrorPaw(`list element must have kind *, got ${showKind(elemKind)}`, typeExpr.pos);
      }
      return KIND_STAR;
    }
    case 'ttuple': {
      for (const elem of typeExpr.elems) {
        const k = checkKindOfTypeExpr(elem, kindEnv, varKinds, aliases);
        if (!kindsEqual(k, KIND_STAR)) {
          throw new TypeErrorPaw(`tuple element must have kind *, got ${showKind(k)}`, typeExpr.pos);
        }
      }
      return KIND_STAR;
    }
    case 'tfun': {
      const a = checkKindOfTypeExpr(typeExpr.left, kindEnv, varKinds, aliases);
      const b = checkKindOfTypeExpr(typeExpr.right, kindEnv, varKinds, aliases);
      if (!kindsEqual(a, KIND_STAR) || !kindsEqual(b, KIND_STAR)) {
        throw new TypeErrorPaw('function type arguments must have kind *', typeExpr.pos);
      }
      return KIND_STAR;
    }
    case 'tcon': {
      if (typeExpr.name === 'String') return KIND_STAR;
      const alias = aliases.get(typeExpr.name);
      const ctorKind = kindEnv.lookup(typeExpr.name)
        || (alias ? kindForArity(alias.params.length) : null);
      if (!ctorKind) {
        throw new TypeErrorPaw(`unknown type constructor '${typeExpr.name}'`, typeExpr.pos);
      }
      let kind = ctorKind;
      for (const arg of typeExpr.args) {
        if (kind.kind !== 'kfun') {
          throw new TypeErrorPaw(
            `type constructor '${typeExpr.name}' applied to too many arguments`,
            typeExpr.pos,
          );
        }
        const argKind = checkKindOfTypeExpr(arg, kindEnv, varKinds, aliases);
        if (!kindsEqual(argKind, kind.left)) {
          throw new TypeErrorPaw(
            `kind mismatch for '${typeExpr.name}': expected ${showKind(kind.left)}, got ${showKind(argKind)}`,
            arg.pos,
          );
        }
        kind = kind.right;
      }
      return kind;
    }
    case 'tapp': {
      let kind = checkKindOfTypeExpr(typeExpr.fn, kindEnv, varKinds, aliases);
      for (const arg of typeExpr.args) {
        if (kind.kind !== 'kfun') {
          throw new TypeErrorPaw('type applied to too many arguments', typeExpr.pos);
        }
        const argKind = checkKindOfTypeExpr(arg, kindEnv, varKinds, aliases);
        if (!kindsEqual(argKind, kind.left)) {
          throw new TypeErrorPaw(
            `kind mismatch: expected ${showKind(kind.left)}, got ${showKind(argKind)}`,
            arg.pos,
          );
        }
        kind = kind.right;
      }
      return kind;
    }
    case 'tconstrained':
      return checkKindOfTypeExpr(typeExpr.type, kindEnv, varKinds, aliases);
    default:
      throw new TypeErrorPaw(`unknown type expression ${typeExpr.kind}`, typeExpr.pos);
  }
}
export function requireStarKind(typeExpr, kindEnv, varKinds, aliases, what = 'type') {
  const kind = checkKindOfTypeExpr(typeExpr, kindEnv, varKinds, aliases);
  if (!kindsEqual(kind, KIND_STAR)) {
    throw new TypeErrorPaw(
      `${what} must have kind *, got ${showKind(kind)}`,
      typeExpr.pos,
    );
  }
  return kind;
}
