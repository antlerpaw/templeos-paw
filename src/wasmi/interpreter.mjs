import {
  indirectCallTrap,
  nullReferenceTrap,
  outOfBoundsTrap,
  stackOverflowTrap,
  trap,
  unreachableTrap,
} from "./errors.mjs";
import { LOAD_INFO, STORE_INFO } from "./opcodes.mjs";
import { blockTypeInfo, defaultValue, funcTypesEqual } from "./types.mjs";
import {
  clz32,
  clz64,
  compareFloat,
  compareI32,
  compareI64,
  copysign,
  ctz32,
  ctz64,
  divS32,
  divS64,
  divU32,
  divU64,
  floatMax,
  floatMin,
  nearestEven,
  popcnt32,
  popcnt64,
  reinterpretF32AsI32,
  reinterpretF64AsI64,
  reinterpretI32AsF32,
  reinterpretI64AsF64,
  remS32,
  remS64,
  remU32,
  remU64,
  rotl32,
  rotl64,
  rotr32,
  rotr64,
  signExtend,
  signExtend64,
  toI32,
  toI64,
  toU32,
  toU64,
  truncSatToI32,
  truncSatToI64,
  truncToI32,
  truncToI64,
} from "./values.mjs";

export const MAX_CALL_DEPTH = 1024;

export function makeFuncRef(func) {
  return { __wasmiFuncRef: true, func };
}
export function isFuncRef(value) {
  return value !== null && typeof value === "object" && value.__wasmiFuncRef === true;
}
export function unwrapFuncRef(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (isFuncRef(value)) {
    return value.func;
  }
  if (typeof value === "function" && value.__wasmiFunc !== undefined) {
    return value.__wasmiFunc;
  }
  return value;
}

export function callFunction(func, args, depth = 0) {
  if (depth > MAX_CALL_DEPTH) {
    stackOverflowTrap();
  }
  if (func === null || func === undefined) {
    nullReferenceTrap();
  }
  const params = func.type.params;
  const coerced = [];
  for (let i = 0; i < params.length; i += 1) {
    coerced.push(coerceArgument(params[i], args[i]));
  }
  if (func.host !== null && func.host !== undefined) {
    const raw = func.host(...coerced.map((value, i) => hostArgument(params[i], value)));
    return coerceResults(func.type.results, raw);
  }
  return executeFunction(func, coerced, depth);
}

function hostArgument(type, value) {
  if (type === "funcref" && isFuncRef(value)) {
    return value.func.exported ?? value;
  }
  return value;
}
export function coerceArgument(type, value) {
  switch (type) {
    case "i32":
      return typeof value === "bigint" ? Number(BigInt.asIntN(32, value)) : (value | 0);
    case "i64":
      return BigInt.asIntN(64, typeof value === "bigint" ? value : BigInt(Math.trunc(Number(value ?? 0))));
    case "f32":
      return Math.fround(Number(value ?? 0));
    case "f64":
      return Number(value ?? 0);
    case "funcref":
      if (value === null || value === undefined) {
        return null;
      }
      if (isFuncRef(value)) {
        return value;
      }
      if (typeof value === "function" && value.__wasmiFunc !== undefined) {
        return makeFuncRef(value.__wasmiFunc);
      }
      return value;
    case "externref":
      return value ?? null;
    default:
      return value;
  }
}
export function coerceResults(types, raw) {
  if (types.length === 0) {
    return [];
  }
  if (types.length === 1) {
    const single = Array.isArray(raw) && raw.__wasmiMulti !== true ? raw : raw;
    const value = Array.isArray(raw) && raw.__wasmiMulti === true ? raw[0] : single;
    return [coerceArgument(types[0], value)];
  }
  const values = Array.isArray(raw) ? raw : [raw];
  return types.map((type, i) => coerceArgument(type, values[i]));
}

function executeFunction(func, args, depth) {
  const instance = func.instance;
  const module = instance.module;
  const locals = [];
  for (let i = 0; i < func.type.params.length; i += 1) {
    locals.push(args[i]);
  }
  for (const type of func.locals) {
    locals.push(defaultValue(type));
  }
  const stack = [];
  const frames = [];
  const instructions = func.instructions;
  let pc = 0;
  const push = (value) => stack.push(value);
  const pop = () => stack.pop();
  while (pc < instructions.length) {
    const instruction = instructions[pc];
    const name = instruction.name;
    pc += 1;
    if (LOAD_INFO.has(name)) {
      const address = effectiveAddress(pop(), instruction.offset);
      push(instance.memories[0].load(address, name));
      continue;
    }
    if (STORE_INFO.has(name)) {
      const value = pop();
      const address = effectiveAddress(pop(), instruction.offset);
      instance.memories[0].store(address, name, value);
      continue;
    }
    switch (name) {
      case "unreachable":
        unreachableTrap();
        break;
      case "nop":
        break;
      case "block": {
        const info = blockTypeInfo(instruction.blockType, module.types);
        frames.push(makeFrame("block", info, stack.length, instruction));
        break;
      }
      case "loop": {
        const info = blockTypeInfo(instruction.blockType, module.types);
        frames.push(makeFrame("loop", info, stack.length, instruction));
        break;
      }
      case "if": {
        const condition = pop();
        const info = blockTypeInfo(instruction.blockType, module.types);
        const frame = makeFrame("if", info, stack.length, instruction);
        frames.push(frame);
        if (condition === 0) {
          if (instruction.elsePc !== undefined) {
            pc = instruction.elsePc + 1;
          } else {
            frames.pop();
            pc = instruction.endPc + 1;
          }
        }
        break;
      }
      case "else": {
        const frame = frames.pop();
        keepTop(stack, frame.height, frame.results.length);
        pc = instruction.endPc + 1;
        break;
      }
      case "end": {
        if (frames.length === 0) {
          return takeResults(stack, func.type.results.length);
        }
        const frame = frames.pop();
        keepTop(stack, frame.height, frame.results.length);
        break;
      }
      case "br": {
        pc = branch(stack, frames, instruction.label);
        break;
      }
      case "br_if": {
        const condition = pop();
        if (condition !== 0) {
          pc = branch(stack, frames, instruction.label);
        }
        break;
      }
      case "br_table": {
        const index = pop() >>> 0;
        const label =
          index < instruction.labels.length
            ? instruction.labels[index]
            : instruction.defaultLabel;
        pc = branch(stack, frames, label);
        break;
      }
      case "return":
        return takeResults(stack, func.type.results.length);
      case "call": {
        const callee = instance.funcs[instruction.func];
        const callArgs = takeArgs(stack, callee.type.params.length);
        const results = callFunction(callee, callArgs, depth + 1);
        for (const result of results) {
          push(result);
        }
        break;
      }
      case "call_indirect": {
        const table = instance.tables[instruction.table];
        const rawIndex = pop();
        const index = typeof rawIndex === "bigint" ? Number(rawIndex) : rawIndex >>> 0;
        if (index >= table.length) {
          outOfBoundsTrap("table");
        }
        const element = table.get(index);
        if (element === null || element === undefined) {
          nullReferenceTrap();
        }
        const callee = unwrapFuncRef(element);
        const expected = module.types[instruction.typeIndex];
        if (callee === null || callee.type === undefined) {
          indirectCallTrap();
        }
        if (!funcTypesEqual(callee.type, expected)) {
          indirectCallTrap();
        }
        const callArgs = takeArgs(stack, callee.type.params.length);
        const results = callFunction(callee, callArgs, depth + 1);
        for (const result of results) {
          push(result);
        }
        break;
      }
      case "drop":
        pop();
        break;
      case "select":
      case "select_t": {
        const condition = pop();
        const second = pop();
        const first = pop();
        push(condition !== 0 ? first : second);
        break;
      }
      case "local.get":
        push(locals[instruction.local]);
        break;
      case "local.set":
        locals[instruction.local] = pop();
        break;
      case "local.tee": {
        const value = stack[stack.length - 1];
        locals[instruction.local] = value;
        break;
      }
      case "global.get":
        push(instance.globals[instruction.global].value);
        break;
      case "global.set":
        instance.globals[instruction.global].setInternal(pop());
        break;
      case "table.get": {
        const table = instance.tables[instruction.table];
        const rawIndex = pop();
        const index = typeof rawIndex === "bigint" ? Number(rawIndex) : rawIndex >>> 0;
        push(table.get(index));
        break;
      }
      case "table.set": {
        const table = instance.tables[instruction.table];
        const value = pop();
        const rawIndex = pop();
        const index = typeof rawIndex === "bigint" ? Number(rawIndex) : rawIndex >>> 0;
        table.set(index, value);
        break;
      }
      case "memory.size": {
        const memory = instance.memories[instruction.mem];
        push(memory.is64 ? BigInt(memory.pageCount) : memory.pageCount);
        break;
      }
      case "memory.grow": {
        const memory = instance.memories[instruction.mem];
        const delta = pop();
        push(memory.grow(delta));
        break;
      }
      case "i32.const":
        push(instruction.value | 0);
        break;
      case "i64.const":
        push(toI64(instruction.value));
        break;
      case "f32.const":
        push(Math.fround(instruction.value));
        break;
      case "f64.const":
        push(instruction.value);
        break;
      case "ref.null":
        push(null);
        break;
      case "ref.is_null": {
        const refValue = pop();
        push(refValue === null || refValue === undefined ? 1 : 0);
        break;
      }
      case "ref.func":
        push(makeFuncRef(instance.funcs[instruction.func]));
        break;
      case "memory.init": {
        const length = pop() >>> 0;
        const sourceOffset = pop() >>> 0;
        const dest = addressValue(pop());
        const data = instance.dataSegments[instruction.data];
        if (data === null) {
          if (length !== 0 || sourceOffset !== 0) {
            outOfBoundsTrap("data segment");
          }
          instance.memories[instruction.mem].checkRange(dest, 0);
        } else {
          instance.memories[instruction.mem].initFrom(data, sourceOffset, dest, length);
        }
        break;
      }
      case "data.drop":
        instance.dataSegments[instruction.data] = null;
        break;
      case "memory.copy": {
        const length = addressValue(pop());
        const source = addressValue(pop());
        const dest = addressValue(pop());
        instance.memories[instruction.mem].copyFrom(
          instance.memories[instruction.mem2],
          source,
          dest,
          length,
        );
        break;
      }
      case "memory.fill": {
        const length = addressValue(pop());
        const byteValue = pop();
        const dest = addressValue(pop());
        instance.memories[instruction.mem].fill(dest, byteValue, length);
        break;
      }
      case "table.init": {
        const length = addressValue(pop());
        const sourceOffset = pop() >>> 0;
        const dest = addressValue(pop());
        const segment = instance.elementSegments[instruction.elem];
        if (segment === null) {
          if (length !== 0 || sourceOffset !== 0) {
            outOfBoundsTrap("element segment");
          }
          if (dest > instance.tables[instruction.table].length) {
            outOfBoundsTrap("table");
          }
        } else {
          instance.tables[instruction.table].initFrom(segment, sourceOffset, dest, length);
        }
        break;
      }
      case "elem.drop":
        instance.elementSegments[instruction.elem] = null;
        break;
      case "table.copy": {
        const length = addressValue(pop());
        const source = addressValue(pop());
        const dest = addressValue(pop());
        instance.tables[instruction.table].copyFrom(
          instance.tables[instruction.table2],
          source,
          dest,
          length,
        );
        break;
      }
      case "table.grow": {
        const table = instance.tables[instruction.table];
        const delta = pop();
        const initValue = pop();
        const amount = typeof delta === "bigint" ? Number(delta) : delta >>> 0;
        const result = table.grow(amount, initValue);
        push(table.limits.is64 ? BigInt(result) : result);
        break;
      }
      case "table.size": {
        const table = instance.tables[instruction.table];
        push(table.limits.is64 ? BigInt(table.length) : table.length);
        break;
      }
      case "table.fill": {
        const table = instance.tables[instruction.table];
        const length = addressValue(pop());
        const value = pop();
        const dest = addressValue(pop());
        table.fill(dest, value, length);
        break;
      }
      default:
        executeNumeric(name, stack);
        break;
    }
  }
  return takeResults(stack, func.type.results.length);
}

function makeFrame(kind, info, stackLength, instruction) {
  return {
    kind,
    params: info.params,
    results: info.results,
    height: stackLength - info.params.length,
    startPc: instruction.pc,
    endPc: instruction.endPc,
    elsePc: instruction.elsePc,
    instruction,
  };
}
function keepTop(stack, height, count) {
  const values = stack.slice(stack.length - count);
  stack.length = height;
  for (const value of values) {
    stack.push(value);
  }
}
function takeResults(stack, count) {
  if (count === 0) {
    return [];
  }
  return stack.slice(stack.length - count);
}
function takeArgs(stack, count) {
  if (count === 0) {
    return [];
  }
  const args = stack.slice(stack.length - count);
  stack.length -= count;
  return args;
}
function branch(stack, frames, depth) {
  const targetIndex = frames.length - 1 - depth;
  const target = frames[targetIndex];
  if (target === undefined) {
    trap("branch to unknown label");
  }
  const arity = target.kind === "loop" ? target.params.length : target.results.length;
  const values = arity === 0 ? [] : stack.slice(stack.length - arity);
  stack.length = target.height;
  for (const value of values) {
    stack.push(value);
  }
  if (target.kind === "loop") {
    frames.length = targetIndex + 1;
    return target.startPc + 1;
  }
  frames.length = targetIndex;
  return target.endPc + 1;
}
export function addressValue(value) {
  if (typeof value === "bigint") {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
      outOfBoundsTrap("memory");
    }
    return Number(value);
  }
  return value >>> 0;
}
export function effectiveAddress(base, offset) {
  const baseNumber = typeof base === "bigint" ? base : BigInt(base >>> 0);
  const total = baseNumber + offset;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    outOfBoundsTrap("memory");
  }
  return Number(total);
}

export function executeNumeric(name, stack) {
  const dot = name.indexOf(".");
  const head = name.slice(0, dot);
  const tail = name.slice(dot + 1);
  if (head === "i32") {
    executeI32(name, tail, stack);
    return;
  }
  if (head === "i64") {
    executeI64(name, tail, stack);
    return;
  }
  if (head === "f32") {
    executeFloat(name, tail, stack, true);
    return;
  }
  if (head === "f64") {
    executeFloat(name, tail, stack, false);
    return;
  }
  trap(`unsupported instruction ${name}`);
}

function executeI32(name, tail, stack) {
  switch (tail) {
    case "eqz":
      stack.push(stack.pop() === 0 ? 1 : 0);
      return;
    case "clz":
      stack.push(clz32(stack.pop()));
      return;
    case "ctz":
      stack.push(ctz32(stack.pop()));
      return;
    case "popcnt":
      stack.push(popcnt32(stack.pop()));
      return;
    case "extend8_s":
      stack.push(signExtend(stack.pop(), 8));
      return;
    case "extend16_s":
      stack.push(signExtend(stack.pop(), 16));
      return;
    case "wrap_i64":
      stack.push(Number(BigInt.asIntN(32, stack.pop())));
      return;
    case "trunc_f32_s":
    case "trunc_f64_s":
      stack.push(truncToI32(stack.pop(), true));
      return;
    case "trunc_f32_u":
    case "trunc_f64_u":
      stack.push(truncToI32(stack.pop(), false));
      return;
    case "trunc_sat_f32_s":
    case "trunc_sat_f64_s":
      stack.push(truncSatToI32(stack.pop(), true));
      return;
    case "trunc_sat_f32_u":
    case "trunc_sat_f64_u":
      stack.push(truncSatToI32(stack.pop(), false));
      return;
    case "reinterpret_f32":
      stack.push(reinterpretF32AsI32(stack.pop()));
      return;
    default:
      break;
  }
  const b = stack.pop();
  const a = stack.pop();
  switch (tail) {
    case "add":
      stack.push((a + b) | 0);
      return;
    case "sub":
      stack.push((a - b) | 0);
      return;
    case "mul":
      stack.push(Math.imul(a, b));
      return;
    case "div_s":
      stack.push(divS32(a, b));
      return;
    case "div_u":
      stack.push(divU32(a, b));
      return;
    case "rem_s":
      stack.push(remS32(a, b));
      return;
    case "rem_u":
      stack.push(remU32(a, b));
      return;
    case "and":
      stack.push(a & b);
      return;
    case "or":
      stack.push(a | b);
      return;
    case "xor":
      stack.push(a ^ b);
      return;
    case "shl":
      stack.push(a << (b & 31));
      return;
    case "shr_s":
      stack.push(a >> (b & 31));
      return;
    case "shr_u":
      stack.push((a >>> (b & 31)) | 0);
      return;
    case "rotl":
      stack.push(rotl32(a, b));
      return;
    case "rotr":
      stack.push(rotr32(a, b));
      return;
    default:
      stack.push(compareI32(tail, a, b));
      return;
  }
}

function executeI64(name, tail, stack) {
  switch (tail) {
    case "eqz":
      stack.push(stack.pop() === 0n ? 1 : 0);
      return;
    case "clz":
      stack.push(clz64(stack.pop()));
      return;
    case "ctz":
      stack.push(ctz64(stack.pop()));
      return;
    case "popcnt":
      stack.push(popcnt64(stack.pop()));
      return;
    case "extend8_s":
      stack.push(signExtend64(stack.pop(), 8));
      return;
    case "extend16_s":
      stack.push(signExtend64(stack.pop(), 16));
      return;
    case "extend32_s":
      stack.push(signExtend64(stack.pop(), 32));
      return;
    case "extend_i32_s":
      stack.push(BigInt(stack.pop() | 0));
      return;
    case "extend_i32_u":
      stack.push(BigInt(stack.pop() >>> 0));
      return;
    case "trunc_f32_s":
    case "trunc_f64_s":
      stack.push(truncToI64(stack.pop(), true));
      return;
    case "trunc_f32_u":
    case "trunc_f64_u":
      stack.push(truncToI64(stack.pop(), false));
      return;
    case "trunc_sat_f32_s":
    case "trunc_sat_f64_s":
      stack.push(truncSatToI64(stack.pop(), true));
      return;
    case "trunc_sat_f32_u":
    case "trunc_sat_f64_u":
      stack.push(truncSatToI64(stack.pop(), false));
      return;
    case "reinterpret_f64":
      stack.push(reinterpretF64AsI64(stack.pop()));
      return;
    default:
      break;
  }
  const b = stack.pop();
  const a = stack.pop();
  switch (tail) {
    case "add":
      stack.push(toI64(a + b));
      return;
    case "sub":
      stack.push(toI64(a - b));
      return;
    case "mul":
      stack.push(toI64(a * b));
      return;
    case "div_s":
      stack.push(divS64(a, b));
      return;
    case "div_u":
      stack.push(divU64(a, b));
      return;
    case "rem_s":
      stack.push(remS64(a, b));
      return;
    case "rem_u":
      stack.push(remU64(a, b));
      return;
    case "and":
      stack.push(toI64(a & b));
      return;
    case "or":
      stack.push(toI64(a | b));
      return;
    case "xor":
      stack.push(toI64(a ^ b));
      return;
    case "shl":
      stack.push(toI64(a << (b & 63n)));
      return;
    case "shr_s":
      stack.push(toI64(a >> (b & 63n)));
      return;
    case "shr_u":
      stack.push(toI64(toU64(a) >> (b & 63n)));
      return;
    case "rotl":
      stack.push(rotl64(a, b));
      return;
    case "rotr":
      stack.push(rotr64(a, b));
      return;
    default:
      stack.push(compareI64(tail, a, b));
      return;
  }
}

function executeFloat(name, tail, stack, is32) {
  const round = (value) => (is32 ? Math.fround(value) : value);
  switch (tail) {
    case "abs":
      stack.push(round(Math.abs(stack.pop())));
      return;
    case "neg":
      stack.push(round(-stack.pop()));
      return;
    case "ceil":
      stack.push(round(Math.ceil(stack.pop())));
      return;
    case "floor":
      stack.push(round(Math.floor(stack.pop())));
      return;
    case "trunc":
      stack.push(round(Math.trunc(stack.pop())));
      return;
    case "nearest":
      stack.push(round(nearestEven(stack.pop())));
      return;
    case "sqrt":
      stack.push(round(Math.sqrt(stack.pop())));
      return;
    case "convert_i32_s":
      stack.push(round(stack.pop() | 0));
      return;
    case "convert_i32_u":
      stack.push(round(stack.pop() >>> 0));
      return;
    case "convert_i64_s":
      stack.push(round(Number(stack.pop())));
      return;
    case "convert_i64_u":
      stack.push(round(Number(toU64(stack.pop()))));
      return;
    case "demote_f64":
      stack.push(Math.fround(stack.pop()));
      return;
    case "promote_f32":
      stack.push(stack.pop());
      return;
    case "reinterpret_i32":
      stack.push(reinterpretI32AsF32(stack.pop()));
      return;
    case "reinterpret_i64":
      stack.push(reinterpretI64AsF64(stack.pop()));
      return;
    default:
      break;
  }
  const b = stack.pop();
  const a = stack.pop();
  switch (tail) {
    case "add":
      stack.push(round(a + b));
      return;
    case "sub":
      stack.push(round(a - b));
      return;
    case "mul":
      stack.push(round(a * b));
      return;
    case "div":
      stack.push(round(a / b));
      return;
    case "min":
      stack.push(round(floatMin(a, b)));
      return;
    case "max":
      stack.push(round(floatMax(a, b)));
      return;
    case "copysign":
      stack.push(round(copysign(a, b)));
      return;
    default:
      stack.push(compareFloat(tail, a, b));
      return;
  }
}

export function evaluateConstExpr(instance, expr) {
  const stack = [];
  for (const instruction of expr) {
    switch (instruction.name) {
      case "i32.const":
        stack.push(instruction.value | 0);
        break;
      case "i64.const":
        stack.push(toI64(instruction.value));
        break;
      case "f32.const":
        stack.push(Math.fround(instruction.value));
        break;
      case "f64.const":
        stack.push(instruction.value);
        break;
      case "ref.null":
        stack.push(null);
        break;
      case "ref.func":
        stack.push(makeFuncRef(instance.funcs[instruction.func]));
        break;
      case "global.get":
        stack.push(instance.globals[instruction.global].value);
        break;
      case "end":
        return stack[stack.length - 1];
      default:
        trap(`non-constant instruction ${instruction.name}`);
    }
  }
  return stack[stack.length - 1];
}
export { toI32, toU32 };
