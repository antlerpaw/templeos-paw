import {
  ERR, isError, isRange, RangeValue, scalarValue, toNumber, toBool, toText, compareValues, to2D,
} from './values.mjs';
import { parseFormula } from './parser.mjs';
import { FUNCTIONS } from './functions.mjs';
const LAZY = new Set(['IF', 'IFS', 'IFERROR', 'IFNA', 'CHOOSE', 'SWITCH', 'LET']);
export function evaluateAst(node, ctx) {
  switch (node.kind) {
    case 'number': return node.value;
    case 'string': return node.value;
    case 'bool': return node.value;
    case 'error': return node.value;
    case 'missing': return null;
    case 'array': return node.rows.map((row) => row.slice());
    case 'name': return evaluateName(node, ctx);
    case 'ref': {
      const sheet = node.sheet || ctx.sheet;
      return ctx.getRange(sheet, node.row, node.col, node.row, node.col);
    }
    case 'range': {
      const r = node.range;
      const sheet = node.sheet || r.sheet || ctx.sheet;
      return ctx.getRange(sheet, r.startRow, r.startCol, r.endRow, r.endCol);
    }
    case 'rangeExpr': {
      const left = evaluateAst(node.left, ctx);
      const right = evaluateAst(node.right, ctx);
      if (isRange(left) && isRange(right)) {
        return ctx.getRange(left.sheet || ctx.sheet,
          Math.min(left.startRow, right.startRow), Math.min(left.startCol, right.startCol),
          Math.max(left.endRow, right.endRow), Math.max(left.endCol, right.endCol));
      }
      return ERR.ref();
    }
    case 'spillRef': {
      const base = evaluateAst(node.arg, ctx);
      if (isRange(base) && ctx.getSpillRange) {
        const spill = ctx.getSpillRange(base.sheet || ctx.sheet, base.startRow, base.startCol);
        return spill || base;
      }
      return base;
    }
    case 'unary': {
      const value = evaluateAst(node.arg, ctx);
      return mapScalarOrArray(value, ctx, (v) => {
        const n = toNumber(v, ctx);
        if (isError(n)) return n;
        return node.op === '-' ? -n : n;
      });
    }
    case 'percent': {
      const value = evaluateAst(node.arg, ctx);
      return mapScalarOrArray(value, ctx, (v) => {
        const n = toNumber(v, ctx);
        return isError(n) ? n : n / 100;
      });
    }
    case 'binary': return evaluateBinary(node, ctx);
    case 'call': return evaluateCall(node, ctx);
    default: return ERR.value(`Unknown node ${node.kind}`);
  }
}
function evaluateName(node, ctx) {
  if (ctx.vars && ctx.vars.has(node.name)) return ctx.vars.get(node.name);
  if (ctx.vars) {
    for (const [key, value] of ctx.vars) {
      if (key.toLowerCase() === node.name.toLowerCase()) return value;
    }
  }
  if (ctx.getName) {
    const resolved = ctx.getName(node.name, node.sheet || ctx.sheet);
    if (resolved !== undefined) return resolved;
  }
  if (/^true$/i.test(node.name)) return true;
  if (/^false$/i.test(node.name)) return false;
  return ERR.name(`Unknown name ${node.name}`);
}
function isArrayLike(v) {
  return Array.isArray(v) || (isRange(v) && (v.rows > 1 || v.cols > 1));
}
function mapScalarOrArray(value, ctx, fn) {
  if (!isArrayLike(value)) return fn(scalarValue(value, ctx));
  const table = to2D(value);
  return table.map((row) => row.map((v) => fn(v)));
}
function broadcast(a, b, ctx, fn) {
  const aArr = isArrayLike(a);
  const bArr = isArrayLike(b);
  if (!aArr && !bArr) return fn(scalarValue(a, ctx), scalarValue(b, ctx));
  const ta = to2D(a);
  const tb = to2D(b);
  const rows = Math.max(ta.length, tb.length);
  const cols = Math.max(ta[0] ? ta[0].length : 0, tb[0] ? tb[0].length : 0);
  const out = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      const av = ta[Math.min(r, ta.length - 1)][Math.min(c, ta[0].length - 1)];
      const bv = tb[Math.min(r, tb.length - 1)][Math.min(c, tb[0].length - 1)];
      const aOk = (ta.length === 1 || r < ta.length) && (ta[0].length === 1 || c < ta[0].length);
      const bOk = (tb.length === 1 || r < tb.length) && (tb[0].length === 1 || c < tb[0].length);
      row.push(aOk && bOk ? fn(av, bv) : ERR.na());
    }
    out.push(row);
  }
  return out;
}
function evaluateBinary(node, ctx) {
  const left = evaluateAst(node.left, ctx);
  const right = evaluateAst(node.right, ctx);
  const op = node.op;
  if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
    return broadcast(left, right, ctx, (a, b) => {
      const cmp = compareValues(a, b, ctx);
      if (isError(cmp)) return cmp;
      switch (op) {
        case '=': return cmp === 0;
        case '<>': return cmp !== 0;
        case '<': return cmp < 0;
        case '>': return cmp > 0;
        case '<=': return cmp <= 0;
        case '>=': return cmp >= 0;
        default: return ERR.value();
      }
    });
  }
  if (op === '&') {
    return broadcast(left, right, ctx, (a, b) => {
      const ta = toText(a, ctx);
      const tb = toText(b, ctx);
      if (isError(ta)) return ta;
      if (isError(tb)) return tb;
      return ta + tb;
    });
  }
  return broadcast(left, right, ctx, (a, b) => {
    const na = toNumber(a, ctx);
    const nb = toNumber(b, ctx);
    if (isError(na)) return na;
    if (isError(nb)) return nb;
    switch (op) {
      case '+': return na + nb;
      case '-': return na - nb;
      case '*': return na * nb;
      case '/': return nb === 0 ? ERR.div0() : na / nb;
      case '^': {
        const r = na ** nb;
        return Number.isNaN(r) ? ERR.num() : r;
      }
      default: return ERR.value(`Unknown operator ${op}`);
    }
  });
}
function evaluateCall(node, ctx) {
  const name = node.name.toUpperCase().replace(/^_XLFN\./, '');
  if (LAZY.has(name)) return evaluateLazy(name, node, ctx);
  const fn = (ctx.functions && ctx.functions[name]) || FUNCTIONS[name];
  if (!fn) return ERR.name(`Unknown function ${name}`);
  const args = node.args.map((arg) => (arg.kind === 'missing' ? null : evaluateAst(arg, ctx)));
  try {
    return fn(args, ctx);
  } catch (e) {
    if (isError(e)) return e;
    return ERR.value(e && e.message ? e.message : 'Function error');
  }
}
function evaluateLazy(name, node, ctx) {
  const evalArg = (i) => (i < node.args.length && node.args[i].kind !== 'missing'
    ? evaluateAst(node.args[i], ctx) : null);
  switch (name) {
    case 'IF': {
      const conditionValue = evalArg(0);
      if (isArrayLike(conditionValue)) {
        const table = to2D(conditionValue);
        const thenValue = evalArg(1);
        const elseValue = node.args.length > 2 ? evalArg(2) : false;
        const thenTable = to2D(thenValue);
        const elseTable = to2D(elseValue);
        return table.map((row, r) => row.map((cond, c) => {
          const b = toBool(cond, ctx);
          if (isError(b)) return b;
          const source = b ? thenTable : elseTable;
          const sr = Math.min(r, source.length - 1);
          const sc = Math.min(c, source[0].length - 1);
          return source[sr][sc];
        }));
      }
      const condition = toBool(conditionValue, ctx);
      if (isError(condition)) return condition;
      if (condition) return node.args.length > 1 ? evalArg(1) : true;
      return node.args.length > 2 ? evalArg(2) : false;
    }
    case 'IFS': {
      for (let i = 0; i + 1 < node.args.length; i += 2) {
        const condition = toBool(evalArg(i), ctx);
        if (isError(condition)) return condition;
        if (condition) return evalArg(i + 1);
      }
      return ERR.na();
    }
    case 'IFERROR': {
      const value = evalArg(0);
      const scalar = isArrayLike(value) ? value : scalarValue(value, ctx);
      if (isError(scalar)) return evalArg(1);
      return value;
    }
    case 'IFNA': {
      const value = evalArg(0);
      const scalar = isArrayLike(value) ? value : scalarValue(value, ctx);
      if (isError(scalar) && scalar.code === '#N/A') return evalArg(1);
      return value;
    }
    case 'CHOOSE': {
      const index = toNumber(evalArg(0), ctx);
      if (isError(index)) return index;
      const i = Math.trunc(index);
      if (i < 1 || i > node.args.length - 1) return ERR.value('CHOOSE index out of range');
      return evalArg(i);
    }
    case 'SWITCH': {
      const target = scalarValue(evalArg(0), ctx);
      let i = 1;
      for (; i + 1 < node.args.length; i += 2) {
        const candidate = scalarValue(evalArg(i), ctx);
        const cmp = compareValues(target, candidate, ctx);
        if (!isError(cmp) && cmp === 0) return evalArg(i + 1);
      }
      if (i < node.args.length) return evalArg(i);
      return ERR.na();
    }
    case 'LET': {
      if (node.args.length < 3 || node.args.length % 2 === 0) return ERR.value('LET needs name/value pairs and a result');
      const vars = new Map(ctx.vars || []);
      const childCtx = { ...ctx, vars };
      for (let i = 0; i + 1 < node.args.length - 1; i += 2) {
        const nameNode = node.args[i];
        if (nameNode.kind !== 'name') return ERR.value('LET name must be an identifier');
        vars.set(nameNode.name, evaluateAst(node.args[i + 1], childCtx));
      }
      return evaluateAst(node.args[node.args.length - 1], childCtx);
    }
    default:
      return ERR.name(name);
  }
}
export function evaluateFormula(formula, ctx) {
  const ast = parseFormula(formula);
  return evaluateAst(ast, ctx);
}
export function makeMapContext(data = {}, opts = {}) {
  const sheets = new Map();
  const isSheetMap = Object.values(data).some((v) => v && typeof v === 'object' && !Array.isArray(v));
  if (isSheetMap) {
    for (const [sheetName, cells] of Object.entries(data)) sheets.set(sheetName, cells);
  } else {
    sheets.set(opts.sheet || 'Sheet1', data);
  }
  const defaultSheet = opts.sheet || [...sheets.keys()][0] || 'Sheet1';
  const ctx = {
    sheet: defaultSheet,
    row: opts.row || 1,
    col: opts.col || 1,
    vars: new Map(),
    now: opts.now,
    functions: opts.functions,
    getCell(sheet, row, col) {
      const range = ctx.getRange(sheet, row, col, row, col);
      return range.values[0][0];
    },
    getRange(sheet, r1, c1, r2, c2) {
      const cells = sheets.get(sheet) || {};
      const values = [];
      for (let r = r1; r <= r2; r++) {
        const row = [];
        for (let c = c1; c <= c2; c++) {
          row.push(cellFromMap(cells, r, c));
        }
        values.push(row);
      }
      return new RangeValue(values, sheet, r1, c1);
    },
    getName(name) {
      if (opts.names && Object.prototype.hasOwnProperty.call(opts.names, name)) return opts.names[name];
      return undefined;
    },
    getSpillRange() { return null; },
    isFormula() { return false; },
    formulaText() { return null; },
  };
  return ctx;
}
function cellFromMap(cells, row, col) {
  const addr = colLetters(col) + row;
  if (Object.prototype.hasOwnProperty.call(cells, addr)) {
    const v = cells[addr];
    return v === undefined ? null : v;
  }
  const nested = cells[row];
  if (nested && typeof nested === 'object' && Object.prototype.hasOwnProperty.call(nested, col)) {
    return nested[col];
  }
  return null;
}
function colLetters(col) {
  let s = '';
  let n = col;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
export function evaluateWithData(formula, data = {}, opts = {}) {
  const ctx = makeMapContext(data, opts);
  const result = evaluateFormula(formula, ctx);
  return isRange(result) && result.rows === 1 && result.cols === 1 ? result.values[0][0] : result;
}
