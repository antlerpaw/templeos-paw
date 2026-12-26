import {
  constValue, evaluateBinop, evaluateCast, evaluateUnop, isVar, normalizeValue,
} from "./ir.mjs";

export class InterpreterError extends Error {
  constructor(message) {
    super(message);
    this.name = "InterpreterError";
  }
}
export class Memory {
  constructor() {
    this.cells = new Map();
    this.nextAddress = 4096;
    this.allocations = new Map();
  }
  allocate(size = 1, initial = 0) {
    const address = this.nextAddress;
    const count = Math.max(1, size | 0);
    this.nextAddress += count * 8 + 16;
    this.allocations.set(address, count);
    for (let index = 0; index < count; index++) this.cells.set(address + index * 8, initial);
    return address;
  }
  load(address) {
    if (!this.cells.has(address)) {
      if (!this.isAllocated(address)) throw new InterpreterError(`load from unallocated address ${address}`);
      return 0;
    }
    return this.cells.get(address);
  }
  store(address, value) {
    if (!this.isAllocated(address)) throw new InterpreterError(`store to unallocated address ${address}`);
    this.cells.set(address, value);
    return value;
  }
  isAllocated(address) {
    for (const [base, count] of this.allocations) {
      if (address >= base && address < base + count * 8) return true;
    }
    return false;
  }
  snapshot() {
    return new Map(this.cells);
  }
}
export class Interpreter {
  constructor(module, options = {}) {
    this.module = module;
    this.stepLimit = options.stepLimit ?? 1_000_000;
    this.callDepthLimit = options.callDepthLimit ?? 512;
    this.trace = options.trace ? [] : null;
    this.externals = options.externals ?? {};
    this.memory = options.memory ?? new Memory();
    this.steps = 0;
    this.callDepth = 0;
    for (const global of module.globals.values()) {
      const address = this.memory.allocate(1, global.initial);
      global.address = address;
    }
  }
  run(functionName, args = []) {
    const fn = this.module.functionByName(functionName);
    if (!fn) throw new InterpreterError(`no function @${functionName}`);
    return this.callFunction(fn, args);
  }
  valueOf(value, env) {
    if (!value) return 0;
    if (value.kind === "const") return value.value;
    if (!env.has(value.name)) throw new InterpreterError(`undefined value %${value.name}`);
    return env.get(value.name);
  }
  callFunction(fn, args) {
    if (this.callDepth >= this.callDepthLimit) throw new InterpreterError("call depth limit exceeded");
    if (fn.declaration) {
      const external = this.externals[fn.name];
      if (!external) throw new InterpreterError(`call to declared @${fn.name} with no external implementation`);
      return normalizeValue(external(...args), fn.returnType);
    }
    if (args.length !== fn.params.length) {
      throw new InterpreterError(`@${fn.name} expects ${fn.params.length} args, got ${args.length}`);
    }
    this.callDepth++;
    try {
      const env = new Map();
      fn.params.forEach((param, index) => env.set(param.name, normalizeValue(args[index], param.type)));
      let previousBlock = null;
      let block = fn.entry;
      if (!block) throw new InterpreterError(`@${fn.name} has no entry block`);
      while (true) {
        if (this.trace) this.trace.push(`${fn.name}:${block.label}`);
        const phiAssignments = [];
        for (const phi of block.phis()) {
          if (previousBlock === null) throw new InterpreterError(`phi %${phi.dest} in entry block ${block.label}`);
          const entry = (phi.incoming ?? []).find((candidate) => candidate.block === previousBlock);
          if (!entry) throw new InterpreterError(`phi %${phi.dest} missing incoming from ${previousBlock}`);
          phiAssignments.push([phi.dest, normalizeValue(this.valueOf(entry.value, env), phi.type)]);
        }
        for (const [name, value] of phiAssignments) env.set(name, value);
        for (const instruction of block.nonPhis()) {
          this.step(instruction, fn, block);
          this.execute(instruction, env, fn);
        }
        const terminator = block.terminator;
        if (!terminator) throw new InterpreterError(`block ${block.label} has no terminator`);
        this.steps++;
        if (this.steps > this.stepLimit) throw new InterpreterError(`step limit ${this.stepLimit} exceeded`);
        if (terminator.op === "ret") {
          return terminator.value ? normalizeValue(this.valueOf(terminator.value, env), fn.returnType) : undefined;
        }
        if (terminator.op === "unreachable") throw new InterpreterError(`reached unreachable in ${block.label}`);
        let nextLabel;
        if (terminator.op === "br") nextLabel = terminator.target;
        else if (terminator.op === "condbr") {
          nextLabel = this.valueOf(terminator.cond, env) ? terminator.trueTarget : terminator.falseTarget;
        } else if (terminator.op === "switch") {
          const switched = this.valueOf(terminator.cond, env);
          const match = (terminator.cases ?? []).find((c) => c.value === switched);
          nextLabel = match ? match.target : terminator.defaultTarget;
        } else {
          throw new InterpreterError(`unknown terminator ${terminator.op}`);
        }
        previousBlock = block.label;
        block = fn.blockByLabel(nextLabel);
        if (!block) throw new InterpreterError(`branch to missing block ${nextLabel}`);
      }
    } finally {
      this.callDepth--;
    }
  }
  step(instruction, fn, block) {
    this.steps++;
    if (this.steps > this.stepLimit) throw new InterpreterError(`step limit ${this.stepLimit} exceeded`);
    if (this.trace) this.trace.push(`  ${block.label}: ${instruction}`);
  }
  execute(instruction, env, fn) {
    const read = (value) => this.valueOf(value, env);
    const write = (value) => {
      if (instruction.dest) env.set(instruction.dest, normalizeValue(value, instruction.type));
      return value;
    };
    switch (instruction.op) {
      case "const":
        return write(read(instruction.args[0]));
      case "copy":
        return write(read(instruction.args[0]));
      case "add": case "sub": case "mul": case "div": case "mod":
      case "and": case "or": case "xor": case "shl": case "shr": case "sar":
      case "eq": case "ne": case "lt": case "le": case "gt": case "ge":
      case "fadd": case "fsub": case "fmul": case "fdiv":
      case "feq": case "flt": case "fle": {
        if ((instruction.op === "div" || instruction.op === "mod") && read(instruction.args[1]) === 0) {
          throw new InterpreterError(`division by zero in @${fn.name}`);
        }
        const operandType = instruction.args[0]?.type ?? instruction.type;
        return write(evaluateBinop(instruction.op, read(instruction.args[0]), read(instruction.args[1]), operandType));
      }
      case "neg": case "not": case "fneg":
        return write(evaluateUnop(instruction.op, read(instruction.args[0]), instruction.type));
      case "zext": case "sext": case "trunc": case "sitofp": case "fptosi":
        return write(evaluateCast(instruction.op, read(instruction.args[0]), instruction.args[0].type, instruction.type));
      case "select":
        return write(read(instruction.args[0]) ? read(instruction.args[1]) : read(instruction.args[2]));
      case "alloca": {
        const address = this.memory.allocate(instruction.allocSize ?? 1, 0);
        if (instruction.dest) env.set(instruction.dest, address);
        return address;
      }
      case "load":
        return write(this.memory.load(read(instruction.args[0])));
      case "store":
        this.memory.store(read(instruction.args[0]), read(instruction.args[1]));
        return undefined;
      case "call": {
        const callee = this.module.functionByName(instruction.callee);
        const args = instruction.args.map(read);
        if (!callee) {
          const external = this.externals[instruction.callee];
          if (!external) throw new InterpreterError(`call to unknown @${instruction.callee}`);
          return write(external(...args));
        }
        const result = this.callFunction(callee, args);
        if (instruction.dest) env.set(instruction.dest, normalizeValue(result, instruction.type));
        return result;
      }
      default:
        throw new InterpreterError(`cannot execute op ${instruction.op}`);
    }
  }
}
export function interpret(module, functionName, args = [], options = {}) {
  return new Interpreter(module, options).run(functionName, args);
}
export function interpretWithTrace(module, functionName, args = [], options = {}) {
  const interpreter = new Interpreter(module, { ...options, trace: true });
  const result = interpreter.run(functionName, args);
  return { result, trace: interpreter.trace, steps: interpreter.steps };
}
export function differentialCheck(beforeModule, afterModule, cases, options = {}) {
  const results = [];
  let ok = true;
  for (const testCase of cases) {
    const functionName = testCase.fn ?? testCase.function ?? "main";
    const args = testCase.args ?? [];
    let before;
    let after;
    let beforeError = null;
    let afterError = null;
    try {
      before = interpret(beforeModule, functionName, args, options);
    } catch (error) {
      beforeError = error.message;
    }
    try {
      after = interpret(afterModule, functionName, args, options);
    } catch (error) {
      afterError = error.message;
    }
    const same = (beforeError === null && afterError === null && Object.is(before, after))
      || (beforeError !== null && afterError !== null);
    if (!same) ok = false;
    results.push({ fn: functionName, args: [...args], before, after, beforeError, afterError, ok: same });
  }
  return { ok, results };
}
export function assertDifferential(beforeModule, afterModule, cases, options = {}) {
  const result = differentialCheck(beforeModule, afterModule, cases, options);
  if (!result.ok) {
    const failures = result.results.filter((r) => !r.ok)
      .map((r) => `@${r.fn}(${r.args.join(", ")}) before=${r.before ?? r.beforeError} after=${r.after ?? r.afterError}`)
      .join("\n");
    throw new InterpreterError(`differential mismatch:\n${failures}`);
  }
  return result;
}
export function generateCases(functionName, arities, values = [-3, -1, 0, 1, 2, 3, 7, 10]) {
  const cases = [];
  const build = (prefix, remaining) => {
    if (remaining === 0) {
      cases.push({ fn: functionName, args: [...prefix] });
      return;
    }
    for (const value of values) {
      prefix.push(value);
      build(prefix, remaining - 1);
      prefix.pop();
      if (cases.length > 512) return;
    }
  };
  build([], arities);
  return cases;
}
