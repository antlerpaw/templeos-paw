import { WorldState, checkConditions, applyEffects, cloneValue } from "./world-state.mjs";
export class PrimitiveTask {
  constructor(name, options = {}) {
    this.name = name;
    this.kind = "primitive";
    this.preconditions = options.preconditions ?? {};
    this.effects = options.effects ?? {};
    this.cost = options.cost ?? 1;
    this.execute = options.execute ?? null;
    this.operator = options.operator ?? null;
    this.metadata = options.metadata ?? {};
  }
  applicable(state, context = {}) {
    if (!checkConditions(state, this.preconditions).ok) return false;
    if (this.operator?.precondition && !this.operator.precondition(state, context)) return false;
    return true;
  }
  apply(state) {
    let next = applyEffects(state, this.effects);
    if (this.operator?.apply) next = WorldState.from(this.operator.apply(next));
    return next;
  }
  async run(state, context = {}) {
    const ws = WorldState.from(state);
    if (!this.applicable(ws, context)) return { ok: false, reason: "preconditions", state: ws };
    const fn = this.execute ?? this.operator?.execute;
    let result = true;
    try {
      if (fn) result = await fn(ws, context);
    } catch (error) {
      return { ok: false, reason: "exception", error, state: ws };
    }
    if (result === false) return { ok: false, reason: "failed", state: ws };
    if (result && typeof result === "object" && result.ok === false) return { ok: false, reason: result.reason ?? "failed", state: ws };
    let next = this.apply(ws);
    if (result && typeof result === "object" && result.state) next = WorldState.from(result.state);
    return { ok: true, state: next, result };
  }
}
export class CompoundTask {
  constructor(name, options = {}) {
    this.name = name;
    this.kind = "compound";
    this.methods = [];
    this.metadata = options.metadata ?? {};
    for (const m of options.methods ?? []) this.addMethod(m);
  }
  addMethod(method) {
    const wrapped = method instanceof Method ? method : new Method(method.name, method);
    this.methods.push(wrapped);
    this.methods.sort((a, b) => b.priority - a.priority);
    return wrapped;
  }
}
export class Method {
  constructor(name, options = {}) {
    this.name = name;
    this.preconditions = options.preconditions ?? {};
    this.condition = options.condition ?? null;
    this.priority = options.priority ?? 0;
    this.subtasks = options.subtasks ?? options.tasks ?? [];
    this.metadata = options.metadata ?? {};
  }
  applicable(state, context = {}) {
    if (!checkConditions(state, this.preconditions).ok) return false;
    if (this.condition && !this.condition(WorldState.from(state), context)) return false;
    return true;
  }
  resolveSubtasks(state, context) {
    if (typeof this.subtasks === "function") return this.subtasks(WorldState.from(state), context);
    return this.subtasks;
  }
}
export class HTNDomain {
  constructor(name = "domain") {
    this.name = name;
    this.tasks = new Map();
  }
  addTask(task) {
    if (this.tasks.has(task.name)) throw new Error(`duplicate task ${task.name}`);
    this.tasks.set(task.name, task);
    return task;
  }
  primitive(name, options = {}) {
    return this.addTask(new PrimitiveTask(name, options));
  }
  compound(name, options = {}) {
    return this.addTask(new CompoundTask(name, options));
  }
  method(taskName, methodName, options = {}) {
    let task = this.tasks.get(taskName);
    if (!task) task = this.compound(taskName);
    if (task.kind !== "compound") throw new Error(`${taskName} is not compound`);
    return task.addMethod(new Method(methodName, options));
  }
  get(name) {
    return this.tasks.get(name) ?? null;
  }
  has(name) {
    return this.tasks.has(name);
  }
  names() {
    return [...this.tasks.keys()];
  }
  validate() {
    const problems = [];
    for (const task of this.tasks.values()) {
      if (task.kind !== "compound") continue;
      if (!task.methods.length) problems.push({ task: task.name, issue: "compound task without methods" });
      for (const method of task.methods) {
        if (typeof method.subtasks === "function") continue;
        for (const sub of method.subtasks) {
          const subName = typeof sub === "string" ? sub : sub.name;
          if (subName && !this.tasks.has(subName) && !(sub instanceof PrimitiveTask) && !(sub instanceof CompoundTask)) {
            problems.push({ task: task.name, method: method.name, issue: `unknown subtask ${subName}` });
          }
        }
      }
    }
    return problems;
  }
}
function normalizeTaskRef(domain, ref) {
  if (typeof ref === "string") {
    const task = domain.get(ref);
    if (!task) throw new Error(`unknown HTN task ${ref}`);
    return { task, args: {} };
  }
  if (ref instanceof PrimitiveTask || ref instanceof CompoundTask) return { task: ref, args: {} };
  if (ref && typeof ref === "object" && ref.name) {
    const task = domain.get(ref.name);
    if (!task) throw new Error(`unknown HTN task ${ref.name}`);
    return { task, args: ref.args ?? {} };
  }
  throw new TypeError("invalid task reference");
}
export class HTNPlanner {
  constructor(domain, options = {}) {
    this.domain = domain;
    this.maxDepth = options.maxDepth ?? 64;
    this.maxNodes = options.maxNodes ?? 10000;
    this.lastStats = null;
  }
  plan(initialState, rootTask, context = {}) {
    const stats = { expanded: 0, backtracks: 0, methodsTried: 0, found: false };
    this.lastStats = stats;
    const result = this.decompose(WorldState.from(initialState), [rootTask], context, 0, stats, []);
    if (!result) return null;
    stats.found = true;
    return {
      steps: result.steps,
      names: () => result.steps.map((s) => s.name),
      totalCost: result.steps.reduce((sum, s) => sum + (s.task.cost ?? 1), 0),
      finalState: result.state,
      trace: result.trace,
      length: result.steps.length,
    };
  }
  decompose(state, taskStack, context, depth, stats, trace) {
    if (stats.expanded > this.maxNodes) return null;
    if (depth > this.maxDepth) return null;
    if (!taskStack.length) return { steps: [], state, trace };
    const [head, ...rest] = taskStack;
    const { task, args } = normalizeTaskRef(this.domain, head);
    stats.expanded += 1;
    if (task.kind === "primitive") {
      if (!task.applicable(state, { ...context, args })) return null;
      const nextState = task.apply(state);
      const tail = this.decompose(nextState, rest, context, depth + 1, stats, trace);
      if (!tail) return null;
      return { steps: [{ task, name: task.name, args, stateBefore: state.clone(), stateAfter: nextState.clone() }, ...tail.steps], state: tail.state, trace: tail.trace };
    }
    for (const method of task.methods) {
      stats.methodsTried += 1;
      if (!method.applicable(state, { ...context, args })) continue;
      const subtasks = method.resolveSubtasks(state, { ...context, args });
      const branchTrace = [...trace, { task: task.name, method: method.name, depth }];
      const result = this.decompose(state, [...subtasks, ...rest], context, depth + 1, stats, branchTrace);
      if (result) return result;
      stats.backtracks += 1;
    }
    return null;
  }
  planSequence(initialState, taskNames, context = {}) {
    const stats = { expanded: 0, backtracks: 0, methodsTried: 0, found: false };
    this.lastStats = stats;
    const result = this.decompose(WorldState.from(initialState), [...taskNames], context, 0, stats, []);
    if (!result) return null;
    stats.found = true;
    return {
      steps: result.steps,
      names: () => result.steps.map((s) => s.name),
      totalCost: result.steps.reduce((sum, s) => sum + (s.task.cost ?? 1), 0),
      finalState: result.state,
      trace: result.trace,
      length: result.steps.length,
    };
  }
  async executePlan(plan, initialState, context = {}) {
    let state = WorldState.from(initialState);
    const completed = [];
    for (const step of plan.steps) {
      const result = await step.task.run(state, { ...context, args: step.args });
      if (!result.ok) return { ok: false, failedAt: step.name, reason: result.reason, completed, state };
      state = result.state;
      completed.push(step.name);
      if (context.onStep) context.onStep(step, state);
    }
    return { ok: true, completed, state };
  }
  async planAndExecute(initialState, rootTask, context = {}) {
    const plan = this.plan(initialState, rootTask, context);
    if (!plan) return { ok: false, reason: "no-plan", state: WorldState.from(initialState), completed: [] };
    const result = await this.executePlan(plan, initialState, context);
    return { ...result, plan };
  }
}
export function createTravelDomain() {
  const domain = new HTNDomain("travel");
  domain.primitive("walkToStation", { preconditions: { atHome: true }, effects: { atHome: false, atStation: true }, cost: 2 });
  domain.primitive("buyTicket", { preconditions: { atStation: true, hasMoney: true }, effects: { hasTicket: true, hasMoney: false }, cost: 1 });
  domain.primitive("rideTrain", { preconditions: { atStation: true, hasTicket: true }, effects: { atStation: false, atDestination: true }, cost: 3 });
  domain.primitive("driveCar", { preconditions: { hasCar: true, hasFuel: true }, effects: { atDestination: true, hasFuel: false }, cost: 4 });
  domain.primitive("walkAllWay", { preconditions: { atHome: true }, effects: { atHome: false, atDestination: true }, cost: 10 });
  domain.compound("travel");
  domain.method("travel", "byTrain", { priority: 10, subtasks: ["walkToStation", "buyTicket", "rideTrain"] });
  domain.method("travel", "byCar", { priority: 5, subtasks: ["driveCar"] });
  domain.method("travel", "onFoot", { priority: 1, subtasks: ["walkAllWay"] });
  return domain;
}
export { cloneValue };
