export const TAU = Math.PI * 2;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export function clamp01(v) {
  return clamp(v, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, v) {
  if (a === b) return 0;
  return clamp01((v - a) / (b - a));
}
export function remap(v, a0, a1, b0, b1) {
  return lerp(b0, b1, inverseLerp(a0, a1, v));
}
export function sign(v) {
  if (v > 0) return 1;
  if (v < 0) return -1;
  return 0;
}
export function approx(a, b, eps = 1e-9) {
  return Math.abs(a - b) <= eps;
}
export function wrapAngle(a) {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  if (r < -Math.PI) r += TAU;
  return r;
}
export function angleLerp(a, b, t) {
  return a + wrapAngle(b - a) * t;
}
export function moveToward(v, target, maxDelta) {
  const d = target - v;
  if (Math.abs(d) <= maxDelta) return target;
  return v + sign(d) * maxDelta;
}
export function smoothDamp(cur, target, vel, smoothTime, dt, maxSpeed = Infinity) {
  const omega = 2 / Math.max(0.0001, smoothTime);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  let change = cur - target;
  const maxChange = maxSpeed * smoothTime;
  change = clamp(change, -maxChange, maxChange);
  const temp = (vel.value + omega * change) * dt;
  vel.value = (vel.value - omega * temp) * exp;
  let out = target + (change + temp) * exp;
  if ((target - cur > 0) === (out > target)) {
    out = target;
    vel.value = 0;
  }
  return out;
}
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  static zero() { return new Vec2(0, 0); }
  static one() { return new Vec2(1, 1); }
  static fromAngle(a, len = 1) { return new Vec2(Math.cos(a) * len, Math.sin(a) * len); }
  clone() { return new Vec2(this.x, this.y); }
  set(x, y) { this.x = x; this.y = y; return this; }
  copy(v) { this.x = v.x; this.y = v.y; return this; }
  add(v) { return new Vec2(this.x + v.x, this.y + v.y); }
  addScaled(v, s) { return new Vec2(this.x + v.x * s, this.y + v.y * s); }
  sub(v) { return new Vec2(this.x - v.x, this.y - v.y); }
  scale(s) { return new Vec2(this.x * s, this.y * s); }
  mul(v) { return new Vec2(this.x * v.x, this.y * v.y); }
  div(v) { return new Vec2(this.x / v.x, this.y / v.y); }
  negate() { return new Vec2(-this.x, -this.y); }
  dot(v) { return this.x * v.x + this.y * v.y; }
  cross(v) { return this.x * v.y - this.y * v.x; }
  lengthSq() { return this.x * this.x + this.y * this.y; }
  length() { return Math.sqrt(this.lengthSq()); }
  distanceSq(v) { const dx = this.x - v.x; const dy = this.y - v.y; return dx * dx + dy * dy; }
  distance(v) { return Math.sqrt(this.distanceSq(v)); }
  normalized() {
    const l = this.length();
    if (l === 0) return Vec2.zero();
    return this.scale(1 / l);
  }
  clampLength(max) {
    const l = this.length();
    if (l <= max || l === 0) return this.clone();
    return this.scale(max / l);
  }
  angle() { return Math.atan2(this.y, this.x); }
  rotate(a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new Vec2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  perpendicular() { return new Vec2(-this.y, this.x); }
  reflect(n) {
    const d = 2 * this.dot(n);
    return new Vec2(this.x - d * n.x, this.y - d * n.y);
  }
  projectOnto(v) {
    const d = v.lengthSq();
    if (d === 0) return Vec2.zero();
    return v.scale(this.dot(v) / d);
  }
  lerp(v, t) { return new Vec2(lerp(this.x, v.x, t), lerp(this.y, v.y, t)); }
  moveToward(v, maxDelta) {
    const d = v.sub(this);
    const l = d.length();
    if (l <= maxDelta || l === 0) return v.clone();
    return this.add(d.scale(maxDelta / l));
  }
  equals(v, eps = 1e-9) { return approx(this.x, v.x, eps) && approx(this.y, v.y, eps); }
  isZero(eps = 1e-9) { return Math.abs(this.x) <= eps && Math.abs(this.y) <= eps; }
  floor() { return new Vec2(Math.floor(this.x), Math.floor(this.y)); }
  ceil() { return new Vec2(Math.ceil(this.x), Math.ceil(this.y)); }
  round() { return new Vec2(Math.round(this.x), Math.round(this.y)); }
  abs() { return new Vec2(Math.abs(this.x), Math.abs(this.y)); }
  min(v) { return new Vec2(Math.min(this.x, v.x), Math.min(this.y, v.y)); }
  max(v) { return new Vec2(Math.max(this.x, v.x), Math.max(this.y, v.y)); }
  clamp(lo, hi) { return new Vec2(clamp(this.x, lo.x, hi.x), clamp(this.y, lo.y, hi.y)); }
  toArray() { return [this.x, this.y]; }
  static fromArray(a) { return new Vec2(a[0] ?? 0, a[1] ?? 0); }
  toJSON() { return { x: this.x, y: this.y }; }
  static fromJSON(o) { return new Vec2(o?.x ?? 0, o?.y ?? 0); }
}
export class Rect {
  constructor(x = 0, y = 0, w = 0, h = 0) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
  }
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.w; }
  get bottom() { return this.y + this.h; }
  get centerX() { return this.x + this.w / 2; }
  get centerY() { return this.y + this.h / 2; }
  get center() { return new Vec2(this.centerX, this.centerY); }
  get size() { return new Vec2(this.w, this.h); }
  get area() { return this.w * this.h; }
  clone() { return new Rect(this.x, this.y, this.w, this.h); }
  static fromCenter(c, size) { return new Rect(c.x - size.x / 2, c.y - size.y / 2, size.x, size.y); }
  static fromPoints(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return new Rect(x, y, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }
  containsPoint(p) {
    return p.x >= this.x && p.x < this.right && p.y >= this.y && p.y < this.bottom;
  }
  containsRect(r) {
    return r.x >= this.x && r.y >= this.y && r.right <= this.right && r.bottom <= this.bottom;
  }
  intersects(r) {
    return this.x < r.right && this.right > r.x && this.y < r.bottom && this.bottom > r.y;
  }
  intersection(r) {
    const x = Math.max(this.x, r.x);
    const y = Math.max(this.y, r.y);
    const right = Math.min(this.right, r.right);
    const bottom = Math.min(this.bottom, r.bottom);
    if (right <= x || bottom <= y) return null;
    return new Rect(x, y, right - x, bottom - y);
  }
  union(r) {
    const x = Math.min(this.x, r.x);
    const y = Math.min(this.y, r.y);
    const right = Math.max(this.right, r.right);
    const bottom = Math.max(this.bottom, r.bottom);
    return new Rect(x, y, right - x, bottom - y);
  }
  expand(amount) {
    return new Rect(this.x - amount, this.y - amount, this.w + amount * 2, this.h + amount * 2);
  }
  shrink(amount) { return this.expand(-amount); }
  translate(v) { return new Rect(this.x + v.x, this.y + v.y, this.w, this.h); }
  scaleAboutCenter(sx, sy = sx) {
    const nw = this.w * sx;
    const nh = this.h * sy;
    return new Rect(this.centerX - nw / 2, this.centerY - nh / 2, nw, nh);
  }
  clampPoint(p) {
    return new Vec2(clamp(p.x, this.x, this.right), clamp(p.y, this.y, this.bottom));
  }
  overlapDepth(r) {
    const dx = Math.min(this.right, r.right) - Math.max(this.x, r.x);
    const dy = Math.min(this.bottom, r.bottom) - Math.max(this.y, r.y);
    if (dx <= 0 || dy <= 0) return null;
    return new Vec2(dx, dy);
  }
  toJSON() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }
  static fromJSON(o) { return new Rect(o?.x ?? 0, o?.y ?? 0, o?.w ?? 0, o?.h ?? 0); }
}
export class Mat3 {
  constructor(a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0) {
    this.a = a; this.b = b; this.c = c; this.d = d; this.tx = tx; this.ty = ty;
  }
  static identity() { return new Mat3(); }
  static translation(x, y) { return new Mat3(1, 0, 0, 1, x, y); }
  static rotation(rad) {
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return new Mat3(cos, sin, -sin, cos, 0, 0);
  }
  static scaling(sx, sy = sx) { return new Mat3(sx, 0, 0, sy, 0, 0); }
  static compose(pos, rot, scale, pivot = Vec2.zero()) {
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const a = cos * scale.x;
    const b = sin * scale.x;
    const c = -sin * scale.y;
    const d = cos * scale.y;
    const tx = pos.x - (a * pivot.x + c * pivot.y);
    const ty = pos.y - (b * pivot.x + d * pivot.y);
    return new Mat3(a, b, c, d, tx, ty);
  }
  clone() { return new Mat3(this.a, this.b, this.c, this.d, this.tx, this.ty); }
  multiply(m) {
    return new Mat3(
      this.a * m.a + this.c * m.b,
      this.b * m.a + this.d * m.b,
      this.a * m.c + this.c * m.d,
      this.b * m.c + this.d * m.d,
      this.a * m.tx + this.c * m.ty + this.tx,
      this.b * m.tx + this.d * m.ty + this.ty,
    );
  }
  transformPoint(p) {
    return new Vec2(this.a * p.x + this.c * p.y + this.tx, this.b * p.x + this.d * p.y + this.ty);
  }
  transformVector(v) {
    return new Vec2(this.a * v.x + this.c * v.y, this.b * v.x + this.d * v.y);
  }
  determinant() { return this.a * this.d - this.b * this.c; }
  invert() {
    const det = this.determinant();
    if (det === 0) throw new Error("Mat3 is singular");
    const inv = 1 / det;
    const a = this.d * inv;
    const b = -this.b * inv;
    const c = -this.c * inv;
    const d = this.a * inv;
    const tx = -(a * this.tx + c * this.ty);
    const ty = -(b * this.tx + d * this.ty);
    return new Mat3(a, b, c, d, tx, ty);
  }
  getTranslation() { return new Vec2(this.tx, this.ty); }
  getRotation() { return Math.atan2(this.b, this.a); }
  getScale() {
    return new Vec2(Math.hypot(this.a, this.b), Math.hypot(this.c, this.d));
  }
  transformRect(r) {
    const pts = [
      this.transformPoint(new Vec2(r.x, r.y)),
      this.transformPoint(new Vec2(r.right, r.y)),
      this.transformPoint(new Vec2(r.x, r.bottom)),
      this.transformPoint(new Vec2(r.right, r.bottom)),
    ];
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    return new Rect(minX, minY, maxX - minX, maxY - minY);
  }
  toArray() { return [this.a, this.b, this.c, this.d, this.tx, this.ty]; }
  static fromArray(a) { return new Mat3(a[0], a[1], a[2], a[3], a[4], a[5]); }
}
export class SeededRng {
  constructor(seed = 1) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  next() { return this.nextUint() / 4294967296; }
  range(lo, hi) { return lo + this.next() * (hi - lo); }
  int(lo, hiInclusive) {
    return lo + Math.floor(this.next() * (hiInclusive - lo + 1));
  }
  bool(p = 0.5) { return this.next() < p; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
  pick(arr) {
    if (arr.length === 0) return undefined;
    return arr[Math.floor(this.next() * arr.length)];
  }
  shuffle(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  weighted(items) {
    let total = 0;
    for (const it of items) total += it.weight;
    if (total <= 0) return undefined;
    let roll = this.next() * total;
    for (const it of items) {
      roll -= it.weight;
      if (roll <= 0) return it.value;
    }
    return items[items.length - 1].value;
  }
  fork() { return new SeededRng(this.nextUint()); }
  serialize() { return { state: this.state }; }
  static deserialize(o) {
    const r = new SeededRng(1);
    r.state = (o?.state ?? 1) >>> 0;
    if (r.state === 0) r.state = 0x9e3779b9;
    return r;
  }
}
export const Easing = {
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
  backOut: (t) => { const c = 1.70158; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; },
  backIn: (t) => { const c = 1.70158; return (c + 1) * t * t * t - c * t * t; },
  bounceOut: (t) => {
    const n1 = 7.5625; const d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) { const u = t - 1.5 / d1; return n1 * u * u + 0.75; }
    if (t < 2.5 / d1) { const u = t - 2.25 / d1; return n1 * u * u + 0.9375; }
    const u = t - 2.625 / d1; return n1 * u * u + 0.984375;
  },
  elasticOut: (t) => {
    if (t === 0 || t === 1) return t;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  },
  steps: (count) => (t) => Math.floor(clamp01(t) * count) / count,
};
export function getEasing(name) {
  const fn = Easing[name];
  if (!fn) throw new Error(`unknown easing: ${name}`);
  return fn;
}
export class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) {
    this.r = clamp(Math.round(r), 0, 255);
    this.g = clamp(Math.round(g), 0, 255);
    this.b = clamp(Math.round(b), 0, 255);
    this.a = clamp(Math.round(a), 0, 255);
  }
  static fromHex(hex) {
    const s = hex.replace(/^#/, "");
    if (s.length === 3) {
      return new Color(parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16));
    }
    if (s.length === 6 || s.length === 8) {
      return new Color(
        parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16),
        parseInt(s.slice(4, 6), 16), s.length === 8 ? parseInt(s.slice(6, 8), 16) : 255,
      );
    }
    throw new Error(`invalid hex color: ${hex}`);
  }
  static fromHsl(h, s, l, a = 255) {
    const hh = ((h % 360) + 360) % 360 / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const conv = (t0) => {
      let t = t0;
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    if (s === 0) return new Color(l * 255, l * 255, l * 255, a);
    return new Color(conv(hh + 1 / 3) * 255, conv(hh) * 255, conv(hh - 1 / 3) * 255, a);
  }
  clone() { return new Color(this.r, this.g, this.b, this.a); }
  lerp(other, t) {
    return new Color(lerp(this.r, other.r, t), lerp(this.g, other.g, t), lerp(this.b, other.b, t), lerp(this.a, other.a, t));
  }
  withAlpha(a) { return new Color(this.r, this.g, this.b, a); }
  multiplyScalar(s) { return new Color(this.r * s, this.g * s, this.b * s, this.a); }
  toCss() { return `rgba(${this.r},${this.g},${this.b},${(this.a / 255).toFixed(3)})`; }
  toHex() {
    const p = (v) => v.toString(16).padStart(2, "0");
    return `#${p(this.r)}${p(this.g)}${p(this.b)}${this.a < 255 ? p(this.a) : ""}`;
  }
  toJSON() { return { r: this.r, g: this.g, b: this.b, a: this.a }; }
  static fromJSON(o) { return new Color(o?.r ?? 255, o?.g ?? 255, o?.b ?? 255, o?.a ?? 255); }
}
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function checksumNumbers(nums) {
  let h = 2166136261;
  for (const n of nums) {
    const v = Math.round(n * 1000) | 0;
    h ^= v & 0xff;
    h = Math.imul(h, 16777619);
    h ^= (v >> 8) & 0xff;
    h = Math.imul(h, 16777619);
    h ^= (v >> 16) & 0xff;
    h = Math.imul(h, 16777619);
    h ^= (v >> 24) & 0xff;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
