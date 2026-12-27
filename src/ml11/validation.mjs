import { assertSeries, assertPositiveInt, mean } from "./core.mjs";
import { evaluateForecast, mae, rmse } from "./metrics.mjs";
export function trainTestSplit(xs, testSize) {
  assertSeries(xs);
  assertPositiveInt(testSize, "testSize");
  if (testSize >= xs.length) {
    throw new RangeError("testSize must be < length");
  }
  const cut = xs.length - testSize;
  const result = {};
  result.train = xs.slice(0, cut);
  result.test = xs.slice(cut);
  result.cut = cut;
  return result;
}
export function rollingOriginSplits(n, opts = {}) {
  assertPositiveInt(n, "n");
  const initial = opts.initial ?? Math.floor(n / 2);
  const horizon = opts.horizon ?? 1;
  const step = opts.step ?? 1;
  const expanding = opts.expanding ?? true;
  const windowSize = opts.windowSize ?? initial;
  const splits = [];
  for (let cut = initial; cut + horizon <= n; cut += step) {
    const trainStart = expanding ? 0 : Math.max(0, cut - windowSize);
    const split = {};
    split.trainStart = trainStart;
    split.trainEnd = cut;
    split.testStart = cut;
    split.testEnd = cut + horizon;
    split.horizon = horizon;
    splits.push(split);
  }
  return splits;
}
export function rollingOriginCv(xs, forecastFn, opts = {}) {
  assertSeries(xs);
  const horizon = opts.horizon ?? 1;
  const period = opts.period ?? 1;
  const splits = rollingOriginSplits(xs.length, opts);
  if (splits.length === 0) {
    throw new RangeError("no CV splits possible");
  }
  const folds = [];
  const allActual = [];
  const allPredicted = [];
  for (const split of splits) {
    const train = xs.slice(split.trainStart, split.trainEnd);
    const test = xs.slice(split.testStart, split.testEnd);
    const predicted = forecastFn(train, horizon);
    if (!Array.isArray(predicted) || predicted.length !== horizon) {
      throw new RangeError("forecastFn must return horizon values");
    }
    const metrics = evaluateForecast(test, predicted, train, period);
    const fold = {};
    fold.split = split;
    fold.train = train;
    fold.test = test;
    fold.predicted = predicted;
    fold.metrics = metrics;
    folds.push(fold);
    for (let h = 0; h < horizon; h++) {
      allActual.push(test[h]);
      allPredicted.push(predicted[h]);
    }
  }
  const aggregate = {};
  aggregate.mae = mae(allActual, allPredicted);
  aggregate.rmse = rmse(allActual, allPredicted);
  aggregate.meanFoldMae = mean(folds.map((f) => f.metrics.mae));
  aggregate.meanFoldRmse = mean(folds.map((f) => f.metrics.rmse));
  aggregate.folds = folds.length;
  aggregate.horizon = horizon;
  const byHorizon = [];
  for (let h = 0; h < horizon; h++) {
    const actualH = folds.map((f) => f.test[h]);
    const predH = folds.map((f) => f.predicted[h]);
    const row = {};
    row.horizon = h + 1;
    row.mae = mae(actualH, predH);
    row.rmse = rmse(actualH, predH);
    byHorizon.push(row);
  }
  const result = {};
  result.folds = folds;
  result.aggregate = aggregate;
  result.byHorizon = byHorizon;
  result.actual = allActual;
  result.predicted = allPredicted;
  return result;
}
export function expandingWindowCv(xs, forecastFn, opts = {}) {
  const merged = Object.assign({}, opts, { expanding: true });
  return rollingOriginCv(xs, forecastFn, merged);
}
export function slidingWindowCv(xs, forecastFn, opts = {}) {
  const merged = Object.assign({}, opts, { expanding: false });
  return rollingOriginCv(xs, forecastFn, merged);
}
export function backtest(xs, forecastFn, opts = {}) {
  return rollingOriginCv(xs, forecastFn, opts);
}
export function holdoutEvaluate(xs, forecastFn, testSize, period = 1) {
  const split = trainTestSplit(xs, testSize);
  const predicted = forecastFn(split.train, testSize);
  const metrics = evaluateForecast(split.test, predicted, split.train, period);
  const result = {};
  result.train = split.train;
  result.test = split.test;
  result.predicted = predicted;
  result.metrics = metrics;
  return result;
}
export function compareModelsCv(xs, models, opts = {}) {
  const rows = [];
  for (const name of Object.keys(models)) {
    const cv = rollingOriginCv(xs, models[name], opts);
    const row = {};
    row.name = name;
    row.mae = cv.aggregate.mae;
    row.rmse = cv.aggregate.rmse;
    row.meanFoldMae = cv.aggregate.meanFoldMae;
    row.cv = cv;
    rows.push(row);
  }
  rows.sort((a, b) => a.mae - b.mae);
  return rows;
}
export function residualDiagnostics(residuals) {
  assertSeries(residuals, "residuals");
  const m = mean(residuals);
  let varAcc = 0;
  for (const v of residuals) {
    varAcc += (v - m) ** 2;
  }
  const sigma = Math.sqrt(varAcc / residuals.length);
  let lag1Num = 0;
  for (let i = 1; i < residuals.length; i++) {
    lag1Num += (residuals[i] - m) * (residuals[i - 1] - m);
  }
  const lag1 = varAcc === 0 ? 0 : lag1Num / varAcc;
  let maxAbs = 0;
  for (const v of residuals) {
    maxAbs = Math.max(maxAbs, Math.abs(v));
  }
  const result = {};
  result.mean = m;
  result.sigma = sigma;
  result.lag1Autocorrelation = lag1;
  result.maxAbs = maxAbs;
  result.n = residuals.length;
  return result;
}
