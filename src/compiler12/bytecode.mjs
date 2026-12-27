import { NIL, Pair, Sym, Keyword, LispChar, Rational, LispVector, Builtin, Procedure, PawLispError, sym, listFromArray, listToArray, isTruthy, parseLambdaList } from "./values.mjs";
import { Env } from "./env.mjs";
import { read, readAll } from "./reader.mjs";
import { printValue } from "./printer.mjs";
export const Op = Object.freeze({
  CONST: "CONST",
  LOAD: "LOAD",
  STORE: "STORE",
  DEFINE: "DEFINE",
  POP: "POP",
  JUMP: "JUMP",
  JUMP_IF_FALSE: "JUMP_IF_FALSE",
  JUMP_IF_TRUE: "JUMP_IF_TRUE",
  CALL: "CALL",
  TAILCALL: "TAILCALL",
  RETURN: "RETURN",
  MAKE_CLOSURE: "MAKE_CLOSURE",
  MAKE_LIST: "MAKE_LIST",
  MAKE_VECTOR: "MAKE_VECTOR",
  CONS: "CONS",
  DUP: "DUP",
  HALT: "HALT",
});
export class BytecodeFunction {
  constructor(name, params, rest, code, constants, env) {
    this.kind = "bytecode-function";
    this.name = name;
    this.params = params;
    this.rest = rest;
    this.code = code;
    this.constants = constants;
    this.env = env;
  }
}
export class Compiler {
  constructor(interp) {
    this.interp = interp;
    this.code = [];
    this.constants = [];
    this.constantIndex = new Map();
  }
  addConstant(value) {
    const key = `${typeof value}:${printValue(value)}`;
    if (this.constantIndex.has(key) && (typeof value !== "object" || value === NIL)) {
      return this.constantIndex.get(key);
    }
    const index = this.constants.length;
    this.constants.push(value);
    this.constantIndex.set(key, index);
    return index;
  }
  emit(op, arg = null) {
    this.code.push({ op, arg, offset: this.code.length });
    return this.code.length - 1;
  }
  patch(index, target) {
    this.code[index].arg = target;
  }
  compile(form, tail = false) {
    if (form === NIL || form === true || form === false || typeof form === "number" || typeof form === "string" || form instanceof Keyword || form instanceof LispChar || form instanceof Rational) {
      this.emit(Op.CONST, this.addConstant(form));
      return;
    }
    if (form instanceof LispVector) {
      this.emit(Op.CONST, this.addConstant(form));
      return;
    }
    if (form instanceof Sym) {
      this.emit(Op.LOAD, form.name);
      return;
    }
    if (!(form instanceof Pair)) {
      this.emit(Op.CONST, this.addConstant(form));
      return;
    }
    const head = form.car;
    const args = [];
    let cur = form.cdr;
    while (cur instanceof Pair) {
      args.push(cur.car);
      cur = cur.cdr;
    }
    if (head instanceof Sym) {
      const name = head.name;
      if (name === "quote") {
        this.emit(Op.CONST, this.addConstant(args[0] ?? NIL));
        return;
      }
      if (name === "if") {
        this.compile(args[0], false);
        const jumpFalse = this.emit(Op.JUMP_IF_FALSE, null);
        this.compile(args[1] ?? NIL, tail);
        const jumpEnd = this.emit(Op.JUMP, null);
        this.patch(jumpFalse, this.code.length);
        this.compile(args[2] ?? NIL, tail);
        this.patch(jumpEnd, this.code.length);
        return;
      }
      if (name === "begin" || name === "progn") {
        if (args.length === 0) {
          this.emit(Op.CONST, this.addConstant(NIL));
          return;
        }
        args.forEach((sub, index) => {
          this.compile(sub, tail && index === args.length - 1);
          if (index < args.length - 1) this.emit(Op.POP);
        });
        return;
      }
      if (name === "when" || name === "unless") {
        this.compile(args[0], false);
        const jump = this.emit(name === "when" ? Op.JUMP_IF_FALSE : Op.JUMP_IF_TRUE, null);
        this.compile(new Pair(sym("begin"), listFromArray(args.slice(1))), tail);
        const jumpEnd = this.emit(Op.JUMP, null);
        this.patch(jump, this.code.length);
        this.emit(Op.CONST, this.addConstant(NIL));
        this.patch(jumpEnd, this.code.length);
        return;
      }
      if (name === "and") {
        if (args.length === 0) {
          this.emit(Op.CONST, this.addConstant(true));
          return;
        }
        const endJumps = [];
        args.forEach((sub, index) => {
          this.compile(sub, tail && index === args.length - 1);
          if (index < args.length - 1) {
            this.emit(Op.DUP);
            endJumps.push(this.emit(Op.JUMP_IF_FALSE, null));
            this.emit(Op.POP);
          }
        });
        for (const jump of endJumps) this.patch(jump, this.code.length);
        return;
      }
      if (name === "or") {
        if (args.length === 0) {
          this.emit(Op.CONST, this.addConstant(false));
          return;
        }
        const endJumps = [];
        args.forEach((sub, index) => {
          this.compile(sub, tail && index === args.length - 1);
          if (index < args.length - 1) {
            this.emit(Op.DUP);
            endJumps.push(this.emit(Op.JUMP_IF_TRUE, null));
            this.emit(Op.POP);
          }
        });
        for (const jump of endJumps) this.patch(jump, this.code.length);
        return;
      }
      if (name === "lambda" || name === "fn") {
        const fn = compileFunction(args[0], args.slice(1), this.interp, null);
        this.emit(Op.MAKE_CLOSURE, this.addConstant(fn));
        return;
      }
      if (name === "define") {
        const target = args[0];
        if (target instanceof Pair) {
          const fnName = target.car.name;
          const fn = compileFunction(target.cdr, args.slice(1), this.interp, fnName);
          this.emit(Op.MAKE_CLOSURE, this.addConstant(fn));
          this.emit(Op.DEFINE, fnName);
          return;
        }
        this.compile(args[1] ?? NIL, false);
        this.emit(Op.DEFINE, target.name);
        return;
      }
      if (name === "defun") {
        const fnName = args[0].name;
        const fn = compileFunction(args[1], args.slice(2), this.interp, fnName);
        this.emit(Op.MAKE_CLOSURE, this.addConstant(fn));
        this.emit(Op.DEFINE, fnName);
        return;
      }
      if (name === "set!" || name === "setq") {
        this.compile(args[1] ?? NIL, false);
        this.emit(Op.STORE, args[0].name);
        return;
      }
      if (name === "let" && args[0] instanceof Sym) {
        const loopName = args[0];
        const bindings = args[1] === NIL ? [] : listToArray(args[1], "named let");
        const names = [];
        const inits = [];
        for (const binding of bindings) {
          const parts = listToArray(binding, "named let binding");
          names.push(parts[0]);
          inits.push(parts[1] ?? false);
        }
        const lambdaForm = new Pair(sym("lambda"), new Pair(listFromArray(names), listFromArray(args.slice(2))));
        const synthetic = new Pair(sym("let"), new Pair(listFromArray([listFromArray([loopName, NIL])]), listFromArray([
          new Pair(sym("set!"), listFromArray([loopName, lambdaForm])),
          new Pair(loopName, listFromArray(inits)),
        ])));
        this.compile(synthetic, tail);
        return;
      }
      if (name === "let" || name === "let*") {
        const bindings = args[0] === NIL ? [] : listToArray(args[0], "let");
        const names = [];
        const inits = [];
        for (const binding of bindings) {
          if (binding instanceof Sym) {
            names.push(binding);
            inits.push(false);
          } else {
            const parts = listToArray(binding, "let binding");
            names.push(parts[0]);
            inits.push(parts[1] ?? false);
          }
        }
        const params = listFromArray(names);
        const fn = compileFunction(params, args.slice(1), this.interp, null);
        this.emit(Op.MAKE_CLOSURE, this.addConstant(fn));
        for (const init of inits) this.compile(init, false);
        this.emit(tail ? Op.TAILCALL : Op.CALL, inits.length);
        return;
      }
      if (name === "while") {
        const loopStart = this.code.length;
        this.compile(args[0], false);
        const jumpFalse = this.emit(Op.JUMP_IF_FALSE, null);
        for (const bodyForm of args.slice(1)) {
          this.compile(bodyForm, false);
          this.emit(Op.POP);
        }
        this.emit(Op.JUMP, loopStart);
        this.patch(jumpFalse, this.code.length);
        this.emit(Op.CONST, this.addConstant(NIL));
        return;
      }
      if (name === "cond") {
        const endJumps = [];
        for (const clause of args) {
          const parts = listToArray(clause, "cond");
          const isElse = parts[0] instanceof Sym && (parts[0].name === "else" || parts[0].name === "t");
          if (isElse) {
            this.compile(new Pair(sym("begin"), listFromArray(parts.slice(1))), tail);
            endJumps.push(this.emit(Op.JUMP, null));
          } else {
            this.compile(parts[0], false);
            const jumpFalse = this.emit(Op.JUMP_IF_FALSE, null);
            if (parts.length === 1) this.emit(Op.CONST, this.addConstant(true));
            else this.compile(new Pair(sym("begin"), listFromArray(parts.slice(1))), tail);
            endJumps.push(this.emit(Op.JUMP, null));
            this.patch(jumpFalse, this.code.length);
          }
        }
        this.emit(Op.CONST, this.addConstant(NIL));
        for (const jump of endJumps) this.patch(jump, this.code.length);
        return;
      }
      if (name === "list") {
        for (const arg of args) this.compile(arg, false);
        this.emit(Op.MAKE_LIST, args.length);
        return;
      }
      if (name === "cons") {
        this.compile(args[0], false);
        this.compile(args[1], false);
        this.emit(Op.CONS);
        return;
      }
      const macro = this.interp ? this.interp.global.lookupOr(head, null) : null;
      if (macro && macro.kind === "macro") {
        const expanded = this.interp.macroexpand1(form, this.interp.global);
        this.compile(expanded, tail);
        return;
      }
    }
    this.compile(head, false);
    for (const arg of args) this.compile(arg, false);
    this.emit(tail ? Op.TAILCALL : Op.CALL, args.length);
  }
  finish() {
    this.emit(Op.HALT);
    return { code: this.code, constants: this.constants };
  }
}
export function compileFunction(paramsForm, body, interp, name) {
  const parsed = parseLambdaList(paramsForm, name ?? "lambda");
  const compiler = new Compiler(interp);
  const forms = body.filter((form) => !(form instanceof Pair && form.car instanceof Sym && form.car.name === "declare"));
  if (forms.length === 0) compiler.emit(Op.CONST, compiler.addConstant(NIL));
  forms.forEach((form, index) => {
    compiler.compile(form, index === forms.length - 1);
    if (index < forms.length - 1) compiler.emit(Op.POP);
  });
  compiler.emit(Op.RETURN);
  return new BytecodeFunction(name, parsed.params, parsed.rest, compiler.code, compiler.constants, null);
}
export function compileToBytecode(sourceOrForm, interp = null) {
  const form = typeof sourceOrForm === "string" ? read(sourceOrForm) : sourceOrForm;
  const compiler = new Compiler(interp);
  compiler.compile(form, false);
  const { code, constants } = compiler.finish();
  return { code, constants, form, disassembly: disassemble(code, constants) };
}
export function compileAllToBytecode(source, interp = null) {
  const forms = readAll(source);
  const compiler = new Compiler(interp);
  forms.forEach((form, index) => {
    compiler.compile(form, false);
    if (index < forms.length - 1) compiler.emit(Op.POP);
  });
  if (forms.length === 0) compiler.emit(Op.CONST, compiler.addConstant(NIL));
  const { code, constants } = compiler.finish();
  return { code, constants, forms, disassembly: disassemble(code, constants) };
}
export function disassemble(code, constants = []) {
  const lines = [];
  code.forEach((instruction, index) => {
    let detail = "";
    if (instruction.op === Op.CONST) detail = ` ; ${printValue(constants[instruction.arg])}`;
    if (instruction.op === Op.MAKE_CLOSURE) {
      const fn = constants[instruction.arg];
      detail = ` ; ${fn && fn.name ? fn.name : "lambda"}`;
    }
    lines.push(`${String(index).padStart(4, "0")} ${instruction.op}${instruction.arg !== null && instruction.arg !== undefined ? " " + instruction.arg : ""}${detail}`);
  });
  return lines.join("\n");
}
export class BytecodeVM {
  constructor(interp) {
    this.interp = interp;
    this.stack = [];
    this.frames = [];
    this.instructionCount = 0;
  }
  run(compiled, env = null) {
    const globalEnv = env ?? (this.interp ? this.interp.global : new Env(null, "bytecode-global"));
    const frame = { code: compiled.code, constants: compiled.constants, pc: 0, env: globalEnv, stackBase: 0 };
    this.frames = [frame];
    this.stack = [];
    return this.execute();
  }
  callBytecodeFunction(fn, args, callerEnv) {
    const local = new Env(fn.env ?? callerEnv);
    if (args.length < fn.params.length) {
      throw new PawLispError(`${fn.name ?? "lambda"}: expected at least ${fn.params.length} arguments`, { type: "arity-error" });
    }
    if (!fn.rest && args.length !== fn.params.length) {
      throw new PawLispError(`${fn.name ?? "lambda"}: expected ${fn.params.length} arguments, got ${args.length}`, { type: "arity-error" });
    }
    fn.params.forEach((param, index) => {
      if (param instanceof Sym) local.define(param, args[index]);
    });
    if (fn.rest) local.define(fn.rest, listFromArray(args.slice(fn.params.length)));
    return local;
  }
  execute() {
    while (this.frames.length > 0) {
      const frame = this.frames[this.frames.length - 1];
      if (frame.pc >= frame.code.length) {
        this.frames.pop();
        if (this.frames.length === 0) return this.stack.pop() ?? NIL;
        continue;
      }
      const instruction = frame.code[frame.pc++];
      this.instructionCount++;
      switch (instruction.op) {
        case Op.CONST: {
          this.stack.push(frame.constants[instruction.arg]);
          break;
        }
        case Op.LOAD: {
          this.stack.push(frame.env.lookup(sym(instruction.arg)));
          break;
        }
        case Op.STORE: {
          const value = this.stack[this.stack.length - 1];
          frame.env.setOrDefine(sym(instruction.arg), value);
          break;
        }
        case Op.DEFINE: {
          const value = this.stack.pop();
          frame.env.define(sym(instruction.arg), value);
          this.stack.push(sym(instruction.arg));
          break;
        }
        case Op.POP: {
          this.stack.pop();
          break;
        }
        case Op.DUP: {
          this.stack.push(this.stack[this.stack.length - 1]);
          break;
        }
        case Op.JUMP: {
          frame.pc = instruction.arg;
          break;
        }
        case Op.JUMP_IF_FALSE: {
          const value = this.stack.pop();
          if (!isTruthy(value)) frame.pc = instruction.arg;
          break;
        }
        case Op.JUMP_IF_TRUE: {
          const value = this.stack.pop();
          if (isTruthy(value)) frame.pc = instruction.arg;
          break;
        }
        case Op.MAKE_LIST: {
          const items = this.stack.splice(this.stack.length - instruction.arg, instruction.arg);
          this.stack.push(listFromArray(items));
          break;
        }
        case Op.MAKE_VECTOR: {
          const items = this.stack.splice(this.stack.length - instruction.arg, instruction.arg);
          this.stack.push(new LispVector(items));
          break;
        }
        case Op.CONS: {
          const cdr = this.stack.pop();
          const car = this.stack.pop();
          this.stack.push(new Pair(car, cdr));
          break;
        }
        case Op.MAKE_CLOSURE: {
          const template = frame.constants[instruction.arg];
          const closure = new BytecodeFunction(template.name, template.params, template.rest, template.code, template.constants, frame.env);
          closure.kind = "bytecode-function";
          this.stack.push(closure);
          break;
        }
        case Op.CALL:
        case Op.TAILCALL: {
          const argc = instruction.arg;
          const args = this.stack.splice(this.stack.length - argc, argc);
          const proc = this.stack.pop();
          const isTail = instruction.op === Op.TAILCALL;
          if (proc instanceof BytecodeFunction) {
            const local = this.callBytecodeFunction(proc, args, frame.env);
            const newFrame = { code: proc.code, constants: proc.constants, pc: 0, env: local, stackBase: this.stack.length };
            if (isTail && this.frames.length > 1) {
              this.frames[this.frames.length - 1] = newFrame;
            } else {
              this.frames.push(newFrame);
            }
          } else if (this.interp) {
            const result = this.interp.applyValue(proc, args);
            this.stack.push(this.interp.primary(result));
            if (isTail && this.frames.length > 1) {
              const value = this.stack.pop();
              this.frames.pop();
              this.stack.push(value);
            }
          } else if (proc instanceof Builtin) {
            throw new PawLispError("bytecode VM needs interpreter for builtins", { type: "vm-error" });
          } else if (proc instanceof Procedure) {
            throw new PawLispError("bytecode VM needs interpreter for procedures", { type: "vm-error" });
          } else {
            throw new PawLispError(`bytecode CALL: not callable ${printValue(proc)}`, { type: "type-error", value: proc });
          }
          break;
        }
        case Op.RETURN: {
          const value = this.stack.pop() ?? NIL;
          this.frames.pop();
          if (this.frames.length === 0) return value;
          this.stack.push(value);
          break;
        }
        case Op.HALT: {
          return this.stack.pop() ?? NIL;
        }
        default:
          throw new PawLispError(`bytecode VM: unknown opcode ${instruction.op}`, { type: "vm-error" });
      }
    }
    return NIL;
  }
}
export function runBytecode(compiled, interp, env = null) {
  const vm = new BytecodeVM(interp);
  const result = vm.run(compiled, env);
  return result;
}
export function evalBytecode(source, interp) {
  const compiled = compileAllToBytecode(source, interp);
  return runBytecode(compiled, interp);
}
export function compareEvalVsBytecode(source, interpFactory) {
  const interpA = interpFactory();
  const interpB = interpFactory();
  const treeResult = interpA.evalSource(source);
  const compiled = compileAllToBytecode(source, interpB);
  const vm = new BytecodeVM(interpB);
  const bytecodeResult = vm.run(compiled);
  const { equalValues } = compareHelpers();
  return {
    source,
    treeResult,
    bytecodeResult,
    equal: equalValues(interpA.primary(treeResult), interpB.primary(bytecodeResult)),
    disassembly: compiled.disassembly,
    instructionCount: vm.instructionCount,
  };
}
let cachedCompare = null;
function compareHelpers() {
  if (!cachedCompare) {
    cachedCompare = {
      equalValues: (a, b) => {
        if (a === b) return true;
        if (a instanceof Pair && b instanceof Pair) return cachedCompare.equalValues(a.car, b.car) && cachedCompare.equalValues(a.cdr, b.cdr);
        if (a instanceof Rational && b instanceof Rational) return a.num === b.num && a.den === b.den;
        return printValue(a) === printValue(b);
      },
    };
  }
  return cachedCompare;
}
export function bytecodeStats(compiled) {
  const counts = {};
  for (const instruction of compiled.code) counts[instruction.op] = (counts[instruction.op] ?? 0) + 1;
  return { instructions: compiled.code.length, constants: compiled.constants.length, opcodes: counts };
}
