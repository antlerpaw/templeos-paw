import { OPCODES, compileExpression, compileMethod } from './bytecode.mjs';
import {
  assignVariable, basicNew, createEnvironment, dispatchSignal, lookupMethod, makeException,
  printValue, resolveVariable,
} from './classes.mjs';
import {
  ArgumentError, ReturnSignal, STSignal, VMError, wrapPrimitiveError,
} from './errors.mjs';
import { cloneLiteralValue, makeContext, makeHome } from './interpreter.mjs';
import { STBlock, internSymbol, normalizeNil } from './values.mjs';
export class VMFrame {
  constructor(options) {
    this.code = options.code;
    this.env = options.env;
    this.selfValue = options.selfValue;
    this.definingClass = options.definingClass ?? null;
    this.home = options.home ?? null;
    this.stack = [];
    this.pc = 0;
    this.selector = options.selector ?? null;
    this.isBlock = options.isBlock ?? false;
  }
  push(value) {
    this.stack.push(normalizeNil(value));
    return value;
  }
  pop() {
    if (this.stack.length === 0) {
      throw new VMError(`Stack underflow in ${this.selector ?? this.code.kind}`, this.pc);
    }
    return this.stack.pop();
  }
  peek() {
    if (this.stack.length === 0) {
      throw new VMError(`Stack underflow on peek in ${this.selector ?? this.code.kind}`, this.pc);
    }
    return this.stack[this.stack.length - 1];
  }
  get depth() {
    return this.stack.length;
  }
  describe() {
    return `${this.selector ?? this.code.kind} pc=${this.pc} depth=${this.stack.length}`;
  }
}
export class BytecodeVM {
  constructor(system) {
    this.system = system;
    this.ctx = makeContext(system, this);
    this.frames = [];
    this.instructionCount = 0;
  }
  evaluateSequence(sequence) {
    const code = compileExpression(sequence);
    return this.evaluateCode(code);
  }
  evaluateCode(code, selfValue = null, definingClass = null) {
    const home = makeHome(code.selector ?? 'evaluate');
    const env = createEnvironment(null, selfValue, definingClass, home);
    for (const temp of code.temps) {
      env.vars.set(temp, null);
    }
    const frame = new VMFrame({
      code,
      env,
      selfValue,
      definingClass,
      home,
      selector: code.selector,
    });
    try {
      return normalizeNil(this.runFrame(frame));
    } catch (error) {
      if (error instanceof ReturnSignal && error.home === home) {
        return normalizeNil(error.value);
      }
      throw error;
    } finally {
      home.active = false;
    }
  }
  runFrame(frame) {
    this.frames.push(frame);
    try {
      return this.executeFrame(frame);
    } finally {
      this.frames.pop();
    }
  }
  executeFrame(frame) {
    const { code } = frame;
    while (frame.pc < code.instructions.length) {
      const instruction = code.instructions[frame.pc];
      const currentPc = frame.pc;
      frame.pc += 1;
      this.instructionCount += 1;
      switch (instruction.op) {
        case OPCODES.PUSH_LITERAL:
          frame.push(this.materializeLiteral(code.literals[instruction.arg]));
          break;
        case OPCODES.PUSH_SELF:
          frame.push(frame.selfValue);
          break;
        case OPCODES.PUSH_NIL:
          frame.push(null);
          break;
        case OPCODES.PUSH_TRUE:
          frame.push(true);
          break;
        case OPCODES.PUSH_FALSE:
          frame.push(false);
          break;
        case OPCODES.PUSH_VAR:
          frame.push(resolveVariable(this.system, frame.env, instruction.arg, instruction.position));
          break;
        case OPCODES.STORE_VAR:
          assignVariable(this.system, frame.env, instruction.arg, frame.peek(), instruction.position);
          break;
        case OPCODES.POP:
          frame.pop();
          break;
        case OPCODES.DUP:
          frame.push(frame.peek());
          break;
        case OPCODES.SEND: {
          const args = this.popArguments(frame, instruction.argc);
          const receiver = frame.pop();
          frame.push(this.send(receiver, instruction.arg, args));
          break;
        }
        case OPCODES.SEND_SUPER: {
          const args = this.popArguments(frame, instruction.argc);
          const receiver = frame.pop();
          frame.push(this.sendSuper(receiver, instruction.arg, args, frame.definingClass));
          break;
        }
        case OPCODES.MAKE_BLOCK:
          frame.push(this.makeBlock(code.literals[instruction.arg], frame));
          break;
        case OPCODES.MAKE_ARRAY: {
          const elements = this.popArguments(frame, instruction.arg);
          frame.push(elements);
          break;
        }
        case OPCODES.MAKE_BYTE_ARRAY: {
          const byteArray = basicNew(this.system, 'ByteArray');
          byteArray.native = { bytes: [...instruction.arg] };
          frame.push(byteArray);
          break;
        }
        case OPCODES.RETURN: {
          const value = frame.pop();
          const home = frame.home;
          if (!home || !home.active) {
            const exception = makeException(
              this.system,
              'BlockCannotReturn',
              'Block cannot return from a method that has already returned',
            );
            return dispatchSignal(this.system, exception);
          }
          throw new ReturnSignal(home, normalizeNil(value));
        }
        case OPCODES.RETURN_SELF:
          return frame.selfValue;
        case OPCODES.RETURN_LOCAL:
          return frame.stack.length > 0 ? normalizeNil(frame.pop()) : null;
        case OPCODES.JUMP:
          frame.pc = instruction.arg;
          break;
        case OPCODES.JUMP_IF_FALSE: {
          const value = frame.pop();
          if (value === false) frame.pc = instruction.arg;
          else if (value !== true) throw new VMError('JUMP_IF_FALSE expects a Boolean', currentPc);
          break;
        }
        case OPCODES.JUMP_IF_TRUE: {
          const value = frame.pop();
          if (value === true) frame.pc = instruction.arg;
          else if (value !== false) throw new VMError('JUMP_IF_TRUE expects a Boolean', currentPc);
          break;
        }
        default:
          throw new VMError(`Unknown opcode ${instruction.op}`, currentPc);
      }
    }
    throw new VMError(`Fell off end of code for ${frame.selector ?? code.kind}`, frame.pc);
  }
  popArguments(frame, count) {
    const args = [];
    for (let index = 0; index < count; index += 1) {
      args.unshift(frame.pop());
    }
    return args;
  }
  materializeLiteral(literal) {
    if (literal && literal.type === 'ArrayLiteral') {
      return cloneLiteralValue(this.system, literal);
    }
    if (literal && literal.type === 'ByteArrayLiteral') {
      return cloneLiteralValue(this.system, literal);
    }
    return literal;
  }
  makeBlock(code, frame) {
    const capturedEnv = frame.env;
    const selfValue = frame.selfValue;
    const definingClass = frame.definingClass;
    const home = frame.home;
    const block = new STBlock({
      params: [...code.params],
      temps: [...code.temps],
      body: null,
      env: capturedEnv,
      home,
      definingClass,
      code,
    });
    block.invoke = (args) => {
      const env = createEnvironment(capturedEnv, selfValue, definingClass, home);
      code.params.forEach((param, index) => {
        env.vars.set(param, normalizeNil(args[index]));
      });
      for (const temp of code.temps) {
        if (!env.vars.has(temp)) env.vars.set(temp, null);
      }
      const blockFrame = new VMFrame({
        code,
        env,
        selfValue,
        definingClass,
        home,
        isBlock: true,
      });
      return normalizeNil(this.runFrame(blockFrame));
    };
    return block;
  }
  send(receiver, selector, args = []) {
    return this.performSend(receiver, selector, args, null);
  }
  sendSuper(receiver, selector, args, definingClass) {
    const startClass = definingClass ? definingClass.superclass : null;
    if (!startClass) {
      return this.messageNotUnderstood(receiver, selector, args);
    }
    return this.performSend(receiver, selector, args, startClass);
  }
  performSend(receiver, selector, args, startClass) {
    this.system.sendCount += 1;
    const found = lookupMethod(this.system, receiver, selector, startClass);
    if (!found) {
      return this.messageNotUnderstood(receiver, selector, args);
    }
    return this.invokeMethod(receiver, found.method, found.definingClass, args);
  }
  invokeMethod(receiver, method, definingClass, args) {
    if (args.length !== method.params.length) {
      throw new ArgumentError(
        `Selector ${method.selector} expects ${method.params.length} argument(s), got ${args.length}`,
        method.selector,
      );
    }
    if (method.kind === 'primitive') {
      try {
        return normalizeNil(method.fn(this.ctx, receiver, args));
      } catch (error) {
        throw wrapPrimitiveError(error, method.selector);
      }
    }
    if (!method.bytecode) {
      method.bytecode = compileMethod({
        selector: method.selector,
        params: method.params,
        temps: method.temps,
        body: method.body,
        source: method.source,
      });
    }
    const home = makeHome(method.selector);
    const env = createEnvironment(null, receiver, definingClass, home);
    method.params.forEach((param, index) => {
      env.vars.set(param, normalizeNil(args[index]));
    });
    for (const temp of method.temps) {
      env.vars.set(temp, null);
    }
    const frame = new VMFrame({
      code: method.bytecode,
      env,
      selfValue: receiver,
      definingClass,
      home,
      selector: method.selector,
    });
    try {
      return normalizeNil(this.runFrame(frame));
    } catch (error) {
      if (error instanceof ReturnSignal && error.home === home) {
        return normalizeNil(error.value);
      }
      throw error;
    } finally {
      home.active = false;
    }
  }
  messageNotUnderstood(receiver, selector, args) {
    if (selector !== 'doesNotUnderstand:') {
      const handler = lookupMethod(this.system, receiver, 'doesNotUnderstand:');
      if (handler && handler.definingClass.name !== 'Object') {
        const message = basicNew(this.system, 'Message');
        message.native = { selector: internSymbol(selector), arguments: [...args] };
        message.setSlot('selector', internSymbol(selector));
        message.setSlot('arguments', [...args]);
        return this.invokeMethod(receiver, handler.method, handler.definingClass, [message]);
      }
    }
    const description = printValue(this.system, receiver);
    const exception = makeException(
      this.system,
      'MessageNotUnderstood',
      `${description} does not understand #${selector}`,
    );
    exception.native.selector = internSymbol(selector);
    exception.native.receiver = receiver;
    exception.native.arguments = [...args];
    return dispatchSignal(this.system, exception);
  }
  stackTrace() {
    return this.frames.map((frame) => frame.describe());
  }
  resetCounters() {
    this.instructionCount = 0;
    return this;
  }
}
export function createVM(system) {
  return new BytecodeVM(system);
}
export function evaluateWithVM(system, sequence) {
  return new BytecodeVM(system).evaluateSequence(sequence);
}
