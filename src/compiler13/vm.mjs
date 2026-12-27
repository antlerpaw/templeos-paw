// PawForth virtual machine: data / return / floating stacks, a compiler
// that turns colon definitions into instruction lists, and an interpreter
// that executes either source text or compiled bodies.
import { PawDictionary, DictionaryEntry } from "./dictionary.mjs";
import { PawMemory } from "./memory.mjs";
import { tokenize, parseNumberToken, TOKEN_WORD, TOKEN_STRING, TOKEN_DOT_STRING, TOKEN_C_STRING, TOKEN_ABORT_STRING } from "./lexer.mjs";
import { PawForthError, THROW_CODES } from "./errors.mjs";

export const CELL_BASE = 16;
export const CELL_STATE = 17;
export const CELL_TO_IN = 18;
export const CELL_PRECISION = 19;
export const CELL_SOURCE_ID = 20;
export const MAX_STACK = 100000;

export class PawForth {
  constructor(options = {}) {
    this.memory = options.memory ?? new PawMemory(options.memoryCells);
    this.dictionary = options.dictionary ?? new PawDictionary();
    this.dataStack = [];
    this.returnStack = [];
    this.floatStack = [];
    this.builders = [];
    this.state = "interpret";
    this.outputChunks = [];
    this.inputText = options.input ?? "";
    this.inputPosition = 0;
    this.files = new Map();
    this.fileHandles = new Map();
    this.nextFileHandle = 1;
    this.tokenContexts = [];
    this.frames = [];
    this.maxSteps = options.maxSteps ?? 50000000;
    this.steps = 0;
    this.maxCallDepth = options.maxCallDepth ?? 10000;
    this.pictured = null;
    this.terminal = { column: 0, row: 0, width: 80, height: 24, pageCount: 0 };
    this.randomState = (options.seed ?? 0x9e3779b9) >>> 0;
    this.startedAt = Date.now();
    this.sourceName = options.sourceName ?? "<input>";
    this.handlers = { output: options.onOutput ?? null };
    this.memory.store(CELL_BASE, 10);
    this.memory.store(CELL_STATE, 0);
    this.memory.store(CELL_TO_IN, 0);
    this.memory.store(CELL_PRECISION, 6);
    this.memory.store(CELL_SOURCE_ID, 0);
    if (options.files) {
      for (const [path, content] of Object.entries(options.files)) {
        this.setFile(path, content);
      }
    }
  }

  get base() {
    const value = Math.trunc(this.memory.fetch(CELL_BASE));
    return value >= 2 && value <= 36 ? value : 10;
  }

  set base(value) {
    const base = Math.trunc(value);
    if (base < 2 || base > 36) {
      throw new PawForthError(THROW_CODES.INVALID_BASE, `invalid BASE ${value}`);
    }
    this.memory.store(CELL_BASE, base);
  }

  get precision() {
    const value = Math.trunc(this.memory.fetch(CELL_PRECISION));
    return Math.min(17, Math.max(0, value));
  }

  set precision(value) {
    this.memory.store(CELL_PRECISION, Math.min(17, Math.max(0, Math.trunc(value))));
  }

  get compiling() {
    return this.state === "compile" && this.builders.length > 0;
  }

  get builder() {
    return this.builders[this.builders.length - 1] ?? null;
  }

  get outputText() {
    return this.outputChunks.join("");
  }

  get stack() {
    return [...this.dataStack];
  }

  get depth() {
    return this.dataStack.length;
  }

  get floatDepth() {
    return this.floatStack.length;
  }

  setState(state) {
    this.state = state;
    this.memory.store(CELL_STATE, state === "compile" ? -1 : 0);
  }

  // ---- data stack -------------------------------------------------------
  need(count, word = "") {
    if (this.dataStack.length < count) {
      throw new PawForthError(
        THROW_CODES.STACK_UNDERFLOW,
        `stack underflow${word ? ` in ${word}` : ""}: need ${count}, have ${this.dataStack.length}`,
        { word },
      );
    }
  }

  push(value) {
    if (value === undefined) {
      throw new PawForthError(THROW_CODES.ARGUMENT_TYPE_MISMATCH, "attempt to push undefined");
    }
    if (this.dataStack.length >= MAX_STACK) {
      throw new PawForthError(THROW_CODES.STACK_OVERFLOW, "data stack overflow");
    }
    this.dataStack.push(value);
    return value;
  }

  pop(word = "") {
    this.need(1, word);
    return this.dataStack.pop();
  }

  peek(offset = 0, word = "") {
    this.need(offset + 1, word);
    return this.dataStack[this.dataStack.length - 1 - offset];
  }

  pop2(word = "") {
    this.need(2, word);
    const b = this.dataStack.pop();
    const a = this.dataStack.pop();
    return [a, b];
  }

  pop3(word = "") {
    this.need(3, word);
    const c = this.dataStack.pop();
    const b = this.dataStack.pop();
    const a = this.dataStack.pop();
    return [a, b, c];
  }

  popInt(word = "") {
    const value = this.pop(word);
    if (typeof value !== "number" || Number.isNaN(value)) {
      throw new PawForthError(
        THROW_CODES.ARGUMENT_TYPE_MISMATCH,
        `${word || "word"} expected a number, got ${typeof value}`,
        { word },
      );
    }
    return Math.trunc(value);
  }

  popNumber(word = "") {
    const value = this.pop(word);
    if (typeof value !== "number" || Number.isNaN(value)) {
      throw new PawForthError(THROW_CODES.ARGUMENT_TYPE_MISMATCH, `${word} expected a number`, { word });
    }
    return value;
  }

  popFlag(word = "") {
    const value = this.pop(word);
    return value !== 0 && value !== false && value !== null;
  }

  pushFlag(value) {
    return this.push(value ? -1 : 0);
  }

  popString(word = "") {
    const value = this.pop(word);
    if (typeof value === "string") return value;
    if (typeof value === "number") {
      // addr u form: the length was just popped, address is below it.
      const address = this.popInt(word);
      return this.memory.rangeToString(address, Math.trunc(value));
    }
    throw new PawForthError(THROW_CODES.ARGUMENT_TYPE_MISMATCH, `${word} expected a string`, { word });
  }

  clearStacks() {
    this.dataStack.length = 0;
    this.returnStack.length = 0;
    this.floatStack.length = 0;
  }

  stackSnapshot() {
    return {
      data: [...this.dataStack],
      returns: [...this.returnStack],
      floats: [...this.floatStack],
    };
  }

  restoreStackSnapshot(snapshot) {
    this.dataStack.splice(0, this.dataStack.length, ...snapshot.data);
    this.returnStack.splice(0, this.returnStack.length, ...snapshot.returns);
    this.floatStack.splice(0, this.floatStack.length, ...snapshot.floats);
  }

  // ---- return stack -----------------------------------------------------
  rpush(value) {
    if (this.returnStack.length >= MAX_STACK) {
      throw new PawForthError(THROW_CODES.RETURN_STACK_OVERFLOW, "return stack overflow");
    }
    this.returnStack.push(value);
    return value;
  }

  rpop(word = "") {
    if (this.returnStack.length === 0) {
      throw new PawForthError(THROW_CODES.RETURN_STACK_UNDERFLOW, `return stack underflow in ${word}`, { word });
    }
    return this.returnStack.pop();
  }

  rpeek(offset = 0, word = "") {
    if (this.returnStack.length <= offset) {
      throw new PawForthError(THROW_CODES.RETURN_STACK_UNDERFLOW, `return stack underflow in ${word}`, { word });
    }
    return this.returnStack[this.returnStack.length - 1 - offset];
  }

  // ---- floating stack ---------------------------------------------------
  fneed(count, word = "") {
    if (this.floatStack.length < count) {
      throw new PawForthError(
        THROW_CODES.FLOATING_POINT_STACK_UNDERFLOW,
        `floating stack underflow${word ? ` in ${word}` : ""}`,
        { word },
      );
    }
  }

  fpush(value) {
    if (this.floatStack.length >= MAX_STACK) {
      throw new PawForthError(THROW_CODES.FLOATING_POINT_STACK_OVERFLOW, "floating stack overflow");
    }
    this.floatStack.push(Number(value));
    return Number(value);
  }

  fpop(word = "") {
    this.fneed(1, word);
    return this.floatStack.pop();
  }

  fpeek(offset = 0, word = "") {
    this.fneed(offset + 1, word);
    return this.floatStack[this.floatStack.length - 1 - offset];
  }

  fpop2(word = "") {
    this.fneed(2, word);
    const b = this.floatStack.pop();
    const a = this.floatStack.pop();
    return [a, b];
  }

  // ---- output / input ---------------------------------------------------
  output(text) {
    const rendered = String(text);
    this.outputChunks.push(rendered);
    const lines = rendered.split("\n");
    if (lines.length > 1) {
      this.terminal.row += lines.length - 1;
      this.terminal.column = lines[lines.length - 1].length;
    } else {
      this.terminal.column += rendered.length;
    }
    if (this.handlers.output) this.handlers.output(rendered, this);
    return rendered;
  }

  outputLine(text = "") {
    return this.output(`${text}\n`);
  }

  clearOutput() {
    this.outputChunks = [];
    this.terminal.column = 0;
    this.terminal.row = 0;
  }

  setInput(text) {
    this.inputText = String(text);
    this.inputPosition = 0;
  }

  appendInput(text) {
    this.inputText += String(text);
  }

  readKey() {
    if (this.inputPosition >= this.inputText.length) return -1;
    const code = this.inputText.codePointAt(this.inputPosition);
    this.inputPosition += code > 0xffff ? 2 : 1;
    return code;
  }

  peekKey() {
    if (this.inputPosition >= this.inputText.length) return -1;
    return this.inputText.codePointAt(this.inputPosition);
  }

  readLineInput() {
    if (this.inputPosition >= this.inputText.length) return null;
    const end = this.inputText.indexOf("\n", this.inputPosition);
    if (end === -1) {
      const line = this.inputText.slice(this.inputPosition);
      this.inputPosition = this.inputText.length;
      return line;
    }
    const line = this.inputText.slice(this.inputPosition, end).replace(/\r$/, "");
    this.inputPosition = end + 1;
    return line;
  }

  // ---- virtual files ----------------------------------------------------
  setFile(path, content) {
    this.files.set(String(path), String(content));
    return String(path);
  }

  getFile(path) {
    return this.files.has(String(path)) ? this.files.get(String(path)) : null;
  }

  hasFile(path) {
    return this.files.has(String(path));
  }

  deleteFile(path) {
    return this.files.delete(String(path));
  }

  listFiles() {
    return [...this.files.keys()].sort();
  }

  openHandle(path, mode) {
    const id = this.nextFileHandle;
    this.nextFileHandle += 1;
    this.fileHandles.set(id, { id, path: String(path), mode, position: 0 });
    return id;
  }

  handle(id, word = "") {
    const handle = this.fileHandles.get(Math.trunc(id));
    if (!handle) {
      throw new PawForthError(THROW_CODES.FILE_IO_EXCEPTION, `${word}: invalid file handle ${id}`, { word });
    }
    return handle;
  }

  // ---- deterministic random ---------------------------------------------
  random() {
    let state = this.randomState;
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    this.randomState = state >>> 0;
    return this.randomState / 4294967296;
  }

  randomInt(limit) {
    if (limit <= 0) return 0;
    return Math.floor(this.random() * limit);
  }

  seedRandom(seed) {
    this.randomState = (Math.trunc(seed) >>> 0) || 0x9e3779b9;
  }

  // ---- defining words from JavaScript -----------------------------------
  definePrimitive(name, code, options = {}) {
    return this.dictionary.define(name, { kind: "primitive", code, ...options });
  }

  defineWord(name, code, options = {}) {
    return this.definePrimitive(name, code, options);
  }

  defineConstant(name, value, options = {}) {
    return this.dictionary.define(name, { kind: "constant", value, ...options });
  }

  defineVariable(name, initial = 0, options = {}) {
    const address = this.memory.allot(1);
    this.memory.store(address, initial);
    return this.dictionary.define(name, { kind: "variable", address, ...options });
  }

  defineValue(name, initial = 0, options = {}) {
    return this.dictionary.define(name, { kind: "value", value: initial, ...options });
  }

  defineColon(name, body, options = {}) {
    return this.dictionary.define(name, { kind: "colon", body, ...options });
  }

  lookup(name, options) {
    return this.dictionary.lookup(name, options);
  }

  requireWord(name) {
    const entry = this.lookup(name, { includeHidden: true });
    if (!entry) {
      throw new PawForthError(THROW_CODES.UNDEFINED_WORD, `undefined word ${name}`, { word: name });
    }
    return entry;
  }

  call(name, args = []) {
    for (const arg of args) this.push(arg);
    return this.executeEntry(this.requireWord(name));
  }

  // ---- compiler ---------------------------------------------------------
  startDefinition(name, options = {}) {
    if (this.builders.length > 0 && options.quotation !== true) {
      throw new PawForthError(THROW_CODES.COMPILER_NESTING, "nested colon definition");
    }
    const body = [];
    const entry = new DictionaryEntry(name, {
      kind: options.kind ?? (name ? "colon" : "noname"),
      body,
      vocabulary: this.dictionary.currentVocabulary,
      category: options.category ?? "user",
      doc: options.doc ?? "",
      source: options.source ?? null,
    });
    const builder = {
      name: String(name).toUpperCase(),
      entry,
      body,
      control: [],
      locals: [],
      quotation: options.quotation === true,
      doesSeen: false,
    };
    this.builders.push(builder);
    this.setState("compile");
    return builder;
  }

  maybeParseLocals() {
    const builder = this.builder;
    if (!builder) return [];
    const context = this.tokenContexts[this.tokenContexts.length - 1];
    if (!context) return [];
    const next = context.tokens[context.index];
    if (!next || next.type !== TOKEN_WORD || next.text !== "{") return [];
    context.index += 1;
    const locals = [];
    let afterArrow = false;
    while (context.index < context.tokens.length) {
      const token = context.tokens[context.index];
      context.index += 1;
      if (token.type === TOKEN_WORD && token.text === "}") break;
      if (token.type !== TOKEN_WORD) continue;
      if (token.text === "--") {
        afterArrow = true;
        continue;
      }
      if (!afterArrow) locals.push(token.text.toUpperCase());
    }
    builder.locals = locals;
    builder.entry.locals = locals;
    if (locals.length > 0) {
      this.compileInstruction("locals-init", locals.length, { names: [...locals] });
    }
    return locals;
  }

  finishDefinition() {
    const builder = this.builder;
    if (!builder) {
      throw new PawForthError(THROW_CODES.CONTROL_STRUCTURE_MISMATCH, "; without :");
    }
    if (builder.control.length > 0) {
      const open = builder.control[builder.control.length - 1];
      throw new PawForthError(
        THROW_CODES.CONTROL_STRUCTURE_MISMATCH,
        `unclosed ${open.type} in definition ${builder.name || ":NONAME"}`,
      );
    }
    this.compileInstruction("exit");
    this.builders.pop();
    const entry = this.dictionary.add(builder.entry);
    if (this.builders.length === 0) {
      this.setState("interpret");
    } else {
      this.setState("compile");
    }
    return entry;
  }

  abortDefinition() {
    this.builders = [];
    this.setState("interpret");
  }

  requireBuilder(word) {
    const builder = this.builder;
    if (!builder || this.state !== "compile") {
      throw new PawForthError(
        THROW_CODES.INTERPRETING_COMPILE_ONLY,
        `${word} is compile-only`,
        { word },
      );
    }
    return builder;
  }

  compileInstruction(op, arg = null, extra = {}) {
    const builder = this.requireBuilder(op);
    const instruction = { op, arg, ...extra };
    builder.body.push(instruction);
    return builder.body.length - 1;
  }

  compileCall(entry) {
    return this.compileInstruction("call", entry, { name: entry.name });
  }

  compileLiteral(value) {
    return this.compileInstruction("lit", value);
  }

  compileFloatLiteral(value) {
    return this.compileInstruction("flit", value);
  }

  compileString(value) {
    return this.compileInstruction("str", value);
  }

  hereInstruction() {
    return this.requireBuilder("HERE").body.length;
  }

  patchInstruction(address, target) {
    const builder = this.requireBuilder("patch");
    const instruction = builder.body[address];
    if (!instruction) {
      throw new PawForthError(THROW_CODES.CONTROL_STRUCTURE_MISMATCH, "patching outside definition");
    }
    if (instruction.arg && typeof instruction.arg === "object") {
      instruction.arg.target = target;
    } else {
      instruction.arg = target;
    }
    return instruction;
  }

  pushControl(item) {
    const builder = this.requireBuilder(item.type);
    if (builder.control.length > 256) {
      throw new PawForthError(THROW_CODES.CONTROL_FLOW_STACK_OVERFLOW, "control-flow stack overflow");
    }
    builder.control.push(item);
    return item;
  }

  popControl(expected, word) {
    const builder = this.requireBuilder(word);
    const item = builder.control.pop();
    if (!item) {
      throw new PawForthError(THROW_CODES.CONTROL_STRUCTURE_MISMATCH, `${word} without opening structure`, { word });
    }
    const allowed = Array.isArray(expected) ? expected : [expected];
    if (!allowed.includes(item.type)) {
      throw new PawForthError(
        THROW_CODES.CONTROL_STRUCTURE_MISMATCH,
        `${word} does not close ${item.type}`,
        { word },
      );
    }
    return item;
  }

  peekControl(word = "") {
    const builder = this.requireBuilder(word);
    return builder.control[builder.control.length - 1] ?? null;
  }

  localIndex(name) {
    const builder = this.builder;
    if (!builder) return -1;
    return builder.locals.indexOf(String(name).toUpperCase());
  }

  // ---- parsing helpers ----------------------------------------------------
  nextToken(word = "") {
    const context = this.tokenContexts[this.tokenContexts.length - 1];
    if (!context || context.index >= context.tokens.length) {
      throw new PawForthError(
        THROW_CODES.ATTEMPT_TO_USE_ZERO_LENGTH_STRING,
        `${word || "parsing word"} expected a following name`,
        { word },
      );
    }
    const token = context.tokens[context.index];
    context.index += 1;
    this.memory.store(CELL_TO_IN, token.end);
    return token;
  }

  peekToken() {
    const context = this.tokenContexts[this.tokenContexts.length - 1];
    if (!context || context.index >= context.tokens.length) return null;
    return context.tokens[context.index];
  }

  parseName(word = "") {
    const token = this.nextToken(word);
    if (token.type !== TOKEN_WORD) {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, `${word} expected a name`, { word });
    }
    return token.text;
  }

  parseWordName(word = "") {
    return this.parseName(word).toUpperCase();
  }

  // ---- execution ----------------------------------------------------------
  countStep(word = "") {
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw new PawForthError(
        THROW_CODES.USER_INTERRUPT,
        `step limit ${this.maxSteps} exceeded${word ? ` in ${word}` : ""}`,
        { word },
      );
    }
  }

  executeEntry(entry) {
    if (!(entry instanceof DictionaryEntry)) {
      throw new PawForthError(THROW_CODES.ARGUMENT_TYPE_MISMATCH, "EXECUTE expected an execution token");
    }
    entry.executionCount += 1;
    this.countStep(entry.name);
    switch (entry.kind) {
      case "primitive":
        return entry.code(this, entry);
      case "colon":
      case "noname":
        return this.executeBody(entry);
      case "constant":
        this.push(entry.value);
        return undefined;
      case "2constant":
        this.push(entry.value[0]);
        this.push(entry.value[1]);
        return undefined;
      case "fconstant":
        this.fpush(entry.value);
        return undefined;
      case "variable":
      case "array":
      case "buffer":
      case "fvariable":
        this.push(entry.address);
        return undefined;
      case "2variable":
        this.push(entry.address);
        return undefined;
      case "value":
        this.push(entry.value);
        return undefined;
      case "2value":
        this.push(entry.value[0]);
        this.push(entry.value[1]);
        return undefined;
      case "create":
        this.push(entry.address);
        if (entry.doesBody) {
          const doesEntry = new DictionaryEntry(`${entry.name} DOES>`, {
            kind: "colon",
            body: entry.doesBody,
          });
          return this.executeBody(doesEntry);
        }
        return undefined;
      case "defer":
        if (!entry.target) {
          throw new PawForthError(THROW_CODES.UNDEFINED_WORD, `deferred word ${entry.name} has no action`);
        }
        return this.executeEntry(entry.target);
      case "marker":
        this.dictionary.restoreMarker(entry.value.snapshot);
        this.memory.here = entry.value.here;
        return undefined;
      case "vocabulary":
        this.dictionary.setSearchOrder(
          entry.value === "FORTH" ? ["FORTH"] : [entry.value, "FORTH"],
        );
        return undefined;
      case "wordlist":
        this.push(entry.value);
        return undefined;
      default:
        throw new PawForthError(THROW_CODES.UNSUPPORTED_OPERATION, `cannot execute kind ${entry.kind}`);
    }
  }

  currentFrame() {
    return this.frames[this.frames.length - 1] ?? null;
  }

  currentLoop(offset = 0, word = "I") {
    for (let i = this.frames.length - 1; i >= 0; i -= 1) {
      const loops = this.frames[i].loops;
      if (loops.length > offset) {
        return loops[loops.length - 1 - offset];
      }
      offset -= loops.length;
    }
    throw new PawForthError(THROW_CODES.LOOP_PARAMETERS_UNAVAILABLE, `${word}: no enclosing DO loop`, { word });
  }

  executeBody(entry) {
    if (this.frames.length >= this.maxCallDepth) {
      throw new PawForthError(THROW_CODES.RETURN_STACK_OVERFLOW, "call depth exceeded");
    }
    const frame = { entry, ip: 0, locals: [], loops: [] };
    this.frames.push(frame);
    try {
      const body = entry.body ?? [];
      while (frame.ip < body.length) {
        const instruction = body[frame.ip];
        frame.ip += 1;
        this.countStep(entry.name);
        const done = this.executeInstruction(instruction, frame);
        if (done) break;
      }
    } finally {
      this.frames.pop();
    }
    return undefined;
  }

  executeInstruction(instruction, frame) {
    switch (instruction.op) {
      case "call":
        this.executeEntry(instruction.arg);
        return false;
      case "lit":
        this.push(instruction.arg);
        return false;
      case "flit":
        this.fpush(instruction.arg);
        return false;
      case "str":
        this.push(instruction.arg);
        return false;
      case "print":
        this.output(instruction.arg);
        return false;
      case "abort-str":
        if (this.popFlag('ABORT"')) {
          throw new PawForthError(THROW_CODES.ABORT_MESSAGE, instruction.arg);
        }
        return false;
      case "branch":
        frame.ip = instruction.arg;
        return false;
      case "0branch":
        if (!this.popFlag("branch")) frame.ip = instruction.arg;
        return false;
      case "do": {
        const index = this.popInt("DO");
        const limit = this.popInt("DO");
        if (instruction.arg?.question && index === limit) {
          frame.ip = instruction.arg.target;
        } else {
          frame.loops.push({ index, limit, start: index });
        }
        return false;
      }
      case "loop": {
        const loop = frame.loops[frame.loops.length - 1];
        if (!loop) throw new PawForthError(THROW_CODES.LOOP_PARAMETERS_UNAVAILABLE, "LOOP without DO");
        loop.index += 1;
        if (loop.index < loop.limit) {
          frame.ip = instruction.arg.target;
        } else {
          frame.loops.pop();
        }
        return false;
      }
      case "+loop": {
        const loop = frame.loops[frame.loops.length - 1];
        if (!loop) throw new PawForthError(THROW_CODES.LOOP_PARAMETERS_UNAVAILABLE, "+LOOP without DO");
        const step = this.popInt("+LOOP");
        const old = loop.index;
        loop.index += step;
        const crossed = step > 0
          ? old < loop.limit && loop.index >= loop.limit
          : step < 0
            ? old >= loop.limit && loop.index < loop.limit
            : false;
        if (crossed) {
          frame.loops.pop();
        } else {
          frame.ip = instruction.arg.target;
        }
        return false;
      }
      case "leave": {
        frame.loops.pop();
        frame.ip = instruction.arg.target;
        return false;
      }
      case "unloop":
        frame.loops.pop();
        return false;
      case "exit":
        return true;
      case "locals-init": {
        const count = instruction.arg;
        this.need(count, "locals");
        frame.locals = this.dataStack.splice(this.dataStack.length - count, count);
        return false;
      }
      case "local":
        this.push(frame.locals[instruction.arg]);
        return false;
      case "local-store":
        frame.locals[instruction.arg] = this.pop("TO local");
        return false;
      case "compile-call":
        this.compileCall(instruction.arg);
        return false;
      case "does": {
        const created = this.dictionary.latestCreated;
        if (!created) {
          throw new PawForthError(THROW_CODES.BODY_NOT_DEFINED, "DOES> without CREATE");
        }
        created.doesBody = frame.entry.body.slice(frame.ip);
        return true;
      }
      default:
        throw new PawForthError(
          THROW_CODES.UNSUPPORTED_OPERATION,
          `unknown instruction ${instruction.op}`,
        );
    }
  }

  // ---- interpreter --------------------------------------------------------
  handleWordToken(token) {
    const upper = token.text.toUpperCase();
    const builder = this.builder;
    // Locals shadow dictionary words while compiling, except for the
    // parsing words that take a local name as their argument.
    if (this.state === "compile" && builder && upper !== "TO" && upper !== "IS") {
      const local = builder.locals.indexOf(upper);
      if (local !== -1) {
        this.compileInstruction("local", local, { name: upper });
        return;
      }
      if (builder.name && upper === builder.name) {
        this.compileCall(builder.entry);
        return;
      }
    }
    const entry = this.dictionary.lookup(upper);
    if (entry) {
      if (this.state === "compile" && builder) {
        if (entry.immediate) {
          this.executeEntry(entry);
        } else {
          this.compileCall(entry);
        }
      } else {
        if (entry.compileOnly) {
          throw new PawForthError(
            THROW_CODES.INTERPRETING_COMPILE_ONLY,
            `${upper} is compile-only`,
            { word: upper, line: token.line, column: token.column },
          );
        }
        this.executeEntry(entry);
      }
      return;
    }
    const number = parseNumberToken(token.text, this.base);
    if (number) {
      if (this.state === "compile" && builder) {
        if (number.kind === "float") this.compileFloatLiteral(number.value);
        else this.compileLiteral(number.value);
      } else if (number.kind === "float") {
        this.fpush(number.value);
      } else {
        this.push(number.value);
      }
      return;
    }
    throw new PawForthError(
      THROW_CODES.UNDEFINED_WORD,
      `undefined word ${token.text}`,
      { word: upper, token: token.text, line: token.line, column: token.column },
    );
  }

  handleToken(token) {
    switch (token.type) {
      case TOKEN_STRING:
        if (this.state === "compile" && this.builder) this.compileString(token.value);
        else this.push(token.value);
        return;
      case TOKEN_DOT_STRING:
        if (this.state === "compile" && this.builder) {
          this.compileInstruction("print", token.value);
        } else {
          this.output(token.value);
        }
        return;
      case TOKEN_C_STRING: {
        const address = this.memory.stringComma(token.value);
        if (this.state === "compile" && this.builder) this.compileLiteral(address);
        else this.push(address);
        return;
      }
      case TOKEN_ABORT_STRING:
        if (this.state === "compile" && this.builder) {
          this.compileInstruction("abort-str", token.value);
        } else if (this.popFlag('ABORT"')) {
          throw new PawForthError(THROW_CODES.ABORT_MESSAGE, token.value);
        }
        return;
      case TOKEN_WORD:
        this.handleWordToken(token);
        return;
      default:
        return;
    }
  }

  evaluate(source, options = {}) {
    const text = String(source ?? "");
    const tokens = tokenize(text, options);
    const context = { tokens, index: 0, source: text, name: options.name ?? this.sourceName };
    if (this.tokenContexts.length === 0) this.steps = 0;
    const outputStart = this.outputChunks.length;
    const previousSourceId = this.memory.fetch(CELL_SOURCE_ID);
    if (options.sourceId !== undefined) this.memory.store(CELL_SOURCE_ID, options.sourceId);
    this.tokenContexts.push(context);
    try {
      while (context.index < tokens.length) {
        const token = tokens[context.index];
        context.index += 1;
        this.memory.store(CELL_TO_IN, token.end);
        this.countStep(token.text);
        this.handleToken(token);
      }
    } catch (error) {
      if (error instanceof PawForthError) {
        if (error.code === THROW_CODES.ABORT
            || error.code === THROW_CODES.ABORT_MESSAGE
            || error.code === THROW_CODES.QUIT) {
          this.clearStacks();
          this.abortDefinition();
        } else if (this.builders.length > 0 && options.keepDefinition !== true) {
          this.abortDefinition();
        }
      }
      throw error;
    } finally {
      this.tokenContexts.pop();
      this.memory.store(CELL_SOURCE_ID, previousSourceId);
    }
    return this.outputChunks.slice(outputStart).join("");
  }

  interpret(source, options = {}) {
    return this.evaluate(source, options);
  }

  run(source, options = {}) {
    const output = this.evaluate(source, options);
    return {
      output,
      stack: [...this.dataStack],
      floatStack: [...this.floatStack],
      returnStack: [...this.returnStack],
      state: this.state,
      depth: this.dataStack.length,
    };
  }

  evaluateFile(path) {
    const content = this.getFile(path);
    if (content === null) {
      throw new PawForthError(THROW_CODES.NON_EXISTENT_FILE, `no such file ${path}`);
    }
    return this.evaluate(content, { name: String(path) });
  }

  reset(options = {}) {
    this.clearStacks();
    this.abortDefinition();
    this.steps = 0;
    this.pictured = null;
    if (options.output !== false) this.clearOutput();
    if (options.input !== undefined) this.setInput(options.input);
    this.memory.store(CELL_BASE, 10);
    this.memory.store(CELL_PRECISION, 6);
    return this;
  }

  stats() {
    return {
      steps: this.steps,
      depth: this.dataStack.length,
      floatDepth: this.floatStack.length,
      returnDepth: this.returnStack.length,
      state: this.state,
      base: this.base,
      here: this.memory.here,
      usedCells: this.memory.usedCells(),
      freeCells: this.memory.freeCells(),
      files: this.listFiles(),
      openHandles: this.fileHandles.size,
      dictionary: this.dictionary.stats(),
      uptimeMs: Date.now() - this.startedAt,
    };
  }
}

export function createVm(options = {}) {
  return new PawForth(options);
}

export function instructionToString(instruction) {
  switch (instruction.op) {
    case "call": return instruction.name || instruction.arg?.name || "CALL";
    case "lit": return String(instruction.arg);
    case "flit": return `${instruction.arg}E`;
    case "str": return `S" ${instruction.arg}"`;
    case "print": return `." ${instruction.arg}"`;
    case "abort-str": return `ABORT" ${instruction.arg}"`;
    case "branch": return `BRANCH ${instruction.arg}`;
    case "0branch": return `0BRANCH ${instruction.arg}`;
    case "do": return instruction.arg?.question ? "?DO" : "DO";
    case "loop": return "LOOP";
    case "+loop": return "+LOOP";
    case "leave": return "LEAVE";
    case "unloop": return "UNLOOP";
    case "exit": return ";";
    case "local": return instruction.name || `LOCAL${instruction.arg}`;
    case "local-store": return `TO ${instruction.name || `LOCAL${instruction.arg}`}`;
    case "locals-init": return `{ ${(instruction.names ?? []).join(" ")} }`;
    case "compile-call": return `POSTPONE ${instruction.arg?.name ?? ""}`;
    case "does": return "DOES>";
    default: return instruction.op.toUpperCase();
  }
}
