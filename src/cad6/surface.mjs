import { clamp, normalize, rotationXY, mat3Vec, mat3Transpose, DEG } from './vec.mjs';
export function curvature(radius) {
  if (radius === Infinity || radius === -Infinity || radius === 0 || radius == null) return 0;
  return 1 / radius;
}
export function radiusFromCurvature(c) {
  if (c === 0) return Infinity;
  return 1 / c;
}
export function conicSag(radius, conic, r2) {
  const c = curvature(radius);
  if (c === 0) return 0;
  const arg = 1 - (1 + conic) * c * c * r2;
  if (arg < 0) return NaN;
  return (c * r2) / (1 + Math.sqrt(arg));
}
export function conicSagDerivative(radius, conic, r) {
  const c = curvature(radius);
  if (c === 0 || r === 0) return 0;
  const arg = 1 - (1 + conic) * c * c * r * r;
  if (arg <= 0) return NaN;
  return (c * r) / Math.sqrt(arg);
}
export function asphericSag(coeffs, r2) {
  if (!coeffs || !coeffs.length) return 0;
  let z = 0;
  let power = r2 * r2;
  for (let i = 0; i < coeffs.length; i++) {
    z += (coeffs[i] || 0) * power;
    power *= r2;
  }
  return z;
}
export function asphericDerivative(coeffs, r) {
  if (!coeffs || !coeffs.length || r === 0) return 0;
  let dzdr = 0;
  for (let i = 0; i < coeffs.length; i++) {
    const order = 4 + 2 * i;
    dzdr += (coeffs[i] || 0) * order * r ** (order - 1);
  }
  return dzdr;
}
export const ZERNIKE_NAMES = {
  1: 'piston',
  2: 'tiltX',
  3: 'tiltY',
  4: 'defocus',
  5: 'astigmatism45',
  6: 'astigmatism0',
  7: 'comaY',
  8: 'comaX',
  9: 'trefoilY',
  10: 'trefoilX',
  11: 'spherical',
  12: 'secondaryAstigmatism0',
  13: 'secondaryAstigmatism45',
  14: 'quadrafoilX',
  15: 'quadrafoilY',
  16: 'secondaryComaX',
  17: 'secondaryComaY',
  18: 'secondaryTrefoilX',
  19: 'secondaryTrefoilY',
  20: 'pentafoilX',
  21: 'pentafoilY',
  22: 'secondarySpherical',
};
export function zernikePolynomial(index, rho, theta) {
  const r = rho;
  const r2 = r * r;
  const r3 = r2 * r;
  const r4 = r2 * r2;
  const r5 = r4 * r;
  const r6 = r3 * r3;
  switch (index) {
    case 1: return 1;
    case 2: return 2 * r * Math.cos(theta);
    case 3: return 2 * r * Math.sin(theta);
    case 4: return Math.sqrt(3) * (2 * r2 - 1);
    case 5: return Math.sqrt(6) * r2 * Math.sin(2 * theta);
    case 6: return Math.sqrt(6) * r2 * Math.cos(2 * theta);
    case 7: return Math.sqrt(8) * (3 * r3 - 2 * r) * Math.sin(theta);
    case 8: return Math.sqrt(8) * (3 * r3 - 2 * r) * Math.cos(theta);
    case 9: return Math.sqrt(8) * r3 * Math.sin(3 * theta);
    case 10: return Math.sqrt(8) * r3 * Math.cos(3 * theta);
    case 11: return Math.sqrt(5) * (6 * r4 - 6 * r2 + 1);
    case 12: return Math.sqrt(10) * (4 * r4 - 3 * r2) * Math.cos(2 * theta);
    case 13: return Math.sqrt(10) * (4 * r4 - 3 * r2) * Math.sin(2 * theta);
    case 14: return Math.sqrt(10) * r4 * Math.cos(4 * theta);
    case 15: return Math.sqrt(10) * r4 * Math.sin(4 * theta);
    case 16: return Math.sqrt(12) * (10 * r5 - 12 * r3 + 3 * r) * Math.cos(theta);
    case 17: return Math.sqrt(12) * (10 * r5 - 12 * r3 + 3 * r) * Math.sin(theta);
    case 18: return Math.sqrt(12) * (5 * r5 - 4 * r3) * Math.cos(3 * theta);
    case 19: return Math.sqrt(12) * (5 * r5 - 4 * r3) * Math.sin(3 * theta);
    case 20: return Math.sqrt(12) * r5 * Math.cos(5 * theta);
    case 21: return Math.sqrt(12) * r5 * Math.sin(5 * theta);
    case 22: return Math.sqrt(7) * (20 * r6 - 30 * r4 + 12 * r2 - 1);
    default: throw new RangeError(`unsupported Zernike index ${index}`);
  }
}
export function zernikeValue(coeffs, x, y, normRadius) {
  if (!coeffs) return 0;
  const entries = Array.isArray(coeffs)
    ? coeffs.map((c, i) => [i + 1, c]).filter(([, c]) => c)
    : Object.entries(coeffs).map(([k, c]) => [Number(k), c]).filter(([, c]) => c);
  if (!entries.length) return 0;
  const R = normRadius && normRadius > 0 ? normRadius : 1;
  const rho = Math.hypot(x, y) / R;
  const theta = Math.atan2(y, x);
  let sum = 0;
  for (const [idx, c] of entries) sum += c * zernikePolynomial(idx, rho, theta);
  return sum;
}
export function zernikeGradient(coeffs, x, y, normRadius) {
  const h = 1e-6 * Math.max(1, normRadius || 1);
  const dzdx = (zernikeValue(coeffs, x + h, y, normRadius) - zernikeValue(coeffs, x - h, y, normRadius)) / (2 * h);
  const dzdy = (zernikeValue(coeffs, x, y + h, normRadius) - zernikeValue(coeffs, x, y - h, normRadius)) / (2 * h);
  return [dzdx, dzdy];
}
export function surfaceSag(surf, x, y) {
  const r2 = x * x + y * y;
  const r = Math.sqrt(r2);
  let z = conicSag(surf.radius ?? Infinity, surf.conic ?? 0, r2);
  z += asphericSag(surf.aspheric, r2);
  if (surf.zernike) {
    const norm = surf.zernikeRadius || surf.semiDiameter || 1;
    z += zernikeValue(surf.zernike, x, y, norm);
  }
  if (surf.toroid) {
    const rx = surf.toroid.radiusX ?? Infinity;
    const ry = surf.toroid.radiusY ?? Infinity;
    z = conicSag(rx, surf.conic ?? 0, x * x) + conicSag(ry, surf.conic ?? 0, y * y);
    z += asphericSag(surf.aspheric, r2);
  }
  if (surf.cylinder) {
    const axis = (surf.cylinder.axisDeg ?? 0) * DEG;
    const u = x * Math.cos(axis) + y * Math.sin(axis);
    z += conicSag(surf.cylinder.radius, 0, u * u);
  }
  void r;
  return z;
}
export function surfaceGradient(surf, x, y) {
  const r = Math.hypot(x, y);
  let dzdx = 0;
  let dzdy = 0;
  if (r > 1e-12 && !surf.toroid) {
    const dzdr = conicSagDerivative(surf.radius ?? Infinity, surf.conic ?? 0, r) + asphericDerivative(surf.aspheric, r);
    dzdx += (dzdr * x) / r;
    dzdy += (dzdr * y) / r;
  }
  if (surf.toroid) {
    const rx = surf.toroid.radiusX ?? Infinity;
    const ry = surf.toroid.radiusY ?? Infinity;
    const sx = Math.abs(x) > 1e-12 ? conicSagDerivative(rx, surf.conic ?? 0, Math.abs(x)) * Math.sign(x) : 0;
    const sy = Math.abs(y) > 1e-12 ? conicSagDerivative(ry, surf.conic ?? 0, Math.abs(y)) * Math.sign(y) : 0;
    dzdx += sx;
    dzdy += sy;
    if (r > 1e-12) {
      const da = asphericDerivative(surf.aspheric, r);
      dzdx += (da * x) / r;
      dzdy += (da * y) / r;
    }
  }
  if (surf.zernike) {
    const norm = surf.zernikeRadius || surf.semiDiameter || 1;
    const g = zernikeGradient(surf.zernike, x, y, norm);
    dzdx += g[0];
    dzdy += g[1];
  }
  if (surf.cylinder) {
    const h = 1e-6;
    const base = surfaceSag({ cylinder: surf.cylinder }, x, y);
    void base;
    const gx = (surfaceSag({ cylinder: surf.cylinder }, x + h, y) - surfaceSag({ cylinder: surf.cylinder }, x - h, y)) / (2 * h);
    const gy = (surfaceSag({ cylinder: surf.cylinder }, x, y + h) - surfaceSag({ cylinder: surf.cylinder }, x, y - h)) / (2 * h);
    dzdx += gx;
    dzdy += gy;
  }
  return [dzdx, dzdy];
}
export function surfaceNormal(surf, x, y) {
  const g = surfaceGradient(surf, x, y);
  return normalize([-g[0], -g[1], 1]);
}
export function makeSurface(opts = {}) {
  const surf = {
    name: opts.name ?? '',
    type: opts.type ?? 'refract',
    radius: opts.radius ?? Infinity,
    thickness: opts.thickness ?? 0,
    glass: opts.glass ?? 'AIR',
    semiDiameter: opts.semiDiameter ?? opts.apertureRadius ?? 10,
    conic: opts.conic ?? 0,
    aspheric: opts.aspheric ? opts.aspheric.slice() : undefined,
    zernike: opts.zernike ? { ...opts.zernike } : undefined,
    zernikeRadius: opts.zernikeRadius,
    decenter: opts.decenter ? opts.decenter.slice() : [0, 0],
    tilt: opts.tilt ? opts.tilt.slice() : [0, 0],
    isStop: Boolean(opts.isStop || opts.type === 'stop'),
    coatingReflectance: opts.coatingReflectance,
    toroid: opts.toroid,
    cylinder: opts.cylinder,
    comment: opts.comment ?? '',
  };
  validateSurface(surf);
  return surf;
}
export function validateSurface(surf) {
  if (!surf || typeof surf !== 'object') throw new TypeError('surface must be an object');
  const types = ['refract', 'reflect', 'stop', 'image', 'object', 'dummy', 'grating', 'diffractive'];
  if (surf.type && !types.includes(surf.type)) throw new RangeError(`unknown surface type ${surf.type}`);
  if (surf.radius === 0) throw new RangeError('radius must not be zero; use Infinity for plano');
  if (typeof surf.thickness === 'number' && !Number.isFinite(surf.thickness)) throw new RangeError('thickness must be finite');
  if (surf.semiDiameter != null && !(surf.semiDiameter > 0)) throw new RangeError('semiDiameter must be positive');
  if (surf.aspheric && !Array.isArray(surf.aspheric)) throw new TypeError('aspheric must be an array');
  return true;
}
export function validateSystem(sys) {
  const errors = [];
  const warnings = [];
  if (!sys || !Array.isArray(sys.surfaces) || !sys.surfaces.length) {
    errors.push('system needs at least one surface');
    return { ok: false, errors, warnings };
  }
  sys.surfaces.forEach((s, i) => {
    try {
      validateSurface(s);
    } catch (e) {
      errors.push(`surface ${i}: ${e.message}`);
    }
    if (s.thickness < 0 && s.type !== 'reflect') warnings.push(`surface ${i} has negative thickness`);
    if (Number.isFinite(s.radius) && Math.abs(s.radius) < (s.semiDiameter || 0)) {
      warnings.push(`surface ${i} semiDiameter exceeds |radius|; sag undefined at edge`);
    }
    if (s.glass == null && s.type === 'refract') warnings.push(`surface ${i} has no glass; AIR assumed`);
  });
  const stops = sys.surfaces.filter((s) => s.isStop || s.type === 'stop').length;
  if (stops === 0) warnings.push('no aperture stop designated');
  if (stops > 1) warnings.push('multiple aperture stops designated');
  return { ok: errors.length === 0, errors, warnings };
}
export function surfaceVertexZ(sys) {
  const zs = [];
  let z = 0;
  for (const s of sys.surfaces) {
    zs.push(z);
    z += s.thickness || 0;
  }
  return zs;
}
export function totalTrackLength(sys) {
  return sys.surfaces.reduce((sum, s) => sum + (s.thickness || 0), 0);
}
export function stopIndex(sys) {
  if (typeof sys.stopIndex === 'number') return sys.stopIndex;
  const i = sys.surfaces.findIndex((s) => s.isStop || s.type === 'stop');
  return i;
}
export function toLocal(surf, vertexZ, point, dir) {
  const dec = surf.decenter || [0, 0];
  const tilt = surf.tilt || [0, 0];
  let p = [point[0] - dec[0], point[1] - dec[1], point[2] - vertexZ];
  let d = dir.slice();
  if (tilt[0] || tilt[1]) {
    const R = rotationXY(tilt[0], tilt[1]);
    const Rt = mat3Transpose(R);
    p = mat3Vec(Rt, p);
    d = mat3Vec(Rt, d);
  }
  return { point: p, dir: d };
}
export function fromLocal(surf, vertexZ, point, dir) {
  const dec = surf.decenter || [0, 0];
  const tilt = surf.tilt || [0, 0];
  let p = point.slice();
  let d = dir.slice();
  if (tilt[0] || tilt[1]) {
    const R = rotationXY(tilt[0], tilt[1]);
    p = mat3Vec(R, p);
    d = mat3Vec(R, d);
  }
  p = [p[0] + dec[0], p[1] + dec[1], p[2] + vertexZ];
  return { point: p, dir: d };
}
export function intersectSurface(surf, vertexZ, origin, dir) {
  const local = toLocal(surf, vertexZ, origin, dir);
  const o = local.point;
  const d = local.dir;
  if (Math.abs(d[2]) < 1e-14 && (surf.radius === Infinity || surf.radius == null)) return null;
  let t = Math.abs(d[2]) > 1e-14 ? -o[2] / d[2] : 0;
  if (t < 0) t = 0;
  let converged = false;
  for (let iter = 0; iter < 60; iter++) {
    const x = o[0] + t * d[0];
    const y = o[1] + t * d[1];
    const z = o[2] + t * d[2];
    const sag = surfaceSag(surf, x, y);
    if (!Number.isFinite(sag)) return null;
    const f = z - sag;
    if (Math.abs(f) < 1e-10) {
      converged = true;
      break;
    }
    const g = surfaceGradient(surf, x, y);
    const dfdt = d[2] - g[0] * d[0] - g[1] * d[1];
    if (Math.abs(dfdt) < 1e-14) return null;
    let dt = -f / dfdt;
    dt = clamp(dt, -1000, 1000);
    t += dt;
    if (t < -1e-9) {
      t = 0;
    }
    if (Math.abs(dt) < 1e-12) {
      converged = true;
      break;
    }
  }
  if (!converged) {
    const x = o[0] + t * d[0];
    const y = o[1] + t * d[1];
    const z = o[2] + t * d[2];
    if (Math.abs(z - surfaceSag(surf, x, y)) > 1e-6) return null;
  }
  if (t < -1e-7) return null;
  const lx = o[0] + t * d[0];
  const ly = o[1] + t * d[1];
  const lz = o[2] + t * d[2];
  const localNormal = surfaceNormal(surf, lx, ly);
  const world = fromLocal(surf, vertexZ, [lx, ly, lz], localNormal);
  const r = Math.hypot(lx, ly);
  return {
    t,
    point: [origin[0] + t * dir[0], origin[1] + t * dir[1], origin[2] + t * dir[2]],
    localPoint: [lx, ly, lz],
    normal: normalize(world.dir),
    localNormal,
    r,
    sag: lz,
  };
}
export function edgeThickness(surf, semiDiameter) {
  const sd = semiDiameter ?? surf.semiDiameter;
  return surfaceSag(surf, 0, sd);
}
export function lensEdgeThickness(front, back, centerThickness, semiDiameter) {
  const sd = semiDiameter ?? Math.min(front.semiDiameter, back.semiDiameter);
  const sagF = surfaceSag(front, 0, sd);
  const sagB = surfaceSag(back, 0, sd);
  return centerThickness + sagB - sagF;
}
export function lensCenterThicknessForEdge(front, back, edgeThicknessWanted, semiDiameter) {
  const sd = semiDiameter ?? Math.min(front.semiDiameter, back.semiDiameter);
  return edgeThicknessWanted - surfaceSag(back, 0, sd) + surfaceSag(front, 0, sd);
}
export function surfacePower(surf, nBefore, nAfter) {
  const c = curvature(surf.radius ?? Infinity);
  return (nAfter - nBefore) * c;
}
export function mirrorPower(surf, n) {
  const c = curvature(surf.radius ?? Infinity);
  return -2 * n * c;
}
export function describeSurface(surf, index) {
  const R = surf.radius === Infinity || surf.radius == null ? 'plano' : `R=${surf.radius.toFixed(4)}mm`;
  const parts = [`#${index}`, surf.name || surf.type || 'refract', R, `t=${(surf.thickness || 0).toFixed(4)}`, `glass=${surf.glass ?? 'AIR'}`, `semiD=${surf.semiDiameter ?? '-'}`];
  if (surf.conic) parts.push(`k=${surf.conic}`);
  if (surf.aspheric && surf.aspheric.some((a) => a)) parts.push(`asph=[${surf.aspheric.join(',')}]`);
  if (surf.isStop) parts.push('STOP');
  return parts.join(' ');
}
export function sagTable(surf, steps = 11) {
  const rows = [];
  const sd = surf.semiDiameter || 10;
  for (let i = 0; i < steps; i++) {
    const r = (sd * i) / Math.max(1, steps - 1);
    rows.push({ r, sag: surfaceSag(surf, 0, r), slope: surfaceGradient(surf, 0, r)[1] });
  }
  return rows;
}
export function bestFitSphere(surf, semiDiameter, samples = 25) {
  let best = { radius: surf.radius ?? Infinity, rms: Infinity };
  const candidates = [];
  const base = Number.isFinite(surf.radius) ? surf.radius : 100;
  for (let i = -20; i <= 20; i++) candidates.push(base * (1 + i * 0.02));
  candidates.push(Infinity);
  for (const R of candidates) {
    let ss = 0;
    let count = 0;
    for (let i = 1; i <= samples; i++) {
      const r = ((semiDiameter ?? surf.semiDiameter) * i) / samples;
      const diff = surfaceSag(surf, 0, r) - conicSag(R, 0, r * r);
      if (Number.isFinite(diff)) {
        ss += diff * diff;
        count++;
      }
    }
    const rms = Math.sqrt(ss / Math.max(1, count));
    if (rms < best.rms) best = { radius: R, rms };
  }
  return best;
}
export function conicTypeName(k) {
  if (k === 0) return 'sphere';
  if (k === -1) return 'paraboloid';
  if (k < -1) return 'hyperboloid';
  if (k > 0) return 'oblate ellipsoid';
  return 'prolate ellipsoid';
}
export function eccentricityFromConic(k) {
  if (k > 0) return NaN;
  return Math.sqrt(-k);
}
export function apertureArea(semiDiameter) {
  return Math.PI * semiDiameter * semiDiameter;
}
export function fNumberFromSemiDiameter(efl, semiDiameter) {
  return Math.abs(efl) / (2 * semiDiameter);
}
