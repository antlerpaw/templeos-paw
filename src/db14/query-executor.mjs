import { QueryExecutionError, ValidationError } from "./errors.mjs";
import { parseQuery, expressionToString } from "./query-parser.mjs";
import {
  addValues,
  cloneValue,
  compareValues,
  containsValue,
  deepEqual,
  divideValues,
  endsWithValue,
  hashValue,
  matchesRegex,
  moduloValues,
  multiplyValues,
  negateValue,
  sizeOf,
  startsWithValue,
  subtractValues,
  toBoolean,
  toInteger,
  toNumber,
  truthy,
  valueToString,
} from "./values.mjs";
export const AGGREGATES = new Set(["count", "sum", "avg", "min", "max", "collect"]);
export function isNodeValue(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    Array.isArray(value.labels) &&
    typeof value.id === "string" &&
    value.props !== undefined &&
    value.type === undefined
  );
}
export function isEdgeValue(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.type === "string" &&
    typeof value.from === "string" &&
    typeof value.to === "string"
  );
}
export function evaluateExpression(expr, row, params = {}, graph = null) {
  if (!expr) {
    return null;
  }
  switch (expr.kind) {
    case "literal":
      return cloneValue(expr.value);
    case "variable":
      return Object.hasOwn(row, expr.name) ? row[expr.name] : null;
    case "param": {
      if (!Object.hasOwn(params, expr.name)) {
        throw new QueryExecutionError(`missing parameter $${expr.name}`, {
          param: expr.name,
        });
      }
      return cloneValue(params[expr.name]);
    }
    case "property": {
      const object = evaluateExpression(expr.object, row, params, graph);
      return readProperty(object, expr.key);
    }
    case "index": {
      const object = evaluateExpression(expr.object, row, params, graph);
      const index = evaluateExpression(expr.index, row, params, graph);
      return readIndex(object, index);
    }
    case "list":
      return expr.items.map((item) => evaluateExpression(item, row, params, graph));
    case "map": {
      const out = {};
      for (const [key, valueExpr] of Object.entries(expr.entries)) {
        out[key] = evaluateExpression(valueExpr, row, params, graph);
      }
      return out;
    }
    case "unary": {
      const operand = evaluateExpression(expr.operand, row, params, graph);
      if (expr.op === "NOT") {
        if (operand === null) {
          return null;
        }
        return !truthy(operand);
      }
      return negateValue(operand);
    }
    case "isNull": {
      const operand = evaluateExpression(expr.operand, row, params, graph);
      const isNull = operand === null || operand === undefined;
      return expr.negated ? !isNull : isNull;
    }
    case "binary":
      return evaluateBinary(expr, row, params, graph);
    case "call":
      return evaluateScalarCall(expr, row, params, graph);
    case "case": {
      const subject = expr.subject
        ? evaluateExpression(expr.subject, row, params, graph)
        : null;
      for (const branch of expr.branches) {
        const condition = evaluateExpression(branch.condition, row, params, graph);
        const matched = expr.subject
          ? deepEqual(subject, condition)
          : truthy(condition);
        if (matched) {
          return evaluateExpression(branch.value, row, params, graph);
        }
      }
      return evaluateExpression(expr.elseValue, row, params, graph);
    }
    case "star":
      return row;
    default:
      throw new QueryExecutionError(`unknown expression kind: ${expr.kind}`);
  }
}
export function readProperty(object, key) {
  if (object === null || object === undefined) {
    return null;
  }
  if (isNodeValue(object) || isEdgeValue(object)) {
    if (key === "id") {
      return object.id;
    }
    if (isNodeValue(object) && key === "labels") {
      return [...object.labels];
    }
    if (isEdgeValue(object) && key === "type") {
      return object.type;
    }
    if (isEdgeValue(object) && key === "from") {
      return object.from;
    }
    if (isEdgeValue(object) && key === "to") {
      return object.to;
    }
    return Object.hasOwn(object.props, key) ? cloneValue(object.props[key]) : null;
  }
  if (typeof object === "object") {
    return Object.hasOwn(object, key) ? cloneValue(object[key]) : null;
  }
  return null;
}
export function readIndex(object, index) {
  if (object === null || object === undefined) {
    return null;
  }
  if (Array.isArray(object)) {
    const at = index < 0 ? object.length + index : index;
    return at >= 0 && at < object.length ? cloneValue(object[at]) : null;
  }
  if (typeof object === "string" && Number.isInteger(index)) {
    const at = index < 0 ? object.length + index : index;
    return at >= 0 && at < object.length ? object[at] : null;
  }
  if (typeof object === "object") {
    return Object.hasOwn(object, index) ? cloneValue(object[index]) : null;
  }
  return null;
}
function evaluateBinary(expr, row, params, graph) {
  const op = expr.op;
  if (op === "AND") {
    const left = evaluateExpression(expr.left, row, params, graph);
    if (left !== null && !truthy(left)) {
      return false;
    }
    const right = evaluateExpression(expr.right, row, params, graph);
    if (right !== null && !truthy(right)) {
      return false;
    }
    if (left === null || right === null) {
      return null;
    }
    return true;
  }
  if (op === "OR") {
    const left = evaluateExpression(expr.left, row, params, graph);
    if (truthy(left)) {
      return true;
    }
    const right = evaluateExpression(expr.right, row, params, graph);
    if (truthy(right)) {
      return true;
    }
    if (left === null || right === null) {
      return null;
    }
    return false;
  }
  if (op === "XOR") {
    const left = evaluateExpression(expr.left, row, params, graph);
    const right = evaluateExpression(expr.right, row, params, graph);
    if (left === null || right === null) {
      return null;
    }
    return truthy(left) !== truthy(right);
  }
  const left = evaluateExpression(expr.left, row, params, graph);
  const right = evaluateExpression(expr.right, row, params, graph);
  switch (op) {
    case "=":
      if (left === null || right === null) {
        return null;
      }
      return deepEqual(left, right);
    case "<>":
    case "!=":
      if (left === null || right === null) {
        return null;
      }
      return !deepEqual(left, right);
    case "<":
      return left === null || right === null ? null : compareValues(left, right) < 0;
    case "<=":
      return left === null || right === null ? null : compareValues(left, right) <= 0;
    case ">":
      return left === null || right === null ? null : compareValues(left, right) > 0;
    case ">=":
      return left === null || right === null ? null : compareValues(left, right) >= 0;
    case "+":
      return addValues(left, right);
    case "-":
      return subtractValues(left, right);
    case "*":
      return multiplyValues(left, right);
    case "/":
      return divideValues(left, right);
    case "%":
      return moduloValues(left, right);
    case "IN":
      if (!Array.isArray(right)) {
        throw new QueryExecutionError("IN requires a list on the right side");
      }
      return right.some((item) => deepEqual(item, left));
    case "CONTAINS":
      return containsValue(left, right);
    case "STARTS WITH":
      return startsWithValue(left, right);
    case "ENDS WITH":
      return endsWithValue(left, right);
    case "=~":
      return matchesRegex(left, right);
    default:
      throw new QueryExecutionError(`unknown operator: ${op}`);
  }
}
export function evaluateScalarCall(expr, row, params, graph) {
  const name = expr.name;
  if (AGGREGATES.has(name)) {
    throw new QueryExecutionError(`aggregate ${name} used outside projection`);
  }
  const args = expr.args.map((arg) => evaluateExpression(arg, row, params, graph));
  const first = args[0] ?? null;
  switch (name) {
    case "id":
      return first && typeof first === "object" ? first.id ?? null : null;
    case "labels":
      return isNodeValue(first) ? [...first.labels] : null;
    case "type":
      return isEdgeValue(first) ? first.type : null;
    case "properties":
      return first && first.props ? cloneValue(first.props) : null;
    case "keys":
      if (first && first.props) {
        return Object.keys(first.props);
      }
      return first && typeof first === "object" ? Object.keys(first) : [];
    case "size":
    case "length":
      return sizeOf(first);
    case "coalesce": {
      for (const arg of args) {
        if (arg !== null && arg !== undefined) {
          return arg;
        }
      }
      return null;
    }
    case "abs":
      return typeof first === "number" ? Math.abs(first) : null;
    case "ceil":
      return typeof first === "number" ? Math.ceil(first) : null;
    case "floor":
      return typeof first === "number" ? Math.floor(first) : null;
    case "round": {
      if (typeof first !== "number") {
        return null;
      }
      const digits = args[1] ?? 0;
      const factor = 10 ** digits;
      return Math.round(first * factor) / factor;
    }
    case "sqrt":
      return typeof first === "number" && first >= 0 ? Math.sqrt(first) : null;
    case "pow":
      return typeof first === "number" && typeof args[1] === "number"
        ? first ** args[1]
        : null;
    case "sign":
      return typeof first === "number" ? Math.sign(first) : null;
    case "tolower":
    case "lower":
      return typeof first === "string" ? first.toLowerCase() : null;
    case "toupper":
    case "upper":
      return typeof first === "string" ? first.toUpperCase() : null;
    case "trim":
      return typeof first === "string" ? first.trim() : null;
    case "ltrim":
      return typeof first === "string" ? first.trimStart() : null;
    case "rtrim":
      return typeof first === "string" ? first.trimEnd() : null;
    case "substring": {
      if (typeof first !== "string") {
        return null;
      }
      const start = args[1] ?? 0;
      const length = args[2];
      return length === undefined
        ? first.slice(start)
        : first.slice(start, start + length);
    }
    case "replace":
      return typeof first === "string"
        ? first.split(String(args[1])).join(String(args[2] ?? ""))
        : null;
    case "split":
      return typeof first === "string" ? first.split(String(args[1] ?? ",")) : null;
    case "tostring":
      return first === null ? null : valueToString(first);
    case "tointeger":
      return toInteger(first);
    case "tofloat":
      return toNumber(first);
    case "toboolean":
      return toBoolean(first);
    case "head":
      return Array.isArray(first) && first.length > 0 ? first[0] : null;
    case "last":
      return Array.isArray(first) && first.length > 0 ? first[first.length - 1] : null;
    case "tail":
      return Array.isArray(first) ? first.slice(1) : null;
    case "reverse":
      if (Array.isArray(first)) {
        return [...first].reverse();
      }
      if (typeof first === "string") {
        return [...first].reverse().join("");
      }
      return null;
    case "range": {
      const start = args[0] ?? 0;
      const end = args[1] ?? start;
      const step = args[2] ?? 1;
      if (step === 0) {
        throw new QueryExecutionError("range step cannot be zero");
      }
      const out = [];
      if (step > 0) {
        for (let value = start; value <= end; value += step) {
          out.push(value);
        }
      } else {
        for (let value = start; value >= end; value += step) {
          out.push(value);
        }
      }
      return out;
    }
    case "exists":
      return first !== null && first !== undefined;
    case "degree": {
      if (!graph || !isNodeValue(first)) {
        return null;
      }
      return graph.degree(first.id);
    }
    case "startnode": {
      if (!graph || !isEdgeValue(first)) {
        return null;
      }
      return graph.findNode(first.from);
    }
    case "endnode": {
      if (!graph || !isEdgeValue(first)) {
        return null;
      }
      return graph.findNode(first.to);
    }
    default:
      throw new QueryExecutionError(`unknown function: ${name}`);
  }
}
export function containsAggregate(expr) {
  if (!expr || typeof expr !== "object") {
    return false;
  }
  if (expr.kind === "call" && AGGREGATES.has(expr.name)) {
    return true;
  }
  for (const value of Object.values(expr)) {
    if (Array.isArray(value)) {
      if (value.some((item) => containsAggregate(item))) {
        return true;
      }
    } else if (value && typeof value === "object") {
      if (containsAggregate(value)) {
        return true;
      }
    }
  }
  return false;
}
function aggregateValue(name, values, distinct) {
  let pool = values;
  if (distinct) {
    const seen = new Map();
    for (const value of pool) {
      seen.set(hashValue(value), value);
    }
    pool = [...seen.values()];
  }
  const nonNull = pool.filter((value) => value !== null && value !== undefined);
  switch (name) {
    case "count":
      return pool.length === 0 ? 0 : nonNull.length === 0 && pool[0] === null ? 0 : pool.length;
    case "sum":
      return nonNull.reduce((total, value) => total + (toNumber(value) ?? 0), 0);
    case "avg":
      return nonNull.length === 0
        ? null
        : nonNull.reduce((total, value) => total + (toNumber(value) ?? 0), 0) / nonNull.length;
    case "min":
      return nonNull.length === 0
        ? null
        : nonNull.reduce((best, value) => (compareValues(value, best) < 0 ? value : best));
    case "max":
      return nonNull.length === 0
        ? null
        : nonNull.reduce((best, value) => (compareValues(value, best) > 0 ? value : best));
    case "collect":
      return nonNull;
    default:
      throw new QueryExecutionError(`unknown aggregate: ${name}`);
  }
}
function evaluateWithAggregates(expr, groupRows, params, graph) {
  if (expr.kind === "call" && AGGREGATES.has(expr.name)) {
    if (expr.args.length === 1 && expr.args[0].kind === "star") {
      return groupRows.length;
    }
    const argExpr = expr.args[0];
    const values = groupRows.map((row) =>
      argExpr ? evaluateExpression(argExpr, row, params, graph) : null,
    );
    if (expr.name === "count" && !expr.distinct) {
      return values.filter((value) => value !== null && value !== undefined).length;
    }
    return aggregateValue(expr.name, values, expr.distinct);
  }
  if (!containsAggregate(expr)) {
    const row = groupRows[0] ?? {};
    return evaluateExpression(expr, row, params, graph);
  }
  if (expr.kind === "binary") {
    const left = evaluateWithAggregates(expr.left, groupRows, params, graph);
    const right = evaluateWithAggregates(expr.right, groupRows, params, graph);
    const synthetic = {
      kind: "binary",
      op: expr.op,
      left: { kind: "literal", value: left },
      right: { kind: "literal", value: right },
    };
    return evaluateExpression(synthetic, {}, params, graph);
  }
  if (expr.kind === "unary") {
    const operand = evaluateWithAggregates(expr.operand, groupRows, params, graph);
    return evaluateExpression(
      { kind: "unary", op: expr.op, operand: { kind: "literal", value: operand } },
      {},
      params,
      graph,
    );
  }
  if (expr.kind === "call") {
    const args = expr.args.map((arg) => ({
      kind: "literal",
      value: evaluateWithAggregates(arg, groupRows, params, graph),
    }));
    return evaluateExpression({ ...expr, args }, {}, params, graph);
  }
  return evaluateExpression(expr, groupRows[0] ?? {}, params, graph);
}
export class QueryExecutor {
  constructor(graph, options = {}) {
    this.graph = graph;
    this.indexes = options.indexes ?? null;
    this.onMutation = options.onMutation ?? null;
    this.maxRows = options.maxRows ?? 100000;
  }
  execute(source, params = {}) {
    const ast = typeof source === "string" ? parseQuery(source) : source;
    let rows = [{}];
    const stats = {
      nodesCreated: 0,
      nodesDeleted: 0,
      edgesCreated: 0,
      edgesDeleted: 0,
      propertiesSet: 0,
      labelsAdded: 0,
      labelsRemoved: 0,
    };
    this.currentStats = stats;
    for (const clause of ast.clauses) {
      rows = this.executeClause(clause, rows, params);
      if (rows.length > this.maxRows) {
        throw new QueryExecutionError(`result exceeds maxRows ${this.maxRows}`);
      }
    }
    return { rows, stats, ast };
  }
  executeClause(clause, rows, params) {
    switch (clause.kind) {
      case "match":
        return this.executeMatch(clause, rows, params);
      case "create":
        return this.executeCreate(clause, rows, params, false);
      case "merge":
        return this.executeCreate(clause, rows, params, true);
      case "delete":
        return this.executeDelete(clause, rows, params);
      case "set":
        return this.executeSet(clause, rows, params);
      case "remove":
        return this.executeRemove(clause, rows, params);
      case "return":
      case "with":
        return this.executeProjection(clause, rows, params);
      case "unwind":
        return this.executeUnwind(clause, rows, params);
      default:
        throw new QueryExecutionError(`unknown clause: ${clause.kind}`);
    }
  }
  executeMatch(clause, rows, params) {
    const out = [];
    for (const row of rows) {
      let matched = [row];
      for (const pattern of clause.patterns) {
        const next = [];
        for (const candidate of matched) {
          next.push(...this.matchPattern(pattern, candidate, params));
        }
        matched = next;
        if (matched.length === 0) {
          break;
        }
      }
      if (clause.where) {
        matched = matched.filter((candidate) =>
          truthy(evaluateExpression(clause.where, candidate, params, this.graph)),
        );
      }
      if (matched.length === 0 && clause.optional) {
        const nulled = { ...row };
        for (const pattern of clause.patterns) {
          for (const part of pattern.parts) {
            if (part.variable && !Object.hasOwn(nulled, part.variable)) {
              nulled[part.variable] = null;
            }
          }
        }
        out.push(nulled);
      } else {
        out.push(...matched);
      }
    }
    return out;
  }
  nodeCandidates(pattern, row, params) {
    if (pattern.variable && Object.hasOwn(row, pattern.variable)) {
      const bound = row[pattern.variable];
      if (bound === null) {
        return [];
      }
      if (isNodeValue(bound)) {
        const fresh = this.graph.findNode(bound.id);
        return fresh ? [fresh] : [];
      }
      throw new QueryExecutionError(`variable ${pattern.variable} is not a node`);
    }
    const propEntries = Object.entries(pattern.props);
    if (this.indexes && pattern.labels.length > 0 && propEntries.length > 0) {
      const [key, expr] = propEntries[0];
      const value = evaluateExpression(expr, row, params, this.graph);
      const index = this.indexes.getPropertyIndex(pattern.labels[0], key);
      if (index) {
        return index
          .lookup(value)
          .map((id) => this.graph.findNode(id))
          .filter(Boolean);
      }
    }
    if (pattern.labels.length > 0) {
      return this.graph.nodesByLabel(pattern.labels[0]);
    }
    return this.graph.allNodes();
  }
  nodeMatchesPattern(node, pattern, row, params) {
    for (const label of pattern.labels) {
      if (!node.labels.includes(label)) {
        return false;
      }
    }
    for (const [key, expr] of Object.entries(pattern.props)) {
      const expected = evaluateExpression(expr, row, params, this.graph);
      if (!deepEqual(node.props[key] ?? null, expected)) {
        return false;
      }
    }
    return true;
  }
  edgeMatchesPattern(edge, pattern, row, params) {
    if (pattern.types.length > 0 && !pattern.types.includes(edge.type)) {
      return false;
    }
    for (const [key, expr] of Object.entries(pattern.props)) {
      const expected = evaluateExpression(expr, row, params, this.graph);
      if (!deepEqual(edge.props[key] ?? null, expected)) {
        return false;
      }
    }
    return true;
  }
  matchPattern(pattern, row, params) {
    const results = [];
    const parts = pattern.parts;
    const walk = (partIndex, currentRow, previousNodeId) => {
      if (partIndex >= parts.length) {
        results.push(currentRow);
        return;
      }
      const part = parts[partIndex];
      if (part.kind === "nodePattern") {
        if (previousNodeId !== null && partIndex > 0) {
          const node = this.graph.findNode(previousNodeId);
          if (!node || !this.nodeMatchesPattern(node, part, currentRow, params)) {
            return;
          }
          if (part.variable) {
            const bound = currentRow[part.variable];
            if (bound && isNodeValue(bound) && bound.id !== node.id) {
              return;
            }
          }
          const nextRow = part.variable
            ? { ...currentRow, [part.variable]: node }
            : currentRow;
          walk(partIndex + 1, nextRow, node.id);
          return;
        }
        for (const node of this.nodeCandidates(part, currentRow, params)) {
          if (!this.nodeMatchesPattern(node, part, currentRow, params)) {
            continue;
          }
          const nextRow = part.variable
            ? { ...currentRow, [part.variable]: node }
            : currentRow;
          walk(partIndex + 1, nextRow, node.id);
        }
        return;
      }
      const nextNodePart = parts[partIndex + 1];
      const expand = (fromId, hops, visitedEdges, pathEdges, lastNodeId) => {
        if (hops >= part.minHops) {
          let nextRow = currentRow;
          if (part.variable) {
            if (part.maxHops === 1 && part.minHops === 1) {
              nextRow = { ...currentRow, [part.variable]: pathEdges[0] ?? null };
            } else {
              nextRow = { ...currentRow, [part.variable]: [...pathEdges] };
            }
          }
          if (nextNodePart.variable && Object.hasOwn(currentRow, nextNodePart.variable)) {
            const bound = currentRow[nextNodePart.variable];
            if (bound && isNodeValue(bound) && bound.id !== lastNodeId) {
              if (hops < part.maxHops) {
                expandFurther(fromId, hops, visitedEdges, pathEdges, lastNodeId);
              }
              return;
            }
          }
          walk(partIndex + 1, nextRow, lastNodeId);
        }
        if (hops < part.maxHops) {
          expandFurther(fromId, hops, visitedEdges, pathEdges, lastNodeId);
        }
      };
      const expandFurther = (fromId, hops, visitedEdges, pathEdges, lastNodeId) => {
        const edgeIds = [];
        if (part.direction === "out" || part.direction === "both") {
          edgeIds.push(...this.graph.outEdgeIds(lastNodeId, part.types));
        }
        if (part.direction === "in" || part.direction === "both") {
          edgeIds.push(...this.graph.inEdgeIds(lastNodeId, part.types));
        }
        for (const edgeId of edgeIds) {
          if (visitedEdges.has(edgeId)) {
            continue;
          }
          const edge = this.graph.findEdge(edgeId);
          if (!edge || !this.edgeMatchesPattern(edge, part, currentRow, params)) {
            continue;
          }
          let targetId;
          if (part.direction === "out") {
            targetId = edge.to;
          } else if (part.direction === "in") {
            targetId = edge.from;
          } else {
            targetId = edge.from === lastNodeId ? edge.to : edge.from;
          }
          const nextVisited = new Set(visitedEdges);
          nextVisited.add(edgeId);
          expand(fromId, hops + 1, nextVisited, [...pathEdges, edge], targetId);
        }
      };
      expand(previousNodeId, 0, new Set(), [], previousNodeId);
    };
    walk(0, row, null);
    return results;
  }
  resolveProps(propExprs, row, params) {
    const props = {};
    for (const [key, expr] of Object.entries(propExprs)) {
      const value = evaluateExpression(expr, row, params, this.graph);
      if (value !== null && value !== undefined) {
        props[key] = value;
      }
    }
    return props;
  }
  executeCreate(clause, rows, params, merge) {
    const out = [];
    for (const row of rows) {
      let currentRows = [row];
      for (const pattern of clause.patterns) {
        const next = [];
        for (const candidate of currentRows) {
          next.push(...this.createPattern(pattern, candidate, params, merge));
        }
        currentRows = next;
      }
      out.push(...currentRows);
    }
    return out;
  }
  createPattern(pattern, row, params, merge) {
    let current = { ...row };
    let previousNode = null;
    const parts = pattern.parts;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (part.kind === "nodePattern") {
        let node = null;
        if (part.variable && current[part.variable] && isNodeValue(current[part.variable])) {
          node = this.graph.findNode(current[part.variable].id);
        }
        if (!node) {
          const props = this.resolveProps(part.props, current, params);
          if (merge) {
            const result = this.graph.mergeNode(part.labels, props);
            node = result.node;
            if (result.created) {
              this.currentStats.nodesCreated += 1;
              this.notifyMutation({ kind: "node-created", node });
            }
          } else {
            node = this.graph.createNode(part.labels, props);
            this.currentStats.nodesCreated += 1;
            this.notifyMutation({ kind: "node-created", node });
          }
        }
        if (part.variable) {
          current = { ...current, [part.variable]: node };
        }
        if (previousNode !== null && i > 0) {
          const relPart = parts[i - 1];
          const fromId = relPart.direction === "in" ? node.id : previousNode.id;
          const toId = relPart.direction === "in" ? previousNode.id : node.id;
          const relProps = this.resolveProps(relPart.props, current, params);
          const relType = relPart.types[0];
          if (!relType) {
            throw new QueryExecutionError("CREATE relationship needs a type");
          }
          let edge;
          if (merge) {
            const result = this.graph.mergeEdge(fromId, toId, relType, relProps);
            edge = result.edge;
            if (result.created) {
              this.currentStats.edgesCreated += 1;
              this.notifyMutation({ kind: "edge-created", edge });
            }
          } else {
            edge = this.graph.createEdge(fromId, toId, relType, relProps);
            this.currentStats.edgesCreated += 1;
            this.notifyMutation({ kind: "edge-created", edge });
          }
          if (relPart.variable) {
            current = { ...current, [relPart.variable]: edge };
          }
        }
        previousNode = node;
      }
    }
    return [current];
  }
  notifyMutation(event) {
    if (this.onMutation) {
      this.onMutation(event);
    }
  }
  executeDelete(clause, rows, params) {
    for (const row of rows) {
      for (const targetExpr of clause.targets) {
        const value = evaluateExpression(targetExpr, row, params, this.graph);
        if (value === null || value === undefined) {
          continue;
        }
        const values = Array.isArray(value) ? value : [value];
        for (const item of values) {
          if (isEdgeValue(item) && this.graph.hasEdge(item.id)) {
            this.graph.deleteEdge(item.id);
            this.currentStats.edgesDeleted += 1;
            this.notifyMutation({ kind: "edge-deleted", edge: item });
          } else if (isNodeValue(item) && this.graph.hasNode(item.id)) {
            const before = this.graph.edgeCount();
            this.graph.deleteNode(item.id, { detach: clause.detach });
            this.currentStats.edgesDeleted += before - this.graph.edgeCount();
            this.currentStats.nodesDeleted += 1;
            this.notifyMutation({ kind: "node-deleted", node: item });
          }
        }
      }
    }
    return rows;
  }
  executeSet(clause, rows, params) {
    const out = [];
    for (const row of rows) {
      let current = { ...row };
      for (const assignment of clause.assignments) {
        const bound = current[assignment.variable];
        if (!bound) {
          throw new QueryExecutionError(
            `SET target ${assignment.variable} is not bound`,
          );
        }
        if (assignment.kind === "setLabels") {
          if (!isNodeValue(bound)) {
            throw new QueryExecutionError("labels can only be set on nodes");
          }
          const updated = this.graph.addLabels(bound.id, assignment.labels);
          this.currentStats.labelsAdded += assignment.labels.length;
          current = { ...current, [assignment.variable]: updated };
          this.notifyMutation({ kind: "node-upsert", node: updated });
        } else if (assignment.kind === "setProperty") {
          const value = evaluateExpression(assignment.value, current, params, this.graph);
          let updated;
          if (isNodeValue(bound)) {
            updated = this.graph.setNodeProperty(bound.id, assignment.key, value);
            this.notifyMutation({ kind: "node-upsert", node: updated });
          } else if (isEdgeValue(bound)) {
            updated = this.graph.setEdgeProperty(bound.id, assignment.key, value);
            this.notifyMutation({ kind: "edge-upsert", edge: updated });
          } else {
            throw new QueryExecutionError("SET property target must be node or edge");
          }
          this.currentStats.propertiesSet += 1;
          current = { ...current, [assignment.variable]: updated };
        } else if (assignment.kind === "mergeProps" || assignment.kind === "replaceProps") {
          const value = evaluateExpression(assignment.value, current, params, this.graph);
          if (value === null || typeof value !== "object" || Array.isArray(value)) {
            throw new QueryExecutionError("SET properties requires a map");
          }
          const mode = assignment.kind === "mergeProps" ? "merge" : "replace";
          let updated;
          if (isNodeValue(bound)) {
            updated = this.graph.setNodeProperties(bound.id, value, mode);
            this.notifyMutation({ kind: "node-upsert", node: updated });
          } else if (isEdgeValue(bound)) {
            updated = this.graph.setEdgeProperties(bound.id, value, mode);
            this.notifyMutation({ kind: "edge-upsert", edge: updated });
          } else {
            throw new QueryExecutionError("SET properties target must be node or edge");
          }
          this.currentStats.propertiesSet += Object.keys(value).length;
          current = { ...current, [assignment.variable]: updated };
        }
      }
      out.push(current);
    }
    return out;
  }
  executeRemove(clause, rows, params) {
    const out = [];
    for (const row of rows) {
      let current = { ...row };
      for (const item of clause.items) {
        const bound = current[item.variable];
        if (!bound) {
          continue;
        }
        if (item.kind === "removeLabels") {
          const updated = this.graph.removeLabels(bound.id, item.labels);
          this.currentStats.labelsRemoved += item.labels.length;
          current = { ...current, [item.variable]: updated };
          this.notifyMutation({ kind: "node-upsert", node: updated });
        } else if (item.kind === "removeProperty") {
          let updated;
          if (isNodeValue(bound)) {
            updated = this.graph.removeNodeProperty(bound.id, item.key);
            this.notifyMutation({ kind: "node-upsert", node: updated });
          } else {
            updated = this.graph.removeEdgeProperty(bound.id, item.key);
            this.notifyMutation({ kind: "edge-upsert", edge: updated });
          }
          current = { ...current, [item.variable]: updated };
        }
      }
      out.push(current);
    }
    return out;
  }
  executeUnwind(clause, rows, params) {
    const out = [];
    for (const row of rows) {
      const value = evaluateExpression(clause.expr, row, params, this.graph);
      if (value === null || value === undefined) {
        continue;
      }
      if (!Array.isArray(value)) {
        throw new ValidationError("UNWIND requires a list");
      }
      for (const item of value) {
        out.push({ ...row, [clause.alias]: item });
      }
    }
    return out;
  }
  projectionName(item) {
    if (item.alias) {
      return item.alias;
    }
    if (item.expr.kind === "variable") {
      return item.expr.name;
    }
    return expressionToString(item.expr);
  }
  executeProjection(clause, rows, params) {
    let projected;
    const hasStar = clause.items.some((item) => item.expr.kind === "star");
    const hasAggregate = clause.items.some((item) => containsAggregate(item.expr));
    if (hasStar) {
      projected = rows.map((row) => ({ ...row }));
    } else if (hasAggregate) {
      projected = this.projectAggregated(clause, rows, params);
    } else {
      projected = rows.map((row) => {
        const out = {};
        for (const item of clause.items) {
          out[this.projectionName(item)] = evaluateExpression(
            item.expr,
            row,
            params,
            this.graph,
          );
        }
        return out;
      });
    }
    if (clause.distinct) {
      const seen = new Map();
      for (const row of projected) {
        seen.set(hashValue(row), row);
      }
      projected = [...seen.values()];
    }
    if (clause.where) {
      projected = projected.filter((row) =>
        truthy(evaluateExpression(clause.where, row, params, this.graph)),
      );
    }
    if (clause.orderBy.length > 0) {
      projected = this.sortRows(projected, clause.orderBy, params, rows);
    }
    let skip = 0;
    let limit = null;
    if (clause.skip) {
      skip = toInteger(evaluateExpression(clause.skip, {}, params, this.graph), 0);
      if (skip < 0) {
        throw new QueryExecutionError("SKIP must be >= 0");
      }
    }
    if (clause.limit) {
      limit = toInteger(evaluateExpression(clause.limit, {}, params, this.graph), null);
      if (limit === null || limit < 0) {
        throw new QueryExecutionError("LIMIT must be >= 0");
      }
    }
    if (skip > 0) {
      projected = projected.slice(skip);
    }
    if (limit !== null) {
      projected = projected.slice(0, limit);
    }
    return projected;
  }
  projectAggregated(clause, rows, params) {
    const groupItems = clause.items.filter((item) => !containsAggregate(item.expr));
    const groups = new Map();
    const order = [];
    for (const row of rows) {
      const keyValues = groupItems.map((item) =>
        evaluateExpression(item.expr, row, params, this.graph),
      );
      const key = hashValue(keyValues);
      if (!groups.has(key)) {
        groups.set(key, { keyValues, rows: [] });
        order.push(key);
      }
      groups.get(key).rows.push(row);
    }
    if (rows.length === 0 && groupItems.length === 0) {
      groups.set("empty", { keyValues: [], rows: [] });
      order.push("empty");
    }
    const out = [];
    for (const key of order) {
      const group = groups.get(key);
      const projected = {};
      for (const item of clause.items) {
        projected[this.projectionName(item)] = evaluateWithAggregates(
          item.expr,
          group.rows,
          params,
          this.graph,
        );
      }
      out.push(projected);
    }
    return out;
  }
  sortRows(projected, orderBy, params, sourceRows) {
    const decorated = projected.map((row, index) => ({ row, index }));
    decorated.sort((a, b) => {
      for (const orderItem of orderBy) {
        const leftRow = { ...(sourceRows[a.index] ?? {}), ...a.row };
        const rightRow = { ...(sourceRows[b.index] ?? {}), ...b.row };
        const left = evaluateExpression(orderItem.expr, leftRow, params, this.graph);
        const right = evaluateExpression(orderItem.expr, rightRow, params, this.graph);
        const cmp = compareValues(left, right);
        if (cmp !== 0) {
          return orderItem.direction === "desc" ? -cmp : cmp;
        }
      }
      return a.index - b.index;
    });
    return decorated.map((entry) => entry.row);
  }
}
export function executeQuery(graph, source, params = {}, options = {}) {
  return new QueryExecutor(graph, options).execute(source, params);
}
export function explainQuery(source) {
  const ast = parseQuery(source);
  return ast.clauses.map((clause, index) => ({
    index,
    kind: clause.kind,
    detail: describeClause(clause),
  }));
}
export function describeClause(clause) {
  switch (clause.kind) {
    case "match":
      return `${clause.optional ? "OPTIONAL " : ""}MATCH ${clause.patterns.length} pattern(s)`;
    case "create":
      return `CREATE ${clause.patterns.length} pattern(s)`;
    case "merge":
      return `MERGE ${clause.patterns.length} pattern(s)`;
    case "return":
      return `RETURN ${clause.items.length} item(s)`;
    case "with":
      return `WITH ${clause.items.length} item(s)`;
    case "delete":
      return `${clause.detach ? "DETACH " : ""}DELETE ${clause.targets.length} target(s)`;
    case "set":
      return `SET ${clause.assignments.length} assignment(s)`;
    case "remove":
      return `REMOVE ${clause.items.length} item(s)`;
    case "unwind":
      return `UNWIND AS ${clause.alias}`;
    default:
      return clause.kind;
  }
}
