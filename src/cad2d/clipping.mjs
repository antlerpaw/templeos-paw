import {
  Vec2, EPS, toPoint, polygonSignedArea, polygonArea, pointInPolygon,
  segmentSegmentIntersection, ensurePolygonWinding, distance,
  distancePointToSegment, orientation,
} from "./geometry.mjs";
export function cleanPolygon(points, eps = 1e-9) {
  const out = [];
  for (const p of points) {
    const pt = toPoint(p);
    if (!out.length || distance(out[out.length - 1], pt) > eps) out.push(pt);
  }
  while (out.length > 1 && distance(out[0], out[out.length - 1]) <= eps) out.pop();
  return out;
}
export function removeCollinear(points, eps = 1e-9) {
  let pts = cleanPolygon(points, eps);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    const next = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i + pts.length - 1) % pts.length];
      const curr = pts[i];
      const nxt = pts[(i + 1) % pts.length];
      const cross = Vec2.from(curr).sub(prev).cross(Vec2.from(nxt).sub(curr));
      if (Math.abs(cross) <= eps) changed = true;
      else next.push(curr);
    }
    pts = next;
  }
  return pts;
}
export function sutherlandHodgman(subject, clip) {
  let output = cleanPolygon(subject);
  const clipPts = ensurePolygonWinding(cleanPolygon(clip), true);
  for (let i = 0; i < clipPts.length; i++) {
    const a = clipPts[i];
    const b = clipPts[(i + 1) % clipPts.length];
    const input = output;
    output = [];
    if (!input.length) break;
    const inside = (p) => Vec2.from(b).sub(a).cross(Vec2.from(p).sub(a)) >= -EPS;
    const intersect = (p, q) => {
      const edge = Vec2.from(b).sub(a);
      const seg = Vec2.from(q).sub(p);
      const denom = edge.cross(seg);
      if (Math.abs(denom) < EPS) return toPoint(q);
      const t = edge.cross(Vec2.from(a).sub(p)) / denom;
      return toPoint(Vec2.from(p).add(seg.scale(t)));
    };
    for (let j = 0; j < input.length; j++) {
      const curr = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const currIn = inside(curr);
      const prevIn = inside(prev);
      if (currIn) {
        if (!prevIn) output.push(intersect(prev, curr));
        output.push(toPoint(curr));
      } else if (prevIn) {
        output.push(intersect(prev, curr));
      }
    }
  }
  return cleanPolygon(output);
}
export function clipPolygonToRect(points, rect) {
  const clip = [
    { x: rect.minX, y: rect.minY },
    { x: rect.maxX, y: rect.minY },
    { x: rect.maxX, y: rect.maxY },
    { x: rect.minX, y: rect.maxY },
  ];
  return sutherlandHodgman(points, clip);
}
export function clipSegmentToRect(p1, p2, rect) {
  let t0 = 0;
  let t1 = 1;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const checks = [
    [-dx, p1.x - rect.minX],
    [dx, rect.maxX - p1.x],
    [-dy, p1.y - rect.minY],
    [dy, rect.maxY - p1.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < EPS) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [
    { x: p1.x + dx * t0, y: p1.y + dy * t0 },
    { x: p1.x + dx * t1, y: p1.y + dy * t1 },
  ];
}

function splitEdgeAtIntersections(a, b, otherPolygon) {
  const cuts = [0, 1];
  for (let j = 0; j < otherPolygon.length; j++) {
    const c = otherPolygon[j];
    const d = otherPolygon[(j + 1) % otherPolygon.length];
    const hit = segmentSegmentIntersection(a, b, c, d);
    if (!hit || hit.collinear) continue;
    if (hit.t > EPS && hit.t < 1 - EPS) cuts.push(hit.t);
  }
  cuts.sort((x, y) => x - y);
  const unique = cuts.filter((t, i) => i === 0 || Math.abs(t - cuts[i - 1]) > 1e-9);
  const segments = [];
  for (let i = 0; i < unique.length - 1; i++) {
    const p1 = Vec2.from(a).lerpTo(b, unique[i]);
    const p2 = Vec2.from(a).lerpTo(b, unique[i + 1]);
    if (p1.distanceTo(p2) > 1e-9) segments.push([toPoint(p1), toPoint(p2)]);
  }
  return segments;
}
function classifiedSegments(polygon, otherPolygon) {
  const inside = [];
  const outside = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    for (const [p1, p2] of splitEdgeAtIntersections(a, b, otherPolygon)) {
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      if (pointInPolygon(mid, otherPolygon, false)) inside.push([p1, p2]);
      else outside.push([p1, p2]);
    }
  }
  return { inside, outside };
}
function stitchSegments(segments) {
  const keyOf = (p) => `${Math.round(p.x * 1e7)},${Math.round(p.y * 1e7)}`;
  const outgoing = new Map();
  segments.forEach((seg, idx) => {
    const key = keyOf(seg[0]);
    if (!outgoing.has(key)) outgoing.set(key, []);
    outgoing.get(key).push(idx);
  });
  const used = new Array(segments.length).fill(false);
  const polygons = [];
  for (let startIdx = 0; startIdx < segments.length; startIdx++) {
    if (used[startIdx]) continue;
    const polygon = [];
    let currentIdx = startIdx;
    let guard = 0;
    while (!used[currentIdx] && guard++ <= segments.length + 2) {
      used[currentIdx] = true;
      const [p1, p2] = segments[currentIdx];
      if (!polygon.length) polygon.push(toPoint(p1));
      polygon.push(toPoint(p2));
      if (keyOf(p2) === keyOf(polygon[0]) && polygon.length > 2) break;
      const candidates = (outgoing.get(keyOf(p2)) ?? []).filter((idx) => !used[idx]);
      if (!candidates.length) break;
      if (candidates.length === 1) {
        currentIdx = candidates[0];
      } else {
        const incoming = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        let best = candidates[0];
        let bestTurn = Infinity;
        for (const idx of candidates) {
          const seg = segments[idx];
          const outAngle = Math.atan2(seg[1].y - seg[0].y, seg[1].x - seg[0].x);
          let turn = incoming - outAngle;
          while (turn <= -Math.PI) turn += Math.PI * 2;
          while (turn > Math.PI) turn -= Math.PI * 2;
          const score = Math.abs(turn);
          if (score < bestTurn) {
            bestTurn = score;
            best = idx;
          }
        }
        currentIdx = best;
      }
    }
    const cleaned = removeCollinear(cleanPolygon(polygon));
    if (cleaned.length >= 3 && polygonArea(cleaned) > EPS) polygons.push(cleaned);
  }
  return polygons;
}
function hasProperIntersection(a, b) {
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const hit = segmentSegmentIntersection(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length]);
      if (hit && !hit.collinear) return true;
    }
  }
  return false;
}
export function booleanPolygonArrangement(subjectIn, clipIn, operation) {
  const subject = ensurePolygonWinding(cleanPolygon(subjectIn), true);
  const clip = ensurePolygonWinding(cleanPolygon(clipIn), true);
  if (subject.length < 3 || clip.length < 3) return [];
  if (!hasProperIntersection(subject, clip)) {
    const subjectInside = pointInPolygon(subject[0], clip, false);
    const clipInside = pointInPolygon(clip[0], subject, false);
    if (operation === "intersection") {
      if (subjectInside) return [subject];
      if (clipInside) return [clip];
      return [];
    }
    if (operation === "union") {
      if (subjectInside) return [clip];
      if (clipInside) return [subject];
      return [subject, clip];
    }
    if (operation === "difference") {
      if (subjectInside) return [];
      if (clipInside) return [subject, ensurePolygonWinding(clip, false)];
      return [subject];
    }
    if (operation === "xor") {
      if (subjectInside) return [clip, ensurePolygonWinding(subject, false)];
      if (clipInside) return [subject, ensurePolygonWinding(clip, false)];
      return [subject, clip];
    }
    throw new RangeError(`unknown boolean operation: ${operation}`);
  }
  const subjectParts = classifiedSegments(subject, clip);
  const clipParts = classifiedSegments(clip, subject);
  const reversed = (segs) => segs.map(([a, b]) => [b, a]);
  let selected;
  if (operation === "intersection") selected = [...subjectParts.inside, ...clipParts.inside];
  else if (operation === "union") selected = [...subjectParts.outside, ...clipParts.outside];
  else if (operation === "difference") selected = [...subjectParts.outside, ...reversed(clipParts.inside)];
  else if (operation === "xor") {
    return [...booleanPolygonArrangement(subject, clip, "difference"), ...booleanPolygonArrangement(clip, subject, "difference")];
  } else throw new RangeError(`unknown boolean operation: ${operation}`);
  return stitchSegments(selected);
}

export function polygonUnion(a, b) {
  return booleanPolygonArrangement(a, b, "union");
}
export function polygonIntersection(a, b) {
  const gh = booleanPolygonArrangement(a, b, "intersection");
  if (gh.length) return gh;
  const sh = sutherlandHodgman(a, b);
  return sh.length >= 3 ? [sh] : [];
}
export function polygonDifference(a, b) {
  return booleanPolygonArrangement(a, b, "difference");
}
export function polygonXor(a, b) {
  const diffAB = polygonDifference(a, b);
  const diffBA = polygonDifference(b, a);
  return [...diffAB, ...diffBA];
}
export function booleanPolygons(a, b, operation) {
  switch (operation) {
    case "union":
      return polygonUnion(a, b);
    case "intersection":
      return polygonIntersection(a, b);
    case "difference":
      return polygonDifference(a, b);
    case "xor":
      return polygonXor(a, b);
    default:
      throw new RangeError(`unknown boolean operation: ${operation}`);
  }
}
export function convexHull(points) {
  const pts = cleanPolygon(points).sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length <= 1) return pts;
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && orientation(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && orientation(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
export function isConvexPolygon(points) {
  const pts = cleanPolygon(points);
  if (pts.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const o = orientation(pts[i], pts[(i + 1) % pts.length], pts[(i + 2) % pts.length]);
    if (o === 0) continue;
    if (sign === 0) sign = o;
    else if (o !== sign) return false;
  }
  return true;
}
export function simplifyPolyline(points, tolerance = 0.1) {
  if (points.length <= 2) return points.map(toPoint);
  const keep = new Array(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let maxDist = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = distancePointToSegment(points[i], points[start], points[end]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > tolerance && index > 0) {
      keep[index] = true;
      stack.push([start, index]);
      stack.push([index, end]);
    }
  }
  return points.filter((_, i) => keep[i]).map(toPoint);
}
export function offsetPolygon(points, distanceValue, joinType = "miter") {
  const pts = ensurePolygonWinding(cleanPolygon(points), true);
  if (pts.length < 3) return [];
  const n = pts.length;
  const edgeNormals = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dir = Vec2.from(b).sub(a).normalize();
    edgeNormals.push(dir.perpendicular(false));
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const prevNormal = edgeNormals[(i + n - 1) % n];
    const nextNormal = edgeNormals[i];
    const p = Vec2.from(pts[i]);
    if (joinType === "bevel" && distanceValue > 0) {
      out.push(toPoint(p.add(prevNormal.scale(distanceValue))));
      out.push(toPoint(p.add(nextNormal.scale(distanceValue))));
      continue;
    }
    const miter = prevNormal.add(nextNormal);
    const denom = 1 + prevNormal.dot(nextNormal);
    if (Math.abs(denom) < EPS || miter.length() < EPS) {
      out.push(toPoint(p.add(nextNormal.scale(distanceValue))));
      continue;
    }
    const miterVec = miter.scale(distanceValue / denom);
    const limit = Math.abs(distanceValue) * 4;
    if (miterVec.length() > limit && joinType === "miter") {
      out.push(toPoint(p.add(prevNormal.scale(distanceValue))));
      out.push(toPoint(p.add(nextNormal.scale(distanceValue))));
    } else {
      out.push(toPoint(p.add(miterVec)));
    }
  }
  return cleanPolygon(out);
}
export function triangulatePolygon(points) {
  let pts = ensurePolygonWinding(cleanPolygon(points), true);
  if (pts.length < 3) return [];
  if (pts.length === 3) return [[pts[0], pts[1], pts[2]]];
  const triangles = [];
  let guard = pts.length * pts.length * 4;
  const indices = pts.map((_, i) => i);
  const pointAt = (i) => pts[indices[i]];
  const isEar = (i) => {
    const prev = pointAt((i + indices.length - 1) % indices.length);
    const curr = pointAt(i);
    const next = pointAt((i + 1) % indices.length);
    if (orientation(prev, curr, next) <= 0) return false;
    for (let j = 0; j < indices.length; j++) {
      if (j === i || j === (i + 1) % indices.length || j === (i + indices.length - 1) % indices.length) continue;
      if (pointInPolygon(pointAt(j), [prev, curr, next], false)) return false;
    }
    return true;
  };
  while (indices.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      if (!isEar(i)) continue;
      const prev = pointAt((i + indices.length - 1) % indices.length);
      const curr = pointAt(i);
      const next = pointAt((i + 1) % indices.length);
      triangles.push([toPoint(prev), toPoint(curr), toPoint(next)]);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (indices.length === 3) triangles.push(indices.map((i) => toPoint(pts[i])));
  pts = [];
  void pts;
  return triangles;
}
export function polygonSelfIntersects(points) {
  const pts = cleanPolygon(points);
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1) continue;
      if (i === 0 && j === n - 1) continue;
      const hit = segmentSegmentIntersection(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]);
      if (hit) return { intersects: true, edgeA: i, edgeB: j, point: toPoint(hit.point) };
    }
  }
  return { intersects: false };
}
export function pointInPolygonWithHoles(p, outer, holes = []) {
  if (!pointInPolygon(p, outer)) return false;
  for (const hole of holes) {
    if (pointInPolygon(p, hole, false)) return false;
  }
  return true;
}
export function polygonAreaWithHoles(outer, holes = []) {
  let area = polygonArea(outer);
  for (const hole of holes) area -= polygonArea(hole);
  return area;
}
export function signedAreaSum(polygons) {
  return polygons.reduce((acc, p) => acc + polygonSignedArea(p), 0);
}
