export const TAU = Math.PI * 2;
export function clamp(value, min, max) {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, value) {
  if (a === b) {
    return 0;
  }
  return clamp01((value - a) / (b - a));
}
export function remap(value, inMin, inMax, outMin, outMax) {
  return lerp(outMin, outMax, inverseLerp(inMin, inMax, value));
}
export function sign(value) {
  if (value > 0) {
    return 1;
  }
  if (value < 0) {
    return -1;
  }
  return 0;
}
export function approach(value, target, maxDelta) {
  if (value < target) {
    return Math.min(value + Math.abs(maxDelta), target);
  }
  return Math.max(value - Math.abs(maxDelta), target);
}
export function damp(current, target, smoothing, dt) {
  const factor = 1 - Math.exp(-smoothing * dt);
  return lerp(current, target, factor);
}
export function wrap(value, min, max) {
  const span = max - min;
  if (span <= 0) {
    throw new RangeError("wrap requires max greater than min");
  }
  let result = (value - min) % span;
  if (result < 0) {
    result += span;
  }
  return min + result;
}
export function pingPong(value, length) {
  if (length <= 0) {
    throw new RangeError("pingPong requires a positive length");
  }
  const cycle = wrap(value, 0, length * 2);
  return cycle <= length ? cycle : length * 2 - cycle;
}
export function distance(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}
export function distanceSquared(x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return dx * dx + dy * dy;
}
export function angleLerp(a, b, t) {
  let delta = (b - a) % TAU;
  if (delta > Math.PI) {
    delta -= TAU;
  }
  if (delta < -Math.PI) {
    delta += TAU;
  }
  return a + delta * t;
}
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  static from(value) {
    if (value instanceof Vec2) {
      return value.clone();
    }
    return new Vec2(value?.x ?? 0, value?.y ?? 0);
  }
  clone() {
    return new Vec2(this.x, this.y);
  }
  set(x, y) {
    this.x = x;
    this.y = y;
    return this;
  }
  add(other) {
    return new Vec2(this.x + other.x, this.y + other.y);
  }
  subtract(other) {
    return new Vec2(this.x - other.x, this.y - other.y);
  }
  scale(factor) {
    return new Vec2(this.x * factor, this.y * factor);
  }
  dot(other) {
    return this.x * other.x + this.y * other.y;
  }
  length() {
    return Math.hypot(this.x, this.y);
  }
  lengthSquared() {
    return this.x * this.x + this.y * this.y;
  }
  normalized() {
    const length = this.length();
    if (length === 0) {
      return new Vec2(0, 0);
    }
    return new Vec2(this.x / length, this.y / length);
  }
  perpendicular() {
    return new Vec2(-this.y, this.x);
  }
  rotated(angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return new Vec2(this.x * cos - this.y * sin, this.x * sin + this.y * cos);
  }
  lerpTo(other, t) {
    return new Vec2(lerp(this.x, other.x, t), lerp(this.y, other.y, t));
  }
  moveTowards(target, maxDelta) {
    const delta = target.subtract(this);
    const length = delta.length();
    if (length <= maxDelta || length === 0) {
      return target.clone();
    }
    return this.add(delta.scale(maxDelta / length));
  }
  equals(other, epsilon = 0.000001) {
    return Math.abs(this.x - other.x) <= epsilon && Math.abs(this.y - other.y) <= epsilon;
  }
  toJSON() {
    return { x: this.x, y: this.y };
  }
}
export function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
export function rectIntersection(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  if (right <= x || bottom <= y) {
    return null;
  }
  return { x, y, w: right - x, h: bottom - y };
}
export function rectContainsPoint(rect, x, y) {
  return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}
export function expandRect(rect, amountX, amountY = amountX) {
  return {
    x: rect.x - amountX,
    y: rect.y - amountY,
    w: rect.w + amountX * 2,
    h: rect.h + amountY * 2,
  };
}
export function rectCenter(rect) {
  return new Vec2(rect.x + rect.w / 2, rect.y + rect.h / 2);
}
export function sweptRect(from, to) {
  const x = Math.min(from.x, to.x);
  const y = Math.min(from.y, to.y);
  const right = Math.max(from.x + from.w, to.x + to.w);
  const bottom = Math.max(from.y + from.h, to.y + to.h);
  return { x, y, w: right - x, h: bottom - y };
}
export const Easing = Object.freeze({
  linear: (t) => t,
  quadIn: (t) => t * t,
  quadOut: (t) => 1 - (1 - t) * (1 - t),
  quadInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  cubicIn: (t) => t * t * t,
  cubicOut: (t) => 1 - Math.pow(1 - t, 3),
  cubicInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  sineIn: (t) => 1 - Math.cos((t * Math.PI) / 2),
  sineOut: (t) => Math.sin((t * Math.PI) / 2),
  sineInOut: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  backOut: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  bounceOut: (t) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (t < 1 / d1) {
      return n1 * t * t;
    }
    if (t < 2 / d1) {
      return n1 * Math.pow(t - 1.5 / d1, 2) + 0.75;
    }
    if (t < 2.5 / d1) {
      return n1 * Math.pow(t - 2.25 / d1, 2) + 0.9375;
    }
    return n1 * Math.pow(t - 2.625 / d1, 2) + 0.984375;
  },
  elasticOut: (t) => {
    if (t === 0 || t === 1) {
      return t;
    }
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  },
});
export function ease(name, t) {
  const fn = Easing[name];
  if (!fn) {
    throw new RangeError(`unknown easing: ${name}`);
  }
  return fn(clamp01(t));
}
export function roundTo(value, places = 2) {
  const factor = Math.pow(10, places);
  return Math.round(value * factor) / factor;
}
export function formatClock(seconds, options = {}) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const wholeSeconds = Math.floor(safe % 60);
  const millis = Math.floor((safe - Math.floor(safe)) * 1000);
  const base = `${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}`;
  if (options.millis) {
    return `${base}.${String(millis).padStart(3, "0")}`;
  }
  if (options.centis) {
    return `${base}.${String(Math.floor(millis / 10)).padStart(2, "0")}`;
  }
  return base;
}
export function quadraticBezier(p0, p1, p2, t) {
  const inverse = 1 - t;
  return new Vec2(
    inverse * inverse * p0.x + 2 * inverse * t * p1.x + t * t * p2.x,
    inverse * inverse * p0.y + 2 * inverse * t * p1.y + t * t * p2.y,
  );
}
export function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const axis = (a, b, c, d) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return new Vec2(axis(p0.x, p1.x, p2.x, p3.x), axis(p0.y, p1.y, p2.y, p3.y));
}
