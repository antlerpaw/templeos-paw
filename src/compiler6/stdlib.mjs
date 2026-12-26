import { CancellationException, KRuntimeError, kotlinException } from "./errors.mjs";
import {
  Channel, CoroutineScope, Deferred, Dispatchers, Flow, Job, Mutex,
  MutableStateFlow, Semaphore, coroutineScope, withTimeout, withTimeoutOrNull,
} from "./runtime.mjs";
import {
  KBuiltin, KChar, KClassRef, KDouble, KExceptionValue, KInstance, KList,
  KLong, KMap, KObject, KPair, KRange, KSet, KTriple, UNIT, compareValues,
  formatValue, isNumericValue, iterableItems, kotlinEquals, kotlinHash,
  typeNameOf, unwrapNumber,
} from "./values.mjs";

export const NOT_FOUND = Symbol("not-found");

export class LazyValue {
  constructor(thunk) {
    this.__kotlinType = "Lazy";
    this.thunk = thunk;
    this.initialized = false;
    this.value = null;
  }
  async get(ctx, interp) {
    if (!this.initialized) {
      this.value = await this.thunk(ctx, interp);
      this.initialized = true;
    }
    return this.value;
  }
  kotlinToString() { return this.initialized ? formatValue(this.value) : "Lazy value not initialized yet."; }
}

export class FlowCollector {
  constructor(emitFn) {
    this.__kotlinType = "FlowCollector";
    this.emitFn = emitFn;
  }
  async emit(value) { await this.emitFn(value); return UNIT; }
  kotlinToString() { return "FlowCollector"; }
}

export class ProducerScope {
  constructor(channel, ctx) {
    this.__kotlinType = "ProducerScope";
    this.channel = channel;
    this.ctx = ctx;
  }
  kotlinToString() { return "ProducerScope"; }
}

export class StringBuilderValue {
  constructor(initial = "") {
    this.__kotlinType = "StringBuilder";
    this.text = String(initial);
  }
  kotlinToString() { return this.text; }
}

export class RegexValue {
  constructor(pattern) {
    this.__kotlinType = "Regex";
    this.pattern = String(pattern);
    this.regex = new RegExp(this.pattern);
  }
  kotlinToString() { return this.pattern; }
}

export class RandomValue {
  constructor(seed = 42) {
    this.__kotlinType = "Random";
    this.state = (Math.trunc(unwrapNumber(seed)) >>> 0) || 0x9e3779b9;
  }
  nextRaw() {
    let x = this.state;
    x ^= x << 13; x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5; x >>>= 0;
    this.state = x;
    return x;
  }
  nextInt(until = null) {
    const raw = this.nextRaw();
    if (until === null || until === undefined) return raw | 0;
    const bound = Math.trunc(unwrapNumber(until));
    if (bound <= 0) throw kotlinException("IllegalArgumentException", "bound must be positive");
    return raw % bound;
  }
  nextDouble() { return this.nextRaw() / 4294967296; }
  nextBoolean() { return (this.nextRaw() & 1) === 1; }
  kotlinToString() { return "Random"; }
}

export const CoroutineStart = Object.freeze({
  __kotlinType: "CoroutineStart",
  DEFAULT: Object.freeze({ __kotlinType: "CoroutineStart", name: "DEFAULT", kotlinToString: () => "DEFAULT" }),
  LAZY: Object.freeze({ __kotlinType: "CoroutineStart", name: "LAZY", kotlinToString: () => "LAZY" }),
  UNDISPATCHED: Object.freeze({ __kotlinType: "CoroutineStart", name: "UNDISPATCHED", kotlinToString: () => "UNDISPATCHED" }),
  ATOMIC: Object.freeze({ __kotlinType: "CoroutineStart", name: "ATOMIC", kotlinToString: () => "ATOMIC" }),
  kotlinToString: () => "CoroutineStart",
});

export const NonCancellable = Object.freeze({
  __kotlinType: "NonCancellable",
  name: "NonCancellable",
  kotlinToString: () => "NonCancellable",
});

function builtin(name, fn, suspend = false) {
  return new KBuiltin(name, fn, { suspend });
}

function needArgs(name, args, min, max = Infinity, pos = null) {
  if (args.length < min || args.length > max) {
    throw kotlinException(
      "IllegalArgumentException",
      `${name} expects ${min === max ? min : `${min}..${max === Infinity ? "n" : max}`} arguments, got ${args.length}`,
      pos,
    );
  }
}

async function callFn(interp, fn, args, ctx, opts = {}) {
  return interp.callValue(fn, args, ctx, opts);
}

function startOptions(named) {
  const start = named ? named.get("start") : null;
  return {
    lazy: Boolean(start && start.name === "LAZY"),
    undispatched: Boolean(start && start.name === "UNDISPATCHED"),
  };
}

export function createGlobalBuiltins() {
  const globals = new Map();
  const add = (name, fn, suspend = false) => globals.set(name, builtin(name, fn, suspend));

  add("println", async (args, ctx) => {
    const text = ctx.output.partial + (args.length === 0 ? "" : formatValue(args[0]));
    ctx.output.partial = "";
    ctx.output.lines.push(text);
    if (ctx.output.onLine) ctx.output.onLine(text);
    return UNIT;
  });
  add("print", async (args, ctx) => {
    const text = args.length === 0 ? "" : formatValue(args[0]);
    ctx.output.partial += text;
    return UNIT;
  });
  add("listOf", async (args) => new KList(args, false));
  add("mutableListOf", async (args) => new KList(args, true));
  add("arrayListOf", async (args) => new KList(args, true));
  add("arrayOf", async (args) => new KList(args, false));
  add("intArrayOf", async (args) => new KList(args.map((a) => Math.trunc(unwrapNumber(a))), true));
  add("doubleArrayOf", async (args) => new KList(args.map((a) => new KDouble(unwrapNumber(a))), true));
  add("emptyList", async () => new KList([], false));
  add("listOfNotNull", async (args) => new KList(args.filter((a) => a !== null), false));
  add("setOf", async (args) => new KSet(args, false));
  add("mutableSetOf", async (args) => new KSet(args, true));
  add("hashSetOf", async (args) => new KSet(args, true));
  add("emptySet", async () => new KSet([], false));
  add("mapOf", async (args, ctx, call) => mapFromPairs(args, false, call.node));
  add("mutableMapOf", async (args, ctx, call) => mapFromPairs(args, true, call.node));
  add("hashMapOf", async (args, ctx, call) => mapFromPairs(args, true, call.node));
  add("linkedMapOf", async (args, ctx, call) => mapFromPairs(args, true, call.node));
  add("emptyMap", async () => new KMap([], false));
  add("Pair", async (args, ctx, call) => {
    needArgs("Pair", args, 2, 2, call.node?.pos);
    return new KPair(args[0], args[1]);
  });
  add("Triple", async (args, ctx, call) => {
    needArgs("Triple", args, 3, 3, call.node?.pos);
    return new KTriple(args[0], args[1], args[2]);
  });
  add("Channel", async (args, ctx) => {
    const capacity = args.length === 0 ? 0 : unwrapNumber(args[0]);
    return new Channel(capacity, ctx.scheduler);
  });
  add("MutableStateFlow", async (args) => new MutableStateFlow(args[0] ?? null));
  add("Mutex", async () => new Mutex());
  add("Semaphore", async (args, ctx, call) => {
    needArgs("Semaphore", args, 1, 1, call.node?.pos);
    return new Semaphore(Math.trunc(unwrapNumber(args[0])));
  });
  add("StringBuilder", async (args) => new StringBuilderValue(args.length ? formatValue(args[0]) : ""));
  add("Regex", async (args) => new RegexValue(formatValue(args[0])));
  add("Random", async (args) => new RandomValue(args.length ? args[0] : 42));
  for (const exc of [
    "Exception", "RuntimeException", "IllegalArgumentException",
    "IllegalStateException", "NullPointerException", "IndexOutOfBoundsException",
    "NoSuchElementException", "ArithmeticException", "ClassCastException",
    "UnsupportedOperationException", "NumberFormatException", "CancellationException",
  ]) {
    add(exc, async (args) => new KExceptionValue(exc, args.length ? formatValue(args[0]) : null));
  }

  add("delay", async (args, ctx, call) => {
    needArgs("delay", args, 1, 1, call.node?.pos);
    return ctx.scheduler.delay(unwrapNumber(args[0]), ctx, call.node?.pos);
  }, true);
  add("yield", async (args, ctx, call) => ctx.scheduler.delay(0, ctx, call.node?.pos), true);
  add("ensureActive", async (args, ctx, call) => {
    if (ctx.job) ctx.job.ensureActive(call.node?.pos);
    return UNIT;
  });
  add("launch", async (args, ctx, call) => launchInScope(ctx, args, call), false);
  add("async", async (args, ctx, call) => asyncInScope(ctx, args, call), false);
  add("produce", async (args, ctx, call) => produceInScope(ctx, args, call), false);
  add("runBlocking", async (args, ctx, call) => {
    const block = args[args.length - 1];
    return coroutineScope(ctx, async (scope, job) => {
      const childCtx = { ...ctx, job, scope, thisValue: scope };
      return callFn(call.interp, block, [], childCtx, { thisValue: scope, hasReceiver: true, label: "runBlocking", boundary: true });
    }, false);
  }, true);
  add("coroutineScope", async (args, ctx, call) => {
    const block = args[args.length - 1];
    return coroutineScope(ctx, async (scope, job) => {
      const childCtx = { ...ctx, job, scope, thisValue: scope };
      return callFn(call.interp, block, [], childCtx, { thisValue: scope, hasReceiver: true, label: "coroutineScope", boundary: true });
    }, false);
  }, true);
  add("supervisorScope", async (args, ctx, call) => {
    const block = args[args.length - 1];
    return coroutineScope(ctx, async (scope, job) => {
      const childCtx = { ...ctx, job, scope, thisValue: scope };
      return callFn(call.interp, block, [], childCtx, { thisValue: scope, hasReceiver: true, label: "supervisorScope", boundary: true });
    }, true);
  }, true);
  add("withTimeout", async (args, ctx, call) => {
    needArgs("withTimeout", args, 2, 2, call.node?.pos);
    return withTimeout(unwrapNumber(args[0]), ctx, async (scope, job) => {
      const childCtx = { ...ctx, job, scope, thisValue: scope };
      return callFn(call.interp, args[1], [], childCtx, { thisValue: scope, hasReceiver: true, label: "withTimeout", boundary: true });
    }, call.node?.pos);
  }, true);
  add("withTimeoutOrNull", async (args, ctx, call) => {
    needArgs("withTimeoutOrNull", args, 2, 2, call.node?.pos);
    return withTimeoutOrNull(unwrapNumber(args[0]), ctx, async (scope, job) => {
      const childCtx = { ...ctx, job, scope, thisValue: scope };
      return callFn(call.interp, args[1], [], childCtx, { thisValue: scope, hasReceiver: true, label: "withTimeoutOrNull", boundary: true });
    }, call.node?.pos);
  }, true);
  add("withContext", async (args, ctx, call) => {
    needArgs("withContext", args, 2, 2, call.node?.pos);
    if (args[0] === NonCancellable) {
      const { Job: JobClass } = await import("./runtime.mjs");
      const job = new JobClass(null, ctx.scheduler, "scope");
      const scope = new CoroutineScope(job, ctx.scheduler);
      try {
        const childCtx = { ...ctx, job, scope, thisValue: scope };
        const result = await callFn(call.interp, args[1], [], childCtx, { thisValue: scope, hasReceiver: true, boundary: true });
        await job.waitChildren();
        return result;
      } finally {
        job.finish(null);
      }
    }
    return coroutineScope(ctx, async (scope, job) => {
      const childCtx = { ...ctx, job, scope, thisValue: scope };
      return callFn(call.interp, args[1], [], childCtx, { thisValue: scope, hasReceiver: true, boundary: true });
    }, false);
  }, true);
  add("awaitAll", async (args, ctx) => {
    const deferreds = args.length === 1 && args[0] instanceof KList ? args[0].items : args;
    const out = [];
    for (const d of deferreds) {
      if (!(d instanceof Deferred)) throw kotlinException("ClassCastException", "awaitAll expects Deferred values");
      out.push(await d.awaitValue(ctx));
    }
    return new KList(out, false);
  }, true);
  add("joinAll", async (args, ctx) => {
    const jobs = args.length === 1 && args[0] instanceof KList ? args[0].items : args;
    for (const j of jobs) {
      if (!(j instanceof Job)) throw kotlinException("ClassCastException", "joinAll expects Job values");
      await j.join(ctx);
    }
    return UNIT;
  }, true);
  add("flow", async (args, ctx, call) => {
    const block = args[args.length - 1];
    return new Flow(async (emit, flowCtx) => {
      const collector = new FlowCollector(emit);
      const childCtx = { ...(flowCtx ?? ctx), thisValue: collector };
      await callFn(call.interp, block, [], childCtx, { thisValue: collector, hasReceiver: true, boundary: true });
    });
  });
  add("flowOf", async (args) => new Flow(async (emit) => {
    for (const value of args) await emit(value);
  }));
  add("emptyFlow", async () => new Flow(async () => {}));
  add("channelFlow", async (args, ctx, call) => {
    const block = args[args.length - 1];
    return new Flow(async (emit, flowCtx) => {
      const channel = new Channel(Infinity, (flowCtx ?? ctx).scheduler);
      const producer = new ProducerScope(channel, flowCtx ?? ctx);
      const scope = (flowCtx ?? ctx).scope;
      const job = scope.launch(async (childJob) => {
        const childCtx = { ...(flowCtx ?? ctx), job: childJob, scope: new CoroutineScope(childJob, (flowCtx ?? ctx).scheduler), thisValue: producer };
        try {
          await callFn(call.interp, block, [], childCtx, { thisValue: producer, hasReceiver: true, boundary: true });
        } finally {
          channel.close();
        }
      });
      try {
        for (;;) {
          let value;
          try {
            value = await channel.receive(flowCtx ?? ctx);
          } catch (err) {
            if (err && err.kotlinType === "ClosedReceiveChannelException") break;
            throw err;
          }
          await emit(value);
        }
        await job.join(flowCtx ?? ctx);
        if (job.failure) throw job.failure;
      } catch (err) {
        job.cancel(err);
        throw err;
      }
    });
  });
  add("lazy", async (args, ctx, call) => {
    const block = args[args.length - 1];
    return new LazyValue(async (lazyCtx, interp) => callFn(interp ?? call.interp, block, [], lazyCtx ?? ctx, {}));
  });
  add("repeat", async (args, ctx, call) => {
    needArgs("repeat", args, 2, 2, call.node?.pos);
    const times = Math.trunc(unwrapNumber(args[0]));
    if (times < 0) throw kotlinException("IllegalArgumentException", `Count 'times' must be non-negative, but was $times`.replace("$times", String(times)), call.node?.pos);
    for (let i = 0; i < times; i++) {
      await callFn(call.interp, args[1], [i], ctx, { label: "repeat" });
    }
    return UNIT;
  });
  add("check", async (args, ctx, call) => {
    if (!args[0]) {
      const message = args.length > 1 ? formatValue(await callFn(call.interp, args[1], [], ctx, {})) : "Check failed.";
      throw kotlinException("IllegalStateException", message, call.node?.pos);
    }
    return UNIT;
  });
  add("require", async (args, ctx, call) => {
    if (!args[0]) {
      const message = args.length > 1 ? formatValue(await callFn(call.interp, args[1], [], ctx, {})) : "Failed requirement.";
      throw kotlinException("IllegalArgumentException", message, call.node?.pos);
    }
    return UNIT;
  });
  add("error", async (args, ctx, call) => {
    throw kotlinException("IllegalStateException", formatValue(args[0]), call.node?.pos);
  });
  add("TODO", async (args, ctx, call) => {
    throw kotlinException("UnsupportedOperationException", args.length ? formatValue(args[0]) : "An operation is not implemented.", call.node?.pos);
  });
  add("measureTimeMillis", async (args, ctx, call) => {
    const start = ctx.scheduler.now;
    await callFn(call.interp, args[args.length - 1], [], ctx, {});
    return ctx.scheduler.now - start;
  }, true);
  add("buildList", async (args, ctx, call) => {
    const list = new KList([], true);
    await callFn(call.interp, args[args.length - 1], [], { ...ctx, thisValue: list }, { thisValue: list, hasReceiver: true });
    return new KList(list.items, false);
  });
  add("buildSet", async (args, ctx, call) => {
    const set = new KSet([], true);
    await callFn(call.interp, args[args.length - 1], [], { ...ctx, thisValue: set }, { thisValue: set, hasReceiver: true });
    return new KSet(set.items, false);
  });
  add("buildMap", async (args, ctx, call) => {
    const map = new KMap([], true);
    await callFn(call.interp, args[args.length - 1], [], { ...ctx, thisValue: map }, { thisValue: map, hasReceiver: true });
    return new KMap(map.entriesList, false);
  });
  add("minOf", async (args) => extremum(args, -1));
  add("maxOf", async (args) => extremum(args, 1));
  add("abs", async (args) => numericMath(args[0], Math.abs));
  add("sqrt", async (args) => new KDouble(Math.sqrt(unwrapNumber(args[0]))));
  add("pow", async (args) => new KDouble(Math.pow(unwrapNumber(args[0]), unwrapNumber(args[1]))));
  add("floor", async (args) => new KDouble(Math.floor(unwrapNumber(args[0]))));
  add("ceil", async (args) => new KDouble(Math.ceil(unwrapNumber(args[0]))));
  add("round", async (args) => new KDouble(Math.round(unwrapNumber(args[0]))));
  add("sin", async (args) => new KDouble(Math.sin(unwrapNumber(args[0]))));
  add("cos", async (args) => new KDouble(Math.cos(unwrapNumber(args[0]))));
  add("tan", async (args) => new KDouble(Math.tan(unwrapNumber(args[0]))));
  add("exp", async (args) => new KDouble(Math.exp(unwrapNumber(args[0]))));
  add("ln", async (args) => new KDouble(Math.log(unwrapNumber(args[0]))));
  add("log10", async (args) => new KDouble(Math.log10(unwrapNumber(args[0]))));
  globals.set("PI", new KDouble(Math.PI));
  globals.set("E", new KDouble(Math.E));
  globals.set("Dispatchers", Dispatchers);
  globals.set("CoroutineStart", CoroutineStart);
  globals.set("NonCancellable", NonCancellable);
  globals.set("Unit", UNIT);
  return globals;
}

function mapFromPairs(args, mutable, node) {
  const entries = [];
  for (const arg of args) {
    if (!(arg instanceof KPair)) {
      throw kotlinException("IllegalArgumentException", "mapOf expects Pair arguments created with 'to'", node?.pos);
    }
    entries.push([arg.first, arg.second]);
  }
  return new KMap(entries, mutable);
}

function extremum(args, sign) {
  if (args.length === 0) throw kotlinException("IllegalArgumentException", "minOf/maxOf expects at least one argument");
  let best = args[0];
  for (const value of args.slice(1)) {
    if (compareValues(value, best) * sign > 0) best = value;
  }
  return best;
}

function numericMath(value, fn) {
  const result = fn(unwrapNumber(value));
  if (value instanceof KDouble) return new KDouble(result);
  if (value instanceof KLong) return new KLong(result);
  return result;
}

export function launchInScope(ctx, args, call) {
  if (!ctx.scope) throw kotlinException("IllegalStateException", "launch requires a CoroutineScope", call.node?.pos);
  const block = args[args.length - 1];
  const opts = startOptions(call.named);
  return ctx.scope.launch(async (job) => {
    const childCtx = { ...ctx, job, scope: new CoroutineScope(job, ctx.scheduler), thisValue: null };
    const scope = childCtx.scope;
    childCtx.thisValue = scope;
    return callFn(call.interp, block, [], childCtx, { thisValue: scope, hasReceiver: true, label: "launch", boundary: true });
  }, opts);
}

export function asyncInScope(ctx, args, call) {
  if (!ctx.scope) throw kotlinException("IllegalStateException", "async requires a CoroutineScope", call.node?.pos);
  const block = args[args.length - 1];
  const opts = startOptions(call.named);
  return ctx.scope.asyncDeferred(async (job) => {
    const childCtx = { ...ctx, job, scope: new CoroutineScope(job, ctx.scheduler), thisValue: null };
    const scope = childCtx.scope;
    childCtx.thisValue = scope;
    return callFn(call.interp, block, [], childCtx, { thisValue: scope, hasReceiver: true, label: "async", boundary: true });
  }, opts);
}

export function produceInScope(ctx, args, call) {
  if (!ctx.scope) throw kotlinException("IllegalStateException", "produce requires a CoroutineScope", call.node?.pos);
  const block = args[args.length - 1];
  const capacityArg = call.named && call.named.has("capacity") ? call.named.get("capacity")
    : args.length > 1 ? args[0] : 0;
  const channel = new Channel(unwrapNumber(capacityArg), ctx.scheduler);
  const producer = new ProducerScope(channel, ctx);
  ctx.scope.launch(async (job) => {
    const childCtx = { ...ctx, job, scope: new CoroutineScope(job, ctx.scheduler), thisValue: producer };
    try {
      await callFn(call.interp, block, [], childCtx, { thisValue: producer, hasReceiver: true, label: "produce", boundary: true });
    } finally {
      channel.close();
    }
  });
  return channel;
}

export async function getMemberProperty(interp, receiver, name, ctx, node) {
  if (receiver === null || receiver === undefined) return NOT_FOUND;
  if (typeof receiver === "string") {
    if (name === "length") return receiver.length;
    if (name === "lastIndex") return receiver.length - 1;
    if (name === "indices") return new KRange(0, receiver.length - 1, 1, true, "Int");
    return NOT_FOUND;
  }
  if (receiver instanceof KList || receiver instanceof KSet || receiver instanceof KMap) {
    if (name === "size") return receiver.size;
    if (name === "lastIndex" && receiver instanceof KList) return receiver.size - 1;
    if (name === "indices" && receiver instanceof KList) return new KRange(0, receiver.size - 1, 1, true, "Int");
    if (receiver instanceof KMap && name === "keys") return new KSet(receiver.entriesList.map(([k]) => k), receiver.mutable);
    if (receiver instanceof KMap && name === "values") return new KList(receiver.entriesList.map(([, v]) => v), false);
    if (receiver instanceof KMap && name === "entries") {
      return new KSet(receiver.entriesList.map(([k, v]) => new KPair(k, v)), false);
    }
    return NOT_FOUND;
  }
  if (receiver instanceof KPair) {
    if (name === "first" || name === "key") return receiver.first;
    if (name === "second" || name === "value") return receiver.second;
    return NOT_FOUND;
  }
  if (receiver instanceof KTriple) {
    if (name === "first") return receiver.first;
    if (name === "second") return receiver.second;
    if (name === "third") return receiver.third;
    return NOT_FOUND;
  }
  if (receiver instanceof KRange) {
    if (name === "first") return receiver.start;
    if (name === "last") return receiver.inclusive ? receiver.end : wrapRangeEnd(receiver);
    if (name === "step") return receiver.step;
    if (name === "start") return receiver.start;
    if (name === "endInclusive") return receiver.end;
    return NOT_FOUND;
  }
  if (receiver instanceof Job) {
    if (name === "isActive") return receiver.isActive;
    if (name === "isCompleted") return receiver.isCompleted;
    if (name === "isCancelled") return receiver.isCancelled;
    if (receiver instanceof Deferred && name === "isCompletedExceptionally") return receiver.isCompletedExceptionally;
    return NOT_FOUND;
  }
  if (receiver instanceof CoroutineScope) {
    if (name === "isActive") return receiver.isActive;
    if (name === "coroutineContext") return receiver;
    return NOT_FOUND;
  }
  if (receiver instanceof Channel) {
    if (name === "isClosedForSend") return receiver.isClosedForSend;
    if (name === "isClosedForReceive") return receiver.isClosedForReceive;
    if (name === "isEmpty") return receiver.isEmpty;
    return NOT_FOUND;
  }
  if (receiver instanceof MutableStateFlow) {
    if (name === "value") return receiver.value;
    return NOT_FOUND;
  }
  if (receiver instanceof Mutex) {
    if (name === "isLocked") return receiver.isLocked;
    return NOT_FOUND;
  }
  if (receiver instanceof Semaphore) {
    if (name === "availablePermits") return receiver.availablePermits;
    return NOT_FOUND;
  }
  if (receiver instanceof KChar) {
    if (name === "code") return receiver.code;
    return NOT_FOUND;
  }
  if (receiver instanceof KExceptionValue) {
    if (name === "message") return receiver.message;
    if (name === "cause") return null;
    return NOT_FOUND;
  }
  if (receiver instanceof StringBuilderValue) {
    if (name === "length") return receiver.text.length;
    return NOT_FOUND;
  }
  if (receiver instanceof RegexValue) {
    if (name === "pattern") return receiver.pattern;
    return NOT_FOUND;
  }
  if (receiver instanceof LazyValue) {
    if (name === "value") return receiver.get(ctx, interp);
    if (name === "isInitialized") return receiver.initialized;
    return NOT_FOUND;
  }
  if (receiver instanceof KClassRef) {
    if (name === "simpleName") return receiver.name;
    if (name === "qualifiedName") return receiver.name;
    return NOT_FOUND;
  }
  if (receiver === Dispatchers || receiver === CoroutineStart) {
    if (Object.prototype.hasOwnProperty.call(receiver, name)) return receiver[name];
    return NOT_FOUND;
  }
  if (receiver && typeof receiver === "object" && name in receiver && !name.startsWith("_")) {
    const value = receiver[name];
    if (typeof value !== "function") return value;
  }
  return NOT_FOUND;
}

function wrapRangeEnd(range) {
  const end = unwrapNumber(range.end);
  const start = unwrapNumber(range.start);
  const adjusted = start <= end ? end - 1 : end + 1;
  if (range.start instanceof KChar) return new KChar(String.fromCharCode(adjusted));
  if (range.start instanceof KLong) return new KLong(adjusted);
  return adjusted;
}

export async function setMemberProperty(interp, receiver, name, value, ctx, node) {
  if (receiver instanceof MutableStateFlow && name === "value") {
    receiver.value = value;
    return true;
  }
  if (receiver instanceof StringBuilderValue && name === "length") {
    const len = Math.trunc(unwrapNumber(value));
    receiver.text = receiver.text.slice(0, len).padEnd(len, "\0");
    return true;
  }
  return false;
}

async function scopeFunction(interp, receiver, name, args, ctx, call) {
  const block = args[args.length - 1];
  switch (name) {
    case "let":
      return callFn(interp, block, [receiver], ctx, { label: "let" });
    case "also":
      await callFn(interp, block, [receiver], ctx, { label: "also" });
      return receiver;
    case "run":
      return callFn(interp, block, [], { ...ctx, thisValue: receiver }, { thisValue: receiver, hasReceiver: true, label: "run" });
    case "apply":
      await callFn(interp, block, [], { ...ctx, thisValue: receiver }, { thisValue: receiver, hasReceiver: true, label: "apply" });
      return receiver;
    case "takeIf": {
      const ok = await callFn(interp, block, [receiver], ctx, { label: "takeIf" });
      return ok ? receiver : null;
    }
    case "takeUnless": {
      const ok = await callFn(interp, block, [receiver], ctx, { label: "takeUnless" });
      return ok ? null : receiver;
    }
    default:
      return NOT_FOUND;
  }
}

export async function callMember(interp, receiver, name, args, ctx, call) {
  const node = call.node;
  if (["let", "also", "run", "apply", "takeIf", "takeUnless"].includes(name) && args.length >= 1) {
    return scopeFunction(interp, receiver, name, args, ctx, call);
  }
  if (name === "toString" && args.length === 0) return formatValue(receiver);
  if (name === "hashCode" && args.length === 0) return kotlinHash(receiver);
  if (name === "equals" && args.length === 1) return kotlinEquals(receiver, args[0]);

  if (receiver instanceof CoroutineScope) {
    if (name === "launch") return launchInScope({ ...ctx, scope: receiver, job: receiver.job }, args, call);
    if (name === "async") return asyncInScope({ ...ctx, scope: receiver, job: receiver.job }, args, call);
    if (name === "produce") return produceInScope({ ...ctx, scope: receiver, job: receiver.job }, args, call);
    if (name === "cancel") { receiver.cancel(args[0] instanceof KExceptionValue ? exceptionToError(args[0], node) : null); return UNIT; }
    if (name === "ensureActive") { receiver.ensureActive(); return UNIT; }
    return NOT_FOUND;
  }
  if (receiver instanceof ProducerScope) {
    if (name === "send") { await receiver.channel.send(args[0], ctx); return UNIT; }
    if (name === "trySend") return receiver.channel.trySend(args[0]);
    if (name === "close") { receiver.channel.close(); return UNIT; }
    if (name === "launch") return launchInScope(ctx, args, call);
    if (name === "async") return asyncInScope(ctx, args, call);
    return NOT_FOUND;
  }
  if (receiver instanceof FlowCollector) {
    if (name === "emit") { await receiver.emit(args[0]); return UNIT; }
    if (name === "emitAll") {
      const source = args[0];
      if (source instanceof Flow) await source.collect(async (v) => receiver.emit(v), ctx);
      else for (const item of iterableItems(source, node?.pos)) await receiver.emit(item);
      return UNIT;
    }
    return NOT_FOUND;
  }
  if (receiver instanceof Job) {
    if (name === "cancel") {
      receiver.cancel(args[0] instanceof KExceptionValue ? exceptionToError(args[0], node) : null);
      return UNIT;
    }
    if (name === "join") return receiver.join(ctx);
    if (name === "start") return receiver.startLazy();
    if (name === "cancelAndJoin") {
      receiver.cancel();
      await receiver.join(ctx);
      return UNIT;
    }
    if (name === "invokeOnCompletion") {
      const handler = args[args.length - 1];
      receiver.donePromise.then(async () => {
        try { await callFn(interp, handler, [receiver.failure ? exceptionValueOf(receiver.failure) : null], ctx, {}); }
        catch { /* completion handler errors are uncaught in Kotlin too */ }
      });
      return UNIT;
    }
    if (receiver instanceof Deferred && name === "await") return receiver.awaitValue(ctx);
    if (receiver instanceof Deferred && name === "getCompletionExceptionOrNull") {
      return receiver.failure ? exceptionValueOf(receiver.failure) : null;
    }
    return NOT_FOUND;
  }
  if (receiver instanceof Channel) {
    if (name === "send") { await receiver.send(args[0], ctx); return UNIT; }
    if (name === "trySend") return receiver.trySend(args[0]);
    if (name === "receive") return receiver.receive(ctx);
    if (name === "tryReceive") return receiver.tryReceive();
    if (name === "receiveCatching") {
      try { return await receiver.receive(ctx); }
      catch (err) { if (err && err.kotlinType === "ClosedReceiveChannelException") return null; throw err; }
    }
    if (name === "close") return receiver.close();
    if (name === "cancel") { receiver.cancel(); return UNIT; }
    if (name === "consumeEach") {
      const block = args[args.length - 1];
      for (;;) {
        let value;
        try { value = await receiver.receive(ctx); }
        catch (err) {
          if (err && err.kotlinType === "ClosedReceiveChannelException") break;
          throw err;
        }
        await callFn(interp, block, [value], ctx, { label: "consumeEach" });
      }
      return UNIT;
    }
    if (name === "receiveAsFlow" || name === "consumeAsFlow") {
      const channel = receiver;
      return new Flow(async (emit, flowCtx) => {
        for (;;) {
          let value;
          try { value = await channel.receive(flowCtx ?? ctx); }
          catch (err) {
            if (err && err.kotlinType === "ClosedReceiveChannelException") break;
            throw err;
          }
          await emit(value);
        }
      });
    }
    return NOT_FOUND;
  }
  if (receiver instanceof MutableStateFlow) {
    if (name === "tryEmit") return receiver.tryEmit(args[0]);
    if (name === "emit") { receiver.value = args[0]; return UNIT; }
    if (name === "update") {
      const fn = args[args.length - 1];
      receiver.value = await callFn(interp, fn, [receiver.value], ctx, { label: "update" });
      return UNIT;
    }
    if (name === "compareAndSet") {
      if (kotlinEquals(receiver.value, args[0])) { receiver.value = args[1]; return true; }
      return false;
    }
  }
  if (receiver instanceof Flow) return flowMember(interp, receiver, name, args, ctx, call);
  if (receiver instanceof Mutex) {
    if (name === "lock") return receiver.lock(ctx);
    if (name === "unlock") return receiver.unlock();
    if (name === "tryLock") return receiver.tryLock();
    if (name === "withLock") {
      const block = args[args.length - 1];
      return receiver.withLock(ctx, () => callFn(interp, block, [], ctx, { label: "withLock" }));
    }
    return NOT_FOUND;
  }
  if (receiver instanceof Semaphore) {
    if (name === "acquire") return receiver.acquire(ctx);
    if (name === "release") return receiver.release();
    if (name === "tryAcquire") return receiver.tryAcquire();
    if (name === "withPermit") {
      const block = args[args.length - 1];
      return receiver.withPermit(ctx, () => callFn(interp, block, [], ctx, { label: "withPermit" }));
    }
    return NOT_FOUND;
  }
  if (typeof receiver === "string") return stringMember(interp, receiver, name, args, ctx, call);
  if (receiver instanceof KChar) return charMember(receiver, name, args, node);
  if (isNumericValue(receiver)) return numberMember(receiver, name, args, node);
  if (typeof receiver === "boolean") return booleanMember(receiver, name, args);
  if (receiver instanceof KList) return listMember(interp, receiver, name, args, ctx, call);
  if (receiver instanceof KSet) return setMember(interp, receiver, name, args, ctx, call);
  if (receiver instanceof KMap) return mapMember(interp, receiver, name, args, ctx, call);
  if (receiver instanceof KPair) {
    if (name === "toList") return new KList([receiver.first, receiver.second], false);
    if (name === "copy") return new KPair(args[0] ?? receiver.first, args[1] ?? receiver.second);
    return NOT_FOUND;
  }
  if (receiver instanceof KTriple) {
    if (name === "toList") return new KList([receiver.first, receiver.second, receiver.third], false);
    return NOT_FOUND;
  }
  if (receiver instanceof KRange) return rangeMember(interp, receiver, name, args, ctx, call);
  if (receiver instanceof StringBuilderValue) return stringBuilderMember(receiver, name, args);
  if (receiver instanceof RegexValue) return regexMember(interp, receiver, name, args, ctx, call);
  if (receiver instanceof RandomValue) return randomMember(receiver, name, args, node);
  if (receiver instanceof KExceptionValue) {
    if (name === "printStackTrace") {
      ctx.output.lines.push(receiver.toString());
      return UNIT;
    }
    return NOT_FOUND;
  }
  return NOT_FOUND;
}

export function exceptionToError(value, node) {
  if (value.typeName === "CancellationException") return new CancellationException(value.message ?? "Job was cancelled", node?.pos);
  return new KRuntimeError(value.message ?? value.typeName, node?.pos, value.typeName);
}

export function exceptionValueOf(err) {
  if (err instanceof KExceptionValue) return err;
  const type = err && err.kotlinType ? err.kotlinType : "RuntimeException";
  const message = err && err.rawMessage ? err.rawMessage : err ? err.message : null;
  return new KExceptionValue(type, message);
}

async function flowMember(interp, flow, name, args, ctx, call) {
  const block = args[args.length - 1];
  switch (name) {
    case "collect": {
      if (args.length === 0) {
        await flow.collect(async () => {}, ctx);
        return UNIT;
      }
      await flow.collect(async (v) => { await callFn(interp, block, [v], ctx, { label: "collect" }); }, ctx);
      return UNIT;
    }
    case "map":
      return flow.map(async (v, flowCtx) => callFn(interp, block, [v], flowCtx ?? ctx, { label: "map" }));
    case "filter":
      return flow.filter(async (v, flowCtx) => Boolean(await callFn(interp, block, [v], flowCtx ?? ctx, { label: "filter" })));
    case "filterNot":
      return flow.filter(async (v, flowCtx) => !await callFn(interp, block, [v], flowCtx ?? ctx, { label: "filterNot" }));
    case "onEach":
      return flow.onEach(async (v, flowCtx) => { await callFn(interp, block, [v], flowCtx ?? ctx, { label: "onEach" }); });
    case "onStart":
      return new Flow(async (emit, flowCtx) => {
        const collector = new FlowCollector(emit);
        await callFn(interp, block, [], { ...(flowCtx ?? ctx), thisValue: collector }, { thisValue: collector, hasReceiver: true, label: "onStart" });
        await flow.collect(emit, flowCtx ?? ctx);
      });
    case "onCompletion":
      return new Flow(async (emit, flowCtx) => {
        let error = null;
        try {
          await flow.collect(emit, flowCtx ?? ctx);
        } catch (err) {
          error = err;
        }
        const collector = new FlowCollector(emit);
        await callFn(interp, block, [error ? exceptionValueOf(error) : null], { ...(flowCtx ?? ctx), thisValue: collector }, { thisValue: collector, hasReceiver: true, label: "onCompletion" });
        if (error) throw error;
      });
    case "transform":
      return flow.transform(async (v, emit, flowCtx) => {
        const collector = new FlowCollector(emit);
        await callFn(interp, block, [v], { ...(flowCtx ?? ctx), thisValue: collector }, { thisValue: collector, hasReceiver: true, label: "transform" });
      });
    case "take":
      return flow.take(Math.trunc(unwrapNumber(args[0])));
    case "drop":
      return flow.drop(Math.trunc(unwrapNumber(args[0])));
    case "distinctUntilChanged":
      return flow.distinctUntilChanged();
    case "catch":
      return flow.catchFlow(async (err, emit, flowCtx) => {
        const collector = new FlowCollector(emit);
        await callFn(interp, block, [exceptionValueOf(err)], { ...(flowCtx ?? ctx), thisValue: collector }, { thisValue: collector, hasReceiver: true, label: "catch" });
      });
    case "flowOn":
      return flow;
    case "toList": {
      const out = [];
      await flow.collect(async (v) => { out.push(v); }, ctx);
      return new KList(out, false);
    }
    case "toSet": {
      const out = new KSet([], true);
      await flow.collect(async (v) => { out.addInternal(v); }, ctx);
      return new KSet(out.items, false);
    }
    case "first": {
      let found = false;
      let result = null;
      await flow.take(1).collect(async (v) => { found = true; result = v; }, ctx);
      if (!found) throw kotlinException("NoSuchElementException", "Flow is empty", call.node?.pos);
      return result;
    }
    case "firstOrNull": {
      let result = null;
      await flow.take(1).collect(async (v) => { result = v; }, ctx);
      return result;
    }
    case "single": {
      const items = [];
      await flow.collect(async (v) => { items.push(v); }, ctx);
      if (items.length !== 1) throw kotlinException("IllegalStateException", `Flow has ${items.length} elements`, call.node?.pos);
      return items[0];
    }
    case "count": {
      let count = 0;
      if (args.length === 0) {
        await flow.collect(async () => { count++; }, ctx);
      } else {
        await flow.collect(async (v) => {
          if (await callFn(interp, block, [v], ctx, { label: "count" })) count++;
        }, ctx);
      }
      return count;
    }
    case "fold": {
      let acc = args[0];
      await flow.collect(async (v) => { acc = await callFn(interp, block, [acc, v], ctx, { label: "fold" }); }, ctx);
      return acc;
    }
    case "reduce": {
      let acc = null;
      let has = false;
      await flow.collect(async (v) => {
        if (!has) { acc = v; has = true; }
        else acc = await callFn(interp, block, [acc, v], ctx, { label: "reduce" });
      }, ctx);
      if (!has) throw kotlinException("UnsupportedOperationException", "Empty flow can't be reduced.", call.node?.pos);
      return acc;
    }
    case "launchIn": {
      const scope = args[0];
      if (!(scope instanceof CoroutineScope)) throw kotlinException("ClassCastException", "launchIn expects CoroutineScope", call.node?.pos);
      return scope.launch(async (job) => {
        const childCtx = { ...ctx, job, scope: new CoroutineScope(job, ctx.scheduler) };
        await flow.collect(async () => {}, childCtx);
      });
    }
    default:
      return NOT_FOUND;
  }
}

async function asyncSort(items, compare) {
  if (items.length <= 1) return [...items];
  const mid = Math.floor(items.length / 2);
  const left = await asyncSort(items.slice(0, mid), compare);
  const right = await asyncSort(items.slice(mid), compare);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (await compare(left[i], right[j]) <= 0) out.push(left[i++]);
    else out.push(right[j++]);
  }
  return out.concat(left.slice(i), right.slice(j));
}

function requireMutable(collection, op, node) {
  if (!collection.mutable) {
    throw kotlinException("UnsupportedOperationException", `${op} requires a mutable collection`, node?.pos);
  }
}

async function collectionCommon(interp, items, name, args, ctx, call, makeList) {
  const block = args[args.length - 1];
  const pos = call.node?.pos;
  switch (name) {
    case "isEmpty": return items.length === 0;
    case "isNotEmpty": return items.length > 0;
    case "contains": return items.some((x) => kotlinEquals(x, args[0]));
    case "containsAll": return iterableItems(args[0], pos).every((y) => items.some((x) => kotlinEquals(x, y)));
    case "indexOf": return items.findIndex((x) => kotlinEquals(x, args[0]));
    case "lastIndexOf": {
      for (let i = items.length - 1; i >= 0; i--) if (kotlinEquals(items[i], args[0])) return i;
      return -1;
    }
    case "first": {
      if (args.length === 0) {
        if (items.length === 0) throw kotlinException("NoSuchElementException", "List is empty.", pos);
        return items[0];
      }
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "first" })) return item;
      throw kotlinException("NoSuchElementException", "No element matching predicate", pos);
    }
    case "firstOrNull": {
      if (args.length === 0) return items.length ? items[0] : null;
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "firstOrNull" })) return item;
      return null;
    }
    case "last": {
      if (args.length === 0) {
        if (items.length === 0) throw kotlinException("NoSuchElementException", "List is empty.", pos);
        return items[items.length - 1];
      }
      for (let i = items.length - 1; i >= 0; i--) {
        if (await callFn(interp, block, [items[i]], ctx, { label: "last" })) return items[i];
      }
      throw kotlinException("NoSuchElementException", "No element matching predicate", pos);
    }
    case "lastOrNull": {
      if (args.length === 0) return items.length ? items[items.length - 1] : null;
      for (let i = items.length - 1; i >= 0; i--) {
        if (await callFn(interp, block, [items[i]], ctx, { label: "lastOrNull" })) return items[i];
      }
      return null;
    }
    case "single": {
      const matching = [];
      for (const item of items) {
        if (args.length === 0 || await callFn(interp, block, [item], ctx, { label: "single" })) matching.push(item);
      }
      if (matching.length !== 1) throw kotlinException("IllegalStateException", `Collection has ${matching.length} matching elements`, pos);
      return matching[0];
    }
    case "singleOrNull": {
      const matching = [];
      for (const item of items) {
        if (args.length === 0 || await callFn(interp, block, [item], ctx, { label: "singleOrNull" })) matching.push(item);
      }
      return matching.length === 1 ? matching[0] : null;
    }
    case "map": {
      const out = [];
      for (const item of items) out.push(await callFn(interp, block, [item], ctx, { label: "map" }));
      return makeList(out);
    }
    case "mapIndexed": {
      const out = [];
      for (let i = 0; i < items.length; i++) out.push(await callFn(interp, block, [i, items[i]], ctx, { label: "mapIndexed" }));
      return makeList(out);
    }
    case "mapNotNull": {
      const out = [];
      for (const item of items) {
        const value = await callFn(interp, block, [item], ctx, { label: "mapNotNull" });
        if (value !== null) out.push(value);
      }
      return makeList(out);
    }
    case "filter": {
      const out = [];
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "filter" })) out.push(item);
      return makeList(out);
    }
    case "filterNot": {
      const out = [];
      for (const item of items) if (!await callFn(interp, block, [item], ctx, { label: "filterNot" })) out.push(item);
      return makeList(out);
    }
    case "filterNotNull":
      return makeList(items.filter((x) => x !== null));
    case "forEach": {
      for (const item of items) await callFn(interp, block, [item], ctx, { label: "forEach" });
      return UNIT;
    }
    case "forEachIndexed": {
      for (let i = 0; i < items.length; i++) await callFn(interp, block, [i, items[i]], ctx, { label: "forEachIndexed" });
      return UNIT;
    }
    case "onEach": {
      for (const item of items) await callFn(interp, block, [item], ctx, { label: "onEach" });
      return makeList(items);
    }
    case "fold": {
      let acc = args[0];
      for (const item of items) acc = await callFn(interp, block, [acc, item], ctx, { label: "fold" });
      return acc;
    }
    case "foldIndexed": {
      let acc = args[0];
      for (let i = 0; i < items.length; i++) acc = await callFn(interp, block, [i, acc, items[i]], ctx, { label: "foldIndexed" });
      return acc;
    }
    case "reduce": {
      if (items.length === 0) throw kotlinException("UnsupportedOperationException", "Empty collection can't be reduced.", pos);
      let acc = items[0];
      for (const item of items.slice(1)) acc = await callFn(interp, block, [acc, item], ctx, { label: "reduce" });
      return acc;
    }
    case "reduceOrNull": {
      if (items.length === 0) return null;
      let acc = items[0];
      for (const item of items.slice(1)) acc = await callFn(interp, block, [acc, item], ctx, { label: "reduceOrNull" });
      return acc;
    }
    case "any": {
      if (args.length === 0) return items.length > 0;
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "any" })) return true;
      return false;
    }
    case "all": {
      for (const item of items) if (!await callFn(interp, block, [item], ctx, { label: "all" })) return false;
      return true;
    }
    case "none": {
      if (args.length === 0) return items.length === 0;
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "none" })) return false;
      return true;
    }
    case "count": {
      if (args.length === 0) return items.length;
      let count = 0;
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "count" })) count++;
      return count;
    }
    case "find": {
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "find" })) return item;
      return null;
    }
    case "findLast": {
      for (let i = items.length - 1; i >= 0; i--) {
        if (await callFn(interp, block, [items[i]], ctx, { label: "findLast" })) return items[i];
      }
      return null;
    }
    case "sum": {
      let total = 0;
      let floating = false;
      for (const item of items) {
        if (item instanceof KDouble) floating = true;
        total += unwrapNumber(item);
      }
      return floating ? new KDouble(total) : total;
    }
    case "sumOf": {
      let total = 0;
      let floating = false;
      for (const item of items) {
        const value = await callFn(interp, block, [item], ctx, { label: "sumOf" });
        if (value instanceof KDouble) floating = true;
        total += unwrapNumber(value);
      }
      return floating ? new KDouble(total) : total;
    }
    case "average": {
      if (items.length === 0) return new KDouble(NaN);
      let total = 0;
      for (const item of items) total += unwrapNumber(item);
      return new KDouble(total / items.length);
    }
    case "min":
    case "minOrNull": {
      if (items.length === 0) return name === "min" ? null : null;
      let best = items[0];
      for (const item of items.slice(1)) if (compareValues(item, best, pos) < 0) best = item;
      return best;
    }
    case "max":
    case "maxOrNull": {
      if (items.length === 0) return null;
      let best = items[0];
      for (const item of items.slice(1)) if (compareValues(item, best, pos) > 0) best = item;
      return best;
    }
    case "minBy":
    case "minByOrNull": {
      if (items.length === 0) return null;
      let best = items[0];
      let bestKey = await callFn(interp, block, [best], ctx, { label: name });
      for (const item of items.slice(1)) {
        const key = await callFn(interp, block, [item], ctx, { label: name });
        if (compareValues(key, bestKey, pos) < 0) { best = item; bestKey = key; }
      }
      return best;
    }
    case "maxBy":
    case "maxByOrNull": {
      if (items.length === 0) return null;
      let best = items[0];
      let bestKey = await callFn(interp, block, [best], ctx, { label: name });
      for (const item of items.slice(1)) {
        const key = await callFn(interp, block, [item], ctx, { label: name });
        if (compareValues(key, bestKey, pos) > 0) { best = item; bestKey = key; }
      }
      return best;
    }
    case "sorted":
      return makeList(await asyncSort(items, async (a, b) => compareValues(a, b, pos)));
    case "sortedDescending":
      return makeList(await asyncSort(items, async (a, b) => compareValues(b, a, pos)));
    case "sortedBy": {
      const decorated = [];
      for (const item of items) decorated.push([await callFn(interp, block, [item], ctx, { label: "sortedBy" }), item]);
      const sorted = await asyncSort(decorated, async (a, b) => compareValues(a[0], b[0], pos));
      return makeList(sorted.map(([, item]) => item));
    }
    case "sortedByDescending": {
      const decorated = [];
      for (const item of items) decorated.push([await callFn(interp, block, [item], ctx, { label: "sortedByDescending" }), item]);
      const sorted = await asyncSort(decorated, async (a, b) => compareValues(b[0], a[0], pos));
      return makeList(sorted.map(([, item]) => item));
    }
    case "reversed":
      return makeList([...items].reverse());
    case "distinct": {
      const out = [];
      for (const item of items) if (!out.some((x) => kotlinEquals(x, item))) out.push(item);
      return makeList(out);
    }
    case "distinctBy": {
      const seen = [];
      const out = [];
      for (const item of items) {
        const key = await callFn(interp, block, [item], ctx, { label: "distinctBy" });
        if (!seen.some((x) => kotlinEquals(x, key))) { seen.push(key); out.push(item); }
      }
      return makeList(out);
    }
    case "take":
      return makeList(items.slice(0, Math.max(0, Math.trunc(unwrapNumber(args[0])))));
    case "drop":
      return makeList(items.slice(Math.max(0, Math.trunc(unwrapNumber(args[0])))));
    case "takeWhile": {
      const out = [];
      for (const item of items) {
        if (!await callFn(interp, block, [item], ctx, { label: "takeWhile" })) break;
        out.push(item);
      }
      return makeList(out);
    }
    case "dropWhile": {
      let i = 0;
      while (i < items.length && await callFn(interp, block, [items[i]], ctx, { label: "dropWhile" })) i++;
      return makeList(items.slice(i));
    }
    case "flatMap": {
      const out = [];
      for (const item of items) {
        const inner = await callFn(interp, block, [item], ctx, { label: "flatMap" });
        out.push(...iterableItems(inner, pos));
      }
      return makeList(out);
    }
    case "flatten": {
      const out = [];
      for (const item of items) out.push(...iterableItems(item, pos));
      return makeList(out);
    }
    case "groupBy": {
      const map = new KMap([], true);
      for (const item of items) {
        const key = await callFn(interp, block, [item], ctx, { label: "groupBy" });
        let group = map.getInternal(key);
        if (!map.hasInternal(key)) {
          group = new KList([], true);
          map.putInternal(key, group);
        }
        group.items.push(item);
      }
      return new KMap(map.entriesList.map(([k, v]) => [k, new KList(v.items, false)]), false);
    }
    case "associate": {
      const map = new KMap([], true);
      for (const item of items) {
        const pair = await callFn(interp, block, [item], ctx, { label: "associate" });
        if (!(pair instanceof KPair)) throw kotlinException("ClassCastException", "associate expects Pair results", pos);
        map.putInternal(pair.first, pair.second);
      }
      return new KMap(map.entriesList, false);
    }
    case "associateBy": {
      const map = new KMap([], true);
      for (const item of items) {
        const key = await callFn(interp, block, [item], ctx, { label: "associateBy" });
        map.putInternal(key, item);
      }
      return new KMap(map.entriesList, false);
    }
    case "associateWith": {
      const map = new KMap([], true);
      for (const item of items) {
        map.putInternal(item, await callFn(interp, block, [item], ctx, { label: "associateWith" }));
      }
      return new KMap(map.entriesList, false);
    }
    case "partition": {
      const yes = [];
      const no = [];
      for (const item of items) {
        if (await callFn(interp, block, [item], ctx, { label: "partition" })) yes.push(item);
        else no.push(item);
      }
      return new KPair(makeList(yes), makeList(no));
    }
    case "zip": {
      const other = iterableItems(args[0], pos);
      const out = [];
      const n = Math.min(items.length, other.length);
      if (args.length > 1) {
        for (let i = 0; i < n; i++) out.push(await callFn(interp, block, [items[i], other[i]], ctx, { label: "zip" }));
      } else {
        for (let i = 0; i < n; i++) out.push(new KPair(items[i], other[i]));
      }
      return makeList(out);
    }
    case "chunked": {
      const size = Math.trunc(unwrapNumber(args[0]));
      if (size <= 0) throw kotlinException("IllegalArgumentException", "chunk size must be positive", pos);
      const out = [];
      for (let i = 0; i < items.length; i += size) out.push(makeList(items.slice(i, i + size)));
      if (args.length > 1) {
        const transformed = [];
        for (const chunk of out) transformed.push(await callFn(interp, block, [chunk], ctx, { label: "chunked" }));
        return makeList(transformed);
      }
      return makeList(out);
    }
    case "windowed": {
      const size = Math.trunc(unwrapNumber(args[0]));
      const step = args.length > 1 && isNumericValue(args[1]) ? Math.trunc(unwrapNumber(args[1])) : 1;
      if (size <= 0 || step <= 0) throw kotlinException("IllegalArgumentException", "window size and step must be positive", pos);
      const out = [];
      for (let i = 0; i + size <= items.length; i += step) out.push(makeList(items.slice(i, i + size)));
      return makeList(out);
    }
    case "joinToString": {
      const named = call.named ?? new Map();
      const separator = named.has("separator") ? formatValue(named.get("separator"))
        : args.length > 0 && typeof args[0] === "string" ? args[0] : ", ";
      const prefix = named.has("prefix") ? formatValue(named.get("prefix")) : "";
      const postfix = named.has("postfix") ? formatValue(named.get("postfix")) : "";
      const transform = named.has("transform") ? named.get("transform")
        : args.length > 0 && typeof args[args.length - 1] !== "string" ? block : null;
      const parts = [];
      for (const item of items) {
        parts.push(transform ? formatValue(await callFn(interp, transform, [item], ctx, { label: "joinToString" })) : formatValue(item));
      }
      return prefix + parts.join(separator) + postfix;
    }
    case "toList":
      return new KList(items, false);
    case "toMutableList":
      return new KList(items, true);
    case "toSet":
      return new KSet(items, false);
    case "toMutableSet":
      return new KSet(items, true);
    case "toMap": {
      const map = new KMap([], true);
      for (const item of items) {
        if (!(item instanceof KPair)) throw kotlinException("ClassCastException", "toMap expects Pair elements", pos);
        map.putInternal(item.first, item.second);
      }
      return new KMap(map.entriesList, false);
    }
    case "asFlow":
      return new Flow(async (emit) => {
        for (const item of items) await emit(item);
      });
    case "awaitAll": {
      const out = [];
      for (const item of items) {
        if (!(item instanceof Deferred)) throw kotlinException("ClassCastException", "awaitAll expects Deferred elements", pos);
        out.push(await item.awaitValue(ctx));
      }
      return new KList(out, false);
    }
    case "joinAll": {
      for (const item of items) {
        if (!(item instanceof Job)) throw kotlinException("ClassCastException", "joinAll expects Job elements", pos);
        await item.join(ctx);
      }
      return UNIT;
    }
    default:
      return NOT_FOUND;
  }
}

async function listMember(interp, list, name, args, ctx, call) {
  const pos = call.node?.pos;
  switch (name) {
    case "get": {
      const index = Math.trunc(unwrapNumber(args[0]));
      if (index < 0 || index >= list.size) {
        throw kotlinException("IndexOutOfBoundsException", `Index $index out of bounds for length ${list.size}`.replace("$index", String(index)), pos);
      }
      return list.items[index];
    }
    case "getOrNull": {
      const index = Math.trunc(unwrapNumber(args[0]));
      return index >= 0 && index < list.size ? list.items[index] : null;
    }
    case "getOrElse": {
      const index = Math.trunc(unwrapNumber(args[0]));
      if (index >= 0 && index < list.size) return list.items[index];
      return callFn(interp, args[args.length - 1], [index], ctx, { label: "getOrElse" });
    }
    case "subList": {
      const from = Math.trunc(unwrapNumber(args[0]));
      const to = Math.trunc(unwrapNumber(args[1]));
      if (from < 0 || to > list.size || from > to) {
        throw kotlinException("IndexOutOfBoundsException", `subList($from, $to) out of bounds for length ${list.size}`, pos);
      }
      return new KList(list.items.slice(from, to), false);
    }
    case "add": {
      requireMutable(list, "add", call.node);
      if (args.length === 2) {
        const index = Math.trunc(unwrapNumber(args[0]));
        if (index < 0 || index > list.size) throw kotlinException("IndexOutOfBoundsException", `Index ${index} out of bounds`, pos);
        list.items.splice(index, 0, args[1]);
      } else {
        list.items.push(args[0]);
      }
      return true;
    }
    case "addAll": {
      requireMutable(list, "addAll", call.node);
      const items = iterableItems(args[args.length - 1], pos);
      if (args.length === 2) {
        const index = Math.trunc(unwrapNumber(args[0]));
        list.items.splice(index, 0, ...items);
      } else {
        list.items.push(...items);
      }
      return items.length > 0;
    }
    case "remove": {
      requireMutable(list, "remove", call.node);
      const index = list.items.findIndex((x) => kotlinEquals(x, args[0]));
      if (index < 0) return false;
      list.items.splice(index, 1);
      return true;
    }
    case "removeAt": {
      requireMutable(list, "removeAt", call.node);
      const index = Math.trunc(unwrapNumber(args[0]));
      if (index < 0 || index >= list.size) throw kotlinException("IndexOutOfBoundsException", `Index ${index} out of bounds`, pos);
      return list.items.splice(index, 1)[0];
    }
    case "removeAll": {
      requireMutable(list, "removeAll", call.node);
      if (args.length === 1 && (args[0] instanceof KList || args[0] instanceof KSet)) {
        const remove = iterableItems(args[0], pos);
        const before = list.size;
        list.items = list.items.filter((x) => !remove.some((y) => kotlinEquals(x, y)));
        return list.size !== before;
      }
      const block = args[args.length - 1];
      const kept = [];
      for (const item of list.items) {
        if (!await callFn(interp, block, [item], ctx, { label: "removeAll" })) kept.push(item);
      }
      const changed = kept.length !== list.size;
      list.items = kept;
      return changed;
    }
    case "retainAll": {
      requireMutable(list, "retainAll", call.node);
      const block = args[args.length - 1];
      const kept = [];
      for (const item of list.items) {
        if (await callFn(interp, block, [item], ctx, { label: "retainAll" })) kept.push(item);
      }
      const changed = kept.length !== list.size;
      list.items = kept;
      return changed;
    }
    case "clear":
      requireMutable(list, "clear", call.node);
      list.items = [];
      return UNIT;
    case "set": {
      requireMutable(list, "set", call.node);
      const index = Math.trunc(unwrapNumber(args[0]));
      if (index < 0 || index >= list.size) throw kotlinException("IndexOutOfBoundsException", `Index ${index} out of bounds`, pos);
      const old = list.items[index];
      list.items[index] = args[1];
      return old;
    }
    case "sort":
      requireMutable(list, "sort", call.node);
      list.items = await asyncSort(list.items, async (a, b) => compareValues(a, b, pos));
      return UNIT;
    case "sortDescending":
      requireMutable(list, "sortDescending", call.node);
      list.items = await asyncSort(list.items, async (a, b) => compareValues(b, a, pos));
      return UNIT;
    case "sortBy": {
      requireMutable(list, "sortBy", call.node);
      const block = args[args.length - 1];
      const decorated = [];
      for (const item of list.items) decorated.push([await callFn(interp, block, [item], ctx, { label: "sortBy" }), item]);
      const sorted = await asyncSort(decorated, async (a, b) => compareValues(a[0], b[0], pos));
      list.items = sorted.map(([, item]) => item);
      return UNIT;
    }
    case "reverse":
      requireMutable(list, "reverse", call.node);
      list.items.reverse();
      return UNIT;
    case "shuffled": {
      const random = args.length > 0 && args[0] instanceof RandomValue ? args[0] : new RandomValue(42);
      const out = [...list.items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = random.nextInt(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return new KList(out, false);
    }
    case "plus":
      return new KList([...list.items, ...(args[0] instanceof KList || args[0] instanceof KSet ? iterableItems(args[0], pos) : [args[0]])], false);
    case "minus": {
      const remove = args[0] instanceof KList || args[0] instanceof KSet ? iterableItems(args[0], pos) : [args[0]];
      return new KList(list.items.filter((x) => !remove.some((y) => kotlinEquals(x, y))), false);
    }
    default:
      return collectionCommon(interp, [...list.items], name, args, ctx, call, (out) => new KList(out, false));
  }
}

async function setMember(interp, set, name, args, ctx, call) {
  const pos = call.node?.pos;
  switch (name) {
    case "add":
      requireMutable(set, "add", call.node);
      return set.addInternal(args[0]);
    case "addAll": {
      requireMutable(set, "addAll", call.node);
      let changed = false;
      for (const item of iterableItems(args[0], pos)) changed = set.addInternal(item) || changed;
      return changed;
    }
    case "remove": {
      requireMutable(set, "remove", call.node);
      const index = set.items.findIndex((x) => kotlinEquals(x, args[0]));
      if (index < 0) return false;
      set.items.splice(index, 1);
      return true;
    }
    case "clear":
      requireMutable(set, "clear", call.node);
      set.items = [];
      return UNIT;
    case "union":
      return new KSet([...set.items, ...iterableItems(args[0], pos)], false);
    case "intersect": {
      const other = iterableItems(args[0], pos);
      return new KSet(set.items.filter((x) => other.some((y) => kotlinEquals(x, y))), false);
    }
    case "subtract": {
      const other = iterableItems(args[0], pos);
      return new KSet(set.items.filter((x) => !other.some((y) => kotlinEquals(x, y))), false);
    }
    case "plus":
      return new KSet([...set.items, ...(args[0] instanceof KList || args[0] instanceof KSet ? iterableItems(args[0], pos) : [args[0]])], false);
    case "minus": {
      const remove = args[0] instanceof KList || args[0] instanceof KSet ? iterableItems(args[0], pos) : [args[0]];
      return new KSet(set.items.filter((x) => !remove.some((y) => kotlinEquals(x, y))), false);
    }
    default:
      return collectionCommon(interp, [...set.items], name, args, ctx, call, (out) => new KList(out, false));
  }
}

async function mapMember(interp, map, name, args, ctx, call) {
  const pos = call.node?.pos;
  const block = args[args.length - 1];
  switch (name) {
    case "get":
      return map.hasInternal(args[0]) ? map.getInternal(args[0]) : null;
    case "getValue":
      if (!map.hasInternal(args[0])) throw kotlinException("NoSuchElementException", `Key ${formatValue(args[0])} is missing in the map.`, pos);
      return map.getInternal(args[0]);
    case "getOrDefault":
      return map.hasInternal(args[0]) ? map.getInternal(args[0]) : args[1];
    case "getOrElse":
      if (map.hasInternal(args[0])) return map.getInternal(args[0]);
      return callFn(interp, block, [], ctx, { label: "getOrElse" });
    case "getOrPut": {
      requireMutable(map, "getOrPut", call.node);
      if (map.hasInternal(args[0])) return map.getInternal(args[0]);
      const value = await callFn(interp, block, [], ctx, { label: "getOrPut" });
      map.putInternal(args[0], value);
      return value;
    }
    case "containsKey":
      return map.hasInternal(args[0]);
    case "containsValue":
      return map.entriesList.some(([, v]) => kotlinEquals(v, args[0]));
    case "isEmpty":
      return map.size === 0;
    case "isNotEmpty":
      return map.size > 0;
    case "put": {
      requireMutable(map, "put", call.node);
      return map.putInternal(args[0], args[1]);
    }
    case "putAll": {
      requireMutable(map, "putAll", call.node);
      if (args[0] instanceof KMap) {
        for (const [k, v] of args[0].entriesList) map.putInternal(k, v);
      } else {
        for (const pair of iterableItems(args[0], pos)) map.putInternal(pair.first, pair.second);
      }
      return UNIT;
    }
    case "remove": {
      requireMutable(map, "remove", call.node);
      const index = map.entriesList.findIndex(([k]) => kotlinEquals(k, args[0]));
      if (index < 0) return null;
      return map.entriesList.splice(index, 1)[0][1];
    }
    case "clear":
      requireMutable(map, "clear", call.node);
      map.entriesList = [];
      return UNIT;
    case "forEach": {
      for (const [k, v] of map.entriesList) {
        await callFn(interp, block, [new KPair(k, v)], ctx, { label: "forEach" });
      }
      return UNIT;
    }
    case "map": {
      const out = [];
      for (const [k, v] of map.entriesList) out.push(await callFn(interp, block, [new KPair(k, v)], ctx, { label: "map" }));
      return new KList(out, false);
    }
    case "mapKeys": {
      const out = new KMap([], true);
      for (const [k, v] of map.entriesList) {
        out.putInternal(await callFn(interp, block, [new KPair(k, v)], ctx, { label: "mapKeys" }), v);
      }
      return new KMap(out.entriesList, false);
    }
    case "mapValues": {
      const out = new KMap([], true);
      for (const [k, v] of map.entriesList) {
        out.putInternal(k, await callFn(interp, block, [new KPair(k, v)], ctx, { label: "mapValues" }));
      }
      return new KMap(out.entriesList, false);
    }
    case "filter": {
      const out = new KMap([], true);
      for (const [k, v] of map.entriesList) {
        if (await callFn(interp, block, [new KPair(k, v)], ctx, { label: "filter" })) out.putInternal(k, v);
      }
      return new KMap(out.entriesList, false);
    }
    case "filterKeys": {
      const out = new KMap([], true);
      for (const [k, v] of map.entriesList) {
        if (await callFn(interp, block, [k], ctx, { label: "filterKeys" })) out.putInternal(k, v);
      }
      return new KMap(out.entriesList, false);
    }
    case "filterValues": {
      const out = new KMap([], true);
      for (const [k, v] of map.entriesList) {
        if (await callFn(interp, block, [v], ctx, { label: "filterValues" })) out.putInternal(k, v);
      }
      return new KMap(out.entriesList, false);
    }
    case "any": {
      for (const [k, v] of map.entriesList) {
        if (await callFn(interp, block, [new KPair(k, v)], ctx, { label: "any" })) return true;
      }
      return false;
    }
    case "all": {
      for (const [k, v] of map.entriesList) {
        if (!await callFn(interp, block, [new KPair(k, v)], ctx, { label: "all" })) return false;
      }
      return true;
    }
    case "count": {
      if (args.length === 0) return map.size;
      let count = 0;
      for (const [k, v] of map.entriesList) {
        if (await callFn(interp, block, [new KPair(k, v)], ctx, { label: "count" })) count++;
      }
      return count;
    }
    case "plus": {
      const out = new KMap(map.entriesList, true);
      if (args[0] instanceof KMap) {
        for (const [k, v] of args[0].entriesList) out.putInternal(k, v);
      } else if (args[0] instanceof KPair) {
        out.putInternal(args[0].first, args[0].second);
      }
      return new KMap(out.entriesList, false);
    }
    case "minus": {
      const out = new KMap(map.entriesList.filter(([k]) => !kotlinEquals(k, args[0])), false);
      return out;
    }
    case "toMap":
      return new KMap(map.entriesList, false);
    case "toMutableMap":
      return new KMap(map.entriesList, true);
    case "toList":
      return new KList(map.entriesList.map(([k, v]) => new KPair(k, v)), false);
    default:
      return NOT_FOUND;
  }
}

async function stringMember(interp, str, name, args, ctx, call) {
  const pos = call.node?.pos;
  const block = args[args.length - 1];
  switch (name) {
    case "uppercase": return str.toUpperCase();
    case "lowercase": return str.toLowerCase();
    case "trim": return str.trim();
    case "trimStart": return str.trimStart();
    case "trimEnd": return str.trimEnd();
    case "trimIndent": {
      const lines = str.split("\n");
      const indents = lines.filter((l) => l.trim().length > 0).map((l) => l.match(/^\s*/)[0].length);
      const min = indents.length ? Math.min(...indents) : 0;
      return lines.map((l) => l.slice(min)).join("\n").replace(/^\n+|\n+$/g, "");
    }
    case "isEmpty": return str.length === 0;
    case "isNotEmpty": return str.length > 0;
    case "isBlank": return str.trim().length === 0;
    case "isNotBlank": return str.trim().length > 0;
    case "contains": {
      if (args[0] instanceof RegexValue) return args[0].regex.test(str);
      const needle = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      const ignoreCase = Boolean(call.named && call.named.get("ignoreCase"));
      return ignoreCase ? str.toLowerCase().includes(needle.toLowerCase()) : str.includes(needle);
    }
    case "startsWith": {
      const prefix = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      return str.startsWith(prefix);
    }
    case "endsWith": {
      const suffix = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      return str.endsWith(suffix);
    }
    case "indexOf": {
      const needle = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      const from = args.length > 1 ? Math.trunc(unwrapNumber(args[1])) : 0;
      return str.indexOf(needle, from);
    }
    case "lastIndexOf": {
      const needle = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      return str.lastIndexOf(needle);
    }
    case "substring": {
      if (args[0] instanceof KRange) {
        const start = Math.trunc(unwrapNumber(args[0].start));
        const end = Math.trunc(unwrapNumber(args[0].end)) + (args[0].inclusive ? 1 : 0);
        return str.slice(start, end);
      }
      const start = Math.trunc(unwrapNumber(args[0]));
      const end = args.length > 1 ? Math.trunc(unwrapNumber(args[1])) : str.length;
      if (start < 0 || end > str.length || start > end) {
        throw kotlinException("IndexOutOfBoundsException", `substring($start, $end) out of bounds for length ${str.length}`, pos);
      }
      return str.slice(start, end);
    }
    case "replace": {
      if (args[0] instanceof RegexValue) {
        const replacement = typeof args[1] === "string" ? args[1] : null;
        if (replacement !== null) return str.replace(new RegExp(args[0].pattern, "g"), replacement);
        let out = "";
        let last = 0;
        const regex = new RegExp(args[0].pattern, "g");
        let match;
        while ((match = regex.exec(str)) !== null) {
          out += str.slice(last, match.index);
          out += formatValue(await callFn(interp, block, [match[0]], ctx, { label: "replace" }));
          last = match.index + match[0].length;
          if (match[0].length === 0) regex.lastIndex++;
        }
        return out + str.slice(last);
      }
      const from = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      const to = args[1] instanceof KChar ? args[1].value : formatValue(args[1]);
      return str.split(from).join(to);
    }
    case "replaceFirst": {
      const from = formatValue(args[0]);
      const to = formatValue(args[1]);
      const index = str.indexOf(from);
      return index < 0 ? str : str.slice(0, index) + to + str.slice(index + from.length);
    }
    case "split": {
      if (args.length === 1 && args[0] instanceof RegexValue) {
        return new KList(str.split(args[0].regex), false);
      }
      const delimiters = args.map((a) => a instanceof KChar ? a.value : formatValue(a));
      if (delimiters.length === 0) return new KList([str], false);
      const escaped = delimiters.map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      return new KList(str.split(new RegExp(escaped.join("|"))), false);
    }
    case "lines":
      return new KList(str.split(/\r\n|\r|\n/), false);
    case "reversed":
      return [...str].reverse().join("");
    case "repeat": {
      const times = Math.trunc(unwrapNumber(args[0]));
      if (times < 0) throw kotlinException("IllegalArgumentException", "Count 'n' must be non-negative", pos);
      return str.repeat(times);
    }
    case "padStart": {
      const length = Math.trunc(unwrapNumber(args[0]));
      const pad = args.length > 1 ? (args[1] instanceof KChar ? args[1].value : formatValue(args[1])) : " ";
      return str.padStart(length, pad);
    }
    case "padEnd": {
      const length = Math.trunc(unwrapNumber(args[0]));
      const pad = args.length > 1 ? (args[1] instanceof KChar ? args[1].value : formatValue(args[1])) : " ";
      return str.padEnd(length, pad);
    }
    case "first": {
      if (args.length === 0) {
        if (str.length === 0) throw kotlinException("NoSuchElementException", "Char sequence is empty.", pos);
        return new KChar(str[0]);
      }
      for (const c of str) {
        const ch = new KChar(c);
        if (await callFn(interp, block, [ch], ctx, { label: "first" })) return ch;
      }
      throw kotlinException("NoSuchElementException", "No character matching predicate", pos);
    }
    case "last": {
      if (str.length === 0) throw kotlinException("NoSuchElementException", "Char sequence is empty.", pos);
      return new KChar(str[str.length - 1]);
    }
    case "firstOrNull":
      return str.length ? new KChar(str[0]) : null;
    case "lastOrNull":
      return str.length ? new KChar(str[str.length - 1]) : null;
    case "get": {
      const index = Math.trunc(unwrapNumber(args[0]));
      if (index < 0 || index >= str.length) throw kotlinException("IndexOutOfBoundsException", `Index ${index} out of bounds`, pos);
      return new KChar(str[index]);
    }
    case "toInt": {
      const radix = args.length > 0 ? Math.trunc(unwrapNumber(args[0])) : 10;
      const value = parseInt(str.trim(), radix);
      if (Number.isNaN(value) || !/^[+-]?[0-9a-zA-Z]+$/.test(str.trim())) {
        throw kotlinException("NumberFormatException", `For input string: "${str}"`, pos);
      }
      return value;
    }
    case "toIntOrNull": {
      const radix = args.length > 0 ? Math.trunc(unwrapNumber(args[0])) : 10;
      if (!/^[+-]?[0-9a-zA-Z]+$/.test(str.trim())) return null;
      const value = parseInt(str.trim(), radix);
      return Number.isNaN(value) ? null : value;
    }
    case "toLong": {
      const value = parseInt(str.trim(), 10);
      if (Number.isNaN(value)) throw kotlinException("NumberFormatException", `For input string: "${str}"`, pos);
      return new KLong(value);
    }
    case "toLongOrNull": {
      const value = parseInt(str.trim(), 10);
      return Number.isNaN(value) ? null : new KLong(value);
    }
    case "toDouble": {
      const value = Number(str.trim());
      if (Number.isNaN(value) && str.trim() !== "NaN") {
        throw kotlinException("NumberFormatException", `For input string: "${str}"`, pos);
      }
      return new KDouble(value);
    }
    case "toDoubleOrNull": {
      const value = Number(str.trim());
      return Number.isNaN(value) && str.trim() !== "NaN" ? null : new KDouble(value);
    }
    case "toBoolean":
      return str.toLowerCase() === "true";
    case "toBooleanStrict": {
      if (str === "true") return true;
      if (str === "false") return false;
      throw kotlinException("IllegalArgumentException", `The string doesn't represent a boolean value: ${str}`, pos);
    }
    case "toList":
      return new KList([...str].map((c) => new KChar(c)), false);
    case "toCharArray":
      return new KList([...str].map((c) => new KChar(c)), true);
    case "map": {
      const out = [];
      for (const c of str) out.push(await callFn(interp, block, [new KChar(c)], ctx, { label: "map" }));
      return new KList(out, false);
    }
    case "filter": {
      let out = "";
      for (const c of str) {
        if (await callFn(interp, block, [new KChar(c)], ctx, { label: "filter" })) out += c;
      }
      return out;
    }
    case "forEach": {
      for (const c of str) await callFn(interp, block, [new KChar(c)], ctx, { label: "forEach" });
      return UNIT;
    }
    case "any": {
      if (args.length === 0) return str.length > 0;
      for (const c of str) if (await callFn(interp, block, [new KChar(c)], ctx, { label: "any" })) return true;
      return false;
    }
    case "all": {
      for (const c of str) if (!await callFn(interp, block, [new KChar(c)], ctx, { label: "all" })) return false;
      return true;
    }
    case "count": {
      if (args.length === 0) return str.length;
      let count = 0;
      for (const c of str) if (await callFn(interp, block, [new KChar(c)], ctx, { label: "count" })) count++;
      return count;
    }
    case "removePrefix": {
      const prefix = formatValue(args[0]);
      return str.startsWith(prefix) ? str.slice(prefix.length) : str;
    }
    case "removeSuffix": {
      const suffix = formatValue(args[0]);
      return str.endsWith(suffix) ? str.slice(0, str.length - suffix.length) : str;
    }
    case "substringBefore": {
      const delimiter = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      const index = str.indexOf(delimiter);
      if (index < 0) return args.length > 1 ? formatValue(args[1]) : str;
      return str.slice(0, index);
    }
    case "substringAfter": {
      const delimiter = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      const index = str.indexOf(delimiter);
      if (index < 0) return args.length > 1 ? formatValue(args[1]) : str;
      return str.slice(index + delimiter.length);
    }
    case "substringBeforeLast": {
      const delimiter = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      const index = str.lastIndexOf(delimiter);
      return index < 0 ? str : str.slice(0, index);
    }
    case "substringAfterLast": {
      const delimiter = args[0] instanceof KChar ? args[0].value : formatValue(args[0]);
      const index = str.lastIndexOf(delimiter);
      return index < 0 ? str : str.slice(index + delimiter.length);
    }
    case "take":
      return str.slice(0, Math.max(0, Math.trunc(unwrapNumber(args[0]))));
    case "drop":
      return str.slice(Math.max(0, Math.trunc(unwrapNumber(args[0]))));
    case "takeLast": {
      const n = Math.max(0, Math.trunc(unwrapNumber(args[0])));
      return n === 0 ? "" : str.slice(-n);
    }
    case "dropLast": {
      const n = Math.max(0, Math.trunc(unwrapNumber(args[0])));
      return str.slice(0, Math.max(0, str.length - n));
    }
    case "chunked": {
      const size = Math.trunc(unwrapNumber(args[0]));
      if (size <= 0) throw kotlinException("IllegalArgumentException", "chunk size must be positive", pos);
      const out = [];
      for (let i = 0; i < str.length; i += size) out.push(str.slice(i, i + size));
      return new KList(out, false);
    }
    case "format": {
      let index = 0;
      return str.replace(/%([0-9]*\.?[0-9]*)([sdf%])/g, (whole, precision, kind) => {
        if (kind === "%") return "%";
        const value = args[index++];
        if (kind === "d") return String(Math.trunc(unwrapNumber(value)));
        if (kind === "f") {
          const digits = precision.includes(".") ? parseInt(precision.split(".")[1], 10) : 6;
          return unwrapNumber(value).toFixed(digits);
        }
        return formatValue(value);
      });
    }
    case "compareTo":
      return compareValues(str, formatValue(args[0]), pos);
    case "plus":
      return str + formatValue(args[0]);
    case "ifEmpty": {
      if (str.length > 0) return str;
      return formatValue(await callFn(interp, block, [], ctx, { label: "ifEmpty" }));
    }
    case "ifBlank": {
      if (str.trim().length > 0) return str;
      return formatValue(await callFn(interp, block, [], ctx, { label: "ifBlank" }));
    }
    default:
      return NOT_FOUND;
  }
}

function charMember(ch, name, args, node) {
  switch (name) {
    case "isDigit": return /[0-9]/.test(ch.value);
    case "isLetter": return /[A-Za-z]/.test(ch.value) || ch.code > 127;
    case "isLetterOrDigit": return /[A-Za-z0-9]/.test(ch.value) || ch.code > 127;
    case "isWhitespace": return /\s/.test(ch.value);
    case "isUpperCase": return ch.value === ch.value.toUpperCase() && ch.value !== ch.value.toLowerCase();
    case "isLowerCase": return ch.value === ch.value.toLowerCase() && ch.value !== ch.value.toUpperCase();
    case "uppercaseChar": return new KChar(ch.value.toUpperCase());
    case "lowercaseChar": return new KChar(ch.value.toLowerCase());
    case "uppercase": return ch.value.toUpperCase();
    case "lowercase": return ch.value.toLowerCase();
    case "digitToInt": {
      const value = parseInt(ch.value, args.length ? Math.trunc(unwrapNumber(args[0])) : 10);
      if (Number.isNaN(value)) throw kotlinException("IllegalArgumentException", `Char ${ch.value} is not a digit`, node?.pos);
      return value;
    }
    case "compareTo": return compareValues(ch, args[0], node?.pos);
    case "plus": return new KChar(String.fromCharCode(ch.code + Math.trunc(unwrapNumber(args[0]))));
    case "minus":
      if (args[0] instanceof KChar) return ch.code - args[0].code;
      return new KChar(String.fromCharCode(ch.code - Math.trunc(unwrapNumber(args[0]))));
    case "rangeTo": return new KRange(ch, args[0], 1, true, "Char");
    case "downTo": return new KRange(ch, args[0], 1, true, "Char");
    case "until": return new KRange(ch, args[0], 1, false, "Char");
    case "toString": return ch.value;
    default: return NOT_FOUND;
  }
}

function numberMember(value, name, args, node) {
  const n = unwrapNumber(value);
  switch (name) {
    case "toInt": return Math.trunc(n);
    case "toLong": return new KLong(Math.trunc(n));
    case "toDouble": return new KDouble(n);
    case "toFloat": return new KDouble(n);
    case "toChar": return new KChar(String.fromCharCode(Math.trunc(n)));
    case "toString": {
      if (args.length > 0 && !(value instanceof KDouble)) {
        return Math.trunc(n).toString(Math.trunc(unwrapNumber(args[0])));
      }
      return formatValue(value);
    }
    case "compareTo": return compareValues(value, args[0], node?.pos);
    case "inc": return value instanceof KDouble ? new KDouble(n + 1) : value instanceof KLong ? new KLong(n + 1) : n + 1;
    case "dec": return value instanceof KDouble ? new KDouble(n - 1) : value instanceof KLong ? new KLong(n - 1) : n - 1;
    case "rangeTo": return new KRange(value, args[0], 1, true, value instanceof KLong ? "Long" : "Int");
    case "downTo": return new KRange(value, args[0], 1, true, value instanceof KLong ? "Long" : "Int");
    case "until": return new KRange(value, args[0], 1, false, value instanceof KLong ? "Long" : "Int");
    case "coerceAtLeast": {
      const bound = args[0];
      return compareValues(value, bound, node?.pos) < 0 ? bound : value;
    }
    case "coerceAtMost": {
      const bound = args[0];
      return compareValues(value, bound, node?.pos) > 0 ? bound : value;
    }
    case "coerceIn": {
      let result = value;
      if (compareValues(result, args[0], node?.pos) < 0) result = args[0];
      if (compareValues(result, args[1], node?.pos) > 0) result = args[1];
      return result;
    }
    case "isNaN": return Number.isNaN(n);
    case "isInfinite": return !Number.isFinite(n) && !Number.isNaN(n);
    case "isFinite": return Number.isFinite(n);
    case "absoluteValue": return numericMath(value, Math.abs);
    case "sign": return Math.sign(n);
    case "roundToInt": return Math.round(n);
    case "roundToLong": return new KLong(Math.round(n));
    case "pow": return new KDouble(Math.pow(n, unwrapNumber(args[0])));
    case "plus": return arithmeticMember(value, args[0], "+");
    case "minus": return arithmeticMember(value, args[0], "-");
    case "times": return arithmeticMember(value, args[0], "*");
    case "div": return arithmeticMember(value, args[0], "/", node);
    case "rem": return arithmeticMember(value, args[0], "%", node);
    default: return NOT_FOUND;
  }
}

function arithmeticMember(a, b, op, node = null) {
  const x = unwrapNumber(a);
  const y = unwrapNumber(b);
  let result;
  if (op === "+") result = x + y;
  else if (op === "-") result = x - y;
  else if (op === "*") result = x * y;
  else if (op === "/") {
    if (y === 0 && !(a instanceof KDouble) && !(b instanceof KDouble)) {
      throw kotlinException("ArithmeticException", "/ by zero", node?.pos);
    }
    result = x / y;
    if (!(a instanceof KDouble) && !(b instanceof KDouble)) result = Math.trunc(result);
  } else {
    if (y === 0 && !(a instanceof KDouble) && !(b instanceof KDouble)) {
      throw kotlinException("ArithmeticException", "/ by zero", node?.pos);
    }
    result = x % y;
  }
  if (a instanceof KDouble || b instanceof KDouble) return new KDouble(result);
  if (a instanceof KLong || b instanceof KLong) return new KLong(result);
  return result;
}

function booleanMember(value, name, args) {
  switch (name) {
    case "not": return !value;
    case "and": return value && Boolean(args[0]);
    case "or": return value || Boolean(args[0]);
    case "xor": return value !== Boolean(args[0]);
    case "compareTo": return (value ? 1 : 0) - (args[0] ? 1 : 0);
    default: return NOT_FOUND;
  }
}

async function rangeMember(interp, range, name, args, ctx, call) {
  const items = range.toArray();
  switch (name) {
    case "contains": return range.contains(args[0]);
    case "isEmpty": return items.length === 0;
    case "count": return items.length;
    case "toList": return new KList(items, false);
    case "reversed": return new KList([...items].reverse(), false);
    case "step": return new KRange(range.start, range.end, Math.trunc(unwrapNumber(args[0])), range.inclusive, range.kind);
    case "forEach": {
      const block = args[args.length - 1];
      for (const item of items) await callFn(interp, block, [item], ctx, { label: "forEach" });
      return UNIT;
    }
    case "map": {
      const block = args[args.length - 1];
      const out = [];
      for (const item of items) out.push(await callFn(interp, block, [item], ctx, { label: "map" }));
      return new KList(out, false);
    }
    case "filter": {
      const block = args[args.length - 1];
      const out = [];
      for (const item of items) if (await callFn(interp, block, [item], ctx, { label: "filter" })) out.push(item);
      return new KList(out, false);
    }
    case "sum": {
      let total = 0;
      for (const item of items) total += unwrapNumber(item);
      return total;
    }
    case "first": return items.length ? items[0] : (() => { throw kotlinException("NoSuchElementException", "Range is empty", call.node?.pos); })();
    case "last": return items.length ? items[items.length - 1] : (() => { throw kotlinException("NoSuchElementException", "Range is empty", call.node?.pos); })();
    case "random": {
      const random = args.length > 0 && args[0] instanceof RandomValue ? args[0] : new RandomValue(42);
      if (items.length === 0) throw kotlinException("NoSuchElementException", "Range is empty", call.node?.pos);
      return items[random.nextInt(items.length)];
    }
    default:
      return collectionCommon(interp, items, name, args, ctx, call, (out) => new KList(out, false));
  }
}

function stringBuilderMember(builder, name, args) {
  switch (name) {
    case "append":
      builder.text += args.map((a) => formatValue(a)).join("");
      return builder;
    case "appendLine":
      builder.text += (args.length ? formatValue(args[0]) : "") + "\n";
      return builder;
    case "insert": {
      const index = Math.trunc(unwrapNumber(args[0]));
      builder.text = builder.text.slice(0, index) + formatValue(args[1]) + builder.text.slice(index);
      return builder;
    }
    case "delete": {
      const start = Math.trunc(unwrapNumber(args[0]));
      const end = Math.trunc(unwrapNumber(args[1]));
      builder.text = builder.text.slice(0, start) + builder.text.slice(end);
      return builder;
    }
    case "clear":
      builder.text = "";
      return builder;
    case "reverse":
      builder.text = [...builder.text].reverse().join("");
      return builder;
    case "isEmpty": return builder.text.length === 0;
    case "isNotEmpty": return builder.text.length > 0;
    case "toString": return builder.text;
    default: return NOT_FOUND;
  }
}

async function regexMember(interp, regex, name, args, ctx, call) {
  const text = formatValue(args[0] ?? "");
  switch (name) {
    case "matches": return new RegExp(`^(?:${regex.pattern})$`).test(text);
    case "containsMatchIn": return regex.regex.test(text);
    case "find": {
      const match = new RegExp(regex.pattern).exec(text);
      return match ? match[0] : null;
    }
    case "findAll": {
      const out = [];
      const global = new RegExp(regex.pattern, "g");
      let match;
      while ((match = global.exec(text)) !== null) {
        out.push(match[0]);
        if (match[0].length === 0) global.lastIndex++;
      }
      return new KList(out, false);
    }
    case "replace": {
      if (typeof args[1] === "string") return text.replace(new RegExp(regex.pattern, "g"), args[1]);
      const block = args[args.length - 1];
      let out = "";
      let last = 0;
      const global = new RegExp(regex.pattern, "g");
      let match;
      while ((match = global.exec(text)) !== null) {
        out += text.slice(last, match.index);
        out += formatValue(await callFn(interp, block, [match[0]], ctx, { label: "replace" }));
        last = match.index + match[0].length;
        if (match[0].length === 0) global.lastIndex++;
      }
      return out + text.slice(last);
    }
    case "split":
      return new KList(text.split(regex.regex), false);
    default:
      return NOT_FOUND;
  }
}

function randomMember(random, name, args, node) {
  switch (name) {
    case "nextInt": {
      if (args.length === 0) return random.nextInt();
      if (args.length === 1) {
        if (args[0] instanceof KRange) {
          const items = args[0].toArray();
          if (items.length === 0) throw kotlinException("IllegalArgumentException", "Cannot get random in empty range", node?.pos);
          return items[random.nextInt(items.length)];
        }
        return random.nextInt(args[0]);
      }
      const from = Math.trunc(unwrapNumber(args[0]));
      const until = Math.trunc(unwrapNumber(args[1]));
      if (until <= from) throw kotlinException("IllegalArgumentException", "until must be greater than from", node?.pos);
      return from + random.nextInt(until - from);
    }
    case "nextLong": return new KLong(random.nextInt());
    case "nextDouble": {
      if (args.length === 0) return new KDouble(random.nextDouble());
      if (args.length === 1) return new KDouble(random.nextDouble() * unwrapNumber(args[0]));
      const from = unwrapNumber(args[0]);
      const until = unwrapNumber(args[1]);
      return new KDouble(from + random.nextDouble() * (until - from));
    }
    case "nextBoolean": return random.nextBoolean();
    default: return NOT_FOUND;
  }
}

export const GLOBAL_NAMES = new Set([
  "println", "print", "listOf", "mutableListOf", "arrayListOf", "arrayOf",
  "intArrayOf", "doubleArrayOf", "emptyList", "listOfNotNull", "setOf",
  "mutableSetOf", "hashSetOf", "emptySet", "mapOf", "mutableMapOf",
  "hashMapOf", "linkedMapOf", "emptyMap", "Pair", "Triple", "Channel",
  "MutableStateFlow", "Mutex", "Semaphore", "StringBuilder", "Regex",
  "Random", "delay", "yield", "ensureActive", "launch", "async", "produce",
  "runBlocking", "coroutineScope", "supervisorScope", "withTimeout",
  "withTimeoutOrNull", "withContext", "awaitAll", "joinAll", "flow",
  "flowOf", "emptyFlow", "channelFlow", "lazy", "repeat", "check",
  "require", "error", "TODO", "measureTimeMillis", "buildList", "buildSet",
  "buildMap", "minOf", "maxOf", "abs", "sqrt", "pow", "floor", "ceil",
  "round", "sin", "cos", "tan", "exp", "ln", "log10", "PI", "E",
  "Dispatchers", "CoroutineStart", "NonCancellable", "Unit",
  "Exception", "RuntimeException", "IllegalArgumentException",
  "IllegalStateException", "NullPointerException", "IndexOutOfBoundsException",
  "NoSuchElementException", "ArithmeticException", "ClassCastException",
  "UnsupportedOperationException", "NumberFormatException", "CancellationException",
]);
