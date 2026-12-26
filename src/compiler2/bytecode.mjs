export const Op = Object.freeze({
  CONST: "CONST",
  NULL: "NULL",
  TRUE: "TRUE",
  FALSE: "FALSE",
  POP: "POP",
  DUP: "DUP",
  LOAD_LOCAL: "LOAD_LOCAL",
  STORE_LOCAL: "STORE_LOCAL",
  LOAD_UPVALUE: "LOAD_UPVALUE",
  STORE_UPVALUE: "STORE_UPVALUE",
  LOAD_GLOBAL: "LOAD_GLOBAL",
  STORE_GLOBAL: "STORE_GLOBAL",
  DEFINE_GLOBAL: "DEFINE_GLOBAL",
  LOAD_THIS: "LOAD_THIS",
  ADD: "ADD",
  SUB: "SUB",
  MUL: "MUL",
  DIV: "DIV",
  MOD: "MOD",
  POW: "POW",
  NEG: "NEG",
  NOT: "NOT",
  BIT_NOT: "BIT_NOT",
  EQ: "EQ",
  NEQ: "NEQ",
  LT: "LT",
  LTE: "LTE",
  GT: "GT",
  GTE: "GTE",
  BIT_AND: "BIT_AND",
  BIT_OR: "BIT_OR",
  BIT_XOR: "BIT_XOR",
  SHL: "SHL",
  SHR: "SHR",
  TYPEOF: "TYPEOF",
  INSTANCEOF: "INSTANCEOF",
  IN: "IN",
  JUMP: "JUMP",
  JUMP_IF_FALSE: "JUMP_IF_FALSE",
  JUMP_IF_TRUE: "JUMP_IF_TRUE",
  JUMP_IF_NOT_NULL: "JUMP_IF_NOT_NULL",
  CALL: "CALL",
  CALL_METHOD: "CALL_METHOD",
  NEW: "NEW",
  RETURN: "RETURN",
  MAKE_CLOSURE: "MAKE_CLOSURE",
  MAKE_CLASS: "MAKE_CLASS",
  MAKE_ARRAY: "MAKE_ARRAY",
  MAKE_OBJECT: "MAKE_OBJECT",
  GET_MEMBER: "GET_MEMBER",
  SET_MEMBER: "SET_MEMBER",
  GET_INDEX: "GET_INDEX",
  SET_INDEX: "SET_INDEX",
  GET_SUPER: "GET_SUPER",
  CALL_SUPER: "CALL_SUPER",
  INIT_FIELDS: "INIT_FIELDS",
  AWAIT: "AWAIT",
  THROW: "THROW",
  PUSH_HANDLER: "PUSH_HANDLER",
  POP_HANDLER: "POP_HANDLER",
  ENTER_FINALLY: "ENTER_FINALLY",
  END_FINALLY: "END_FINALLY",
  UNWIND_JUMP: "UNWIND_JUMP",
  EXPORT: "EXPORT",
  IMPORT_BIND: "IMPORT_BIND",
  STORE_RESULT: "STORE_RESULT",
  BUILD_STRING: "BUILD_STRING",
  SPREAD_ARRAY: "SPREAD_ARRAY",
  ITER_INIT: "ITER_INIT",
  ITER_NEXT: "ITER_NEXT",
  KEYS_INIT: "KEYS_INIT",
  ASSERT_CALLABLE: "ASSERT_CALLABLE",
  DUP2: "DUP2",
  ARRAY_PUSH: "ARRAY_PUSH",
  OBJECT_SPREAD: "OBJECT_SPREAD",
  UPDATE_MEMBER: "UPDATE_MEMBER",
  UPDATE_INDEX: "UPDATE_INDEX",
  ASSIGN_MEMBER_OP: "ASSIGN_MEMBER_OP",
  ASSIGN_INDEX_OP: "ASSIGN_INDEX_OP",
  TO_STRING: "TO_STRING",
});
export const OPCODE_INFO = new Map([
  [Op.CONST, { operands: ["const"], stack: "+1", description: "push constant" }],
  [Op.NULL, { operands: [], stack: "+1", description: "push null" }],
  [Op.POP, { operands: [], stack: "-1", description: "discard top" }],
  [Op.DUP, { operands: [], stack: "+1", description: "duplicate top" }],
  [Op.LOAD_LOCAL, { operands: ["slot"], stack: "+1", description: "push local slot" }],
  [Op.STORE_LOCAL, { operands: ["slot"], stack: "-1", description: "pop into local" }],
  [Op.LOAD_UPVALUE, { operands: ["index"], stack: "+1", description: "push captured cell" }],
  [Op.STORE_UPVALUE, { operands: ["index"], stack: "-1", description: "pop into captured cell" }],
  [Op.LOAD_GLOBAL, { operands: ["name"], stack: "+1", description: "push global" }],
  [Op.CALL, { operands: ["argc"], stack: "-(argc)", description: "call function" }],
  [Op.RETURN, { operands: [], stack: "-1", description: "return from frame" }],
  [Op.AWAIT, { operands: [], stack: "0", description: "suspend until task settles" }],
  [Op.THROW, { operands: [], stack: "-1", description: "throw top of stack" }],
]);
export class Chunk {
  constructor(name, options = {}) {
    this.name = name;
    this.isAsync = options.isAsync ?? false;
    this.isModule = options.isModule ?? false;
    this.isConstructor = options.isConstructor ?? false;
    this.arity = options.arity ?? 0;
    this.paramNames = options.paramNames ?? [];
    this.restIndex = options.restIndex ?? -1;
    this.defaultParams = options.defaultParams ?? [];
    this.localCount = options.localCount ?? 1;
    this.upvalueCount = options.upvalueCount ?? 0;
    this.code = [];
    this.constants = [];
    this.constantIndex = new Map();
    this.sourceMap = [];
    this.sourceName = options.sourceName ?? null;
  }
  addConstant(value) {
    const key = constantKey(value);
    if (key !== null && this.constantIndex.has(key)) {
      return this.constantIndex.get(key);
    }
    const index = this.constants.length;
    this.constants.push(value);
    if (key !== null) {
      this.constantIndex.set(key, index);
    }
    return index;
  }
  emit(op, operands, at) {
    const instruction = { op, operands: operands ?? [] };
    this.code.push(instruction);
    this.sourceMap.push({
      line: at?.line ?? 1,
      col: at?.col ?? 1,
      fn: this.name,
      sourceName: this.sourceName,
    });
    return this.code.length - 1;
  }
  emitJump(op, at, extraOperands = []) {
    const index = this.emit(op, [-1, ...extraOperands], at);
    return index;
  }
  patchJump(index, target = this.code.length) {
    this.code[index].operands[0] = target;
  }
  patchOperand(index, operandIndex, value) {
    this.code[index].operands[operandIndex] = value;
  }
  here() {
    return this.code.length;
  }
  lookupSource(ip) {
    if (ip < 0 || ip >= this.sourceMap.length) {
      return { line: 1, col: 1, fn: this.name, sourceName: this.sourceName };
    }
    return this.sourceMap[ip];
  }
  toJSON() {
    return {
      name: this.name,
      isAsync: this.isAsync,
      isModule: this.isModule,
      arity: this.arity,
      localCount: this.localCount,
      upvalueCount: this.upvalueCount,
      instructions: this.code.length,
      constants: this.constants.length,
      sourceName: this.sourceName,
    };
  }
}
export function constantKey(value) {
  if (value === null) {
    return "null";
  }
  if (typeof value === "number") {
    return `num:${value}`;
  }
  if (typeof value === "string") {
    return `str:${value}`;
  }
  if (typeof value === "boolean") {
    return `bool:${value}`;
  }
  return null;
}
export function formatOperand(operand, chunk) {
  if (typeof operand === "string") {
    return JSON.stringify(operand);
  }
  if (typeof operand === "number") {
    return String(operand);
  }
  if (operand instanceof Chunk) {
    return `<fn ${operand.name}>`;
  }
  if (Array.isArray(operand)) {
    return `[${operand.map((item) => formatOperand(item, chunk)).join(", ")}]`;
  }
  if (operand && typeof operand === "object") {
    if (operand.chunk instanceof Chunk) {
      return `<fn ${operand.chunk.name}>`;
    }
    const entries = Object.entries(operand).map(([key, value]) => {
      return `${key}=${formatOperand(value, chunk)}`;
    });
    return `{${entries.join(", ")}}`;
  }
  return String(operand);
}
export function disassembleChunk(chunk, options = {}) {
  const lines = [];
  const header = [
    `== ${chunk.name} ==`,
    `arity=${chunk.arity}`,
    `locals=${chunk.localCount}`,
    `upvalues=${chunk.upvalueCount}`,
    chunk.isAsync ? "async" : "sync",
  ].join(" ");
  lines.push(header);
  chunk.code.forEach((instruction, ip) => {
    const source = chunk.lookupSource(ip);
    const operands = instruction.operands
      .map((operand) => {
        if (instruction.op === Op.CONST && typeof operand === "number") {
          const constant = chunk.constants[operand];
          return `${operand} (${formatOperand(constant, chunk)})`;
        }
        return formatOperand(operand, chunk);
      })
      .join(" ");
    const paddedIp = String(ip).padStart(4, "0");
    const paddedOp = instruction.op.padEnd(16, " ");
    lines.push(`${paddedIp} ${paddedOp} ${operands}  ; ${source.line}:${source.col}`);
  });
  if (options.recursive !== false) {
    for (const constant of chunk.constants) {
      if (constant instanceof Chunk) {
        lines.push("");
        lines.push(disassembleChunk(constant, options));
      } else if (constant && constant.chunk instanceof Chunk) {
        lines.push("");
        lines.push(disassembleChunk(constant.chunk, options));
      } else if (constant && Array.isArray(constant.methods)) {
        for (const method of constant.methods) {
          if (method.chunk instanceof Chunk) {
            lines.push("");
            lines.push(disassembleChunk(method.chunk, options));
          }
        }
        for (const field of constant.fields ?? []) {
          if (field.initChunk instanceof Chunk) {
            lines.push("");
            lines.push(disassembleChunk(field.initChunk, options));
          }
        }
      }
    }
  }
  return lines.join("\n");
}
export function collectChunks(root) {
  const chunks = [];
  const seen = new Set();
  const visit = (chunk) => {
    if (!(chunk instanceof Chunk) || seen.has(chunk)) {
      return;
    }
    seen.add(chunk);
    chunks.push(chunk);
    for (const constant of chunk.constants) {
      if (constant instanceof Chunk) {
        visit(constant);
      } else if (constant && constant.chunk instanceof Chunk) {
        visit(constant.chunk);
      } else if (constant && Array.isArray(constant.methods)) {
        for (const method of constant.methods) {
          visit(method.chunk);
        }
        for (const field of constant.fields ?? []) {
          visit(field.initChunk);
        }
        for (const field of constant.staticFields ?? []) {
          visit(field.initChunk);
        }
      }
    }
  };
  visit(root);
  return chunks;
}
export function bytecodeStats(root) {
  const chunks = collectChunks(root);
  const byOpcode = {};
  let instructions = 0;
  let constants = 0;
  for (const chunk of chunks) {
    instructions += chunk.code.length;
    constants += chunk.constants.length;
    for (const instruction of chunk.code) {
      byOpcode[instruction.op] = (byOpcode[instruction.op] ?? 0) + 1;
    }
  }
  return {
    chunks: chunks.length,
    instructions,
    constants,
    byOpcode,
    functions: chunks.map((chunk) => chunk.name),
  };
}
export function serializeSourceMap(chunk) {
  const entries = [];
  for (const nested of collectChunks(chunk)) {
    nested.sourceMap.forEach((entry, ip) => {
      entries.push({
        fn: nested.name,
        ip,
        line: entry.line,
        col: entry.col,
        sourceName: entry.sourceName,
      });
    });
  }
  return {
    version: 1,
    sourceName: chunk.sourceName,
    entries,
  };
}
export function lookupSourceMap(serialized, fn, ip) {
  for (const entry of serialized.entries) {
    if (entry.fn === fn && entry.ip === ip) {
      return entry;
    }
  }
  return null;
}
export function validateChunk(chunk) {
  const problems = [];
  chunk.code.forEach((instruction, ip) => {
    if (!Object.values(Op).includes(instruction.op)) {
      problems.push(`${chunk.name}@${ip}: unknown opcode ${instruction.op}`);
    }
    const jumpOps = new Set([
      Op.JUMP,
      Op.JUMP_IF_FALSE,
      Op.JUMP_IF_TRUE,
      Op.JUMP_IF_NOT_NULL,
      Op.UNWIND_JUMP,
      Op.ITER_NEXT,
    ]);
    if (jumpOps.has(instruction.op)) {
      const target = instruction.operands[0];
      if (target < 0 || target > chunk.code.length) {
        problems.push(`${chunk.name}@${ip}: jump target ${target} out of range`);
      }
    }
    if (instruction.op === Op.PUSH_HANDLER) {
      for (const target of instruction.operands) {
        if (target !== null && (target < 0 || target > chunk.code.length)) {
          problems.push(`${chunk.name}@${ip}: handler target ${target} out of range`);
        }
      }
    }
    if (instruction.op === Op.CONST) {
      const index = instruction.operands[0];
      if (index < 0 || index >= chunk.constants.length) {
        problems.push(`${chunk.name}@${ip}: constant ${index} out of range`);
      }
    }
  });
  if (chunk.sourceMap.length !== chunk.code.length) {
    problems.push(
      `${chunk.name}: source map length ${chunk.sourceMap.length} != code length ${chunk.code.length}`,
    );
  }
  for (const nested of collectChunks(chunk)) {
    if (nested !== chunk) {
      problems.push(...validateChunk(nested));
    }
  }
  return problems;
}
