import {
  makeStruct,
  makeEnum,
  makeSome,
  makeNone,
  makeOk,
  makeErr,
  makeTuple,
  displayValue,
  applyBinop,
  applyUnop,
  derefValue,
  indexValue,
  fieldValue,
  rangeValues,
  cloneValue,
  unwrapValue,
  PanicError,
  isEnumValue,
} from "./runtime.mjs";
export function applyBuiltin(name, args, ctx) {
  const output = ctx && ctx.output ? ctx.output : [];
  switch (name) {
    case "println": {
      const text = args.map((arg) => formatArg(arg)).join(" ");
      output.push(text + "\n");
      return null;
    }
    case "print": {
      const text = args.map((arg) => formatArg(arg)).join(" ");
      output.push(text);
      return null;
    }
    case "eprintln": {
      const text = args.map((arg) => formatArg(arg)).join(" ");
      output.push(text + "\n");
      return null;
    }
    case "dbg": {
      const text = args.map((arg) => displayValue(derefValue(arg))).join(" ");
      output.push(text + "\n");
      return args[0] === undefined ? null : args[0];
    }
    case "format": {
      if (args.length === 0) {
        return "";
      }
      return formatString(String(derefValue(args[0])), args.slice(1));
    }
    case "panic": {
      const message = args.length > 0 ? displayValue(derefValue(args[0])) : "explicit panic";
      throw new PanicError(message);
    }
    case "todo": {
      throw new PanicError("not yet implemented");
    }
    case "unimplemented": {
      throw new PanicError("not implemented");
    }
    case "unreachable": {
      throw new PanicError("entered unreachable code");
    }
    case "assert": {
      if (derefValue(args[0]) !== true) {
        const message = args[1] ? displayValue(derefValue(args[1])) : "assertion failed";
        throw new PanicError(message);
      }
      return null;
    }
    case "assert_eq": {
      const left = derefValue(args[0]);
      const right = derefValue(args[1]);
      if (applyBinop("!=", left, right)) {
        throw new PanicError(
          "assertion `left == right` failed\n  left: " + displayValue(left) + "\n right: " + displayValue(right),
        );
      }
      return null;
    }
    case "assert_ne": {
      const left = derefValue(args[0]);
      const right = derefValue(args[1]);
      if (applyBinop("==", left, right)) {
        throw new PanicError("assertion `left != right` failed: " + displayValue(left));
      }
      return null;
    }
    case "len":
    case "str_len": {
      const target = derefValue(args[0]);
      if (Array.isArray(target) || typeof target === "string") {
        return target.length;
      }
      throw new PanicError("len() called on value without length: " + displayValue(target));
    }
    case "to_string":
    case "int_to_string": {
      return displayValue(derefValue(args[0]));
    }
    case "abs": {
      return Math.abs(derefValue(args[0]));
    }
    case "min": {
      return Math.min(derefValue(args[0]), derefValue(args[1]));
    }
    case "max": {
      return Math.max(derefValue(args[0]), derefValue(args[1]));
    }
    case "sqrt": {
      return Math.sqrt(derefValue(args[0]));
    }
    case "floor": {
      return Math.floor(derefValue(args[0]));
    }
    case "ceil": {
      return Math.ceil(derefValue(args[0]));
    }
    case "pow": {
      return Math.pow(derefValue(args[0]), derefValue(args[1]));
    }
    case "clone": {
      return cloneValue(derefValue(args[0]));
    }
    case "parse_int": {
      const text = String(derefValue(args[0])).trim();
      const value = Number(text);
      if (text === "" || Number.isNaN(value)) {
        return makeErr("invalid digit found in string");
      }
      return makeOk(Math.trunc(value));
    }
    case "exit": {
      throw new PanicError("exit(" + displayValue(derefValue(args[0])) + ")");
    }
    default: {
      throw new PanicError("unknown builtin function `" + name + "`");
    }
  }
}
export function formatArg(value) {
  const target = derefValue(value);
  if (typeof target === "string") {
    if (target.includes("{}")) {
      return target;
    }
    return target;
  }
  return displayValue(target);
}
export function formatString(template, args) {
  let index = 0;
  let result = "";
  let i = 0;
  while (i < template.length) {
    if (template.startsWith("{{", i)) {
      result += "{";
      i += 2;
      continue;
    }
    if (template.startsWith("}}", i)) {
      result += "}";
      i += 2;
      continue;
    }
    if (template.startsWith("{}", i) || template.startsWith("{:?}", i)) {
      const width = template.startsWith("{:?}", i) ? 4 : 2;
      if (index < args.length) {
        result += displayValue(derefValue(args[index]));
        index += 1;
      }
      i += width;
      continue;
    }
    if (template[i] === "{" ) {
      const close = template.indexOf("}", i);
      if (close > i) {
        const inner = template.slice(i + 1, close);
        const num = parseInt(inner, 10);
        if (!Number.isNaN(num) && args[num] !== undefined) {
          result += displayValue(derefValue(args[num]));
          i = close + 1;
          continue;
        }
      }
    }
    result += template[i];
    i += 1;
  }
  if (index < args.length && !template.includes("{")) {
    const rest = args.slice(index).map((arg) => displayValue(derefValue(arg)));
    if (result.length > 0 && rest.length > 0) {
      result += " ";
    }
    result += rest.join(" ");
  }
  return result;
}
export function applyBuiltinMethod(name, obj, args, ctx) {
  const target = derefValue(obj);
  switch (name) {
    case "len": {
      if (Array.isArray(target) || typeof target === "string") {
        return target.length;
      }
      throw new PanicError("len() on value without length");
    }
    case "is_empty": {
      if (Array.isArray(target) || typeof target === "string") {
        return target.length === 0;
      }
      return false;
    }
    case "push": {
      if (Array.isArray(target)) {
        target.push(derefValue(args[0]));
        return null;
      }
      if (typeof target === "string") {
        throw new PanicError("cannot push to immutable string value");
      }
      throw new PanicError("push() called on non-Vec value");
    }
    case "pop": {
      if (Array.isArray(target)) {
        if (target.length === 0) {
          return makeNone();
        }
        return makeSome(target.pop());
      }
      return makeNone();
    }
    case "clone": {
      return cloneValue(target);
    }
    case "unwrap": {
      return unwrapValue(target);
    }
    case "unwrap_or": {
      if (isEnumValue(target)) {
        if (target.__variant === "Some" || target.__variant === "Ok") {
          return target.__args[0];
        }
        return derefValue(args[0]);
      }
      return target;
    }
    case "expect": {
      if (isEnumValue(target)) {
        if (target.__variant === "Some" || target.__variant === "Ok") {
          return target.__args[0];
        }
        throw new PanicError(displayValue(derefValue(args[0])));
      }
      return target;
    }
    case "is_some": {
      return isEnumValue(target) && target.__variant === "Some";
    }
    case "is_none": {
      return isEnumValue(target) && target.__variant === "None";
    }
    case "is_ok": {
      return isEnumValue(target) && target.__variant === "Ok";
    }
    case "is_err": {
      return isEnumValue(target) && target.__variant === "Err";
    }
    case "contains": {
      const needle = derefValue(args[0]);
      if (Array.isArray(target)) {
        return target.some((item) => applyBinop("==", item, needle));
      }
      if (typeof target === "string") {
        return target.includes(String(needle));
      }
      return false;
    }
    case "to_string": {
      return displayValue(target);
    }
    case "iter":
    case "into_iter": {
      return target;
    }
    case "trim": {
      return String(target).trim();
    }
    case "to_uppercase": {
      return String(target).toUpperCase();
    }
    case "to_lowercase": {
      return String(target).toLowerCase();
    }
    case "abs": {
      return Math.abs(target);
    }
    case "sqrt": {
      return Math.sqrt(target);
    }
    case "pow": {
      return Math.pow(target, derefValue(args[0]));
    }
    case "min": {
      return Math.min(target, derefValue(args[0]));
    }
    case "max": {
      return Math.max(target, derefValue(args[0]));
    }
    case "map": {
      if (isEnumValue(target) && target.__variant === "Some") {
        const fn = derefValue(args[0]);
        if (ctx && ctx.callValue) {
          return makeSome(ctx.callValue(fn, [target.__args[0]]));
        }
      }
      if (isEnumValue(target) && target.__variant === "Ok") {
        const fn = derefValue(args[0]);
        if (ctx && ctx.callValue) {
          return makeOk(ctx.callValue(fn, [target.__args[0]]));
        }
      }
      return target;
    }
    case "ok": {
      if (isEnumValue(target) && target.__variant === "Ok") {
        return makeSome(target.__args[0]);
      }
      return makeNone();
    }
    case "err": {
      if (isEnumValue(target) && target.__variant === "Err") {
        return makeSome(target.__args[0]);
      }
      return makeNone();
    }
    case "first": {
      if (Array.isArray(target) && target.length > 0) {
        return makeSome(target[0]);
      }
      return makeNone();
    }
    case "last": {
      if (Array.isArray(target) && target.length > 0) {
        return makeSome(target[target.length - 1]);
      }
      return makeNone();
    }
    case "get": {
      const index = derefValue(args[0]);
      if (Array.isArray(target) && index >= 0 && index < target.length) {
        return makeSome(target[index]);
      }
      return makeNone();
    }
    case "insert": {
      if (Array.isArray(target)) {
        target.splice(derefValue(args[0]), 0, derefValue(args[1]));
      }
      return null;
    }
    case "remove": {
      if (Array.isArray(target)) {
        const removed = target.splice(derefValue(args[0]), 1);
        return removed[0] === undefined ? null : removed[0];
      }
      return null;
    }
    case "clear": {
      if (Array.isArray(target)) {
        target.length = 0;
      }
      return null;
    }
    case "sum": {
      if (Array.isArray(target)) {
        return target.reduce((acc, item) => acc + derefValue(item), 0);
      }
      return 0;
    }
    default: {
      throw new PanicError("unknown builtin method `" + name + "`");
    }
  }
}
export class VM {
  constructor(ir, options) {
    const opts = options || {};
    this.ir = ir;
    this.functions = new Map();
    for (const fn of ir.functions) {
      this.functions.set(fn.name, fn);
    }
    this.output = opts.output || [];
    this.stepLimit = opts.stepLimit || 10000000;
    this.steps = 0;
    this.callDepth = 0;
    this.maxDepth = opts.maxDepth || 10000;
  }
  run(entryName, args) {
    const entry = entryName || "main";
    if (!this.functions.has(entry)) {
      throw new PanicError("no function named `" + entry + "` found");
    }
    const value = this.callFunction(entry, args || []);
    return { value, output: this.output.join("") };
  }
  callValueValue(callee, args) {
    const target = derefValue(callee);
    if (target && target.__kind === "closure") {
      return this.callFunction(target.funcName, [...target.captures, ...args]);
    }
    if (target && target.__kind === "fnRef") {
      return this.callFunction(target.name, args);
    }
    if (typeof target === "function") {
      return target(...args);
    }
    throw new PanicError("attempted to call non-function value: " + displayValue(target));
  }
  callFunction(name, args) {
    const fn = this.functions.get(name);
    if (!fn) {
      throw new PanicError("call to undefined function `" + name + "`");
    }
    if (this.callDepth >= this.maxDepth) {
      throw new PanicError("stack overflow: maximum call depth exceeded");
    }
    this.callDepth += 1;
    try {
      const vars = Object.create(null);
      for (let i = 0; i < fn.params.length; i += 1) {
        vars[fn.params[i]] = args[i] === undefined ? null : args[i];
      }
      const blocks = new Map();
      for (const block of fn.blocks) {
        blocks.set(block.label, block);
      }
      let current = blocks.get(fn.entry);
      while (current) {
        for (const instr of current.instrs) {
          this.steps += 1;
          if (this.steps > this.stepLimit) {
            throw new PanicError("step limit exceeded (" + this.stepLimit + ")");
          }
          this.executeInstr(instr, vars);
        }
        const term = current.term;
        if (!term) {
          return null;
        }
        if (term.op === "return") {
          return this.readOperand(term.value, vars);
        }
        if (term.op === "jump") {
          current = blocks.get(term.target);
          continue;
        }
        if (term.op === "branch") {
          const cond = this.readOperand(term.cond, vars);
          current = blocks.get(cond === true ? term.then : term.else);
          continue;
        }
        return null;
      }
      return null;
    } finally {
      this.callDepth -= 1;
    }
  }
  readOperand(operand, vars) {
    if (!operand) {
      return null;
    }
    if (operand.kind === "const") {
      return operand.value;
    }
    const value = vars[operand.name];
    return value === undefined ? null : value;
  }
  writeVar(vars, name, value) {
    if (name) {
      vars[name] = value;
    }
  }
  executeInstr(instr, vars) {
    const read = (operand) => this.readOperand(operand, vars);
    switch (instr.op) {
      case "copy": {
        this.writeVar(vars, instr.dst, read(instr.src));
        return;
      }
      case "const": {
        this.writeVar(vars, instr.dst, instr.value);
        return;
      }
      case "bin": {
        const left = derefValue(read(instr.left));
        const right = derefValue(read(instr.right));
        this.writeVar(vars, instr.dst, applyBinop(instr.operator, left, right));
        return;
      }
      case "un": {
        const value = read(instr.operand);
        this.writeVar(vars, instr.dst, applyUnop(instr.operator, derefValue(value)));
        return;
      }
      case "deref": {
        this.writeVar(vars, instr.dst, derefValue(read(instr.operand)));
        return;
      }
      case "call": {
        const args = instr.args.map((arg) => read(arg));
        const value = this.callFunction(instr.callee, args);
        this.writeVar(vars, instr.dst, value);
        return;
      }
      case "callValue": {
        const callee = read(instr.callee);
        const args = instr.args.map((arg) => read(arg));
        const value = this.callValueValue(callee, args);
        this.writeVar(vars, instr.dst, value);
        return;
      }
      case "builtin": {
        const args = instr.args.map((arg) => read(arg));
        const ctx = {
          output: this.output,
          callValue: (fn, fnArgs) => this.callValueValue(fn, fnArgs),
        };
        if ((instr.name === "println" || instr.name === "print" || instr.name === "format") && args.length > 0 && typeof derefValue(args[0]) === "string" && String(derefValue(args[0])).includes("{")) {
          const formatted = formatString(String(derefValue(args[0])), args.slice(1));
          const value = applyBuiltin(instr.name, [formatted], ctx);
          this.writeVar(vars, instr.dst, value);
          return;
        }
        const value = applyBuiltin(instr.name, args, ctx);
        this.writeVar(vars, instr.dst, value);
        return;
      }
      case "builtinMethod": {
        const obj = read(instr.obj);
        const args = instr.args.map((arg) => read(arg));
        const ctx = {
          output: this.output,
          callValue: (fn, fnArgs) => this.callValueValue(fn, fnArgs),
        };
        const value = applyBuiltinMethod(instr.name, obj, args, ctx);
        this.writeVar(vars, instr.dst, value);
        return;
      }
      case "makeStruct": {
        const fields = {};
        for (const key of Object.keys(instr.fields)) {
          fields[key] = read(instr.fields[key]);
        }
        this.writeVar(vars, instr.dst, makeStruct(instr.typeName, fields));
        return;
      }
      case "makeStructRest": {
        const rest = derefValue(read(instr.rest));
        const fields = {};
        if (rest && typeof rest === "object") {
          for (const key of Object.keys(rest)) {
            if (!key.startsWith("__")) {
              fields[key] = rest[key];
            }
          }
        }
        for (const key of Object.keys(instr.fields)) {
          fields[key] = read(instr.fields[key]);
        }
        this.writeVar(vars, instr.dst, makeStruct(instr.typeName, fields));
        return;
      }
      case "makeEnum": {
        const args = instr.args.map((arg) => read(arg));
        this.writeVar(vars, instr.dst, makeEnum(instr.typeName, instr.variant, args));
        return;
      }
      case "makeArray": {
        const items = instr.items.map((item) => read(item));
        this.writeVar(vars, instr.dst, items);
        return;
      }
      case "arrayRepeat": {
        const item = read(instr.item);
        const count = derefValue(read(instr.count));
        const items = [];
        for (let i = 0; i < count; i += 1) {
          items.push(cloneValue(item));
        }
        this.writeVar(vars, instr.dst, items);
        return;
      }
      case "makeTuple": {
        const items = instr.items.map((item) => read(item));
        this.writeVar(vars, instr.dst, makeTuple(items));
        return;
      }
      case "field": {
        const obj = read(instr.obj);
        this.writeVar(vars, instr.dst, fieldValue(obj, instr.name));
        return;
      }
      case "index": {
        const obj = read(instr.obj);
        const index = derefValue(read(instr.index));
        this.writeVar(vars, instr.dst, indexValue(obj, index));
        return;
      }
      case "tupleGet": {
        const obj = derefValue(read(instr.obj));
        if (obj && obj.__kind === "tuple") {
          this.writeVar(vars, instr.dst, obj.items[instr.index]);
        } else if (Array.isArray(obj)) {
          this.writeVar(vars, instr.dst, obj[instr.index]);
        } else if (obj && typeof obj === "object") {
          this.writeVar(vars, instr.dst, obj[String(instr.index)]);
        } else {
          this.writeVar(vars, instr.dst, null);
        }
        return;
      }
      case "payload": {
        const obj = derefValue(read(instr.obj));
        if (isEnumValue(obj)) {
          const value = obj.__args[instr.index];
          this.writeVar(vars, instr.dst, value === undefined ? null : value);
        } else {
          this.writeVar(vars, instr.dst, null);
        }
        return;
      }
      case "isVariant": {
        const obj = derefValue(read(instr.obj));
        const value = isEnumValue(obj) && obj.__variant === instr.variant;
        this.writeVar(vars, instr.dst, value);
        return;
      }
      case "closure": {
        const captures = instr.captures.map((capture) => read(capture));
        this.writeVar(vars, instr.dst, {
          __kind: "closure",
          funcName: instr.funcName,
          captures,
        });
        return;
      }
      case "fnRef": {
        this.writeVar(vars, instr.dst, { __kind: "fnRef", name: instr.name });
        return;
      }
      case "makeRef": {
        const targetVar = instr.targetVar;
        const ref = {
          __kind: "ref",
          mut: instr.mut,
          get: () => vars[targetVar],
          set: (value) => {
            vars[targetVar] = value;
          },
        };
        this.writeVar(vars, instr.dst, ref);
        return;
      }
      case "makeRefField": {
        const obj = derefValue(read(instr.obj));
        const fieldName = instr.name;
        const ref = {
          __kind: "ref",
          mut: instr.mut,
          get: () => obj[fieldName],
          set: (value) => {
            obj[fieldName] = value;
          },
        };
        this.writeVar(vars, instr.dst, ref);
        return;
      }
      case "makeRefIndex": {
        const obj = derefValue(read(instr.obj));
        const index = derefValue(read(instr.index));
        const ref = {
          __kind: "ref",
          mut: instr.mut,
          get: () => obj[index],
          set: (value) => {
            obj[index] = value;
          },
        };
        this.writeVar(vars, instr.dst, ref);
        return;
      }
      case "makeRefValue": {
        let stored = read(instr.value);
        const ref = {
          __kind: "ref",
          mut: instr.mut,
          get: () => stored,
          set: (value) => {
            stored = value;
          },
        };
        this.writeVar(vars, instr.dst, ref);
        return;
      }
      case "storeField": {
        const obj = derefValue(read(instr.obj));
        const value = read(instr.value);
        if (obj && typeof obj === "object") {
          obj[instr.name] = value;
        }
        return;
      }
      case "storeIndex": {
        const obj = derefValue(read(instr.obj));
        const index = derefValue(read(instr.index));
        const value = read(instr.value);
        if (Array.isArray(obj)) {
          obj[index] = value;
        }
        return;
      }
      case "storeDeref": {
        const ref = read(instr.ref);
        const value = read(instr.value);
        if (ref && ref.__kind === "ref" && ref.set) {
          ref.set(value);
        }
        return;
      }
      case "storeTuple": {
        const obj = derefValue(read(instr.obj));
        const value = read(instr.value);
        if (obj && obj.__kind === "tuple") {
          obj.items[instr.index] = value;
        }
        return;
      }
      case "range": {
        const start = derefValue(read(instr.start));
        const end = derefValue(read(instr.end));
        this.writeVar(vars, instr.dst, rangeValues(start, end, instr.inclusive));
        return;
      }
      case "cast": {
        const value = derefValue(read(instr.operand));
        this.writeVar(vars, instr.dst, castValue(value, instr.target));
        return;
      }
      default: {
        throw new PanicError("unknown IR instruction `" + instr.op + "`");
      }
    }
  }
}
export function castValue(value, target) {
  if (typeof value !== "number") {
    if (target === "String" || target === "str") {
      return displayValue(value);
    }
    return value;
  }
  if (!target) {
    return value;
  }
  if (target.startsWith("f")) {
    return value;
  }
  if (target.startsWith("u")) {
    return Math.trunc(value) >>> 0;
  }
  if (target.startsWith("i") || target === "usize" || target === "isize") {
    return Math.trunc(value);
  }
  if (target === "bool") {
    return value !== 0;
  }
  if (target === "char") {
    return String.fromCodePoint(Math.trunc(value));
  }
  return value;
}
export function runIR(ir, entryName, args, options) {
  const vm = new VM(ir, options);
  return vm.run(entryName, args);
}
export { makeOk, makeErr };
