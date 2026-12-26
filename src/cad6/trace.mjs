import { normalize, dot, scale, add, sub, reflectDir, refractDir, fresnelReflectance, DEG, fibonacciDisk, hexapolarPupil, gridPupil, fanPupil, clamp } from './vec.mjs';
import { refractiveIndex, WAVELENGTHS } from './glass.mjs';
import { intersectSurface, surfaceVertexZ, stopIndex } from './surface.mjs';
export function mediumIndexBefore(sys, index, wavelengthUm) {
  if (index <= 0) return refractiveIndex(sys.objectGlass ?? 'AIR', wavelengthUm);
  const prev = sys.surfaces[index - 1];
  return refractiveIndex(prev.glass ?? 'AIR', wavelengthUm);
}
export function mediumIndexAfter(sys, index, wavelengthUm) {
  const surf = sys.surfaces[index];
  return refractiveIndex(surf.glass ?? 'AIR', wavelengthUm);
}
export function makeRay(origin, dir, opts = {}) {
  return {
    origin: origin.slice(),
    dir: normalize(dir),
    wavelengthUm: opts.wavelengthUm ?? WAVELENGTHS.d,
    intensity: opts.intensity ?? 1,
    pupil: opts.pupil ? opts.pupil.slice() : [0, 0],
    fieldDeg: opts.fieldDeg ?? 0,
    fieldXY: opts.fieldXY ? opts.fieldXY.slice() : null,
    objectPoint: opts.objectPoint ? opts.objectPoint.slice() : null,
  };
}
export function traceRay(sys, rayIn, opts = {}) {
  const wavelengthUm = rayIn.wavelengthUm ?? sys.wavelengthUm ?? WAVELENGTHS.d;
  const zs = surfaceVertexZ(sys);
  let origin = rayIn.origin.slice();
  let dir = normalize(rayIn.dir);
  let intensity = rayIn.intensity ?? 1;
  let opl = 0;
  let geometricPath = 0;
  const hits = [];
  let status = 'ok';
  let failedAt = -1;
  let vignetted = false;
  for (let i = 0; i < sys.surfaces.length; i++) {
    const surf = sys.surfaces[i];
    const type = surf.type ?? 'refract';
    const hit = intersectSurface(surf, zs[i], origin, dir);
    if (!hit) {
      status = 'missed-surface';
      failedAt = i;
      break;
    }
    const segLen = hit.t;
    const nBefore = mediumIndexBefore(sys, i, wavelengthUm);
    opl += segLen * nBefore;
    geometricPath += segLen;
    const semiD = surf.semiDiameter ?? Infinity;
    const within = hit.r <= semiD + 1e-9;
    const record = {
      index: i,
      name: surf.name ?? '',
      type,
      point: hit.point,
      localPoint: hit.localPoint,
      normal: hit.normal,
      r: hit.r,
      sag: hit.sag,
      vertexZ: zs[i],
      dirBefore: dir.slice(),
      nBefore,
      segmentLength: segLen,
      oplSoFar: opl,
      withinAperture: within,
      isStop: Boolean(surf.isStop || type === 'stop'),
    };
    hits.push(record);
    if (!within && !opts.ignoreApertures) {
      status = 'vignetted';
      vignetted = true;
      failedAt = i;
      origin = hit.point;
      record.dirAfter = dir.slice();
      break;
    }
    if (type === 'image') {
      origin = hit.point;
      record.dirAfter = dir.slice();
      record.nAfter = nBefore;
      status = 'image';
      break;
    }
    if (type === 'stop' || type === 'dummy' || type === 'object') {
      origin = hit.point;
      record.dirAfter = dir.slice();
      record.nAfter = nBefore;
      continue;
    }
    let normal = hit.normal;
    let cosI = -dot(dir, normal);
    if (cosI < 0) {
      normal = scale(normal, -1);
      cosI = -cosI;
    }
    record.cosIncidence = cosI;
    record.incidenceDeg = (Math.acos(clamp(cosI, -1, 1)) * 180) / Math.PI;
    if (type === 'reflect') {
      const fres = fresnelReflectance(cosI, nBefore, mediumIndexAfter(sys, i, wavelengthUm));
      const refl = surf.coatingReflectance ?? Math.max(fres.r, 0.9);
      intensity *= refl;
      record.reflectance = refl;
      record.transmittance = 0;
      dir = reflectDir(dir, normal);
      origin = add(hit.point, scale(dir, 1e-7));
      record.dirAfter = dir.slice();
      record.nAfter = nBefore;
      continue;
    }
    const nAfter = mediumIndexAfter(sys, i, wavelengthUm);
    record.nAfter = nAfter;
    if (type === 'grating' || type === 'diffractive') {
      const order = surf.gratingOrder ?? 1;
      const periodMm = (surf.gratingPeriodUm ?? 1) / 1000;
      const lambdaMm = wavelengthUm / 1000;
      const sinOut = (nBefore * Math.sin(Math.acos(clamp(cosI, -1, 1))) + (order * lambdaMm) / periodMm) / nAfter;
      if (Math.abs(sinOut) > 1) {
        status = 'grating-evanescent';
        failedAt = i;
        origin = hit.point;
        break;
      }
      let tangentRaw = sub(dir, scale(normal, dot(dir, normal)));
      if (Math.hypot(tangentRaw[0], tangentRaw[1], tangentRaw[2]) < 1e-9) {
        const axisVec = surf.gratingAxis === 'x' ? [1, 0, 0] : [0, 1, 0];
        tangentRaw = sub(axisVec, scale(normal, dot(axisVec, normal)));
      }
      const tangent = normalize(tangentRaw);
      const cosOut = Math.sqrt(1 - sinOut * sinOut);
      dir = normalize(add(scale(tangent, sinOut), scale(normal, -cosOut)));
      origin = add(hit.point, scale(dir, 1e-7));
      record.dirAfter = dir.slice();
      continue;
    }
    const fres = fresnelReflectance(cosI, nBefore, nAfter);
    record.reflectance = surf.coatingReflectance ?? fres.r;
    record.transmittance = 1 - record.reflectance;
    record.fresnelRs = fres.rs;
    record.fresnelRp = fres.rp;
    if (fres.tir) {
      status = 'total-internal-reflection';
      failedAt = i;
      origin = hit.point;
      record.dirAfter = reflectDir(dir, normal);
      break;
    }
    const newDir = refractDir(dir, normal, nBefore, nAfter);
    if (!newDir) {
      status = 'total-internal-reflection';
      failedAt = i;
      origin = hit.point;
      break;
    }
    intensity *= record.transmittance;
    dir = newDir;
    origin = add(hit.point, scale(dir, 1e-7));
    record.dirAfter = dir.slice();
    record.refractionDeg = (Math.acos(clamp(-dot(dir, normal), -1, 1)) * 180) / Math.PI;
  }
  const lastHit = hits.length ? hits[hits.length - 1] : null;
  return {
    ok: status === 'ok' || status === 'image',
    status,
    failedAt,
    vignetted,
    hits,
    finalPoint: origin,
    finalDir: dir,
    imagePoint: lastHit && lastHit.type === 'image' ? lastHit.point : status === 'ok' ? origin : null,
    opl,
    geometricPath,
    intensity,
    wavelengthUm,
    pupil: rayIn.pupil ? rayIn.pupil.slice() : [0, 0],
    fieldDeg: rayIn.fieldDeg ?? 0,
  };
}
export function entrancePupilRadius(sys) {
  if (sys.entrancePupilRadius) return sys.entrancePupilRadius;
  if (sys.pupilRadius) return sys.pupilRadius;
  const si = stopIndex(sys);
  if (si >= 0) return sys.surfaces[si].semiDiameter;
  const first = sys.surfaces.find((s) => s.type !== 'image');
  return first ? first.semiDiameter : 1;
}
export function rayForPupil(sys, pupilXY, opts = {}) {
  const wavelengthUm = opts.wavelengthUm ?? sys.wavelengthUm ?? WAVELENGTHS.d;
  const pupilR = opts.pupilRadius ?? entrancePupilRadius(sys);
  const zs = surfaceVertexZ(sys);
  const z0 = zs.length ? zs[0] : 0;
  const px = pupilXY[0] * pupilR;
  const py = pupilXY[1] * pupilR;
  const objectDistance = opts.objectDistance ?? sys.objectDistance ?? Infinity;
  let origin;
  let dir;
  let objectPoint = null;
  if (Number.isFinite(objectDistance)) {
    const objY = opts.objectHeight ?? sys.objectHeight ?? 0;
    const objX = opts.objectX ?? 0;
    objectPoint = [objX, objY, z0 - objectDistance];
    const target = [px, py, z0];
    dir = normalize(sub(target, objectPoint));
    origin = objectPoint;
  } else {
    const fieldDeg = opts.fieldDeg ?? 0;
    const fieldXDeg = opts.fieldXDeg ?? 0;
    const ty = Math.tan(fieldDeg * DEG);
    const tx = Math.tan(fieldXDeg * DEG);
    dir = normalize([tx, ty, 1]);
    const pupilPoint = [px, py, z0];
    const backoff = opts.backoff ?? 5;
    origin = sub(pupilPoint, scale(dir, backoff));
  }
  return makeRay(origin, dir, {
    wavelengthUm,
    pupil: pupilXY,
    fieldDeg: opts.fieldDeg ?? 0,
    objectPoint,
    intensity: opts.intensity ?? 1,
  });
}
export function chiefRay(sys, opts = {}) {
  return traceRay(sys, rayForPupil(sys, [0, 0], opts), opts);
}
export function marginalRay(sys, opts = {}) {
  const signY = opts.sign ?? 1;
  return traceRay(sys, rayForPupil(sys, [0, signY], opts), opts);
}
export function tracePupil(sys, pupilPts, opts = {}) {
  return pupilPts.map((p) => traceRay(sys, rayForPupil(sys, p, opts), opts));
}
export function pupilPoints(pattern = 'fibonacci', count = 61) {
  if (pattern === 'fibonacci') return fibonacciDisk(count);
  if (pattern === 'hexapolar') {
    const rings = Math.max(1, Math.round(Math.sqrt(count / 3)));
    return hexapolarPupil(rings);
  }
  if (pattern === 'grid') {
    const n = Math.max(2, Math.round(Math.sqrt(count)));
    return gridPupil(n, true);
  }
  if (pattern === 'fanY') return fanPupil(count, 'y');
  if (pattern === 'fanX') return fanPupil(count, 'x');
  if (pattern === 'cross') {
    const half = Math.max(2, Math.floor(count / 2));
    return [...fanPupil(half, 'y'), ...fanPupil(half, 'x')];
  }
  throw new RangeError(`unknown pupil pattern ${pattern}`);
}
export function traceFan(sys, opts = {}) {
  const n = opts.count ?? 21;
  const pts = fanPupil(n, opts.axis ?? 'y');
  return tracePupil(sys, pts, opts);
}
export function traceField(sys, fieldDeg, opts = {}) {
  const pts = pupilPoints(opts.pattern ?? 'fibonacci', opts.count ?? 61);
  return tracePupil(sys, pts, { ...opts, fieldDeg });
}
export function traceFields(sys, fieldsDeg, opts = {}) {
  return fieldsDeg.map((fieldDeg) => ({
    fieldDeg,
    rays: traceField(sys, fieldDeg, opts),
  }));
}
export function imagePoints(traces) {
  const pts = [];
  for (const t of traces) {
    if (t.ok && t.imagePoint) pts.push(t.imagePoint);
  }
  return pts;
}
export function transmissionEstimate(sys, wavelengthUm = WAVELENGTHS.d) {
  let t = 1;
  const perSurface = [];
  for (let i = 0; i < sys.surfaces.length; i++) {
    const surf = sys.surfaces[i];
    if (surf.type === 'image' || surf.type === 'stop' || surf.type === 'dummy') continue;
    const n1 = mediumIndexBefore(sys, i, wavelengthUm);
    const n2 = mediumIndexAfter(sys, i, wavelengthUm);
    const r = surf.coatingReflectance ?? ((n1 - n2) / (n1 + n2)) ** 2;
    perSurface.push({ index: i, name: surf.name ?? '', reflectance: r, transmittance: 1 - r });
    t *= 1 - r;
  }
  return { total: t, perSurface, lossPercent: (1 - t) * 100 };
}
export function vignettingFactor(sys, fieldDeg, opts = {}) {
  const pts = pupilPoints(opts.pattern ?? 'fibonacci', opts.count ?? 201);
  const traces = tracePupil(sys, pts, { ...opts, fieldDeg });
  const ok = traces.filter((t) => t.ok).length;
  return { factor: ok / traces.length, passed: ok, total: traces.length };
}
export function relativeIllumination(sys, fieldsDeg, opts = {}) {
  const base = vignettingFactor(sys, 0, opts).factor || 1;
  return fieldsDeg.map((fieldDeg) => {
    const vf = vignettingFactor(sys, fieldDeg, opts);
    const cos4 = Math.cos(fieldDeg * DEG) ** 4;
    return { fieldDeg, vignetting: vf.factor, cos4, relative: (vf.factor / base) * cos4 };
  });
}
export function rayPathPolyline(trace) {
  return trace.hits.map((h) => h.point);
}
export function extendRayToPlane(origin, dir, zPlane, allowBackward = false) {
  if (Math.abs(dir[2]) < 1e-14) return null;
  const t = (zPlane - origin[2]) / dir[2];
  if (t < 0 && !allowBackward) return null;
  return add(origin, scale(dir, t));
}
export function focusAtPlane(traces, zPlane) {
  const pts = [];
  for (const tr of traces) {
    if (!tr.hits.length) continue;
    const last = [...tr.hits].reverse().find((h) => h.type !== 'image') || tr.hits[tr.hits.length - 1];
    if (!tr.ok && last.type !== 'image') continue;
    const origin = last.point;
    const dir = last.dirAfter || tr.finalDir;
    const p = extendRayToPlane(origin, dir, zPlane, true);
    if (p) pts.push(p);
  }
  return pts;
}
export function snellAngleDeg(thetaDeg, n1, n2) {
  const s = (n1 / n2) * Math.sin(thetaDeg * DEG);
  if (Math.abs(s) > 1) return NaN;
  return Math.asin(s) / DEG;
}
export function deviationThroughPrism(apexDeg, n, incidenceDeg) {
  const r1 = snellAngleDeg(incidenceDeg, 1, n);
  if (!Number.isFinite(r1)) return NaN;
  const r2 = apexDeg - r1;
  const e = snellAngleDeg(r2, n, 1);
  if (!Number.isFinite(e)) return NaN;
  return incidenceDeg + e - apexDeg;
}
export function minimumDeviationPrism(apexDeg, n) {
  const s = n * Math.sin((apexDeg * DEG) / 2);
  if (s > 1) return NaN;
  return 2 * Math.asin(s) / DEG - apexDeg;
}
export function thinLensDeviation(y, focalLength) {
  return -y / focalLength;
}
export function traceSummary(traces) {
  const counts = {};
  for (const t of traces) counts[t.status] = (counts[t.status] || 0) + 1;
  const ok = traces.filter((t) => t.ok);
  const meanIntensity = ok.length ? ok.reduce((s, t) => s + t.intensity, 0) / ok.length : 0;
  return { total: traces.length, ok: ok.length, counts, meanIntensity };
}
