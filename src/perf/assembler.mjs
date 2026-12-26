// Assembler / program builder for the perf mini-VM.
// A program is plain data: { name, constants, functions, entry } where each
// function holds instruction objects { op: 'ADD', a, b, name? }.
// The baseline VM interprets these objects directly (name based dispatch);
// the optimizing compiler lowers them to typed arrays.

import {
  OP_OPERANDS,
  NAME_OPERAND_OPS,
  VMError,
  isJumpOp,
  isKnownOpName,
  isTerminatorOp,
  stackEffect,
} from './opcodes.mjs';

export class FunctionBuilder {
  constructor(program, name, arity, localCount) {
    this.program = program;
    this.name = name;
    this.arity = arity;
    this.localCount = Math.max(localCount, arity);
    this.code = [];
    this.labels = new Map();
    this.pendingJumps = [];
    this.pendingCalls = [];
  }

  emit(op, a = 0, b = 0, extra = null) {
    if (!isKnownOpName(op)) {
      throw new VMError(`assembler: unknown opcode ${op}`, { functionName: this.name });
    }
    const instr = { op, a, b };
    if (extra) {
      Object.assign(instr, extra);
    }
    this.code.push(instr);
    return this.code.length - 1;
  }

  label(name) {
    if (this.labels.has(name)) {
      throw new VMError(`assembler: duplicate label ${name}`, { functionName: this.name });
    }
    this.labels.set(name, this.code.length);
    return this;
  }

  here() {
    return this.code.length;
  }

  pushConst(value) {
    const idx = this.program.addConstant(value);
    if (value === null) {
      return this.emit('PUSH_NULL');
    }
    if (value === true) {
      return this.emit('PUSH_TRUE');
    }
    if (value === false) {
      return this.emit('PUSH_FALSE');
    }
    return this.emit('CONST', idx);
  }

  constIdx(idx) {
    return this.emit('CONST', idx);
  }

  pushNull() {
    return this.emit('PUSH_NULL');
  }

  pushTrue() {
    return this.emit('PUSH_TRUE');
  }

  pushFalse() {
    return this.emit('PUSH_FALSE');
  }

  loadLocal(slot) {
    this.checkLocal(slot);
    return this.emit('LOAD_LOCAL', slot);
  }

  storeLocal(slot) {
    this.checkLocal(slot);
    return this.emit('STORE_LOCAL', slot);
  }

  checkLocal(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.localCount) {
      throw new VMError(
        `assembler: local ${slot} out of range 0..${this.localCount - 1}`,
        { functionName: this.name },
      );
    }
  }

  loadGlobal(name) {
    return this.emit('LOAD_GLOBAL', this.program.addConstant(name));
  }

  storeGlobal(name) {
    return this.emit('STORE_GLOBAL', this.program.addConstant(name));
  }

  loadProp(name) {
    return this.emit('LOAD_PROP', this.program.addConstant(name));
  }

  storeProp(name) {
    return this.emit('STORE_PROP', this.program.addConstant(name));
  }

  add() { return this.emit('ADD'); }
  sub() { return this.emit('SUB'); }
  mul() { return this.emit('MUL'); }
  div() { return this.emit('DIV'); }
  mod() { return this.emit('MOD'); }
  neg() { return this.emit('NEG'); }
  not() { return this.emit('NOT'); }
  eq() { return this.emit('EQ'); }
  ne() { return this.emit('NE'); }
  lt() { return this.emit('LT'); }
  le() { return this.emit('LE'); }
  gt() { return this.emit('GT'); }
  ge() { return this.emit('GE'); }
  bitAnd() { return this.emit('BIT_AND'); }
  bitOr() { return this.emit('BIT_OR'); }
  bitXor() { return this.emit('BIT_XOR'); }
  shl() { return this.emit('SHL'); }
  shr() { return this.emit('SHR'); }
  bitNot() { return this.emit('BIT_NOT'); }
  and() { return this.emit('AND'); }
  or() { return this.emit('OR'); }
  pop() { return this.emit('POP'); }
  dup() { return this.emit('DUP'); }
  swap() { return this.emit('SWAP'); }
  newObj() { return this.emit('NEW_OBJ'); }
  newArray(count) { return this.emit('NEW_ARRAY', count); }
  loadIndex() { return this.emit('LOAD_INDEX'); }
  storeIndex() { return this.emit('STORE_INDEX'); }
  len() { return this.emit('LEN'); }
  typeofOp() { return this.emit('TYPEOF'); }
  isNull() { return this.emit('IS_NULL'); }
  nop() { return this.emit('NOP'); }
  halt() { return this.emit('HALT'); }
  ret() { return this.emit('RETURN'); }

  jump(label) {
    const at = this.emit('JUMP', -1);
    this.pendingJumps.push({ at, label });
    return at;
  }

  jumpIfFalse(label) {
    const at = this.emit('JUMP_IF_FALSE', -1);
    this.pendingJumps.push({ at, label });
    return at;
  }

  jumpIfTrue(label) {
    const at = this.emit('JUMP_IF_TRUE', -1);
    this.pendingJumps.push({ at, label });
    return at;
  }

  jumpTo(target) {
    return this.emit('JUMP', target);
  }

  call(funcName, argc) {
    const at = this.emit('CALL', -1, argc, { name: funcName });
    this.pendingCalls.push({ at, funcName, argc });
    return at;
  }

  callNative(name, argc) {
    return this.emit('CALL_NATIVE', this.program.addConstant(name), argc, { name });
  }

  // Convenience sequences used by benchmark programs.
  incrementLocal(slot, by = 1) {
    this.loadLocal(slot);
    this.pushConst(by);
    this.add();
    this.storeLocal(slot);
    return this;
  }

  addLocalToLocal(dst, src) {
    this.loadLocal(dst);
    this.loadLocal(src);
    this.add();
    this.storeLocal(dst);
    return this;
  }

  loadPropOfLocal(slot, prop) {
    this.loadLocal(slot);
    this.loadProp(prop);
    return this;
  }

  resolve(program) {
    for (const pending of this.pendingJumps) {
      if (!this.labels.has(pending.label)) {
        throw new VMError(`assembler: unknown label ${pending.label}`, {
          functionName: this.name,
          pc: pending.at,
        });
      }
      this.code[pending.at].a = this.labels.get(pending.label);
    }
    for (const pending of this.pendingCalls) {
      const idx = program.functionIndex(pending.funcName);
      if (idx < 0) {
        throw new VMError(`assembler: unknown function ${pending.funcName}`, {
          functionName: this.name,
          pc: pending.at,
        });
      }
      const callee = program.functions[idx];
      if (callee.arity !== pending.argc) {
        throw new VMError(
          `assembler: ${pending.funcName} takes ${callee.arity} args, called with ${pending.argc}`,
          { functionName: this.name, pc: pending.at },
        );
      }
      this.code[pending.at].a = idx;
    }
    return {
      name: this.name,
      arity: this.arity,
      localCount: this.localCount,
      code: this.code.map((instr) => ({ ...instr })),
    };
  }
}

export class ProgramBuilder {
  constructor(name = 'program') {
    this.name = name;
    this.constants = [];
    this.constantIndex = new Map();
    this.functions = [];
    this.functionByName = new Map();
  }

  addConstant(value) {
    const key = `${typeof value}:${String(value)}`;
    if (this.constantIndex.has(key)) {
      return this.constantIndex.get(key);
    }
    const idx = this.constants.length;
    this.constants.push(value);
    this.constantIndex.set(key, idx);
    return idx;
  }

  func(name, arity = 0, localCount = arity) {
    if (this.functionByName.has(name)) {
      throw new VMError(`assembler: duplicate function ${name}`);
    }
    const builder = new FunctionBuilder(this, name, arity, localCount);
    this.functionByName.set(name, this.functions.length);
    this.functions.push(builder);
    return builder;
  }

  functionIndex(name) {
    return this.functionByName.has(name) ? this.functionByName.get(name) : -1;
  }

  build(entryName = null) {
    if (this.functions.length === 0) {
      throw new VMError('assembler: program has no functions');
    }
    const entry = entryName === null ? 0 : this.functionIndex(entryName);
    if (entry < 0) {
      throw new VMError(`assembler: unknown entry function ${entryName}`);
    }
    const program = {
      name: this.name,
      constants: [...this.constants],
      functions: this.functions.map((builder) => builder.resolve(this)),
      entry,
    };
    validateProgram(program);
    return program;
  }
}

export function validateProgram(program) {
  if (!program || !Array.isArray(program.functions) || program.functions.length === 0) {
    throw new VMError('validate: program has no functions');
  }
  if (!Array.isArray(program.constants)) {
    throw new VMError('validate: constants must be an array');
  }
  if (program.entry < 0 || program.entry >= program.functions.length) {
    throw new VMError(`validate: entry ${program.entry} out of range`);
  }
  const names = new Set();
  for (const fn of program.functions) {
    if (names.has(fn.name)) {
      throw new VMError(`validate: duplicate function ${fn.name}`);
    }
    names.add(fn.name);
    validateFunction(program, fn);
  }
  return true;
}

function validateFunction(program, fn) {
  if (!Array.isArray(fn.code) || fn.code.length === 0) {
    throw new VMError(`validate: function ${fn.name} has empty code`);
  }
  if (fn.localCount < fn.arity) {
    throw new VMError(`validate: ${fn.name} localCount < arity`);
  }
  for (let pc = 0; pc < fn.code.length; pc++) {
    const instr = fn.code[pc];
    const ctx = { functionName: fn.name, pc, op: instr.op };
    if (!isKnownOpName(instr.op) || OP_OPERANDS[instr.op] === undefined) {
      throw new VMError(`validate: unknown opcode ${instr.op}`, ctx);
    }
    if (instr.op === 'CONST') {
      if (instr.a < 0 || instr.a >= program.constants.length) {
        throw new VMError(`validate: constant index ${instr.a} out of range`, ctx);
      }
    }
    if (NAME_OPERAND_OPS.has(instr.op)) {
      const value = program.constants[instr.a];
      if (typeof value !== 'string') {
        throw new VMError(`validate: ${instr.op} operand must name a string constant`, ctx);
      }
    }
    if (instr.op === 'LOAD_LOCAL' || instr.op === 'STORE_LOCAL') {
      if (instr.a < 0 || instr.a >= fn.localCount) {
        throw new VMError(`validate: local ${instr.a} out of range`, ctx);
      }
    }
    if (isJumpOp(instr.op)) {
      if (instr.a < 0 || instr.a >= fn.code.length) {
        throw new VMError(`validate: jump target ${instr.a} out of range`, ctx);
      }
    }
    if (instr.op === 'CALL') {
      if (instr.a < 0 || instr.a >= program.functions.length) {
        throw new VMError(`validate: call target ${instr.a} out of range`, ctx);
      }
      const callee = program.functions[instr.a];
      if (callee.arity !== instr.b) {
        throw new VMError(`validate: call arity mismatch for ${callee.name}`, ctx);
      }
    }
    if (instr.op === 'NEW_ARRAY' && instr.a < 0) {
      throw new VMError('validate: NEW_ARRAY count negative', ctx);
    }
  }
  checkStackDepths(fn);
}

function checkStackDepths(fn) {
  const depthAt = new Array(fn.code.length).fill(-1);
  const worklist = [0];
  depthAt[0] = 0;
  while (worklist.length > 0) {
    const pc = worklist.pop();
    const instr = fn.code[pc];
    const depth = depthAt[pc];
    const [popped, pushed] = stackEffect(instr);
    if (depth < popped) {
      throw new VMError(
        `validate: stack underflow (depth ${depth}, pops ${popped})`,
        { functionName: fn.name, pc, op: instr.op },
      );
    }
    const nextDepth = depth - popped + pushed;
    const successors = [];
    if (instr.op === 'JUMP') {
      successors.push(instr.a);
    } else if (instr.op === 'JUMP_IF_FALSE' || instr.op === 'JUMP_IF_TRUE') {
      successors.push(instr.a);
      if (pc + 1 < fn.code.length) {
        successors.push(pc + 1);
      }
    } else if (!isTerminatorOp(instr.op)) {
      if (pc + 1 >= fn.code.length) {
        throw new VMError('validate: control falls off end of function', {
          functionName: fn.name,
          pc,
          op: instr.op,
        });
      }
      successors.push(pc + 1);
    }
    for (const succ of successors) {
      if (depthAt[succ] === -1) {
        depthAt[succ] = nextDepth;
        worklist.push(succ);
      } else if (depthAt[succ] !== nextDepth) {
        throw new VMError(
          `validate: inconsistent stack depth at pc=${succ} (${depthAt[succ]} vs ${nextDepth})`,
          { functionName: fn.name, pc: succ },
        );
      }
    }
  }
  return depthAt;
}

export function unreachableInstructions(fn) {
  const seen = new Set();
  const worklist = [0];
  while (worklist.length > 0) {
    const pc = worklist.pop();
    if (pc < 0 || pc >= fn.code.length || seen.has(pc)) {
      continue;
    }
    seen.add(pc);
    const instr = fn.code[pc];
    if (isJumpOp(instr.op)) {
      worklist.push(instr.a);
    }
    if (!isTerminatorOp(instr.op)) {
      worklist.push(pc + 1);
    }
  }
  const dead = [];
  for (let pc = 0; pc < fn.code.length; pc++) {
    if (!seen.has(pc)) {
      dead.push(pc);
    }
  }
  return dead;
}

export function jumpTargets(fn) {
  const targets = new Set();
  for (const instr of fn.code) {
    if (isJumpOp(instr.op)) {
      targets.add(instr.a);
    }
  }
  return targets;
}

export function formatConstant(value) {
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (value === null) {
    return 'null';
  }
  return String(value);
}

export function disassembleInstruction(program, fn, pc) {
  const instr = fn.code[pc];
  const operands = OP_OPERANDS[instr.op] || 0;
  let text = `${String(pc).padStart(4, ' ')}  ${instr.op}`;
  if (operands >= 1) {
    text += ` ${instr.a}`;
  }
  if (operands >= 2) {
    text += ` ${instr.b}`;
  }
  if (instr.op === 'CONST' || NAME_OPERAND_OPS.has(instr.op)) {
    text += `  ; ${formatConstant(program.constants[instr.a])}`;
  }
  if (instr.op === 'CALL') {
    text += `  ; ${program.functions[instr.a].name}(${instr.b} args)`;
  }
  if (isJumpOp(instr.op)) {
    text += `  ; -> ${instr.a}`;
  }
  return text;
}

export function disassemble(program) {
  const lines = [];
  lines.push(`program ${program.name}  constants=${program.constants.length} entry=${program.functions[program.entry].name}`);
  program.constants.forEach((value, idx) => {
    lines.push(`  const[${idx}] = ${formatConstant(value)}`);
  });
  for (const fn of program.functions) {
    lines.push(`fn ${fn.name} arity=${fn.arity} locals=${fn.localCount} instrs=${fn.code.length}`);
    for (let pc = 0; pc < fn.code.length; pc++) {
      lines.push(`  ${disassembleInstruction(program, fn, pc)}`);
    }
  }
  return lines.join('\n');
}

export function programStats(program) {
  const perOpcode = {};
  let total = 0;
  let jumps = 0;
  let calls = 0;
  for (const fn of program.functions) {
    for (const instr of fn.code) {
      perOpcode[instr.op] = (perOpcode[instr.op] || 0) + 1;
      total++;
      if (isJumpOp(instr.op)) {
        jumps++;
      }
      if (instr.op === 'CALL' || instr.op === 'CALL_NATIVE') {
        calls++;
      }
    }
  }
  return {
    name: program.name,
    functions: program.functions.length,
    constants: program.constants.length,
    instructions: total,
    jumps,
    calls,
    perOpcode,
    functionSizes: program.functions.map((fn) => ({
      name: fn.name,
      arity: fn.arity,
      locals: fn.localCount,
      instructions: fn.code.length,
      unreachable: unreachableInstructions(fn).length,
    })),
  };
}

export function cloneProgram(program) {
  return {
    name: program.name,
    constants: [...program.constants],
    entry: program.entry,
    functions: program.functions.map((fn) => ({
      name: fn.name,
      arity: fn.arity,
      localCount: fn.localCount,
      code: fn.code.map((instr) => ({ ...instr })),
    })),
  };
}

export function programToJSON(program) {
  return JSON.stringify({
    name: program.name,
    constants: program.constants,
    entry: program.entry,
    functions: program.functions,
  });
}

export function programFromJSON(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  const program = {
    name: parsed.name || 'program',
    constants: parsed.constants || [],
    entry: parsed.entry || 0,
    functions: (parsed.functions || []).map((fn) => ({
      name: fn.name,
      arity: fn.arity || 0,
      localCount: fn.localCount || fn.arity || 0,
      code: fn.code.map((instr) => ({
        op: instr.op,
        a: instr.a || 0,
        b: instr.b || 0,
        ...(instr.name ? { name: instr.name } : {}),
      })),
    })),
  };
  validateProgram(program);
  return program;
}
