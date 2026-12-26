import { parseProgram, parseExpression } from './parser.mjs';
import { desugarProgram, desugarExpr } from './desugar.mjs';
import { InferState, inferProgram, inferExpression } from './infer.mjs';
import { Thunk, createContext, evalExpr, runValue, runIO, valueToJS, registerCtorOrder, applyMany, Env, extendEnv } from './eval.mjs';
import { typeHeadOfValue } from './classes.mjs';
import { flattenFunction } from './types.mjs';
import { RuntimeErrorPaw } from './errors.mjs';
import { createBuiltinEnv, ctorValue, showValue, makeBuiltin } from './builtins.mjs';
import { STDLIB_SOURCE } from './stdlib.mjs';
import { showScheme } from './types.mjs';
import { prettyProgram } from './pretty.mjs';
import { wrapError } from './errors.mjs';

export class Session {
  constructor(options = {}) {
    this.options = options;
    this.history = [];
    this.reset(options);
  }
  reset(options = this.options) {
    this.state = new InferState();
    this.ctx = createContext(options);
    this.env = new Env(createBuiltinEnv(this.ctx, this.state.ctors));
    this.loadedSources = [];
    if (options.stdlib !== false) {
      this.load(STDLIB_SOURCE);
    }
    return this;
  }
  parserOptions() {
    return {
      ctorArities: new Map(
        [...this.state.ctors.entries()].map(([name, record]) => [name, record.arity]),
      ),
    };
  }
  load(source) {
    try {
      const parsed = parseProgram(source, this.parserOptions());
      const program = desugarProgram(parsed);
      const declTypes = inferProgram(this.state, program);
      this.evalDecls(program);
      this.loadedSources.push(source);
      const types = new Map();
      for (const [name, scheme] of declTypes) {
        types.set(name, showScheme(scheme));
      }
      return { program, parsed, types, declTypes };
    } catch (e) {
      throw wrapError(e, source);
    }
  }
  evalDecls(program) {
    for (const decl of program.decls) {
      if (decl.kind === 'data') {
        registerCtorOrder(decl.name, decl.ctors.map((c) => c.name));
        for (const ctor of decl.ctors) {
          const record = this.state.ctors.get(ctor.name);
          this.env.set(ctor.name, Thunk.ofValue(
            ctorValue(ctor.name, decl.name, record ? record.arity : ctor.fields.length),
          ));
        }
      } else if (decl.kind === 'bind') {
        for (const bind of decl.bindings) {
          this.env.set(bind.name, Thunk.ofExpr(bind.expr, this.env, this.ctx, bind.name));
        }
      } else if (decl.kind === 'class') {
        for (const method of decl.methods) {
          const scheme = this.state.env.get(method.name);
          const arity = scheme
            ? Math.max(1, flattenFunction(scheme.type).args.length)
            : 1;
          const className = decl.name;
          const methodName = method.name;
          const dispatchBuiltin = makeBuiltin(methodName, arity, (args, ctx, pos) => {
            const first = args[0].force(ctx);
            const head = typeHeadOfValue(first);
            const thunk = head ? ctx.dispatch.lookup(className, head, methodName) : null;
            if (!thunk) {
              throw new RuntimeErrorPaw(
                `no instance for ${className} ${head || '?'} (method ${methodName})`,
                pos,
              );
            }
            return applyMany(thunk.force(ctx), args, ctx, pos);
          });
          this.env.set(methodName, Thunk.ofValue(dispatchBuiltin));
        }
      } else if (decl.kind === 'instance') {
        const head = this.state.instanceHead(decl.type, decl.pos);
        const methodEnv = extendEnv(this.env);
        const thunks = new Map();
        for (const method of decl.methods) {
          const thunk = Thunk.ofExpr(method.expr, methodEnv, this.ctx, method.name);
          thunks.set(method.name, thunk);
          methodEnv.set(method.name, thunk);
        }
        for (const [name, thunk] of thunks) {
          this.ctx.dispatch.register(decl.className, head, name, thunk);
        }
      }
    }
  }
  eval(source, options = {}) {
    const outputBefore = this.ctx.output.length;
    try {
      const parsed = parseExpression(source, this.parserOptions());
      const expr = desugarExpr(parsed);
      const scheme = inferExpression(this.state, expr);
      let value = runValue(evalExpr(expr, this.env, this.ctx, false), this.ctx);
      let ranIO = false;
      if (value.tag === 'io' && options.runIO !== false) {
        value = runIO(value, this.ctx);
        ranIO = true;
      }
      const text = showValue(value, this.ctx, options);
      const type = showScheme(scheme);
      const result = {
        value,
        js: valueToJS(value, this.ctx, options.limit ?? 1000),
        type,
        scheme,
        text,
        ranIO,
        output: this.ctx.output.slice(outputBefore).join(''),
        expr,
        parsed,
      };
      this.history.push({ source, text, type });
      return result;
    } catch (e) {
      const wrapped = wrapError(e, source);
      this.history.push({ source, error: wrapped.format() });
      throw wrapped;
    }
  }
  typeOf(source) {
    try {
      const expr = desugarExpr(parseExpression(source, this.parserOptions()));
      const scheme = inferExpression(this.state, expr);
      return { type: showScheme(scheme), scheme, expr };
    } catch (e) {
      throw wrapError(e, source);
    }
  }
  typeCheck(source) {
    try {
      const program = desugarProgram(parseProgram(source, this.parserOptions()));
      const declTypes = inferProgram(this.state, program);
      const types = new Map();
      for (const [name, scheme] of declTypes) types.set(name, showScheme(scheme));
      return { program, types, declTypes };
    } catch (e) {
      throw wrapError(e, source);
    }
  }
  lookup(name) {
    const scheme = this.state.env.get(name);
    return scheme ? showScheme(scheme) : null;
  }
  has(name) {
    return this.env.has(name);
  }
  names() {
    return this.env.keys().sort();
  }
  runMain() {
    if (!this.env.has('main')) return null;
    return this.eval('main');
  }
  get output() {
    return this.ctx.output.join('');
  }
}
export function createSession(options = {}) {
  return new Session(options);
}
export function evaluateExpression(source, options = {}) {
  const session = new Session(options);
  if (options.prelude) session.load(options.prelude);
  return session.eval(source, options);
}
export function runProgram(source, options = {}) {
  const session = new Session(options);
  const loaded = session.load(source);
  let main = null;
  if (session.has('main') && options.runMain !== false) {
    main = session.runMain();
  }
  return {
    session,
    types: loaded.types,
    main,
    output: session.output,
  };
}
export function compile(source, options = {}) {
  const session = new Session(options);
  const parsed = parseProgram(source);
  const program = desugarProgram(parsed);
  const declTypes = inferProgram(session.state, program);
  const types = new Map();
  for (const [name, scheme] of declTypes) types.set(name, showScheme(scheme));
  return {
    parsed,
    program,
    types,
    pretty: prettyProgram(parsed),
    session,
  };
}
export function replEval(session, line) {
  const trimmed = line.trim();
  if (trimmed === '') return null;
  if (trimmed === ':quit' || trimmed === ':q') return { quit: true };
  if (trimmed === ':reset') {
    session.reset();
    return { text: 'session reset' };
  }
  if (trimmed.startsWith(':type ')) {
    const { type } = session.typeOf(trimmed.slice(6));
    return { text: type, type };
  }
  if (trimmed.startsWith(':t ')) {
    const { type } = session.typeOf(trimmed.slice(3));
    return { text: type, type };
  }
  if (trimmed.startsWith(':load ')) {
    const loaded = session.load(trimmed.slice(6));
    return { text: `loaded ${loaded.types.size} definitions`, types: loaded.types };
  }
  if (trimmed === ':names') {
    return { text: session.names().join(' ') };
  }
  if (trimmed === ':help') {
    return {
      text: ':type <expr>  :load <decls>  :names  :reset  :quit',
    };
  }
  const result = session.eval(trimmed);
  return {
    text: result.output + result.text,
    type: result.type,
    value: result.value,
    js: result.js,
  };
}
export async function runRepl(session, input, output) {
  output.write('PawML REPL (:help for commands)\n');
  for await (const line of input) {
    try {
      const result = replEval(session, String(line));
      if (!result) continue;
      if (result.quit) break;
      if (result.text) output.write(`${result.text}\n`);
      if (result.type && !String(line).trim().startsWith(':')) {
        output.write(`  :: ${result.type}\n`);
      }
    } catch (e) {
      output.write(`${e.format ? e.format() : e.message}\n`);
    }
  }
}
