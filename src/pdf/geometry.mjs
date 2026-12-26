export const PAGE_SIZES = Object.freeze({
  A3: [841.89, 1190.55],
  A4: [595.28, 841.89],
  A5: [419.53, 595.28],
  A6: [297.64, 419.53],
  Letter: [612, 792],
  Legal: [612, 1008],
  Tabloid: [792, 1224],
  Executive: [522, 756],
  B5: [498.9, 708.66],
});
export function pageSize(nameOrSize, orientation = 'portrait') {
  let size;
  if (Array.isArray(nameOrSize)) size = [...nameOrSize];
  else if (PAGE_SIZES[nameOrSize]) size = [...PAGE_SIZES[nameOrSize]];
  else throw new RangeError(`unknown page size: ${nameOrSize}`);
  if (orientation === 'landscape') size.reverse();
  else if (orientation !== 'portrait') throw new RangeError(`bad orientation ${orientation}`);
  return size;
}
export class Matrix {
  constructor(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    this.a = a; this.b = b; this.c = c; this.d = d; this.e = e; this.f = f;
  }
  static identity() { return new Matrix(); }
  static translate(tx, ty) { return new Matrix(1, 0, 0, 1, tx, ty); }
  static scale(sx, sy = sx) { return new Matrix(sx, 0, 0, sy, 0, 0); }
  static rotate(degrees) {
    const r = (degrees * Math.PI) / 180;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    return new Matrix(cos, sin, -sin, cos, 0, 0);
  }
  static skewX(degrees) { return new Matrix(1, 0, Math.tan((degrees * Math.PI) / 180), 1, 0, 0); }
  static skewY(degrees) { return new Matrix(1, Math.tan((degrees * Math.PI) / 180), 0, 1, 0, 0); }
  static fromArray(arr) {
    if (!Array.isArray(arr) || arr.length !== 6) throw new TypeError('matrix needs 6 numbers');
    return new Matrix(...arr);
  }
  toArray() { return [this.a, this.b, this.c, this.d, this.e, this.f]; }
  multiply(other) {
    const m = other instanceof Matrix ? other : Matrix.fromArray(other);
    return new Matrix(
      this.a * m.a + this.b * m.c,
      this.a * m.b + this.b * m.d,
      this.c * m.a + this.d * m.c,
      this.c * m.b + this.d * m.d,
      this.e * m.a + this.f * m.c + m.e,
      this.e * m.b + this.f * m.d + m.f,
    );
  }
  concat(other) { return this.multiply(other); }
  apply(x, y) {
    return { x: this.a * x + this.c * y + this.e, y: this.b * x + this.d * y + this.f };
  }
  applyToRect(rect) {
    const pts = [
      this.apply(rect.x, rect.y),
      this.apply(rect.x + rect.width, rect.y),
      this.apply(rect.x, rect.y + rect.height),
      this.apply(rect.x + rect.width, rect.y + rect.height),
    ];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  determinant() { return this.a * this.d - this.b * this.c; }
  invert() {
    const det = this.determinant();
    if (Math.abs(det) < 1e-12) throw new RangeError('singular matrix');
    const a = this.d / det;
    const b = -this.b / det;
    const c = -this.c / det;
    const d = this.a / det;
    const e = -(a * this.e + c * this.f);
    const f = -(b * this.e + d * this.f);
    return new Matrix(a, b, c, d, e, f);
  }
  isIdentity(eps = 1e-9) {
    return Math.abs(this.a - 1) < eps && Math.abs(this.d - 1) < eps &&
      Math.abs(this.b) < eps && Math.abs(this.c) < eps &&
      Math.abs(this.e) < eps && Math.abs(this.f) < eps;
  }
}
export function normalizeRect(input) {
  if (Array.isArray(input)) {
    const [x1, y1, x2, y2] = input;
    return {
      x: Math.min(x1, x2), y: Math.min(y1, y2),
      width: Math.abs(x2 - x1), height: Math.abs(y2 - y1),
    };
  }
  return { x: input.x, y: input.y, width: input.width, height: input.height };
}
export function rectToArray(rect) {
  const r = normalizeRect(rect);
  return [r.x, r.y, r.x + r.width, r.y + r.height];
}
export function rectUnion(a, b) {
  const ra = normalizeRect(a);
  const rb = normalizeRect(b);
  const x = Math.min(ra.x, rb.x);
  const y = Math.min(ra.y, rb.y);
  const x2 = Math.max(ra.x + ra.width, rb.x + rb.width);
  const y2 = Math.max(ra.y + ra.height, rb.y + rb.height);
  return { x, y, width: x2 - x, height: y2 - y };
}
export function rectIntersect(a, b) {
  const ra = normalizeRect(a);
  const rb = normalizeRect(b);
  const x = Math.max(ra.x, rb.x);
  const y = Math.max(ra.y, rb.y);
  const x2 = Math.min(ra.x + ra.width, rb.x + rb.width);
  const y2 = Math.min(ra.y + ra.height, rb.y + rb.height);
  if (x2 <= x || y2 <= y) return null;
  return { x, y, width: x2 - x, height: y2 - y };
}
export function rectContainsPoint(rect, x, y) {
  const r = normalizeRect(rect);
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}
export function rectInset(rect, dx, dy = dx) {
  const r = normalizeRect(rect);
  return { x: r.x + dx, y: r.y + dy, width: r.width - 2 * dx, height: r.height - 2 * dy };
}
export function rectCenter(rect) {
  const r = normalizeRect(rect);
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}
export function rectArea(rect) { const r = normalizeRect(rect); return r.width * r.height; }
export function distance(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); }
export function angleBetween(x1, y1, x2, y2) {
  return (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
}
export function polarToCartesian(cx, cy, radius, degrees) {
  const r = (degrees * Math.PI) / 180;
  return { x: cx + radius * Math.cos(r), y: cy + radius * Math.sin(r) };
}
export function bezierPoint(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}
export function approximateCircle(cx, cy, radius) {
  const k = 0.5522847498307936 * radius;
  return [
    { c1: { x: cx + radius, y: cy + k }, c2: { x: cx + k, y: cy + radius }, end: { x: cx, y: cy + radius } },
    { c1: { x: cx - k, y: cy + radius }, c2: { x: cx - radius, y: cy + k }, end: { x: cx - radius, y: cy } },
    { c1: { x: cx - radius, y: cy - k }, c2: { x: cx - k, y: cy - radius }, end: { x: cx, y: cy - radius } },
    { c1: { x: cx + k, y: cy - radius }, c2: { x: cx + radius, y: cy - k }, end: { x: cx + radius, y: cy } },
  ];
}
export function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function pointsBounds(points) {
  if (!points.length) return null;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
export function rotateRectForPage(rect, pageWidth, pageHeight, rotate) {
  const r = normalizeRect(rect);
  const norm = ((rotate % 360) + 360) % 360;
  if (norm === 0) return r;
  if (norm === 90) return { x: r.y, y: pageWidth - r.x - r.width, width: r.height, height: r.width };
  if (norm === 180) return { x: pageWidth - r.x - r.width, y: pageHeight - r.y - r.height, width: r.width, height: r.height };
  if (norm === 270) return { x: pageHeight - r.y - r.height, y: r.x, width: r.height, height: r.width };
  throw new RangeError(`rotate must be multiple of 90, got ${rotate}`);
}
export function mmToPt(mm) { return (mm * 72) / 25.4; }
export function ptToMm(pt) { return (pt * 25.4) / 72; }
export function inchToPt(inch) { return inch * 72; }
export function ptToInch(pt) { return pt / 72; }
