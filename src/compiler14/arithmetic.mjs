import { evaluationError, instantiationError, typeError } from "./errors.mjs";
import { isAtom, isCompound, isNumber, isVar } from "./terms.mjs";
const CONSTANTS = new Map([
  ["pi", Math.PI],
  ["e", Math.E],
  ["tau", Math.PI * 2],
  ["epsilon", Number.EPSILON],
  ["inf", Infinity],
  ["nan", NaN],
]);
const UNARY = new Map([
  ["-", (x) => -x],
  ["+", (x) => +x],
  ["abs", (x) => Math.abs(x)],
  ["sign", (x) => Math.sign(x)],
  ["sqrt", (x) => Math.sqrt(x)],
  ["sin", (x) => Math.sin(x)],
  ["cos", (x) => Math.cos(x)],
  ["tan", (x) => Math.tan(x)],
  ["asin", (x) => Math.asin(x)],
  ["acos", (x) => Math.acos(x)],
  ["atan", (x) => Math.atan(x)],
  ["sinh", (x) => Math.sinh(x)],
  ["cosh", (x) => Math.cosh(x)],
  ["tanh", (x) => Math.tanh(x)],
  ["exp", (x) => Math.exp(x)],
  ["log", (x) => Math.log(x)],
  ["log10", (x) => Math.log10(x)],
  ["log2", (x) => Math.log2(x)],
  ["floor", (x) => Math.floor(x)],
  ["ceiling", (x) => Math.ceil(x)],
  ["ceil", (x) => Math.ceil(x)],
  ["round", (x) => Math.round(x)],
  ["truncate", (x) => Math.trunc(x)],
  ["float", (x) => x + 0.0],
  ["integer", (x) => Math.trunc(x)],
  ["float_integer_part", (x) => Math.trunc(x)],
  ["float_fractional_part", (x) => x - Math.trunc(x)],
  ["msb", (x) => Math.floor(Math.log2(Math.abs(Math.trunc(x))))],
  ["lsb", (x) => lsbOf(Math.trunc(x))],
  ["popcount", (x) => popcountOf(Math.trunc(x))],
  ["\\", (x) => ~Math.trunc(x)],
  ["random", (x) => Math.floor(Math.random() * x)],
  ["radians", (x) => (x * Math.PI) / 180],
  ["degrees", (x) => (x * 180) / Math.PI],
]);
function lsbOf(value) {
  if (value === 0) return -1;
  let n = Math.abs(value);
  let index = 0;
  while ((n & 1) === 0) {
    n >>= 1;
    index++;
  }
  return index;
}
function popcountOf(value) {
  let n = Math.abs(value);
  let count = 0;
  while (n > 0) {
    count += n & 1;
    n >>= 1;
  }
  return count;
}
function gcdOf(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  return x;
}
function lcmOf(a, b) {
  if (a === 0 || b === 0) return 0;
  return Math.abs((Math.trunc(a) / gcdOf(a, b)) * Math.trunc(b));
}
function intDiv(a, b) {
  if (b === 0) evaluationError("zero_divisor");
  return Math.trunc(a / b);
}
function flooredDiv(a, b) {
  if (b === 0) evaluationError("zero_divisor");
  return Math.floor(a / b);
}
function modOf(a, b) {
  if (b === 0) evaluationError("zero_divisor");
  return a - flooredDiv(a, b) * b;
}
function remOf(a, b) {
  if (b === 0) evaluationError("zero_divisor");
  return a - intDiv(a, b) * b;
}
const BINARY = new Map([
  ["+", (a, b) => a + b],
  ["-", (a, b) => a - b],
  ["*", (a, b) => a * b],
  ["/", (a, b) => (b === 0 ? evaluationError("zero_divisor") : a / b)],
  ["//", (a, b) => intDiv(a, b)],
  ["div", (a, b) => flooredDiv(a, b)],
  ["mod", (a, b) => modOf(a, b)],
  ["rem", (a, b) => remOf(a, b)],
  ["**", (a, b) => Math.pow(a, b)],
  ["^", (a, b) => Math.pow(a, b)],
  ["pow", (a, b) => Math.pow(a, b)],
  ["min", (a, b) => Math.min(a, b)],
  ["max", (a, b) => Math.max(a, b)],
  ["atan2", (a, b) => Math.atan2(a, b)],
  ["hypot", (a, b) => Math.hypot(a, b)],
  ["gcd", (a, b) => gcdOf(a, b)],
  ["lcm", (a, b) => lcmOf(a, b)],
  ["/\\", (a, b) => Math.trunc(a) & Math.trunc(b)],
  ["\\/", (a, b) => Math.trunc(a) | Math.trunc(b)],
  ["xor", (a, b) => Math.trunc(a) ^ Math.trunc(b)],
  ["<<", (a, b) => Math.trunc(a) << Math.trunc(b)],
  [">>", (a, b) => Math.trunc(a) >> Math.trunc(b)],
  ["log", (a, b) => Math.log(b) / Math.log(a)],
  ["copysign", (a, b) => Math.abs(a) * Math.sign(b)],
  ["round", (a, b) => Math.round(a * 10 ** b) / 10 ** b],
]);
export function isArithmeticConstant(name) {
  return CONSTANTS.has(name);
}
export function isArithmeticFunction(name, arity) {
  if (arity === 1) return UNARY.has(name);
  if (arity === 2) return BINARY.has(name);
  return false;
}
export function arithmeticFunctionNames() {
  const names = [];
  for (const name of CONSTANTS.keys()) names.push(`${name}/0`);
  for (const name of UNARY.keys()) names.push(`${name}/1`);
  for (const name of BINARY.keys()) names.push(`${name}/2`);
  return names.sort();
}
export function evaluateArithmetic(term, env) {
  const resolved = env.deref(term);
  if (isVar(resolved)) instantiationError();
  if (isNumber(resolved)) return resolved.value;
  if (isAtom(resolved)) {
    if (CONSTANTS.has(resolved.name)) return CONSTANTS.get(resolved.name);
    if (resolved.name === "random") return Math.random();
    typeError("evaluable", resolved);
  }
  if (isCompound(resolved)) {
    if (resolved.args.length === 1 && UNARY.has(resolved.functor)) {
      const value = evaluateArithmetic(resolved.args[0], env);
      return checkFinite(UNARY.get(resolved.functor)(value), resolved.functor);
    }
    if (resolved.args.length === 2 && BINARY.has(resolved.functor)) {
      const left = evaluateArithmetic(resolved.args[0], env);
      const right = evaluateArithmetic(resolved.args[1], env);
      return checkFinite(BINARY.get(resolved.functor)(left, right), resolved.functor);
    }
    typeError("evaluable", resolved);
  }
  typeError("evaluable", resolved);
}
function checkFinite(value, functor) {
  if (typeof value !== "number") evaluationError("undefined");
  if (Number.isNaN(value) && functor !== "nan") return value;
  return value;
}
export const COMPARISON_OPS = ["=:=", "=\\=", "<", ">", "=<", ">="];
export function evaluateComparison(operator, leftTerm, rightTerm, env) {
  const left = evaluateArithmetic(leftTerm, env);
  const right = evaluateArithmetic(rightTerm, env);
  switch (operator) {
    case "=:=":
      return left === right;
    case "=\\=":
      return left !== right;
    case "<":
      return left < right;
    case ">":
      return left > right;
    case "=<":
      return left <= right;
    case ">=":
      return left >= right;
    default:
      typeError("comparison_operator", { type: "atom", name: operator });
  }
}
export function isComparisonOp(name) {
  return COMPARISON_OPS.includes(name);
}
export function arithmeticTermDepth(term, env) {
  const resolved = env.deref(term);
  if (!isCompound(resolved)) return 1;
  return 1 + Math.max(0, ...resolved.args.map((arg) => arithmeticTermDepth(arg, env)));
}
export function collectArithmeticVars(term, env, out = []) {
  const resolved = env.deref(term);
  if (isVar(resolved)) out.push(resolved);
  if (isCompound(resolved)) {
    for (const arg of resolved.args) collectArithmeticVars(arg, env, out);
  }
  return out;
}
