// sculpt.mjs - sculpting brushes operating on mesh vertices.
// A brush dab is { center, radius, strength, falloff, ... } and each
// brush returns a new mesh. Strokes apply dabs along a path.
// Symmetry mirrors dabs across axis planes.
import {
  add, sub, scale, dot, cross, normalize, length, distance,
  lerp, clamp01, smootherstep, makeRng, EPS,
} from './vec.mjs';
import { smooth } from './ops.mjs';

// Falloff curves: t = normalized distance 0 at centre, 1 at rim.
// Returns weight 1..0.
export const FALLOFFS = {
  smooth: (t) => smootherstep(1 - t),
  linear: (t) => 1 - t,
  sharp: (t) => (1 - t) * (1 - t),
  gaussian: (t) => Math.exp(-4 * t * t),
  sphere: (t) => Math.sqrt(Math.max(0, 1 - t * t)),
  constant: () => 1,
  ring: (t) => Math.sin(Math.PI * clamp01(t)) ** 2,
};
export function falloffWeight(name, t) {
  const fn = FALLOFFS[name] || FALLOFFS.smooth;
  return t >= 1 ? 0 : fn(clamp01(t));
}

function affectedVertices(mesh, center, radius) {
  const out = [];
  mesh.positions.forEach((p, i) => {
    const d = distance(p, center);
    if (d < radius) out.push({ index: i, dist: d, t: radius > EPS ? d / radius : 0 });
  });
  return out;
}
function mirrorCenter(center, axis) {
  const c = [...center];
  c[{ x: 0, y: 1, z: 2 }[axis]] *= -1;
  return c;
}
function expandSymmetry(dab, symmetry) {
  if (!symmetry || !symmetry.length) return [dab];
  let dabs = [dab];
  for (const axis of symmetry) {
    const mirrored = dabs.map((d) => ({
      ...d,
      center: mirrorCenter(d.center, axis),
      direction: d.direction ? mirrorCenter(d.direction, axis) : d.direction,
    }));
    dabs = dabs.concat(mirrored);
  }
  return dabs;
}

// Generic dab applier: fn(vertexPos, weight, ctx) -> newPos.
// ctx has vertex index, normal, center, dab.
function applyDab(mesh, dab, fn) {
  const normals = mesh.vertexNormals();
  const positions = mesh.positions.map((p) => [...p]);
  for (const single of expandSymmetry(dab, dab.symmetry)) {
    const radius = single.radius ?? 0.25;
    const strength = single.strength ?? 0.1;
    for (const { index, t } of affectedVertices(mesh, single.center, radius)) {
      const w = falloffWeight(single.falloff || 'smooth', t) * strength;
      if (w === 0) continue;
      positions[index] = fn(positions[index], w, {
        index, normal: normals[index], center: single.center, dab: single, t,
      });
    }
  }
  const out = mesh.clone();
  out.positions = positions;
  return out;
}

// Inflate / deflate along vertex normals (strength signed).
export function brushInflate(mesh, dab) {
  return applyDab(mesh, dab, (p, w, { normal }) => add(p, scale(normal, w)));
}
// Push along a fixed direction (like clay strips / draw).
export function brushDraw(mesh, dab) {
  const dir = normalize(dab.direction || [0, 1, 0]);
  return applyDab(mesh, dab, (p, w) => add(p, scale(dir, w)));
}
// Grab: translate affected vertices by dab.delta * weight.
export function brushGrab(mesh, dab) {
  const delta = dab.delta || [0, 0.1, 0];
  return applyDab(mesh, { ...dab, strength: 1 }, (p, w) => add(p, scale(delta, w)));
}
// Snake hook: grab with falloff based on original positions but
// stronger centre pull (constant-ish falloff).
export function brushSnakeHook(mesh, dab) {
  return brushGrab(mesh, { ...dab, falloff: dab.falloff || 'sphere' });
}
// Smooth: move toward average of neighbours, weighted by brush.
// Implemented as masked Laplacian steps.
export function brushSmooth(mesh, dab) {
  const adj = mesh.vertexAdjacency();
  const positions = mesh.positions.map((p) => [...p]);
  for (const single of expandSymmetry(dab, dab.symmetry)) {
    const radius = single.radius ?? 0.25;
    const strength = clamp01(single.strength ?? 0.5);
    const snapshot = positions.map((p) => [...p]);
    for (const { index, t } of affectedVertices(mesh, single.center, radius)) {
      const w = falloffWeight(single.falloff || 'smooth', t) * strength;
      const neighbours = [...adj[index]];
      if (!neighbours.length) continue;
      const avg = neighbours.reduce((s, u) => add(s, snapshot[u]), [0, 0, 0]);
      const target = scale(avg, 1 / neighbours.length);
      positions[index] = lerp(snapshot[index], target, clamp01(w));
    }
  }
  const out = mesh.clone();
  out.positions = positions;
  return out;
}
// Flatten: project toward the plane through dab.center with
// dab.normal (default: average normal of affected vertices).
export function brushFlatten(mesh, dab) {
  let n = dab.normal ? normalize(dab.normal) : null;
  if (!n) {
    const normals = mesh.vertexNormals();
    const affected = affectedVertices(mesh, dab.center, dab.radius ?? 0.25);
    n = normalize(affected.reduce((s, { index }) => add(s, normals[index]), [0, 0, 0]));
    if (length(n) < EPS) n = [0, 1, 0];
  }
  const planePoint = dab.center;
  return applyDab(mesh, { ...dab, strength: clamp01(dab.strength ?? 0.5) }, (p, w) => {
    const d = dot(sub(p, planePoint), n);
    return sub(p, scale(n, d * clamp01(w)));
  });
}
// Pinch: pull vertices toward brush centre (in the tangent plane if
// normal given, else in 3D). Negative strength = magnify / spread.
export function brushPinch(mesh, dab) {
  return applyDab(mesh, { ...dab, strength: dab.strength ?? 0.3 }, (p, w, { center }) => {
    return lerp(p, center, clamp01(w));
  });
}
// Crease: pinch + push inward along normal, sharp falloff default.
export function brushCrease(mesh, dab) {
  const pinched = brushPinch(mesh, { ...dab, falloff: dab.falloff || 'sharp' });
  return brushInflate(pinched, {
    ...dab, strength: -(dab.strength ?? 0.1) * 0.5, falloff: dab.falloff || 'sharp',
  });
}
// Twist around dab.axis through centre; angle scaled by weight.
export function brushTwist(mesh, dab) {
  const axis = normalize(dab.axis || [0, 1, 0]);
  const angle = dab.angle ?? 0.5;
  return applyDab(mesh, { ...dab, strength: 1 }, (p, w, { center }) => {
    const rel = sub(p, center);
    const a = angle * w;
    const c = Math.cos(a), s = Math.sin(a);
    const rotated = add(add(scale(rel, c), scale(cross(axis, rel), s)),
      scale(axis, dot(axis, rel) * (1 - c)));
    return add(center, rotated);
  });
}
// Noise displacement along normals; deterministic value noise from a
// hashed lattice, dab.frequency controls scale, dab.seed the pattern.
export function valueNoise3(p, seed = 1) {
  const hash = (x, y, z) => {
    let h = seed * 374761393 + x * 668265263 + y * 2246822519 + z * 3266489917;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const xi = Math.floor(p[0]), yi = Math.floor(p[1]), zi = Math.floor(p[2]);
  const xf = p[0] - xi, yf = p[1] - yi, zf = p[2] - zi;
  const u = smootherstep(xf), v = smootherstep(yf), w = smootherstep(zf);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(hash(xi, yi, zi), hash(xi + 1, yi, zi), u),
      l(hash(xi, yi + 1, zi), hash(xi + 1, yi + 1, zi), u), v),
    l(l(hash(xi, yi, zi + 1), hash(xi + 1, yi, zi + 1), u),
      l(hash(xi, yi + 1, zi + 1), hash(xi + 1, yi + 1, zi + 1), u), v),
    w);
}
export function fbm(p, { octaves = 4, seed = 1, lacunarity = 2, gain = 0.5 } = {}) {
  let sum = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3(scale(p, freq), seed + i * 101);
    norm += amp;
    amp *= gain; freq *= lacunarity;
  }
  return sum / norm;
}
export function brushNoise(mesh, dab) {
  const freq = dab.frequency ?? 4;
  const seed = dab.seed ?? 7;
  return applyDab(mesh, dab, (p, w, { normal }) => {
    const n = fbm(scale(p, freq), { seed }) * 2 - 1;
    return add(p, scale(normal, w * n));
  });
}
// Random jitter along normals (seeded) - rocky look.
export function brushJitter(mesh, dab) {
  const rng = makeRng(dab.seed ?? 3);
  const randoms = mesh.positions.map(() => rng() * 2 - 1);
  return applyDab(mesh, dab, (p, w, { normal, index }) =>
    add(p, scale(normal, w * randoms[index])));
}
// Clay: build up toward a plane offset from centre along normal,
// only moving vertices below the plane (like Blender clay strips).
export function brushClay(mesh, dab) {
  const n = normalize(dab.normal || [0, 1, 0]);
  const height = dab.height ?? 0.05;
  const planePoint = add(dab.center, scale(n, height));
  return applyDab(mesh, { ...dab, strength: clamp01(dab.strength ?? 0.5) }, (p, w) => {
    const d = dot(sub(p, planePoint), n);
    if (d >= 0) return p;
    return sub(p, scale(n, d * clamp01(w)));
  });
}
// Scrape: opposite of clay - shave vertices above the plane down.
export function brushScrape(mesh, dab) {
  const n = normalize(dab.normal || [0, 1, 0]);
  const height = dab.height ?? 0;
  const planePoint = add(dab.center, scale(n, height));
  return applyDab(mesh, { ...dab, strength: clamp01(dab.strength ?? 0.5) }, (p, w) => {
    const d = dot(sub(p, planePoint), n);
    if (d <= 0) return p;
    return sub(p, scale(n, d * clamp01(w)));
  });
}
// Move vertices toward a target sphere surface (spherify brush).
export function brushSpherify(mesh, dab) {
  const sphereCenter = dab.sphereCenter || [0, 0, 0];
  const sphereRadius = dab.sphereRadius ?? 0.5;
  return applyDab(mesh, { ...dab, strength: clamp01(dab.strength ?? 0.5) }, (p, w) => {
    const dir = normalize(sub(p, sphereCenter));
    const target = add(sphereCenter, scale(dir, sphereRadius));
    return lerp(p, target, clamp01(w));
  });
}

export const BRUSHES = {
  inflate: brushInflate,
  draw: brushDraw,
  grab: brushGrab,
  snakeHook: brushSnakeHook,
  smooth: brushSmooth,
  flatten: brushFlatten,
  pinch: brushPinch,
  crease: brushCrease,
  twist: brushTwist,
  noise: brushNoise,
  jitter: brushJitter,
  clay: brushClay,
  scrape: brushScrape,
  spherify: brushSpherify,
};
export function applyBrush(mesh, brushName, dab) {
  const fn = BRUSHES[brushName];
  if (!fn) throw new Error(`unknown brush: ${brushName}`);
  return fn(mesh, dab);
}
// Stroke: interpolate dabs along a polyline path with spacing.
export function brushStroke(mesh, brushName, path, dabTemplate = {}) {
  if (!path.length) return mesh.clone();
  const spacing = dabTemplate.spacing ?? (dabTemplate.radius ?? 0.25) * 0.4;
  let result = mesh;
  let last = null;
  const dabAt = (center) => {
    result = applyBrush(result, brushName, { ...dabTemplate, center });
    last = center;
  };
  dabAt(path[0]);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const segLen = distance(a, b);
    const steps = Math.max(1, Math.floor(segLen / spacing));
    for (let s = 1; s <= steps; s++) {
      const p = lerp(a, b, s / steps);
      if (!last || distance(p, last) >= spacing * 0.9) dabAt(p);
    }
  }
  return result;
}
// Whole-mesh sculpt helpers (not brush-local).
export function displaceByNoise(mesh, { amount = 0.05, frequency = 3, seed = 1, octaves = 4 } = {}) {
  const normals = mesh.vertexNormals();
  const out = mesh.clone();
  out.positions = out.positions.map((p, i) => {
    const n = fbm(scale(p, frequency), { seed, octaves }) * 2 - 1;
    return add(p, scale(normals[i], amount * n));
  });
  return out;
}
export function relaxMesh(mesh, iterations = 3) {
  return smooth(mesh, { iterations, lambda: 0.5, pinBoundary: false });
}
// Mask: weights per vertex from distance to a point / plane, used to
// protect regions. applyMaskedBrush scales dab strength per vertex
// by (1 - mask).
export function maskByDistance(mesh, center, radius) {
  return mesh.positions.map((p) => clamp01(distance(p, center) / radius));
}
export function maskByPlane(mesh, normal, w) {
  const n = normalize(normal);
  return mesh.positions.map((p) => (dot(n, p) > w ? 1 : 0));
}
export function invertMask(mask) { return mask.map((m) => 1 - m); }
export function blurMask(mesh, mask, iterations = 2) {
  const adj = mesh.vertexAdjacency();
  let current = [...mask];
  for (let it = 0; it < iterations; it++) {
    current = current.map((m, v) => {
      const neighbours = [...adj[v]];
      if (!neighbours.length) return m;
      const avg = neighbours.reduce((s, u) => s + current[u], 0) / neighbours.length;
      return (m + avg) / 2;
    });
  }
  return current;
}
export function applyMasked(mesh, sculpted, mask) {
  const out = mesh.clone();
  out.positions = mesh.positions.map((p, i) => lerp(sculpted.positions[i], p, clamp01(mask[i] ?? 0)));
  return out;
}
