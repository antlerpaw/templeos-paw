// AST evaluator: arithmetic with spreadsheet coercion, string concat,
// comparisons, percent, array broadcasting and function dispatch.
import { parseFormula } from "./parser.mjs";
import { getFunction } from "./functions.mjs";
import {
  ERR, CellError, RangeValue, isError, isRange, toNumber, toBoolean,
  toText, unwrapScalar, compareValues,
} from "./values.mjs";

// Context contract supplied by the workbook (or by tests directly):
//   sheet            current sheet name
//   cell             {col,row} of the formula cell
//   resolveCell(sheet, col, row) -> scalar
//   resolveRange(sheet, c1, r1, c2, r2) -> RangeValue
//   resolveName(name, sheet) -> scalar | RangeValue | CellError
//   nowSerial()      current date-time serial
//   random()         [0,1)
export function makeContext(overrides = {}) {
  return {
    sheet: overrides.sheet ?? "Sheet1",
    cell: overrides.cell ?? { col: 1, row: 1 },
    resolveCell: overrides.resolveCell ?? (() => null),
    resolveRange: overrides.resolveRange ??
      ((sheet, c1, r1, c2, r2) => new RangeValue(
        Array.from({ length: r2 - r1 + 1 }, () => Array(c2 - c1 + 1).fill(null)),
        { sheet, c1, r1 },
      )),
    resolveName: overrides.resolveName ?? (() => ERR.name()),
    nowSerial: overrides.nowSerial ?? (() => 0),
    random: overrides.random ?? Math.random,
  };
}

export function evaluateFormula(formula, ctx) {
  return evaluate(parseFormula(formula), ctx);
}

export function evaluate(node, ctx) {
  switch (node.t) {
    case "num":
      return node.value;
    case "str":
      return node.value;
    case "bool":
      return node.value;
    case "error":
      return new CellError(node.code);
    case "empty":
      return null;
    case "paren":
      return evaluate(node.arg, ctx);
    case "ref":
      return ctx.resolveCell(node.sheet ?? ctx.sheet, node.col, node.row);
    case "range": {
      const r = node.range;
      return ctx.resolveRange(node.sheet ?? ctx.sheet, r.c1, r.r1, r.c2, r.r2);
    }
    case "name":
      return ctx.resolveName(node.name, node.sheet ?? ctx.sheet);
    case "array":
      return new RangeValue(node.rows.map((row) => row.map((el) => {
        const v = evaluate(el, ctx);
        return isRange(v) ? unwrapScalar(v, ctx) : v;
      })));
    case "un":
      return mapUnary(evaluate(node.arg, ctx), ctx, (v) => {
        const n = toNumber(v, ctx);
        if (isError(n)) return n;
        return node.op === "-" ? -n : n;
      });
    case "pct":
      return mapUnary(evaluate(node.arg, ctx), ctx, (v) => {
        const n = toNumber(v, ctx);
        return isError(n) ? n : n / 100;
      });
    case "bin":
      return evaluateBinary(node, ctx);
    case "call":
      return evaluateCall(node, ctx);
    default:
      return ERR.value();
  }
}

function mapUnary(value, ctx, fn) {
  if (isRange(value)) return value.map((v) => fn(v));
  return fn(value);
}

// Elementwise combination with broadcasting: a 1-row or 1-column side
// stretches to match the other side; mismatched shapes yield #VALUE!.
function broadcast(left, right, fn) {
  if (!isRange(left) && !isRange(right)) return fn(left, right);
  const a = isRange(left) ? left : new RangeValue([[left]]);
  const b = isRange(right) ? right : new RangeValue([[right]]);
  const rows = Math.max(a.rows, b.rows);
  const cols = Math.max(a.cols, b.cols);
  const pick = (grid, r, c) => {
    if (grid.rows === 1 && grid.cols === 1) return grid.get(0, 0);
    if (grid.rows === 1 && grid.cols === cols) return grid.get(0, c);
    if (grid.cols === 1 && grid.rows === rows) return grid.get(r, 0);
    if (grid.rows === rows && grid.cols === cols) return grid.get(r, c);
    return ERR.value();
  };
  const values = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) row.push(fn(pick(a, r, c), pick(b, r, c)));
    values.push(row);
  }
  const meta = isRange(left)
    ? { sheet: left.sheet, c1: left.c1, r1: left.r1 }
    : { sheet: right.sheet, c1: right.c1, r1: right.r1 };
  return new RangeValue(values, meta);
}

const ARITHMETIC = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => (b === 0 ? ERR.div0() : a / b),
  "^": (a, b) => {
    const result = a ** b;
    return Number.isNaN(result) ? ERR.num() : result;
  },
};

function evaluateBinary(node, ctx) {
  const left = evaluate(node.left, ctx);
  const right = evaluate(node.right, ctx);
  const op = node.op;
  if (op in ARITHMETIC) {
    return broadcast(left, right, (a, b) => {
      if (isError(a)) return a;
      if (isError(b)) return b;
      const na = toNumber(a, ctx);
      if (isError(na)) return na;
      const nb = toNumber(b, ctx);
      if (isError(nb)) return nb;
      const result = ARITHMETIC[op](na, nb);
      if (typeof result === "number" && !Number.isFinite(result)) return ERR.num();
      return result;
    });
  }
  if (op === "&") {
    return broadcast(left, right, (a, b) => {
      if (isError(a)) return a;
      if (isError(b)) return b;
      const ta = toText(a, ctx);
      if (isError(ta)) return ta;
      const tb = toText(b, ctx);
      if (isError(tb)) return tb;
      return ta + tb;
    });
  }
  // Comparisons.
  return broadcast(left, right, (a, b) => {
    if (isError(a)) return a;
    if (isError(b)) return b;
    const cmp = compareValues(a, b, ctx);
    if (cmp === null) return ERR.value();
    switch (op) {
      case "=": return cmp === 0;
      case "<>": return cmp !== 0;
      case "<": return cmp < 0;
      case "<=": return cmp <= 0;
      case ">": return cmp > 0;
      case ">=": return cmp >= 0;
      default: return ERR.value();
    }
  });
}

function evaluateCall(node, ctx) {
  const definition = getFunction(node.name);
  if (!definition) return ERR.name();
  if (node.args.length < definition.minArgs) return ERR.value();
  if (node.args.length > definition.maxArgs) return ERR.value();
  if (definition.lazy) {
    const thunks = node.args.map((arg) => () => evaluate(arg, ctx));
    try {
      return definition.fn(thunks, ctx);
    } catch (err) {
      return err instanceof CellError ? err : ERR.value();
    }
  }
  const refAware = ["OFFSET", "ROW", "COLUMN"].includes(node.name);
  const args = node.args.map((arg, index) => {
    if (refAware && index === 0 && arg.t === "ref") {
      return ctx.resolveRange(arg.sheet ?? ctx.sheet, arg.col, arg.row, arg.col, arg.row);
    }
    return evaluate(arg, ctx);
  });
  if (!definition.errorTolerant) {
    for (const arg of args) {
      if (isError(arg)) return arg;
      if (isRange(arg) && arg.rows === 1 && arg.cols === 1 && isError(arg.get(0, 0))) {
        // Single-cell range errors surface through the function's own
        // flattening; leaving them lets COUNTIF-style scans see the grid.
      }
    }
  }
  try {
    const result = definition.fn(args, ctx);
    return result === undefined ? null : result;
  } catch (err) {
    return err instanceof CellError ? err : ERR.value();
  }
}

// Convenience for standalone use and tests: evaluate against a plain
// 2-D grid of literal values (rows of scalars), A1 = grid[0][0].
export function evaluateAgainstGrid(formula, grid, cell = { col: 1, row: 1 }) {
  const ctx = makeContext({
    cell,
    resolveCell: (sheet, col, row) => grid[row - 1]?.[col - 1] ?? null,
    resolveRange: (sheet, c1, r1, c2, r2) => {
      const values = [];
      for (let r = r1; r <= r2; r++) {
        const row = [];
        for (let c = c1; c <= c2; c++) row.push(grid[r - 1]?.[c - 1] ?? null);
        values.push(row);
      }
      return new RangeValue(values, { sheet, c1, r1 });
    },
  });
  return evaluateFormula(formula, ctx);
}

export function coerceForDisplay(value) {
  if (isRange(value)) return value.get(0, 0);
  return value;
}

export { toBoolean };
