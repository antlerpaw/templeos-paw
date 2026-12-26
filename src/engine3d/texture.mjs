import { clamp, clamp01, lerp, fract, fbm2, seededRandom } from './math3d.mjs';
export class Color {
  constructor(r = 0, g = 0, b = 0, a = 1) {
    this.r = r;
    this.g = g;
    this.b = b;
    this.a = a;
  }
  static black() {
    return new Color(0, 0, 0, 1);
  }
  static white() {
    return new Color(1, 1, 1, 1);
  }
  static fromBytes(r, g, b, a = 255) {
    return new Color(r / 255, g / 255, b / 255, a / 255);
  }
  static fromHex(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h, 16);
    if (h.length === 6) return Color.fromBytes((n >> 16) & 255, (n >> 8) & 255, n & 255);
    if (h.length === 8) return Color.fromBytes((n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);
    if (h.length === 3) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      return Color.fromBytes(r, g, b);
    }
    throw new Error(`invalid hex color: ${hex}`);
  }
  static fromHSV(h, s, v, a = 1) {
    const hh = ((h % 1) + 1) % 1;
    const i = Math.floor(hh * 6);
    const f = hh * 6 - i;
    const p = v * (1 - s);
    const q = v * (1 - f * s);
    const t = v * (1 - (1 - f) * s);
    const table = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]];
    const [r, g, b] = table[i % 6];
    return new Color(r, g, b, a);
  }
  static fromHSL(h, s, l, a = 1) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hh = (((h % 1) + 1) % 1) * 6;
    const x = c * (1 - Math.abs((hh % 2) - 1));
    const m = l - c / 2;
    const table = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]];
    const [r, g, b] = table[Math.floor(hh) % 6];
    return new Color(r + m, g + m, b + m, a);
  }
  clone() {
    return new Color(this.r, this.g, this.b, this.a);
  }
  add(c) {
    return new Color(this.r + c.r, this.g + c.g, this.b + c.b, this.a + c.a);
  }
  sub(c) {
    return new Color(this.r - c.r, this.g - c.g, this.b - c.b, this.a - c.a);
  }
  scale(s) {
    return new Color(this.r * s, this.g * s, this.b * s, this.a * s);
  }
  mul(c) {
    return new Color(this.r * c.r, this.g * c.g, this.b * c.b, this.a * c.a);
  }
  lerp(c, t) {
    return new Color(lerp(this.r, c.r, t), lerp(this.g, c.g, t), lerp(this.b, c.b, t), lerp(this.a, c.a, t));
  }
  clamp01() {
    return new Color(clamp01(this.r), clamp01(this.g), clamp01(this.b), clamp01(this.a));
  }
  luminance() {
    return 0.2126 * this.r + 0.7152 * this.g + 0.0722 * this.b;
  }
  grayscale() {
    const l = this.luminance();
    return new Color(l, l, l, this.a);
  }
  saturate(amount) {
    const l = this.luminance();
    return new Color(lerp(l, this.r, amount), lerp(l, this.g, amount), lerp(l, this.b, amount), this.a);
  }
  gammaCorrect(gamma = 2.2) {
    const inv = 1 / gamma;
    return new Color(Math.pow(Math.max(0, this.r), inv), Math.pow(Math.max(0, this.g), inv), Math.pow(Math.max(0, this.b), inv), this.a);
  }
  toLinear(gamma = 2.2) {
    return new Color(Math.pow(Math.max(0, this.r), gamma), Math.pow(Math.max(0, this.g), gamma), Math.pow(Math.max(0, this.b), gamma), this.a);
  }
  alphaOver(bg) {
    const a = this.a;
    return new Color(
      this.r * a + bg.r * (1 - a),
      this.g * a + bg.g * (1 - a),
      this.b * a + bg.b * (1 - a),
      a + bg.a * (1 - a),
    );
  }
  toBytes() {
    const c = this.clamp01();
    return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), Math.round(c.a * 255)];
  }
  toHex() {
    const [r, g, b] = this.toBytes();
    const part = (v) => v.toString(16).padStart(2, '0');
    return `#${part(r)}${part(g)}${part(b)}`;
  }
  toHSV() {
    const max = Math.max(this.r, this.g, this.b);
    const min = Math.min(this.r, this.g, this.b);
    const d = max - min;
    let h = 0;
    if (d > 1e-9) {
      if (max === this.r) h = ((this.g - this.b) / d) % 6;
      else if (max === this.g) h = (this.b - this.r) / d + 2;
      else h = (this.r - this.g) / d + 4;
      h /= 6;
      if (h < 0) h += 1;
    }
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
  }
  equals(c, eps = 1e-6) {
    return Math.abs(this.r - c.r) <= eps && Math.abs(this.g - c.g) <= eps && Math.abs(this.b - c.b) <= eps;
  }
}
export const PALETTE16 = [
  new Color(0, 0, 0), new Color(0, 0, 170 / 255), new Color(0, 170 / 255, 0), new Color(0, 170 / 255, 170 / 255),
  new Color(170 / 255, 0, 0), new Color(170 / 255, 0, 170 / 255), new Color(170 / 255, 85 / 255, 0), new Color(170 / 255, 170 / 255, 170 / 255),
  new Color(85 / 255, 85 / 255, 85 / 255), new Color(85 / 255, 85 / 255, 1), new Color(85 / 255, 1, 85 / 255), new Color(85 / 255, 1, 1),
  new Color(1, 85 / 255, 85 / 255), new Color(1, 85 / 255, 1), new Color(1, 1, 85 / 255), new Color(1, 1, 1),
];
export function nearestPaletteIndex(color, palette = PALETTE16) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    const dr = (color.r - p.r) * 0.3;
    const dg = (color.g - p.g) * 0.59;
    const db = (color.b - p.b) * 0.11;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}
export const WrapMode = { Repeat: 'repeat', Clamp: 'clamp', Mirror: 'mirror' };
export const FilterMode = { Nearest: 'nearest', Bilinear: 'bilinear', Trilinear: 'trilinear' };
export function wrapCoordinate(u, mode) {
  if (mode === WrapMode.Clamp) return clamp01(u);
  if (mode === WrapMode.Mirror) {
    const m = ((u % 2) + 2) % 2;
    return m <= 1 ? m : 2 - m;
  }
  return fract(u);
}
export class Texture {
  constructor(width, height, data) {
    this.width = width;
    this.height = height;
    this.data = data ? Uint8ClampedArray.from(data) : new Uint8ClampedArray(width * height * 4);
    this.wrapS = WrapMode.Repeat;
    this.wrapT = WrapMode.Repeat;
    this.filter = FilterMode.Bilinear;
    this.mipmaps = [];
    this.anisotropy = 1;
  }
  static solid(width, height, color) {
    const tex = new Texture(width, height);
    tex.fill(color);
    return tex;
  }
  static checker(size, cells, colorA, colorB) {
    const tex = new Texture(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const cx = Math.floor((x / size) * cells);
        const cy = Math.floor((y / size) * cells);
        tex.setPixel(x, y, (cx + cy) % 2 === 0 ? colorA : colorB);
      }
    }
    return tex;
  }
  static gradient(width, height, colorA, colorB, vertical = false) {
    const tex = new Texture(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = vertical ? y / Math.max(1, height - 1) : x / Math.max(1, width - 1);
        tex.setPixel(x, y, colorA.lerp(colorB, t));
      }
    }
    return tex;
  }
  static noise(width, height, scale = 4, octaves = 4, colorA = Color.black(), colorB = Color.white()) {
    const tex = new Texture(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const n = fbm2((x / width) * scale, (y / height) * scale, octaves);
        tex.setPixel(x, y, colorA.lerp(colorB, n));
      }
    }
    return tex;
  }
  static bricks(width, height, brickW, brickH, mortar, brick) {
    const tex = new Texture(width, height);
    const rand = seededRandom(12345);
    const shades = new Map();
    for (let y = 0; y < height; y++) {
      const row = Math.floor(y / brickH);
      const offset = row % 2 === 0 ? 0 : brickW / 2;
      for (let x = 0; x < width; x++) {
        const bx = Math.floor((x + offset) / brickW);
        const localX = (x + offset) % brickW;
        const localY = y % brickH;
        if (localX < 2 || localY < 2) {
          tex.setPixel(x, y, mortar);
        } else {
          const key = `${row}:${bx}`;
          if (!shades.has(key)) shades.set(key, 0.85 + rand() * 0.3);
          tex.setPixel(x, y, brick.scale(shades.get(key)));
        }
      }
    }
    return tex;
  }
  static radialGradient(size, inner, outer) {
    const tex = new Texture(size, size);
    const half = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - half, y - half) / half;
        tex.setPixel(x, y, inner.lerp(outer, clamp01(d)));
      }
    }
    return tex;
  }
  fill(color) {
    const [r, g, b, a] = color.toBytes();
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = a;
    }
    return this;
  }
  index(x, y) {
    return (y * this.width + x) * 4;
  }
  getPixel(x, y) {
    const cx = clamp(Math.floor(x), 0, this.width - 1);
    const cy = clamp(Math.floor(y), 0, this.height - 1);
    const i = this.index(cx, cy);
    return Color.fromBytes(this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]);
  }
  setPixel(x, y, color) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return this;
    const i = this.index(Math.floor(x), Math.floor(y));
    const [r, g, b, a] = color.toBytes();
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = a;
    return this;
  }
  sampleNearest(u, v, level = 0) {
    const src = this.levelData(level);
    const su = wrapCoordinate(u, this.wrapS);
    const sv = wrapCoordinate(v, this.wrapT);
    const x = Math.min(src.width - 1, Math.floor(su * src.width));
    const y = Math.min(src.height - 1, Math.floor(sv * src.height));
    const i = (y * src.width + x) * 4;
    return Color.fromBytes(src.data[i], src.data[i + 1], src.data[i + 2], src.data[i + 3]);
  }
  sampleBilinear(u, v, level = 0) {
    const src = this.levelData(level);
    const su = wrapCoordinate(u, this.wrapS);
    const sv = wrapCoordinate(v, this.wrapT);
    const fx = su * src.width - 0.5;
    const fy = sv * src.height - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const wrapX = (x) => this.wrapIndex(x, src.width, this.wrapS);
    const wrapY = (y) => this.wrapIndex(y, src.height, this.wrapT);
    const c00 = this.texelAt(src, wrapX(x0), wrapY(y0));
    const c10 = this.texelAt(src, wrapX(x0 + 1), wrapY(y0));
    const c01 = this.texelAt(src, wrapX(x0), wrapY(y0 + 1));
    const c11 = this.texelAt(src, wrapX(x0 + 1), wrapY(y0 + 1));
    const top = c00.lerp(c10, tx);
    const bottom = c01.lerp(c11, tx);
    return top.lerp(bottom, ty);
  }
  wrapIndex(i, size, mode) {
    if (mode === WrapMode.Clamp) return clamp(i, 0, size - 1);
    if (mode === WrapMode.Mirror) {
      const period = size * 2;
      const m = ((i % period) + period) % period;
      return m < size ? m : period - 1 - m;
    }
    return ((i % size) + size) % size;
  }
  texelAt(src, x, y) {
    const i = (y * src.width + x) * 4;
    return Color.fromBytes(src.data[i], src.data[i + 1], src.data[i + 2], src.data[i + 3]);
  }
  levelData(level) {
    const idx = clamp(Math.floor(level), 0, this.mipmaps.length);
    if (idx === 0) return { width: this.width, height: this.height, data: this.data };
    return this.mipmaps[idx - 1];
  }
  maxMipLevel() {
    return this.mipmaps.length;
  }
  generateMipmaps() {
    this.mipmaps = [];
    let srcW = this.width;
    let srcH = this.height;
    let srcData = this.data;
    while (srcW > 1 || srcH > 1) {
      const dstW = Math.max(1, Math.floor(srcW / 2));
      const dstH = Math.max(1, Math.floor(srcH / 2));
      const dst = new Uint8ClampedArray(dstW * dstH * 4);
      for (let y = 0; y < dstH; y++) {
        for (let x = 0; x < dstW; x++) {
          for (let ch = 0; ch < 4; ch++) {
            let sum = 0;
            let count = 0;
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                const sx = Math.min(srcW - 1, x * 2 + dx);
                const sy = Math.min(srcH - 1, y * 2 + dy);
                sum += srcData[(sy * srcW + sx) * 4 + ch];
                count++;
              }
            }
            dst[(y * dstW + x) * 4 + ch] = Math.round(sum / count);
          }
        }
      }
      this.mipmaps.push({ width: dstW, height: dstH, data: dst });
      srcW = dstW;
      srcH = dstH;
      srcData = dst;
    }
    return this;
  }
  sample(u, v, lod = 0) {
    if (this.filter === FilterMode.Nearest) return this.sampleNearest(u, v, Math.round(lod));
    if (this.filter === FilterMode.Trilinear && this.mipmaps.length > 0) {
      const clampedLod = clamp(lod, 0, this.maxMipLevel());
      const lo = Math.floor(clampedLod);
      const hi = Math.min(this.maxMipLevel(), lo + 1);
      const frac = clampedLod - lo;
      const cLo = this.sampleBilinear(u, v, lo);
      if (frac < 1e-6 || lo === hi) return cLo;
      const cHi = this.sampleBilinear(u, v, hi);
      return cLo.lerp(cHi, frac);
    }
    return this.sampleBilinear(u, v, Math.round(clamp(lod, 0, this.maxMipLevel())));
  }
  estimateLod(dudx, dvdx, dudy, dvdy) {
    const rhoX = Math.hypot(dudx * this.width, dvdx * this.height);
    const rhoY = Math.hypot(dudy * this.width, dvdy * this.height);
    const rho = Math.max(rhoX, rhoY);
    if (rho <= 1) return 0;
    return Math.log2(rho);
  }
  flipVertical() {
    const rowBytes = this.width * 4;
    const tmp = new Uint8ClampedArray(rowBytes);
    for (let y = 0; y < Math.floor(this.height / 2); y++) {
      const top = y * rowBytes;
      const bottom = (this.height - 1 - y) * rowBytes;
      tmp.set(this.data.subarray(top, top + rowBytes));
      this.data.copyWithin(top, bottom, bottom + rowBytes);
      this.data.set(tmp, bottom);
    }
    return this;
  }
  flipHorizontal() {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < Math.floor(this.width / 2); x++) {
        const a = this.index(x, y);
        const b = this.index(this.width - 1 - x, y);
        for (let ch = 0; ch < 4; ch++) {
          const tmp = this.data[a + ch];
          this.data[a + ch] = this.data[b + ch];
          this.data[b + ch] = tmp;
        }
      }
    }
    return this;
  }
  resize(newWidth, newHeight, bilinear = true) {
    const out = new Texture(newWidth, newHeight);
    out.wrapS = WrapMode.Clamp;
    out.wrapT = WrapMode.Clamp;
    for (let y = 0; y < newHeight; y++) {
      for (let x = 0; x < newWidth; x++) {
        const u = (x + 0.5) / newWidth;
        const v = (y + 0.5) / newHeight;
        out.setPixel(x, y, bilinear ? this.sampleBilinear(u, v) : this.sampleNearest(u, v));
      }
    }
    return out;
  }
  blit(source, destX, destY) {
    for (let y = 0; y < source.height; y++) {
      for (let x = 0; x < source.width; x++) {
        const dx = destX + x;
        const dy = destY + y;
        if (dx < 0 || dy < 0 || dx >= this.width || dy >= this.height) continue;
        const src = source.getPixel(x, y);
        const dst = this.getPixel(dx, dy);
        this.setPixel(dx, dy, src.alphaOver(dst));
      }
    }
    return this;
  }
  applyColorMatrix(matrix) {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const c = this.getPixel(x, y);
        const r = matrix[0] * c.r + matrix[1] * c.g + matrix[2] * c.b + matrix[3];
        const g = matrix[4] * c.r + matrix[5] * c.g + matrix[6] * c.b + matrix[7];
        const b = matrix[8] * c.r + matrix[9] * c.g + matrix[10] * c.b + matrix[11];
        this.setPixel(x, y, new Color(r, g, b, c.a));
      }
    }
    return this;
  }
  invert() {
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = 255 - this.data[i];
      this.data[i + 1] = 255 - this.data[i + 1];
      this.data[i + 2] = 255 - this.data[i + 2];
    }
    return this;
  }
  clone() {
    const tex = new Texture(this.width, this.height, this.data);
    tex.wrapS = this.wrapS;
    tex.wrapT = this.wrapT;
    tex.filter = this.filter;
    return tex;
  }
  averageColor() {
    let r = 0;
    let g = 0;
    let b = 0;
    const count = this.width * this.height;
    for (let i = 0; i < this.data.length; i += 4) {
      r += this.data[i];
      g += this.data[i + 1];
      b += this.data[i + 2];
    }
    return Color.fromBytes(r / count, g / count, b / count);
  }
}
export class CubeTexture {
  constructor(faces) {
    if (faces.length !== 6) throw new Error('cube texture needs 6 faces');
    this.faces = faces;
  }
  static solidFaces(colors) {
    return new CubeTexture(colors.map((c) => Texture.solid(4, 4, c)));
  }
  sampleDirection(dir) {
    const ax = Math.abs(dir.x);
    const ay = Math.abs(dir.y);
    const az = Math.abs(dir.z);
    let face = 0;
    let u = 0;
    let v = 0;
    if (ax >= ay && ax >= az) {
      face = dir.x > 0 ? 0 : 1;
      u = dir.x > 0 ? -dir.z / ax : dir.z / ax;
      v = dir.y / ax;
    } else if (ay >= ax && ay >= az) {
      face = dir.y > 0 ? 2 : 3;
      u = dir.x / ay;
      v = dir.y > 0 ? dir.z / ay : -dir.z / ay;
    } else {
      face = dir.z > 0 ? 4 : 5;
      u = dir.z > 0 ? dir.x / az : -dir.x / az;
      v = dir.y / az;
    }
    return this.faces[face].sample((u + 1) / 2, (1 - v) / 2);
  }
}
export function gradientStops(stops, t) {
  if (stops.length === 0) return Color.black();
  if (t <= stops[0].at) return stops[0].color.clone();
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i].at) {
      const local = (t - stops[i - 1].at) / Math.max(1e-9, stops[i].at - stops[i - 1].at);
      return stops[i - 1].color.lerp(stops[i].color, local);
    }
  }
  return stops[stops.length - 1].color.clone();
}
