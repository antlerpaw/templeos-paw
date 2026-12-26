export const TYPES = Object.freeze({
  VOID: "void",
  I1: "i1",
  I8: "i8",
  I16: "i16",
  I32: "i32",
  I64: "i64",
  F32: "f32",
  F64: "f64",
  PTR: "ptr",
});
export const INT_TYPES = new Set(["i1", "i8", "i16", "i32", "i64"]);
export const FLOAT_TYPES = new Set(["f32", "f64"]);
export const BINOPS = new Set([
  "add", "sub", "mul", "div", "mod", "and", "or", "xor",
  "shl", "shr", "sar", "eq", "ne", "lt", "le", "gt", "ge",
  "fadd", "fsub", "fmul", "fdiv", "feq", "flt", "fle",
]);
export const UNOPS = new Set(["neg", "not", "fneg"]);
export const PURE_OPS = new Set([
  ...BINOPS, ...UNOPS, "const", "copy", "select", "phi",
  "zext", "sext", "trunc", "sitofp", "fptosi", "alloca",
]);
export const TERMINATORS = new Set(["ret", "br", "condbr", "switch", "unreachable"]);
let nextInstructionId = 1;
export function freshInstructionId() {
  return nextInstructionId++;
}
export function resetInstructionIdsForTests(value = 1) {
  nextInstructionId = value;
}
export function isIntType(type) {
  return INT_TYPES.has(type);
}
export function isFloatType(type) {
  return FLOAT_TYPES.has(type);
}
export function isNumericType(type) {
  return isIntType(type) || isFloatType(type);
}
export function typeBitWidth(type) {
  const widths = { i1: 1, i8: 8, i16: 16, i32: 32, i64: 64, f32: 32, f64: 64, ptr: 64, void: 0 };
  if (!(type in widths)) throw new Error(`unknown type ${type}`);
  return widths[type];
}
export function typeByteSize(type) {
  return Math.max(1, Math.ceil(typeBitWidth(type) / 8));
}
export function normalizeValue(value, type = "i32") {
  if (value === null || value === undefined) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (isFloatType(type)) return type === "f32" ? Math.fround(Number(value)) : Number(value);
  if (type === "i64" || type === "ptr") return Number(value);
  if (type === "i1") return value ? 1 : 0;
  if (type === "i8") return (Number(value) << 24) >> 24;
  if (type === "i16") return (Number(value) << 16) >> 16;
  return Number(value) | 0;
}
export function constValue(value, type = "i32") {
  if (!isNumericType(type) && type !== "ptr") throw new Error(`cannot make constant of ${type}`);
  return Object.freeze({ kind: "const", value: normalizeValue(value, type), type });
}
export function varValue(name, type = "i32") {
  if (!name || typeof name !== "string") throw new Error("variable name required");
  return Object.freeze({ kind: "var", name, type });
}
export function isConst(value) {
  return Boolean(value && value.kind === "const");
}
export function isVar(value) {
  return Boolean(value && value.kind === "var");
}
export function valueType(value) {
  return value?.type ?? "i32";
}
export function valueToString(value) {
  if (!value) return "void";
  if (value.kind === "const") return String(value.value);
  if (value.kind === "var") return `%${value.name}`;
  return String(value);
}
export function valuesEqual(a, b) {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === "const") return Object.is(a.value, b.value) && a.type === b.type;
  return a.name === b.name;
}
export function cloneValue(value) {
  if (!value) return value;
  return value.kind === "const" ? constValue(value.value, value.type) : varValue(value.name, value.type);
}
export class Instruction {
  constructor(op, dest = null, args = [], options = {}) {
    this.id = options.id ?? freshInstructionId();
    this.op = op;
    this.dest = dest;
    this.args = args.map(cloneValue);
    this.type = options.type ?? (dest ? "i32" : "void");
    this.callee = options.callee ?? null;
    this.incoming = options.incoming
      ? options.incoming.map((entry) => ({ value: cloneValue(entry.value), block: entry.block }))
      : null;
    this.allocType = options.allocType ?? null;
    this.allocSize = options.allocSize ?? 1;
    this.pure = options.pure ?? PURE_OPS.has(op);
    this.meta = { ...(options.meta ?? {}) };
  }
  get isTerminator() {
    return TERMINATORS.has(this.op);
  }
  get hasDest() {
    return this.dest !== null && this.dest !== undefined;
  }
  operands() {
    const result = [...this.args];
    if (this.op === "phi" && this.incoming) {
      for (const entry of this.incoming) result.push(entry.value);
    }
    return result;
  }
  usedVarNames() {
    return this.operands().filter(isVar).map((value) => value.name);
  }
  replaceUse(oldName, replacement) {
    let changed = 0;
    this.args = this.args.map((arg) => {
      if (isVar(arg) && arg.name === oldName) {
        changed++;
        return cloneValue(replacement);
      }
      return arg;
    });
    if (this.incoming) {
      for (const entry of this.incoming) {
        if (isVar(entry.value) && entry.value.name === oldName) {
          entry.value = cloneValue(replacement);
          changed++;
        }
      }
    }
    return changed;
  }
  clone(rename = (name) => name, renameBlock = (label) => label) {
    const mapValue = (value) => {
      if (!value) return value;
      return isVar(value) ? varValue(rename(value.name), value.type) : cloneValue(value);
    };
    return new Instruction(this.op, this.dest ? rename(this.dest) : null, this.args.map(mapValue), {
      type: this.type,
      callee: this.callee,
      allocType: this.allocType,
      allocSize: this.allocSize,
      pure: this.pure,
      meta: { ...this.meta },
      incoming: this.incoming
        ? this.incoming.map((entry) => ({ value: mapValue(entry.value), block: renameBlock(entry.block) }))
        : null,
    });
  }
  toString() {
    const dest = this.dest ? `%${this.dest} = ` : "";
    if (this.op === "phi") {
      const parts = this.incoming.map((e) => `[ ${valueToString(e.value)}, %${e.block} ]`).join(", ");
      return `${dest}phi ${this.type} ${parts}`;
    }
    if (this.op === "alloca") return `${dest}alloca ${this.allocType}${this.allocSize > 1 ? `, ${this.allocSize}` : ""}`;
    if (this.op === "load") return `${dest}load ${this.type}, ptr ${valueToString(this.args[0])}`;
    if (this.op === "store") return `store ${valueType(this.args[1])} ${valueToString(this.args[1])}, ptr ${valueToString(this.args[0])}`;
    if (this.op === "call") {
      const args = this.args.map((a) => `${a.type} ${valueToString(a)}`).join(", ");
      return `${dest}call ${this.type} @${this.callee}(${args})`;
    }
    if (this.op === "const") return `${dest}const ${this.type} ${valueToString(this.args[0])}`;
    if (this.op === "copy") return `${dest}copy ${this.type} ${valueToString(this.args[0])}`;
    if (this.op === "select") {
      return `${dest}select ${valueToString(this.args[0])}, ${this.type} ${valueToString(this.args[1])}, ${this.type} ${valueToString(this.args[2])}`;
    }
    if (BINOPS.has(this.op)) return `${dest}${this.op} ${valueType(this.args[0])} ${valueToString(this.args[0])}, ${valueToString(this.args[1])}`;
    if (UNOPS.has(this.op) || ["zext", "sext", "trunc", "sitofp", "fptosi"].includes(this.op)) {
      return `${dest}${this.op} ${valueType(this.args[0])} ${valueToString(this.args[0])} to ${this.type}`;
    }
    return `${dest}${this.op} ${this.args.map(valueToString).join(", ")}`;
  }
}
export class Terminator {
  constructor(op, options = {}) {
    this.op = op;
    this.value = options.value ? cloneValue(options.value) : null;
    this.cond = options.cond ? cloneValue(options.cond) : null;
    this.target = options.target ?? null;
    this.trueTarget = options.trueTarget ?? null;
    this.falseTarget = options.falseTarget ?? null;
    this.cases = options.cases ? options.cases.map((c) => ({ value: c.value, target: c.target })) : null;
    this.defaultTarget = options.defaultTarget ?? null;
    this.meta = { ...(options.meta ?? {}) };
  }
  static ret(value = null) {
    return new Terminator("ret", { value });
  }
  static br(target) {
    return new Terminator("br", { target });
  }
  static condbr(cond, trueTarget, falseTarget) {
    return new Terminator("condbr", { cond, trueTarget, falseTarget });
  }
  static switchOn(cond, cases, defaultTarget) {
    return new Terminator("switch", { cond, cases, defaultTarget });
  }
  static unreachable() {
    return new Terminator("unreachable");
  }
  successors() {
    if (this.op === "br") return [this.target];
    if (this.op === "condbr") return [this.trueTarget, this.falseTarget];
    if (this.op === "switch") return [...this.cases.map((c) => c.target), this.defaultTarget];
    return [];
  }
  operands() {
    return [this.value, this.cond].filter(Boolean);
  }
  usedVarNames() {
    return this.operands().filter(isVar).map((v) => v.name);
  }
  replaceUse(oldName, replacement) {
    let changed = 0;
    for (const field of ["value", "cond"]) {
      if (isVar(this[field]) && this[field].name === oldName) {
        this[field] = cloneValue(replacement);
        changed++;
      }
    }
    return changed;
  }
  remapTargets(map) {
    if (this.target) this.target = map(this.target);
    if (this.trueTarget) this.trueTarget = map(this.trueTarget);
    if (this.falseTarget) this.falseTarget = map(this.falseTarget);
    if (this.defaultTarget) this.defaultTarget = map(this.defaultTarget);
    if (this.cases) for (const c of this.cases) c.target = map(c.target);
  }
  clone(rename = (name) => name, renameBlock = (label) => label) {
    const mapValue = (value) => {
      if (!value) return null;
      return isVar(value) ? varValue(rename(value.name), value.type) : cloneValue(value);
    };
    return new Terminator(this.op, {
      value: mapValue(this.value),
      cond: mapValue(this.cond),
      target: this.target ? renameBlock(this.target) : null,
      trueTarget: this.trueTarget ? renameBlock(this.trueTarget) : null,
      falseTarget: this.falseTarget ? renameBlock(this.falseTarget) : null,
      defaultTarget: this.defaultTarget ? renameBlock(this.defaultTarget) : null,
      cases: this.cases ? this.cases.map((c) => ({ value: c.value, target: renameBlock(c.target) })) : null,
      meta: { ...this.meta },
    });
  }
  toString() {
    if (this.op === "ret") return this.value ? `ret ${this.value.type} ${valueToString(this.value)}` : "ret void";
    if (this.op === "br") return `br label %${this.target}`;
    if (this.op === "condbr") {
      return `br i1 ${valueToString(this.cond)}, label %${this.trueTarget}, label %${this.falseTarget}`;
    }
    if (this.op === "switch") {
      const cases = this.cases.map((c) => `${c.value} -> %${c.target}`).join(", ");
      return `switch ${valueToString(this.cond)} [ ${cases} ] default %${this.defaultTarget}`;
    }
    return "unreachable";
  }
}
export class BasicBlock {
  constructor(label) {
    if (!label) throw new Error("block label required");
    this.label = label;
    this.instructions = [];
    this.terminator = null;
  }
  append(instruction) {
    if (this.terminator) throw new Error(`cannot append to terminated block ${this.label}`);
    this.instructions.push(instruction);
    return instruction;
  }
  prependPhi(instruction) {
    let index = 0;
    while (index < this.instructions.length && this.instructions[index].op === "phi") index++;
    this.instructions.splice(index, 0, instruction);
    return instruction;
  }
  phis() {
    return this.instructions.filter((i) => i.op === "phi");
  }
  nonPhis() {
    return this.instructions.filter((i) => i.op !== "phi");
  }
  setTerminator(terminator) {
    this.terminator = terminator;
    return terminator;
  }
  successors() {
    return this.terminator ? [...new Set(this.terminator.successors())] : [];
  }
  clone(rename, renameBlock) {
    const block = new BasicBlock(renameBlock(this.label));
    block.instructions = this.instructions.map((i) => i.clone(rename, renameBlock));
    block.terminator = this.terminator ? this.terminator.clone(rename, renameBlock) : null;
    return block;
  }
  toString() {
    const lines = [`${this.label}:`];
    for (const instruction of this.instructions) lines.push(`  ${instruction.toString()}`);
    if (this.terminator) lines.push(`  ${this.terminator.toString()}`);
    return lines.join("\n");
  }
}
export class IRFunction {
  constructor(name, params = [], returnType = "i32", options = {}) {
    this.name = name;
    this.params = params.map((p) => (typeof p === "string" ? { name: p, type: "i32" } : { ...p }));
    this.returnType = returnType;
    this.blocks = [];
    this.declaration = Boolean(options.declaration);
    this.pure = Boolean(options.pure);
    this.alwaysInline = Boolean(options.alwaysInline);
    this.noInline = Boolean(options.noInline);
    this.meta = { ...(options.meta ?? {}) };
  }
  get entry() {
    return this.blocks[0] ?? null;
  }
  addBlock(label) {
    if (this.blockByLabel(label)) throw new Error(`duplicate block ${label} in @${this.name}`);
    const block = new BasicBlock(label);
    this.blocks.push(block);
    return block;
  }
  ensureBlock(label) {
    return this.blockByLabel(label) ?? this.addBlock(label);
  }
  blockByLabel(label) {
    return this.blocks.find((b) => b.label === label) ?? null;
  }
  blockMap() {
    return new Map(this.blocks.map((b) => [b.label, b]));
  }
  removeBlock(label) {
    const before = this.blocks.length;
    this.blocks = this.blocks.filter((b) => b.label !== label);
    return this.blocks.length !== before;
  }
  allInstructions() {
    const result = [];
    for (const block of this.blocks) {
      for (const instruction of block.instructions) result.push({ block, instruction });
    }
    return result;
  }
  instructionCount() {
    return this.blocks.reduce((sum, b) => sum + b.instructions.length, 0);
  }
  definitions() {
    const defs = new Map();
    for (const param of this.params) defs.set(param.name, { block: this.entry, instruction: null, param });
    for (const { block, instruction } of this.allInstructions()) {
      if (instruction.dest) defs.set(instruction.dest, { block, instruction });
    }
    return defs;
  }
  usedNames() {
    const names = new Set(this.params.map((p) => p.name));
    for (const block of this.blocks) {
      for (const instruction of block.instructions) {
        if (instruction.dest) names.add(instruction.dest);
        for (const name of instruction.usedVarNames()) names.add(name);
      }
      if (block.terminator) for (const name of block.terminator.usedVarNames()) names.add(name);
    }
    return names;
  }
  freshName(base = "t") {
    const used = this.usedNames();
    const clean = String(base).replace(/[^A-Za-z0-9_.]/g, "_") || "t";
    if (!used.has(clean)) return clean;
    let index = 1;
    while (used.has(`${clean}.${index}`)) index++;
    return `${clean}.${index}`;
  }
  freshLabel(base = "bb") {
    const labels = new Set(this.blocks.map((b) => b.label));
    const clean = String(base).replace(/[^A-Za-z0-9_.]/g, "_") || "bb";
    if (!labels.has(clean)) return clean;
    let index = 1;
    while (labels.has(`${clean}.${index}`)) index++;
    return `${clean}.${index}`;
  }
  replaceAllUses(oldName, replacement) {
    let changed = 0;
    for (const block of this.blocks) {
      for (const instruction of block.instructions) changed += instruction.replaceUse(oldName, replacement);
      if (block.terminator) changed += block.terminator.replaceUse(oldName, replacement);
    }
    return changed;
  }
  clone(newName = this.name) {
    const fn = new IRFunction(newName, this.params.map((p) => ({ ...p })), this.returnType, {
      declaration: this.declaration,
      pure: this.pure,
      alwaysInline: this.alwaysInline,
      noInline: this.noInline,
      meta: { ...this.meta },
    });
    fn.blocks = this.blocks.map((b) => b.clone((n) => n, (l) => l));
    return fn;
  }
  signature() {
    const params = this.params.map((p) => `${p.type} %${p.name}`).join(", ");
    return `define ${this.returnType} @${this.name}(${params})`;
  }
  toString() {
    if (this.declaration) return `declare ${this.returnType} @${this.name}(${this.params.map((p) => p.type).join(", ")})`;
    return `${this.signature()} {\n${this.blocks.map((b) => b.toString()).join("\n")}\n}`;
  }
}
export class IRModule {
  constructor(name = "module") {
    this.name = name;
    this.functions = [];
    this.globals = new Map();
    this.meta = {};
  }
  addFunction(fn) {
    if (this.functionByName(fn.name)) throw new Error(`duplicate function @${fn.name}`);
    this.functions.push(fn);
    return fn;
  }
  createFunction(name, params = [], returnType = "i32", options = {}) {
    return this.addFunction(new IRFunction(name, params, returnType, options));
  }
  functionByName(name) {
    return this.functions.find((f) => f.name === name) ?? null;
  }
  removeFunction(name) {
    const before = this.functions.length;
    this.functions = this.functions.filter((f) => f.name !== name);
    return this.functions.length !== before;
  }
  addGlobal(name, type, initial = 0) {
    this.globals.set(name, { name, type, initial });
    return this.globals.get(name);
  }
  clone() {
    const mod = new IRModule(this.name);
    mod.functions = this.functions.map((f) => f.clone());
    mod.globals = new Map([...this.globals].map(([k, v]) => [k, { ...v }]));
    mod.meta = { ...this.meta };
    return mod;
  }
  instructionCount() {
    return this.functions.reduce((sum, f) => sum + f.instructionCount(), 0);
  }
  toString() {
    const globals = [...this.globals.values()].map((g) => `@${g.name} = global ${g.type} ${g.initial}`);
    return [`; module ${this.name}`, ...globals, ...this.functions.map((f) => f.toString())].join("\n\n");
  }
}
export function evaluateBinop(op, left, right, type = "i32") {
  const a = Number(left);
  const b = Number(right);
  switch (op) {
    case "add": return normalizeValue(a + b, type);
    case "sub": return normalizeValue(a - b, type);
    case "mul": return normalizeValue(Math.imul(a | 0, b | 0), type === "i64" ? "i64" : type);
    case "div": return b === 0 ? 0 : normalizeValue(Math.trunc(a / b), type);
    case "mod": return b === 0 ? 0 : normalizeValue(a % b, type);
    case "and": return normalizeValue((a | 0) & (b | 0), type);
    case "or": return normalizeValue((a | 0) | (b | 0), type);
    case "xor": return normalizeValue((a | 0) ^ (b | 0), type);
    case "shl": return normalizeValue((a | 0) << (b & 31), type);
    case "shr": return normalizeValue((a >>> 0) >>> (b & 31), type);
    case "sar": return normalizeValue((a | 0) >> (b & 31), type);
    case "eq": return a === b ? 1 : 0;
    case "ne": return a !== b ? 1 : 0;
    case "lt": return a < b ? 1 : 0;
    case "le": return a <= b ? 1 : 0;
    case "gt": return a > b ? 1 : 0;
    case "ge": return a >= b ? 1 : 0;
    case "fadd": return normalizeValue(a + b, type);
    case "fsub": return normalizeValue(a - b, type);
    case "fmul": return normalizeValue(a * b, type);
    case "fdiv": return normalizeValue(a / b, type);
    case "feq": return a === b ? 1 : 0;
    case "flt": return a < b ? 1 : 0;
    case "fle": return a <= b ? 1 : 0;
    default: throw new Error(`unknown binop ${op}`);
  }
}
export function evaluateUnop(op, value, type = "i32") {
  const a = Number(value);
  if (op === "neg") return normalizeValue(-a, type);
  if (op === "not") return normalizeValue(~(a | 0), type);
  if (op === "fneg") return normalizeValue(-a, type);
  throw new Error(`unknown unop ${op}`);
}
export function evaluateCast(op, value, fromType, toType) {
  const a = Number(value);
  if (op === "zext") {
    const mask = typeBitWidth(fromType) >= 32 ? 0xffffffff : (1 << typeBitWidth(fromType)) - 1;
    return normalizeValue((a >>> 0) & mask, toType);
  }
  if (op === "sext" || op === "trunc") return normalizeValue(normalizeValue(a, fromType), toType);
  if (op === "sitofp") return normalizeValue(a, toType);
  if (op === "fptosi") return normalizeValue(Math.trunc(a), toType);
  throw new Error(`unknown cast ${op}`);
}
export function isComparison(op) {
  return ["eq", "ne", "lt", "le", "gt", "ge", "feq", "flt", "fle"].includes(op);
}
export function swappedComparison(op) {
  return { lt: "gt", gt: "lt", le: "ge", ge: "le", eq: "eq", ne: "ne", flt: "flt", fle: "fle", feq: "feq" }[op] ?? op;
}
export function invertedComparison(op) {
  return { lt: "ge", ge: "lt", le: "gt", gt: "le", eq: "ne", ne: "eq" }[op] ?? null;
}
export function isCommutative(op) {
  return ["add", "mul", "and", "or", "xor", "eq", "ne", "fadd", "fmul", "feq"].includes(op);
}
export function hasSideEffects(instruction, module = null) {
  if (instruction.op === "store") return true;
  if (instruction.op === "call") {
    const callee = module?.functionByName(instruction.callee);
    return !(callee?.pure || instruction.meta.pure);
  }
  return !PURE_OPS.has(instruction.op);
}
export function mayTrap(instruction) {
  return instruction.op === "div" || instruction.op === "mod" || instruction.op === "load";
}
