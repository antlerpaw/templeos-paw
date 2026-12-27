import { assertSameLength, assertSeries, mean, std } from "./core.mjs";
function errors(actual, predicted) {
  assertSameLength(actual, predicted);
  const out = [];
  for (let i = 0; i < actual.length; i++) {
    out.push(actual[i] - predicted[i]);
  }
  return out;
}
export function mae(actual, predicted) {
  const e = errors(actual, predicted);
  let acc = 0;
  for (let i = 0; i < e.length; i++) {
    acc += Math.abs(e[i]);
  }
  return acc / e.length;
}
export function mse(actual, predicted) {
  const e = errors(actual, predicted);
  let acc = 0;
  for (let i = 0; i < e.length; i++) {
    acc += e[i] * e[i];
  }
  return acc / e.length;
}
export function rmse(actual, predicted) {
  return Math.sqrt(mse(actual, predicted));
}
export function mape(actual, predicted) {
  assertSameLength(actual, predicted);
  let acc = 0;
  let count = 0;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] === 0) {
      continue;
    }
    acc += Math.abs((actual[i] - predicted[i]) / actual[i]);
    count += 1;
  }
  if (count === 0) {
    return NaN;
  }
  return (acc / count) * 100;
}
export function smape(actual, predicted) {
  assertSameLength(actual, predicted);
  let acc = 0;
  for (let i = 0; i < actual.length; i++) {
    const denom = (Math.abs(actual[i]) + Math.abs(predicted[i])) / 2;
    if (denom === 0) {
      continue;
    }
    acc += Math.abs(actual[i] - predicted[i]) / denom;
  }
  return (acc / actual.length) * 100;
}
export function mase(actual, predicted, train, period = 1) {
  assertSameLength(actual, predicted);
  assertSeries(train, "train");
  let denomAcc = 0;
  let count = 0;
  for (let i = period; i < train.length; i++) {
    denomAcc += Math.abs(train[i] - train[i - period]);
    count += 1;
  }
  const denom = count > 0 ? denomAcc / count : 0;
  if (denom === 0) {
    return NaN;
  }
  return mae(actual, predicted) / denom;
}
export function rmsse(actual, predicted, train, period = 1) {
  assertSameLength(actual, predicted);
  assertSeries(train, "train");
  let denomAcc = 0;
  let count = 0;
  for (let i = period; i < train.length; i++) {
    const d = train[i] - train[i - period];
    denomAcc += d * d;
    count += 1;
  }
  const denom = count > 0 ? denomAcc / count : 0;
  if (denom === 0) {
    return NaN;
  }
  return Math.sqrt(mse(actual, predicted) / denom);
}
export function bias(actual, predicted) {
  const e = errors(actual, predicted);
  return mean(e);
}
export function meanError(actual, predicted) {
  return bias(actual, predicted);
}
export function medianAbsoluteError(actual, predicted) {
  const e = errors(actual, predicted).map((v) => Math.abs(v));
  e.sort((a, b) => a - b);
  const mid = Math.floor(e.length / 2);
  if (e.length % 2 === 1) {
    return e[mid];
  }
  return (e[mid - 1] + e[mid]) / 2;
}
export function maxAbsoluteError(actual, predicted) {
  const e = errors(actual, predicted);
  let best = 0;
  for (let i = 0; i < e.length; i++) {
    best = Math.max(best, Math.abs(e[i]));
  }
  return best;
}
export function r2Score(actual, predicted) {
  assertSameLength(actual, predicted);
  const m = mean(actual);
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < actual.length; i++) {
    ssRes += (actual[i] - predicted[i]) ** 2;
    ssTot += (actual[i] - m) ** 2;
  }
  if (ssTot === 0) {
    return 0;
  }
  return 1 - ssRes / ssTot;
}
export function adjustedR2(actual, predicted, p) {
  const r2 = r2Score(actual, predicted);
  const n = actual.length;
  if (n - p - 1 <= 0) {
    return r2;
  }
  return 1 - ((1 - r2) * (n - 1)) / (n - p - 1);
}
export function directionalAccuracy(actual, predicted, previous = null) {
  assertSameLength(actual, predicted);
  let correct = 0;
  let total = 0;
  for (let i = 0; i < actual.length; i++) {
    let prevActual = null;
    if (i === 0) {
      if (previous === null) {
        continue;
      }
      prevActual = previous;
    } else {
      prevActual = actual[i - 1];
    }
    const actualDir = Math.sign(actual[i] - prevActual);
    const predDir = Math.sign(predicted[i] - prevActual);
    if (actualDir === predDir) {
      correct += 1;
    }
    total += 1;
  }
  if (total === 0) {
    return NaN;
  }
  return correct / total;
}
export function coverage(actual, lower, upper) {
  assertSameLength(actual, lower);
  assertSameLength(actual, upper);
  let inside = 0;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] >= lower[i] && actual[i] <= upper[i]) {
      inside += 1;
    }
  }
  return inside / actual.length;
}
export function intervalScore(actual, lower, upper, alpha = 0.05) {
  assertSameLength(actual, lower);
  assertSameLength(actual, upper);
  let acc = 0;
  for (let i = 0; i < actual.length; i++) {
    let score = upper[i] - lower[i];
    if (actual[i] < lower[i]) {
      score += (2 / alpha) * (lower[i] - actual[i]);
    }
    if (actual[i] > upper[i]) {
      score += (2 / alpha) * (actual[i] - upper[i]);
    }
    acc += score;
  }
  return acc / actual.length;
}
export function pinballLoss(actual, quantileForecast, tau = 0.5) {
  assertSameLength(actual, quantileForecast);
  let acc = 0;
  for (let i = 0; i < actual.length; i++) {
    const diff = actual[i] - quantileForecast[i];
    if (diff >= 0) {
      acc += tau * diff;
    } else {
      acc += (tau - 1) * diff;
    }
  }
  return acc / actual.length;
}
export function theilU(actual, predicted, train) {
  assertSameLength(actual, predicted);
  const naiveErrors = [];
  for (let i = 1; i < train.length; i++) {
    naiveErrors.push(train[i] - train[i - 1]);
  }
  const denom = Math.sqrt(mean(naiveErrors.map((v) => v * v)));
  if (denom === 0) {
    return NaN;
  }
  return rmse(actual, predicted) / denom;
}
export function weightedAbsolutePercentageError(actual, predicted) {
  assertSameLength(actual, predicted);
  let num = 0;
  let den = 0;
  for (let i = 0; i < actual.length; i++) {
    num += Math.abs(actual[i] - predicted[i]);
    den += Math.abs(actual[i]);
  }
  if (den === 0) {
    return NaN;
  }
  return (num / den) * 100;
}
export function symmetricBias(actual, predicted) {
  assertSameLength(actual, predicted);
  let acc = 0;
  for (let i = 0; i < actual.length; i++) {
    const denom = (Math.abs(actual[i]) + Math.abs(predicted[i])) / 2;
    if (denom !== 0) {
      acc += (predicted[i] - actual[i]) / denom;
    }
  }
  return (acc / actual.length) * 100;
}
export function evaluateForecast(actual, predicted, train = null, period = 1) {
  const result = {};
  result.mae = mae(actual, predicted);
  result.mse = mse(actual, predicted);
  result.rmse = rmse(actual, predicted);
  result.mape = mape(actual, predicted);
  result.smape = smape(actual, predicted);
  result.bias = bias(actual, predicted);
  result.medianAbsoluteError = medianAbsoluteError(actual, predicted);
  result.maxAbsoluteError = maxAbsoluteError(actual, predicted);
  result.r2 = r2Score(actual, predicted);
  result.wape = weightedAbsolutePercentageError(actual, predicted);
  result.directionalAccuracy = directionalAccuracy(actual, predicted);
  if (train !== null) {
    result.mase = mase(actual, predicted, train, period);
    result.rmsse = rmsse(actual, predicted, train, period);
    result.theilU = theilU(actual, predicted, train);
  }
  result.n = actual.length;
  result.actualStd = std(actual);
  return result;
}
export function compareForecasts(actual, forecasts, train = null, period = 1) {
  const rows = [];
  for (const name of Object.keys(forecasts)) {
    const metrics = evaluateForecast(actual, forecasts[name], train, period);
    const row = {};
    row.name = name;
    row.metrics = metrics;
    row.mae = metrics.mae;
    row.rmse = metrics.rmse;
    rows.push(row);
  }
  rows.sort((a, b) => a.mae - b.mae);
  return rows;
}
export function dieboldMarianoLite(actual, predA, predB) {
  assertSameLength(actual, predA);
  assertSameLength(actual, predB);
  const diffs = [];
  for (let i = 0; i < actual.length; i++) {
    const eA = actual[i] - predA[i];
    const eB = actual[i] - predB[i];
    diffs.push(eA * eA - eB * eB);
  }
  const m = mean(diffs);
  const s = std(diffs, true);
  const stat = s === 0 ? 0 : m / (s / Math.sqrt(diffs.length));
  const result = {};
  result.statistic = stat;
  result.meanLossDiff = m;
  result.better = m < 0 ? "A" : m > 0 ? "B" : "tie";
  result.significantApprox = Math.abs(stat) > 1.96;
  return result;
}
