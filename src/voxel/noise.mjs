export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash2(seed, x, y) {
  let h = seed >>> 0;
  h = Math.imul(h ^ (x | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (y | 0), 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
export function hash3(seed, x, y, z) {
  let h = seed >>> 0;
  h = Math.imul(h ^ (x | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (y | 0), 0x165667b1);
  h = Math.imul(h ^ (z | 0), 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function smoothstep(t) {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}
export function smootherstep(t) {
  const c = Math.min(1, Math.max(0, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function clamp(v, lo, hi) {
  if (v < lo) {
    return lo;
  }
  if (v > hi) {
    return hi;
  }
  return v;
}
export function valueNoise2(seed, x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = smootherstep(xf);
  const v = smootherstep(yf);
  const a = hash2(seed, xi, yi);
  const b = hash2(seed, xi + 1, yi);
  const c = hash2(seed, xi, yi + 1);
  const d = hash2(seed, xi + 1, yi + 1);
  const ab = lerp(a, b, u);
  const cd = lerp(c, d, u);
  return lerp(ab, cd, v) * 2 - 1;
}
export function valueNoise3(seed, x, y, z) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = smootherstep(xf);
  const v = smootherstep(yf);
  const w = smootherstep(zf);
  const c000 = hash3(seed, xi, yi, zi);
  const c100 = hash3(seed, xi + 1, yi, zi);
  const c010 = hash3(seed, xi, yi + 1, zi);
  const c110 = hash3(seed, xi + 1, yi + 1, zi);
  const c001 = hash3(seed, xi, yi, zi + 1);
  const c101 = hash3(seed, xi + 1, yi, zi + 1);
  const c011 = hash3(seed, xi, yi + 1, zi + 1);
  const c111 = hash3(seed, xi + 1, yi + 1, zi + 1);
  const x00 = lerp(c000, c100, u);
  const x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u);
  const x11 = lerp(c011, c111, u);
  const y0 = lerp(x00, x10, v);
  const y1 = lerp(x01, x11, v);
  return lerp(y0, y1, w) * 2 - 1;
}
const GRAD2 = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
export function gradientNoise2(seed, x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = smootherstep(xf);
  const v = smootherstep(yf);
  function corner(cx, cy, dx, dy) {
    const g = GRAD2[Math.floor(hash2(seed, cx, cy) * 8) % 8];
    return g[0] * dx + g[1] * dy;
  }
  const n00 = corner(xi, yi, xf, yf);
  const n10 = corner(xi + 1, yi, xf - 1, yf);
  const n01 = corner(xi, yi + 1, xf, yf - 1);
  const n11 = corner(xi + 1, yi + 1, xf - 1, yf - 1);
  const nx0 = lerp(n00, n10, u);
  const nx1 = lerp(n01, n11, u);
  return clamp(lerp(nx0, nx1, v) * 1.4142, -1, 1);
}
export function fbm2(seed, x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2(seed + o * 1013, x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm === 0 ? 0 : sum / norm;
}
export function fbm3(seed, x, y, z, octaves = 3, lacunarity = 2, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise3(seed + o * 7919, x * freq, y * freq, z * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm === 0 ? 0 : sum / norm;
}
export function ridged2(seed, x, y, octaves = 4) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(valueNoise2(seed + o * 31337, x * freq, y * freq));
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return norm === 0 ? 0 : (sum / norm) * 2 - 1;
}
export function billow2(seed, x, y, octaves = 4) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * Math.abs(valueNoise2(seed + o * 5557, x * freq, y * freq));
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm === 0 ? 0 : (sum / norm) * 2 - 1;
}
export function domainWarp2(seed, x, y, strength = 1) {
  const qx = fbm2(seed + 11, x, y, 3);
  const qy = fbm2(seed + 23, x + 5.2, y + 1.3, 3);
  const rx = fbm2(seed + 37, x + strength * qx + 1.7, y + strength * qy + 9.2, 3);
  const ry = fbm2(seed + 53, x + strength * qx + 8.3, y + strength * qy + 2.8, 3);
  return fbm2(seed, x + strength * rx, y + strength * ry, 4);
}
export function worley2(seed, x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = Infinity;
  let f2 = Infinity;
  let cellId = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx;
      const cy = yi + dy;
      const px = cx + hash2(seed, cx, cy);
      const py = cy + hash2(seed + 999, cx, cy);
      const ddx = px - x;
      const ddy = py - y;
      const dist = Math.sqrt(ddx * ddx + ddy * ddy);
      if (dist < f1) {
        f2 = f1;
        f1 = dist;
        cellId = hash2(seed + 4242, cx, cy);
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }
  return { f1, f2, edge: f2 - f1, cellId };
}
export class NoiseField {
  constructor(seed) {
    this.seed = seed >>> 0;
  }
  value2(x, y) {
    return valueNoise2(this.seed, x, y);
  }
  value3(x, y, z) {
    return valueNoise3(this.seed, x, y, z);
  }
  gradient2(x, y) {
    return gradientNoise2(this.seed, x, y);
  }
  fbm2(x, y, octaves) {
    return fbm2(this.seed, x, y, octaves);
  }
  fbm3(x, y, z, octaves) {
    return fbm3(this.seed, x, y, z, octaves);
  }
  ridged2(x, y, octaves) {
    return ridged2(this.seed, x, y, octaves);
  }
  warp2(x, y, strength) {
    return domainWarp2(this.seed, x, y, strength);
  }
  worley2(x, y) {
    return worley2(this.seed, x, y);
  }
  offset(salt) {
    return new NoiseField((this.seed ^ Math.imul(salt | 0, 0x9e3779b1)) >>> 0);
  }
}
export function splineSample(points, t) {
  if (points.length === 0) {
    return 0;
  }
  if (t <= points[0][0]) {
    return points[0][1];
  }
  const last = points[points.length - 1];
  if (t >= last[0]) {
    return last[1];
  }
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (t >= x0 && t <= x1) {
      const local = x1 === x0 ? 0 : (t - x0) / (x1 - x0);
      return lerp(y0, y1, smootherstep(local));
    }
  }
  return last[1];
}
export class Random {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.nextFloat = mulberry32(this.seed);
  }
  float() {
    return this.nextFloat();
  }
  range(lo, hi) {
    return lo + this.nextFloat() * (hi - lo);
  }
  int(lo, hiInclusive) {
    return lo + Math.floor(this.nextFloat() * (hiInclusive - lo + 1));
  }
  chance(p) {
    return this.nextFloat() < p;
  }
  pick(array) {
    if (array.length === 0) {
      return undefined;
    }
    return array[Math.floor(this.nextFloat() * array.length)];
  }
  shuffle(array) {
    const out = [...array];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.nextFloat() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  gaussian(mean = 0, stddev = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) {
      u = this.nextFloat();
    }
    while (v === 0) {
      v = this.nextFloat();
    }
    const mag = Math.sqrt(-2 * Math.log(u));
    return mean + stddev * mag * Math.cos(2 * Math.PI * v);
  }
  fork(salt) {
    return new Random((this.seed ^ Math.imul(salt | 0, 0x85ebca6b)) >>> 0);
  }
}
