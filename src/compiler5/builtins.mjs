import { RuntimeErrorPaw } from './errors.mjs';
import {
  Thunk, Bounce, vInt, vFloat, vBool, vChar, vString, vUnit, vCtor,
  vNil, vCons, vJust, vNothing, applyStrict, applyMany, boolOf,
  listCell, isListValue, appendValues, eqValues, compareValues,
  orderingValue, dispatchMethod, describeValue, runIO, evalExpr, applyValue,
} from './eval.mjs';

export function makeBuiltin(name, arity, impl) {
  return { tag: 'builtin', name, arity, args: [], impl };
}
export function ctorValue(name, typeName, arity) {
  if (arity === 0) return vCtor(name, typeName, []);
  return { tag: 'ctorFn', name, typeName, arity, args: [] };
}
function numOp(fn, methodName = 'plus') {
  return (args, ctx, pos) => {
    const a = args[0].force(ctx);
    const b = args[1].force(ctx);
    const custom = dispatchMethod(ctx, 'Num', methodName, a);
    if (custom && a.tag === 'ctor') {
      return applyMany(custom, args, ctx, pos);
    }
    if (!isNumber(a) || !isNumber(b)) {
      throw new RuntimeErrorPaw(
        `numeric operation on ${describeValue(a)} and ${describeValue(b)}`,
        pos,
      );
    }
    const isFloat = a.tag === 'float' || b.tag === 'float';
    const result = fn(a.value, b.value);
    return isFloat ? vFloat(result) : vInt(Math.trunc(result));
  };
}
function isNumber(value) {
  return value.tag === 'int' || value.tag === 'float';
}
function intOp(fn, checkZero = true) {
  return (args, ctx, pos) => {
    const a = args[0].force(ctx);
    const b = args[1].force(ctx);
    if (a.tag !== 'int' || b.tag !== 'int') {
      throw new RuntimeErrorPaw('integer operation expects Int arguments', pos);
    }
    if (checkZero && b.value === 0) {
      throw new RuntimeErrorPaw('division by zero', pos);
    }
    return vInt(fn(a.value, b.value));
  };
}
export function showValue(thunkOrValue, ctx, options = {}) {
  const limit = options.limit ?? 20;
  const depth = options.depth ?? 0;
  const maxDepth = options.maxDepth ?? 8;
  let value;
  try {
    value = thunkOrValue instanceof Thunk ? thunkOrValue.force(ctx) : thunkOrValue;
  } catch (e) {
    return `<error: ${e.message}>`;
  }
  const custom = dispatchMethod(ctx, 'Show', 'show', value);
  if (custom && value.tag === 'ctor' && value.typeName !== 'List'
    && value.typeName !== 'Bool' && !options.noDispatch) {
    try {
      const result = applyStrict(custom, Thunk.ofValue(value), ctx);
      if (result.tag === 'string') return result.value;
      return showValue(result, ctx, { ...options, noDispatch: true });
    } catch (e) {
      return `<error: ${e.message}>`;
    }
  }
  if (depth > maxDepth) return '...';
  switch (value.tag) {
    case 'int':
      return String(value.value);
    case 'float': {
      if (Number.isNaN(value.value)) return 'NaN';
      if (!Number.isFinite(value.value)) return value.value > 0 ? 'Infinity' : '-Infinity';
      return Number.isInteger(value.value) ? `${value.value}.0` : String(value.value);
    }
    case 'char':
      return `'${escapeChar(value.value)}'`;
    case 'string':
      return JSON.stringify(value.value);
    case 'tuple':
      if (value.items.length === 0) return '()';
      return `(${value.items.map((item) => showValue(item, ctx, {
        ...options, depth: depth + 1,
      })).join(', ')})`;
    case 'ctor': {
      if (value.typeName === 'Bool') return value.name;
      if (isListValue(value)) return showList(value, ctx, options);
      if (value.args.length === 0) return value.name;
      const rendered = value.args.map((arg) => {
        const text = showValue(arg, ctx, { ...options, depth: depth + 1 });
        return needsParens(text) ? `(${text})` : text;
      });
      return `${value.name} ${rendered.join(' ')}`;
    }
    case 'closure':
    case 'builtin':
    case 'ctorFn':
      return '<function>';
    case 'io':
      return '<IO>';
    case 'return':
      return showValue(value.thunk, ctx, options);
    default:
      return `<${value.tag}>`;
  }
}
function needsParens(text) {
  return /\s/.test(text) && !text.startsWith('(') && !text.startsWith('[')
    && !text.startsWith('"');
}
export function escapeChar(ch) {
  switch (ch) {
    case '\n': return '\\n';
    case '\t': return '\\t';
    case '\r': return '\\r';
    case '\\': return '\\\\';
    case "'": return "\\'";
    default: return ch;
  }
}
export function showList(value, ctx, options = {}) {
  const limit = options.limit ?? 20;
  const items = [];
  let current = Thunk.ofValue(value);
  let truncated = false;
  let allChars = true;
  let charText = '';
  while (items.length < limit) {
    let cell;
    try {
      cell = listCell(current.force(ctx), ctx);
    } catch (e) {
      items.push(`<error: ${e.message}>`);
      allChars = false;
      break;
    }
    if (!cell) break;
    let head;
    try {
      head = cell.head.force(ctx);
    } catch (e) {
      items.push(`<error: ${e.message}>`);
      allChars = false;
      break;
    }
    if (head.tag === 'char') {
      charText += head.value;
    } else {
      allChars = false;
    }
    items.push(showValue(head, ctx, { ...options, depth: (options.depth ?? 0) + 1 }));
    current = cell.tail;
    if (items.length === limit) {
      try {
        truncated = listCell(current.force(ctx), ctx) !== null;
      } catch (e) {
        truncated = true;
      }
    }
  }
  if (allChars && items.length > 0 && !truncated) {
    return JSON.stringify(charText);
  }
  if (items.length === 0) return '[]';
  return `[${items.join(', ')}${truncated ? ', ...' : ''}]`;
}
export function bindValue(monadThunk, fnThunk, ctx, pos) {
  const monad = monadThunk.force(ctx);
  const fn = fnThunk.force(ctx);
  const finish = (resultThunk) => {
    const result = resultThunk.force(ctx);
    if (result.tag === 'return') return result;
    return result;
  };
  if (monad.tag === 'ctor' && monad.typeName === 'Maybe') {
    if (monad.name === 'Nothing') return vNothing();
    const result = applyStrict(fn, monad.args[0], ctx, pos);
    if (result.tag === 'return') return vJust(result.thunk);
    return result;
  }
  if (isListValue(monad)) {
    return listBind(monadThunk, fn, ctx, pos);
  }
  if (monad.tag === 'io') {
    return {
      tag: 'io',
      run: () => {
        const inner = monad.run();
        const result = applyStrict(fn, Thunk.ofValue(inner), ctx, pos);
        if (result.tag === 'return') return result.thunk.force(ctx);
        return runIO(result, ctx);
      },
    };
  }
  if (monad.tag === 'return') {
    return finish(Thunk.ofValue(applyStrict(fn, monad.thunk, ctx, pos)));
  }
  const custom = dispatchMethod(ctx, 'Monad', '>>=', monad);
  if (custom) return applyMany(custom, [monadThunk, fnThunk], ctx, pos);
  throw new RuntimeErrorPaw(`>>= on ${describeValue(monad)}: not a known monad`, pos);
}
function listBind(listThunk, fn, ctx, pos) {
  const value = listThunk.force(ctx);
  const cell = listCell(value, ctx);
  if (!cell) return vNil();
  const mapped = applyStrict(fn, cell.head, ctx, pos);
  const mappedThunk = mapped.tag === 'return'
    ? Thunk.ofValue(vCons(mapped.thunk, Thunk.ofValue(vNil())))
    : Thunk.ofValue(mapped);
  const rest = new Thunk(() => listBind(cell.tail, fn, ctx, pos));
  return appendValues(mappedThunk, rest, ctx);
}
export function thenValue(leftThunk, rightThunk, ctx, pos) {
  const left = leftThunk.force(ctx);
  if (left.tag === 'io') {
    return {
      tag: 'io',
      run: () => {
        left.run();
        const right = rightThunk.force(ctx);
        if (right.tag === 'return') return right.thunk.force(ctx);
        return runIO(right, ctx);
      },
    };
  }
  const discard = makeBuiltin('$discard', 1, () => rightThunk.force(ctx));
  return bindValue(leftThunk, Thunk.ofValue(discard), ctx, pos);
}
export function fmapValue(fnThunk, containerThunk, ctx, pos) {
  const container = containerThunk.force(ctx);
  const fn = fnThunk.force(ctx);
  if (container.tag === 'ctor' && container.typeName === 'Maybe') {
    if (container.name === 'Nothing') return vNothing();
    return vJust(new Thunk(() => applyStrict(fn, container.args[0], ctx, pos)));
  }
  if (container.tag === 'ctor' && container.typeName === 'Either') {
    if (container.name === 'Left') return container;
    return vCtor('Right', 'Either', [
      new Thunk(() => applyStrict(fn, container.args[0], ctx, pos)),
    ]);
  }
  if (isListValue(container)) {
    const cell = listCell(container, ctx);
    if (!cell) return vNil();
    const head = new Thunk(() => applyStrict(fn, cell.head, ctx, pos));
    const tail = new Thunk(() => fmapValue(fnThunk, cell.tail, ctx, pos));
    return vCons(head, tail);
  }
  if (container.tag === 'io') {
    return {
      tag: 'io',
      run: () => applyStrict(fn, Thunk.ofValue(container.run()), ctx, pos),
    };
  }
  if (container.tag === 'return') {
    return { tag: 'return', thunk: new Thunk(() => applyStrict(fn, container.thunk, ctx, pos)) };
  }
  const custom = dispatchMethod(ctx, 'Functor', 'fmap', container);
  if (custom) return applyMany(custom, [fnThunk, containerThunk], ctx, pos);
  throw new RuntimeErrorPaw(`fmap on ${describeValue(container)}`, pos);
}
export function applicativeApply(fnThunk, argThunk, ctx, pos) {
  const fnContainer = fnThunk.force(ctx);
  if (fnContainer.tag === 'ctor' && fnContainer.typeName === 'Maybe') {
    if (fnContainer.name === 'Nothing') return vNothing();
    return bindValue(argThunk, Thunk.ofValue(makeBuiltin('$ap', 1, (args) => {
      const fn = fnContainer.args[0].force(ctx);
      return vJust(new Thunk(() => applyStrict(fn, args[0], ctx, pos)));
    })), ctx, pos);
  }
  if (isListValue(fnContainer)) {
    return listBind(fnThunk, makeBuiltin('$apList', 1, (args) => {
      const fn = args[0].force(ctx);
      return fmapValue(Thunk.ofValue(fn), argThunk, ctx, pos);
    }), ctx, pos);
  }
  if (fnContainer.tag === 'return') {
    const fn = fnContainer.thunk.force(ctx);
    return fmapValue(Thunk.ofValue(fn), argThunk, ctx, pos);
  }
  throw new RuntimeErrorPaw(`<*> on ${describeValue(fnContainer)}`, pos);
}
export function enumFromValue(start, step, end) {
  const inRange = (n) => {
    if (end === null) return true;
    return step > 0 ? n <= end : n >= end;
  };
  if (!inRange(start)) return vNil();
  const tail = new Thunk(() => enumFromValue(start + step, step, end));
  return vCons(Thunk.ofValue(vInt(start)), tail);
}
export function createBuiltinEnv(ctx, ctorRegistry = new Map()) {
  const env = new Map();
  const define = (name, value) => env.set(name, Thunk.ofValue(value));
  const builtin = (name, arity, impl) => define(name, makeBuiltin(name, arity, impl));
  const plus = numOp((a, b) => a + b);
  const minus = numOp((a, b) => a - b, 'minus');
  const times = numOp((a, b) => a * b, 'times');
  builtin('+', 2, plus);
  builtin('plus', 2, plus);
  builtin('-', 2, minus);
  builtin('minus', 2, minus);
  builtin('*', 2, times);
  builtin('times', 2, times);
  builtin('/', 2, (args, c, pos) => {
    const a = args[0].force(c);
    const b = args[1].force(c);
    if (!isNumber(a) || !isNumber(b)) throw new RuntimeErrorPaw('/ expects numbers', pos);
    if (b.value === 0) throw new RuntimeErrorPaw('division by zero', pos);
    return vFloat(a.value / b.value);
  });
  builtin('%', 2, intOp((a, b) => ((a % b) + b) % b));
  builtin('^', 2, (args, c, pos) => {
    const a = args[0].force(c);
    const b = args[1].force(c);
    if (!isNumber(a) || b.tag !== 'int') throw new RuntimeErrorPaw('^ expects number and Int exponent', pos);
    if (a.tag === 'int' && b.value >= 0) return vInt(a.value ** b.value);
    return vFloat(a.value ** b.value);
  });
  builtin('==', 2, (args, c, pos) => vBool(eqValues(args[0], args[1], c, pos)));
  builtin('eq', 2, (args, c, pos) => vBool(eqValues(args[0], args[1], c, pos)));
  builtin('/=', 2, (args, c, pos) => vBool(!eqValues(args[0], args[1], c, pos)));
  builtin('<', 2, (args, c, pos) => vBool(compareValues(args[0], args[1], c, pos) < 0));
  builtin('<=', 2, (args, c, pos) => vBool(compareValues(args[0], args[1], c, pos) <= 0));
  builtin('>', 2, (args, c, pos) => vBool(compareValues(args[0], args[1], c, pos) > 0));
  builtin('>=', 2, (args, c, pos) => vBool(compareValues(args[0], args[1], c, pos) >= 0));
  builtin('compare', 2, (args, c, pos) => orderingValue(compareValues(args[0], args[1], c, pos)));
  builtin('++', 2, (args, c) => appendValues(args[0], args[1], c));
  builtin('.', 3, (args, c, pos) => {
    const f = args[0].force(c);
    const g = args[1].force(c);
    const intermediate = new Thunk(() => applyStrict(g, args[2], c, pos));
    return applyStrict(f, intermediate, c, pos);
  });
  builtin('>>=', 2, (args, c, pos) => bindValue(args[0], args[1], c, pos));
  builtin('>>', 2, (args, c, pos) => thenValue(args[0], args[1], c, pos));
  builtin('<$>', 2, (args, c, pos) => fmapValue(args[0], args[1], c, pos));
  builtin('fmap', 2, (args, c, pos) => fmapValue(args[0], args[1], c, pos));
  builtin('<*>', 2, (args, c, pos) => applicativeApply(args[0], args[1], c, pos));
  builtin('show', 1, (args, c) => vString(showValue(args[0], c)));
  builtin('negate', 1, (args, c, pos) => {
    const a = args[0].force(c);
    const custom = dispatchMethod(c, 'Num', 'negate', a);
    if (custom && a.tag === 'ctor') return applyStrict(custom, args[0], c, pos);
    if (!isNumber(a)) throw new RuntimeErrorPaw('negate expects a number', pos);
    return a.tag === 'float' ? vFloat(-a.value) : vInt(-a.value);
  });
  builtin('abs', 1, (args, c, pos) => {
    const a = args[0].force(c);
    if (!isNumber(a)) throw new RuntimeErrorPaw('abs expects a number', pos);
    return a.tag === 'float' ? vFloat(Math.abs(a.value)) : vInt(Math.abs(a.value));
  });
  builtin('signum', 1, (args, c, pos) => {
    const a = args[0].force(c);
    if (!isNumber(a)) throw new RuntimeErrorPaw('signum expects a number', pos);
    const sign = Math.sign(a.value);
    return a.tag === 'float' ? vFloat(sign) : vInt(sign);
  });
  builtin('return', 1, (args) => ({ tag: 'return', thunk: args[0] }));
  builtin('pure', 1, (args) => ({ tag: 'return', thunk: args[0] }));
  builtin('not', 1, (args, c, pos) => vBool(!boolOf(args[0].force(c), pos)));
  define('otherwise', vBool(true));
  builtin('undefined', 0, (args, c, pos) => {
    throw new RuntimeErrorPaw('undefined', pos);
  });
  env.set('undefined', new Thunk(() => {
    throw new RuntimeErrorPaw('undefined', null);
  }, 'undefined'));
  builtin('error', 1, (args, c, pos) => {
    const message = args[0].force(c);
    const text = message.tag === 'string' ? message.value : showValue(message, c);
    throw new RuntimeErrorPaw(text, pos);
  });
  builtin('seq', 2, (args, c) => {
    args[0].force(c);
    if (args[1].expr) {
      return new Bounce(() => evalExpr(args[1].expr, args[1].env, c, true));
    }
    return new Bounce(() => args[1].force(c));
  });
  builtin('$!', 2, (args, c, pos) => {
    const fn = args[0].force(c);
    args[1].force(c);
    return new Bounce(() => applyValue(fn, args[1], c, true, pos));
  });
  builtin('div', 2, intOp((a, b) => Math.floor(a / b)));
  builtin('mod', 2, intOp((a, b) => ((a % b) + b) % b));
  builtin('rem', 2, intOp((a, b) => a % b));
  builtin('quot', 2, intOp((a, b) => Math.trunc(a / b)));
  for (const [name, fn] of Object.entries({
    sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
    exp: Math.exp, log: Math.log,
  })) {
    builtin(name, 1, (args, c, pos) => {
      const a = args[0].force(c);
      if (!isNumber(a)) throw new RuntimeErrorPaw(`${name} expects a number`, pos);
      return vFloat(fn(a.value));
    });
  }
  define('pi', vFloat(Math.PI));
  for (const [name, fn] of Object.entries({
    floor: Math.floor, ceiling: Math.ceil, round: Math.round,
  })) {
    builtin(name, 1, (args, c, pos) => {
      const a = args[0].force(c);
      if (!isNumber(a)) throw new RuntimeErrorPaw(`${name} expects a number`, pos);
      return vInt(fn(a.value));
    });
  }
  builtin('intToFloat', 1, (args, c, pos) => {
    const a = args[0].force(c);
    if (a.tag !== 'int') throw new RuntimeErrorPaw('intToFloat expects Int', pos);
    return vFloat(a.value);
  });
  builtin('fromIntegral', 1, (args, c, pos) => {
    const a = args[0].force(c);
    if (!isNumber(a)) throw new RuntimeErrorPaw('fromIntegral expects a number', pos);
    return vFloat(a.value);
  });
  builtin('charCode', 1, (args, c, pos) => {
    const a = args[0].force(c);
    if (a.tag !== 'char') throw new RuntimeErrorPaw('charCode expects Char', pos);
    return vInt(a.value.codePointAt(0));
  });
  builtin('codeChar', 1, (args, c, pos) => {
    const a = args[0].force(c);
    if (a.tag !== 'int') throw new RuntimeErrorPaw('codeChar expects Int', pos);
    return vChar(String.fromCodePoint(a.value));
  });
  builtin('putStrLn', 1, (args, c) => ({
    tag: 'io',
    run: () => {
      const text = stringOf(args[0], c);
      c.output.push(`${text}\n`);
      if (c.onOutput) c.onOutput(`${text}\n`);
      return vUnit();
    },
  }));
  builtin('putStr', 1, (args, c) => ({
    tag: 'io',
    run: () => {
      const text = stringOf(args[0], c);
      c.output.push(text);
      if (c.onOutput) c.onOutput(text);
      return vUnit();
    },
  }));
  builtin('print', 1, (args, c) => ({
    tag: 'io',
    run: () => {
      const text = `${showValue(args[0], c)}\n`;
      c.output.push(text);
      if (c.onOutput) c.onOutput(text);
      return vUnit();
    },
  }));
  define('getLine', {
    tag: 'io',
    run: () => vString(ctx.input.length > 0 ? ctx.input.shift() : ''),
  });
  builtin('readInt', 1, (args, c, pos) => {
    const text = stringOf(args[0], c);
    const value = Number.parseInt(text.trim(), 10);
    if (Number.isNaN(value)) throw new RuntimeErrorPaw(`readInt: cannot parse ${JSON.stringify(text)}`, pos);
    return vInt(value);
  });
  builtin('readFloat', 1, (args, c, pos) => {
    const text = stringOf(args[0], c);
    const value = Number.parseFloat(text.trim());
    if (Number.isNaN(value)) throw new RuntimeErrorPaw(`readFloat: cannot parse ${JSON.stringify(text)}`, pos);
    return vFloat(value);
  });
  builtin('enumFrom', 1, (args, c, pos) => enumFromValue(intOf(args[0], c, pos), 1, null));
  builtin('enumFromTo', 2, (args, c, pos) => enumFromValue(
    intOf(args[0], c, pos), 1, intOf(args[1], c, pos),
  ));
  builtin('enumFromThen', 2, (args, c, pos) => {
    const start = intOf(args[0], c, pos);
    const next = intOf(args[1], c, pos);
    return enumFromValue(start, next - start || 1, null);
  });
  builtin('enumFromThenTo', 3, (args, c, pos) => {
    const start = intOf(args[0], c, pos);
    const next = intOf(args[1], c, pos);
    const end = intOf(args[2], c, pos);
    return enumFromValue(start, next - start || 1, end);
  });
  builtin('trace', 2, (args, c) => {
    c.traceLog.push(stringOf(args[0], c));
    return args[1].force(c);
  });
  builtin('subtract', 2, (args, c, pos) => {
    const a = args[0].force(c);
    const b = args[1].force(c);
    if (!isNumber(a) || !isNumber(b)) throw new RuntimeErrorPaw('subtract expects numbers', pos);
    const isFloat = a.tag === 'float' || b.tag === 'float';
    return isFloat ? vFloat(b.value - a.value) : vInt(b.value - a.value);
  });
  builtin('succ', 1, (args, c, pos) => vInt(intOf(args[0], c, pos) + 1));
  builtin('pred', 1, (args, c, pos) => vInt(intOf(args[0], c, pos) - 1));
  builtin('isDigit', 1, (args, c, pos) => vBool(/[0-9]/.test(charOf(args[0], c, pos))));
  builtin('isAlpha', 1, (args, c, pos) => vBool(/[A-Za-z]/.test(charOf(args[0], c, pos))));
  builtin('toUpper', 1, (args, c, pos) => vChar(charOf(args[0], c, pos).toUpperCase()));
  builtin('toLower', 1, (args, c, pos) => vChar(charOf(args[0], c, pos).toLowerCase()));
  define(':', ctorValue('Cons', 'List', 2));
  builtin('&&', 2, (args, c, pos) => {
    if (!boolOf(args[0].force(c), pos)) return vBool(false);
    return vBool(boolOf(args[1].force(c), pos));
  });
  builtin('||', 2, (args, c, pos) => {
    if (boolOf(args[0].force(c), pos)) return vBool(true);
    return vBool(boolOf(args[1].force(c), pos));
  });
  builtin('$', 2, (args, c, pos) => applyStrict(args[0].force(c), args[1], c, pos));
  for (const [name, record] of ctorRegistry) {
    define(name, ctorValue(name, record.typeName, record.arity));
  }
  return env;
}
export function stringOf(thunk, ctx) {
  const value = thunk.force(ctx);
  if (value.tag === 'string') return value.value;
  if (isListValue(value)) {
    let text = '';
    let current = thunk;
    while (true) {
      const cell = listCell(current.force(ctx), ctx);
      if (!cell) break;
      const head = cell.head.force(ctx);
      if (head.tag !== 'char') break;
      text += head.value;
      current = cell.tail;
    }
    return text;
  }
  return showValue(value, ctx);
}
export function intOf(thunk, ctx, pos) {
  const value = thunk.force(ctx);
  if (value.tag !== 'int') throw new RuntimeErrorPaw(`expected Int, got ${describeValue(value)}`, pos);
  return value.value;
}
export function charOf(thunk, ctx, pos) {
  const value = thunk.force(ctx);
  if (value.tag !== 'char') throw new RuntimeErrorPaw(`expected Char, got ${describeValue(value)}`, pos);
  return value.value;
}
export const BUILTIN_NAMES = Object.freeze([
  '+', '-', '*', '/', '%', '^', '==', '/=', '<', '<=', '>', '>=', '++', '.',
  '>>=', '>>', '<$>', '<*>', 'eq', 'compare', 'show', 'plus', 'minus', 'times',
  'negate', 'abs', 'signum', 'fmap', 'pure', 'return', 'not', 'otherwise',
  'undefined', 'error', 'seq', 'div', 'mod', 'rem', 'quot', 'sqrt', 'sin',
  'cos', 'tan', 'exp', 'log', 'pi', 'floor', 'ceiling', 'round', 'intToFloat',
  'fromIntegral', 'charCode', 'codeChar', 'putStrLn', 'putStr', 'print',
  'getLine', 'readInt', 'readFloat', 'enumFrom', 'enumFromTo', 'enumFromThen',
  'enumFromThenTo', 'trace', 'succ', 'pred', 'isDigit', 'isAlpha', 'toUpper',
  'toLower',
]);
