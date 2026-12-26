import { TypeErrorPaw } from './errors.mjs';
import {
  prune, showType, freeTypeVars, KIND_STAR, kindFun,
} from './types.mjs';

export class ClassRegistry {
  constructor() {
    this.classes = new Map();
    this.instances = new Map();
    this.registerBuiltinClasses();
    this.registerBuiltinInstances();
  }
  registerBuiltinClasses() {
    const defs = [
      ['Eq', KIND_STAR, ['eq', '/=']],
      ['Ord', KIND_STAR, ['compare', '<', '<=', '>', '>=', 'max', 'min']],
      ['Show', KIND_STAR, ['show']],
      ['Num', KIND_STAR, ['plus', 'minus', 'times', 'negate', 'abs', 'signum']],
      ['Functor', kindFun(KIND_STAR, KIND_STAR), ['fmap']],
      ['Applicative', kindFun(KIND_STAR, KIND_STAR), ['pure', '<*>']],
      ['Monad', kindFun(KIND_STAR, KIND_STAR), ['>>=', '>>', 'return']],
      ['Enum', KIND_STAR, ['succ', 'pred']],
      ['Bounded', KIND_STAR, ['minBound', 'maxBound']],
    ];
    for (const [name, kind, methods] of defs) {
      this.classes.set(name, {
        name,
        params: ['a'],
        paramKinds: [kind],
        superclasses: name === 'Ord' ? ['Eq'] : name === 'Monad' ? ['Applicative'] : [],
        methods: methods.map((m) => ({ name: m, type: null, builtin: true })),
        builtin: true,
      });
    }
  }
  registerBuiltinInstances() {
    const scalar = ['Int', 'Float', 'Bool', 'Char', 'Unit', 'Ordering'];
    for (const head of scalar) {
      this.addInstance('Eq', head, { builtin: true });
      this.addInstance('Ord', head, { builtin: true });
      this.addInstance('Show', head, { builtin: true });
    }
    for (const head of ['Int', 'Float']) {
      this.addInstance('Num', head, { builtin: true });
      this.addInstance('Enum', head, { builtin: true });
    }
    for (const head of ['List', 'Maybe', 'IO', 'Either']) {
      this.addInstance('Functor', head, { builtin: true });
      this.addInstance('Applicative', head, { builtin: true });
    }
    for (const head of ['List', 'Maybe', 'IO']) {
      this.addInstance('Monad', head, { builtin: true });
    }
    for (const head of ['List', 'Maybe', 'Either']) {
      this.addInstance('Eq', head, { builtin: true, structural: true });
      this.addInstance('Ord', head, { builtin: true, structural: true });
      this.addInstance('Show', head, { builtin: true, structural: true });
    }
    for (let i = 2; i <= 8; i += 1) {
      this.addInstance('Eq', `Tuple${i}`, { builtin: true, structural: true });
      this.addInstance('Ord', `Tuple${i}`, { builtin: true, structural: true });
      this.addInstance('Show', `Tuple${i}`, { builtin: true, structural: true });
    }
  }
  clone() {
    const copy = Object.create(ClassRegistry.prototype);
    copy.classes = new Map(this.classes);
    copy.instances = new Map();
    for (const [key, value] of this.instances) {
      copy.instances.set(key, { ...value, methods: new Map(value.methods || []) });
    }
    return copy;
  }
  defineClass(decl) {
    if (this.classes.has(decl.name) && !this.classes.get(decl.name).builtin) {
      throw new TypeErrorPaw(`duplicate class '${decl.name}'`, decl.pos);
    }
    const superclasses = (decl.constraints || []).map((c) => c.className);
    this.classes.set(decl.name, {
      name: decl.name,
      params: decl.params,
      paramKinds: decl.params.map(() => KIND_STAR),
      superclasses,
      methods: decl.methods,
      builtin: false,
    });
  }
  hasClass(name) {
    return this.classes.has(name);
  }
  getClass(name) {
    return this.classes.get(name) || null;
  }
  instanceKey(className, head) {
    return `${className}:${head}`;
  }
  addInstance(className, head, info = {}) {
    const key = this.instanceKey(className, head);
    const existing = this.instances.get(key);
    if (existing && !existing.builtin && !info.builtin) {
      throw new TypeErrorPaw(`duplicate instance ${className} ${head}`, info.pos || null);
    }
    const record = {
      className,
      head,
      builtin: Boolean(info.builtin),
      structural: Boolean(info.structural),
      deriving: Boolean(info.deriving),
      constraints: info.constraints || [],
      methods: info.methods || new Map(),
      pos: info.pos || null,
    };
    this.instances.set(key, record);
    return record;
  }
  getInstance(className, head) {
    return this.instances.get(this.instanceKey(className, head)) || null;
  }
  hasInstance(className, head) {
    return this.instances.has(this.instanceKey(className, head));
  }
  listInstances(className = null) {
    const out = [];
    for (const record of this.instances.values()) {
      if (!className || record.className === className) out.push(record);
    }
    return out;
  }
  listClasses() {
    return [...this.classes.values()];
  }
}
export function constraintKey(constraint) {
  return `${constraint.className} ${showType(constraint.type)}`;
}
export function dedupeConstraints(constraints) {
  const seen = new Map();
  for (const c of constraints) {
    const key = constraintKey(c);
    if (!seen.has(key)) seen.set(key, c);
  }
  return [...seen.values()];
}
export function expandSuperclasses(registry, constraints) {
  const out = [...constraints];
  const queue = [...constraints];
  while (queue.length > 0) {
    const current = queue.shift();
    const cls = registry.getClass(current.className);
    if (!cls) continue;
    for (const superclass of cls.superclasses) {
      const added = { className: superclass, type: current.type, pos: current.pos };
      if (!out.some((c) => constraintKey(c) === constraintKey(added))) {
        out.push(added);
        queue.push(added);
      }
    }
  }
  return out;
}
export class ConstraintSolver {
  constructor(registry, dataDecls) {
    this.registry = registry;
    this.dataDecls = dataDecls;
  }
  solveAll(constraints, options = {}) {
    const quantified = options.quantified || new Set();
    const envFree = options.envFree || new Set();
    const residual = [];
    for (const constraint of dedupeConstraints(constraints)) {
      const result = this.solve(constraint, quantified, envFree, new Set());
      if (result === 'residual') residual.push(constraint);
    }
    return residual;
  }
  solve(constraint, quantified, envFree, visiting) {
    const cls = this.registry.getClass(constraint.className);
    if (!cls) {
      throw new TypeErrorPaw(`unknown class '${constraint.className}'`, constraint.pos);
    }
    let type = prune(constraint.type);
    if (type.kind === 'tapp') {
      const fn = prune(type.fn);
      if (fn.kind === 'tvar') {
        if (quantified.has(fn.id) || envFree.has(fn.id)) return 'residual';
        throw new TypeErrorPaw(
          `ambiguous type: cannot determine ${constraint.className} ${showType(type)}`,
          constraint.pos,
        );
      }
      type = fn.kind === 'tcon'
        ? { kind: 'tcon', name: fn.name, args: [...fn.args, ...type.args] }
        : type;
    }
    if (type.kind === 'tvar') {
      if (quantified.has(type.id) || envFree.has(type.id)) return 'residual';
      if (constraint.className === 'Num') {
        type.link = { kind: 'tcon', name: 'Int', args: [] };
        return 'solved';
      }
      throw new TypeErrorPaw(
        `ambiguous type: cannot determine ${constraint.className} ${showType(type)}`,
        constraint.pos,
      );
    }
    const key = `${constraint.className}:${showType(type)}`;
    if (visiting.has(key)) return 'solved';
    visiting.add(key);
    const instance = this.registry.getInstance(constraint.className, type.name);
    if (instance) {
      if (instance.structural || instance.deriving) {
        for (const arg of type.args) {
          this.solve(
            { className: constraint.className, type: arg, pos: constraint.pos },
            quantified,
            envFree,
            visiting,
          );
        }
      }
      return 'solved';
    }
    if (this.canDeriveStructurally(constraint.className, type)) {
      const decl = this.dataDecls.get(type.name);
      if (decl) {
        for (const arg of type.args) {
          this.solve(
            { className: constraint.className, type: arg, pos: constraint.pos },
            quantified,
            envFree,
            visiting,
          );
        }
      }
      return 'solved';
    }
    throw new TypeErrorPaw(
      `no instance for ${constraint.className} ${showType(type)}`,
      constraint.pos,
    );
  }
  canDeriveStructurally(className, type) {
    if (!['Eq', 'Ord', 'Show'].includes(className)) return false;
    const decl = this.dataDecls.get(type.name);
    if (!decl) return false;
    return decl.deriving.includes(className);
  }
  checkConstraintKnown(constraint) {
    if (!this.registry.hasClass(constraint.className)) {
      throw new TypeErrorPaw(`unknown class '${constraint.className}'`, constraint.pos);
    }
  }
}
export function splitConstraints(constraints, quantifiedIds) {
  const kept = [];
  const residual = [];
  for (const c of constraints) {
    const vars = [...freeTypeVars(c.type).keys()];
    if (vars.length > 0 && vars.every((id) => quantifiedIds.has(id))) kept.push(c);
    else residual.push(c);
  }
  return { kept, residual };
}
export function typeHeadOfValue(value) {
  if (!value || typeof value !== 'object') return null;
  switch (value.tag) {
    case 'int': return 'Int';
    case 'float': return 'Float';
    case 'bool': return 'Bool';
    case 'char': return 'Char';
    case 'string': return 'List';
    case 'unit': return 'Unit';
    case 'tuple': return `Tuple${value.items.length}`;
    case 'ctor': return value.typeName || value.name;
    case 'io': return 'IO';
    default: return null;
  }
}
export class DispatchTable {
  constructor() {
    this.methods = new Map();
  }
  key(className, head, method) {
    return `${className}:${head}:${method}`;
  }
  register(className, head, method, thunk) {
    this.methods.set(this.key(className, head, method), thunk);
  }
  lookup(className, head, method) {
    return this.methods.get(this.key(className, head, method)) || null;
  }
  has(className, head, method) {
    return this.methods.has(this.key(className, head, method));
  }
  clone() {
    const copy = new DispatchTable();
    copy.methods = new Map(this.methods);
    return copy;
  }
  entries() {
    return [...this.methods.keys()];
  }
}
export const BUILTIN_CLASS_METHODS = Object.freeze({
  Eq: ['eq'],
  Ord: ['compare'],
  Show: ['show'],
  Num: ['plus', 'minus', 'times', 'negate', 'abs', 'signum'],
  Functor: ['fmap'],
  Monad: ['return'],
});
export function classOfMethod(registry, method) {
  for (const cls of registry.listClasses()) {
    if (cls.methods.some((m) => m.name === method)) return cls.name;
  }
  return null;
}
