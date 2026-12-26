const R = 6371008.8;
const DEG = Math.PI / 180;
function xy(p) {
  if (Array.isArray(p)) return { x: p[0], y: p[1] };
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
  if (p && Number.isFinite(p.lon) && Number.isFinite(p.lat)) return { x: p.lon, y: p.lat };
  throw new TypeError(`cannot interpret point ${JSON.stringify(p)}`);
}
export function ringSignedArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = xy(ring[i]);
    const b = xy(ring[(i + 1) % ring.length]);
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}
export function ringIsClockwise(ring) {
  return ringSignedArea(ring) < 0;
}
export function ringOrientation(ring) {
  const area = ringSignedArea(ring);
  if (area > 0) return "counterclockwise";
  if (area < 0) return "clockwise";
  return "degenerate";
}
export function ensureRingOrientation(ring, clockwise = false) {
  const copy = ring.slice();
  const isCw = ringIsClockwise(copy);
  if (isCw !== clockwise) copy.reverse();
  return copy;
}
export function closeRing(ring) {
  if (!ring.length) return [];
  const first = xy(ring[0]);
  const last = xy(ring[ring.length - 1]);
  if (first.x === last.x && first.y === last.y) return ring.slice();
  return [...ring, ring[0]];
}
export function isClosedRing(ring) {
  if (ring.length < 2) return false;
  const a = xy(ring[0]);
  const b = xy(ring[ring.length - 1]);
  return a.x === b.x && a.y === b.y;
}
export function pointOnSegment(p, a, b, eps = 1e-12) {
  const P = xy(p);
  const A = xy(a);
  const B = xy(b);
  const cross = (P.x - A.x) * (B.y - A.y) - (P.y - A.y) * (B.x - A.x);
  if (Math.abs(cross) > eps) return false;
  const dot = (P.x - A.x) * (P.x - B.x) + (P.y - A.y) * (P.y - B.y);
  return dot <= eps;
}
export function pointInRing(point, ring, ignoreBoundary = false) {
  const P = xy(point);
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = xy(ring[i]);
    const b = xy(ring[j]);
    if (pointOnSegment(P, a, b)) return !ignoreBoundary;
    const crosses = a.y > P.y !== b.y > P.y;
    if (crosses) {
      const xAtY = ((b.x - a.x) * (P.y - a.y)) / (b.y - a.y) + a.x;
      if (P.x < xAtY) inside = !inside;
    }
  }
  return inside;
}
export function pointInPolygon(point, polygon, ignoreBoundary = false) {
  if (!polygon.length) return false;
  if (!pointInRing(point, polygon[0], ignoreBoundary)) return false;
  for (let i = 1; i < polygon.length; i++) {
    if (pointInRing(point, polygon[i], true)) return false;
    if (!ignoreBoundary && ringContainsBoundary(point, polygon[i])) return true;
  }
  return true;
}
function ringContainsBoundary(point, ring) {
  for (let i = 0; i < ring.length; i++) {
    if (pointOnSegment(point, ring[i], ring[(i + 1) % ring.length])) return true;
  }
  return false;
}
export function windingNumber(point, ring) {
  const P = xy(point);
  let wn = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = xy(ring[i]);
    const b = xy(ring[(i + 1) % ring.length]);
    const isLeft = (b.x - a.x) * (P.y - a.y) - (P.x - a.x) * (b.y - a.y);
    if (a.y <= P.y) {
      if (b.y > P.y && isLeft > 0) wn++;
    } else if (b.y <= P.y && isLeft < 0) wn--;
  }
  return wn;
}
export function sphericalRingAreaM2(ring) {
  let total = 0;
  const pts = isClosedRing(ring) ? ring.slice(0, -1) : ring;
  for (let i = 0; i < pts.length; i++) {
    const a = xy(pts[i]);
    const b = xy(pts[(i + 1) % pts.length]);
    total += ((b.x - a.x) * DEG) * (2 + Math.sin(a.y * DEG) + Math.sin(b.y * DEG));
  }
  return Math.abs((total * R * R) / 2);
}
export function polygonAreaM2(polygon) {
  if (!polygon.length) return 0;
  let area = sphericalRingAreaM2(polygon[0]);
  for (let i = 1; i < polygon.length; i++) area -= sphericalRingAreaM2(polygon[i]);
  return Math.max(0, area);
}
export function planarRingArea(ring) {
  return Math.abs(ringSignedArea(ring));
}
export function ringCentroid(ring) {
  let cx = 0;
  let cy = 0;
  let area2 = 0;
  const pts = isClosedRing(ring) ? ring : closeRing(ring);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = xy(pts[i]);
    const b = xy(pts[i + 1]);
    const cross = a.x * b.y - b.x * a.y;
    area2 += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(area2) < 1e-18) {
    const avg = averagePoint(ring);
    return avg;
  }
  const factor = 1 / (3 * area2);
  return { x: cx * factor, y: cy * factor, lon: cx * factor, lat: cy * factor };
}
export function polygonCentroid(polygon) {
  if (!polygon.length) throw new RangeError("empty polygon");
  let totalArea = 0;
  let cx = 0;
  let cy = 0;
  polygon.forEach((ring, idx) => {
    const signed = ringSignedArea(ring);
    const weight = idx === 0 ? Math.abs(signed) : -Math.abs(signed);
    const c = ringCentroid(ring);
    cx += c.x * weight;
    cy += c.y * weight;
    totalArea += weight;
  });
  if (Math.abs(totalArea) < 1e-18) return ringCentroid(polygon[0]);
  return { x: cx / totalArea, y: cy / totalArea, lon: cx / totalArea, lat: cy / totalArea };
}
export function averagePoint(points) {
  if (!points.length) throw new RangeError("empty points");
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    const q = xy(p);
    sx += q.x;
    sy += q.y;
  }
  const x = sx / points.length;
  const y = sy / points.length;
  return { x, y, lon: x, lat: y };
}
export function sphericalCentroid(points) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    const q = xy(p);
    const lat = q.y * DEG;
    const lon = q.x * DEG;
    x += Math.cos(lat) * Math.cos(lon);
    y += Math.cos(lat) * Math.sin(lon);
    z += Math.sin(lat);
  }
  const lon = Math.atan2(y, x) / DEG;
  const hyp = Math.hypot(x, y);
  const lat = Math.atan2(z, hyp) / DEG;
  return { lat, lon, x: lon, y: lat };
}
export function segmentIntersection(a, b, c, d) {
  const A = xy(a);
  const B = xy(b);
  const C = xy(c);
  const D = xy(d);
  const r = { x: B.x - A.x, y: B.y - A.y };
  const s = { x: D.x - C.x, y: D.y - C.y };
  const denom = r.x * s.y - r.y * s.x;
  const qp = { x: C.x - A.x, y: C.y - A.y };
  if (Math.abs(denom) < 1e-18) {
    if (Math.abs(qp.x * r.y - qp.y * r.x) < 1e-18) return { type: "collinear" };
    return null;
  }
  const t = (qp.x * s.y - qp.y * s.x) / denom;
  const u = (qp.x * r.y - qp.y * r.x) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { type: "point", x: A.x + t * r.x, y: A.y + t * r.y, t, u };
  }
  return null;
}
export function segmentsIntersect(a, b, c, d) {
  return segmentIntersection(a, b, c, d) !== null;
}
export function distancePointToSegment(p, a, b) {
  const P = xy(p);
  const A = xy(a);
  const B = xy(b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(P.x - A.x, P.y - A.y);
  let t = ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const proj = { x: A.x + t * dx, y: A.y + t * dy };
  return Math.hypot(P.x - proj.x, P.y - proj.y);
}
export function closestPointOnSegment(p, a, b) {
  const P = xy(p);
  const A = xy(a);
  const B = xy(b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return { ...A, t: 0 };
  let t = ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return { x: A.x + t * dx, y: A.y + t * dy, t };
}
export function perpendicularDistance(p, a, b) {
  const P = xy(p);
  const A = xy(a);
  const B = xy(b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(P.x - A.x, P.y - A.y);
  return Math.abs(dy * P.x - dx * P.y + B.x * A.y - B.y * A.x) / len;
}
export function simplifyDouglasPeucker(points, tolerance) {
  if (!Array.isArray(points) || points.length <= 2) return points ? points.slice() : [];
  if (!(tolerance >= 0)) throw new RangeError("tolerance must be >= 0");
  const keep = new Array(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let maxDist = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistance(points[i], points[start], points[end]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > tolerance && index !== -1) {
      keep[index] = true;
      stack.push([start, index]);
      stack.push([index, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
export function simplifyVisvalingam(points, targetCount) {
  if (points.length <= targetCount) return points.slice();
  if (targetCount < 2) throw new RangeError("targetCount must be >= 2");
  const pts = points.map((p) => xy(p));
  const alive = new Array(pts.length).fill(true);
  const prev = pts.map((_, i) => i - 1);
  const next = pts.map((_, i) => i + 1);
  const triangleArea = (i) => {
    const a = pts[prev[i]];
    const b = pts[i];
    const c = pts[next[i]];
    return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
  };
  let remaining = pts.length;
  while (remaining > targetCount) {
    let minArea = Infinity;
    let minIdx = -1;
    for (let i = 1; i < pts.length - 1; i++) {
      if (!alive[i]) continue;
      const area = triangleArea(i);
      if (area < minArea) {
        minArea = area;
        minIdx = i;
      }
    }
    if (minIdx === -1) break;
    alive[minIdx] = false;
    next[prev[minIdx]] = next[minIdx];
    prev[next[minIdx]] = prev[minIdx];
    remaining--;
  }
  return points.filter((_, i) => alive[i]);
}
export function simplifyRadialDistance(points, tolerance) {
  if (points.length <= 2) return points.slice();
  const out = [points[0]];
  let last = xy(points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const p = xy(points[i]);
    if (Math.hypot(p.x - last.x, p.y - last.y) > tolerance) {
      out.push(points[i]);
      last = p;
    }
  }
  out.push(points[points.length - 1]);
  return out;
}
export function convexHull(points) {
  const pts = points.map((p) => xy(p)).sort((a, b) => a.x - b.x || a.y - b.y);
  const unique = pts.filter((p, i) => i === 0 || p.x !== pts[i - 1].x || p.y !== pts[i - 1].y);
  if (unique.length <= 1) return unique;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
export function boundingBoxOfPoints(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const q = xy(p);
    minX = Math.min(minX, q.x);
    minY = Math.min(minY, q.y);
    maxX = Math.max(maxX, q.x);
    maxY = Math.max(maxY, q.y);
  }
  return { minX, minY, maxX, maxY, minLon: minX, minLat: minY, maxLon: maxX, maxLat: maxY, width: maxX - minX, height: maxY - minY };
}
export function clipPolygonSutherlandHodgman(subject, clip) {
  let output = subject.map((p) => xy(p));
  const clipPts = clip.map((p) => xy(p));
  const inside = (p, a, b) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= 0;
  const intersect = (p1, p2, a, b) => {
    const r = { x: p2.x - p1.x, y: p2.y - p1.y };
    const s = { x: b.x - a.x, y: b.y - a.y };
    const denom = r.x * s.y - r.y * s.x;
    if (Math.abs(denom) < 1e-18) return { ...p2 };
    const t = ((a.x - p1.x) * s.y - (a.y - p1.y) * s.x) / denom;
    return { x: p1.x + t * r.x, y: p1.y + t * r.y };
  };
  const orientation = ringSignedArea(clipPts) >= 0 ? 1 : -1;
  const isInside = (p, a, b) => orientation * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) >= 0;
  void inside;
  for (let i = 0; i < clipPts.length; i++) {
    const a = clipPts[i];
    const b = clipPts[(i + 1) % clipPts.length];
    const input = output;
    output = [];
    if (!input.length) break;
    let prev = input[input.length - 1];
    for (const curr of input) {
      const currIn = isInside(curr, a, b);
      const prevIn = isInside(prev, a, b);
      if (currIn) {
        if (!prevIn) output.push(intersect(prev, curr, a, b));
        output.push(curr);
      } else if (prevIn) {
        output.push(intersect(prev, curr, a, b));
      }
      prev = curr;
    }
  }
  return output;
}
export function clipLineToBbox(a, b, bbox) {
  let A = xy(a);
  let B = xy(b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, A.x - bbox.minX],
    [dx, bbox.maxX - A.x],
    [-dy, A.y - bbox.minY],
    [dy, bbox.maxY - A.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-18) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [
    { x: A.x + t0 * dx, y: A.y + t0 * dy },
    { x: A.x + t1 * dx, y: A.y + t1 * dy },
  ];
}
export function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = xy(points[i - 1]);
    const b = xy(points[i]);
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}
export function ringPerimeterMeters(ring) {
  let total = 0;
  const pts = closeRing(ring);
  for (let i = 1; i < pts.length; i++) {
    const a = xy(pts[i - 1]);
    const b = xy(pts[i]);
    const dLat = (b.y - a.y) * DEG;
    const dLon = (b.x - a.x) * DEG;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.y * DEG) * Math.cos(b.y * DEG) * Math.sin(dLon / 2) ** 2;
    total += 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return total;
}
export function chaikinSmooth(points, iterations = 1, closed = false) {
  let pts = points.map((p) => xy(p));
  for (let iter = 0; iter < iterations; iter++) {
    const out = [];
    if (!closed) out.push(pts[0]);
    const count = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      out.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      out.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    if (!closed) out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}
export function bufferPointPolygon(center, radiusMeters, segments = 64) {
  const c = xy(center);
  const latRad = c.y * DEG;
  const dLat = (radiusMeters / R) / DEG;
  const dLon = dLat / Math.max(0.01, Math.cos(latRad));
  const ring = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * 2 * Math.PI;
    ring.push([c.x + dLon * Math.sin(theta), c.y + dLat * Math.cos(theta)]);
  }
  ring.push(ring[0].slice());
  return [ring];
}
export function isSimpleRing(ring) {
  const pts = isClosedRing(ring) ? ring.slice(0, -1) : ring;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1) continue;
      if (i === 0 && j === n - 1) continue;
      const hit = segmentIntersection(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]);
      if (hit && hit.type === "point") return false;
    }
  }
  return true;
}
export function polygonsIntersect(polyA, polyB) {
  const ringA = polyA[0];
  const ringB = polyB[0];
  for (const p of ringA) if (pointInPolygon(p, polyB)) return true;
  for (const p of ringB) if (pointInPolygon(p, polyA)) return true;
  for (let i = 0; i < ringA.length; i++) {
    for (let j = 0; j < ringB.length; j++) {
      if (segmentsIntersect(ringA[i], ringA[(i + 1) % ringA.length], ringB[j], ringB[(j + 1) % ringB.length])) return true;
    }
  }
  return false;
}
