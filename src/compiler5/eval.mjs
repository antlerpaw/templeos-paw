import { RuntimeErrorPaw, MatchError } from './errors.mjs';
import { DispatchTable, typeHeadOfValue } from './classes.mjs';

export class Bounce {
  constructor(step) {
    this.step = step;
  }
}
export class Thunk {
  constructor(compute, name = null) {
    this.compute = compute;
    this.name = name;
    this.state = 'unevaluated';
    this.value = null;
  }
  static ofValue(value) {
    const thunk = new Thunk(null);
    thunk.state = 'evaluated';
    thunk.value = value;
    return thunk;
  }
  static ofExpr(expr, env, ctx, name = null) {
    const thunk = new Thunk(() => evalExpr(expr, env, ctx, false), name);
    thunk.expr = expr;
    thunk.env = env;
    return thunk;
  }
  force(ctx) {
    if (this.state === 'evaluated') return this.value;
    if (this.state === 'evaluating') {
      throw new RuntimeErrorPaw(
        `infinite loop detected${this.name ? ` in '${this.name}'` : ''} (<<loop>>)`,
        null,
      );
    }
    this.state = 'evaluating';
    try {
      let result = this.compute();
      result = runValue(result, ctx);
      if (result instanceof Thunk) result = result.force(ctx);
      this.value = result;
      this.state = 'evaluated';
      this.compute = null;
      return result;
    } catch (e) {
      this.state = 'unevaluated';
      throw e;
    }
  }
  get evaluated() {
    return this.state === 'evaluated';
  }
}
export class Env {
  constructor(vars = new Map(), parent = null) {
    this.vars = vars;
    this.parent = parent;
  }
  get(name) {
    if (this.vars.has(name)) return this.vars.get(name);
    return this.parent ? this.parent.get(name) : undefined;
  }
  has(name) {
    return this.vars.has(name) || (this.parent ? this.parent.has(name) : false);
  }
  set(name, value) {
    this.vars.set(name, value);
    return this;
  }
  extend(bindings = new Map()) {
    return new Env(bindings, this);
  }
  keys() {
    const names = new Set(this.vars.keys());
    if (this.parent) {
      for (const name of this.parent.keys()) names.add(name);
    }
    return [...names];
  }
}
export function asEnv(env) {
  return env instanceof Env ? env : new Env(env);
}
export function extendEnv(env, bindings = new Map()) {
  return asEnv(env).extend(bindings);
}
export function runValue(value, ctx) {
  let current = value;
  while (current instanceof Bounce) {
    if (ctx) ctx.steps += 1;
    if (ctx && ctx.maxSteps && ctx.steps > ctx.maxSteps) {
      throw new RuntimeErrorPaw(`step limit exceeded (${ctx.maxSteps})`, null);
    }
    current = current.step();
  }
  return current;
}
export function createContext(options = {}) {
  return {
    dispatch: options.dispatch || new DispatchTable(),
    output: options.output || [],
    input: options.input ? [...options.input] : [],
    traceLog: [],
    steps: 0,
    maxSteps: options.maxSteps ?? 50000000,
    onOutput: options.onOutput || null,
  };
}
export const vInt = (value) => ({ tag: 'int', value });
export const vFloat = (value) => ({ tag: 'float', value });
export const vBool = (value) => ({
  tag: 'ctor', name: value ? 'True' : 'False', typeName: 'Bool', args: [],
});
export const vChar = (value) => ({ tag: 'char', value });
export const vString = (value) => ({ tag: 'string', value });
export const vUnit = () => ({ tag: 'tuple', items: [] });
export const vTuple = (items) => ({ tag: 'tuple', items });
export const vCtor = (name, typeName, args) => ({ tag: 'ctor', name, typeName, args });
export const vNil = () => vCtor('Nil', 'List', []);
export const vCons = (head, tail) => vCtor('Cons', 'List', [head, tail]);
export const vJust = (thunk) => vCtor('Just', 'Maybe', [thunk]);
export const vNothing = () => vCtor('Nothing', 'Maybe', []);
export function isBoolValue(value) {
  return value && value.tag === 'ctor' && value.typeName === 'Bool';
}
export function boolOf(value, pos = null) {
  if (isBoolValue(value)) return value.name === 'True';
  throw new RuntimeErrorPaw(`expected Bool, got ${describeValue(value)}`, pos);
}
export function describeValue(value) {
  if (!value) return 'nothing';
  switch (value.tag) {
    case 'int': return `Int ${value.value}`;
    case 'float': return `Float ${value.value}`;
    case 'char': return `Char '${value.value}'`;
    case 'string': return `String ${JSON.stringify(value.value)}`;
    case 'ctor': return `${value.typeName} constructor ${value.name}`;
    case 'tuple': return `tuple of ${value.items.length}`;
    case 'closure':
    case 'builtin':
    case 'ctorFn': return 'function';
    case 'io': return 'IO action';
    case 'return': return 'return value';
    default: return value.tag;
  }
}
export function evalExpr(expr, env, ctx, tail = false) {
  ctx.steps += 1;
  if (ctx.maxSteps && ctx.steps > ctx.maxSteps) {
    throw new RuntimeErrorPaw(`step limit exceeded (${ctx.maxSteps})`, expr.pos);
  }
  switch (expr.kind) {
    case 'lit': {
      if (expr.litType === 'int') return vInt(expr.value);
      if (expr.litType === 'float') return vFloat(expr.value);
      if (expr.litType === 'char') return vChar(expr.value);
      if (expr.litType === 'string') return vString(expr.value);
      throw new RuntimeErrorPaw(`unknown literal ${expr.litType}`, expr.pos);
    }
    case 'var': {
      const thunk = env.get(expr.name);
      if (!thunk) {
        throw new RuntimeErrorPaw(`unbound variable '${expr.name}' at runtime`, expr.pos);
      }
      return thunk.force(ctx);
    }
    case 'lam':
      return { tag: 'closure', pat: expr.pats[0], body: expr.body, env };
    case 'app': {
      const fn = strictExpr(expr.fn, env, ctx);
      const argThunk = Thunk.ofExpr(expr.arg, env, ctx);
      if (tail) {
        return new Bounce(() => applyValue(fn, argThunk, ctx, true, expr.pos));
      }
      return applyValue(fn, argThunk, ctx, false, expr.pos);
    }
    case 'if': {
      const cond = strictExpr(expr.cond, env, ctx);
      const branch = boolOf(cond, expr.cond.pos) ? expr.then : expr.els;
      return evalExpr(branch, env, ctx, tail);
    }
    case 'let': {
      const env2 = extendEnv(env);
      for (const bind of expr.bindings) {
        if (bind.kind === 'binding') {
          env2.set(bind.name, Thunk.ofExpr(bind.expr, env2, ctx, bind.name));
        }
      }
      for (const bind of expr.bindings) {
        if (bind.kind === 'patBinding') {
          const thunk = Thunk.ofExpr(bind.expr, env2, ctx);
          const matched = matchPattern(bind.pat, thunk, env2, ctx);
          if (!matched) {
            throw new MatchError('pattern match failed in let binding', bind.pos);
          }
          for (const name of matched.vars.keys()) env2.set(name, matched.vars.get(name));
        }
      }
      return evalExpr(expr.body, env2, ctx, tail);
    }
    case 'case': {
      const scrutThunk = Thunk.ofExpr(expr.scrut, env, ctx);
      for (const alt of expr.alts) {
        const matched = matchPattern(alt.pat, scrutThunk, env, ctx);
        if (!matched) continue;
        if (alt.guard) {
          const guardValue = strictExpr(alt.guard, matched, ctx);
          if (!boolOf(guardValue, alt.guard.pos)) continue;
        }
        return evalExpr(alt.expr, matched, ctx, tail);
      }
      throw new MatchError('non-exhaustive pattern match in case', expr.pos);
    }
    case 'tuple':
      return vTuple(expr.elems.map((e) => Thunk.ofExpr(e, env, ctx)));
    case 'ann':
      return evalExpr(expr.expr, env, ctx, tail);
    default:
      throw new RuntimeErrorPaw(`cannot evaluate ${expr.kind} (desugar first)`, expr.pos);
  }
}
export function strictExpr(expr, env, ctx) {
  return runValue(evalExpr(expr, env, ctx, false), ctx);
}
export function applyValue(fn, argThunk, ctx, tail = false, pos = null) {
  if (!fn || typeof fn !== 'object') {
    throw new RuntimeErrorPaw('attempt to apply a non-function', pos);
  }
  if (fn.tag === 'closure') {
    const matched = matchPattern(fn.pat, argThunk, fn.env, ctx);
    if (!matched) {
      throw new MatchError('pattern match failed in function argument', pos);
    }
    return evalExpr(fn.body, matched, ctx, tail);
  }
  if (fn.tag === 'builtin') {
    const args = [...fn.args, argThunk];
    if (args.length < fn.arity) {
      return { ...fn, args };
    }
    return fn.impl(args, ctx, pos);
  }
  if (fn.tag === 'ctorFn') {
    const args = [...fn.args, argThunk];
    if (args.length < fn.arity) {
      return { ...fn, args };
    }
    return vCtor(fn.name, fn.typeName, args);
  }
  throw new RuntimeErrorPaw(`attempt to apply ${describeValue(fn)} as a function`, pos);
}
export function applyStrict(fn, argThunk, ctx, pos = null) {
  return runValue(applyValue(fn, argThunk, ctx, false, pos), ctx);
}
export function applyMany(fn, argThunks, ctx, pos = null) {
  let current = fn;
  for (const arg of argThunks) {
    current = applyStrict(current, arg, ctx, pos);
  }
  return current;
}
export function matchPattern(pat, thunk, env, ctx) {
  const bindings = new Map();
  if (!matchInto(pat, thunk, ctx, bindings)) return null;
  return extendEnv(env, bindings);
}
function matchInto(pat, thunk, ctx, bindings) {
  switch (pat.kind) {
    case 'pwild':
      return true;
    case 'pvar':
      bindings.set(pat.name, thunk);
      return true;
    case 'pas':
      bindings.set(pat.name, thunk);
      return matchInto(pat.pat, thunk, ctx, bindings);
    case 'plit': {
      const value = thunk.force(ctx);
      return literalMatches(pat, value, ctx);
    }
    case 'ptuple': {
      const value = thunk.force(ctx);
      if (value.tag !== 'tuple' || value.items.length !== pat.elems.length) return false;
      for (let i = 0; i < pat.elems.length; i += 1) {
        if (!matchInto(pat.elems[i], value.items[i], ctx, bindings)) return false;
      }
      return true;
    }
    case 'pctor':
      return matchCtorInto(pat, thunk, ctx, bindings);
    default:
      throw new RuntimeErrorPaw(`unsupported pattern ${pat.kind}`, pat.pos);
  }
}
function literalMatches(pat, value, ctx) {
  if (pat.litType === 'int') return value.tag === 'int' && value.value === pat.value;
  if (pat.litType === 'float') return value.tag === 'float' && value.value === pat.value;
  if (pat.litType === 'char') return value.tag === 'char' && value.value === pat.value;
  if (pat.litType === 'string') {
    if (value.tag === 'string') return value.value === pat.value;
    const chars = listToArray(Thunk.ofValue(value), ctx, pat.value.length + 1);
    if (chars.length !== pat.value.length) return false;
    return chars.every((c, i) => c.tag === 'char' && c.value === pat.value[i]);
  }
  return false;
}
function matchCtorInto(pat, thunk, ctx, bindings) {
  const value = thunk.force(ctx);
  if (pat.name === 'Cons' && value.tag === 'string') {
    if (value.value.length === 0) return false;
    const head = Thunk.ofValue(vChar(value.value[0]));
    const tail = Thunk.ofValue(vString(value.value.slice(1)));
    return matchInto(pat.args[0], head, ctx, bindings)
      && matchInto(pat.args[1], tail, ctx, bindings);
  }
  if (pat.name === 'Nil' && value.tag === 'string') {
    return value.value.length === 0;
  }
  if (value.tag !== 'ctor' || value.name !== pat.name) return false;
  if (value.args.length !== pat.args.length) return false;
  for (let i = 0; i < pat.args.length; i += 1) {
    if (!matchInto(pat.args[i], value.args[i], ctx, bindings)) return false;
  }
  return true;
}
export function forceThunk(thunk, ctx) {
  return thunk.force(ctx);
}
export function listCell(value, ctx) {
  if (value.tag === 'string') {
    if (value.value.length === 0) return null;
    return {
      head: Thunk.ofValue(vChar(value.value[0])),
      tail: Thunk.ofValue(vString(value.value.slice(1))),
    };
  }
  if (value.tag === 'ctor' && value.name === 'Nil') return null;
  if (value.tag === 'ctor' && value.name === 'Cons') {
    return { head: value.args[0], tail: value.args[1] };
  }
  throw new RuntimeErrorPaw(`expected a list, got ${describeValue(value)}`, null);
}
export function isListValue(value) {
  return value.tag === 'string'
    || (value.tag === 'ctor' && (value.name === 'Nil' || value.name === 'Cons'));
}
export function listToArray(thunk, ctx, limit = Infinity) {
  const out = [];
  let current = thunk;
  while (out.length < limit) {
    const value = current.force(ctx);
    const cell = listCell(value, ctx);
    if (!cell) break;
    out.push(cell.head.force(ctx));
    current = cell.tail;
  }
  return out;
}
export function listThunksToArray(thunk, ctx, limit = Infinity) {
  const out = [];
  let current = thunk;
  while (out.length < limit) {
    const value = current.force(ctx);
    const cell = listCell(value, ctx);
    if (!cell) break;
    out.push(cell.head);
    current = cell.tail;
  }
  return { items: out, rest: current, exhausted: (() => {
    try {
      return listCell(current.force(ctx), ctx) === null;
    } catch (e) {
      return false;
    }
  })() };
}
export function arrayToList(thunks) {
  let result = vNil();
  for (let i = thunks.length - 1; i >= 0; i -= 1) {
    result = vCons(thunks[i], Thunk.ofValue(result));
  }
  return result;
}
export function appendValues(leftThunk, rightThunk, ctx) {
  const left = leftThunk.force(ctx);
  if (left.tag === 'string' && rightThunk.evaluated
    && rightThunk.value.tag === 'string') {
    return vString(left.value + rightThunk.value.value);
  }
  const cell = listCell(left, ctx);
  if (!cell) return rightThunk.force(ctx);
  const tail = new Thunk(() => appendValues(cell.tail, rightThunk, ctx));
  return vCons(cell.head, tail);
}
export function numericPair(a, b, pos) {
  const av = a.force ? a : a;
  const bv = b.force ? b : b;
  const aNum = av.tag === 'int' || av.tag === 'float';
  const bNum = bv.tag === 'int' || bv.tag === 'float';
  if (!aNum || !bNum) {
    throw new RuntimeErrorPaw(
      `numeric operation on ${describeValue(av)} and ${describeValue(bv)}`,
      pos,
    );
  }
  const isFloat = av.tag === 'float' || bv.tag === 'float';
  return { x: av.value, y: bv.value, isFloat };
}
export function makeNumber(value, isFloat) {
  return isFloat ? vFloat(value) : vInt(Math.trunc(value));
}
export function dispatchMethod(ctx, className, method, value) {
  const head = typeHeadOfValue(value);
  if (!head) return null;
  const thunk = ctx.dispatch.lookup(className, head, method);
  return thunk ? thunk.force(ctx) : null;
}
export function eqValues(leftThunk, rightThunk, ctx, pos = null) {
  const left = leftThunk.force(ctx);
  const right = rightThunk.force(ctx);
  const custom = dispatchMethod(ctx, 'Eq', 'eq', left);
  if (custom && left.tag === 'ctor' && left.typeName !== 'List' && left.typeName !== 'Bool') {
    const result = applyMany(custom, [leftThunk, rightThunk], ctx, pos);
    return boolOf(result, pos);
  }
  return structuralEq(left, right, leftThunk, rightThunk, ctx, pos);
}
function structuralEq(left, right, leftThunk, rightThunk, ctx, pos) {
  if ((left.tag === 'int' || left.tag === 'float')
    && (right.tag === 'int' || right.tag === 'float')) {
    return left.value === right.value;
  }
  if (left.tag === 'char' && right.tag === 'char') return left.value === right.value;
  if (isListValue(left) && isListValue(right)) {
    let a = leftThunk;
    let b = rightThunk;
    while (true) {
      const cellA = listCell(a.force(ctx), ctx);
      const cellB = listCell(b.force(ctx), ctx);
      if (!cellA && !cellB) return true;
      if (!cellA || !cellB) return false;
      if (!eqValues(cellA.head, cellB.head, ctx, pos)) return false;
      a = cellA.tail;
      b = cellB.tail;
    }
  }
  if (left.tag === 'tuple' && right.tag === 'tuple') {
    if (left.items.length !== right.items.length) return false;
    return left.items.every((item, i) => eqValues(item, right.items[i], ctx, pos));
  }
  if (left.tag === 'ctor' && right.tag === 'ctor') {
    if (left.name !== right.name || left.args.length !== right.args.length) return false;
    return left.args.every((arg, i) => eqValues(arg, right.args[i], ctx, pos));
  }
  if (left.tag === 'return' && right.tag === 'return') {
    return eqValues(left.thunk, right.thunk, ctx, pos);
  }
  throw new RuntimeErrorPaw(
    `cannot compare ${describeValue(left)} with ${describeValue(right)} for equality`,
    pos,
  );
}
export function compareValues(leftThunk, rightThunk, ctx, pos = null) {
  const left = leftThunk.force(ctx);
  const right = rightThunk.force(ctx);
  const custom = dispatchMethod(ctx, 'Ord', 'compare', left);
  if (custom && left.tag === 'ctor' && left.typeName !== 'List') {
    const result = applyMany(custom, [leftThunk, rightThunk], ctx, pos);
    if (result.tag === 'ctor' && result.typeName === 'Ordering') {
      return result.name === 'LT' ? -1 : result.name === 'GT' ? 1 : 0;
    }
    throw new RuntimeErrorPaw('compare must return Ordering', pos);
  }
  if ((left.tag === 'int' || left.tag === 'float')
    && (right.tag === 'int' || right.tag === 'float')) {
    return Math.sign(left.value - right.value);
  }
  if (left.tag === 'char' && right.tag === 'char') {
    return left.value < right.value ? -1 : left.value > right.value ? 1 : 0;
  }
  if (isListValue(left) && isListValue(right)) {
    let a = leftThunk;
    let b = rightThunk;
    while (true) {
      const cellA = listCell(a.force(ctx), ctx);
      const cellB = listCell(b.force(ctx), ctx);
      if (!cellA && !cellB) return 0;
      if (!cellA) return -1;
      if (!cellB) return 1;
      const cmp = compareValues(cellA.head, cellB.head, ctx, pos);
      if (cmp !== 0) return cmp;
      a = cellA.tail;
      b = cellB.tail;
    }
  }
  if (left.tag === 'tuple' && right.tag === 'tuple') {
    for (let i = 0; i < Math.min(left.items.length, right.items.length); i += 1) {
      const cmp = compareValues(left.items[i], right.items[i], ctx, pos);
      if (cmp !== 0) return cmp;
    }
    return Math.sign(left.items.length - right.items.length);
  }
  if (left.tag === 'ctor' && right.tag === 'ctor') {
    if (left.name !== right.name) {
      const order = ctorOrder(left.typeName);
      const li = order.indexOf(left.name);
      const ri = order.indexOf(right.name);
      if (li >= 0 && ri >= 0) return Math.sign(li - ri);
      return left.name < right.name ? -1 : 1;
    }
    for (let i = 0; i < left.args.length; i += 1) {
      const cmp = compareValues(left.args[i], right.args[i], ctx, pos);
      if (cmp !== 0) return cmp;
    }
    return 0;
  }
  throw new RuntimeErrorPaw(
    `cannot order ${describeValue(left)} and ${describeValue(right)}`,
    pos,
  );
}
const CTOR_ORDERS = {
  Bool: ['False', 'True'],
  Ordering: ['LT', 'EQ', 'GT'],
  Maybe: ['Nothing', 'Just'],
  Either: ['Left', 'Right'],
  List: ['Nil', 'Cons'],
};
export function registerCtorOrder(typeName, ctorNames) {
  CTOR_ORDERS[typeName] = [...ctorNames];
}
export function ctorOrder(typeName) {
  return CTOR_ORDERS[typeName] || [];
}
export function orderingValue(cmp) {
  const name = cmp < 0 ? 'LT' : cmp > 0 ? 'GT' : 'EQ';
  return vCtor(name, 'Ordering', []);
}
export function valueToJS(thunkOrValue, ctx, limit = 1000) {
  const value = thunkOrValue instanceof Thunk
    ? thunkOrValue.force(ctx)
    : thunkOrValue;
  switch (value.tag) {
    case 'int':
    case 'float':
    case 'char':
    case 'string':
      return value.value;
    case 'ctor': {
      if (value.typeName === 'Bool') return value.name === 'True';
      if (value.name === 'Nothing') return null;
      if (value.name === 'Just') return valueToJS(value.args[0], ctx, limit);
      if (isListValue(value)) {
        const items = listToArray(Thunk.ofValue(value), ctx, limit);
        if (items.length > 0 && items.every((item) => item.tag === 'char')) {
          return items.map((item) => item.value).join('');
        }
        return items.map((item) => valueToJS(item, ctx, limit));
      }
      return {
        ctor: value.name,
        type: value.typeName,
        args: value.args.map((arg) => valueToJS(arg, ctx, limit)),
      };
    }
    case 'tuple':
      if (value.items.length === 0) return null;
      return value.items.map((item) => valueToJS(item, ctx, limit));
    case 'return':
      return valueToJS(value.thunk, ctx, limit);
    case 'closure':
    case 'builtin':
    case 'ctorFn':
      return '<function>';
    case 'io':
      return '<IO>';
    default:
      return null;
  }
}
export function runIO(value, ctx) {
  if (value.tag === 'io') return value.run();
  if (value.tag === 'return') return value.thunk.force(ctx);
  return value;
}
