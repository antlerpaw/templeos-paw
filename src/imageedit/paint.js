import { RGBAImage, clamp, clampByte, normalizeColor, lerp } from "./image.js";
import { colorDistance } from "./color.js";

export class Selection {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.mask = new Uint8ClampedArray(width * height);
  }
  static all(width, height) {
    const s = new Selection(width, height);
    s.mask.fill(255);
    return s;
  }
  static rect(width, height, x, y, w, h) {
    const s = new Selection(width, height);
    s.addRect(x, y, w, h);
    return s;
  }
  static ellipse(width, height, cx, cy, rx, ry) {
    const s = new Selection(width, height);
    s.addEllipse(cx, cy, rx, ry);
    return s;
  }
  contains(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return this.mask[y * this.width + x] > 0;
  }
  strength(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return this.mask[y * this.width + x] / 255;
  }
  set(x, y, value = 255) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.mask[y * this.width + x] = clampByte(value);
  }
  addRect(x, y, w, h, value = 255) {
    for (let yy = Math.floor(y); yy < y + h; yy++) {
      for (let xx = Math.floor(x); xx < x + w; xx++) this.set(xx, yy, value);
    }
    return this;
  }
  subtractRect(x, y, w, h) { return this.addRect(x, y, w, h, 0); }
  addEllipse(cx, cy, rx, ry, value = 255) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const dx = (x - cx) / Math.max(1, rx);
        const dy = (y - cy) / Math.max(1, ry);
        if (dx * dx + dy * dy <= 1) this.set(x, y, value);
      }
    }
    return this;
  }
  addPolygon(points, value = 255) {
    if (points.length < 3) throw new RangeError("polygon needs >=3 points");
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const minX = Math.floor(Math.min(...xs));
    const maxX = Math.ceil(Math.max(...xs));
    const minY = Math.floor(Math.min(...ys));
    const maxY = Math.ceil(Math.max(...ys));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (pointInPolygon(x, y, points)) this.set(x, y, value);
      }
    }
    return this;
  }
  invert() {
    for (let i = 0; i < this.mask.length; i++) this.mask[i] = 255 - this.mask[i];
    return this;
  }
  clear() { this.mask.fill(0); return this; }
  selectAll() { this.mask.fill(255); return this; }
  union(other) {
    this.assertSameSize(other);
    for (let i = 0; i < this.mask.length; i++) this.mask[i] = Math.max(this.mask[i], other.mask[i]);
    return this;
  }
  intersect(other) {
    this.assertSameSize(other);
    for (let i = 0; i < this.mask.length; i++) this.mask[i] = Math.min(this.mask[i], other.mask[i]);
    return this;
  }
  subtract(other) {
    this.assertSameSize(other);
    for (let i = 0; i < this.mask.length; i++) {
      this.mask[i] = clampByte(this.mask[i] - other.mask[i]);
    }
    return this;
  }
  assertSameSize(other) {
    if (other.width !== this.width || other.height !== this.height) {
      throw new RangeError("selection size mismatch");
    }
  }
  feather(radius = 1) {
    if (radius <= 0) return this;
    const src = Uint8ClampedArray.from(this.mask);
    const size = radius * 2 + 1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let sum = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const sx = clamp(x + dx, 0, this.width - 1);
            const sy = clamp(y + dy, 0, this.height - 1);
            sum += src[sy * this.width + sx];
          }
        }
        this.mask[y * this.width + x] = clampByte(sum / (size * size));
      }
    }
    return this;
  }
  grow(radius = 1) {
    const src = Uint8ClampedArray.from(this.mask);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let max = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const sx = x + dx, sy = y + dy;
            if (sx >= 0 && sy >= 0 && sx < this.width && sy < this.height) {
              max = Math.max(max, src[sy * this.width + sx]);
            }
          }
        }
        this.mask[y * this.width + x] = max;
      }
    }
    return this;
  }
  shrink(radius = 1) {
    const src = Uint8ClampedArray.from(this.mask);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let min = 255;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const sx = x + dx, sy = y + dy;
            const v = sx >= 0 && sy >= 0 && sx < this.width && sy < this.height
              ? src[sy * this.width + sx] : 0;
            min = Math.min(min, v);
          }
        }
        this.mask[y * this.width + x] = min;
      }
    }
    return this;
  }
  bounds() {
    let minX = this.width, minY = this.height, maxX = -1, maxY = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.contains(x, y)) {
          minX = Math.min(minX, x); minY = Math.min(minY, y);
          maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }
  area() {
    let count = 0;
    for (const v of this.mask) if (v > 0) count++;
    return count;
  }
  clone() {
    const s = new Selection(this.width, this.height);
    s.mask.set(this.mask);
    return s;
  }
  toImage() {
    const img = new RGBAImage(this.width, this.height);
    for (let i = 0; i < this.mask.length; i++) {
      img.data[i * 4] = this.mask[i];
      img.data[i * 4 + 1] = this.mask[i];
      img.data[i * 4 + 2] = this.mask[i];
      img.data[i * 4 + 3] = 255;
    }
    return img;
  }
}
export function pointInPolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    const intersect = yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
export function magicWand(image, startX, startY, tolerance = 32, contiguous = true) {
  const selection = new Selection(image.width, image.height);
  const target = image.getPixel(startX, startY);
  if (!contiguous) {
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        if (colorDistance(image.getPixel(x, y), target) <= tolerance) selection.set(x, y, 255);
      }
    }
    return selection;
  }
  const visited = new Uint8Array(image.pixelCount);
  const stack = [[Math.floor(startX), Math.floor(startY)]];
  while (stack.length) {
    const [x, y] = stack.pop();
    if (!image.inBounds(x, y)) continue;
    const idx = y * image.width + x;
    if (visited[idx]) continue;
    visited[idx] = 1;
    if (colorDistance(image.getPixel(x, y), target) > tolerance) continue;
    selection.set(x, y, 255);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return selection;
}
export function floodFill(image, startX, startY, fillColor, options = {}) {
  const tolerance = options.tolerance ?? 0;
  const selection = options.selection ?? null;
  const out = options.inPlace ? image : image.clone();
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (!image.inBounds(sx, sy)) return out;
  const target = image.getPixel(sx, sy);
  const fill = normalizeColor(fillColor);
  if (tolerance === 0 && target.r === fill.r && target.g === fill.g &&
      target.b === fill.b && target.a === fill.a) return out;
  const visited = new Uint8Array(image.pixelCount);
  const stack = [[sx, sy]];
  let filled = 0;
  while (stack.length) {
    const [x, y] = stack.pop();
    if (!image.inBounds(x, y)) continue;
    const idx = y * image.width + x;
    if (visited[idx]) continue;
    visited[idx] = 1;
    if (selection && !selection.contains(x, y)) continue;
    const p = image.getPixel(x, y);
    const dist = tolerance === 0
      ? (p.r === target.r && p.g === target.g && p.b === target.b && p.a === target.a ? 0 : Infinity)
      : colorDistance(p, target);
    if (dist > tolerance) continue;
    out.setPixel(x, y, fill);
    filled++;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  out.filledCount = filled;
  return out;
}
export function drawLine(image, x0, y0, x1, y1, color, thickness = 1) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist * 2));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    stampBrush(image, lerp(x0, x1, t), lerp(y0, y1, t), color, thickness);
  }
  return image;
}
export function stampBrush(image, cx, cy, color, radius = 1, hardness = 1, opacity = 1, selection = null) {
  const r = Math.max(0.5, radius);
  const c = normalizeColor(color);
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (!image.inBounds(x, y)) continue;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > r) continue;
      let alpha = opacity;
      if (hardness < 1) {
        const softStart = r * hardness;
        if (dist > softStart) alpha *= 1 - (dist - softStart) / Math.max(0.01, r - softStart);
      }
      if (selection) alpha *= selection.strength(x, y);
      if (alpha > 0) image.blendPixel(x, y, c, alpha);
    }
  }
  return image;
}
export class Brush {
  constructor(options = {}) {
    this.color = normalizeColor(options.color ?? { r: 0, g: 0, b: 0, a: 255 });
    this.radius = options.radius ?? 4;
    this.hardness = clamp(options.hardness ?? 0.8, 0, 1);
    this.opacity = clamp(options.opacity ?? 1, 0, 1);
    this.spacing = options.spacing ?? 0.25;
    this.shape = options.shape ?? "round";
    this.lastX = null;
    this.lastY = null;
  }
  setColor(color) { this.color = normalizeColor(color); return this; }
  setRadius(r) { this.radius = Math.max(0.5, r); return this; }
  beginStroke(x, y) { this.lastX = x; this.lastY = y; return this; }
  endStroke() { this.lastX = null; this.lastY = null; return this; }
  stamp(image, x, y, selection = null) {
    if (this.shape === "square") {
      const r = Math.floor(this.radius);
      for (let yy = Math.floor(y) - r; yy <= Math.floor(y) + r; yy++) {
        for (let xx = Math.floor(x) - r; xx <= Math.floor(x) + r; xx++) {
          const alpha = this.opacity * (selection ? selection.strength(xx, yy) : 1);
          if (alpha > 0) image.blendPixel(xx, yy, this.color, alpha);
        }
      }
      return image;
    }
    return stampBrush(image, x, y, this.color, this.radius, this.hardness, this.opacity, selection);
  }
  strokeTo(image, x, y, selection = null) {
    if (this.lastX === null) {
      this.beginStroke(x, y);
      this.stamp(image, x, y, selection);
      return image;
    }
    const dist = Math.hypot(x - this.lastX, y - this.lastY);
    const step = Math.max(0.5, this.radius * this.spacing);
    const steps = Math.max(1, Math.ceil(dist / step));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      this.stamp(image, lerp(this.lastX, x, t), lerp(this.lastY, y, t), selection);
    }
    this.lastX = x;
    this.lastY = y;
    return image;
  }
  strokePath(image, points, selection = null) {
    if (!points.length) return image;
    this.beginStroke(points[0][0], points[0][1]);
    this.stamp(image, points[0][0], points[0][1], selection);
    for (let i = 1; i < points.length; i++) this.strokeTo(image, points[i][0], points[i][1], selection);
    this.endStroke();
    return image;
  }
}
export class Eraser extends Brush {
  constructor(options = {}) {
    super({ ...options, color: { r: 0, g: 0, b: 0, a: 255 } });
  }
  stamp(image, x, y, selection = null) {
    const r = this.radius;
    for (let yy = Math.floor(y - r); yy <= Math.ceil(y + r); yy++) {
      for (let xx = Math.floor(x - r); xx <= Math.ceil(x + r); xx++) {
        if (!image.inBounds(xx, yy)) continue;
        const dist = Math.hypot(xx - x, yy - y);
        if (dist > r) continue;
        let alpha = this.opacity;
        if (this.hardness < 1 && dist > r * this.hardness) {
          alpha *= 1 - (dist - r * this.hardness) / Math.max(0.01, r - r * this.hardness);
        }
        if (selection) alpha *= selection.strength(xx, yy);
        const p = image.getPixel(xx, yy);
        p.a = clampByte(p.a * (1 - alpha));
        image.setPixel(xx, yy, p);
      }
    }
    return image;
  }
}
export function drawRect(image, x, y, w, h, color, filled = false, thickness = 1) {
  if (filled) {
    for (let yy = Math.floor(y); yy < y + h; yy++) {
      for (let xx = Math.floor(x); xx < x + w; xx++) image.blendPixel(xx, yy, color, 1);
    }
    return image;
  }
  drawLine(image, x, y, x + w - 1, y, color, thickness);
  drawLine(image, x + w - 1, y, x + w - 1, y + h - 1, color, thickness);
  drawLine(image, x + w - 1, y + h - 1, x, y + h - 1, color, thickness);
  drawLine(image, x, y + h - 1, x, y, color, thickness);
  return image;
}
export function drawEllipse(image, cx, cy, rx, ry, color, filled = false, thickness = 1) {
  if (filled) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const dx = (x - cx) / Math.max(1, rx);
        const dy = (y - cy) / Math.max(1, ry);
        if (dx * dx + dy * dy <= 1) image.blendPixel(x, y, color, 1);
      }
    }
    return image;
  }
  const steps = Math.max(32, Math.ceil(Math.PI * (rx + ry) * 2));
  let prev = null;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    if (prev) drawLine(image, prev[0], prev[1], x, y, color, thickness);
    prev = [x, y];
  }
  return image;
}
export function drawCircle(image, cx, cy, radius, color, filled = false, thickness = 1) {
  return drawEllipse(image, cx, cy, radius, radius, color, filled, thickness);
}
export function drawPolygon(image, points, color, filled = false, thickness = 1) {
  if (filled) {
    const sel = new Selection(image.width, image.height).addPolygon(points);
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        if (sel.contains(x, y)) image.blendPixel(x, y, color, 1);
      }
    }
    return image;
  }
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    drawLine(image, x0, y0, x1, y1, color, thickness);
  }
  return image;
}
export function drawGradient(image, x0, y0, x1, y1, from, to, selection = null) {
  const a = normalizeColor(from);
  const b = normalizeColor(to);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy || 1;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (selection && !selection.contains(x, y)) continue;
      const t = clamp(((x - x0) * dx + (y - y0) * dy) / lenSq, 0, 1);
      image.setPixel(x, y, {
        r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t),
        b: lerp(a.b, b.b, t), a: lerp(a.a, b.a, t),
      });
    }
  }
  return image;
}
export function drawRadialGradient(image, cx, cy, radius, from, to, selection = null) {
  const a = normalizeColor(from);
  const b = normalizeColor(to);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (selection && !selection.contains(x, y)) continue;
      const t = clamp(Math.hypot(x - cx, y - cy) / Math.max(1, radius), 0, 1);
      image.setPixel(x, y, {
        r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t),
        b: lerp(a.b, b.b, t), a: lerp(a.a, b.a, t),
      });
    }
  }
  return image;
}
export function applyToSelection(image, selection, fn) {
  const out = image.clone();
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const strength = selection ? selection.strength(x, y) : 1;
      if (strength <= 0) continue;
      const orig = image.getPixel(x, y);
      const modified = normalizeColor(fn(orig, x, y));
      out.setPixel(x, y, {
        r: lerp(orig.r, modified.r, strength),
        g: lerp(orig.g, modified.g, strength),
        b: lerp(orig.b, modified.b, strength),
        a: lerp(orig.a, modified.a, strength),
      });
    }
  }
  return out;
}
export function cloneStamp(image, srcX, srcY, dstX, dstY, radius, opacity = 1) {
  const snapshot = image.clone();
  for (let y = Math.floor(dstY - radius); y <= dstY + radius; y++) {
    for (let x = Math.floor(dstX - radius); x <= dstX + radius; x++) {
      if (Math.hypot(x - dstX, y - dstY) > radius) continue;
      const sx = srcX + (x - dstX);
      const sy = srcY + (y - dstY);
      if (snapshot.inBounds(sx, sy) && image.inBounds(x, y)) {
        image.blendPixel(x, y, snapshot.getPixel(sx, sy), opacity);
      }
    }
  }
  return image;
}
export function smudge(image, x0, y0, x1, y1, radius = 4, strength = 0.5) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist));
  let carried = image.getPixelClamped(x0, y0);
  for (let i = 1; i <= steps; i++) {
    const x = lerp(x0, x1, i / steps);
    const y = lerp(y0, y1, i / steps);
    const current = image.getPixelClamped(Math.round(x), Math.round(y));
    stampBrush(image, x, y, carried, radius, 0.5, strength);
    carried = {
      r: lerp(carried.r, current.r, 0.3),
      g: lerp(carried.g, current.g, 0.3),
      b: lerp(carried.b, current.b, 0.3),
      a: 255,
    };
  }
  return image;
}
