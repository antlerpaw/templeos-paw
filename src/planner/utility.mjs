export function clamp01(x) {
  if (Number.isNaN(x)) return 0;
  return Math.min(1, Math.max(0, x));
}
export function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export const Curves = {
  linear: (x) => clamp01(x),
  inverse: (x) => 1 - clamp01(x),
  quadratic: (x) => clamp01(x) ** 2,
  sqrt: (x) => Math.sqrt(clamp01(x)),
  cubic: (x) => clamp01(x) ** 3,
  smoothstep: (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); },
  smootherstep: (x) => { const t = clamp01(x); return t ** 3 * (t * (t * 6 - 15) + 10); },
  sigmoid: (x, k = 10, mid = 0.5) => 1 / (1 + Math.exp(-k * (x - mid))),
  logistic: (x, k = 10, mid = 0.5) => 1 / (1 + Math.exp(-k * (x - mid))),
  exponential: (x, k = 3) => (Math.exp(k * clamp01(x)) - 1) / (Math.exp(k) - 1),
  logarithmic: (x, k = 9) => Math.log1p(k * clamp01(x)) / Math.log1p(k),
  step: (x, threshold = 0.5) => (x >= threshold ? 1 : 0),
  bell: (x, mid = 0.5, width = 0.25) => Math.exp(-((x - mid) ** 2) / (2 * width * width)),
  plateau: (x, lo = 0.3, hi = 0.7) => {
    if (x < lo) return Curves.smoothstep(x / lo);
    if (x > hi) return Curves.smoothstep((1 - x) / (1 - hi));
    return 1;
  },
  sine: (x) => Math.sin(clamp01(x) * Math.PI * 0.5),
  cosineFalloff: (x) => 0.5 + 0.5 * Math.cos(clamp01(x) * Math.PI),
  piecewise: (points) => (x) => piecewiseValue(points, x),
};
export function piecewiseValue(points, x) {
  if (!points.length) return 0;
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (x <= sorted[0][0]) return sorted[0][1];
  if (x >= sorted[sorted.length - 1][0]) return sorted[sorted.length - 1][1];
  for (let i = 1; i < sorted.length; i++) {
    if (x <= sorted[i][0]) {
      const [x0, y0] = sorted[i - 1];
      const [x1, y1] = sorted[i];
      const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0);
      return lerp(y0, y1, t);
    }
  }
  return sorted[sorted.length - 1][1];
}
export function normalize(value, min, max) {
  if (max === min) return 0;
  return clamp01((value - min) / (max - min));
}
export class Consideration {
  constructor(name, options = {}) {
    this.name = name;
    this.input = options.input ?? null;
    this.curve = resolveCurve(options.curve ?? "linear", options.curveParams);
    this.min = options.min ?? 0;
    this.max = options.max ?? 1;
    this.weight = options.weight ?? 1;
    this.invert = Boolean(options.invert);
  }
  rawValue(context) {
    if (typeof this.input === "function") return this.input(context);
    if (typeof this.input === "string") return context[this.input] ?? 0;
    return context[this.name] ?? 0;
  }
  score(context) {
    let normalized = normalize(Number(this.rawValue(context)) || 0, this.min, this.max);
    if (this.invert) normalized = 1 - normalized;
    return clamp01(this.curve(normalized));
  }
}
export function resolveCurve(curve, params) {
  if (typeof curve === "function") return curve;
  const fn = Curves[curve];
  if (!fn) throw new Error(`unknown curve ${curve}`);
  if (params === undefined) return fn;
  return (x) => (Array.isArray(params) ? fn(x, ...params) : fn(x, params));
}
export class UtilityAction {
  constructor(name, options = {}) {
    this.name = name;
    this.considerations = (options.considerations ?? []).map((c) => (c instanceof Consideration ? c : new Consideration(c.name, c)));
    this.baseScore = options.baseScore ?? 0;
    this.weight = options.weight ?? 1;
    this.cooldown = options.cooldown ?? 0;
    this.lastUsedAt = -Infinity;
    this.execute = options.execute ?? null;
    this.metadata = options.metadata ?? {};
    this.momentum = options.momentum ?? 0;
    this.lastScore = 0;
  }
  addConsideration(consideration) {
    this.considerations.push(consideration instanceof Consideration ? consideration : new Consideration(consideration.name, consideration));
    return this;
  }
  available(now = 0) {
    return now - this.lastUsedAt >= this.cooldown;
  }
  score(context, now = 0) {
    if (!this.available(now)) return 0;
    if (!this.considerations.length) return clamp01(this.baseScore) * this.weight;
    let product = 1;
    let totalWeight = 0;
    for (const c of this.considerations) {
      const s = c.score(context);
      if (s <= 0) { product = 0; break; }
      product *= s ** c.weight;
      totalWeight += c.weight;
    }
    let combined = product === 0 ? 0 : product ** (1 / Math.max(1, totalWeight));
    const compensation = 1 - 1 / Math.max(1, this.considerations.length);
    combined = combined + (1 - combined) * compensation * combined;
    let final = clamp01((combined + this.baseScore) * this.weight);
    if (this.momentum > 0) final = clamp01(final * (1 - this.momentum) + this.lastScore * this.momentum);
    this.lastScore = final;
    return final;
  }
  breakdown(context) {
    return this.considerations.map((c) => ({ name: c.name, raw: c.rawValue(context), score: c.score(context), weight: c.weight }));
  }
  markUsed(now = 0) {
    this.lastUsedAt = now;
  }
}
export class UtilityAI {
  constructor(options = {}) {
    this.actions = [];
    this.inertia = options.inertia ?? 0;
    this.currentAction = null;
    this.random = options.random ?? Math.random;
    this.temperature = options.temperature ?? 0;
    this.history = [];
    for (const a of options.actions ?? []) this.addAction(a);
  }
  addAction(action) {
    const wrapped = action instanceof UtilityAction ? action : new UtilityAction(action.name, action);
    this.actions.push(wrapped);
    return wrapped;
  }
  removeAction(name) {
    const before = this.actions.length;
    this.actions = this.actions.filter((a) => a.name !== name);
    return this.actions.length !== before;
  }
  evaluate(context, now = 0) {
    return this.actions
      .map((action) => {
        let score = action.score(context, now);
        if (this.currentAction === action.name) score = clamp01(score + this.inertia);
        return { action, name: action.name, score };
      })
      .sort((a, b) => b.score - a.score);
  }
  choose(context, now = 0) {
    const ranked = this.evaluate(context, now);
    if (!ranked.length || ranked[0].score <= 0) return null;
    let picked = ranked[0];
    if (this.temperature > 0) picked = this.softmaxPick(ranked);
    this.currentAction = picked.name;
    picked.action.markUsed(now);
    this.history.push({ name: picked.name, score: picked.score, at: now });
    return picked;
  }
  softmaxPick(ranked) {
    const weights = ranked.map((r) => Math.exp(r.score / this.temperature));
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = this.random() * total;
    for (let i = 0; i < ranked.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return ranked[i];
    }
    return ranked[ranked.length - 1];
  }
  chooseTopK(context, k = 3, now = 0) {
    return this.evaluate(context, now).slice(0, k);
  }
  explain(context, now = 0) {
    return this.evaluate(context, now).map((r) => ({
      name: r.name,
      score: r.score,
      considerations: r.action.breakdown(context),
    }));
  }
}
export class Need {
  constructor(name, options = {}) {
    this.name = name;
    this.value = options.value ?? 1;
    this.decayPerTick = options.decayPerTick ?? 0.01;
    this.min = options.min ?? 0;
    this.max = options.max ?? 1;
    this.urgencyCurve = resolveCurve(options.curve ?? "inverse");
  }
  tick(dt = 1) {
    this.value = clamp(this.value - this.decayPerTick * dt, this.min, this.max);
    return this.value;
  }
  satisfy(amount) {
    this.value = clamp(this.value + amount, this.min, this.max);
    return this.value;
  }
  urgency() {
    return this.urgencyCurve(normalize(this.value, this.min, this.max));
  }
}
export class NeedsSystem {
  constructor(needs = []) {
    this.needs = new Map();
    for (const n of needs) this.add(n);
  }
  add(need) {
    const wrapped = need instanceof Need ? need : new Need(need.name, need);
    this.needs.set(wrapped.name, wrapped);
    return wrapped;
  }
  get(name) { return this.needs.get(name); }
  tick(dt = 1) {
    for (const n of this.needs.values()) n.tick(dt);
    return this.mostUrgent();
  }
  mostUrgent() {
    let best = null;
    for (const n of this.needs.values()) if (!best || n.urgency() > best.urgency()) best = n;
    return best;
  }
  context() {
    const out = {};
    for (const n of this.needs.values()) out[n.name] = n.value;
    return out;
  }
  ranked() {
    return [...this.needs.values()].map((n) => ({ name: n.name, value: n.value, urgency: n.urgency() })).sort((a, b) => b.urgency - a.urgency);
  }
}
