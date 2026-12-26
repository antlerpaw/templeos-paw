export function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export function clampInt(v, lo, hi) {
  return Math.round(clamp(v, lo, hi));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function invLerp(a, b, v) {
  if (a === b) return 0;
  return (v - a) / (b - a);
}
export function sign(v) {
  if (v > 0) return 1;
  if (v < 0) return -1;
  return 0;
}
export function nearlyEqual(a, b, eps = 1e-9) {
  return Math.abs(a - b) <= eps;
}
export class Point {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  clone() {
    return new Point(this.x, this.y);
  }
  add(p) {
    return new Point(this.x + p.x, this.y + p.y);
  }
  sub(p) {
    return new Point(this.x - p.x, this.y - p.y);
  }
  scale(s) {
    return new Point(this.x * s, this.y * s);
  }
  dot(p) {
    return this.x * p.x + this.y * p.y;
  }
  length() {
    return Math.hypot(this.x, this.y);
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y;
  }
  distanceTo(p) {
    return Math.hypot(this.x - p.x, this.y - p.y);
  }
  manhattanTo(p) {
    return Math.abs(this.x - p.x) + Math.abs(this.y - p.y);
  }
  normalized() {
    const len = this.length();
    if (len === 0) return new Point(0, 0);
    return new Point(this.x / len, this.y / len);
  }
  rotate(rad) {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return new Point(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  round() {
    return new Point(Math.round(this.x), Math.round(this.y));
  }
  floor() {
    return new Point(Math.floor(this.x), Math.floor(this.y));
  }
  equals(p) {
    return this.x === p.x && this.y === p.y;
  }
  toJSON() {
    return { x: this.x, y: this.y };
  }
  static from(v) {
    if (v instanceof Point) return v.clone();
    if (Array.isArray(v)) return new Point(v[0] ?? 0, v[1] ?? 0);
    return new Point(v?.x ?? 0, v?.y ?? 0);
  }
}
export class Size {
  constructor(width = 0, height = 0) {
    this.width = width;
    this.height = height;
  }
  clone() {
    return new Size(this.width, this.height);
  }
  area() {
    return Math.max(0, this.width) * Math.max(0, this.height);
  }
  isEmpty() {
    return this.width <= 0 || this.height <= 0;
  }
  aspect() {
    if (this.height === 0) return 0;
    return this.width / this.height;
  }
  scale(s) {
    return new Size(this.width * s, this.height * s);
  }
  fitWithin(max) {
    const s = Math.min(max.width / this.width, max.height / this.height, 1);
    if (!Number.isFinite(s) || s <= 0) return new Size(0, 0);
    return new Size(Math.floor(this.width * s), Math.floor(this.height * s));
  }
  cover(max) {
    const s = Math.max(max.width / this.width, max.height / this.height);
    if (!Number.isFinite(s) || s <= 0) return new Size(0, 0);
    return new Size(Math.ceil(this.width * s), Math.ceil(this.height * s));
  }
  equals(o) {
    return this.width === o.width && this.height === o.height;
  }
  toJSON() {
    return { width: this.width, height: this.height };
  }
}
export class Rect {
  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
  }
  static from(v) {
    if (v instanceof Rect) return v.clone();
    if (Array.isArray(v)) return new Rect(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0);
    return new Rect(v?.x ?? 0, v?.y ?? 0, v?.width ?? v?.w ?? 0, v?.height ?? v?.h ?? 0);
  }
  static fromPoints(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return new Rect(x, y, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }
  static fromCenter(cx, cy, width, height) {
    return new Rect(cx - width / 2, cy - height / 2, width, height);
  }
  clone() {
    return new Rect(this.x, this.y, this.width, this.height);
  }
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.width; }
  get bottom() { return this.y + this.height; }
  get centerX() { return this.x + this.width / 2; }
  get centerY() { return this.y + this.height / 2; }
  center() {
    return new Point(this.centerX, this.centerY);
  }
  size() {
    return new Size(this.width, this.height);
  }
  origin() {
    return new Point(this.x, this.y);
  }
  area() {
    return Math.max(0, this.width) * Math.max(0, this.height);
  }
  perimeter() {
    return 2 * (Math.abs(this.width) + Math.abs(this.height));
  }
  isEmpty() {
    return this.width <= 0 || this.height <= 0;
  }
  isValid() {
    return Number.isFinite(this.x) && Number.isFinite(this.y)
      && Number.isFinite(this.width) && Number.isFinite(this.height);
  }
  normalized() {
    let { x, y, width, height } = this;
    if (width < 0) { x += width; width = -width; }
    if (height < 0) { y += height; height = -height; }
    return new Rect(x, y, width, height);
  }
  rounded() {
    const x = Math.round(this.x);
    const y = Math.round(this.y);
    const r = Math.round(this.right);
    const b = Math.round(this.bottom);
    return new Rect(x, y, r - x, b - y);
  }
  floored() {
    const x = Math.floor(this.x);
    const y = Math.floor(this.y);
    const r = Math.ceil(this.right);
    const b = Math.ceil(this.bottom);
    return new Rect(x, y, r - x, b - y);
  }
  containsPoint(px, py) {
    const p = py === undefined ? Point.from(px) : { x: px, y: py };
    return p.x >= this.x && p.x < this.right && p.y >= this.y && p.y < this.bottom;
  }
  containsRect(o) {
    const r = Rect.from(o);
    return r.x >= this.x && r.y >= this.y && r.right <= this.right && r.bottom <= this.bottom;
  }
  intersects(o) {
    const r = Rect.from(o);
    return this.x < r.right && r.x < this.right && this.y < r.bottom && r.y < this.bottom;
  }
  touches(o) {
    const r = Rect.from(o);
    return this.x <= r.right && r.x <= this.right && this.y <= r.bottom && r.y <= this.bottom;
  }
  intersection(o) {
    const r = Rect.from(o);
    const x = Math.max(this.x, r.x);
    const y = Math.max(this.y, r.y);
    const right = Math.min(this.right, r.right);
    const bottom = Math.min(this.bottom, r.bottom);
    if (right <= x || bottom <= y) return new Rect(x, y, 0, 0);
    return new Rect(x, y, right - x, bottom - y);
  }
  union(o) {
    const r = Rect.from(o);
    if (this.isEmpty()) return r.clone();
    if (r.isEmpty()) return this.clone();
    const x = Math.min(this.x, r.x);
    const y = Math.min(this.y, r.y);
    const right = Math.max(this.right, r.right);
    const bottom = Math.max(this.bottom, r.bottom);
    return new Rect(x, y, right - x, bottom - y);
  }
  translate(dx, dy = 0) {
    if (typeof dx === "object") return new Rect(this.x + dx.x, this.y + dx.y, this.width, this.height);
    return new Rect(this.x + dx, this.y + dy, this.width, this.height);
  }
  inset(dx, dy = dx) {
    if (typeof dx === "object") {
      const l = dx.left ?? dx.x ?? 0;
      const t = dx.top ?? dx.y ?? 0;
      const r = dx.right ?? l;
      const b = dx.bottom ?? t;
      return new Rect(this.x + l, this.y + t, this.width - l - r, this.height - t - b);
    }
    return new Rect(this.x + dx, this.y + dy, this.width - 2 * dx, this.height - 2 * dy);
  }
  expand(dx, dy = dx) {
    return this.inset(-dx, -dy);
  }
  scale(sx, sy = sx) {
    return new Rect(this.x * sx, this.y * sy, this.width * sx, this.height * sy);
  }
  scaleAboutCenter(sx, sy = sx) {
    const w = this.width * sx;
    const h = this.height * sy;
    return Rect.fromCenter(this.centerX, this.centerY, w, h);
  }
  clampInside(bounds) {
    const b = Rect.from(bounds);
    let x = this.x;
    let y = this.y;
    if (this.width >= b.width) x = b.x;
    else x = clamp(x, b.x, b.right - this.width);
    if (this.height >= b.height) y = b.y;
    else y = clamp(y, b.y, b.bottom - this.height);
    return new Rect(x, y, this.width, this.height);
  }
  clampPoint(p) {
    return new Point(
      clamp(p.x, this.x, Math.max(this.x, this.right - 1)),
      clamp(p.y, this.y, Math.max(this.y, this.bottom - 1)),
    );
  }
  subtract(o) {
    const r = Rect.from(o);
    const inter = this.intersection(r);
    if (inter.isEmpty()) return [this.clone()];
    const out = [];
    if (inter.x > this.x) out.push(new Rect(this.x, this.y, inter.x - this.x, this.height));
    if (inter.right < this.right) {
      out.push(new Rect(inter.right, this.y, this.right - inter.right, this.height));
    }
    if (inter.y > this.y) out.push(new Rect(inter.x, this.y, inter.width, inter.y - this.y));
    if (inter.bottom < this.bottom) {
      out.push(new Rect(inter.x, inter.bottom, inter.width, this.bottom - inter.bottom));
    }
    return out.filter((q) => !q.isEmpty());
  }
  splitHorizontal(at) {
    const cut = clamp(at, 0, this.height);
    return [
      new Rect(this.x, this.y, this.width, cut),
      new Rect(this.x, this.y + cut, this.width, this.height - cut),
    ];
  }
  splitVertical(at) {
    const cut = clamp(at, 0, this.width);
    return [
      new Rect(this.x, this.y, cut, this.height),
      new Rect(this.x + cut, this.y, this.width - cut, this.height),
    ];
  }
  splitGrid(cols, rows, gap = 0) {
    const out = [];
    const cw = (this.width - gap * (cols - 1)) / cols;
    const ch = (this.height - gap * (rows - 1)) / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        out.push(new Rect(
          this.x + col * (cw + gap),
          this.y + row * (ch + gap),
          cw,
          ch,
        ));
      }
    }
    return out;
  }
  corners() {
    return [
      new Point(this.x, this.y),
      new Point(this.right, this.y),
      new Point(this.right, this.bottom),
      new Point(this.x, this.bottom),
    ];
  }
  edges() {
    return {
      left: this.x,
      top: this.y,
      right: this.right,
      bottom: this.bottom,
    };
  }
  withX(x) { return new Rect(x, this.y, this.width, this.height); }
  withY(y) { return new Rect(this.x, y, this.width, this.height); }
  withWidth(w) { return new Rect(this.x, this.y, w, this.height); }
  withHeight(h) { return new Rect(this.x, this.y, this.width, h); }
  equals(o) {
    const r = Rect.from(o);
    return this.x === r.x && this.y === r.y && this.width === r.width && this.height === r.height;
  }
  toJSON() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }
  toString() {
    return `${this.width}x${this.height}+${this.x}+${this.y}`;
  }
}
export class Region {
  constructor(rects = []) {
    this.rects = [];
    for (const r of rects) this.add(r);
  }
  clone() {
    const region = new Region();
    region.rects = this.rects.map((r) => r.clone());
    return region;
  }
  isEmpty() {
    return this.rects.length === 0;
  }
  clear() {
    this.rects.length = 0;
    return this;
  }
  area() {
    let total = 0;
    for (const r of this.rects) total += r.area();
    return total;
  }
  bounds() {
    if (this.isEmpty()) return new Rect(0, 0, 0, 0);
    let out = this.rects[0].clone();
    for (let i = 1; i < this.rects.length; i++) out = out.union(this.rects[i]);
    return out;
  }
  add(input) {
    let pieces = [Rect.from(input).floored()];
    if (pieces[0].isEmpty()) return this;
    for (const existing of this.rects) {
      const next = [];
      for (const piece of pieces) next.push(...piece.subtract(existing));
      pieces = next;
      if (pieces.length === 0) break;
    }
    for (const piece of pieces) this.rects.push(piece);
    this.coalesce();
    return this;
  }
  addRegion(other) {
    for (const r of other.rects) this.add(r);
    return this;
  }
  subtract(input) {
    const cutter = Rect.from(input);
    const next = [];
    for (const r of this.rects) next.push(...r.subtract(cutter));
    this.rects = next;
    return this;
  }
  subtractRegion(other) {
    for (const r of other.rects) this.subtract(r);
    return this;
  }
  intersect(input) {
    const clip = Rect.from(input);
    const next = [];
    for (const r of this.rects) {
      const hit = r.intersection(clip);
      if (!hit.isEmpty()) next.push(hit);
    }
    this.rects = next;
    return this;
  }
  intersectRegion(other) {
    const next = [];
    for (const a of this.rects) {
      for (const b of other.rects) {
        const hit = a.intersection(b);
        if (!hit.isEmpty()) next.push(hit);
      }
    }
    const region = new Region();
    for (const r of next) region.add(r);
    this.rects = region.rects;
    return this;
  }
  translate(dx, dy) {
    this.rects = this.rects.map((r) => r.translate(dx, dy));
    return this;
  }
  containsPoint(x, y) {
    return this.rects.some((r) => r.containsPoint(x, y));
  }
  intersectsRect(input) {
    const r = Rect.from(input);
    return this.rects.some((q) => q.intersects(r));
  }
  coalesce() {
    let merged = true;
    let guard = 0;
    while (merged && guard++ < 64) {
      merged = false;
      outer: for (let i = 0; i < this.rects.length; i++) {
        for (let j = i + 1; j < this.rects.length; j++) {
          const a = this.rects[i];
          const b = this.rects[j];
          const sameColumn = a.x === b.x && a.width === b.width && a.bottom === b.y;
          const sameColumnRev = a.x === b.x && a.width === b.width && b.bottom === a.y;
          const sameRow = a.y === b.y && a.height === b.height && a.right === b.x;
          const sameRowRev = a.y === b.y && a.height === b.height && b.right === a.x;
          if (sameColumn || sameColumnRev || sameRow || sameRowRev) {
            this.rects[i] = a.union(b);
            this.rects.splice(j, 1);
            merged = true;
            break outer;
          }
        }
      }
    }
    this.rects.sort((a, b) => (a.y - b.y) || (a.x - b.x));
    return this;
  }
  simplify(maxRects) {
    if (this.rects.length <= maxRects) return this;
    const bounds = this.bounds();
    this.rects = [bounds];
    return this;
  }
  toJSON() {
    return this.rects.map((r) => r.toJSON());
  }
  [Symbol.iterator]() {
    return this.rects[Symbol.iterator]();
  }
}
export function rectsOverlapArea(a, b) {
  return Rect.from(a).intersection(Rect.from(b)).area();
}
export function snapValue(value, targets, threshold) {
  let best = value;
  let bestDist = threshold + 1;
  for (const target of targets) {
    const dist = Math.abs(value - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = target;
    }
  }
  return bestDist <= threshold ? best : value;
}
export function distancePointToRect(p, rect) {
  const r = Rect.from(rect);
  const dx = Math.max(r.x - p.x, 0, p.x - r.right);
  const dy = Math.max(r.y - p.y, 0, p.y - r.bottom);
  return Math.hypot(dx, dy);
}
