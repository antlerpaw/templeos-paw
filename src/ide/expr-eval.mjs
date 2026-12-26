import { Parser } from "../pawlang/parser.mjs";
import { tokenize } from "../pawlang/lexer.mjs";
import { formatValue, truthy, deepEqual, typeName } from "../pawlang/stdlib.mjs";
export function parseExpression(source) {
  const parser = new Parser(tokenize(String(source ?? "")));
  const expr = parser.parseExpression();
  if (parser.peek().type !== "eof") throw new Error(`unexpected token '${parser.peek().value}' in expression`);
  return expr;
}
const WATCH_BUILTINS = {
  len: (x) => (typeof x === "string" || Array.isArray(x) ? x.length : Object.keys(x ?? {}).length),
  abs: (x) => Math.abs(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  sqrt: (x) => Math.sqrt(x),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  str: (x) => formatValue(x),
  type: (x) => typeName(x),
  upper: (x) => String(x ?? "").toUpperCase(),
  lower: (x) => String(x ?? "").toLowerCase(),
  keys: (x) => Object.keys(x ?? {}),
};
export function evaluateExpression(source, scope = {}) {
  const ast = typeof source === "string" ? parseExpression(source) : source;
  return evalNode(ast, scope);
}
function lookup(name, scope) {
  if (Object.prototype.hasOwnProperty.call(scope, name)) return scope[name];
  if (Object.prototype.hasOwnProperty.call(WATCH_BUILTINS, name)) return WATCH_BUILTINS[name];
  throw new Error(`undefined variable '${name}'`);
}
function evalNode(node, scope) {
  switch (node.kind) {
    case "literal":
      return node.value;
    case "ident":
      return lookup(node.name, scope);
    case "interp":
      return node.parts.map((part) => (part.text !== undefined ? part.text : formatValue(evalNode(part.expr, scope)))).join("");
    case "array":
      return node.elements.flatMap((el) => {
        const value = evalNode(el.value, scope);
        return el.spread && Array.isArray(value) ? value : [value];
      });
    case "object": {
      const out = {};
      for (const prop of node.props) out[prop.key] = evalNode(prop.value, scope);
      return out;
    }
    case "member": {
      const object = evalNode(node.object, scope);
      if (object === null || object === undefined) throw new Error(`cannot read '${node.name}' of ${object}`);
      if (node.name === "length" && (Array.isArray(object) || typeof object === "string")) return object.length;
      return object[node.name] ?? null;
    }
    case "index": {
      const object = evalNode(node.object, scope);
      const index = evalNode(node.index, scope);
      if (object === null || object === undefined) throw new Error("cannot index null");
      return object[index] ?? null;
    }
    case "call": {
      const callee = evalNode(node.callee, scope);
      if (typeof callee !== "function") throw new Error("watch expression tried to call a non-function");
      const args = node.args.map((arg) => evalNode(arg.value, scope));
      return callee(...args);
    }
    case "unary": {
      const value = evalNode(node.operand, scope);
      if (node.op === "-") return -value;
      if (node.op === "+") return +value;
      if (node.op === "!" || node.op === "not") return !truthy(value);
      throw new Error(`watch expressions do not support '${node.op}'`);
    }
    case "ternary":
      return truthy(evalNode(node.cond, scope)) ? evalNode(node.then, scope) : evalNode(node.els, scope);
    case "range": {
      const lo = evalNode(node.left, scope);
      const hi = evalNode(node.right, scope);
      const out = [];
      const end = node.inclusive ? hi : hi - 1;
      for (let i = lo; i <= end && out.length < 10000; i++) out.push(i);
      return out;
    }
    case "binary":
      return evalBinary(node, scope);
    default:
      throw new Error(`watch expressions do not support '${node.kind}'`);
  }
}
function evalBinary(node, scope) {
  if (node.op === "and" || node.op === "&&") {
    const left = evalNode(node.left, scope);
    return truthy(left) ? evalNode(node.right, scope) : left;
  }
  if (node.op === "or" || node.op === "||") {
    const left = evalNode(node.left, scope);
    return truthy(left) ? left : evalNode(node.right, scope);
  }
  const left = evalNode(node.left, scope);
  const right = evalNode(node.right, scope);
  switch (node.op) {
    case "+":
      if (typeof left === "string" || typeof right === "string") return formatValue(left) + formatValue(right);
      if (Array.isArray(left) && Array.isArray(right)) return [...left, ...right];
      return left + right;
    case "-": return left - right;
    case "*":
      if (typeof left === "string" && typeof right === "number") return left.repeat(Math.max(0, right));
      return left * right;
    case "/": return left / right;
    case "%": return left % right;
    case "==": return deepEqual(left, right);
    case "!=": return !deepEqual(left, right);
    case "<": return left < right;
    case ">": return left > right;
    case "<=": return left <= right;
    case ">=": return left >= right;
    case "&": return left & right;
    case "|": return left | right;
    case "^": return left ^ right;
    case "<<": return left << right;
    case ">>": return left >> right;
    case "in":
      if (Array.isArray(right) || typeof right === "string") return right.includes(left);
      if (right && typeof right === "object") return left in right;
      return false;
    case "not in":
      return !evalBinary({ ...node, op: "in" }, scope);
    default:
      throw new Error(`watch expressions do not support operator '${node.op}'`);
  }
}
export function tryEvaluate(source, scope = {}) {
  try {
    const value = evaluateExpression(source, scope);
    return { ok: true, value, text: formatValue(value), type: typeName(value), error: null };
  } catch (error) {
    return { ok: false, value: null, text: "", type: "error", error: error.message };
  }
}
export function describeValue(value, depth = 0, seen = new Set()) {
  const type = typeName(value);
  if (value === null || value === undefined) return { type: "null", text: "null", children: [] };
  if (typeof value !== "object") return { type, text: formatValue(value), children: [] };
  if (seen.has(value)) return { type, text: "<cycle>", children: [] };
  if (value.__pawFn || value.__pawNative || value.__closure) {
    return { type: "function", text: formatValue(value), children: [] };
  }
  if (depth >= 3) return { type, text: formatValue(value), children: [], truncated: true };
  seen.add(value);
  const entries = Array.isArray(value)
    ? value.slice(0, 50).map((item, index) => [String(index), item])
    : Object.entries(value).slice(0, 50);
  const children = entries.map(([key, item]) => ({ key, ...describeValue(item, depth + 1, seen) }));
  seen.delete(value);
  return {
    type,
    text: Array.isArray(value) ? `array(${value.length})` : `object(${Object.keys(value).length})`,
    children,
  };
}
export function inspectScope(scope = {}) {
  return Object.entries(scope)
    .filter(([name]) => !name.startsWith("__"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => ({ name, ...describeValue(value) }));
}
