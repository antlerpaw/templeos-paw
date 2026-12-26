import { compileError } from "./errors.mjs";
import { LOAD_INFO, STORE_INFO, naturalAlignLog2, numericSignature } from "./opcodes.mjs";
import {
  funcTypeOf,
  globalTypeOf,
  importedCounts,
  memoryTypeOf,
  tableTypeOf,
  totalCounts,
} from "./parser.mjs";
import {
  blockTypeInfo,
  funcTypesEqual,
  isNumericType,
  isReferenceType,
  typeListsEqual,
  validateLimits,
} from "./types.mjs";

const UNKNOWN = "unknown";

export function validateModule(module) {
  validateTypes(module);
  validateImports(module);
  validateFunctions(module);
  validateTables(module);
  validateMemories(module);
  validateGlobals(module);
  validateExports(module);
  validateStart(module);
  validateElements(module);
  validateData(module);
  validateCode(module);
  return module;
}

function validateTypes(module) {
  for (const type of module.types) {
    for (const param of type.params) {
      if (param === "v128") {
        compileError("v128 is not supported");
      }
    }
    for (const result of type.results) {
      if (result === "v128") {
        compileError("v128 is not supported");
      }
    }
  }
}
function validateImports(module) {
  for (const entry of module.imports) {
    if (entry.kind === "function") {
      if (module.types[entry.typeIndex] === undefined) {
        compileError(`unknown import type ${entry.typeIndex}`);
      }
    }
    if (entry.kind === "table") {
      validateLimits(entry.tableType.limits, 0xffffffffn, "table");
    }
    if (entry.kind === "memory") {
      const hardMax = entry.memoryType.is64 ? 2n ** 48n : 65536n;
      validateLimits(entry.memoryType.limits, hardMax, "memory");
    }
  }
}
function validateFunctions(module) {
  for (const func of module.functions) {
    if (module.types[func.typeIndex] === undefined) {
      compileError(`unknown function type ${func.typeIndex}`);
    }
  }
  if (module.functions.length !== module.code.length) {
    if (!(module.functions.length === 0 && module.code.length === 0)) {
      compileError("function and code section have inconsistent lengths");
    }
  }
}
function validateTables(module) {
  for (const table of module.tables) {
    validateLimits(table.limits, 0xffffffffn, "table");
    if (table.init !== null && table.init !== undefined) {
      validateConstExpr(module, table.init, table.elementType);
    }
  }
}
function validateMemories(module) {
  for (const memory of module.memories) {
    const hardMax = memory.is64 ? 2n ** 48n : 65536n;
    validateLimits(memory.limits, hardMax, "memory");
  }
}
function validateGlobals(module) {
  const imported = importedCounts(module).global;
  for (let i = 0; i < module.globals.length; i += 1) {
    const global = module.globals[i];
    validateConstExpr(module, global.init, global.valueType, imported);
  }
}
function validateExports(module) {
  const totals = totalCounts(module);
  const names = new Set();
  for (const exported of module.exports) {
    if (names.has(exported.name)) {
      compileError(`duplicate export ${exported.name}`);
    }
    names.add(exported.name);
    if (exported.index >= totals[exported.kind]) {
      compileError(`export ${exported.name} index out of range`);
    }
  }
}
function validateStart(module) {
  if (module.start === null) {
    return;
  }
  const type = funcTypeOf(module, module.start);
  if (type === undefined) {
    compileError("start function out of range");
  }
  if (type.params.length !== 0 || type.results.length !== 0) {
    compileError("start function must have type [] -> []");
  }
}
function validateElements(module) {
  const totals = totalCounts(module);
  for (const segment of module.elements) {
    if (segment.kind === "active") {
      const table = tableTypeOf(module, segment.tableIndex);
      if (table === undefined) {
        compileError("element segment table out of range");
      }
      if (table.elementType !== segment.elementType) {
        compileError("element segment type mismatch");
      }
      const addrType = table.limits.is64 ? "i64" : "i32";
      validateConstExpr(module, segment.offset, addrType);
    }
    if (segment.funcIndices !== null) {
      for (const index of segment.funcIndices) {
        if (index >= totals.function) {
          compileError("element function index out of range");
        }
      }
    }
    if (segment.exprs !== null) {
      for (const expr of segment.exprs) {
        validateConstExpr(module, expr, segment.elementType);
      }
    }
  }
}
function validateData(module) {
  if (module.dataCount !== null && module.dataCount !== module.data.length) {
    compileError("data count and data section have inconsistent lengths");
  }
  for (const segment of module.data) {
    if (segment.kind === "active") {
      const memory = memoryTypeOf(module, segment.memoryIndex);
      if (memory === undefined) {
        compileError("data segment memory out of range");
      }
      const addrType = memory.is64 ? "i64" : "i32";
      validateConstExpr(module, segment.offset, addrType);
    }
  }
}
function validateCode(module) {
  const imported = importedCounts(module).function;
  for (let i = 0; i < module.code.length; i += 1) {
    const funcIndex = imported + i;
    const type = funcTypeOf(module, funcIndex);
    const body = module.code[i];
    const locals = [...type.params, ...body.locals];
    validateFunctionBody(module, type, locals, body.instructions);
  }
}

export function validateConstExpr(module, expr, expectedType, importedGlobals = null) {
  const imported = importedGlobals ?? importedCounts(module).global;
  let resultType = null;
  let count = 0;
  for (const instruction of expr) {
    if (instruction.name === "end") {
      break;
    }
    count += 1;
    switch (instruction.name) {
      case "i32.const":
        resultType = "i32";
        break;
      case "i64.const":
        resultType = "i64";
        break;
      case "f32.const":
        resultType = "f32";
        break;
      case "f64.const":
        resultType = "f64";
        break;
      case "ref.null":
        resultType = instruction.heapType;
        break;
      case "ref.func": {
        if (funcTypeOf(module, instruction.func) === undefined) {
          compileError("ref.func index out of range");
        }
        resultType = "funcref";
        break;
      }
      case "global.get": {
        if (instruction.global >= imported) {
          compileError("constant expression may only use imported globals");
        }
        const global = globalTypeOf(module, instruction.global);
        if (global === undefined) {
          compileError("global index out of range");
        }
        if (global.mutable) {
          compileError("constant expression global must be immutable");
        }
        resultType = global.valueType;
        break;
      }
      default:
        compileError(`non-constant instruction ${instruction.name} in constant expression`);
    }
  }
  if (count !== 1) {
    compileError("constant expression must produce one value");
  }
  if (resultType !== expectedType) {
    compileError(`constant expression type mismatch: ${resultType} != ${expectedType}`);
  }
}

class TypeStack {
  constructor() {
    this.values = [];
    this.frames = [];
  }
  push(type) {
    this.values.push(type);
  }
  pushAll(types) {
    for (const type of types) {
      this.push(type);
    }
  }
  pop(expected = null) {
    const frame = this.frames[this.frames.length - 1];
    if (frame !== undefined && this.values.length === frame.height) {
      if (frame.unreachable) {
        return expected ?? UNKNOWN;
      }
      compileError("type stack underflow");
    }
    if (this.values.length === 0) {
      compileError("type stack underflow");
    }
    const actual = this.values.pop();
    if (expected !== null && actual !== UNKNOWN && expected !== UNKNOWN) {
      if (actual !== expected) {
        compileError(`type mismatch: expected ${expected}, got ${actual}`);
      }
    }
    return actual === UNKNOWN && expected !== null ? expected : actual;
  }
  popAll(types) {
    const popped = [];
    for (let i = types.length - 1; i >= 0; i -= 1) {
      popped.unshift(this.pop(types[i]));
    }
    return popped;
  }
  pushFrame(kind, params, results) {
    this.popAll(params);
    const frame = {
      kind,
      params: [...params],
      results: [...results],
      height: this.values.length,
      unreachable: false,
      elseSeen: false,
    };
    this.frames.push(frame);
    this.pushAll(params);
    return frame;
  }
  labelTypes(frame) {
    return frame.kind === "loop" ? frame.params : frame.results;
  }
  frameAt(depth) {
    const frame = this.frames[this.frames.length - 1 - depth];
    if (frame === undefined) {
      compileError(`unknown label depth ${depth}`);
    }
    return frame;
  }
  setUnreachable() {
    const frame = this.frames[this.frames.length - 1];
    this.values.length = frame.height;
    frame.unreachable = true;
  }
  endFrame() {
    const frame = this.frames[this.frames.length - 1];
    if (frame === undefined) {
      compileError("end without block");
    }
    this.popAll(frame.results);
    if (this.values.length !== frame.height) {
      compileError("type stack height mismatch at end of block");
    }
    this.frames.pop();
    this.pushAll(frame.results);
    return frame;
  }
}

export function validateFunctionBody(module, funcType, locals, instructions) {
  const stack = new TypeStack();
  stack.pushFrame("block", [], funcType.results);
  for (const instruction of instructions) {
    validateInstruction(module, funcType, locals, stack, instruction);
  }
  if (stack.frames.length !== 0) {
    compileError("function body missing end");
  }
}

function addressType(module, memoryIndex) {
  const memory = memoryTypeOf(module, memoryIndex);
  if (memory === undefined) {
    compileError(`unknown memory ${memoryIndex}`);
  }
  return memory.is64 ? "i64" : "i32";
}
function requireTable(module, tableIndex) {
  const table = tableTypeOf(module, tableIndex);
  if (table === undefined) {
    compileError(`unknown table ${tableIndex}`);
  }
  return table;
}
function requireMemory(module, memoryIndex) {
  const memory = memoryTypeOf(module, memoryIndex);
  if (memory === undefined) {
    compileError(`unknown memory ${memoryIndex}`);
  }
  return memory;
}

function validateInstruction(module, funcType, locals, stack, instruction) {
  const name = instruction.name;
  const numeric = numericSignature(name);
  if (numeric !== null) {
    stack.popAll(numeric.params);
    stack.pushAll(numeric.results);
    return;
  }
  if (LOAD_INFO.has(name)) {
    const info = LOAD_INFO.get(name);
    if (instruction.align > naturalAlignLog2(name)) {
      compileError("alignment must not be larger than natural");
    }
    stack.pop(addressType(module, 0));
    stack.push(info.result);
    return;
  }
  if (STORE_INFO.has(name)) {
    const info = STORE_INFO.get(name);
    if (instruction.align > naturalAlignLog2(name)) {
      compileError("alignment must not be larger than natural");
    }
    stack.pop(info.value);
    stack.pop(addressType(module, 0));
    return;
  }
  switch (name) {
    case "unreachable":
      stack.setUnreachable();
      return;
    case "nop":
      return;
    case "block": {
      const info = blockTypeInfo(instruction.blockType, module.types);
      stack.pushFrame("block", info.params, info.results);
      return;
    }
    case "loop": {
      const info = blockTypeInfo(instruction.blockType, module.types);
      stack.pushFrame("loop", info.params, info.results);
      return;
    }
    case "if": {
      stack.pop("i32");
      const info = blockTypeInfo(instruction.blockType, module.types);
      stack.pushFrame("if", info.params, info.results);
      return;
    }
    case "else": {
      const frame = stack.frames[stack.frames.length - 1];
      if (frame === undefined || frame.kind !== "if") {
        compileError("else without if");
      }
      if (frame.elseSeen) {
        compileError("duplicate else");
      }
      stack.popAll(frame.results);
      if (stack.values.length !== frame.height) {
        compileError("type stack height mismatch at else");
      }
      frame.elseSeen = true;
      frame.unreachable = false;
      stack.pushAll(frame.params);
      return;
    }
    case "end": {
      const frame = stack.frames[stack.frames.length - 1];
      if (frame !== undefined && frame.kind === "if" && !frame.elseSeen) {
        if (!typeListsEqual(frame.params, frame.results)) {
          compileError("if without else must have matching params and results");
        }
      }
      stack.endFrame();
      return;
    }
    case "br": {
      const frame = stack.frameAt(instruction.label);
      stack.popAll(stack.labelTypes(frame));
      stack.setUnreachable();
      return;
    }
    case "br_if": {
      const frame = stack.frameAt(instruction.label);
      stack.pop("i32");
      const types = stack.labelTypes(frame);
      const values = stack.popAll(types);
      stack.pushAll(values.map((type, i) => (type === UNKNOWN ? types[i] : type)));
      return;
    }
    case "br_table": {
      stack.pop("i32");
      const defaultFrame = stack.frameAt(instruction.defaultLabel);
      const expected = stack.labelTypes(defaultFrame);
      for (const label of instruction.labels) {
        const frame = stack.frameAt(label);
        const types = stack.labelTypes(frame);
        if (types.length !== expected.length) {
          compileError("br_table label arity mismatch");
        }
        const values = stack.popAll(types);
        stack.pushAll(values.map((type, i) => (type === UNKNOWN ? types[i] : type)));
      }
      stack.popAll(expected);
      stack.setUnreachable();
      return;
    }
    case "return":
      stack.popAll(funcType.results);
      stack.setUnreachable();
      return;
    case "call": {
      const callee = funcTypeOf(module, instruction.func);
      if (callee === undefined) {
        compileError(`unknown function ${instruction.func}`);
      }
      stack.popAll(callee.params);
      stack.pushAll(callee.results);
      return;
    }
    case "call_indirect": {
      const table = requireTable(module, instruction.table);
      if (table.elementType !== "funcref") {
        compileError("call_indirect requires a funcref table");
      }
      const callee = module.types[instruction.typeIndex];
      if (callee === undefined) {
        compileError(`unknown call_indirect type ${instruction.typeIndex}`);
      }
      stack.pop(table.limits.is64 ? "i64" : "i32");
      stack.popAll(callee.params);
      stack.pushAll(callee.results);
      return;
    }
    case "drop":
      stack.pop();
      return;
    case "select": {
      stack.pop("i32");
      const second = stack.pop();
      const first = stack.pop();
      if (first !== UNKNOWN && second !== UNKNOWN && first !== second) {
        compileError("select operands must have the same type");
      }
      const result = first === UNKNOWN ? second : first;
      if (result !== UNKNOWN && !isNumericType(result)) {
        compileError("untyped select requires numeric operands");
      }
      stack.push(result);
      return;
    }
    case "select_t": {
      stack.pop("i32");
      stack.pop(instruction.selectType);
      stack.pop(instruction.selectType);
      stack.push(instruction.selectType);
      return;
    }
    case "local.get": {
      const type = locals[instruction.local];
      if (type === undefined) {
        compileError(`unknown local ${instruction.local}`);
      }
      stack.push(type);
      return;
    }
    case "local.set": {
      const type = locals[instruction.local];
      if (type === undefined) {
        compileError(`unknown local ${instruction.local}`);
      }
      stack.pop(type);
      return;
    }
    case "local.tee": {
      const type = locals[instruction.local];
      if (type === undefined) {
        compileError(`unknown local ${instruction.local}`);
      }
      stack.pop(type);
      stack.push(type);
      return;
    }
    case "global.get": {
      const global = globalTypeOf(module, instruction.global);
      if (global === undefined) {
        compileError(`unknown global ${instruction.global}`);
      }
      stack.push(global.valueType);
      return;
    }
    case "global.set": {
      const global = globalTypeOf(module, instruction.global);
      if (global === undefined) {
        compileError(`unknown global ${instruction.global}`);
      }
      if (!global.mutable) {
        compileError("global is immutable");
      }
      stack.pop(global.valueType);
      return;
    }
    case "table.get": {
      const table = requireTable(module, instruction.table);
      stack.pop(table.limits.is64 ? "i64" : "i32");
      stack.push(table.elementType);
      return;
    }
    case "table.set": {
      const table = requireTable(module, instruction.table);
      stack.pop(table.elementType);
      stack.pop(table.limits.is64 ? "i64" : "i32");
      return;
    }
    case "memory.size": {
      const memory = requireMemory(module, instruction.mem);
      stack.push(memory.is64 ? "i64" : "i32");
      return;
    }
    case "memory.grow": {
      const memory = requireMemory(module, instruction.mem);
      const addr = memory.is64 ? "i64" : "i32";
      stack.pop(addr);
      stack.push(addr);
      return;
    }
    case "i32.const":
      stack.push("i32");
      return;
    case "i64.const":
      stack.push("i64");
      return;
    case "f32.const":
      stack.push("f32");
      return;
    case "f64.const":
      stack.push("f64");
      return;
    case "ref.null":
      stack.push(instruction.heapType);
      return;
    case "ref.is_null": {
      const type = stack.pop();
      if (type !== UNKNOWN && !isReferenceType(type)) {
        compileError("ref.is_null requires a reference");
      }
      stack.push("i32");
      return;
    }
    case "ref.func": {
      if (funcTypeOf(module, instruction.func) === undefined) {
        compileError(`unknown function ${instruction.func}`);
      }
      if (!module.declaredFuncs.has(instruction.func)) {
        compileError("function is not declared as a reference");
      }
      stack.push("funcref");
      return;
    }
    case "memory.init": {
      requireMemory(module, instruction.mem);
      if (module.dataCount === null) {
        compileError("memory.init requires a data count section");
      }
      if (instruction.data >= module.dataCount) {
        compileError("data segment index out of range");
      }
      const addr = addressType(module, instruction.mem);
      stack.pop(addr);
      stack.pop("i32");
      stack.pop(addr);
      return;
    }
    case "data.drop":
      if (module.dataCount === null || instruction.data >= module.dataCount) {
        compileError("data segment index out of range");
      }
      return;
    case "memory.copy": {
      requireMemory(module, instruction.mem);
      requireMemory(module, instruction.mem2);
      const destAddr = addressType(module, instruction.mem);
      const srcAddr = addressType(module, instruction.mem2);
      stack.pop(destAddr);
      stack.pop(srcAddr);
      stack.pop(destAddr);
      return;
    }
    case "memory.fill": {
      requireMemory(module, instruction.mem);
      const addr = addressType(module, instruction.mem);
      stack.pop(addr);
      stack.pop("i32");
      stack.pop(addr);
      return;
    }
    case "table.init": {
      const table = requireTable(module, instruction.table);
      const segment = module.elements[instruction.elem];
      if (segment === undefined) {
        compileError("element segment index out of range");
      }
      if (segment.elementType !== table.elementType) {
        compileError("table.init type mismatch");
      }
      const addr = table.limits.is64 ? "i64" : "i32";
      stack.pop(addr);
      stack.pop("i32");
      stack.pop(addr);
      return;
    }
    case "elem.drop":
      if (module.elements[instruction.elem] === undefined) {
        compileError("element segment index out of range");
      }
      return;
    case "table.copy": {
      const dest = requireTable(module, instruction.table);
      const source = requireTable(module, instruction.table2);
      if (dest.elementType !== source.elementType) {
        compileError("table.copy type mismatch");
      }
      const destAddr = dest.limits.is64 ? "i64" : "i32";
      const srcAddr = source.limits.is64 ? "i64" : "i32";
      stack.pop(destAddr);
      stack.pop(srcAddr);
      stack.pop(destAddr);
      return;
    }
    case "table.grow": {
      const table = requireTable(module, instruction.table);
      const addr = table.limits.is64 ? "i64" : "i32";
      stack.pop(addr);
      stack.pop(table.elementType);
      stack.push(addr);
      return;
    }
    case "table.size": {
      const table = requireTable(module, instruction.table);
      stack.push(table.limits.is64 ? "i64" : "i32");
      return;
    }
    case "table.fill": {
      const table = requireTable(module, instruction.table);
      const addr = table.limits.is64 ? "i64" : "i32";
      stack.pop(addr);
      stack.pop(table.elementType);
      stack.pop(addr);
      return;
    }
    default:
      compileError(`unsupported instruction ${name}`);
  }
}

export function typesCompatibleForImport(actual, expected) {
  return funcTypesEqual(actual, expected);
}
