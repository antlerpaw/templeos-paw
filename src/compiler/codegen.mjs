import { ModuleBuilder, FunctionBodyWriter, OP, VALTYPE, nameSection } from "./wasm-encoder.mjs";
import { INT, FLOAT, BOOL, STRING, VOID, isArrayType, wasmTypeOf, elemSizeOf, typeToString, CompileError } from "./types.mjs";
import { walkIR, cloneIR } from "./ir.mjs";
export const IMPORTS = [
  ["print_i32", ["i32"], []],
  ["print_f64", ["f64"], []],
  ["print_bool", ["i32"], []],
  ["print_str", ["i32"], []],
  ["print_char", ["i32"], []],
  ["print_space", [], []],
  ["print_newline", [], []],
  ["beep", ["i32", "i32"], []],
  ["random_f64", [], ["f64"]],
  ["pow_f64", ["f64", "f64"], ["f64"]],
  ["write_f64_str", ["f64", "i32"], ["i32"]],
  ["parse_i32", ["i32"], ["i32"]],
  ["parse_f64", ["i32"], ["f64"]],
];
const FIXED_STRINGS = ["", "true", "false", "null", "[", "]", ", ", "int", "float", "bool", "string", "array", "void"];
export class CodeGenerator {
  constructor(module, options = {}) {
    this.module = module;
    this.options = { memoryPages: 4, exportMemory: true, nameSection: true, ...options };
    this.builder = new ModuleBuilder();
    this.importIndex = new Map();
    this.helperIndex = new Map();
    this.functionIndex = new Map();
    this.globalIndex = new Map();
    this.stringOffsets = new Map();
    this.dataCursor = 1024;
    this.heapStart = 0;
    this.emptyArrayOffset = 0;
    this.currentFunction = null;
    this.locals = new Map();
    this.localTypes = [];
    this.depth = 0;
    this.loopStack = [];
  }
  generate() {
    this.collectStrings();
    this.layoutStaticData();
    this.declareImports();
    this.declareGlobals();
    this.declareHelpers();
    this.declareFunctions();
    this.emitHelpers();
    this.emitFunctions();
    this.builder.addMemory(this.options.memoryPages, null, this.options.exportMemory ? "memory" : null);
    for (const fn of this.module.functions) {
      if (fn.exported !== false) this.builder.addExport(fn.name, "function", this.functionIndex.get(fn.name));
    }
    this.builder.addExport("__heap_ptr", "global", 0);
    if (this.options.nameSection) {
      const names = [];
      for (const [name, index] of this.importIndex) names.push({ index, name: `env.${name}` });
      for (const [name, index] of this.helperIndex) names.push({ index, name: `$${name}` });
      for (const [name, index] of this.functionIndex) names.push({ index, name });
      names.sort((a, b) => a.index - b.index);
      this.builder.addCustomSection("name", nameSection("pawlang", names));
    }
    const bytes = this.builder.build();
    return {
      bytes,
      heapStart: this.heapStart,
      exports: this.module.functions.filter((f) => f.exported !== false).map((f) => f.name),
      imports: IMPORTS.map(([name]) => `env.${name}`),
      stringCount: this.stringOffsets.size,
    };
  }
  collectStrings() {
    for (const text of FIXED_STRINGS) this.internString(text);
    walkIR(this.module.functions, (node) => {
      if (node.kind === "const" && node.type === STRING) this.internString(node.value);
    });
  }
  internString(text) {
    if (!this.stringOffsets.has(text)) this.stringOffsets.set(text, -1);
  }
  layoutStaticData() {
    const encoder = new TextEncoder();
    for (const text of this.stringOffsets.keys()) {
      const bytes = encoder.encode(text);
      const offset = this.dataCursor;
      this.stringOffsets.set(text, offset);
      const segment = new Uint8Array(4 + bytes.length);
      new DataView(segment.buffer).setInt32(0, bytes.length, true);
      segment.set(bytes, 4);
      this.builder.addData(offset, segment);
      this.dataCursor += 4 + bytes.length;
      this.dataCursor = (this.dataCursor + 7) & ~7;
    }
    this.emptyArrayOffset = this.dataCursor;
    this.builder.addData(this.emptyArrayOffset, new Uint8Array(8));
    this.dataCursor += 8;
    this.heapStart = (this.dataCursor + 7) & ~7;
  }
  stringOffset(text) {
    const offset = this.stringOffsets.get(text);
    if (offset === undefined || offset < 0) throw new CompileError(`internal: string literal was not interned: ${JSON.stringify(text)}`);
    return offset;
  }
  declareImports() {
    for (const [name, params, results] of IMPORTS) {
      this.importIndex.set(name, this.builder.addImport("env", name, params, results));
    }
  }
  declareGlobals() {
    this.builder.addGlobal("i32", true, (w) => w.i32Const(this.heapStart));
    for (const global of this.module.globals) {
      const index = this.builder.addGlobal(wasmTypeOf(global.type), true, (w) => {
        if (global.type === FLOAT) w.f64Const(0);
        else if (global.type === STRING) w.i32Const(this.stringOffset(""));
        else if (isArrayType(global.type)) w.i32Const(this.emptyArrayOffset);
        else w.i32Const(0);
      });
      this.globalIndex.set(global.name, index);
    }
  }
  helperSignatures() {
    return {
      alloc: [["i32"], ["i32"]],
      memcpy: [["i32", "i32", "i32"], []],
      str_eq: [["i32", "i32"], ["i32"]],
      str_cmp: [["i32", "i32"], ["i32"]],
      str_concat: [["i32", "i32"], ["i32"]],
      int_to_str: [["i32"], ["i32"]],
      float_to_str: [["f64"], ["i32"]],
      str_repeat: [["i32", "i32"], ["i32"]],
      str_index_of: [["i32", "i32"], ["i32"]],
      chr: [["i32"], ["i32"]],
      str_char_at: [["i32", "i32"], ["i32"]],
      str_transform: [["i32", "i32"], ["i32"]],
      str_trim: [["i32"], ["i32"]],
      array_grow: [["i32", "i32"], ["i32"]],
      array_concat: [["i32", "i32", "i32"], ["i32"]],
    };
  }
  declareHelpers() {
    this.helperRecords = new Map();
    for (const [name, [params, results]] of Object.entries(this.helperSignatures())) {
      const declared = this.builder.declareFunction(params, results);
      this.helperIndex.set(name, declared.index);
      this.helperRecords.set(name, declared.record);
    }
  }
  declareFunctions() {
    this.functionRecords = new Map();
    for (const fn of this.module.functions) {
      const params = fn.params.map((p) => wasmTypeOf(p.type));
      const results = fn.returnType === VOID ? [] : [wasmTypeOf(fn.returnType)];
      const declared = this.builder.declareFunction(params, results);
      this.functionIndex.set(fn.name, declared.index);
      this.functionRecords.set(fn.name, declared.record);
    }
  }
  fillHelper(name, locals, write) {
    const w = new FunctionBodyWriter();
    const ctx = {
      w,
      call: (helper) => w.call(this.helperIndex.get(helper)),
      importCall: (imp) => w.call(this.importIndex.get(imp)),
    };
    write(ctx);
    const record = this.helperRecords.get(name);
    record.locals = locals;
    record.bodyBytes = w.bytes;
  }
  emitHelpers() {
    this.emitAlloc();
    this.emitMemcpy();
    this.emitStrEq();
    this.emitStrCmp();
    this.emitStrConcat();
    this.emitIntToStr();
    this.emitFloatToStr();
    this.emitStrRepeat();
    this.emitStrIndexOf();
    this.emitChr();
    this.emitStrCharAt();
    this.emitStrTransform();
    this.emitStrTrim();
    this.emitArrayGrow();
    this.emitArrayConcat();
  }
  emitAlloc() {
    this.fillHelper("alloc", ["i32"], ({ w }) => {
      w.globalGet(0);
      w.localTee(1);
      w.localGet(0);
      w.i32Const(7);
      w.op(OP.i32_add);
      w.i32Const(-8);
      w.op(OP.i32_and);
      w.op(OP.i32_add);
      w.globalSet(0);
      w.globalGet(0);
      w.memorySize();
      w.i32Const(16);
      w.op(OP.i32_shl);
      w.op(OP.i32_gt_u);
      w.ifBlock();
      w.globalGet(0);
      w.memorySize();
      w.i32Const(16);
      w.op(OP.i32_shl);
      w.op(OP.i32_sub);
      w.i32Const(65535);
      w.op(OP.i32_add);
      w.i32Const(16);
      w.op(OP.i32_shr_u);
      w.memoryGrow();
      w.drop();
      w.endBlock();
      w.localGet(1);
    });
  }
  emitMemcpy() {
    this.fillHelper("memcpy", ["i32"], ({ w }) => {
      w.block();
      w.loop();
      w.localGet(3);
      w.localGet(2);
      w.op(OP.i32_ge_u);
      w.brIf(1);
      w.localGet(0);
      w.localGet(3);
      w.op(OP.i32_add);
      w.localGet(1);
      w.localGet(3);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 0);
      w.store(OP.i32_store8, 0, 0);
      w.localGet(3);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(3);
      w.br(0);
      w.endBlock();
      w.endBlock();
    });
  }
  emitStrEq() {
    this.fillHelper("str_eq", ["i32", "i32"], ({ w }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(2);
      w.localGet(1);
      w.load(OP.i32_load, 2, 0);
      w.localGet(2);
      w.op(OP.i32_ne);
      w.ifBlock();
      w.i32Const(0);
      w.returnFromFunction();
      w.endBlock();
      w.block();
      w.loop();
      w.localGet(3);
      w.localGet(2);
      w.op(OP.i32_ge_u);
      w.brIf(1);
      w.localGet(0);
      w.localGet(3);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.localGet(1);
      w.localGet(3);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.op(OP.i32_ne);
      w.ifBlock();
      w.i32Const(0);
      w.returnFromFunction();
      w.endBlock();
      w.localGet(3);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(3);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.i32Const(1);
    });
  }
  emitStrCmp() {
    this.fillHelper("str_cmp", ["i32", "i32", "i32", "i32", "i32"], ({ w }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(2);
      w.localGet(1);
      w.load(OP.i32_load, 2, 0);
      w.localSet(3);
      w.localGet(2);
      w.localGet(3);
      w.op(OP.i32_lt_u);
      w.ifBlock(VALTYPE.i32);
      w.localGet(2);
      w.elseBlock();
      w.localGet(3);
      w.endBlock();
      w.localSet(4);
      w.block();
      w.loop();
      w.localGet(5);
      w.localGet(4);
      w.op(OP.i32_ge_u);
      w.brIf(1);
      w.localGet(0);
      w.localGet(5);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.localGet(1);
      w.localGet(5);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.op(OP.i32_sub);
      w.localTee(6);
      w.ifBlock();
      w.localGet(6);
      w.i32Const(0);
      w.op(OP.i32_lt_s);
      w.ifBlock(VALTYPE.i32);
      w.i32Const(-1);
      w.elseBlock();
      w.i32Const(1);
      w.endBlock();
      w.returnFromFunction();
      w.endBlock();
      w.localGet(5);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(5);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.localGet(2);
      w.localGet(3);
      w.op(OP.i32_sub);
      w.localTee(6);
      w.ifBlock(VALTYPE.i32);
      w.localGet(6);
      w.i32Const(0);
      w.op(OP.i32_lt_s);
      w.ifBlock(VALTYPE.i32);
      w.i32Const(-1);
      w.elseBlock();
      w.i32Const(1);
      w.endBlock();
      w.elseBlock();
      w.i32Const(0);
      w.endBlock();
    });
  }
  emitStrConcat() {
    this.fillHelper("str_concat", ["i32", "i32", "i32"], ({ w, call }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(2);
      w.localGet(1);
      w.load(OP.i32_load, 2, 0);
      w.localSet(3);
      w.i32Const(4);
      w.localGet(2);
      w.op(OP.i32_add);
      w.localGet(3);
      w.op(OP.i32_add);
      w.call(this.helperIndex.get("alloc"));
      w.localSet(4);
      w.localGet(4);
      w.localGet(2);
      w.localGet(3);
      w.op(OP.i32_add);
      w.store(OP.i32_store, 2, 0);
      w.localGet(4);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(0);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(2);
      call("memcpy");
      w.localGet(4);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(2);
      w.op(OP.i32_add);
      w.localGet(1);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(3);
      call("memcpy");
      w.localGet(4);
    });
  }
  emitIntToStr() {
    this.fillHelper("int_to_str", ["i32", "i32", "i32", "i32", "i32"], ({ w, call }) => {
      w.i32Const(16);
      call("alloc");
      w.localSet(1);
      w.localGet(1);
      w.i32Const(16);
      w.op(OP.i32_add);
      w.localSet(2);
      w.localGet(0);
      w.i32Const(0);
      w.op(OP.i32_lt_s);
      w.localSet(4);
      w.localGet(4);
      w.ifBlock(VALTYPE.i32);
      w.i32Const(0);
      w.localGet(0);
      w.op(OP.i32_sub);
      w.elseBlock();
      w.localGet(0);
      w.endBlock();
      w.localSet(3);
      w.localGet(3);
      w.op(OP.i32_eqz);
      w.ifBlock();
      w.localGet(2);
      w.i32Const(1);
      w.op(OP.i32_sub);
      w.localSet(2);
      w.localGet(2);
      w.i32Const(48);
      w.store(OP.i32_store8, 0, 0);
      w.elseBlock();
      w.block();
      w.loop();
      w.localGet(3);
      w.op(OP.i32_eqz);
      w.brIf(1);
      w.localGet(2);
      w.i32Const(1);
      w.op(OP.i32_sub);
      w.localSet(2);
      w.localGet(2);
      w.i32Const(48);
      w.localGet(3);
      w.i32Const(10);
      w.op(OP.i32_rem_u);
      w.op(OP.i32_add);
      w.store(OP.i32_store8, 0, 0);
      w.localGet(3);
      w.i32Const(10);
      w.op(OP.i32_div_u);
      w.localSet(3);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.endBlock();
      w.localGet(4);
      w.ifBlock();
      w.localGet(2);
      w.i32Const(1);
      w.op(OP.i32_sub);
      w.localSet(2);
      w.localGet(2);
      w.i32Const(45);
      w.store(OP.i32_store8, 0, 0);
      w.endBlock();
      w.localGet(1);
      w.i32Const(16);
      w.op(OP.i32_add);
      w.localGet(2);
      w.op(OP.i32_sub);
      w.localSet(5);
      w.localGet(5);
      w.i32Const(4);
      w.op(OP.i32_add);
      call("alloc");
      w.localTee(1);
      w.localGet(5);
      w.store(OP.i32_store, 2, 0);
      w.localGet(1);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(2);
      w.localGet(5);
      call("memcpy");
      w.localGet(1);
    });
  }
  emitFloatToStr() {
    this.fillHelper("float_to_str", ["i32", "i32"], ({ w, call, importCall }) => {
      w.i32Const(68);
      call("alloc");
      w.localSet(1);
      w.localGet(0);
      w.localGet(1);
      w.i32Const(4);
      w.op(OP.i32_add);
      importCall("write_f64_str");
      w.localSet(2);
      w.localGet(1);
      w.localGet(2);
      w.store(OP.i32_store, 2, 0);
      w.localGet(1);
    });
  }
  emitStrRepeat() {
    this.fillHelper("str_repeat", ["i32", "i32", "i32", "i32"], ({ w, call }) => {
      w.localGet(1);
      w.i32Const(0);
      w.op(OP.i32_lt_s);
      w.ifBlock();
      w.i32Const(0);
      w.localSet(1);
      w.endBlock();
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(2);
      w.i32Const(4);
      w.localGet(2);
      w.localGet(1);
      w.op(OP.i32_mul);
      w.op(OP.i32_add);
      call("alloc");
      w.localSet(3);
      w.localGet(3);
      w.localGet(2);
      w.localGet(1);
      w.op(OP.i32_mul);
      w.store(OP.i32_store, 2, 0);
      w.block();
      w.loop();
      w.localGet(4);
      w.localGet(1);
      w.op(OP.i32_ge_u);
      w.brIf(1);
      w.localGet(3);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(4);
      w.localGet(2);
      w.op(OP.i32_mul);
      w.op(OP.i32_add);
      w.localGet(0);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(2);
      call("memcpy");
      w.localGet(4);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(4);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.localGet(3);
    });
  }
  emitStrIndexOf() {
    this.fillHelper("str_index_of", ["i32", "i32", "i32", "i32", "i32"], ({ w }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(2);
      w.localGet(1);
      w.load(OP.i32_load, 2, 0);
      w.localSet(3);
      w.localGet(3);
      w.op(OP.i32_eqz);
      w.ifBlock();
      w.i32Const(0);
      w.returnFromFunction();
      w.endBlock();
      w.block();
      w.loop();
      w.localGet(4);
      w.localGet(3);
      w.op(OP.i32_add);
      w.localGet(2);
      w.op(OP.i32_gt_u);
      w.brIf(1);
      w.i32Const(0);
      w.localSet(5);
      w.block();
      w.loop();
      w.localGet(5);
      w.localGet(3);
      w.op(OP.i32_ge_u);
      w.brIf(1);
      w.localGet(0);
      w.localGet(4);
      w.op(OP.i32_add);
      w.localGet(5);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.localGet(1);
      w.localGet(5);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.op(OP.i32_ne);
      w.ifBlock();
      w.i32Const(-1);
      w.localSet(5);
      w.br(2);
      w.endBlock();
      w.localGet(5);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(5);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.localGet(5);
      w.i32Const(0);
      w.op(OP.i32_ge_s);
      w.ifBlock();
      w.localGet(4);
      w.returnFromFunction();
      w.endBlock();
      w.localGet(4);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(4);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.i32Const(-1);
    });
  }
  emitChr() {
    this.fillHelper("chr", ["i32"], ({ w, call }) => {
      w.i32Const(8);
      call("alloc");
      w.localSet(1);
      w.localGet(1);
      w.i32Const(1);
      w.store(OP.i32_store, 2, 0);
      w.localGet(1);
      w.localGet(0);
      w.i32Const(255);
      w.op(OP.i32_and);
      w.store(OP.i32_store8, 0, 4);
      w.localGet(1);
    });
  }
  emitStrCharAt() {
    this.fillHelper("str_char_at", ["i32"], ({ w, call }) => {
      w.localGet(1);
      w.i32Const(0);
      w.op(OP.i32_lt_s);
      w.localGet(1);
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.op(OP.i32_ge_s);
      w.op(OP.i32_or);
      w.ifBlock();
      w.unreachable();
      w.endBlock();
      w.localGet(0);
      w.localGet(1);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      call("chr");
    });
  }
  emitStrTransform() {
    this.fillHelper("str_transform", ["i32", "i32", "i32", "i32"], ({ w, call }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(2);
      w.localGet(2);
      w.i32Const(4);
      w.op(OP.i32_add);
      call("alloc");
      w.localSet(3);
      w.localGet(3);
      w.localGet(2);
      w.store(OP.i32_store, 2, 0);
      w.block();
      w.loop();
      w.localGet(4);
      w.localGet(2);
      w.op(OP.i32_ge_u);
      w.brIf(1);
      w.localGet(0);
      w.localGet(4);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.localSet(5);
      w.localGet(1);
      w.ifBlock();
      w.localGet(5);
      w.i32Const(97);
      w.op(OP.i32_ge_u);
      w.localGet(5);
      w.i32Const(122);
      w.op(OP.i32_le_u);
      w.op(OP.i32_and);
      w.ifBlock();
      w.localGet(5);
      w.i32Const(32);
      w.op(OP.i32_sub);
      w.localSet(5);
      w.endBlock();
      w.elseBlock();
      w.localGet(5);
      w.i32Const(65);
      w.op(OP.i32_ge_u);
      w.localGet(5);
      w.i32Const(90);
      w.op(OP.i32_le_u);
      w.op(OP.i32_and);
      w.ifBlock();
      w.localGet(5);
      w.i32Const(32);
      w.op(OP.i32_add);
      w.localSet(5);
      w.endBlock();
      w.endBlock();
      w.localGet(3);
      w.localGet(4);
      w.op(OP.i32_add);
      w.localGet(5);
      w.store(OP.i32_store8, 0, 4);
      w.localGet(4);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(4);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.localGet(3);
    });
  }
  emitStrTrim() {
    this.fillHelper("str_trim", ["i32", "i32", "i32", "i32"], ({ w, call }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(2);
      w.localGet(2);
      w.localSet(3);
      w.block();
      w.loop();
      w.localGet(1);
      w.localGet(3);
      w.op(OP.i32_ge_u);
      w.brIf(1);
      w.localGet(0);
      w.localGet(1);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.localSet(4);
      w.localGet(4);
      w.i32Const(32);
      w.op(OP.i32_eq);
      w.localGet(4);
      w.i32Const(9);
      w.op(OP.i32_eq);
      w.op(OP.i32_or);
      w.localGet(4);
      w.i32Const(10);
      w.op(OP.i32_eq);
      w.op(OP.i32_or);
      w.localGet(4);
      w.i32Const(13);
      w.op(OP.i32_eq);
      w.op(OP.i32_or);
      w.op(OP.i32_eqz);
      w.brIf(1);
      w.localGet(1);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(1);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.block();
      w.loop();
      w.localGet(3);
      w.localGet(1);
      w.op(OP.i32_le_u);
      w.brIf(1);
      w.localGet(0);
      w.localGet(3);
      w.i32Const(1);
      w.op(OP.i32_sub);
      w.op(OP.i32_add);
      w.load(OP.i32_load8_u, 0, 4);
      w.localSet(4);
      w.localGet(4);
      w.i32Const(32);
      w.op(OP.i32_eq);
      w.localGet(4);
      w.i32Const(9);
      w.op(OP.i32_eq);
      w.op(OP.i32_or);
      w.localGet(4);
      w.i32Const(10);
      w.op(OP.i32_eq);
      w.op(OP.i32_or);
      w.localGet(4);
      w.i32Const(13);
      w.op(OP.i32_eq);
      w.op(OP.i32_or);
      w.op(OP.i32_eqz);
      w.brIf(1);
      w.localGet(3);
      w.i32Const(1);
      w.op(OP.i32_sub);
      w.localSet(3);
      w.br(0);
      w.endBlock();
      w.endBlock();
      w.localGet(3);
      w.localGet(1);
      w.op(OP.i32_sub);
      w.i32Const(4);
      w.op(OP.i32_add);
      call("alloc");
      w.localTee(4);
      w.localGet(3);
      w.localGet(1);
      w.op(OP.i32_sub);
      w.store(OP.i32_store, 2, 0);
      w.localGet(4);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(0);
      w.i32Const(4);
      w.op(OP.i32_add);
      w.localGet(1);
      w.op(OP.i32_add);
      w.localGet(3);
      w.localGet(1);
      w.op(OP.i32_sub);
      call("memcpy");
      w.localGet(4);
    });
  }
  emitArrayGrow() {
    this.fillHelper("array_grow", ["i32", "i32", "i32"], ({ w, call }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 4);
      w.localSet(2);
      w.localGet(2);
      w.ifBlock(VALTYPE.i32);
      w.localGet(2);
      w.i32Const(2);
      w.op(OP.i32_mul);
      w.elseBlock();
      w.i32Const(4);
      w.endBlock();
      w.localSet(2);
      w.i32Const(8);
      w.localGet(2);
      w.localGet(1);
      w.op(OP.i32_mul);
      w.op(OP.i32_add);
      call("alloc");
      w.localSet(3);
      w.localGet(3);
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.store(OP.i32_store, 2, 0);
      w.localGet(3);
      w.localGet(2);
      w.store(OP.i32_store, 2, 4);
      w.localGet(3);
      w.i32Const(8);
      w.op(OP.i32_add);
      w.localGet(0);
      w.i32Const(8);
      w.op(OP.i32_add);
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localGet(1);
      w.op(OP.i32_mul);
      call("memcpy");
      w.localGet(3);
    });
  }
  emitArrayConcat() {
    this.fillHelper("array_concat", ["i32", "i32", "i32"], ({ w, call }) => {
      w.localGet(0);
      w.load(OP.i32_load, 2, 0);
      w.localSet(3);
      w.localGet(1);
      w.load(OP.i32_load, 2, 0);
      w.localSet(4);
      w.i32Const(8);
      w.localGet(3);
      w.localGet(4);
      w.op(OP.i32_add);
      w.localGet(2);
      w.op(OP.i32_mul);
      w.op(OP.i32_add);
      call("alloc");
      w.localSet(5);
      w.localGet(5);
      w.localGet(3);
      w.localGet(4);
      w.op(OP.i32_add);
      w.store(OP.i32_store, 2, 0);
      w.localGet(5);
      w.localGet(3);
      w.localGet(4);
      w.op(OP.i32_add);
      w.store(OP.i32_store, 2, 4);
      w.localGet(5);
      w.i32Const(8);
      w.op(OP.i32_add);
      w.localGet(0);
      w.i32Const(8);
      w.op(OP.i32_add);
      w.localGet(3);
      w.localGet(2);
      w.op(OP.i32_mul);
      call("memcpy");
      w.localGet(5);
      w.i32Const(8);
      w.op(OP.i32_add);
      w.localGet(3);
      w.localGet(2);
      w.op(OP.i32_mul);
      w.op(OP.i32_add);
      w.localGet(1);
      w.i32Const(8);
      w.op(OP.i32_add);
      w.localGet(4);
      w.localGet(2);
      w.op(OP.i32_mul);
      call("memcpy");
      w.localGet(5);
    });
  }
  emitFunctions() {
    for (const fn of this.module.functions) this.emitFunction(fn);
  }
  emitFunction(fn) {
    this.currentFunction = fn;
    this.w = new FunctionBodyWriter();
    this.locals = new Map();
    this.localTypes = [];
    this.depth = 0;
    this.loopStack = [];
    fn.params.forEach((param, i) => this.locals.set(param.name, i));
    const declared = new Map();
    walkIR(fn.body, (node) => {
      if (node.kind === "decl") declared.set(node.name, node.type);
    });
    for (const [name, type] of declared) this.allocateLocal(name, type);
    this.genStatements(fn.body);
    if (fn.returnType !== VOID) this.genDefault(fn.returnType);
    const record = this.functionRecords.get(fn.name);
    record.locals = [...this.localTypes];
    record.bodyBytes = this.w.bytes;
  }
  allocateLocal(name, type) {
    if (this.locals.has(name)) return this.locals.get(name);
    const index = this.currentFunction.params.length + this.localTypes.length;
    this.locals.set(name, index);
    this.localTypes.push(wasmTypeOf(type));
    return index;
  }
  tempLocal(type) {
    const index = this.currentFunction.params.length + this.localTypes.length;
    this.localTypes.push(wasmTypeOf(type));
    return index;
  }
  localIndex(name) {
    const index = this.locals.get(name);
    if (index === undefined) throw new CompileError(`internal: unknown local '${name}' in '${this.currentFunction.name}'`);
    return index;
  }
  genDefault(type) {
    if (type === FLOAT) this.w.f64Const(0);
    else if (type === STRING) this.w.i32Const(this.stringOffset(""));
    else if (isArrayType(type)) this.w.i32Const(this.emptyArrayOffset);
    else this.w.i32Const(0);
  }
  genStatements(stmts) {
    for (const stmt of stmts ?? []) this.genStatement(stmt);
  }
  genStatement(stmt) {
    const w = this.w;
    switch (stmt.kind) {
      case "decl": {
        const index = this.allocateLocal(stmt.name, stmt.type);
        this.genExpr(stmt.init);
        this.genConvert(stmt.init.type, stmt.type);
        w.localSet(index);
        return;
      }
      case "assign":
        this.genAssign(stmt.target, stmt.op, stmt.value, false);
        return;
      case "exprStmt":
        this.genExpr(stmt.expr);
        if (stmt.expr.type !== VOID) w.drop();
        return;
      case "block":
        this.genStatements(stmt.body);
        return;
      case "if": {
        this.genCondition(stmt.cond);
        w.ifBlock();
        this.depth++;
        this.genStatements(stmt.then);
        if (stmt.els) {
          w.elseBlock();
          this.genStatements(stmt.els);
        }
        this.depth--;
        w.endBlock();
        return;
      }
      case "while":
        this.genWhile(stmt);
        return;
      case "loop":
        this.genLoop(stmt);
        return;
      case "for":
        this.genFor(stmt);
        return;
      case "forIn":
        this.genForIn(stmt);
        return;
      case "return": {
        if (this.currentFunction.returnType === VOID) {
          if (stmt.value) {
            this.genExpr(stmt.value);
            if (stmt.value.type !== VOID) w.drop();
          }
        } else if (stmt.value) {
          this.genExpr(stmt.value);
          this.genConvert(stmt.value.type, this.currentFunction.returnType);
        } else {
          this.genDefault(this.currentFunction.returnType);
        }
        w.returnFromFunction();
        return;
      }
      case "break": {
        const loop = this.loopStack[this.loopStack.length - 1];
        if (!loop) throw new CompileError("break outside of a loop", stmt.line);
        w.br(this.depth - 1 - loop.breakDepth);
        return;
      }
      case "continue": {
        const loop = this.loopStack[this.loopStack.length - 1];
        if (!loop) throw new CompileError("continue outside of a loop", stmt.line);
        w.br(this.depth - 1 - loop.continueDepth);
        return;
      }
      default:
        throw new CompileError(`cannot generate statement '${stmt.kind}'`, stmt.line);
    }
  }
  genWhile(stmt) {
    const w = this.w;
    w.block();
    const breakDepth = this.depth;
    this.depth++;
    w.loop();
    const continueDepth = this.depth;
    this.depth++;
    this.genCondition(stmt.cond);
    w.op(OP.i32_eqz);
    w.brIf(1);
    this.loopStack.push({ breakDepth, continueDepth });
    this.genStatements(stmt.body);
    this.loopStack.pop();
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
  }
  genLoop(stmt) {
    const w = this.w;
    w.block();
    const breakDepth = this.depth;
    this.depth++;
    w.loop();
    const continueDepth = this.depth;
    this.depth++;
    this.loopStack.push({ breakDepth, continueDepth });
    this.genStatements(stmt.body);
    this.loopStack.pop();
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
  }
  genFor(stmt) {
    const w = this.w;
    this.genStatements(stmt.init);
    w.block();
    const breakDepth = this.depth;
    this.depth++;
    w.loop();
    const loopDepth = this.depth;
    this.depth++;
    if (stmt.cond) {
      this.genCondition(stmt.cond);
      w.op(OP.i32_eqz);
      w.brIf(1);
    }
    w.block();
    const continueDepth = this.depth;
    this.depth++;
    this.loopStack.push({ breakDepth, continueDepth });
    this.genStatements(stmt.body);
    this.loopStack.pop();
    this.depth--;
    w.endBlock();
    if (stmt.step) {
      this.genExpr(stmt.step);
      if (stmt.step.type !== VOID) w.drop();
    }
    w.br(this.depth - 1 - loopDepth);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
  }
  genForIn(stmt) {
    const w = this.w;
    const iterableType = stmt.iterable.type;
    const iterTemp = this.tempLocal(iterableType);
    const indexTemp = this.tempLocal(INT);
    const elemIndex = this.allocateLocal(stmt.name, stmt.elemType);
    this.genExpr(stmt.iterable);
    w.localSet(iterTemp);
    w.i32Const(0);
    w.localSet(indexTemp);
    w.block();
    const breakDepth = this.depth;
    this.depth++;
    w.loop();
    const loopDepth = this.depth;
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(iterTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ge_s);
    w.brIf(1);
    if (iterableType === STRING) {
      w.localGet(iterTemp);
      w.localGet(indexTemp);
      w.call(this.helperIndex.get("str_char_at"));
    } else {
      this.genArrayLoad(iterTemp, indexTemp, stmt.elemType);
    }
    w.localSet(elemIndex);
    w.block();
    const continueDepth = this.depth;
    this.depth++;
    this.loopStack.push({ breakDepth, continueDepth });
    this.genStatements(stmt.body);
    this.loopStack.pop();
    this.depth--;
    w.endBlock();
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(this.depth - 1 - loopDepth);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
  }
  genArrayLoad(arrayLocal, indexLocal, elemType) {
    const w = this.w;
    w.localGet(arrayLocal);
    w.localGet(indexLocal);
    if (elemSizeOf(elemType) === 8) {
      w.i32Const(3);
      w.op(OP.i32_shl);
    } else {
      w.i32Const(2);
      w.op(OP.i32_shl);
    }
    w.op(OP.i32_add);
    if (elemType === FLOAT) w.load(OP.f64_load, 3, 8);
    else w.load(OP.i32_load, 2, 8);
  }
  genCondition(node) {
    this.genExpr(node);
    if (node.type === FLOAT) {
      this.w.f64Const(0);
      this.w.op(OP.f64_ne);
    }
  }
  genConvert(from, to) {
    const w = this.w;
    if (from === to) return;
    if (from === INT && to === FLOAT) w.op(OP.f64_convert_i32_s);
    else if (from === BOOL && to === FLOAT) w.op(OP.f64_convert_i32_s);
    else if (from === FLOAT && to === INT) {
      w.byte(0xfc);
      w.uleb(2);
    } else if (from === FLOAT && to === BOOL) {
      w.f64Const(0);
      w.op(OP.f64_ne);
    } else if (to === BOOL && from !== STRING && !isArrayType(from)) {
      w.op(OP.i32_eqz);
      w.op(OP.i32_eqz);
    } else if (from === BOOL && to === INT) {
      return;
    } else if (isArrayType(from) && isArrayType(to)) {
      return;
    } else if (from === STRING && to === STRING) {
      return;
    }
  }
  genExpr(node) {
    switch (node.kind) {
      case "const":
        return this.genConst(node);
      case "var":
        return this.genVar(node);
      case "binary":
        return this.genBinary(node);
      case "logical":
        return this.genLogical(node);
      case "unary":
        return this.genUnary(node);
      case "ternary":
        return this.genTernary(node);
      case "convert":
        this.genExpr(node.expr);
        this.genConvert(node.expr.type, node.type);
        return;
      case "toString":
        return this.genToString(node.expr);
      case "length":
        this.genExpr(node.object);
        this.w.load(OP.i32_load, 2, 0);
        return;
      case "index":
        return this.genIndex(node);
      case "arrayLit":
        return this.genArrayLit(node);
      case "range":
        return this.genRange(node.left, node.right, node.inclusive);
      case "call":
        return this.genCall(node);
      case "builtin":
        return this.genBuiltin(node);
      case "method":
        return this.genMethod(node);
      case "assignExpr":
        this.genAssign(node.target, node.op, node.value, true);
        return;
      case "incDec":
        return this.genIncDec(node);
      default:
        throw new CompileError(`cannot generate expression '${node.kind}'`, node.line);
    }
  }
  genConst(node) {
    const w = this.w;
    if (node.type === FLOAT) w.f64Const(node.value);
    else if (node.type === STRING) w.i32Const(this.stringOffset(node.value));
    else if (node.type === BOOL) w.i32Const(node.value ? 1 : 0);
    else w.i32Const(node.value | 0);
  }
  genVar(node) {
    if (node.global) this.w.globalGet(this.globalIndex.get(node.name));
    else this.w.localGet(this.localIndex(node.name));
  }
  genStoreVar(node) {
    if (node.global) this.w.globalSet(this.globalIndex.get(node.name));
    else this.w.localSet(this.localIndex(node.name));
  }
  genTeeVar(node) {
    if (node.global) {
      const temp = this.tempLocal(node.type);
      this.w.localTee(temp);
      this.w.globalSet(this.globalIndex.get(node.name));
      this.w.localGet(temp);
    } else {
      this.w.localTee(this.localIndex(node.name));
    }
  }
  genLogical(node) {
    const w = this.w;
    const isAnd = node.op === "and" || node.op === "&&";
    const temp = this.tempLocal(node.type);
    this.genExpr(node.left);
    this.genConvert(node.left.type, node.type);
    w.localTee(temp);
    if (node.type === FLOAT) {
      w.f64Const(0);
      w.op(OP.f64_ne);
    }
    if (!isAnd) w.op(OP.i32_eqz);
    w.ifBlock(VALTYPE[wasmTypeOf(node.type)]);
    this.depth++;
    this.genExpr(node.right);
    this.genConvert(node.right.type, node.type);
    w.elseBlock();
    w.localGet(temp);
    this.depth--;
    w.endBlock();
  }
  genTernary(node) {
    const w = this.w;
    this.genCondition(node.cond);
    w.ifBlock(VALTYPE[wasmTypeOf(node.type)]);
    this.depth++;
    this.genExpr(node.then);
    this.genConvert(node.then.type, node.type);
    w.elseBlock();
    this.genExpr(node.els);
    this.genConvert(node.els.type, node.type);
    this.depth--;
    w.endBlock();
  }
  genUnary(node) {
    const w = this.w;
    if (node.op === "!" || node.op === "not") {
      this.genCondition(node.operand);
      w.op(OP.i32_eqz);
      return;
    }
    if (node.op === "+") {
      this.genExpr(node.operand);
      return;
    }
    if (node.op === "-" && isArrayType(node.operand.type)) {
      return this.genNegateArray(node.operand);
    }
    if (node.op === "-") {
      if (node.operand.type === FLOAT) {
        this.genExpr(node.operand);
        w.op(OP.f64_neg);
      } else {
        w.i32Const(0);
        this.genExpr(node.operand);
        w.op(OP.i32_sub);
      }
      return;
    }
    throw new CompileError(`unknown unary operator '${node.op}'`, node.line);
  }
  genNegateArray(operand) {
    const w = this.w;
    const elemType = operand.type.array;
    const srcTemp = this.tempLocal(operand.type);
    const dstTemp = this.tempLocal(operand.type);
    const indexTemp = this.tempLocal(INT);
    const lenTemp = this.tempLocal(INT);
    this.genExpr(operand);
    w.localSet(srcTemp);
    w.localGet(srcTemp);
    w.load(OP.i32_load, 2, 0);
    w.localTee(lenTemp);
    w.i32Const(elemSizeOf(elemType));
    w.op(OP.i32_mul);
    w.i32Const(8);
    w.op(OP.i32_add);
    w.call(this.helperIndex.get("alloc"));
    w.localSet(dstTemp);
    w.localGet(dstTemp);
    w.localGet(lenTemp);
    w.store(OP.i32_store, 2, 0);
    w.localGet(dstTemp);
    w.localGet(lenTemp);
    w.store(OP.i32_store, 2, 4);
    w.i32Const(0);
    w.localSet(indexTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(lenTemp);
    w.op(OP.i32_ge_s);
    w.brIf(1);
    w.localGet(dstTemp);
    w.localGet(indexTemp);
    w.i32Const(elemSizeOf(elemType) === 8 ? 3 : 2);
    w.op(OP.i32_shl);
    w.op(OP.i32_add);
    if (elemType === FLOAT) {
      this.genArrayLoad(srcTemp, indexTemp, elemType);
      w.op(OP.f64_neg);
      w.store(OP.f64_store, 3, 8);
    } else {
      w.i32Const(0);
      this.genArrayLoad(srcTemp, indexTemp, elemType);
      w.op(OP.i32_sub);
      w.store(OP.i32_store, 2, 8);
    }
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    w.localGet(dstTemp);
  }
  genBinary(node) {
    const w = this.w;
    const { op, left, right } = node;
    if (op === "+" && node.type === STRING) {
      this.genToString(left);
      this.genToString(right);
      w.call(this.helperIndex.get("str_concat"));
      return;
    }
    if (op === "+" && isArrayType(node.type)) {
      this.genExpr(left);
      this.genExpr(right);
      w.i32Const(elemSizeOf(node.type.array));
      w.call(this.helperIndex.get("array_concat"));
      return;
    }
    if (op === "*" && left.type === STRING) {
      this.genExpr(left);
      this.genExpr(right);
      this.genConvert(right.type, INT);
      w.call(this.helperIndex.get("str_repeat"));
      return;
    }
    if (op === "in" || op === "not in") {
      this.genIn(node);
      if (op === "not in") w.op(OP.i32_eqz);
      return;
    }
    if (["==", "!=", "<", ">", "<=", ">="].includes(op)) {
      return this.genComparison(node);
    }
    if (["<<", ">>", "&", "|", "^"].includes(op)) {
      this.genExpr(left);
      this.genConvert(left.type, INT);
      this.genExpr(right);
      this.genConvert(right.type, INT);
      const opcode = { "<<": OP.i32_shl, ">>": OP.i32_shr_s, "&": OP.i32_and, "|": OP.i32_or, "^": OP.i32_xor }[op];
      w.op(opcode);
      return;
    }
    const floatMath = node.type === FLOAT;
    this.genExpr(left);
    this.genConvert(left.type, floatMath ? FLOAT : INT);
    this.genExpr(right);
    this.genConvert(right.type, floatMath ? FLOAT : INT);
    if (floatMath) {
      const opcode = { "+": OP.f64_add, "-": OP.f64_sub, "*": OP.f64_mul, "/": OP.f64_div }[op];
      if (op === "%") {
        const aTemp = this.tempLocal(FLOAT);
        const bTemp = this.tempLocal(FLOAT);
        w.localSet(bTemp);
        w.localTee(aTemp);
        w.localGet(aTemp);
        w.localGet(bTemp);
        w.op(OP.f64_div);
        w.op(OP.f64_trunc);
        w.localGet(bTemp);
        w.op(OP.f64_mul);
        w.op(OP.f64_sub);
        return;
      }
      w.op(opcode);
      return;
    }
    const opcode = { "+": OP.i32_add, "-": OP.i32_sub, "*": OP.i32_mul, "%": OP.i32_rem_s }[op];
    if (opcode === undefined) throw new CompileError(`unknown operator '${op}'`, node.line);
    w.op(opcode);
  }
  genComparison(node) {
    const w = this.w;
    const { op, left, right } = node;
    if (left.type === STRING && right.type === STRING) {
      this.genExpr(left);
      this.genExpr(right);
      if (op === "==") {
        w.call(this.helperIndex.get("str_eq"));
        return;
      }
      if (op === "!=") {
        w.call(this.helperIndex.get("str_eq"));
        w.op(OP.i32_eqz);
        return;
      }
      w.call(this.helperIndex.get("str_cmp"));
      w.i32Const(0);
      const opcode = { "<": OP.i32_lt_s, ">": OP.i32_gt_s, "<=": OP.i32_le_s, ">=": OP.i32_ge_s }[op];
      w.op(opcode);
      return;
    }
    if (isArrayType(left.type) && isArrayType(right.type)) {
      this.genArrayEq(left, right);
      if (op === "!=") w.op(OP.i32_eqz);
      return;
    }
    const floatCompare = left.type === FLOAT || right.type === FLOAT;
    this.genExpr(left);
    this.genConvert(left.type, floatCompare ? FLOAT : INT);
    this.genExpr(right);
    this.genConvert(right.type, floatCompare ? FLOAT : INT);
    if (floatCompare) {
      const opcode = {
        "==": OP.f64_eq, "!=": OP.f64_ne, "<": OP.f64_lt,
        ">": OP.f64_gt, "<=": OP.f64_le, ">=": OP.f64_ge,
      }[op];
      w.op(opcode);
    } else {
      const opcode = {
        "==": OP.i32_eq, "!=": OP.i32_ne, "<": OP.i32_lt_s,
        ">": OP.i32_gt_s, "<=": OP.i32_le_s, ">=": OP.i32_ge_s,
      }[op];
      w.op(opcode);
    }
  }
  genArrayEq(left, right) {
    const w = this.w;
    const elemType = left.type.array;
    const aTemp = this.tempLocal(left.type);
    const bTemp = this.tempLocal(right.type);
    const indexTemp = this.tempLocal(INT);
    const resultTemp = this.tempLocal(BOOL);
    this.genExpr(left);
    w.localSet(aTemp);
    this.genExpr(right);
    w.localSet(bTemp);
    w.i32Const(1);
    w.localSet(resultTemp);
    w.localGet(aTemp);
    w.load(OP.i32_load, 2, 0);
    w.localGet(bTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ne);
    w.ifBlock();
    w.i32Const(0);
    w.localSet(resultTemp);
    w.endBlock();
    w.i32Const(0);
    w.localSet(indexTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(aTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ge_s);
    w.localGet(resultTemp);
    w.op(OP.i32_eqz);
    w.op(OP.i32_or);
    w.brIf(1);
    this.genArrayLoad(aTemp, indexTemp, elemType);
    this.genArrayLoad(bTemp, indexTemp, elemType);
    if (elemType === STRING || isArrayType(elemType)) {
      if (elemType === STRING) w.call(this.helperIndex.get("str_eq"));
      else {
        w.drop();
        w.drop();
        w.i32Const(1);
      }
    } else if (elemType === FLOAT) {
      w.op(OP.f64_eq);
    } else {
      w.op(OP.i32_eq);
    }
    w.localSet(resultTemp);
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    w.localGet(resultTemp);
  }
  genIn(node) {
    const w = this.w;
    if (node.right.type === STRING) {
      this.genExpr(node.right);
      this.genToString(node.left);
      w.call(this.helperIndex.get("str_index_of"));
      w.i32Const(0);
      w.op(OP.i32_ge_s);
      return;
    }
    const elemType = node.right.type.array;
    const arrayTemp = this.tempLocal(node.right.type);
    const needleTemp = this.tempLocal(elemType);
    const indexTemp = this.tempLocal(INT);
    const foundTemp = this.tempLocal(BOOL);
    this.genExpr(node.right);
    w.localSet(arrayTemp);
    this.genExpr(node.left);
    this.genConvert(node.left.type, elemType);
    w.localSet(needleTemp);
    w.i32Const(0);
    w.localSet(indexTemp);
    w.i32Const(0);
    w.localSet(foundTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ge_s);
    w.localGet(foundTemp);
    w.op(OP.i32_or);
    w.brIf(1);
    this.genArrayLoad(arrayTemp, indexTemp, elemType);
    w.localGet(needleTemp);
    if (elemType === STRING) w.call(this.helperIndex.get("str_eq"));
    else if (elemType === FLOAT) w.op(OP.f64_eq);
    else w.op(OP.i32_eq);
    w.localSet(foundTemp);
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    w.localGet(foundTemp);
  }
  genIndex(node) {
    const w = this.w;
    if (node.objectType === STRING) {
      this.genExpr(node.object);
      this.genExpr(node.index);
      this.genConvert(node.index.type, INT);
      w.call(this.helperIndex.get("str_char_at"));
      return;
    }
    const arrayTemp = this.tempLocal(node.objectType);
    const indexTemp = this.tempLocal(INT);
    this.genExpr(node.object);
    w.localSet(arrayTemp);
    this.genExpr(node.index);
    this.genConvert(node.index.type, INT);
    w.localSet(indexTemp);
    this.genBoundsCheck(arrayTemp, indexTemp);
    this.genArrayLoad(arrayTemp, indexTemp, node.type);
  }
  genBoundsCheck(arrayTemp, indexTemp) {
    const w = this.w;
    w.localGet(indexTemp);
    w.i32Const(0);
    w.op(OP.i32_lt_s);
    w.localGet(indexTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ge_s);
    w.op(OP.i32_or);
    w.ifBlock();
    w.unreachable();
    w.endBlock();
  }
  genArrayLit(node) {
    const w = this.w;
    const elemType = node.elemType;
    const size = elemSizeOf(elemType);
    const arrayTemp = this.tempLocal(node.type);
    const lengthTemp = this.tempLocal(INT);
    const offsetTemp = this.tempLocal(INT);
    const spreadTemps = node.elements.map((el) => {
      if (!el.spread) return null;
      const temp = this.tempLocal(el.value.type);
      this.genExpr(el.value);
      w.localSet(temp);
      return temp;
    });
    w.i32Const(0);
    node.elements.forEach((el, i) => {
      if (el.spread) {
        w.localGet(spreadTemps[i]);
        w.load(OP.i32_load, 2, 0);
      } else {
        w.i32Const(1);
      }
      w.op(OP.i32_add);
    });
    w.localSet(lengthTemp);
    w.localGet(lengthTemp);
    w.i32Const(size);
    w.op(OP.i32_mul);
    w.i32Const(8);
    w.op(OP.i32_add);
    w.call(this.helperIndex.get("alloc"));
    w.localSet(arrayTemp);
    w.localGet(arrayTemp);
    w.localGet(lengthTemp);
    w.store(OP.i32_store, 2, 0);
    w.localGet(arrayTemp);
    w.localGet(lengthTemp);
    w.store(OP.i32_store, 2, 4);
    w.i32Const(0);
    w.localSet(offsetTemp);
    node.elements.forEach((el, i) => {
      if (el.spread) {
        w.localGet(arrayTemp);
        w.i32Const(8);
        w.op(OP.i32_add);
        w.localGet(offsetTemp);
        w.i32Const(size);
        w.op(OP.i32_mul);
        w.op(OP.i32_add);
        w.localGet(spreadTemps[i]);
        w.i32Const(8);
        w.op(OP.i32_add);
        w.localGet(spreadTemps[i]);
        w.load(OP.i32_load, 2, 0);
        w.i32Const(size);
        w.op(OP.i32_mul);
        w.call(this.helperIndex.get("memcpy"));
        w.localGet(offsetTemp);
        w.localGet(spreadTemps[i]);
        w.load(OP.i32_load, 2, 0);
        w.op(OP.i32_add);
        w.localSet(offsetTemp);
      } else {
        w.localGet(arrayTemp);
        w.localGet(offsetTemp);
        w.i32Const(size === 8 ? 3 : 2);
        w.op(OP.i32_shl);
        w.op(OP.i32_add);
        this.genExpr(el.value);
        this.genConvert(el.value.type, elemType);
        if (elemType === FLOAT) w.store(OP.f64_store, 3, 8);
        else w.store(OP.i32_store, 2, 8);
        w.localGet(offsetTemp);
        w.i32Const(1);
        w.op(OP.i32_add);
        w.localSet(offsetTemp);
      }
    });
    w.localGet(arrayTemp);
  }
  genRange(left, right, inclusive) {
    const w = this.w;
    const loTemp = this.tempLocal(INT);
    const hiTemp = this.tempLocal(INT);
    const countTemp = this.tempLocal(INT);
    const arrayTemp = this.tempLocal({ array: INT });
    const indexTemp = this.tempLocal(INT);
    this.genExpr(left);
    this.genConvert(left.type, INT);
    w.localSet(loTemp);
    this.genExpr(right);
    this.genConvert(right.type, INT);
    w.localSet(hiTemp);
    w.localGet(hiTemp);
    w.localGet(loTemp);
    w.op(OP.i32_sub);
    if (inclusive) {
      w.i32Const(1);
      w.op(OP.i32_add);
    }
    w.localSet(countTemp);
    w.localGet(countTemp);
    w.i32Const(0);
    w.op(OP.i32_lt_s);
    w.ifBlock();
    w.i32Const(0);
    w.localSet(countTemp);
    w.endBlock();
    w.localGet(countTemp);
    w.i32Const(4);
    w.op(OP.i32_mul);
    w.i32Const(8);
    w.op(OP.i32_add);
    w.call(this.helperIndex.get("alloc"));
    w.localSet(arrayTemp);
    w.localGet(arrayTemp);
    w.localGet(countTemp);
    w.store(OP.i32_store, 2, 0);
    w.localGet(arrayTemp);
    w.localGet(countTemp);
    w.store(OP.i32_store, 2, 4);
    w.i32Const(0);
    w.localSet(indexTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(countTemp);
    w.op(OP.i32_ge_s);
    w.brIf(1);
    w.localGet(arrayTemp);
    w.localGet(indexTemp);
    w.i32Const(2);
    w.op(OP.i32_shl);
    w.op(OP.i32_add);
    w.localGet(loTemp);
    w.localGet(indexTemp);
    w.op(OP.i32_add);
    w.store(OP.i32_store, 2, 8);
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    w.localGet(arrayTemp);
  }
  genAssign(target, op, value, leaveValue) {
    const w = this.w;
    if (target.kind === "var") {
      if (op === "=") {
        this.genExpr(value);
        this.genConvert(value.type, target.type);
      } else {
        this.genCompoundValue(target, op, value);
      }
      if (leaveValue) this.genTeeVar(target);
      else this.genStoreVar(target);
      return;
    }
    if (target.kind === "index") {
      const elemType = target.type;
      const arrayTemp = this.tempLocal(target.objectType);
      const indexTemp = this.tempLocal(INT);
      const valueTemp = this.tempLocal(elemType);
      this.genExpr(target.object);
      w.localSet(arrayTemp);
      this.genExpr(target.index);
      this.genConvert(target.index.type, INT);
      w.localSet(indexTemp);
      this.genBoundsCheck(arrayTemp, indexTemp);
      if (op === "=") {
        this.genExpr(value);
        this.genConvert(value.type, elemType);
      } else {
        const current = { kind: "indexLoadTemp", arrayTemp, indexTemp, type: elemType };
        this.genCompoundFrom(current, op, value, elemType);
      }
      w.localSet(valueTemp);
      w.localGet(arrayTemp);
      w.localGet(indexTemp);
      w.i32Const(elemSizeOf(elemType) === 8 ? 3 : 2);
      w.op(OP.i32_shl);
      w.op(OP.i32_add);
      w.localGet(valueTemp);
      if (elemType === FLOAT) w.store(OP.f64_store, 3, 8);
      else w.store(OP.i32_store, 2, 8);
      if (leaveValue) w.localGet(valueTemp);
      return;
    }
    throw new CompileError("unsupported assignment target", target.line);
  }
  genCompoundValue(target, op, value) {
    const binaryOp = op.slice(0, -1);
    const synthetic = {
      kind: "binary", op: binaryOp, left: target, right: value,
      type: target.type === FLOAT || value.type === FLOAT || binaryOp === "/" ? FLOAT : target.type,
      leftType: target.type, rightType: value.type, line: value.line,
    };
    if (target.type === STRING && binaryOp === "+") synthetic.type = STRING;
    if (isArrayType(target.type) && binaryOp === "+") synthetic.type = target.type;
    this.genBinary(synthetic);
    this.genConvert(synthetic.type, target.type);
  }
  genCompoundFrom(current, op, value, elemType) {
    const w = this.w;
    const binaryOp = op.slice(0, -1);
    if (elemType === STRING && binaryOp === "+") {
      this.genArrayLoad(current.arrayTemp, current.indexTemp, elemType);
      this.genToString(value);
      w.call(this.helperIndex.get("str_concat"));
      return;
    }
    const floatMath = elemType === FLOAT || value.type === FLOAT || binaryOp === "/";
    this.genArrayLoad(current.arrayTemp, current.indexTemp, elemType);
    this.genConvert(elemType, floatMath ? FLOAT : INT);
    this.genExpr(value);
    this.genConvert(value.type, floatMath ? FLOAT : INT);
    if (floatMath) {
      const opcode = { "+": OP.f64_add, "-": OP.f64_sub, "*": OP.f64_mul, "/": OP.f64_div }[binaryOp];
      w.op(opcode);
    } else if (["<<", ">>", "&", "|", "^"].includes(binaryOp)) {
      const opcode = { "<<": OP.i32_shl, ">>": OP.i32_shr_s, "&": OP.i32_and, "|": OP.i32_or, "^": OP.i32_xor }[binaryOp];
      w.op(opcode);
    } else {
      const opcode = { "+": OP.i32_add, "-": OP.i32_sub, "*": OP.i32_mul, "%": OP.i32_rem_s }[binaryOp];
      w.op(opcode);
    }
    this.genConvert(floatMath ? FLOAT : INT, elemType);
  }
  genIncDec(node) {
    const w = this.w;
    const target = node.target;
    const delta = node.op === "++" ? 1 : -1;
    if (target.kind === "var") {
      const temp = this.tempLocal(target.type);
      this.genVar(target);
      w.localSet(temp);
      w.localGet(temp);
      if (target.type === FLOAT) {
        w.f64Const(delta);
        w.op(OP.f64_add);
      } else {
        w.i32Const(delta);
        w.op(OP.i32_add);
      }
      this.genStoreVar(target);
      w.localGet(temp);
      if (node.prefix) {
        w.drop();
        this.genVar(target);
      }
      return;
    }
    const arrayTemp = this.tempLocal(target.objectType);
    const indexTemp = this.tempLocal(INT);
    const oldTemp = this.tempLocal(target.type);
    this.genExpr(target.object);
    w.localSet(arrayTemp);
    this.genExpr(target.index);
    this.genConvert(target.index.type, INT);
    w.localSet(indexTemp);
    this.genBoundsCheck(arrayTemp, indexTemp);
    this.genArrayLoad(arrayTemp, indexTemp, target.type);
    w.localSet(oldTemp);
    w.localGet(arrayTemp);
    w.localGet(indexTemp);
    w.i32Const(elemSizeOf(target.type) === 8 ? 3 : 2);
    w.op(OP.i32_shl);
    w.op(OP.i32_add);
    w.localGet(oldTemp);
    if (target.type === FLOAT) {
      w.f64Const(delta);
      w.op(OP.f64_add);
      w.store(OP.f64_store, 3, 8);
    } else {
      w.i32Const(delta);
      w.op(OP.i32_add);
      w.store(OP.i32_store, 2, 8);
    }
    if (node.prefix) this.genArrayLoad(arrayTemp, indexTemp, target.type);
    else w.localGet(oldTemp);
  }
  genCall(node) {
    const w = this.w;
    const callee = this.module.functions.find((f) => f.name === node.name);
    if (!callee) throw new CompileError(`call to unknown function '${node.name}'`, node.line);
    callee.params.forEach((param, i) => {
      const arg = node.args[i];
      if (arg) {
        this.genExpr(arg);
        this.genConvert(arg.type, param.type);
      } else if (param.def) {
        const def = this.substituteDefaults(cloneIR(param.def), callee, node);
        this.genExpr(def);
        this.genConvert(def.type, param.type);
      } else {
        this.genDefault(param.type);
      }
    });
    w.call(this.functionIndex.get(node.name));
  }
  substituteDefaults(def, callee, callNode) {
    const rewrite = (n) => {
      if (!n || typeof n !== "object") return n;
      if (n.kind === "var" && !n.global) {
        const paramIndex = callee.params.findIndex((p) => p.name === n.name);
        if (paramIndex >= 0 && callNode.args[paramIndex]) return cloneIR(callNode.args[paramIndex]);
      }
      for (const key of Object.keys(n)) {
        const value = n[key];
        if (Array.isArray(value)) n[key] = value.map(rewrite);
        else if (value && typeof value === "object" && value.kind) n[key] = rewrite(value);
      }
      return n;
    };
    return rewrite(def);
  }
  genToString(node) {
    const w = this.w;
    if (node.type === STRING) {
      this.genExpr(node);
      return;
    }
    if (node.type === FLOAT) {
      this.genExpr(node);
      w.call(this.helperIndex.get("float_to_str"));
      return;
    }
    if (node.type === BOOL) {
      this.genExpr(node);
      w.ifBlock(VALTYPE.i32);
      this.depth++;
      w.i32Const(this.stringOffset("true"));
      w.elseBlock();
      w.i32Const(this.stringOffset("false"));
      this.depth--;
      w.endBlock();
      return;
    }
    if (isArrayType(node.type)) {
      return this.genArrayToString(node);
    }
    this.genExpr(node);
    this.genConvert(node.type, INT);
    w.call(this.helperIndex.get("int_to_str"));
  }
  genArrayToString(node) {
    const w = this.w;
    const elemType = node.type.array;
    const arrayTemp = this.tempLocal(node.type);
    const resultTemp = this.tempLocal(STRING);
    const indexTemp = this.tempLocal(INT);
    if (node.tempLocal !== undefined) w.localGet(node.tempLocal);
    else this.genExpr(node);
    w.localSet(arrayTemp);
    w.i32Const(this.stringOffset("["));
    w.localSet(resultTemp);
    w.i32Const(0);
    w.localSet(indexTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ge_s);
    w.brIf(1);
    w.localGet(indexTemp);
    w.ifBlock();
    w.localGet(resultTemp);
    w.i32Const(this.stringOffset(", "));
    w.call(this.helperIndex.get("str_concat"));
    w.localSet(resultTemp);
    w.endBlock();
    w.localGet(resultTemp);
    this.genArrayLoad(arrayTemp, indexTemp, elemType);
    this.genValueToStringFromStack(elemType);
    w.call(this.helperIndex.get("str_concat"));
    w.localSet(resultTemp);
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    w.localGet(resultTemp);
    w.i32Const(this.stringOffset("]"));
    w.call(this.helperIndex.get("str_concat"));
  }
  genValueToStringFromStack(type) {
    const w = this.w;
    if (type === STRING) return;
    if (type === FLOAT) {
      w.call(this.helperIndex.get("float_to_str"));
      return;
    }
    if (type === BOOL) {
      w.ifBlock(VALTYPE.i32);
      this.depth++;
      w.i32Const(this.stringOffset("true"));
      w.elseBlock();
      w.i32Const(this.stringOffset("false"));
      this.depth--;
      w.endBlock();
      return;
    }
    if (isArrayType(type)) {
      const temp = this.tempLocal(type);
      w.localSet(temp);
      this.genArrayToString({ kind: "var", name: null, type, tempLocal: temp });
      return;
    }
    w.call(this.helperIndex.get("int_to_str"));
  }
  genPrintValue(node) {
    const w = this.w;
    if (isArrayType(node.type)) {
      const arrayTemp = this.tempLocal(node.type);
      const indexTemp = this.tempLocal(INT);
      if (node.tempLocal !== undefined) w.localGet(node.tempLocal);
      else this.genExpr(node);
      w.localSet(arrayTemp);
      w.i32Const(91);
      w.call(this.importIndex.get("print_char"));
      w.i32Const(0);
      w.localSet(indexTemp);
      w.block();
      this.depth++;
      w.loop();
      this.depth++;
      w.localGet(indexTemp);
      w.localGet(arrayTemp);
      w.load(OP.i32_load, 2, 0);
      w.op(OP.i32_ge_s);
      w.brIf(1);
      w.localGet(indexTemp);
      w.ifBlock();
      w.i32Const(this.stringOffset(", "));
      w.call(this.importIndex.get("print_str"));
      w.endBlock();
      this.genArrayLoad(arrayTemp, indexTemp, node.type.array);
      this.genPrintStackValue(node.type.array);
      w.localGet(indexTemp);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.localSet(indexTemp);
      w.br(0);
      this.depth--;
      w.endBlock();
      this.depth--;
      w.endBlock();
      w.i32Const(93);
      w.call(this.importIndex.get("print_char"));
      return;
    }
    this.genExpr(node);
    this.genPrintStackValue(node.type);
  }
  genPrintStackValue(type) {
    const w = this.w;
    if (type === FLOAT) w.call(this.importIndex.get("print_f64"));
    else if (type === BOOL) w.call(this.importIndex.get("print_bool"));
    else if (type === STRING) w.call(this.importIndex.get("print_str"));
    else if (isArrayType(type)) {
      const temp = this.tempLocal(type);
      w.localSet(temp);
      this.genPrintValue({ kind: "var", name: null, type, tempLocal: temp });
    } else w.call(this.importIndex.get("print_i32"));
  }
  genBuiltin(node) {
    const w = this.w;
    const args = node.args;
    switch (node.name) {
      case "print": {
        args.forEach((arg, i) => {
          if (i > 0) w.call(this.importIndex.get("print_space"));
          this.genPrintValue(arg);
        });
        w.call(this.importIndex.get("print_newline"));
        return;
      }
      case "beep": {
        if (args[0]) {
          this.genExpr(args[0]);
          this.genConvert(args[0].type, INT);
        } else w.i32Const(880);
        if (args[1]) {
          this.genExpr(args[1]);
          this.genConvert(args[1].type, INT);
        } else w.i32Const(100);
        w.call(this.importIndex.get("beep"));
        return;
      }
      case "len":
        this.genExpr(args[0]);
        w.load(OP.i32_load, 2, 0);
        return;
      case "push":
        return this.genPush(args[0], args.slice(1));
      case "pop":
        return this.genPop(args[0], node.type);
      case "str":
        this.genToString(args[0]);
        return;
      case "int":
        if (args[0].type === STRING) {
          this.genExpr(args[0]);
          w.call(this.importIndex.get("parse_i32"));
        } else {
          this.genExpr(args[0]);
          this.genConvert(args[0].type, INT);
        }
        return;
      case "float":
        if (args[0].type === STRING) {
          this.genExpr(args[0]);
          w.call(this.importIndex.get("parse_f64"));
        } else {
          this.genExpr(args[0]);
          this.genConvert(args[0].type, FLOAT);
        }
        return;
      case "abs":
        if (node.type === FLOAT) {
          this.genExpr(args[0]);
          this.genConvert(args[0].type, FLOAT);
          w.op(OP.f64_abs);
        } else {
          const temp = this.tempLocal(INT);
          this.genExpr(args[0]);
          this.genConvert(args[0].type, INT);
          w.localTee(temp);
          w.i32Const(0);
          w.op(OP.i32_lt_s);
          w.ifBlock(VALTYPE.i32);
          this.depth++;
          w.i32Const(0);
          w.localGet(temp);
          w.op(OP.i32_sub);
          w.elseBlock();
          w.localGet(temp);
          this.depth--;
          w.endBlock();
        }
        return;
      case "floor":
      case "ceil":
      case "round": {
        this.genExpr(args[0]);
        this.genConvert(args[0].type, FLOAT);
        const opcode = { floor: OP.f64_floor, ceil: OP.f64_ceil, round: OP.f64_nearest }[node.name];
        w.op(opcode);
        this.genConvert(FLOAT, INT);
        return;
      }
      case "sqrt":
        this.genExpr(args[0]);
        this.genConvert(args[0].type, FLOAT);
        w.op(OP.f64_sqrt);
        return;
      case "pow":
        this.genExpr(args[0]);
        this.genConvert(args[0].type, FLOAT);
        this.genExpr(args[1]);
        this.genConvert(args[1].type, FLOAT);
        w.call(this.importIndex.get("pow_f64"));
        return;
      case "min":
      case "max":
        return this.genMinMax(node);
      case "range": {
        const zero = { kind: "const", value: 0, type: INT };
        if (args.length === 1) return this.genRange(zero, args[0], false);
        return this.genRange(args[0], args[1], false);
      }
      case "random":
        return this.genRandom(args);
      case "type": {
        const label = isArrayType(args[0].type) ? "array" : args[0].type;
        w.i32Const(this.stringOffset(FIXED_STRINGS.includes(label) ? label : "int"));
        return;
      }
      case "chr":
        this.genExpr(args[0]);
        this.genConvert(args[0].type, INT);
        w.call(this.helperIndex.get("chr"));
        return;
      case "ord":
        this.genExpr(args[0]);
        w.load(OP.i32_load8_u, 0, 4);
        return;
      default:
        throw new CompileError(`unsupported builtin '${node.name}'`, node.line);
    }
  }
  genMinMax(node) {
    const w = this.w;
    const isMin = node.name === "min";
    const resultTemp = this.tempLocal(node.type);
    this.genExpr(node.args[0]);
    this.genConvert(node.args[0].type, node.type);
    w.localSet(resultTemp);
    for (const arg of node.args.slice(1)) {
      this.genExpr(arg);
      this.genConvert(arg.type, node.type);
      if (node.type === FLOAT) {
        w.localGet(resultTemp);
        w.op(isMin ? OP.f64_min : OP.f64_max);
      }
      else {
        const argTemp = this.tempLocal(INT);
        w.localSet(argTemp);
        w.localGet(resultTemp);
        w.localGet(argTemp);
        w.op(isMin ? OP.i32_lt_s : OP.i32_gt_s);
        w.ifBlock(VALTYPE.i32);
        this.depth++;
        w.localGet(resultTemp);
        w.elseBlock();
        w.localGet(argTemp);
        this.depth--;
        w.endBlock();
      }
      w.localSet(resultTemp);
    }
    w.localGet(resultTemp);
  }
  genRandom(args) {
    const w = this.w;
    if (args.length === 0) {
      w.call(this.importIndex.get("random_f64"));
      return;
    }
    if (args.length === 1) {
      w.call(this.importIndex.get("random_f64"));
      this.genExpr(args[0]);
      this.genConvert(args[0].type, FLOAT);
      w.op(OP.f64_mul);
      this.genConvert(FLOAT, INT);
      return;
    }
    const loTemp = this.tempLocal(INT);
    this.genExpr(args[0]);
    this.genConvert(args[0].type, INT);
    w.localTee(loTemp);
    w.call(this.importIndex.get("random_f64"));
    this.genExpr(args[1]);
    this.genConvert(args[1].type, INT);
    w.localGet(loTemp);
    w.op(OP.i32_sub);
    w.i32Const(1);
    w.op(OP.i32_add);
    this.genConvert(INT, FLOAT);
    w.op(OP.f64_mul);
    this.genConvert(FLOAT, INT);
    w.op(OP.i32_add);
  }
  genPush(arrayNode, valueNodes) {
    const w = this.w;
    const elemType = arrayNode.type.array;
    const arrayTemp = this.tempLocal(arrayNode.type);
    this.genExpr(arrayNode);
    w.localSet(arrayTemp);
    for (const value of valueNodes) {
      w.localGet(arrayTemp);
      w.load(OP.i32_load, 2, 0);
      w.localGet(arrayTemp);
      w.load(OP.i32_load, 2, 4);
      w.op(OP.i32_ge_s);
      w.ifBlock();
      this.depth++;
      w.localGet(arrayTemp);
      w.i32Const(elemSizeOf(elemType));
      w.call(this.helperIndex.get("array_grow"));
      w.localSet(arrayTemp);
      this.depth--;
      w.endBlock();
      w.localGet(arrayTemp);
      w.localGet(arrayTemp);
      w.load(OP.i32_load, 2, 0);
      w.i32Const(elemSizeOf(elemType) === 8 ? 3 : 2);
      w.op(OP.i32_shl);
      w.op(OP.i32_add);
      this.genExpr(value);
      this.genConvert(value.type, elemType);
      if (elemType === FLOAT) w.store(OP.f64_store, 3, 8);
      else w.store(OP.i32_store, 2, 8);
      w.localGet(arrayTemp);
      w.localGet(arrayTemp);
      w.load(OP.i32_load, 2, 0);
      w.i32Const(1);
      w.op(OP.i32_add);
      w.store(OP.i32_store, 2, 0);
    }
    if (arrayNode.kind === "var") {
      w.localGet(arrayTemp);
      this.genStoreVar(arrayNode);
    }
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
  }
  genPop(arrayNode, elemType) {
    const w = this.w;
    const arrayTemp = this.tempLocal(arrayNode.type);
    const resultTemp = this.tempLocal(elemType);
    this.genExpr(arrayNode);
    w.localSet(arrayTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_eqz);
    w.ifBlock();
    this.depth++;
    this.genDefault(elemType);
    w.localSet(resultTemp);
    w.elseBlock();
    w.localGet(arrayTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.i32Const(1);
    w.op(OP.i32_sub);
    w.store(OP.i32_store, 2, 0);
    w.localGet(arrayTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.i32Const(elemSizeOf(elemType) === 8 ? 3 : 2);
    w.op(OP.i32_shl);
    w.op(OP.i32_add);
    if (elemType === FLOAT) w.load(OP.f64_load, 3, 8);
    else w.load(OP.i32_load, 2, 8);
    w.localSet(resultTemp);
    this.depth--;
    w.endBlock();
    w.localGet(resultTemp);
  }
  genMethod(node) {
    const w = this.w;
    const method = node.method;
    if (method === "length" || method === "len") {
      this.genExpr(node.object);
      w.load(OP.i32_load, 2, 0);
      return;
    }
    if (isArrayType(node.objectType)) {
      switch (method) {
        case "push":
        case "push_back":
          return this.genPush(node.object, node.args);
        case "pop":
        case "pop_back":
          return this.genPop(node.object, node.type);
        case "includes":
        case "contains":
        case "index_of":
        case "indexOf":
          return this.genArraySearch(node);
        case "reverse":
          return this.genReverse(node);
        case "join":
          return this.genJoin(node);
        default:
          throw new CompileError(`unsupported array method '.${method}'`, node.line);
      }
    }
    if (node.objectType === STRING) {
      switch (method) {
        case "includes":
        case "contains":
          this.genExpr(node.object);
          this.genToString(node.args[0]);
          w.call(this.helperIndex.get("str_index_of"));
          w.i32Const(0);
          w.op(OP.i32_ge_s);
          return;
        case "index_of":
        case "indexOf":
          this.genExpr(node.object);
          this.genToString(node.args[0]);
          w.call(this.helperIndex.get("str_index_of"));
          return;
        case "upper":
          this.genExpr(node.object);
          w.i32Const(1);
          w.call(this.helperIndex.get("str_transform"));
          return;
        case "lower":
          this.genExpr(node.object);
          w.i32Const(0);
          w.call(this.helperIndex.get("str_transform"));
          return;
        case "trim":
          this.genExpr(node.object);
          w.call(this.helperIndex.get("str_trim"));
          return;
        default:
          throw new CompileError(`unsupported string method '.${method}'`, node.line);
      }
    }
    throw new CompileError(`method '.${method}' on ${typeToString(node.objectType)}`, node.line);
  }
  genArraySearch(node) {
    const w = this.w;
    const elemType = node.objectType.array;
    const arrayTemp = this.tempLocal(node.objectType);
    const needleTemp = this.tempLocal(elemType);
    const indexTemp = this.tempLocal(INT);
    const resultTemp = this.tempLocal(INT);
    this.genExpr(node.object);
    w.localSet(arrayTemp);
    this.genExpr(node.args[0]);
    this.genConvert(node.args[0].type, elemType);
    w.localSet(needleTemp);
    w.i32Const(0);
    w.localSet(indexTemp);
    w.i32Const(-1);
    w.localSet(resultTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ge_s);
    w.localGet(resultTemp);
    w.i32Const(0);
    w.op(OP.i32_ge_s);
    w.op(OP.i32_or);
    w.brIf(1);
    this.genArrayLoad(arrayTemp, indexTemp, elemType);
    w.localGet(needleTemp);
    if (elemType === STRING) w.call(this.helperIndex.get("str_eq"));
    else if (elemType === FLOAT) w.op(OP.f64_eq);
    else w.op(OP.i32_eq);
    w.ifBlock();
    w.localGet(indexTemp);
    w.localSet(resultTemp);
    w.endBlock();
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    if (node.method === "includes" || node.method === "contains") {
      w.localGet(resultTemp);
      w.i32Const(0);
      w.op(OP.i32_ge_s);
    } else {
      w.localGet(resultTemp);
    }
  }
  genReverse(node) {
    const w = this.w;
    const elemType = node.objectType.array;
    const arrayTemp = this.tempLocal(node.objectType);
    const leftTemp = this.tempLocal(INT);
    const rightTemp = this.tempLocal(INT);
    const swapTemp = this.tempLocal(elemType);
    this.genExpr(node.object);
    w.localSet(arrayTemp);
    w.i32Const(0);
    w.localSet(leftTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.i32Const(1);
    w.op(OP.i32_sub);
    w.localSet(rightTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(leftTemp);
    w.localGet(rightTemp);
    w.op(OP.i32_ge_s);
    w.brIf(1);
    this.genArrayLoad(arrayTemp, leftTemp, elemType);
    w.localSet(swapTemp);
    w.localGet(arrayTemp);
    w.localGet(leftTemp);
    w.i32Const(elemSizeOf(elemType) === 8 ? 3 : 2);
    w.op(OP.i32_shl);
    w.op(OP.i32_add);
    this.genArrayLoad(arrayTemp, rightTemp, elemType);
    if (elemType === FLOAT) w.store(OP.f64_store, 3, 8);
    else w.store(OP.i32_store, 2, 8);
    w.localGet(arrayTemp);
    w.localGet(rightTemp);
    w.i32Const(elemSizeOf(elemType) === 8 ? 3 : 2);
    w.op(OP.i32_shl);
    w.op(OP.i32_add);
    w.localGet(swapTemp);
    if (elemType === FLOAT) w.store(OP.f64_store, 3, 8);
    else w.store(OP.i32_store, 2, 8);
    w.localGet(leftTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(leftTemp);
    w.localGet(rightTemp);
    w.i32Const(1);
    w.op(OP.i32_sub);
    w.localSet(rightTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    w.localGet(arrayTemp);
  }
  genJoin(node) {
    const w = this.w;
    const elemType = node.objectType.array;
    const arrayTemp = this.tempLocal(node.objectType);
    const separatorTemp = this.tempLocal(STRING);
    const resultTemp = this.tempLocal(STRING);
    const indexTemp = this.tempLocal(INT);
    this.genExpr(node.object);
    w.localSet(arrayTemp);
    if (node.args[0]) this.genToString(node.args[0]);
    else w.i32Const(this.stringOffset(", "));
    w.localSet(separatorTemp);
    w.i32Const(this.stringOffset(""));
    w.localSet(resultTemp);
    w.i32Const(0);
    w.localSet(indexTemp);
    w.block();
    this.depth++;
    w.loop();
    this.depth++;
    w.localGet(indexTemp);
    w.localGet(arrayTemp);
    w.load(OP.i32_load, 2, 0);
    w.op(OP.i32_ge_s);
    w.brIf(1);
    w.localGet(indexTemp);
    w.ifBlock();
    w.localGet(resultTemp);
    w.localGet(separatorTemp);
    w.call(this.helperIndex.get("str_concat"));
    w.localSet(resultTemp);
    w.endBlock();
    w.localGet(resultTemp);
    this.genArrayLoad(arrayTemp, indexTemp, elemType);
    this.genValueToStringFromStack(elemType);
    w.call(this.helperIndex.get("str_concat"));
    w.localSet(resultTemp);
    w.localGet(indexTemp);
    w.i32Const(1);
    w.op(OP.i32_add);
    w.localSet(indexTemp);
    w.br(0);
    this.depth--;
    w.endBlock();
    this.depth--;
    w.endBlock();
    w.localGet(resultTemp);
  }
}
export function generateWasm(module, options = {}) {
  return new CodeGenerator(module, options).generate();
}
