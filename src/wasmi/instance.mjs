import { linkError, trap } from "./errors.mjs";
import {
  callFunction,
  coerceArgument,
  evaluateConstExpr,
  makeFuncRef,
} from "./interpreter.mjs";
import { Global, Memory, Table } from "./memory.mjs";
import { funcTypeOf, importedCounts } from "./parser.mjs";
import { funcTypesEqual, limitsMatch } from "./types.mjs";

export class Module {
  constructor(parsed, bytes) {
    this.parsed = parsed;
    this.bytes = bytes;
    this.types = parsed.types;
  }
  static imports(module) {
    return module.parsed.imports.map((entry) => ({
      module: entry.module,
      name: entry.name,
      kind: entry.kind,
    }));
  }
  static exports(module) {
    return module.parsed.exports.map((entry) => ({
      name: entry.name,
      kind: entry.kind,
    }));
  }
  static customSections(module, name) {
    return module.parsed.customSections
      .filter((section) => section.name === name)
      .map((section) => section.bytes.buffer.slice(
        section.bytes.byteOffset,
        section.bytes.byteOffset + section.bytes.byteLength,
      ));
  }
}

export class Instance {
  constructor(module, importObject = {}) {
    this.module = module.parsed ?? module;
    this.moduleObject = module;
    this.funcs = [];
    this.tables = [];
    this.memories = [];
    this.globals = [];
    this.exports = {};
    this.dataSegments = [];
    this.elementSegments = [];
    this.linkImports(importObject);
    this.allocateDefined();
    this.initializeGlobals();
    this.initializeTables();
    this.initializeElements();
    this.initializeData();
    this.buildExports();
    this.runStart();
  }
  linkImports(importObject) {
    for (const entry of this.module.imports) {
      const namespace = importObject[entry.module];
      if (namespace === null || namespace === undefined) {
        linkError(`missing import ${entry.module}.${entry.name}`);
      }
      const value = namespace[entry.name];
      if (value === undefined) {
        linkError(`missing import ${entry.module}.${entry.name}`);
      }
      if (entry.kind === "function") {
        this.funcs.push(this.linkFunction(entry, value));
      } else if (entry.kind === "table") {
        this.tables.push(this.linkTable(entry, value));
      } else if (entry.kind === "memory") {
        this.memories.push(this.linkMemory(entry, value));
      } else if (entry.kind === "global") {
        this.globals.push(this.linkGlobal(entry, value));
      }
    }
  }
  linkFunction(entry, value) {
    const type = this.module.types[entry.typeIndex];
    if (typeof value === "function" && value.__wasmiFunc !== undefined) {
      const func = value.__wasmiFunc;
      if (!funcTypesEqual(func.type, type)) {
        linkError(`import ${entry.module}.${entry.name} type mismatch`);
      }
      return func;
    }
    if (value !== null && typeof value === "object" && value.__wasmiFuncRef === true) {
      const func = value.func;
      if (!funcTypesEqual(func.type, type)) {
        linkError(`import ${entry.module}.${entry.name} type mismatch`);
      }
      return func;
    }
    if (typeof value !== "function") {
      linkError(`import ${entry.module}.${entry.name} is not a function`);
    }
    return {
      type,
      host: value,
      instance: null,
      locals: [],
      instructions: [],
      exported: value,
    };
  }
  linkTable(entry, value) {
    if (!(value instanceof Table)) {
      linkError(`import ${entry.module}.${entry.name} is not a table`);
    }
    if (value.elementType !== entry.tableType.elementType) {
      linkError(`import ${entry.module}.${entry.name} element type mismatch`);
    }
    const actual = { min: BigInt(value.length), max: value.limits.max };
    if (!limitsMatch(actual, entry.tableType.limits)) {
      linkError(`import ${entry.module}.${entry.name} limits mismatch`);
    }
    return value;
  }
  linkMemory(entry, value) {
    if (!(value instanceof Memory)) {
      linkError(`import ${entry.module}.${entry.name} is not a memory`);
    }
    if (value.is64 !== entry.memoryType.is64) {
      linkError(`import ${entry.module}.${entry.name} memory64 mismatch`);
    }
    const actual = { min: BigInt(value.pageCount), max: value.limits.max };
    if (!limitsMatch(actual, entry.memoryType.limits)) {
      linkError(`import ${entry.module}.${entry.name} limits mismatch`);
    }
    return value;
  }
  linkGlobal(entry, value) {
    if (value instanceof Global) {
      if (value.valueType !== entry.globalType.valueType) {
        linkError(`import ${entry.module}.${entry.name} type mismatch`);
      }
      if (value.mutable !== entry.globalType.mutable) {
        linkError(`import ${entry.module}.${entry.name} mutability mismatch`);
      }
      return value;
    }
    if (entry.globalType.mutable) {
      linkError(`import ${entry.module}.${entry.name} must be a Global object`);
    }
    const global = new Global(
      { value: entry.globalType.valueType, mutable: false },
      coerceArgument(entry.globalType.valueType, value),
    );
    return global;
  }
  allocateDefined() {
    const importedFuncs = importedCounts(this.module).function;
    for (let i = 0; i < this.module.functions.length; i += 1) {
      const funcIndex = importedFuncs + i;
      const type = funcTypeOf(this.module, funcIndex);
      const code = this.module.code[i];
      const func = {
        type,
        host: null,
        instance: this,
        locals: code.locals,
        instructions: code.instructions,
        index: funcIndex,
        exported: null,
      };
      this.funcs.push(func);
    }
    for (const table of this.module.tables) {
      this.tables.push(
        new Table({
          element: table.elementType,
          initial: Number(table.limits.min),
          maximum: table.limits.max === null ? null : Number(table.limits.max),
        }),
      );
      const allocated = this.tables[this.tables.length - 1];
      allocated.limits = table.limits;
    }
    for (const memory of this.module.memories) {
      const allocated = new Memory({
        initial: Number(memory.limits.min),
        maximum: memory.limits.max === null ? null : Number(memory.limits.max),
        shared: memory.shared,
        is64: memory.is64,
      });
      allocated.limits = memory.limits;
      this.memories.push(allocated);
    }
    for (const global of this.module.globals) {
      this.globals.push(
        new Global({ value: global.valueType, mutable: global.mutable }),
      );
    }
  }
  initializeGlobals() {
    const imported = importedCounts(this.module).global;
    for (let i = 0; i < this.module.globals.length; i += 1) {
      const definition = this.module.globals[i];
      const value = evaluateConstExpr(this, definition.init);
      this.globals[imported + i].setInternal(
        coerceArgument(definition.valueType, value),
      );
    }
  }
  initializeTables() {
    const imported = importedCounts(this.module).table;
    for (let i = 0; i < this.module.tables.length; i += 1) {
      const definition = this.module.tables[i];
      if (definition.init !== null && definition.init !== undefined) {
        const value = evaluateConstExpr(this, definition.init);
        const table = this.tables[imported + i];
        for (let index = 0; index < table.length; index += 1) {
          table.elements[index] = value;
        }
      }
    }
  }
  elementValues(segment) {
    if (segment.funcIndices !== null) {
      return segment.funcIndices.map((index) => makeFuncRef(this.funcs[index]));
    }
    return segment.exprs.map((expr) => evaluateConstExpr(this, expr));
  }
  initializeElements() {
    for (const segment of this.module.elements) {
      const values = this.elementValues(segment);
      if (segment.kind === "active") {
        const offset = evaluateConstExpr(this, segment.offset);
        const index = typeof offset === "bigint" ? Number(offset) : offset >>> 0;
        const table = this.tables[segment.tableIndex];
        if (index + values.length > table.length) {
          trap("element segment out of bounds");
        }
        table.initFrom(values, 0, index, values.length);
        this.elementSegments.push(null);
      } else if (segment.kind === "passive") {
        this.elementSegments.push(values);
      } else {
        this.elementSegments.push(null);
      }
    }
  }
  initializeData() {
    for (const segment of this.module.data) {
      if (segment.kind === "active") {
        const offset = evaluateConstExpr(this, segment.offset);
        const index = typeof offset === "bigint" ? Number(offset) : offset >>> 0;
        const memory = this.memories[segment.memoryIndex];
        if (index + segment.bytes.length > memory.byteLength) {
          trap("data segment out of bounds");
        }
        memory.writeBytes(index, segment.bytes);
        this.dataSegments.push(null);
      } else {
        this.dataSegments.push(Uint8Array.from(segment.bytes));
      }
    }
  }
  buildExports() {
    for (const exported of this.module.exports) {
      if (exported.kind === "function") {
        this.exports[exported.name] = this.exportFunction(this.funcs[exported.index]);
      } else if (exported.kind === "table") {
        this.exports[exported.name] = this.tables[exported.index];
      } else if (exported.kind === "memory") {
        this.exports[exported.name] = this.memories[exported.index];
      } else if (exported.kind === "global") {
        this.exports[exported.name] = this.globals[exported.index];
      }
    }
  }
  exportFunction(func) {
    if (func.exported !== null && func.exported !== undefined && func.host === null) {
      return func.exported;
    }
    const wrapper = (...args) => {
      const results = callFunction(func, args, 0);
      if (func.type.results.length === 0) {
        return undefined;
      }
      if (func.type.results.length === 1) {
        return exportValue(func.type.results[0], results[0]);
      }
      const multi = results.map((value, i) => exportValue(func.type.results[i], value));
      multi.__wasmiMulti = true;
      return multi;
    };
    wrapper.__wasmiFunc = func;
    func.exported = wrapper;
    return wrapper;
  }
  runStart() {
    if (this.module.start !== null) {
      callFunction(this.funcs[this.module.start], [], 0);
    }
  }
}

export function exportValue(type, value) {
  if (type === "funcref") {
    if (value === null || value === undefined) {
      return null;
    }
    if (value.__wasmiFuncRef === true) {
      const func = value.func;
      if (func.instance !== null && func.instance !== undefined) {
        return func.instance.exportFunction(func);
      }
      return func.exported ?? value;
    }
    return value;
  }
  return value;
}

export function instantiateModule(module, importObject = {}) {
  return new Instance(module, importObject);
}
