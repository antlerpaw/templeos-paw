import { ByteWriter } from "./leb128.mjs";
import { lookupByName } from "./opcodes.mjs";
import { byteFromValType, encodeBlockType, heapTypeByte, writeLimits } from "./types.mjs";
import { compileError } from "./errors.mjs";

export class Instr {
  constructor() {
    this.writer = new ByteWriter();
  }
  raw(bytes) {
    this.writer.bytes(bytes);
    return this;
  }
  op(name, ...args) {
    const entry = lookupByName(name);
    if (entry === null) {
      compileError(`unknown instruction ${name}`);
    }
    if (entry.prefix === 0xfc) {
      this.writer.byte(0xfc);
      this.writer.u32(entry.code);
    } else {
      this.writer.byte(entry.code);
    }
    this.writeImmediates(entry.format, args);
    return this;
  }
  writeImmediates(format, args) {
    switch (format) {
      case "":
        return;
      case "blocktype":
        encodeBlockType(this.writer, args[0] ?? "empty");
        return;
      case "label":
      case "func":
      case "local":
      case "global":
      case "table":
      case "mem":
      case "data":
      case "elem":
        this.writer.u32(args[0] ?? 0);
        return;
      case "labels": {
        const labels = args[0] ?? [];
        this.writer.u32(labels.length);
        for (const label of labels) {
          this.writer.u32(label);
        }
        this.writer.u32(args[1] ?? 0);
        return;
      }
      case "call_indirect":
        this.writer.u32(args[0] ?? 0);
        this.writer.u32(args[1] ?? 0);
        return;
      case "selectt":
        this.writer.u32(1);
        this.writer.byte(byteFromValType(args[0]));
        return;
      case "table_table":
      case "mem_mem":
        this.writer.u32(args[0] ?? 0);
        this.writer.u32(args[1] ?? 0);
        return;
      case "elem_table":
      case "data_mem":
        this.writer.u32(args[0] ?? 0);
        this.writer.u32(args[1] ?? 0);
        return;
      case "memarg":
        this.writer.u32(args[0] ?? 0);
        this.writer.u64(BigInt(args[1] ?? 0));
        return;
      case "i32":
        this.writer.s32(args[0] ?? 0);
        return;
      case "i64":
        this.writer.s64(BigInt(args[0] ?? 0n));
        return;
      case "f32":
        this.writer.f32(args[0] ?? 0);
        return;
      case "f64":
        this.writer.f64(args[0] ?? 0);
        return;
      case "heaptype":
        this.writer.byte(heapTypeByte(args[0] ?? "funcref"));
        return;
      default:
        compileError(`unknown format ${format}`);
    }
  }
  unreachable() { return this.op("unreachable"); }
  nop() { return this.op("nop"); }
  block(blockType) { return this.op("block", blockType); }
  loop(blockType) { return this.op("loop", blockType); }
  if(blockType) { return this.op("if", blockType); }
  else() { return this.op("else"); }
  end() { return this.op("end"); }
  br(label) { return this.op("br", label); }
  brIf(label) { return this.op("br_if", label); }
  brTable(labels, fallback) { return this.op("br_table", labels, fallback); }
  return() { return this.op("return"); }
  call(func) { return this.op("call", func); }
  callIndirect(typeIndex, table = 0) { return this.op("call_indirect", typeIndex, table); }
  drop() { return this.op("drop"); }
  select() { return this.op("select"); }
  selectT(type) { return this.op("select_t", type); }
  localGet(index) { return this.op("local.get", index); }
  localSet(index) { return this.op("local.set", index); }
  localTee(index) { return this.op("local.tee", index); }
  globalGet(index) { return this.op("global.get", index); }
  globalSet(index) { return this.op("global.set", index); }
  tableGet(index = 0) { return this.op("table.get", index); }
  tableSet(index = 0) { return this.op("table.set", index); }
  i32Const(value) { return this.op("i32.const", value); }
  i64Const(value) { return this.op("i64.const", value); }
  f32Const(value) { return this.op("f32.const", value); }
  f64Const(value) { return this.op("f64.const", value); }
  refNull(type = "funcref") { return this.op("ref.null", type); }
  refIsNull() { return this.op("ref.is_null"); }
  refFunc(index) { return this.op("ref.func", index); }
  memorySize(mem = 0) { return this.op("memory.size", mem); }
  memoryGrow(mem = 0) { return this.op("memory.grow", mem); }
  load(name, align = 0, offset = 0) { return this.op(name, align, offset); }
  store(name, align = 0, offset = 0) { return this.op(name, align, offset); }
  toBytes() {
    return this.writer.toBytes();
  }
}
export function instr() {
  return new Instr();
}
export function constExpr(builderFn) {
  const builder = new Instr();
  builderFn(builder);
  builder.end();
  return builder.toBytes();
}
export function i32Expr(value) {
  return constExpr((b) => b.i32Const(value));
}
export function i64Expr(value) {
  return constExpr((b) => b.i64Const(value));
}
export function f64Expr(value) {
  return constExpr((b) => b.f64Const(value));
}
export function refNullExpr(type = "funcref") {
  return constExpr((b) => b.refNull(type));
}
export function refFuncExpr(index) {
  return constExpr((b) => b.refFunc(index));
}
export function globalGetExpr(index) {
  return constExpr((b) => b.globalGet(index));
}

function section(id, payload) {
  const writer = new ByteWriter();
  writer.byte(id);
  writer.u32(payload.length);
  writer.bytes(payload);
  return writer.toBytes();
}
function vecPayload(items, writeItem) {
  const writer = new ByteWriter();
  writer.u32(items.length);
  for (const item of items) {
    writeItem(writer, item);
  }
  return writer.toBytes();
}
function writeValTypes(writer, types) {
  writer.u32(types.length);
  for (const type of types) {
    writer.byte(byteFromValType(type));
  }
}
function normalizeLimitsInput(limits) {
  if (typeof limits === "number") {
    return { min: BigInt(limits), max: null, is64: false, shared: false };
  }
  return {
    min: BigInt(limits.min ?? limits.initial ?? 0),
    max:
      limits.max === null || limits.max === undefined
        ? limits.maximum === null || limits.maximum === undefined
          ? null
          : BigInt(limits.maximum)
        : BigInt(limits.max),
    is64: Boolean(limits.is64),
    shared: Boolean(limits.shared),
  };
}

export class ModuleBuilder {
  constructor() {
    this.types = [];
    this.imports = [];
    this.functions = [];
    this.tables = [];
    this.memories = [];
    this.globals = [];
    this.exports = [];
    this.startIndex = null;
    this.elements = [];
    this.dataSegments = [];
    this.customSections = [];
    this.useDataCount = false;
  }
  addType(params, results) {
    this.types.push({ params: [...params], results: [...results] });
    return this.types.length - 1;
  }
  typeIndex(params, results) {
    for (let i = 0; i < this.types.length; i += 1) {
      const type = this.types[i];
      if (type.params.join() === params.join() && type.results.join() === results.join()) {
        return i;
      }
    }
    return this.addType(params, results);
  }
  importFunction(moduleName, name, typeIndex) {
    this.imports.push({ module: moduleName, name, kind: "function", typeIndex });
    return this.countKind("function") - 1;
  }
  importTable(moduleName, name, elementType, limits) {
    this.imports.push({
      module: moduleName,
      name,
      kind: "table",
      tableType: { elementType, limits: normalizeLimitsInput(limits) },
    });
    return this.countKind("table") - 1;
  }
  importMemory(moduleName, name, limits) {
    this.imports.push({
      module: moduleName,
      name,
      kind: "memory",
      memoryType: { limits: normalizeLimitsInput(limits) },
    });
    return this.countKind("memory") - 1;
  }
  importGlobal(moduleName, name, valueType, mutable) {
    this.imports.push({
      module: moduleName,
      name,
      kind: "global",
      globalType: { valueType, mutable: Boolean(mutable) },
    });
    return this.countKind("global") - 1;
  }
  countKind(kind) {
    let count = 0;
    for (const entry of this.imports) {
      if (entry.kind === kind) {
        count += 1;
      }
    }
    if (kind === "function") {
      count += this.functions.length;
    }
    if (kind === "table") {
      count += this.tables.length;
    }
    if (kind === "memory") {
      count += this.memories.length;
    }
    if (kind === "global") {
      count += this.globals.length;
    }
    return count;
  }
  addFunction(typeIndex, locals, bodyBytes) {
    const body = bodyBytes instanceof Instr ? bodyBytes.toBytes() : bodyBytes;
    this.functions.push({ typeIndex, locals: [...locals], body });
    return this.countKind("function") - 1;
  }
  addTable(elementType, limits) {
    this.tables.push({ elementType, limits: normalizeLimitsInput(limits), init: null });
    return this.countKind("table") - 1;
  }
  addMemory(limits) {
    this.memories.push({ limits: normalizeLimitsInput(limits) });
    return this.countKind("memory") - 1;
  }
  addGlobal(valueType, mutable, initBytes) {
    this.globals.push({ valueType, mutable: Boolean(mutable), init: initBytes });
    return this.countKind("global") - 1;
  }
  exportFunction(name, index) {
    this.exports.push({ name, kind: 0, index });
    return this;
  }
  exportTable(name, index) {
    this.exports.push({ name, kind: 1, index });
    return this;
  }
  exportMemory(name, index) {
    this.exports.push({ name, kind: 2, index });
    return this;
  }
  exportGlobal(name, index) {
    this.exports.push({ name, kind: 3, index });
    return this;
  }
  setStart(index) {
    this.startIndex = index;
    return this;
  }
  addActiveElement(tableIndex, offsetBytes, funcIndices) {
    this.elements.push({
      flags: tableIndex === 0 ? 0 : 2,
      tableIndex,
      offset: offsetBytes,
      funcIndices: [...funcIndices],
      exprs: null,
      elementType: "funcref",
    });
    return this.elements.length - 1;
  }
  addPassiveElement(funcIndices) {
    this.elements.push({
      flags: 1,
      tableIndex: null,
      offset: null,
      funcIndices: [...funcIndices],
      exprs: null,
      elementType: "funcref",
    });
    return this.elements.length - 1;
  }
  addDeclarativeElement(funcIndices) {
    this.elements.push({
      flags: 3,
      tableIndex: null,
      offset: null,
      funcIndices: [...funcIndices],
      exprs: null,
      elementType: "funcref",
    });
    return this.elements.length - 1;
  }
  addActiveElementExprs(tableIndex, offsetBytes, elementType, exprs) {
    this.elements.push({
      flags: 6,
      tableIndex,
      offset: offsetBytes,
      funcIndices: null,
      exprs,
      elementType,
    });
    return this.elements.length - 1;
  }
  addPassiveElementExprs(elementType, exprs) {
    this.elements.push({
      flags: 5,
      tableIndex: null,
      offset: null,
      funcIndices: null,
      exprs,
      elementType,
    });
    return this.elements.length - 1;
  }
  addActiveData(memoryIndex, offsetBytes, bytes) {
    this.dataSegments.push({
      flags: memoryIndex === 0 ? 0 : 2,
      memoryIndex,
      offset: offsetBytes,
      bytes: Uint8Array.from(bytes),
    });
    return this.dataSegments.length - 1;
  }
  addPassiveData(bytes) {
    this.dataSegments.push({
      flags: 1,
      memoryIndex: null,
      offset: null,
      bytes: Uint8Array.from(bytes),
    });
    return this.dataSegments.length - 1;
  }
  addCustomSection(name, bytes) {
    this.customSections.push({ name, bytes: Uint8Array.from(bytes) });
    return this;
  }
  enableDataCount() {
    this.useDataCount = true;
    return this;
  }
  build() {
    const writer = new ByteWriter();
    writer.bytes([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    for (const custom of this.customSections) {
      const payload = new ByteWriter();
      payload.name(custom.name);
      payload.bytes(custom.bytes);
      writer.bytes(section(0, payload.toBytes()));
    }
    if (this.types.length > 0) {
      writer.bytes(section(1, this.buildTypeSection()));
    }
    if (this.imports.length > 0) {
      writer.bytes(section(2, this.buildImportSection()));
    }
    if (this.functions.length > 0) {
      writer.bytes(section(3, this.buildFunctionSection()));
    }
    if (this.tables.length > 0) {
      writer.bytes(section(4, this.buildTableSection()));
    }
    if (this.memories.length > 0) {
      writer.bytes(section(5, this.buildMemorySection()));
    }
    if (this.globals.length > 0) {
      writer.bytes(section(6, this.buildGlobalSection()));
    }
    if (this.exports.length > 0) {
      writer.bytes(section(7, this.buildExportSection()));
    }
    if (this.startIndex !== null) {
      const payload = new ByteWriter().u32(this.startIndex).toBytes();
      writer.bytes(section(8, payload));
    }
    if (this.elements.length > 0) {
      writer.bytes(section(9, this.buildElementSection()));
    }
    if (this.useDataCount) {
      const payload = new ByteWriter().u32(this.dataSegments.length).toBytes();
      writer.bytes(section(12, payload));
    }
    if (this.functions.length > 0) {
      writer.bytes(section(10, this.buildCodeSection()));
    }
    if (this.dataSegments.length > 0) {
      writer.bytes(section(11, this.buildDataSection()));
    }
    return writer.toBytes();
  }
  buildTypeSection() {
    return vecPayload(this.types, (writer, type) => {
      writer.byte(0x60);
      writeValTypes(writer, type.params);
      writeValTypes(writer, type.results);
    });
  }
  buildImportSection() {
    return vecPayload(this.imports, (writer, entry) => {
      writer.name(entry.module);
      writer.name(entry.name);
      if (entry.kind === "function") {
        writer.byte(0);
        writer.u32(entry.typeIndex);
      } else if (entry.kind === "table") {
        writer.byte(1);
        writer.byte(byteFromValType(entry.tableType.elementType));
        writeLimits(writer, entry.tableType.limits);
      } else if (entry.kind === "memory") {
        writer.byte(2);
        writeLimits(writer, entry.memoryType.limits);
      } else if (entry.kind === "global") {
        writer.byte(3);
        writer.byte(byteFromValType(entry.globalType.valueType));
        writer.byte(entry.globalType.mutable ? 1 : 0);
      }
    });
  }
  buildFunctionSection() {
    return vecPayload(this.functions, (writer, func) => {
      writer.u32(func.typeIndex);
    });
  }
  buildTableSection() {
    return vecPayload(this.tables, (writer, table) => {
      writer.byte(byteFromValType(table.elementType));
      writeLimits(writer, table.limits);
    });
  }
  buildMemorySection() {
    return vecPayload(this.memories, (writer, memory) => {
      writeLimits(writer, memory.limits);
    });
  }
  buildGlobalSection() {
    return vecPayload(this.globals, (writer, global) => {
      writer.byte(byteFromValType(global.valueType));
      writer.byte(global.mutable ? 1 : 0);
      writer.bytes(global.init);
    });
  }
  buildExportSection() {
    return vecPayload(this.exports, (writer, exported) => {
      writer.name(exported.name);
      writer.byte(exported.kind);
      writer.u32(exported.index);
    });
  }
  buildElementSection() {
    return vecPayload(this.elements, (writer, segment) => {
      writer.u32(segment.flags);
      if (segment.flags === 0) {
        writer.bytes(segment.offset);
        writer.u32(segment.funcIndices.length);
        for (const index of segment.funcIndices) {
          writer.u32(index);
        }
      } else if (segment.flags === 1 || segment.flags === 3) {
        writer.byte(0);
        writer.u32(segment.funcIndices.length);
        for (const index of segment.funcIndices) {
          writer.u32(index);
        }
      } else if (segment.flags === 2) {
        writer.u32(segment.tableIndex);
        writer.bytes(segment.offset);
        writer.byte(0);
        writer.u32(segment.funcIndices.length);
        for (const index of segment.funcIndices) {
          writer.u32(index);
        }
      } else if (segment.flags === 5) {
        writer.byte(byteFromValType(segment.elementType));
        writer.u32(segment.exprs.length);
        for (const expr of segment.exprs) {
          writer.bytes(expr);
        }
      } else if (segment.flags === 6) {
        writer.u32(segment.tableIndex);
        writer.bytes(segment.offset);
        writer.byte(byteFromValType(segment.elementType));
        writer.u32(segment.exprs.length);
        for (const expr of segment.exprs) {
          writer.bytes(expr);
        }
      }
    });
  }
  buildCodeSection() {
    return vecPayload(this.functions, (writer, func) => {
      const body = new ByteWriter();
      const groups = groupLocals(func.locals);
      body.u32(groups.length);
      for (const group of groups) {
        body.u32(group.count);
        body.byte(byteFromValType(group.type));
      }
      body.bytes(func.body);
      const bodyBytes = body.toBytes();
      writer.u32(bodyBytes.length);
      writer.bytes(bodyBytes);
    });
  }
  buildDataSection() {
    return vecPayload(this.dataSegments, (writer, segment) => {
      writer.u32(segment.flags);
      if (segment.flags === 0) {
        writer.bytes(segment.offset);
      } else if (segment.flags === 2) {
        writer.u32(segment.memoryIndex);
        writer.bytes(segment.offset);
      }
      writer.u32(segment.bytes.length);
      writer.bytes(segment.bytes);
    });
  }
}
function groupLocals(locals) {
  const groups = [];
  for (const type of locals) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.type === type) {
      last.count += 1;
    } else {
      groups.push({ count: 1, type });
    }
  }
  return groups;
}
export function buildModule(configure) {
  const builder = new ModuleBuilder();
  configure(builder);
  return builder.build();
}
