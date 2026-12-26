import { constValue, isConst, isVar, invertedComparison } from "./ir.mjs";
import { predecessorMap } from "./analysis.mjs";
import { allocateRegisters } from "./regalloc.mjs";

export class MachineInstruction {
  constructor(op, dest = null, args = [], options = {}) {
    this.op = op;
    this.dest = dest;
    this.args = args;
    this.target = options.target ?? null;
    this.callee = options.callee ?? null;
    this.comment = options.comment ?? null;
    this.meta = { ...(options.meta ?? {}) };
  }
  toString() {
    const args = this.args.map((arg) => {
      if (arg === null || arg === undefined) return "";
      if (typeof arg === "object" && arg.kind === "const") return `#${arg.value}`;
      if (typeof arg === "object" && arg.kind === "mem") return `[${arg.base}${arg.offset ? `+${arg.offset}` : ""}]`;
      return String(arg);
    }).filter(Boolean);
    let text;
    if (this.op === "label") text = `${this.target}:`;
    else if (this.dest) text = `${this.op} ${this.dest}${args.length ? `, ${args.join(", ")}` : ""}`;
    else if (this.target && !args.length) text = `${this.op} ${this.target}`;
    else if (this.callee) text = `${this.op} @${this.callee}${args.length ? ` (${args.join(", ")})` : ""}`;
    else text = `${this.op}${args.length ? ` ${args.join(", ")}` : ""}`;
    return this.comment ? `${text}  ; ${this.comment}` : text;
  }
}
export class MachineBlock {
  constructor(label) {
    this.label = label;
    this.instructions = [];
  }
  emit(instruction) {
    this.instructions.push(instruction);
    return instruction;
  }
  toString() {
    return [`${this.label}:`, ...this.instructions.map((i) => `  ${i}`)].join("\n");
  }
}
export class MachineFunction {
  constructor(name, blocks = [], options = {}) {
    this.name = name;
    this.blocks = blocks;
    this.frameSize = options.frameSize ?? 0;
    this.allocation = options.allocation ?? null;
    this.params = options.params ?? [];
  }
  instructionCount() {
    return this.blocks.reduce((sum, b) => sum + b.instructions.length, 0);
  }
  toString() {
    const header = `${this.name}:  ; frame=${this.frameSize} bytes`;
    return [header, ...this.blocks.map((b) => b.toString())].join("\n");
  }
}
function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}
export class InstructionSelector {
  constructor(fn, options = {}) {
    this.fn = fn;
    this.options = options;
    this.allocation = options.allocation ?? allocateRegisters(fn, options);
    this.tempCounter = 0;
    this.stats = { fusedCompares: 0, lea: 0, shiftsForMul: 0, immediates: 0, cmov: 0, parallelCopies: 0 };
  }
  locationOf(value) {
    if (!value) return null;
    if (isConst(value)) return value;
    const entry = this.allocation.assignment.get(value.name);
    if (!entry) return `%${value.name}`;
    if (entry.kind === "register") return entry.register;
    return { kind: "mem", base: "fp", offset: -(entry.offset + 8), name: value.name };
  }
  destOf(instruction) {
    if (!instruction.dest) return null;
    const entry = this.allocation.assignment.get(instruction.dest);
    if (!entry) return `%${instruction.dest}`;
    if (entry.kind === "register") return entry.register;
    return `t_spill_${entry.slot}`;
  }
  freshTemp() {
    return `t_isel_${this.tempCounter++}`;
  }
  select() {
    const machineBlocks = new Map();
    for (const block of this.fn.blocks) machineBlocks.set(block.label, new MachineBlock(block.label));
    const phiCopies = this.planPhiCopies();
    for (const block of this.fn.blocks) {
      const machine = machineBlocks.get(block.label);
      for (const instruction of block.instructions) {
        if (instruction.op === "phi") continue;
        this.selectInstruction(machine, instruction, block);
      }
      this.selectTerminator(machine, block, phiCopies);
    }
    const blocks = this.fn.blocks.map((block) => machineBlocks.get(block.label));
    const machineFn = new MachineFunction(this.fn.name, blocks, {
      frameSize: this.allocation.frameSize ?? 0,
      allocation: this.allocation,
      params: this.fn.params,
    });
    peepholeMachineFunction(machineFn);
    return machineFn;
  }
  planPhiCopies() {
    const copiesByEdge = new Map();
    for (const block of this.fn.blocks) {
      for (const phi of block.phis()) {
        const dest = this.destOf(phi);
        for (const entry of phi.incoming ?? []) {
          const key = `${entry.block}->${block.label}`;
          if (!copiesByEdge.has(key)) copiesByEdge.set(key, []);
          copiesByEdge.get(key).push({ dest, source: this.locationOf(entry.value), destName: phi.dest });
        }
      }
    }
    return copiesByEdge;
  }
  emitParallelCopies(machine, copies) {
    const pending = copies.filter((copy) => String(copy.dest) !== String(copy.source?.kind === "const" ? `#${copy.source.value}` : copy.source));
    let guard = 0;
    while (pending.length && guard++ < 1000) {
      const index = pending.findIndex((copy) => !pending.some((other) => other !== copy && String(other.source) === String(copy.dest)));
      if (index >= 0) {
        const [copy] = pending.splice(index, 1);
        machine.emit(new MachineInstruction("mov", copy.dest, [copy.source], { comment: `phi %${copy.destName}` }));
        this.stats.parallelCopies++;
      } else {
        const copy = pending[0];
        const temp = this.freshTemp();
        machine.emit(new MachineInstruction("mov", temp, [copy.dest], { comment: "phi cycle break" }));
        for (const other of pending) {
          if (String(other.source) === String(copy.dest)) other.source = temp;
        }
        this.stats.parallelCopies++;
      }
    }
  }
  selectInstruction(machine, instruction, block) {
    const dest = this.destOf(instruction);
    const arg = (index) => this.locationOf(instruction.args[index]);
    const emit = (op, args, options = {}) => machine.emit(new MachineInstruction(op, dest, args, options));
    switch (instruction.op) {
      case "const":
        this.stats.immediates++;
        emit("movi", [instruction.args[0]]);
        break;
      case "copy":
        emit("mov", [arg(0)]);
        break;
      case "add":
      case "sub": {
        const [a, b] = instruction.args;
        if (isConst(b) && instruction.op === "add") {
          this.stats.immediates++;
          emit("addi", [arg(0), b]);
        } else if (isConst(b) && instruction.op === "sub") {
          this.stats.immediates++;
          emit("addi", [arg(0), constValue(-b.value)]);
        } else if (isConst(a) && instruction.op === "add") {
          this.stats.immediates++;
          emit("addi", [arg(1), a]);
        } else {
          emit(instruction.op, [arg(0), arg(1)]);
        }
        break;
      }
      case "mul": {
        const [a, b] = instruction.args;
        const constSide = isConst(b) ? b : isConst(a) ? a : null;
        const varIndex = isConst(b) ? 0 : 1;
        if (constSide && isPowerOfTwo(constSide.value)) {
          this.stats.shiftsForMul++;
          emit("shl", [arg(varIndex), constValue(Math.log2(constSide.value))], { comment: `mul by ${constSide.value}` });
        } else if (constSide && [3, 5, 9].includes(constSide.value)) {
          this.stats.lea++;
          emit("lea", [arg(varIndex), constValue(constSide.value)], { comment: `lea scale ${constSide.value}` });
        } else if (constSide) {
          this.stats.immediates++;
          emit("muli", [arg(varIndex), constSide]);
        } else {
          emit("mul", [arg(0), arg(1)]);
        }
        break;
      }
      case "div": emit(isConst(instruction.args[1]) ? "divi" : "div", [arg(0), arg(1)]); break;
      case "mod": emit(isConst(instruction.args[1]) ? "modi" : "mod", [arg(0), arg(1)]); break;
      case "and": case "or": case "xor":
        emit(isConst(instruction.args[1]) ? `${instruction.op}i` : instruction.op, [arg(0), arg(1)]);
        break;
      case "shl": case "shr": case "sar":
        emit(isConst(instruction.args[1]) ? `${instruction.op}i` : instruction.op, [arg(0), arg(1)]);
        break;
      case "eq": case "ne": case "lt": case "le": case "gt": case "ge":
        machine.emit(new MachineInstruction("cmp", null, [arg(0), arg(1)]));
        emit(`set${instruction.op}`, []);
        break;
      case "fadd": emit("fadd", [arg(0), arg(1)]); break;
      case "fsub": emit("fsub", [arg(0), arg(1)]); break;
      case "fmul": emit("fmul", [arg(0), arg(1)]); break;
      case "fdiv": emit("fdiv", [arg(0), arg(1)]); break;
      case "feq": case "flt": case "fle":
        machine.emit(new MachineInstruction("fcmp", null, [arg(0), arg(1)]));
        emit(`set${instruction.op.slice(1)}`, []);
        break;
      case "neg": emit("neg", [arg(0)]); break;
      case "not": emit("not", [arg(0)]); break;
      case "fneg": emit("fneg", [arg(0)]); break;
      case "zext": emit("zext", [arg(0)]); break;
      case "sext": emit("sext", [arg(0)]); break;
      case "trunc": emit("trunc", [arg(0)]); break;
      case "sitofp": emit("sitofp", [arg(0)]); break;
      case "fptosi": emit("fptosi", [arg(0)]); break;
      case "select":
        this.stats.cmov++;
        machine.emit(new MachineInstruction("test", null, [arg(0)]));
        emit("cmov", [arg(1), arg(2)]);
        break;
      case "alloca":
        emit("lea_stack", [constValue((instruction.allocSize ?? 1) * 8)], { comment: `alloca ${instruction.allocType}` });
        break;
      case "load":
        emit("load", [{ kind: "mem", base: String(arg(0)), offset: 0 }]);
        break;
      case "store":
        machine.emit(new MachineInstruction("store", null, [
          { kind: "mem", base: String(arg(0)), offset: 0 }, arg(1),
        ]));
        break;
      case "call": {
        const args = instruction.args.map((value) => this.locationOf(value));
        machine.emit(new MachineInstruction("call", dest, args, { callee: instruction.callee }));
        break;
      }
      default:
        emit(instruction.op, instruction.args.map((value) => this.locationOf(value)), { comment: "fallback selection" });
        break;
    }
    const entry = instruction.dest ? this.allocation.assignment.get(instruction.dest) : null;
    if (entry?.kind === "spill") {
      machine.emit(new MachineInstruction("store", null, [
        { kind: "mem", base: "fp", offset: -(entry.offset + 8) }, dest,
      ], { comment: `spill %${instruction.dest}` }));
    }
  }
  selectTerminator(machine, block, phiCopies) {
    const terminator = block.terminator;
    if (!terminator) {
      machine.emit(new MachineInstruction("ret", null, []));
      return;
    }
    const copiesFor = (target) => phiCopies.get(`${block.label}->${target}`) ?? [];
    if (terminator.op === "ret") {
      if (terminator.value) {
        machine.emit(new MachineInstruction("mov", "r0", [this.locationOf(terminator.value)], { comment: "return value" }));
      }
      machine.emit(new MachineInstruction("ret", null, []));
      return;
    }
    if (terminator.op === "unreachable") {
      machine.emit(new MachineInstruction("trap", null, [], { comment: "unreachable" }));
      return;
    }
    if (terminator.op === "br") {
      this.emitParallelCopies(machine, copiesFor(terminator.target));
      machine.emit(new MachineInstruction("jmp", null, [], { target: terminator.target }));
      return;
    }
    if (terminator.op === "switch") {
      machine.emit(new MachineInstruction("switch", null, [this.locationOf(terminator.cond)], {
        comment: `default ${terminator.defaultTarget}`,
      }));
      for (const switchCase of terminator.cases ?? []) {
        this.emitParallelCopies(machine, copiesFor(switchCase.target));
        machine.emit(new MachineInstruction("je", null, [constValue(switchCase.value)], { target: switchCase.target }));
      }
      this.emitParallelCopies(machine, copiesFor(terminator.defaultTarget));
      machine.emit(new MachineInstruction("jmp", null, [], { target: terminator.defaultTarget }));
      return;
    }
    if (terminator.op === "condbr") {
      const fused = this.tryFuseCompare(block, terminator);
      const trueCopies = copiesFor(terminator.trueTarget);
      const falseCopies = copiesFor(terminator.falseTarget);
      if (fused) {
        machine.emit(new MachineInstruction("cmp", null, fused.args));
        if (!trueCopies.length && !falseCopies.length) {
          machine.emit(new MachineInstruction(fused.jump, null, [], { target: terminator.trueTarget }));
          machine.emit(new MachineInstruction("jmp", null, [], { target: terminator.falseTarget }));
          return;
        }
      } else {
        machine.emit(new MachineInstruction("test", null, [this.locationOf(terminator.cond)]));
      }
      const jump = fused ? fused.jump : "jne";
      if (!trueCopies.length && !falseCopies.length) {
        machine.emit(new MachineInstruction(jump, null, [], { target: terminator.trueTarget }));
        machine.emit(new MachineInstruction("jmp", null, [], { target: terminator.falseTarget }));
        return;
      }
      const trueEdge = `${block.label}.true.edge`;
      const falseEdge = `${block.label}.false.edge`;
      machine.emit(new MachineInstruction(jump, null, [], { target: trueCopies.length ? trueEdge : terminator.trueTarget }));
      machine.emit(new MachineInstruction("jmp", null, [], { target: falseCopies.length ? falseEdge : terminator.falseTarget }));
      if (trueCopies.length) {
        machine.emit(new MachineInstruction("label", null, [], { target: trueEdge }));
        this.emitParallelCopies(machine, trueCopies);
        machine.emit(new MachineInstruction("jmp", null, [], { target: terminator.trueTarget }));
      }
      if (falseCopies.length) {
        machine.emit(new MachineInstruction("label", null, [], { target: falseEdge }));
        this.emitParallelCopies(machine, falseCopies);
        machine.emit(new MachineInstruction("jmp", null, [], { target: terminator.falseTarget }));
      }
    }
  }
  tryFuseCompare(block, terminator) {
    if (!isVar(terminator.cond)) return null;
    const def = block.instructions.find((i) => i.dest === terminator.cond.name);
    if (!def || !["eq", "ne", "lt", "le", "gt", "ge"].includes(def.op)) return null;
    const uses = [];
    for (const candidate of this.fn.blocks) {
      for (const instruction of candidate.instructions) {
        if (instruction.usedVarNames().includes(terminator.cond.name)) uses.push(instruction);
      }
      if (candidate.terminator?.usedVarNames().includes(terminator.cond.name)) uses.push(candidate.terminator);
    }
    if (uses.length !== 1) return null;
    this.stats.fusedCompares++;
    const jump = { eq: "je", ne: "jne", lt: "jl", le: "jle", gt: "jg", ge: "jge" }[def.op];
    return { jump, args: def.args.map((value) => this.locationOf(value)), inverted: invertedComparison(def.op) };
  }
}
export function selectFunction(fn, options = {}) {
  const selector = new InstructionSelector(fn, options);
  const machineFn = selector.select();
  machineFn.stats = selector.stats;
  return machineFn;
}
export function selectModule(module, options = {}) {
  return module.functions.filter((fn) => !fn.declaration).map((fn) => selectFunction(fn, options));
}
export function peepholeMachineFunction(machineFn) {
  let removed = 0;
  for (const block of machineFn.blocks) {
    const kept = [];
    for (const instruction of block.instructions) {
      if (instruction.op === "mov" && instruction.dest && String(instruction.dest) === String(instruction.args[0])) {
        removed++;
        continue;
      }
      if (instruction.op === "addi" && instruction.args[1]?.kind === "const" && instruction.args[1].value === 0
        && String(instruction.dest) === String(instruction.args[0])) {
        removed++;
        continue;
      }
      if (instruction.op === "jmp" && kept.length && kept[kept.length - 1].op === "jmp") {
        removed++;
        continue;
      }
      kept.push(instruction);
    }
    block.instructions = kept;
  }
  return removed;
}
export function emitAssembly(module, options = {}) {
  const lines = [`; paw64 assembly for module ${module.name}`, ".text"];
  for (const machineFn of selectModule(module, options)) {
    lines.push("");
    lines.push(`.globl ${machineFn.name}`);
    lines.push(machineFn.toString());
  }
  return lines.join("\n");
}
export function machineStats(machineFunctions) {
  const stats = { functions: machineFunctions.length, blocks: 0, instructions: 0, jumps: 0, calls: 0, loads: 0, stores: 0 };
  for (const fn of machineFunctions) {
    stats.blocks += fn.blocks.length;
    for (const block of fn.blocks) {
      for (const instruction of block.instructions) {
        stats.instructions++;
        if (instruction.op.startsWith("j")) stats.jumps++;
        if (instruction.op === "call") stats.calls++;
        if (instruction.op === "load") stats.loads++;
        if (instruction.op === "store") stats.stores++;
      }
    }
  }
  return stats;
}
