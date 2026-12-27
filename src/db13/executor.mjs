import { DbError, arithmetic, compareOp, compareValues, encodeComposite, likeMatch, sqlAnd, sqlNot, sqlOr, truthy, valuesEqual } from "./types.mjs";
import { AGGREGATES } from "./sql.mjs";
export function evalExpr(expr, row, ctx = {}) {
  switch (expr.kind) {
    case "literal": return expr.value;
    case "column": {
      if (row === null || row === undefined) throw new DbError(`column ${expr.name} has no row context`);
      if (expr.table) {
        const qualified = `${expr.table}.${expr.name}`;
        if (qualified in row) return row[qualified];
        if (ctx.aliases && ctx.aliases[expr.table] && `${ctx.aliases[expr.table]}.${expr.name}` in row) return row[`${ctx.aliases[expr.table]}.${expr.name}`];
        throw new DbError(`unknown column ${qualified}`, "UNKNOWN_COLUMN");
      }
      if (expr.name in row) return row[expr.name];
      const matches = Object.keys(row).filter((k) => k.endsWith("." + expr.name));
      if (matches.length === 1) return row[matches[0]];
      if (matches.length > 1) throw new DbError(`ambiguous column ${expr.name}`, "AMBIGUOUS_COLUMN");
      throw new DbError(`unknown column ${expr.name}`, "UNKNOWN_COLUMN");
    }
    case "compare": return compareOp(expr.op, evalExpr(expr.left, row, ctx), evalExpr(expr.right, row, ctx));
    case "and": return sqlAnd(evalExpr(expr.left, row, ctx), evalExpr(expr.right, row, ctx));
    case "or": return sqlOr(evalExpr(expr.left, row, ctx), evalExpr(expr.right, row, ctx));
    case "not": return sqlNot(evalExpr(expr.expr, row, ctx));
    case "arith": return arithmetic(expr.op, evalExpr(expr.left, row, ctx), evalExpr(expr.right, row, ctx));
    case "neg": { const v = evalExpr(expr.expr, row, ctx); return v === null ? null : -v; }
    case "isNull": { const v = evalExpr(expr.expr, row, ctx); return expr.negated ? v !== null && v !== undefined : v === null || v === undefined; }
    case "in": {
      const v = evalExpr(expr.expr, row, ctx);
      if (v === null || v === undefined) return null;
      let sawNull = false;
      for (const item of expr.list) {
        const iv = evalExpr(item, row, ctx);
        if (iv === null || iv === undefined) { sawNull = true; continue; }
        if (valuesEqual(v, iv)) return !expr.negated;
      }
      if (sawNull) return null;
      return !!expr.negated;
    }
    case "between": {
      const v = evalExpr(expr.expr, row, ctx);
      const lo = evalExpr(expr.lo, row, ctx);
      const hi = evalExpr(expr.hi, row, ctx);
      if (v === null || lo === null || hi === null) return null;
      const inside = compareValues(v, lo) >= 0 && compareValues(v, hi) <= 0;
      return expr.negated ? !inside : inside;
    }
    case "like": {
      const r = likeMatch(evalExpr(expr.expr, row, ctx), evalExpr(expr.pattern, row, ctx));
      return r === null ? null : expr.negated ? !r : r;
    }
    case "call": return evalScalarCall(expr, row, ctx);
    default: throw new DbError(`cannot evaluate ${expr.kind}`);
  }
}
export function evalScalarCall(expr, row, ctx) {
  const name = expr.name;
  if (AGGREGATES.has(name)) throw new DbError(`aggregate ${name} outside aggregation`);
  const args = expr.args.map((a) => evalExpr(a, row, ctx));
  switch (name) {
    case "UPPER": return args[0] === null ? null : String(args[0]).toUpperCase();
    case "LOWER": return args[0] === null ? null : String(args[0]).toLowerCase();
    case "LENGTH": case "LEN": return args[0] === null ? null : String(args[0]).length;
    case "ABS": return args[0] === null ? null : Math.abs(args[0]);
    case "ROUND": return args[0] === null ? null : Math.round(args[0] * 10 ** (args[1] || 0)) / 10 ** (args[1] || 0);
    case "COALESCE": { for (const a of args) if (a !== null && a !== undefined) return a; return null; }
    case "NULLIF": return valuesEqual(args[0], args[1]) ? null : args[0];
    case "TRIM": return args[0] === null ? null : String(args[0]).trim();
    case "CONCAT": return args.some((a) => a === null) ? null : args.map(String).join("");
    case "SUBSTR": case "SUBSTRING": {
      if (args[0] === null) return null;
      const s = String(args[0]);
      const start = Math.max(0, (args[1] || 1) - 1);
      return args[2] === undefined ? s.slice(start) : s.slice(start, start + args[2]);
    }
    default: throw new DbError(`unknown function ${name}`, "UNKNOWN_FUNCTION");
  }
}
export function makeAggregateState(expr) {
  return { expr, name: expr.name, count: 0, sum: 0, min: null, max: null, seen: false, distinctSeen: expr.distinct ? new Set() : null };
}
export function accumulateAggregate(state, row, ctx) {
  const { expr } = state;
  if (state.name === "COUNT" && expr.star) { state.count++; state.seen = true; return; }
  const v = expr.args.length ? evalExpr(expr.args[0], row, ctx) : null;
  if (v === null || v === undefined) return;
  if (state.distinctSeen) {
    const k = encodeComposite([v]);
    if (state.distinctSeen.has(k)) return;
    state.distinctSeen.add(k);
  }
  state.seen = true;
  state.count++;
  if (typeof v === "number") state.sum += v;
  if (state.min === null || compareValues(v, state.min) < 0) state.min = v;
  if (state.max === null || compareValues(v, state.max) > 0) state.max = v;
}
export function finalizeAggregate(state) {
  switch (state.name) {
    case "COUNT": return state.count;
    case "SUM": return state.seen ? state.sum : null;
    case "AVG": return state.count ? state.sum / state.count : null;
    case "MIN": return state.seen ? state.min : null;
    case "MAX": return state.seen ? state.max : null;
    default: throw new DbError(`unknown aggregate ${state.name}`);
  }
}
export function evalAggregatedExpr(expr, groupRows, representative, ctx, aggStates) {
  if (expr.kind === "call" && AGGREGATES.has(expr.name)) {
    const key = JSON.stringify(expr);
    if (!aggStates.has(key)) {
      const state = makeAggregateState(expr);
      for (const row of groupRows) accumulateAggregate(state, row, ctx);
      aggStates.set(key, finalizeAggregate(state));
    }
    return aggStates.get(key);
  }
  if (expr.kind === "column" || expr.kind === "literal") return evalExpr(expr, representative, ctx);
  const rebuilt = { ...expr };
  for (const field of ["left", "right", "expr", "pattern", "lo", "hi"]) {
    if (rebuilt[field] && typeof rebuilt[field] === "object") rebuilt[field] = { kind: "literal", value: evalAggregatedExpr(rebuilt[field], groupRows, representative, ctx, aggStates) };
  }
  if (Array.isArray(rebuilt.args)) rebuilt.args = rebuilt.args.map((a) => ({ kind: "literal", value: evalAggregatedExpr(a, groupRows, representative, ctx, aggStates) }));
  if (Array.isArray(rebuilt.list)) rebuilt.list = rebuilt.list.map((a) => ({ kind: "literal", value: evalAggregatedExpr(a, groupRows, representative, ctx, aggStates) }));
  return evalExpr(rebuilt, representative, ctx);
}
export function filterRows(rows, where, ctx) {
  if (!where) return rows;
  return rows.filter((row) => truthy(evalExpr(where, row, ctx)));
}
export function sortRows(rows, orderBy, ctx, evalFn = evalExpr) {
  if (!orderBy.length) return rows;
  const decorated = rows.map((row, idx) => ({ row, idx, keys: orderBy.map((o) => evalFn(o.expr, row, ctx)) }));
  decorated.sort((a, b) => {
    for (let i = 0; i < orderBy.length; i++) {
      const c = compareValues(a.keys[i], b.keys[i]);
      if (c !== 0) return orderBy[i].dir === "desc" ? -c : c;
    }
    return a.idx - b.idx;
  });
  return decorated.map((d) => d.row);
}
export function distinctRows(rows, columns) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = encodeComposite(columns.map((c) => row[c] ?? null));
    if (!seen.has(key)) { seen.add(key); out.push(row); }
  }
  return out;
}
export function hashJoin(leftRows, rightRows, leftKeyExpr, rightKeyExpr, ctx, joinType = "inner", rightColumns = []) {
  const table = new Map();
  for (const r of rightRows) {
    const k = evalExpr(rightKeyExpr, r, ctx);
    if (k === null || k === undefined) continue;
    const id = encodeComposite([k]);
    if (!table.has(id)) table.set(id, []);
    table.get(id).push(r);
  }
  const out = [];
  const matchedRight = new Set();
  for (const l of leftRows) {
    const k = evalExpr(leftKeyExpr, l, ctx);
    const matches = k === null || k === undefined ? [] : table.get(encodeComposite([k])) || [];
    if (matches.length) {
      for (const r of matches) { matchedRight.add(r); out.push({ ...l, ...r }); }
    } else if (joinType === "left") {
      const padded = { ...l };
      for (const c of rightColumns) padded[c] = null;
      out.push(padded);
    }
  }
  if (joinType === "right") {
    for (const r of rightRows) {
      if (!matchedRight.has(r)) {
        const padded = { ...r };
        for (const key of Object.keys(leftRows[0] || {})) if (!(key in padded)) padded[key] = null;
        out.push(padded);
      }
    }
  }
  return out;
}
export function nestedLoopJoin(leftRows, rightRows, on, ctx, joinType = "inner", rightColumns = []) {
  const out = [];
  const matchedRight = new Set();
  for (const l of leftRows) {
    let matched = false;
    for (const r of rightRows) {
      const merged = { ...l, ...r };
      if (truthy(evalExpr(on, merged, ctx))) { out.push(merged); matched = true; matchedRight.add(r); }
    }
    if (!matched && joinType === "left") {
      const padded = { ...l };
      for (const c of rightColumns) padded[c] = null;
      out.push(padded);
    }
  }
  if (joinType === "right") {
    for (const r of rightRows) {
      if (!matchedRight.has(r)) {
        const padded = { ...r };
        for (const key of Object.keys(leftRows[0] || {})) if (!(key in padded)) padded[key] = null;
        out.push(padded);
      }
    }
  }
  return out;
}
export function groupRows(rows, groupBy, ctx) {
  if (!groupBy.length) return [{ key: [], rows }];
  const groups = new Map();
  for (const row of rows) {
    const keyVals = groupBy.map((e) => evalExpr(e, row, ctx));
    const id = encodeComposite(keyVals);
    if (!groups.has(id)) groups.set(id, { key: keyVals, rows: [] });
    groups.get(id).rows.push(row);
  }
  return [...groups.values()];
}
export function extractEqualityKeys(on) {
  const pairs = [];
  const walk = (expr) => {
    if (!expr) return;
    if (expr.kind === "and") { walk(expr.left); walk(expr.right); return; }
    if (expr.kind === "compare" && expr.op === "=" && expr.left.kind === "column" && expr.right.kind === "column" && expr.left.table && expr.right.table && expr.left.table !== expr.right.table) {
      pairs.push([expr.left, expr.right]);
    }
  };
  walk(on);
  return pairs;
}
export function splitConjuncts(where) {
  if (!where) return [];
  if (where.kind === "and") return [...splitConjuncts(where.left), ...splitConjuncts(where.right)];
  return [where];
}
export function combineConjuncts(parts) {
  if (!parts.length) return null;
  return parts.reduce((acc, p) => (acc ? { kind: "and", left: acc, right: p } : p), null);
}
