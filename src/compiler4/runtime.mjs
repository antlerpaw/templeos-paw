export function makeStruct(typeName, fields) {
  const value = { __type: typeName, __kind: "struct" };
  for (const key of Object.keys(fields)) {
    value[key] = fields[key];
  }
  return value;
}
export function makeEnum(typeName, variant, args) {
  return {
    __type: typeName,
    __kind: "enum",
    __variant: variant,
    __args: args || [],
  };
}
export function makeSome(value) {
  return makeEnum("Option", "Some", [value]);
}
export function makeNone() {
  return makeEnum("Option", "None", []);
}
export function makeOk(value) {
  return makeEnum("Result", "Ok", [value]);
}
export function makeErr(value) {
  return makeEnum("Result", "Err", [value]);
}
export function isEnumValue(value) {
  return Boolean(value) && typeof value === "object" && value.__kind === "enum";
}
export function isStructValue(value) {
  return Boolean(value) && typeof value === "object" && value.__kind === "struct";
}
export function displayValue(value) {
  if (value === null || value === undefined) {
    return "()";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (Number.isInteger(value)) {
      return String(value);
    }
    return String(value);
  }
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    const parts = value.map((item) => displayValue(item));
    return "[" + parts.join(", ") + "]";
  }
  if (isEnumValue(value)) {
    if (value.__args.length === 0) {
      return value.__variant;
    }
    const parts = value.__args.map((item) => displayValue(item));
    return value.__variant + "(" + parts.join(", ") + ")";
  }
  if (isStructValue(value)) {
    const parts = [];
    for (const key of Object.keys(value)) {
      if (key.startsWith("__")) {
        continue;
      }
      parts.push(key + ": " + displayValue(value[key]));
    }
    return value.__type + " { " + parts.join(", ") + " }";
  }
  if (typeof value === "function") {
    return "<fn>";
  }
  if (typeof value === "object" && value.__kind === "tuple") {
    const parts = value.items.map((item) => displayValue(item));
    return "(" + parts.join(", ") + ")";
  }
  if (typeof value === "object" && value.__kind === "ref") {
    return "&" + displayValue(value.target);
  }
  return String(value);
}
export function deepEqual(a, b) {
  if (a === b) {
    return true;
  }
  if (typeof a === "number" && typeof b === "number") {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
      return false;
    }
    for (const key of keysA) {
      if (!deepEqual(a[key], b[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}
export function compareValues(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    if (a < b) {
      return -1;
    }
    if (a > b) {
      return 1;
    }
    return 0;
  }
  if (typeof a === "string" && typeof b === "string") {
    if (a < b) {
      return -1;
    }
    if (a > b) {
      return 1;
    }
    return 0;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    if (a === b) {
      return 0;
    }
    return a ? 1 : -1;
  }
  throw new Error("values are not comparable: " + displayValue(a) + ", " + displayValue(b));
}
export function intDiv(a, b) {
  if (b === 0) {
    throw new Error("attempt to divide by zero");
  }
  if (Number.isInteger(a) && Number.isInteger(b)) {
    return Math.trunc(a / b);
  }
  return a / b;
}
export function intMod(a, b) {
  if (b === 0) {
    throw new Error("attempt to calculate the remainder with a divisor of zero");
  }
  return a % b;
}
export function applyBinop(op, left, right) {
  switch (op) {
    case "+": {
      if (typeof left === "string" || typeof right === "string") {
        return displayValue(left) + displayValue(right);
      }
      return left + right;
    }
    case "-": {
      return left - right;
    }
    case "*": {
      return left * right;
    }
    case "/": {
      return intDiv(left, right);
    }
    case "%": {
      return intMod(left, right);
    }
    case "==": {
      return deepEqual(left, right);
    }
    case "!=": {
      return !deepEqual(left, right);
    }
    case "<": {
      return compareValues(left, right) < 0;
    }
    case "<=": {
      return compareValues(left, right) <= 0;
    }
    case ">": {
      return compareValues(left, right) > 0;
    }
    case ">=": {
      return compareValues(left, right) >= 0;
    }
    case "&&": {
      return Boolean(left) && Boolean(right);
    }
    case "||": {
      return Boolean(left) || Boolean(right);
    }
    case "&": {
      return left & right;
    }
    case "|": {
      return left | right;
    }
    case "^": {
      return left ^ right;
    }
    case "<<": {
      return left << right;
    }
    case ">>": {
      return left >> right;
    }
    default: {
      throw new Error("unknown binary operator " + op);
    }
  }
}
export function applyUnop(op, value) {
  switch (op) {
    case "-": {
      return -value;
    }
    case "!": {
      if (typeof value === "boolean") {
        return !value;
      }
      return ~value;
    }
    case "*": {
      return derefValue(value);
    }
    default: {
      throw new Error("unknown unary operator " + op);
    }
  }
}
export function derefValue(value) {
  if (value && typeof value === "object" && value.__kind === "ref") {
    if (value.get) {
      return value.get();
    }
    return value.target;
  }
  return value;
}
export function makeRef(get, set) {
  return { __kind: "ref", get, set };
}
export function indexValue(obj, index) {
  const target = derefValue(obj);
  if (Array.isArray(target) || typeof target === "string") {
    if (index < 0 || index >= target.length) {
      throw new Error(
        "index out of bounds: the len is " + target.length + " but the index is " + index,
      );
    }
    return target[index];
  }
  if (target && target.__kind === "tuple") {
    return target.items[index];
  }
  throw new Error("value is not indexable: " + displayValue(target));
}
export function fieldValue(obj, name) {
  const target = derefValue(obj);
  if (target === null || target === undefined) {
    throw new Error("field access on unit value: " + name);
  }
  if (name === "len" && (Array.isArray(target) || typeof target === "string")) {
    return target.length;
  }
  if (Object.prototype.hasOwnProperty.call(target, name)) {
    return target[name];
  }
  throw new Error("no field `" + name + "` on " + displayValue(target));
}
export function truthy(value) {
  return value === true;
}
export function cloneValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item));
  }
  if (value && typeof value === "object") {
    if (value.__kind === "ref") {
      return value;
    }
    const out = {};
    for (const key of Object.keys(value)) {
      out[key] = cloneValue(value[key]);
    }
    return out;
  }
  return value;
}
export function makeTuple(items) {
  return { __kind: "tuple", items };
}
export function rangeValues(start, end, inclusive) {
  const out = [];
  if (inclusive) {
    for (let i = start; i <= end; i += 1) {
      out.push(i);
    }
  } else {
    for (let i = start; i < end; i += 1) {
      out.push(i);
    }
  }
  return out;
}
export class PanicError extends Error {
  constructor(message) {
    super(message);
    this.name = "PanicError";
    this.isPanic = true;
  }
}
export function unwrapValue(value) {
  const target = derefValue(value);
  if (isEnumValue(target)) {
    if (target.__variant === "Some" || target.__variant === "Ok") {
      return target.__args[0];
    }
    if (target.__variant === "None") {
      throw new PanicError("called `Option::unwrap()` on a `None` value");
    }
    if (target.__variant === "Err") {
      throw new PanicError(
        "called `Result::unwrap()` on an `Err` value: " + displayValue(target.__args[0]),
      );
    }
  }
  return target;
}
