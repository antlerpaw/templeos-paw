// PawPHP (compiler9): a PHP-like language for TempleOS-paw.
// Public entry point: run source, format it, serve it, or REPL it.
import { Interpreter, PhpThrow, ReturnSignal, Env, ClassDef } from "./interpreter.mjs";
import { parse, parseFragment, parseExpressionString, Parser, ParseError } from "./parser.mjs";
import { tokenize, Lexer, LexError } from "./lexer.mjs";
import { formatPhp, Formatter, checkFormatting } from "./formatter.mjs";
import { PawRepl, startRepl } from "./repl.mjs";
import {
  PawServer, PawRequest, PawResponse, SessionStore,
  createServer, runPhpRequest,
} from "./server.mjs";
import {
  PhpArray, PhpObject, PhpClosure, PhpGenerator, Ref,
  phpToJs, jsToPhp, varDump, printR,
} from "./values.mjs";
export class PawPHP {
  constructor(options = {}) {
    this.interpreter = new Interpreter(options);
    this.options = options;
  }
  run(source) {
    const before = this.interpreter.output.length;
    try {
      this.interpreter.run(source);
    } catch (err) {
      if (err instanceof PhpThrow) {
        const obj = err.object;
        if (obj.className === "__PawExit") {
          const message = obj.getProp("message");
          if (message) this.interpreter.emit(String(message));
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }
    return {
      output: this.interpreter.output.slice(before),
      warnings: this.interpreter.warnings.slice(),
    };
  }
  eval(source) {
    const repl = new PawRepl({ interpreter: this.interpreter, echoResults: false });
    const result = repl.evaluate(source);
    if (result.error) throw new Error(result.error);
    return result.value;
  }
  getGlobal(name) {
    return this.interpreter.globalEnv.getVar(name);
  }
  setGlobal(name, value) {
    this.interpreter.globalEnv.setVar(name, jsToPhp(value));
  }
  defineConstant(name, value) {
    this.interpreter.constants.set(name, jsToPhp(value));
  }
  defineFunction(name, fn) {
    this.interpreter.registerNative(name, (interp, args) => {
      const jsArgs = args.map((arg) => phpToJs(arg));
      const result = fn(...jsArgs);
      return jsToPhp(result);
    });
  }
  format(source, options) {
    return formatPhp(source, options);
  }
  get output() {
    return this.interpreter.output;
  }
  get warnings() {
    return this.interpreter.warnings;
  }
}
export function run(source, options = {}) {
  const paw = new PawPHP(options);
  const result = paw.run(source);
  return { ...result, paw, interpreter: paw.interpreter };
}
export function evaluate(source, options = {}) {
  const paw = new PawPHP(options);
  return paw.eval(source);
}
export function createInterpreter(options = {}) {
  return new Interpreter(options);
}
export {
  Interpreter,
  PhpThrow,
  ReturnSignal,
  Env,
  ClassDef,
  parse,
  parseFragment,
  parseExpressionString,
  Parser,
  ParseError,
  tokenize,
  Lexer,
  LexError,
  formatPhp,
  Formatter,
  checkFormatting,
  PawRepl,
  startRepl,
  PawServer,
  PawRequest,
  PawResponse,
  SessionStore,
  createServer,
  runPhpRequest,
  PhpArray,
  PhpObject,
  PhpClosure,
  PhpGenerator,
  Ref,
  phpToJs,
  jsToPhp,
  varDump,
  printR,
};
export const VERSION = "8.3.0-paw";
export default PawPHP;
