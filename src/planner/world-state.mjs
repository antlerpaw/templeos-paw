export function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
export function cloneValue(v) {
  if (Array.isArray(v)) return v.map(cloneValue);
  if (isPlainObject(v)) {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = cloneValue(val);
    return out;
  }
  return v;
}
export function valuesEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((x, i) => valuesEqual(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.hasOwn(b, k) && valuesEqual(a[k], b[k]));
  }
  return false;
}
export class WorldState {
  constructor(facts = {}) {
    this.facts = {};
    for (const [k, v] of Object.entries(facts)) this.facts[k] = cloneValue(v);
  }
  static from(input) {
    if (input instanceof WorldState) return input.clone();
    return new WorldState(input ?? {});
  }
  clone() {
    return new WorldState(this.facts);
  }
  get(key, fallback = undefined) {
    return Object.hasOwn(this.facts, key) ? cloneValue(this.facts[key]) : fallback;
  }
  has(key) {
    return Object.hasOwn(this.facts, key);
  }
  set(key, value) {
    if (typeof key !== "string" || key.length === 0) throw new TypeError("fact key must be non-empty string");
    this.facts[key] = cloneValue(value);
    return this;
  }
  delete(key) {
    const had = this.has(key);
    delete this.facts[key];
    return had;
  }
  merge(other) {
    const src = WorldState.from(other);
    for (const [k, v] of Object.entries(src.facts)) this.facts[k] = cloneValue(v);
    return this;
  }
  with(patch) {
    return this.clone().merge(patch);
  }
  without(keys) {
    const out = this.clone();
    for (const k of keys) out.delete(k);
    return out;
  }
  keys() {
    return Object.keys(this.facts).sort();
  }
  entries() {
    return this.keys().map((k) => [k, cloneValue(this.facts[k])]);
  }
  toObject() {
    return cloneValue(this.facts);
  }
  size() {
    return Object.keys(this.facts).length;
  }
  satisfies(conditions) {
    return checkConditions(this, conditions).ok;
  }
  diff(other) {
    const rhs = WorldState.from(other);
    const added = {};
    const removed = {};
    const changed = {};
    for (const k of rhs.keys()) {
      if (!this.has(k)) added[k] = rhs.get(k);
      else if (!valuesEqual(this.facts[k], rhs.facts[k])) changed[k] = { from: this.get(k), to: rhs.get(k) };
    }
    for (const k of this.keys()) if (!rhs.has(k)) removed[k] = this.get(k);
    return { added, removed, changed, empty: !Object.keys(added).length && !Object.keys(removed).length && !Object.keys(changed).length };
  }
  hash() {
    return stableStringify(this.facts);
  }
  equals(other) {
    return this.hash() === WorldState.from(other).hash();
  }
  distanceTo(goal) {
    return unsatisfiedCount(this, goal);
  }
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}
const OPERATORS = {
  eq: (a, b) => valuesEqual(a, b),
  ne: (a, b) => !valuesEqual(a, b),
  gt: (a, b) => typeof a === "number" && a > b,
  gte: (a, b) => typeof a === "number" && a >= b,
  lt: (a, b) => typeof a === "number" && a < b,
  lte: (a, b) => typeof a === "number" && a <= b,
  in: (a, b) => Array.isArray(b) && b.some((x) => valuesEqual(a, x)),
  notIn: (a, b) => Array.isArray(b) && !b.some((x) => valuesEqual(a, x)),
  includes: (a, b) => Array.isArray(a) && a.some((x) => valuesEqual(x, b)),
  exists: (a, b) => (a !== undefined) === Boolean(b),
  truthy: (a, b) => Boolean(a) === Boolean(b),
};
export function isConditionSpec(v) {
  return isPlainObject(v) && typeof v.op === "string" && Object.hasOwn(OPERATORS, v.op);
}
export function checkCondition(actual, expected) {
  if (isConditionSpec(expected)) {
    const fn = OPERATORS[expected.op];
    return fn(actual, expected.value);
  }
  if (typeof expected === "function") return Boolean(expected(actual));
  return valuesEqual(actual, expected);
}
export function normalizeConditions(conditions = {}) {
  if (Array.isArray(conditions)) {
    const out = {};
    for (const c of conditions) {
      if (!c || typeof c.key !== "string") throw new TypeError("condition entry needs key");
      out[c.key] = c.op ? { op: c.op, value: c.value } : c.value;
    }
    return out;
  }
  if (!isPlainObject(conditions)) throw new TypeError("conditions must be object or array");
  return { ...conditions };
}
export function checkConditions(state, conditions = {}) {
  const ws = WorldState.from(state);
  const cond = normalizeConditions(conditions);
  const failed = [];
  const passed = [];
  for (const [key, expected] of Object.entries(cond)) {
    const actual = ws.get(key);
    if (checkCondition(actual, expected)) passed.push(key);
    else failed.push({ key, expected: cloneValue(expected), actual: cloneValue(actual) });
  }
  return { ok: failed.length === 0, failed, passed };
}
export function unsatisfiedCount(state, goal = {}) {
  return checkConditions(state, goal).failed.length;
}
export function unsatisfiedKeys(state, goal = {}) {
  return checkConditions(state, goal).failed.map((f) => f.key);
}
export function applyEffects(state, effects = {}) {
  const ws = WorldState.from(state);
  for (const [key, value] of Object.entries(effects ?? {})) {
    if (value === undefined) ws.delete(key);
    else if (isPlainObject(value) && typeof value.op === "string" && ["add", "sub", "mul", "min", "max", "toggle", "append", "remove"].includes(value.op)) {
      applyEffectOp(ws, key, value);
    } else ws.set(key, value);
  }
  return ws;
}
function applyEffectOp(ws, key, spec) {
  const cur = ws.get(key);
  switch (spec.op) {
    case "add": ws.set(key, (typeof cur === "number" ? cur : 0) + spec.value); break;
    case "sub": ws.set(key, (typeof cur === "number" ? cur : 0) - spec.value); break;
    case "mul": ws.set(key, (typeof cur === "number" ? cur : 0) * spec.value); break;
    case "min": ws.set(key, Math.min(typeof cur === "number" ? cur : Infinity, spec.value)); break;
    case "max": ws.set(key, Math.max(typeof cur === "number" ? cur : -Infinity, spec.value)); break;
    case "toggle": ws.set(key, !cur); break;
    case "append": ws.set(key, [...(Array.isArray(cur) ? cur : []), cloneValue(spec.value)]); break;
    case "remove": ws.set(key, (Array.isArray(cur) ? cur : []).filter((x) => !valuesEqual(x, spec.value))); break;
    default: throw new TypeError(`unknown effect op ${spec.op}`);
  }
}
export function regressConditions(goal, effects = {}) {
  const cond = normalizeConditions(goal);
  const remaining = {};
  const achieved = [];
  for (const [key, expected] of Object.entries(cond)) {
    if (Object.hasOwn(effects, key) && !isEffectOp(effects[key]) && checkCondition(effects[key], expected)) achieved.push(key);
    else remaining[key] = expected;
  }
  return { remaining, achieved };
}
export function isEffectOp(v) {
  return isPlainObject(v) && ["add", "sub", "mul", "min", "max", "toggle", "append", "remove"].includes(v.op);
}
export class Goal {
  constructor(name, conditions = {}, options = {}) {
    if (!name) throw new TypeError("goal name required");
    this.name = name;
    this.conditions = normalizeConditions(conditions);
    this.priority = options.priority ?? 1;
    this.weight = options.weight ?? 1;
    this.insistence = options.insistence ?? 0;
    this.deadline = options.deadline ?? null;
    this.metadata = options.metadata ?? {};
  }
  satisfiedBy(state) {
    return checkConditions(state, this.conditions).ok;
  }
  distance(state) {
    return unsatisfiedCount(state, this.conditions);
  }
  relevance(state) {
    const total = Object.keys(this.conditions).length || 1;
    return (this.distance(state) / total) * this.weight;
  }
  clone() {
    return new Goal(this.name, cloneValue(this.conditions), { priority: this.priority, weight: this.weight, insistence: this.insistence, deadline: this.deadline, metadata: cloneValue(this.metadata) });
  }
}
export function pickGoal(state, goals) {
  let best = null;
  let bestScore = -Infinity;
  for (const g of goals) {
    const goal = g instanceof Goal ? g : new Goal(g.name, g.conditions ?? g.goal ?? {}, g);
    if (goal.satisfiedBy(state)) continue;
    const score = goal.priority * 100 + goal.relevance(state) + goal.insistence;
    if (score > bestScore) { bestScore = score; best = goal; }
  }
  return best;
}
export class WorldStateHistory {
  constructor(limit = 100) {
    this.limit = limit;
    this.snapshots = [];
  }
  record(state, label = "") {
    this.snapshots.push({ label, state: WorldState.from(state), at: this.snapshots.length });
    while (this.snapshots.length > this.limit) this.snapshots.shift();
    return this;
  }
  latest() {
    return this.snapshots.length ? this.snapshots[this.snapshots.length - 1].state.clone() : null;
  }
  changedKeysSince(index = 0) {
    if (!this.snapshots.length) return [];
    const first = this.snapshots[Math.max(0, index)].state;
    const last = this.latest();
    const d = first.diff(last);
    return [...Object.keys(d.added), ...Object.keys(d.removed), ...Object.keys(d.changed)].sort();
  }
  clear() {
    this.snapshots.length = 0;
  }
}
export function mergeStates(...states) {
  const out = new WorldState();
  for (const s of states) out.merge(s);
  return out;
}
export function projectState(state, keys) {
  const ws = WorldState.from(state);
  const out = new WorldState();
  for (const k of keys) if (ws.has(k)) out.set(k, ws.get(k));
  return out;
}
