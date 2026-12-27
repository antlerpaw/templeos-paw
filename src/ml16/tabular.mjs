import { Rng, Schedule, argmax, epsilonGreedyAction, discountedReturns } from "./rng.mjs";
export class QTable {
  constructor(stateCount, actionCount, init = 0) {
    this.stateCount = stateCount;
    this.actionCount = actionCount;
    this.q = Array.from({ length: stateCount }, () => new Array(actionCount).fill(init));
    this.visits = Array.from({ length: stateCount }, () => new Array(actionCount).fill(0));
    this.stateVisits = new Array(stateCount).fill(0);
  }
  values(state) { return this.q[state]; }
  value(state) { return Math.max(...this.q[state]); }
  bestAction(state) { return argmax(this.q[state]); }
  policy() { return this.q.map((row) => argmax(row)); }
  update(state, action, target, alpha) {
    const old = this.q[state][action];
    this.q[state][action] = old + alpha * (target - old);
    this.visits[state][action]++;
    this.stateVisits[state]++;
    return target - old;
  }
  clone() {
    const t = new QTable(this.stateCount, this.actionCount);
    t.q = this.q.map((r) => [...r]);
    t.visits = this.visits.map((r) => [...r]);
    t.stateVisits = [...this.stateVisits];
    return t;
  }
  toJSON() { return { stateCount: this.stateCount, actionCount: this.actionCount, q: this.q, visits: this.visits }; }
  static fromJSON(j) {
    const t = new QTable(j.stateCount, j.actionCount);
    t.q = j.q.map((r) => [...r]);
    t.visits = (j.visits || t.visits).map((r) => [...r]);
    return t;
  }
  maxAbsDiff(other) {
    let worst = 0;
    for (let s = 0; s < this.stateCount; s++) for (let a = 0; a < this.actionCount; a++) {
      worst = Math.max(worst, Math.abs(this.q[s][a] - other.q[s][a]));
    }
    return worst;
  }
}
function episodeLoop(env, agent, episodes, seed, onEpisode) {
  const rng = new Rng(seed);
  const returns = [];
  const lengths = [];
  for (let ep = 0; ep < episodes; ep++) {
    const result = agent.runEpisode(env, rng, ep);
    returns.push(result.totalReward);
    lengths.push(result.steps);
    if (onEpisode) onEpisode(ep, result);
  }
  return { returns, lengths, meanReturn: returns.reduce((s, x) => s + x, 0) / Math.max(1, episodes) };
}
export class TabularAgent {
  constructor(opts = {}) {
    this.stateCount = opts.stateCount;
    this.actionCount = opts.actionCount;
    this.alpha = opts.alpha ?? 0.1;
    this.gamma = opts.gamma ?? 0.99;
    this.epsilon = new Schedule({ start: opts.epsilonStart ?? 1, end: opts.epsilonEnd ?? 0.05, decaySteps: opts.epsilonDecay ?? 5000, kind: opts.epsilonKind ?? "linear" });
    this.rng = new Rng(opts.seed ?? 1);
    this.table = new QTable(this.stateCount, this.actionCount, opts.init ?? 0);
    this.totalSteps = 0;
    this.algorithm = "base";
  }
  act(state, explore = true) {
    const eps = explore ? this.epsilon.value(this.totalSteps) : 0;
    return epsilonGreedyAction(this.rng, this.table.values(state), eps);
  }
  greedyAction(state) { return this.table.bestAction(state); }
  alphaFor(state, action) {
    if (typeof this.alpha === "function") return this.alpha(state, action, this.table.visits[state][action]);
    return this.alpha;
  }
  train(env, episodes = 500, opts = {}) {
    return episodeLoop(env, this, episodes, opts.seed ?? this.rng.nextUint32(), opts.onEpisode);
  }
  evaluate(env, episodes = 50, seed = 999) {
    const rng = new Rng(seed);
    const returns = [];
    for (let ep = 0; ep < episodes; ep++) {
      let state = env.reset(rng.nextUint32());
      let total = 0;
      for (;;) {
        const r = env.step(this.greedyAction(state));
        total += r.reward;
        state = r.state;
        if (r.done) break;
      }
      returns.push(total);
    }
    return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
  }
  checkpoint() {
    return { algorithm: this.algorithm, table: this.table.toJSON(), totalSteps: this.totalSteps, epsilon: this.epsilon.toJSON(), gamma: this.gamma };
  }
  restore(cp) {
    this.table = QTable.fromJSON(cp.table);
    this.totalSteps = cp.totalSteps || 0;
    if (cp.epsilon) this.epsilon = Schedule.fromJSON(cp.epsilon);
    return this;
  }
}
export class QLearningAgent extends TabularAgent {
  constructor(opts) { super(opts); this.algorithm = "q-learning"; }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    let total = 0; let steps = 0;
    for (;;) {
      const action = this.act(state, true);
      const r = env.step(action);
      const target = r.reward + (r.terminated ? 0 : this.gamma * this.table.value(r.state));
      this.table.update(state, action, target, this.alphaFor(state, action));
      total += r.reward; steps++; this.totalSteps++;
      state = r.state;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
}
export class SarsaAgent extends TabularAgent {
  constructor(opts) { super(opts); this.algorithm = "sarsa"; }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    let action = this.act(state, true);
    let total = 0; let steps = 0;
    for (;;) {
      const r = env.step(action);
      const nextAction = r.done ? 0 : this.act(r.state, true);
      const target = r.reward + (r.terminated ? 0 : this.gamma * this.table.values(r.state)[nextAction]);
      this.table.update(state, action, target, this.alphaFor(state, action));
      total += r.reward; steps++; this.totalSteps++;
      state = r.state; action = nextAction;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
}
export class ExpectedSarsaAgent extends TabularAgent {
  constructor(opts) { super(opts); this.algorithm = "expected-sarsa"; }
  expectedValue(state) {
    const eps = this.epsilon.value(this.totalSteps);
    const values = this.table.values(state);
    const best = Math.max(...values);
    const mean = values.reduce((s, x) => s + x, 0) / values.length;
    return (1 - eps) * best + eps * mean;
  }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    let total = 0; let steps = 0;
    for (;;) {
      const action = this.act(state, true);
      const r = env.step(action);
      const target = r.reward + (r.terminated ? 0 : this.gamma * this.expectedValue(r.state));
      this.table.update(state, action, target, this.alphaFor(state, action));
      total += r.reward; steps++; this.totalSteps++;
      state = r.state;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
}
export class DoubleQLearningAgent extends TabularAgent {
  constructor(opts) {
    super(opts);
    this.algorithm = "double-q";
    this.tableB = new QTable(this.stateCount, this.actionCount, opts.init ?? 0);
  }
  combined(state) {
    return this.table.values(state).map((v, a) => (v + this.tableB.values(state)[a]) / 2);
  }
  act(state, explore = true) {
    const eps = explore ? this.epsilon.value(this.totalSteps) : 0;
    return epsilonGreedyAction(this.rng, this.combined(state), eps);
  }
  greedyAction(state) { return argmax(this.combined(state)); }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    let total = 0; let steps = 0;
    for (;;) {
      const action = this.act(state, true);
      const r = env.step(action);
      const updateA = this.rng.bool(0.5);
      const main = updateA ? this.table : this.tableB;
      const other = updateA ? this.tableB : this.table;
      const bestNext = main.bestAction(r.state);
      const target = r.reward + (r.terminated ? 0 : this.gamma * other.values(r.state)[bestNext]);
      main.update(state, action, target, this.alphaFor(state, action));
      total += r.reward; steps++; this.totalSteps++;
      state = r.state;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
  checkpoint() { return { ...super.checkpoint(), tableB: this.tableB.toJSON() }; }
  restore(cp) { super.restore(cp); if (cp.tableB) this.tableB = QTable.fromJSON(cp.tableB); return this; }
}
export class SarsaLambdaAgent extends TabularAgent {
  constructor(opts) {
    super(opts);
    this.algorithm = "sarsa-lambda";
    this.lambda = opts.lambda ?? 0.8;
    this.traceType = opts.traceType ?? "accumulating";
  }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    let action = this.act(state, true);
    const traces = Array.from({ length: this.stateCount }, () => new Array(this.actionCount).fill(0));
    let total = 0; let steps = 0;
    for (;;) {
      const r = env.step(action);
      const nextAction = r.done ? 0 : this.act(r.state, true);
      const target = r.reward + (r.terminated ? 0 : this.gamma * this.table.values(r.state)[nextAction]);
      const delta = target - this.table.values(state)[action];
      if (this.traceType === "replacing") traces[state][action] = 1;
      else if (this.traceType === "dutch") traces[state][action] += 1 - this.alpha * this.gamma * this.lambda * traces[state][action];
      else traces[state][action] += 1;
      for (let s = 0; s < this.stateCount; s++) {
        for (let a = 0; a < this.actionCount; a++) {
          if (traces[s][a] === 0) continue;
          this.table.q[s][a] += this.alpha * delta * traces[s][a];
          traces[s][a] *= this.gamma * this.lambda;
          if (Math.abs(traces[s][a]) < 1e-8) traces[s][a] = 0;
        }
      }
      this.table.visits[state][action]++;
      total += r.reward; steps++; this.totalSteps++;
      state = r.state; action = nextAction;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
}
export class QLambdaAgent extends TabularAgent {
  constructor(opts) { super(opts); this.algorithm = "q-lambda"; this.lambda = opts.lambda ?? 0.8; }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    const traces = Array.from({ length: this.stateCount }, () => new Array(this.actionCount).fill(0));
    let total = 0; let steps = 0;
    for (;;) {
      const action = this.act(state, true);
      const r = env.step(action);
      const bestNext = this.table.bestAction(r.state);
      const target = r.reward + (r.terminated ? 0 : this.gamma * this.table.values(r.state)[bestNext]);
      const delta = target - this.table.values(state)[action];
      traces[state][action] += 1;
      const greedyNext = !r.done && this.act(r.state, false) === bestNext;
      for (let s = 0; s < this.stateCount; s++) {
        for (let a = 0; a < this.actionCount; a++) {
          if (!traces[s][a]) continue;
          this.table.q[s][a] += this.alpha * delta * traces[s][a];
          traces[s][a] = greedyNext ? traces[s][a] * this.gamma * this.lambda : 0;
        }
      }
      total += r.reward; steps++; this.totalSteps++;
      state = r.state;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
}
export class MonteCarloAgent extends TabularAgent {
  constructor(opts) {
    super(opts);
    this.algorithm = opts.onPolicy === false ? "mc-off-policy" : "mc-on-policy";
    this.firstVisit = opts.firstVisit ?? true;
    this.returnsSum = Array.from({ length: this.stateCount }, () => new Array(this.actionCount).fill(0));
    this.returnsCount = Array.from({ length: this.stateCount }, () => new Array(this.actionCount).fill(0));
  }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    const traj = [];
    let total = 0;
    for (;;) {
      const action = this.act(state, true);
      const r = env.step(action);
      traj.push({ state, action, reward: r.reward });
      total += r.reward; this.totalSteps++;
      state = r.state;
      if (r.done) break;
    }
    const returns = discountedReturns(traj.map((t) => t.reward), this.gamma);
    const seen = new Set();
    for (let i = 0; i < traj.length; i++) {
      const key = `${traj[i].state},${traj[i].action}`;
      if (this.firstVisit && seen.has(key)) continue;
      seen.add(key);
      this.returnsSum[traj[i].state][traj[i].action] += returns[i];
      this.returnsCount[traj[i].state][traj[i].action]++;
      this.table.q[traj[i].state][traj[i].action] =
        this.returnsSum[traj[i].state][traj[i].action] / this.returnsCount[traj[i].state][traj[i].action];
    }
    return { totalReward: total, steps: traj.length };
  }
}
export class DynaQAgent extends QLearningAgent {
  constructor(opts) {
    super(opts);
    this.algorithm = "dyna-q";
    this.planningSteps = opts.planningSteps ?? 10;
    this.model = new Map();
    this.observed = [];
    this.kappa = opts.kappa ?? 0;
    this.lastVisitStep = new Map();
  }
  modelKey(s, a) { return `${s},${a}`; }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    let total = 0; let steps = 0;
    for (;;) {
      const action = this.act(state, true);
      const r = env.step(action);
      const target = r.reward + (r.terminated ? 0 : this.gamma * this.table.value(r.state));
      this.table.update(state, action, target, this.alphaFor(state, action));
      const key = this.modelKey(state, action);
      if (!this.model.has(key)) this.observed.push([state, action]);
      this.model.set(key, { reward: r.reward, nextState: r.state, terminated: r.terminated });
      this.lastVisitStep.set(key, this.totalSteps);
      for (let i = 0; i < this.planningSteps && this.observed.length; i++) {
        const [ps, pa] = this.rng.choice(this.observed);
        const m = this.model.get(this.modelKey(ps, pa));
        let bonus = 0;
        if (this.kappa > 0) bonus = this.kappa * Math.sqrt(this.totalSteps - (this.lastVisitStep.get(this.modelKey(ps, pa)) ?? 0));
        const pTarget = m.reward + bonus + (m.terminated ? 0 : this.gamma * this.table.value(m.nextState));
        this.table.update(ps, pa, pTarget, this.alphaFor(ps, pa));
      }
      total += r.reward; steps++; this.totalSteps++;
      state = r.state;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
}
export class PrioritizedSweepingAgent extends QLearningAgent {
  constructor(opts) {
    super(opts);
    this.algorithm = "prioritized-sweeping";
    this.planningSteps = opts.planningSteps ?? 10;
    this.model = new Map();
    this.predecessors = new Map();
    this.queue = [];
  }
  pushQueue(state, action, priority) {
    this.queue.push({ state, action, priority });
    this.queue.sort((a, b) => b.priority - a.priority);
  }
  runEpisode(env, rng) {
    let state = env.reset(rng.nextUint32());
    let total = 0; let steps = 0;
    for (;;) {
      const action = this.act(state, true);
      const r = env.step(action);
      const target = r.reward + (r.terminated ? 0 : this.gamma * this.table.value(r.state));
      const delta = Math.abs(target - this.table.values(state)[action]);
      this.table.update(state, action, target, this.alphaFor(state, action));
      this.model.set(`${state},${action}`, { reward: r.reward, nextState: r.state, terminated: r.terminated });
      if (!this.predecessors.has(r.state)) this.predecessors.set(r.state, []);
      const preds = this.predecessors.get(r.state);
      if (!preds.some(([s, a]) => s === state && a === action)) preds.push([state, action]);
      if (delta > 1e-6) this.pushQueue(state, action, delta);
      for (let i = 0; i < this.planningSteps && this.queue.length; i++) {
        const item = this.queue.shift();
        const m = this.model.get(`${item.state},${item.action}`);
        if (!m) continue;
        const pTarget = m.reward + (m.terminated ? 0 : this.gamma * this.table.value(m.nextState));
        this.table.update(item.state, item.action, pTarget, this.alphaFor(item.state, item.action));
        for (const [ps, pa] of this.predecessors.get(item.state) ?? []) {
          const pm = this.model.get(`${ps},${pa}`);
          if (!pm) continue;
          const predTarget = pm.reward + (pm.terminated ? 0 : this.gamma * this.table.value(pm.nextState));
          const pDelta = Math.abs(predTarget - this.table.values(ps)[pa]);
          if (pDelta > 1e-6) this.pushQueue(ps, pa, pDelta);
        }
      }
      total += r.reward; steps++; this.totalSteps++;
      state = r.state;
      if (r.done) break;
    }
    return { totalReward: total, steps };
  }
}
export class TDLambdaValueAgent {
  constructor(opts = {}) {
    this.stateCount = opts.stateCount;
    this.alpha = opts.alpha ?? 0.1;
    this.gamma = opts.gamma ?? 0.99;
    this.lambda = opts.lambda ?? 0.8;
    this.V = new Array(this.stateCount).fill(0);
  }
  trainOnTrajectory(trajectory) {
    const traces = new Array(this.stateCount).fill(0);
    for (const step of trajectory) {
      const target = step.reward + (step.done ? 0 : this.gamma * this.V[step.nextState]);
      const delta = target - this.V[step.state];
      traces[step.state] += 1;
      for (let s = 0; s < this.stateCount; s++) {
        this.V[s] += this.alpha * delta * traces[s];
        traces[s] *= this.gamma * this.lambda;
      }
    }
    return this.V;
  }
}
export function makeTabularAgent(name, opts) {
  const table = {
    q: QLearningAgent, qlearning: QLearningAgent, sarsa: SarsaAgent,
    expected: ExpectedSarsaAgent, double: DoubleQLearningAgent,
    sarsalambda: SarsaLambdaAgent, qlambda: QLambdaAgent,
    mc: MonteCarloAgent, dyna: DynaQAgent, prioritized: PrioritizedSweepingAgent,
  };
  const Cls = table[String(name).toLowerCase().replace(/[^a-z]/g, "")];
  if (!Cls) throw new RangeError(`unknown tabular agent ${name}`);
  return new Cls(opts);
}
