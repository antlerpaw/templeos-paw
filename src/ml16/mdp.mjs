import { Rng, argmax } from "./rng.mjs";
import { solveLinear, identity } from "./linalg.mjs";
export function validateMDP(mdp) {
  if (!mdp || !(mdp.stateCount > 0) || !(mdp.actionCount > 0)) throw new RangeError("bad mdp dims");
  if (mdp.transitions.length !== mdp.stateCount) throw new RangeError("transitions states mismatch");
  for (let s = 0; s < mdp.stateCount; s++) {
    if (mdp.transitions[s].length !== mdp.actionCount) throw new RangeError(`actions mismatch state ${s}`);
    for (let a = 0; a < mdp.actionCount; a++) {
      let total = 0;
      for (const t of mdp.transitions[s][a]) {
        if (!(t.prob >= 0)) throw new RangeError("negative prob");
        if (t.nextState < 0 || t.nextState >= mdp.stateCount) throw new RangeError("nextState range");
        total += t.prob;
      }
      if (Math.abs(total - 1) > 1e-6) throw new RangeError(`probs sum ${total} at ${s},${a}`);
    }
  }
  return true;
}
export function bellmanQ(mdp, V, s, a, gamma = 0.99) {
  let q = 0;
  for (const t of mdp.transitions[s][a]) {
    q += t.prob * (t.reward + (t.done ? 0 : gamma * V[t.nextState]));
  }
  return q;
}
export function qFromV(mdp, V, gamma = 0.99) {
  return Array.from({ length: mdp.stateCount }, (_, s) =>
    Array.from({ length: mdp.actionCount }, (_, a) => bellmanQ(mdp, V, s, a, gamma)));
}
export function greedyPolicy(Q) { return Q.map((row) => argmax(row)); }
export function policyToProbs(policy, actionCount, epsilon = 0) {
  return policy.map((a) => {
    const row = new Array(actionCount).fill(epsilon / actionCount);
    row[a] += 1 - epsilon;
    return row;
  });
}
export function valueIteration(mdp, opts = {}) {
  validateMDP(mdp);
  const gamma = opts.gamma ?? 0.99;
  const theta = opts.theta ?? 1e-10;
  const maxIter = opts.maxIter ?? 10000;
  let V = opts.initialV ? [...opts.initialV] : new Array(mdp.stateCount).fill(0);
  const history = [];
  let iterations = 0;
  for (let iter = 0; iter < maxIter; iter++) {
    iterations++;
    let delta = 0;
    const next = new Array(mdp.stateCount);
    for (let s = 0; s < mdp.stateCount; s++) {
      if (mdp.terminal?.[s]) { next[s] = 0; continue; }
      let best = -Infinity;
      for (let a = 0; a < mdp.actionCount; a++) best = Math.max(best, bellmanQ(mdp, V, s, a, gamma));
      next[s] = best;
      delta = Math.max(delta, Math.abs(best - V[s]));
    }
    V = next;
    if (opts.trackHistory) history.push(delta);
    if (delta < theta) break;
  }
  const Q = qFromV(mdp, V, gamma);
  return { V, Q, policy: greedyPolicy(Q), iterations, history };
}
export function evaluatePolicyIterative(mdp, policyProbs, opts = {}) {
  const gamma = opts.gamma ?? 0.99;
  const theta = opts.theta ?? 1e-10;
  const maxIter = opts.maxIter ?? 10000;
  let V = new Array(mdp.stateCount).fill(0);
  let iterations = 0;
  for (let iter = 0; iter < maxIter; iter++) {
    iterations++;
    let delta = 0;
    const next = new Array(mdp.stateCount);
    for (let s = 0; s < mdp.stateCount; s++) {
      if (mdp.terminal?.[s]) { next[s] = 0; continue; }
      let v = 0;
      for (let a = 0; a < mdp.actionCount; a++) {
        if (policyProbs[s][a] > 0) v += policyProbs[s][a] * bellmanQ(mdp, V, s, a, gamma);
      }
      next[s] = v;
      delta = Math.max(delta, Math.abs(v - V[s]));
    }
    V = next;
    if (delta < theta) break;
  }
  return { V, iterations };
}
export function evaluatePolicyExact(mdp, policyProbs, gamma = 0.99) {
  const n = mdp.stateCount;
  const A = identity(n);
  const b = new Array(n).fill(0);
  for (let s = 0; s < n; s++) {
    if (mdp.terminal?.[s]) continue;
    for (let a = 0; a < mdp.actionCount; a++) {
      const pa = policyProbs[s][a];
      if (!pa) continue;
      for (const t of mdp.transitions[s][a]) {
        b[s] += pa * t.prob * t.reward;
        if (!t.done) A[s][t.nextState] -= pa * t.prob * gamma;
      }
    }
  }
  const V = solveLinear(A, b);
  return { V, Q: qFromV(mdp, V, gamma) };
}
export function policyIteration(mdp, opts = {}) {
  validateMDP(mdp);
  const gamma = opts.gamma ?? 0.99;
  let policy = opts.initialPolicy ? [...opts.initialPolicy] : new Array(mdp.stateCount).fill(0);
  let iterations = 0;
  let V = new Array(mdp.stateCount).fill(0);
  let Q = null;
  for (let iter = 0; iter < (opts.maxIter ?? 1000); iter++) {
    iterations++;
    const probs = policyToProbs(policy, mdp.actionCount, 0);
    const evaluated = opts.exact === false
      ? evaluatePolicyIterative(mdp, probs, { gamma })
      : evaluatePolicyExact(mdp, probs, gamma);
    V = evaluated.V;
    Q = qFromV(mdp, V, gamma);
    let stable = true;
    const nextPolicy = greedyPolicy(Q);
    for (let s = 0; s < mdp.stateCount; s++) {
      if (mdp.terminal?.[s]) continue;
      if (nextPolicy[s] !== policy[s] && Q[s][nextPolicy[s]] > Q[s][policy[s]] + 1e-12) stable = false;
    }
    policy = nextPolicy;
    if (stable) break;
  }
  return { V, Q, policy, iterations };
}
export function modifiedPolicyIteration(mdp, opts = {}) {
  const gamma = opts.gamma ?? 0.99;
  const evalSteps = opts.evalSteps ?? 5;
  let V = new Array(mdp.stateCount).fill(0);
  let policy = new Array(mdp.stateCount).fill(0);
  for (let outer = 0; outer < (opts.maxIter ?? 200); outer++) {
    for (let k = 0; k < evalSteps; k++) {
      const next = V.map((_, s) => mdp.terminal?.[s] ? 0 : bellmanQ(mdp, V, s, policy[s], gamma));
      V = next;
    }
    const Q = qFromV(mdp, V, gamma);
    const nextPolicy = greedyPolicy(Q);
    const changed = nextPolicy.some((a, s) => a !== policy[s]);
    policy = nextPolicy;
    if (!changed) break;
  }
  const Q = qFromV(mdp, V, gamma);
  return { V, Q, policy };
}
export function occupancyMeasure(mdp, policyProbs, gamma = 0.99, startDist = null) {
  const n = mdp.stateCount;
  const d = startDist ? [...startDist] : new Array(n).fill(0);
  if (!startDist) d[mdp.startState ?? 0] = 1;
  const occ = [...d];
  let frontier = [...d];
  for (let step = 0; step < 10000; step++) {
    const next = new Array(n).fill(0);
    let mass = 0;
    for (let s = 0; s < n; s++) {
      if (!frontier[s] || mdp.terminal?.[s]) continue;
      for (let a = 0; a < mdp.actionCount; a++) {
        if (!policyProbs[s][a]) continue;
        for (const t of mdp.transitions[s][a]) {
          if (t.done) continue;
          next[t.nextState] += frontier[s] * policyProbs[s][a] * t.prob;
        }
      }
    }
    for (let s = 0; s < n; s++) { next[s] *= gamma; occ[s] += next[s]; mass += next[s]; }
    frontier = next;
    if (mass < 1e-12) break;
  }
  return occ;
}
export function expectedReturn(mdp, policyProbs, gamma = 0.99) {
  const { V } = evaluatePolicyExact(mdp, policyProbs, gamma);
  return V[mdp.startState ?? 0];
}
export function advantageFromQ(Q, policyProbs) {
  return Q.map((row, s) => {
    const v = row.reduce((sum, q, a) => sum + policyProbs[s][a] * q, 0);
    return row.map((q) => q - v);
  });
}
export function randomMDP(seed = 1, opts = {}) {
  const rng = new Rng(seed);
  const stateCount = opts.stateCount ?? 10;
  const actionCount = opts.actionCount ?? 3;
  const branching = opts.branching ?? 3;
  const transitions = [];
  for (let s = 0; s < stateCount; s++) {
    const perAction = [];
    for (let a = 0; a < actionCount; a++) {
      const targets = rng.sample(Array.from({ length: stateCount }, (_, i) => i), Math.min(branching, stateCount));
      const raw = targets.map(() => rng.float(0.1, 1));
      const total = raw.reduce((x, y) => x + y, 0);
      perAction.push(targets.map((ns, i) => ({
        prob: raw[i] / total,
        nextState: ns,
        reward: rng.float(opts.rewardMin ?? -1, opts.rewardMax ?? 1),
        done: ns === stateCount - 1 && rng.bool(0.5),
      })));
    }
    transitions.push(perAction);
  }
  const terminal = new Array(stateCount).fill(false);
  terminal[stateCount - 1] = true;
  return { stateCount, actionCount, transitions, terminal, startState: 0 };
}
export function chainMDP(length = 10, opts = {}) {
  const transitions = [];
  for (let s = 0; s < length; s++) {
    const left = Math.max(0, s - 1);
    const right = Math.min(length - 1, s + 1);
    transitions.push([
      [{ prob: 1, nextState: left, reward: s === 0 ? (opts.leftReward ?? 0) : -0.01, done: false }],
      [{ prob: 1, nextState: right, reward: right === length - 1 ? (opts.goalReward ?? 1) : -0.01, done: right === length - 1 }],
    ]);
  }
  const terminal = new Array(length).fill(false);
  terminal[length - 1] = true;
  return { stateCount: length, actionCount: 2, transitions, terminal, startState: 0 };
}
export function gamblersProblem(capital = 100, pHeads = 0.4) {
  const transitions = [];
  for (let s = 0; s <= capital; s++) {
    const perAction = [];
    const maxBet = Math.min(s, capital - s);
    for (let bet = 0; bet <= Math.floor(capital / 2); bet++) {
      if (s === 0 || s === capital || bet === 0 || bet > maxBet) {
        perAction.push([{ prob: 1, nextState: s, reward: 0, done: s === 0 || s === capital }]);
      } else {
        perAction.push([
          { prob: pHeads, nextState: s + bet, reward: s + bet === capital ? 1 : 0, done: s + bet === capital },
          { prob: 1 - pHeads, nextState: s - bet, reward: 0, done: s - bet === 0 },
        ]);
      }
    }
    transitions.push(perAction);
  }
  return {
    stateCount: capital + 1,
    actionCount: Math.floor(capital / 2) + 1,
    transitions,
    terminal: Array.from({ length: capital + 1 }, (_, s) => s === 0 || s === capital),
    startState: Math.floor(capital / 2),
  };
}
export function simulateMDP(mdp, policyFn, seed = 1, maxSteps = 1000) {
  const rng = new Rng(seed);
  let state = mdp.startState ?? 0;
  let total = 0;
  const trajectory = [];
  for (let step = 0; step < maxSteps; step++) {
    if (mdp.terminal?.[state]) break;
    const action = policyFn(state, step);
    const outcomes = mdp.transitions[state][action];
    const chosen = outcomes[rng.weightedIndex(outcomes.map((o) => o.prob))];
    trajectory.push({ state, action, reward: chosen.reward, nextState: chosen.nextState, done: chosen.done });
    total += chosen.reward;
    state = chosen.nextState;
    if (chosen.done) break;
  }
  return { trajectory, totalReward: total, finalState: state };
}
export function bellmanResidual(mdp, V, gamma = 0.99) {
  let worst = 0;
  for (let s = 0; s < mdp.stateCount; s++) {
    if (mdp.terminal?.[s]) continue;
    const best = Math.max(...Array.from({ length: mdp.actionCount }, (_, a) => bellmanQ(mdp, V, s, a, gamma)));
    worst = Math.max(worst, Math.abs(best - V[s]));
  }
  return worst;
}
export function policyLossBound(gamma, residual) { return 2 * gamma * residual / ((1 - gamma) ** 2); }
