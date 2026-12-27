import { CompileError } from './errors.mjs';
import { describeValue } from './values.mjs';
export const OPCODES = Object.freeze({
  PUSH_LITERAL: 'PUSH_LITERAL',
  PUSH_SELF: 'PUSH_SELF',
  PUSH_NIL: 'PUSH_NIL',
  PUSH_TRUE: 'PUSH_TRUE',
  PUSH_FALSE: 'PUSH_FALSE',
  PUSH_VAR: 'PUSH_VAR',
  STORE_VAR: 'STORE_VAR',
  POP: 'POP',
  DUP: 'DUP',
  SEND: 'SEND',
  SEND_SUPER: 'SEND_SUPER',
  MAKE_BLOCK: 'MAKE_BLOCK',
  MAKE_ARRAY: 'MAKE_ARRAY',
  MAKE_BYTE_ARRAY: 'MAKE_BYTE_ARRAY',
  RETURN: 'RETURN',
  RETURN_SELF: 'RETURN_SELF',
  RETURN_LOCAL: 'RETURN_LOCAL',
  JUMP: 'JUMP',
  JUMP_IF_FALSE: 'JUMP_IF_FALSE',
  JUMP_IF_TRUE: 'JUMP_IF_TRUE',
});
export const STACK_EFFECTS = Object.freeze({
  PUSH_LITERAL: 1,
  PUSH_SELF: 1,
  PUSH_NIL: 1,
  PUSH_TRUE: 1,
  PUSH_FALSE: 1,
  PUSH_VAR: 1,
  STORE_VAR: 0,
  POP: -1,
  DUP: 1,
  MAKE_BLOCK: 1,
  RETURN: -1,
  RETURN_SELF: 0,
  RETURN_LOCAL: -1,
  JUMP: 0,
  JUMP_IF_FALSE: -1,
  JUMP_IF_TRUE: -1,
});
export class CodeObject {
  constructor(options = {}) {
    this.selector = options.selector ?? null;
    this.params = options.params ?? [];
    this.temps = options.temps ?? [];
    this.instructions = options.instructions ?? [];
    this.literals = options.literals ?? [];
    this.kind = options.kind ?? 'expression';
    this.source = options.source ?? null;
    this.definingClassName = options.definingClassName ?? null;
  }
  get size() {
    return this.instructions.length;
  }
  literalAt(index) {
    return this.literals[index];
  }
  disassemble() {
    return disassemble(this);
  }
  toJSON() {
    return {
      selector: this.selector,
      params: [...this.params],
      temps: [...this.temps],
      kind: this.kind,
      literals: this.literals.map((literal) => describeLiteral(literal)),
      instructions: this.instructions.map((instruction) => ({ ...instruction })),
    };
  }
  static fromJSON(json) {
    return new CodeObject({
      selector: json.selector,
      params: json.params,
      temps: json.temps,
      kind: json.kind,
      instructions: json.instructions.map((instruction) => ({ ...instruction })),
      literals: [],
    });
  }
}
export function describeLiteral(literal) {
  if (literal && literal.type === 'ArrayLiteral') {
    return `#(${literal.elements.map((element) => describeLiteral(element)).join(' ')})`;
  }
  if (literal && literal.type === 'ByteArrayLiteral') {
    return `#[${literal.bytes.join(' ')}]`;
  }
  if (literal instanceof CodeObject) {
    return `<block ${literal.params.length} arg(s), ${literal.size} instructions>`;
  }
  return describeValue(literal);
}
export class BytecodeCompiler {
  constructor(options = {}) {
    this.optimize = options.optimize ?? true;
    this.instructions = [];
    this.literals = [];
    this.literalIndex = new Map();
    this.blockDepth = 0;
  }
  emit(op, arg = null, argc = null, position = null) {
    const instruction = { op, arg, argc, position };
    this.instructions.push(instruction);
    return this.instructions.length - 1;
  }
  addLiteral(value) {
    const key = literalKey(value);
    if (key !== null && this.literalIndex.has(key)) {
      return this.literalIndex.get(key);
    }
    const index = this.literals.length;
    this.literals.push(value);
    if (key !== null) {
      this.literalIndex.set(key, index);
    }
    return index;
  }
  compileExpression(sequence) {
    this.compileSequence(sequence, false);
    this.emit(OPCODES.RETURN_LOCAL);
    return this.finish('expression', null, [], sequence.temps);
  }
  compileMethod(methodAst) {
    this.compileSequence(methodAst.body, true);
    this.emit(OPCODES.POP);
    this.emit(OPCODES.RETURN_SELF);
    return this.finish('method', methodAst.selector, methodAst.params, methodAst.temps, methodAst.source);
  }
  compileBlock(blockNode) {
    const nested = new BytecodeCompiler({ optimize: this.optimize });
    nested.blockDepth = this.blockDepth + 1;
    nested.compileSequence(blockNode.body, true);
    nested.emit(OPCODES.RETURN_LOCAL);
    return nested.finish('block', null, blockNode.params, blockNode.temps);
  }
  finish(kind, selector, params, temps, source = null) {
    let instructions = this.instructions;
    if (this.optimize) {
      instructions = optimizeInstructions(instructions, this.literals);
    }
    return new CodeObject({
      kind,
      selector,
      params: [...params],
      temps: [...temps],
      instructions,
      literals: [...this.literals],
      source,
    });
  }
  compileSequence(sequence, keepLast) {
    if (sequence.statements.length === 0) {
      this.emit(OPCODES.PUSH_NIL);
      return;
    }
    sequence.statements.forEach((statement, index) => {
      this.compileNode(statement);
      const isLast = index === sequence.statements.length - 1;
      if (!isLast) {
        this.emit(OPCODES.POP);
      }
    });
    if (!keepLast) {
      return;
    }
  }
  compileNode(node) {
    switch (node.type) {
      case 'Sequence':
        this.compileSequence(node, true);
        return;
      case 'Literal':
        this.compileLiteral(node.value, node.position);
        return;
      case 'ArrayLiteral':
      case 'ByteArrayLiteral': {
        const index = this.addLiteral(node);
        this.emit(OPCODES.PUSH_LITERAL, index, null, node.position);
        return;
      }
      case 'Variable':
        this.emit(OPCODES.PUSH_VAR, node.name, null, node.position);
        return;
      case 'Self':
      case 'Super':
        this.emit(OPCODES.PUSH_SELF, null, null, node.position);
        return;
      case 'Assignment':
        this.compileNode(node.value);
        this.emit(OPCODES.STORE_VAR, node.name, null, node.position);
        return;
      case 'Return':
        this.compileNode(node.value);
        this.emit(OPCODES.RETURN, null, null, node.position);
        return;
      case 'Block': {
        const code = this.compileBlock(node);
        const index = this.addLiteral(code);
        this.emit(OPCODES.MAKE_BLOCK, index, null, node.position);
        return;
      }
      case 'DynamicArray':
        for (const element of node.elements) {
          this.compileNode(element);
        }
        this.emit(OPCODES.MAKE_ARRAY, node.elements.length, null, node.position);
        return;
      case 'Message':
        this.compileMessage(node);
        return;
      case 'Cascade':
        this.compileCascade(node);
        return;
      default:
        throw new CompileError(`Cannot compile AST node type ${node.type}`, node.position);
    }
  }
  compileLiteral(value, position) {
    if (value === null) {
      this.emit(OPCODES.PUSH_NIL, null, null, position);
      return;
    }
    if (value === true) {
      this.emit(OPCODES.PUSH_TRUE, null, null, position);
      return;
    }
    if (value === false) {
      this.emit(OPCODES.PUSH_FALSE, null, null, position);
      return;
    }
    const index = this.addLiteral(value);
    this.emit(OPCODES.PUSH_LITERAL, index, null, position);
  }
  compileMessage(node) {
    const isSuper = node.receiver.type === 'Super';
    this.compileNode(node.receiver);
    for (const arg of node.args) {
      this.compileNode(arg);
    }
    const op = isSuper ? OPCODES.SEND_SUPER : OPCODES.SEND;
    this.emit(op, node.selector, node.args.length, node.position);
  }
  compileCascade(node) {
    this.compileNode(node.receiver);
    node.messages.forEach((message, index) => {
      const isLast = index === node.messages.length - 1;
      this.emit(OPCODES.DUP);
      for (const arg of message.args) {
        this.compileNode(arg);
      }
      this.emit(OPCODES.SEND, message.selector, message.args.length, message.position);
      if (!isLast) {
        this.emit(OPCODES.POP);
      } else {
        this.emit(OPCODES.POP);
      }
    });
  }
}
export function literalKey(value) {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return `${typeof value}:${value}`;
  }
  if (value && value.name && value.constructor && value.constructor.name === 'STSymbol') {
    return `symbol:${value.name}`;
  }
  if (value && typeof value.codePoint === 'number' && value.char) {
    return `character:${value.codePoint}`;
  }
  return null;
}
export function compileExpression(sequence, options = {}) {
  return new BytecodeCompiler(options).compileExpression(sequence);
}
export function compileMethod(methodAst, options = {}) {
  return new BytecodeCompiler(options).compileMethod(methodAst);
}
export function compileBlock(blockNode, options = {}) {
  return new BytecodeCompiler(options).compileBlock(blockNode);
}
export function optimizeInstructions(instructions, literals) {
  let current = instructions.map((instruction) => ({ ...instruction }));
  current = foldConstantArithmetic(current, literals);
  current = removePushPopPairs(current);
  current = removeRedundantJumps(current);
  return current;
}
export function foldConstantArithmetic(instructions, literals) {
  const result = [];
  const foldable = new Set(['+', '-', '*']);
  for (const instruction of instructions) {
    if (
      instruction.op === OPCODES.SEND
      && foldable.has(instruction.arg)
      && instruction.argc === 1
      && result.length >= 2
    ) {
      const right = result[result.length - 1];
      const left = result[result.length - 2];
      if (left.op === OPCODES.PUSH_LITERAL && right.op === OPCODES.PUSH_LITERAL) {
        const leftValue = literals[left.arg];
        const rightValue = literals[right.arg];
        if (Number.isInteger(leftValue) && Number.isInteger(rightValue)) {
          let folded;
          if (instruction.arg === '+') folded = leftValue + rightValue;
          else if (instruction.arg === '-') folded = leftValue - rightValue;
          else folded = leftValue * rightValue;
          result.pop();
          result.pop();
          const existingIndex = literals.findIndex((literal) => literal === folded);
          const index = existingIndex >= 0 ? existingIndex : literals.push(folded) - 1;
          result.push({ op: OPCODES.PUSH_LITERAL, arg: index, argc: null, position: instruction.position });
          continue;
        }
      }
    }
    result.push(instruction);
  }
  return result;
}
export function removePushPopPairs(instructions) {
  const result = [];
  const pushOps = new Set([
    OPCODES.PUSH_LITERAL, OPCODES.PUSH_NIL, OPCODES.PUSH_TRUE,
    OPCODES.PUSH_FALSE, OPCODES.PUSH_SELF, OPCODES.PUSH_VAR,
  ]);
  for (const instruction of instructions) {
    if (
      instruction.op === OPCODES.POP
      && result.length > 0
      && pushOps.has(result[result.length - 1].op)
    ) {
      result.pop();
      continue;
    }
    result.push(instruction);
  }
  return result;
}
export function removeRedundantJumps(instructions) {
  return instructions.filter((instruction, index) => {
    if (instruction.op !== OPCODES.JUMP) return true;
    return instruction.arg !== index + 1;
  });
}
export function disassemble(code) {
  const lines = [];
  const header = code.selector
    ? `method ${code.selector} (${code.params.join(' ')})`
    : `${code.kind} (${code.params.join(' ')})`;
  lines.push(header);
  if (code.temps.length > 0) {
    lines.push(`  temps: ${code.temps.join(' ')}`);
  }
  code.literals.forEach((literal, index) => {
    lines.push(`  literal[${index}] = ${describeLiteral(literal)}`);
  });
  code.instructions.forEach((instruction, index) => {
    lines.push(`  ${String(index).padStart(3, ' ')} ${formatInstruction(instruction, code)}`);
  });
  return lines.join('\n');
}
export function formatInstruction(instruction, code = null) {
  const parts = [instruction.op];
  if (instruction.op === OPCODES.PUSH_LITERAL || instruction.op === OPCODES.MAKE_BLOCK) {
    parts.push(String(instruction.arg));
    if (code && code.literals[instruction.arg] !== undefined) {
      parts.push(`; ${describeLiteral(code.literals[instruction.arg])}`);
    }
  } else if (instruction.arg !== null && instruction.arg !== undefined) {
    parts.push(String(instruction.arg));
  }
  if (instruction.argc !== null && instruction.argc !== undefined) {
    parts.push(`argc=${instruction.argc}`);
  }
  return parts.join(' ');
}
export function verifyCode(code) {
  const problems = [];
  let depth = 0;
  let maxDepth = 0;
  code.instructions.forEach((instruction, index) => {
    if (!Object.values(OPCODES).includes(instruction.op)) {
      problems.push(`instruction ${index}: unknown opcode ${instruction.op}`);
      return;
    }
    if (instruction.op === OPCODES.PUSH_LITERAL || instruction.op === OPCODES.MAKE_BLOCK) {
      if (typeof instruction.arg !== 'number' || instruction.arg < 0 || instruction.arg >= code.literals.length) {
        problems.push(`instruction ${index}: literal index out of range`);
      }
    }
    if (instruction.op === OPCODES.SEND || instruction.op === OPCODES.SEND_SUPER) {
      if (typeof instruction.argc !== 'number' || instruction.argc < 0) {
        problems.push(`instruction ${index}: send needs argc`);
      }
      depth -= instruction.argc ?? 0;
    } else if (instruction.op === OPCODES.MAKE_ARRAY) {
      depth -= (instruction.arg ?? 0) - 1;
    } else {
      depth += STACK_EFFECTS[instruction.op] ?? 0;
    }
    if (depth < 0 && instruction.op !== OPCODES.RETURN && instruction.op !== OPCODES.RETURN_LOCAL) {
      problems.push(`instruction ${index}: stack underflow`);
      depth = 0;
    }
    if (depth > maxDepth) maxDepth = depth;
  });
  const last = code.instructions[code.instructions.length - 1];
  if (!last || ![OPCODES.RETURN, OPCODES.RETURN_SELF, OPCODES.RETURN_LOCAL].includes(last.op)) {
    problems.push('code does not end with a return instruction');
  }
  return { ok: problems.length === 0, problems, maxDepth, finalDepth: depth };
}
export function codeStatistics(code) {
  const counts = {};
  for (const instruction of code.instructions) {
    counts[instruction.op] = (counts[instruction.op] ?? 0) + 1;
  }
  const sends = code.instructions
    .filter((instruction) => instruction.op === OPCODES.SEND || instruction.op === OPCODES.SEND_SUPER)
    .map((instruction) => instruction.arg);
  return {
    instructions: code.instructions.length,
    literals: code.literals.length,
    opcodeCounts: counts,
    sends,
    uniqueSends: [...new Set(sends)].sort(),
    blocks: code.literals.filter((literal) => literal instanceof CodeObject).length,
    verification: verifyCode(code),
  };
}
export function collectNestedCode(code, result = []) {
  result.push(code);
  for (const literal of code.literals) {
    if (literal instanceof CodeObject) {
      collectNestedCode(literal, result);
    }
  }
  return result;
}
