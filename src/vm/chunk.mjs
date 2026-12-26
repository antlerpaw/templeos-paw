import { Op, isValidOpcode, isJumpOpcode, opcodeName, operandCount, operandNames } from "./opcodes.mjs";
import { PawError, formatValue } from "./values.mjs";
export class FunctionProto {
  constructor(name = "<script>", options = {}) {
    this.__pawProto = true;
    this.name = name;
    this.arity = options.arity ?? 0;
    this.params = options.params ?? [];
    this.isScript = options.isScript ?? false;
    this.code = [];
    this.constants = [];
    this.lines = [];
    this.upvalueCount = 0;
    this.upvalueNames = [];
    this.maxLocals = 1;
    this.debugLocals = [];
    this.sourceName = options.sourceName ?? "<pawlang>";
    this.declaredLine = options.declaredLine ?? 1;
  }
  get length() {
    return this.code.length;
  }
  addConstant(value) {
    if (value === null || typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
      const existing = this.constants.findIndex((item) => Object.is(item, value));
      if (existing >= 0) return existing;
    }
    this.constants.push(value);
    return this.constants.length - 1;
  }
  addNameConstant(name) {
    return this.addConstant(String(name));
  }
  constantAt(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.constants.length) {
      throw new PawError(`constant index ${index} out of range in ${this.name}`);
    }
    return this.constants[index];
  }
  emit(op, line, ...operands) {
    if (!isValidOpcode(op)) throw new PawError(`cannot emit invalid opcode ${op}`);
    const expected = operandCount(op);
    if (op !== Op.CLOSURE && operands.length !== expected) {
      throw new PawError(`${opcodeName(op)} expects ${expected} operand(s), got ${operands.length}`);
    }
    const offset = this.code.length;
    this.code.push(op);
    this.lines.push(line ?? 1);
    for (const operand of operands) {
      this.code.push(operand);
      this.lines.push(line ?? 1);
    }
    return offset;
  }
  emitConstant(value, line) {
    return this.emit(Op.CONSTANT, line, this.addConstant(value));
  }
  emitJump(op, line) {
    this.emit(op, line, 0xffff);
    return this.code.length - 1;
  }
  patchJump(operandOffset) {
    const target = this.code.length;
    const jump = target - (operandOffset + 1);
    if (jump < 0) throw new PawError("forward jump patched backwards");
    this.code[operandOffset] = jump;
    return target;
  }
  emitLoop(loopStart, line) {
    const offset = this.emit(Op.LOOP, line, 0);
    const jump = this.code.length - loopStart;
    this.code[offset + 1] = jump;
    return offset;
  }
  lineAt(offset) {
    return this.lines[offset] ?? 1;
  }
  instructionWidth(offset) {
    const op = this.code[offset];
    if (op === Op.CLOSURE) {
      const proto = this.constants[this.code[offset + 1]];
      const upvalues = proto && proto.__pawProto ? proto.upvalueCount : 0;
      return 2 + upvalues * 2;
    }
    return 1 + operandCount(op);
  }
  decode(offset) {
    if (offset < 0 || offset >= this.code.length) return null;
    const op = this.code[offset];
    const width = this.instructionWidth(offset);
    const operands = this.code.slice(offset + 1, offset + width);
    return {
      offset,
      op,
      name: opcodeName(op),
      operands,
      width,
      line: this.lineAt(offset),
      next: offset + width,
    };
  }
  instructions() {
    const out = [];
    let offset = 0;
    while (offset < this.code.length) {
      const instruction = this.decode(offset);
      out.push(instruction);
      offset = instruction.next;
    }
    return out;
  }
  executableLines() {
    const lines = new Set();
    for (const instruction of this.instructions()) lines.add(instruction.line);
    return [...lines].sort((a, b) => a - b);
  }
  nestedProtos() {
    return this.constants.filter((item) => item && item.__pawProto);
  }
  allProtos(seen = new Set()) {
    if (seen.has(this)) return [];
    seen.add(this);
    const out = [this];
    for (const nested of this.nestedProtos()) out.push(...nested.allProtos(seen));
    return out;
  }
  totalInstructions() {
    return this.allProtos().reduce((sum, proto) => sum + proto.instructions().length, 0);
  }
  totalCodeWords() {
    return this.allProtos().reduce((sum, proto) => sum + proto.code.length, 0);
  }
  validate() {
    const errors = [];
    let offset = 0;
    while (offset < this.code.length) {
      const op = this.code[offset];
      if (!isValidOpcode(op)) {
        errors.push(`offset ${offset}: invalid opcode ${op}`);
        break;
      }
      const width = this.instructionWidth(offset);
      if (offset + width > this.code.length) {
        errors.push(`offset ${offset}: truncated ${opcodeName(op)}`);
        break;
      }
      const operands = this.code.slice(offset + 1, offset + width);
      if (op === Op.CONSTANT || op === Op.CLOSURE || op === Op.GET_GLOBAL
        || op === Op.DEFINE_GLOBAL || op === Op.SET_GLOBAL || op === Op.GET_MEMBER
        || op === Op.SET_MEMBER || op === Op.TAG_MATCH || op === Op.TAG_PAYLOAD
        || op === Op.INC_GLOBAL || op === Op.INC_MEMBER || op === Op.THROW_MISSING
        || op === Op.SET_NAMED) {
        const index = operands[0];
        if (!Number.isInteger(index) || index < 0 || index >= this.constants.length) {
          errors.push(`offset ${offset}: ${opcodeName(op)} constant ${index} out of range`);
        }
      }
      if (op === Op.CLOSURE) {
        const proto = this.constants[operands[0]];
        if (!proto || !proto.__pawProto) {
          errors.push(`offset ${offset}: CLOSURE constant is not a function prototype`);
        } else {
          for (let i = 0; i < proto.upvalueCount; i++) {
            const isLocal = operands[1 + i * 2];
            const index = operands[2 + i * 2];
            if (isLocal !== 0 && isLocal !== 1) {
              errors.push(`offset ${offset}: upvalue ${i} isLocal must be 0 or 1`);
            }
            if (!Number.isInteger(index) || index < 0) {
              errors.push(`offset ${offset}: upvalue ${i} index ${index} is invalid`);
            }
          }
        }
      }
      if (isJumpOpcode(op)) {
        const after = offset + width;
        const target = op === Op.LOOP ? after - operands[0] : after + operands[0];
        if (target < 0 || target > this.code.length) {
          errors.push(`offset ${offset}: ${opcodeName(op)} target ${target} out of range`);
        }
      }
      if (op === Op.GET_LOCAL || op === Op.SET_LOCAL || op === Op.CLOSE_UPVALUES
        || op === Op.INC_LOCAL) {
        if (!Number.isInteger(operands[0]) || operands[0] < 0) {
          errors.push(`offset ${offset}: ${opcodeName(op)} slot ${operands[0]} is invalid`);
        }
      }
      offset += width;
    }
    for (const nested of this.nestedProtos()) {
      for (const error of nested.validate()) errors.push(`${nested.name}: ${error}`);
    }
    return errors;
  }
  assertValid() {
    const errors = this.validate();
    if (errors.length > 0) throw new PawError(`invalid bytecode in ${this.name}: ${errors.join("; ")}`);
    return this;
  }
  toJSON() {
    return {
      __pawProto: true,
      name: this.name,
      arity: this.arity,
      params: this.params.map((param) => ({ name: param.name, hasDefault: !!param.hasDefault })),
      isScript: this.isScript,
      code: [...this.code],
      lines: [...this.lines],
      constants: this.constants.map(serializeConstant),
      upvalueCount: this.upvalueCount,
      upvalueNames: [...this.upvalueNames],
      maxLocals: this.maxLocals,
      debugLocals: this.debugLocals.map((local) => ({ ...local })),
      sourceName: this.sourceName,
      declaredLine: this.declaredLine,
    };
  }
  static fromJSON(data) {
    if (!data || data.__pawProto !== true) throw new PawError("not a serialized pawlang prototype");
    const proto = new FunctionProto(data.name, {
      arity: data.arity,
      params: data.params ?? [],
      isScript: data.isScript,
      sourceName: data.sourceName,
      declaredLine: data.declaredLine,
    });
    proto.code = [...(data.code ?? [])];
    proto.lines = [...(data.lines ?? [])];
    proto.constants = (data.constants ?? []).map(deserializeConstant);
    proto.upvalueCount = data.upvalueCount ?? 0;
    proto.upvalueNames = [...(data.upvalueNames ?? [])];
    proto.maxLocals = data.maxLocals ?? 1;
    proto.debugLocals = (data.debugLocals ?? []).map((local) => ({ ...local }));
    return proto.assertValid();
  }
  clone() {
    return FunctionProto.fromJSON(JSON.parse(JSON.stringify(this.toJSON())));
  }
  summary() {
    return {
      name: this.name,
      arity: this.arity,
      params: this.params.map((param) => param.name),
      isScript: this.isScript,
      instructions: this.instructions().length,
      codeWords: this.code.length,
      constants: this.constants.length,
      upvalues: this.upvalueCount,
      upvalueNames: [...this.upvalueNames],
      maxLocals: this.maxLocals,
      executableLines: this.executableLines(),
      declaredLine: this.declaredLine,
    };
  }
}
function serializeConstant(value) {
  if (value && value.__pawProto) return { proto: value.toJSON() };
  if (value === undefined) return { value: null };
  return { value };
}
function deserializeConstant(entry) {
  if (entry && entry.proto) return FunctionProto.fromJSON(entry.proto);
  return entry ? entry.value : null;
}
export function isProto(value) {
  return !!value && typeof value === "object" && value.__pawProto === true;
}
function constantText(proto, index) {
  const value = proto.constants[index];
  if (isProto(value)) return `<fn ${value.name} arity=${value.arity} upvalues=${value.upvalueCount}>`;
  if (typeof value === "string") return JSON.stringify(value);
  return formatValue(value);
}
export function formatInstruction(proto, instruction) {
  const offset = String(instruction.offset).padStart(4, "0");
  const line = String(instruction.line).padStart(4, " ");
  const name = instruction.name.padEnd(20, " ");
  const names = operandNames(instruction.op);
  const parts = instruction.operands.map((operand, index) => {
    const label = names[index] ?? `op${index}`;
    return `${label}=${operand}`;
  });
  let annotation = "";
  const first = instruction.operands[0];
  if ([Op.CONSTANT, Op.GET_GLOBAL, Op.DEFINE_GLOBAL, Op.SET_GLOBAL, Op.GET_MEMBER,
    Op.SET_MEMBER, Op.TAG_MATCH, Op.SET_NAMED, Op.THROW_MISSING, Op.CLOSURE].includes(instruction.op)) {
    annotation = ` ; ${constantText(proto, first)}`;
  }
  if (isJumpOpcode(instruction.op)) {
    const after = instruction.offset + instruction.width;
    const target = instruction.op === Op.LOOP ? after - first : after + first;
    annotation += ` ; -> ${String(target).padStart(4, "0")}`;
  }
  if (instruction.op === Op.CLOSURE) {
    const nested = proto.constants[first];
    if (isProto(nested)) {
      const descriptors = [];
      for (let i = 0; i < nested.upvalueCount; i++) {
        const isLocal = instruction.operands[1 + i * 2];
        const index = instruction.operands[2 + i * 2];
        descriptors.push(isLocal ? `local ${index}` : `upvalue ${index}`);
      }
      if (descriptors.length) annotation += ` ; captures ${descriptors.join(", ")}`;
    }
  }
  const operandsText = parts.length ? ` ${parts.join(" ")}` : "";
  return `${offset} line ${line} ${name}${operandsText}${annotation}`;
}
export function disassembleProto(proto, options = {}) {
  const nested = options.nested ?? true;
  const header = `== ${proto.isScript ? "script" : "fn"} ${proto.name} `
    + `(arity=${proto.arity}, upvalues=${proto.upvalueCount}, locals<=${proto.maxLocals}) ==`;
  const rows = [header];
  if (proto.constants.length > 0 && options.constants !== false) {
    rows.push("constants:");
    proto.constants.forEach((constant, index) => {
      rows.push(`  ${index}: ${constantText(proto, index)}`);
    });
  }
  rows.push("code:");
  for (const instruction of proto.instructions()) {
    rows.push(`  ${formatInstruction(proto, instruction)}`);
  }
  let text = rows.join("\n");
  if (nested) {
    for (const child of proto.nestedProtos()) {
      text += "\n\n" + disassembleProto(child, options);
    }
  }
  return text;
}
export function disassembleAll(proto) {
  return proto.allProtos().map((item) => disassembleProto(item, { nested: false })).join("\n\n");
}
export function bytecodeStats(proto) {
  const protos = proto.allProtos();
  const byOpcode = {};
  let instructions = 0;
  let words = 0;
  let constants = 0;
  for (const item of protos) {
    words += item.code.length;
    constants += item.constants.length;
    for (const instruction of item.instructions()) {
      instructions++;
      byOpcode[instruction.name] = (byOpcode[instruction.name] ?? 0) + 1;
    }
  }
  return {
    functions: protos.length,
    instructions,
    codeWords: words,
    constants,
    byOpcode,
    summaries: protos.map((item) => item.summary()),
  };
}
