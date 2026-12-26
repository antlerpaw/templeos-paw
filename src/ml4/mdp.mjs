import { argmax, maxValue } from "./rng.mjs";

export function validateMDP(mdp) {
  if (!mdp || typeof mdp !== "object") {
    throw new TypeError("mdp must be an object");
  }
  if (!Number.isInteger(mdp.numStates) || mdp.numStates <= 0) {
    throw new RangeError("mdp.numStates must be positive");
  }
  if (!Number.isInteger(mdp.numActions) || mdp.numActions <= 0) {
    throw new RangeError("mdp.numActions must be positive");
  }
  if (typeof mdp.transitions !== "function") {
    throw new TypeError("mdp.transitions must be a function");
  }
  const gamma = mdp.gamma ?? 0.99;
  if (gamma < 0 || gamma > 1) {
    throw new RangeError("gamma must lie in [0, 1]");
  }
  return mdp;
}

export function isTerminal(mdp, state) {
  if (mdp.terminals instanceof Set) {
    return mdp.terminals.has(state);
  }
  if (Array.isArray(mdp.terminals)) {
    return mdp.terminals.includes(state);
  }
  return false;
}

export function qValue(mdp, values, state, action, gamma = mdp.gamma ?? 0.99) {
  if (isTerminal(mdp, state)) {
    return 0;
  }
  let total = 0;
  for (const outcome of mdp.transitions(state, action)) {
    const nextValue = outcome.done ? 0 : values[outcome.state];
    total += outcome.prob * (outcome.reward + gamma * nextValue);
  }
  return total;
}

export function qValuesForState(mdp, values, state, gamma = mdp.gamma ?? 0.99) {
  const out = [];
  for (let action = 0; action < mdp.numActions; action += 1) {
    out.push(qValue(mdp, values, state, action, gamma));
  }
  return out;
}

export function greedyPolicyFromValues(mdp, values, gamma = mdp.gamma ?? 0.99) {
  const policy = new Array(mdp.numStates).fill(0);
  for (let state = 0; state < mdp.numStates; state += 1) {
    if (isTerminal(mdp, state)) {
      policy[state] = 0;
      continue;
    }
    policy[state] = argmax(qValuesForState(mdp, values, state, gamma));
  }
  return policy;
}

export function greedyPolicyFromQ(qTable) {
  return qTable.map((row) => argmax(row));
}

export function valuesFromQ(qTable) {
  return qTable.map((row) => maxValue(row));
}

export function bellmanOptimalityResidual(mdp, values, gamma = mdp.gamma ?? 0.99) {
  let residual = 0;
  for (let state = 0; state < mdp.numStates; state += 1) {
    if (isTerminal(mdp, state)) {
      residual = Math.max(residual, Math.abs(values[state]));
      continue;
    }
    const best = maxValue(qValuesForState(mdp, values, state, gamma));
    residual = Math.max(residual, Math.abs(best - values[state]));
  }
  return residual;
}

export function valueIteration(mdp, options = {}) {
  validateMDP(mdp);
  const gamma = options.gamma ?? mdp.gamma ?? 0.99;
  const theta = options.theta ?? 1e-10;
  const maxIterations = options.maxIterations ?? 100000;
  let values = options.initialValues
    ? Array.from(options.initialValues)
    : new Array(mdp.numStates).fill(0);
  let iterations = 0;
  let delta = Infinity;
  const deltas = [];
  while (iterations < maxIterations) {
    const next = new Array(mdp.numStates).fill(0);
    delta = 0;
    for (let state = 0; state < mdp.numStates; state += 1) {
      if (isTerminal(mdp, state)) {
        next[state] = 0;
        continue;
      }
      next[state] = maxValue(qValuesForState(mdp, values, state, gamma));
      delta = Math.max(delta, Math.abs(next[state] - values[state]));
    }
    values = next;
    iterations += 1;
    deltas.push(delta);
    if (delta < theta) {
      break;
    }
  }
  const policy = greedyPolicyFromValues(mdp, values, gamma);
  const qTable = [];
  for (let state = 0; state < mdp.numStates; state += 1) {
    qTable.push(qValuesForState(mdp, values, state, gamma));
  }
  return {
    values,
    policy,
    qTable,
    iterations,
    delta,
    deltas,
    converged: delta < theta,
    residual: bellmanOptimalityResidual(mdp, values, gamma),
  };
}

export function evaluatePolicyIterative(mdp, policy, options = {}) {
  validateMDP(mdp);
  const gamma = options.gamma ?? mdp.gamma ?? 0.99;
  const theta = options.theta ?? 1e-10;
  const maxIterations = options.maxIterations ?? 100000;
  let values = options.initialValues
    ? Array.from(options.initialValues)
    : new Array(mdp.numStates).fill(0);
  let iterations = 0;
  let delta = Infinity;
  while (iterations < maxIterations) {
    const next = new Array(mdp.numStates).fill(0);
    delta = 0;
    for (let state = 0; state < mdp.numStates; state += 1) {
      if (isTerminal(mdp, state)) {
        next[state] = 0;
        continue;
      }
      const action = Array.isArray(policy[state]) ? null : policy[state];
      if (action !== null) {
        next[state] = qValue(mdp, values, state, action, gamma);
      } else {
        let total = 0;
        for (let a = 0; a < mdp.numActions; a += 1) {
          total += policy[state][a] * qValue(mdp, values, state, a, gamma);
        }
        next[state] = total;
      }
      delta = Math.max(delta, Math.abs(next[state] - values[state]));
    }
    values = next;
    iterations += 1;
    if (delta < theta) {
      break;
    }
  }
  return { values, iterations, delta, converged: delta < theta };
}

export function solveLinearSystem(matrix, vector) {
  const n = vector.length;
  const aug = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(aug[pivot][col]) < 1e-14) {
      throw new RangeError("singular linear system");
    }
    const tmp = aug[col];
    aug[col] = aug[pivot];
    aug[pivot] = tmp;
    const divisor = aug[col][col];
    for (let j = col; j <= n; j += 1) {
      aug[col][j] /= divisor;
    }
    for (let row = 0; row < n; row += 1) {
      if (row === col) {
        continue;
      }
      const factor = aug[row][col];
      if (factor === 0) {
        continue;
      }
      for (let j = col; j <= n; j += 1) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }
  return aug.map((row) => row[n]);
}

export function evaluatePolicyExact(mdp, policy, options = {}) {
  validateMDP(mdp);
  const gamma = options.gamma ?? mdp.gamma ?? 0.99;
  const n = mdp.numStates;
  const matrix = [];
  const vector = new Array(n).fill(0);
  for (let state = 0; state < n; state += 1) {
    const row = new Array(n).fill(0);
    row[state] = 1;
    matrix.push(row);
    if (isTerminal(mdp, state)) {
      continue;
    }
    const distribution = Array.isArray(policy[state])
      ? policy[state]
      : policyDistributionForAction(policy[state], mdp.numActions);
    for (let action = 0; action < mdp.numActions; action += 1) {
      const policyProb = distribution[action];
      if (policyProb === 0) {
        continue;
      }
      for (const outcome of mdp.transitions(state, action)) {
        vector[state] += policyProb * outcome.prob * outcome.reward;
        if (!outcome.done) {
          matrix[state][outcome.state] -= policyProb * outcome.prob * gamma;
        }
      }
    }
  }
  const values = solveLinearSystem(matrix, vector);
  return { values, iterations: 1, delta: 0, converged: true };
}

export function policyDistributionForAction(action, numActions) {
  const distribution = new Array(numActions).fill(0);
  distribution[action] = 1;
  return distribution;
}

export function epsilonSoftPolicy(policy, epsilon, numActions) {
  return policy.map((action) => {
    const distribution = new Array(numActions).fill(epsilon / numActions);
    distribution[action] += 1 - epsilon;
    return distribution;
  });
}

export function policyIteration(mdp, options = {}) {
  validateMDP(mdp);
  const gamma = options.gamma ?? mdp.gamma ?? 0.99;
  const maxIterations = options.maxIterations ?? 1000;
  const exact = options.exact ?? true;
  let policy = options.initialPolicy
    ? Array.from(options.initialPolicy)
    : new Array(mdp.numStates).fill(0);
  let values = new Array(mdp.numStates).fill(0);
  let iterations = 0;
  let stable = false;
  while (iterations < maxIterations) {
    const evaluation = exact
      ? evaluatePolicyExact(mdp, policy, { gamma })
      : evaluatePolicyIterative(mdp, policy, { gamma, theta: options.theta ?? 1e-10 });
    values = evaluation.values;
    const improved = greedyPolicyFromValues(mdp, values, gamma);
    stable = true;
    for (let state = 0; state < mdp.numStates; state += 1) {
      if (improved[state] !== policy[state]) {
        stable = false;
        break;
      }
    }
    policy = improved;
    iterations += 1;
    if (stable) {
      break;
    }
  }
  const qTable = [];
  for (let state = 0; state < mdp.numStates; state += 1) {
    qTable.push(qValuesForState(mdp, values, state, gamma));
  }
  return {
    values,
    policy,
    qTable,
    iterations,
    converged: stable,
    residual: bellmanOptimalityResidual(mdp, values, gamma),
  };
}

export function modifiedPolicyIteration(mdp, options = {}) {
  validateMDP(mdp);
  const gamma = options.gamma ?? mdp.gamma ?? 0.99;
  const sweeps = options.evaluationSweeps ?? 5;
  const maxIterations = options.maxIterations ?? 1000;
  let values = new Array(mdp.numStates).fill(0);
  let policy = new Array(mdp.numStates).fill(0);
  let iterations = 0;
  while (iterations < maxIterations) {
    for (let sweep = 0; sweep < sweeps; sweep += 1) {
      const next = new Array(mdp.numStates).fill(0);
      for (let state = 0; state < mdp.numStates; state += 1) {
        if (!isTerminal(mdp, state)) {
          next[state] = qValue(mdp, values, state, policy[state], gamma);
        }
      }
      values = next;
    }
    const improved = greedyPolicyFromValues(mdp, values, gamma);
    const changed = improved.some((action, state) => action !== policy[state]);
    policy = improved;
    iterations += 1;
    if (!changed && bellmanOptimalityResidual(mdp, values, gamma) < 1e-8) {
      break;
    }
  }
  return { values, policy, iterations, residual: bellmanOptimalityResidual(mdp, values, gamma) };
}

export function finiteHorizonDP(mdp, horizon, options = {}) {
  validateMDP(mdp);
  const gamma = options.gamma ?? mdp.gamma ?? 1;
  let values = new Array(mdp.numStates).fill(0);
  const policiesByStep = [];
  const valuesByStep = [Array.from(values)];
  for (let step = 0; step < horizon; step += 1) {
    const next = new Array(mdp.numStates).fill(0);
    const policy = new Array(mdp.numStates).fill(0);
    for (let state = 0; state < mdp.numStates; state += 1) {
      if (isTerminal(mdp, state)) {
        continue;
      }
      const qValues = qValuesForState(mdp, values, state, gamma);
      policy[state] = argmax(qValues);
      next[state] = maxValue(qValues);
    }
    policiesByStep.push(policy);
    values = next;
    valuesByStep.push(Array.from(values));
  }
  policiesByStep.reverse();
  valuesByStep.reverse();
  return { values, policiesByStep, valuesByStep, horizon };
}

export function occupancyMeasure(mdp, policy, startDistribution, options = {}) {
  validateMDP(mdp);
  const gamma = options.gamma ?? mdp.gamma ?? 0.99;
  const horizon = options.horizon ?? 1000;
  let distribution = Array.from(startDistribution);
  const occupancy = Array.from(startDistribution);
  for (let step = 0; step < horizon; step += 1) {
    const next = new Array(mdp.numStates).fill(0);
    for (let state = 0; state < mdp.numStates; state += 1) {
      if (distribution[state] === 0 || isTerminal(mdp, state)) {
        continue;
      }
      const actionDistribution = Array.isArray(policy[state])
        ? policy[state]
        : policyDistributionForAction(policy[state], mdp.numActions);
      for (let action = 0; action < mdp.numActions; action += 1) {
        if (actionDistribution[action] === 0) {
          continue;
        }
        for (const outcome of mdp.transitions(state, action)) {
          if (!outcome.done) {
            next[outcome.state] +=
              distribution[state] * actionDistribution[action] * outcome.prob;
          }
        }
      }
    }
    distribution = next;
    const discount = Math.pow(gamma, step + 1);
    let mass = 0;
    for (let state = 0; state < mdp.numStates; state += 1) {
      occupancy[state] += discount * distribution[state];
      mass += distribution[state];
    }
    if (mass < 1e-12) {
      break;
    }
  }
  return occupancy;
}

export function makeChainMDP(length = 5, options = {}) {
  const gamma = options.gamma ?? 0.99;
  return {
    numStates: length,
    numActions: 2,
    gamma,
    terminals: new Set([length - 1]),
    transitions(state, action) {
      if (state === length - 1) {
        return [{ prob: 1, state, reward: 0, done: true }];
      }
      const next = action === 1 ? Math.min(length - 1, state + 1) : Math.max(0, state - 1);
      const reward = next === length - 1 ? 1 : -0.01;
      return [{ prob: 1, state: next, reward, done: next === length - 1 }];
    },
  };
}
