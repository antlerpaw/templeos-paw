export const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];
export const WASM_VERSION = [0x01, 0x00, 0x00, 0x00];
export const VALTYPE = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c, v128: 0x7b, funcref: 0x70, externref: 0x6f };
export const SECTION = {
  custom: 0, type: 1, import: 2, function: 3, table: 4, memory: 5,
  global: 6, export: 7, start: 8, element: 9, code: 10, data: 11, dataCount: 12,
};
export const OP = {
  unreachable: 0x00, nop: 0x01, block: 0x02, loop: 0x03, if: 0x04, else: 0x05,
  end: 0x0b, br: 0x0c, br_if: 0x0d, br_table: 0x0e, return: 0x0f, call: 0x10,
  call_indirect: 0x11, drop: 0x1a, select: 0x1b,
  local_get: 0x20, local_set: 0x21, local_tee: 0x22,
  global_get: 0x23, global_set: 0x24,
  i32_load: 0x28, i64_load: 0x29, f32_load: 0x2a, f64_load: 0x2b,
  i32_load8_u: 0x2c, i32_load16_u: 0x2e,
  i32_store: 0x36, i64_store: 0x37, f32_store: 0x38, f64_store: 0x39,
  i32_store8: 0x3a, i32_store16: 0x3b,
  memory_size: 0x3f, memory_grow: 0x40,
  i32_const: 0x41, i64_const: 0x42, f32_const: 0x43, f64_const: 0x44,
  i32_eqz: 0x45, i32_eq: 0x46, i32_ne: 0x47, i32_lt_s: 0x48, i32_lt_u: 0x49,
  i32_gt_s: 0x4a, i32_gt_u: 0x4b, i32_le_s: 0x4c, i32_le_u: 0x4d,
  i32_ge_s: 0x4e, i32_ge_u: 0x4f,
  f64_eq: 0x61, f64_ne: 0x62, f64_lt: 0x63, f64_gt: 0x64, f64_le: 0x65, f64_ge: 0x66,
  i32_clz: 0x67, i32_ctz: 0x68, i32_popcnt: 0x69,
  i32_add: 0x6a, i32_sub: 0x6b, i32_mul: 0x6c, i32_div_s: 0x6d, i32_div_u: 0x6e,
  i32_rem_s: 0x6f, i32_rem_u: 0x70, i32_and: 0x71, i32_or: 0x72, i32_xor: 0x73,
  i32_shl: 0x74, i32_shr_s: 0x75, i32_shr_u: 0x76, i32_rotl: 0x77, i32_rotr: 0x78,
  f64_abs: 0x99, f64_neg: 0x9a, f64_ceil: 0x9b, f64_floor: 0x9c, f64_trunc: 0x9d,
  f64_nearest: 0x9e, f64_sqrt: 0x9f, f64_add: 0xa0, f64_sub: 0xa1, f64_mul: 0xa2,
  f64_div: 0xa3, f64_min: 0xa4, f64_max: 0xa5, f64_copysign: 0xa6,
  i32_wrap_i64: 0xa7, i32_trunc_f64_s: 0xaa, i32_trunc_f64_u: 0xab,
  f32_convert_i32_s: 0xb2, f64_convert_i32_s: 0xb7, f64_convert_i32_u: 0xb8, f64_reinterpret_i64: 0xbf,
  i32_extend8_s: 0xc0, i32_extend16_s: 0xc1,
};
export function encodeULEB(value) {
  let v = BigInt(value);
  if (v < 0n) throw new RangeError(`ULEB128 cannot encode negative value ${value}`);
  const bytes = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) byte |= 0x80;
    bytes.push(byte);
  } while (v !== 0n);
  return bytes;
}
export function encodeSLEB(value) {
  let v = BigInt(value);
  const bytes = [];
  let more = true;
  while (more) {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    const signBit = byte & 0x40;
    if ((v === 0n && !signBit) || (v === -1n && signBit)) more = false;
    else byte |= 0x80;
    bytes.push(byte);
  }
  return bytes;
}
export function decodeULEB(bytes, offset = 0) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  for (;;) {
    if (pos >= bytes.length) throw new RangeError("truncated ULEB128");
    const byte = bytes[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 70n) throw new RangeError("ULEB128 is too long");
  }
  return { value: result, next: pos };
}
export function decodeSLEB(bytes, offset = 0) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  let byte = 0;
  for (;;) {
    if (pos >= bytes.length) throw new RangeError("truncated SLEB128");
    byte = bytes[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    shift += 7n;
    if ((byte & 0x80) === 0) break;
    if (shift > 70n) throw new RangeError("SLEB128 is too long");
  }
  if (byte & 0x40) result |= -(1n << shift);
  return { value: result, next: pos };
}
export class ByteWriter {
  constructor() {
    this.bytes = [];
  }
  get length() {
    return this.bytes.length;
  }
  byte(b) {
    this.bytes.push(b & 0xff);
    return this;
  }
  raw(data) {
    for (const b of data) this.bytes.push(b & 0xff);
    return this;
  }
  uleb(value) {
    return this.raw(encodeULEB(value));
  }
  sleb(value) {
    return this.raw(encodeSLEB(value));
  }
  i32Const(value) {
    this.byte(OP.i32_const);
    const wrapped = value | 0;
    return this.sleb(wrapped);
  }
  i64Const(value) {
    this.byte(OP.i64_const);
    return this.sleb(BigInt(value));
  }
  f64Const(value) {
    this.byte(OP.f64_const);
    const buf = new ArrayBuffer(8);
    new DataView(buf).setFloat64(0, value, true);
    return this.raw(new Uint8Array(buf));
  }
  f32Const(value) {
    this.byte(OP.f32_const);
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, value, true);
    return this.raw(new Uint8Array(buf));
  }
  name(text) {
    const encoded = new TextEncoder().encode(text);
    this.uleb(encoded.length);
    return this.raw(encoded);
  }
  vec(items, writeItem) {
    this.uleb(items.length);
    for (const item of items) writeItem(item, this);
    return this;
  }
  section(id, writeBody) {
    const body = new ByteWriter();
    writeBody(body);
    if (body.length === 0) return this;
    this.byte(id);
    this.uleb(body.length);
    return this.raw(body.bytes);
  }
  toUint8Array() {
    return Uint8Array.from(this.bytes);
  }
}
export function funcTypeBytes(params, results) {
  const w = new ByteWriter();
  w.byte(0x60);
  w.vec(params, (p) => w.byte(VALTYPE[p]));
  w.vec(results, (r) => w.byte(VALTYPE[r]));
  return w.bytes;
}
export class ModuleBuilder {
  constructor() {
    this.types = [];
    this.typeIndex = new Map();
    this.imports = [];
    this.functions = [];
    this.memories = [];
    this.globals = [];
    this.exports = [];
    this.dataSegments = [];
    this.startFunction = null;
    this.customSections = [];
  }
  addType(params, results) {
    const key = params.join(",") + "->" + results.join(",");
    if (this.typeIndex.has(key)) return this.typeIndex.get(key);
    const index = this.types.length;
    this.types.push({ params: [...params], results: [...results] });
    this.typeIndex.set(key, index);
    return index;
  }
  addImport(module, name, params, results) {
    const typeIdx = this.addType(params, results);
    const funcIdx = this.imports.length + this.functions.length;
    this.imports.push({ module, name, typeIdx, params, results });
    return funcIdx;
  }
  addFunction(params, results, locals, bodyBytes) {
    const typeIdx = this.addType(params, results);
    const funcIdx = this.imports.length + this.functions.length;
    this.functions.push({ typeIdx, params, results, locals, bodyBytes });
    return funcIdx;
  }
  declareFunction(params, results) {
    const typeIdx = this.addType(params, results);
    const funcIdx = this.imports.length + this.functions.length;
    const record = { typeIdx, params, results, locals: [], bodyBytes: null };
    this.functions.push(record);
    return { index: funcIdx, record };
  }
  addMemory(initialPages, maximumPages = null, exportedName = null) {
    const index = this.memories.length;
    this.memories.push({ initialPages, maximumPages });
    if (exportedName) this.addExport(exportedName, "memory", index);
    return index;
  }
  addGlobal(valtype, mutable, initWriter) {
    const index = this.globals.length;
    const init = new ByteWriter();
    initWriter(init);
    init.byte(OP.end);
    this.globals.push({ valtype, mutable, initBytes: init.bytes });
    return index;
  }
  addExport(name, kind, index) {
    const kindByte = { function: 0x00, table: 0x01, memory: 0x02, global: 0x03 }[kind];
    if (kindByte === undefined) throw new RangeError(`unknown export kind '${kind}'`);
    this.exports.push({ name, kindByte, index });
  }
  addData(offset, bytes) {
    this.dataSegments.push({ offset, bytes: Uint8Array.from(bytes) });
  }
  addCustomSection(name, bytes) {
    this.customSections.push({ name, bytes });
  }
  setStart(funcIdx) {
    this.startFunction = funcIdx;
  }
  build() {
    const w = new ByteWriter();
    w.raw(WASM_MAGIC);
    w.raw(WASM_VERSION);
    if (this.types.length) {
      w.section(SECTION.type, (s) => {
        s.vec(this.types, (t) => s.raw(funcTypeBytes(t.params, t.results)));
      });
    }
    if (this.imports.length) {
      w.section(SECTION.import, (s) => {
        s.vec(this.imports, (imp) => {
          s.name(imp.module);
          s.name(imp.name);
          s.byte(0x00);
          s.uleb(imp.typeIdx);
        });
      });
    }
    if (this.functions.length) {
      w.section(SECTION.function, (s) => {
        s.vec(this.functions, (f) => s.uleb(f.typeIdx));
      });
    }
    if (this.memories.length) {
      w.section(SECTION.memory, (s) => {
        s.vec(this.memories, (m) => {
          if (m.maximumPages == null) {
            s.byte(0x00);
            s.uleb(m.initialPages);
          } else {
            s.byte(0x01);
            s.uleb(m.initialPages);
            s.uleb(m.maximumPages);
          }
        });
      });
    }
    if (this.globals.length) {
      w.section(SECTION.global, (s) => {
        s.vec(this.globals, (g) => {
          s.byte(VALTYPE[g.valtype]);
          s.byte(g.mutable ? 0x01 : 0x00);
          s.raw(g.initBytes);
        });
      });
    }
    if (this.exports.length) {
      w.section(SECTION.export, (s) => {
        s.vec(this.exports, (e) => {
          s.name(e.name);
          s.byte(e.kindByte);
          s.uleb(e.index);
        });
      });
    }
    if (this.startFunction != null) {
      w.section(SECTION.start, (s) => s.uleb(this.startFunction));
    }
    if (this.functions.length) {
      w.section(SECTION.code, (s) => {
        s.vec(this.functions, (f) => {
          if (!f.bodyBytes) throw new Error("function body was declared but never filled");
          const body = new ByteWriter();
          const grouped = groupLocals(f.locals);
          body.vec(grouped, (g) => {
            body.uleb(g.count);
            body.byte(VALTYPE[g.type]);
          });
          body.raw(f.bodyBytes);
          body.byte(OP.end);
          s.uleb(body.length);
          s.raw(body.bytes);
        });
      });
    }
    if (this.dataSegments.length) {
      w.section(SECTION.data, (s) => {
        s.vec(this.dataSegments, (d) => {
          s.byte(0x00);
          s.i32Const(d.offset);
          s.byte(OP.end);
          s.uleb(d.bytes.length);
          s.raw(d.bytes);
        });
      });
    }
    for (const custom of this.customSections) {
      w.section(SECTION.custom, (s) => {
        s.name(custom.name);
        s.raw(custom.bytes);
      });
    }
    return w.toUint8Array();
  }
}
export function groupLocals(locals) {
  const groups = [];
  for (const type of locals) {
    const last = groups[groups.length - 1];
    if (last && last.type === type) last.count++;
    else groups.push({ type, count: 1 });
  }
  return groups;
}
export function parseModuleHeader(bytes) {
  if (bytes.length < 8) throw new RangeError("wasm module is too short");
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== WASM_MAGIC[i]) throw new RangeError("bad wasm magic number");
  }
  const version = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
  const sections = [];
  let pos = 8;
  while (pos < bytes.length) {
    const id = bytes[pos++];
    const size = decodeULEB(bytes, pos);
    pos = size.next;
    sections.push({ id, size: Number(size.value), offset: pos });
    pos += Number(size.value);
  }
  if (pos !== bytes.length) throw new RangeError("wasm section sizes do not add up");
  return { version, sections };
}
export function nameSection(moduleName, functionNames) {
  const w = new ByteWriter();
  w.byte(0x01);
  const sub = new ByteWriter();
  sub.vec(functionNames, (entry) => {
    sub.uleb(entry.index);
    sub.name(entry.name);
  });
  w.uleb(sub.length);
  w.raw(sub.bytes);
  return w.bytes;
}
export class FunctionBodyWriter extends ByteWriter {
  op(code) {
    return this.byte(code);
  }
  blockTypeByte(blockType) {
    return this.sleb(blockType >= 0x40 ? blockType - 128 : blockType);
  }
  block(blockType = 0x40) {
    this.byte(OP.block);
    return this.blockTypeByte(blockType);
  }
  loop(blockType = 0x40) {
    this.byte(OP.loop);
    return this.blockTypeByte(blockType);
  }
  ifBlock(blockType = 0x40) {
    this.byte(OP.if);
    return this.blockTypeByte(blockType);
  }
  elseBlock() {
    return this.byte(OP.else);
  }
  endBlock() {
    return this.byte(OP.end);
  }
  br(depth) {
    this.byte(OP.br);
    return this.uleb(depth);
  }
  brIf(depth) {
    this.byte(OP.br_if);
    return this.uleb(depth);
  }
  call(funcIdx) {
    this.byte(OP.call);
    return this.uleb(funcIdx);
  }
  localGet(idx) {
    this.byte(OP.local_get);
    return this.uleb(idx);
  }
  localSet(idx) {
    this.byte(OP.local_set);
    return this.uleb(idx);
  }
  localTee(idx) {
    this.byte(OP.local_tee);
    return this.uleb(idx);
  }
  globalGet(idx) {
    this.byte(OP.global_get);
    return this.uleb(idx);
  }
  globalSet(idx) {
    this.byte(OP.global_set);
    return this.uleb(idx);
  }
  load(op, align, offset) {
    this.byte(op);
    this.uleb(align);
    return this.uleb(offset);
  }
  store(op, align, offset) {
    this.byte(op);
    this.uleb(align);
    return this.uleb(offset);
  }
  drop() {
    return this.byte(OP.drop);
  }
  returnFromFunction() {
    return this.byte(OP.return);
  }
  unreachable() {
    return this.byte(OP.unreachable);
  }
  memoryGrow() {
    this.byte(OP.memory_grow);
    return this.byte(0x00);
  }
  memorySize() {
    this.byte(OP.memory_size);
    return this.byte(0x00);
  }
}
