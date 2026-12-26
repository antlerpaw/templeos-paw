import { Vec2, clamp, clamp01, easingByName, evaluateBezierSegment, inverseLerp, lerp, repeat } from "./math.mjs";
export class MotionError extends Error {
  constructor(message) {
    super(message);
    this.name = "MotionError";
  }
}
export const SegmentType = Object.freeze({
  Linear: "linear",
  Bezier: "bezier",
  Stepped: "stepped",
  InverseStepped: "inverseStepped",
});
export class Keyframe {
  constructor(time, value, options = {}) {
    this.time = Math.max(0, time);
    this.value = value;
    this.segmentType = options.segmentType || SegmentType.Linear;
    this.control1 = options.control1 ? Vec2.from(options.control1) : null;
    this.control2 = options.control2 ? Vec2.from(options.control2) : null;
    this.easing = options.easing || null;
  }
  toJSON() {
    return {
      time: this.time,
      value: this.value,
      segmentType: this.segmentType,
      control1: this.control1?.toArray() || null,
      control2: this.control2?.toArray() || null,
      easing: this.easing,
    };
  }
}
export class MotionCurve {
  constructor(parameterId, keyframes = [], options = {}) {
    this.parameterId = parameterId;
    this.target = options.target || "parameter";
    this.keyframes = keyframes
      .map((frame) => (frame instanceof Keyframe ? frame : new Keyframe(frame.time, frame.value, frame)))
      .sort((a, b) => a.time - b.time);
    this.blend = options.blend || "overwrite";
  }
  get duration() {
    return this.keyframes.length ? this.keyframes[this.keyframes.length - 1].time : 0;
  }
  addKeyframe(time, value, options = {}) {
    const frame = new Keyframe(time, value, options);
    const existing = this.keyframes.findIndex((item) => Math.abs(item.time - time) < 1e-9);
    if (existing >= 0) this.keyframes[existing] = frame;
    else {
      this.keyframes.push(frame);
      this.keyframes.sort((a, b) => a.time - b.time);
    }
    return frame;
  }
  removeKeyframe(time) {
    const before = this.keyframes.length;
    this.keyframes = this.keyframes.filter((frame) => Math.abs(frame.time - time) > 1e-9);
    return this.keyframes.length !== before;
  }
  bracket(time) {
    if (!this.keyframes.length) return null;
    if (time <= this.keyframes[0].time) return { lower: this.keyframes[0], upper: this.keyframes[0], t: 0 };
    const last = this.keyframes[this.keyframes.length - 1];
    if (time >= last.time) return { lower: last, upper: last, t: 0 };
    for (let i = 0; i < this.keyframes.length - 1; i += 1) {
      const lower = this.keyframes[i];
      const upper = this.keyframes[i + 1];
      if (time >= lower.time && time <= upper.time) {
        return { lower, upper, t: inverseLerp(lower.time, upper.time, time) };
      }
    }
    return { lower: last, upper: last, t: 0 };
  }
  evaluate(time) {
    const bracket = this.bracket(time);
    if (!bracket) return 0;
    const { lower, upper, t } = bracket;
    if (lower === upper) return lower.value;
    const type = upper.segmentType || lower.segmentType;
    if (type === SegmentType.Stepped) return t < 1 ? lower.value : upper.value;
    if (type === SegmentType.InverseStepped) return t <= 0 ? lower.value : upper.value;
    if (type === SegmentType.Bezier) {
      const span = upper.time - lower.time;
      const control1 = upper.control1 || new Vec2(lower.time + span / 3, lower.value);
      const control2 = upper.control2 || new Vec2(lower.time + (span * 2) / 3, upper.value);
      return evaluateBezierSegment(
        new Vec2(lower.time, lower.value),
        control1,
        control2,
        new Vec2(upper.time, upper.value),
        time,
      );
    }
    const eased = upper.easing ? easingByName(upper.easing)(t) : t;
    return lerp(lower.value, upper.value, eased);
  }
  derivative(time, epsilon = 0.001) {
    const before = this.evaluate(Math.max(0, time - epsilon));
    const after = this.evaluate(time + epsilon);
    return (after - before) / (2 * epsilon);
  }
  scaled(factor, offset = 0) {
    return new MotionCurve(
      this.parameterId,
      this.keyframes.map((frame) => ({
        time: frame.time,
        value: frame.value * factor + offset,
        segmentType: frame.segmentType,
        control1: frame.control1 ? [frame.control1.x, frame.control1.y * factor + offset] : null,
        control2: frame.control2 ? [frame.control2.x, frame.control2.y * factor + offset] : null,
        easing: frame.easing,
      })),
      { target: this.target, blend: this.blend },
    );
  }
  toJSON() {
    return {
      parameterId: this.parameterId,
      target: this.target,
      blend: this.blend,
      keyframes: this.keyframes.map((frame) => frame.toJSON()),
    };
  }
}
export function parseCubismCurveSegments(segments) {
  const keyframes = [];
  if (!Array.isArray(segments) || segments.length < 2) return keyframes;
  keyframes.push(new Keyframe(segments[0], segments[1]));
  let i = 2;
  while (i < segments.length) {
    const typeCode = segments[i];
    i += 1;
    if (typeCode === 0) {
      keyframes.push(new Keyframe(segments[i], segments[i + 1], { segmentType: SegmentType.Linear }));
      i += 2;
    } else if (typeCode === 1) {
      const control1 = [segments[i], segments[i + 1]];
      const control2 = [segments[i + 2], segments[i + 3]];
      const endTime = segments[i + 4];
      const endValue = segments[i + 5];
      keyframes.push(new Keyframe(endTime, endValue, { segmentType: SegmentType.Bezier, control1, control2 }));
      i += 6;
    } else if (typeCode === 2) {
      keyframes.push(new Keyframe(segments[i], segments[i + 1], { segmentType: SegmentType.Stepped }));
      i += 2;
    } else if (typeCode === 3) {
      keyframes.push(new Keyframe(segments[i], segments[i + 1], { segmentType: SegmentType.InverseStepped }));
      i += 2;
    } else {
      throw new MotionError(`unknown Cubism segment type ${typeCode}`);
    }
  }
  return keyframes;
}
export class Motion {
  constructor(raw = {}) {
    this.id = raw.id || raw.name || "motion";
    this.group = raw.group || "idle";
    this.duration = raw.duration ?? raw.meta?.duration ?? 0;
    this.loop = Boolean(raw.loop ?? raw.meta?.loop);
    this.fps = raw.fps ?? raw.meta?.fps ?? 30;
    this.fadeIn = raw.fadeIn ?? raw.fadeInTime ?? 0.3;
    this.fadeOut = raw.fadeOut ?? raw.fadeOutTime ?? 0.3;
    this.curves = (raw.curves || []).map((curve) =>
      curve instanceof MotionCurve
        ? curve
        : new MotionCurve(curve.parameterId || curve.id, curve.keyframes || [], curve),
    );
    if (this.duration <= 0) {
      this.duration = Math.max(0, ...this.curves.map((curve) => curve.duration));
    }
    this.events = (raw.events || []).map((event) => ({
      time: event.time,
      name: event.name || event.value || "event",
      value: event.value ?? null,
    }));
  }
  curveFor(parameterId) {
    return this.curves.find((curve) => curve.parameterId === parameterId) || null;
  }
  evaluate(time) {
    const result = {};
    const localTime = this.loop && this.duration > 0 ? repeat(time, this.duration) : clamp(time, 0, this.duration);
    for (const curve of this.curves) result[curve.parameterId] = curve.evaluate(localTime);
    return result;
  }
  fadeWeight(elapsed, remaining = Infinity) {
    const inWeight = this.fadeIn <= 0 ? 1 : clamp01(elapsed / this.fadeIn);
    const outWeight = this.fadeOut <= 0 || !Number.isFinite(remaining) ? 1 : clamp01(remaining / this.fadeOut);
    return Math.min(inWeight, outWeight);
  }
  applyTo(store, time, weight = 1) {
    const values = this.evaluate(time);
    for (const curve of this.curves) {
      if (!store.has(curve.parameterId)) continue;
      store.applyBlend(curve.parameterId, values[curve.parameterId], curve.blend, weight);
    }
    return values;
  }
  eventsBetween(start, end) {
    if (end < start) {
      return this.events.filter((event) => event.time >= start || event.time < end);
    }
    return this.events.filter((event) => event.time >= start && event.time < end);
  }
  static fromCubismJson(json, id = "motion") {
    const meta = json?.Meta || json?.meta || {};
    const curves = (json?.Curves || json?.curves || []).map((curve) => {
      const keyframes = curve.Segments ? parseCubismCurveSegments(curve.Segments) : curve.keyframes || [];
      return new MotionCurve(curve.Id || curve.id, keyframes, {
        target: (curve.Target || "Parameter").toLowerCase(),
      });
    });
    return new Motion({
      id,
      duration: meta.Duration ?? meta.duration,
      loop: meta.Loop ?? meta.loop,
      fps: meta.Fps ?? meta.fps,
      fadeIn: meta.FadeInTime ?? meta.fadeInTime,
      fadeOut: meta.FadeOutTime ?? meta.fadeOutTime,
      curves,
      events: (json?.UserData || []).map((item) => ({ time: item.Time, name: item.Value })),
    });
  }
  toJSON() {
    return {
      id: this.id,
      group: this.group,
      duration: this.duration,
      loop: this.loop,
      fps: this.fps,
      fadeIn: this.fadeIn,
      fadeOut: this.fadeOut,
      curves: this.curves.map((curve) => curve.toJSON()),
      events: this.events,
    };
  }
}
export class MotionPlayer {
  constructor(motions = []) {
    this.motions = new Map();
    for (const motion of motions) this.register(motion);
    this.active = [];
    this.listeners = new Set();
    this.time = 0;
  }
  register(motion) {
    const item = motion instanceof Motion ? motion : new Motion(motion);
    this.motions.set(item.id, item);
    return item;
  }
  has(id) {
    return this.motions.has(id);
  }
  ids() {
    return [...this.motions.keys()];
  }
  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event) {
    for (const listener of [...this.listeners]) listener(event);
  }
  play(id, options = {}) {
    const motion = this.motions.get(id);
    if (!motion) throw new MotionError(`unknown motion: ${id}`);
    const priority = options.priority ?? 1;
    const existing = this.active.find((entry) => entry.motion.id === id);
    if (existing && !options.restart) return existing;
    if (options.interrupt) this.active = this.active.filter((entry) => entry.priority < priority);
    const entry = {
      motion,
      elapsed: 0,
      priority,
      loop: options.loop ?? motion.loop,
      weight: options.weight ?? 1,
      speed: options.speed ?? 1,
      previousTime: 0,
      finished: false,
    };
    this.active.push(entry);
    this.active.sort((a, b) => a.priority - b.priority);
    this.emit({ type: "motionStart", motionId: id });
    return entry;
  }
  stop(id = null) {
    if (id === null) {
      const stopped = this.active.map((entry) => entry.motion.id);
      this.active = [];
      return stopped;
    }
    const before = this.active.length;
    this.active = this.active.filter((entry) => entry.motion.id !== id);
    return before !== this.active.length;
  }
  isPlaying(id = null) {
    return id === null ? this.active.length > 0 : this.active.some((entry) => entry.motion.id === id);
  }
  update(dt, store) {
    this.time += dt;
    const finished = [];
    for (const entry of this.active) {
      const previous = entry.elapsed;
      entry.elapsed += dt * entry.speed;
      const duration = entry.motion.duration;
      let localPrevious = previous;
      let localCurrent = entry.elapsed;
      if (entry.loop && duration > 0) {
        localPrevious = repeat(previous, duration);
        localCurrent = repeat(entry.elapsed, duration);
      }
      for (const event of entry.motion.eventsBetween(localPrevious, localCurrent)) {
        this.emit({ type: "motionEvent", motionId: entry.motion.id, name: event.name, value: event.value });
      }
      const remaining = entry.loop ? Infinity : duration - entry.elapsed;
      const fade = entry.motion.fadeWeight(entry.elapsed, remaining);
      entry.motion.applyTo(store, entry.elapsed, entry.weight * fade);
      if (!entry.loop && entry.elapsed >= duration) finished.push(entry);
    }
    for (const entry of finished) {
      entry.finished = true;
      this.emit({ type: "motionFinish", motionId: entry.motion.id });
    }
    this.active = this.active.filter((entry) => !finished.includes(entry));
    return finished.map((entry) => entry.motion.id);
  }
  activeIds() {
    return this.active.map((entry) => entry.motion.id);
  }
}
export class Expression {
  constructor(raw = {}) {
    this.id = raw.id || raw.name || "expression";
    this.fadeIn = raw.fadeIn ?? raw.fadeInTime ?? 0.4;
    this.fadeOut = raw.fadeOut ?? raw.fadeOutTime ?? 0.4;
    this.parameters = (raw.parameters || raw.Parameters || []).map((item) => ({
      id: item.id || item.Id,
      value: item.value ?? item.Value ?? 0,
      blend: (item.blend || item.Blend || "add").toLowerCase(),
    }));
  }
  applyTo(store, weight = 1) {
    store.applyOffsets(this.parameters, weight);
    return this;
  }
  static fromCubismJson(json, id = "expression") {
    return new Expression({
      id,
      fadeIn: json?.FadeInTime ?? json?.fadeInTime,
      fadeOut: json?.FadeOutTime ?? json?.fadeOutTime,
      parameters: json?.Parameters || json?.parameters || [],
    });
  }
  toJSON() {
    return { id: this.id, fadeIn: this.fadeIn, fadeOut: this.fadeOut, parameters: this.parameters };
  }
}
export class ExpressionManager {
  constructor(expressions = []) {
    this.expressions = new Map();
    for (const expression of expressions) this.register(expression);
    this.current = null;
    this.previous = null;
    this.elapsed = 0;
    this.weight = 0;
  }
  register(expression) {
    const item = expression instanceof Expression ? expression : new Expression(expression);
    this.expressions.set(item.id, item);
    return item;
  }
  ids() {
    return [...this.expressions.keys()];
  }
  set(id) {
    if (id !== null && !this.expressions.has(id)) throw new MotionError(`unknown expression: ${id}`);
    if (this.current?.id === id) return this.current;
    this.previous = this.current;
    this.current = id === null ? null : this.expressions.get(id);
    this.elapsed = 0;
    return this.current;
  }
  clear() {
    return this.set(null);
  }
  currentId() {
    return this.current?.id || null;
  }
  update(dt, store) {
    this.elapsed += dt;
    const fadeDuration = this.current?.fadeIn || this.previous?.fadeOut || 0.4;
    this.weight = fadeDuration <= 0 ? 1 : clamp01(this.elapsed / fadeDuration);
    if (this.previous && this.weight < 1) this.previous.applyTo(store, 1 - this.weight);
    if (this.current) this.current.applyTo(store, this.weight);
    if (this.weight >= 1) this.previous = null;
    return this.weight;
  }
}
export function createIdleMotion(id = "idle") {
  return new Motion({
    id,
    group: "idle",
    duration: 4,
    loop: true,
    fadeIn: 0.5,
    fadeOut: 0.5,
    curves: [
      {
        parameterId: "ParamAngleX",
        keyframes: [
          { time: 0, value: -4 },
          { time: 1, value: 3, segmentType: "bezier", control1: [0.3, -4], control2: [0.7, 3] },
          { time: 2, value: 5 },
          { time: 3, value: -2, segmentType: "bezier", control1: [2.3, 5], control2: [2.7, -2] },
          { time: 4, value: -4 },
        ],
      },
      {
        parameterId: "ParamAngleZ",
        keyframes: [
          { time: 0, value: 1.5 },
          { time: 2, value: -1.5, easing: "easeInOutSine" },
          { time: 4, value: 1.5, easing: "easeInOutSine" },
        ],
      },
      {
        parameterId: "ParamBodyAngleX",
        keyframes: [
          { time: 0, value: -1 },
          { time: 2, value: 1 },
          { time: 4, value: -1 },
        ],
      },
    ],
  });
}
export function createTapMotion(id = "tap") {
  return new Motion({
    id,
    group: "tap",
    duration: 0.9,
    loop: false,
    fadeIn: 0.08,
    fadeOut: 0.2,
    events: [{ time: 0.25, name: "bouncePeak" }],
    curves: [
      {
        parameterId: "ParamAngleZ",
        keyframes: [
          { time: 0, value: 0 },
          { time: 0.25, value: 9, easing: "easeOutBack" },
          { time: 0.55, value: -5 },
          { time: 0.9, value: 0 },
        ],
      },
      {
        parameterId: "ParamEyeLSmile",
        keyframes: [
          { time: 0, value: 0 },
          { time: 0.2, value: 1 },
          { time: 0.7, value: 1 },
          { time: 0.9, value: 0 },
        ],
      },
      {
        parameterId: "ParamEyeRSmile",
        keyframes: [
          { time: 0, value: 0 },
          { time: 0.2, value: 1 },
          { time: 0.7, value: 1 },
          { time: 0.9, value: 0 },
        ],
      },
    ],
  });
}
