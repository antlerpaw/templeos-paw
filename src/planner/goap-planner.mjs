import { WorldState, checkConditions, unsatisfiedCount, normalizeConditions, stableStringify, Goal } from "./world-state.mjs";
import { Action, ActionLibrary, Plan } from "./action.mjs";
export class MinHeap {
  constructor(compare = (a, b) => a.priority - b.priority) {
    this.items = [];
    this.compare = compare;
  }
  get size() { return this.items.length; }
  push(item) {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
    return this;
  }
  pop() {
    if (!this.items.length) return null;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      this.items[0] = last;
      this.bubbleDown(0);
    }
    return top;
  }
  peek() { return this.items[0] ?? null; }
  bubbleUp(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(this.items[index], this.items[parent]) >= 0) break;
      [this.items[index], this.items[parent]] = [this.items[parent], this.items[index]];
      index = parent;
    }
  }
  bubbleDown(index) {
    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      if (left < this.items.length && this.compare(this.items[left], this.items[smallest]) < 0) smallest = left;
      if (right < this.items.length && this.compare(this.items[right], this.items[smallest]) < 0) smallest = right;
      if (smallest === index) break;
      [this.items[index], this.items[smallest]] = [this.items[smallest], this.items[index]];
      index = smallest;
    }
  }
  clear() { this.items.length = 0; }
}
function asLibrary(actions) {
  if (actions instanceof ActionLibrary) return actions;
  return new ActionLibrary(actions ?? []);
}
export function isExcluded(action, context = {}) {
  const excluded = context.excludedActions;
  if (!excluded) return false;
  if (excluded instanceof Set) return excluded.has(action.name);
  return Array.isArray(excluded) && excluded.includes(action.name);
}
function asGoal(goal) {
  if (goal instanceof Goal) return goal;
  if (goal && typeof goal === "object" && goal.conditions) return new Goal(goal.name ?? "goal", goal.conditions, goal);
  return new Goal("goal", goal ?? {});
}
export class GOAPPlanner {
  constructor(actions = [], options = {}) {
    this.library = asLibrary(actions);
    this.maxDepth = options.maxDepth ?? 32;
    this.maxNodes = options.maxNodes ?? 10000;
    this.heuristicWeight = options.heuristicWeight ?? 1;
    this.lastStats = null;
  }
  addAction(action) {
    return this.library.add(action);
  }
  heuristic(state, goalConditions) {
    return unsatisfiedCount(state, goalConditions) * this.heuristicWeight;
  }
  plan(initialState, goalInput, context = {}) {
    const start = WorldState.from(initialState);
    const goal = asGoal(goalInput);
    const stats = { expanded: 0, generated: 0, pruned: 0, found: false };
    this.lastStats = stats;
    if (goal.satisfiedBy(start)) {
      stats.found = true;
      return new Plan([], { goal, totalCost: 0 });
    }
    const open = new MinHeap((a, b) => a.f - b.f || a.h - b.h || a.g - b.g);
    const bestG = new Map();
    const startNode = { state: start, g: 0, h: this.heuristic(start, goal.conditions), f: 0, parent: null, action: null, depth: 0 };
    startNode.f = startNode.g + startNode.h;
    open.push(startNode);
    bestG.set(start.hash(), 0);
    let bestPartial = startNode;
    while (open.size && stats.expanded < this.maxNodes) {
      const node = open.pop();
      const known = bestG.get(node.state.hash());
      if (known !== undefined && node.g > known) { stats.pruned += 1; continue; }
      stats.expanded += 1;
      if (node.h < bestPartial.h || (node.h === bestPartial.h && node.g < bestPartial.g)) bestPartial = node;
      if (goal.satisfiedBy(node.state)) {
        stats.found = true;
        return this.reconstruct(node, goal);
      }
      if (node.depth >= this.maxDepth) continue;
      for (const action of this.library.all()) {
        if (isExcluded(action, context)) continue;
        if (!action.isApplicable(node.state, context)) continue;
        const nextState = action.apply(node.state);
        if (nextState.equals(node.state)) { stats.pruned += 1; continue; }
        const g = node.g + action.costFor(node.state, context);
        const hash = nextState.hash();
        if (bestG.has(hash) && bestG.get(hash) <= g) { stats.pruned += 1; continue; }
        bestG.set(hash, g);
        const h = this.heuristic(nextState, goal.conditions);
        open.push({ state: nextState, g, h, f: g + h, parent: node, action, depth: node.depth + 1 });
        stats.generated += 1;
      }
    }
    if (context.allowPartial && bestPartial !== startNode) {
      const partial = this.reconstruct(bestPartial, goal);
      partial.metadata.partial = true;
      partial.metadata.remaining = checkConditions(bestPartial.state, goal.conditions).failed;
      return partial;
    }
    return null;
  }
  reconstruct(node, goal) {
    const steps = [];
    let cursor = node;
    while (cursor && cursor.action) {
      steps.unshift({ action: cursor.action, name: cursor.action.name, cost: cursor.action.cost, stateAfter: cursor.state.clone() });
      cursor = cursor.parent;
    }
    return new Plan(steps, { goal, totalCost: node.g });
  }
  planRegression(initialState, goalInput, context = {}) {
    const start = WorldState.from(initialState);
    const goal = asGoal(goalInput);
    const stats = { expanded: 0, generated: 0, pruned: 0, found: false, mode: "regression" };
    this.lastStats = stats;
    if (goal.satisfiedBy(start)) { stats.found = true; return new Plan([], { goal, totalCost: 0 }); }
    const open = new MinHeap((a, b) => a.f - b.f || a.h - b.h);
    const bestG = new Map();
    const startNode = { conditions: normalizeConditions(goal.conditions), g: 0, h: 0, f: 0, next: null, action: null, depth: 0 };
    startNode.h = regressionHeuristic(start, startNode.conditions);
    startNode.f = startNode.h;
    open.push(startNode);
    bestG.set(stableStringify(startNode.conditions), 0);
    while (open.size && stats.expanded < this.maxNodes) {
      const node = open.pop();
      const key = stableStringify(node.conditions);
      if (bestG.get(key) !== undefined && node.g > bestG.get(key)) { stats.pruned += 1; continue; }
      stats.expanded += 1;
      if (checkConditions(start, node.conditions).ok) {
        stats.found = true;
        const steps = [];
        let cursor = node;
        while (cursor && cursor.action) {
          steps.push({ action: cursor.action, name: cursor.action.name, cost: cursor.action.cost });
          cursor = cursor.next;
        }
        const plan = new Plan(steps, { goal, totalCost: node.g });
        if (plan.isValidFrom(start, goal.conditions)) return plan;
        const fallback = this.plan(start, goal, context);
        if (fallback) return fallback;
        return null;
      }
      if (node.depth >= this.maxDepth) continue;
      for (const action of this.library.all()) {
        if (isExcluded(action, context)) continue;
        const achieved = action.achievedKeys(node.conditions);
        if (!achieved.length) continue;
        if (actionConflictsWithConditions(action, node.conditions)) { stats.pruned += 1; continue; }
        const regressed = regressThroughAction(node.conditions, action);
        const g = node.g + action.cost;
        const rKey = stableStringify(regressed);
        if (bestG.has(rKey) && bestG.get(rKey) <= g) { stats.pruned += 1; continue; }
        bestG.set(rKey, g);
        const h = regressionHeuristic(start, regressed);
        open.push({ conditions: regressed, g, h, f: g + h, next: node, action, depth: node.depth + 1 });
        stats.generated += 1;
      }
    }
    return null;
  }
  planAny(initialState, goals, context = {}) {
    let best = null;
    for (const goalInput of goals) {
      const goal = asGoal(goalInput);
      const plan = this.plan(initialState, goal, context);
      if (!plan) continue;
      const score = plan.totalCost - (goal.priority ?? 1) * (context.priorityBonus ?? 0);
      if (!best || score < best.score) best = { plan, goal, score };
    }
    return best ? best.plan : null;
  }
  canReach(initialState, goalInput, context = {}) {
    return this.plan(initialState, goalInput, context) !== null;
  }
  explainFailure(initialState, goalInput) {
    const start = WorldState.from(initialState);
    const goal = asGoal(goalInput);
    const missing = checkConditions(start, goal.conditions).failed;
    const report = missing.map((f) => ({
      key: f.key,
      expected: f.expected,
      actual: f.actual,
      producers: this.library.producersOf(f.key, f.expected).map((a) => a.name),
    }));
    return { goal: goal.name, missing: report, unreachableKeys: report.filter((r) => !r.producers.length).map((r) => r.key) };
  }
}
export function regressionHeuristic(startState, conditions) {
  return checkConditions(startState, conditions).failed.length;
}
export function regressThroughAction(conditions, action) {
  const cond = normalizeConditions(conditions);
  const out = {};
  for (const [k, v] of Object.entries(cond)) {
    if (Object.hasOwn(action.effects, k) && checkConditions({ [k]: action.effects[k] }, { [k]: v }).ok) continue;
    out[k] = v;
  }
  for (const [k, v] of Object.entries(action.preconditions)) out[k] = v;
  return out;
}
export function actionConflictsWithConditions(action, conditions) {
  const cond = normalizeConditions(conditions);
  for (const [k, v] of Object.entries(action.effects)) {
    if (Object.hasOwn(cond, k) && !checkConditions({ [k]: v }, { [k]: cond[k] }).ok) return true;
  }
  return false;
}
export class PlanCache {
  constructor(limit = 128) {
    this.limit = limit;
    this.entries = new Map();
  }
  key(state, goal) {
    const g = asGoal(goal);
    return `${WorldState.from(state).hash()}=>${stableStringify(g.conditions)}`;
  }
  get(state, goal) {
    const k = this.key(state, goal);
    const hit = this.entries.get(k);
    if (!hit) return null;
    this.entries.delete(k);
    this.entries.set(k, hit);
    return hit;
  }
  set(state, goal, plan) {
    const k = this.key(state, goal);
    this.entries.set(k, plan);
    while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value);
    return plan;
  }
  invalidate() {
    this.entries.clear();
  }
  get size() { return this.entries.size; }
}
export class CachedPlanner {
  constructor(planner, cache = new PlanCache()) {
    this.planner = planner;
    this.cache = cache;
    this.hits = 0;
    this.misses = 0;
  }
  plan(state, goal, context = {}) {
    const cached = this.cache.get(state, goal);
    if (cached && cached.isValidFrom(state, asGoal(goal).conditions)) { this.hits += 1; return cached; }
    this.misses += 1;
    const plan = this.planner.plan(state, goal, context);
    if (plan) this.cache.set(state, goal, plan);
    return plan;
  }
}
export { Action, Plan };
