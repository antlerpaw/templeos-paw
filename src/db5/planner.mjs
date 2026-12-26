import { Batch, filterBatch, projectBatch, sortBatch, limitBatch, distinctBatch, renameBatch } from './vector.mjs';
import { evalScalar as evalScalarImport, collectColumns, collectAggregates, constantFold, exprToString, isAggregate, splitConjuncts, simplePredicate } from './expr.mjs';
import { hashAggregate } from './aggregate.mjs';
import { hashJoin, nestedLoopJoin, chooseJoinStrategy, estimateJoinRows } from './join.mjs';
export function resolveColumnName(name, available) {
  if (available.includes(name)) return name;
  if (name.includes('.')) {
    const short = name.split('.').pop();
    if (available.includes(short)) return short;
    const qualified = available.filter((c) => c.endsWith(`.${short}`));
    if (qualified.length === 1) return qualified[0];
  } else {
    const qualified = available.filter((c) => c.endsWith(`.${name}`));
    if (qualified.length === 1) return qualified[0];
  }
  return name;
}
export function resolveExprColumns(expr, available) {
  if (!expr) return expr;
  if (expr.kind === 'col') return { ...expr, name: resolveColumnName(expr.name, available) };
  const copy = { ...expr };
  if (expr.kind === 'bin') {
    copy.left = resolveExprColumns(expr.left, available);
    copy.right = resolveExprColumns(expr.right, available);
  } else if (expr.kind === 'un' || expr.kind === 'isnull' || expr.kind === 'cast') copy.expr = resolveExprColumns(expr.expr, available);
  else if (expr.kind === 'func') copy.args = expr.args.map((a) => resolveExprColumns(a, available));
  else if (expr.kind === 'agg' && expr.arg) copy.arg = resolveExprColumns(expr.arg, available);
  else if (expr.kind === 'in') {
    copy.expr = resolveExprColumns(expr.expr, available);
    copy.list = expr.list.map((a) => resolveExprColumns(a, available));
  } else if (expr.kind === 'between') {
    copy.expr = resolveExprColumns(expr.expr, available);
    copy.low = resolveExprColumns(expr.low, available);
    copy.high = resolveExprColumns(expr.high, available);
  } else if (expr.kind === 'like') {
    copy.expr = resolveExprColumns(expr.expr, available);
    copy.pattern = resolveExprColumns(expr.pattern, available);
  } else if (expr.kind === 'case') {
    copy.whens = expr.whens.map((w) => ({ when: resolveExprColumns(w.when, available), then: resolveExprColumns(w.then, available) }));
    copy.elseExpr = expr.elseExpr ? resolveExprColumns(expr.elseExpr, available) : null;
  }
  return copy;
}
function qualifiedBatch(batch, alias) {
  const mapping = {};
  for (const name of batch.columnNames()) mapping[name] = `${alias}.${name}`;
  return renameBatch(batch, mapping);
}
function neededColumnsFor(query, table) {
  const needed = new Set();
  const addExpr = (expr) => {
    if (!expr) return;
    for (const name of collectColumns(expr)) needed.add(name.split('.').pop());
  };
  for (const p of query.projections) {
    if (p.expr.kind === 'star') table.columnNames().forEach((n) => needed.add(n));
    else addExpr(p.expr);
  }
  addExpr(query.where);
  query.groupBy.forEach(addExpr);
  addExpr(query.having);
  query.orderBy.forEach((o) => addExpr(o.expr));
  for (const join of query.joins) addExpr(join.on);
  return [...needed].filter((n) => table.hasColumn(n));
}
function expandStarProjections(query, batch) {
  const out = [];
  for (const p of query.projections) {
    if (p.expr.kind === 'star') {
      const names = p.expr.table ? batch.columnNames().filter((n) => n.startsWith(`${p.expr.table}.`)) : batch.columnNames();
      for (const name of names) out.push({ expr: { kind: 'col', name }, alias: name.split('.').pop() });
    } else {
      out.push(p);
    }
  }
  return out;
}
function extractEqualityKeys(onExpr, leftNames, rightNames) {
  const conjuncts = splitConjuncts(onExpr);
  const leftKeys = [];
  const rightKeys = [];
  for (const conjunct of conjuncts) {
    if (conjunct.kind !== 'bin' || conjunct.op !== '=') return null;
    const l = resolveExprColumns(conjunct.left, [...leftNames, ...rightNames]);
    const r = resolveExprColumns(conjunct.right, [...leftNames, ...rightNames]);
    if (l.kind === 'col' && r.kind === 'col' && leftNames.includes(l.name) && rightNames.includes(r.name)) {
      leftKeys.push(l.name);
      rightKeys.push(r.name);
    } else if (l.kind === 'col' && r.kind === 'col' && rightNames.includes(l.name) && leftNames.includes(r.name)) {
      leftKeys.push(r.name);
      rightKeys.push(l.name);
    } else {
      return null;
    }
  }
  return leftKeys.length ? { leftKeys, rightKeys } : null;
}
export function executeSelect(db, query, options = {}) {
  const started = performance.now();
  const explain = [];
  const table = db.getTable(query.from.table);
  const needed = neededColumnsFor(query, table);
  const hasJoins = query.joins.length > 0;
  let batch;
  let scanStats = null;
  if (!hasJoins && options.lateMaterialization !== false) {
    const scanColumns = needed.length ? needed : table.columnNames();
    const whereResolved = query.where ? resolveExprColumns(constantFold(query.where), table.columnNames()) : null;
    const result = table.scanLateMaterialized(whereResolved, scanColumns);
    batch = result.batch;
    scanStats = result.stats;
    explain.push(`Scan ${table.name} late-materialized cols=[${scanColumns.join(',')}] segments=${scanStats.segmentsTotal} pruned=${scanStats.segmentsPruned} rows=${scanStats.rowsScanned}->${scanStats.rowsAfterFilter} valuesMaterialized=${scanStats.valuesMaterialized}`);
    if (whereResolved) {
      const before = batch.length;
      batch = filterBatch(batch, whereResolved);
      explain.push(`Filter ${exprToString(whereResolved)} rows ${before}->${batch.length}`);
    }
  } else {
    batch = qualifiedBatch(table.scan(), query.from.alias);
    explain.push(`Scan ${table.name} AS ${query.from.alias} rows=${batch.length}`);
    for (const join of query.joins) {
      const rightTable = db.getTable(join.table.table);
      const rightBatch = qualifiedBatch(rightTable.scan(), join.table.alias);
      const leftNames = batch.columnNames();
      const rightNames = rightBatch.columnNames();
      const keys = join.on ? extractEqualityKeys(join.on, leftNames, rightNames) : null;
      const strategy = chooseJoinStrategy(batch.length, rightBatch.length, Boolean(keys));
      explain.push(`Join ${join.joinType} ${join.table.table} strategy=${strategy} estRows=${Math.round(estimateJoinRows(batch.length, rightBatch.length, 100, 100, join.joinType))}`);
      if (keys && strategy === 'hash') {
        batch = hashJoin(batch, rightBatch, keys.leftKeys, keys.rightKeys, join.joinType === 'cross' ? 'inner' : join.joinType);
      } else if (join.joinType === 'cross' || !join.on) {
        batch = nestedLoopJoin(batch, rightBatch, null, 'inner');
      } else {
        const onResolved = resolveExprColumns(join.on, [...leftNames, ...rightNames]);
        batch = nestedLoopJoin(batch, rightBatch, (row) => {
          return evalOnRow(onResolved, row);
        }, join.joinType);
      }
    }
    if (query.where) {
      const whereResolved = resolveExprColumns(constantFold(query.where), batch.columnNames());
      const before = batch.length;
      batch = filterBatch(batch, whereResolved);
      explain.push(`Filter ${exprToString(whereResolved)} rows ${before}->${batch.length}`);
    }
  }
  const available = batch.columnNames();
  const projections = expandStarProjections(query, batch).map((p) => ({
    alias: p.alias,
    expr: resolveExprColumns(constantFold(p.expr), available),
  }));
  const groupExprs = query.groupBy.map((expr, i) => {
    const resolved = resolveExprColumns(expr, available);
    const alias = resolved.kind === 'col' ? resolved.name.split('.').pop() : `group_${i}`;
    return { expr: resolved, alias };
  });
  const hasAggregates = projections.some((p) => isAggregate(p.expr)) || (query.having && isAggregate(query.having));
  let resultBatch;
  if (groupExprs.length > 0 || hasAggregates) {
    resultBatch = executeAggregation(batch, projections, groupExprs, query, explain);
  } else {
    resultBatch = projectBatch(batch, projections);
    explain.push(`Project [${projections.map((p) => p.alias).join(',')}] rows=${resultBatch.length}`);
    if (query.orderBy.length) {
      const orderResolved = query.orderBy.map((o) => ({
        expr: resolveOrderExpr(o.expr, available, projections),
        descending: o.descending,
        nullsFirst: o.nullsFirst,
      }));
      const canSortOnResult = orderResolved.every((o) => [...collectColumns(o.expr)].every((c) => resultBatch.hasColumn(c)));
      if (canSortOnResult) {
        resultBatch = sortBatch(resultBatch, orderResolved);
      } else {
        const sortedInput = sortBatch(batch, orderResolved);
        resultBatch = projectBatch(sortedInput, projections);
      }
      explain.push(`Sort ${query.orderBy.map((o) => exprToString(o.expr) + (o.descending ? ' DESC' : '')).join(', ')}`);
    }
  }
  if (query.distinct) {
    resultBatch = distinctBatch(resultBatch);
    explain.push(`Distinct rows=${resultBatch.length}`);
  }
  if (query.limit !== null || query.offset > 0) {
    resultBatch = limitBatch(resultBatch, query.limit, query.offset);
    explain.push(`Limit ${query.limit ?? 'ALL'} Offset ${query.offset} rows=${resultBatch.length}`);
  }
  const elapsedMs = performance.now() - started;
  return {
    rows: resultBatch.materialize().toRows(),
    columns: resultBatch.columnNames(),
    batch: resultBatch,
    explain,
    stats: { elapsedMs, scan: scanStats, rowsReturned: resultBatch.length },
  };
}
function evalOnRow(expr, row) {
  return evalScalarImport(expr, (name) => {
    if (name in row) return row[name];
    const short = name.split('.').pop();
    return row[short] ?? null;
  });
}
function resolveOrderExpr(expr, available, projections) {
  if (expr.kind === 'col' && projections.some((p) => p.alias === expr.name)) return expr;
  if (expr.kind === 'lit' && Number.isInteger(expr.value)) {
    const proj = projections[expr.value - 1];
    if (proj) return { kind: 'col', name: proj.alias };
  }
  return resolveExprColumns(expr, available);
}
function executeAggregation(batch, projections, groupExprs, query, explain) {
  const available = batch.columnNames();
  const aggregateSpecs = [];
  const aliasByExpr = new Map();
  const registerAggregates = (expr) => {
    for (const aggExpr of collectAggregates(expr)) {
      const key = exprToString(aggExpr);
      if (!aliasByExpr.has(key)) {
        const alias = `__agg_${aggregateSpecs.length}`;
        aliasByExpr.set(key, alias);
        aggregateSpecs.push({ name: aggExpr.name, arg: aggExpr.arg, distinct: aggExpr.distinct, alias });
      }
    }
  };
  projections.forEach((p) => registerAggregates(p.expr));
  if (query.having) registerAggregates(resolveExprColumns(query.having, available));
  const grouped = hashAggregate(batch, groupExprs, aggregateSpecs);
  explain.push(`HashAggregate groupBy=[${groupExprs.map((g) => g.alias).join(',')}] aggs=[${aggregateSpecs.map((a) => a.name).join(',')}] rows ${batch.length}->${grouped.length}`);
  let working = grouped;
  if (query.having) {
    const havingResolved = replaceAggregates(resolveExprColumns(query.having, available), aliasByExpr, groupExprs);
    const before = working.length;
    working = filterBatch(working, havingResolved);
    explain.push(`Having ${exprToString(query.having)} rows ${before}->${working.length}`);
  }
  const finalProjections = projections.map((p) => ({
    alias: p.alias,
    expr: replaceAggregates(p.expr, aliasByExpr, groupExprs),
  }));
  let result = projectBatch(working, finalProjections);
  explain.push(`Project [${finalProjections.map((p) => p.alias).join(',')}] rows=${result.length}`);
  if (query.orderBy.length) {
    const orderResolved = query.orderBy.map((o) => {
      let expr = resolveOrderExpr(o.expr, available, projections);
      expr = replaceAggregates(expr, aliasByExpr, groupExprs);
      const cols = [...collectColumns(expr)];
      if (!cols.every((c) => working.hasColumn(c) || result.hasColumn(c))) {
        expr = { kind: 'col', name: projections[0]?.alias };
      }
      return { expr, descending: o.descending, nullsFirst: o.nullsFirst };
    });
    const canSortOnResult = orderResolved.every((o) => [...collectColumns(o.expr)].every((c) => result.hasColumn(c)));
    if (canSortOnResult) {
      result = sortBatch(result, orderResolved);
    } else {
      const sortedWorking = sortBatch(working, orderResolved);
      result = projectBatch(sortedWorking, finalProjections);
    }
    explain.push(`Sort ${query.orderBy.map((o) => exprToString(o.expr)).join(', ')}`);
  }
  return result;
}
function replaceAggregates(expr, aliasByExpr, groupExprs) {
  if (!expr) return expr;
  if (expr.kind === 'agg') {
    const alias = aliasByExpr.get(exprToString(expr));
    return { kind: 'col', name: alias };
  }
  if (expr.kind === 'col') {
    const short = expr.name.split('.').pop();
    if (groupExprs.some((g) => g.alias === short)) return { kind: 'col', name: short };
    return expr;
  }
  const copy = { ...expr };
  if (expr.kind === 'bin') {
    copy.left = replaceAggregates(expr.left, aliasByExpr, groupExprs);
    copy.right = replaceAggregates(expr.right, aliasByExpr, groupExprs);
  } else if (expr.kind === 'un' || expr.kind === 'isnull' || expr.kind === 'cast') copy.expr = replaceAggregates(expr.expr, aliasByExpr, groupExprs);
  else if (expr.kind === 'func') copy.args = expr.args.map((a) => replaceAggregates(a, aliasByExpr, groupExprs));
  else if (expr.kind === 'in') {
    copy.expr = replaceAggregates(expr.expr, aliasByExpr, groupExprs);
    copy.list = expr.list.map((a) => replaceAggregates(a, aliasByExpr, groupExprs));
  } else if (expr.kind === 'between') {
    copy.expr = replaceAggregates(expr.expr, aliasByExpr, groupExprs);
    copy.low = replaceAggregates(expr.low, aliasByExpr, groupExprs);
    copy.high = replaceAggregates(expr.high, aliasByExpr, groupExprs);
  } else if (expr.kind === 'like') {
    copy.expr = replaceAggregates(expr.expr, aliasByExpr, groupExprs);
    copy.pattern = replaceAggregates(expr.pattern, aliasByExpr, groupExprs);
  } else if (expr.kind === 'case') {
    copy.whens = expr.whens.map((w) => ({ when: replaceAggregates(w.when, aliasByExpr, groupExprs), then: replaceAggregates(w.then, aliasByExpr, groupExprs) }));
    copy.elseExpr = expr.elseExpr ? replaceAggregates(expr.elseExpr, aliasByExpr, groupExprs) : null;
  }
  return copy;
}
export function explainSelect(db, query) {
  const table = db.getTable(query.from.table);
  const needed = neededColumnsFor(query, table);
  const lines = [];
  lines.push(`Select distinct=${query.distinct} projections=${query.projections.length}`);
  if (query.limit !== null) lines.push(`  Limit ${query.limit} offset ${query.offset}`);
  if (query.orderBy.length) lines.push(`  Sort ${query.orderBy.map((o) => exprToString(o.expr)).join(', ')}`);
  if (query.groupBy.length) lines.push(`  HashAggregate groupBy=${query.groupBy.map(exprToString).join(', ')}`);
  if (query.having) lines.push(`  Having ${exprToString(query.having)}`);
  if (query.where) {
    lines.push(`  Filter ${exprToString(query.where)} estSelectivity=${table.estimateSelectivity(query.where).toFixed(4)}`);
    for (const conjunct of splitConjuncts(query.where)) {
      const simple = simplePredicate(conjunct);
      if (simple) lines.push(`    pushdown ${simple.column} ${simple.op} ${simple.value} (zone maps + encoded filter)`);
    }
  }
  for (const join of query.joins) lines.push(`  Join ${join.joinType} ${join.table.table} ON ${join.on ? exprToString(join.on) : 'true'}`);
  lines.push(`  Scan ${table.name} rows=${table.rowCount()} segments=${table.segments.length} neededCols=[${needed.join(',')}] lateMaterialization=${query.joins.length === 0}`);
  return lines;
}
export function planCost(db, query) {
  const table = db.getTable(query.from.table);
  const rows = table.rowCount();
  const selectivity = query.where ? table.estimateSelectivity(query.where) : 1;
  const filtered = rows * selectivity;
  let cost = rows;
  if (query.joins.length) cost += filtered * 10;
  if (query.groupBy.length) cost += filtered * Math.log2(Math.max(2, filtered));
  if (query.orderBy.length) cost += filtered * Math.log2(Math.max(2, filtered));
  return { rows, selectivity, estimatedRows: filtered, cost };
}
