import { UNIT, makeList, makeLeft, makeRight, makeTuple, makeFuture, isList, showValue } from "./values.mjs";
export const BUILTIN_EFFECTS = {
  State: {
    typeParams: ["S"],
    ops: {
      get: { params: [], returnType: "S" },
      put: { params: ["S"], returnType: "Unit" },
      modify: { params: ["Function"], returnType: "Unit" },
    },
  },
  Reader: {
    typeParams: ["R"],
    ops: {
      ask: { params: [], returnType: "R" },
      local: { params: ["R", "Function"], returnType: "Any" },
    },
  },
  Writer: {
    typeParams: ["W"],
    ops: {
      tell: { params: ["W"], returnType: "Unit" },
      listen: { params: ["Function"], returnType: "Any" },
    },
  },
  Exception: {
    typeParams: ["E"],
    ops: {
      raise: { params: ["E"], returnType: "Nothing" },
      fail: { params: ["String"], returnType: "Nothing" },
    },
  },
  Async: {
    typeParams: [],
    ops: {
      await: { params: ["Future"], returnType: "Any" },
      delay: { params: ["Int"], returnType: "Unit" },
      spawn: { params: ["Function"], returnType: "Future" },
      tick: { params: [], returnType: "Int" },
    },
  },
  Nondet: {
    typeParams: [],
    ops: {
      choose: { params: [], returnType: "Boolean" },
      fail: { params: [], returnType: "Nothing" },
      pick: { params: ["List"], returnType: "Any" },
    },
  },
  Choice: {
    typeParams: [],
    ops: {
      choose: { params: [], returnType: "Boolean" },
      fail: { params: [], returnType: "Nothing" },
    },
  },
  IO: {
    typeParams: [],
    ops: {
      print: { params: ["String"], returnType: "Unit" },
      readLine: { params: [], returnType: "String" },
    },
  },
};
export function makeNativeHandler(effect, ops, returnFn = null, state = {}) {
  return { __handler: true, effect, ops, returnFn, state, native: true };
}
export function stateHandler(initial) {
  const state = { cell: initial, puts: 0, gets: 0 };
  return makeNativeHandler("State", {
    get: (args, resume) => {
      state.gets++;
      return resume(state.cell);
    },
    put: (args, resume) => {
      state.cell = args[0];
      state.puts++;
      return resume(UNIT);
    },
    modify: (args, resume, host) => {
      state.cell = host.call(args[0], [state.cell]);
      state.puts++;
      return resume(UNIT);
    },
  }, (v) => v, state);
}
export function stateHandlerWithFinal(initial) {
  const state = { cell: initial };
  return makeNativeHandler("State", {
    get: (args, resume) => resume(state.cell),
    put: (args, resume) => {
      state.cell = args[0];
      return resume(UNIT);
    },
    modify: (args, resume, host) => {
      state.cell = host.call(args[0], [state.cell]);
      return resume(UNIT);
    },
  }, (v) => makeTuple([v, state.cell]), state);
}
export function readerHandler(envValue) {
  const state = { env: envValue, asks: 0 };
  return makeNativeHandler("Reader", {
    ask: (args, resume) => {
      state.asks++;
      return resume(state.env);
    },
    local: (args, resume, host) => {
      const saved = state.env;
      state.env = args[0];
      let result;
      try {
        result = host.call(args[1], []);
      } finally {
        state.env = saved;
      }
      return resume(result);
    },
  }, (v) => v, state);
}
export function writerHandler() {
  const state = { log: [] };
  return makeNativeHandler("Writer", {
    tell: (args, resume) => {
      state.log.push(args[0]);
      return resume(UNIT);
    },
    listen: (args, resume, host) => {
      const before = state.log.length;
      const result = host.call(args[0], []);
      const heard = state.log.slice(before);
      return resume(makeTuple([result, makeList(heard)]));
    },
  }, (v) => makeTuple([v, makeList(state.log)]), state);
}
export function exceptionHandler() {
  return makeNativeHandler("Exception", {
    raise: (args) => makeLeft(args[0]),
    fail: (args) => makeLeft(args[0]),
  }, (v) => makeRight(v), {});
}
export function optionHandler() {
  return makeNativeHandler("Exception", {
    raise: () => ({ __tag: "None", fields: [], __case: "None" }),
    fail: () => ({ __tag: "None", fields: [], __case: "None" }),
  }, (v) => ({ __tag: "Some", fields: [v], __case: "Some" }), {});
}
export function asyncHandler() {
  const state = { virtualTime: 0, queue: [], spawned: 0 };
  return makeNativeHandler("Async", {
    await: (args, resume) => {
      const future = args[0];
      if (future && future.__tag === "Future") {
        state.virtualTime = Math.max(state.virtualTime, future.virtualTime ?? 0);
        return resume(future.value);
      }
      return resume(future);
    },
    delay: (args, resume) => {
      const ms = typeof args[0] === "number" ? args[0] : 0;
      state.virtualTime += ms;
      state.queue.push({ wakeAt: state.virtualTime });
      return resume(UNIT);
    },
    spawn: (args, resume, host) => {
      state.spawned++;
      const value = host.call(args[0], []);
      return resume(makeFuture(value, state.virtualTime));
    },
    tick: (args, resume) => resume(state.virtualTime),
  }, (v) => v, state);
}
export function asyncHandlerWithTime() {
  const inner = asyncHandler();
  const baseReturn = inner.returnFn;
  inner.returnFn = (v) => makeTuple([baseReturn(v), inner.state.virtualTime]);
  return inner;
}
export function nondetHandler() {
  return makeNativeHandler("Nondet", {
    choose: (args, resume) => {
      const whenTrue = resume(true);
      const whenFalse = resume(false);
      const left = isList(whenTrue) ? whenTrue.items : [whenTrue];
      const right = isList(whenFalse) ? whenFalse.items : [whenFalse];
      return makeList([...left, ...right]);
    },
    fail: () => makeList([]),
    pick: (args, resume) => {
      const xs = isList(args[0]) ? args[0].items : [];
      const out = [];
      for (const x of xs) {
        const branch = resume(x);
        if (isList(branch)) out.push(...branch.items);
        else out.push(branch);
      }
      return makeList(out);
    },
  }, (v) => makeList([v]), {});
}
export function choiceHandler() {
  const handler = nondetHandler();
  handler.effect = "Choice";
  return handler;
}
export function ioHandler(host) {
  const state = { lines: [], input: [...(host?.input ?? [])], inputIndex: 0 };
  return makeNativeHandler("IO", {
    print: (args, resume) => {
      const text = showValue(args[0]);
      state.lines.push(text);
      if (host?.output) host.output.push(text);
      return resume(UNIT);
    },
    readLine: (args, resume) => {
      const line = state.input[state.inputIndex++] ?? "";
      return resume(line);
    },
  }, (v) => v, state);
}
export function composeHandlers(...handlers) {
  return handlers;
}
export function handlerEffectNames(handlers) {
  return handlers.map((h) => h.effect);
}
export function describeHandler(handler) {
  const ops = Object.keys(handler.ops ?? {}).join(", ");
  return `Handler[${handler.effect}] { ${ops} }`;
}
export class EffectRegistry {
  constructor() {
    this.effects = new Map();
    for (const [name, def] of Object.entries(BUILTIN_EFFECTS)) {
      this.effects.set(name, { name, typeParams: def.typeParams, ops: new Map(Object.entries(def.ops)), builtin: true });
    }
  }
  declare(name, typeParams, ops, pos = null) {
    const opMap = new Map();
    for (const op of ops) opMap.set(op.name, op);
    this.effects.set(name, { name, typeParams, ops: opMap, builtin: false, pos });
    return this.effects.get(name);
  }
  has(name) {
    return this.effects.has(name);
  }
  get(name) {
    return this.effects.get(name);
  }
  hasOp(effect, op) {
    return this.effects.get(effect)?.ops.has(op) ?? false;
  }
  opNames(effect) {
    return [...(this.effects.get(effect)?.ops.keys() ?? [])];
  }
  effectNames() {
    return [...this.effects.keys()];
  }
  findEffectForOp(op) {
    const found = [];
    for (const [name, def] of this.effects) if (def.ops.has(op)) found.push(name);
    return found;
  }
}
export function rowFromHandlers(handlers) {
  return new Set(handlers.map((h) => h.effect));
}
export function unhandledEffects(usedRow, handlers) {
  const handled = rowFromHandlers(handlers);
  return [...(usedRow?.effects ?? [])].filter((e) => !handled.has(e));
}
