import { ByteReader } from "./leb128.mjs";
import { compileError } from "./errors.mjs";
import { lookupFcOpcode, lookupOpcode } from "./opcodes.mjs";
import {
  readHeapType,
  readLimits,
  readRefType,
  readValType,
} from "./types.mjs";

export const SECTION_NAMES = new Map([
  [0, "custom"],
  [1, "type"],
  [2, "import"],
  [3, "function"],
  [4, "table"],
  [5, "memory"],
  [6, "global"],
  [7, "export"],
  [8, "start"],
  [9, "element"],
  [10, "code"],
  [11, "data"],
  [12, "datacount"],
]);
const SECTION_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 10, 11];

export function emptyModule() {
  return {
    types: [],
    imports: [],
    functions: [],
    tables: [],
    memories: [],
    globals: [],
    exports: [],
    start: null,
    elements: [],
    dataCount: null,
    code: [],
    data: [],
    customSections: [],
    declaredFuncs: new Set(),
  };
}

export function parseModule(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 8) {
    compileError("module too short");
  }
  const reader = new ByteReader(bytes);
  const magic = reader.bytesSlice(4);
  if (magic[0] !== 0x00 || magic[1] !== 0x61 || magic[2] !== 0x73 || magic[3] !== 0x6d) {
    compileError("invalid magic number");
  }
  const version = reader.bytesSlice(4);
  if (version[0] !== 0x01 || version[1] !== 0x00 || version[2] !== 0x00 || version[3] !== 0x00) {
    compileError("unsupported binary version");
  }
  const module = emptyModule();
  let lastOrder = -1;
  const seenSections = new Set();
  while (!reader.eof) {
    const sectionId = reader.byte();
    if (!SECTION_NAMES.has(sectionId)) {
      compileError(`invalid section id ${sectionId}`);
    }
    const size = reader.u32();
    const section = reader.subReader(size);
    if (sectionId !== 0) {
      if (seenSections.has(sectionId)) {
        compileError(`duplicate ${SECTION_NAMES.get(sectionId)} section`);
      }
      seenSections.add(sectionId);
      const order = SECTION_ORDER.indexOf(sectionId);
      if (order < lastOrder) {
        compileError(`${SECTION_NAMES.get(sectionId)} section out of order`);
      }
      lastOrder = order;
    }
    parseSection(module, sectionId, section);
    section.expectEnd(`${SECTION_NAMES.get(sectionId)} section`);
  }
  collectDeclaredFuncs(module);
  return module;
}

function parseSection(module, sectionId, reader) {
  switch (sectionId) {
    case 0:
      parseCustomSection(module, reader);
      return;
    case 1:
      parseTypeSection(module, reader);
      return;
    case 2:
      parseImportSection(module, reader);
      return;
    case 3:
      parseFunctionSection(module, reader);
      return;
    case 4:
      parseTableSection(module, reader);
      return;
    case 5:
      parseMemorySection(module, reader);
      return;
    case 6:
      parseGlobalSection(module, reader);
      return;
    case 7:
      parseExportSection(module, reader);
      return;
    case 8:
      module.start = reader.u32();
      return;
    case 9:
      parseElementSection(module, reader);
      return;
    case 10:
      parseCodeSection(module, reader);
      return;
    case 11:
      parseDataSection(module, reader);
      return;
    case 12:
      module.dataCount = reader.u32();
      return;
    default:
      compileError(`invalid section ${sectionId}`);
  }
}

function readVec(reader, readItem) {
  const count = reader.u32();
  if (count > reader.remaining + 1 && count > 1000000) {
    compileError("vector length out of range");
  }
  const items = [];
  for (let i = 0; i < count; i += 1) {
    items.push(readItem(reader, i));
  }
  return items;
}

function parseCustomSection(module, reader) {
  const name = reader.name();
  const payload = reader.bytesSlice(reader.remaining);
  module.customSections.push({ name, bytes: Uint8Array.from(payload) });
}

function parseTypeSection(module, reader) {
  module.types = readVec(reader, (r) => {
    const form = r.byte();
    if (form !== 0x60) {
      compileError(`invalid type form 0x${form.toString(16)}`);
    }
    const params = readVec(r, (inner) => readValType(inner));
    const results = readVec(r, (inner) => readValType(inner));
    return { params, results };
  });
}

export function readTableType(reader) {
  const elementType = readRefType(reader);
  const limits = readLimits(reader, true);
  return { elementType, limits };
}
export function readMemoryType(reader) {
  const limits = readLimits(reader, true);
  return { limits, is64: limits.is64, shared: limits.shared };
}
export function readGlobalType(reader) {
  const valueType = readValType(reader);
  const mutability = reader.byte();
  if (mutability !== 0x00 && mutability !== 0x01) {
    compileError("invalid global mutability");
  }
  return { valueType, mutable: mutability === 0x01 };
}

function parseImportSection(module, reader) {
  module.imports = readVec(reader, (r) => {
    const moduleName = r.name();
    const name = r.name();
    const kindByte = r.byte();
    if (kindByte === 0x00) {
      return { module: moduleName, name, kind: "function", typeIndex: r.u32() };
    }
    if (kindByte === 0x01) {
      return { module: moduleName, name, kind: "table", tableType: readTableType(r) };
    }
    if (kindByte === 0x02) {
      return { module: moduleName, name, kind: "memory", memoryType: readMemoryType(r) };
    }
    if (kindByte === 0x03) {
      return { module: moduleName, name, kind: "global", globalType: readGlobalType(r) };
    }
    compileError(`invalid import kind ${kindByte}`);
  });
}

function parseFunctionSection(module, reader) {
  module.functions = readVec(reader, (r) => ({ typeIndex: r.u32() }));
}

function parseTableSection(module, reader) {
  module.tables = readVec(reader, (r) => {
    if (r.peek() === 0x40) {
      r.byte();
      const zero = r.byte();
      if (zero !== 0x00) {
        compileError("invalid table initializer form");
      }
      const tableType = readTableType(r);
      const init = readExpr(r);
      return { ...tableType, init };
    }
    return { ...readTableType(r), init: null };
  });
}

function parseMemorySection(module, reader) {
  module.memories = readVec(reader, (r) => readMemoryType(r));
}

function parseGlobalSection(module, reader) {
  module.globals = readVec(reader, (r) => {
    const globalType = readGlobalType(r);
    const init = readExpr(r);
    return { ...globalType, init };
  });
}

const EXPORT_KINDS = ["function", "table", "memory", "global"];
function parseExportSection(module, reader) {
  module.exports = readVec(reader, (r) => {
    const name = r.name();
    const kindByte = r.byte();
    if (kindByte > 3) {
      compileError(`invalid export kind ${kindByte}`);
    }
    const index = r.u32();
    return { name, kind: EXPORT_KINDS[kindByte], index };
  });
}

function readFuncIndexVec(reader) {
  return readVec(reader, (r) => r.u32());
}
function readExprVec(reader) {
  return readVec(reader, (r) => readExpr(r));
}

function parseElementSection(module, reader) {
  module.elements = readVec(reader, (r) => {
    const flags = r.u32();
    if (flags === 0) {
      const offset = readExpr(r);
      const funcIndices = readFuncIndexVec(r);
      return {
        flags,
        kind: "active",
        tableIndex: 0,
        offset,
        elementType: "funcref",
        funcIndices,
        exprs: null,
      };
    }
    if (flags === 1) {
      const kindByte = r.byte();
      if (kindByte !== 0x00) {
        compileError("invalid element kind");
      }
      const funcIndices = readFuncIndexVec(r);
      return {
        flags,
        kind: "passive",
        tableIndex: null,
        offset: null,
        elementType: "funcref",
        funcIndices,
        exprs: null,
      };
    }
    if (flags === 2) {
      const tableIndex = r.u32();
      const offset = readExpr(r);
      const kindByte = r.byte();
      if (kindByte !== 0x00) {
        compileError("invalid element kind");
      }
      const funcIndices = readFuncIndexVec(r);
      return {
        flags,
        kind: "active",
        tableIndex,
        offset,
        elementType: "funcref",
        funcIndices,
        exprs: null,
      };
    }
    if (flags === 3) {
      const kindByte = r.byte();
      if (kindByte !== 0x00) {
        compileError("invalid element kind");
      }
      const funcIndices = readFuncIndexVec(r);
      return {
        flags,
        kind: "declarative",
        tableIndex: null,
        offset: null,
        elementType: "funcref",
        funcIndices,
        exprs: null,
      };
    }
    if (flags === 4) {
      const offset = readExpr(r);
      const exprs = readExprVec(r);
      return {
        flags,
        kind: "active",
        tableIndex: 0,
        offset,
        elementType: "funcref",
        funcIndices: null,
        exprs,
      };
    }
    if (flags === 5) {
      const elementType = readRefType(r);
      const exprs = readExprVec(r);
      return {
        flags,
        kind: "passive",
        tableIndex: null,
        offset: null,
        elementType,
        funcIndices: null,
        exprs,
      };
    }
    if (flags === 6) {
      const tableIndex = r.u32();
      const offset = readExpr(r);
      const elementType = readRefType(r);
      const exprs = readExprVec(r);
      return {
        flags,
        kind: "active",
        tableIndex,
        offset,
        elementType,
        funcIndices: null,
        exprs,
      };
    }
    if (flags === 7) {
      const elementType = readRefType(r);
      const exprs = readExprVec(r);
      return {
        flags,
        kind: "declarative",
        tableIndex: null,
        offset: null,
        elementType,
        funcIndices: null,
        exprs,
      };
    }
    compileError(`invalid element flags ${flags}`);
  });
}

function parseCodeSection(module, reader) {
  module.code = readVec(reader, (r) => {
    const bodySize = r.u32();
    const body = r.subReader(bodySize);
    const localGroups = readVec(body, (inner) => {
      const count = inner.u32();
      const type = readValType(inner);
      return { count, type };
    });
    const locals = [];
    for (const group of localGroups) {
      if (locals.length + group.count > 1000000) {
        compileError("too many locals");
      }
      for (let i = 0; i < group.count; i += 1) {
        locals.push(group.type);
      }
    }
    const instructions = readInstructions(body, true);
    body.expectEnd("function body");
    linkControlFlow(instructions);
    return { locals, localGroups, instructions };
  });
}

function parseDataSection(module, reader) {
  module.data = readVec(reader, (r) => {
    const flags = r.u32();
    if (flags === 0) {
      const offset = readExpr(r);
      const length = r.u32();
      const bytes = Uint8Array.from(r.bytesSlice(length));
      return { flags, kind: "active", memoryIndex: 0, offset, bytes };
    }
    if (flags === 1) {
      const length = r.u32();
      const bytes = Uint8Array.from(r.bytesSlice(length));
      return { flags, kind: "passive", memoryIndex: null, offset: null, bytes };
    }
    if (flags === 2) {
      const memoryIndex = r.u32();
      const offset = readExpr(r);
      const length = r.u32();
      const bytes = Uint8Array.from(r.bytesSlice(length));
      return { flags, kind: "active", memoryIndex, offset, bytes };
    }
    compileError(`invalid data flags ${flags}`);
  });
}

export function readExpr(reader) {
  const instructions = readInstructions(reader, true);
  return instructions;
}

export function readInstructions(reader, stopAtEnd) {
  const instructions = [];
  let depth = 0;
  while (!reader.eof) {
    const instruction = readInstruction(reader);
    if (
      instruction.name === "block" ||
      instruction.name === "loop" ||
      instruction.name === "if"
    ) {
      depth += 1;
    }
    if (instruction.name === "end") {
      if (depth === 0 && stopAtEnd) {
        instructions.push(instruction);
        return instructions;
      }
      depth -= 1;
    }
    instructions.push(instruction);
  }
  compileError("missing end opcode");
}

export function readInstruction(reader) {
  const code = reader.byte();
  if (code === 0xfc) {
    const sub = reader.u32();
    const entry = lookupFcOpcode(sub);
    const instruction = { op: entry.name, name: entry.name, code: sub, prefix: 0xfc };
    readImmediates(reader, instruction, entry.format);
    return instruction;
  }
  if (code === 0xfd) {
    compileError("SIMD instructions are not supported");
  }
  if (code === 0xfb) {
    compileError("GC instructions are not supported");
  }
  if (code === 0xfe) {
    compileError("atomic instructions are not supported");
  }
  const entry = lookupOpcode(code);
  const instruction = { op: entry.name, name: entry.name, code, prefix: 0 };
  readImmediates(reader, instruction, entry.format);
  return instruction;
}

function readImmediates(reader, instruction, format) {
  switch (format) {
    case "":
      return;
    case "blocktype":
      instruction.blockType = reader.s33();
      return;
    case "label":
      instruction.label = reader.u32();
      return;
    case "labels": {
      instruction.labels = readVec(reader, (r) => r.u32());
      instruction.defaultLabel = reader.u32();
      return;
    }
    case "func":
      instruction.func = reader.u32();
      return;
    case "call_indirect":
      instruction.typeIndex = reader.u32();
      instruction.table = reader.u32();
      return;
    case "selectt": {
      const types = readVec(reader, (r) => readValType(r));
      if (types.length !== 1) {
        compileError("typed select requires one type");
      }
      instruction.selectType = types[0];
      return;
    }
    case "local":
      instruction.local = reader.u32();
      return;
    case "global":
      instruction.global = reader.u32();
      return;
    case "table":
      instruction.table = reader.u32();
      return;
    case "table_table":
      instruction.table = reader.u32();
      instruction.table2 = reader.u32();
      return;
    case "elem_table":
      instruction.elem = reader.u32();
      instruction.table = reader.u32();
      return;
    case "elem":
      instruction.elem = reader.u32();
      return;
    case "data":
      instruction.data = reader.u32();
      return;
    case "data_mem":
      instruction.data = reader.u32();
      instruction.mem = reader.u32();
      return;
    case "mem_mem":
      instruction.mem = reader.u32();
      instruction.mem2 = reader.u32();
      return;
    case "mem":
      instruction.mem = reader.u32();
      return;
    case "memarg":
      instruction.align = reader.u32();
      instruction.offset = reader.u64();
      return;
    case "i32":
      instruction.value = reader.s32();
      return;
    case "i64":
      instruction.value = reader.s64();
      return;
    case "f32":
      instruction.value = reader.f32();
      return;
    case "f64":
      instruction.value = reader.f64();
      return;
    case "heaptype":
      instruction.heapType = readHeapType(reader);
      return;
    default:
      compileError(`unknown immediate format ${format}`);
  }
}

export function linkControlFlow(instructions) {
  const stack = [];
  for (let pc = 0; pc < instructions.length; pc += 1) {
    const instruction = instructions[pc];
    instruction.pc = pc;
    if (
      instruction.name === "block" ||
      instruction.name === "loop" ||
      instruction.name === "if"
    ) {
      stack.push(pc);
    } else if (instruction.name === "else") {
      if (stack.length === 0) {
        compileError("else without if");
      }
      const start = stack[stack.length - 1];
      if (instructions[start].name !== "if") {
        compileError("else without if");
      }
      if (instructions[start].elsePc !== undefined) {
        compileError("duplicate else");
      }
      instructions[start].elsePc = pc;
      instruction.startPc = start;
    } else if (instruction.name === "end") {
      if (stack.length > 0) {
        const start = stack.pop();
        instructions[start].endPc = pc;
        instruction.startPc = start;
        if (instructions[start].elsePc !== undefined) {
          instructions[instructions[start].elsePc].endPc = pc;
        }
      } else {
        instruction.startPc = null;
      }
    }
  }
  if (stack.length !== 0) {
    compileError("unclosed block");
  }
  return instructions;
}

function collectDeclaredFuncs(module) {
  const declared = new Set();
  for (const segment of module.elements) {
    if (segment.funcIndices !== null) {
      for (const index of segment.funcIndices) {
        declared.add(index);
      }
    }
    if (segment.exprs !== null) {
      for (const expr of segment.exprs) {
        for (const instruction of expr) {
          if (instruction.name === "ref.func") {
            declared.add(instruction.func);
          }
        }
      }
    }
  }
  for (const exported of module.exports) {
    if (exported.kind === "function") {
      declared.add(exported.index);
    }
  }
  for (const global of module.globals) {
    for (const instruction of global.init) {
      if (instruction.name === "ref.func") {
        declared.add(instruction.func);
      }
    }
  }
  module.declaredFuncs = declared;
}

export function importedCounts(module) {
  const counts = { function: 0, table: 0, memory: 0, global: 0 };
  for (const entry of module.imports) {
    counts[entry.kind] += 1;
  }
  return counts;
}
export function totalCounts(module) {
  const imported = importedCounts(module);
  return {
    function: imported.function + module.functions.length,
    table: imported.table + module.tables.length,
    memory: imported.memory + module.memories.length,
    global: imported.global + module.globals.length,
  };
}
export function funcTypeOf(module, funcIndex) {
  const imported = module.imports.filter((entry) => entry.kind === "function");
  if (funcIndex < imported.length) {
    return module.types[imported[funcIndex].typeIndex];
  }
  const defined = module.functions[funcIndex - imported.length];
  if (defined === undefined) {
    return undefined;
  }
  return module.types[defined.typeIndex];
}
export function tableTypeOf(module, tableIndex) {
  const imported = module.imports.filter((entry) => entry.kind === "table");
  if (tableIndex < imported.length) {
    return imported[tableIndex].tableType;
  }
  return module.tables[tableIndex - imported.length];
}
export function memoryTypeOf(module, memoryIndex) {
  const imported = module.imports.filter((entry) => entry.kind === "memory");
  if (memoryIndex < imported.length) {
    return imported[memoryIndex].memoryType;
  }
  return module.memories[memoryIndex - imported.length];
}
export function globalTypeOf(module, globalIndex) {
  const imported = module.imports.filter((entry) => entry.kind === "global");
  if (globalIndex < imported.length) {
    return imported[globalIndex].globalType;
  }
  return module.globals[globalIndex - imported.length];
}
