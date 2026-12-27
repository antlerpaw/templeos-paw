import { exprToString } from "./sql.mjs";
import { splitConjuncts } from "./executor.mjs";
export const COST = { seqPage: 1.0, seqTuple: 0.01, indexTuple: 0.05, indexPage: 4.0, cpuOperator: 0.0025, sortTuple: 0.02, hashTuple: 0.03 };
export function analyzePredicate(expr, tableAlias) {
  if (!expr) return null;
  if (expr.kind === "compare" && ["=", "<", "<=", ">", ">="].includes(expr.op)) {
    const sides = [[expr.left, expr.right, expr.op], [expr.right, expr.left, flipOp(expr.op)]];
    for (const [colSide, valSide, op] of sides) {
      if (colSide.kind === "column" && (!colSide.table || colSide.table === tableAlias) && valSide.kind === "literal") {
        return { column: colSide.name, op, value: valSide.value, expr };
      }
    }
  }
  if (expr.kind === "between" && !expr.negated && expr.expr.kind === "column" && expr.lo.kind === "literal" && expr.hi.kind === "literal") {
    return { column: expr.expr.name, op: "between", lo: expr.lo.value, hi: expr.hi.value, expr };
  }
  if (expr.kind === "in" && !expr.negated && expr.expr.kind === "column" && expr.list.every((e) => e.kind === "literal")) {
    return { column: expr.expr.name, op: "in", values: expr.list.map((e) => e.value), expr };
  }
  if (expr.kind === "isNull" && expr.expr.kind === "column") {
    return { column: expr.expr.name, op: expr.negated ? "isNotNull" : "isNull", expr };
  }
  return null;
}
function flipOp(op) { return { "=": "=", "<": ">", "<=": ">=", ">": "<", ">=": "<=" }[op]; }
export function planTableAccess(table, alias, where) {
  const conjuncts = splitConjuncts(where);
  const predicates = conjuncts.map((c) => analyzePredicate(c, alias)).filter(Boolean);
  const rowCount = Math.max(table.stats.rowCount, table.liveCountHint || 0, 1);
  const seqCost = rowCount * COST.seqTuple + Math.ceil(rowCount / 100) * COST.seqPage;
  let best = { access: "seq", table: table.name, alias, cost: seqCost, estimatedRows: estimateFilteredRows(table, predicates, rowCount), predicates, index: null, indexPredicate: null, range: null };
  for (const index of table.indexes.values()) {
    const relevant = predicates.filter((p) => p.column === index.column);
    if (!relevant.length) continue;
    if (index.kind === "hash" || index.constructor.name === "HashIndex") {
      const eq = relevant.find((p) => p.op === "=" || p.op === "in");
      if (!eq) continue;
      const est = eq.op === "in" ? index.estimateEquality() * eq.values.length : index.estimateEquality();
      const cost = COST.indexPage + est * (COST.indexTuple + COST.cpuOperator);
      if (cost < best.cost) best = { ...best, access: "index", cost, estimatedRows: est, index, indexPredicate: eq, range: null };
      continue;
    }
    let lo = null;
    let hi = null;
    let loInclusive = true;
    let hiInclusive = true;
    let eqValue;
    let hasEq = false;
    let usable = false;
    for (const p of relevant) {
      if (p.op === "=") { eqValue = p.value; hasEq = true; usable = true; }
      else if (p.op === ">" || p.op === ">=") { lo = p.value; loInclusive = p.op === ">="; usable = true; }
      else if (p.op === "<" || p.op === "<=") { hi = p.value; hiInclusive = p.op === "<="; usable = true; }
      else if (p.op === "between") { lo = p.lo; hi = p.hi; loInclusive = true; hiInclusive = true; usable = true; }
      else if (p.op === "in") { usable = true; }
    }
    if (!usable) continue;
    const inPred = relevant.find((p) => p.op === "in");
    let est;
    if (hasEq) est = index.estimateEquality();
    else if (inPred) est = index.estimateEquality() * inPred.values.length;
    else est = index.estimateRange ? index.estimateRange(lo, hi) : Math.round(rowCount * 0.25);
    const height = index.height || 1;
    const cost = height * COST.indexPage * 0.25 + est * (COST.indexTuple + COST.cpuOperator);
    if (cost < best.cost || est < rowCount * 0.3) {
      if (cost < best.cost * 2) best = { ...best, access: "index", cost: Math.min(cost, best.cost), estimatedRows: est, index, indexPredicate: relevant[0], range: hasEq ? { eq: eqValue } : inPred ? { in: inPred.values } : { lo, hi, loInclusive, hiInclusive } };
    }
  }
  if (table.primaryKey && table.primaryKey.length === 1) {
    const pkPred = predicates.find((p) => p.column === table.primaryKey[0] && p.op === "=");
    if (pkPred && best.access === "seq") {
      best = { ...best, access: "pk", cost: COST.indexPage * 0.5, estimatedRows: 1, indexPredicate: pkPred, range: { eq: pkPred.value } };
    }
  }
  best.seqCost = seqCost;
  best.rowCount = rowCount;
  return best;
}
export function estimateFilteredRows(table, predicates, rowCount) {
  let est = rowCount;
  for (const p of predicates) {
    if (p.op === "=") est = Math.min(est, table.stats.estimateEquality(p.column));
    else if (p.op === "in") est = Math.min(rowCount, table.stats.estimateEquality(p.column) * p.values.length);
    else if (p.op === "between") est = Math.min(est, table.stats.estimateRange(p.column, p.lo, p.hi));
    else if (p.op === ">" || p.op === ">=") est = Math.min(est, table.stats.estimateRange(p.column, p.value, null));
    else if (p.op === "<" || p.op === "<=") est = Math.min(est, table.stats.estimateRange(p.column, null, p.value));
    else if (p.op === "isNull") { const s = table.stats.columnStats(p.column); est = Math.round(est * (s ? s.nullFraction : 0.05)); }
  }
  return Math.max(predicates.length ? 1 : 0, Math.round(est));
}
export function planJoin(leftEst, rightEst, hasEquality) {
  const nestedCost = leftEst * rightEst * COST.cpuOperator + leftEst * COST.seqTuple;
  const hashCost = (leftEst + rightEst) * COST.hashTuple + rightEst * COST.seqTuple;
  if (hasEquality && hashCost <= nestedCost) return { method: "hash", cost: hashCost, estimatedRows: Math.max(1, Math.round(Math.min(leftEst, rightEst) * 1.2)) };
  return { method: "nestedLoop", cost: nestedCost, estimatedRows: Math.max(1, Math.round(leftEst * rightEst * 0.01)) };
}
export function planSelect(stmt, getTable) {
  const fromTable = getTable(stmt.from.name);
  const steps = [];
  const access = planTableAccess(fromTable, stmt.from.alias, stmt.joins.length ? null : stmt.where);
  steps.push({ node: access.access === "seq" ? "SeqScan" : access.access === "pk" ? "PkLookup" : "IndexScan", table: stmt.from.name, alias: stmt.from.alias, index: access.index ? access.index.name : null, cost: round2(access.cost), estimatedRows: access.estimatedRows, filter: stmt.where && !stmt.joins.length ? exprToString(stmt.where) : null });
  let currentEst = access.estimatedRows;
  let totalCost = access.cost;
  for (const join of stmt.joins) {
    const jt = getTable(join.table.name);
    const jAccess = planTableAccess(jt, join.table.alias, null);
    const hasEq = join.on.kind === "compare" || join.on.kind === "and";
    const jp = planJoin(currentEst, Math.max(jt.stats.rowCount, 1), hasEq);
    steps.push({ node: jp.method === "hash" ? "HashJoin" : "NestedLoopJoin", joinType: join.joinType, table: join.table.name, alias: join.table.alias, on: exprToString(join.on), cost: round2(jp.cost), estimatedRows: jp.estimatedRows });
    currentEst = jp.estimatedRows;
    totalCost += jp.cost + jAccess.cost;
  }
  if (stmt.where && stmt.joins.length) steps.push({ node: "Filter", filter: exprToString(stmt.where), cost: round2(currentEst * COST.cpuOperator), estimatedRows: Math.max(1, Math.round(currentEst * 0.5)) });
  if (stmt.groupBy.length) steps.push({ node: "HashAggregate", groupBy: stmt.groupBy.map(exprToString), cost: round2(currentEst * COST.hashTuple), estimatedRows: Math.max(1, Math.round(currentEst * 0.2)) });
  if (stmt.orderBy.length) {
    const indexOrdered = access.index && stmt.orderBy.length === 1 && stmt.orderBy[0].expr.kind === "column" && stmt.orderBy[0].expr.name === access.index.column && stmt.orderBy[0].dir === "asc";
    steps.push({ node: indexOrdered ? "IndexOrdered" : "Sort", orderBy: stmt.orderBy.map((o) => exprToString(o.expr) + " " + o.dir.toUpperCase()), cost: indexOrdered ? 0 : round2(currentEst * Math.log2(Math.max(2, currentEst)) * COST.sortTuple), estimatedRows: currentEst });
    if (!indexOrdered) totalCost += currentEst * Math.log2(Math.max(2, currentEst)) * COST.sortTuple;
  }
  if (stmt.distinct) steps.push({ node: "Distinct", cost: round2(currentEst * COST.hashTuple), estimatedRows: currentEst });
  if (stmt.limit !== null) steps.push({ node: "Limit", limit: stmt.limit, offset: stmt.offset, cost: 0, estimatedRows: Math.min(currentEst, stmt.limit) });
  return { steps, totalCost: round2(totalCost), estimatedRows: currentEst, access };
}
export function formatExplain(plan) {
  const lines = [];
  for (const step of plan.steps) {
    let line = `${step.node}`;
    if (step.table) line += ` on ${step.table}${step.alias && step.alias !== step.table ? " " + step.alias : ""}`;
    if (step.index) line += ` using ${step.index}`;
    if (step.joinType) line += ` (${step.joinType})`;
    if (step.on) line += ` on ${step.on}`;
    if (step.filter) line += ` filter=${step.filter}`;
    if (step.groupBy) line += ` groupBy=${step.groupBy.join(", ")}`;
    if (step.orderBy) line += ` orderBy=${step.orderBy.join(", ")}`;
    if (step.limit !== undefined && step.node === "Limit") line += ` ${step.limit} offset ${step.offset}`;
    line += ` cost=${step.cost} rows=${step.estimatedRows}`;
    lines.push(line);
  }
  lines.push(`Total cost=${plan.totalCost} estimatedRows=${plan.estimatedRows}`);
  return lines.join("\n");
}
function round2(n) { return Math.round(n * 100) / 100; }
