// Stack VM for the bytecode subset. Frames are explicit objects on a JS
// array, tail calls reuse the current frame, closures capture the boxed
// environment vector. Simple primitives are callable; control primitives
// (call/cc, dynamic-wind, ...) are outside the subset and rejected, which
// is exactly what the differential tests document.
import {
  intern, NIL, arrayToList, listToArray, Primitive, Closure, ContinuationProc,
  SchemeError, VOID, Values, singleValue, valuesToArray, writeDatum, Vector,
  SchemeString, charOf,
} from "./values.mjs";
import { Op, Code, compileProgram } from "./bytecode.mjs";
import { parseAll } from "./reader.mjs";
export class VMClosure {
  constructor(code, env) {
    this.tag = "vm-closure";
    this.code = code;
    this.env = env;
  }
}
export class VMError extends SchemeError {
  constructor(message, irritants = []) {
    super(`vm: ${message}`, irritants);
    this.kind = "vm";
  }
}
class Frame {
  constructor(code, env) {
    this.code = code;
    this.env = env;
    this.pc = 0;
    this.stack = [];
  }
}
export class VM {
  constructor(interp, opts = {}) {
    this.interp = interp;
    this.maxSteps = opts.maxSteps || 0;
    this.steps = 0;
    this.maxFrames = 0;
    this.trace = opts.trace === true;
    this.traceLog = [];
  }
  run(code) {
    return this.runFrames([new Frame(code, [])]);
  }
  runClosure(closure, args) {
    this.checkArity(closure.code, args);
    const env = closure.env.slice();
    for (let i = 0; i < closure.code.params; i++) {
      env.push({ value: args[i] });
    }
    if (closure.code.rest) {
      env.push({ value: arrayToList(args.slice(closure.code.params)) });
    }
    return this.runFrames([new Frame(closure.code, env)]);
  }
  callSync(proc, args) {
    if (proc instanceof VMClosure) {
      return this.runClosure(proc, args);
    }
    const outcome = this.callValue(proc, args, [new Frame(new Code("sync"), [])], false);
    if (outcome === undefined) {
      throw new VMError("procedure escaped synchronous VM call", [proc]);
    }
    return outcome;
  }
  runFrames(frames) {
    let result = VOID;
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frame.pc >= frame.code.instrs.length) {
        result = frame.stack.length > 0 ? frame.stack.pop() : VOID;
        frames.pop();
        if (frames.length > 0) {
          frames[frames.length - 1].stack.push(result);
        }
        continue;
      }
      const instr = frame.code.instrs[frame.pc++];
      if (this.maxSteps > 0 && ++this.steps > this.maxSteps) {
        throw new VMError(`step limit exceeded (${this.maxSteps})`);
      }
      if (this.trace) {
        this.traceLog.push(`${frame.code.name}:${frame.pc - 1} ${instr.op} ${instr.arg ?? ""}`);
      }
      switch (instr.op) {
        case Op.CONST: {
          const constant = frame.code.consts[instr.arg];
          if (constant instanceof Vector) {
            frame.stack.push(new Vector(constant.items.slice()));
          } else if (constant !== null && typeof constant === "object" &&
                     constant.bytes instanceof Uint8Array) {
            frame.stack.push(new constant.constructor(constant.bytes.slice()));
          } else {
            frame.stack.push(constant);
          }
          break;
        }
        case Op.LOAD: {
          const box = frame.env[instr.arg];
          if (box === undefined) throw new VMError(`bad local slot ${instr.arg}`);
          frame.stack.push(box.value);
          break;
        }
        case Op.STORE: {
          const value = frame.stack.pop();
          const box = frame.env[instr.arg];
          if (box === undefined) throw new VMError(`bad local slot ${instr.arg}`);
          box.value = value;
          break;
        }
        case Op.GLOAD: {
          const sym = intern(instr.arg);
          const box = this.interp.globalEnv.lookupBox(sym);
          if (box === null) {
            throw new VMError(`unbound variable: ${instr.arg}`, [sym]);
          }
          frame.stack.push(box.value);
          break;
        }
        case Op.GDEFINE: {
          const value = frame.stack[frame.stack.length - 1];
          this.interp.globalEnv.define(intern(instr.arg), value);
          break;
        }
        case Op.GSTORE: {
          const value = frame.stack.pop();
          this.interp.globalEnv.set(intern(instr.arg), value);
          break;
        }
        case Op.POP:
          frame.stack.pop();
          break;
        case Op.JUMP:
          frame.pc = instr.arg;
          break;
        case Op.JUMP_IF_FALSE: {
          const test = frame.stack.pop();
          if (test === false) {
            frame.pc = instr.arg;
          }
          break;
        }
        case Op.CLOSURE: {
          const inner = frame.code.consts[instr.arg];
          frame.stack.push(new VMClosure(inner, frame.env.slice()));
          break;
        }
        case Op.LIST: {
          const items = frame.stack.splice(frame.stack.length - instr.arg, instr.arg);
          frame.stack.push(arrayToList(items));
          break;
        }
        case Op.VECTOR: {
          const items = frame.stack.splice(frame.stack.length - instr.arg, instr.arg);
          frame.stack.push(new Vector(items));
          break;
        }
        case Op.CALL: {
          const args = frame.stack.splice(frame.stack.length - instr.arg, instr.arg);
          const proc = frame.stack.pop();
          const outcome = this.callValue(proc, args, frames, false);
          if (outcome !== undefined) {
            frame.stack.push(outcome);
          }
          break;
        }
        case Op.TAIL_CALL: {
          const args = frame.stack.splice(frame.stack.length - instr.arg, instr.arg);
          const proc = frame.stack.pop();
          const outcome = this.callValue(proc, args, frames, true);
          if (outcome !== undefined) {
            result = outcome;
            frames.pop();
            if (frames.length > 0) {
              frames[frames.length - 1].stack.push(result);
            }
          }
          break;
        }
        case Op.RETURN: {
          result = frame.stack.length > 0 ? frame.stack.pop() : VOID;
          frames.pop();
          if (frames.length > 0) {
            frames[frames.length - 1].stack.push(result);
          }
          break;
        }
        default:
          throw new VMError(`unknown opcode ${instr.op}`);
      }
      if (frames.length > this.maxFrames) {
        this.maxFrames = frames.length;
      }
    }
    return result;
  }
  callValue(proc, args, frames, tail) {
    if (proc instanceof VMClosure) {
      const code = proc.code;
      this.checkArity(code, args);
      const env = proc.env.slice();
      for (let i = 0; i < code.params; i++) {
        env.push({ value: args[i] });
      }
      if (code.rest) {
        env.push({ value: arrayToList(args.slice(code.params)) });
      }
      if (tail) {
        const frame = frames[frames.length - 1];
        frame.code = code;
        frame.env = env;
        frame.pc = 0;
        frame.stack = [];
      } else {
        frames.push(new Frame(code, env));
      }
      return undefined;
    }
    if (proc instanceof Primitive) {
      const special = this.callSpecialPrimitive(proc, args);
      if (special !== undefined) {
        return special;
      }
      if (proc.control) {
        throw new VMError(`${proc.name} is outside the VM subset (control primitive)`, [proc]);
      }
      if (args.length < proc.min || args.length > proc.max) {
        throw new VMError(`${proc.name}: wrong number of arguments`, args);
      }
      let captured;
      let capturedSet = false;
      const k = (value) => () => {
        captured = value;
        capturedSet = true;
        return { done: true, value };
      };
      let thunk = proc.fn(args, this.interp, k);
      while (typeof thunk === "function" && !capturedSet) {
        thunk = thunk();
      }
      return captured instanceof Values ? captured : singleValue(captured, proc.name);
    }
    if (proc instanceof Closure) {
      throw new VMError("evaluator closure called from VM; compile it instead", [proc]);
    }
    if (proc instanceof ContinuationProc) {
      throw new VMError("continuations are outside the VM subset", [proc]);
    }
    throw new VMError(`not a procedure: ${writeDatum(proc)}`, [proc]);
  }
  callSpecialPrimitive(proc, args) {
    switch (proc.name) {
      case "values":
        return args.length === 1 ? args[0] : new Values(args);
      case "call-with-values": {
        const produced = this.callSync(args[0], []);
        return this.callSync(args[1], valuesToArray(produced));
      }
      case "apply": {
        const last = listToArray(args[args.length - 1], "apply");
        return this.callSync(args[0], [...args.slice(1, -1), ...last]);
      }
      case "map": {
        const lists = args.slice(1).map((l) => listToArray(l, "map"));
        const length = Math.min(...lists.map((l) => l.length));
        const out = [];
        for (let i = 0; i < length; i++) {
          out.push(singleValue(this.callSync(args[0], lists.map((l) => l[i])), "map"));
        }
        return arrayToList(out);
      }
      case "for-each": {
        const lists = args.slice(1).map((l) => listToArray(l, "for-each"));
        const length = Math.min(...lists.map((l) => l.length));
        for (let i = 0; i < length; i++) {
          this.callSync(args[0], lists.map((l) => l[i]));
        }
        return VOID;
      }
      case "filter":
      case "remove": {
        const items = listToArray(args[1], proc.name);
        const out = items.filter((item) => {
          const hit = singleValue(this.callSync(args[0], [item]), proc.name) !== false;
          return proc.name === "filter" ? hit : !hit;
        });
        return arrayToList(out);
      }
      case "fold-left":
      case "fold": {
        const lists = args.slice(2).map((l) => listToArray(l, proc.name));
        const length = Math.min(...lists.map((l) => l.length));
        let acc = args[1];
        for (let i = 0; i < length; i++) {
          acc = singleValue(this.callSync(args[0], [...lists.map((l) => l[i]), acc]), proc.name);
        }
        return acc;
      }
      case "fold-right": {
        const lists = args.slice(2).map((l) => listToArray(l, proc.name));
        const length = Math.min(...lists.map((l) => l.length));
        let acc = args[1];
        for (let i = length - 1; i >= 0; i--) {
          acc = singleValue(this.callSync(args[0], [...lists.map((l) => l[i]), acc]), proc.name);
        }
        return acc;
      }
      case "vector-map": {
        const vecs = args.slice(1);
        const length = Math.min(...vecs.map((v) => v.items.length));
        const out = [];
        for (let i = 0; i < length; i++) {
          out.push(singleValue(this.callSync(args[0], vecs.map((v) => v.items[i])), "vector-map"));
        }
        return new Vector(out);
      }
      case "string-map": {
        const strs = args.slice(1);
        const length = Math.min(...strs.map((v) => v.length));
        const out = [];
        for (let i = 0; i < length; i++) {
          const ch = singleValue(
            this.callSync(args[0], strs.map((v) => charOf(v.ref(i)))), "string-map");
          out.push(ch.ch);
        }
        return SchemeString.fromChars(out);
      }
      case "list-sort":
      case "sort": {
        const items = listToArray(args[1], proc.name).slice();
        items.sort((a, b) => {
          if (singleValue(this.callSync(args[0], [a, b]), proc.name) !== false) return -1;
          if (singleValue(this.callSync(args[0], [b, a]), proc.name) !== false) return 1;
          return 0;
        });
        return arrayToList(items);
      }
      case "member":
      case "assoc": {
        if (args.length < 3) return undefined;
        const items = listToArray(args[1], proc.name);
        for (const item of items) {
          const key = proc.name === "assoc" ? item.car : item;
          if (singleValue(this.callSync(args[2], [args[0], key]), proc.name) !== false) {
            return proc.name === "assoc" ? item : arrayToList(items.slice(items.indexOf(item)));
          }
        }
        return false;
      }
      default:
        return undefined;
    }
  }
  checkArity(code, args) {
    if (!code.rest && args.length !== code.params) {
      throw new VMError(
        `${code.name}: expected ${code.params} arguments, got ${args.length}`, args);
    }
    if (code.rest && args.length < code.params) {
      throw new VMError(
        `${code.name}: expected at least ${code.params} arguments, got ${args.length}`, args);
    }
  }
  runSource(source, opts = {}) {
    const forms = parseAll(source);
    const { code, stats } = compileProgram(forms, opts);
    const value = this.run(code);
    return { value, code, stats };
  }
}
export function runVM(interp, source, opts = {}) {
  const vm = new VM(interp, opts);
  const { value, code, stats } = vm.runSource(source, opts);
  return { value, code, stats, steps: vm.steps, maxFrames: vm.maxFrames };
}
export function differential(makeInterpreter, source, opts = {}) {
  const evalInterp = makeInterpreter();
  const vmInterp = makeInterpreter();
  let evalResult;
  let evalError = null;
  try {
    evalResult = evalInterp.run(source);
  } catch (err) {
    evalError = err;
  }
  let vmResult;
  let vmError = null;
  let vmInfo = null;
  try {
    vmInfo = runVM(vmInterp, source, opts);
    vmResult = vmInfo.value;
  } catch (err) {
    vmError = err;
  }
  const bothErrored = evalError !== null && vmError !== null;
  const equalResults = !bothErrored && evalError === null && vmError === null &&
    writeDatum(evalResult) === writeDatum(vmResult);
  return {
    source,
    evalResult,
    vmResult,
    evalError,
    vmError,
    agree: bothErrored || equalResults,
    stats: vmInfo === null ? null : vmInfo.stats,
    maxFrames: vmInfo === null ? null : vmInfo.maxFrames,
  };
}
export function differentialSuite(makeInterpreter, sources, opts = {}) {
  const results = sources.map((source) => differential(makeInterpreter, source, opts));
  return {
    results,
    passed: results.filter((r) => r.agree).length,
    failed: results.filter((r) => !r.agree),
    total: results.length,
  };
}
export { Code, NIL, Values };
