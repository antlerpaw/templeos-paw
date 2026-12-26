import { WorldState, checkConditions } from "./world-state.mjs";
export class PlanExecutor {
  constructor(options = {}) {
    this.planner = options.planner ?? null;
    this.maxReplans = options.maxReplans ?? 5;
    this.onEvent = options.onEvent ?? null;
    this.events = [];
    this.blackboard = options.blackboard ?? null;
  }
  emit(type, data = {}) {
    const event = { type, ...data, seq: this.events.length };
    this.events.push(event);
    if (this.onEvent) this.onEvent(event);
    if (this.blackboard) this.blackboard.set("executor.lastEvent", event);
    return event;
  }
  async execute(plan, initialState, context = {}) {
    let state = WorldState.from(initialState);
    const completed = [];
    if (!plan) return { ok: false, reason: "no-plan", state, completed, replans: 0 };
    const steps = plan.steps ?? plan;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const action = step.action ?? step.task ?? step;
      const name = step.name ?? action.name;
      if (context.shouldAbort && context.shouldAbort(state, i)) {
        this.emit("aborted", { action: name, index: i });
        return { ok: false, reason: "aborted", state, completed, failedAt: name, index: i, replans: 0 };
      }
      if (action.isApplicable && !action.isApplicable(state, context)) {
        this.emit("precondition-failed", { action: name, index: i, missing: action.missingPreconditions ? action.missingPreconditions(state) : [] });
        return { ok: false, reason: "preconditions", state, completed, failedAt: name, index: i, replans: 0 };
      }
      this.emit("step-start", { action: name, index: i });
      const result = action.run ? await action.run(state, context) : { ok: true, state: action.apply ? action.apply(state) : state };
      if (!result.ok) {
        this.emit("step-failed", { action: name, index: i, reason: result.reason });
        return { ok: false, reason: result.reason ?? "failed", state: result.state ? WorldState.from(result.state) : state, completed, failedAt: name, index: i, replans: 0 };
      }
      state = WorldState.from(result.state);
      completed.push(name);
      this.emit("step-complete", { action: name, index: i });
      if (context.onStep) await context.onStep({ action: name, index: i, state: state.clone(), completed: [...completed] });
      if (context.observe) {
        const observed = await context.observe(state.clone(), i);
        if (observed) state = WorldState.from(observed);
      }
    }
    this.emit("plan-complete", { completed: [...completed] });
    return { ok: true, state, completed, replans: 0 };
  }
  async executeWithReplan(initialState, goal, context = {}) {
    if (!this.planner) throw new Error("executeWithReplan requires planner");
    let state = WorldState.from(initialState);
    const goalConditions = goal?.conditions ?? goal;
    const allCompleted = [];
    let replans = 0;
    let attempts = 0;
    const failedActions = new Set(context.excludedActions ?? []);
    while (attempts <= this.maxReplans) {
      attempts += 1;
      if (checkConditions(state, goalConditions).ok) {
        return { ok: true, state, completed: allCompleted, replans, attempts };
      }
      const planContext = { ...context, excludedActions: failedActions };
      let plan = context.regression && this.planner.planRegression
        ? this.planner.planRegression(state, goal, planContext)
        : this.planner.plan(state, goal, planContext);
      if (!plan && failedActions.size && !context.excludedActions) {
        failedActions.clear();
        this.emit("replan-retry-failed-actions", { attempt: attempts });
        plan = this.planner.plan(state, goal, { ...context, excludedActions: failedActions });
      }
      if (!plan) {
        this.emit("no-plan", { attempt: attempts });
        return { ok: false, reason: "no-plan", state, completed: allCompleted, replans, attempts };
      }
      this.emit("plan-created", { attempt: attempts, steps: plan.names ? plan.names() : [], cost: plan.totalCost });
      const result = await this.execute(plan, state, context);
      state = result.state;
      allCompleted.push(...result.completed);
      if (result.ok) {
        if (checkConditions(state, goalConditions).ok) return { ok: true, state, completed: allCompleted, replans, attempts };
        replans += 1;
        this.emit("replan", { reason: "goal-not-met-after-plan", replans });
        continue;
      }
      replans += 1;
      if (result.failedAt && !context.allowRetrySameAction) failedActions.add(result.failedAt);
      this.emit("replan", { reason: result.reason, failedAt: result.failedAt, replans });
      if (context.onFailure) {
        const adjusted = await context.onFailure({ state: state.clone(), result, replans });
        if (adjusted) state = WorldState.from(adjusted);
      }
      if (context.excludeFailedAction && result.failedAt && this.planner.library) {
        const action = this.planner.library.get(result.failedAt);
        if (action) action.maxUses = action.uses;
      }
    }
    return { ok: false, reason: "max-replans", state, completed: allCompleted, replans, attempts };
  }
}
export class Agent {
  constructor(name, options = {}) {
    this.name = name;
    this.state = WorldState.from(options.state ?? {});
    this.planner = options.planner ?? null;
    this.executor = options.executor ?? new PlanExecutor({ planner: this.planner, blackboard: options.blackboard });
    this.blackboard = options.blackboard ?? null;
    this.goals = options.goals ?? [];
    this.currentPlan = null;
    this.currentGoal = null;
    this.status = "idle";
    this.history = [];
  }
  setState(state) {
    this.state = WorldState.from(state);
    return this;
  }
  updateState(patch) {
    this.state.merge(patch);
    return this;
  }
  addGoal(goal) {
    this.goals.push(goal);
    return this;
  }
  planFor(goal, context = {}) {
    if (!this.planner) throw new Error(`agent ${this.name} has no planner`);
    this.currentGoal = goal;
    this.currentPlan = this.planner.plan(this.state, goal, context);
    this.status = this.currentPlan ? "planned" : "no-plan";
    return this.currentPlan;
  }
  async act(goal, context = {}) {
    const targetGoal = goal ?? this.goals[0];
    if (!targetGoal) return { ok: false, reason: "no-goal", state: this.state };
    this.status = "acting";
    const result = await this.executor.executeWithReplan(this.state, targetGoal, context);
    this.state = result.state;
    this.status = result.ok ? "idle" : "failed";
    this.history.push({ goal: targetGoal.name ?? "goal", ok: result.ok, completed: result.completed, replans: result.replans });
    if (this.blackboard) this.blackboard.set(`agent.${this.name}.status`, this.status);
    return result;
  }
  async step(context = {}) {
    if (!this.currentPlan || !this.currentPlan.steps.length) return { ok: false, reason: "no-plan", state: this.state };
    const first = this.currentPlan.steps[0];
    const action = first.action ?? first;
    const result = await action.run(this.state, context);
    if (!result.ok) {
      this.status = "failed";
      return { ok: false, reason: result.reason, failedAt: action.name, state: this.state };
    }
    this.state = result.state;
    this.currentPlan = this.currentPlan.slice ? this.currentPlan.slice(1) : { steps: this.currentPlan.steps.slice(1) };
    if (!this.currentPlan.steps.length) this.status = "idle";
    return { ok: true, action: action.name, state: this.state, remaining: this.currentPlan.steps.length };
  }
  needsReplan(goal) {
    const target = goal ?? this.currentGoal;
    if (!target) return false;
    const conditions = target.conditions ?? target;
    if (checkConditions(this.state, conditions).ok) return false;
    if (!this.currentPlan) return true;
    return !this.currentPlan.isValidFrom(this.state, conditions);
  }
}
export class ReactiveExecutor {
  constructor(agent, options = {}) {
    this.agent = agent;
    this.sense = options.sense ?? null;
    this.maxTicks = options.maxTicks ?? 100;
    this.tickCount = 0;
  }
  async run(goal, context = {}) {
    const conditions = goal?.conditions ?? goal;
    const completed = [];
    let replans = 0;
    while (this.tickCount < this.maxTicks) {
      this.tickCount += 1;
      if (this.sense) {
        const sensed = await this.sense(this.agent.state.clone(), this.tickCount);
        if (sensed) this.agent.setState(sensed);
      }
      if (checkConditions(this.agent.state, conditions).ok) {
        return { ok: true, state: this.agent.state, completed, replans, ticks: this.tickCount };
      }
      if (this.agent.needsReplan(goal)) {
        const plan = this.agent.planFor(goal, context);
        replans += 1;
        if (!plan) return { ok: false, reason: "no-plan", state: this.agent.state, completed, replans, ticks: this.tickCount };
      }
      const stepResult = await this.agent.step(context);
      if (stepResult.ok) completed.push(stepResult.action);
      else this.agent.currentPlan = null;
    }
    return { ok: false, reason: "max-ticks", state: this.agent.state, completed, replans, ticks: this.tickCount };
  }
}
export function planIsStillValid(plan, state, goalConditions) {
  if (!plan) return false;
  return plan.isValidFrom(state, goalConditions);
}
export function remainingSteps(plan, completedCount) {
  return (plan?.steps ?? []).slice(completedCount);
}
