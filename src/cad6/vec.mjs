export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const EPS = 1e-12;
export function clamp(x, lo, hi) {
  if (x < lo) return lo;
  if (x > hi) return hi;
  return x;
}
export function isFiniteNumber(x) {
  return typeof x === 'number' && Number.isFinite(x);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function sign(x) {
  if (x > 0) return 1;
  if (x < 0) return -1;
  return 0;
}
export function vec(x = 0, y = 0, z = 0) {
  return [x, y, z];
}
export function vec2(x = 0, y = 0) {
  return [x, y];
}
export function cloneVec(a) {
  return [a[0], a[1], a[2]];
}
export function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function neg(a) {
  return [-a[0], -a[1], -a[2]];
}
export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function cross(a, b) {
  const x = a[1] * b[2] - a[2] * b[1];
  const y = a[2] * b[0] - a[0] * b[2];
  const z = a[0] * b[1] - a[1] * b[0];
  return [x, y, z];
}
export function lengthSq(a) {
  return dot(a, a);
}
export function length(a) {
  return Math.sqrt(lengthSq(a));
}
export function normalize(a) {
  const n = length(a);
  if (n < EPS) throw new RangeError('cannot normalize near-zero vector');
  return scale(a, 1 / n);
}
export function distance(a, b) {
  return length(sub(a, b));
}
export function angleBetween(a, b) {
  const c = clamp(dot(normalize(a), normalize(b)), -1, 1);
  return Math.acos(c);
}
export function reflectDir(d, n) {
  const k = 2 * dot(d, n);
  return normalize(sub(d, scale(n, k)));
}
export function refractDir(d, n, n1, n2) {
  const eta = n1 / n2;
  let cosI = -dot(d, n);
  let normal = n;
  let ratio = eta;
  if (cosI < 0) {
    cosI = -cosI;
    normal = neg(n);
    ratio = n2 / n1;
  }
  const sin2T = ratio * ratio * (1 - cosI * cosI);
  if (sin2T > 1) return null;
  const cosT = Math.sqrt(1 - sin2T);
  const a = scale(d, ratio);
  const b = scale(normal, ratio * cosI - cosT);
  return normalize(add(a, b));
}
export function fresnelReflectance(cosI, n1, n2) {
  const sin2T = (n1 / n2) ** 2 * (1 - cosI * cosI);
  if (sin2T >= 1) return { rs: 1, rp: 1, r: 1, t: 0, tir: true, cosT: 0 };
  const cosT = Math.sqrt(1 - sin2T);
  const rsNum = n1 * cosI - n2 * cosT;
  const rsDen = n1 * cosI + n2 * cosT;
  const rpNum = n1 * cosT - n2 * cosI;
  const rpDen = n1 * cosT + n2 * cosI;
  const rs = (rsNum / rsDen) ** 2;
  const rp = (rpNum / rpDen) ** 2;
  const r = 0.5 * (rs + rp);
  return { rs, rp, r, t: 1 - r, tir: false, cosT };
}
export function mat3Identity() {
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
}
export function mat3Mul(A, B) {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += A[i][k] * B[k][j];
      C[i][j] = s;
    }
  }
  return C;
}
export function mat3Vec(A, v) {
  return [
    A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2],
    A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2],
    A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2],
  ];
}
export function mat3Transpose(A) {
  return [
    [A[0][0], A[1][0], A[2][0]],
    [A[0][1], A[1][1], A[2][1]],
    [A[0][2], A[1][2], A[2][2]],
  ];
}
export function mat3Det(A) {
  const a = A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]);
  const b = A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]);
  const c = A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  return a - b + c;
}
export function rotationX(deg) {
  const t = deg * DEG;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [[1, 0, 0], [0, c, -s], [0, s, c]];
}
export function rotationY(deg) {
  const t = deg * DEG;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
}
export function rotationZ(deg) {
  const t = deg * DEG;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}
export function rotationXY(rxDeg, ryDeg) {
  return mat3Mul(rotationY(ryDeg), rotationX(rxDeg));
}
export function solveLinear(Ain, bin) {
  const n = bin.length;
  const A = Ain.map((row) => row.slice());
  const b = bin.slice();
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.abs(A[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > best) {
        best = Math.abs(A[r][col]);
        pivot = r;
      }
    }
    if (best < 1e-14) throw new RangeError('singular linear system');
    if (pivot !== col) {
      const tr = A[col];
      A[col] = A[pivot];
      A[pivot] = tr;
      const tb = b[col];
      b[col] = b[pivot];
      b[pivot] = tb;
    }
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] / A[col][col];
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}
export function invertMatrix(Ain) {
  const n = Ain.length;
  const cols = [];
  for (let j = 0; j < n; j++) {
    const e = new Array(n).fill(0);
    e[j] = 1;
    cols.push(solveLinear(Ain, e));
  }
  const inv = [];
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let j = 0; j < n; j++) row.push(cols[j][i]);
    inv.push(row);
  }
  return inv;
}
export function transpose(A) {
  const rows = A.length;
  const cols = A[0].length;
  const T = [];
  for (let j = 0; j < cols; j++) {
    const row = [];
    for (let i = 0; i < rows; i++) row.push(A[i][j]);
    T.push(row);
  }
  return T;
}
export function matMul(A, B) {
  const n = A.length;
  const m = B[0].length;
  const p = B.length;
  const C = [];
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let j = 0; j < m; j++) {
      let s = 0;
      for (let k = 0; k < p; k++) s += A[i][k] * B[k][j];
      row.push(s);
    }
    C.push(row);
  }
  return C;
}
export function matVec(A, v) {
  return A.map((row) => row.reduce((s, a, j) => s + a * v[j], 0));
}
export function mean(xs) {
  if (!xs.length) return NaN;
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}
export function variance(xs, sample = false) {
  if (!xs.length) return NaN;
  const m = mean(xs);
  const ss = xs.reduce((s, x) => s + (x - m) ** 2, 0);
  const den = sample ? Math.max(1, xs.length - 1) : xs.length;
  return ss / den;
}
export function stdDev(xs, sample = false) {
  return Math.sqrt(variance(xs, sample));
}
export function rms(xs) {
  if (!xs.length) return NaN;
  return Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length);
}
export function quantile(sortedXs, q) {
  if (!sortedXs.length) return NaN;
  const pos = clamp(q, 0, 1) * (sortedXs.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedXs[lo];
  return lerp(sortedXs[lo], sortedXs[hi], pos - lo);
}
export function percentile(xs, p) {
  const s = xs.slice().sort((a, b) => a - b);
  return quantile(s, p / 100);
}
export function median(xs) {
  return percentile(xs, 50);
}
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
export function gaussianRandom(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function factorial(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
export function besselJ1(x) {
  if (Math.abs(x) < 1e-8) return x / 2;
  let sum = 0;
  for (let m = 0; m < 40; m++) {
    const term = ((-1) ** m * (x / 2) ** (2 * m + 1)) / (factorial(m) * factorial(m + 1));
    sum += term;
    if (Math.abs(term) < 1e-14) break;
  }
  return sum;
}
export function besselJ0(x) {
  let sum = 0;
  for (let m = 0; m < 40; m++) {
    const term = ((-1) ** m * (x / 2) ** (2 * m)) / (factorial(m) ** 2);
    sum += term;
    if (Math.abs(term) < 1e-14) break;
  }
  return sum;
}
export function airyPattern(rho) {
  if (Math.abs(rho) < 1e-9) return 1;
  const v = (2 * besselJ1(rho)) / rho;
  return v * v;
}
export function sinc(x) {
  if (Math.abs(x) < 1e-9) return 1;
  return Math.sin(x) / x;
}
export function wrapAngleDeg(a) {
  let x = a % 360;
  if (x > 180) x -= 360;
  if (x < -180) x += 360;
  return x;
}
export function polarToXY(r, thetaDeg) {
  const t = thetaDeg * DEG;
  return [r * Math.cos(t), r * Math.sin(t)];
}
export function xyToPolar(x, y) {
  return { r: Math.hypot(x, y), thetaDeg: Math.atan2(y, x) * RAD };
}
export function fibonacciDisk(n) {
  const pts = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n);
    const t = golden * i;
    pts.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  return pts;
}
export function hexapolarPupil(rings) {
  const pts = [[0, 0]];
  for (let ring = 1; ring <= rings; ring++) {
    const count = 6 * ring;
    const r = ring / rings;
    for (let i = 0; i < count; i++) {
      const t = (2 * Math.PI * i) / count;
      pts.push([r * Math.cos(t), r * Math.sin(t)]);
    }
  }
  return pts;
}
export function gridPupil(n, circular = true) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = n === 1 ? 0 : -1 + (2 * i) / (n - 1);
      const y = n === 1 ? 0 : -1 + (2 * j) / (n - 1);
      if (!circular || x * x + y * y <= 1.000001) pts.push([x, y]);
    }
  }
  return pts;
}
export function fanPupil(n, axis = 'y') {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : -1 + (2 * i) / (n - 1);
    pts.push(axis === 'y' ? [0, t] : [t, 0]);
  }
  return pts;
}
export function cloneSystem(sys) {
  return JSON.parse(JSON.stringify(sys, (k, v) => (v === Infinity ? '__INF__' : v === -Infinity ? '__NINF__' : v)), (k, v) => (v === '__INF__' ? Infinity : v === '__NINF__' ? -Infinity : v));
}
export function deepClone(obj) {
  return cloneSystem(obj);
}
