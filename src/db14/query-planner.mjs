import { parseQuery, isWriteQuery, collectPatternVariables } from "./query-parser.mjs";
import { AGGREGATES, containsAggregate } from "./query-executor.mjs";
export function analyzePattern(pattern) {
  const nodeParts = pattern.parts.filter((part) => part.kind === "nodePattern");
  const relParts = pattern.parts.filter((part) => part.kind === "relPattern");
  const labels = [];
  for (const part of nodeParts) {
    for (const label of part.labels) {
      if (!labels.includes(label)) {
        labels.push(label);
      }
    }
  }
  const types = [];
  for (const part of relParts) {
    for (const type of part.types) {
      if (!types.includes(type)) {
        types.push(type);
      }
    }
  }
  const propertyPredicates = [];
  for (const part of nodeParts) {
    for (const key of Object.keys(part.props)) {
      propertyPredicates.push({
        variable: part.variable,
        labels: part.labels,
        key,
      });
    }
  }
  const variableLength = relParts.some(
    (part) => part.minHops !== 1 || part.maxHops !== 1,
  );
  const unbounded = relParts.some((part) => part.maxHops === Infinity);
  return {
    nodeCount: nodeParts.length,
    relCount: relParts.length,
    labels,
    types,
    propertyPredicates,
    variableLength,
    unbounded,
    variables: pattern.parts.map((part) => part.variable).filter(Boolean),
  };
}
export function estimatePatternCost(graph, indexes, pattern) {
  const analysis = analyzePattern(pattern);
  let cost = 1;
  const firstNode = pattern.parts[0];
  if (firstNode.labels.length > 0) {
    const labelCount = graph.nodeIdsByLabel(firstNode.labels[0]).length;
    cost *= Math.max(1, labelCount);
    const propKeys = Object.keys(firstNode.props);
    if (indexes && propKeys.length > 0) {
      const index = indexes.getPropertyIndex(firstNode.labels[0], propKeys[0]);
      if (index) {
        cost = Math.max(1, Math.log2(labelCount + 1));
      }
    }
  } else {
    cost *= Math.max(1, graph.nodeCount());
  }
  for (const part of pattern.parts) {
    if (part.kind !== "relPattern") {
      continue;
    }
    const avgDegree = graph.nodeCount() === 0
      ? 0
      : (2 * graph.edgeCount()) / graph.nodeCount();
    const hops = part.maxHops === Infinity ? 4 : part.maxHops;
    cost *= Math.max(1, avgDegree) ** Math.min(hops, 4);
    if (part.types.length > 0) {
      const typeCount = graph.edgesByType(part.types[0]).length;
      const selectivity = graph.edgeCount() === 0
        ? 1
        : Math.max(0.01, typeCount / graph.edgeCount());
      cost *= selectivity;
    }
  }
  return { cost, analysis };
}
export function planClause(graph, indexes, clause, index) {
  const base = { index, kind: clause.kind, steps: [], estimatedCost: 1 };
  if (clause.kind === "match") {
    let total = 0;
    for (const pattern of clause.patterns) {
      const { cost, analysis } = estimatePatternCost(graph, indexes, pattern);
      total += cost;
      const firstNode = pattern.parts[0];
      const propKeys = Object.keys(firstNode.props);
      let access = "all-nodes-scan";
      if (firstNode.labels.length > 0 && propKeys.length > 0 && indexes) {
        if (indexes.getPropertyIndex(firstNode.labels[0], propKeys[0])) {
          access = `index-seek ${firstNode.labels[0]}.${propKeys[0]}`;
        } else {
          access = `label-scan ${firstNode.labels[0]}`;
        }
      } else if (firstNode.labels.length > 0) {
        access = `label-scan ${firstNode.labels[0]}`;
      }
      base.steps.push({
        operation: clause.optional ? "optional-match" : "match",
        access,
        labels: analysis.labels,
        types: analysis.types,
        variableLength: analysis.variableLength,
        unbounded: analysis.unbounded,
        estimatedCost: cost,
      });
    }
    if (clause.where) {
      base.steps.push({ operation: "filter", estimatedCost: total * 0.1 });
      total *= 1.1;
    }
    base.estimatedCost = total;
    return base;
  }
  if (clause.kind === "create" || clause.kind === "merge") {
    base.steps.push({
      operation: clause.kind,
      patterns: clause.patterns.length,
      estimatedCost: clause.patterns.length,
    });
    base.estimatedCost = clause.patterns.length;
    return base;
  }
  if (clause.kind === "return" || clause.kind === "with") {
    const aggregates = clause.items
      .filter((item) => containsAggregate(item.expr))
      .map((item) => item.alias ?? "aggregate");
    base.steps.push({
      operation: clause.kind,
      items: clause.items.length,
      distinct: clause.distinct,
      aggregates,
      orderBy: clause.orderBy.length,
      hasLimit: clause.limit !== null,
      hasSkip: clause.skip !== null,
      estimatedCost: 1 + clause.orderBy.length,
    });
    base.estimatedCost = 1 + clause.orderBy.length;
    return base;
  }
  if (clause.kind === "delete") {
    base.steps.push({
      operation: clause.detach ? "detach-delete" : "delete",
      targets: clause.targets.length,
      estimatedCost: clause.targets.length,
    });
    return base;
  }
  if (clause.kind === "set" || clause.kind === "remove") {
    const count = clause.assignments?.length ?? clause.items?.length ?? 0;
    base.steps.push({ operation: clause.kind, count, estimatedCost: count });
    return base;
  }
  if (clause.kind === "unwind") {
    base.steps.push({ operation: "unwind", alias: clause.alias, estimatedCost: 1 });
    return base;
  }
  base.steps.push({ operation: clause.kind, estimatedCost: 1 });
  return base;
}
export function planQuery(graph, indexes, source) {
  const ast = typeof source === "string" ? parseQuery(source) : source;
  const clauses = ast.clauses.map((clause, index) =>
    planClause(graph, indexes, clause, index),
  );
  const totalCost = clauses.reduce((sum, clause) => sum + clause.estimatedCost, 0);
  const warnings = [];
  for (const clause of clauses) {
    for (const step of clause.steps) {
      if (step.access === "all-nodes-scan") {
        warnings.push(`clause ${clause.index}: all-nodes scan, add a label`);
      }
      if (step.unbounded) {
        warnings.push(`clause ${clause.index}: unbounded variable-length path`);
      }
    }
  }
  const hasLimit = ast.clauses.some(
    (clause) => (clause.kind === "return" || clause.kind === "with") && clause.limit,
  );
  if (!hasLimit && !isWriteQuery(ast)) {
    warnings.push("no LIMIT on read query");
  }
  return {
    clauses,
    totalCost,
    write: isWriteQuery(ast),
    variables: collectPatternVariables(ast),
    warnings,
    aggregates: [...AGGREGATES],
  };
}
export function formatPlan(plan) {
  const lines = [];
  lines.push(`plan write=${plan.write} totalCost=${plan.totalCost.toFixed(2)}`);
  for (const clause of plan.clauses) {
    lines.push(
      `  ${clause.index}. ${clause.kind} cost=${clause.estimatedCost.toFixed(2)}`,
    );
    for (const step of clause.steps) {
      const access = step.access ? ` via ${step.access}` : "";
      lines.push(`     - ${step.operation}${access}`);
    }
  }
  for (const warning of plan.warnings) {
    lines.push(`  warning: ${warning}`);
  }
  return lines.join("\n");
}
export function suggestIndexes(graph, source) {
  const ast = typeof source === "string" ? parseQuery(source) : source;
  const suggestions = [];
  const seen = new Set();
  for (const clause of ast.clauses) {
    for (const pattern of clause.patterns ?? []) {
      for (const part of pattern.parts) {
        if (part.kind !== "nodePattern" || part.labels.length === 0) {
          continue;
        }
        for (const key of Object.keys(part.props)) {
          const name = `${part.labels[0]}.${key}`;
          if (!seen.has(name)) {
            seen.add(name);
            suggestions.push({
              label: part.labels[0],
              key,
              reason: `equality predicate on ${name}`,
              labelSize: graph.nodeIdsByLabel(part.labels[0]).length,
            });
          }
        }
      }
    }
  }
  return suggestions;
}
