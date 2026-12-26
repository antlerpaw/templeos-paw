export const Status = Object.freeze({ SUCCESS: "success", FAILURE: "failure", RUNNING: "running" });
export class BTNode {
  constructor(name = "node") {
    this.name = name;
    this.parent = null;
  }
  tick(context) {
    throw new Error(`${this.name}.tick not implemented`);
  }
  reset() {}
  halt(context) {}
}
export class Composite extends BTNode {
  constructor(name, children = []) {
    super(name);
    this.children = [];
    for (const child of children) this.add(child);
  }
  add(child) {
    child.parent = this;
    this.children.push(child);
    return this;
  }
  reset() {
    for (const child of this.children) child.reset();
  }
  halt(context) {
    for (const child of this.children) child.halt(context);
  }
}
export class Sequence extends Composite {
  constructor(children = [], options = {}) {
    super(options.name ?? "sequence", children);
    this.memory = Boolean(options.memory);
    this.index = 0;
  }
  tick(context) {
    const start = this.memory ? this.index : 0;
    for (let i = start; i < this.children.length; i++) {
      const status = this.children[i].tick(context);
      if (status === Status.RUNNING) { this.index = i; return Status.RUNNING; }
      if (status === Status.FAILURE) { this.index = 0; return Status.FAILURE; }
    }
    this.index = 0;
    return Status.SUCCESS;
  }
  reset() { this.index = 0; super.reset(); }
}
export class Selector extends Composite {
  constructor(children = [], options = {}) {
    super(options.name ?? "selector", children);
    this.memory = Boolean(options.memory);
    this.index = 0;
  }
  tick(context) {
    const start = this.memory ? this.index : 0;
    for (let i = start; i < this.children.length; i++) {
      const status = this.children[i].tick(context);
      if (status === Status.RUNNING) { this.index = i; return Status.RUNNING; }
      if (status === Status.SUCCESS) { this.index = 0; return Status.SUCCESS; }
    }
    this.index = 0;
    return Status.FAILURE;
  }
  reset() { this.index = 0; super.reset(); }
}
export class Parallel extends Composite {
  constructor(children = [], options = {}) {
    super(options.name ?? "parallel", children);
    this.successThreshold = options.successThreshold ?? children.length;
    this.failureThreshold = options.failureThreshold ?? 1;
    this.results = new Map();
  }
  tick(context) {
    let successes = 0;
    let failures = 0;
    let running = 0;
    this.children.forEach((child, i) => {
      if (this.results.has(i)) {
        if (this.results.get(i) === Status.SUCCESS) successes += 1;
        else failures += 1;
        return;
      }
      const status = child.tick(context);
      if (status === Status.RUNNING) running += 1;
      else {
        this.results.set(i, status);
        if (status === Status.SUCCESS) successes += 1;
        else failures += 1;
      }
    });
    if (successes >= this.successThreshold) { this.results.clear(); return Status.SUCCESS; }
    if (failures >= this.failureThreshold) { this.results.clear(); return Status.FAILURE; }
    if (running === 0) { this.results.clear(); return failures ? Status.FAILURE : Status.SUCCESS; }
    return Status.RUNNING;
  }
  reset() { this.results.clear(); super.reset(); }
}
export class RandomSelector extends Selector {
  constructor(children = [], options = {}) {
    super(children, options);
    this.name = options.name ?? "randomSelector";
    this.random = options.random ?? Math.random;
    this.order = null;
  }
  tick(context) {
    if (!this.order) {
      this.order = this.children.map((_, i) => i);
      for (let i = this.order.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
      }
    }
    for (const i of this.order) {
      const status = this.children[i].tick(context);
      if (status === Status.RUNNING) return Status.RUNNING;
      if (status === Status.SUCCESS) { this.order = null; return Status.SUCCESS; }
    }
    this.order = null;
    return Status.FAILURE;
  }
  reset() { this.order = null; super.reset(); }
}
export class Decorator extends BTNode {
  constructor(name, child) {
    super(name);
    this.child = child;
    if (child) child.parent = this;
  }
  reset() { this.child?.reset(); }
  halt(context) { this.child?.halt(context); }
}
export class Inverter extends Decorator {
  constructor(child) { super("inverter", child); }
  tick(context) {
    const status = this.child.tick(context);
    if (status === Status.SUCCESS) return Status.FAILURE;
    if (status === Status.FAILURE) return Status.SUCCESS;
    return Status.RUNNING;
  }
}
export class Succeeder extends Decorator {
  constructor(child) { super("succeeder", child); }
  tick(context) {
    const status = this.child.tick(context);
    return status === Status.RUNNING ? Status.RUNNING : Status.SUCCESS;
  }
}
export class Failer extends Decorator {
  constructor(child) { super("failer", child); }
  tick(context) {
    const status = this.child.tick(context);
    return status === Status.RUNNING ? Status.RUNNING : Status.FAILURE;
  }
}
export class Repeat extends Decorator {
  constructor(child, times = Infinity, options = {}) {
    super(options.name ?? "repeat", child);
    this.times = times;
    this.count = 0;
    this.untilFailure = Boolean(options.untilFailure);
    this.untilSuccess = Boolean(options.untilSuccess);
  }
  tick(context) {
    while (this.count < this.times) {
      const status = this.child.tick(context);
      if (status === Status.RUNNING) return Status.RUNNING;
      this.count += 1;
      this.child.reset();
      if (this.untilFailure && status === Status.FAILURE) { this.count = 0; return Status.SUCCESS; }
      if (this.untilSuccess && status === Status.SUCCESS) { this.count = 0; return Status.SUCCESS; }
      if (!this.untilFailure && !this.untilSuccess && status === Status.FAILURE) { this.count = 0; return Status.FAILURE; }
    }
    this.count = 0;
    return Status.SUCCESS;
  }
  reset() { this.count = 0; super.reset(); }
}
export class Retry extends Decorator {
  constructor(child, maxAttempts = 3) {
    super("retry", child);
    this.maxAttempts = maxAttempts;
    this.attempts = 0;
  }
  tick(context) {
    while (this.attempts < this.maxAttempts) {
      const status = this.child.tick(context);
      if (status === Status.RUNNING) return Status.RUNNING;
      if (status === Status.SUCCESS) { this.attempts = 0; return Status.SUCCESS; }
      this.attempts += 1;
      this.child.reset();
    }
    this.attempts = 0;
    return Status.FAILURE;
  }
  reset() { this.attempts = 0; super.reset(); }
}
export class Cooldown extends Decorator {
  constructor(child, cooldownTicks = 1) {
    super("cooldown", child);
    this.cooldownTicks = cooldownTicks;
    this.readyAt = 0;
  }
  tick(context) {
    const now = context.now ?? context.tick ?? 0;
    if (now < this.readyAt) return Status.FAILURE;
    const status = this.child.tick(context);
    if (status !== Status.RUNNING) this.readyAt = now + this.cooldownTicks;
    return status;
  }
  reset() { this.readyAt = 0; super.reset(); }
}
export class Timeout extends Decorator {
  constructor(child, maxTicks = 10) {
    super("timeout", child);
    this.maxTicks = maxTicks;
    this.elapsed = 0;
  }
  tick(context) {
    const status = this.child.tick(context);
    if (status !== Status.RUNNING) { this.elapsed = 0; return status; }
    this.elapsed += 1;
    if (this.elapsed >= this.maxTicks) {
      this.elapsed = 0;
      this.child.halt(context);
      this.child.reset();
      return Status.FAILURE;
    }
    return Status.RUNNING;
  }
  reset() { this.elapsed = 0; super.reset(); }
}
export class Condition extends BTNode {
  constructor(name, predicate) {
    super(name);
    this.predicate = predicate;
  }
  tick(context) {
    return this.predicate(context) ? Status.SUCCESS : Status.FAILURE;
  }
}
export class ActionNode extends BTNode {
  constructor(name, fn) {
    super(name);
    this.fn = fn;
  }
  tick(context) {
    const result = this.fn(context);
    if (result === true || result === Status.SUCCESS) return Status.SUCCESS;
    if (result === Status.RUNNING) return Status.RUNNING;
    return Status.FAILURE;
  }
}
export class Wait extends BTNode {
  constructor(ticks = 1, name = "wait") {
    super(name);
    this.ticks = ticks;
    this.elapsed = 0;
  }
  tick() {
    this.elapsed += 1;
    if (this.elapsed >= this.ticks) { this.elapsed = 0; return Status.SUCCESS; }
    return Status.RUNNING;
  }
  reset() { this.elapsed = 0; }
}
export class BlackboardCondition extends BTNode {
  constructor(key, expected, options = {}) {
    super(options.name ?? `bb:${key}`);
    this.key = key;
    this.expected = expected;
    this.predicate = options.predicate ?? null;
  }
  tick(context) {
    const bb = context.blackboard;
    const value = bb ? bb.get(this.key) : context[this.key];
    if (this.predicate) return this.predicate(value) ? Status.SUCCESS : Status.FAILURE;
    return value === this.expected ? Status.SUCCESS : Status.FAILURE;
  }
}
export class SetBlackboard extends BTNode {
  constructor(key, value) {
    super(`set:${key}`);
    this.key = key;
    this.value = value;
  }
  tick(context) {
    const resolved = typeof this.value === "function" ? this.value(context) : this.value;
    if (context.blackboard) context.blackboard.set(this.key, resolved);
    else context[this.key] = resolved;
    return Status.SUCCESS;
  }
}
export class UtilitySelector extends Composite {
  constructor(children = [], options = {}) {
    super(options.name ?? "utilitySelector", children);
    this.scorers = options.scorers ?? children.map(() => () => 0);
  }
  tick(context) {
    const order = this.children
      .map((child, i) => ({ child, score: this.scorers[i]?.(context) ?? 0 }))
      .sort((a, b) => b.score - a.score);
    for (const { child } of order) {
      const status = child.tick(context);
      if (status !== Status.FAILURE) return status;
    }
    return Status.FAILURE;
  }
}
export class BehaviorTree {
  constructor(root, options = {}) {
    this.root = root;
    this.blackboard = options.blackboard ?? null;
    this.tickCount = 0;
    this.lastStatus = null;
  }
  tick(context = {}) {
    this.tickCount += 1;
    const ctx = { ...context, blackboard: context.blackboard ?? this.blackboard, tick: this.tickCount, now: context.now ?? this.tickCount };
    this.lastStatus = this.root.tick(ctx);
    return this.lastStatus;
  }
  runUntilDone(context = {}, maxTicks = 1000) {
    let status = Status.RUNNING;
    let ticks = 0;
    while (status === Status.RUNNING && ticks < maxTicks) {
      status = this.tick(context);
      ticks += 1;
    }
    return { status, ticks };
  }
  reset() {
    this.root.reset();
    this.tickCount = 0;
    this.lastStatus = null;
  }
}
export function describeTree(node, indent = 0) {
  const lines = [`${"  ".repeat(indent)}${node.name}`];
  const children = node.children ?? (node.child ? [node.child] : []);
  for (const child of children) lines.push(describeTree(child, indent + 1));
  return lines.join("\n");
}
export const seq = (...children) => new Sequence(children);
export const sel = (...children) => new Selector(children);
export const cond = (name, predicate) => new Condition(name, predicate);
export const act = (name, fn) => new ActionNode(name, fn);
export const inv = (child) => new Inverter(child);
