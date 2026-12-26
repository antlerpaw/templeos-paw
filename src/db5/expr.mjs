import { compareValues, formatValue } from './types.mjs';
export const lit = (value) => ({ kind: 'lit', value });
export const col = (name) => ({ kind: 'col', name });
export const bin = (op, left, right) => ({ kind: 'bin', op, left, right });
export const un = (op, expr) => ({ kind: 'un', op, expr });
export const func = (name, args) => ({ kind: 'func', name: name.toLowerCase(), args });
export const agg = (name, arg = null, distinct = false) => ({ kind: 'agg', name: name.toLowerCase(), arg, distinct });
export function isAggregate(expr) {
  if (!expr) return false;
  if (expr.kind === 'agg') return true;
  return childExprs(expr).some(isAggregate);
}
export function childExprs(expr) {
  if (!expr) return [];
  switch (expr.kind) {
    case 'bin': return [expr.left, expr.right];
    case 'un': return [expr.expr];
    case 'func': return expr.args;
    case 'agg': return expr.arg ? [expr.arg] : [];
    case 'case': return [...expr.whens.flatMap((w) => [w.when, w.then]), ...(expr.elseExpr ? [expr.elseExpr] : [])];
    case 'in': return [expr.expr, ...expr.list];
    case 'between': return [expr.expr, expr.low, expr.high];
    case 'like': return [expr.expr, expr.pattern];
    case 'isnull': return [expr.expr];
    case 'cast': return [expr.expr];
    default: return [];
  }
}
export function collectColumns(expr, out = new Set()) {
  if (!expr) return out;
  if (expr.kind === 'col') out.add(expr.name);
  for (const child of childExprs(expr)) collectColumns(child, out);
  return out;
}
export function collectAggregates(expr, out = []) {
  if (!expr) return out;
  if (expr.kind === 'agg') {
    out.push(expr);
    return out;
  }
  for (const child of childExprs(expr)) collectAggregates(child, out);
  return out;
}
export function exprToString(expr) {
  if (!expr) return '';
  switch (expr.kind) {
    case 'lit': return formatValue(expr.value);
    case 'col': return expr.name;
    case 'star': return '*';
    case 'bin': return `(${exprToString(expr.left)} ${expr.op} ${exprToString(expr.right)})`;
    case 'un': return expr.op === 'NOT' ? `(NOT ${exprToString(expr.expr)})` : `(${expr.op}${exprToString(expr.expr)})`;
    case 'func': return `${expr.name}(${expr.args.map(exprToString).join(', ')})`;
    case 'agg': return `${expr.name}(${expr.distinct ? 'DISTINCT ' : ''}${expr.arg ? exprToString(expr.arg) : '*'})`;
    case 'case': return `CASE ${expr.whens.map((w) => `WHEN ${exprToString(w.when)} THEN ${exprToString(w.then)}`).join(' ')}${expr.elseExpr ? ` ELSE ${exprToString(expr.elseExpr)}` : ''} END`;
    case 'in': return `${exprToString(expr.expr)} ${expr.negated ? 'NOT ' : ''}IN (${expr.list.map(exprToString).join(', ')})`;
    case 'between': return `${exprToString(expr.expr)} BETWEEN ${exprToString(expr.low)} AND ${exprToString(expr.high)}`;
    case 'like': return `${exprToString(expr.expr)} ${expr.negated ? 'NOT ' : ''}LIKE ${exprToString(expr.pattern)}`;
    case 'isnull': return `${exprToString(expr.expr)} IS ${expr.negated ? 'NOT ' : ''}NULL`;
    case 'cast': return `CAST(${exprToString(expr.expr)} AS ${expr.type})`;
    default: return String(expr.kind);
  }
}
export function likeToRegExp(pattern) {
  let re = '^';
  for (const ch of String(pattern)) {
    if (ch === '%') re += '.*';
    else if (ch === '_') re += '.';
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${re}$`, 'i');
}
export function truthy(v) {
  return v === true || (typeof v === 'number' && v !== 0);
}
export function evalScalar(expr, getColumn) {
  switch (expr.kind) {
    case 'lit':
      return expr.value;
    case 'col':
      return getColumn(expr.name);
    case 'un': {
      const v = evalScalar(expr.expr, getColumn);
      if (expr.op === 'NOT') return v === null ? null : !truthy(v);
      if (expr.op === '-') return v === null ? null : -Number(v);
      if (expr.op === '+') return v === null ? null : Number(v);
      throw new Error(`unknown unary ${expr.op}`);
    }
    case 'bin':
      return evalBinary(expr, getColumn);
    case 'func':
      return evalFunction(expr.name, expr.args.map((a) => evalScalar(a, getColumn)));
    case 'case': {
      for (const w of expr.whens) {
        if (truthy(evalScalar(w.when, getColumn))) return evalScalar(w.then, getColumn);
      }
      return expr.elseExpr ? evalScalar(expr.elseExpr, getColumn) : null;
    }
    case 'in': {
      const v = evalScalar(expr.expr, getColumn);
      if (v === null) return null;
      const found = expr.list.some((item) => evalScalar(item, getColumn) === v);
      return expr.negated ? !found : found;
    }
    case 'between': {
      const v = evalScalar(expr.expr, getColumn);
      const low = evalScalar(expr.low, getColumn);
      const high = evalScalar(expr.high, getColumn);
      if (v === null || low === null || high === null) return null;
      const inside = compareValues(v, low) >= 0 && compareValues(v, high) <= 0;
      return expr.negated ? !inside : inside;
    }
    case 'like': {
      const v = evalScalar(expr.expr, getColumn);
      const p = evalScalar(expr.pattern, getColumn);
      if (v === null || p === null) return null;
      const matched = likeToRegExp(p).test(String(v));
      return expr.negated ? !matched : matched;
    }
    case 'isnull': {
      const v = evalScalar(expr.expr, getColumn);
      return expr.negated ? v !== null : v === null;
    }
    case 'cast': {
      const v = evalScalar(expr.expr, getColumn);
      if (v === null) return null;
      if (expr.type === 'int') return Math.trunc(Number(v));
      if (expr.type === 'float') return Number(v);
      if (expr.type === 'bool') return truthy(v);
      return String(v);
    }
    case 'agg':
      throw new Error('aggregate evaluated outside aggregation');
    default:
      throw new Error(`cannot evaluate ${expr.kind}`);
  }
}
function evalBinary(expr, getColumn) {
  const op = expr.op;
  if (op === 'AND') {
    const l = evalScalar(expr.left, getColumn);
    if (l !== null && !truthy(l)) return false;
    const r = evalScalar(expr.right, getColumn);
    if (r !== null && !truthy(r)) return false;
    if (l === null || r === null) return null;
    return true;
  }
  if (op === 'OR') {
    const l = evalScalar(expr.left, getColumn);
    if (truthy(l)) return true;
    const r = evalScalar(expr.right, getColumn);
    if (truthy(r)) return true;
    if (l === null || r === null) return null;
    return false;
  }
  const l = evalScalar(expr.left, getColumn);
  const r = evalScalar(expr.right, getColumn);
  if (l === null || r === null) return null;
  switch (op) {
    case '+': return typeof l === 'string' || typeof r === 'string' ? String(l) + String(r) : l + r;
    case '-': return l - r;
    case '*': return l * r;
    case '/': return r === 0 ? null : l / r;
    case '%': return r === 0 ? null : l % r;
    case '=': return compareValues(l, r) === 0;
    case '<>':
    case '!=': return compareValues(l, r) !== 0;
    case '<': return compareValues(l, r) < 0;
    case '<=': return compareValues(l, r) <= 0;
    case '>': return compareValues(l, r) > 0;
    case '>=': return compareValues(l, r) >= 0;
    case '||': return String(l) + String(r);
    default: throw new Error(`unknown operator ${op}`);
  }
}
export function evalFunction(name, args) {
  switch (name) {
    case 'abs': return args[0] === null ? null : Math.abs(args[0]);
    case 'ceil': return args[0] === null ? null : Math.ceil(args[0]);
    case 'floor': return args[0] === null ? null : Math.floor(args[0]);
    case 'round': return args[0] === null ? null : Number(args[0].toFixed(args[1] ?? 0));
    case 'sqrt': return args[0] === null || args[0] < 0 ? null : Math.sqrt(args[0]);
    case 'pow': return args.some((a) => a === null) ? null : Math.pow(args[0], args[1]);
    case 'length':
    case 'len': return args[0] === null ? null : String(args[0]).length;
    case 'upper': return args[0] === null ? null : String(args[0]).toUpperCase();
    case 'lower': return args[0] === null ? null : String(args[0]).toLowerCase();
    case 'trim': return args[0] === null ? null : String(args[0]).trim();
    case 'substr':
    case 'substring': {
      if (args[0] === null) return null;
      const start = Math.max(0, (args[1] ?? 1) - 1);
      return args[2] === undefined ? String(args[0]).slice(start) : String(args[0]).slice(start, start + args[2]);
    }
    case 'concat': return args.map((a) => (a === null ? '' : String(a))).join('');
    case 'coalesce': return args.find((a) => a !== null) ?? null;
    case 'nullif': return args[0] === args[1] ? null : args[0];
    case 'min': return args.some((a) => a === null) ? null : Math.min(...args);
    case 'max': return args.some((a) => a === null) ? null : Math.max(...args);
    case 'sign': return args[0] === null ? null : Math.sign(args[0]);
    default: throw new Error(`unknown function ${name}`);
  }
}
export function constantFold(expr) {
  if (!expr || expr.kind === 'lit' || expr.kind === 'col' || expr.kind === 'agg') return expr;
  const folded = { ...expr };
  if (expr.kind === 'bin') {
    folded.left = constantFold(expr.left);
    folded.right = constantFold(expr.right);
    if (expr.op === 'AND' && folded.left.kind === 'lit' && folded.left.value === false) return lit(false);
    if (expr.op === 'OR' && folded.left.kind === 'lit' && folded.left.value === true) return lit(true);
    if (expr.op === '*' && folded.right.kind === 'lit' && folded.right.value === 1) return folded.left;
    if (expr.op === '+' && folded.right.kind === 'lit' && folded.right.value === 0) return folded.left;
  } else if (expr.kind === 'un') folded.expr = constantFold(expr.expr);
  else if (expr.kind === 'func') folded.args = expr.args.map(constantFold);
  else if (expr.kind === 'in') {
    folded.expr = constantFold(expr.expr);
    folded.list = expr.list.map(constantFold);
  } else if (expr.kind === 'between') {
    folded.expr = constantFold(expr.expr);
    folded.low = constantFold(expr.low);
    folded.high = constantFold(expr.high);
  } else if (expr.kind === 'like' || expr.kind === 'isnull' || expr.kind === 'cast') folded.expr = constantFold(expr.expr);
  else if (expr.kind === 'case') {
    folded.whens = expr.whens.map((w) => ({ when: constantFold(w.when), then: constantFold(w.then) }));
    folded.elseExpr = expr.elseExpr ? constantFold(expr.elseExpr) : null;
  }
  if (collectColumns(folded).size === 0 && !isAggregate(folded)) {
    try {
      return lit(evalScalar(folded, () => null));
    } catch {
      return folded;
    }
  }
  return folded;
}
export function splitConjuncts(expr) {
  if (!expr) return [];
  if (expr.kind === 'bin' && expr.op === 'AND') return [...splitConjuncts(expr.left), ...splitConjuncts(expr.right)];
  return [expr];
}
export function joinConjuncts(parts) {
  if (parts.length === 0) return null;
  return parts.reduce((acc, p) => (acc ? bin('AND', acc, p) : p), null);
}
export function simplePredicate(expr) {
  if (!expr) return null;
  if (expr.kind === 'isnull' && expr.expr.kind === 'col') return { column: expr.expr.name, op: expr.negated ? 'IS NOT NULL' : 'IS NULL', value: null };
  if (expr.kind !== 'bin') return null;
  const ops = ['=', '<>', '!=', '<', '<=', '>', '>='];
  if (!ops.includes(expr.op)) return null;
  if (expr.left.kind === 'col' && expr.right.kind === 'lit') return { column: expr.left.name, op: expr.op, value: expr.right.value };
  if (expr.right.kind === 'col' && expr.left.kind === 'lit') {
    const flip = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '=': '=', '<>': '<>', '!=': '!=' };
    return { column: expr.right.name, op: flip[expr.op], value: expr.left.value };
  }
  return null;
}
export function renameColumn(expr, from, to) {
  if (!expr) return expr;
  if (expr.kind === 'col') return expr.name === from ? col(to) : expr;
  const copy = { ...expr };
  if (expr.kind === 'bin') {
    copy.left = renameColumn(expr.left, from, to);
    copy.right = renameColumn(expr.right, from, to);
  } else if (expr.kind === 'func') copy.args = expr.args.map((a) => renameColumn(a, from, to));
  else if (expr.kind === 'un' || expr.kind === 'isnull' || expr.kind === 'cast') copy.expr = renameColumn(expr.expr, from, to);
  else if (expr.kind === 'agg' && expr.arg) copy.arg = renameColumn(expr.arg, from, to);
  return copy;
}
