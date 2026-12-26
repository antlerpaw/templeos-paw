export function clamp(v, lo = 0, hi = 255) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}
export function clampByte(v) {
  return Math.round(clamp(v, 0, 255));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function assertDimension(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
  if (value > 32768) throw new RangeError(`${name} too large: ${value}`);
  return value;
}
export function normalizeColor(color, fallbackAlpha = 255) {
  if (color == null) throw new TypeError("color is required");
  if (typeof color === "number") {
    return {
      r: (color >>> 16) & 255,
      g: (color >>> 8) & 255,
      b: color & 255,
      a: fallbackAlpha,
    };
  }
  if (Array.isArray(color) || ArrayBuffer.isView(color)) {
    return {
      r: clampByte(color[0] ?? 0),
      g: clampByte(color[1] ?? 0),
      b: clampByte(color[2] ?? 0),
      a: clampByte(color[3] ?? fallbackAlpha),
    };
  }
  if (typeof color === "object") {
    return {
      r: clampByte(color.r ?? color.red ?? 0),
      g: clampByte(color.g ?? color.green ?? 0),
      b: clampByte(color.b ?? color.blue ?? 0),
      a: clampByte(color.a ?? color.alpha ?? fallbackAlpha),
    };
  }
  throw new TypeError(`unsupported color: ${String(color)}`);
}
export function colorToHex(color) {
  const c = normalizeColor(color);
  const part = (v) => v.toString(16).padStart(2, "0");
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`;
}
export function hexToColor(hex) {
  if (typeof hex !== "string") throw new TypeError("hex color must be a string");
  let s = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.split("").map((ch) => ch + ch).join("");
  if (/^[0-9a-fA-F]{4}$/.test(s)) s = s.split("").map((ch) => ch + ch).join("");
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(s)) {
    throw new RangeError(`invalid hex color: ${hex}`);
  }
  return {
    r: parseInt(s.slice(0, 2), 16),
    g: parseInt(s.slice(2, 4), 16),
    b: parseInt(s.slice(4, 6), 16),
    a: s.length === 8 ? parseInt(s.slice(6, 8), 16) : 255,
  };
}
export class RGBAImage {
  constructor(width, height, fill = null) {
    this.width = assertDimension(width, "width");
    this.height = assertDimension(height, "height");
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
    if (fill !== null && fill !== undefined) this.fill(fill);
  }
  static fromData(width, height, data) {
    const img = new RGBAImage(width, height);
    if (!data || data.length !== img.data.length) {
      throw new RangeError(`data length ${data?.length} != ${img.data.length}`);
    }
    img.data.set(data);
    return img;
  }
  static fromPixels(width, height, pixels) {
    const img = new RGBAImage(width, height);
    if (pixels.length !== width * height) throw new RangeError("pixel count mismatch");
    pixels.forEach((p, i) => {
      const c = normalizeColor(p);
      img.data[i * 4] = c.r;
      img.data[i * 4 + 1] = c.g;
      img.data[i * 4 + 2] = c.b;
      img.data[i * 4 + 3] = c.a;
    });
    return img;
  }
  static solid(width, height, color) {
    return new RGBAImage(width, height, color);
  }
  static gradient(width, height, from, to, direction = "horizontal") {
    const img = new RGBAImage(width, height);
    const a = normalizeColor(from);
    const b = normalizeColor(to);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let t;
        if (direction === "vertical") t = height === 1 ? 0 : y / (height - 1);
        else if (direction === "diagonal") t = (x + y) / Math.max(1, width + height - 2);
        else if (direction === "radial") {
          const dx = x - width / 2;
          const dy = y - height / 2;
          t = Math.min(1, Math.hypot(dx, dy) / Math.max(1, Math.hypot(width, height) / 2));
        } else t = width === 1 ? 0 : x / (width - 1);
        img.setPixel(x, y, {
          r: lerp(a.r, b.r, t),
          g: lerp(a.g, b.g, t),
          b: lerp(a.b, b.b, t),
          a: lerp(a.a, b.a, t),
        });
      }
    }
    return img;
  }
  static checkerboard(width, height, size = 8, c1 = [255, 255, 255, 255], c2 = [0, 0, 0, 255]) {
    const img = new RGBAImage(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const odd = (Math.floor(x / size) + Math.floor(y / size)) % 2 === 1;
        img.setPixel(x, y, odd ? c2 : c1);
      }
    }
    return img;
  }
  get pixelCount() {
    return this.width * this.height;
  }
  get byteLength() {
    return this.data.length;
  }
  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  index(x, y) {
    return (y * this.width + x) * 4;
  }
  getPixel(x, y) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (!this.inBounds(x, y)) return { r: 0, g: 0, b: 0, a: 0 };
    const i = this.index(x, y);
    return { r: this.data[i], g: this.data[i + 1], b: this.data[i + 2], a: this.data[i + 3] };
  }
  getPixelClamped(x, y) {
    x = Math.min(this.width - 1, Math.max(0, Math.floor(x)));
    y = Math.min(this.height - 1, Math.max(0, Math.floor(y)));
    return this.getPixel(x, y);
  }
  getPixelWrapped(x, y) {
    x = ((Math.floor(x) % this.width) + this.width) % this.width;
    y = ((Math.floor(y) % this.height) + this.height) % this.height;
    return this.getPixel(x, y);
  }
  setPixel(x, y, color) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (!this.inBounds(x, y)) return false;
    const c = normalizeColor(color);
    const i = this.index(x, y);
    this.data[i] = c.r;
    this.data[i + 1] = c.g;
    this.data[i + 2] = c.b;
    this.data[i + 3] = c.a;
    return true;
  }
  blendPixel(x, y, color, alpha = 1) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (!this.inBounds(x, y)) return false;
    const src = normalizeColor(color);
    const dst = this.getPixel(x, y);
    const sa = (src.a / 255) * clamp(alpha, 0, 1);
    const da = dst.a / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) {
      this.setPixel(x, y, { r: 0, g: 0, b: 0, a: 0 });
      return true;
    }
    const mix = (s, d) => (s * sa + d * da * (1 - sa)) / outA;
    this.setPixel(x, y, {
      r: mix(src.r, dst.r),
      g: mix(src.g, dst.g),
      b: mix(src.b, dst.b),
      a: outA * 255,
    });
    return true;
  }
  fill(color, rect = null) {
    const c = normalizeColor(color);
    const x0 = rect ? Math.max(0, Math.floor(rect.x ?? 0)) : 0;
    const y0 = rect ? Math.max(0, Math.floor(rect.y ?? 0)) : 0;
    const x1 = rect ? Math.min(this.width, x0 + Math.floor(rect.width ?? this.width)) : this.width;
    const y1 = rect ? Math.min(this.height, y0 + Math.floor(rect.height ?? this.height)) : this.height;
    for (let y = y0; y < y1; y++) {
      let i = this.index(x0, y);
      for (let x = x0; x < x1; x++, i += 4) {
        this.data[i] = c.r;
        this.data[i + 1] = c.g;
        this.data[i + 2] = c.b;
        this.data[i + 3] = c.a;
      }
    }
    return this;
  }
  clear() {
    this.data.fill(0);
    return this;
  }
  clone() {
    const img = new RGBAImage(this.width, this.height);
    img.data.set(this.data);
    return img;
  }
  copyFrom(other, dx = 0, dy = 0) {
    for (let y = 0; y < other.height; y++) {
      for (let x = 0; x < other.width; x++) {
        if (this.inBounds(x + dx, y + dy)) this.setPixel(x + dx, y + dy, other.getPixel(x, y));
      }
    }
    return this;
  }
  equals(other, tolerance = 0) {
    if (!other || this.width !== other.width || this.height !== other.height) return false;
    for (let i = 0; i < this.data.length; i++) {
      if (Math.abs(this.data[i] - other.data[i]) > tolerance) return false;
    }
    return true;
  }
  diffStats(other) {
    if (this.width !== other.width || this.height !== other.height) {
      throw new RangeError("diff requires same dimensions");
    }
    let maxDiff = 0;
    let sum = 0;
    let changed = 0;
    for (let p = 0; p < this.pixelCount; p++) {
      let pixelChanged = false;
      for (let ch = 0; ch < 4; ch++) {
        const d = Math.abs(this.data[p * 4 + ch] - other.data[p * 4 + ch]);
        if (d > maxDiff) maxDiff = d;
        sum += d;
        if (d > 0) pixelChanged = true;
      }
      if (pixelChanged) changed++;
    }
    return {
      maxDiff,
      meanAbsDiff: sum / this.data.length,
      changedPixels: changed,
      totalPixels: this.pixelCount,
      changedRatio: changed / this.pixelCount,
    };
  }
  forEachPixel(fn) {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) fn(this.getPixel(x, y), x, y);
    }
    return this;
  }
  mapPixels(fn) {
    const out = new RGBAImage(this.width, this.height);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        out.setPixel(x, y, fn(this.getPixel(x, y), x, y));
      }
    }
    return out;
  }
  mapInPlace(fn) {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        this.setPixel(x, y, fn(this.getPixel(x, y), x, y));
      }
    }
    return this;
  }
  extractChannel(channel) {
    const idx = { r: 0, g: 1, b: 2, a: 3, red: 0, green: 1, blue: 2, alpha: 3 }[channel];
    if (idx === undefined) throw new RangeError(`unknown channel ${channel}`);
    const out = new Uint8ClampedArray(this.pixelCount);
    for (let p = 0; p < this.pixelCount; p++) out[p] = this.data[p * 4 + idx];
    return out;
  }
  setChannel(channel, values) {
    const idx = { r: 0, g: 1, b: 2, a: 3, red: 0, green: 1, blue: 2, alpha: 3 }[channel];
    if (idx === undefined) throw new RangeError(`unknown channel ${channel}`);
    if (values.length !== this.pixelCount) throw new RangeError("channel length mismatch");
    for (let p = 0; p < this.pixelCount; p++) this.data[p * 4 + idx] = values[p];
    return this;
  }
  swapChannels(a, b) {
    const map = { r: 0, g: 1, b: 2, a: 3 };
    const ia = map[a];
    const ib = map[b];
    if (ia === undefined || ib === undefined) throw new RangeError("unknown channel");
    for (let p = 0; p < this.pixelCount; p++) {
      const tmp = this.data[p * 4 + ia];
      this.data[p * 4 + ia] = this.data[p * 4 + ib];
      this.data[p * 4 + ib] = tmp;
    }
    return this;
  }
  sampleBilinear(u, v) {
    const x = clamp(u, 0, this.width - 1);
    const y = clamp(v, 0, this.height - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(this.width - 1, x0 + 1);
    const y1 = Math.min(this.height - 1, y0 + 1);
    const fx = x - x0;
    const fy = y - y0;
    const p00 = this.getPixel(x0, y0);
    const p10 = this.getPixel(x1, y0);
    const p01 = this.getPixel(x0, y1);
    const p11 = this.getPixel(x1, y1);
    const mix = (a, b, c, d) => lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
    return {
      r: mix(p00.r, p10.r, p01.r, p11.r),
      g: mix(p00.g, p10.g, p01.g, p11.g),
      b: mix(p00.b, p10.b, p01.b, p11.b),
      a: mix(p00.a, p10.a, p01.a, p11.a),
    };
  }
  premultiply() {
    for (let i = 0; i < this.data.length; i += 4) {
      const a = this.data[i + 3] / 255;
      this.data[i] *= a;
      this.data[i + 1] *= a;
      this.data[i + 2] *= a;
    }
    return this;
  }
  unpremultiply() {
    for (let i = 0; i < this.data.length; i += 4) {
      const a = this.data[i + 3] / 255;
      if (a > 0) {
        this.data[i] = clampByte(this.data[i] / a);
        this.data[i + 1] = clampByte(this.data[i + 1] / a);
        this.data[i + 2] = clampByte(this.data[i + 2] / a);
      }
    }
    return this;
  }
  boundingBoxOfNonTransparent(threshold = 0) {
    let minX = this.width;
    let minY = this.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.data[this.index(x, y) + 3] > threshold) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }
  averageColor() {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let i = 0; i < this.data.length; i += 4) {
      r += this.data[i];
      g += this.data[i + 1];
      b += this.data[i + 2];
      a += this.data[i + 3];
    }
    const n = this.pixelCount;
    return { r: r / n, g: g / n, b: b / n, a: a / n };
  }
  toJSON() {
    return { width: this.width, height: this.height, data: Array.from(this.data) };
  }
  static fromJSON(json) {
    return RGBAImage.fromData(json.width, json.height, Uint8ClampedArray.from(json.data));
  }
}
export function createImage(width, height, fill) {
  return new RGBAImage(width, height, fill);
}
