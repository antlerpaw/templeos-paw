import { Op, opcodeName } from "./opcodes.mjs";
import { compile } from "./compiler.mjs";
import { disassembleProto, isProto } from "./chunk.mjs";
import { Heap } from "./heap.mjs";
import { Profiler, Coverage } from "./profiler.mjs";
import { PawDebugger } from "./debugger.mjs";
import { createStdlib, native } from "../pawlang/stdlib.mjs";
import {
  MISSING, PawError, arith, cloneForInspect, compareValues, containsValue, deepEqual,
  formatValue, getIndex, getMember, isCallable, isClosure, isNative, lengthOf,
  makeClosure, makeUpvalue, closeUpvalue, negateValue, rangeValues, setIndex,
  setMember, tagOf, tagPayload, toIterable, truthy, typeName, upvalueGet, upvalueSet,
} from "./values.mjs";
export class CallFrame {
  constructor(id, closure, slotsBase, callLine) {
    this.id = id;
    this.closure = closure;
    this.proto = closure.proto;
    this.ip = 0;
    this.slotsBase = slotsBase;
    this.callLine = callLine ?? this.proto.declaredLine;
    this.lastSeenLine = null;
    this.lastSeenOffset = -1;
    this.instructions = 0;
  }
  get name() {
    return this.proto.name;
  }
  get line() {
    if (this.ip >= this.proto.code.length) return this.proto.lineAt(this.proto.code.length - 1);
    return this.proto.lineAt(this.ip);
  }
  location() {
    return {
      functionName: this.proto.name,
      line: this.line,
      offset: this.ip,
      frameId: this.id,
      callLine: this.callLine,
    };
  }
}
export class PawVM {
  constructor(host = {}, options = {}) {
    this.host = host ?? {};
    this.output = [];
    this.globals = new Map();
    this.stdlibNames = new Set();
    this.stack = [];
    this.frames = [];
    this.openUpvalues = [];
    this.heap = new Heap({ threshold: options.gcThreshold ?? this.host.gcThreshold ?? 1024 });
    this.profiler = new Profiler({ enabled: options.profile ?? true });
    this.coverage = new Coverage({ enabled: options.coverage ?? true });
    this.debugger = null;
    this.state = "ready";
    this.result = null;
    this.lastReturnValue = null;
    this.steps = 0;
    this.maxSteps = options.maxSteps ?? this.host.maxSteps ?? 50_000_000;
    this.maxDepth = options.maxDepth ?? this.host.maxDepth ?? 1000;
    this.maxStack = options.maxStack ?? 100_000;
    this.nextFrameId = 1;
    this.proto = null;
    this.source = null;
    this.pauseReason = null;
    this.pauseBreakpointId = null;
    this.pauseRequested = false;
    this.debugMode = { mode: "continue", startDepth: 0, startLine: null };
    this.executedSinceResume = 0;
    this.skipPauseKey = null;
    this.heap.onThreshold = () => this.collectGarbage();
    this.installStdlib();
    if (options.debugger) this.attachDebugger(new PawDebugger(this));
  }
  installStdlib() {
    const lib = createStdlib(this.host, this.output);
    lib.print = native("print", [], (args) => {
      const line = args.map((value) => formatValue(value)).join(" ");
      this.output.push(line);
      if (typeof this.host.print === "function") this.host.print(line);
      return null;
    });
    lib.str = native("str", ["x"], ([value]) => formatValue(value));
    lib.join = native("join", ["arr", "sep"], ([arr, sep]) => {
      if (!Array.isArray(arr)) throw new PawError(`join expects an array, got ${typeName(arr)}`);
      return arr.map((value) => formatValue(value)).join(sep === undefined ? "" : String(sep));
    });
    lib.type = native("type", ["x"], ([value]) => typeName(value));
    lib.gc = native("gc", [], () => {
      const result = this.collectGarbage();
      return result ? result.freed : 0;
    });
    lib.gc_stats = native("gc_stats", [], () => {
      const stats = this.heap.stats();
      return {
        live: stats.live,
        collections: stats.collections,
        freed: stats.totalFreed,
        allocations: stats.allocations,
      };
    });
    for (const [name, value] of Object.entries(lib)) {
      this.globals.set(name, { value, isConst: false, stdlib: true });
      this.stdlibNames.add(name);
      this.heap.trackDeep(value);
    }
  }
  attachDebugger(dbg) {
    this.debugger = dbg;
    dbg.vm = this;
    return dbg;
  }
  createDebugger() {
    if (!this.debugger) this.attachDebugger(new PawDebugger(this));
    return this.debugger;
  }
  defineGlobal(name, value, isConst = false) {
    this.globals.set(name, { value, isConst, stdlib: false });
    this.heap.trackDeep(value);
    return value;
  }
  hasGlobal(name) {
    return this.globals.has(name);
  }
  getGlobal(name, line) {
    const entry = this.globals.get(name);
    if (!entry) throw new PawError(`undefined variable '${name}'`, line);
    return entry.value;
  }
  setGlobal(name, value, line) {
    const entry = this.globals.get(name);
    if (entry && entry.isConst) throw new PawError(`cannot assign to const '${name}'`, line);
    this.globals.set(name, { value, isConst: false, stdlib: false });
    return value;
  }
  allocate(value) {
    const before = this.heap.allocations;
    const result = this.heap.allocate(value);
    if (this.heap.allocations > before) this.profiler.recordAllocation();
    return result;
  }
  trackDeep(value) {
    const before = this.heap.allocations;
    const result = this.heap.trackDeep(value);
    const added = this.heap.allocations - before;
    if (added > 0) this.profiler.recordAllocation(added);
    return result;
  }
  gcRoots() {
    const roots = [];
    for (const value of this.stack) roots.push(value);
    for (const entry of this.globals.values()) roots.push(entry.value);
    for (const frame of this.frames) roots.push(frame.closure);
    for (const upvalue of this.openUpvalues) roots.push(upvalue);
    roots.push(this.result);
    roots.push(this.lastReturnValue);
    if (this.proto) {
      for (const proto of this.proto.allProtos()) {
        for (const constant of proto.constants) roots.push(constant);
      }
    }
    return roots;
  }
  collectGarbage() {
    return this.heap.collect(this.gcRoots());
  }
  load(sourceOrProto, options = {}) {
    let proto;
    if (typeof sourceOrProto === "string") {
      this.source = sourceOrProto;
      proto = compile(sourceOrProto, options);
    } else if (isProto(sourceOrProto)) {
      proto = sourceOrProto;
      this.source = options.source ?? null;
    } else {
      throw new PawError("VM load expects pawlang source or a compiled prototype");
    }
    proto.assertValid();
    this.proto = proto;
    this.coverage.registerProto(proto);
    this.stack = [];
    this.frames = [];
    this.openUpvalues = [];
    this.result = null;
    this.lastReturnValue = null;
    this.steps = 0;
    this.state = "ready";
    this.pauseReason = null;
    this.pauseBreakpointId = null;
    this.pauseRequested = false;
    const closure = this.allocate(makeClosure(proto, []));
    this.pushFrame(closure, [], {}, proto.declaredLine);
    return proto;
  }
  run(source, options = {}) {
    const outputBefore = this.output.length;
    if (source !== undefined) this.load(source, options);
    const result = this.resume({ mode: "continue" });
    return {
      value: this.result,
      output: this.output.slice(outputBefore),
      state: this.state,
      pause: result.pause ?? null,
      vm: this,
    };
  }
  eval(source, options = {}) {
    return this.run(source, options);
  }
  disassemble() {
    if (!this.proto) throw new PawError("no program loaded");
    return disassembleProto(this.proto);
  }
  push(value) {
    if (this.stack.length >= this.maxStack) {
      throw new PawError(`stack limit exceeded (${this.maxStack})`);
    }
    this.stack.push(value);
    return value;
  }
  pop() {
    if (this.stack.length === 0) throw new PawError("stack underflow");
    return this.stack.pop();
  }
  peek(distance = 0) {
    const index = this.stack.length - 1 - distance;
    if (index < 0) throw new PawError("stack underflow");
    return this.stack[index];
  }
  currentFrame() {
    return this.frames.length ? this.frames[this.frames.length - 1] : null;
  }
  currentLocation() {
    const frame = this.currentFrame();
    return frame ? frame.location() : null;
  }
  pauseInfo() {
    if (this.state !== "paused") return null;
    return {
      state: this.state,
      reason: this.pauseReason,
      breakpointId: this.pauseBreakpointId,
      location: this.currentLocation(),
      depth: this.frames.length,
      steps: this.steps,
    };
  }
  requestPause() {
    this.pauseRequested = true;
  }
  resume(options = {}) {
    if (this.state === "done") {
      return { state: "done", value: this.result, pause: null };
    }
    if (this.frames.length === 0) {
      throw new PawError("no program loaded in the VM");
    }
    const frame = this.currentFrame();
    this.debugMode = {
      mode: options.mode ?? "continue",
      startDepth: this.frames.length,
      startLine: frame ? frame.line : null,
      startFrameId: frame ? frame.id : null,
    };
    this.executedSinceResume = 0;
    this.pauseRequested = false;
    if (frame) {
      this.skipPauseKey = `${frame.id}:${frame.ip}`;
    }
    return this.execute(options);
  }
  shouldPause(frame, offset, line) {
    const key = `${frame.id}:${offset}`;
    const arrival = line !== frame.lastSeenLine || offset < frame.lastSeenOffset;
    const location = { functionName: frame.name, line, offset, frameId: frame.id };
    if (this.pauseRequested && this.executedSinceResume > 0) {
      return { reason: "requested", breakpointId: null };
    }
    if (this.debugger && arrival && !(key === this.skipPauseKey && this.executedSinceResume === 0)) {
      const breakpoint = this.debugger.matchingBreakpoint(location);
      if (breakpoint) return { reason: "breakpoint", breakpointId: breakpoint.id };
    }
    if (this.executedSinceResume === 0) return null;
    const mode = this.debugMode.mode;
    const depth = this.frames.length;
    if (mode === "into" && (line !== this.debugMode.startLine || depth !== this.debugMode.startDepth)) {
      return { reason: "step", breakpointId: null };
    }
    if (mode === "over" && depth <= this.debugMode.startDepth && line !== this.debugMode.startLine) {
      return { reason: "step", breakpointId: null };
    }
    if (mode === "out" && depth < this.debugMode.startDepth) {
      return { reason: "step", breakpointId: null };
    }
    return null;
  }
  pushFrame(closure, args, named, callLine, callerName = null) {
    const proto = closure.proto;
    if (args.length > proto.arity) {
      throw new PawError(
        `'${proto.name}' takes ${proto.arity} argument(s), got ${args.length}`, callLine,
      );
    }
    if (this.frames.length >= this.maxDepth) {
      throw new PawError(`call depth limit exceeded (${this.maxDepth}) — infinite recursion?`, callLine);
    }
    const values = new Array(proto.arity).fill(MISSING);
    args.forEach((value, index) => {
      values[index] = value;
    });
    for (const [name, value] of Object.entries(named ?? {})) {
      const index = proto.params.findIndex((param) => param.name === name);
      if (index < 0) {
        throw new PawError(`'${proto.name}' has no parameter '${name}'`, callLine);
      }
      if (values[index] !== MISSING) {
        throw new PawError(`'${proto.name}' got argument '${name}' twice`, callLine);
      }
      values[index] = value;
    }
    const slotsBase = this.stack.length;
    this.push(closure);
    for (const value of values) this.push(value);
    const frame = new CallFrame(this.nextFrameId++, closure, slotsBase, callLine);
    this.frames.push(frame);
    this.profiler.recordCall(callerName, proto.name, this.frames.length, false);
    return frame;
  }
  callNative(callee, args, named, line, callerName) {
    this.profiler.recordCall(callerName, callee.name || "<native>", this.frames.length, true);
    try {
      const result = callee.fn(args, named, this);
      return result === undefined ? null : result;
    } catch (error) {
      if (error instanceof PawError && error.line == null) {
        const message = error.message.replace(/^line \d+: /, "");
        throw new PawError(message, line);
      }
      throw error;
    }
  }
  callValue(callee, args = [], named = {}, line = null) {
    if (isNative(callee)) {
      const result = this.callNative(callee, args, named, line, this.currentFrame()?.name ?? null);
      return this.trackDeep(result);
    }
    if (!isClosure(callee)) {
      throw new PawError(`value is not a function (got ${typeName(callee)})`, line);
    }
    const depthBefore = this.frames.length;
    const wasRunning = this.state === "running";
    this.pushFrame(callee, args, named, line, this.currentFrame()?.name ?? null);
    const outcome = this.execute({ targetDepth: depthBefore, nested: wasRunning });
    if (outcome.state === "paused" && wasRunning) {
      throw new PawError("debugger pause inside a native callback is not supported", line);
    }
    if (depthBefore > 0 && this.frames.length === depthBefore) {
      this.pop();
    }
    return this.lastReturnValue;
  }
  captureUpvalue(stackIndex) {
    for (const upvalue of this.openUpvalues) {
      if (!upvalue.isClosed && upvalue.stackIndex === stackIndex) return upvalue;
    }
    const upvalue = this.allocate(makeUpvalue(this.stack, stackIndex));
    this.openUpvalues.push(upvalue);
    return upvalue;
  }
  closeUpvalues(fromAbsoluteSlot) {
    const remaining = [];
    for (const upvalue of this.openUpvalues) {
      if (!upvalue.isClosed && upvalue.stackIndex >= fromAbsoluteSlot) {
        closeUpvalue(upvalue);
      } else if (!upvalue.isClosed) {
        remaining.push(upvalue);
      }
    }
    this.openUpvalues = remaining;
  }
  returnFromFrame(value) {
    const frame = this.frames.pop();
    this.closeUpvalues(frame.slotsBase);
    this.stack.length = frame.slotsBase;
    this.profiler.recordReturn(frame.name);
    this.lastReturnValue = value;
    if (this.frames.length === 0) {
      this.result = value;
      this.state = "done";
    } else {
      this.push(value);
    }
    return frame;
  }
  stackTrace() {
    const trace = [];
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const frame = this.frames[i];
      trace.push({
        index: this.frames.length - 1 - i,
        functionName: frame.name,
        line: frame.line,
        offset: frame.ip,
        callLine: frame.callLine,
        frameId: frame.id,
        localsBase: frame.slotsBase,
      });
    }
    return trace;
  }
  frameAt(indexFromTop) {
    const frame = this.frames[this.frames.length - 1 - indexFromTop];
    return frame ?? null;
  }
  inspectFrames() {
    return this.stackTrace().map((entry, index) => ({
      ...entry,
      locals: this.inspectLocals(index),
      upvalues: this.inspectUpvalues(index),
    }));
  }
  inspectLocals(frameIndex = 0) {
    const frame = this.frameAt(frameIndex);
    if (!frame) return {};
    const out = {};
    for (const local of frame.proto.debugLocals) {
      if (local.hidden || !local.name) continue;
      if (frame.ip < local.start || frame.ip >= local.end) continue;
      const value = this.stack[frame.slotsBase + local.slot];
      out[local.name] = cloneForInspect(value === MISSING ? null : value);
    }
    return out;
  }
  inspectUpvalues(frameIndex = 0) {
    const frame = this.frameAt(frameIndex);
    if (!frame) return {};
    const out = {};
    frame.closure.upvalues.forEach((upvalue, index) => {
      const name = frame.proto.upvalueNames?.[index] || `upvalue${index}`;
      out[name] = cloneForInspect(upvalueGet(upvalue));
    });
    return out;
  }
  inspectGlobals(options = {}) {
    const out = {};
    for (const [name, entry] of this.globals.entries()) {
      if (entry.stdlib && !options.includeStdlib) continue;
      out[name] = cloneForInspect(entry.value);
    }
    return out;
  }
  inspectState() {
    return {
      state: this.state,
      location: this.currentLocation(),
      pause: this.pauseInfo(),
      result: cloneForInspect(this.result),
      output: [...this.output],
      stack: this.stack.map((value) => cloneForInspect(value)),
      stackTrace: this.stackTrace(),
      locals: this.inspectLocals(0),
      upvalues: this.inspectUpvalues(0),
      globals: this.inspectGlobals(),
      heap: this.heap.stats(),
      profiler: this.profiler.report(),
      coverage: this.coverage.report(),
    };
  }
  formatStackTrace() {
    return this.stackTrace()
      .map((frame) => `#${frame.index} ${frame.functionName} line ${frame.line} offset ${frame.offset}`)
      .join("\n");
  }
  execute(options = {}) {
    const targetDepth = options.targetDepth ?? 0;
    const maxInstructions = options.maxInstructions ?? Infinity;
    let executed = 0;
    this.state = "running";
    this.profiler.begin();
    try {
      while (this.frames.length > targetDepth) {
        const frame = this.currentFrame();
        const proto = frame.proto;
        if (frame.ip >= proto.code.length) {
          this.returnFromFrame(null);
          continue;
        }
        const offset = frame.ip;
        const line = proto.lineAt(offset);
        const pause = this.shouldPause(frame, offset, line);
        if (pause) {
          this.state = "paused";
          this.pauseReason = pause.reason;
          this.pauseBreakpointId = pause.breakpointId;
          this.profiler.end();
          return { state: "paused", value: this.result, pause: this.pauseInfo() };
        }
        frame.lastSeenLine = line;
        frame.lastSeenOffset = offset;
        if (executed >= maxInstructions) {
          this.state = "paused";
          this.pauseReason = "instruction-limit";
          this.pauseBreakpointId = null;
          this.profiler.end();
          return { state: "paused", value: this.result, pause: this.pauseInfo() };
        }
        const op = proto.code[frame.ip++];
        frame.instructions++;
        this.steps++;
        this.executedSinceResume++;
        executed++;
        if (this.steps > this.maxSteps) {
          throw new PawError(`step limit exceeded (${this.maxSteps}) — infinite loop?`, line);
        }
        this.profiler.recordInstruction(op, frame.name, this.stack.length, this.frames.length);
        this.coverage.recordLine(proto, line);
        const read = () => proto.code[frame.ip++];
        const constant = () => proto.constantAt(read());
        switch (op) {
          case Op.CONSTANT:
            this.push(constant());
            break;
          case Op.NIL:
            this.push(null);
            break;
          case Op.TRUE:
            this.push(true);
            break;
          case Op.FALSE:
            this.push(false);
            break;
          case Op.MISSING:
            this.push(MISSING);
            break;
          case Op.POP:
            this.pop();
            break;
          case Op.POP_N: {
            const count = read();
            if (count > this.stack.length) throw new PawError("stack underflow in POP_N", line);
            this.stack.length -= count;
            break;
          }
          case Op.DUP:
            this.push(this.peek());
            break;
          case Op.DUP2: {
            const top = this.peek();
            const below = this.peek(1);
            this.push(below);
            this.push(top);
            break;
          }
          case Op.SWAP: {
            const top = this.pop();
            const below = this.pop();
            this.push(top);
            this.push(below);
            break;
          }
          case Op.ROT3: {
            const top = this.pop();
            const middle = this.pop();
            const below = this.pop();
            this.push(middle);
            this.push(top);
            this.push(below);
            break;
          }
          case Op.GET_LOCAL: {
            const slot = read();
            this.push(this.stack[frame.slotsBase + slot]);
            break;
          }
          case Op.SET_LOCAL: {
            const slot = read();
            this.stack[frame.slotsBase + slot] = this.peek();
            break;
          }
          case Op.GET_UPVALUE: {
            const index = read();
            this.push(upvalueGet(frame.closure.upvalues[index]));
            break;
          }
          case Op.SET_UPVALUE: {
            const index = read();
            upvalueSet(frame.closure.upvalues[index], this.peek());
            break;
          }
          case Op.CLOSE_UPVALUES: {
            const slot = read();
            this.closeUpvalues(frame.slotsBase + slot);
            break;
          }
          case Op.GET_GLOBAL:
            this.push(this.getGlobal(constant(), line));
            break;
          case Op.DEFINE_GLOBAL: {
            const name = constant();
            const isConst = read() === 1;
            const value = this.pop();
            this.globals.set(name, { value, isConst, stdlib: false });
            break;
          }
          case Op.SET_GLOBAL: {
            const name = constant();
            this.setGlobal(name, this.peek(), line);
            break;
          }
          case Op.EQUAL: {
            const right = this.pop();
            const left = this.pop();
            this.push(deepEqual(left, right));
            break;
          }
          case Op.NOT_EQUAL: {
            const right = this.pop();
            const left = this.pop();
            this.push(!deepEqual(left, right));
            break;
          }
          case Op.GREATER: case Op.GREATER_EQUAL: case Op.LESS: case Op.LESS_EQUAL: {
            const right = this.pop();
            const left = this.pop();
            const symbol = op === Op.GREATER ? ">" : op === Op.GREATER_EQUAL ? ">="
              : op === Op.LESS ? "<" : "<=";
            this.push(compareValues(symbol, left, right, line));
            break;
          }
          case Op.ADD: case Op.SUBTRACT: case Op.MULTIPLY: case Op.DIVIDE:
          case Op.MODULO: case Op.BIT_AND: case Op.BIT_OR: case Op.BIT_XOR:
          case Op.SHIFT_LEFT: case Op.SHIFT_RIGHT: {
            const right = this.pop();
            const left = this.pop();
            const symbol = {
              [Op.ADD]: "+", [Op.SUBTRACT]: "-", [Op.MULTIPLY]: "*", [Op.DIVIDE]: "/",
              [Op.MODULO]: "%", [Op.BIT_AND]: "&", [Op.BIT_OR]: "|", [Op.BIT_XOR]: "^",
              [Op.SHIFT_LEFT]: "<<", [Op.SHIFT_RIGHT]: ">>",
            }[op];
            const result = arith(symbol, left, right, line);
            if (Array.isArray(result)) this.allocate(result);
            this.push(result);
            break;
          }
          case Op.IN: case Op.NOT_IN: {
            const right = this.pop();
            const left = this.pop();
            const found = containsValue(right, left, line);
            this.push(op === Op.IN ? found : !found);
            break;
          }
          case Op.RANGE: {
            const inclusive = read() === 1;
            const hi = this.pop();
            const lo = this.pop();
            this.push(this.allocate(rangeValues(lo, hi, inclusive, line)));
            break;
          }
          case Op.NOT:
            this.push(!truthy(this.pop()));
            break;
          case Op.NEGATE: {
            const result = negateValue(this.pop(), line);
            if (Array.isArray(result)) this.allocate(result);
            this.push(result);
            break;
          }
          case Op.TO_STRING:
            this.push(formatValue(this.pop()));
            break;
          case Op.IS_MISSING:
            this.push(this.pop() === MISSING);
            break;
          case Op.THROW_MISSING: {
            const name = constant();
            throw new PawError(`missing argument '${name}' for '${frame.name}'`, line);
          }
          case Op.JUMP: {
            const jump = read();
            frame.ip += jump;
            break;
          }
          case Op.JUMP_IF_FALSE: {
            const jump = read();
            if (!truthy(this.pop())) frame.ip += jump;
            break;
          }
          case Op.JUMP_IF_TRUE: {
            const jump = read();
            if (truthy(this.pop())) frame.ip += jump;
            break;
          }
          case Op.JUMP_IF_FALSE_PEEK: {
            const jump = read();
            if (!truthy(this.peek())) frame.ip += jump;
            break;
          }
          case Op.JUMP_IF_TRUE_PEEK: {
            const jump = read();
            if (truthy(this.peek())) frame.ip += jump;
            break;
          }
          case Op.LOOP: {
            const jump = read();
            frame.ip -= jump;
            break;
          }
          case Op.EMPTY_ARRAY:
            this.push(this.allocate([]));
            break;
          case Op.ARRAY_APPEND: {
            const value = this.pop();
            const array = this.peek();
            if (!Array.isArray(array)) throw new PawError("ARRAY_APPEND needs an array", line);
            array.push(value);
            break;
          }
          case Op.ARRAY_EXTEND: {
            const value = this.pop();
            const array = this.peek();
            if (!Array.isArray(array)) throw new PawError("ARRAY_EXTEND needs an array", line);
            if (!Array.isArray(value) && typeof value !== "string") {
              throw new PawError(`cannot spread ${typeName(value)} into an array`, line);
            }
            array.push(...value);
            break;
          }
          case Op.EMPTY_OBJECT: case Op.BUILD_NAMED:
            this.push(this.allocate({}));
            break;
          case Op.SET_NAMED: {
            const name = constant();
            const value = this.pop();
            const named = this.peek();
            named[name] = value;
            break;
          }
          case Op.GET_MEMBER: {
            const name = constant();
            const object = this.pop();
            const value = getMember(object, name, line);
            if (isNative(value)) this.allocate(value);
            this.push(value);
            break;
          }
          case Op.SET_MEMBER: {
            const name = constant();
            const value = this.pop();
            const object = this.pop();
            setMember(object, name, value, line);
            this.push(value);
            break;
          }
          case Op.GET_INDEX: {
            const index = this.pop();
            const object = this.pop();
            this.push(getIndex(object, index, line));
            break;
          }
          case Op.SET_INDEX: {
            const value = this.pop();
            const index = this.pop();
            const object = this.pop();
            setIndex(object, index, value, line);
            this.push(value);
            break;
          }
          case Op.LEN:
            this.push(lengthOf(this.pop(), line));
            break;
          case Op.TO_ITERABLE:
            this.push(this.allocate(toIterable(this.pop(), line)));
            break;
          case Op.TAG_MATCH: {
            const tag = constant();
            this.push(tagOf(this.pop()) === tag);
            break;
          }
          case Op.TAG_PAYLOAD: {
            const index = read();
            this.push(tagPayload(this.pop(), index));
            break;
          }
          case Op.INC_LOCAL: case Op.INC_UPVALUE: case Op.INC_GLOBAL: {
            const first = op === Op.INC_GLOBAL ? constant() : read();
            const delta = read();
            const prefix = read() === 1;
            let current;
            if (op === Op.INC_LOCAL) current = this.stack[frame.slotsBase + first];
            else if (op === Op.INC_UPVALUE) current = upvalueGet(frame.closure.upvalues[first]);
            else current = this.getGlobal(first, line);
            if (typeof current !== "number") {
              throw new PawError(`increment needs a number, got ${typeName(current)}`, line);
            }
            const next = current + delta;
            if (op === Op.INC_LOCAL) this.stack[frame.slotsBase + first] = next;
            else if (op === Op.INC_UPVALUE) upvalueSet(frame.closure.upvalues[first], next);
            else this.setGlobal(first, next, line);
            this.push(prefix ? next : current);
            break;
          }
          case Op.INC_MEMBER: {
            const name = constant();
            const delta = read();
            const prefix = read() === 1;
            const object = this.pop();
            const current = getMember(object, name, line);
            if (typeof current !== "number") {
              throw new PawError(`increment needs a number, got ${typeName(current)}`, line);
            }
            const next = current + delta;
            setMember(object, name, next, line);
            this.push(prefix ? next : current);
            break;
          }
          case Op.INC_INDEX: {
            const delta = read();
            const prefix = read() === 1;
            const index = this.pop();
            const object = this.pop();
            const current = getIndex(object, index, line);
            if (typeof current !== "number") {
              throw new PawError(`increment needs a number, got ${typeName(current)}`, line);
            }
            const next = current + delta;
            setIndex(object, index, next, line);
            this.push(prefix ? next : current);
            break;
          }
          case Op.CLOSURE: {
            const nested = constant();
            const upvalues = [];
            for (let i = 0; i < nested.upvalueCount; i++) {
              const isLocal = read() === 1;
              const index = read();
              if (isLocal) upvalues.push(this.captureUpvalue(frame.slotsBase + index));
              else upvalues.push(frame.closure.upvalues[index]);
            }
            this.push(this.allocate(makeClosure(nested, upvalues)));
            break;
          }
          case Op.CHECK_CALLABLE: {
            const callee = this.peek(2);
            if (!isCallable(callee)) {
              throw new PawError(`value is not a function (got ${typeName(callee)})`, line);
            }
            break;
          }
          case Op.CALL: {
            const named = this.pop();
            const args = this.pop();
            const callee = this.pop();
            if (isNative(callee)) {
              const result = this.callNative(callee, args, named, line, frame.name);
              this.push(this.trackDeep(result));
            } else if (isClosure(callee)) {
              this.pushFrame(callee, args, named, line, frame.name);
            } else {
              const label = callee === null ? "none" : typeName(callee);
              throw new PawError(`value is not a function (got ${label})`, line);
            }
            break;
          }
          case Op.RETURN: {
            const value = this.pop();
            this.returnFromFrame(value === MISSING ? null : value);
            break;
          }
          case Op.RETURN_RESULT:
            this.returnFromFrame(this.result);
            break;
          case Op.SET_RESULT:
            this.result = this.pop();
            break;
          case Op.ASSERT: {
            const name = constant();
            if (!truthy(this.pop())) throw new PawError(name ? String(name) : "assertion failed", line);
            break;
          }
          case Op.TYPE_OF:
            this.push(typeName(this.pop()));
            break;
          case Op.PRINT_TOP: {
            const text = formatValue(this.peek());
            this.output.push(text);
            if (typeof this.host.print === "function") this.host.print(text);
            break;
          }
          default:
            throw new PawError(`unknown opcode ${opcodeName(op)} (${op})`, line);
        }
      }
      if (this.frames.length === 0) this.state = "done";
      else if (targetDepth > 0) this.state = "running";
      this.profiler.end();
      return { state: this.state, value: this.result, pause: null };
    } catch (error) {
      this.state = "error";
      this.profiler.end();
      if (error && typeof error === "object") {
        error.vmStackTrace = this.stackTrace();
        error.vmState = this.inspectStateSafe();
      }
      throw error;
    }
  }
  inspectStateSafe() {
    try {
      return {
        state: this.state,
        location: this.currentLocation(),
        stackTrace: this.stackTrace(),
        locals: this.inspectLocals(0),
        output: [...this.output],
      };
    } catch {
      return null;
    }
  }
  resetStats() {
    this.profiler.reset();
    this.coverage.reset();
    this.heap.resetStats();
    this.steps = 0;
  }
}
export function createVM(host = {}, options = {}) {
  return new PawVM(host, options);
}
export function runPawVM(source, host = {}, options = {}) {
  const vm = new PawVM(host, options);
  const result = vm.run(source, options);
  return {
    value: result.value,
    output: result.output,
    state: result.state,
    vm,
    proto: vm.proto,
    profiler: vm.profiler.report(),
    coverage: vm.coverage.report(),
    heap: vm.heap.stats(),
  };
}
export function disassembleSource(source, options = {}) {
  return disassembleProto(compile(source, options));
}
