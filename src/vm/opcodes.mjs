const DEFINITIONS = [
  ["CONSTANT", ["const"], "push constants[const]"],
  ["NIL", [], "push none"],
  ["TRUE", [], "push true"],
  ["FALSE", [], "push false"],
  ["MISSING", [], "push the missing-argument sentinel"],
  ["POP", [], "discard the top stack value"],
  ["POP_N", ["count"], "discard count stack values"],
  ["DUP", [], "duplicate the top stack value"],
  ["DUP2", [], "duplicate the top two stack values in order"],
  ["SWAP", [], "swap the top two stack values"],
  ["ROT3", [], "rotate the top three stack values"],
  ["GET_LOCAL", ["slot"], "push a local slot of the current frame"],
  ["SET_LOCAL", ["slot"], "copy the top value into a local slot, leaving it on the stack"],
  ["GET_UPVALUE", ["index"], "push a captured upvalue"],
  ["SET_UPVALUE", ["index"], "copy the top value into an upvalue, leaving it on the stack"],
  ["CLOSE_UPVALUES", ["slot"], "close open upvalues at or above a frame slot"],
  ["GET_GLOBAL", ["name"], "push a global by constant name"],
  ["DEFINE_GLOBAL", ["name", "isConst"], "pop a value and define a global"],
  ["SET_GLOBAL", ["name"], "copy the top value into a global, creating it when absent"],
  ["EQUAL", [], "deep equality of the top two values"],
  ["NOT_EQUAL", [], "negated deep equality of the top two values"],
  ["GREATER", [], "greater-than comparison"],
  ["GREATER_EQUAL", [], "greater-or-equal comparison"],
  ["LESS", [], "less-than comparison"],
  ["LESS_EQUAL", [], "less-or-equal comparison"],
  ["ADD", [], "pawlang addition, string join or tuple addition"],
  ["SUBTRACT", [], "numeric subtraction"],
  ["MULTIPLY", [], "numeric multiplication or string repetition"],
  ["DIVIDE", [], "numeric division with a zero check"],
  ["MODULO", [], "numeric modulo with a zero check"],
  ["BIT_AND", [], "bitwise and"],
  ["BIT_OR", [], "bitwise or"],
  ["BIT_XOR", [], "bitwise xor"],
  ["SHIFT_LEFT", [], "bitwise shift left"],
  ["SHIFT_RIGHT", [], "bitwise shift right"],
  ["IN", [], "membership test"],
  ["NOT_IN", [], "negated membership test"],
  ["RANGE", ["inclusive"], "build a numeric range array"],
  ["NOT", [], "logical negation by pawlang truthiness"],
  ["NEGATE", [], "numeric or numeric-array negation"],
  ["TO_STRING", [], "format the top value as a string"],
  ["IS_MISSING", [], "test the top value against the missing sentinel"],
  ["THROW_MISSING", ["name"], "raise a missing-argument error"],
  ["JUMP", ["offset"], "unconditional forward jump"],
  ["JUMP_IF_FALSE", ["offset"], "pop a value and jump when it is falsy"],
  ["JUMP_IF_TRUE", ["offset"], "pop a value and jump when it is truthy"],
  ["JUMP_IF_FALSE_PEEK", ["offset"], "jump when the top value is falsy, keeping it"],
  ["JUMP_IF_TRUE_PEEK", ["offset"], "jump when the top value is truthy, keeping it"],
  ["LOOP", ["offset"], "unconditional backward jump"],
  ["CALL", [], "call callee with an argument array and a named-argument object"],
  ["RETURN", [], "return the top value from the current frame"],
  ["CLOSURE", ["const"], "create a closure, followed by upvalue descriptor pairs"],
  ["EMPTY_ARRAY", [], "push a fresh heap-tracked array"],
  ["ARRAY_APPEND", [], "append a value to the array below it, leaving the array"],
  ["ARRAY_EXTEND", [], "extend the array below a spread value, leaving the array"],
  ["EMPTY_OBJECT", [], "push a fresh heap-tracked object"],
  ["GET_MEMBER", ["name"], "read a named member of the top value"],
  ["SET_MEMBER", ["name"], "write a named member, leaving the written value"],
  ["GET_INDEX", [], "read an indexed element"],
  ["SET_INDEX", [], "write an indexed element, leaving the written value"],
  ["LEN", [], "length of an array, string or object"],
  ["TO_ITERABLE", [], "convert a value to the array a for-in loop walks"],
  ["TAG_MATCH", ["tag"], "test the top value against a match tag, leaving a boolean"],
  ["TAG_PAYLOAD", ["index"], "extract one payload binding from a tagged value"],
  ["INC_LOCAL", ["slot", "delta", "prefix"], "increment or decrement a local"],
  ["INC_UPVALUE", ["index", "delta", "prefix"], "increment or decrement an upvalue"],
  ["INC_GLOBAL", ["name", "delta", "prefix"], "increment or decrement a global"],
  ["INC_MEMBER", ["name", "delta", "prefix"], "increment or decrement a member"],
  ["INC_INDEX", ["delta", "prefix"], "increment or decrement an indexed element"],
  ["SET_RESULT", [], "pop a value into the script result register"],
  ["BUILD_NAMED", [], "push a fresh named-argument object"],
  ["SET_NAMED", ["name"], "write a named argument, leaving the argument object"],
  ["CHECK_CALLABLE", [], "verify the callee below the arguments is callable"],
  ["ASSERT", ["name"], "raise when the top value is falsy"],
  ["TYPE_OF", [], "replace the top value with its pawlang type name"],
  ["PRINT_TOP", [], "print and keep the top value for debugger traces"],
  ["RETURN_RESULT", [], "return the script result register from the current frame"],
];
export const Op = {};
export const OP_INFO = [];
for (let i = 0; i < DEFINITIONS.length; i++) {
  const [name, operands, description] = DEFINITIONS[i];
  Op[name] = i;
  OP_INFO.push(Object.freeze({ code: i, name, operands: Object.freeze([...operands]), description }));
}
Object.freeze(Op);
Object.freeze(OP_INFO);
export const OP_COUNT = DEFINITIONS.length;
export function opcodeName(code) {
  const info = OP_INFO[code];
  return info ? info.name : `UNKNOWN_${code}`;
}
export function opcodeInfo(code) {
  return OP_INFO[code] ?? null;
}
export function operandCount(code) {
  const info = OP_INFO[code];
  return info ? info.operands.length : 0;
}
export function operandNames(code) {
  const info = OP_INFO[code];
  return info ? [...info.operands] : [];
}
export function isValidOpcode(code) {
  return Number.isInteger(code) && code >= 0 && code < OP_COUNT;
}
export function isJumpOpcode(code) {
  return code === Op.JUMP || code === Op.JUMP_IF_FALSE || code === Op.JUMP_IF_TRUE
    || code === Op.JUMP_IF_FALSE_PEEK || code === Op.JUMP_IF_TRUE_PEEK || code === Op.LOOP;
}
export function isConditionalJump(code) {
  return code === Op.JUMP_IF_FALSE || code === Op.JUMP_IF_TRUE
    || code === Op.JUMP_IF_FALSE_PEEK || code === Op.JUMP_IF_TRUE_PEEK;
}
export function jumpDirection(code) {
  if (code === Op.LOOP) return -1;
  if (isJumpOpcode(code)) return 1;
  return 0;
}
export function stackEffect(code) {
  switch (code) {
    case Op.CONSTANT: case Op.NIL: case Op.TRUE: case Op.FALSE: case Op.MISSING:
    case Op.GET_LOCAL: case Op.GET_UPVALUE: case Op.GET_GLOBAL: case Op.EMPTY_ARRAY:
    case Op.EMPTY_OBJECT: case Op.BUILD_NAMED: case Op.DUP:
      return 1;
    case Op.DUP2:
      return 2;
    case Op.POP: case Op.DEFINE_GLOBAL: case Op.SET_RESULT:
    case Op.JUMP_IF_FALSE: case Op.JUMP_IF_TRUE:
      return -1;
    case Op.EQUAL: case Op.NOT_EQUAL: case Op.GREATER: case Op.GREATER_EQUAL:
    case Op.LESS: case Op.LESS_EQUAL: case Op.ADD: case Op.SUBTRACT:
    case Op.MULTIPLY: case Op.DIVIDE: case Op.MODULO: case Op.BIT_AND:
    case Op.BIT_OR: case Op.BIT_XOR: case Op.SHIFT_LEFT: case Op.SHIFT_RIGHT:
    case Op.IN: case Op.NOT_IN: case Op.GET_INDEX: case Op.ARRAY_APPEND:
    case Op.ARRAY_EXTEND:
      return -1;
    case Op.RANGE: case Op.SET_INDEX: case Op.CALL:
      return -1;
    case Op.SET_MEMBER: case Op.INC_INDEX:
      return -1;
    default:
      return 0;
  }
}
export function describeOpcode(code) {
  const info = OP_INFO[code];
  if (!info) return `unknown opcode ${code}`;
  const ops = info.operands.length ? ` ${info.operands.join(" ")}` : "";
  return `${info.name}${ops} — ${info.description}`;
}
export function listOpcodes() {
  return OP_INFO.map((info) => ({ ...info, operands: [...info.operands] }));
}
export function opcodeByName(name) {
  const code = Op[String(name).toUpperCase()];
  return code === undefined ? null : code;
}
