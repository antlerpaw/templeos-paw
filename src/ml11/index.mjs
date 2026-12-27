export * from "./core.mjs";
export * from "./stats.mjs";
export * from "./transforms.mjs";
export * from "./decomposition.mjs";
export * from "./smoothing.mjs";
export * from "./arima.mjs";
export * from "./metrics.mjs";
export * from "./validation.mjs";
export * from "./anomaly.mjs";
export * from "./changepoint.mjs";
export * from "./features.mjs";
export * from "./generators.mjs";
export * from "./checkpoint.mjs";
import { assertSeries, assertPositiveInt } from "./core.mjs";
import { smoothingForecast } from "./smoothing.mjs";
import { arimaFit, forecastWithIntervals, autoArima } from "./arima.mjs";
import { seasonalStrength } from "./stats.mjs";
export function forecast(xs, horizon, opts = {}) {
  assertSeries(xs);
  assertPositiveInt(horizon, "horizon");
  const method = opts.method ?? "auto";
  const period = opts.period ?? 1;
  if (method === "arima") {
    const model = arimaFit(xs, opts.p ?? 1, opts.d ?? 0, opts.q ?? 0);
    const result = forecastWithIntervals(model, horizon, opts.level ?? 0.95);
    result.model = model;
    return result;
  }
  if (method === "auto-arima") {
    const selection = autoArima(xs, opts);
    const result = forecastWithIntervals(selection.model, horizon, opts.level ?? 0.95);
    result.model = selection.model;
    result.candidates = selection.candidates;
    return result;
  }
  if (method === "auto") {
    if (period > 1 && seasonalStrength(xs, period) > 0.1 && xs.length >= 2 * period) {
      return smoothingForecast(xs, horizon, Object.assign({}, opts, { method: "holt-winters", period }));
    }
    return smoothingForecast(xs, horizon, Object.assign({}, opts, { method: "auto", period }));
  }
  return smoothingForecast(xs, horizon, opts);
}
export function analyze(xs, opts = {}) {
  assertSeries(xs);
  const period = opts.period ?? 7;
  const result = {};
  result.length = xs.length;
  result.period = period;
  result.seasonalStrength = period > 1 ? seasonalStrength(xs, period) : 0;
  return result;
}
