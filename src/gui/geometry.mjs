export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (min > max) [min, max] = [max, min];
  return Math.min(max, Math.max(min, value));
}
export function clampInt(value, min, max) {
  return Math.round(clamp(value, min, max));
}
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
export function inRange(value, min, max) {
  return value >= min && value <= max;
}
export class Point {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  clone() { return new Point(this.x, this.y); }
  add(other) { return new Point(this.x + other.x, this.y + other.y); }
  sub(other) { return new Point(this.x - other.x, this.y - other.y); }
  scale(factor) { return new Point(this.x * factor, this.y * factor); }
  distanceTo(other) {
    const dx = this.x - other.x;
    const dy = this.y - other.y;
    return Math.hypot(dx, dy);
  }
  manhattanTo(other) {
    return Math.abs(this.x - other.x) + Math.abs(this.y - other.y);
  }
  equals(other) { return !!other && this.x === other.x && this.y === other.y; }
  toJSON() { return { x: this.x, y: this.y }; }
  static from(value) {
    if (value instanceof Point) return value.clone();
    return new Point(value?.x ?? 0, value?.y ?? 0);
  }
}
export class Size {
  constructor(width = 0, height = 0) {
    this.width = Math.max(0, width);
    this.height = Math.max(0, height);
  }
  get area() { return this.width * this.height; }
  get isEmpty() { return this.width <= 0 || this.height <= 0; }
  clone() { return new Size(this.width, this.height); }
  equals(other) {
    return !!other && this.width === other.width && this.height === other.height;
  }
  toJSON() { return { width: this.width, height: this.height }; }
}
export class Rect {
  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.x = x;
    this.y = y;
    this.width = Math.max(0, width);
    this.height = Math.max(0, height);
  }
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.width; }
  get bottom() { return this.y + this.height; }
  get centerX() { return this.x + this.width / 2; }
  get centerY() { return this.y + this.height / 2; }
  get center() { return new Point(this.centerX, this.centerY); }
  get area() { return this.width * this.height; }
  get isEmpty() { return this.width <= 0 || this.height <= 0; }
  clone() { return new Rect(this.x, this.y, this.width, this.height); }
  contains(x, y) {
    const px = typeof x === 'object' ? x.x : x;
    const py = typeof x === 'object' ? x.y : y;
    return px >= this.x && py >= this.y && px < this.right && py < this.bottom;
  }
  containsRect(other) {
    return other.x >= this.x && other.y >= this.y &&
      other.right <= this.right && other.bottom <= this.bottom;
  }
  intersects(other) {
    return this.x < other.right && this.right > other.x &&
      this.y < other.bottom && this.bottom > other.y;
  }
  intersection(other) {
    const x = Math.max(this.x, other.x);
    const y = Math.max(this.y, other.y);
    const right = Math.min(this.right, other.right);
    const bottom = Math.min(this.bottom, other.bottom);
    if (right <= x || bottom <= y) return new Rect(x, y, 0, 0);
    return new Rect(x, y, right - x, bottom - y);
  }
  union(other) {
    const x = Math.min(this.x, other.x);
    const y = Math.min(this.y, other.y);
    const right = Math.max(this.right, other.right);
    const bottom = Math.max(this.bottom, other.bottom);
    return new Rect(x, y, right - x, bottom - y);
  }
  inset(dx, dy = dx) {
    return new Rect(
      this.x + dx,
      this.y + dy,
      Math.max(0, this.width - dx * 2),
      Math.max(0, this.height - dy * 2),
    );
  }
  outset(dx, dy = dx) { return this.inset(-dx, -dy); }
  offset(dx, dy) { return new Rect(this.x + dx, this.y + dy, this.width, this.height); }
  withSize(width, height) { return new Rect(this.x, this.y, width, height); }
  withPosition(x, y) { return new Rect(x, y, this.width, this.height); }
  clampInside(container) {
    const x = clamp(this.x, container.x, Math.max(container.x, container.right - this.width));
    const y = clamp(this.y, container.y, Math.max(container.y, container.bottom - this.height));
    return new Rect(x, y, this.width, this.height);
  }
  equals(other) {
    return !!other && this.x === other.x && this.y === other.y &&
      this.width === other.width && this.height === other.height;
  }
  toJSON() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }
  static from(value) {
    if (value instanceof Rect) return value.clone();
    if (!value) return new Rect();
    return new Rect(value.x ?? 0, value.y ?? 0, value.width ?? value.w ?? 0, value.height ?? value.h ?? 0);
  }
  static fromEdges(left, top, right, bottom) {
    return new Rect(left, top, right - left, bottom - top);
  }
}
export function rectContains(rect, x, y) {
  return Rect.from(rect).contains(x, y);
}
export function rectsIntersect(a, b) {
  return Rect.from(a).intersects(Rect.from(b));
}
export function normalizeInsets(value) {
  if (value == null) return { top: 0, right: 0, bottom: 0, left: 0 };
  if (typeof value === 'number') {
    return { top: value, right: value, bottom: value, left: value };
  }
  const all = value.all ?? 0;
  return {
    top: value.top ?? value.vertical ?? all,
    right: value.right ?? value.horizontal ?? all,
    bottom: value.bottom ?? value.vertical ?? all,
    left: value.left ?? value.horizontal ?? all,
  };
}
export function insetRect(rect, insets) {
  const r = Rect.from(rect);
  const i = normalizeInsets(insets);
  return new Rect(
    r.x + i.left,
    r.y + i.top,
    Math.max(0, r.width - i.left - i.right),
    Math.max(0, r.height - i.top - i.bottom),
  );
}
export function snap(value, grid = 1) {
  if (!grid || grid <= 0) return value;
  return Math.round(value / grid) * grid;
}
export function snapRect(rect, grid = 1) {
  const r = Rect.from(rect);
  return new Rect(snap(r.x, grid), snap(r.y, grid), snap(r.width, grid), snap(r.height, grid));
}
export function distancePointToRect(point, rect) {
  const r = Rect.from(rect);
  const dx = Math.max(r.x - point.x, 0, point.x - (r.right - 1));
  const dy = Math.max(r.y - point.y, 0, point.y - (r.bottom - 1));
  return Math.hypot(dx, dy);
}
