// x86-64 register file description and System V AMD64 ABI facts.
// Register codes are the 4-bit values used in ModRM/SIB/opcode fields;
// the low three bits go in the field, the fourth bit goes in REX.

const DEFINITIONS = [
  // base, code, r32, r16, r8, calleeSaved
  ['rax', 0, 'eax', 'ax', 'al', false],
  ['rcx', 1, 'ecx', 'cx', 'cl', false],
  ['rdx', 2, 'edx', 'dx', 'dl', false],
  ['rbx', 3, 'ebx', 'bx', 'bl', true],
  ['rsp', 4, 'esp', 'sp', 'spl', true],
  ['rbp', 5, 'ebp', 'bp', 'bpl', true],
  ['rsi', 6, 'esi', 'si', 'sil', false],
  ['rdi', 7, 'edi', 'di', 'dil', false],
  ['r8', 8, 'r8d', 'r8w', 'r8b', false],
  ['r9', 9, 'r9d', 'r9w', 'r9b', false],
  ['r10', 10, 'r10d', 'r10w', 'r10b', false],
  ['r11', 11, 'r11d', 'r11w', 'r11b', false],
  ['r12', 12, 'r12d', 'r12w', 'r12b', true],
  ['r13', 13, 'r13d', 'r13w', 'r13b', true],
  ['r14', 14, 'r14d', 'r14w', 'r14b', true],
  ['r15', 15, 'r15d', 'r15w', 'r15b', true],
];

export const REGISTERS = DEFINITIONS.map(([base, code, r32, r16, r8, calleeSaved]) => ({
  base,
  code,
  names: { 64: base, 32: r32, 16: r16, 8: r8 },
  calleeSaved,
}));

const BY_NAME = new Map();
for (const reg of REGISTERS) {
  for (const [size, name] of Object.entries(reg.names)) {
    BY_NAME.set(name, { name, base: reg.base, code: reg.code, size: Number(size), calleeSaved: reg.calleeSaved });
  }
}
const BY_BASE = new Map(REGISTERS.map((reg) => [reg.base, reg]));

export function parseRegister(name) {
  if (typeof name !== 'string') return null;
  return BY_NAME.get(name.toLowerCase()) ?? null;
}

export function isRegister(name) {
  return parseRegister(name) !== null;
}

export function requireRegister(name) {
  const reg = parseRegister(name);
  if (!reg) throw new Error(`unknown register: ${name}`);
  return reg;
}

export function registerCode(name) {
  return requireRegister(name).code;
}

export function registerSize(name) {
  return requireRegister(name).size;
}

export function baseRegister(name) {
  return requireRegister(name).base;
}

export function sizedRegister(base, size) {
  const reg = BY_BASE.get(baseRegister(base));
  const name = reg.names[size];
  if (!name) throw new Error(`register ${base} has no ${size}-bit form`);
  return name;
}

export function isCalleeSaved(name) {
  return requireRegister(name).calleeSaved;
}

export function isExtended(name) {
  return requireRegister(name).code >= 8;
}

// A REX prefix is mandatory for spl/bpl/sil/dil and any r8-r15 form,
// even at 8/32-bit operand size where REX.W itself is clear.
export function needsRex(name) {
  const reg = requireRegister(name);
  if (reg.code >= 8) return true;
  return reg.size === 8 && ['spl', 'bpl', 'sil', 'dil'].includes(reg.name);
}

// System V AMD64: integer/pointer arguments, in order.
export const ARG_REGISTERS = ['rdi', 'rsi', 'rdx', 'rcx', 'r8', 'r9'];
export const RETURN_REGISTER = 'rax';
export const STACK_POINTER = 'rsp';
export const FRAME_POINTER = 'rbp';
// Red zone below rsp that leaf functions may use; we never rely on it
// because generated code makes calls, but the constant is ABI truth.
export const RED_ZONE_BYTES = 128;
export const STACK_ALIGNMENT = 16;

export const CALLEE_SAVED = REGISTERS.filter((r) => r.calleeSaved && r.base !== 'rsp' && r.base !== 'rbp').map((r) => r.base);
export const CALLER_SAVED = REGISTERS.filter((r) => !r.calleeSaved).map((r) => r.base);

// Registers the allocator may hand out. Callee-saved registers survive
// calls; r10/r11 are only usable for values that do not cross a call.
// rax/rcx/rdx/rsi/rdi/r8/r9 are reserved as codegen scratch/argument
// registers so operand staging can never clobber an allocated value.
export const ALLOCATABLE_CALLEE_SAVED = ['rbx', 'r12', 'r13', 'r14', 'r15'];
export const ALLOCATABLE_CALLER_SAVED = ['r10', 'r11'];
export const ALLOCATABLE = [...ALLOCATABLE_CALLEE_SAVED, ...ALLOCATABLE_CALLER_SAVED];
export const SCRATCH_REGISTERS = ['rax', 'rcx', 'rdx'];

// Condition codes (low nibble of 0F 8x / 0F 9x opcodes).
export const CONDITION_CODES = {
  o: 0x0, no: 0x1, b: 0x2, c: 0x2, nae: 0x2, ae: 0x3, nc: 0x3, nb: 0x3,
  e: 0x4, z: 0x4, ne: 0x5, nz: 0x5, be: 0x6, na: 0x6, a: 0x7, nbe: 0x7,
  s: 0x8, ns: 0x9, p: 0xa, pe: 0xa, np: 0xb, po: 0xb,
  l: 0xc, nge: 0xc, ge: 0xd, nl: 0xd, le: 0xe, ng: 0xe, g: 0xf, nle: 0xf,
};

export const CONDITION_NAMES = [
  'o', 'no', 'b', 'ae', 'e', 'ne', 'be', 'a',
  's', 'ns', 'p', 'np', 'l', 'ge', 'le', 'g',
];

const INVERSE = {
  o: 'no', no: 'o', b: 'ae', ae: 'b', e: 'ne', ne: 'e', be: 'a', a: 'be',
  s: 'ns', ns: 's', p: 'np', np: 'p', l: 'ge', ge: 'l', le: 'g', g: 'le',
  z: 'nz', nz: 'z', c: 'nc', nc: 'c',
};

export function conditionCode(name) {
  const code = CONDITION_CODES[String(name).toLowerCase()];
  if (code === undefined) throw new Error(`unknown condition code: ${name}`);
  return code;
}

export function conditionName(code) {
  const name = CONDITION_NAMES[code & 0xf];
  if (!name) throw new Error(`unknown condition code value: ${code}`);
  return name;
}

export function invertCondition(name) {
  const inverse = INVERSE[String(name).toLowerCase()];
  if (!inverse) throw new Error(`cannot invert condition: ${name}`);
  return inverse;
}

// Signed comparisons as produced by `cmp lhs, rhs` (which computes lhs-rhs).
export const COMPARISON_CONDITIONS = {
  '==': 'e',
  '!=': 'ne',
  '<': 'l',
  '<=': 'le',
  '>': 'g',
  '>=': 'ge',
};

export function conditionForComparison(operator) {
  const cond = COMPARISON_CONDITIONS[operator];
  if (!cond) throw new Error(`not a comparison operator: ${operator}`);
  return cond;
}

export function isComparison(operator) {
  return Object.hasOwn(COMPARISON_CONDITIONS, operator);
}

// Swapping cmp operands flips the relation: a < b  ==  b > a.
export const SWAPPED_COMPARISON = {
  '==': '==', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=',
};

export function alignUp(value, alignment) {
  if (!Number.isInteger(alignment) || alignment <= 0 || (alignment & (alignment - 1)) !== 0) {
    throw new Error(`alignment must be a positive power of two, got ${alignment}`);
  }
  return Math.ceil(value / alignment) * alignment;
}

export function fitsSigned(value, bits) {
  const v = BigInt(value);
  const min = -(1n << BigInt(bits - 1));
  const max = (1n << BigInt(bits - 1)) - 1n;
  return v >= min && v <= max;
}

export function fitsUnsigned(value, bits) {
  const v = BigInt(value);
  return v >= 0n && v < (1n << BigInt(bits));
}
