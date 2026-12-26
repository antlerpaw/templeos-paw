// Baseline stack VM: deliberately naive interpreter.
// - dispatch: switch on the opcode *name* string of an instruction object
// - operands: read out of the instruction object every step
// - stack: JS array push/pop, frames allocated per call
// - globals / properties / functions: looked up by name on every access
// This is the honest "before" picture the optimized VM is measured against.

import { VMError, truthy, typeNameOf, valuesEqual } from './opcodes.mjs';
import { validateProgram } from './assembler.mjs';

export class BaselineVM {
  constructor(program, options = {}) {
    validateProgram(program);
    this.program = program;
    this.constants = program.constants;
    this.globals = { ...(options.globals || {}) };
    this.maxSteps = options.maxSteps || 0;
    this.profiler = options.profiler || null;
    this.steps = 0;
    this.calls = 0;
    this.maxFrameDepth = 0;
    this.functionByName = {};
    for (const fn of program.functions) {
      this.functionByName[fn.name] = fn;
    }
  }

  setGlobal(name, value) {
    this.globals[name] = value;
    return this;
  }

  getGlobal(name) {
    return this.globals[name];
  }

  hasGlobal(name) {
    return Object.prototype.hasOwnProperty.call(this.globals, name);
  }

  resetStats() {
    this.steps = 0;
    this.calls = 0;
    this.maxFrameDepth = 0;
  }

  stats() {
    return {
      steps: this.steps,
      calls: this.calls,
      maxFrameDepth: this.maxFrameDepth,
      globals: Object.keys(this.globals).length,
    };
  }

  makeFrame(fn, args) {
    const locals = new Array(fn.localCount).fill(null);
    for (let i = 0; i < args.length; i++) {
      locals[i] = args[i];
    }
    return { fn, name: fn.name, pc: 0, locals, stack: [] };
  }

  run(entryName = null, args = []) {
    const entryFn = entryName === null
      ? this.program.functions[this.program.entry]
      : this.functionByName[entryName];
    if (!entryFn) {
      throw new VMError(`baseline: unknown entry function ${entryName}`);
    }
    if (args.length !== entryFn.arity) {
      throw new VMError(
        `baseline: ${entryFn.name} takes ${entryFn.arity} args, got ${args.length}`,
      );
    }
    const frames = [this.makeFrame(entryFn, args)];
    this.calls++;
    const constants = this.constants;
    const globals = this.globals;
    const profiler = this.profiler;

    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frames.length > this.maxFrameDepth) {
        this.maxFrameDepth = frames.length;
      }
      const instr = frame.fn.code[frame.pc];
      if (instr === undefined) {
        throw new VMError('baseline: pc out of range', {
          functionName: frame.name,
          pc: frame.pc,
        });
      }
      this.steps++;
      if (this.maxSteps > 0 && this.steps > this.maxSteps) {
        throw new VMError(`baseline: step limit ${this.maxSteps} exceeded`, {
          functionName: frame.name,
          pc: frame.pc,
          op: instr.op,
        });
      }
      if (profiler) {
        profiler.record(instr.op, frame.name, frame.pc);
      }
      const stack = frame.stack;
      frame.pc++;

      switch (instr.op) {
        case 'CONST':
          stack.push(constants[instr.a]);
          break;
        case 'PUSH_NULL':
          stack.push(null);
          break;
        case 'PUSH_TRUE':
          stack.push(true);
          break;
        case 'PUSH_FALSE':
          stack.push(false);
          break;
        case 'LOAD_LOCAL':
          stack.push(frame.locals[instr.a]);
          break;
        case 'STORE_LOCAL':
          frame.locals[instr.a] = stack.pop();
          break;
        case 'LOAD_GLOBAL': {
          const name = constants[instr.a];
          if (!Object.prototype.hasOwnProperty.call(globals, name)) {
            throw new VMError(`baseline: undefined global ${name}`, {
              functionName: frame.name,
              pc: frame.pc - 1,
              op: instr.op,
            });
          }
          stack.push(globals[name]);
          break;
        }
        case 'STORE_GLOBAL':
          globals[constants[instr.a]] = stack.pop();
          break;
        case 'LOAD_PROP': {
          const obj = stack.pop();
          if (obj === null || obj === undefined) {
            throw new VMError(`baseline: property access on ${obj}`, {
              functionName: frame.name,
              pc: frame.pc - 1,
              op: instr.op,
            });
          }
          stack.push(obj[constants[instr.a]]);
          break;
        }
        case 'STORE_PROP': {
          const value = stack.pop();
          const obj = stack.pop();
          if (obj === null || obj === undefined) {
            throw new VMError(`baseline: property store on ${obj}`, {
              functionName: frame.name,
              pc: frame.pc - 1,
              op: instr.op,
            });
          }
          obj[constants[instr.a]] = value;
          break;
        }
        case 'ADD': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a + b);
          break;
        }
        case 'SUB': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a - b);
          break;
        }
        case 'MUL': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a * b);
          break;
        }
        case 'DIV': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a / b);
          break;
        }
        case 'MOD': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a % b);
          break;
        }
        case 'NEG':
          stack.push(-stack.pop());
          break;
        case 'NOT':
          stack.push(!truthy(stack.pop()));
          break;
        case 'EQ': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(valuesEqual(a, b));
          break;
        }
        case 'NE': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(!valuesEqual(a, b));
          break;
        }
        case 'LT': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a < b);
          break;
        }
        case 'LE': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a <= b);
          break;
        }
        case 'GT': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a > b);
          break;
        }
        case 'GE': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a >= b);
          break;
        }
        case 'JUMP':
          frame.pc = instr.a;
          break;
        case 'JUMP_IF_FALSE':
          if (!truthy(stack.pop())) {
            frame.pc = instr.a;
          }
          break;
        case 'JUMP_IF_TRUE':
          if (truthy(stack.pop())) {
            frame.pc = instr.a;
          }
          break;
        case 'CALL': {
          const callee = this.functionByName[instr.name];
          if (!callee) {
            throw new VMError(`baseline: unknown function ${instr.name}`, {
              functionName: frame.name,
              pc: frame.pc - 1,
              op: instr.op,
            });
          }
          const callArgs = stack.splice(stack.length - instr.b, instr.b);
          frames.push(this.makeFrame(callee, callArgs));
          this.calls++;
          break;
        }
        case 'CALL_NATIVE': {
          const name = constants[instr.a];
          const native = globals[name];
          if (typeof native !== 'function') {
            throw new VMError(`baseline: native ${name} is not a function`, {
              functionName: frame.name,
              pc: frame.pc - 1,
              op: instr.op,
            });
          }
          const callArgs = stack.splice(stack.length - instr.b, instr.b);
          const result = native(...callArgs);
          stack.push(result === undefined ? null : result);
          break;
        }
        case 'RETURN': {
          const value = stack.pop();
          frames.pop();
          if (frames.length === 0) {
            return value === undefined ? null : value;
          }
          frames[frames.length - 1].stack.push(value);
          break;
        }
        case 'POP':
          stack.pop();
          break;
        case 'DUP':
          stack.push(stack[stack.length - 1]);
          break;
        case 'SWAP': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(b);
          stack.push(a);
          break;
        }
        case 'NEW_OBJ':
          stack.push({});
          break;
        case 'NEW_ARRAY': {
          const items = stack.splice(stack.length - instr.a, instr.a);
          stack.push(items);
          break;
        }
        case 'LOAD_INDEX': {
          const index = stack.pop();
          const obj = stack.pop();
          stack.push(obj[index]);
          break;
        }
        case 'STORE_INDEX': {
          const value = stack.pop();
          const index = stack.pop();
          const obj = stack.pop();
          obj[index] = value;
          break;
        }
        case 'LEN': {
          const value = stack.pop();
          if (typeof value !== 'string' && !Array.isArray(value)) {
            throw new VMError(`baseline: LEN on ${typeNameOf(value)}`, {
              functionName: frame.name,
              pc: frame.pc - 1,
              op: instr.op,
            });
          }
          stack.push(value.length);
          break;
        }
        case 'BIT_AND': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a & b);
          break;
        }
        case 'BIT_OR': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a | b);
          break;
        }
        case 'BIT_XOR': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a ^ b);
          break;
        }
        case 'SHL': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a << b);
          break;
        }
        case 'SHR': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(a >> b);
          break;
        }
        case 'BIT_NOT':
          stack.push(~stack.pop());
          break;
        case 'AND': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(truthy(a) && truthy(b));
          break;
        }
        case 'OR': {
          const b = stack.pop();
          const a = stack.pop();
          stack.push(truthy(a) || truthy(b));
          break;
        }
        case 'TYPEOF':
          stack.push(typeNameOf(stack.pop()));
          break;
        case 'IS_NULL':
          stack.push(stack.pop() === null);
          break;
        case 'NOP':
          break;
        case 'HALT':
          return stack.length > 0 ? stack.pop() : null;
        default:
          throw new VMError(`baseline: unimplemented opcode ${instr.op}`, {
            functionName: frame.name,
            pc: frame.pc - 1,
            op: instr.op,
          });
      }
    }
    return null;
  }
}

export function runBaseline(program, options = {}) {
  const vm = new BaselineVM(program, options);
  const value = vm.run(options.entry || null, options.args || []);
  return { value, vm, stats: vm.stats() };
}
