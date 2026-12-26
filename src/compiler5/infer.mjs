import { TypeErrorPaw } from './errors.mjs';
import * as A from './ast.mjs';
import { parseTypeString } from './parser.mjs';
import {
  TypeCon, TypeApp, freshVar, prune, unify, showType, showScheme, Scheme,
  monoScheme, generalize, envFreeVarIds, freeTypeVars, tInt, tFloat,
  tBool, tChar, tUnit, tList, tFun, tTuple, KindEnv, checkKindOfTypeExpr,
  requireStarKind, kindsEqual, showKind, KIND_STAR, kindFun,
} from './types.mjs';
import { ClassRegistry, ConstraintSolver, dedupeConstraints } from './classes.mjs';

export class InferState {
  constructor() {
    this.env = new Map();
    this.data = new Map();
    this.ctors = new Map();
    this.aliases = new Map();
    this.classes = new ClassRegistry();
    this.kinds = new KindEnv();
    this.signatures = new Map();
    this.registerBaseData();
    this.registerBuiltins();
  }
  registerBaseData() {
    const a = freshVar('a');
    const b = freshVar('b');
    const defs = [
      ['Bool', [], [['True', []], ['False', []]]],
      ['Ordering', [], [['LT', []], ['EQ', []], ['GT', []]]],
      ['List', [a], [['Nil', []], ['Cons', [a, tList(a)]]]],
      ['Maybe', [a], [['Nothing', []], ['Just', [a]]]],
      ['Either', [a, b], [['Left', [a]], ['Right', [b]]]],
      ['IO', [a], []],
      ['Unit', [], []],
    ];
    for (const [name, params, ctors] of defs) {
      this.data.set(name, {
        name,
        params: params.map((_, i) => String.fromCharCode(97 + i)),
        ctors: ctors.map(([ctorName, fields]) => ({ name: ctorName, fields })),
        deriving: ['Eq', 'Ord', 'Show'],
        builtin: true,
      });
      this.kinds.register(name, params.length);
      for (const [ctorName, fields] of ctors) {
        const result = new TypeCon(name, params);
        let type = result;
        for (let i = fields.length - 1; i >= 0; i -= 1) {
          type = tFun(fields[i], type);
        }
        const scheme = new Scheme(params.map((p) => p.id), type, []);
        this.ctors.set(ctorName, {
          name: ctorName,
          typeName: name,
          arity: fields.length,
          scheme,
        });
        this.env.set(ctorName, scheme);
      }
    }
    this.aliases.set('String', {
      name: 'String',
      params: [],
      type: A.node('tlist', { elem: A.node('tcon', { name: 'Char', args: [] }, null) }, null),
    });
  }
  schemeFromString(text) {
    const typeExpr = parseTypeString(text);
    const { type, constraints } = this.convertType(typeExpr, new Map());
    const vars = [...freeTypeVars(type).keys()];
    for (const c of constraints) {
      for (const id of freeTypeVars(c.type).keys()) {
        if (!vars.includes(id)) vars.push(id);
      }
    }
    return new Scheme(vars, type, constraints);
  }
  registerBuiltins() {
    const builtins = {
      '+': 'Num a => a -> a -> a',
      '-': 'Num a => a -> a -> a',
      '*': 'Num a => a -> a -> a',
      '/': 'Float -> Float -> Float',
      '%': 'Int -> Int -> Int',
      '^': 'Num a => a -> Int -> a',
      '==': 'Eq a => a -> a -> Bool',
      '/=': 'Eq a => a -> a -> Bool',
      '<': 'Ord a => a -> a -> Bool',
      '<=': 'Ord a => a -> a -> Bool',
      '>': 'Ord a => a -> a -> Bool',
      '>=': 'Ord a => a -> a -> Bool',
      '++': '[a] -> [a] -> [a]',
      '.': '(b -> c) -> (a -> b) -> a -> c',
      '>>=': 'Monad m => m a -> (a -> m b) -> m b',
      '>>': 'Monad m => m a -> m b -> m b',
      '<$>': 'Functor f => (a -> b) -> f a -> f b',
      '<*>': 'Applicative f => f (a -> b) -> f a -> f b',
      eq: 'Eq a => a -> a -> Bool',
      compare: 'Ord a => a -> a -> Ordering',
      show: 'Show a => a -> String',
      plus: 'Num a => a -> a -> a',
      minus: 'Num a => a -> a -> a',
      times: 'Num a => a -> a -> a',
      negate: 'Num a => a -> a',
      abs: 'Num a => a -> a',
      signum: 'Num a => a -> a',
      fmap: 'Functor f => (a -> b) -> f a -> f b',
      pure: 'Applicative f => a -> f a',
      return: 'Monad m => a -> m a',
      not: 'Bool -> Bool',
      otherwise: 'Bool',
      undefined: 'a',
      error: 'String -> a',
      seq: 'a -> b -> b',
      div: 'Int -> Int -> Int',
      mod: 'Int -> Int -> Int',
      rem: 'Int -> Int -> Int',
      quot: 'Int -> Int -> Int',
      sqrt: 'Float -> Float',
      sin: 'Float -> Float',
      cos: 'Float -> Float',
      tan: 'Float -> Float',
      exp: 'Float -> Float',
      log: 'Float -> Float',
      pi: 'Float',
      floor: 'Float -> Int',
      ceiling: 'Float -> Int',
      round: 'Float -> Int',
      intToFloat: 'Int -> Float',
      fromIntegral: 'Int -> Float',
      charCode: 'Char -> Int',
      codeChar: 'Int -> Char',
      putStrLn: 'String -> IO ()',
      putStr: 'String -> IO ()',
      print: 'Show a => a -> IO ()',
      getLine: 'IO String',
      readInt: 'String -> Int',
      readFloat: 'String -> Float',
      enumFrom: 'Int -> [Int]',
      enumFromTo: 'Int -> Int -> [Int]',
      enumFromThen: 'Int -> Int -> [Int]',
      enumFromThenTo: 'Int -> Int -> Int -> [Int]',
      trace: 'String -> a -> a',
      ':': 'a -> [a] -> [a]',
      '&&': 'Bool -> Bool -> Bool',
      '||': 'Bool -> Bool -> Bool',
      '$': '(a -> b) -> a -> b',
      '$!': '(a -> b) -> a -> b',
      succ: 'Int -> Int',
      subtract: 'Num a => a -> a -> a',
      pred: 'Int -> Int',
      isDigit: 'Char -> Bool',
      isAlpha: 'Char -> Bool',
      toUpper: 'Char -> Char',
      toLower: 'Char -> Char',
    };
    for (const [name, text] of Object.entries(builtins)) {
      this.env.set(name, this.schemeFromString(text));
    }
  }
  varKindsForConstraints(constraints) {
    const kinds = new Map();
    for (const c of constraints || []) {
      const cls = this.classes.getClass(c.className);
      if (!cls) {
        throw new TypeErrorPaw(`unknown class '${c.className}'`, c.pos || null);
      }
      const arg = c.args && c.args[0];
      if (arg && arg.kind === 'tvar') {
        kinds.set(arg.name, cls.paramKinds[0] || KIND_STAR);
      }
    }
    return kinds;
  }
  convertType(typeExpr, varMap = new Map(), depth = 0, varKindsOverride = null) {
    if (depth > 64) {
      throw new TypeErrorPaw('type alias expansion too deep (recursive alias?)', typeExpr.pos);
    }
    if (typeExpr.kind === 'tconstrained') {
      const varKinds = this.varKindsForConstraints(typeExpr.constraints);
      if (varKindsOverride) {
        for (const [k, v] of varKindsOverride) varKinds.set(k, v);
      }
      requireStarKind(typeExpr.type, this.kinds, varKinds, this.aliases);
      const inner = this.convertType(typeExpr.type, varMap, depth + 1, varKinds);
      const constraints = typeExpr.constraints.map((c) => {
        if (!this.classes.hasClass(c.className)) {
          throw new TypeErrorPaw(`unknown class '${c.className}'`, typeExpr.pos);
        }
        if (c.args.length !== 1) {
          throw new TypeErrorPaw(
            `class '${c.className}' takes one type argument in PawML lite`,
            typeExpr.pos,
          );
        }
        return {
          className: c.className,
          type: this.convertType(c.args[0], varMap, depth + 1).type,
          pos: typeExpr.pos,
        };
      });
      return { type: inner.type, constraints: [...constraints, ...inner.constraints] };
    }
    requireStarKind(typeExpr, this.kinds, varKindsOverride || new Map(), this.aliases);
    return { type: this.convertTypeInner(typeExpr, varMap, depth), constraints: [] };
  }
  convertTypeInner(typeExpr, varMap, depth = 0) {
    switch (typeExpr.kind) {
      case 'tvar': {
        if (!varMap.has(typeExpr.name)) {
          varMap.set(typeExpr.name, freshVar(typeExpr.name));
        }
        return varMap.get(typeExpr.name);
      }
      case 'tlist':
        return tList(this.convertTypeInner(typeExpr.elem, varMap, depth + 1));
      case 'ttuple':
        return tTuple(typeExpr.elems.map((e) => this.convertTypeInner(e, varMap, depth + 1)));
      case 'tfun':
        return tFun(
          this.convertTypeInner(typeExpr.left, varMap, depth + 1),
          this.convertTypeInner(typeExpr.right, varMap, depth + 1),
        );
      case 'tapp': {
        const fn = this.convertTypeInner(typeExpr.fn, varMap, depth + 1);
        const args = typeExpr.args.map((a) => this.convertTypeInner(a, varMap, depth + 1));
        const head = prune(fn);
        if (head.kind === 'tvar') {
          return new TypeApp(head, args);
        }
        if (head.kind === 'tapp') {
          return new TypeApp(head, args);
        }
        return new TypeCon(head.name, [...head.args, ...args]);
      }
      case 'tcon': {
        if (typeExpr.name === 'String' && typeExpr.args.length === 0) {
          return tList(tChar());
        }
        const alias = this.aliases.get(typeExpr.name);
        if (alias && typeExpr.name !== 'String') {
          if (alias.params.length !== typeExpr.args.length) {
            throw new TypeErrorPaw(
              `type alias '${typeExpr.name}' expects ${alias.params.length} arguments`,
              typeExpr.pos,
            );
          }
          const aliasVars = new Map();
          alias.params.forEach((param, i) => {
            aliasVars.set(param, this.convertTypeInner(typeExpr.args[i], varMap, depth + 1));
          });
          return this.convertTypeInner(alias.type, aliasVars, depth + 1);
        }
        if (!this.kinds.has(typeExpr.name) && !this.data.has(typeExpr.name)) {
          throw new TypeErrorPaw(`unknown type constructor '${typeExpr.name}'`, typeExpr.pos);
        }
        const expected = this.data.has(typeExpr.name)
          ? this.data.get(typeExpr.name).params.length
          : null;
        if (expected !== null && expected !== typeExpr.args.length) {
          throw new TypeErrorPaw(
            `type '${typeExpr.name}' expects ${expected} type arguments, got ${typeExpr.args.length}`,
            typeExpr.pos,
          );
        }
        return new TypeCon(
          typeExpr.name,
          typeExpr.args.map((a) => this.convertTypeInner(a, varMap, depth + 1)),
        );
      }
      case 'tconstrained':
        return this.convertType(typeExpr, varMap, depth + 1).type;
      default:
        throw new TypeErrorPaw(`unknown type expression ${typeExpr.kind}`, typeExpr.pos);
    }
  }
  registerData(decl) {
    const params = decl.params;
    if (new Set(params).size !== params.length) {
      throw new TypeErrorPaw(`duplicate type parameter in data ${decl.name}`, decl.pos);
    }
    const paramKinds = inferParamKinds(decl);
    let dataKind = KIND_STAR;
    for (let i = params.length - 1; i >= 0; i -= 1) {
      dataKind = kindFun(paramKinds.get(params[i]) || KIND_STAR, dataKind);
    }
    this.kinds.register(decl.name, params.length, dataKind);
    const varMap = new Map();
    for (const param of params) varMap.set(param, freshVar(param));
    const varKinds = new Map(params.map((p) => [p, paramKinds.get(p) || KIND_STAR]));
    const ctorRecords = [];
    for (const ctor of decl.ctors) {
      const existing = this.ctors.get(ctor.name);
      if (existing && existing.typeName !== decl.name) {
        throw new TypeErrorPaw(
          `constructor '${ctor.name}' already belongs to ${existing.typeName}`,
          ctor.pos,
        );
      }
      const fieldTypes = ctor.fields.map((field) => {
        requireStarKind(field, this.kinds, varKinds, this.aliases, 'constructor field');
        return this.convertTypeInner(field, varMap);
      });
      for (const name of varMap.keys()) {
        if (!params.includes(name)) {
          throw new TypeErrorPaw(
            `unbound type variable '${name}' in data ${decl.name}`,
            ctor.pos,
          );
        }
      }
      const result = new TypeCon(decl.name, params.map((p) => varMap.get(p)));
      let type = result;
      for (let i = fieldTypes.length - 1; i >= 0; i -= 1) {
        type = tFun(fieldTypes[i], type);
      }
      const scheme = new Scheme(params.map((p) => varMap.get(p).id), type, []);
      const record = {
        name: ctor.name,
        typeName: decl.name,
        arity: fieldTypes.length,
        scheme,
        fieldTypes,
      };
      ctorRecords.push(record);
      this.ctors.set(ctor.name, record);
      this.env.set(ctor.name, scheme);
    }
    this.data.set(decl.name, {
      name: decl.name,
      params,
      ctors: decl.ctors,
      deriving: decl.deriving || [],
      builtin: false,
    });
    for (const className of decl.deriving || []) {
      if (!this.classes.hasClass(className)) {
        throw new TypeErrorPaw(`cannot derive unknown class '${className}'`, decl.pos);
      }
      if (!['Eq', 'Ord', 'Show'].includes(className)) {
        throw new TypeErrorPaw(`deriving ${className} is not supported in PawML lite`, decl.pos);
      }
      this.classes.addInstance(className, decl.name, {
        deriving: true,
        structural: true,
        pos: decl.pos,
      });
    }
    return ctorRecords;
  }
  registerAlias(decl) {
    if (this.data.has(decl.name)) {
      throw new TypeErrorPaw(`'${decl.name}' is already a data type`, decl.pos);
    }
    this.aliases.set(decl.name, decl);
    this.kinds.register(decl.name, decl.params.length);
    const varMap = new Map(decl.params.map((p) => [p, freshVar(p)]));
    this.convertTypeInner(decl.type, varMap);
  }
  registerClass(decl) {
    this.classes.defineClass(decl);
    const cls = this.classes.getClass(decl.name);
    const paramKinds = new Map();
    const scanKind = (typeExpr) => {
      if (!typeExpr) return;
      if (typeExpr.kind === 'tapp' && typeExpr.fn.kind === 'tvar'
        && decl.params.includes(typeExpr.fn.name)) {
        let kind = KIND_STAR;
        for (let i = 0; i < typeExpr.args.length; i += 1) kind = kindFun(KIND_STAR, kind);
        paramKinds.set(typeExpr.fn.name, kind);
      }
      for (const key of ['elem', 'left', 'right', 'fn', 'type']) {
        if (typeExpr[key]) scanKind(typeExpr[key]);
      }
      for (const key of ['args', 'elems']) {
        if (Array.isArray(typeExpr[key])) typeExpr[key].forEach(scanKind);
      }
    };
    for (const method of decl.methods) scanKind(method.type);
    cls.paramKinds = decl.params.map((p) => paramKinds.get(p) || KIND_STAR);
    for (const method of decl.methods) {
      if (this.env.has(method.name) && !cls.builtin) {
        const existingClass = [...this.classes.listClasses()]
          .find((c) => c.name !== decl.name && c.methods.some((m) => m.name === method.name));
        if (existingClass) {
          throw new TypeErrorPaw(
            `method '${method.name}' already belongs to class ${existingClass.name}`,
            method.pos,
          );
        }
      }
      const varMap = new Map();
      const { type, constraints } = this.convertType(method.type, varMap, 0, paramKinds);
      const paramVar = varMap.get(decl.params[0]) || freshVar(decl.params[0]);
      const allConstraints = [
        { className: decl.name, type: paramVar, pos: method.pos },
        ...constraints,
      ];
      const vars = [...freeTypeVars(type).keys()];
      for (const c of allConstraints) {
        for (const id of freeTypeVars(c.type).keys()) {
          if (!vars.includes(id)) vars.push(id);
        }
      }
      const scheme = new Scheme(vars, type, allConstraints);
      method.scheme = scheme;
      this.env.set(method.name, scheme);
    }
    return cls;
  }
  instanceHead(typeExpr, pos) {
    if (typeExpr.kind === 'tcon') return typeExpr.name;
    if (typeExpr.kind === 'tlist') return 'List';
    if (typeExpr.kind === 'ttuple') return `Tuple${typeExpr.elems.length}`;
    if (typeExpr.kind === 'tapp' && typeExpr.fn.kind === 'tvar') {
      throw new TypeErrorPaw('instance head cannot be a type variable application', pos);
    }
    throw new TypeErrorPaw('instance type must be a type constructor', pos);
  }
  registerInstance(decl, inferMethods) {
    const cls = this.classes.getClass(decl.className);
    if (!cls) {
      throw new TypeErrorPaw(`unknown class '${decl.className}'`, decl.pos);
    }
    const head = this.instanceHead(decl.type, decl.pos);
    const varKinds = this.varKindsForConstraints(decl.constraints);
    const actualKind = checkKindOfTypeExpr(decl.type, this.kinds, varKinds, this.aliases);
    const expectedKind = cls.paramKinds[0] || KIND_STAR;
    if (!kindsEqual(actualKind, expectedKind)) {
      throw new TypeErrorPaw(
        `kind mismatch in instance ${decl.className}: expected ${showKind(expectedKind)}, `
        + `got ${showKind(actualKind)}`,
        decl.pos,
      );
    }
    const varMap = new Map();
    const instanceType = decl.type.kind === 'tcon' && decl.type.args.length === 0
      && expectedKind.kind === 'kfun'
      ? new TypeCon(decl.type.name, [])
      : this.convertTypeInner(decl.type, varMap);
    const assumed = (decl.constraints || []).map((c) => ({
      className: c.className,
      type: this.convertTypeInner(c.args[0], varMap),
      pos: decl.pos,
    }));
    const record = this.classes.addInstance(decl.className, head, {
      constraints: assumed,
      pos: decl.pos,
    });
    if (inferMethods && decl.methods.length > 0) {
      const constraints = [];
      const schemes = inferBindGroup(this, decl.methods, this.env, constraints);
      for (const method of decl.methods) {
        const scheme = schemes.get(method.name);
        if (!scheme) continue;
        const expected = this.expectedMethodType(cls, method.name, instanceType, head, decl.pos);
        if (expected) {
          const actual = scheme.instantiate(null);
          unify(actual, expected, method.pos, `instance method ${method.name}`);
        }
      }
      const solver = new ConstraintSolver(this.classes, this.data);
      const remaining = constraints.filter((c) => !assumed.some(
        (a) => a.className === c.className
          && prune(a.type).kind === 'tvar'
          && prune(c.type).kind === 'tvar'
          && prune(a.type).id === prune(c.type).id,
      ));
      solver.solveAll(remaining, {
        quantified: new Set([...schemes.values()].flatMap((s) => s.vars)),
        envFree: envFreeVarIds(this.env),
      });
    }
    return { record, head, instanceType };
  }
  expectedMethodType(cls, methodName, instanceType, head, pos) {
    const method = cls.methods.find((m) => m.name === methodName);
    if (!method) {
      throw new TypeErrorPaw(
        `'${methodName}' is not a method of class ${cls.name}`,
        pos,
      );
    }
    if (method.type) {
      const varMap = new Map([[cls.params[0], instanceType]]);
      return this.convertTypeInner(
        method.type.kind === 'tconstrained' ? method.type.type : method.type,
        varMap,
      );
    }
    const a = freshVar('a');
    const b = freshVar('b');
    const applied = (elem) => new TypeCon(head, [elem]);
    switch (`${cls.name}.${methodName}`) {
      case 'Eq.eq': return tFun(instanceType, tFun(instanceType, tBool()));
      case 'Ord.compare': return tFun(instanceType, tFun(instanceType, new TypeCon('Ordering')));
      case 'Show.show': return tFun(instanceType, tList(tChar()));
      case 'Num.plus':
      case 'Num.minus':
      case 'Num.times':
        return tFun(instanceType, tFun(instanceType, instanceType));
      case 'Num.negate':
      case 'Num.abs':
      case 'Num.signum':
        return tFun(instanceType, instanceType);
      case 'Functor.fmap':
        return tFun(tFun(a, b), tFun(applied(a), applied(b)));
      case 'Monad.return':
        return tFun(a, applied(a));
      case 'Monad.>>=':
        return tFun(applied(a), tFun(tFun(a, applied(b)), applied(b)));
      default:
        return null;
    }
  }
}
function inferParamKinds(decl) {
  const kinds = new Map(decl.params.map((p) => [p, KIND_STAR]));
  const visit = (typeExpr) => {
    if (!typeExpr) return;
    if (typeExpr.kind === 'tapp' && typeExpr.fn.kind === 'tvar') {
      let kind = KIND_STAR;
      for (let i = 0; i < typeExpr.args.length; i += 1) {
        kind = kindFun(KIND_STAR, kind);
      }
      kinds.set(typeExpr.fn.name, kind);
    }
    for (const key of ['elem', 'left', 'right', 'fn', 'type']) {
      if (typeExpr[key]) visit(typeExpr[key]);
    }
    for (const key of ['args', 'elems']) {
      if (Array.isArray(typeExpr[key])) typeExpr[key].forEach(visit);
    }
  };
  for (const ctor of decl.ctors) ctor.fields.forEach(visit);
  return kinds;
}
export function tarjanScc(names, depsOf) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const result = [];
  let counter = 0;
  const strongConnect = (v) => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of depsOf(v)) {
      if (!index.has(w)) {
        strongConnect(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), index.get(w)));
      }
    }
    if (low.get(v) === index.get(v)) {
      const component = [];
      while (true) {
        const w = stack.pop();
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      result.push(component);
    }
  };
  for (const name of names) {
    if (!index.has(name)) strongConnect(name);
  }
  return result;
}
export function inferBindGroup(state, bindings, env, outConstraints, signatures = new Map(), options = {}) {
  const named = bindings.filter((b) => b.kind === 'binding');
  const patBindings = bindings.filter((b) => b.kind === 'patBinding');
  const result = new Map();
  let workingEnv = new Map(env);
  for (const patBind of patBindings) {
    const type = inferExpr(state, patBind.expr, workingEnv, outConstraints);
    const bound = new Map();
    inferPattern(state, patBind.pat, type, bound, outConstraints);
    for (const [name, scheme] of bound) {
      workingEnv.set(name, scheme);
      result.set(name, scheme);
    }
  }
  const byName = new Map();
  for (const bind of named) {
    if (byName.has(bind.name)) {
      throw new TypeErrorPaw(`duplicate definition of '${bind.name}'`, bind.pos);
    }
    byName.set(bind.name, bind);
  }
  const names = [...byName.keys()];
  const nameSet = new Set(names);
  const depsOf = (name) => {
    const free = A.freeVars(byName.get(name).expr);
    return [...free].filter((n) => nameSet.has(n));
  };
  const components = tarjanScc(names, depsOf);
  for (const component of components) {
    const placeholders = new Map();
    const env2 = new Map(workingEnv);
    for (const name of component) {
      const variable = freshVar(name);
      placeholders.set(name, variable);
      env2.set(name, monoScheme(variable));
    }
    const sccConstraints = [];
    for (const name of component) {
      const bind = byName.get(name);
      const type = inferExpr(state, bind.expr, env2, sccConstraints);
      unify(placeholders.get(name), type, bind.pos, `definition of ${name}`);
      const sig = signatures.get(name)
        || (options.applySignatures ? state.signatures.get(name) : null);
      if (sig && !sig.applied) {
        sig.applied = true;
        const varMap = new Map();
        const { type: sigType, constraints: sigConstraints } = state.convertType(sig.type, varMap);
        unify(placeholders.get(name), sigType, sig.pos, `signature of ${name}`);
        sccConstraints.push(...sigConstraints);
      }
    }
    const envFree = envFreeVarIds(workingEnv);
    const quantifiedUnion = new Set();
    const schemes = new Map();
    for (const name of component) {
      const { scheme } = generalize(envFree, placeholders.get(name), sccConstraints);
      schemes.set(name, scheme);
      for (const id of scheme.vars) quantifiedUnion.add(id);
    }
    for (const constraint of dedupeConstraints(sccConstraints)) {
      const vars = [...freeTypeVars(constraint.type).keys()];
      const mentionsQuantified = vars.some((id) => quantifiedUnion.has(id));
      if (!mentionsQuantified) {
        outConstraints.push(constraint);
      }
    }
    for (const [name, scheme] of schemes) {
      workingEnv.set(name, scheme);
      result.set(name, scheme);
    }
  }
  return result;
}
export function inferPattern(state, pat, type, bound, constraints) {
  switch (pat.kind) {
    case 'pwild':
      return;
    case 'pvar': {
      if (bound.has(pat.name)) {
        throw new TypeErrorPaw(`duplicate variable '${pat.name}' in pattern`, pat.pos);
      }
      bound.set(pat.name, monoScheme(type));
      return;
    }
    case 'pas': {
      if (bound.has(pat.name)) {
        throw new TypeErrorPaw(`duplicate variable '${pat.name}' in pattern`, pat.pos);
      }
      bound.set(pat.name, monoScheme(type));
      inferPattern(state, pat.pat, type, bound, constraints);
      return;
    }
    case 'plit':
      unify(type, literalType(pat.litType), pat.pos, 'literal pattern');
      return;
    case 'ptuple': {
      const elems = pat.elems.map(() => freshVar());
      unify(type, pat.elems.length === 0 ? tUnit() : tTuple(elems), pat.pos, 'tuple pattern');
      pat.elems.forEach((elem, i) => inferPattern(state, elem, elems[i], bound, constraints));
      return;
    }
    case 'pctor': {
      const ctor = state.ctors.get(pat.name);
      if (!ctor) {
        throw new TypeErrorPaw(`unknown constructor '${pat.name}' in pattern`, pat.pos);
      }
      if (ctor.arity !== pat.args.length) {
        throw new TypeErrorPaw(
          `constructor '${pat.name}' expects ${ctor.arity} arguments, pattern has ${pat.args.length}`,
          pat.pos,
        );
      }
      const ctorType = ctor.scheme.instantiate((c) => constraints.push(c), pat.pos);
      const argTypes = [];
      let current = prune(ctorType);
      while (current.kind === 'tcon' && current.name === '->') {
        argTypes.push(current.args[0]);
        current = prune(current.args[1]);
      }
      unify(type, current, pat.pos, `pattern ${pat.name}`);
      pat.args.forEach((arg, i) => inferPattern(state, arg, argTypes[i], bound, constraints));
      return;
    }
    default:
      throw new TypeErrorPaw(`unsupported pattern ${pat.kind}`, pat.pos);
  }
}
export function literalType(litType) {
  switch (litType) {
    case 'int': return tInt();
    case 'float': return tFloat();
    case 'char': return tChar();
    case 'string': return tList(tChar());
    default: return freshVar();
  }
}
export function inferExpr(state, expr, env, constraints) {
  switch (expr.kind) {
    case 'lit':
      return literalType(expr.litType);
    case 'var': {
      const scheme = env.get(expr.name);
      if (!scheme) {
        throw new TypeErrorPaw(`unbound variable '${expr.name}'`, expr.pos);
      }
      return scheme.instantiate((c) => constraints.push(c), expr.pos);
    }
    case 'lam': {
      const pat = expr.pats[0];
      const argType = freshVar();
      const bound = new Map();
      inferPattern(state, pat, argType, bound, constraints);
      const env2 = new Map(env);
      for (const [name, scheme] of bound) env2.set(name, scheme);
      const bodyType = inferExpr(state, expr.body, env2, constraints);
      return tFun(argType, bodyType);
    }
    case 'app': {
      const fnType = inferExpr(state, expr.fn, env, constraints);
      const argType = inferExpr(state, expr.arg, env, constraints);
      const result = freshVar();
      unify(fnType, tFun(argType, result), expr.pos, 'function application');
      return result;
    }
    case 'if': {
      const condType = inferExpr(state, expr.cond, env, constraints);
      unify(condType, tBool(), expr.cond.pos, 'if condition');
      const thenType = inferExpr(state, expr.then, env, constraints);
      const elseType = inferExpr(state, expr.els, env, constraints);
      unify(thenType, elseType, expr.pos, 'if branches');
      return thenType;
    }
    case 'let': {
      const schemes = inferBindGroup(state, expr.bindings, env, constraints);
      const env2 = new Map(env);
      for (const [name, scheme] of schemes) env2.set(name, scheme);
      return inferExpr(state, expr.body, env2, constraints);
    }
    case 'case': {
      const scrutType = inferExpr(state, expr.scrut, env, constraints);
      const result = freshVar();
      for (const alt of expr.alts) {
        const bound = new Map();
        inferPattern(state, alt.pat, scrutType, bound, constraints);
        const env2 = new Map(env);
        for (const [name, scheme] of bound) env2.set(name, scheme);
        if (alt.guard) {
          const guardType = inferExpr(state, alt.guard, env2, constraints);
          unify(guardType, tBool(), alt.guard.pos, 'guard');
        }
        const altType = inferExpr(state, alt.expr, env2, constraints);
        unify(result, altType, alt.pos, 'case alternatives');
      }
      return result;
    }
    case 'tuple': {
      if (expr.elems.length === 0) return tUnit();
      return tTuple(expr.elems.map((e) => inferExpr(state, e, env, constraints)));
    }
    case 'ann': {
      const varMap = new Map();
      const { type, constraints: annConstraints } = state.convertType(expr.type, varMap);
      const inner = inferExpr(state, expr.expr, env, constraints);
      unify(inner, type, expr.pos, 'type annotation');
      constraints.push(...annConstraints);
      return type;
    }
    default:
      throw new TypeErrorPaw(`cannot infer expression kind ${expr.kind} (desugar first)`, expr.pos);
  }
}
export function inferProgram(state, program) {
  const declTypes = new Map();
  let pendingBinds = [];
  let pendingSigs = new Map();
  const flush = () => {
    if (pendingBinds.length === 0) {
      for (const [name, sig] of pendingSigs) {
        state.signatures.set(name, sig);
      }
      pendingSigs = new Map();
      return;
    }
    for (const [name, sig] of pendingSigs) {
      state.signatures.set(name, sig);
    }
    const constraints = [];
    const schemes = inferBindGroup(state, pendingBinds, state.env, constraints, pendingSigs, { applySignatures: true });
    for (const [name, scheme] of schemes) {
      state.env.set(name, scheme);
      declTypes.set(name, scheme);
    }
    const solver = new ConstraintSolver(state.classes, state.data);
    solver.solveAll(constraints, {
      quantified: new Set([...schemes.values()].flatMap((s) => s.vars)),
      envFree: envFreeVarIds(state.env),
    });
    pendingBinds = [];
    pendingSigs = new Map();
  };
  for (const decl of program.decls) {
    switch (decl.kind) {
      case 'sig':
        pendingSigs.set(decl.name, decl);
        break;
      case 'bind':
        pendingBinds.push(...decl.bindings);
        break;
      case 'data':
        flush();
        state.registerData(decl);
        break;
      case 'typeAlias':
        flush();
        state.registerAlias(decl);
        break;
      case 'class':
        flush();
        state.registerClass(decl);
        break;
      case 'instance':
        flush();
        state.registerInstance(decl, true);
        break;
      default:
        throw new TypeErrorPaw(`unknown declaration ${decl.kind}`, decl.pos);
    }
  }
  flush();
  return declTypes;
}
export function inferExpression(state, expr) {
  const constraints = [];
  const type = inferExpr(state, expr, state.env, constraints);
  const envFree = envFreeVarIds(state.env);
  const { scheme, residual } = generalize(envFree, type, constraints);
  const solver = new ConstraintSolver(state.classes, state.data);
  solver.solveAll([...residual, ...scheme.constraints], {
    quantified: new Set(scheme.vars),
    envFree,
  });
  return scheme;
}
export function typeOfName(state, name) {
  const scheme = state.env.get(name);
  return scheme ? showScheme(scheme) : null;
}
export { showType, showScheme };
