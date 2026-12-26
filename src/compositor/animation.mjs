import { clamp, lerp } from "./geometry.mjs";
export const Easing = Object.freeze({
  linear: (t) => t,
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => 1 - (1 - t) * (1 - t),
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2),
  easeInCubic: (t) => t * t * t,
  easeOutCubic: (t) => 1 - ((1 - t) ** 3),
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2),
  easeInQuart: (t) => t ** 4,
  easeOutQuart: (t) => 1 - ((1 - t) ** 4),
  easeInOutQuart: (t) => (t < 0.5 ? 8 * (t ** 4) : 1 - ((-2 * t + 2) ** 4) / 2),
  easeInQuint: (t) => t ** 5,
  easeOutQuint: (t) => 1 - ((1 - t) ** 5),
  easeInOutQuint: (t) => (t < 0.5 ? 16 * (t ** 5) : 1 - ((-2 * t + 2) ** 5) / 2),
  easeInSine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  easeOutSine: (t) => Math.sin((t * Math.PI) / 2),
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  easeInExpo: (t) => (t === 0 ? 0 : 2 ** (10 * t - 10)),
  easeOutExpo: (t) => (t === 1 ? 1 : 1 - 2 ** (-10 * t)),
  easeInOutExpo: (t) => {
    if (t === 0 || t === 1) return t;
    return t < 0.5 ? (2 ** (20 * t - 10)) / 2 : (2 - 2 ** (-20 * t + 10)) / 2;
  },
  easeInCirc: (t) => 1 - Math.sqrt(1 - t * t),
  easeOutCirc: (t) => Math.sqrt(1 - ((t - 1) ** 2)),
  easeInOutCirc: (t) => (t < 0.5
    ? (1 - Math.sqrt(1 - (2 * t) ** 2)) / 2
    : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2),
  easeInBack: (t) => {
    const c = 1.70158;
    return (c + 1) * t * t * t - c * t * t;
  },
  easeOutBack: (t) => {
    const c = 1.70158;
    return 1 + (c + 1) * ((t - 1) ** 3) + c * ((t - 1) ** 2);
  },
  easeInOutBack: (t) => {
    const c = 1.70158 * 1.525;
    return t < 0.5
      ? (((2 * t) ** 2) * ((c + 1) * 2 * t - c)) / 2
      : (((2 * t - 2) ** 2) * ((c + 1) * (t * 2 - 2) + c) + 2) / 2;
  },
  easeOutElastic: (t) => {
    if (t === 0 || t === 1) return t;
    const c = (2 * Math.PI) / 3;
    return (2 ** (-10 * t)) * Math.sin((t * 10 - 0.75) * c) + 1;
  },
  easeInElastic: (t) => {
    if (t === 0 || t === 1) return t;
    const c = (2 * Math.PI) / 3;
    return -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * c);
  },
  easeOutBounce: (t) => {
    const n = 7.5625;
    const d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
  easeInBounce: (t) => 1 - Easing.easeOutBounce(1 - t),
  easeInOutBounce: (t) => (t < 0.5
    ? (1 - Easing.easeOutBounce(1 - 2 * t)) / 2
    : (1 + Easing.easeOutBounce(2 * t - 1)) / 2),
  smoothstep: (t) => t * t * (3 - 2 * t),
  smootherstep: (t) => t * t * t * (t * (t * 6 - 15) + 10),
});
export function cubicBezier(x1, y1, x2, y2) {
  const sampleX = (t) => {
    const inv = 1 - t;
    return 3 * inv * inv * t * x1 + 3 * inv * t * t * x2 + t * t * t;
  };
  const sampleY = (t) => {
    const inv = 1 - t;
    return 3 * inv * inv * t * y1 + 3 * inv * t * t * y2 + t * t * t;
  };
  const sampleDerivativeX = (t) => {
    const inv = 1 - t;
    return 3 * inv * inv * x1 + 6 * inv * t * (x2 - x1) + 3 * t * t * (1 - x2);
  };
  return (x) => {
    const target = clamp(x, 0, 1);
    let t = target;
    for (let i = 0; i < 8; i++) {
      const error = sampleX(t) - target;
      if (Math.abs(error) < 1e-6) break;
      const derivative = sampleDerivativeX(t);
      if (Math.abs(derivative) < 1e-6) break;
      t -= error / derivative;
    }
    if (t < 0 || t > 1 || Math.abs(sampleX(t) - target) > 1e-3) {
      let lo = 0;
      let hi = 1;
      t = target;
      for (let i = 0; i < 32; i++) {
        if (sampleX(t) < target) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
    }
    return sampleY(clamp(t, 0, 1));
  };
}
export const CSS_EASINGS = Object.freeze({
  ease: cubicBezier(0.25, 0.1, 0.25, 1),
  easeIn: cubicBezier(0.42, 0, 1, 1),
  easeOut: cubicBezier(0, 0, 0.58, 1),
  easeInOut: cubicBezier(0.42, 0, 0.58, 1),
  material: cubicBezier(0.2, 0, 0, 1),
  materialEmphasized: cubicBezier(0.05, 0.7, 0.1, 1),
});
export function resolveEasing(easing) {
  if (typeof easing === "function") return easing;
  if (typeof easing === "string") {
    if (Easing[easing]) return Easing[easing];
    if (CSS_EASINGS[easing]) return CSS_EASINGS[easing];
    throw new RangeError(`unknown easing ${easing}`);
  }
  return Easing.easeOutCubic;
}
export class Spring {
  constructor(options = {}) {
    this.value = options.value ?? 0;
    this.target = options.target ?? this.value;
    this.velocity = options.velocity ?? 0;
    this.stiffness = options.stiffness ?? 170;
    this.damping = options.damping ?? 26;
    this.mass = options.mass ?? 1;
    this.precision = options.precision ?? 0.001;
  }
  setTarget(target, velocity = null) {
    this.target = target;
    if (velocity !== null) this.velocity = velocity;
    return this;
  }
  jump(value) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    return this;
  }
  isAtRest() {
    return Math.abs(this.value - this.target) < this.precision
      && Math.abs(this.velocity) < this.precision;
  }
  step(dtSeconds) {
    const dt = clamp(dtSeconds, 0, 0.064);
    if (dt === 0) return this.value;
    const substeps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      const displacement = this.value - this.target;
      const springForce = -this.stiffness * displacement;
      const dampingForce = -this.damping * this.velocity;
      const acceleration = (springForce + dampingForce) / this.mass;
      this.velocity += acceleration * h;
      this.value += this.velocity * h;
    }
    if (this.isAtRest()) {
      this.value = this.target;
      this.velocity = 0;
    }
    return this.value;
  }
  dampingRatio() {
    return this.damping / (2 * Math.sqrt(this.stiffness * this.mass));
  }
  naturalFrequency() {
    return Math.sqrt(this.stiffness / this.mass) / (2 * Math.PI);
  }
}
export class Spring2D {
  constructor(x = 0, y = 0, options = {}) {
    this.x = new Spring({ ...options, value: x, target: x });
    this.y = new Spring({ ...options, value: y, target: y });
  }
  setTarget(x, y) {
    this.x.setTarget(x);
    this.y.setTarget(y);
    return this;
  }
  jump(x, y) {
    this.x.jump(x);
    this.y.jump(y);
    return this;
  }
  step(dt) {
    return { x: this.x.step(dt), y: this.y.step(dt) };
  }
  isAtRest() {
    return this.x.isAtRest() && this.y.isAtRest();
  }
  value() {
    return { x: this.x.value, y: this.y.value };
  }
}
export class SpringRect {
  constructor(rect, options = {}) {
    this.x = new Spring({ ...options, value: rect.x, target: rect.x });
    this.y = new Spring({ ...options, value: rect.y, target: rect.y });
    this.width = new Spring({ ...options, value: rect.width, target: rect.width });
    this.height = new Spring({ ...options, value: rect.height, target: rect.height });
  }
  setTarget(rect) {
    this.x.setTarget(rect.x);
    this.y.setTarget(rect.y);
    this.width.setTarget(rect.width);
    this.height.setTarget(rect.height);
    return this;
  }
  jump(rect) {
    this.x.jump(rect.x);
    this.y.jump(rect.y);
    this.width.jump(rect.width);
    this.height.jump(rect.height);
    return this;
  }
  step(dt) {
    return {
      x: this.x.step(dt),
      y: this.y.step(dt),
      width: Math.max(0, this.width.step(dt)),
      height: Math.max(0, this.height.step(dt)),
    };
  }
  isAtRest() {
    return this.x.isAtRest() && this.y.isAtRest()
      && this.width.isAtRest() && this.height.isAtRest();
  }
  value() {
    return {
      x: this.x.value,
      y: this.y.value,
      width: Math.max(0, this.width.value),
      height: Math.max(0, this.height.value),
    };
  }
}
let nextAnimationId = 1;
export class Tween {
  constructor(options = {}) {
    this.id = nextAnimationId++;
    this.from = options.from ?? 0;
    this.to = options.to ?? 1;
    this.durationMs = options.durationMs ?? options.duration ?? 300;
    this.delayMs = options.delayMs ?? options.delay ?? 0;
    this.easing = resolveEasing(options.easing ?? "easeOutCubic");
    this.onUpdate = options.onUpdate ?? null;
    this.onComplete = options.onComplete ?? null;
    this.onCancel = options.onCancel ?? null;
    this.repeat = options.repeat ?? 0;
    this.yoyo = options.yoyo ?? false;
    this.elapsedMs = 0;
    this.iteration = 0;
    this.playing = false;
    this.finished = false;
    this.cancelled = false;
    this.value = this.from;
    this.tag = options.tag ?? null;
  }
  start() {
    this.playing = true;
    this.finished = false;
    this.cancelled = false;
    return this;
  }
  pause() {
    this.playing = false;
    return this;
  }
  resume() {
    if (!this.finished && !this.cancelled) this.playing = true;
    return this;
  }
  cancel() {
    if (this.finished || this.cancelled) return this;
    this.cancelled = true;
    this.playing = false;
    if (this.onCancel) this.onCancel(this.value, this);
    return this;
  }
  finish() {
    this.value = this.to;
    this.finished = true;
    this.playing = false;
    if (this.onUpdate) this.onUpdate(this.value, 1, this);
    if (this.onComplete) this.onComplete(this);
    return this;
  }
  progress() {
    if (this.durationMs <= 0) return 1;
    const local = this.elapsedMs - this.delayMs;
    return clamp(local / this.durationMs, 0, 1);
  }
  step(dtMs) {
    if (!this.playing || this.finished || this.cancelled) return this.value;
    this.elapsedMs += Math.max(0, dtMs);
    if (this.elapsedMs < this.delayMs) return this.value;
    let t = this.progress();
    const reversed = this.yoyo && this.iteration % 2 === 1;
    const eased = this.easing(reversed ? 1 - t : t);
    this.value = lerp(this.from, this.to, eased);
    if (this.onUpdate) this.onUpdate(this.value, t, this);
    if (t >= 1) {
      const totalIterations = this.repeat === Infinity ? Infinity : this.repeat + 1;
      if (this.iteration + 1 < totalIterations) {
        this.iteration++;
        this.elapsedMs = this.delayMs;
        t = 0;
      } else {
        this.finished = true;
        this.playing = false;
        this.value = reversed ? this.from : this.to;
        if (this.onComplete) this.onComplete(this);
      }
    }
    return this.value;
  }
}
export class KeyframeTrack {
  constructor(keyframes = [], options = {}) {
    this.keyframes = [];
    for (const frame of keyframes) this.add(frame.at, frame.value, frame.easing);
    this.durationMs = options.durationMs ?? 1000;
    this.easing = resolveEasing(options.easing ?? "linear");
  }
  add(at, value, easing = null) {
    this.keyframes.push({
      at: clamp(at, 0, 1),
      value,
      easing: easing ? resolveEasing(easing) : null,
    });
    this.keyframes.sort((a, b) => a.at - b.at);
    return this;
  }
  sample(t) {
    if (this.keyframes.length === 0) return 0;
    const k = clamp(t, 0, 1);
    if (k <= this.keyframes[0].at) return this.keyframes[0].value;
    const last = this.keyframes[this.keyframes.length - 1];
    if (k >= last.at) return last.value;
    for (let i = 1; i < this.keyframes.length; i++) {
      const prev = this.keyframes[i - 1];
      const next = this.keyframes[i];
      if (k <= next.at) {
        const local = (k - prev.at) / Math.max(1e-9, next.at - prev.at);
        const easing = prev.easing ?? this.easing;
        return lerp(prev.value, next.value, easing(local));
      }
    }
    return last.value;
  }
  sampleAtTime(ms) {
    return this.sample(this.durationMs <= 0 ? 1 : ms / this.durationMs);
  }
}
export class Animator {
  constructor() {
    this.tweens = new Map();
    this.springs = new Set();
    this.timeMs = 0;
    this.frameCount = 0;
  }
  add(tween) {
    tween.start();
    this.tweens.set(tween.id, tween);
    return tween;
  }
  tween(options) {
    return this.add(new Tween(options));
  }
  addSpring(spring) {
    this.springs.add(spring);
    return spring;
  }
  removeSpring(spring) {
    return this.springs.delete(spring);
  }
  cancelByTag(tag) {
    let count = 0;
    for (const tween of [...this.tweens.values()]) {
      if (tween.tag === tag) {
        tween.cancel();
        this.tweens.delete(tween.id);
        count++;
      }
    }
    return count;
  }
  cancelAll() {
    for (const tween of this.tweens.values()) tween.cancel();
    this.tweens.clear();
  }
  hasActive() {
    if (this.tweens.size > 0) return true;
    for (const spring of this.springs) {
      if (typeof spring.isAtRest === "function" && !spring.isAtRest()) return true;
    }
    return false;
  }
  activeCount() {
    let count = this.tweens.size;
    for (const spring of this.springs) {
      if (!spring.isAtRest()) count++;
    }
    return count;
  }
  step(dtMs) {
    this.timeMs += dtMs;
    this.frameCount++;
    for (const tween of [...this.tweens.values()]) {
      tween.step(dtMs);
      if (tween.finished || tween.cancelled) this.tweens.delete(tween.id);
    }
    const dtSeconds = dtMs / 1000;
    for (const spring of this.springs) spring.step(dtSeconds);
    return this.hasActive();
  }
  stepUntilIdle(maxMs = 10000, stepMs = 16.666) {
    let elapsed = 0;
    while (this.hasActive() && elapsed < maxMs) {
      this.step(stepMs);
      elapsed += stepMs;
    }
    return elapsed;
  }
}
export function interpolateRect(from, to, t, easing = "easeOutCubic") {
  const k = resolveEasing(easing)(clamp(t, 0, 1));
  return {
    x: lerp(from.x, to.x, k),
    y: lerp(from.y, to.y, k),
    width: lerp(from.width, to.width, k),
    height: lerp(from.height, to.height, k),
  };
}
export function interpolatePoint(from, to, t, easing = "easeOutCubic") {
  const k = resolveEasing(easing)(clamp(t, 0, 1));
  return { x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k) };
}
export function decay(value, target, lambda, dtSeconds) {
  const factor = 1 - Math.exp(-lambda * Math.max(0, dtSeconds));
  return lerp(value, target, factor);
}
export class VelocityTracker {
  constructor(maxSamples = 12) {
    this.samples = [];
    this.maxSamples = maxSamples;
  }
  add(x, y, timeMs) {
    this.samples.push({ x, y, timeMs });
    while (this.samples.length > this.maxSamples) this.samples.shift();
    return this;
  }
  clear() {
    this.samples.length = 0;
  }
  velocity(windowMs = 100) {
    if (this.samples.length < 2) return { x: 0, y: 0 };
    const last = this.samples[this.samples.length - 1];
    let first = this.samples[0];
    for (const sample of this.samples) {
      if (last.timeMs - sample.timeMs <= windowMs) {
        first = sample;
        break;
      }
    }
    const dt = (last.timeMs - first.timeMs) / 1000;
    if (dt <= 0) return { x: 0, y: 0 };
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  }
  speed(windowMs = 100) {
    const v = this.velocity(windowMs);
    return Math.hypot(v.x, v.y);
  }
}
