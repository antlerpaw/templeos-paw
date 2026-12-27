import { assertSeries, assertPositiveInt, assertNonNegativeInt, mean, variance, ols, nelderMead, normalQuantile, solveLinear } from "./core.mjs";
import { acf } from "./stats.mjs";
import { difference } from "./transforms.mjs";
export function yuleWalker(xs, p) {
  assertSeries(xs);
  assertPositiveInt(p, "p");
  const r = acf(xs, p);
  const R = [];
  for (let i = 0; i < p; i++) {
    const row = [];
    for (let j = 0; j < p; j++) {
      row.push(r[Math.abs(i - j)]);
    }
    R.push(row);
  }
  const rhs = [];
  for (let i = 1; i <= p; i++) {
    rhs.push(r[i]);
  }
  const phi = solveLinear(R, rhs);
  const c0 = variance(xs);
  let sigma2 = c0;
  for (let i = 0; i < p; i++) {
    sigma2 -= phi[i] * r[i + 1] * c0;
  }
  const result = {};
  result.phi = phi;
  result.sigma2 = Math.max(sigma2, 1e-12);
  result.sigma = Math.sqrt(result.sigma2);
  result.mean = mean(xs);
  result.method = "yule-walker";
  return result;
}
export function arFit(xs, p, opts = {}) {
  assertSeries(xs);
  assertNonNegativeInt(p, "p");
  const method = opts.method ?? "ols";
  if (p === 0) {
    const m = mean(xs);
    const result = {};
    result.model = "ar";
    result.p = 0;
    result.phi = [];
    result.intercept = m;
    result.mean = m;
    result.sigma = Math.sqrt(variance(xs));
    result.sigma2 = variance(xs);
    result.residuals = xs.map((v) => v - m);
    result.fitted = xs.map(() => m);
    result.history = xs.slice();
    result.n = xs.length;
    result.aic = xs.length * Math.log(result.sigma2) + 2;
    result.bic = xs.length * Math.log(result.sigma2) + Math.log(xs.length);
    return result;
  }
  if (method === "yule-walker") {
    const yw = yuleWalker(xs, p);
    const m = yw.mean;
    const intercept = m * (1 - yw.phi.reduce((a, b) => a + b, 0));
    const fitted = [];
    const residuals = [];
    for (let t = 0; t < xs.length; t++) {
      let pred = intercept;
      for (let j = 0; j < p; j++) {
        const lagVal = t - j - 1 >= 0 ? xs[t - j - 1] : m;
        pred += yw.phi[j] * lagVal;
      }
      fitted.push(pred);
      residuals.push(xs[t] - pred);
    }
    const result = {};
    result.model = "ar";
    result.p = p;
    result.phi = yw.phi;
    result.intercept = intercept;
    result.mean = m;
    result.sigma = yw.sigma;
    result.sigma2 = yw.sigma2;
    result.residuals = residuals;
    result.fitted = fitted;
    result.history = xs.slice();
    result.n = xs.length;
    result.method = method;
    result.aic = xs.length * Math.log(result.sigma2) + 2 * (p + 2);
    result.bic = xs.length * Math.log(result.sigma2) + Math.log(xs.length) * (p + 2);
    return result;
  }
  const X = [];
  const y = [];
  for (let t = p; t < xs.length; t++) {
    const row = [1];
    for (let j = 1; j <= p; j++) {
      row.push(xs[t - j]);
    }
    X.push(row);
    y.push(xs[t]);
  }
  const fit = ols(X, y, opts.ridge ?? 1e-8);
  const phi = fit.beta.slice(1);
  const intercept = fit.beta[0];
  const phiSum = phi.reduce((a, b) => a + b, 0);
  const fitted = new Array(p).fill(mean(xs)).concat(fit.fitted);
  const residuals = new Array(p).fill(0).concat(fit.residuals);
  const result = {};
  result.model = "ar";
  result.p = p;
  result.phi = phi;
  result.intercept = intercept;
  result.mean = Math.abs(1 - phiSum) < 1e-9 ? mean(xs) : intercept / (1 - phiSum);
  result.sigma = Math.sqrt(fit.sigma2);
  result.sigma2 = fit.sigma2;
  result.residuals = residuals;
  result.fitted = fitted;
  result.history = xs.slice();
  result.n = xs.length;
  result.method = method;
  result.aic = X.length * Math.log(fit.rss / X.length) + 2 * (p + 2);
  result.bic = X.length * Math.log(fit.rss / X.length) + Math.log(X.length) * (p + 2);
  return result;
}
export function arForecast(model, horizon) {
  assertPositiveInt(horizon, "horizon");
  const history = model.history.slice();
  const out = [];
  for (let h = 0; h < horizon; h++) {
    let pred = model.intercept;
    for (let j = 0; j < model.phi.length; j++) {
      const idx = history.length - 1 - j;
      pred += model.phi[j] * history[idx];
    }
    out.push(pred);
    history.push(pred);
  }
  return out;
}
export function psiWeights(phi, theta, count) {
  assertNonNegativeInt(count, "count");
  const psi = [1];
  for (let j = 1; j < count; j++) {
    let v = j - 1 < theta.length ? theta[j - 1] : 0;
    for (let i = 0; i < Math.min(j, phi.length); i++) {
      v += phi[i] * psi[j - 1 - i];
    }
    psi.push(v);
  }
  return psi;
}
export function armaResiduals(xs, phi, theta, mu) {
  const n = xs.length;
  const resid = new Array(n).fill(0);
  for (let t = 0; t < n; t++) {
    let pred = mu;
    for (let j = 0; j < phi.length; j++) {
      const lagVal = t - j - 1 >= 0 ? xs[t - j - 1] - mu : 0;
      pred += phi[j] * lagVal;
    }
    for (let j = 0; j < theta.length; j++) {
      const lagResid = t - j - 1 >= 0 ? resid[t - j - 1] : 0;
      pred += theta[j] * lagResid;
    }
    resid[t] = xs[t] - pred;
  }
  return resid;
}
function armaSse(xs, phi, theta, mu) {
  const resid = armaResiduals(xs, phi, theta, mu);
  let acc = 0;
  const burn = Math.max(phi.length, theta.length);
  for (let i = burn; i < resid.length; i++) {
    acc += resid[i] * resid[i];
  }
  return acc;
}
function penalizedArmaSse(xs, params, p, q) {
  const mu = params[0];
  const phi = params.slice(1, 1 + p);
  const theta = params.slice(1 + p, 1 + p + q);
  let penalty = 0;
  for (const v of phi) {
    if (Math.abs(v) > 0.99) {
      penalty += 1000 * (Math.abs(v) - 0.99) ** 2 * xs.length;
    }
  }
  for (const v of theta) {
    if (Math.abs(v) > 0.99) {
      penalty += 1000 * (Math.abs(v) - 0.99) ** 2 * xs.length;
    }
  }
  const sse = armaSse(xs, phi, theta, mu);
  if (!Number.isFinite(sse)) {
    return 1e18;
  }
  return sse + penalty;
}
export function armaFit(xs, p, q, opts = {}) {
  assertSeries(xs);
  assertNonNegativeInt(p, "p");
  assertNonNegativeInt(q, "q");
  const mu0 = mean(xs);
  let phi0 = new Array(p).fill(0.1);
  if (p > 0) {
    try {
      phi0 = yuleWalker(xs, p).phi.map((v) => Math.max(-0.9, Math.min(0.9, v)));
    } catch (err) {
      phi0 = new Array(p).fill(0.1);
    }
  }
  const theta0 = new Array(q).fill(0.1);
  const x0 = [mu0].concat(phi0).concat(theta0);
  let params = x0;
  let sse = penalizedArmaSse(xs, x0, p, q);
  if (p + q > 0) {
    const opt = nelderMead((params2) => penalizedArmaSse(xs, params2, p, q), x0, { step: 0.1, maxIter: opts.maxIter ?? 600 });
    params = opt.x;
    sse = opt.value;
    const opt2 = nelderMead((params2) => penalizedArmaSse(xs, params2, p, q), params, { step: 0.03, maxIter: 400 });
    if (opt2.value < sse) {
      params = opt2.x;
      sse = opt2.value;
    }
  }
  const mu = params[0];
  const phi = params.slice(1, 1 + p);
  const theta = params.slice(1 + p, 1 + p + q);
  const residuals = armaResiduals(xs, phi, theta, mu);
  const burn = Math.max(p, q);
  const effN = xs.length - burn;
  const sigma2 = Math.max(sse / Math.max(effN, 1), 1e-12);
  const fitted = xs.map((v, i) => v - residuals[i]);
  const k = p + q + 2;
  const result = {};
  result.model = "arma";
  result.p = p;
  result.q = q;
  result.phi = phi;
  result.theta = theta;
  result.mu = mu;
  result.mean = mu;
  result.intercept = mu * (1 - phi.reduce((a, b) => a + b, 0));
  result.sigma = Math.sqrt(sigma2);
  result.sigma2 = sigma2;
  result.residuals = residuals;
  result.fitted = fitted;
  result.history = xs.slice();
  result.n = xs.length;
  result.sse = sse;
  result.aic = effN * Math.log(sigma2) + 2 * k;
  result.bic = effN * Math.log(sigma2) + Math.log(effN) * k;
  result.aicc = result.aic + (2 * k * (k + 1)) / Math.max(effN - k - 1, 1);
  result.method = "conditional-mle-lite";
  return result;
}
export function maFit(xs, q, opts = {}) {
  const model = armaFit(xs, 0, q, opts);
  model.model = "ma";
  return model;
}
export function armaForecast(model, horizon) {
  assertPositiveInt(horizon, "horizon");
  const history = model.history.slice();
  const resid = model.residuals.slice();
  const out = [];
  for (let h = 0; h < horizon; h++) {
    let pred = model.mu;
    for (let j = 0; j < model.phi.length; j++) {
      const idx = history.length - 1 - j;
      pred += model.phi[j] * (history[idx] - model.mu);
    }
    for (let j = 0; j < model.theta.length; j++) {
      const idx = resid.length - 1 - j;
      const r = idx >= model.history.length ? 0 : resid[idx];
      pred += model.theta[j] * r;
    }
    out.push(pred);
    history.push(pred);
    resid.push(0);
  }
  return out;
}
export function arimaFit(xs, p, d, q, opts = {}) {
  assertSeries(xs);
  assertNonNegativeInt(p, "p");
  assertNonNegativeInt(d, "d");
  assertNonNegativeInt(q, "q");
  let working = xs.slice();
  const levels = [xs.slice()];
  for (let i = 0; i < d; i++) {
    working = difference(working, 1, 1);
    levels.push(working.slice());
  }
  const inner = armaFit(working, p, q, opts);
  const result = {};
  result.model = "arima";
  result.p = p;
  result.d = d;
  result.q = q;
  result.phi = inner.phi;
  result.theta = inner.theta;
  result.mu = inner.mu;
  result.mean = inner.mu;
  result.sigma = inner.sigma;
  result.sigma2 = inner.sigma2;
  result.residuals = inner.residuals;
  result.fitted = inner.fitted;
  result.history = xs.slice();
  result.working = working;
  result.levels = levels;
  result.inner = inner;
  result.n = xs.length;
  result.aic = inner.aic;
  result.bic = inner.bic;
  result.aicc = inner.aicc;
  result.method = inner.method;
  return result;
}
export function arimaForecast(model, horizon) {
  assertPositiveInt(horizon, "horizon");
  if (model.d === 0) {
    return armaForecast(model.inner, horizon);
  }
  const diffForecast = armaForecast(model.inner, horizon);
  let current = diffForecast;
  for (let level = model.d; level >= 1; level--) {
    const baseSeries = model.levels[level - 1];
    const out = [];
    let last = baseSeries[baseSeries.length - 1];
    for (let h = 0; h < horizon; h++) {
      last = last + current[h];
      out.push(last);
    }
    current = out;
  }
  return current;
}
export function forecastWithIntervals(model, horizon, level = 0.95) {
  assertPositiveInt(horizon, "horizon");
  let point = null;
  if (model.model === "arima") {
    point = arimaForecast(model, horizon);
  } else if (model.model === "ar") {
    point = arForecast(model, horizon);
  } else {
    point = armaForecast(model, horizon);
  }
  const phi = model.phi ?? [];
  const theta = model.theta ?? [];
  const psi = psiWeights(phi, theta, horizon);
  let integratedPsi = psi.slice();
  const d = model.d ?? 0;
  for (let i = 0; i < d; i++) {
    const next = [];
    let acc = 0;
    for (let h = 0; h < horizon; h++) {
      acc += integratedPsi[h];
      next.push(acc);
    }
    integratedPsi = next;
  }
  const z = normalQuantile(0.5 + level / 2);
  const lower = [];
  const upper = [];
  const se = [];
  let varAcc = 0;
  for (let h = 0; h < horizon; h++) {
    varAcc += integratedPsi[h] * integratedPsi[h] * model.sigma2;
    const s = Math.sqrt(varAcc);
    se.push(s);
    lower.push(point[h] - z * s);
    upper.push(point[h] + z * s);
  }
  const result = {};
  result.point = point;
  result.lower = lower;
  result.upper = upper;
  result.se = se;
  result.level = level;
  return result;
}
export function autoArima(xs, opts = {}) {
  assertSeries(xs);
  const maxP = opts.maxP ?? 3;
  const maxQ = opts.maxQ ?? 3;
  const maxD = opts.maxD ?? 2;
  const criterion = opts.criterion ?? "aicc";
  let best = null;
  const candidates = [];
  for (let d = 0; d <= maxD; d++) {
    for (let p = 0; p <= maxP; p++) {
      for (let q = 0; q <= maxQ; q++) {
        if (p === 0 && q === 0 && d === 0) {
          continue;
        }
        const model = arimaFit(xs, p, d, q, { maxIter: 300 });
        const score = model[criterion];
        const row = {};
        row.p = p;
        row.d = d;
        row.q = q;
        row.aic = model.aic;
        row.bic = model.bic;
        row.aicc = model.aicc;
        candidates.push(row);
        if (best === null || score < best[criterion]) {
          best = model;
        }
      }
    }
  }
  candidates.sort((a, b) => a[criterion] - b[criterion]);
  const result = {};
  result.model = best;
  result.candidates = candidates;
  result.criterion = criterion;
  return result;
}
export function selectArOrder(xs, maxP = 8, criterion = "bic") {
  assertSeries(xs);
  let best = null;
  const candidates = [];
  for (let p = 0; p <= maxP; p++) {
    const model = arFit(xs, p);
    const row = {};
    row.p = p;
    row.aic = model.aic;
    row.bic = model.bic;
    candidates.push(row);
    if (best === null || model[criterion] < best[criterion]) {
      best = model;
    }
  }
  const result = {};
  result.model = best;
  result.candidates = candidates;
  return result;
}
export function characteristicRootsApprox(phi) {
  const out = [];
  for (const v of phi) {
    out.push(v === 0 ? Infinity : 1 / Math.abs(v));
  }
  return out;
}
export function isStationaryApprox(phi) {
  let sumAbs = 0;
  for (const v of phi) {
    sumAbs += Math.abs(v);
  }
  if (phi.length === 1) {
    return Math.abs(phi[0]) < 1;
  }
  if (phi.length === 2) {
    const c1 = phi[0] + phi[1] < 1;
    const c2 = phi[1] - phi[0] < 1;
    const c3 = Math.abs(phi[1]) < 1;
    return c1 && c2 && c3;
  }
  return sumAbs < 1;
}
export function isInvertibleApprox(theta) {
  return isStationaryApprox(theta);
}
export function longRunMean(model) {
  if (model.mu !== undefined) {
    return model.mu;
  }
  return model.mean;
}
export function impulseResponse(model, horizon) {
  assertPositiveInt(horizon, "horizon");
  const phi = model.phi ?? [];
  const theta = model.theta ?? [];
  return psiWeights(phi, theta, horizon);
}
export function simulateArma(phi, theta, n, rng, opts = {}) {
  assertPositiveInt(n, "n");
  const mu = opts.mu ?? 0;
  const sigma = opts.sigma ?? 1;
  const burn = opts.burn ?? 100;
  const total = n + burn;
  const xs = [];
  const resid = [];
  for (let t = 0; t < total; t++) {
    const e = rng.normal(0, sigma);
    resid.push(e);
    let v = mu + e;
    for (let j = 0; j < phi.length; j++) {
      const lagVal = t - j - 1 >= 0 ? xs[t - j - 1] - mu : 0;
      v += phi[j] * lagVal;
    }
    for (let j = 0; j < theta.length; j++) {
      const lagResid = t - j - 1 >= 0 ? resid[t - j - 1] : 0;
      v += theta[j] * lagResid;
    }
    xs.push(v);
  }
  return xs.slice(burn);
}
export function simulateAr(phi, n, rng, opts = {}) {
  return simulateArma(phi, [], n, rng, opts);
}
export function simulateMa(theta, n, rng, opts = {}) {
  return simulateArma([], theta, n, rng, opts);
}
export function simulateArima(phi, d, theta, n, rng, opts = {}) {
  let xs = simulateArma(phi, theta, n, rng, opts);
  for (let i = 0; i < d; i++) {
    const out = [];
    let acc = opts.start ?? 0;
    for (let t = 0; t < xs.length; t++) {
      acc += xs[t];
      out.push(acc);
    }
    xs = out;
  }
  return xs;
}
