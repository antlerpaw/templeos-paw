import { test } from "node:test";
import assert from "node:assert/strict";
import * as ts from "../src/ml11/index.mjs";

test("rng deterministic and normal moments", () => {
  const a = ts.whiteNoise(2000, 7, 2, 5);
  const b = ts.whiteNoise(2000, 7, 2, 5);
  assert.deepEqual(a, b);
  assert.ok(Math.abs(ts.mean(a) - 5) < 0.2);
  assert.ok(Math.abs(ts.std(a) - 2) < 0.2);
});
test("describe and quantiles", () => {
  const d = ts.describe([1, 2, 3, 4, 5]);
  assert.equal(d.median, 3);
  assert.equal(d.mean, 3);
  assert.equal(ts.quantile([1, 2, 3, 4], 0.5), 2.5);
});
test("acf pacf of AR(1) decays and cuts", () => {
  const xs = ts.arSeries([0.8], 800, 11, 1, 0);
  const a = ts.acf(xs, 5);
  assert.equal(a[0], 1);
  assert.ok(a[1] > 0.6 && a[1] < 0.95, String(a[1]));
  assert.ok(a[2] < a[1]);
  const p = ts.pacf(xs, 5);
  assert.ok(Math.abs(p[1] - a[1]) < 1e-9);
  assert.ok(Math.abs(p[3]) < 0.2);
});
test("AR parameter recovery OLS and Yule-Walker", () => {
  const xs = ts.arSeries([0.7, -0.2], 1500, 3, 1, 2);
  const olsModel = ts.arFit(xs, 2);
  assert.ok(Math.abs(olsModel.phi[0] - 0.7) < 0.12, String(olsModel.phi));
  assert.ok(Math.abs(olsModel.phi[1] + 0.2) < 0.12, String(olsModel.phi));
  const yw = ts.arFit(xs, 2, { method: "yule-walker" });
  assert.ok(Math.abs(yw.phi[0] - 0.7) < 0.15);
});
test("ARMA conditional MLE recovers approx", () => {
  const xs = ts.armaSeries([0.6], [0.3], 1200, 5, 1, 0);
  const m = ts.armaFit(xs, 1, 1);
  assert.ok(Math.abs(m.phi[0] - 0.6) < 0.25, String(m.phi));
  assert.ok(Math.abs(m.theta[0] - 0.3) < 0.3, String(m.theta));
  assert.ok(m.sigma > 0.7 && m.sigma < 1.4);
});
test("ARIMA on random walk forecasts near last level", () => {
  const xs = ts.randomWalk(300, 9, 1, 0, 10);
  const m = ts.arimaFit(xs, 0, 1, 0);
  const f = ts.arimaForecast(m, 5);
  assert.equal(f.length, 5);
  assert.ok(Math.abs(f[0] - xs[xs.length - 1]) < 1.5);
  const iv = ts.forecastWithIntervals(m, 5);
  assert.ok(iv.upper[4] - iv.lower[4] > iv.upper[0] - iv.lower[0]);
});
test("ADF stationary vs random walk, Ljung-Box", () => {
  const stat = ts.arSeries([0.3], 500, 13, 1, 0);
  assert.equal(ts.adfLite(stat).stationaryAt5, true);
  const lbWhite = ts.ljungBox(ts.whiteNoise(500, 14), 10);
  assert.ok(lbWhite.pValue > 0.001);
  const lbAr = ts.ljungBox(ts.arSeries([0.9], 500, 15), 10);
  assert.equal(lbAr.rejectWhiteNoise, true);
  assert.ok(ts.kpssLite(stat).statistic >= 0);
});
test("difference, boxcox inverse, log", () => {
  assert.deepEqual(ts.difference([1, 3, 6, 10]), [2, 3, 4]);
  const xs = [1, 2, 4, 8, 16];
  const back = ts.inverseBoxCox(ts.boxCox(xs, 0.5), 0.5);
  back.forEach((v, i) => assert.ok(Math.abs(v - xs[i]) < 1e-9));
  assert.ok(Math.abs(ts.expTransform(ts.logTransform(xs))[2] - 4) < 1e-9);
  assert.deepEqual(ts.seasonalDifference([1, 2, 3, 4, 5, 6], 3), [3, 3, 3]);
});
test("classical and STL decomposition reconstruct", () => {
  const xs = ts.trendSeasonalSeries(120, { period: 12, seed: 21, sigma: 0.5 });
  for (const dec of [ts.classicalDecomposition(xs, 12), ts.stlLite(xs, 12)]) {
    for (let i = 0; i < xs.length; i++) {
      const rec = dec.trend[i] + dec.seasonal[i] + dec.remainder[i];
      assert.ok(Math.abs(rec - xs[i]) < 1e-6);
    }
    assert.equal(dec.seasonalPattern.length, 12);
  }
  assert.ok(ts.seasonalStrength(xs, 12) > 0.3);
});
test("SES Holt damped fit trend", () => {
  const xs = ts.trendSeries(100, 0, 0.5, 0.5, 31);
  const holt = ts.holtFit(xs);
  const f = ts.holtForecast(holt, 10);
  assert.ok(f[9] > f[0]);
  assert.ok(Math.abs(f[0] - 50) < 5, String(f[0]));
  const ses = ts.sesFit(ts.whiteNoise(100, 32, 1, 10));
  assert.ok(Math.abs(ts.sesForecast(ses, 3)[0] - 10) < 2);
  assert.ok(ts.dampedHoltFit(xs).phi <= 1);
});
test("seasonal forecast beats naive on seasonal data", () => {
  const xs = ts.trendSeasonalSeries(144, { period: 12, seed: 41, sigma: 0.7, slope: 0.1 });
  const train = xs.slice(0, 132);
  const testSet = xs.slice(132);
  const hw = ts.holtWintersFit(train, 12);
  const hwF = ts.holtWintersForecast(hw, 12);
  const naiveF = ts.naiveForecast(train, 12);
  const snaiveF = ts.seasonalNaiveForecast(train, 12, 12);
  assert.ok(ts.mae(testSet, hwF) < ts.mae(testSet, naiveF), `${ts.mae(testSet, hwF)} vs ${ts.mae(testSet, naiveF)}`);
  assert.ok(ts.mae(testSet, snaiveF) < ts.mae(testSet, naiveF));
  const auto = ts.forecast(train, 12, { period: 12 });
  assert.ok(ts.mae(testSet, auto.point) < ts.mae(testSet, naiveF));
});
test("metrics exact values", () => {
  assert.equal(ts.mae([1, 2, 3], [1, 2, 5]), 2 / 3);
  assert.ok(Math.abs(ts.rmse([1, 2], [1, 4]) - Math.SQRT2) < 1e-12);
  assert.ok(ts.mape([100, 200], [110, 180]) > 9);
  assert.ok(ts.smape([100], [100]) === 0);
  assert.ok(ts.mase([3], [2], [1, 2, 3, 4], 1) === 1);
  const ev = ts.evaluateForecast([1, 2, 3], [1, 2, 3], [0, 1, 2]);
  assert.equal(ev.mae, 0);
  assert.equal(ev.r2, 1);
});
test("rolling origin CV", () => {
  const xs = ts.trendSeasonalSeries(96, { period: 12, seed: 51, sigma: 0.5 });
  const cv = ts.rollingOriginCv(xs, (train, h) => ts.seasonalNaiveForecast(train, 12, h), { initial: 60, horizon: 12, step: 12, period: 12 });
  assert.equal(cv.folds.length, 3);
  assert.ok(cv.aggregate.mae < 3, String(cv.aggregate.mae));
  assert.equal(cv.byHorizon.length, 12);
  const cmp = ts.compareModelsCv(xs, {
    snaive: (t, h) => ts.seasonalNaiveForecast(t, 12, h),
    naive: (t, h) => ts.naiveForecast(t, h),
  }, { initial: 60, horizon: 6, step: 6, period: 12 });
  assert.equal(cmp[0].name, "snaive");
});
test("anomalies: modified z, STL, isolation, hampel", () => {
  const gen = ts.anomalySeries(200, [50, 120], 18, 61, 1, 0);
  const mz = ts.modifiedZscoreAnomalies(gen.series, 3.5);
  assert.ok(mz.indices.includes(50) && mz.indices.includes(120), String(mz.indices));
  const sgen = ts.seasonalAnomalySeries(168, 7, [80], { seed: 62, sigma: 0.4, magnitude: 20 });
  const stl = ts.stlAnomalies(sgen.series, 7, 3.5);
  assert.ok(stl.indices.includes(80), String(stl.indices.slice(0, 10)));
  const iso = ts.isolationAnomalies(gen.series, 0.6, { seed: 1 });
  assert.ok(iso.scores[50] > 0.55, String(iso.scores[50]));
  const hampel = ts.hampelFilter(gen.series, 7, 3);
  assert.ok(hampel.indices.includes(50));
  assert.ok(Math.abs(hampel.cleaned[50]) < 5);
});
test("changepoint binary segmentation and CUSUM and PELT", () => {
  const xs = ts.levelShiftSeries(200, 100, 8, 71, 1, 0);
  const bs = ts.binarySegmentation(xs, { maxBreaks: 3, minSize: 20 });
  assert.ok(bs.breaks.some((b) => Math.abs(b - 100) <= 3), String(bs.breaks));
  const pelt = ts.peltLite(xs, { minSize: 20 });
  assert.ok(pelt.breaks.some((b) => Math.abs(b - 100) <= 5), String(pelt.breaks));
  const cu = ts.cusum(xs, { target: 0 });
  assert.ok(cu.indices.length > 0);
  assert.ok(Math.abs(ts.cusumStatistic(xs).argmax - 99) <= 5);
});
test("FFT periodogram dominant period", () => {
  const xs = ts.sineWave(128, 16, 3);
  const dom = ts.dominantPeriods(xs, 1);
  assert.ok(Math.abs(dom[0].period - 16) < 1.5, String(dom[0]));
  const spec = ts.fft([1, 0, 0, 0]);
  assert.ok(spec.every((c) => Math.abs(c.re - 1) < 1e-9 && Math.abs(c.im) < 1e-9));
  assert.ok(ts.spectralEntropy(ts.whiteNoise(256, 81)) > ts.spectralEntropy(xs));
});
test("features extraction and supervised matrix", () => {
  const xs = ts.trendSeasonalSeries(120, { period: 12, seed: 91 });
  const f = ts.extractFeatures(xs, { period: 12 });
  assert.ok(f.seasonalStrength > 0.2);
  assert.ok("acf1" in f && "pacf1" in f);
  const mat = ts.supervisedMatrix(xs, { lags: [1, 2, 12], windows: [3, 12], period: 12 });
  assert.equal(mat.X[0].length, mat.names.length);
  assert.equal(mat.X.length, mat.y.length);
  const lag = ts.lagFeatures([1, 2, 3, 4, 5], [1, 2]);
  assert.deepEqual(lag.X[0], [2, 1]);
});
test("generators kinds and intermittent", () => {
  assert.equal(ts.generateSeries("seasonal", 50, { period: 7 }).length, 50);
  assert.equal(ts.generateSeries("ar", 50, { phi: [0.5] }).length, 50);
  const inter = ts.intermittentSeries(200, 0.3, 101);
  assert.ok(inter.some((v) => v === 0) && inter.some((v) => v > 0));
  assert.ok(ts.crostonForecast(inter, 3)[0] > 0);
  assert.throws(() => ts.generateSeries("nope", 10), RangeError);
});
test("checkpoint JSON roundtrip ARIMA and HW", () => {
  const xs = ts.arSeries([0.6], 300, 111, 1, 5);
  const model = ts.arimaFit(xs, 1, 0, 0);
  const json = ts.modelToJson(model);
  assert.equal(ts.validateCheckpoint(json).valid, true);
  const restored = ts.modelFromJson(json);
  assert.deepEqual(ts.forecastModel(restored, 5), ts.arimaForecast(model, 5));
  assert.deepEqual(ts.forecastFromCheckpoint(json, 5), ts.arimaForecast(model, 5));
  const sjson = ts.seriesToJson(xs, { period: 1 });
  assert.deepEqual(ts.deserializeSeries(sjson).values, xs);
});
test("auto ARIMA / select AR order sane", () => {
  const xs = ts.arSeries([0.75], 600, 121, 1, 0);
  const sel = ts.selectArOrder(xs, 5, "bic");
  assert.ok(sel.model.p >= 1 && sel.model.p <= 3, String(sel.model.p));
  const auto = ts.autoArima(xs, { maxP: 2, maxQ: 1, maxD: 1 });
  assert.ok(auto.model.aicc <= auto.candidates[auto.candidates.length - 1].aicc + 1e-9);
  const f = ts.forecast(xs, 5, { method: "arima", p: 1, d: 0, q: 0 });
  assert.equal(f.point.length, 5);
  assert.ok(f.upper[0] > f.lower[0]);
});
test("transforms rolling fill winsorize aggregate", () => {
  assert.deepEqual(ts.rollingMean([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  assert.deepEqual(ts.fillMissing([1, null, 3], "linear"), [1, 2, 3]);
  assert.equal(ts.aggregate([1, 2, 3, 4], 2, "sum")[1], 7);
  const w = ts.winsorize([1, 2, 3, 1000], 0, 0.75);
  assert.ok(w[3] < 1000);
  assert.ok(ts.ewm([10, 10, 10], 0.5).every((v) => v === 10));
});
test("intervals coverage and ensemble", () => {
  const point = [10, 10, 10];
  const iv = ts.forecastIntervals(point, 1, 0.95);
  assert.equal(ts.coverage([10, 20, 10], iv.lower, iv.upper), 2 / 3);
  assert.deepEqual(ts.ensembleForecast([[1, 3], [3, 5]]), [2, 4]);
  assert.deepEqual(ts.medianEnsemble([[1, 10], [2, 20], [9, 30]]), [2, 20]);
  assert.ok(ts.normalQuantile(0.975) > 1.95 && ts.normalQuantile(0.975) < 1.97);
  assert.ok(Math.abs(ts.normalCdf(0) - 0.5) < 1e-6);
});
test("hp filter and theta/drift baselines", () => {
  const xs = ts.trendSeasonalSeries(80, { period: 12, seed: 131 });
  const hp = ts.hpFilter(xs, 1600);
  assert.equal(hp.trend.length, 80);
  assert.ok(ts.thetaForecast(xs, 4).length === 4);
  assert.ok(ts.driftForecast([0, 10], 2)[1] === 30);
});
