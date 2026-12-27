import { Rng, normalCdf, normalQuantile, clamp } from './rng.mjs';
import { mean, variance, std } from './linalg.mjs';
export function twoProportionZTest({ successesA, trialsA, successesB, trialsB }) {
  const pA = trialsA ? successesA / trialsA : 0;
  const pB = trialsB ? successesB / trialsB : 0;
  const pooled = (successesA + successesB) / Math.max(1, trialsA + trialsB);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / Math.max(1, trialsA) + 1 / Math.max(1, trialsB)));
  const z = se === 0 ? 0 : (pB - pA) / se;
  const pValue = 2 * (1 - normalCdf(Math.abs(z)));
  const seDiff = Math.sqrt(pA * (1 - pA) / Math.max(1, trialsA) + pB * (1 - pB) / Math.max(1, trialsB));
  return {
    rateA: pA, rateB: pB, difference: pB - pA,
    relativeLift: pA ? (pB - pA) / pA : 0,
    z, pValue,
    ci95: [pB - pA - 1.96 * seDiff, pB - pA + 1.96 * seDiff],
    significant: pValue < 0.05,
  };
}
export function welchTTest(samplesA, samplesB) {
  const nA = samplesA.length, nB = samplesB.length;
  const mA = mean(samplesA), mB = mean(samplesB);
  const vA = variance(samplesA, true), vB = variance(samplesB, true);
  const se = Math.sqrt(vA / Math.max(1, nA) + vB / Math.max(1, nB));
  const t = se === 0 ? 0 : (mB - mA) / se;
  const dfNum = Math.pow(vA / nA + vB / nB, 2);
  const dfDen = Math.pow(vA / nA, 2) / Math.max(1, nA - 1) + Math.pow(vB / nB, 2) / Math.max(1, nB - 1);
  const df = dfDen === 0 ? nA + nB - 2 : dfNum / dfDen;
  const pValue = 2 * (1 - normalCdf(Math.abs(t)));
  const pooledSd = Math.sqrt(((nA - 1) * vA + (nB - 1) * vB) / Math.max(1, nA + nB - 2)) || 1;
  return {
    meanA: mA, meanB: mB, difference: mB - mA,
    relativeLift: mA ? (mB - mA) / Math.abs(mA) : 0,
    t, df, pValue, cohensD: (mB - mA) / pooledSd,
    ci95: [mB - mA - 1.96 * se, mB - mA + 1.96 * se],
    significant: pValue < 0.05,
  };
}
export function chiSquareTest(table) {
  const rows = table.length;
  const cols = table[0].length;
  const rowTotals = table.map((row) => row.reduce((s, x) => s + x, 0));
  const colTotals = Array.from({ length: cols }, (_, j) => table.reduce((s, row) => s + row[j], 0));
  const total = rowTotals.reduce((s, x) => s + x, 0);
  let chi2 = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const expected = (rowTotals[i] * colTotals[j]) / Math.max(1, total);
      if (expected > 0) chi2 += Math.pow(table[i][j] - expected, 2) / expected;
    }
  }
  const df = (rows - 1) * (cols - 1);
  const pValue = chiSquareSurvival(chi2, df);
  return { chi2, df, pValue, significant: pValue < 0.05 };
}
export function chiSquareSurvival(x, df) {
  if (x <= 0) return 1;
  const a = df / 2;
  return gammaIncompleteUpper(a, x / 2) / gammaFn(a);
}
export function gammaFn(z) {
  const coeff = [0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaFn(1 - z));
  z -= 1;
  let x = coeff[0];
  for (let i = 1; i < coeff.length; i++) x += coeff[i] / (z + i);
  const t = z + coeff.length - 1.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}
function gammaIncompleteUpper(s, x) {
  if (x < s + 1) {
    let term = 1 / s, sum = term;
    for (let n = 1; n < 200; n++) {
      term *= x / (s + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-12) break;
    }
    const lower = sum * Math.exp(-x + s * Math.log(x));
    return gammaFn(s) - lower;
  }
  let b = x + 1 - s, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 200; i++) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-12) break;
  }
  return Math.exp(-x + s * Math.log(x)) * h;
}
export function sampleRatioMismatch(countA, countB, expectedRatioA = 0.5) {
  const total = countA + countB;
  const expectedA = total * expectedRatioA;
  const expectedB = total * (1 - expectedRatioA);
  const chi2 = Math.pow(countA - expectedA, 2) / Math.max(1, expectedA)
    + Math.pow(countB - expectedB, 2) / Math.max(1, expectedB);
  const pValue = chiSquareSurvival(chi2, 1);
  return { chi2, pValue, mismatch: pValue < 0.001, ratioA: total ? countA / total : 0 };
}
export function requiredSampleSize({ baselineRate, minimumDetectableEffect, alpha = 0.05, power = 0.8, relative = true }) {
  const p1 = baselineRate;
  const p2 = relative ? baselineRate * (1 + minimumDetectableEffect) : baselineRate + minimumDetectableEffect;
  const zAlpha = normalQuantile(1 - alpha / 2);
  const zPower = normalQuantile(power);
  const pooled = (p1 + p2) / 2;
  const numerator = Math.pow(
    zAlpha * Math.sqrt(2 * pooled * (1 - pooled))
    + zPower * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2)),
    2,
  );
  const perGroup = Math.ceil(numerator / Math.pow(p2 - p1, 2));
  return { perGroup, total: perGroup * 2, p1, p2 };
}
export function statisticalPower({ baselineRate, effect, samplePerGroup, alpha = 0.05, relative = true }) {
  const p1 = baselineRate;
  const p2 = relative ? baselineRate * (1 + effect) : baselineRate + effect;
  const pooled = (p1 + p2) / 2;
  const seNull = Math.sqrt(2 * pooled * (1 - pooled) / samplePerGroup);
  const seAlt = Math.sqrt((p1 * (1 - p1) + p2 * (1 - p2)) / samplePerGroup);
  const zAlpha = normalQuantile(1 - alpha / 2);
  const critical = zAlpha * seNull;
  return normalCdf((Math.abs(p2 - p1) - critical) / seAlt);
}
export function minimumDetectableEffect({ baselineRate, samplePerGroup, alpha = 0.05, power = 0.8 }) {
  let lo = 0.0001, hi = 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const achieved = statisticalPower({ baselineRate, effect: mid, samplePerGroup, alpha });
    if (achieved < power) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
export function bootstrapDifference(samplesA, samplesB, { samples = 1000, seed = 42, alpha = 0.05 } = {}) {
  const rng = new Rng(seed);
  const observed = mean(samplesB) - mean(samplesA);
  const estimates = [];
  for (let s = 0; s < samples; s++) {
    const a = Array.from({ length: samplesA.length }, () => rng.choice(samplesA));
    const b = Array.from({ length: samplesB.length }, () => rng.choice(samplesB));
    estimates.push(mean(b) - mean(a));
  }
  estimates.sort((a, b) => a - b);
  const low = estimates[Math.floor((alpha / 2) * samples)];
  const high = estimates[Math.min(samples - 1, Math.floor((1 - alpha / 2) * samples))];
  const belowZero = estimates.filter((e) => e <= 0).length / samples;
  return { difference: observed, ci: [low, high], pValueApprox: 2 * Math.min(belowZero, 1 - belowZero), std: std(estimates) };
}
export function bayesianAbTest({ successesA, trialsA, successesB, trialsB, samples = 10000, seed = 42, priorAlpha = 1, priorBeta = 1 }) {
  const rng = new Rng(seed);
  let bWins = 0, liftSum = 0;
  const lifts = [];
  for (let s = 0; s < samples; s++) {
    const pA = rng.beta(priorAlpha + successesA, priorBeta + trialsA - successesA);
    const pB = rng.beta(priorAlpha + successesB, priorBeta + trialsB - successesB);
    if (pB > pA) bWins++;
    const lift = pA > 0 ? (pB - pA) / pA : 0;
    lifts.push(lift);
    liftSum += lift;
  }
  lifts.sort((a, b) => a - b);
  return {
    probBWins: bWins / samples,
    expectedLift: liftSum / samples,
    liftCi95: [lifts[Math.floor(0.025 * samples)], lifts[Math.floor(0.975 * samples)]],
  };
}
export class ABTestSimulator {
  constructor({ seed = 42 } = {}) {
    this.rng = new Rng(seed);
  }
  simulate({ users = 10000, rateA = 0.1, rateB = 0.11, splitA = 0.5, days = 1, dailyUsers = null } = {}) {
    const totalUsers = dailyUsers ? dailyUsers * days : users;
    let trialsA = 0, trialsB = 0, successesA = 0, successesB = 0;
    const daily = [];
    const perDay = Math.floor(totalUsers / days);
    for (let day = 0; day < days; day++) {
      const todaysUsers = day === days - 1 ? totalUsers - perDay * (days - 1) : perDay;
      let dA = 0, dB = 0, dsA = 0, dsB = 0;
      for (let u = 0; u < todaysUsers; u++) {
        if (this.rng.bool(splitA)) {
          dA++;
          if (this.rng.bool(rateA)) dsA++;
        } else {
          dB++;
          if (this.rng.bool(rateB)) dsB++;
        }
      }
      trialsA += dA; trialsB += dB; successesA += dsA; successesB += dsB;
      daily.push({
        day, trialsA, trialsB, successesA, successesB,
        ...twoProportionZTest({ successesA, trialsA, successesB, trialsB }),
      });
    }
    return {
      trialsA, trialsB, successesA, successesB,
      result: twoProportionZTest({ successesA, trialsA, successesB, trialsB }),
      srm: sampleRatioMismatch(trialsA, trialsB, splitA),
      bayesian: bayesianAbTest({ successesA, trialsA, successesB, trialsB, seed: this.rng.int(1e9) }),
      daily,
    };
  }
  simulateRevenue({ users = 5000, meanA = 10, meanB = 10.5, sdA = 5, sdB = 5, zeroInflation = 0.7 } = {}) {
    const draw = (mu, sd) => (this.rng.bool(zeroInflation) ? 0 : Math.max(0, this.rng.gaussian(mu, sd)));
    const samplesA = Array.from({ length: Math.floor(users / 2) }, () => draw(meanA, sdA));
    const samplesB = Array.from({ length: Math.ceil(users / 2) }, () => draw(meanB, sdB));
    return {
      samplesA, samplesB,
      result: welchTTest(samplesA, samplesB),
      bootstrap: bootstrapDifference(samplesA, samplesB, { seed: this.rng.int(1e9) }),
    };
  }
  falsePositiveRate({ trials = 200, usersPerTrial = 2000, rate = 0.1, peekingDays = 1 } = {}) {
    let falsePositives = 0;
    for (let t = 0; t < trials; t++) {
      const sim = this.simulate({ users: usersPerTrial, rateA: rate, rateB: rate, days: peekingDays });
      const significant = peekingDays > 1
        ? sim.daily.some((d) => d.pValue < 0.05)
        : sim.result.pValue < 0.05;
      if (significant) falsePositives++;
    }
    return { trials, falsePositives, rate: falsePositives / trials };
  }
  powerSimulation({ trials = 200, usersPerTrial = 5000, rateA = 0.1, rateB = 0.11 } = {}) {
    let detections = 0;
    for (let t = 0; t < trials; t++) {
      const sim = this.simulate({ users: usersPerTrial, rateA, rateB });
      if (sim.result.pValue < 0.05 && sim.result.difference > 0) detections++;
    }
    return { trials, detections, power: detections / trials };
  }
}
export class EpsilonGreedyBandit {
  constructor(arms, { epsilon = 0.1, seed = 42, decay = 1 } = {}) {
    this.arms = arms;
    this.epsilon = epsilon;
    this.decay = decay;
    this.rng = new Rng(seed);
    this.counts = new Map(arms.map((a) => [a, 0]));
    this.rewards = new Map(arms.map((a) => [a, 0]));
    this.pulls = 0;
  }
  select() {
    this.pulls++;
    const currentEpsilon = this.epsilon * Math.pow(this.decay, this.pulls);
    const untried = this.arms.filter((a) => this.counts.get(a) === 0);
    if (untried.length) return untried[0];
    if (this.rng.bool(currentEpsilon)) return this.rng.choice(this.arms);
    return this.bestArm();
  }
  update(arm, reward) {
    this.counts.set(arm, this.counts.get(arm) + 1);
    this.rewards.set(arm, this.rewards.get(arm) + reward);
  }
  meanReward(arm) {
    const count = this.counts.get(arm);
    return count ? this.rewards.get(arm) / count : 0;
  }
  bestArm() {
    return this.arms.reduce((best, arm) => (this.meanReward(arm) > this.meanReward(best) ? arm : best), this.arms[0]);
  }
  stats() {
    return this.arms.map((arm) => ({ arm, pulls: this.counts.get(arm), meanReward: this.meanReward(arm) }));
  }
}
export class UCBBandit {
  constructor(arms, { exploration = 2, seed = 42 } = {}) {
    this.arms = arms;
    this.exploration = exploration;
    this.rng = new Rng(seed);
    this.counts = new Map(arms.map((a) => [a, 0]));
    this.rewards = new Map(arms.map((a) => [a, 0]));
    this.totalPulls = 0;
  }
  ucb(arm) {
    const count = this.counts.get(arm);
    if (count === 0) return Infinity;
    const meanReward = this.rewards.get(arm) / count;
    return meanReward + Math.sqrt((this.exploration * Math.log(Math.max(1, this.totalPulls))) / count);
  }
  select() {
    return this.arms.reduce((best, arm) => (this.ucb(arm) > this.ucb(best) ? arm : best), this.arms[0]);
  }
  update(arm, reward) {
    this.counts.set(arm, this.counts.get(arm) + 1);
    this.rewards.set(arm, this.rewards.get(arm) + reward);
    this.totalPulls++;
  }
  stats() {
    return this.arms.map((arm) => ({
      arm, pulls: this.counts.get(arm),
      meanReward: this.counts.get(arm) ? this.rewards.get(arm) / this.counts.get(arm) : 0,
      ucb: this.ucb(arm),
    }));
  }
}
export class ThompsonBandit {
  constructor(arms, { seed = 42, priorAlpha = 1, priorBeta = 1 } = {}) {
    this.arms = arms;
    this.rng = new Rng(seed);
    this.alpha = new Map(arms.map((a) => [a, priorAlpha]));
    this.beta = new Map(arms.map((a) => [a, priorBeta]));
  }
  select() {
    let best = this.arms[0], bestSample = -1;
    for (const arm of this.arms) {
      const sample = this.rng.beta(this.alpha.get(arm), this.beta.get(arm));
      if (sample > bestSample) { bestSample = sample; best = arm; }
    }
    return best;
  }
  update(arm, reward) {
    if (reward > 0) this.alpha.set(arm, this.alpha.get(arm) + reward);
    else this.beta.set(arm, this.beta.get(arm) + 1);
    if (reward > 0 && reward < 1) this.beta.set(arm, this.beta.get(arm) + (1 - reward));
  }
  posteriorMean(arm) {
    const a = this.alpha.get(arm), b = this.beta.get(arm);
    return a / (a + b);
  }
  probBest(samples = 2000) {
    const wins = new Map(this.arms.map((a) => [a, 0]));
    const rng = new Rng(999);
    for (let s = 0; s < samples; s++) {
      let best = this.arms[0], bestSample = -1;
      for (const arm of this.arms) {
        const sample = rng.beta(this.alpha.get(arm), this.beta.get(arm));
        if (sample > bestSample) { bestSample = sample; best = arm; }
      }
      wins.set(best, wins.get(best) + 1);
    }
    return new Map([...wins.entries()].map(([arm, w]) => [arm, w / samples]));
  }
  stats() {
    return this.arms.map((arm) => ({
      arm, alpha: this.alpha.get(arm), beta: this.beta.get(arm),
      posteriorMean: this.posteriorMean(arm),
    }));
  }
}
export function simulateBandit(bandit, trueRates, { steps = 1000, seed = 123 } = {}) {
  const rng = new Rng(seed);
  const bestRate = Math.max(...Object.values(trueRates));
  let totalReward = 0, regret = 0;
  const history = [];
  for (let step = 0; step < steps; step++) {
    const arm = bandit.select();
    const reward = rng.bool(clamp(trueRates[arm] ?? 0, 0, 1)) ? 1 : 0;
    bandit.update(arm, reward);
    totalReward += reward;
    regret += bestRate - (trueRates[arm] ?? 0);
    if (step % Math.max(1, Math.floor(steps / 20)) === 0) {
      history.push({ step, totalReward, regret, arm });
    }
  }
  return { totalReward, regret, averageReward: totalReward / steps, history, stats: bandit.stats() };
}
