import { clamp, clamp01, inverseLerp, lerp, repeat } from "./math.mjs";
export class ParameterError extends Error {
  constructor(message, parameterId = null) {
    super(message);
    this.name = "ParameterError";
    this.parameterId = parameterId;
  }
}
export const ParameterBlendMode = Object.freeze({
  Overwrite: "overwrite",
  Add: "add",
  Multiply: "multiply",
});
export class ParameterDefinition {
  constructor(raw = {}) {
    if (!raw.id || typeof raw.id !== "string") throw new ParameterError("parameter requires a string id");
    this.id = raw.id;
    this.min = Number.isFinite(raw.min) ? raw.min : -1;
    this.max = Number.isFinite(raw.max) ? raw.max : 1;
    if (this.min > this.max) [this.min, this.max] = [this.max, this.min];
    this.defaultValue = Number.isFinite(raw.default) ? raw.default : Number.isFinite(raw.defaultValue) ? raw.defaultValue : 0;
    this.defaultValue = clamp(this.defaultValue, this.min, this.max);
    this.repeat = Boolean(raw.repeat);
    this.decimalPlaces = Number.isInteger(raw.decimalPlaces) ? raw.decimalPlaces : null;
    this.group = raw.group || null;
    this.description = raw.description || "";
  }
  get range() {
    return this.max - this.min;
  }
  constrain(value) {
    if (!Number.isFinite(value)) return this.defaultValue;
    let result = value;
    if (this.repeat && this.range > 0) {
      result = this.min + repeat(result - this.min, this.range);
    } else {
      result = clamp(result, this.min, this.max);
    }
    if (this.decimalPlaces !== null) {
      const factor = 10 ** this.decimalPlaces;
      result = Math.round(result * factor) / factor;
    }
    return result;
  }
  normalize(value) {
    if (this.range === 0) return 0;
    return clamp01(inverseLerp(this.min, this.max, this.constrain(value)));
  }
  denormalize(t) {
    return lerp(this.min, this.max, clamp01(t));
  }
  isDefault(value) {
    return Math.abs(value - this.defaultValue) < 1e-9;
  }
  toJSON() {
    return {
      id: this.id,
      min: this.min,
      max: this.max,
      default: this.defaultValue,
      repeat: this.repeat,
      group: this.group,
    };
  }
}
export class ParameterStore {
  constructor(definitions = []) {
    this.definitions = new Map();
    this.values = new Map();
    this.listeners = new Map();
    this.dirty = new Set();
    this.history = [];
    this.historyLimit = 128;
    for (const definition of definitions) this.register(definition);
  }
  register(raw) {
    const definition = raw instanceof ParameterDefinition ? raw : new ParameterDefinition(raw);
    if (this.definitions.has(definition.id)) {
      throw new ParameterError(`duplicate parameter: ${definition.id}`, definition.id);
    }
    this.definitions.set(definition.id, definition);
    this.values.set(definition.id, definition.defaultValue);
    return definition;
  }
  has(id) {
    return this.definitions.has(id);
  }
  definition(id) {
    const definition = this.definitions.get(id);
    if (!definition) throw new ParameterError(`unknown parameter: ${id}`, id);
    return definition;
  }
  ids() {
    return [...this.definitions.keys()];
  }
  get(id, fallback = undefined) {
    if (!this.values.has(id)) {
      if (fallback !== undefined) return fallback;
      throw new ParameterError(`unknown parameter: ${id}`, id);
    }
    return this.values.get(id);
  }
  getNormalized(id) {
    return this.definition(id).normalize(this.get(id));
  }
  set(id, value, options = {}) {
    const definition = this.definition(id);
    const previous = this.values.get(id);
    let next = definition.constrain(value);
    if (options.weight !== undefined) {
      const weight = clamp01(options.weight);
      next = definition.constrain(lerp(previous, next, weight));
    }
    if (Math.abs(next - previous) < 1e-12) return previous;
    this.values.set(id, next);
    this.dirty.add(id);
    this.recordHistory(id, previous, next, options.source || "set");
    this.notify(id, next, previous);
    return next;
  }
  setNormalized(id, t, options = {}) {
    return this.set(id, this.definition(id).denormalize(t), options);
  }
  add(id, delta, options = {}) {
    const weight = options.weight === undefined ? 1 : clamp01(options.weight);
    const { weight: _ignored, ...rest } = options;
    return this.set(id, this.get(id) + delta * weight, rest);
  }
  multiply(id, factor, options = {}) {
    const weight = options.weight === undefined ? 1 : clamp01(options.weight);
    const current = this.get(id);
    const { weight: _ignored, ...rest } = options;
    return this.set(id, lerp(current, current * factor, weight), rest);
  }
  applyBlend(id, value, mode = "overwrite", weight = 1) {
    if (mode === ParameterBlendMode.Add) return this.add(id, value, { weight });
    if (mode === ParameterBlendMode.Multiply) return this.multiply(id, value, { weight });
    return this.set(id, value, { weight });
  }
  reset(id = null) {
    if (id !== null) {
      const definition = this.definition(id);
      return this.set(id, definition.defaultValue, { source: "reset" });
    }
    for (const definition of this.definitions.values()) {
      this.set(definition.id, definition.defaultValue, { source: "reset" });
    }
    return this;
  }
  resetGroup(group) {
    for (const definition of this.definitions.values()) {
      if (definition.group === group) this.set(definition.id, definition.defaultValue, { source: "resetGroup" });
    }
    return this;
  }
  snapshot(ids = null) {
    const result = {};
    const wanted = ids || this.ids();
    for (const id of wanted) {
      if (this.values.has(id)) result[id] = this.values.get(id);
    }
    return result;
  }
  restore(snapshot, options = {}) {
    if (!snapshot || typeof snapshot !== "object") return this;
    for (const [id, value] of Object.entries(snapshot)) {
      if (this.has(id)) this.set(id, value, { ...options, source: options.source || "restore" });
    }
    return this;
  }
  blendSnapshot(snapshot, weight, options = {}) {
    for (const [id, value] of Object.entries(snapshot || {})) {
      if (this.has(id)) this.set(id, value, { ...options, weight });
    }
    return this;
  }
  applyOffsets(offsets, weight = 1) {
    for (const offset of offsets || []) {
      if (!this.has(offset.id)) continue;
      this.applyBlend(offset.id, offset.value, offset.blend || "add", weight);
    }
    return this;
  }
  onChange(id, listener) {
    if (!this.listeners.has(id)) this.listeners.set(id, new Set());
    this.listeners.get(id).add(listener);
    return () => this.listeners.get(id)?.delete(listener);
  }
  notify(id, value, previous) {
    const listeners = this.listeners.get(id);
    if (!listeners) return;
    for (const listener of [...listeners]) listener({ id, value, previous, store: this });
    const wildcard = this.listeners.get("*");
    if (wildcard) {
      for (const listener of [...wildcard]) listener({ id, value, previous, store: this });
    }
  }
  recordHistory(id, previous, value, source) {
    this.history.push({ id, previous, value, source, at: this.history.length });
    if (this.history.length > this.historyLimit) this.history.shift();
  }
  clearDirty() {
    const cleared = [...this.dirty];
    this.dirty.clear();
    return cleared;
  }
  isDirty(id = null) {
    return id === null ? this.dirty.size > 0 : this.dirty.has(id);
  }
  changedSince(snapshot) {
    const changed = [];
    for (const id of this.ids()) {
      if (Math.abs(this.get(id) - (snapshot[id] ?? this.definition(id).defaultValue)) > 1e-9) changed.push(id);
    }
    return changed;
  }
  groupIds(group) {
    return this.ids().filter((id) => this.definitions.get(id).group === group);
  }
  describe(id) {
    const definition = this.definition(id);
    return {
      id,
      value: this.get(id),
      normalized: this.getNormalized(id),
      min: definition.min,
      max: definition.max,
      default: definition.defaultValue,
      group: definition.group,
    };
  }
  toJSON() {
    return {
      definitions: [...this.definitions.values()].map((d) => d.toJSON()),
      values: this.snapshot(),
    };
  }
  static fromJSON(data) {
    const store = new ParameterStore(data?.definitions || []);
    store.restore(data?.values || {});
    store.clearDirty();
    return store;
  }
}
export const StandardParameters = Object.freeze([
  { id: "ParamAngleX", min: -30, max: 30, default: 0, group: "head" },
  { id: "ParamAngleY", min: -30, max: 30, default: 0, group: "head" },
  { id: "ParamAngleZ", min: -30, max: 30, default: 0, group: "head" },
  { id: "ParamBodyAngleX", min: -10, max: 10, default: 0, group: "body" },
  { id: "ParamBodyAngleY", min: -10, max: 10, default: 0, group: "body" },
  { id: "ParamBodyAngleZ", min: -10, max: 10, default: 0, group: "body" },
  { id: "ParamEyeLOpen", min: 0, max: 1, default: 1, group: "eye" },
  { id: "ParamEyeROpen", min: 0, max: 1, default: 1, group: "eye" },
  { id: "ParamEyeLSmile", min: 0, max: 1, default: 0, group: "eye" },
  { id: "ParamEyeRSmile", min: 0, max: 1, default: 0, group: "eye" },
  { id: "ParamEyeBallX", min: -1, max: 1, default: 0, group: "eye" },
  { id: "ParamEyeBallY", min: -1, max: 1, default: 0, group: "eye" },
  { id: "ParamBrowLY", min: -1, max: 1, default: 0, group: "brow" },
  { id: "ParamBrowRY", min: -1, max: 1, default: 0, group: "brow" },
  { id: "ParamBrowLAngle", min: -1, max: 1, default: 0, group: "brow" },
  { id: "ParamBrowRAngle", min: -1, max: 1, default: 0, group: "brow" },
  { id: "ParamMouthForm", min: -1, max: 1, default: 0, group: "mouth" },
  { id: "ParamMouthOpenY", min: 0, max: 1, default: 0, group: "mouth" },
  { id: "ParamCheek", min: 0, max: 1, default: 0, group: "face" },
  { id: "ParamBreath", min: 0, max: 1, default: 0, group: "body" },
  { id: "ParamHairFront", min: -1, max: 1, default: 0, group: "hair" },
  { id: "ParamHairSide", min: -1, max: 1, default: 0, group: "hair" },
  { id: "ParamHairBack", min: -1, max: 1, default: 0, group: "hair" },
  { id: "ParamArmLA", min: -1, max: 1, default: 0, group: "arm" },
  { id: "ParamArmRA", min: -1, max: 1, default: 0, group: "arm" },
]);
export function createStandardParameterStore(extra = []) {
  const seen = new Set(extra.map((item) => item.id));
  const base = StandardParameters.filter((item) => !seen.has(item.id));
  return new ParameterStore([...base, ...extra]);
}
export class ParameterBinding {
  constructor(parameterId, inputMin, inputMax, outputMin, outputMax, options = {}) {
    this.parameterId = parameterId;
    this.inputMin = inputMin;
    this.inputMax = inputMax;
    this.outputMin = outputMin;
    this.outputMax = outputMax;
    this.clampInput = options.clampInput !== false;
    this.invert = Boolean(options.invert);
  }
  evaluate(input) {
    let t = inverseLerp(this.inputMin, this.inputMax, input);
    if (this.clampInput) t = clamp01(t);
    if (this.invert) t = 1 - t;
    return lerp(this.outputMin, this.outputMax, t);
  }
  apply(store, input, weight = 1) {
    return store.set(this.parameterId, this.evaluate(input), { weight, source: "binding" });
  }
}
export function interpolateKeyformValues(keys, value) {
  if (!keys.length) return 0;
  const sorted = [...keys].sort((a, b) => a.key - b.key);
  if (value <= sorted[0].key) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (value >= last.key) return last.value;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (value >= a.key && value <= b.key) {
      return lerp(a.value, b.value, inverseLerp(a.key, b.key, value));
    }
  }
  return last.value;
}
export function findKeyformBracket(keys, value) {
  const sorted = [...keys].sort((a, b) => a - b);
  if (!sorted.length) return { lower: 0, upper: 0, t: 0 };
  if (value <= sorted[0]) return { lower: sorted[0], upper: sorted[0], t: 0 };
  const last = sorted[sorted.length - 1];
  if (value >= last) return { lower: last, upper: last, t: 0 };
  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (value >= sorted[i] && value <= sorted[i + 1]) {
      return { lower: sorted[i], upper: sorted[i + 1], t: inverseLerp(sorted[i], sorted[i + 1], value) };
    }
  }
  return { lower: last, upper: last, t: 0 };
}
