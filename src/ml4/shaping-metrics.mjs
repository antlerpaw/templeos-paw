import { SeededRNG, mean, median, quantile, stdDev } from "./rng.mjs";

export function potentialShapingReward(potential, state, nextState, gamma, done) {
  const currentPotential = potential(state);
  const nextPotential = done ? 0 : potential(nextState);
  return gamma * nextPotential - currentPotential;
}

export class ShapedEnv {
  constructor(env, shapingFn, options = {}) {
    this.env = env;
    this.shapingFn = shapingFn;
    this.gamma = options.gamma ?? env.gamma ?? 0.99;
    this.numStates = env.numStates;
    this.numActions = env.numActions;
    this.obsDim = env.obsDim;
    this.currentState = null;
    this.totalShaping = 0;
  }

  reset(seed) {
    this.currentState = this.env.reset(seed);
    this.totalShaping = 0;
    return this.currentState;
  }

  step(action) {
    const previous = this.currentState;
    const result = this.env.step(action);
    const terminal = result.done && !result.truncated;
    const shaping = this.shapingFn(previous, action, result, this.gamma, terminal);
    this.totalShaping += shaping;
    this.currentState = result.state;
    return {
      ...result,
      reward: result.reward + shaping,
      info: { ...result.info, rawReward: result.reward, shaping },
    };
  }
}

export function makePotentialShapedEnv(env, potential, options = {}) {
  const shapingFn = (state, action, result, gamma, done) =>
    potentialShapingReward(potential, state, result.state, gamma, done);
  return new ShapedEnv(env, shapingFn, options);
}

export function gridDistancePotential(gridWorld, scale = 1) {
  return (state) => -scale * gridWorld.manhattanToGoal(state);
}

export function makeDistanceShapedGridWorld(gridWorld, scale = 0.1, options = {}) {
  return makePotentialShapedEnv(
    gridWorld,
    gridDistancePotential(gridWorld, scale),
    options,
  );
}

export function noveltyShaping(counts, beta = 0.1) {
  return (state, action, result) => {
    const count = counts.get(result.state) ?? 0;
    counts.set(result.state, count + 1);
    return beta / Math.sqrt(count + 1);
  };
}

export function clipReward(reward, low = -1, high = 1) {
  return Math.max(low, Math.min(high, reward));
}

export function signReward(reward) {
  if (reward > 0) {
    return 1;
  }
  if (reward < 0) {
    return -1;
  }
  return 0;
}

export class RewardNormalizer {
  constructor(options = {}) {
    this.epsilon = options.epsilon ?? 1e-8;
    this.clip = options.clip ?? 10;
    this.count = 0;
    this.meanValue = 0;
    this.m2 = 0;
  }

  update(reward) {
    this.count += 1;
    const delta = reward - this.meanValue;
    this.meanValue += delta / this.count;
    const delta2 = reward - this.meanValue;
    this.m2 += delta * delta2;
  }

  variance() {
    if (this.count < 2) {
      return 1;
    }
    return this.m2 / (this.count - 1);
  }

  normalize(reward, updateStats = true) {
    if (updateStats) {
      this.update(reward);
    }
    const normalized = reward / (Math.sqrt(this.variance()) + this.epsilon);
    return Math.max(-this.clip, Math.min(this.clip, normalized));
  }
}

export function movingAverage(values, window) {
  if (window <= 0) {
    throw new RangeError("window must be positive");
  }
  const out = [];
  let windowSum = 0;
  for (let i = 0; i < values.length; i += 1) {
    windowSum += values[i];
    if (i >= window) {
      windowSum -= values[i - window];
    }
    const count = Math.min(i + 1, window);
    out.push(windowSum / count);
  }
  return out;
}

export function exponentialMovingAverage(values, alpha) {
  if (alpha <= 0 || alpha > 1) {
    throw new RangeError("alpha must lie in (0, 1]");
  }
  const out = [];
  let current = values.length ? values[0] : 0;
  for (let i = 0; i < values.length; i += 1) {
    if (i === 0) {
      current = values[0];
    } else {
      current = alpha * values[i] + (1 - alpha) * current;
    }
    out.push(current);
  }
  return out;
}

export function summarizeReturns(returns) {
  if (returns.length === 0) {
    return {
      count: 0,
      mean: 0,
      std: 0,
      median: 0,
      min: 0,
      max: 0,
      q25: 0,
      q75: 0,
    };
  }
  return {
    count: returns.length,
    mean: mean(returns),
    std: stdDev(returns),
    median: median(returns),
    min: Math.min(...returns),
    max: Math.max(...returns),
    q25: quantile(returns, 0.25),
    q75: quantile(returns, 0.75),
  };
}

export function areaUnderCurve(values) {
  if (values.length < 2) {
    return values.length ? values[0] : 0;
  }
  let area = 0;
  for (let i = 1; i < values.length; i += 1) {
    area += (values[i - 1] + values[i]) / 2;
  }
  return area / (values.length - 1);
}

export function sampleEfficiency(returns, threshold) {
  for (let i = 0; i < returns.length; i += 1) {
    if (returns[i] >= threshold) {
      return i + 1;
    }
  }
  return Infinity;
}

export function finalWindowMean(returns, window = 50) {
  const slice = returns.slice(-Math.min(window, returns.length));
  return mean(slice);
}

export function initialWindowMean(returns, window = 50) {
  const slice = returns.slice(0, Math.min(window, returns.length));
  return mean(slice);
}

export function improvementRatio(returns, window = 50) {
  const initial = initialWindowMean(returns, window);
  const final = finalWindowMean(returns, window);
  return { initial, final, improvement: final - initial };
}

export function bootstrapConfidenceInterval(values, options = {}) {
  const samples = options.samples ?? 1000;
  const confidence = options.confidence ?? 0.95;
  const rng = new SeededRNG(options.seed ?? 1);
  if (values.length === 0) {
    return { low: 0, high: 0, mean: 0 };
  }
  const bootstrapMeans = [];
  for (let sample = 0; sample < samples; sample += 1) {
    let total = 0;
    for (let i = 0; i < values.length; i += 1) {
      total += values[rng.int(0, values.length)];
    }
    bootstrapMeans.push(total / values.length);
  }
  const alpha = (1 - confidence) / 2;
  return {
    low: quantile(bootstrapMeans, alpha),
    high: quantile(bootstrapMeans, 1 - alpha),
    mean: mean(values),
  };
}

export function evaluatePolicy(env, policyFn, options = {}) {
  const episodes = options.episodes ?? 50;
  const rng = new SeededRNG(options.seed ?? 12345);
  const returns = [];
  const lengths = [];
  let successes = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    let state = env.reset(rng.int(0, 1 << 30));
    let total = 0;
    let discounted = 0;
    let discount = 1;
    let steps = 0;
    let done = false;
    let lastInfo = null;
    while (!done) {
      const action = policyFn(state);
      const result = env.step(action);
      total += result.reward;
      discounted += discount * result.reward;
      discount *= options.gamma ?? env.gamma ?? 0.99;
      steps += 1;
      state = result.state;
      done = result.done;
      lastInfo = result.info;
      if (steps > (options.maxSteps ?? 100000)) {
        break;
      }
    }
    if (lastInfo && lastInfo.kind === "goal") {
      successes += 1;
    }
    returns.push(total);
    lengths.push(steps);
    if (options.collectDiscounted) {
      returns[returns.length - 1] = discounted;
    }
  }
  const summary = summarizeReturns(returns);
  return {
    returns,
    lengths,
    meanReturn: summary.mean,
    stdReturn: summary.std,
    medianReturn: summary.median,
    meanLength: mean(lengths),
    successRate: successes / episodes,
    summary,
  };
}

export function comparePolicies(envFactory, policies, options = {}) {
  const results = {};
  for (const [name, policyFn] of Object.entries(policies)) {
    const env = envFactory();
    results[name] = evaluatePolicy(env, policyFn, options);
  }
  let bestName = null;
  let bestReturn = -Infinity;
  for (const [name, result] of Object.entries(results)) {
    if (result.meanReturn > bestReturn) {
      bestReturn = result.meanReturn;
      bestName = name;
    }
  }
  return { results, bestName, bestReturn };
}

export function regretCurve(regrets) {
  const curve = [];
  let cumulative = 0;
  for (const regret of regrets) {
    cumulative += regret;
    curve.push(cumulative);
  }
  return curve;
}

export function learningCurveStats(returns, window = 50) {
  const smoothed = movingAverage(returns, window);
  return {
    smoothed,
    auc: areaUnderCurve(smoothed),
    initial: initialWindowMean(returns, window),
    final: finalWindowMean(returns, window),
    best: Math.max(...returns),
    summary: summarizeReturns(returns),
  };
}

export function successRateFromLengths(lengths, maxSteps) {
  let successes = 0;
  for (const length of lengths) {
    if (length < maxSteps) {
      successes += 1;
    }
  }
  return successes / Math.max(1, lengths.length);
}
