// Opcode definitions for the perf mini-VM.
// Baseline programs store opcode *names* (strings) in instruction objects.
// The optimizing compiler lowers them to the numeric codes defined here and
// may fuse sequences into superinstructions (codes >= 100).

export const OP = Object.freeze({
  CONST: 0,
  PUSH_NULL: 1,
  PUSH_TRUE: 2,
  PUSH_FALSE: 3,
  LOAD_LOCAL: 4,
  STORE_LOCAL: 5,
  LOAD_GLOBAL: 6,
  STORE_GLOBAL: 7,
  LOAD_PROP: 8,
  STORE_PROP: 9,
  ADD: 10,
  SUB: 11,
  MUL: 12,
  DIV: 13,
  MOD: 14,
  NEG: 15,
  NOT: 16,
  EQ: 17,
  NE: 18,
  LT: 19,
  LE: 20,
  GT: 21,
  GE: 22,
  JUMP: 23,
  JUMP_IF_FALSE: 24,
  JUMP_IF_TRUE: 25,
  CALL: 26,
  CALL_NATIVE: 27,
  RETURN: 28,
  POP: 29,
  DUP: 30,
  SWAP: 31,
  NEW_OBJ: 32,
  NEW_ARRAY: 33,
  LOAD_INDEX: 34,
  STORE_INDEX: 35,
  LEN: 36,
  BIT_AND: 37,
  BIT_OR: 38,
  BIT_XOR: 39,
  SHL: 40,
  SHR: 41,
  BIT_NOT: 42,
  AND: 43,
  OR: 44,
  HALT: 45,
  NOP: 46,
  TYPEOF: 47,
  IS_NULL: 48,
  // Superinstructions produced only by the optimizing compiler.
  CONST_NUM: 100,
  LOAD_LOCAL_ADD_CONST: 101,
  LOAD_LOCAL_SUB_CONST: 102,
  LOAD_LOCAL_MUL_CONST: 103,
  LOAD_LOCAL_MOD_CONST: 104,
  LOAD_LOCAL_LT_CONST: 105,
  LOAD_LOCAL_LE_CONST: 106,
  LOAD_LOCAL_GT_CONST: 107,
  LOAD_LOCAL_GE_CONST: 108,
  LOAD_LOCAL_EQ_CONST: 109,
  LOAD_LOCAL_NE_CONST: 110,
  ADD_LOCAL_LOCAL: 111,
  SUB_LOCAL_LOCAL: 112,
  MUL_LOCAL_LOCAL: 113,
  LT_LOCAL_LOCAL: 114,
  ADD_CONST: 115,
  SUB_CONST: 116,
  INC_LOCAL: 117,
  LOAD_GLOBAL_PROP: 118,
  LOAD_PROP_ADD_CONST: 119,
  ADD_STORE_LOCAL: 120,
  COPY_LOCAL: 121,
  LOAD_LOCAL_LT_CONST_JF: 122,
  LOAD_LOCAL_LE_CONST_JF: 123,
  LOAD_LOCAL_GT_CONST_JF: 124,
  LOAD_LOCAL_GE_CONST_JF: 125,
  LOAD_LOCAL_EQ_CONST_JF: 126,
  LOAD_LOCAL_NE_CONST_JF: 127,
  ADD_LOCALS_STORE: 128,
  LOAD_LOCAL_CONST_ADD_STORE: 129,
  LOAD_LOCAL_CONST_SUB_STORE: 130,
  MUL_LOCALS_STORE: 131,
  SUB_LOCALS_STORE: 132,
  LOAD_LOCAL_PROP: 133,
  LOAD_LOCAL_PROP_ADD: 134,
  INC_LOCAL_JUMP: 135,
  ADD_RETURN: 136,
  LOAD_LOCAL_RETURN: 137,
  LOAD_GLOBAL_LOCAL_MUL: 138,
});

export const OP_NAMES = [];
for (const [name, code] of Object.entries(OP)) {
  OP_NAMES[code] = name;
}

export const BASE_OP_COUNT = 49;
export const SUPER_OP_START = 100;

export function isSuperOp(code) {
  return code >= SUPER_OP_START;
}

export function isKnownOpName(name) {
  return Object.prototype.hasOwnProperty.call(OP, name);
}

export function opName(code) {
  const name = OP_NAMES[code];
  if (name === undefined) {
    return `UNKNOWN_${code}`;
  }
  return name;
}

// Number of explicit operands (a, b) each base opcode carries in a program.
export const OP_OPERANDS = Object.freeze({
  CONST: 1,
  PUSH_NULL: 0,
  PUSH_TRUE: 0,
  PUSH_FALSE: 0,
  LOAD_LOCAL: 1,
  STORE_LOCAL: 1,
  LOAD_GLOBAL: 1,
  STORE_GLOBAL: 1,
  LOAD_PROP: 1,
  STORE_PROP: 1,
  ADD: 0,
  SUB: 0,
  MUL: 0,
  DIV: 0,
  MOD: 0,
  NEG: 0,
  NOT: 0,
  EQ: 0,
  NE: 0,
  LT: 0,
  LE: 0,
  GT: 0,
  GE: 0,
  JUMP: 1,
  JUMP_IF_FALSE: 1,
  JUMP_IF_TRUE: 1,
  CALL: 2,
  CALL_NATIVE: 2,
  RETURN: 0,
  POP: 0,
  DUP: 0,
  SWAP: 0,
  NEW_OBJ: 0,
  NEW_ARRAY: 1,
  LOAD_INDEX: 0,
  STORE_INDEX: 0,
  LEN: 0,
  BIT_AND: 0,
  BIT_OR: 0,
  BIT_XOR: 0,
  SHL: 0,
  SHR: 0,
  BIT_NOT: 0,
  AND: 0,
  OR: 0,
  HALT: 0,
  NOP: 0,
  TYPEOF: 0,
  IS_NULL: 0,
});

// Stack effect [popped, pushed] for base opcodes. CALL / CALL_NATIVE /
// NEW_ARRAY depend on their operand and are handled by stackEffect().
export const OP_STACK_EFFECT = Object.freeze({
  CONST: [0, 1],
  PUSH_NULL: [0, 1],
  PUSH_TRUE: [0, 1],
  PUSH_FALSE: [0, 1],
  LOAD_LOCAL: [0, 1],
  STORE_LOCAL: [1, 0],
  LOAD_GLOBAL: [0, 1],
  STORE_GLOBAL: [1, 0],
  LOAD_PROP: [1, 1],
  STORE_PROP: [2, 0],
  ADD: [2, 1],
  SUB: [2, 1],
  MUL: [2, 1],
  DIV: [2, 1],
  MOD: [2, 1],
  NEG: [1, 1],
  NOT: [1, 1],
  EQ: [2, 1],
  NE: [2, 1],
  LT: [2, 1],
  LE: [2, 1],
  GT: [2, 1],
  GE: [2, 1],
  JUMP: [0, 0],
  JUMP_IF_FALSE: [1, 0],
  JUMP_IF_TRUE: [1, 0],
  CALL: [0, 1],
  CALL_NATIVE: [0, 1],
  RETURN: [1, 0],
  POP: [1, 0],
  DUP: [1, 2],
  SWAP: [2, 2],
  NEW_OBJ: [0, 1],
  NEW_ARRAY: [0, 1],
  LOAD_INDEX: [2, 1],
  STORE_INDEX: [3, 0],
  LEN: [1, 1],
  BIT_AND: [2, 1],
  BIT_OR: [2, 1],
  BIT_XOR: [2, 1],
  SHL: [2, 1],
  SHR: [2, 1],
  BIT_NOT: [1, 1],
  AND: [2, 1],
  OR: [2, 1],
  HALT: [0, 0],
  NOP: [0, 0],
  TYPEOF: [1, 1],
  IS_NULL: [1, 1],
});

export function stackEffect(instr) {
  if (instr.op === 'CALL' || instr.op === 'CALL_NATIVE') {
    return [instr.b, 1];
  }
  if (instr.op === 'NEW_ARRAY') {
    return [instr.a, 1];
  }
  const effect = OP_STACK_EFFECT[instr.op];
  if (!effect) {
    throw new Error(`unknown opcode ${instr.op}`);
  }
  return effect;
}

export const OP_CATEGORY = Object.freeze({
  CONST: 'constant',
  PUSH_NULL: 'constant',
  PUSH_TRUE: 'constant',
  PUSH_FALSE: 'constant',
  LOAD_LOCAL: 'local',
  STORE_LOCAL: 'local',
  LOAD_GLOBAL: 'global',
  STORE_GLOBAL: 'global',
  LOAD_PROP: 'property',
  STORE_PROP: 'property',
  ADD: 'arithmetic',
  SUB: 'arithmetic',
  MUL: 'arithmetic',
  DIV: 'arithmetic',
  MOD: 'arithmetic',
  NEG: 'arithmetic',
  NOT: 'logic',
  EQ: 'comparison',
  NE: 'comparison',
  LT: 'comparison',
  LE: 'comparison',
  GT: 'comparison',
  GE: 'comparison',
  JUMP: 'control',
  JUMP_IF_FALSE: 'control',
  JUMP_IF_TRUE: 'control',
  CALL: 'call',
  CALL_NATIVE: 'call',
  RETURN: 'call',
  POP: 'stack',
  DUP: 'stack',
  SWAP: 'stack',
  NEW_OBJ: 'object',
  NEW_ARRAY: 'object',
  LOAD_INDEX: 'object',
  STORE_INDEX: 'object',
  LEN: 'object',
  BIT_AND: 'bitwise',
  BIT_OR: 'bitwise',
  BIT_XOR: 'bitwise',
  SHL: 'bitwise',
  SHR: 'bitwise',
  BIT_NOT: 'bitwise',
  AND: 'logic',
  OR: 'logic',
  HALT: 'control',
  NOP: 'control',
  TYPEOF: 'object',
  IS_NULL: 'logic',
});

export function opCategory(name) {
  return OP_CATEGORY[name] || 'superinstruction';
}

export function isJumpOp(name) {
  return name === 'JUMP' || name === 'JUMP_IF_FALSE' || name === 'JUMP_IF_TRUE';
}

export function isTerminatorOp(name) {
  return name === 'RETURN' || name === 'HALT' || name === 'JUMP';
}

export function isComparisonOp(name) {
  return name === 'EQ' || name === 'NE' || name === 'LT' || name === 'LE' || name === 'GT' || name === 'GE';
}

export function isBinaryOp(name) {
  const cat = opCategory(name);
  return cat === 'arithmetic' || cat === 'comparison' || cat === 'bitwise' || cat === 'logic';
}

// Opcodes whose operand `a` indexes the constant pool and must hold a string.
export const NAME_OPERAND_OPS = new Set([
  'LOAD_GLOBAL',
  'STORE_GLOBAL',
  'LOAD_PROP',
  'STORE_PROP',
  'CALL_NATIVE',
]);

export class VMError extends Error {
  constructor(message, context = {}) {
    super(message);
    this.name = 'VMError';
    this.functionName = context.functionName || null;
    this.pc = context.pc === undefined ? -1 : context.pc;
    this.op = context.op || null;
  }

  describe() {
    const where = this.functionName ? ` in ${this.functionName}` : '';
    const at = this.pc >= 0 ? ` at pc=${this.pc}` : '';
    const op = this.op ? ` (${this.op})` : '';
    return `${this.name}: ${this.message}${where}${at}${op}`;
  }
}

export function typeNameOf(value) {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

export function truthy(value) {
  return value !== null && value !== false && value !== 0 && value !== '';
}

export function valuesEqual(a, b) {
  if (a === b) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }
  return false;
}
