import { getBuiltin, isBuiltin } from "./builtins.mjs";
import { Solution } from "./engine.mjs";
import { PawError, existenceError } from "./errors.mjs";
import { formatTerm } from "./formatter.mjs";
import { flattenConjunction, parseQueryString } from "./parser.mjs";
import { cloneTerm, functorOf, indicator, indicatorTerm, isAtom, isCompound, isVar } from "./terms.mjs";
import { Env, unify } from "./unify.mjs";
export const WAM_OPCODES = [
  "try_me_else", "retry_me_else", "trust_me", "get_head", "put_args", "call",
  "builtin_goal", "cut", "proceed", "halt", "jump", "save_cp", "cut_to", "drop_cp_at", "nop",
];
let labelCounter = 0;
function freshLabel(prefix) {
  labelCounter++;
  return `${prefix}_${labelCounter}`;
}
export class WamCompiler {
  constructor(engine) {
    this.engine = engine;
    this.instructions = [];
    this.labels = new Map();
    this.predicates = new Map();
  }
  emit(op, fields = {}) {
    this.instructions.push({ op, ...fields });
    return this.instructions.length - 1;
  }
  placeLabel(label) {
    this.labels.set(label, this.instructions.length);
  }
  compileDatabase() {
    for (const record of this.engine.database.modules.values()) {
      for (const entry of record.predicates.values()) {
        if (entry.liveClauses().length === 0) continue;
        this.compilePredicate(record.name, entry);
      }
    }
    return this.finish();
  }
  compilePredicate(moduleName, entry) {
    const key = `${moduleName}:${entry.indicator}`;
    const entryLabel = `pred:${key}`;
    this.predicates.set(key, { module: moduleName, name: entry.name, arity: entry.arity, label: entryLabel, clauses: entry.liveClauses().length });
    this.placeLabel(entryLabel);
    const clauses = entry.liveClauses();
    const clauseLabels = clauses.map((clause, i) => (i === 0 ? null : freshLabel(`clause_${entry.name}`)));
    clauses.forEach((clause, i) => {
      if (clauseLabels[i]) this.placeLabel(clauseLabels[i]);
      if (clauses.length > 1) {
        if (i === 0) this.emit("try_me_else", { target: clauseLabels[1] });
        else if (i < clauses.length - 1) this.emit("retry_me_else", { target: clauseLabels[i + 1] });
        else this.emit("trust_me", {});
      }
      const headArgs = isCompound(clause.head) ? clause.head.args : [];
      this.emit("get_head", { templates: headArgs, predicate: entry.indicator });
      for (const goal of clause.body) this.compileGoal(goal, moduleName);
      this.emit("proceed", { predicate: entry.indicator });
    });
  }
  compileGoal(goal, moduleName) {
    if (isAtom(goal) && goal.name === "!") {
      this.emit("cut", {});
      return;
    }
    if (isCompound(goal) && goal.functor === "," && goal.args.length === 2) {
      for (const sub of flattenConjunction(goal)) this.compileGoal(sub, moduleName);
      return;
    }
    if (isCompound(goal) && goal.functor === ";" && goal.args.length === 2) {
      this.compileDisjunction(goal.args[0], goal.args[1], moduleName);
      return;
    }
    if (isCompound(goal) && (goal.functor === "->" || goal.functor === "*->") && goal.args.length === 2) {
      this.compileIfThenElse(goal.args[0], goal.args[1], null, moduleName, goal.functor === "*->");
      return;
    }
    if (isCompound(goal) && goal.functor === ":" && goal.args.length === 2 && isAtom(goal.args[0])) {
      this.compileGoal(goal.args[1], goal.args[0].name);
      return;
    }
    if (isCompound(goal) && goal.functor === "{}" && goal.args.length === 1) {
      this.compileGoal(goal.args[0], moduleName);
      return;
    }
    const f = functorOf(goal);
    if (!f) {
      this.emit("builtin_goal", { template: goal, module: moduleName });
      return;
    }
    if (isBuiltin(f.name, f.arity) && ["call", "once", "\\+", "not", "findall", "bagof", "setof", "catch", "forall", "ignore"].includes(f.name)) {
      this.emit("builtin_goal", { template: goal, module: moduleName });
      return;
    }
    const args = isCompound(goal) ? goal.args : [];
    this.emit("put_args", { templates: args });
    this.emit("call", { name: f.name, arity: f.arity, module: moduleName, predicate: indicator(f.name, f.arity) });
  }
  compileDisjunction(left, right, moduleName) {
    const leftTerm = left;
    if (isCompound(leftTerm) && (leftTerm.functor === "->" || leftTerm.functor === "*->") && leftTerm.args.length === 2) {
      this.compileIfThenElse(leftTerm.args[0], leftTerm.args[1], right, moduleName, leftTerm.functor === "*->");
      return;
    }
    const rightLabel = freshLabel("disj_right");
    const endLabel = freshLabel("disj_end");
    this.emit("try_me_else", { target: rightLabel });
    this.compileGoal(left, moduleName);
    this.emit("jump", { target: endLabel });
    this.placeLabel(rightLabel);
    this.compileGoal(right, moduleName);
    this.placeLabel(endLabel);
  }
  compileIfThenElse(condition, thenGoal, elseGoal, moduleName, soft) {
    const slot = freshLabel("cp_slot");
    const elseLabel = freshLabel("ite_else");
    const endLabel = freshLabel("ite_end");
    this.emit("save_cp", { slot });
    this.emit("try_me_else", { target: elseLabel });
    this.compileGoal(condition, moduleName);
    this.emit(soft ? "drop_cp_at" : "cut_to", { slot });
    this.compileGoal(thenGoal, moduleName);
    this.emit("jump", { target: endLabel });
    this.placeLabel(elseLabel);
    if (elseGoal) this.compileGoal(elseGoal, moduleName);
    else this.emit("builtin_goal", { template: { type: "atom", name: "fail" }, module: moduleName });
    this.placeLabel(endLabel);
  }
  compileQuery(goals, moduleName = "user") {
    const start = this.instructions.length;
    for (const goal of goals) this.compileGoal(goal, moduleName);
    this.emit("halt", {});
    return start;
  }
  finish() {
    for (const instruction of this.instructions) {
      if (instruction.target !== undefined) {
        if (!this.labels.has(instruction.target)) throw new PawError(`WAM label ${instruction.target} is not defined`);
        instruction.address = this.labels.get(instruction.target);
      }
    }
    for (const pred of this.predicates.values()) {
      pred.entry = this.labels.get(pred.label);
    }
    return new WamProgram(this.instructions, this.labels, this.predicates, this.engine);
  }
}
export class WamProgram {
  constructor(instructions, labels, predicates, engine) {
    this.instructions = instructions;
    this.labels = labels;
    this.predicates = predicates;
    this.engine = engine;
  }
  validate() {
    const errors = [];
    this.instructions.forEach((instruction, address) => {
      if (!WAM_OPCODES.includes(instruction.op)) errors.push(`${address}: unknown opcode ${instruction.op}`);
      if (instruction.target !== undefined && (instruction.address < 0 || instruction.address >= this.instructions.length)) {
        errors.push(`${address}: jump target out of range`);
      }
      if (instruction.op === "call" && typeof instruction.name !== "string") errors.push(`${address}: call without predicate name`);
      if (instruction.op === "get_head" && !Array.isArray(instruction.templates)) errors.push(`${address}: get_head without templates`);
    });
    return errors;
  }
  stats() {
    const byOpcode = {};
    for (const instruction of this.instructions) byOpcode[instruction.op] = (byOpcode[instruction.op] ?? 0) + 1;
    return {
      instructions: this.instructions.length,
      predicates: this.predicates.size,
      labels: this.labels.size,
      byOpcode,
    };
  }
  disassemble() {
    const labelAt = new Map();
    for (const [label, address] of this.labels.entries()) {
      if (!labelAt.has(address)) labelAt.set(address, []);
      labelAt.get(address).push(label);
    }
    const lines = [];
    this.instructions.forEach((instruction, address) => {
      for (const label of labelAt.get(address) ?? []) lines.push(`${label}:`);
      lines.push(`  ${String(address).padStart(5)}  ${formatInstruction(instruction)}`);
    });
    return lines.join("\n");
  }
  optimize() {
    let removed = 0;
    const kept = [];
    const addressMap = new Map();
    this.instructions.forEach((instruction, address) => {
      addressMap.set(address, kept.length);
      if (instruction.op === "nop") {
        removed++;
        return;
      }
      if (instruction.op === "jump" && instruction.address === address + 1) {
        removed++;
        return;
      }
      kept.push({ ...instruction });
    });
    addressMap.set(this.instructions.length, kept.length);
    for (const instruction of kept) {
      if (instruction.address !== undefined) instruction.address = addressMap.get(instruction.address) ?? kept.length;
    }
    const labels = new Map();
    for (const [label, address] of this.labels.entries()) labels.set(label, addressMap.get(address) ?? kept.length);
    const predicates = new Map();
    for (const [key, pred] of this.predicates.entries()) predicates.set(key, { ...pred, entry: labels.get(pred.label) });
    return { program: new WamProgram(kept, labels, predicates, this.engine), removed };
  }
  *run(querySource, options = {}) {
    const parsed = typeof querySource === "string"
      ? parseQueryString(querySource, { operators: this.engine.operators })
      : { goals: flattenConjunction(querySource), vars: options.vars ?? [] };
    const compiler = new WamCompiler(this.engine);
    compiler.instructions = [...this.instructions];
    compiler.labels = new Map(this.labels);
    compiler.predicates = new Map(this.predicates);
    const queryStart = compiler.compileQuery(parsed.goals, options.module ?? "user");
    const program = compiler.finish();
    const vm = new WamVM(program, this.engine, options);
    yield* vm.execute(queryStart, parsed.vars);
  }
  runAll(querySource, options = {}) {
    const limit = options.limit ?? 1000;
    const results = [];
    for (const solution of this.run(querySource, options)) {
      results.push(solution);
      if (results.length >= limit) break;
    }
    return results;
  }
}
export function formatInstruction(instruction) {
  switch (instruction.op) {
    case "try_me_else":
    case "retry_me_else":
    case "jump":
      return `${instruction.op} ${instruction.target} (${instruction.address})`;
    case "get_head":
      return `get_head ${instruction.predicate} [${instruction.templates.map((t) => formatTerm(t)).join(", ")}]`;
    case "put_args":
      return `put_args [${instruction.templates.map((t) => formatTerm(t)).join(", ")}]`;
    case "call":
      return `call ${instruction.module}:${instruction.predicate}`;
    case "builtin_goal":
      return `builtin_goal ${formatTerm(instruction.template)}`;
    case "save_cp":
    case "cut_to":
    case "drop_cp_at":
      return `${instruction.op} ${instruction.slot}`;
    case "proceed":
      return `proceed ${instruction.predicate ?? ""}`.trim();
    default:
      return instruction.op;
  }
}
export class WamVM {
  constructor(program, engine, options = {}) {
    this.program = program;
    this.engine = engine;
    this.env = new Env();
    this.registers = [];
    this.frames = [];
    this.choicepoints = [];
    this.pc = 0;
    this.steps = 0;
    this.stepLimit = options.stepLimit ?? 1000000;
    this.trace = Boolean(options.trace);
    this.traceLog = [];
  }
  currentFrame() {
    return this.frames[this.frames.length - 1];
  }
  instantiate(template, frame) {
    return cloneTerm(template, frame.varMap);
  }
  pushChoicepoint(fields) {
    this.choicepoints.push({
      registers: [...this.registers],
      frames: [...this.frames],
      trailMark: this.env.mark(),
      ...fields,
    });
  }
  backtrack() {
    while (this.choicepoints.length > 0) {
      const cp = this.choicepoints.pop();
      if (cp.kind === "jump") {
        this.env.undo(cp.trailMark);
        this.registers = [...cp.registers];
        this.frames = [...cp.frames];
        this.pc = cp.address;
        return true;
      }
      if (cp.kind === "builtin") {
        const next = cp.iterator.next();
        if (!next.done) {
          this.registers = [...cp.registers];
          this.frames = [...cp.frames];
          this.pc = cp.address;
          this.choicepoints.push(cp);
          this.applyCutToken(cp);
          return true;
        }
        this.env.undo(cp.trailMark);
        continue;
      }
    }
    return false;
  }
  applyCutToken(cp) {
    if (cp.cutToken?.cut) {
      const barrier = cp.frames[cp.frames.length - 1]?.cutBarrier ?? 0;
      this.choicepoints.length = Math.min(this.choicepoints.length, barrier);
    }
  }
  builtinContext(moduleName, cutToken) {
    return {
      engine: this.engine,
      env: this.env,
      module: moduleName,
      cutToken,
      depth: this.frames.length,
      solveTerm: (term, module, token, depth) => this.engine.solveTerm(term, { env: this.env, module, cutToken: token, depth }),
      solveGoals: (goals, module, token, depth) => this.engine.solveGoals(goals, { env: this.env, module, cutToken: token, depth }),
    };
  }
  executeCall(instruction) {
    const frame = this.currentFrame();
    const builtin = getBuiltin(instruction.name, instruction.arity);
    if (builtin) {
      const args = this.registers.slice(0, instruction.arity);
      const cutToken = { cut: false };
      const iterator = builtin(this.builtinContext(instruction.module, cutToken), args);
      const mark = this.env.mark();
      const first = iterator.next();
      if (first.done) return this.backtrack();
      this.pushChoicepoint({ kind: "builtin", iterator, address: this.pc + 1, cutToken });
      const cp = this.choicepoints[this.choicepoints.length - 1];
      cp.trailMark = mark;
      this.applyCutToken(cp);
      this.pc++;
      return true;
    }
    const resolved = this.engine.database.resolve(instruction.module, instruction.name, instruction.arity);
    if (!resolved) {
      if (this.engine.flags.get("unknown") === "fail") return this.backtrack();
      existenceError("procedure", indicatorTerm(instruction.name, instruction.arity));
    }
    if (resolved.entry.liveClauses().length === 0) return this.backtrack();
    const key = `${resolved.module}:${indicator(instruction.name, instruction.arity)}`;
    const pred = this.program.predicates.get(key);
    if (!pred) {
      return this.executeDelegated(instruction, resolved.module);
    }
    this.frames.push({
      varMap: new Map(),
      slots: new Map(),
      returnPc: this.pc + 1,
      cutBarrier: this.choicepoints.length,
      module: resolved.module,
      predicate: key,
    });
    void frame;
    this.pc = pred.entry;
    return true;
  }
  executeDelegated(instruction, moduleName) {
    const args = this.registers.slice(0, instruction.arity);
    const goal = instruction.arity === 0 ? { type: "atom", name: instruction.name } : { type: "compound", functor: instruction.name, args };
    const cutToken = { cut: false };
    const iterator = this.engine.solveTerm(goal, { env: this.env, module: moduleName, cutToken, depth: this.frames.length });
    const mark = this.env.mark();
    const first = iterator.next();
    if (first.done) return this.backtrack();
    this.pushChoicepoint({ kind: "builtin", iterator, address: this.pc + 1, cutToken });
    this.choicepoints[this.choicepoints.length - 1].trailMark = mark;
    this.applyCutToken(this.choicepoints[this.choicepoints.length - 1]);
    this.pc++;
    return true;
  }
  executeBuiltinGoal(instruction) {
    const frame = this.currentFrame();
    const goal = this.instantiate(instruction.template, frame);
    const cutToken = { cut: false };
    const iterator = this.engine.solveTerm(goal, { env: this.env, module: instruction.module, cutToken, depth: this.frames.length });
    const mark = this.env.mark();
    const first = iterator.next();
    if (first.done) return this.backtrack();
    this.pushChoicepoint({ kind: "builtin", iterator, address: this.pc + 1, cutToken });
    this.choicepoints[this.choicepoints.length - 1].trailMark = mark;
    this.applyCutToken(this.choicepoints[this.choicepoints.length - 1]);
    this.pc++;
    return true;
  }
  *execute(startPc, queryVars) {
    this.pc = startPc;
    const queryVarMap = new Map();
    for (const variable of queryVars ?? []) queryVarMap.set(variable.id, variable);
    this.frames = [{ varMap: queryVarMap, slots: new Map(), returnPc: -1, cutBarrier: 0, module: "user", predicate: "query" }];
    for (;;) {
      this.steps++;
      if (this.steps > this.stepLimit) throw new PawError(`WAM step limit of ${this.stepLimit} exceeded`);
      const instruction = this.program.instructions[this.pc];
      if (!instruction) return;
      if (this.trace) this.traceLog.push(`${this.pc}: ${formatInstruction(instruction)}`);
      const frame = this.currentFrame();
      switch (instruction.op) {
        case "nop":
          this.pc++;
          break;
        case "try_me_else":
        case "retry_me_else":
          this.pushChoicepoint({ kind: "jump", address: instruction.address });
          this.pc++;
          break;
        case "trust_me":
          this.pc++;
          break;
        case "jump":
          this.pc = instruction.address;
          break;
        case "save_cp":
          frame.slots.set(instruction.slot, this.choicepoints.length);
          this.pc++;
          break;
        case "cut_to":
          this.choicepoints.length = Math.min(this.choicepoints.length, frame.slots.get(instruction.slot) ?? 0);
          this.pc++;
          break;
        case "drop_cp_at": {
          const index = frame.slots.get(instruction.slot);
          if (index !== undefined && index < this.choicepoints.length) this.choicepoints.splice(index, 1);
          this.pc++;
          break;
        }
        case "cut":
          this.choicepoints.length = Math.min(this.choicepoints.length, frame.cutBarrier);
          this.pc++;
          break;
        case "get_head": {
          frame.varMap = new Map();
          let ok = true;
          instruction.templates.forEach((template, i) => {
            if (ok && !unify(this.registers[i], this.instantiate(template, frame), this.env)) ok = false;
          });
          if (ok) this.pc++;
          else if (!this.backtrack()) return;
          break;
        }
        case "put_args":
          this.registers = instruction.templates.map((template) => this.instantiate(template, frame));
          this.pc++;
          break;
        case "call":
          if (!this.executeCall(instruction)) return;
          break;
        case "builtin_goal":
          if (!this.executeBuiltinGoal(instruction)) return;
          break;
        case "proceed": {
          const finished = this.frames.pop();
          if (!finished || finished.returnPc < 0) return;
          this.pc = finished.returnPc;
          break;
        }
        case "halt": {
          yield new Solution(this.env.solutionFor(queryVars), this.env);
          if (!this.backtrack()) return;
          break;
        }
        default:
          throw new PawError(`Unknown WAM opcode ${instruction.op}`);
      }
    }
  }
}
export function compileEngine(engine) {
  return new WamCompiler(engine).compileDatabase();
}
export function isWamOpcode(op) {
  return WAM_OPCODES.includes(op);
}
