import { Op } from "./bytecode.mjs";
import { PawRuntimeError, PawThrown, describeThrownValue } from "./errors.mjs";
import {
  Cell,
  PawBoundMethod,
  PawClass,
  PawFunction,
  PawInstance,
  PawIterator,
  PawTask,
  Scheduler,
  formatPawStack,
  iterableItems,
  makeErrorClasses,
  makeErrorInstance,
  objectKeysOf,
  pawEquals,
  pawToString,
  pawTruthy,
  pawTypeOf,
} from "./runtime.mjs";
import {
  arrayMethod,
  createBuiltins,
  errorValue,
  numberMethod,
  stringMethod,
  taskMethod,
} from "./builtins.mjs";
export class Frame {
  constructor(chunk, options = {}) {
    this.chunk = chunk;
    this.ip = 0;
    this.stack = [];
    this.cells = [];
    for (let index = 0; index < chunk.localCount; index += 1) {
      this.cells.push(new Cell(null));
    }
    this.upvalues = options.upvalues ?? [];
    this.thisValue = options.thisValue ?? null;
    this.cells[0] = new Cell(this.thisValue);
    this.homeClass = options.homeClass ?? null;
    this.handlers = [];
    this.completions = [];
    this.globals = options.globals ?? new Map();
    this.exports = options.exports ?? null;
    this.imports = options.imports ?? null;
    this.returnOverride = options.returnOverride ?? undefined;
    this.name = chunk.name;
  }
  push(value) {
    this.stack.push(value === undefined ? null : value);
  }
  pop() {
    if (this.stack.length === 0) {
      throw new PawRuntimeError(`stack underflow in ${this.name}`);
    }
    return this.stack.pop();
  }
  peek(offset = 0) {
    return this.stack[this.stack.length - 1 - offset];
  }
  currentSource() {
    return this.chunk.lookupSource(Math.max(0, this.ip - 1));
  }
}
export class VM {
  constructor(options = {}) {
    this.scheduler = options.scheduler ?? new Scheduler();
    this.output = options.output ?? [];
    this.onPrint = options.onPrint ?? null;
    this.errorClasses = makeErrorClasses();
    this.maxFrames = options.maxFrames ?? 1000;
    this.maxInstructions = options.maxInstructions ?? 50000000;
    this.instructionCount = 0;
    this.callValue = (value, args, thisArg = null) =>
      this.callValueSync(value, args, thisArg);
    this.baseGlobals = createBuiltins({
      scheduler: this.scheduler,
      output: this.output,
      onPrint: this.onPrint,
      errorClasses: this.errorClasses,
      callValue: this.callValue,
    });
    if (options.globals) {
      for (const [name, value] of Object.entries(options.globals)) {
        this.baseGlobals.set(name, value);
      }
    }
  }
  makeGlobals(extra = null) {
    const globals = new Map(this.baseGlobals);
    if (extra) {
      for (const [name, value] of Object.entries(extra)) {
        globals.set(name, value);
      }
    }
    return globals;
  }
  executeModule(chunk, options = {}) {
    const exportsObject = {};
    const frame = new Frame(chunk, {
      globals: options.globals ?? this.makeGlobals(options.extraGlobals),
      exports: exportsObject,
      imports: options.imports ?? new Map(),
      thisValue: null,
    });
    const task = new PawTask(this.scheduler, chunk.sourceName ?? "<module>");
    task.frames = [frame];
    task.exports = exportsObject;
    this.runTask(task);
    return task;
  }
  captureStack(task) {
    const frames = task.frames ?? [];
    const stack = [];
    for (let index = frames.length - 1; index >= 0; index -= 1) {
      const frame = frames[index];
      const source = frame.currentSource();
      stack.push({
        fn: frame.name,
        line: source.line,
        col: source.col,
        sourceName: source.sourceName,
      });
    }
    return stack;
  }
  makeFrame(fn, args, thisValue, homeClass) {
    const chunk = fn.chunk;
    const frame = new Frame(chunk, {
      upvalues: fn.upvalues,
      thisValue,
      homeClass: homeClass ?? fn.homeClass ?? null,
      globals: fn.globals ?? this.baseGlobals,
    });
    chunk.paramNames.forEach((name, index) => {
      if (index === chunk.restIndex) {
        frame.cells[index + 1] = new Cell(args.slice(index));
      } else {
        frame.cells[index + 1] = new Cell(
          index < args.length ? args[index] : null,
        );
      }
    });
    return frame;
  }
  startAsyncFunction(fn, args, thisValue, homeClass) {
    const task = new PawTask(this.scheduler, fn.name);
    const frame = this.makeFrame(fn, args, thisValue, homeClass);
    task.frames = [frame];
    this.runTask(task);
    return task;
  }
  callValueSync(value, args, thisArg = null) {
    if (value instanceof PawBoundMethod) {
      return this.callValueSyncBound(value, args);
    }
    if (value instanceof PawFunction) {
      if (value.isAsync) {
        return this.startAsyncFunction(value, args, thisArg, value.homeClass);
      }
      const task = new PawTask(this.scheduler, value.name);
      task.frames = [this.makeFrame(value, args, thisArg, value.homeClass)];
      this.runTask(task);
      if (task.state === "rejected") {
        throw task.error;
      }
      if (task.state === "pending") {
        throw new PawRuntimeError(
          `synchronous call to ${value.name} suspended unexpectedly`,
        );
      }
      return task.value;
    }
    if (value instanceof PawClass) {
      return this.constructSync(value, args);
    }
    if (typeof value === "function") {
      const result = value.apply(thisArg, args);
      return result === undefined ? null : result;
    }
    throw new PawRuntimeError(
      `value ${pawToString(value, this.callValue)} is not callable`,
    );
  }
  callValueSyncBound(bound, args) {
    if (bound.fn.isAsync) {
      return this.startAsyncFunction(
        bound.fn,
        args,
        bound.receiver,
        bound.homeClass,
      );
    }
    const task = new PawTask(this.scheduler, bound.name);
    task.frames = [
      this.makeFrame(bound.fn, args, bound.receiver, bound.homeClass),
    ];
    this.runTask(task);
    if (task.state === "rejected") {
      throw task.error;
    }
    if (task.state === "pending") {
      throw new PawRuntimeError(
        `synchronous method call ${bound.name} suspended unexpectedly`,
      );
    }
    return task.value;
  }
  constructSync(klass, args) {
    const instance = new PawInstance(klass);
    if (klass.isErrorClass && !klass.constructorFn) {
      this.initializeFields(klass, instance);
      instance.fields.set("message", args[0] ?? "");
      instance.fields.set("name", klass.name);
      instance.fields.set("stack", `${klass.name}: ${args[0] ?? ""}`);
      return instance;
    }
    if (klass.constructorFn) {
      const task = new PawTask(this.scheduler, `${klass.name}.constructor`);
      const frame = this.makeFrame(
        klass.constructorFn,
        args,
        instance,
        klass,
      );
      frame.returnOverride = instance;
      task.frames = [frame];
      this.runTask(task);
      if (task.state === "rejected") {
        throw task.error;
      }
      return task.value instanceof PawInstance ? task.value : instance;
    }
    this.initializeInstanceChain(klass, instance, args);
    return instance;
  }
  initializeInstanceChain(klass, instance, args) {
    if (klass.superclass) {
      if (klass.superclass.constructorFn) {
        const task = new PawTask(
          this.scheduler,
          `${klass.superclass.name}.constructor`,
        );
        const frame = this.makeFrame(
          klass.superclass.constructorFn,
          args,
          instance,
          klass.superclass,
        );
        frame.returnOverride = instance;
        task.frames = [frame];
        this.runTask(task);
        if (task.state === "rejected") {
          throw task.error;
        }
      } else {
        this.initializeInstanceChain(klass.superclass, instance, args);
      }
    }
    this.initializeFields(klass, instance);
  }
  initializeFields(klass, instance) {
    for (const field of klass.fields) {
      let value = null;
      if (field.initFn) {
        value = this.callValueSync(
          new PawBoundMethod(instance, field.initFn, klass),
          [],
        );
      }
      instance.fields.set(field.name, value === undefined ? null : value);
    }
  }
  initializeStaticFields(klass) {
    for (const field of klass.staticFieldSpecs ?? []) {
      let value = null;
      if (field.initFn) {
        value = this.callValueSync(
          new PawBoundMethod(klass, field.initFn, klass),
          [],
        );
      }
      klass.staticFields.set(field.name, value === undefined ? null : value);
    }
  }
  makeClosure(spec, frame) {
    const upvalues = (spec.upvalues ?? []).map((descriptor) => {
      if (descriptor.isLocal) {
        return frame.cells[descriptor.index];
      }
      return frame.upvalues[descriptor.index];
    });
    const fn = new PawFunction(spec.chunk, upvalues, spec.chunk.name);
    fn.globals = frame.globals;
    return fn;
  }
  runTask(task) {
    if (task.state !== "pending") {
      return task;
    }
    task.suspended = false;
    while (task.frames.length > 0 && task.state === "pending") {
      if (task.suspended) {
        return task;
      }
      const frame = task.frames[task.frames.length - 1];
      if (frame.ip >= frame.chunk.code.length) {
        this.returnFromFrame(task, null);
        continue;
      }
      const instruction = frame.chunk.code[frame.ip];
      frame.ip += 1;
      this.instructionCount += 1;
      if (this.instructionCount > this.maxInstructions) {
        const error = new PawRuntimeError("instruction limit exceeded");
        this.throwIntoTask(task, error);
        break;
      }
      try {
        this.dispatch(task, frame, instruction);
      } catch (error) {
        const handled = this.handleHostError(task, error);
        if (!handled) {
          break;
        }
      }
    }
    return task;
  }
  handleHostError(task, error) {
    if (error instanceof PawThrown) {
      return this.throwIntoTask(task, error);
    }
    if (error instanceof PawRuntimeError && error.value !== null) {
      return this.throwIntoTask(
        task,
        new PawThrown(error.value, error.pawStack),
      );
    }
    const className =
      error instanceof PawRuntimeError && error.name === "PawRuntimeError"
        ? "Error"
        : (error?.name ?? "Error");
    const known = ["Error", "TypeError", "RangeError", "ReferenceError"];
    const instance = makeErrorInstance(
      this.errorClasses,
      known.includes(className) ? className : "Error",
      error?.message ?? String(error),
      this.captureStack(task),
    );
    return this.throwIntoTask(task, new PawThrown(instance, instance.pawStack));
  }
  throwValue(task, value) {
    const pawStack = this.captureStack(task);
    if (value instanceof PawInstance && value.klass.isErrorClass) {
      if (!value.pawStack || value.pawStack.length === 0) {
        value.pawStack = pawStack;
        value.fields.set(
          "stack",
          formatPawStack(
            value.klass.name,
            value.fields.get("message") ?? "",
            pawStack,
          ),
        );
      }
    }
    return this.throwIntoTask(task, new PawThrown(value, pawStack));
  }
  throwIntoTask(task, thrown) {
    while (task.frames.length > 0) {
      const frame = task.frames[task.frames.length - 1];
      while (frame.handlers.length > 0) {
        const handler = frame.handlers.pop();
        frame.stack.length = Math.min(frame.stack.length, handler.stackLength);
        frame.completions.length = Math.min(
          frame.completions.length,
          handler.completionDepth,
        );
        if (handler.catchIp !== null && handler.catchIp !== undefined) {
          frame.push(thrown.value);
          frame.ip = handler.catchIp;
          return true;
        }
        if (handler.finallyIp !== null && handler.finallyIp !== undefined) {
          frame.completions.push({ type: "throw", thrown });
          frame.ip = handler.finallyIp;
          return true;
        }
      }
      task.frames.pop();
    }
    const runtimeError = new PawRuntimeError(
      describeThrownValue(thrown.value),
      {
        value: thrown.value,
        pawStack: thrown.pawStack,
        name:
          thrown.value instanceof PawInstance
            ? thrown.value.klass.name
            : "PawRuntimeError",
      },
    );
    task.reject(runtimeError);
    return false;
  }
  returnFromFrame(task, value) {
    const frame = task.frames[task.frames.length - 1];
    const finallyHandler = this.popFinallyHandler(frame);
    if (finallyHandler !== null) {
      frame.stack.length = Math.min(
        frame.stack.length,
        finallyHandler.stackLength,
      );
      frame.completions.length = Math.min(
        frame.completions.length,
        finallyHandler.completionDepth,
      );
      frame.completions.push({ type: "return", value });
      frame.ip = finallyHandler.finallyIp;
      return;
    }
    task.frames.pop();
    let result = value;
    if (frame.returnOverride !== undefined) {
      result =
        value instanceof PawInstance ? value : frame.returnOverride;
    }
    if (task.frames.length === 0) {
      task.resolve(result === undefined ? null : result);
      return;
    }
    const caller = task.frames[task.frames.length - 1];
    caller.push(result);
  }
  popFinallyHandler(frame) {
    while (frame.handlers.length > 0) {
      const handler = frame.handlers[frame.handlers.length - 1];
      if (handler.finallyIp !== null && handler.finallyIp !== undefined) {
        frame.handlers.pop();
        return handler;
      }
      frame.handlers.pop();
    }
    return null;
  }
  unwindJump(task, frame, target, handlerDepth, completionDepth) {
    while (frame.handlers.length > handlerDepth) {
      const handler = frame.handlers.pop();
      if (handler.finallyIp !== null && handler.finallyIp !== undefined) {
        frame.stack.length = Math.min(frame.stack.length, handler.stackLength);
        frame.completions.length = Math.min(
          frame.completions.length,
          handler.completionDepth,
        );
        frame.completions.push({
          type: "jump",
          target,
          handlerDepth,
          completionDepth,
        });
        frame.ip = handler.finallyIp;
        return;
      }
    }
    frame.completions.length = Math.min(
      frame.completions.length,
      completionDepth,
    );
    frame.ip = target;
  }
  endFinally(task, frame) {
    const completion = frame.completions.pop() ?? { type: "normal" };
    if (completion.type === "normal") {
      return;
    }
    if (completion.type === "throw") {
      this.throwIntoTask(task, completion.thrown);
      return;
    }
    if (completion.type === "return") {
      this.returnFromFrame(task, completion.value);
      return;
    }
    if (completion.type === "jump") {
      this.unwindJump(
        task,
        frame,
        completion.target,
        completion.handlerDepth,
        completion.completionDepth,
      );
    }
  }
  suspendOnAwait(task, frame, awaited) {
    const awaitTask =
      awaited instanceof PawTask
        ? awaited
        : (() => {
            const wrapped = new PawTask(this.scheduler, "await-value");
            wrapped.state = "fulfilled";
            wrapped.value = awaited === undefined ? null : awaited;
            return wrapped;
          })();
    task.suspended = true;
    awaitTask.addWaiter((settled) => {
      task.suspended = false;
      if (task.state !== "pending") {
        return;
      }
      if (settled.state === "fulfilled") {
        const currentFrame = task.frames[task.frames.length - 1];
        if (currentFrame) {
          currentFrame.push(settled.value);
        }
        this.runTask(task);
      } else {
        const error = settled.error;
        if (error instanceof PawRuntimeError && error.value !== null) {
          const handled = this.throwIntoTask(
            task,
            new PawThrown(error.value, error.pawStack),
          );
          if (handled) {
            this.runTask(task);
          }
        } else {
          const handled = this.handleHostError(task, error);
          if (handled) {
            this.runTask(task);
          }
        }
      }
    });
  }
  dispatch(task, frame, instruction) {
    const operands = instruction.operands;
    switch (instruction.op) {
      case Op.CONST:
        frame.push(frame.chunk.constants[operands[0]]);
        return;
      case Op.NULL:
        frame.push(null);
        return;
      case Op.TRUE:
        frame.push(true);
        return;
      case Op.FALSE:
        frame.push(false);
        return;
      case Op.POP:
        frame.pop();
        return;
      case Op.DUP:
        frame.push(frame.peek());
        return;
      case Op.DUP2: {
        const top = frame.peek();
        const second = frame.peek(1);
        frame.push(second);
        frame.push(top);
        return;
      }
      case Op.LOAD_LOCAL:
        frame.push(frame.cells[operands[0]].value);
        return;
      case Op.STORE_LOCAL:
        frame.cells[operands[0]].value = frame.pop();
        return;
      case Op.LOAD_UPVALUE:
        frame.push(frame.upvalues[operands[0]].value);
        return;
      case Op.STORE_UPVALUE:
        frame.upvalues[operands[0]].value = frame.pop();
        return;
      case Op.LOAD_GLOBAL: {
        const name = operands[0];
        if (!frame.globals.has(name)) {
          throw this.referenceError(task, `unknown identifier '${name}'`);
        }
        frame.push(frame.globals.get(name));
        return;
      }
      case Op.STORE_GLOBAL: {
        const name = operands[0];
        if (!frame.globals.has(name)) {
          throw this.referenceError(
            task,
            `assignment to unknown identifier '${name}'`,
          );
        }
        frame.globals.set(name, frame.pop());
        return;
      }
      case Op.DEFINE_GLOBAL:
        frame.globals.set(operands[0], frame.pop());
        return;
      case Op.LOAD_THIS:
        frame.push(frame.thisValue);
        return;
      case Op.ADD: {
        const right = frame.pop();
        const left = frame.pop();
        frame.push(this.addValues(left, right));
        return;
      }
      case Op.SUB:
      case Op.MUL:
      case Op.DIV:
      case Op.MOD:
      case Op.POW:
      case Op.BIT_AND:
      case Op.BIT_OR:
      case Op.BIT_XOR:
      case Op.SHL:
      case Op.SHR: {
        const right = frame.pop();
        const left = frame.pop();
        frame.push(this.arithmetic(instruction.op, left, right));
        return;
      }
      case Op.NEG:
        frame.push(-Number(frame.pop()));
        return;
      case Op.NOT:
        frame.push(!pawTruthy(frame.pop()));
        return;
      case Op.BIT_NOT:
        frame.push(~Number(frame.pop()));
        return;
      case Op.EQ: {
        const right = frame.pop();
        const left = frame.pop();
        frame.push(pawEquals(left, right));
        return;
      }
      case Op.NEQ: {
        const right = frame.pop();
        const left = frame.pop();
        frame.push(!pawEquals(left, right));
        return;
      }
      case Op.LT:
      case Op.LTE:
      case Op.GT:
      case Op.GTE: {
        const right = frame.pop();
        const left = frame.pop();
        frame.push(this.compare(instruction.op, left, right));
        return;
      }
      case Op.TYPEOF:
        frame.push(pawTypeOf(frame.pop()));
        return;
      case Op.INSTANCEOF: {
        const right = frame.pop();
        const left = frame.pop();
        frame.push(this.instanceOf(left, right));
        return;
      }
      case Op.IN: {
        const right = frame.pop();
        const left = frame.pop();
        frame.push(this.hasKey(right, left));
        return;
      }
      case Op.JUMP:
        frame.ip = operands[0];
        return;
      case Op.JUMP_IF_FALSE:
        if (!pawTruthy(frame.pop())) {
          frame.ip = operands[0];
        }
        return;
      case Op.JUMP_IF_TRUE:
        if (pawTruthy(frame.pop())) {
          frame.ip = operands[0];
        }
        return;
      case Op.JUMP_IF_NOT_NULL: {
        const value = frame.pop();
        if (value !== null && value !== undefined) {
          frame.ip = operands[0];
        }
        return;
      }
      case Op.CALL: {
        const args = this.popArguments(frame, operands[0]);
        const callee = frame.pop();
        this.invoke(task, frame, callee, args, null);
        return;
      }
      case Op.CALL_METHOD: {
        const args = this.popArguments(frame, operands[1]);
        const receiver = frame.pop();
        const method = this.getMember(task, receiver, operands[0]);
        this.invoke(task, frame, method, args, receiver);
        return;
      }
      case Op.NEW: {
        const args = this.popArguments(frame, operands[0]);
        const callee = frame.pop();
        this.construct(task, frame, callee, args);
        return;
      }
      case Op.RETURN: {
        const value = frame.pop();
        this.returnFromFrame(task, value);
        return;
      }
      case Op.MAKE_CLOSURE: {
        const spec = frame.chunk.constants[operands[0]];
        frame.push(this.makeClosure(spec, frame));
        return;
      }
      case Op.MAKE_CLASS: {
        const spec = frame.chunk.constants[operands[0]];
        const superclass = frame.pop();
        frame.push(this.makeClass(task, frame, spec, superclass));
        return;
      }
      case Op.MAKE_ARRAY: {
        const count = operands[0];
        const items = [];
        for (let index = 0; index < count; index += 1) {
          items.unshift(frame.pop());
        }
        frame.push(items);
        return;
      }
      case Op.MAKE_OBJECT: {
        const keys = operands[0] ?? [];
        const object = {};
        for (let index = keys.length - 1; index >= 0; index -= 1) {
          object[keys[index]] = frame.pop();
        }
        frame.push(object);
        return;
      }
      case Op.ARRAY_PUSH: {
        const value = frame.pop();
        const array = frame.peek();
        array.push(value);
        return;
      }
      case Op.SPREAD_ARRAY: {
        const source = frame.pop();
        const array = frame.peek();
        array.push(...iterableItems(source));
        return;
      }
      case Op.OBJECT_SPREAD: {
        const source = frame.pop();
        const target = frame.peek();
        if (source instanceof PawInstance) {
          for (const [key, value] of source.fields) {
            target[key] = value;
          }
        } else if (source && typeof source === "object") {
          Object.assign(target, source);
        }
        return;
      }
      case Op.GET_MEMBER: {
        const object = frame.pop();
        frame.push(this.getMember(task, object, operands[0]));
        return;
      }
      case Op.SET_MEMBER: {
        const value = frame.pop();
        const object = frame.pop();
        this.setMember(task, object, operands[0], value);
        frame.push(value);
        return;
      }
      case Op.GET_INDEX: {
        const index = frame.pop();
        const object = frame.pop();
        frame.push(this.getIndex(task, object, index));
        return;
      }
      case Op.SET_INDEX: {
        const value = frame.pop();
        const index = frame.pop();
        const object = frame.pop();
        this.setIndex(task, object, index, value);
        frame.push(value);
        return;
      }
      case Op.UPDATE_MEMBER: {
        const object = frame.pop();
        const oldValue = this.getMember(task, object, operands[0]);
        const newValue = Number(oldValue) + operands[1];
        this.setMember(task, object, operands[0], newValue);
        frame.push(operands[2] ? newValue : oldValue);
        return;
      }
      case Op.UPDATE_INDEX: {
        const index = frame.pop();
        const object = frame.pop();
        const oldValue = this.getIndex(task, object, index);
        const newValue = Number(oldValue) + operands[0];
        this.setIndex(task, object, index, newValue);
        frame.push(operands[1] ? newValue : oldValue);
        return;
      }
      case Op.ASSIGN_MEMBER_OP: {
        const value = frame.pop();
        const object = frame.pop();
        const oldValue = this.getMember(task, object, operands[0]);
        const result = this.applyBinaryOperator(operands[1], oldValue, value);
        this.setMember(task, object, operands[0], result);
        frame.push(result);
        return;
      }
      case Op.ASSIGN_INDEX_OP: {
        const value = frame.pop();
        const index = frame.pop();
        const object = frame.pop();
        const oldValue = this.getIndex(task, object, index);
        const result = this.applyBinaryOperator(operands[0], oldValue, value);
        this.setIndex(task, object, index, result);
        frame.push(result);
        return;
      }
      case Op.GET_SUPER:
        frame.push(this.getSuper(task, frame, operands[0]));
        return;
      case Op.CALL_SUPER: {
        const args = this.popArguments(frame, operands[0]);
        this.callSuperConstructor(task, frame, args);
        return;
      }
      case Op.INIT_FIELDS:
        this.initFieldsInstruction(task, frame, operands[0]);
        return;
      case Op.AWAIT: {
        const awaited = frame.pop();
        this.suspendOnAwait(task, frame, awaited);
        return;
      }
      case Op.THROW: {
        const value = frame.pop();
        this.throwValue(task, value);
        return;
      }
      case Op.PUSH_HANDLER:
        frame.handlers.push({
          catchIp: operands[0],
          finallyIp: operands[1],
          stackLength: frame.stack.length,
          completionDepth: frame.completions.length,
        });
        return;
      case Op.POP_HANDLER:
        frame.handlers.pop();
        return;
      case Op.ENTER_FINALLY:
        frame.completions.push({ type: "normal" });
        return;
      case Op.END_FINALLY:
        this.endFinally(task, frame);
        return;
      case Op.UNWIND_JUMP:
        this.unwindJump(task, frame, operands[0], operands[1], operands[2]);
        return;
      case Op.EXPORT: {
        const value = frame.pop();
        if (frame.exports) {
          frame.exports[operands[0]] = value;
        }
        return;
      }
      case Op.IMPORT_BIND:
        this.importBind(task, frame, operands);
        return;
      case Op.STORE_RESULT:
        frame.pop();
        return;
      case Op.BUILD_STRING: {
        const count = operands[0];
        const parts = [];
        for (let index = 0; index < count; index += 1) {
          parts.unshift(pawToString(frame.pop(), this.callValue));
        }
        frame.push(parts.join(""));
        return;
      }
      case Op.TO_STRING:
        frame.push(pawToString(frame.pop(), this.callValue));
        return;
      case Op.ITER_INIT: {
        const iterable = frame.pop();
        frame.push(new PawIterator(iterableItems(iterable)));
        return;
      }
      case Op.KEYS_INIT: {
        const object = frame.pop();
        frame.push(new PawIterator(objectKeysOf(object)));
        return;
      }
      case Op.ITER_NEXT: {
        const iterator = frame.peek();
        const next = iterator.next();
        if (next.done) {
          frame.pop();
          frame.ip = operands[0];
        } else {
          frame.push(next.value);
        }
        return;
      }
      case Op.ASSERT_CALLABLE: {
        const value = frame.peek();
        if (
          !(value instanceof PawFunction) &&
          !(value instanceof PawBoundMethod) &&
          typeof value !== "function"
        ) {
          throw new PawRuntimeError("value is not callable");
        }
        return;
      }
      default:
        throw new PawRuntimeError(`unknown opcode ${instruction.op}`);
    }
  }
  popArguments(frame, operand) {
    if (operand === "spread") {
      const array = frame.pop();
      return [...array];
    }
    const args = [];
    for (let index = 0; index < operand; index += 1) {
      args.unshift(frame.pop());
    }
    return args;
  }
  invoke(task, frame, callee, args, thisArg) {
    if (callee instanceof PawBoundMethod) {
      this.invokeFunction(task, callee.fn, args, callee.receiver, callee.homeClass);
      return;
    }
    if (callee instanceof PawFunction) {
      this.invokeFunction(task, callee, args, thisArg, callee.homeClass);
      return;
    }
    if (callee instanceof PawClass) {
      if (callee.isErrorClass) {
        this.construct(task, frame, callee, args);
        return;
      }
      throw new PawRuntimeError(
        `class ${callee.name} must be constructed with new`,
      );
    }
    if (typeof callee === "function") {
      const result = callee.apply(thisArg, args);
      frame.push(result === undefined ? null : result);
      return;
    }
    throw new PawRuntimeError(
      `value ${pawToString(callee, this.callValue)} is not callable`,
    );
  }
  invokeFunction(task, fn, args, thisValue, homeClass) {
    if (fn.isAsync) {
      const asyncTask = this.startAsyncFunction(fn, args, thisValue, homeClass);
      const caller = task.frames[task.frames.length - 1];
      caller.push(asyncTask);
      return;
    }
    if (task.frames.length >= this.maxFrames) {
      throw new PawRuntimeError("maximum call stack depth exceeded");
    }
    task.frames.push(this.makeFrame(fn, args, thisValue, homeClass));
  }
  construct(task, frame, callee, args) {
    if (!(callee instanceof PawClass)) {
      throw new PawRuntimeError(
        `value ${pawToString(callee, this.callValue)} is not a class`,
      );
    }
    const instance = new PawInstance(callee);
    if (callee.isErrorClass && !callee.constructorFn) {
      this.initializeFields(callee, instance);
      instance.fields.set("message", args[0] ?? "");
      instance.fields.set("name", callee.name);
      instance.fields.set("stack", `${callee.name}: ${args[0] ?? ""}`);
      frame.push(instance);
      return;
    }
    if (callee.constructorFn) {
      const ctorFrame = this.makeFrame(
        callee.constructorFn,
        args,
        instance,
        callee,
      );
      ctorFrame.returnOverride = instance;
      task.frames.push(ctorFrame);
      return;
    }
    this.initializeInstanceChain(callee, instance, args);
    frame.push(instance);
  }
  makeClass(task, frame, spec, superclass) {
    if (superclass !== null && !(superclass instanceof PawClass)) {
      throw new PawRuntimeError(
        `class ${spec.name} extends a non-class value`,
      );
    }
    const klass = new PawClass(spec.name, superclass);
    klass.isErrorClass = superclass?.isErrorClass ?? false;
    for (const method of spec.methods) {
      const fn = this.makeClosure(method, frame);
      fn.homeClass = klass;
      if (method.isStatic) {
        klass.staticMethods.set(method.name, fn);
      } else {
        klass.methods.set(method.name, fn);
      }
    }
    if (spec.constructor) {
      const ctor = this.makeClosure(spec.constructor, frame);
      ctor.homeClass = klass;
      klass.constructorFn = ctor;
    }
    klass.fields = spec.fields.map((field) => ({
      name: field.name,
      initFn: this.makeClosure(
        { chunk: field.initChunk, upvalues: field.upvalues },
        frame,
      ),
    }));
    for (const field of klass.fields) {
      field.initFn.homeClass = klass;
    }
    klass.staticFieldSpecs = spec.staticFields.map((field) => ({
      name: field.name,
      initFn: this.makeClosure(
        { chunk: field.initChunk, upvalues: field.upvalues },
        frame,
      ),
    }));
    for (const field of klass.staticFieldSpecs) {
      field.initFn.homeClass = klass;
    }
    return klass;
  }
  initFieldsInstruction(task, frame, mode) {
    if (mode === "static") {
      const klass = frame.peek();
      this.initializeStaticFields(klass);
      return;
    }
    const klass = frame.homeClass;
    if (!klass) {
      throw new PawRuntimeError("field initialization outside a class");
    }
    this.initializeFields(klass, frame.thisValue);
  }
  getSuper(task, frame, property) {
    const home = frame.homeClass;
    if (!home || !home.superclass) {
      throw new PawRuntimeError("super used without a superclass");
    }
    if (frame.thisValue instanceof PawClass) {
      const found = home.superclass.lookupStatic(property);
      if (!found) {
        return null;
      }
      if (found.kind === "field") {
        return found.value;
      }
      return new PawBoundMethod(frame.thisValue, found.fn, found.owner);
    }
    const found = home.superclass.lookupMethod(property);
    if (found) {
      return new PawBoundMethod(frame.thisValue, found.fn, found.owner);
    }
    if (frame.thisValue instanceof PawInstance && frame.thisValue.fields.has(property)) {
      return frame.thisValue.fields.get(property);
    }
    return null;
  }
  callSuperConstructor(task, frame, args) {
    const home = frame.homeClass;
    if (!home || !home.superclass) {
      frame.push(frame.thisValue);
      return;
    }
    const superclass = home.superclass;
    if (superclass.isErrorClass && !superclass.constructorFn) {
      if (frame.thisValue instanceof PawInstance) {
        this.initializeFields(superclass, frame.thisValue);
        frame.thisValue.fields.set("message", args[0] ?? "");
        frame.thisValue.fields.set("name", frame.thisValue.klass.name);
      }
      frame.push(frame.thisValue);
      return;
    }
    if (superclass.constructorFn) {
      const ctorFrame = this.makeFrame(
        superclass.constructorFn,
        args,
        frame.thisValue,
        superclass,
      );
      ctorFrame.returnOverride = frame.thisValue;
      task.frames.push(ctorFrame);
      return;
    }
    this.initializeInstanceChain(superclass, frame.thisValue, args);
    frame.push(frame.thisValue);
  }
  referenceError(task, message) {
    const instance = makeErrorInstance(
      this.errorClasses,
      "ReferenceError",
      message,
      this.captureStack(task),
    );
    return new PawThrown(instance, instance.pawStack);
  }
  addValues(left, right) {
    if (typeof left === "string" || typeof right === "string") {
      return (
        pawToString(left, this.callValue) + pawToString(right, this.callValue)
      );
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      return [...left, ...right];
    }
    return Number(left) + Number(right);
  }
  arithmetic(op, left, right) {
    const a = Number(left);
    const b = Number(right);
    switch (op) {
      case Op.SUB:
        return a - b;
      case Op.MUL:
        return a * b;
      case Op.DIV:
        return a / b;
      case Op.MOD:
        return a % b;
      case Op.POW:
        return a ** b;
      case Op.BIT_AND:
        return a & b;
      case Op.BIT_OR:
        return a | b;
      case Op.BIT_XOR:
        return a ^ b;
      case Op.SHL:
        return a << b;
      case Op.SHR:
        return a >> b;
      default:
        throw new PawRuntimeError(`unknown arithmetic opcode ${op}`);
    }
  }
  applyBinaryOperator(op, left, right) {
    switch (op) {
      case "&&":
        return pawTruthy(left) ? right : left;
      case "||":
        return pawTruthy(left) ? left : right;
      case "??":
        return left === null || left === undefined ? right : left;
      case "+":
        return this.addValues(left, right);
      case "-":
        return Number(left) - Number(right);
      case "*":
        return Number(left) * Number(right);
      case "/":
        return Number(left) / Number(right);
      case "%":
        return Number(left) % Number(right);
      case "**":
        return Number(left) ** Number(right);
      case "&":
        return Number(left) & Number(right);
      case "|":
        return Number(left) | Number(right);
      case "^":
        return Number(left) ^ Number(right);
      case "<<":
        return Number(left) << Number(right);
      case ">>":
        return Number(left) >> Number(right);
      default:
        throw new PawRuntimeError(`unknown binary operator ${op}`);
    }
  }
  compare(op, left, right) {
    switch (op) {
      case Op.LT:
        return left < right;
      case Op.LTE:
        return left <= right;
      case Op.GT:
        return left > right;
      case Op.GTE:
        return left >= right;
      default:
        throw new PawRuntimeError(`unknown comparison opcode ${op}`);
    }
  }
  instanceOf(left, right) {
    if (!(right instanceof PawClass)) {
      throw new PawRuntimeError("right side of instanceof must be a class");
    }
    if (left instanceof PawInstance) {
      return left.klass.isSubclassOf(right);
    }
    return false;
  }
  hasKey(object, key) {
    if (object instanceof PawInstance) {
      return object.fields.has(String(key));
    }
    if (Array.isArray(object)) {
      return Number.isInteger(Number(key)) && Number(key) >= 0 && Number(key) < object.length;
    }
    if (object && typeof object === "object") {
      return String(key) in object;
    }
    return false;
  }
  getMember(task, object, property) {
    if (object === null || object === undefined) {
      throw this.typeError(task, `cannot read '${property}' of null`);
    }
    if (object instanceof PawInstance) {
      if (object.fields.has(property)) {
        return object.fields.get(property);
      }
      const method = object.klass.lookupMethod(property);
      if (method) {
        return new PawBoundMethod(object, method.fn, method.owner);
      }
      const staticMember = object.klass.lookupStatic(property);
      if (staticMember) {
        if (staticMember.kind === "field") {
          return staticMember.value;
        }
        return new PawBoundMethod(object.klass, staticMember.fn, staticMember.owner);
      }
      return null;
    }
    if (object instanceof PawClass) {
      if (property === "name") {
        return object.name;
      }
      const staticMember = object.lookupStatic(property);
      if (staticMember) {
        if (staticMember.kind === "field") {
          return staticMember.value;
        }
        return new PawBoundMethod(object, staticMember.fn, staticMember.owner);
      }
      return null;
    }
    if (Array.isArray(object)) {
      const result = arrayMethod(object, property, this.callValue);
      return result === undefined ? null : result;
    }
    if (typeof object === "string") {
      const result = stringMethod(object, property, this.callValue);
      return result === undefined ? null : result;
    }
    if (typeof object === "number") {
      const result = numberMethod(object, property);
      return result === undefined ? null : result;
    }
    if (object instanceof PawTask) {
      const result = taskMethod(object, property, this.callValue, this.scheduler);
      return result === undefined ? null : result;
    }
    if (object instanceof PawFunction || object instanceof PawBoundMethod) {
      if (property === "name") {
        return object.name;
      }
      return null;
    }
    if (typeof object === "object" || typeof object === "function") {
      const value = object[property];
      return value === undefined ? null : value;
    }
    return null;
  }
  setMember(task, object, property, value) {
    if (object === null || object === undefined) {
      throw this.typeError(task, `cannot set '${property}' of null`);
    }
    if (object instanceof PawInstance) {
      object.fields.set(property, value);
      return;
    }
    if (object instanceof PawClass) {
      object.staticFields.set(property, value);
      return;
    }
    if (Array.isArray(object) && property === "length") {
      object.length = value;
      return;
    }
    if (typeof object === "object" || typeof object === "function") {
      object[property] = value;
      return;
    }
    throw this.typeError(task, `cannot set '${property}' on ${pawTypeOf(object)}`);
  }
  getIndex(task, object, index) {
    if (object === null || object === undefined) {
      throw this.typeError(task, "cannot index null");
    }
    if (Array.isArray(object) || typeof object === "string") {
      const value = object[index];
      return value === undefined ? null : value;
    }
    if (object instanceof PawInstance) {
      return this.getMember(task, object, String(index));
    }
    if (typeof object === "object") {
      const value = object[index];
      return value === undefined ? null : value;
    }
    return null;
  }
  setIndex(task, object, index, value) {
    if (object === null || object === undefined) {
      throw this.typeError(task, "cannot index null");
    }
    if (Array.isArray(object)) {
      object[index] = value;
      return;
    }
    if (object instanceof PawInstance) {
      this.setMember(task, object, String(index), value);
      return;
    }
    if (typeof object === "object") {
      object[index] = value;
      return;
    }
    throw this.typeError(task, `cannot index ${pawTypeOf(object)}`);
  }
  typeError(task, message) {
    const instance = makeErrorInstance(
      this.errorClasses,
      "TypeError",
      message,
      this.captureStack(task),
    );
    return new PawThrown(instance, instance.pawStack);
  }
  importBind(task, frame, operands) {
    const [slot, imported, source] = operands;
    const imports = frame.imports ?? new Map();
    if (!imports.has(source)) {
      throw this.referenceError(task, `module '${source}' was not provided`);
    }
    const moduleExports = imports.get(source);
    if (imported === "*") {
      frame.cells[slot].value = moduleExports;
      return;
    }
    if (!(imported in moduleExports)) {
      throw this.referenceError(
        task,
        `module '${source}' has no export '${imported}'`,
      );
    }
    frame.cells[slot].value = moduleExports[imported];
  }
}
export { errorValue };
