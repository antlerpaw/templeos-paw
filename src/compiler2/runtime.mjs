import { PawRuntimeError, describeThrownValue } from "./errors.mjs";
export class Cell {
  constructor(value = null) {
    this.value = value;
  }
}
export class PawFunction {
  constructor(chunk, upvalues = [], name = null) {
    this.chunk = chunk;
    this.upvalues = upvalues;
    this.name = name ?? chunk.name;
    this.isAsync = chunk.isAsync;
    this.homeClass = null;
  }
  toString() {
    return `<fn ${this.name}>`;
  }
}
export class PawBoundMethod {
  constructor(receiver, fn, homeClass) {
    this.receiver = receiver;
    this.fn = fn;
    this.homeClass = homeClass;
    this.name = fn.name;
    this.isAsync = fn.isAsync;
  }
  toString() {
    return `<method ${this.name}>`;
  }
}
export class PawClass {
  constructor(name, superclass = null) {
    this.name = name;
    this.superclass = superclass;
    this.methods = new Map();
    this.staticMethods = new Map();
    this.fields = [];
    this.staticFields = new Map();
    this.constructorFn = null;
    this.isErrorClass = false;
  }
  lookupMethod(name) {
    let current = this;
    while (current !== null) {
      if (current.methods.has(name)) {
        return { fn: current.methods.get(name), owner: current };
      }
      current = current.superclass;
    }
    return null;
  }
  lookupStatic(name) {
    let current = this;
    while (current !== null) {
      if (current.staticMethods.has(name)) {
        return { kind: "method", fn: current.staticMethods.get(name), owner: current };
      }
      if (current.staticFields.has(name)) {
        return { kind: "field", value: current.staticFields.get(name), owner: current };
      }
      current = current.superclass;
    }
    return null;
  }
  isSubclassOf(other) {
    let current = this;
    while (current !== null) {
      if (current === other) {
        return true;
      }
      current = current.superclass;
    }
    return false;
  }
  allFields() {
    const chain = [];
    let current = this;
    while (current !== null) {
      chain.unshift(current);
      current = current.superclass;
    }
    const fields = [];
    for (const klass of chain) {
      fields.push(...klass.fields);
    }
    return fields;
  }
  toString() {
    return `<class ${this.name}>`;
  }
}
export class PawInstance {
  constructor(klass) {
    this.klass = klass;
    this.fields = new Map();
  }
  toString() {
    const custom = this.klass.lookupMethod("toString");
    if (custom && custom.owner.name !== "Error") {
      return `<${this.klass.name} instance>`;
    }
    if (this.fields.has("message")) {
      return `${this.klass.name}: ${this.fields.get("message")}`;
    }
    return `<${this.klass.name} instance>`;
  }
}
export class PawIterator {
  constructor(items) {
    this.items = items;
    this.index = 0;
  }
  next() {
    if (this.index >= this.items.length) {
      return { done: true, value: null };
    }
    const value = this.items[this.index];
    this.index += 1;
    return { done: false, value };
  }
}
export class PawTask {
  constructor(scheduler, label = "task") {
    this.scheduler = scheduler;
    this.label = label;
    this.state = "pending";
    this.value = null;
    this.error = null;
    this.waiters = [];
    this.frames = null;
    this.onSettle = null;
  }
  get isPending() {
    return this.state === "pending";
  }
  get isFulfilled() {
    return this.state === "fulfilled";
  }
  get isRejected() {
    return this.state === "rejected";
  }
  resolve(value) {
    if (this.state !== "pending") {
      return false;
    }
    if (value instanceof PawTask) {
      if (value === this) {
        return this.reject(new Error("task cannot resolve to itself"));
      }
      value.addWaiter((settled) => {
        if (settled.state === "fulfilled") {
          this.resolve(settled.value);
        } else {
          this.reject(settled.error);
        }
      });
      return true;
    }
    this.state = "fulfilled";
    this.value = value;
    this.flushWaiters();
    return true;
  }
  reject(error) {
    if (this.state !== "pending") {
      return false;
    }
    this.state = "rejected";
    this.error = error;
    this.flushWaiters();
    return true;
  }
  addWaiter(callback) {
    if (this.state === "pending") {
      this.waiters.push(callback);
    } else {
      this.scheduler.enqueueMicrotask(() => callback(this));
    }
  }
  flushWaiters() {
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) {
      this.scheduler.enqueueMicrotask(() => waiter(this));
    }
    if (this.onSettle) {
      const callback = this.onSettle;
      this.scheduler.enqueueMicrotask(() => callback(this));
    }
  }
  then(onFulfilled, onRejected) {
    const derived = new PawTask(this.scheduler, `${this.label}.then`);
    this.addWaiter((settled) => {
      try {
        if (settled.state === "fulfilled") {
          if (typeof onFulfilled === "function") {
            derived.resolve(onFulfilled(settled.value));
          } else {
            derived.resolve(settled.value);
          }
        } else if (typeof onRejected === "function") {
          derived.resolve(onRejected(settled.error));
        } else {
          derived.reject(settled.error);
        }
      } catch (error) {
        derived.reject(error);
      }
    });
    return derived;
  }
  catch(onRejected) {
    return this.then(null, onRejected);
  }
  finally(callback) {
    const derived = new PawTask(this.scheduler, `${this.label}.finally`);
    this.addWaiter((settled) => {
      try {
        if (typeof callback === "function") {
          callback();
        }
      } catch (error) {
        derived.reject(error);
        return;
      }
      if (settled.state === "fulfilled") {
        derived.resolve(settled.value);
      } else {
        derived.reject(settled.error);
      }
    });
    return derived;
  }
  toString() {
    return `<task ${this.label} ${this.state}>`;
  }
}
export class Scheduler {
  constructor() {
    this.microtasks = [];
    this.timers = [];
    this.virtualNow = 0;
    this.nextTimerId = 1;
    this.tasksRun = 0;
    this.timersFired = 0;
    this.maxSteps = 1000000;
  }
  enqueueMicrotask(callback) {
    this.microtasks.push(callback);
  }
  delay(milliseconds, label = "delay") {
    const task = new PawTask(this, label);
    const duration = Math.max(0, Number(milliseconds) || 0);
    const timer = {
      id: this.nextTimerId,
      due: this.virtualNow + duration,
      task,
      cancelled: false,
    };
    this.nextTimerId += 1;
    this.timers.push(timer);
    this.timers.sort((a, b) => a.due - b.due || a.id - b.id);
    return task;
  }
  cancelTimer(id) {
    const timer = this.timers.find((candidate) => candidate.id === id);
    if (timer) {
      timer.cancelled = true;
      return true;
    }
    return false;
  }
  drainMicrotasks() {
    let steps = 0;
    while (this.microtasks.length > 0) {
      const callback = this.microtasks.shift();
      callback();
      steps += 1;
      this.tasksRun += 1;
      if (steps > this.maxSteps) {
        throw new PawRuntimeError("scheduler microtask limit exceeded");
      }
    }
    return steps;
  }
  nextTimerDue() {
    const active = this.timers.filter((timer) => !timer.cancelled);
    if (active.length === 0) {
      return null;
    }
    return Math.min(...active.map((timer) => timer.due));
  }
  fireDueTimers() {
    const due = this.nextTimerDue();
    if (due === null) {
      return 0;
    }
    if (due > this.virtualNow) {
      this.virtualNow = due;
    }
    const ready = this.timers.filter(
      (timer) => !timer.cancelled && timer.due <= this.virtualNow,
    );
    this.timers = this.timers.filter(
      (timer) => !timer.cancelled && timer.due > this.virtualNow,
    );
    ready.sort((a, b) => a.due - b.due || a.id - b.id);
    for (const timer of ready) {
      this.timersFired += 1;
      timer.task.resolve(null);
    }
    return ready.length;
  }
  runUntil(mainTask, options = {}) {
    const drainAll = options.drainAll ?? true;
    let guard = 0;
    while (true) {
      this.drainMicrotasks();
      const mainSettled = !mainTask || mainTask.state !== "pending";
      if (mainSettled && !drainAll) {
        return mainTask;
      }
      if (this.microtasks.length > 0) {
        continue;
      }
      const fired = this.fireDueTimers();
      if (fired === 0) {
        if (mainSettled) {
          return mainTask;
        }
        throw new PawRuntimeError(
          "deadlock: main task is pending but no microtasks or timers remain",
        );
      }
      guard += 1;
      if (guard > this.maxSteps) {
        throw new PawRuntimeError("scheduler step limit exceeded");
      }
    }
  }
  stats() {
    return {
      virtualNow: this.virtualNow,
      microtasksRun: this.tasksRun,
      timersFired: this.timersFired,
      pendingTimers: this.timers.filter((timer) => !timer.cancelled).length,
      pendingMicrotasks: this.microtasks.length,
    };
  }
}
export function taskAll(scheduler, items) {
  const result = new PawTask(scheduler, "Promise.all");
  const values = new Array(items.length).fill(null);
  if (items.length === 0) {
    result.resolve([]);
    return result;
  }
  let remaining = items.length;
  items.forEach((item, index) => {
    const task = item instanceof PawTask ? item : resolvedTask(scheduler, item);
    task.addWaiter((settled) => {
      if (result.state !== "pending") {
        return;
      }
      if (settled.state === "rejected") {
        result.reject(settled.error);
        return;
      }
      values[index] = settled.value;
      remaining -= 1;
      if (remaining === 0) {
        result.resolve([...values]);
      }
    });
  });
  return result;
}
export function taskRace(scheduler, items) {
  const result = new PawTask(scheduler, "Promise.race");
  for (const item of items) {
    const task = item instanceof PawTask ? item : resolvedTask(scheduler, item);
    task.addWaiter((settled) => {
      if (result.state !== "pending") {
        return;
      }
      if (settled.state === "fulfilled") {
        result.resolve(settled.value);
      } else {
        result.reject(settled.error);
      }
    });
  }
  return result;
}
export function taskAllSettled(scheduler, items) {
  const result = new PawTask(scheduler, "Promise.allSettled");
  const outcomes = new Array(items.length).fill(null);
  if (items.length === 0) {
    result.resolve([]);
    return result;
  }
  let remaining = items.length;
  items.forEach((item, index) => {
    const task = item instanceof PawTask ? item : resolvedTask(scheduler, item);
    task.addWaiter((settled) => {
      outcomes[index] =
        settled.state === "fulfilled"
          ? { status: "fulfilled", value: settled.value }
          : { status: "rejected", reason: settled.error };
      remaining -= 1;
      if (remaining === 0) {
        result.resolve([...outcomes]);
      }
    });
  });
  return result;
}
export function resolvedTask(scheduler, value) {
  const task = new PawTask(scheduler, "resolved");
  task.state = "fulfilled";
  task.value = value;
  return task;
}
export function rejectedTask(scheduler, error) {
  const task = new PawTask(scheduler, "rejected");
  task.state = "rejected";
  task.error = error;
  return task;
}
export function pawTypeOf(value) {
  if (value === null || value === undefined) {
    return "object";
  }
  if (typeof value === "number") {
    return "number";
  }
  if (typeof value === "string") {
    return "string";
  }
  if (typeof value === "boolean") {
    return "boolean";
  }
  if (
    value instanceof PawFunction ||
    value instanceof PawBoundMethod ||
    typeof value === "function"
  ) {
    return "function";
  }
  return "object";
}
export function pawTruthy(value) {
  return value !== null && value !== undefined && value !== false && value !== 0 && value !== "";
}
export function pawToString(value, callValue = null) {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => pawToString(item, callValue));
    return `[${items.join(", ")}]`;
  }
  if (value instanceof PawInstance) {
    const method = value.klass.lookupMethod("toString");
    if (method && callValue) {
      const bound = new PawBoundMethod(value, method.fn, method.owner);
      const rendered = callValue(bound, []);
      if (typeof rendered === "string") {
        return rendered;
      }
    }
    if (value.fields.has("message")) {
      return `${value.klass.name}: ${value.fields.get("message")}`;
    }
    const entries = [...value.fields.entries()].map(
      ([key, fieldValue]) => `${key}: ${pawToString(fieldValue, callValue)}`,
    );
    return `${value.klass.name} { ${entries.join(", ")} }`;
  }
  if (value instanceof PawClass) {
    return `<class ${value.name}>`;
  }
  if (value instanceof PawFunction || value instanceof PawBoundMethod) {
    return value.toString();
  }
  if (value instanceof PawTask) {
    return value.toString();
  }
  if (value instanceof Error) {
    return `${value.name}: ${value.message}`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value).map(
      ([key, fieldValue]) => `${key}: ${pawToString(fieldValue, callValue)}`,
    );
    return `{ ${entries.join(", ")} }`;
  }
  return String(value);
}
export function pawEquals(a, b) {
  if (a === b) {
    return true;
  }
  if (a === null || a === undefined) {
    return b === null || b === undefined;
  }
  if (b === null || b === undefined) {
    return false;
  }
  if (typeof a === "number" && typeof b === "number") {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  return false;
}
export function pawCompare(op, a, b) {
  switch (op) {
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    default:
      throw new PawRuntimeError(`unknown comparison ${op}`);
  }
}
export function makeErrorClasses() {
  const errorClass = new PawClass("Error", null);
  errorClass.isErrorClass = true;
  errorClass.fields = [{ name: "message", initFn: null }];
  const typeErrorClass = new PawClass("TypeError", errorClass);
  typeErrorClass.isErrorClass = true;
  const rangeErrorClass = new PawClass("RangeError", errorClass);
  rangeErrorClass.isErrorClass = true;
  const referenceErrorClass = new PawClass("ReferenceError", errorClass);
  referenceErrorClass.isErrorClass = true;
  return {
    Error: errorClass,
    TypeError: typeErrorClass,
    RangeError: rangeErrorClass,
    ReferenceError: referenceErrorClass,
  };
}
export function makeErrorInstance(errorClasses, className, message, pawStack = []) {
  const klass = errorClasses[className] ?? errorClasses.Error;
  const instance = new PawInstance(klass);
  instance.fields.set("message", message);
  instance.fields.set("name", className);
  instance.fields.set("stack", formatPawStack(className, message, pawStack));
  instance.pawStack = pawStack;
  return instance;
}
export function formatPawStack(name, message, pawStack) {
  const lines = [`${name}: ${message}`];
  for (const frame of pawStack) {
    const source = frame.sourceName ? `${frame.sourceName}:` : "";
    lines.push(`  at ${frame.fn} (${source}${frame.line}:${frame.col})`);
  }
  return lines.join("\n");
}
export function iterableItems(value) {
  if (Array.isArray(value)) {
    return [...value];
  }
  if (typeof value === "string") {
    return [...value];
  }
  if (value instanceof PawInstance) {
    return [...value.fields.values()];
  }
  if (value && typeof value === "object") {
    return Object.values(value);
  }
  throw new PawRuntimeError(`value of type ${pawTypeOf(value)} is not iterable`);
}
export function objectKeysOf(value) {
  if (value instanceof PawInstance) {
    return [...value.fields.keys()];
  }
  if (Array.isArray(value)) {
    return value.map((_, index) => String(index));
  }
  if (value && typeof value === "object") {
    return Object.keys(value);
  }
  throw new PawRuntimeError(`cannot list keys of ${describeThrownValue(value)}`);
}
