import { clamp, lerp, mod } from "./rng.mjs";
import { add, cloneVec, dist, length, normalize, perp, scale, sub } from "./vec.mjs";
export function catmullRomPoint(p0, p1, p2, p3, t, tension = 0.5) {
  const t2 = t * t;
  const t3 = t2 * t;
  const m1x = (p2.x - p0.x) * tension;
  const m1y = (p2.y - p0.y) * tension;
  const m2x = (p3.x - p1.x) * tension;
  const m2y = (p3.y - p1.y) * tension;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return {
    x: h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x,
    y: h00 * p1.y + h10 * m1y + h01 * p2.y + h11 * m2y,
  };
}
export function catmullRomTangent(p0, p1, p2, p3, t, tension = 0.5) {
  const t2 = t * t;
  const m1x = (p2.x - p0.x) * tension;
  const m1y = (p2.y - p0.y) * tension;
  const m2x = (p3.x - p1.x) * tension;
  const m2y = (p3.y - p1.y) * tension;
  const dh00 = 6 * t2 - 6 * t;
  const dh10 = 3 * t2 - 4 * t + 1;
  const dh01 = -6 * t2 + 6 * t;
  const dh11 = 3 * t2 - 2 * t;
  return {
    x: dh00 * p1.x + dh10 * m1x + dh01 * p2.x + dh11 * m2x,
    y: dh00 * p1.y + dh10 * m1y + dh01 * p2.y + dh11 * m2y,
  };
}
export function cubicBezierPoint(p0, p1, p2, p3, t) {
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
export class ClosedSpline {
  constructor(controlPoints, options = {}) {
    if (!Array.isArray(controlPoints) || controlPoints.length < 4) {
      throw new TypeError("closed spline needs at least 4 control points");
    }
    this.controlPoints = controlPoints.map(cloneVec);
    this.tension = options.tension ?? 0.5;
    this.samplesPerSegment = options.samplesPerSegment ?? 24;
    this.buildSamples();
  }
  segmentPoints(i) {
    const n = this.controlPoints.length;
    return [
      this.controlPoints[mod(i - 1, n)],
      this.controlPoints[mod(i, n)],
      this.controlPoints[mod(i + 1, n)],
      this.controlPoints[mod(i + 2, n)],
    ];
  }
  pointAtParam(u) {
    const n = this.controlPoints.length;
    const wrapped = mod(u, 1);
    const segFloat = wrapped * n;
    const seg = Math.floor(segFloat) % n;
    const t = segFloat - Math.floor(segFloat);
    const [p0, p1, p2, p3] = this.segmentPoints(seg);
    return catmullRomPoint(p0, p1, p2, p3, t, this.tension);
  }
  tangentAtParam(u) {
    const n = this.controlPoints.length;
    const wrapped = mod(u, 1);
    const segFloat = wrapped * n;
    const seg = Math.floor(segFloat) % n;
    const t = segFloat - Math.floor(segFloat);
    const [p0, p1, p2, p3] = this.segmentPoints(seg);
    return normalize(catmullRomTangent(p0, p1, p2, p3, t, this.tension));
  }
  buildSamples() {
    const n = this.controlPoints.length;
    const per = this.samplesPerSegment;
    const raw = [];
    for (let seg = 0; seg < n; seg++) {
      const [p0, p1, p2, p3] = this.segmentPoints(seg);
      for (let j = 0; j < per; j++) {
        const t = j / per;
        const point = catmullRomPoint(p0, p1, p2, p3, t, this.tension);
        const tangent = normalize(catmullRomTangent(p0, p1, p2, p3, t, this.tension));
        raw.push({ x: point.x, y: point.y, tx: tangent.x, ty: tangent.y, u: (seg + t) / n, segment: seg });
      }
    }
    let total = 0;
    for (let i = 0; i < raw.length; i++) {
      const cur = raw[i];
      const nxt = raw[(i + 1) % raw.length];
      cur.s = total;
      cur.segLength = dist(cur, nxt);
      total += cur.segLength;
    }
    this.length = total;
    for (let i = 0; i < raw.length; i++) {
      const prev = raw[mod(i - 1, raw.length)];
      const cur = raw[i];
      const nxt = raw[(i + 1) % raw.length];
      const nrm = perp({ x: cur.tx, y: cur.ty });
      cur.nx = nrm.x;
      cur.ny = nrm.y;
      cur.angle = Math.atan2(cur.ty, cur.tx);
      const a1 = Math.atan2(cur.ty, cur.tx);
      const a0 = Math.atan2(prev.ty, prev.tx);
      let da = a1 - a0;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      const ds = Math.max(0.001, (cur.segLength + prev.segLength) / 2);
      cur.curvature = da / ds;
      cur.index = i;
      void nxt;
    }
    this.samples = raw;
    return this;
  }
  sampleAtDistance(s) {
    const wrapped = mod(s, this.length);
    const samples = this.samples;
    let lo = 0;
    let hi = samples.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cur = samples[mid];
      const end = cur.s + cur.segLength;
      if (wrapped < cur.s) hi = mid - 1;
      else if (wrapped >= end && mid !== samples.length - 1) lo = mid + 1;
      else { lo = mid; break; }
    }
    const i = clamp(lo, 0, samples.length - 1);
    const cur = samples[i];
    const nxt = samples[(i + 1) % samples.length];
    const t = cur.segLength > 1e-9 ? clamp((wrapped - cur.s) / cur.segLength, 0, 1) : 0;
    const x = lerp(cur.x, nxt.x, t);
    const y = lerp(cur.y, nxt.y, t);
    let tx = lerp(cur.tx, nxt.tx, t);
    let ty = lerp(cur.ty, nxt.ty, t);
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    return {
      x, y, tx, ty, nx: -ty, ny: tx,
      angle: Math.atan2(ty, tx),
      curvature: lerp(cur.curvature, nxt.curvature, t),
      s: wrapped, index: i,
    };
  }
  pointAtDistance(s, lateralOffset = 0) {
    const sm = this.sampleAtDistance(s);
    return { x: sm.x + sm.nx * lateralOffset, y: sm.y + sm.ny * lateralOffset };
  }
  frameAtDistance(s, lateralOffset = 0) {
    const sm = this.sampleAtDistance(s);
    return {
      ...sm,
      x: sm.x + sm.nx * lateralOffset,
      y: sm.y + sm.ny * lateralOffset,
      lateralOffset,
    };
  }
  nearest(pos, hintIndex = -1, windowSize = 64) {
    const samples = this.samples;
    const n = samples.length;
    let bestIndex = 0;
    let bestDistSq = Infinity;
    const consider = (i) => {
      const idx = mod(i, n);
      const sm = samples[idx];
      const dx = pos.x - sm.x;
      const dy = pos.y - sm.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) { bestDistSq = d2; bestIndex = idx; }
    };
    if (hintIndex >= 0 && windowSize > 0 && windowSize * 2 < n) {
      for (let k = -windowSize; k <= windowSize; k++) consider(hintIndex + k);
      if (bestDistSq > 90 * 90) {
        bestDistSq = Infinity;
        for (let i = 0; i < n; i += 4) consider(i);
        const coarse = bestIndex;
        for (let k = -6; k <= 6; k++) consider(coarse + k);
      }
    } else {
      for (let i = 0; i < n; i++) consider(i);
    }
    const cur = samples[bestIndex];
    const nxt = samples[(bestIndex + 1) % n];
    const prev = samples[mod(bestIndex - 1, n)];
    const candidates = [
      { a: prev, b: cur, baseS: prev.s },
      { a: cur, b: nxt, baseS: cur.s },
    ];
    let best = null;
    for (const cand of candidates) {
      const abx = cand.b.x - cand.a.x;
      const aby = cand.b.y - cand.a.y;
      const len2 = abx * abx + aby * aby;
      const t = len2 > 1e-12 ? clamp(((pos.x - cand.a.x) * abx + (pos.y - cand.a.y) * aby) / len2, 0, 1) : 0;
      const px = cand.a.x + abx * t;
      const py = cand.a.y + aby * t;
      const d = Math.hypot(pos.x - px, pos.y - py);
      if (!best || d < best.distance) {
        const segLen = Math.sqrt(len2);
        best = {
          distance: d, point: { x: px, y: py }, t,
          s: mod(cand.baseS + segLen * t, this.length),
          index: bestIndex,
        };
      }
    }
    const frame = this.sampleAtDistance(best.s);
    const lateral = (pos.x - frame.x) * frame.nx + (pos.y - frame.y) * frame.ny;
    return {
      ...best,
      lateral,
      frame,
      curvature: frame.curvature,
      angle: frame.angle,
      tangent: { x: frame.tx, y: frame.ty },
      normal: { x: frame.nx, y: frame.ny },
    };
  }
  curvatureAhead(s, distance) {
    let maxAbs = 0;
    let signedAtMax = 0;
    let sum = 0;
    const steps = Math.max(2, Math.ceil(distance / 8));
    for (let i = 0; i <= steps; i++) {
      const sm = this.sampleAtDistance(s + (distance * i) / steps);
      sum += sm.curvature;
      if (Math.abs(sm.curvature) > maxAbs) {
        maxAbs = Math.abs(sm.curvature);
        signedAtMax = sm.curvature;
      }
    }
    return { maxAbs, signedAtMax, average: sum / (steps + 1) };
  }
  racingLineOffset(s, width) {
    const ahead = this.curvatureAhead(s + 10, 55);
    const here = this.sampleAtDistance(s).curvature;
    const blend = here * 0.35 + ahead.signedAtMax * 0.65;
    const maxOffset = Math.max(0, width / 2 - 3.2);
    return clamp(blend * 260, -maxOffset, maxOffset);
  }
  bounds(margin = 0) {
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const sm of this.samples) {
      minX = Math.min(minX, sm.x); minY = Math.min(minY, sm.y);
      maxX = Math.max(maxX, sm.x); maxY = Math.max(maxY, sm.y);
    }
    return {
      minX: minX - margin, minY: minY - margin,
      maxX: maxX + margin, maxY: maxY + margin,
      width: maxX - minX + margin * 2, height: maxY - minY + margin * 2,
      center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    };
  }
  toJSON() {
    return { controlPoints: this.controlPoints, tension: this.tension, samplesPerSegment: this.samplesPerSegment };
  }
  static fromJSON(data) {
    return new ClosedSpline(data.controlPoints, data);
  }
}
export function makeOvalPoints(rx, ry, count = 10, wobble = 0, rng = null) {
  const points = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const w = wobble && rng ? 1 + rng.range(-wobble, wobble) : 1;
    points.push({ x: Math.cos(a) * rx * w, y: Math.sin(a) * ry * w });
  }
  return points;
}
export function makeHarmonicPoints(options, rng) {
  const count = options.count ?? 12;
  const baseRadius = options.baseRadius ?? 230;
  const harmonics = options.harmonics ?? [{ k: 2, amp: 0.16, phase: 0 }, { k: 3, amp: 0.1, phase: 1.2 }];
  const squashY = options.squashY ?? 0.78;
  const points = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    let r = baseRadius;
    for (const h of harmonics) r += baseRadius * h.amp * Math.sin(h.k * a + (h.phase ?? 0));
    if (options.jitter && rng) r += rng.range(-options.jitter, options.jitter);
    points.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * squashY });
  }
  return points;
}
export function splineSelfDistanceWarning(spline, minGap = 34) {
  const samples = spline.samples;
  const step = 6;
  let worst = Infinity;
  let worstPair = null;
  for (let i = 0; i < samples.length; i += step) {
    for (let j = i + step * 8; j < samples.length; j += step) {
      const along = Math.min(Math.abs(samples[i].s - samples[j].s), spline.length - Math.abs(samples[i].s - samples[j].s));
      if (along < 160) continue;
      const d = dist(samples[i], samples[j]);
      if (d < worst) { worst = d; worstPair = [i, j]; }
    }
  }
  return { minDistance: worst, pair: worstPair, ok: worst >= minGap };
}
export function offsetPolyline(spline, lateralOffset, stepDistance = 10) {
  const out = [];
  for (let s = 0; s < spline.length; s += stepDistance) {
    out.push(spline.pointAtDistance(s, lateralOffset));
  }
  return out;
}
export function ribbonPolygons(spline, width, stepDistance = 9) {
  const left = [];
  const right = [];
  for (let s = 0; s < spline.length; s += stepDistance) {
    const f = spline.sampleAtDistance(s);
    left.push({ x: f.x + f.nx * (width / 2), y: f.y + f.ny * (width / 2) });
    right.push({ x: f.x - f.nx * (width / 2), y: f.y - f.ny * (width / 2) });
  }
  return { left, right, polygon: left.concat(right.slice().reverse()) };
}
export { add, scale, sub, length };
