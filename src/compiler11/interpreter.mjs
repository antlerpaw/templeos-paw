import {
  Atom,
  PawError,
  PawExit,
  PawFunction,
  PawMap,
  PawThrow,
  Tuple,
  atom,
  boolAtom,
  compareTerms,
  cons,
  errorTerm,
  exactEqual,
  formatTerm,
  isBooleanAtom,
  listToArray,
  looseEqual,
  truthy,
  tuple,
} from "./values.mjs";
import { Env, matchPattern, tryMatch } from "./pattern.mjs";
export const NOT_FOUND = Symbol("not-found");
export function isGenerator(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.next === "function" &&
    typeof value.throw === "function"
  );
}
export class Evaluator {
  constructor(vm) {
    this.vm = vm;
    this.steps = 0;
  }
  makeContext(proc, moduleContext, scheduled = false) {
    return {
      proc,
      module: moduleContext || { name: null, records: {}, imports: [], version: 0 },
      scheduled,
    };
  }
  recordsFor(ctx) {
    if (ctx && ctx.module && ctx.module.records) {
      return ctx.module.records;
    }
    return {};
  }
  evalKeySync(node, env, ctx) {
    return this.driveSync(this.evalGen(node, env, ctx), ctx);
  }
  matchContext(ctx, env) {
    return {
      records: this.recordsFor(ctx),
      evalKey: (node, matchEnv, bindings) => {
        const merged = matchEnv.clone();
        for (const pair of bindings.entries()) {
          merged.set(pair[0], pair[1]);
        }
        return this.evalKeySync(node, merged, ctx);
      },
    };
  }
  driveSync(generator, ctx) {
    let input = undefined;
    for (;;) {
      const step = generator.next(input);
      input = undefined;
      if (step.done) {
        return step.value;
      }
      const effect = step.value;
      if (!effect || typeof effect !== "object") {
        continue;
      }
      if (effect.type === "yield") {
        continue;
      }
      if (effect.type === "sleep") {
        if (this.vm && this.vm.advanceTime) {
          this.vm.advanceTime(effect.milliseconds);
        }
        continue;
      }
      if (effect.type === "receive") {
        const deadline =
          effect.timeout === null || effect.timeout === undefined
            ? null
            : this.vm.scheduler.now + effect.timeout;
        for (;;) {
          const matched = this.tryReceive(ctx.proc, effect);
          if (matched) {
            input = { status: "matched", clause: matched.clause, env: matched.env };
            break;
          }
          if (effect.timeout !== null && effect.timeout !== undefined && effect.timeout <= 0) {
            input = { status: "timeout" };
            break;
          }
          const steps = this.vm.runReady ? this.vm.runReady() : 0;
          const afterRun = this.tryReceive(ctx.proc, effect);
          if (afterRun) {
            input = { status: "matched", clause: afterRun.clause, env: afterRun.env };
            break;
          }
          const next = this.vm.nextDeadline ? this.vm.nextDeadline() : null;
          if (next !== null && (deadline === null || next <= deadline)) {
            this.vm.advanceClockTo(next);
            continue;
          }
          if (deadline !== null) {
            this.vm.advanceClockTo(deadline);
            this.vm.runReady();
            const late = this.tryReceive(ctx.proc, effect);
            input = late
              ? { status: "matched", clause: late.clause, env: late.env }
              : { status: "timeout" };
            break;
          }
          if (steps === 0) {
            throw new PawError("would_block", "receive with empty mailbox in synchronous call");
          }
        }
        continue;
      }
      continue;
    }
  }
  tryReceive(proc, request) {
    if (!proc || !proc.mailbox) {
      return null;
    }
    const ctx =
      request.ctx ||
      this.makeContext(proc, this.vm ? this.vm.moduleContext(null) : null, true);
    for (let index = 0; index < proc.mailbox.queue.length; index += 1) {
      const message = proc.mailbox.queue[index];
      for (const clause of request.clauses) {
        const clauseEnv = request.env.clone();
        const bindings = tryMatch(
          clause.pattern,
          message,
          clauseEnv,
          this.matchContext(ctx, clauseEnv),
        );
        if (bindings === null) {
          continue;
        }
        for (const pair of bindings.entries()) {
          clauseEnv.set(pair[0], pair[1]);
        }
        if (clause.guard && !this.evalGuard(clause.guard, clauseEnv, ctx)) {
          continue;
        }
        proc.mailbox.removeAt(index);
        return { clause, env: clauseEnv, message };
      }
    }
    return null;
  }
  evalGuard(node, env, ctx) {
    try {
      const value = this.driveSync(this.evalGen(node, env, ctx), ctx);
      return truthy(value);
    } catch (error) {
      return false;
    }
  }
  *evalSequence(body, env, ctx) {
    let result = atom("ok");
    for (const expression of body) {
      result = yield* this.evalGen(expression, env, ctx);
    }
    return result;
  }
  *evalGen(node, env, ctx) {
    this.steps += 1;
    if (ctx && ctx.scheduled && this.steps % 400 === 0) {
      yield { type: "yield" };
    }
    switch (node.kind) {
      case "literal":
        return node.value;
      case "atom":
        return atom(node.value);
      case "variable": {
        if (node.name === "_") {
          throw new PawError("unbound_var", "_");
        }
        return env.get(node.name);
      }
      case "tuple": {
        const items = [];
        for (const item of node.items) {
          items.push(yield* this.evalGen(item, env, ctx));
        }
        return new Tuple(items);
      }
      case "list": {
        const items = [];
        for (const item of node.items) {
          items.push(yield* this.evalGen(item, env, ctx));
        }
        if (!node.tail) {
          return items;
        }
        let tail = yield* this.evalGen(node.tail, env, ctx);
        for (let i = items.length - 1; i >= 0; i -= 1) {
          tail = cons(items[i], tail);
        }
        return tail;
      }
      case "map": {
        const map = new PawMap();
        for (const entry of node.entries) {
          const key = yield* this.evalGen(entry.key, env, ctx);
          const value = yield* this.evalGen(entry.value, env, ctx);
          if (entry.mode === ":=" && map.size > 0 && !map.has(key)) {
            throw new PawError("badkey", formatTerm(key));
          }
          map.putInPlace(key, value);
        }
        return map;
      }
      case "mapUpdate": {
        const base = yield* this.evalGen(node.expr, env, ctx);
        if (!(base instanceof PawMap)) {
          throw new PawError("badmap", formatTerm(base));
        }
        let result = base;
        for (const entry of node.entries) {
          const key = yield* this.evalGen(entry.key, env, ctx);
          const value = yield* this.evalGen(entry.value, env, ctx);
          if (entry.mode === ":=") {
            result = result.update(key, value);
          } else {
            result = result.set(key, value);
          }
        }
        return result;
      }
      case "match": {
        const value = yield* this.evalGen(node.expr, env, ctx);
        const matched = matchPattern(node.pattern, value, env, this.matchContext(ctx, env));
        if (matched === null) {
          throw new PawError("badmatch", formatTerm(value));
        }
        return value;
      }
      case "send": {
        const target = yield* this.evalGen(node.target, env, ctx);
        const message = yield* this.evalGen(node.message, env, ctx);
        return this.vm.sendMessage(ctx.proc, target, message);
      }
      case "unary":
        return yield* this.evalUnary(node, env, ctx);
      case "binaryOp":
      case "binary":
        if (node.op) {
          return yield* this.evalBinaryOp(node, env, ctx);
        }
        return yield* this.evalBinary(node, env, ctx);
      case "call": {
        const args = [];
        for (const arg of node.args) {
          args.push(yield* this.evalGen(arg, env, ctx));
        }
        return yield* this.callLocal(node.name, args, ctx);
      }
      case "remoteCall": {
        const moduleValue = yield* this.evalGen(node.module, env, ctx);
        const functionValue = yield* this.evalGen(node.func, env, ctx);
        const args = [];
        for (const arg of node.args) {
          args.push(yield* this.evalGen(arg, env, ctx));
        }
        const moduleName = moduleValue instanceof Atom ? moduleValue.name : String(moduleValue);
        const functionName =
          functionValue instanceof Atom ? functionValue.name : String(functionValue);
        return yield* this.callRemote(moduleName, functionName, args, ctx);
      }
      case "callVariable": {
        const callee = yield* this.evalGen(node.callee, env, ctx);
        const args = [];
        for (const arg of node.args) {
          args.push(yield* this.evalGen(arg, env, ctx));
        }
        return yield* this.applyFunction(callee, args, ctx);
      }
      case "fun": {
        const arity = node.clauses[0] ? node.clauses[0].params.length : 0;
        const captured = env.clone();
        const fun = new PawFunction({
          moduleName: ctx.module.name,
          name: node.selfName,
          arity,
          clauses: node.clauses,
          env: captured,
          version: ctx.module.version || 0,
        });
        if (node.selfName) {
          captured.set(node.selfName, fun);
        }
        fun.moduleContext = ctx.module;
        return fun;
      }
      case "funRef": {
        const moduleName = node.module || ctx.module.name;
        const fun = new PawFunction({
          moduleName,
          name: node.name,
          arity: node.arity,
          clauses: null,
          env: null,
          version: ctx.module.version || 0,
        });
        fun.moduleContext = ctx.module;
        return fun;
      }
      case "case": {
        const value = yield* this.evalGen(node.expr, env, ctx);
        for (const clause of node.clauses) {
          const clauseEnv = env.clone();
          const bindings = tryMatch(
            clause.pattern,
            value,
            clauseEnv,
            this.matchContext(ctx, clauseEnv),
          );
          if (bindings === null) {
            continue;
          }
          for (const pair of bindings.entries()) {
            clauseEnv.set(pair[0], pair[1]);
          }
          if (clause.guard && !this.evalGuard(clause.guard, clauseEnv, ctx)) {
            continue;
          }
          const result = yield* this.evalSequence(clause.body, clauseEnv, ctx);
          env.mergeFrom(clauseEnv);
          return result;
        }
        throw new PawError("case_clause", formatTerm(value));
      }
      case "if": {
        for (const clause of node.clauses) {
          if (this.evalGuard(clause.guard, env, ctx)) {
            return yield* this.evalSequence(clause.body, env, ctx);
          }
        }
        throw new PawError("if_clause", "no guard succeeded");
      }
      case "receive": {
        let timeout = null;
        if (node.afterTimeout) {
          const raw = yield* this.evalGen(node.afterTimeout, env, ctx);
          if (raw instanceof Atom && raw.name === "infinity") {
            timeout = null;
          } else if (typeof raw === "number") {
            timeout = raw;
          } else {
            throw new PawError("badarg", "receive timeout must be integer or infinity");
          }
        }
        const request = {
          type: "receive",
          clauses: node.clauses,
          timeout,
          env,
          ctx,
        };
        const response = yield request;
        if (response && response.status === "matched") {
          const result = yield* this.evalSequence(response.clause.body, response.env, ctx);
          env.mergeFrom(response.env);
          return result;
        }
        if (response && response.status === "timeout") {
          if (node.afterBody) {
            return yield* this.evalSequence(node.afterBody, env, ctx);
          }
          return atom("timeout");
        }
        throw new PawError("receive_error", "invalid scheduler response");
      }
      case "try":
        return yield* this.evalTry(node, env, ctx);
      case "begin":
        return yield* this.evalSequence(node.body, env, ctx);
      case "maybe": {
        try {
          return yield* this.evalSequence(node.body, env, ctx);
        } catch (error) {
          if (error instanceof PawThrow && node.elseClauses.length > 0) {
            for (const clause of node.elseClauses) {
              const clauseEnv = env.clone();
              const bindings = tryMatch(
                clause.pattern,
                error.term,
                clauseEnv,
                this.matchContext(ctx, clauseEnv),
              );
              if (bindings === null) continue;
              for (const pair of bindings.entries()) clauseEnv.set(pair[0], pair[1]);
              if (clause.guard && !this.evalGuard(clause.guard, clauseEnv, ctx)) continue;
              return yield* this.evalSequence(clause.body, clauseEnv, ctx);
            }
          }
          throw error;
        }
      }
      case "listComprehension":
        return yield* this.evalComprehension(node, env, ctx);
      case "mapComprehension": {
        const items = yield* this.evalComprehension(
          { expr: { kind: "tuple", items: [node.key, node.value] }, qualifiers: node.qualifiers },
          env,
          ctx,
        );
        const map = new PawMap();
        for (const item of items) {
          map.putInPlace(item.items[0], item.items[1]);
        }
        return map;
      }
      case "recordCreate": {
        const record = this.recordsFor(ctx)[node.record];
        if (!record) {
          throw new PawError("unknown_record", node.record);
        }
        const values = [atom(node.record)];
        for (const field of record.fields) {
          const provided = node.fields.find((item) => item.name === field.name);
          if (provided) {
            values.push(yield* this.evalGen(provided.value, env, ctx));
          } else if (field.defaultValue) {
            values.push(yield* this.evalGen(field.defaultValue, env, ctx));
          } else {
            values.push(atom("undefined"));
          }
        }
        for (const field of node.fields) {
          if (!record.fields.some((item) => item.name === field.name)) {
            throw new PawError("unknown_record_field", field.name);
          }
        }
        return new Tuple(values);
      }
      case "recordAccess": {
        const value = yield* this.evalGen(node.expr, env, ctx);
        const record = this.recordsFor(ctx)[node.record];
        if (!record) {
          throw new PawError("unknown_record", node.record);
        }
        const index = record.fields.findIndex((field) => field.name === node.field);
        if (index < 0) {
          throw new PawError("unknown_record_field", node.field);
        }
        if (!(value instanceof Tuple) || value.items.length !== record.fields.length + 1) {
          throw new PawError("badrecord", formatTerm(value));
        }
        const tag = value.items[0];
        if (!(tag instanceof Atom) || tag.name !== node.record) {
          throw new PawError("badrecord", formatTerm(value));
        }
        return value.items[index + 1];
      }
      case "recordUpdate": {
        const value = yield* this.evalGen(node.expr, env, ctx);
        const record = this.recordsFor(ctx)[node.record];
        if (!record) {
          throw new PawError("unknown_record", node.record);
        }
        if (!(value instanceof Tuple) || value.items.length !== record.fields.length + 1) {
          throw new PawError("badrecord", formatTerm(value));
        }
        const items = value.items.slice();
        for (const field of node.fields) {
          const index = record.fields.findIndex((item) => item.name === field.name);
          if (index < 0) {
            throw new PawError("unknown_record_field", field.name);
          }
          items[index + 1] = yield* this.evalGen(field.value, env, ctx);
        }
        return new Tuple(items);
      }
      case "macro":
        return yield* this.evalMacro(node, env, ctx);
      default:
        throw new PawError("bad_ast", node.kind);
    }
  }
  *evalMacro(node, env, ctx) {
    if (node.name === "MODULE") {
      return atom(ctx.module.name || "undefined");
    }
    if (node.name === "LINE") {
      return 0;
    }
    if (node.name === "FILE") {
      return String(ctx.module.name || "nofile") + ".erl";
    }
    if (node.name === "FUNCTION_NAME") {
      return atom(ctx.functionName || "undefined");
    }
    if (node.name === "FUNCTION_ARITY") {
      return ctx.functionArity || 0;
    }
    const defines =
      ctx.module.attributes && ctx.module.attributes.define
        ? ctx.module.attributes.define
        : {};
    const definition = defines[node.name];
    if (definition) {
      const macroEnv = env.clone();
      if (definition.args && node.args) {
        for (let i = 0; i < definition.args.length; i += 1) {
          const value = yield* this.evalGen(node.args[i], env, ctx);
          macroEnv.set(definition.args[i], value);
        }
      }
      return yield* this.evalGen(definition.body, macroEnv, ctx);
    }
    if (node.name.startsWith("assert")) {
      return atom("ok");
    }
    throw new PawError("unknown_macro", node.name);
  }
  *evalTry(node, env, ctx) {
    let result;
    let caught = null;
    try {
      result = yield* this.evalSequence(node.body, env, ctx);
    } catch (error) {
      caught = error;
    }
    if (!caught && node.ofClauses) {
      let matched = false;
      for (const clause of node.ofClauses) {
        const clauseEnv = env.clone();
        const bindings = tryMatch(
          clause.pattern,
          result,
          clauseEnv,
          this.matchContext(ctx, clauseEnv),
        );
        if (bindings === null) continue;
        for (const pair of bindings.entries()) clauseEnv.set(pair[0], pair[1]);
        if (clause.guard && !this.evalGuard(clause.guard, clauseEnv, ctx)) continue;
        result = yield* this.evalSequence(clause.body, clauseEnv, ctx);
        env.mergeFrom(clauseEnv);
        matched = true;
        break;
      }
      if (!matched) {
        caught = new PawError("try_clause", formatTerm(result));
      }
    }
    if (caught) {
      const errorClass = caught.erlangClass || "error";
      const term = errorTerm(caught);
      let handled = false;
      for (const clause of node.catchClauses) {
        if (clause.errorClass && typeof clause.errorClass === "string") {
          if (clause.errorClass !== errorClass) continue;
        }
        const clauseEnv = env.clone();
        if (clause.errorClass && typeof clause.errorClass === "object") {
          clauseEnv.set(clause.errorClass.variable, atom(errorClass));
        }
        const bindings = tryMatch(
          clause.pattern,
          term,
          clauseEnv,
          this.matchContext(ctx, clauseEnv),
        );
        if (bindings === null) continue;
        for (const pair of bindings.entries()) clauseEnv.set(pair[0], pair[1]);
        if (clause.stackVariable) {
          clauseEnv.set(clause.stackVariable, []);
        }
        if (clause.guard && !this.evalGuard(clause.guard, clauseEnv, ctx)) continue;
        result = yield* this.evalSequence(clause.body, clauseEnv, ctx);
        env.mergeFrom(clauseEnv);
        handled = true;
        break;
      }
      if (!handled) {
        if (node.afterBody) {
          yield* this.evalSequence(node.afterBody, env, ctx);
        }
        throw caught;
      }
    }
    if (node.afterBody) {
      yield* this.evalSequence(node.afterBody, env, ctx);
    }
    return result;
  }
  *evalComprehension(node, env, ctx) {
    const results = [];
    const walk = function* (index, currentEnv, evaluator) {
      if (index >= node.qualifiers.length) {
        const value = yield* evaluator.evalGen(node.expr, currentEnv, ctx);
        results.push(value);
        return;
      }
      const qualifier = node.qualifiers[index];
      if (qualifier.kind === "filter") {
        const value = yield* evaluator.evalGen(qualifier.expr, currentEnv, ctx);
        if (truthy(value)) {
          yield* walk(index + 1, currentEnv, evaluator);
        }
        return;
      }
      if (qualifier.kind === "generator") {
        const source = yield* evaluator.evalGen(qualifier.source, currentEnv, ctx);
        let items;
        if (typeof source === "string") {
          items = Array.from(source).map((ch) => ch.codePointAt(0));
        } else {
          items = listToArray(source);
        }
        for (const item of items) {
          const nextEnv = currentEnv.clone();
          const bindings = tryMatch(
            qualifier.pattern,
            item,
            nextEnv,
            evaluator.matchContext(ctx, nextEnv),
          );
          if (bindings === null) {
            continue;
          }
          for (const pair of bindings.entries()) {
            nextEnv.set(pair[0], pair[1]);
          }
          yield* walk(index + 1, nextEnv, evaluator);
        }
        return;
      }
      if (qualifier.kind === "binaryGenerator") {
        const source = yield* evaluator.evalGen(qualifier.source, currentEnv, ctx);
        const bytes =
          source instanceof Uint8Array ? source : new TextEncoder().encode(String(source));
        for (const byte of bytes) {
          const nextEnv = currentEnv.clone();
          const bindings = tryMatch(
            qualifier.pattern,
            byte,
            nextEnv,
            evaluator.matchContext(ctx, nextEnv),
          );
          if (bindings === null) continue;
          for (const pair of bindings.entries()) nextEnv.set(pair[0], pair[1]);
          yield* walk(index + 1, nextEnv, evaluator);
        }
        return;
      }
      throw new PawError("bad_qualifier", qualifier.kind);
    };
    yield* walk(0, env, this);
    return results;
  }
  *evalBinary(node, env, ctx) {
    const chunks = [];
    let total = 0;
    for (const segment of node.segments) {
      const value = yield* this.evalGen(segment.expr, env, ctx);
      let size = null;
      if (segment.size) {
        size = yield* this.evalGen(segment.size, env, ctx);
      }
      const type = segment.type || "";
      let bytes;
      if (value instanceof Uint8Array) {
        bytes = size === null ? value : value.slice(0, size);
      } else if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
        if (size !== null) bytes = bytes.slice(0, size);
      } else if (typeof value === "number") {
        if (type.includes("float")) {
          const buffer = new ArrayBuffer(8);
          new DataView(buffer).setFloat64(0, value, type.includes("little"));
          bytes = new Uint8Array(buffer);
        } else {
          const bits = size === null ? 8 : size;
          const byteCount = Math.ceil(bits / 8);
          bytes = new Uint8Array(byteCount);
          let remaining = Math.trunc(value);
          if (remaining < 0) {
            remaining += Math.pow(2, bits);
          }
          for (let i = byteCount - 1; i >= 0; i -= 1) {
            bytes[i] = remaining % 256;
            remaining = Math.floor(remaining / 256);
          }
        }
      } else if (Array.isArray(value)) {
        bytes = new Uint8Array(value.map((item) => Number(item) & 255));
      } else {
        throw new PawError("badarg", "bad binary segment " + formatTerm(value));
      }
      chunks.push(bytes);
      total += bytes.length;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
  *evalUnary(node, env, ctx) {
    const value = yield* this.evalGen(node.expr, env, ctx);
    switch (node.op) {
      case "-":
        if (typeof value !== "number") throw new PawError("badarith", formatTerm(value));
        return -value;
      case "+":
        if (typeof value !== "number") throw new PawError("badarith", formatTerm(value));
        return value;
      case "not":
        return boolAtom(!truthy(value));
      case "bnot":
        if (!Number.isInteger(value)) throw new PawError("badarith", formatTerm(value));
        return ~value;
      default:
        throw new PawError("bad_operator", node.op);
    }
  }
  *evalBinaryOp(node, env, ctx) {
    const op = node.op;
    if (op === "andalso") {
      const left = yield* this.evalGen(node.left, env, ctx);
      if (!truthy(left)) {
        return atom("false");
      }
      const right = yield* this.evalGen(node.right, env, ctx);
      return boolAtom(truthy(right));
    }
    if (op === "orelse") {
      const left = yield* this.evalGen(node.left, env, ctx);
      if (truthy(left)) {
        return atom("true");
      }
      const right = yield* this.evalGen(node.right, env, ctx);
      return boolAtom(truthy(right));
    }
    const left = yield* this.evalGen(node.left, env, ctx);
    const right = yield* this.evalGen(node.right, env, ctx);
    return applyOperator(op, left, right);
  }
  *callLocal(name, args, ctx) {
    const moduleName = ctx.module.name;
    if (moduleName) {
      const found = this.vm.lookupFunction(moduleName, name, args.length, ctx);
      if (found) {
        return yield* this.invokeFunction(found, args, ctx);
      }
    }
    for (const imported of ctx.module.imports || []) {
      const has = imported.functions.some(
        (item) => item.name === name && item.arity === args.length,
      );
      if (has) {
        return yield* this.callRemote(imported.module, name, args, ctx);
      }
    }
    const bif = this.vm.callBif(null, name, args, ctx);
    if (bif !== NOT_FOUND) {
      if (isGenerator(bif)) {
        return yield* bif;
      }
      return bif;
    }
    throw new PawError("undef", (moduleName || "?") + ":" + name + "/" + args.length);
  }
  *callRemote(moduleName, name, args, ctx) {
    const bif = this.vm.callBif(moduleName, name, args, ctx);
    if (bif !== NOT_FOUND) {
      if (isGenerator(bif)) {
        return yield* bif;
      }
      return bif;
    }
    const found = this.vm.lookupFunction(moduleName, name, args.length, ctx);
    if (found) {
      return yield* this.invokeFunction(found, args, ctx);
    }
    throw new PawError("undef", moduleName + ":" + name + "/" + args.length);
  }
  *applyFunction(callee, args, ctx) {
    if (callee instanceof PawFunction) {
      if (callee.arity !== args.length) {
        throw new PawError("badarity", callee.toString());
      }
      if (callee.native) {
        const result = callee.native(ctx, args);
        if (isGenerator(result)) {
          return yield* result;
        }
        return result;
      }
      if (callee.clauses) {
        return yield* this.invokeClauses(
          callee.clauses,
          args,
          ctx,
          callee.env,
          callee.moduleContext || ctx.module,
          callee.name,
        );
      }
      if (callee.moduleName && callee.name) {
        return yield* this.callRemote(callee.moduleName, callee.name, args, ctx);
      }
    }
    if (typeof callee === "function") {
      return callee(...args);
    }
    throw new PawError("badfun", formatTerm(callee));
  }
  *invokeFunction(found, args, ctx) {
    if (found.native) {
      const result = found.native(ctx, args);
      if (isGenerator(result)) {
        return yield* result;
      }
      return result;
    }
    return yield* this.invokeClauses(
      found.clauses,
      args,
      ctx,
      found.env || null,
      found.moduleContext,
      found.name,
    );
  }
  *invokeClauses(clauses, args, ctx, capturedEnv, moduleContext, functionName) {
    const callCtx = {
      ...ctx,
      module: moduleContext || ctx.module,
      functionName: functionName || ctx.functionName,
      functionArity: args.length,
    };
    if (ctx.proc) {
      ctx.proc.currentFunction =
        (callCtx.module.name || "?") + ":" + (functionName || "fun") + "/" + args.length;
      if (callCtx.module.name) {
        ctx.proc.moduleName = callCtx.module.name;
        ctx.proc.moduleVersion = callCtx.module.version || 0;
      }
    }
    for (const clause of clauses) {
      if (clause.params.length !== args.length) {
        continue;
      }
      const env = capturedEnv ? capturedEnv.clone() : new Env();
      let matched = true;
      for (let i = 0; i < args.length; i += 1) {
        const bindings = tryMatch(
          clause.params[i],
          args[i],
          env,
          this.matchContext(callCtx, env),
        );
        if (bindings === null) {
          matched = false;
          break;
        }
        for (const pair of bindings.entries()) {
          env.set(pair[0], pair[1]);
        }
      }
      if (!matched) {
        continue;
      }
      if (clause.guard && !this.evalGuard(clause.guard, env, callCtx)) {
        continue;
      }
      return yield* this.evalSequence(clause.body, env, callCtx);
    }
    throw new PawError(
      "function_clause",
      (functionName || "fun") + "/" + args.length + " " + args.map(formatTerm).join(","),
    );
  }
}
export function applyOperator(op, left, right) {
  switch (op) {
    case "+":
      return numeric(left, right, (a, b) => a + b);
    case "-":
      return numeric(left, right, (a, b) => a - b);
    case "*":
      return numeric(left, right, (a, b) => a * b);
    case "/":
      if (typeof left !== "number" || typeof right !== "number" || right === 0) {
        throw new PawError("badarith", formatTerm(left) + " / " + formatTerm(right));
      }
      return left / right;
    case "div":
      integerPair(left, right);
      if (right === 0) throw new PawError("badarith", "div by zero");
      return Math.trunc(left / right);
    case "rem":
      integerPair(left, right);
      if (right === 0) throw new PawError("badarith", "rem by zero");
      return left % right;
    case "band":
      integerPair(left, right);
      return left & right;
    case "bor":
      integerPair(left, right);
      return left | right;
    case "bxor":
      integerPair(left, right);
      return left ^ right;
    case "bsl":
      integerPair(left, right);
      return left << right;
    case "bsr":
      integerPair(left, right);
      return left >> right;
    case "and":
      return boolAtom(truthy(left) && truthy(right));
    case "or":
      return boolAtom(truthy(left) || truthy(right));
    case "xor":
      return boolAtom(truthy(left) !== truthy(right));
    case "==":
      return boolAtom(looseEqual(left, right));
    case "/=":
      return boolAtom(!looseEqual(left, right));
    case "=:=":
      return boolAtom(exactEqual(left, right));
    case "=/=":
      return boolAtom(!exactEqual(left, right));
    case "<":
      return boolAtom(compareTerms(left, right) < 0);
    case "=<":
      return boolAtom(compareTerms(left, right) <= 0);
    case ">":
      return boolAtom(compareTerms(left, right) > 0);
    case ">=":
      return boolAtom(compareTerms(left, right) >= 0);
    case "++":
      return appendTerms(left, right);
    case "--":
      return subtractLists(left, right);
    default:
      throw new PawError("bad_operator", op);
  }
}
function numeric(left, right, fn) {
  if (typeof left !== "number" || typeof right !== "number") {
    throw new PawError("badarith", formatTerm(left) + ", " + formatTerm(right));
  }
  return fn(left, right);
}
function integerPair(left, right) {
  if (!Number.isInteger(left) || !Number.isInteger(right)) {
    throw new PawError("badarith", formatTerm(left) + ", " + formatTerm(right));
  }
}
export function appendTerms(left, right) {
  if (typeof left === "string" && typeof right === "string") {
    return left + right;
  }
  if (typeof left === "string" && Array.isArray(right)) {
    return left + right.map((item) => String.fromCodePoint(item)).join("");
  }
  if (Array.isArray(left) && typeof right === "string") {
    const chars = Array.from(right).map((ch) => ch.codePointAt(0));
    return left.concat(chars);
  }
  if (Array.isArray(left)) {
    if (Array.isArray(right)) {
      return left.concat(right);
    }
    let result = right;
    for (let i = left.length - 1; i >= 0; i -= 1) {
      result = cons(left[i], result);
    }
    return result;
  }
  throw new PawError("badarg", "++ expects lists");
}
export function subtractLists(left, right) {
  if (typeof left === "string" && typeof right === "string") {
    let result = left;
    for (const ch of right) {
      result = result.replace(ch, "");
    }
    return result;
  }
  const rightItems = listToArray(right);
  const result = listToArray(left).slice();
  for (const item of rightItems) {
    const index = result.findIndex((candidate) => exactEqual(candidate, item));
    if (index >= 0) {
      result.splice(index, 1);
    }
  }
  return result;
}
export function makeTuple(items) {
  return tuple(...items);
}
export { Env, isBooleanAtom };
