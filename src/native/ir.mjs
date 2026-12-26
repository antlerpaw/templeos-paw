// AST -> three-address IR lowering.
//
// Operands: { kind: 'vreg', id } | { kind: 'imm', value: BigInt }
//           | { kind: 'str', label }
// Instructions:
//   param dst index        dst = incoming argument #index
//   const dst imm          dst = imm          (via copy of imm operand)
//   copy  dst src
//   bin   dst op lhs rhs   arithmetic / bitwise / shifts
//   un    dst op src       - ~ !
//   setcc dst cond lhs rhs dst = (lhs cond rhs) ? 1 : 0
//   call  dst name args[]  dst = name(args...)
//   label name
//   jmp   target
//   cjmp  cond lhs rhs target   jump when lhs cond rhs holds
//   ret   src
// Variables are virtual registers redefined in place (not SSA); the
// liveness analysis in regalloc.mjs handles merges at join points.

import { encodeStringBytes } from './lexer.mjs';
import { isComparison, conditionForComparison } from './regs.mjs';

export class SemanticError extends Error {
  constructor(message, node) {
    const where = node && node.line ? `${node.line}:${node.column}: ` : '';
    super(where + message);
    this.name = 'SemanticError';
    this.line = node?.line;
    this.column = node?.column;
  }
}

export const imm = (value) => ({ kind: 'imm', value: BigInt(value) });
export const vreg = (id) => ({ kind: 'vreg', id });
export const strRef = (label) => ({ kind: 'str', label });

const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

export function wrapI64(value) {
  let v = BigInt(value) & 0xffffffffffffffffn;
  if (v > I64_MAX) v -= 1n << 64n;
  return v;
}

export function foldBinary(operator, a, b) {
  switch (operator) {
    case '+': return wrapI64(a + b);
    case '-': return wrapI64(a - b);
    case '*': return wrapI64(a * b);
    case '/': return b === 0n ? null : wrapI64(a / b);
    case '%': return b === 0n ? null : wrapI64(a % b);
    case '&': return wrapI64(a & b);
    case '|': return wrapI64(a | b);
    case '^': return wrapI64(a ^ b);
    case '<<': return wrapI64(a << (b & 63n));
    case '>>': return wrapI64(a >> (b & 63n));
    case '==': return a === b ? 1n : 0n;
    case '!=': return a !== b ? 1n : 0n;
    case '<': return a < b ? 1n : 0n;
    case '<=': return a <= b ? 1n : 0n;
    case '>': return a > b ? 1n : 0n;
    case '>=': return a >= b ? 1n : 0n;
    case '&&': return a !== 0n && b !== 0n ? 1n : 0n;
    case '||': return a !== 0n || b !== 0n ? 1n : 0n;
    default: return null;
  }
}

export function foldUnary(operator, a) {
  switch (operator) {
    case '-': return wrapI64(-a);
    case '~': return wrapI64(~a);
    case '!': return a === 0n ? 1n : 0n;
    default: return null;
  }
}

class FunctionLowerer {
  constructor(program, fn) {
    this.program = program;
    this.fn = fn;
    this.ir = [];
    this.nextVreg = 0;
    this.vregNames = new Map();
    this.scopes = [new Map()];
    this.loops = [];
    this.labelCounter = 0;
  }

  freshVreg(hint) {
    const id = this.nextVreg++;
    if (hint) this.vregNames.set(id, hint);
    return id;
  }

  freshLabel(hint) {
    return `.L${this.fn.name}.${hint}${this.labelCounter++}`;
  }

  emit(instr) {
    this.ir.push(instr);
    return instr;
  }

  pushScope() {
    this.scopes.push(new Map());
  }

  popScope() {
    this.scopes.pop();
  }

  declare(name, node) {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(name)) {
      throw new SemanticError(`'${name}' is already declared in this scope`, node);
    }
    const id = this.freshVreg(name);
    scope.set(name, id);
    return id;
  }

  lookup(name) {
    for (let i = this.scopes.length - 1; i >= 0; i -= 1) {
      if (this.scopes[i].has(name)) return this.scopes[i].get(name);
    }
    return null;
  }

  lower() {
    this.fn.params.forEach((param, index) => {
      const id = this.declare(param, this.fn);
      this.emit({ op: 'param', dst: id, index });
    });
    this.lowerBlock(this.fn.body, false);
    // Falling off the end returns 0, like a C main; explicit for all.
    this.emit({ op: 'ret', src: imm(0) });
    return {
      name: this.fn.name,
      params: [...this.fn.params],
      extern: false,
      ir: this.ir,
      vregCount: this.nextVreg,
      vregNames: this.vregNames,
    };
  }

  lowerBlock(block, scoped = true) {
    if (scoped) this.pushScope();
    for (const stmt of block.statements) this.lowerStatement(stmt);
    if (scoped) this.popScope();
  }

  lowerStatement(node) {
    switch (node.kind) {
      case 'block':
        this.lowerBlock(node);
        break;
      case 'let': {
        const id = this.declare(node.name, node);
        const value = node.init ? this.lowerExpr(node.init) : imm(0);
        this.emit({ op: 'copy', dst: id, src: value });
        break;
      }
      case 'exprStatement':
        this.lowerExpr(node.expr);
        break;
      case 'return': {
        const value = node.value ? this.lowerExpr(node.value) : imm(0);
        this.emit({ op: 'ret', src: value });
        break;
      }
      case 'if':
        this.lowerIf(node);
        break;
      case 'while':
        this.lowerWhile(node);
        break;
      case 'break': {
        const loop = this.loops[this.loops.length - 1];
        if (!loop) throw new SemanticError("'break' outside a loop", node);
        this.emit({ op: 'jmp', target: loop.breakLabel });
        break;
      }
      case 'continue': {
        const loop = this.loops[this.loops.length - 1];
        if (!loop) throw new SemanticError("'continue' outside a loop", node);
        this.emit({ op: 'jmp', target: loop.continueLabel });
        break;
      }
      default:
        throw new SemanticError(`cannot lower statement kind ${node.kind}`, node);
    }
  }

  // Emit a conditional jump to target when `node` is true (or false).
  // Comparisons and short-circuit operators branch directly without
  // materialising a boolean.
  lowerBranch(node, target, jumpWhenTrue) {
    if (node.kind === 'binary' && isComparison(node.operator)) {
      const lhs = this.lowerExpr(node.left);
      const rhs = this.lowerExpr(node.right);
      let cond = conditionForComparison(node.operator);
      if (!jumpWhenTrue) cond = { e: 'ne', ne: 'e', l: 'ge', ge: 'l', le: 'g', g: 'le' }[cond];
      this.emit({ op: 'cjmp', cond, lhs, rhs, target });
      return;
    }
    if (node.kind === 'binary' && node.operator === '&&') {
      if (jumpWhenTrue) {
        const skip = this.freshLabel('and_skip');
        this.lowerBranch(node.left, skip, false);
        this.lowerBranch(node.right, target, true);
        this.emit({ op: 'label', name: skip });
      } else {
        this.lowerBranch(node.left, target, false);
        this.lowerBranch(node.right, target, false);
      }
      return;
    }
    if (node.kind === 'binary' && node.operator === '||') {
      if (jumpWhenTrue) {
        this.lowerBranch(node.left, target, true);
        this.lowerBranch(node.right, target, true);
      } else {
        const skip = this.freshLabel('or_skip');
        this.lowerBranch(node.left, skip, true);
        this.lowerBranch(node.right, target, false);
        this.emit({ op: 'label', name: skip });
      }
      return;
    }
    if (node.kind === 'unary' && node.operator === '!') {
      this.lowerBranch(node.operand, target, !jumpWhenTrue);
      return;
    }
    const value = this.lowerExpr(node);
    this.emit({
      op: 'cjmp', cond: jumpWhenTrue ? 'ne' : 'e',
      lhs: value, rhs: imm(0), target,
    });
  }

  lowerIf(node) {
    const elseLabel = this.freshLabel('else');
    const endLabel = this.freshLabel('endif');
    this.lowerBranch(node.condition, node.elseBranch ? elseLabel : endLabel, false);
    this.lowerBlock(node.thenBranch);
    if (node.elseBranch) {
      this.emit({ op: 'jmp', target: endLabel });
      this.emit({ op: 'label', name: elseLabel });
      if (node.elseBranch.kind === 'if') this.lowerStatement(node.elseBranch);
      else this.lowerBlock(node.elseBranch);
    }
    this.emit({ op: 'label', name: endLabel });
  }

  lowerWhile(node) {
    const headLabel = this.freshLabel('while_head');
    const endLabel = this.freshLabel('while_end');
    this.emit({ op: 'label', name: headLabel });
    this.lowerBranch(node.condition, endLabel, false);
    this.loops.push({ breakLabel: endLabel, continueLabel: headLabel });
    this.lowerBlock(node.body);
    this.loops.pop();
    this.emit({ op: 'jmp', target: headLabel });
    this.emit({ op: 'label', name: endLabel });
  }

  materialiseBoolean(node) {
    const dst = this.freshVreg('bool');
    const trueLabel = this.freshLabel('true');
    const endLabel = this.freshLabel('bool_end');
    this.lowerBranch(node, trueLabel, true);
    this.emit({ op: 'copy', dst, src: imm(0) });
    this.emit({ op: 'jmp', target: endLabel });
    this.emit({ op: 'label', name: trueLabel });
    this.emit({ op: 'copy', dst, src: imm(1) });
    this.emit({ op: 'label', name: endLabel });
    return vreg(dst);
  }

  lowerExpr(node) {
    switch (node.kind) {
      case 'int': {
        if (node.value < I64_MIN || node.value > 0xffffffffffffffffn) {
          throw new SemanticError(`integer literal ${node.value} does not fit in 64 bits`, node);
        }
        return imm(wrapI64(node.value));
      }
      case 'string':
        return strRef(this.program.internString(node.value));
      case 'name': {
        const id = this.lookup(node.name);
        if (id !== null) return vreg(id);
        const constant = this.program.constants.get(node.name);
        if (constant) {
          return constant.isString ? strRef(constant.label) : imm(wrapI64(constant.value));
        }
        throw new SemanticError(`undefined variable '${node.name}'`, node);
      }
      case 'assign': {
        const id = this.lookup(node.name);
        if (id === null) {
          throw new SemanticError(`assignment to undefined variable '${node.name}'`, node);
        }
        const value = this.lowerExpr(node.value);
        this.emit({ op: 'copy', dst: id, src: value });
        return vreg(id);
      }
      case 'unary': {
        const operand = this.lowerExpr(node.operand);
        if (operand.kind === 'imm') {
          const folded = foldUnary(node.operator, operand.value);
          if (folded !== null) return imm(folded);
        }
        const dst = this.freshVreg('tmp');
        this.emit({ op: 'un', dst, operator: node.operator, src: operand });
        return vreg(dst);
      }
      case 'binary':
        return this.lowerBinary(node);
      case 'call':
        return this.lowerCall(node);
      default:
        throw new SemanticError(`cannot lower expression kind ${node.kind}`, node);
    }
  }

  lowerBinary(node) {
    if (node.operator === '&&' || node.operator === '||') {
      return this.materialiseBoolean(node);
    }
    const lhs = this.lowerExpr(node.left);
    const rhs = this.lowerExpr(node.right);
    if (lhs.kind === 'imm' && rhs.kind === 'imm') {
      const folded = foldBinary(node.operator, lhs.value, rhs.value);
      if (folded !== null) return imm(folded);
    }
    const dst = this.freshVreg('tmp');
    if (isComparison(node.operator)) {
      this.emit({
        op: 'setcc', dst, cond: conditionForComparison(node.operator), lhs, rhs,
      });
    } else {
      this.emit({ op: 'bin', dst, operator: node.operator, lhs, rhs });
    }
    return vreg(dst);
  }

  lowerCall(node) {
    const callee = this.program.functions.get(node.name);
    if (!callee) {
      throw new SemanticError(`call to undefined function '${node.name}'`, node);
    }
    if (callee.params.length !== node.args.length) {
      throw new SemanticError(
        `'${node.name}' takes ${callee.params.length} argument(s), got ${node.args.length}`,
        node,
      );
    }
    // Arguments are evaluated left to right into operands first, so a
    // nested call in a later argument cannot clobber an earlier one:
    // earlier results live in allocated vregs, not argument registers.
    const args = node.args.map((arg) => {
      const operand = this.lowerExpr(arg);
      if (operand.kind === 'vreg') return operand;
      const dst = this.freshVreg('arg');
      this.emit({ op: 'copy', dst, src: operand });
      return vreg(dst);
    });
    const dst = this.freshVreg('call');
    this.emit({ op: 'call', dst, name: node.name, args });
    return vreg(dst);
  }
}

export class ProgramLowerer {
  constructor(ast) {
    this.ast = ast;
    this.functions = new Map();
    this.constants = new Map();
    this.strings = new Map(); // value -> { label, bytes }
    this.stringCounter = 0;
  }

  internString(value) {
    let entry = this.strings.get(value);
    if (!entry) {
      entry = { label: `.Lstr${this.stringCounter++}`, value, bytes: encodeStringBytes(value) };
      this.strings.set(value, entry);
    }
    return entry.label;
  }

  declareItems() {
    for (const item of this.ast.items) {
      if (item.kind === 'function' || item.kind === 'extern') {
        if (this.functions.has(item.name)) {
          throw new SemanticError(`duplicate function '${item.name}'`, item);
        }
        if (this.constants.has(item.name)) {
          throw new SemanticError(`'${item.name}' is already a constant`, item);
        }
        this.functions.set(item.name, {
          name: item.name, params: item.params, extern: item.kind === 'extern', node: item,
        });
      } else if (item.kind === 'globalConst') {
        if (this.constants.has(item.name) || this.functions.has(item.name)) {
          throw new SemanticError(`duplicate name '${item.name}'`, item);
        }
        const entry = { name: item.name, value: item.value, isString: item.isString };
        if (item.isString) entry.label = this.internString(item.value);
        this.constants.set(item.name, entry);
      } else {
        throw new SemanticError(`unknown top-level item ${item.kind}`, item);
      }
    }
  }

  lower() {
    this.declareItems();
    const functions = [];
    const externs = [];
    for (const fn of this.functions.values()) {
      if (fn.extern) {
        externs.push({ name: fn.name, params: [...fn.params], extern: true, ir: [], vregCount: 0 });
      } else {
        functions.push(new FunctionLowerer(this, fn.node).lower());
      }
    }
    const result = {
      functions,
      externs,
      constants: [...this.constants.values()],
      strings: [...this.strings.values()],
    };
    validateProgram(result);
    return result;
  }
}

export function lowerProgram(ast) {
  return new ProgramLowerer(ast).lower();
}

export function defsOf(instr) {
  switch (instr.op) {
    case 'param':
    case 'copy':
    case 'bin':
    case 'un':
    case 'setcc':
    case 'call':
      return [instr.dst];
    default:
      return [];
  }
}

function operandUses(operand, out) {
  if (operand && operand.kind === 'vreg') out.push(operand.id);
}

export function usesOf(instr) {
  const out = [];
  switch (instr.op) {
    case 'copy':
    case 'un':
    case 'ret':
      operandUses(instr.src, out);
      break;
    case 'bin':
    case 'setcc':
    case 'cjmp':
      operandUses(instr.lhs, out);
      operandUses(instr.rhs, out);
      break;
    case 'call':
      for (const arg of instr.args) operandUses(arg, out);
      break;
    default:
      break;
  }
  return out;
}

// Split flat IR into basic blocks. A block starts at a label or right
// after a jump/return, and ends at a jump/return or before a label.
export function buildCFG(ir) {
  const blocks = [];
  const labelToBlock = new Map();
  let current = null;
  const startBlock = (label) => {
    current = { label: label ?? null, start: 0, end: 0, successors: [] };
    blocks.push(current);
    if (label) labelToBlock.set(label, blocks.length - 1);
    return current;
  };
  ir.forEach((instr, index) => {
    if (instr.op === 'label') {
      current = startBlock(instr.name);
      current.start = index;
    } else if (!current) {
      current = startBlock(null);
      current.start = index;
    }
    current.end = index + 1;
    if (instr.op === 'jmp' || instr.op === 'cjmp' || instr.op === 'ret') {
      current = null;
    }
  });
  blocks.forEach((block, blockIndex) => {
    const last = ir[block.end - 1];
    const fallthrough = blockIndex + 1 < blocks.length ? blockIndex + 1 : null;
    if (!last) return;
    if (last.op === 'jmp') {
      block.successors = [labelToBlock.get(last.target)];
    } else if (last.op === 'cjmp') {
      block.successors = [labelToBlock.get(last.target), fallthrough].filter((x) => x !== null && x !== undefined);
    } else if (last.op === 'ret') {
      block.successors = [];
    } else if (fallthrough !== null) {
      block.successors = [fallthrough];
    }
  });
  return { blocks, labelToBlock };
}

export function validateFunction(fn) {
  const labels = new Set();
  for (const instr of fn.ir) {
    if (instr.op === 'label') {
      if (labels.has(instr.name)) throw new Error(`${fn.name}: duplicate label ${instr.name}`);
      labels.add(instr.name);
    }
  }
  for (const instr of fn.ir) {
    if ((instr.op === 'jmp' || instr.op === 'cjmp') && !labels.has(instr.target)) {
      throw new Error(`${fn.name}: jump to undefined label ${instr.target}`);
    }
    for (const id of [...defsOf(instr), ...usesOf(instr)]) {
      if (!Number.isInteger(id) || id < 0 || id >= fn.vregCount) {
        throw new Error(`${fn.name}: vreg ${id} out of range 0..${fn.vregCount - 1}`);
      }
    }
  }
  return true;
}

export function validateProgram(program) {
  const names = new Set();
  for (const fn of program.functions) {
    if (names.has(fn.name)) throw new Error(`duplicate function ${fn.name}`);
    names.add(fn.name);
    validateFunction(fn);
  }
  const stringLabels = new Set();
  for (const entry of program.strings) {
    if (stringLabels.has(entry.label)) throw new Error(`duplicate string label ${entry.label}`);
    stringLabels.add(entry.label);
  }
  return true;
}

export function formatOperand(operand, vregNames) {
  if (operand.kind === 'imm') return operand.value.toString();
  if (operand.kind === 'str') return `&${operand.label}`;
  const hint = vregNames?.get(operand.id);
  return hint ? `%${operand.id}(${hint})` : `%${operand.id}`;
}

export function formatIR(fn) {
  const lines = [`fn ${fn.name}(${fn.params.join(', ')}) {`];
  const fmt = (operand) => formatOperand(operand, fn.vregNames);
  for (const instr of fn.ir) {
    switch (instr.op) {
      case 'label':
        lines.push(`${instr.name}:`);
        break;
      case 'param':
        lines.push(`  %${instr.dst} = param ${instr.index}`);
        break;
      case 'copy':
        lines.push(`  %${instr.dst} = ${fmt(instr.src)}`);
        break;
      case 'bin':
        lines.push(`  %${instr.dst} = ${fmt(instr.lhs)} ${instr.operator} ${fmt(instr.rhs)}`);
        break;
      case 'un':
        lines.push(`  %${instr.dst} = ${instr.operator}${fmt(instr.src)}`);
        break;
      case 'setcc':
        lines.push(`  %${instr.dst} = set${instr.cond} ${fmt(instr.lhs)}, ${fmt(instr.rhs)}`);
        break;
      case 'call':
        lines.push(`  %${instr.dst} = call ${instr.name}(${instr.args.map(fmt).join(', ')})`);
        break;
      case 'jmp':
        lines.push(`  jmp ${instr.target}`);
        break;
      case 'cjmp':
        lines.push(`  if ${fmt(instr.lhs)} ${instr.cond} ${fmt(instr.rhs)} jmp ${instr.target}`);
        break;
      case 'ret':
        lines.push(`  ret ${fmt(instr.src)}`);
        break;
      default:
        lines.push(`  <unknown ${instr.op}>`);
    }
  }
  lines.push('}');
  return lines.join('\n');
}
