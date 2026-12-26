import { QueryExecutionError } from "./errors.mjs";
import { AGGREGATE_FUNCTIONS, containsAggregate, expressionToString, parseQuery } from "./cypher-parser.mjs";
import { edgeView, nodeView } from "./store.mjs";
import { compareValues, deepClone, deepEqual, stableStringify } from "./util.mjs";
function isNodeBinding(value) {
  return value && value._binding === "node";
}
function isEdgeBinding(value) {
  return value && value._binding === "edge";
}
function nodeBinding(id) {
  return { _binding: "node", id };
}
function edgeBinding(id) {
  return { _binding: "edge", id };
}
function valueBinding(value) {
  return { _binding: "value", value };
}
function bindingValue(store, binding) {
  if (!binding) {
    return null;
  }
  if (binding._binding === "node") {
    const node = store.getNodeRaw(binding.id);
    return node ? nodeView(node) : null;
  }
  if (binding._binding === "edge") {
    const edge = store.getEdgeRaw(binding.id);
    return edge ? edgeView(edge) : null;
  }
  if (binding._binding === "path") {
    return {
      _kind: "path",
      nodes: binding.nodes.map((id) => store.getNode(id)),
      edges: binding.edges.map((id) => store.getEdge(id)),
      length: binding.edges.length,
    };
  }
  return deepClone(binding.value);
}
function truthy(value) {
  return value === true;
}
export function evalExpression(store, expr, row, params = {}, aggRows = null) {
  switch (expr.kind) {
    case "literal":
      return expr.value;
    case "param": {
      if (!Object.prototype.hasOwnProperty.call(params, expr.name)) {
        throw new QueryExecutionError(`missing parameter: $${expr.name}`);
      }
      return deepClone(params[expr.name]);
    }
    case "variable": {
      const binding = row.get(expr.name);
      if (!binding) {
        return null;
      }
      return bindingValue(store, binding);
    }
    case "prop": {
      const object = evalExpression(store, expr.object, row, params, aggRows);
      if (object === null || object === undefined) {
        return null;
      }
      if (object._kind === "node" || object._kind === "edge") {
        const value = object.props[expr.prop];
        return value === undefined ? null : deepClone(value);
      }
      const value = object[expr.prop];
      return value === undefined ? null : deepClone(value);
    }
    case "index": {
      const object = evalExpression(store, expr.object, row, params, aggRows);
      const index = evalExpression(store, expr.index, row, params, aggRows);
      if (object === null || object === undefined) {
        return null;
      }
      const value = object[index];
      return value === undefined ? null : value;
    }
    case "list":
      return expr.items.map((item) => evalExpression(store, item, row, params, aggRows));
    case "map": {
      const out = {};
      for (const entry of expr.entries) {
        out[entry.key] = evalExpression(store, entry.expr, row, params, aggRows);
      }
      return out;
    }
    case "star":
      return null;
    case "isNull": {
      const value = evalExpression(store, expr.expr, row, params, aggRows);
      const isNull = value === null || value === undefined;
      return expr.negated ? !isNull : isNull;
    }
    case "unary": {
      const value = evalExpression(store, expr.expr, row, params, aggRows);
      if (expr.op === "NOT") {
        return value === null ? null : !truthy(value);
      }
      if (expr.op === "-") {
        return value === null ? null : -value;
      }
      return value;
    }
    case "binary":
      return evalBinary(store, expr, row, params, aggRows);
    case "case": {
      const subject = expr.subject ? evalExpression(store, expr.subject, row, params, aggRows) : null;
      for (const branch of expr.branches) {
        const condition = evalExpression(store, branch.condition, row, params, aggRows);
        const matches = expr.subject ? deepEqual(subject, condition) : truthy(condition);
        if (matches) {
          return evalExpression(store, branch.value, row, params, aggRows);
        }
      }
      return expr.otherwise ? evalExpression(store, expr.otherwise, row, params, aggRows) : null;
    }
    case "call":
      return evalCall(store, expr, row, params, aggRows);
    default:
      throw new QueryExecutionError(`unsupported expression kind: ${expr.kind}`);
  }
}
function evalBinary(store, expr, row, params, aggRows) {
  if (expr.op === "AND") {
    const left = evalExpression(store, expr.left, row, params, aggRows);
    if (left === false) {
      return false;
    }
    const right = evalExpression(store, expr.right, row, params, aggRows);
    if (right === false) {
      return false;
    }
    if (left === null || right === null) {
      return null;
    }
    return truthy(left) && truthy(right);
  }
  if (expr.op === "OR") {
    const left = evalExpression(store, expr.left, row, params, aggRows);
    if (left === true) {
      return true;
    }
    const right = evalExpression(store, expr.right, row, params, aggRows);
    if (right === true) {
      return true;
    }
    if (left === null || right === null) {
      return null;
    }
    return false;
  }
  const left = evalExpression(store, expr.left, row, params, aggRows);
  const right = evalExpression(store, expr.right, row, params, aggRows);
  switch (expr.op) {
    case "=":
      if (left === null || right === null) return null;
      return deepEqual(left, right);
    case "<>":
    case "!=":
      if (left === null || right === null) return null;
      return !deepEqual(left, right);
    case "<":
      if (left === null || right === null) return null;
      return compareValues(left, right) < 0;
    case ">":
      if (left === null || right === null) return null;
      return compareValues(left, right) > 0;
    case "<=":
      if (left === null || right === null) return null;
      return compareValues(left, right) <= 0;
    case ">=":
      if (left === null || right === null) return null;
      return compareValues(left, right) >= 0;
    case "+":
      if (left === null || right === null) return null;
      if (Array.isArray(left) && Array.isArray(right)) return [...left, ...right];
      if (Array.isArray(left)) return [...left, right];
      return left + right;
    case "-":
      if (left === null || right === null) return null;
      return left - right;
    case "*":
      if (left === null || right === null) return null;
      return left * right;
    case "/":
      if (left === null || right === null || right === 0) return null;
      return left / right;
    case "%":
      if (left === null || right === null || right === 0) return null;
      return left % right;
    case "IN":
      if (!Array.isArray(right)) return null;
      return right.some((item) => deepEqual(item, left));
    case "CONTAINS":
      if (typeof left !== "string" || typeof right !== "string") return null;
      return left.includes(right);
    case "STARTS WITH":
      if (typeof left !== "string" || typeof right !== "string") return null;
      return left.startsWith(right);
    case "ENDS WITH":
      if (typeof left !== "string" || typeof right !== "string") return null;
      return left.endsWith(right);
    case "=~":
      if (typeof left !== "string" || typeof right !== "string") return null;
      return new RegExp(`^(?:${right})$`).test(left);
    default:
      throw new QueryExecutionError(`unsupported operator: ${expr.op}`);
  }
}
function evalAggregate(store, expr, row, params, aggRows) {
  const rows = aggRows || [row];
  const arg = expr.args[0];
  if (expr.name === "count" && (!arg || arg.kind === "star")) {
    return rows.length;
  }
  let values = [];
  for (const groupRow of rows) {
    const value = evalExpression(store, arg, groupRow, params, null);
    if (value !== null && value !== undefined) {
      values.push(value);
    }
  }
  if (expr.distinct) {
    const seen = new Set();
    values = values.filter((value) => {
      const key = stableStringify(value);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  switch (expr.name) {
    case "count":
      return values.length;
    case "collect":
      return values;
    case "sum":
      return values.reduce((total, value) => total + Number(value), 0);
    case "avg":
      return values.length ? values.reduce((t, v) => t + Number(v), 0) / values.length : null;
    case "min":
      return values.length ? values.reduce((best, v) => (compareValues(v, best) < 0 ? v : best)) : null;
    case "max":
      return values.length ? values.reduce((best, v) => (compareValues(v, best) > 0 ? v : best)) : null;
    case "stdev": {
      if (values.length < 2) return 0;
      const mean = values.reduce((t, v) => t + Number(v), 0) / values.length;
      const variance = values.reduce((t, v) => t + (Number(v) - mean) ** 2, 0) / (values.length - 1);
      return Math.sqrt(variance);
    }
    default:
      throw new QueryExecutionError(`unknown aggregate: ${expr.name}`);
  }
}
function evalCall(store, expr, row, params, aggRows) {
  if (AGGREGATE_FUNCTIONS.has(expr.name)) {
    return evalAggregate(store, expr, row, params, aggRows);
  }
  const args = expr.args.map((arg) => evalExpression(store, arg, row, params, aggRows));
  switch (expr.name) {
    case "id":
      return args[0] ? args[0].id : null;
    case "labels":
      return args[0] && args[0].labels ? [...args[0].labels] : null;
    case "type":
      return args[0] ? args[0].type ?? null : null;
    case "properties":
      return args[0] ? deepClone(args[0].props || {}) : null;
    case "keys":
      return args[0] ? Object.keys(args[0].props || args[0]) : null;
    case "size":
    case "length":
      if (args[0] === null || args[0] === undefined) return null;
      if (args[0]._kind === "path") return args[0].length;
      return args[0].length ?? null;
    case "coalesce":
      for (const arg of args) {
        if (arg !== null && arg !== undefined) return arg;
      }
      return null;
    case "tostring":
      return args[0] === null || args[0] === undefined ? null : String(args[0]);
    case "tointeger":
      return args[0] === null || args[0] === undefined ? null : Math.trunc(Number(args[0]));
    case "tofloat":
      return args[0] === null || args[0] === undefined ? null : Number(args[0]);
    case "abs":
      return args[0] === null ? null : Math.abs(args[0]);
    case "ceil":
      return args[0] === null ? null : Math.ceil(args[0]);
    case "floor":
      return args[0] === null ? null : Math.floor(args[0]);
    case "round":
      return args[0] === null ? null : Math.round(args[0]);
    case "sqrt":
      return args[0] === null ? null : Math.sqrt(args[0]);
    case "lower":
    case "tolower":
      return args[0] === null ? null : String(args[0]).toLowerCase();
    case "upper":
    case "toupper":
      return args[0] === null ? null : String(args[0]).toUpperCase();
    case "trim":
      return args[0] === null ? null : String(args[0]).trim();
    case "substring":
      if (args[0] === null) return null;
      return String(args[0]).slice(args[1] || 0, args[2] === undefined ? undefined : (args[1] || 0) + args[2]);
    case "split":
      if (args[0] === null) return null;
      return String(args[0]).split(args[1] ?? " ");
    case "head":
      return Array.isArray(args[0]) && args[0].length ? args[0][0] : null;
    case "last":
      return Array.isArray(args[0]) && args[0].length ? args[0][args[0].length - 1] : null;
    case "tail":
      return Array.isArray(args[0]) ? args[0].slice(1) : null;
    case "range": {
      const out = [];
      const step = args[2] ?? 1;
      if (step > 0) {
        for (let value = args[0]; value <= args[1]; value += step) out.push(value);
      } else if (step < 0) {
        for (let value = args[0]; value >= args[1]; value += step) out.push(value);
      }
      return out;
    }
    case "startnode":
      return args[0] ? store.getNode(args[0].from) : null;
    case "endnode":
      return args[0] ? store.getNode(args[0].to) : null;
    case "nodes":
      return args[0] && args[0].nodes ? args[0].nodes : null;
    case "relationships":
      return args[0] && args[0].edges ? args[0].edges : null;
    case "timestamp":
      return Date.now();
    case "exists":
      return args[0] !== null && args[0] !== undefined;
    default:
      throw new QueryExecutionError(`unknown function: ${expr.name}`);
  }
}
function propsMatch(store, actualProps, propsExpr, row, params) {
  if (!propsExpr) {
    return true;
  }
  const expected = evalExpression(store, propsExpr, row, params);
  for (const [key, value] of Object.entries(expected)) {
    if (!deepEqual(actualProps[key] ?? null, value)) {
      return false;
    }
  }
  return true;
}
function nodeMatches(store, node, patternNode, row, params) {
  for (const label of patternNode.labels) {
    if (!node.labels.has(label)) {
      return false;
    }
  }
  return propsMatch(store, node.props, patternNode.props, row, params);
}
function candidateNodeIds(store, patternNode, row, params) {
  if (patternNode.variable && row.has(patternNode.variable)) {
    const binding = row.get(patternNode.variable);
    if (isNodeBinding(binding)) {
      return [binding.id];
    }
    const value = bindingValue(store, binding);
    if (value && value._kind === "node") {
      return [value.id];
    }
    return [];
  }
  if (patternNode.labels.length > 0 && patternNode.props) {
    const expected = evalExpression(store, patternNode.props, row, params);
    const composite = store.indexes.lookupComposite(patternNode.labels[0], expected);
    if (composite !== null) {
      return composite;
    }
    for (const [key, value] of Object.entries(expected)) {
      const found = store.indexes.lookupProp(patternNode.labels[0], key, value);
      if (found !== null) {
        return found;
      }
    }
  }
  if (patternNode.labels.length > 0) {
    let best = null;
    for (const label of patternNode.labels) {
      const ids = store.indexes.nodesByLabel(label);
      if (best === null || ids.length < best.length) {
        best = ids;
      }
    }
    return best || [];
  }
  return store.nodeIds();
}
function expandRel(store, fromId, rel, row, params, usedEdges) {
  const results = [];
  const singleStep = (currentId) => {
    const steps = [];
    const consider = (edge, nextId) => {
      if (rel.types.length > 0 && !rel.types.includes(edge.type)) {
        return;
      }
      if (!propsMatch(store, edge.props, rel.props, row, params)) {
        return;
      }
      steps.push({ edge, nextId });
    };
    if (rel.direction === "out" || rel.direction === "both") {
      for (const edgeId of store.outAdj.get(currentId) || []) {
        const edge = store.edges.get(edgeId);
        consider(edge, edge.to);
      }
    }
    if (rel.direction === "in" || rel.direction === "both") {
      for (const edgeId of store.inAdj.get(currentId) || []) {
        const edge = store.edges.get(edgeId);
        consider(edge, edge.from);
      }
    }
    return steps;
  };
  if (!rel.variableLength) {
    for (const step of singleStep(fromId)) {
      if (usedEdges.has(step.edge.id)) {
        continue;
      }
      if (rel.variable && row.has(rel.variable)) {
        const binding = row.get(rel.variable);
        if (isEdgeBinding(binding) && binding.id !== step.edge.id) {
          continue;
        }
      }
      results.push({ toId: step.nextId, edgeIds: [step.edge.id] });
    }
    return results;
  }
  const maxHops = rel.maxHops === null ? Math.min(10, Math.max(1, store.nodeCount)) : rel.maxHops;
  const walk = (currentId, edgeIds, used) => {
    if (results.length >= 10000) {
      return;
    }
    if (edgeIds.length >= rel.minHops) {
      results.push({ toId: currentId, edgeIds: [...edgeIds] });
    }
    if (edgeIds.length >= maxHops) {
      return;
    }
    for (const step of singleStep(currentId)) {
      if (used.has(step.edge.id) || usedEdges.has(step.edge.id)) {
        continue;
      }
      used.add(step.edge.id);
      edgeIds.push(step.edge.id);
      walk(step.nextId, edgeIds, used);
      edgeIds.pop();
      used.delete(step.edge.id);
    }
  };
  walk(fromId, [], new Set());
  return results;
}
export function matchPattern(store, pattern, inputRow, params = {}) {
  const results = [];
  const stepNode = (index, row, usedEdges, pathNodes, pathEdges, forcedId) => {
    const patternNode = pattern.elements[index];
    const candidates = forcedId !== null && forcedId !== undefined
      ? [forcedId]
      : candidateNodeIds(store, patternNode, row, params);
    for (const candidateId of candidates) {
      const node = store.getNodeRaw(candidateId);
      if (!node) {
        continue;
      }
      if (!nodeMatches(store, node, patternNode, row, params)) {
        continue;
      }
      let nextRow = row;
      if (patternNode.variable) {
        const existing = row.get(patternNode.variable);
        if (existing && isNodeBinding(existing) && existing.id !== candidateId) {
          continue;
        }
        if (!existing) {
          nextRow = new Map(row);
          nextRow.set(patternNode.variable, nodeBinding(candidateId));
        }
      }
      const nextPathNodes = [...pathNodes, candidateId];
      if (index === pattern.elements.length - 1) {
        let finalRow = nextRow;
        if (pattern.pathVariable) {
          finalRow = new Map(nextRow);
          finalRow.set(pattern.pathVariable, {
            _binding: "path",
            nodes: nextPathNodes,
            edges: [...pathEdges],
          });
        }
        results.push(finalRow);
        continue;
      }
      const rel = pattern.elements[index + 1];
      const expansions = expandRel(store, candidateId, rel, nextRow, params, usedEdges);
      for (const expansion of expansions) {
        let relRow = nextRow;
        if (rel.variable) {
          relRow = new Map(nextRow);
          if (rel.variableLength) {
            relRow.set(rel.variable, valueBinding(expansion.edgeIds.map((id) => store.getEdge(id))));
          } else {
            relRow.set(rel.variable, edgeBinding(expansion.edgeIds[0]));
          }
        }
        const nextUsed = new Set(usedEdges);
        for (const edgeId of expansion.edgeIds) {
          nextUsed.add(edgeId);
        }
        const intermediateNodes = [];
        let cursor = candidateId;
        for (const edgeId of expansion.edgeIds) {
          const edge = store.edges.get(edgeId);
          cursor = edge.from === cursor ? edge.to : edge.from;
          if (edgeId !== expansion.edgeIds[expansion.edgeIds.length - 1]) {
            intermediateNodes.push(cursor);
          }
        }
        stepNode(
          index + 2,
          relRow,
          nextUsed,
          [...nextPathNodes, ...intermediateNodes],
          [...pathEdges, ...expansion.edgeIds],
          expansion.toId,
        );
      }
    }
  };
  stepNode(0, inputRow, new Set(), [], [], null);
  return results;
}
export function matchPatterns(store, patterns, rows, params) {
  let current = rows;
  for (const pattern of patterns) {
    const next = [];
    for (const row of current) {
      next.push(...matchPattern(store, pattern, row, params));
    }
    current = next;
    if (current.length === 0) {
      break;
    }
  }
  return current;
}
function createPattern(store, pattern, row, params, stats) {
  const nextRow = new Map(row);
  const nodeIds = [];
  for (let index = 0; index < pattern.elements.length; index += 2) {
    const patternNode = pattern.elements[index];
    let nodeId = null;
    if (patternNode.variable && nextRow.has(patternNode.variable)) {
      const binding = nextRow.get(patternNode.variable);
      if (isNodeBinding(binding)) {
        nodeId = binding.id;
      }
    }
    if (nodeId === null) {
      const props = patternNode.props ? evalExpression(store, patternNode.props, nextRow, params) : {};
      const created = store.addNode({ labels: patternNode.labels, props });
      nodeId = created.id;
      stats.nodesCreated++;
      if (patternNode.variable) {
        nextRow.set(patternNode.variable, nodeBinding(nodeId));
      }
    }
    nodeIds.push(nodeId);
  }
  const edgeIds = [];
  for (let index = 1; index < pattern.elements.length; index += 2) {
    const rel = pattern.elements[index];
    if (rel.variableLength) {
      throw new QueryExecutionError("variable-length relationships cannot be created");
    }
    const leftId = nodeIds[(index - 1) / 2];
    const rightId = nodeIds[(index + 1) / 2];
    const from = rel.direction === "in" ? rightId : leftId;
    const to = rel.direction === "in" ? leftId : rightId;
    const type = rel.types[0];
    if (!type) {
      throw new QueryExecutionError("CREATE relationship needs a type");
    }
    const props = rel.props ? evalExpression(store, rel.props, nextRow, params) : {};
    const created = store.addEdge({ type, from, to, props });
    edgeIds.push(created.id);
    stats.edgesCreated++;
    if (rel.variable) {
      nextRow.set(rel.variable, edgeBinding(created.id));
    }
  }
  if (pattern.pathVariable) {
    nextRow.set(pattern.pathVariable, { _binding: "path", nodes: nodeIds, edges: edgeIds });
  }
  return nextRow;
}
function applySetItems(store, items, row, params, stats) {
  for (const item of items) {
    const binding = row.get(item.variable);
    if (!binding) {
      throw new QueryExecutionError(`variable not bound in SET: ${item.variable}`);
    }
    if (item.kind === "setProp") {
      const value = evalExpression(store, item.expr, row, params);
      if (isNodeBinding(binding)) {
        store.setNodeProp(binding.id, item.prop, value);
      } else if (isEdgeBinding(binding)) {
        store.setEdgeProp(binding.id, item.prop, value);
      } else {
        throw new QueryExecutionError(`SET property on non-graph value: ${item.variable}`);
      }
      stats.propertiesSet++;
    } else if (item.kind === "mergeProps" || item.kind === "setProps") {
      const props = evalExpression(store, item.expr, row, params);
      if (!props || typeof props !== "object" || Array.isArray(props)) {
        throw new QueryExecutionError("SET props expects a map");
      }
      const replace = item.kind === "setProps";
      if (isNodeBinding(binding)) {
        store.updateNode(binding.id, { props, replaceProps: replace });
      } else if (isEdgeBinding(binding)) {
        store.updateEdge(binding.id, { props, replaceProps: replace });
      }
      stats.propertiesSet += Object.keys(props).length;
    } else if (item.kind === "addLabels") {
      if (!isNodeBinding(binding)) {
        throw new QueryExecutionError("labels can only be set on nodes");
      }
      store.addLabels(binding.id, item.labels);
      stats.labelsAdded += item.labels.length;
    }
  }
}
function applyRemoveItems(store, items, row, stats) {
  for (const item of items) {
    const binding = row.get(item.variable);
    if (!binding) {
      continue;
    }
    if (item.kind === "removeProp") {
      if (isNodeBinding(binding)) {
        store.setNodeProp(binding.id, item.prop, null);
      } else if (isEdgeBinding(binding)) {
        store.setEdgeProp(binding.id, item.prop, null);
      }
      stats.propertiesRemoved++;
    } else if (item.kind === "removeLabels" && isNodeBinding(binding)) {
      store.removeLabels(binding.id, item.labels);
      stats.labelsRemoved += item.labels.length;
    }
  }
}
function projectRows(store, clause, rows, params) {
  const items = [];
  for (const item of clause.items) {
    if (item.expr.kind === "star") {
      const names = new Set();
      for (const row of rows) {
        for (const name of row.keys()) {
          names.add(name);
        }
      }
      for (const name of names) {
        items.push({ expr: { kind: "variable", name }, alias: name });
      }
    } else {
      items.push(item);
    }
  }
  const columns = items.map((item) => item.alias || expressionToString(item.expr));
  const hasAggregate = items.some((item) => containsAggregate(item.expr));
  let projected = [];
  if (hasAggregate) {
    const groupItems = items.filter((item) => !containsAggregate(item.expr));
    const groups = new Map();
    if (rows.length === 0 && groupItems.length === 0) {
      groups.set("[]", []);
    }
    for (const row of rows) {
      const keyValues = groupItems.map((item) => evalExpression(store, item.expr, row, params));
      const key = stableStringify(keyValues);
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(row);
    }
    for (const groupRows of groups.values()) {
      const representative = groupRows[0] || new Map();
      const values = {};
      const bindingRow = new Map(representative);
      items.forEach((item, index) => {
        const value = evalExpression(store, item.expr, representative, params, groupRows);
        values[columns[index]] = value;
        bindingRow.set(columns[index], valueBinding(value));
      });
      projected.push({ values, bindingRow });
    }
  } else {
    for (const row of rows) {
      const values = {};
      const bindingRow = new Map(row);
      items.forEach((item, index) => {
        const value = evalExpression(store, item.expr, row, params);
        values[columns[index]] = value;
        bindingRow.set(columns[index], valueBinding(value));
      });
      projected.push({ values, bindingRow });
    }
  }
  if (clause.distinct) {
    const seen = new Set();
    projected = projected.filter((entry) => {
      const key = stableStringify(entry.values);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }
  if (clause.orderBy.length > 0) {
    const decorated = projected.map((entry, index) => ({
      entry,
      index,
      keys: clause.orderBy.map((order) => evalExpression(store, order.expr, entry.bindingRow, params)),
    }));
    decorated.sort((a, b) => {
      for (let i = 0; i < clause.orderBy.length; i++) {
        const compared = compareValues(a.keys[i], b.keys[i]);
        if (compared !== 0) {
          return clause.orderBy[i].descending ? -compared : compared;
        }
      }
      return a.index - b.index;
    });
    projected = decorated.map((item) => item.entry);
  }
  let skip = 0;
  let limit = null;
  if (clause.skip) {
    skip = Math.max(0, Math.trunc(evalExpression(store, clause.skip, new Map(), params)));
  }
  if (clause.limit) {
    limit = Math.max(0, Math.trunc(evalExpression(store, clause.limit, new Map(), params)));
  }
  if (skip > 0) {
    projected = projected.slice(skip);
  }
  if (limit !== null) {
    projected = projected.slice(0, limit);
  }
  return { columns, projected };
}
export function explainQuery(store, source, params = {}) {
  const ast = typeof source === "string" ? parseQuery(source) : source;
  const steps = [];
  for (const clause of ast.clauses) {
    if (clause.kind === "match") {
      for (const pattern of clause.patterns) {
        const first = pattern.elements[0];
        let estimate = store.nodeCount;
        let access = "AllNodesScan";
        if (first.labels.length > 0) {
          estimate = Math.min(...first.labels.map((label) => store.indexes.labelCardinality(label)));
          access = `NodeByLabelScan(${first.labels.join(":")})`;
          if (first.props) {
            try {
              const expected = evalExpression(store, first.props, new Map(), params);
              for (const [key, value] of Object.entries(expected)) {
                const found = store.indexes.propCardinality(first.labels[0], key, value);
                if (found !== null) {
                  estimate = found;
                  access = `NodeIndexSeek(${first.labels[0]}.${key})`;
                  break;
                }
              }
            } catch {
              access = access;
            }
          }
        }
        const relCount = pattern.elements.filter((element) => element.kind === "rel").length;
        steps.push({
          operator: clause.optional ? "OptionalMatch" : "Match",
          access,
          estimatedRows: estimate,
          expansions: relCount,
          variableLength: pattern.elements.some((element) => element.kind === "rel" && element.variableLength),
        });
      }
      if (clause.where) {
        steps.push({ operator: "Filter", predicate: expressionToString(clause.where) });
      }
    } else if (clause.kind === "return" || clause.kind === "with") {
      const aggregates = clause.items.filter((item) => containsAggregate(item.expr)).length;
      steps.push({
        operator: aggregates > 0 ? "Aggregation" : "Projection",
        columns: clause.items.map((item) => item.alias || expressionToString(item.expr)),
        distinct: clause.distinct,
        orderBy: clause.orderBy.map((order) => expressionToString(order.expr)),
        limit: clause.limit ? expressionToString(clause.limit) : null,
      });
    } else {
      steps.push({ operator: clause.kind[0].toUpperCase() + clause.kind.slice(1) });
    }
  }
  return { steps, ast };
}
export function executeQuery(store, source, params = {}) {
  const ast = typeof source === "string" ? parseQuery(source) : source;
  let rows = [new Map()];
  let columns = [];
  let resultRows = null;
  const stats = {
    nodesCreated: 0,
    edgesCreated: 0,
    nodesDeleted: 0,
    edgesDeleted: 0,
    propertiesSet: 0,
    propertiesRemoved: 0,
    labelsAdded: 0,
    labelsRemoved: 0,
  };
  for (const clause of ast.clauses) {
    if (clause.kind === "match") {
      const matched = matchPatterns(store, clause.patterns, rows, params);
      let filtered = matched;
      if (clause.where) {
        filtered = matched.filter((row) => truthy(evalExpression(store, clause.where, row, params)));
      }
      if (clause.optional && filtered.length === 0) {
        const variables = new Set();
        for (const pattern of clause.patterns) {
          for (const element of pattern.elements) {
            if (element.variable) {
              variables.add(element.variable);
            }
          }
          if (pattern.pathVariable) {
            variables.add(pattern.pathVariable);
          }
        }
        filtered = rows.map((row) => {
          const next = new Map(row);
          for (const variable of variables) {
            if (!next.has(variable)) {
              next.set(variable, valueBinding(null));
            }
          }
          return next;
        });
      }
      rows = filtered;
    } else if (clause.kind === "create") {
      const next = [];
      for (const row of rows) {
        let current = row;
        for (const pattern of clause.patterns) {
          current = createPattern(store, pattern, current, params, stats);
        }
        next.push(current);
      }
      rows = next;
    } else if (clause.kind === "merge") {
      const next = [];
      for (const row of rows) {
        const matched = matchPatterns(store, clause.patterns, [row], params);
        if (matched.length > 0) {
          for (const matchedRow of matched) {
            applySetItems(store, clause.onMatch, matchedRow, params, stats);
            next.push(matchedRow);
          }
        } else {
          let current = row;
          for (const pattern of clause.patterns) {
            current = createPattern(store, pattern, current, params, stats);
          }
          applySetItems(store, clause.onCreate, current, params, stats);
          next.push(current);
        }
      }
      rows = next;
    } else if (clause.kind === "set") {
      for (const row of rows) {
        applySetItems(store, clause.items, row, params, stats);
      }
    } else if (clause.kind === "remove") {
      for (const row of rows) {
        applyRemoveItems(store, clause.items, row, stats);
      }
    } else if (clause.kind === "delete") {
      const nodeIds = new Set();
      const edgeIds = new Set();
      for (const row of rows) {
        for (const variable of clause.variables) {
          const binding = row.get(variable);
          if (!binding) {
            continue;
          }
          if (isNodeBinding(binding)) {
            nodeIds.add(binding.id);
          } else if (isEdgeBinding(binding)) {
            edgeIds.add(binding.id);
          }
        }
      }
      for (const edgeId of edgeIds) {
        if (store.hasEdge(edgeId)) {
          store.deleteEdge(edgeId);
          stats.edgesDeleted++;
        }
      }
      for (const nodeId of nodeIds) {
        if (store.hasNode(nodeId)) {
          const incident = store.incidentEdges(nodeId).length;
          store.deleteNode(nodeId, { detach: clause.detach });
          stats.nodesDeleted++;
          if (clause.detach) {
            stats.edgesDeleted += incident;
          }
        }
      }
    } else if (clause.kind === "unwind") {
      const next = [];
      for (const row of rows) {
        const list = evalExpression(store, clause.expr, row, params);
        if (list === null || list === undefined) {
          continue;
        }
        if (!Array.isArray(list)) {
          throw new QueryExecutionError("UNWIND expects a list");
        }
        for (const item of list) {
          const nextRow = new Map(row);
          if (item && item._kind === "node") {
            nextRow.set(clause.variable, nodeBinding(item.id));
          } else if (item && item._kind === "edge") {
            nextRow.set(clause.variable, edgeBinding(item.id));
          } else {
            nextRow.set(clause.variable, valueBinding(item));
          }
          next.push(nextRow);
        }
      }
      rows = next;
    } else if (clause.kind === "with") {
      const { projected } = projectRows(store, clause, rows, params);
      rows = projected.map((entry) => {
        const next = new Map();
        for (const [key, value] of Object.entries(entry.values)) {
          if (value && value._kind === "node") {
            next.set(key, nodeBinding(value.id));
          } else if (value && value._kind === "edge") {
            next.set(key, edgeBinding(value.id));
          } else {
            next.set(key, valueBinding(value));
          }
        }
        return next;
      });
      if (clause.where) {
        rows = rows.filter((row) => truthy(evalExpression(store, clause.where, row, params)));
      }
    } else if (clause.kind === "return") {
      const projection = projectRows(store, clause, rows, params);
      columns = projection.columns;
      resultRows = projection.projected.map((entry) => entry.values);
      rows = projection.projected.map((entry) => entry.bindingRow);
    } else {
      throw new QueryExecutionError(`unsupported clause: ${clause.kind}`);
    }
  }
  if (resultRows === null) {
    resultRows = [];
    columns = [];
  }
  return { columns, rows: resultRows, stats };
}
