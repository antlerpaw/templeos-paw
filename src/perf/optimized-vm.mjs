// Optimized VM: same bytecode semantics as the baseline, lowered by a
// compiler pass into a form a JS engine can execute fast:
// - pre-decoded instructions in typed arrays (ops/args as Int32, numeric
//   immediates as Float64), dispatch on integer opcode
// - constant pooling: duplicate constants merged, numbers become immediates
// - superinstructions: common sequences fused into single dispatches
// - inline caches: property loads cache (shape -> slot) with monomorphic /
//   polymorphic / megamorphic states; global loads cache (version -> slot)
//   and are invalidated when the set of globals changes shape
// - objects are shape-versioned: { shape, slots[] } with shape transitions
// - one preallocated operand stack with an explicit stack pointer,
//   pooled call frames and locals arrays
// - an alternative threaded-code engine: pre-decoded instruction objects
//   each carrying its handler function (runThreaded)

import { OP, VMError, opName, truthy, typeNameOf, valuesEqual } from './opcodes.mjs';
import { jumpTargets, validateProgram } from './assembler.mjs';

export class ShapedObject {
  constructor(shape) {
    this.shape = shape;
    this.slots = [];
  }
}

export class ShapeRegistry {
  constructor() {
    this.shapes = [{ id: 0, keys: [], transitions: new Map() }];
    this.transitionCount = 0;
  }

  root() {
    return 0;
  }

  keysOf(shapeId) {
    return this.shapes[shapeId].keys;
  }

  slotOf(shapeId, key) {
    return this.shapes[shapeId].keys.indexOf(key);
  }

  has(shapeId, key) {
    return this.slotOf(shapeId, key) >= 0;
  }

  transition(shapeId, key) {
    const shape = this.shapes[shapeId];
    const existing = shape.transitions.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const id = this.shapes.length;
    this.shapes.push({ id, keys: [...shape.keys, key], transitions: new Map() });
    shape.transitions.set(key, id);
    this.transitionCount++;
    return id;
  }

  shapeForKeys(keys) {
    let shapeId = 0;
    for (const key of keys) {
      shapeId = this.transition(shapeId, key);
    }
    return shapeId;
  }

  describe(shapeId) {
    return `{${this.shapes[shapeId].keys.join(', ')}}`;
  }

  stats() {
    let maxKeys = 0;
    let totalKeys = 0;
    for (const shape of this.shapes) {
      maxKeys = Math.max(maxKeys, shape.keys.length);
      totalKeys += shape.keys.length;
    }
    return {
      shapes: this.shapes.length,
      transitions: this.transitionCount,
      maxKeys,
      averageKeys: this.shapes.length ? totalKeys / this.shapes.length : 0,
    };
  }
}

function makePropIC(name) {
  return {
    kind: 'prop',
    name,
    shape: -1,
    slot: -1,
    poly: [],
    hits: 0,
    misses: 0,
    megamorphic: false,
  };
}

function makeGlobalIC(name) {
  return { kind: 'global', name, version: -1, slot: -1, hits: 0, misses: 0 };
}

function makeGlobalPropIC(globalName, propName) {
  return {
    kind: 'globalProp',
    name: globalName,
    propName,
    version: -1,
    globalSlot: -1,
    shape: -1,
    slot: -1,
    poly: [],
    hits: 0,
    misses: 0,
    megamorphic: false,
  };
}

const LOAD_LOCAL_CONST_OPS = {
  ADD: OP.LOAD_LOCAL_ADD_CONST,
  SUB: OP.LOAD_LOCAL_SUB_CONST,
  MUL: OP.LOAD_LOCAL_MUL_CONST,
  MOD: OP.LOAD_LOCAL_MOD_CONST,
  LT: OP.LOAD_LOCAL_LT_CONST,
  LE: OP.LOAD_LOCAL_LE_CONST,
  GT: OP.LOAD_LOCAL_GT_CONST,
  GE: OP.LOAD_LOCAL_GE_CONST,
  EQ: OP.LOAD_LOCAL_EQ_CONST,
  NE: OP.LOAD_LOCAL_NE_CONST,
};

const LOAD_LOCAL_CONST_JF_OPS = {
  LT: OP.LOAD_LOCAL_LT_CONST_JF,
  LE: OP.LOAD_LOCAL_LE_CONST_JF,
  GT: OP.LOAD_LOCAL_GT_CONST_JF,
  GE: OP.LOAD_LOCAL_GE_CONST_JF,
  EQ: OP.LOAD_LOCAL_EQ_CONST_JF,
  NE: OP.LOAD_LOCAL_NE_CONST_JF,
};

const LOCAL_LOCAL_OPS = {
  ADD: OP.ADD_LOCAL_LOCAL,
  SUB: OP.SUB_LOCAL_LOCAL,
  MUL: OP.MUL_LOCAL_LOCAL,
  LT: OP.LT_LOCAL_LOCAL,
};

const LOCALS_STORE_OPS = {
  ADD: OP.ADD_LOCALS_STORE,
  SUB: OP.SUB_LOCALS_STORE,
  MUL: OP.MUL_LOCALS_STORE,
};

export function compileProgram(program) {
  validateProgram(program);
  const pool = [];
  const poolIndex = new Map();
  const poolRemap = program.constants.map((value) => {
    const key = `${typeof value}:${String(value)}`;
    if (poolIndex.has(key)) {
      return poolIndex.get(key);
    }
    const idx = pool.length;
    pool.push(value);
    poolIndex.set(key, idx);
    return idx;
  });
  const stats = {
    originalInstructions: 0,
    compiledInstructions: 0,
    superinstructions: 0,
    fusedSequences: 0,
    constantsBefore: program.constants.length,
    constantsAfter: pool.length,
    numericImmediates: 0,
    inlineCaches: 0,
  };
  const functions = program.functions.map((fn) =>
    compileFunction(fn, program, pool, poolRemap, stats));
  return {
    name: program.name,
    constants: pool,
    functions,
    entry: program.entry,
    stats,
  };
}

function compileFunction(fn, program, pool, poolRemap, stats) {
  const code = fn.code;
  const targets = jumpTargets(fn);
  const emitted = [];
  const oldToNew = new Array(code.length + 1).fill(-1);
  stats.originalInstructions += code.length;

  const interiorIsTarget = (start, length) => {
    for (let j = 1; j < length; j++) {
      if (targets.has(start + j)) {
        return true;
      }
    }
    return false;
  };
  const constNumber = (instr) => {
    if (!instr || instr.op !== 'CONST') {
      return null;
    }
    const value = program.constants[instr.a];
    return typeof value === 'number' ? value : null;
  };
  const emit = (op, fields, origPc, origLen) => {
    oldToNew[origPc] = emitted.length;
    emitted.push({
      op,
      a: fields.a || 0,
      b: fields.b || 0,
      d: fields.d || 0,
      c: fields.c || 0,
      name: fields.name || null,
      ic: fields.ic || null,
      origPc,
      origLen,
    });
    if (origLen > 1) {
      stats.fusedSequences++;
      stats.superinstructions++;
    } else if (op >= 100) {
      stats.superinstructions++;
    }
    if (fields.ic) {
      stats.inlineCaches++;
    }
  };

  let i = 0;
  while (i < code.length) {
    const i0 = code[i];
    const i1 = code[i + 1];
    const i2 = code[i + 2];
    const i3 = code[i + 3];
    const c1 = constNumber(i1);
    const c2 = constNumber(i2);

    const i4 = code[i + 4];
    // 5-wide: LOAD_LOCAL x; CONST c; ADD|SUB; STORE_LOCAL x; JUMP t
    if (
      i0.op === 'LOAD_LOCAL' && c1 !== null && i2 && i3 && i4 &&
      (i2.op === 'ADD' || i2.op === 'SUB') &&
      i3.op === 'STORE_LOCAL' && i3.a === i0.a &&
      i4.op === 'JUMP' &&
      !interiorIsTarget(i, 5)
    ) {
      emit(OP.INC_LOCAL_JUMP, { a: i0.a, b: i4.a, c: i2.op === 'ADD' ? c1 : -c1 }, i, 5);
      i += 5;
      continue;
    }
    // 3-wide: LOAD_LOCAL x; LOAD_PROP p; ADD  (stack top += locals[x].p)
    if (
      i0.op === 'LOAD_LOCAL' && i1 && i1.op === 'LOAD_PROP' && i2 && i2.op === 'ADD' &&
      !interiorIsTarget(i, 3)
    ) {
      const name = program.constants[i1.a];
      emit(OP.LOAD_LOCAL_PROP_ADD, { a: i0.a, name, ic: makePropIC(name) }, i, 3);
      i += 3;
      continue;
    }
    // 3-wide: LOAD_GLOBAL g; LOAD_LOCAL x; MUL
    if (
      i0.op === 'LOAD_GLOBAL' && i1 && i1.op === 'LOAD_LOCAL' && i2 && i2.op === 'MUL' &&
      !interiorIsTarget(i, 3)
    ) {
      const name = program.constants[i0.a];
      emit(OP.LOAD_GLOBAL_LOCAL_MUL, { a: i1.a, name, ic: makeGlobalIC(name) }, i, 3);
      i += 3;
      continue;
    }
    // 2-wide: LOAD_LOCAL x; LOAD_PROP p
    if (i0.op === 'LOAD_LOCAL' && i1 && i1.op === 'LOAD_PROP' && !interiorIsTarget(i, 2)) {
      const name = program.constants[i1.a];
      emit(OP.LOAD_LOCAL_PROP, { a: i0.a, name, ic: makePropIC(name) }, i, 2);
      i += 2;
      continue;
    }
    // 2-wide: ADD; RETURN  and  LOAD_LOCAL x; RETURN
    if (i0.op === 'ADD' && i1 && i1.op === 'RETURN' && !interiorIsTarget(i, 2)) {
      emit(OP.ADD_RETURN, {}, i, 2);
      i += 2;
      continue;
    }
    if (i0.op === 'LOAD_LOCAL' && i1 && i1.op === 'RETURN' && !interiorIsTarget(i, 2)) {
      emit(OP.LOAD_LOCAL_RETURN, { a: i0.a }, i, 2);
      i += 2;
      continue;
    }
    // 4-wide: LOAD_LOCAL x; CONST c; ADD|SUB; STORE_LOCAL x  -> INC_LOCAL
    if (
      i0.op === 'LOAD_LOCAL' && c1 !== null && i2 && i3 &&
      (i2.op === 'ADD' || i2.op === 'SUB') &&
      i3.op === 'STORE_LOCAL' && i3.a === i0.a &&
      !interiorIsTarget(i, 4)
    ) {
      emit(OP.INC_LOCAL, { a: i0.a, c: i2.op === 'ADD' ? c1 : -c1 }, i, 4);
      i += 4;
      continue;
    }
    // 4-wide: LOAD_LOCAL x; CONST c; CMP; JUMP_IF_FALSE t
    if (
      i0.op === 'LOAD_LOCAL' && c1 !== null && i2 && i3 &&
      LOAD_LOCAL_CONST_JF_OPS[i2.op] !== undefined &&
      i3.op === 'JUMP_IF_FALSE' &&
      !interiorIsTarget(i, 4)
    ) {
      emit(LOAD_LOCAL_CONST_JF_OPS[i2.op], { a: i0.a, b: i3.a, c: c1 }, i, 4);
      i += 4;
      continue;
    }
    // 4-wide: LOAD_LOCAL x; LOAD_LOCAL y; ADD|SUB|MUL; STORE_LOCAL d
    if (
      i0.op === 'LOAD_LOCAL' && i1 && i1.op === 'LOAD_LOCAL' && i2 && i3 &&
      LOCALS_STORE_OPS[i2.op] !== undefined &&
      i3.op === 'STORE_LOCAL' &&
      !interiorIsTarget(i, 4)
    ) {
      emit(LOCALS_STORE_OPS[i2.op], { a: i0.a, b: i1.a, d: i3.a }, i, 4);
      i += 4;
      continue;
    }
    // 4-wide: LOAD_LOCAL x; CONST c; ADD|SUB; STORE_LOCAL d
    if (
      i0.op === 'LOAD_LOCAL' && c1 !== null && i2 && i3 &&
      (i2.op === 'ADD' || i2.op === 'SUB') &&
      i3.op === 'STORE_LOCAL' &&
      !interiorIsTarget(i, 4)
    ) {
      const op = i2.op === 'ADD'
        ? OP.LOAD_LOCAL_CONST_ADD_STORE
        : OP.LOAD_LOCAL_CONST_SUB_STORE;
      emit(op, { a: i0.a, d: i3.a, c: c1 }, i, 4);
      i += 4;
      continue;
    }
    // 3-wide: LOAD_LOCAL x; CONST c; binop/cmp
    if (
      i0.op === 'LOAD_LOCAL' && c1 !== null && i2 &&
      LOAD_LOCAL_CONST_OPS[i2.op] !== undefined &&
      !interiorIsTarget(i, 3)
    ) {
      emit(LOAD_LOCAL_CONST_OPS[i2.op], { a: i0.a, c: c1 }, i, 3);
      i += 3;
      continue;
    }
    // 3-wide: LOAD_LOCAL x; LOAD_LOCAL y; ADD|SUB|MUL|LT
    if (
      i0.op === 'LOAD_LOCAL' && i1 && i1.op === 'LOAD_LOCAL' && i2 &&
      LOCAL_LOCAL_OPS[i2.op] !== undefined &&
      !interiorIsTarget(i, 3)
    ) {
      emit(LOCAL_LOCAL_OPS[i2.op], { a: i0.a, b: i1.a }, i, 3);
      i += 3;
      continue;
    }
    // 3-wide: LOAD_PROP p; CONST c; ADD
    if (
      i0.op === 'LOAD_PROP' && c1 !== null && i2 && i2.op === 'ADD' &&
      !interiorIsTarget(i, 3)
    ) {
      const name = program.constants[i0.a];
      emit(OP.LOAD_PROP_ADD_CONST, { c: c1, name, ic: makePropIC(name) }, i, 3);
      i += 3;
      continue;
    }
    // 2-wide: CONST c; ADD|SUB
    const c0 = constNumber(i0);
    if (c0 !== null && i1 && (i1.op === 'ADD' || i1.op === 'SUB') && !interiorIsTarget(i, 2)) {
      emit(i1.op === 'ADD' ? OP.ADD_CONST : OP.SUB_CONST, { c: c0 }, i, 2);
      i += 2;
      continue;
    }
    // 2-wide: LOAD_GLOBAL g; LOAD_PROP p
    if (i0.op === 'LOAD_GLOBAL' && i1 && i1.op === 'LOAD_PROP' && !interiorIsTarget(i, 2)) {
      const globalName = program.constants[i0.a];
      const propName = program.constants[i1.a];
      emit(OP.LOAD_GLOBAL_PROP, {
        name: globalName,
        ic: makeGlobalPropIC(globalName, propName),
      }, i, 2);
      i += 2;
      continue;
    }
    // 2-wide: ADD; STORE_LOCAL d
    if (i0.op === 'ADD' && i1 && i1.op === 'STORE_LOCAL' && !interiorIsTarget(i, 2)) {
      emit(OP.ADD_STORE_LOCAL, { a: i1.a }, i, 2);
      i += 2;
      continue;
    }
    // 2-wide: LOAD_LOCAL x; STORE_LOCAL y
    if (
      i0.op === 'LOAD_LOCAL' && i1 && i1.op === 'STORE_LOCAL' && i1.a !== i0.a &&
      !interiorIsTarget(i, 2)
    ) {
      emit(OP.COPY_LOCAL, { a: i0.a, b: i1.a }, i, 2);
      i += 2;
      continue;
    }
    // Single instruction lowering.
    emitSingle(i0, program, poolRemap, stats, emit, i);
    i += 1;
  }
  oldToNew[code.length] = emitted.length;
  stats.compiledInstructions += emitted.length;

  const n = emitted.length;
  const ops = new Int32Array(n);
  const argA = new Int32Array(n);
  const argB = new Int32Array(n);
  const argD = new Int32Array(n);
  const argC = new Float64Array(n);
  const names = new Array(n).fill(null);
  const ics = new Array(n).fill(null);
  const origPcs = new Int32Array(n);
  for (let pc = 0; pc < n; pc++) {
    const e = emitted[pc];
    ops[pc] = e.op;
    argA[pc] = e.a;
    argB[pc] = e.b;
    argD[pc] = e.d;
    argC[pc] = e.c;
    names[pc] = e.name;
    ics[pc] = e.ic;
    origPcs[pc] = e.origPc;
    if (e.op === OP.JUMP || e.op === OP.JUMP_IF_FALSE || e.op === OP.JUMP_IF_TRUE) {
      argA[pc] = oldToNew[e.a];
    }
    if (e.op >= OP.LOAD_LOCAL_LT_CONST_JF && e.op <= OP.LOAD_LOCAL_NE_CONST_JF) {
      argB[pc] = oldToNew[e.b];
    }
    if (e.op === OP.INC_LOCAL_JUMP) {
      argB[pc] = oldToNew[e.b];
    }
  }
  return {
    name: fn.name,
    arity: fn.arity,
    localCount: fn.localCount,
    ops,
    argA,
    argB,
    argD,
    argC,
    names,
    ics,
    origPcs,
    emitted,
    threaded: null,
  };
}

function emitSingle(instr, program, poolRemap, stats, emit, pc) {
  switch (instr.op) {
    case 'CONST': {
      const value = program.constants[instr.a];
      if (typeof value === 'number') {
        stats.numericImmediates++;
        emit(OP.CONST_NUM, { c: value }, pc, 1);
      } else {
        emit(OP.CONST, { a: poolRemap[instr.a] }, pc, 1);
      }
      return;
    }
    case 'LOAD_GLOBAL':
    case 'STORE_GLOBAL': {
      const name = program.constants[instr.a];
      emit(OP[instr.op], { a: -1, name, ic: makeGlobalIC(name) }, pc, 1);
      return;
    }
    case 'LOAD_PROP':
    case 'STORE_PROP': {
      const name = program.constants[instr.a];
      emit(OP[instr.op], { name, ic: makePropIC(name) }, pc, 1);
      return;
    }
    case 'CALL_NATIVE': {
      const name = program.constants[instr.a];
      emit(OP.CALL_NATIVE, { a: -1, b: instr.b, name, ic: makeGlobalIC(name) }, pc, 1);
      return;
    }
    default:
      emit(OP[instr.op], { a: instr.a, b: instr.b }, pc, 1);
  }
}

export function resetInlineCaches(compiled) {
  for (const fn of compiled.functions) {
    for (const ic of fn.ics) {
      if (!ic) {
        continue;
      }
      ic.hits = 0;
      ic.misses = 0;
      if (ic.kind === 'global') {
        ic.version = -1;
        ic.slot = -1;
      } else if (ic.kind === 'prop') {
        ic.shape = -1;
        ic.slot = -1;
        ic.poly = [];
        ic.megamorphic = false;
      } else if (ic.kind === 'globalProp') {
        ic.version = -1;
        ic.globalSlot = -1;
        ic.shape = -1;
        ic.slot = -1;
        ic.poly = [];
        ic.megamorphic = false;
      }
    }
  }
  return compiled;
}

export class OptimizedVM {
  constructor(program, options = {}) {
    this.compiled = options.compiled || compileProgram(program);
    // Inline caches remember shape ids from one VM's shape registry; if a
    // compiled program is reused by a fresh VM, its caches must be reset.
    if (this.compiled._cacheOwner && this.compiled._cacheOwner !== this) {
      resetInlineCaches(this.compiled);
    }
    this.compiled._cacheOwner = this;
    this.program = program;
    this.shapes = new ShapeRegistry();
    this.globalSlots = [];
    this.globalDefined = [];
    this.globalIndex = new Map();
    this.globalsVersion = 0;
    this.maxSteps = options.maxSteps || 0;
    this.profiler = options.profiler || null;
    this.steps = 0;
    this.calls = 0;
    this.maxFrameDepth = 0;
    this.stack = new Array(options.stackSize || 1 << 20);
    this.framePool = [];
    this.localsPools = new Map();
    this.functionIndexByName = new Map();
    this.compiled.functions.forEach((fn, idx) => {
      this.functionIndexByName.set(fn.name, idx);
    });
    const globals = options.globals || {};
    for (const name of Object.keys(globals)) {
      this.setGlobal(name, globals[name]);
    }
  }

  allocateGlobal(name) {
    const slot = this.globalSlots.length;
    this.globalSlots.push(null);
    this.globalDefined.push(false);
    this.globalIndex.set(name, slot);
    this.globalsVersion++;
    return slot;
  }

  setGlobal(name, value) {
    let slot = this.globalIndex.get(name);
    if (slot === undefined) {
      slot = this.allocateGlobal(name);
    }
    this.globalSlots[slot] = this.convertIn(value);
    this.globalDefined[slot] = true;
    return this;
  }

  getGlobal(name) {
    const slot = this.globalIndex.get(name);
    if (slot === undefined || !this.globalDefined[slot]) {
      return undefined;
    }
    return this.convertOut(this.globalSlots[slot]);
  }

  hasGlobal(name) {
    const slot = this.globalIndex.get(name);
    return slot !== undefined && this.globalDefined[slot];
  }

  deleteGlobal(name) {
    const slot = this.globalIndex.get(name);
    if (slot === undefined) {
      return false;
    }
    this.globalDefined[slot] = false;
    this.globalSlots[slot] = null;
    this.globalsVersion++;
    return true;
  }

  convertIn(value) {
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (value instanceof ShapedObject) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.convertIn(item));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const keys = Object.keys(value);
    const obj = new ShapedObject(this.shapes.shapeForKeys(keys));
    obj.slots = keys.map((key) => this.convertIn(value[key]));
    return obj;
  }

  convertOut(value) {
    if (value instanceof ShapedObject) {
      const keys = this.shapes.keysOf(value.shape);
      const out = {};
      for (let i = 0; i < keys.length; i++) {
        out[keys[i]] = this.convertOut(value.slots[i]);
      }
      return out;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.convertOut(item));
    }
    return value;
  }

  resetStats() {
    this.steps = 0;
    this.calls = 0;
    this.maxFrameDepth = 0;
  }

  stats() {
    return {
      steps: this.steps,
      calls: this.calls,
      maxFrameDepth: this.maxFrameDepth,
      globalsVersion: this.globalsVersion,
      globals: this.globalIndex.size,
      shapes: this.shapes.stats(),
      compile: { ...this.compiled.stats },
      inlineCaches: this.icStats(),
    };
  }

  icStats() {
    let caches = 0;
    let hits = 0;
    let misses = 0;
    let monomorphic = 0;
    let polymorphic = 0;
    let megamorphic = 0;
    for (const fn of this.compiled.functions) {
      for (const ic of fn.ics) {
        if (!ic) {
          continue;
        }
        caches++;
        hits += ic.hits;
        misses += ic.misses;
        if (ic.megamorphic) {
          megamorphic++;
        } else if (ic.poly && ic.poly.length > 0) {
          polymorphic++;
        } else if (ic.shape !== undefined && ic.shape >= 0) {
          monomorphic++;
        }
      }
    }
    const total = hits + misses;
    return {
      caches,
      hits,
      misses,
      hitRate: total ? hits / total : 0,
      monomorphic,
      polymorphic,
      megamorphic,
    };
  }

  disassembleCompiled() {
    const lines = [];
    const s = this.compiled.stats;
    lines.push(
      `compiled ${this.compiled.name}: ${s.originalInstructions} -> ${s.compiledInstructions} instrs, ` +
      `${s.superinstructions} superinstructions, constants ${s.constantsBefore} -> ${s.constantsAfter}`,
    );
    for (const fn of this.compiled.functions) {
      lines.push(`fn ${fn.name} arity=${fn.arity} locals=${fn.localCount}`);
      for (let pc = 0; pc < fn.ops.length; pc++) {
        const name = fn.names[pc] ? ` ${JSON.stringify(fn.names[pc])}` : '';
        lines.push(
          `  ${String(pc).padStart(4, ' ')}  ${opName(fn.ops[pc])}` +
          ` a=${fn.argA[pc]} b=${fn.argB[pc]} d=${fn.argD[pc]} c=${fn.argC[pc]}${name}`,
        );
      }
    }
    return lines.join('\n');
  }

  acquireFrame(funcIdx) {
    const func = this.compiled.functions[funcIdx];
    if (!func.localsPool) {
      func.localsPool = [];
    }
    const frame = this.framePool.pop() || { func: null, funcIdx: -1, pc: 0, locals: null };
    frame.func = func;
    frame.funcIdx = funcIdx;
    frame.pc = 0;
    frame.locals = func.localsPool.pop() || new Array(func.localCount);
    return frame;
  }

  releaseFrame(frame) {
    const pool = frame.func.localsPool;
    if (pool && pool.length < 4096) {
      pool.push(frame.locals);
    }
    frame.func = null;
    frame.locals = null;
    if (this.framePool.length < 4096) {
      this.framePool.push(frame);
    }
  }

  resolveGlobalIC(ic) {
    if (ic.version === this.globalsVersion && ic.slot >= 0 && this.globalDefined[ic.slot]) {
      ic.hits++;
      return ic.slot;
    }
    ic.misses++;
    const slot = this.globalIndex.get(ic.name);
    if (slot === undefined || !this.globalDefined[slot]) {
      throw new VMError(`optimized: undefined global ${ic.name}`);
    }
    ic.slot = slot;
    ic.version = this.globalsVersion;
    return slot;
  }

  loadPropIC(ic, obj) {
    if (obj instanceof ShapedObject) {
      if (obj.shape === ic.shape) {
        ic.hits++;
        return obj.slots[ic.slot];
      }
      for (let i = 0; i < ic.poly.length; i++) {
        if (ic.poly[i].shape === obj.shape) {
          ic.hits++;
          return obj.slots[ic.poly[i].slot];
        }
      }
      ic.misses++;
      const slot = this.shapes.slotOf(obj.shape, ic.name);
      if (slot < 0) {
        return undefined;
      }
      if (ic.shape === -1) {
        ic.shape = obj.shape;
        ic.slot = slot;
      } else if (ic.poly.length < 4) {
        ic.poly.push({ shape: obj.shape, slot });
      } else {
        ic.megamorphic = true;
      }
      return obj.slots[slot];
    }
    if (obj === null || obj === undefined) {
      throw new VMError(`optimized: property access on ${obj}`);
    }
    ic.misses++;
    return obj[ic.name];
  }

  storePropIC(ic, obj, value) {
    if (obj instanceof ShapedObject) {
      if (obj.shape === ic.shape) {
        ic.hits++;
        obj.slots[ic.slot] = value;
        return;
      }
      for (let i = 0; i < ic.poly.length; i++) {
        if (ic.poly[i].shape === obj.shape) {
          ic.hits++;
          obj.slots[ic.poly[i].slot] = value;
          return;
        }
      }
      ic.misses++;
      let slot = this.shapes.slotOf(obj.shape, ic.name);
      if (slot < 0) {
        obj.shape = this.shapes.transition(obj.shape, ic.name);
        slot = obj.slots.length;
        obj.slots.push(value);
      } else {
        obj.slots[slot] = value;
      }
      if (ic.shape === -1) {
        ic.shape = obj.shape;
        ic.slot = slot;
      } else if (ic.poly.length < 4) {
        ic.poly.push({ shape: obj.shape, slot });
      } else {
        ic.megamorphic = true;
      }
      return;
    }
    if (obj === null || obj === undefined) {
      throw new VMError(`optimized: property store on ${obj}`);
    }
    ic.misses++;
    obj[ic.name] = value;
  }

  entryIndex(entryName) {
    if (entryName === null) {
      return this.compiled.entry;
    }
    const idx = this.functionIndexByName.get(entryName);
    if (idx === undefined) {
      throw new VMError(`optimized: unknown entry function ${entryName}`);
    }
    return idx;
  }

  runTyped(entryName = null, args = []) {
    const entryIdx = this.entryIndex(entryName);
    const entryFn = this.compiled.functions[entryIdx];
    if (args.length !== entryFn.arity) {
      throw new VMError(
        `optimized: ${entryFn.name} takes ${entryFn.arity} args, got ${args.length}`,
      );
    }
    const stack = this.stack;
    const constants = this.compiled.constants;
    const profiler = this.profiler;
    const stepLimit = this.maxSteps > 0 ? this.maxSteps : Infinity;
    const frames = [];
    let frame = this.acquireFrame(entryIdx);
    frame.locals.fill(null);
    for (let i = 0; i < args.length; i++) {
      frame.locals[i] = this.convertIn(args[i]);
    }
    frames.push(frame);
    let func = frame.func;
    let ops = func.ops;
    let argA = func.argA;
    let argB = func.argB;
    let argD = func.argD;
    let argC = func.argC;
    let ics = func.ics;
    let locals = frame.locals;
    let pc = 0;
    let sp = 0;
    let steps = 0;
    let calls = 1;
    let maxDepth = 1;

    try {
      for (;;) {
        const op = ops[pc];
        steps++;
        if (steps > stepLimit) {
          throw new VMError(`optimized: step limit ${this.maxSteps} exceeded`, {
            functionName: func.name,
            pc,
            op: opName(op),
          });
        }
        if (profiler) {
          profiler.record(opName(op), func.name, pc);
        }
        switch (op) {
          case OP.CONST_NUM:
            stack[sp++] = argC[pc];
            pc++;
            break;
          case OP.CONST:
            stack[sp++] = constants[argA[pc]];
            pc++;
            break;
          case OP.PUSH_NULL:
            stack[sp++] = null;
            pc++;
            break;
          case OP.PUSH_TRUE:
            stack[sp++] = true;
            pc++;
            break;
          case OP.PUSH_FALSE:
            stack[sp++] = false;
            pc++;
            break;
          case OP.LOAD_LOCAL:
            stack[sp++] = locals[argA[pc]];
            pc++;
            break;
          case OP.STORE_LOCAL:
            locals[argA[pc]] = stack[--sp];
            pc++;
            break;
          case OP.COPY_LOCAL:
            locals[argB[pc]] = locals[argA[pc]];
            pc++;
            break;
          case OP.INC_LOCAL:
            locals[argA[pc]] += argC[pc];
            pc++;
            break;
          case OP.LOAD_GLOBAL:
            stack[sp++] = this.globalSlots[this.resolveGlobalIC(ics[pc])];
            pc++;
            break;
          case OP.STORE_GLOBAL: {
            const ic = ics[pc];
            let slot;
            if (ic.version === this.globalsVersion && ic.slot >= 0) {
              ic.hits++;
              slot = ic.slot;
            } else {
              ic.misses++;
              slot = this.globalIndex.get(ic.name);
              if (slot === undefined) {
                slot = this.allocateGlobal(ic.name);
              }
              ic.slot = slot;
              ic.version = this.globalsVersion;
            }
            this.globalSlots[slot] = stack[--sp];
            this.globalDefined[slot] = true;
            pc++;
            break;
          }
          case OP.LOAD_PROP:
            stack[sp - 1] = this.loadPropIC(ics[pc], stack[sp - 1]);
            pc++;
            break;
          case OP.STORE_PROP: {
            const value = stack[--sp];
            const obj = stack[--sp];
            this.storePropIC(ics[pc], obj, value);
            pc++;
            break;
          }
          case OP.LOAD_GLOBAL_PROP: {
            const ic = ics[pc];
            let globalSlot;
            if (ic.version === this.globalsVersion && ic.globalSlot >= 0) {
              globalSlot = ic.globalSlot;
            } else {
              const slot = this.globalIndex.get(ic.name);
              if (slot === undefined || !this.globalDefined[slot]) {
                throw new VMError(`optimized: undefined global ${ic.name}`, {
                  functionName: func.name,
                  pc,
                });
              }
              ic.globalSlot = slot;
              ic.version = this.globalsVersion;
              globalSlot = slot;
            }
            const obj = this.globalSlots[globalSlot];
            if (obj instanceof ShapedObject && obj.shape === ic.shape) {
              ic.hits++;
              stack[sp++] = obj.slots[ic.slot];
            } else {
              const propIC = ic;
              const savedName = propIC.name;
              propIC.name = ic.propName;
              stack[sp++] = this.loadPropIC(propIC, obj);
              propIC.name = savedName;
            }
            pc++;
            break;
          }
          case OP.LOAD_PROP_ADD_CONST:
            stack[sp - 1] = this.loadPropIC(ics[pc], stack[sp - 1]) + argC[pc];
            pc++;
            break;
          case OP.ADD:
            sp--;
            stack[sp - 1] += stack[sp];
            pc++;
            break;
          case OP.SUB:
            sp--;
            stack[sp - 1] -= stack[sp];
            pc++;
            break;
          case OP.MUL:
            sp--;
            stack[sp - 1] *= stack[sp];
            pc++;
            break;
          case OP.DIV:
            sp--;
            stack[sp - 1] /= stack[sp];
            pc++;
            break;
          case OP.MOD:
            sp--;
            stack[sp - 1] %= stack[sp];
            pc++;
            break;
          case OP.ADD_CONST:
            stack[sp - 1] += argC[pc];
            pc++;
            break;
          case OP.SUB_CONST:
            stack[sp - 1] -= argC[pc];
            pc++;
            break;
          case OP.ADD_STORE_LOCAL:
            sp--;
            locals[argA[pc]] = stack[sp - 1] + stack[sp];
            sp--;
            pc++;
            break;
          case OP.LOAD_LOCAL_ADD_CONST:
            stack[sp++] = locals[argA[pc]] + argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_SUB_CONST:
            stack[sp++] = locals[argA[pc]] - argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_MUL_CONST:
            stack[sp++] = locals[argA[pc]] * argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_MOD_CONST:
            stack[sp++] = locals[argA[pc]] % argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_LT_CONST:
            stack[sp++] = locals[argA[pc]] < argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_LE_CONST:
            stack[sp++] = locals[argA[pc]] <= argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_GT_CONST:
            stack[sp++] = locals[argA[pc]] > argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_GE_CONST:
            stack[sp++] = locals[argA[pc]] >= argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_EQ_CONST:
            stack[sp++] = valuesEqual(locals[argA[pc]], argC[pc]);
            pc++;
            break;
          case OP.LOAD_LOCAL_NE_CONST:
            stack[sp++] = !valuesEqual(locals[argA[pc]], argC[pc]);
            pc++;
            break;
          case OP.ADD_LOCAL_LOCAL:
            stack[sp++] = locals[argA[pc]] + locals[argB[pc]];
            pc++;
            break;
          case OP.SUB_LOCAL_LOCAL:
            stack[sp++] = locals[argA[pc]] - locals[argB[pc]];
            pc++;
            break;
          case OP.MUL_LOCAL_LOCAL:
            stack[sp++] = locals[argA[pc]] * locals[argB[pc]];
            pc++;
            break;
          case OP.LT_LOCAL_LOCAL:
            stack[sp++] = locals[argA[pc]] < locals[argB[pc]];
            pc++;
            break;
          case OP.ADD_LOCALS_STORE:
            locals[argD[pc]] = locals[argA[pc]] + locals[argB[pc]];
            pc++;
            break;
          case OP.SUB_LOCALS_STORE:
            locals[argD[pc]] = locals[argA[pc]] - locals[argB[pc]];
            pc++;
            break;
          case OP.MUL_LOCALS_STORE:
            locals[argD[pc]] = locals[argA[pc]] * locals[argB[pc]];
            pc++;
            break;
          case OP.LOAD_LOCAL_CONST_ADD_STORE:
            locals[argD[pc]] = locals[argA[pc]] + argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_CONST_SUB_STORE:
            locals[argD[pc]] = locals[argA[pc]] - argC[pc];
            pc++;
            break;
          case OP.LOAD_LOCAL_LT_CONST_JF:
            pc = locals[argA[pc]] < argC[pc] ? pc + 1 : argB[pc];
            break;
          case OP.LOAD_LOCAL_LE_CONST_JF:
            pc = locals[argA[pc]] <= argC[pc] ? pc + 1 : argB[pc];
            break;
          case OP.LOAD_LOCAL_GT_CONST_JF:
            pc = locals[argA[pc]] > argC[pc] ? pc + 1 : argB[pc];
            break;
          case OP.LOAD_LOCAL_GE_CONST_JF:
            pc = locals[argA[pc]] >= argC[pc] ? pc + 1 : argB[pc];
            break;
          case OP.LOAD_LOCAL_EQ_CONST_JF:
            pc = valuesEqual(locals[argA[pc]], argC[pc]) ? pc + 1 : argB[pc];
            break;
          case OP.LOAD_LOCAL_NE_CONST_JF:
            pc = !valuesEqual(locals[argA[pc]], argC[pc]) ? pc + 1 : argB[pc];
            break;
          case OP.LOAD_LOCAL_PROP:
            stack[sp++] = this.loadPropIC(ics[pc], locals[argA[pc]]);
            pc++;
            break;
          case OP.LOAD_LOCAL_PROP_ADD:
            stack[sp - 1] += this.loadPropIC(ics[pc], locals[argA[pc]]);
            pc++;
            break;
          case OP.LOAD_GLOBAL_LOCAL_MUL:
            stack[sp++] = this.globalSlots[this.resolveGlobalIC(ics[pc])] * locals[argA[pc]];
            pc++;
            break;
          case OP.INC_LOCAL_JUMP:
            locals[argA[pc]] += argC[pc];
            pc = argB[pc];
            break;
          case OP.ADD_RETURN: {
            sp--;
            const value = stack[sp - 1] + stack[sp];
            frames.pop();
            this.releaseFrame(frame);
            if (frames.length === 0) {
              this.steps += steps;
              this.calls += calls;
              if (maxDepth > this.maxFrameDepth) {
                this.maxFrameDepth = maxDepth;
              }
              return this.convertOut(value);
            }
            frame = frames[frames.length - 1];
            func = frame.func;
            ops = func.ops;
            argA = func.argA;
            argB = func.argB;
            argD = func.argD;
            argC = func.argC;
            ics = func.ics;
            locals = frame.locals;
            pc = frame.pc;
            stack[sp - 1] = value;
            break;
          }
          case OP.LOAD_LOCAL_RETURN: {
            const value = locals[argA[pc]];
            frames.pop();
            this.releaseFrame(frame);
            if (frames.length === 0) {
              this.steps += steps;
              this.calls += calls;
              if (maxDepth > this.maxFrameDepth) {
                this.maxFrameDepth = maxDepth;
              }
              return this.convertOut(value === undefined ? null : value);
            }
            frame = frames[frames.length - 1];
            func = frame.func;
            ops = func.ops;
            argA = func.argA;
            argB = func.argB;
            argD = func.argD;
            argC = func.argC;
            ics = func.ics;
            locals = frame.locals;
            pc = frame.pc;
            stack[sp++] = value;
            break;
          }
          case OP.NEG:
            stack[sp - 1] = -stack[sp - 1];
            pc++;
            break;
          case OP.NOT:
            stack[sp - 1] = !truthy(stack[sp - 1]);
            pc++;
            break;
          case OP.EQ:
            sp--;
            stack[sp - 1] = valuesEqual(stack[sp - 1], stack[sp]);
            pc++;
            break;
          case OP.NE:
            sp--;
            stack[sp - 1] = !valuesEqual(stack[sp - 1], stack[sp]);
            pc++;
            break;
          case OP.LT:
            sp--;
            stack[sp - 1] = stack[sp - 1] < stack[sp];
            pc++;
            break;
          case OP.LE:
            sp--;
            stack[sp - 1] = stack[sp - 1] <= stack[sp];
            pc++;
            break;
          case OP.GT:
            sp--;
            stack[sp - 1] = stack[sp - 1] > stack[sp];
            pc++;
            break;
          case OP.GE:
            sp--;
            stack[sp - 1] = stack[sp - 1] >= stack[sp];
            pc++;
            break;
          case OP.JUMP:
            pc = argA[pc];
            break;
          case OP.JUMP_IF_FALSE:
            pc = truthy(stack[--sp]) ? pc + 1 : argA[pc];
            break;
          case OP.JUMP_IF_TRUE:
            pc = truthy(stack[--sp]) ? argA[pc] : pc + 1;
            break;
          case OP.CALL: {
            const argc = argB[pc];
            frame.pc = pc + 1;
            const callee = this.acquireFrame(argA[pc]);
            const base = sp - argc;
            for (let i = 0; i < argc; i++) {
              callee.locals[i] = stack[base + i];
            }
            for (let i = argc; i < callee.locals.length; i++) {
              callee.locals[i] = null;
            }
            sp = base;
            frames.push(callee);
            frame = callee;
            func = frame.func;
            ops = func.ops;
            argA = func.argA;
            argB = func.argB;
            argD = func.argD;
            argC = func.argC;
            ics = func.ics;
            locals = frame.locals;
            pc = 0;
            calls++;
            if (frames.length > maxDepth) {
              maxDepth = frames.length;
            }
            break;
          }
          case OP.CALL_NATIVE: {
            const argc = argB[pc];
            const slot = this.resolveGlobalIC(ics[pc]);
            const native = this.globalSlots[slot];
            if (typeof native !== 'function') {
              throw new VMError(`optimized: native ${ics[pc].name} is not a function`, {
                functionName: func.name,
                pc,
              });
            }
            const callArgs = new Array(argc);
            for (let i = 0; i < argc; i++) {
              callArgs[i] = this.convertOut(stack[sp - argc + i]);
            }
            sp -= argc;
            const result = native(...callArgs);
            stack[sp++] = result === undefined ? null : this.convertIn(result);
            pc++;
            break;
          }
          case OP.RETURN: {
            const value = stack[--sp];
            frames.pop();
            this.releaseFrame(frame);
            if (frames.length === 0) {
              this.steps += steps;
              this.calls += calls;
              if (maxDepth > this.maxFrameDepth) {
                this.maxFrameDepth = maxDepth;
              }
              return this.convertOut(value === undefined ? null : value);
            }
            frame = frames[frames.length - 1];
            func = frame.func;
            ops = func.ops;
            argA = func.argA;
            argB = func.argB;
            argD = func.argD;
            argC = func.argC;
            ics = func.ics;
            locals = frame.locals;
            pc = frame.pc;
            stack[sp++] = value;
            break;
          }
          case OP.POP:
            sp--;
            pc++;
            break;
          case OP.DUP:
            stack[sp] = stack[sp - 1];
            sp++;
            pc++;
            break;
          case OP.SWAP: {
            const tmp = stack[sp - 1];
            stack[sp - 1] = stack[sp - 2];
            stack[sp - 2] = tmp;
            pc++;
            break;
          }
          case OP.NEW_OBJ:
            stack[sp++] = new ShapedObject(0);
            pc++;
            break;
          case OP.NEW_ARRAY: {
            const count = argA[pc];
            const items = new Array(count);
            for (let i = 0; i < count; i++) {
              items[i] = stack[sp - count + i];
            }
            sp -= count;
            stack[sp++] = items;
            pc++;
            break;
          }
          case OP.LOAD_INDEX: {
            const index = stack[--sp];
            const obj = stack[--sp];
            if (obj instanceof ShapedObject) {
              const slot = this.shapes.slotOf(obj.shape, String(index));
              stack[sp++] = slot >= 0 ? obj.slots[slot] : undefined;
            } else {
              stack[sp++] = obj[index];
            }
            pc++;
            break;
          }
          case OP.STORE_INDEX: {
            const value = stack[--sp];
            const index = stack[--sp];
            const obj = stack[--sp];
            if (obj instanceof ShapedObject) {
              const key = String(index);
              let slot = this.shapes.slotOf(obj.shape, key);
              if (slot < 0) {
                obj.shape = this.shapes.transition(obj.shape, key);
                slot = obj.slots.length;
                obj.slots.push(value);
              } else {
                obj.slots[slot] = value;
              }
            } else {
              obj[index] = value;
            }
            pc++;
            break;
          }
          case OP.LEN: {
            const value = stack[sp - 1];
            if (typeof value !== 'string' && !Array.isArray(value)) {
              throw new VMError(`optimized: LEN on ${typeNameOf(value)}`, {
                functionName: func.name,
                pc,
              });
            }
            stack[sp - 1] = value.length;
            pc++;
            break;
          }
          case OP.BIT_AND:
            sp--;
            stack[sp - 1] &= stack[sp];
            pc++;
            break;
          case OP.BIT_OR:
            sp--;
            stack[sp - 1] |= stack[sp];
            pc++;
            break;
          case OP.BIT_XOR:
            sp--;
            stack[sp - 1] ^= stack[sp];
            pc++;
            break;
          case OP.SHL:
            sp--;
            stack[sp - 1] <<= stack[sp];
            pc++;
            break;
          case OP.SHR:
            sp--;
            stack[sp - 1] >>= stack[sp];
            pc++;
            break;
          case OP.BIT_NOT:
            stack[sp - 1] = ~stack[sp - 1];
            pc++;
            break;
          case OP.AND:
            sp--;
            stack[sp - 1] = truthy(stack[sp - 1]) && truthy(stack[sp]);
            pc++;
            break;
          case OP.OR:
            sp--;
            stack[sp - 1] = truthy(stack[sp - 1]) || truthy(stack[sp]);
            pc++;
            break;
          case OP.TYPEOF: {
            const value = stack[sp - 1];
            stack[sp - 1] = value instanceof ShapedObject ? 'object' : typeNameOf(value);
            pc++;
            break;
          }
          case OP.IS_NULL:
            stack[sp - 1] = stack[sp - 1] === null;
            pc++;
            break;
          case OP.NOP:
            pc++;
            break;
          case OP.HALT: {
            const value = sp > 0 ? stack[--sp] : null;
            this.steps += steps;
            this.calls += calls;
            return this.convertOut(value);
          }
          default:
            throw new VMError(`optimized: unimplemented opcode ${opName(op)}`, {
              functionName: func.name,
              pc,
              op: opName(op),
            });
        }
      }
    } finally {
      while (frames.length > 0) {
        this.releaseFrame(frames.pop());
      }
    }
  }

  buildThreaded(func) {
    if (func.threaded) {
      return func.threaded;
    }
    const threaded = new Array(func.ops.length);
    for (let pc = 0; pc < func.ops.length; pc++) {
      const op = func.ops[pc];
      threaded[pc] = {
        op,
        h: HANDLERS[op],
        a: func.argA[pc],
        b: func.argB[pc],
        d: func.argD[pc],
        c: func.argC[pc],
        name: func.names[pc],
        ic: func.ics[pc],
      };
      if (!threaded[pc].h) {
        throw new VMError(`threaded: no handler for ${opName(op)}`);
      }
    }
    func.threaded = threaded;
    return threaded;
  }

  run(entryName = null, args = []) {
    return this.runThreaded(entryName, args);
  }

  runThreaded(entryName = null, args = []) {
    const entryIdx = this.entryIndex(entryName);
    const entryFn = this.compiled.functions[entryIdx];
    if (args.length !== entryFn.arity) {
      throw new VMError(
        `threaded: ${entryFn.name} takes ${entryFn.arity} args, got ${args.length}`,
      );
    }
    for (const fn of this.compiled.functions) {
      this.buildThreaded(fn);
    }
    const frame = this.acquireFrame(entryIdx);
    frame.locals.fill(null);
    for (let i = 0; i < args.length; i++) {
      frame.locals[i] = this.convertIn(args[i]);
    }
    const state = {
      stack: this.stack,
      sp: 0,
      frames: [frame],
      cur: frame,
      locals: frame.locals,
      done: false,
      result: null,
      steps: 0,
      calls: 1,
      stepLimit: this.maxSteps > 0 ? this.maxSteps : Infinity,
    };
    this._threaded = state;
    let pc = 0;
    try {
      while (!state.done) {
        const instr = state.cur.func.threaded[pc];
        state.steps++;
        if (state.steps > state.stepLimit) {
          throw new VMError(`threaded: step limit ${this.maxSteps} exceeded`, {
            functionName: state.cur.func.name,
            pc,
            op: opName(instr.op),
          });
        }
        if (this.profiler) {
          this.profiler.record(opName(instr.op), state.cur.func.name, pc);
        }
        pc = instr.h(this, instr, pc);
      }
    } finally {
      while (state.frames.length > 0) {
        this.releaseFrame(state.frames.pop());
      }
      this._threaded = null;
    }
    this.steps += state.steps;
    this.calls += state.calls;
    return this.convertOut(state.result === undefined ? null : state.result);
  }
}

function binaryHandler(compute) {
  return (vm, instr, pc) => {
    const t = vm._threaded;
    t.sp--;
    t.stack[t.sp - 1] = compute(t.stack[t.sp - 1], t.stack[t.sp]);
    return pc + 1;
  };
}

function unaryHandler(compute) {
  return (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp - 1] = compute(t.stack[t.sp - 1]);
    return pc + 1;
  };
}

export const HANDLERS = {
  [OP.CONST_NUM]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = instr.c;
    return pc + 1;
  },
  [OP.CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = vm.compiled.constants[instr.a];
    return pc + 1;
  },
  [OP.PUSH_NULL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = null;
    return pc + 1;
  },
  [OP.PUSH_TRUE]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = true;
    return pc + 1;
  },
  [OP.PUSH_FALSE]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = false;
    return pc + 1;
  },
  [OP.LOAD_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a];
    return pc + 1;
  },
  [OP.STORE_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.a] = t.stack[--t.sp];
    return pc + 1;
  },
  [OP.COPY_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.b] = t.locals[instr.a];
    return pc + 1;
  },
  [OP.INC_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.a] += instr.c;
    return pc + 1;
  },
  [OP.LOAD_GLOBAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    const ic = instr.ic;
    if (ic.version === vm.globalsVersion && ic.slot >= 0) {
      ic.hits++;
      t.stack[t.sp++] = vm.globalSlots[ic.slot];
    } else {
      t.stack[t.sp++] = vm.globalSlots[vm.resolveGlobalIC(ic)];
    }
    return pc + 1;
  },
  [OP.STORE_GLOBAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    const ic = instr.ic;
    let slot = vm.globalIndex.get(ic.name);
    if (slot === undefined) {
      slot = vm.allocateGlobal(ic.name);
    }
    ic.slot = slot;
    ic.version = vm.globalsVersion;
    vm.globalSlots[slot] = t.stack[--t.sp];
    vm.globalDefined[slot] = true;
    return pc + 1;
  },
  [OP.LOAD_PROP]: (vm, instr, pc) => {
    const t = vm._threaded;
    const obj = t.stack[t.sp - 1];
    const ic = instr.ic;
    if (obj instanceof ShapedObject && obj.shape === ic.shape) {
      ic.hits++;
      t.stack[t.sp - 1] = obj.slots[ic.slot];
    } else {
      t.stack[t.sp - 1] = vm.loadPropIC(ic, obj);
    }
    return pc + 1;
  },
  [OP.STORE_PROP]: (vm, instr, pc) => {
    const t = vm._threaded;
    const value = t.stack[--t.sp];
    const obj = t.stack[--t.sp];
    const ic = instr.ic;
    if (obj instanceof ShapedObject && obj.shape === ic.shape) {
      ic.hits++;
      obj.slots[ic.slot] = value;
    } else {
      vm.storePropIC(ic, obj, value);
    }
    return pc + 1;
  },
  [OP.LOAD_GLOBAL_PROP]: (vm, instr, pc) => {
    const t = vm._threaded;
    const ic = instr.ic;
    const slot = vm.globalIndex.get(ic.name);
    if (slot === undefined || !vm.globalDefined[slot]) {
      throw new VMError(`threaded: undefined global ${ic.name}`);
    }
    const obj = vm.globalSlots[slot];
    const saved = ic.name;
    ic.name = ic.propName;
    t.stack[t.sp++] = vm.loadPropIC(ic, obj);
    ic.name = saved;
    return pc + 1;
  },
  [OP.LOAD_PROP_ADD_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp - 1] = vm.loadPropIC(instr.ic, t.stack[t.sp - 1]) + instr.c;
    return pc + 1;
  },
  [OP.ADD]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] += t.stack[t.sp]; return pc + 1; },
  [OP.SUB]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] -= t.stack[t.sp]; return pc + 1; },
  [OP.MUL]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] *= t.stack[t.sp]; return pc + 1; },
  [OP.DIV]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] /= t.stack[t.sp]; return pc + 1; },
  [OP.MOD]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] %= t.stack[t.sp]; return pc + 1; },
  [OP.ADD_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp - 1] += instr.c;
    return pc + 1;
  },
  [OP.SUB_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp - 1] -= instr.c;
    return pc + 1;
  },
  [OP.ADD_STORE_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.sp -= 2;
    t.locals[instr.a] = t.stack[t.sp] + t.stack[t.sp + 1];
    return pc + 1;
  },
  [OP.LOAD_LOCAL_ADD_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] + instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_SUB_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] - instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_MUL_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] * instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_MOD_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] % instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_LT_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] < instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_LE_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] <= instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_GT_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] > instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_GE_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] >= instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_EQ_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = valuesEqual(t.locals[instr.a], instr.c);
    return pc + 1;
  },
  [OP.LOAD_LOCAL_NE_CONST]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = !valuesEqual(t.locals[instr.a], instr.c);
    return pc + 1;
  },
  [OP.ADD_LOCAL_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] + t.locals[instr.b];
    return pc + 1;
  },
  [OP.SUB_LOCAL_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] - t.locals[instr.b];
    return pc + 1;
  },
  [OP.MUL_LOCAL_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] * t.locals[instr.b];
    return pc + 1;
  },
  [OP.LT_LOCAL_LOCAL]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = t.locals[instr.a] < t.locals[instr.b];
    return pc + 1;
  },
  [OP.ADD_LOCALS_STORE]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.d] = t.locals[instr.a] + t.locals[instr.b];
    return pc + 1;
  },
  [OP.SUB_LOCALS_STORE]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.d] = t.locals[instr.a] - t.locals[instr.b];
    return pc + 1;
  },
  [OP.MUL_LOCALS_STORE]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.d] = t.locals[instr.a] * t.locals[instr.b];
    return pc + 1;
  },
  [OP.LOAD_LOCAL_CONST_ADD_STORE]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.d] = t.locals[instr.a] + instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_CONST_SUB_STORE]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.locals[instr.d] = t.locals[instr.a] - instr.c;
    return pc + 1;
  },
  [OP.LOAD_LOCAL_LT_CONST_JF]: (vm, instr, pc) =>
    (vm._threaded.locals[instr.a] < instr.c ? pc + 1 : instr.b),
  [OP.LOAD_LOCAL_LE_CONST_JF]: (vm, instr, pc) =>
    (vm._threaded.locals[instr.a] <= instr.c ? pc + 1 : instr.b),
  [OP.LOAD_LOCAL_GT_CONST_JF]: (vm, instr, pc) =>
    (vm._threaded.locals[instr.a] > instr.c ? pc + 1 : instr.b),
  [OP.LOAD_LOCAL_GE_CONST_JF]: (vm, instr, pc) =>
    (vm._threaded.locals[instr.a] >= instr.c ? pc + 1 : instr.b),
  [OP.LOAD_LOCAL_EQ_CONST_JF]: (vm, instr, pc) =>
    (valuesEqual(vm._threaded.locals[instr.a], instr.c) ? pc + 1 : instr.b),
  [OP.LOAD_LOCAL_NE_CONST_JF]: (vm, instr, pc) =>
    (!valuesEqual(vm._threaded.locals[instr.a], instr.c) ? pc + 1 : instr.b),
  [OP.NEG]: unaryHandler((a) => -a),
  [OP.NOT]: unaryHandler((a) => !truthy(a)),
  [OP.EQ]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] = valuesEqual(t.stack[t.sp - 1], t.stack[t.sp]); return pc + 1; },
  [OP.NE]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] = !valuesEqual(t.stack[t.sp - 1], t.stack[t.sp]); return pc + 1; },
  [OP.LT]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] = t.stack[t.sp - 1] < t.stack[t.sp]; return pc + 1; },
  [OP.LE]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] = t.stack[t.sp - 1] <= t.stack[t.sp]; return pc + 1; },
  [OP.GT]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] = t.stack[t.sp - 1] > t.stack[t.sp]; return pc + 1; },
  [OP.GE]: (vm, instr, pc) => { const t = vm._threaded; t.sp--; t.stack[t.sp - 1] = t.stack[t.sp - 1] >= t.stack[t.sp]; return pc + 1; },
  [OP.JUMP]: (vm, instr) => instr.a,
  [OP.JUMP_IF_FALSE]: (vm, instr, pc) => {
    const t = vm._threaded;
    return truthy(t.stack[--t.sp]) ? pc + 1 : instr.a;
  },
  [OP.JUMP_IF_TRUE]: (vm, instr, pc) => {
    const t = vm._threaded;
    return truthy(t.stack[--t.sp]) ? instr.a : pc + 1;
  },
  [OP.CALL]: (vm, instr, pc) => {
    const t = vm._threaded;
    const argc = instr.b;
    t.cur.pc = pc + 1;
    const callee = vm.acquireFrame(instr.a);
    const base = t.sp - argc;
    for (let i = 0; i < argc; i++) {
      callee.locals[i] = t.stack[base + i];
    }
    for (let i = argc; i < callee.locals.length; i++) {
      callee.locals[i] = null;
    }
    t.sp = base;
    t.frames.push(callee);
    t.cur = callee;
    t.locals = callee.locals;
    t.calls++;
    return 0;
  },
  [OP.CALL_NATIVE]: (vm, instr, pc) => {
    const t = vm._threaded;
    const argc = instr.b;
    const slot = vm.resolveGlobalIC(instr.ic);
    const native = vm.globalSlots[slot];
    if (typeof native !== 'function') {
      throw new VMError(`threaded: native ${instr.ic.name} is not a function`);
    }
    const callArgs = new Array(argc);
    for (let i = 0; i < argc; i++) {
      callArgs[i] = vm.convertOut(t.stack[t.sp - argc + i]);
    }
    t.sp -= argc;
    const result = native(...callArgs);
    t.stack[t.sp++] = result === undefined ? null : vm.convertIn(result);
    return pc + 1;
  },
  [OP.RETURN]: (vm, instr, pc) => {
    const t = vm._threaded;
    const value = t.stack[--t.sp];
    const finished = t.frames.pop();
    vm.releaseFrame(finished);
    if (t.frames.length === 0) {
      t.done = true;
      t.result = value;
      return -1;
    }
    t.cur = t.frames[t.frames.length - 1];
    t.locals = t.cur.locals;
    t.stack[t.sp++] = value;
    return t.cur.pc;
  },
  [OP.POP]: (vm, instr, pc) => {
    vm._threaded.sp--;
    return pc + 1;
  },
  [OP.DUP]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp] = t.stack[t.sp - 1];
    t.sp++;
    return pc + 1;
  },
  [OP.SWAP]: (vm, instr, pc) => {
    const t = vm._threaded;
    const tmp = t.stack[t.sp - 1];
    t.stack[t.sp - 1] = t.stack[t.sp - 2];
    t.stack[t.sp - 2] = tmp;
    return pc + 1;
  },
  [OP.NEW_OBJ]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.stack[t.sp++] = new ShapedObject(0);
    return pc + 1;
  },
  [OP.NEW_ARRAY]: (vm, instr, pc) => {
    const t = vm._threaded;
    const count = instr.a;
    const items = new Array(count);
    for (let i = 0; i < count; i++) {
      items[i] = t.stack[t.sp - count + i];
    }
    t.sp -= count;
    t.stack[t.sp++] = items;
    return pc + 1;
  },
  [OP.LOAD_INDEX]: (vm, instr, pc) => {
    const t = vm._threaded;
    const index = t.stack[--t.sp];
    const obj = t.stack[--t.sp];
    if (obj instanceof ShapedObject) {
      const slot = vm.shapes.slotOf(obj.shape, String(index));
      t.stack[t.sp++] = slot >= 0 ? obj.slots[slot] : undefined;
    } else {
      t.stack[t.sp++] = obj[index];
    }
    return pc + 1;
  },
  [OP.STORE_INDEX]: (vm, instr, pc) => {
    const t = vm._threaded;
    const value = t.stack[--t.sp];
    const index = t.stack[--t.sp];
    const obj = t.stack[--t.sp];
    if (obj instanceof ShapedObject) {
      const key = String(index);
      let slot = vm.shapes.slotOf(obj.shape, key);
      if (slot < 0) {
        obj.shape = vm.shapes.transition(obj.shape, key);
        slot = obj.slots.length;
        obj.slots.push(value);
      } else {
        obj.slots[slot] = value;
      }
    } else {
      obj[index] = value;
    }
    return pc + 1;
  },
  [OP.LEN]: (vm, instr, pc) => {
    const t = vm._threaded;
    const value = t.stack[t.sp - 1];
    if (typeof value !== 'string' && !Array.isArray(value)) {
      throw new VMError(`threaded: LEN on ${typeNameOf(value)}`);
    }
    t.stack[t.sp - 1] = value.length;
    return pc + 1;
  },
  [OP.BIT_AND]: binaryHandler((a, b) => a & b),
  [OP.BIT_OR]: binaryHandler((a, b) => a | b),
  [OP.BIT_XOR]: binaryHandler((a, b) => a ^ b),
  [OP.SHL]: binaryHandler((a, b) => a << b),
  [OP.SHR]: binaryHandler((a, b) => a >> b),
  [OP.BIT_NOT]: unaryHandler((a) => ~a),
  [OP.AND]: binaryHandler((a, b) => truthy(a) && truthy(b)),
  [OP.OR]: binaryHandler((a, b) => truthy(a) || truthy(b)),
  [OP.TYPEOF]: (vm, instr, pc) => {
    const t = vm._threaded;
    const value = t.stack[t.sp - 1];
    t.stack[t.sp - 1] = value instanceof ShapedObject ? 'object' : typeNameOf(value);
    return pc + 1;
  },
  [OP.IS_NULL]: unaryHandler((a) => a === null),
  [OP.NOP]: (vm, instr, pc) => pc + 1,
  [OP.LOAD_LOCAL_PROP]: (vm, instr, pc) => {
    const t = vm._threaded;
    const obj = t.locals[instr.a];
    const ic = instr.ic;
    if (obj instanceof ShapedObject && obj.shape === ic.shape) {
      ic.hits++;
      t.stack[t.sp++] = obj.slots[ic.slot];
    } else {
      t.stack[t.sp++] = vm.loadPropIC(ic, obj);
    }
    return pc + 1;
  },
  [OP.LOAD_LOCAL_PROP_ADD]: (vm, instr, pc) => {
    const t = vm._threaded;
    const obj = t.locals[instr.a];
    const ic = instr.ic;
    if (obj instanceof ShapedObject && obj.shape === ic.shape) {
      ic.hits++;
      t.stack[t.sp - 1] += obj.slots[ic.slot];
    } else {
      t.stack[t.sp - 1] += vm.loadPropIC(ic, obj);
    }
    return pc + 1;
  },
  [OP.LOAD_GLOBAL_LOCAL_MUL]: (vm, instr, pc) => {
    const t = vm._threaded;
    const ic = instr.ic;
    if (ic.version === vm.globalsVersion && ic.slot >= 0) {
      ic.hits++;
      t.stack[t.sp++] = vm.globalSlots[ic.slot] * t.locals[instr.a];
    } else {
      t.stack[t.sp++] = vm.globalSlots[vm.resolveGlobalIC(ic)] * t.locals[instr.a];
    }
    return pc + 1;
  },
  [OP.INC_LOCAL_JUMP]: (vm, instr) => {
    const t = vm._threaded;
    t.locals[instr.a] += instr.c;
    return instr.b;
  },
  [OP.ADD_RETURN]: (vm, instr, pc) => {
    const t = vm._threaded;
    t.sp--;
    const value = t.stack[t.sp - 1] + t.stack[t.sp];
    t.sp--;
    const finished = t.frames.pop();
    vm.releaseFrame(finished);
    if (t.frames.length === 0) {
      t.done = true;
      t.result = value;
      return -1;
    }
    t.cur = t.frames[t.frames.length - 1];
    t.locals = t.cur.locals;
    t.stack[t.sp++] = value;
    return t.cur.pc;
  },
  [OP.LOAD_LOCAL_RETURN]: (vm, instr, pc) => {
    const t = vm._threaded;
    const value = t.locals[instr.a];
    const finished = t.frames.pop();
    vm.releaseFrame(finished);
    if (t.frames.length === 0) {
      t.done = true;
      t.result = value;
      return -1;
    }
    t.cur = t.frames[t.frames.length - 1];
    t.locals = t.cur.locals;
    t.stack[t.sp++] = value;
    return t.cur.pc;
  },
  [OP.HALT]: (vm) => {
    const t = vm._threaded;
    t.done = true;
    t.result = t.sp > 0 ? t.stack[--t.sp] : null;
    return -1;
  },
};

export function runOptimized(program, options = {}) {
  const vm = new OptimizedVM(program, options);
  const value = options.typed
    ? vm.runTyped(options.entry || null, options.args || [])
    : vm.run(options.entry || null, options.args || []);
  return { value, vm, stats: vm.stats() };
}
