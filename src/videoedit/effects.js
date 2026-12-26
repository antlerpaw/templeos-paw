import { clamp, clamp01, lerp } from './time.js';
import { ColorGrade } from './color.js';
export const EASINGS = Object.freeze({
  linear: (t) => t,
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => 1 - (1 - t) * (1 - t),
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2),
  easeInCubic: (t) => t ** 3,
  easeOutCubic: (t) => 1 - (1 - t) ** 3,
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - ((-2 * t + 2) ** 3) / 2),
  easeInQuart: (t) => t ** 4,
  easeOutQuart: (t) => 1 - (1 - t) ** 4,
  easeInOutQuart: (t) => (t < 0.5 ? 8 * t ** 4 : 1 - ((-2 * t + 2) ** 4) / 2),
  easeInSine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  easeOutSine: (t) => Math.sin((t * Math.PI) / 2),
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  easeInExpo: (t) => (t === 0 ? 0 : 2 ** (10 * t - 10)),
  easeOutExpo: (t) => (t === 1 ? 1 : 1 - 2 ** (-10 * t)),
  easeInOutExpo: (t) => {
    if (t === 0 || t === 1) return t;
    return t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2;
  },
  easeOutBack: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  easeInBack: (t) => 2.70158 * t ** 3 - 1.70158 * t ** 2,
  easeOutBounce: (t) => {
    const n = 7.5625;
    const d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
  easeOutElastic: (t) => {
    if (t === 0 || t === 1) return t;
    return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  },
  hold: () => 0,
  smoothstep: (t) => t * t * (3 - 2 * t),
  smootherstep: (t) => t ** 3 * (t * (t * 6 - 15) + 10),
});
export function easingNames() {
  return Object.keys(EASINGS);
}
export function applyEasing(name, t) {
  const fn = EASINGS[name];
  if (!fn) throw new RangeError(`unknown easing: ${name}`);
  return fn(clamp01(t));
}
export function cubicBezier(x1, y1, x2, y2) {
  const sampleX = (t) => {
    const inv = 1 - t;
    return 3 * inv * inv * t * x1 + 3 * inv * t * t * x2 + t ** 3;
  };
  const sampleY = (t) => {
    const inv = 1 - t;
    return 3 * inv * inv * t * y1 + 3 * inv * t * t * y2 + t ** 3;
  };
  const derivativeX = (t) => {
    const inv = 1 - t;
    return 3 * inv * inv * x1 + 6 * inv * t * (x2 - x1) + 3 * t * t * (1 - x2);
  };
  return (x) => {
    const target = clamp01(x);
    let t = target;
    for (let i = 0; i < 8; i += 1) {
      const error = sampleX(t) - target;
      if (Math.abs(error) < 1e-6) break;
      const slope = derivativeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t = clamp01(t - error / slope);
    }
    return sampleY(t);
  };
}
export function interpolateValue(a, b, t) {
  if (typeof a === 'number' && typeof b === 'number') return lerp(a, b, t);
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.map((value, i) => interpolateValue(value, b[i] ?? value, t));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const out = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      out[key] = interpolateValue(a[key], b[key] ?? a[key], t);
    }
    return out;
  }
  return t < 1 ? a : b;
}
export class KeyframeTrack {
  constructor(keys = []) {
    this.keys = [];
    for (const key of keys) this.add(key.time, key.value, key);
  }
  add(time, value, options = {}) {
    if (!Number.isFinite(time)) throw new TypeError('keyframe time must be finite');
    const existing = this.keys.findIndex((key) => Math.abs(key.time - time) < 1e-9);
    const key = {
      time,
      value: structuredClone(value),
      easing: options.easing ?? 'easeInOutQuad',
      interpolation: options.interpolation ?? 'linear',
    };
    if (existing >= 0) this.keys[existing] = key;
    else this.keys.push(key);
    this.keys.sort((a, b) => a.time - b.time);
    return key;
  }
  remove(time) {
    const before = this.keys.length;
    this.keys = this.keys.filter((key) => Math.abs(key.time - time) > 1e-9);
    return this.keys.length !== before;
  }
  clear() {
    this.keys = [];
  }
  get length() {
    return this.keys.length;
  }
  has(time) {
    return this.keys.some((key) => Math.abs(key.time - time) < 1e-9);
  }
  range() {
    if (!this.keys.length) return null;
    return { start: this.keys[0].time, end: this.keys[this.keys.length - 1].time };
  }
  valueAt(time) {
    if (!this.keys.length) return undefined;
    if (time <= this.keys[0].time) return structuredClone(this.keys[0].value);
    const last = this.keys[this.keys.length - 1];
    if (time >= last.time) return structuredClone(last.value);
    for (let i = 1; i < this.keys.length; i += 1) {
      const next = this.keys[i];
      if (time <= next.time) {
        const prev = this.keys[i - 1];
        if (prev.interpolation === 'hold') return structuredClone(prev.value);
        const raw = (time - prev.time) / (next.time - prev.time);
        const eased = applyEasing(prev.easing ?? 'linear', raw);
        return interpolateValue(prev.value, next.value, eased);
      }
    }
    return structuredClone(last.value);
  }
  sample(count, start = null, end = null) {
    const range = this.range();
    if (!range) return [];
    const from = start ?? range.start;
    const to = end ?? range.end;
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const time = count === 1 ? from : lerp(from, to, i / (count - 1));
      out.push({ time, value: this.valueAt(time) });
    }
    return out;
  }
  shift(delta) {
    for (const key of this.keys) key.time += delta;
    return this;
  }
  scale(factor, anchor = 0) {
    if (!(factor > 0)) throw new RangeError('scale factor must be positive');
    for (const key of this.keys) key.time = anchor + (key.time - anchor) * factor;
    this.keys.sort((a, b) => a.time - b.time);
    return this;
  }
  trimToRange(start, end) {
    const kept = [];
    const startValue = this.valueAt(start);
    const endValue = this.valueAt(end);
    if (startValue !== undefined) kept.push({ time: 0, value: startValue, easing: 'linear', interpolation: 'linear' });
    for (const key of this.keys) {
      if (key.time > start && key.time < end) kept.push({ ...structuredClone(key), time: key.time - start });
    }
    if (endValue !== undefined && end > start) {
      kept.push({ time: end - start, value: endValue, easing: 'linear', interpolation: 'linear' });
    }
    return new KeyframeTrack(kept);
  }
  clone() {
    return new KeyframeTrack(structuredClone(this.keys));
  }
  toJSON() {
    return structuredClone(this.keys);
  }
  static fromJSON(json) {
    return new KeyframeTrack(json ?? []);
  }
}
export const EFFECT_DEFS = Object.freeze({
  opacity: { label: 'Opacity', params: { opacity: 1 }, kind: 'composite' },
  transform: {
    label: 'Transform',
    params: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, anchorX: 0.5, anchorY: 0.5 },
    kind: 'geometry',
  },
  crop: { label: 'Crop', params: { left: 0, right: 0, top: 0, bottom: 0, feather: 0 }, kind: 'geometry' },
  blur: { label: 'Gaussian Blur', params: { radius: 0 }, kind: 'filter' },
  sharpen: { label: 'Sharpen', params: { amount: 0 }, kind: 'filter' },
  grade: { label: 'Color Grade', params: { grade: null }, kind: 'color' },
  glow: { label: 'Glow', params: { intensity: 0.3, radius: 12, threshold: 0.7 }, kind: 'filter' },
  pixelate: { label: 'Pixelate', params: { size: 8 }, kind: 'filter' },
  noise: { label: 'Film Grain', params: { amount: 0.1, size: 1 }, kind: 'filter' },
  chromatic: { label: 'Chromatic Aberration', params: { amount: 2 }, kind: 'filter' },
  speedRamp: { label: 'Speed Ramp', params: { speed: 1 }, kind: 'time' },
  stabilise: { label: 'Stabilise', params: { smoothing: 0.5, crop: 0.05 }, kind: 'geometry' },
  mask: { label: 'Mask', params: { shape: 'rect', x: 0.5, y: 0.5, width: 0.5, height: 0.5, feather: 0.1, invert: false }, kind: 'composite' },
  text: { label: 'Text Overlay', params: { text: '', size: 48, color: '#ffffff', x: 0.5, y: 0.85, align: 'center' }, kind: 'overlay' },
});
let effectCounter = 0;
export function createEffect(type, params = {}, options = {}) {
  const def = EFFECT_DEFS[type];
  if (!def) throw new RangeError(`unknown effect type: ${type}`);
  effectCounter += 1;
  const merged = { ...structuredClone(def.params), ...structuredClone(params) };
  if (type === 'grade' && merged.grade && !(merged.grade instanceof ColorGrade)) {
    merged.grade = new ColorGrade(merged.grade).toJSON();
  }
  const keyframes = {};
  for (const [param, keys] of Object.entries(options.keyframes ?? {})) {
    keyframes[param] = Array.isArray(keys) ? structuredClone(keys) : keys.toJSON();
  }
  return {
    id: options.id ?? `fx-${effectCounter}`,
    type,
    enabled: options.enabled ?? true,
    params: merged,
    keyframes,
  };
}
export function validateEffect(effect) {
  const issues = [];
  if (!EFFECT_DEFS[effect.type]) issues.push(`unknown effect type ${effect.type}`);
  if (effect.type === 'opacity') {
    const value = effect.params.opacity;
    if (value < 0 || value > 1) issues.push('opacity outside 0..1');
  }
  if (effect.type === 'blur' && effect.params.radius < 0) issues.push('blur radius negative');
  if (effect.type === 'crop') {
    const totalX = effect.params.left + effect.params.right;
    const totalY = effect.params.top + effect.params.bottom;
    if (totalX >= 1) issues.push('crop removes entire width');
    if (totalY >= 1) issues.push('crop removes entire height');
  }
  for (const [param, keys] of Object.entries(effect.keyframes ?? {})) {
    for (let i = 1; i < keys.length; i += 1) {
      if (keys[i].time < keys[i - 1].time) issues.push(`keyframes for ${param} unsorted`);
    }
  }
  return issues;
}
export function evaluateEffect(effect, localTime) {
  const params = structuredClone(effect.params);
  for (const [param, keys] of Object.entries(effect.keyframes ?? {})) {
    if (keys.length) params[param] = new KeyframeTrack(keys).valueAt(localTime);
  }
  return { id: effect.id, type: effect.type, enabled: effect.enabled, params };
}
export function addEffectKeyframe(effect, param, time, value, easing = 'easeInOutQuad') {
  if (!(param in effect.params)) throw new RangeError(`effect ${effect.type} has no param ${param}`);
  const track = new KeyframeTrack(effect.keyframes[param] ?? []);
  track.add(time, value, { easing });
  effect.keyframes[param] = track.toJSON();
  return effect;
}
export function evaluateEffectStack(effects, localTime) {
  const evaluated = (effects ?? []).filter((fx) => fx.enabled).map((fx) => evaluateEffect(fx, localTime));
  const result = {
    opacity: 1,
    transform: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, anchorX: 0.5, anchorY: 0.5 },
    crop: { left: 0, right: 0, top: 0, bottom: 0, feather: 0 },
    filters: [],
    grade: null,
    effects: evaluated,
  };
  for (const fx of evaluated) {
    if (fx.type === 'opacity') result.opacity *= clamp01(fx.params.opacity);
    if (fx.type === 'transform') Object.assign(result.transform, fx.params);
    if (fx.type === 'crop') Object.assign(result.crop, fx.params);
    if (fx.type === 'grade') result.grade = fx.params.grade ? new ColorGrade(fx.params.grade) : null;
    if (fx.type === 'blur' && fx.params.radius > 0) result.filters.push(`blur(${fx.params.radius}px)`);
    if (fx.type === 'sharpen' && fx.params.amount > 0) result.filters.push(`contrast(${1 + fx.params.amount * 0.2})`);
    if (fx.type === 'glow') result.filters.push(`drop-shadow(0 0 ${fx.params.radius}px rgba(255,255,255,${fx.params.intensity}))`);
  }
  if (result.grade) {
    const css = result.grade.toCssFilter();
    if (css !== 'none') result.filters.push(css);
  }
  result.cssFilter = result.filters.length ? result.filters.join(' ') : 'none';
  result.cssTransform = buildCssTransform(result.transform);
  return result;
}
export function buildCssTransform(transform) {
  const scaleX = (transform.scale ?? 1) * (transform.scaleX ?? 1);
  const scaleY = (transform.scale ?? 1) * (transform.scaleY ?? 1);
  const parts = [
    `translate(${transform.x ?? 0}px, ${transform.y ?? 0}px)`,
    `rotate(${transform.rotation ?? 0}deg)`,
    `scale(${scaleX}, ${scaleY})`,
  ];
  return parts.join(' ');
}
export function kenBurnsEffect(duration, options = {}) {
  const fromScale = options.fromScale ?? 1;
  const toScale = options.toScale ?? 1.18;
  const fromX = options.fromX ?? 0;
  const toX = options.toX ?? -24;
  const fromY = options.fromY ?? 0;
  const toY = options.toY ?? 12;
  const effect = createEffect('transform', { scale: fromScale, x: fromX, y: fromY });
  addEffectKeyframe(effect, 'scale', 0, fromScale, 'easeInOutSine');
  addEffectKeyframe(effect, 'scale', duration, toScale, 'linear');
  addEffectKeyframe(effect, 'x', 0, fromX, 'easeInOutSine');
  addEffectKeyframe(effect, 'x', duration, toX, 'linear');
  addEffectKeyframe(effect, 'y', 0, fromY, 'easeInOutSine');
  addEffectKeyframe(effect, 'y', duration, toY, 'linear');
  return effect;
}
export function fadeEffect(duration, fadeIn = 0.5, fadeOut = 0.5) {
  const effect = createEffect('opacity', { opacity: 1 });
  if (fadeIn > 0) {
    addEffectKeyframe(effect, 'opacity', 0, 0, 'easeOutQuad');
    addEffectKeyframe(effect, 'opacity', fadeIn, 1, 'linear');
  }
  if (fadeOut > 0 && duration > fadeOut) {
    addEffectKeyframe(effect, 'opacity', duration - fadeOut, 1, 'easeInQuad');
    addEffectKeyframe(effect, 'opacity', duration, 0, 'linear');
  }
  return effect;
}
export function punchInEffect(at, amount = 0.25, ramp = 0.12) {
  const effect = createEffect('transform', { scale: 1 });
  addEffectKeyframe(effect, 'scale', Math.max(0, at - ramp), 1, 'easeOutCubic');
  addEffectKeyframe(effect, 'scale', at, 1 + amount, 'linear');
  return effect;
}
export const TRANSITION_TYPES = Object.freeze([
  'cut',
  'crossfade',
  'dipBlack',
  'dipWhite',
  'wipeLeft',
  'wipeRight',
  'wipeUp',
  'wipeDown',
  'slideLeft',
  'slideRight',
  'zoomIn',
  'zoomOut',
  'spin',
  'blurDissolve',
  'glitch',
  'iris',
  'pageCurl',
]);
let transitionCounter = 0;
export function createTransition(type = 'crossfade', duration = 0.5, options = {}) {
  if (!TRANSITION_TYPES.includes(type)) throw new RangeError(`unknown transition: ${type}`);
  if (!(duration >= 0)) throw new RangeError('transition duration must not be negative');
  transitionCounter += 1;
  return {
    id: options.id ?? `tr-${transitionCounter}`,
    type,
    duration: type === 'cut' ? 0 : duration,
    easing: options.easing ?? 'easeInOutQuad',
    alignment: options.alignment ?? 'center',
    params: { ...(options.params ?? {}) },
  };
}
export function transitionWindow(cutTime, transition) {
  const duration = transition?.duration ?? 0;
  const alignment = transition?.alignment ?? 'center';
  if (alignment === 'start') return { start: cutTime, end: cutTime + duration, duration };
  if (alignment === 'end') return { start: cutTime - duration, end: cutTime, duration };
  return { start: cutTime - duration / 2, end: cutTime + duration / 2, duration };
}
export function transitionProgress(cutTime, transition, time) {
  const window = transitionWindow(cutTime, transition);
  if (window.duration <= 0) return time >= cutTime ? 1 : 0;
  return clamp01((time - window.start) / window.duration);
}
export function evaluateTransition(transition, progress) {
  const raw = clamp01(progress);
  const t = applyEasing(transition.easing ?? 'linear', raw);
  const outgoing = { opacity: 1, x: 0, y: 0, scale: 1, rotation: 0, blur: 0, clip: null };
  const incoming = { opacity: 1, x: 0, y: 0, scale: 1, rotation: 0, blur: 0, clip: null };
  const type = transition.type;
  if (type === 'cut') {
    outgoing.opacity = raw < 1 ? 1 : 0;
    incoming.opacity = raw < 1 ? 0 : 1;
  } else if (type === 'crossfade') {
    outgoing.opacity = 1 - t;
    incoming.opacity = t;
  } else if (type === 'dipBlack' || type === 'dipWhite') {
    outgoing.opacity = t < 0.5 ? 1 - t * 2 : 0;
    incoming.opacity = t < 0.5 ? 0 : (t - 0.5) * 2;
    outgoing.dip = type === 'dipBlack' ? 'black' : 'white';
    incoming.dip = outgoing.dip;
    outgoing.dipAmount = t < 0.5 ? t * 2 : 1 - (t - 0.5) * 2;
    incoming.dipAmount = outgoing.dipAmount;
  } else if (type.startsWith('wipe')) {
    const direction = type.slice(4).toLowerCase();
    incoming.clip = { direction, amount: t };
    outgoing.clip = { direction, amount: t, inverse: true };
  } else if (type === 'slideLeft') {
    outgoing.x = -100 * t;
    incoming.x = 100 * (1 - t);
  } else if (type === 'slideRight') {
    outgoing.x = 100 * t;
    incoming.x = -100 * (1 - t);
  } else if (type === 'zoomIn') {
    outgoing.scale = 1 + t * 0.6;
    outgoing.opacity = 1 - t;
    incoming.scale = 0.7 + t * 0.3;
    incoming.opacity = t;
  } else if (type === 'zoomOut') {
    outgoing.scale = 1 - t * 0.3;
    outgoing.opacity = 1 - t;
    incoming.scale = 1.5 - t * 0.5;
    incoming.opacity = t;
  } else if (type === 'spin') {
    outgoing.rotation = t * 90;
    outgoing.opacity = 1 - t;
    incoming.rotation = -90 * (1 - t);
    incoming.opacity = t;
  } else if (type === 'blurDissolve') {
    outgoing.opacity = 1 - t;
    outgoing.blur = t * 24;
    incoming.opacity = t;
    incoming.blur = (1 - t) * 24;
  } else if (type === 'glitch') {
    const jitter = Math.sin(raw * 80) * (1 - Math.abs(raw - 0.5) * 2);
    outgoing.opacity = 1 - t;
    outgoing.x = jitter * 18;
    incoming.opacity = t;
    incoming.x = -jitter * 18;
  } else if (type === 'iris') {
    incoming.clip = { direction: 'circle', amount: t };
  } else if (type === 'pageCurl') {
    outgoing.clip = { direction: 'curl', amount: t };
    outgoing.rotation = -t * 12;
    incoming.opacity = t > 0 ? 1 : 0;
  }
  return { progress: raw, eased: t, outgoing, incoming };
}
export function clampTransitionDuration(transition, outgoingAvailable, incomingAvailable) {
  const max = Math.max(0, Math.min(outgoingAvailable, incomingAvailable) * 2);
  return { ...transition, duration: Math.min(transition.duration, max) };
}
export function shakeEffect(duration, intensity = 8, frequency = 12, seed = 1) {
  const effect = createEffect('transform', { x: 0, y: 0 });
  let state = seed >>> 0 || 1;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const steps = Math.max(2, Math.round(duration * frequency));
  for (let i = 0; i <= steps; i += 1) {
    const time = (i / steps) * duration;
    const falloff = 1 - i / steps;
    addEffectKeyframe(effect, 'x', time, (random() * 2 - 1) * intensity * falloff, 'linear');
    addEffectKeyframe(effect, 'y', time, (random() * 2 - 1) * intensity * falloff, 'linear');
  }
  return effect;
}
export function typewriterText(text, localTime, charsPerSecond = 18) {
  const count = clamp(Math.floor(localTime * charsPerSecond), 0, text.length);
  return text.slice(0, count);
}
export function effectPreset(name, duration = 4) {
  if (name === 'kenBurns') return [kenBurnsEffect(duration)];
  if (name === 'fade') return [fadeEffect(duration)];
  if (name === 'cinematic') {
    return [
      kenBurnsEffect(duration, { toScale: 1.08 }),
      createEffect('grade', { grade: ColorGrade.preset('tealOrange').toJSON() }),
      fadeEffect(duration, 0.4, 0.6),
    ];
  }
  if (name === 'vintage') {
    return [
      createEffect('grade', { grade: ColorGrade.preset('vintage').toJSON() }),
      createEffect('noise', { amount: 0.16 }),
    ];
  }
  if (name === 'dreamy') {
    return [
      createEffect('blur', { radius: 1.5 }),
      createEffect('glow', { intensity: 0.45, radius: 18 }),
      createEffect('grade', { grade: ColorGrade.preset('pastel').toJSON() }),
    ];
  }
  throw new RangeError(`unknown effect preset: ${name}`);
}
