import { WorldState, checkConditions, applyEffects, normalizeConditions, cloneValue } from "./world-state.mjs";
export class Action {
  constructor(name, options = {}) {
    if (!name || typeof name !== "string") throw new TypeError("action name required");
    this.name = name;
    this.preconditions = normalizeConditions(options.preconditions ?? options.pre ?? {});
    this.effects = cloneValue(options.effects ?? {});
    this.cost = options.cost ?? 1;
    if (typeof this.cost !== "number" || this.cost < 0) throw new TypeError("action cost must be non-negative number");
    this.duration = options.duration ?? 1;
    this.execute = options.execute ?? options.run ?? null;
    this.canExecute = options.canExecute ?? null;
    this.contextualPrecondition = options.contextualPrecondition ?? null;
    this.metadata = options.metadata ?? {};
    this.cooldown = options.cooldown ?? 0;
    this.lastUsedAt = -Infinity;
    this.maxUses = options.maxUses ?? Infinity;
    this.uses = 0;
  }
  costFor(state, context = {}) {
    if (typeof this.metadata.costFn === "function") return Math.max(0, this.metadata.costFn(state, context));
    return this.cost;
  }
  isApplicable(state, context = {}) {
    if (this.uses >= this.maxUses) return false;
    if (context.now !== undefined && context.now - this.lastUsedAt < this.cooldown) return false;
    if (!checkConditions(state, this.preconditions).ok) return false;
    if (this.contextualPrecondition && !this.contextualPrecondition(WorldState.from(state), context)) return false;
    if (this.canExecute && !this.canExecute(WorldState.from(state), context)) return false;
    return true;
  }
  missingPreconditions(state) {
    return checkConditions(state, this.preconditions).failed;
  }
  apply(state) {
    return applyEffects(state, this.effects);
  }
  achieves(goalConditions) {
    const goal = normalizeConditions(goalConditions);
    return Object.entries(goal).some(([k, v]) => Object.hasOwn(this.effects, k) && checkConditions({ [k]: this.effects[k] }, { [k]: v }).ok);
  }
  achievedKeys(goalConditions) {
    const goal = normalizeConditions(goalConditions);
    return Object.entries(goal)
      .filter(([k, v]) => Object.hasOwn(this.effects, k) && checkConditions({ [k]: this.effects[k] }, { [k]: v }).ok)
      .map(([k]) => k);
  }
  conflictsWith(other) {
    for (const [k, v] of Object.entries(this.effects)) {
      if (Object.hasOwn(other.effects, k) && JSON.stringify(other.effects[k]) !== JSON.stringify(v)) return true;
    }
    return false;
  }
  async run(state, context = {}) {
    const ws = WorldState.from(state);
    if (!this.isApplicable(ws, context)) {
      return { ok: false, reason: "preconditions", missing: this.missingPreconditions(ws), state: ws };
    }
    let result = true;
    try {
      if (this.execute) result = await this.execute(ws, context);
    } catch (error) {
      return { ok: false, reason: "exception", error, state: ws };
    }
    if (result === false) return { ok: false, reason: "failed", state: ws };
    if (result && typeof result === "object" && result.ok === false) {
      return { ok: false, reason: result.reason ?? "failed", state: result.state ? WorldState.from(result.state) : ws };
    }
    this.uses += 1;
    this.lastUsedAt = context.now ?? this.lastUsedAt;
    let next = this.apply(ws);
    if (result && typeof result === "object" && result.state) next = WorldState.from(result.state);
    else if (result && typeof result === "object" && result.effects) next = applyEffects(next, result.effects);
    return { ok: true, state: next, result };
  }
  clone() {
    const copy = new Action(this.name, {
      preconditions: cloneValue(this.preconditions),
      effects: cloneValue(this.effects),
      cost: this.cost,
      duration: this.duration,
      execute: this.execute,
      canExecute: this.canExecute,
      contextualPrecondition: this.contextualPrecondition,
      metadata: { ...this.metadata },
      cooldown: this.cooldown,
      maxUses: this.maxUses,
    });
    copy.uses = this.uses;
    copy.lastUsedAt = this.lastUsedAt;
    return copy;
  }
  reset() {
    this.uses = 0;
    this.lastUsedAt = -Infinity;
    return this;
  }
  describe() {
    return { name: this.name, cost: this.cost, preconditions: cloneValue(this.preconditions), effects: cloneValue(this.effects) };
  }
}
export function defineAction(name, preconditions, effects, cost = 1, execute = null) {
  return new Action(name, { preconditions, effects, cost, execute });
}
export class ActionLibrary {
  constructor(actions = []) {
    this.actions = new Map();
    for (const a of actions) this.add(a);
  }
  add(action) {
    const wrapped = action instanceof Action ? action : new Action(action.name, action);
    if (this.actions.has(wrapped.name)) throw new Error(`duplicate action ${wrapped.name}`);
    this.actions.set(wrapped.name, wrapped);
    return wrapped;
  }
  get(name) {
    return this.actions.get(name) ?? null;
  }
  has(name) {
    return this.actions.has(name);
  }
  remove(name) {
    return this.actions.delete(name);
  }
  all() {
    return [...this.actions.values()];
  }
  names() {
    return [...this.actions.keys()];
  }
  applicable(state, context = {}) {
    return this.all().filter((a) => a.isApplicable(state, context));
  }
  achieving(goalConditions) {
    return this.all().filter((a) => a.achieves(goalConditions));
  }
  producersOf(key, value) {
    return this.all().filter((a) => Object.hasOwn(a.effects, key) && (value === undefined || checkConditions({ [key]: a.effects[key] }, { [key]: value }).ok));
  }
  consumersOf(key) {
    return this.all().filter((a) => Object.hasOwn(a.preconditions, key));
  }
  cloneAll() {
    return new ActionLibrary(this.all().map((a) => a.clone()));
  }
  resetAll() {
    for (const a of this.all()) a.reset();
    return this;
  }
  validate() {
    const problems = [];
    const produced = new Set();
    for (const a of this.all()) for (const k of Object.keys(a.effects)) produced.add(k);
    for (const a of this.all()) {
      for (const k of Object.keys(a.preconditions)) {
        if (!produced.has(k)) problems.push({ action: a.name, key: k, issue: "precondition never produced by any action" });
      }
      if (a.cost === 0) problems.push({ action: a.name, issue: "zero cost may cause degenerate plans" });
    }
    return problems;
  }
}
export class Plan {
  constructor(steps = [], options = {}) {
    this.steps = steps;
    this.goal = options.goal ?? null;
    this.totalCost = options.totalCost ?? steps.reduce((sum, s) => sum + (s.cost ?? s.action?.cost ?? 0), 0);
    this.createdAt = options.createdAt ?? 0;
    this.metadata = options.metadata ?? {};
  }
  get length() { return this.steps.length; }
  get empty() { return this.steps.length === 0; }
  names() {
    return this.steps.map((s) => s.name ?? s.action?.name);
  }
  actions() {
    return this.steps.map((s) => s.action ?? s);
  }
  simulate(initialState) {
    let state = WorldState.from(initialState);
    const trace = [{ state: state.clone(), action: null }];
    for (const step of this.steps) {
      const action = step.action ?? step;
      if (!action.isApplicable(state)) return { ok: false, failedAt: action.name, state, trace };
      state = action.apply(state);
      trace.push({ state: state.clone(), action: action.name });
    }
    return { ok: true, state, trace };
  }
  isValidFrom(initialState, goalConditions) {
    const sim = this.simulate(initialState);
    if (!sim.ok) return false;
    if (goalConditions) return checkConditions(sim.state, goalConditions).ok;
    return true;
  }
  slice(from = 0) {
    return new Plan(this.steps.slice(from), { goal: this.goal, metadata: { ...this.metadata } });
  }
  describe() {
    return { goal: this.goal?.name ?? null, totalCost: this.totalCost, steps: this.names() };
  }
}
