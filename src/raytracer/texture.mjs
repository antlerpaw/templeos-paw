import { Vec3, clamp, clamp01, lerp } from './vec.mjs';
import { hashCombine } from './rng.mjs';
export class Texture {
  value(u, v, point) { throw new Error('abstract'); }
}
export class SolidTexture extends Texture {
  constructor(color) { super(); this.color = Vec3.of(color); }
  value() { return this.color.clone(); }
}
export class CheckerTexture extends Texture {
  constructor(scale = 1, even = [1, 1, 1], odd = [0, 0, 0]) {
    super(); this.scale = scale; this.even = asTexture(even); this.odd = asTexture(odd);
  }
  value(u, v, point) {
    const s = Math.floor(this.scale * point.x) + Math.floor(this.scale * point.y) + Math.floor(this.scale * point.z);
    return (s % 2 === 0 ? this.even : this.odd).value(u, v, point);
  }
}
export class CheckerUVTexture extends Texture {
  constructor(cellsU = 8, cellsV = 8, even = [1, 1, 1], odd = [0, 0, 0]) {
    super(); this.cellsU = cellsU; this.cellsV = cellsV; this.even = asTexture(even); this.odd = asTexture(odd);
  }
  value(u, v, point) {
    const s = Math.floor(u * this.cellsU) + Math.floor(v * this.cellsV);
    return (s % 2 === 0 ? this.even : this.odd).value(u, v, point);
  }
}
export class GradientTexture extends Texture {
  constructor(bottom, top, axis = 1, lo = -1, hi = 1) {
    super(); this.bottom = Vec3.of(bottom); this.top = Vec3.of(top); this.axis = axis; this.lo = lo; this.hi = hi;
  }
  value(u, v, point) {
    const t = clamp01((point.get(this.axis) - this.lo) / (this.hi - this.lo));
    return this.bottom.lerp(this.top, t);
  }
}
export class StripesTexture extends Texture {
  constructor(scale = 1, a = [1, 1, 1], b = [0, 0, 0], axis = 0) {
    super(); this.scale = scale; this.a = asTexture(a); this.b = asTexture(b); this.axis = axis;
  }
  value(u, v, point) {
    return Math.sin(point.get(this.axis) * this.scale * Math.PI * 2) > 0 ? this.a.value(u, v, point) : this.b.value(u, v, point);
  }
}
function latticeHash(ix, iy, iz, seed = 0) {
  let h = hashCombine(seed, ix * 374761393);
  h = hashCombine(h, iy * 668265263);
  h = hashCombine(h, iz * 2147483647);
  return (h >>> 0) / 4294967296;
}
export function valueNoise3(point, seed = 0) {
  const ix = Math.floor(point.x), iy = Math.floor(point.y), iz = Math.floor(point.z);
  const fx = point.x - ix, fy = point.y - iy, fz = point.z - iz;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => lerp(a, b, t);
  const c000 = latticeHash(ix, iy, iz, seed), c100 = latticeHash(ix + 1, iy, iz, seed);
  const c010 = latticeHash(ix, iy + 1, iz, seed), c110 = latticeHash(ix + 1, iy + 1, iz, seed);
  const c001 = latticeHash(ix, iy, iz + 1, seed), c101 = latticeHash(ix + 1, iy, iz + 1, seed);
  const c011 = latticeHash(ix, iy + 1, iz + 1, seed), c111 = latticeHash(ix + 1, iy + 1, iz + 1, seed);
  return l(l(l(c000, c100, sx), l(c010, c110, sx), sy), l(l(c001, c101, sx), l(c011, c111, sx), sy), sz);
}
export function fbm3(point, octaves = 4, lacunarity = 2, gain = 0.5, seed = 0) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3(point.scale(freq), seed + i * 101);
    norm += amp; amp *= gain; freq *= lacunarity;
  }
  return sum / norm;
}
export class NoiseTexture extends Texture {
  constructor(scale = 1, colorA = [0, 0, 0], colorB = [1, 1, 1], octaves = 4, seed = 0) {
    super(); this.scale = scale; this.a = Vec3.of(colorA); this.b = Vec3.of(colorB); this.octaves = octaves; this.seed = seed;
  }
  value(u, v, point) {
    const n = fbm3(point.scale(this.scale), this.octaves, 2, 0.5, this.seed);
    return this.a.lerp(this.b, clamp01(n));
  }
}
export class MarbleTexture extends Texture {
  constructor(scale = 1, colorA = [0.1, 0.1, 0.1], colorB = [1, 1, 1], octaves = 5) {
    super(); this.scale = scale; this.a = Vec3.of(colorA); this.b = Vec3.of(colorB); this.octaves = octaves;
  }
  value(u, v, point) {
    const turb = fbm3(point.scale(this.scale), this.octaves) * 8;
    const n = 0.5 * (1 + Math.sin(this.scale * point.z + turb));
    return this.a.lerp(this.b, n);
  }
}
export class ImageTexture extends Texture {
  constructor(width, height, data, { wrap = 'repeat', flipY = true } = {}) {
    super(); this.width = width; this.height = height; this.data = data; this.wrap = wrap; this.flipY = flipY;
  }
  static fromPixels(width, height, pixels) {
    const data = new Float32Array(width * height * 3);
    pixels.forEach((p, i) => { const c = Vec3.of(p); data[i * 3] = c.x; data[i * 3 + 1] = c.y; data[i * 3 + 2] = c.z; });
    return new ImageTexture(width, height, data);
  }
  wrapCoord(t) {
    if (this.wrap === 'clamp') return clamp01(t);
    if (this.wrap === 'mirror') { const m = Math.abs(t % 2); return m > 1 ? 2 - m : m; }
    return t - Math.floor(t);
  }
  texel(x, y) {
    const cx = ((x % this.width) + this.width) % this.width;
    const cy = ((y % this.height) + this.height) % this.height;
    const i = (cy * this.width + cx) * 3;
    return new Vec3(this.data[i], this.data[i + 1], this.data[i + 2]);
  }
  value(u, v) {
    const uu = this.wrapCoord(u), vv = this.wrapCoord(this.flipY ? 1 - v : v);
    const x = uu * (this.width - 1), y = vv * (this.height - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const c00 = this.texel(x0, y0), c10 = this.texel(x0 + 1, y0);
    const c01 = this.texel(x0, y0 + 1), c11 = this.texel(x0 + 1, y0 + 1);
    return c00.lerp(c10, fx).lerp(c01.lerp(c11, fx), fy);
  }
}
export function asTexture(v) {
  if (v instanceof Texture) return v;
  if (v && typeof v === 'object' && !Array.isArray(v) && v.type) return textureFromJSON(v);
  return new SolidTexture(v);
}
export function textureFromJSON(spec) {
  if (spec == null) return new SolidTexture([1, 1, 1]);
  if (Array.isArray(spec) || typeof spec === 'number') return new SolidTexture(spec);
  switch (spec.type) {
    case 'solid': return new SolidTexture(spec.color);
    case 'checker': return new CheckerTexture(spec.scale ?? 1, spec.even ?? [1, 1, 1], spec.odd ?? [0, 0, 0]);
    case 'checkerUV': return new CheckerUVTexture(spec.cellsU ?? 8, spec.cellsV ?? 8, spec.even, spec.odd);
    case 'gradient': return new GradientTexture(spec.bottom, spec.top, spec.axis ?? 1, spec.lo ?? -1, spec.hi ?? 1);
    case 'stripes': return new StripesTexture(spec.scale ?? 1, spec.a, spec.b, spec.axis ?? 0);
    case 'noise': return new NoiseTexture(spec.scale ?? 1, spec.colorA, spec.colorB, spec.octaves ?? 4, spec.seed ?? 0);
    case 'marble': return new MarbleTexture(spec.scale ?? 1, spec.colorA, spec.colorB, spec.octaves ?? 5);
    default: throw new Error(`unknown texture type: ${spec.type}`);
  }
}
export function blendTextures(a, b, t) {
  return new class extends Texture {
    value(u, v, p) { return asTexture(a).value(u, v, p).lerp(asTexture(b).value(u, v, p), t); }
  }();
}
