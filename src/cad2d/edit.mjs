import {
  Vec2, Mat3, EPS, TAU, clamp, distance, segmentSegmentIntersection,
  lineCircleIntersections, circleCircleIntersections, normalizeAngle,
  sweepAngle, angleInSweep, closestPointOnSegment,
} from "./geometry.mjs";
import {
  cloneEntity, createLine, createArc, createPolyline, transformEntity,
  translateEntity, rotateEntity, scaleEntity, mirrorEntity, sampleEntity,
  arcStartPoint, arcEndPoint, makeId,
} from "./primitives.mjs";
import { offsetPolygon } from "./clipping.mjs";
export function moveEntities(entities, dx, dy) {
  return entities.map((e) => translateEntity(e, dx, dy));
}
export function copyEntities(entities, dx = 0, dy = 0) {
  return entities.map((e) => {
    const copy = translateEntity(e, dx, dy);
    copy.id = makeId(e.type.slice(0, 2));
    return copy;
  });
}
export function rotateEntities(entities, angle, center) {
  return entities.map((e) => rotateEntity(e, angle, center));
}
export function scaleEntities(entities, sx, sy, center) {
  return entities.map((e) => scaleEntity(e, sx, sy, center));
}
export function mirrorEntities(entities, p1, p2, keepOriginal = true) {
  const mirrored = entities.map((e) => {
    const m = mirrorEntity(e, p1, p2);
    if (keepOriginal) m.id = makeId(e.type.slice(0, 2));
    return m;
  });
  return keepOriginal ? mirrored : mirrored;
}
export function rectangularArray(entity, rows, cols, spacingX, spacingY) {
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1) {
    throw new RangeError("array rows/cols must be positive integers");
  }
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r === 0 && c === 0) {
        out.push(cloneEntity(entity));
        continue;
      }
      const copy = translateEntity(entity, c * spacingX, r * spacingY);
      copy.id = makeId(entity.type.slice(0, 2));
      out.push(copy);
    }
  }
  return out;
}
export function polarArray(entity, count, center, totalAngle = TAU, rotateItems = true) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError("polar array count must be positive");
  const full = Math.abs(Math.abs(totalAngle) - TAU) < EPS;
  const step = count === 1 ? 0 : totalAngle / (full ? count : count - 1);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (i === 0) {
      out.push(cloneEntity(entity));
      continue;
    }
    const angle = step * i;
    let copy;
    if (rotateItems) copy = rotateEntity(entity, angle, center);
    else {
      const c = Vec2.from(center);
      const centroidOffset = Vec2.from({ x: 0, y: 0 });
      void centroidOffset;
      copy = cloneEntity(entity);
      const rotatedCenter = c.add(Vec2.from(entity.center ?? entity.p1 ?? { x: 0, y: 0 }).sub(c).rotate(angle));
      const original = Vec2.from(entity.center ?? entity.p1 ?? { x: 0, y: 0 });
      copy = translateEntity(copy, rotatedCenter.x - original.x, rotatedCenter.y - original.y);
    }
    copy.id = makeId(entity.type.slice(0, 2));
    out.push(copy);
  }
  return out;
}
export function pathArray(entity, pathPoints, count, alignToPath = true) {
  if (pathPoints.length < 2) throw new RangeError("path needs at least two points");
  const lengths = [0];
  for (let i = 1; i < pathPoints.length; i++) lengths.push(lengths[i - 1] + distance(pathPoints[i - 1], pathPoints[i]));
  const total = lengths[lengths.length - 1];
  const out = [];
  for (let i = 0; i < count; i++) {
    const target = count === 1 ? 0 : (total * i) / (count - 1);
    let seg = 1;
    while (seg < lengths.length - 1 && lengths[seg] < target) seg += 1;
    const segLen = lengths[seg] - lengths[seg - 1];
    const t = segLen < EPS ? 0 : (target - lengths[seg - 1]) / segLen;
    const a = Vec2.from(pathPoints[seg - 1]);
    const b = Vec2.from(pathPoints[seg]);
    const pos = a.lerpTo(b, t);
    const angle = alignToPath ? b.sub(a).angle() : 0;
    let copy = rotateEntity(entity, angle, { x: 0, y: 0 });
    copy = translateEntity(copy, pos.x, pos.y);
    copy.id = makeId(entity.type.slice(0, 2));
    out.push(copy);
  }
  return out;
}
export function offsetEntity(entity, distanceValue, sidePoint = null) {
  switch (entity.type) {
    case "line": {
      const dir = Vec2.from(entity.p2).sub(entity.p1).normalize();
      let normal = dir.perpendicular(true);
      if (sidePoint) {
        const toSide = Vec2.from(sidePoint).sub(entity.p1);
        if (toSide.dot(normal) < 0) normal = normal.neg();
      }
      const shift = normal.scale(Math.abs(distanceValue));
      const result = createLine(Vec2.from(entity.p1).add(shift), Vec2.from(entity.p2).add(shift), { layer: entity.layer });
      return result;
    }
    case "circle": {
      const newRadius = entity.radius + distanceValue;
      if (newRadius <= 0) throw new RangeError("offset would collapse circle");
      const copy = cloneEntity(entity);
      copy.id = makeId("ci");
      copy.radius = newRadius;
      return copy;
    }
    case "arc": {
      const newRadius = entity.radius + distanceValue;
      if (newRadius <= 0) throw new RangeError("offset would collapse arc");
      const copy = cloneEntity(entity);
      copy.id = makeId("ar");
      copy.radius = newRadius;
      return copy;
    }
    case "ellipse": {
      const copy = cloneEntity(entity);
      copy.id = makeId("el");
      copy.rx += distanceValue;
      copy.ry += distanceValue;
      if (copy.rx <= 0 || copy.ry <= 0) throw new RangeError("offset would collapse ellipse");
      return copy;
    }
    case "polygon": {
      const pts = offsetPolygon(entity.points, distanceValue);
      const copy = cloneEntity(entity);
      copy.id = makeId("po");
      copy.points = pts;
      copy.bulges = pts.map(() => 0);
      return copy;
    }
    case "polyline": {
      if (entity.closed) {
        const pts = offsetPolygon(entity.points, distanceValue);
        const copy = cloneEntity(entity);
        copy.id = makeId("pl");
        copy.points = pts;
        copy.bulges = pts.map(() => 0);
        return copy;
      }
      const offsetSegments = [];
      for (let i = 0; i < entity.points.length - 1; i++) {
        const seg = createLine(entity.points[i], entity.points[i + 1]);
        offsetSegments.push(offsetEntity(seg, distanceValue, sidePoint));
      }
      const pts = [offsetSegments[0].p1];
      for (let i = 0; i < offsetSegments.length - 1; i++) {
        const a = offsetSegments[i];
        const b = offsetSegments[i + 1];
        const dirA = Vec2.from(a.p2).sub(a.p1);
        const dirB = Vec2.from(b.p2).sub(b.p1);
        const denom = dirA.cross(dirB);
        if (Math.abs(denom) < EPS) pts.push(a.p2);
        else {
          const t = Vec2.from(b.p1).sub(a.p1).cross(dirB) / denom;
          pts.push({ x: a.p1.x + dirA.x * t, y: a.p1.y + dirA.y * t });
        }
      }
      pts.push(offsetSegments[offsetSegments.length - 1].p2);
      return createPolyline(pts, { layer: entity.layer });
    }
    case "spline":
    case "bezier": {
      const pts = sampleEntity(entity, 64);
      const poly = createPolyline(pts, { layer: entity.layer, closed: entity.closed });
      return offsetEntity(poly, distanceValue, sidePoint);
    }
    default:
      throw new TypeError(`cannot offset entity type ${entity.type}`);
  }
}
export function trimLine(line, cuttingEntities, keepPoint) {
  const cuts = [];
  for (const cutter of cuttingEntities) {
    if (cutter.type === "line") {
      const hit = segmentSegmentIntersection(line.p1, line.p2, cutter.p1, cutter.p2);
      if (hit && !hit.collinear) cuts.push(hit.t);
    } else if (cutter.type === "circle" || cutter.type === "arc") {
      for (const hit of lineCircleIntersections(line.p1, line.p2, cutter.center, cutter.radius)) {
        if (hit.t > EPS && hit.t < 1 - EPS) cuts.push(hit.t);
      }
    } else if (Array.isArray(cutter.points)) {
      const n = cutter.closed ? cutter.points.length : cutter.points.length - 1;
      for (let i = 0; i < n; i++) {
        const hit = segmentSegmentIntersection(line.p1, line.p2, cutter.points[i], cutter.points[(i + 1) % cutter.points.length]);
        if (hit && !hit.collinear) cuts.push(hit.t);
      }
    }
  }
  if (!cuts.length) return [cloneEntity(line)];
  cuts.sort((a, b) => a - b);
  const keepT = closestPointOnSegment(keepPoint, line.p1, line.p2).t;
  const bounds = [0, ...cuts, 1];
  const results = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const midT = (bounds[i] + bounds[i + 1]) / 2;
    const inKeepInterval = keepT >= bounds[i] && keepT <= bounds[i + 1];
    void midT;
    if (!inKeepInterval) continue;
    const a = Vec2.from(line.p1).lerpTo(line.p2, bounds[i]);
    const b = Vec2.from(line.p1).lerpTo(line.p2, bounds[i + 1]);
    if (a.distanceTo(b) > EPS) results.push(createLine(a, b, { layer: line.layer, id: line.id }));
  }
  return results;
}
export function extendLine(line, boundaryEntities, end = "end") {
  const dir = Vec2.from(line.p2).sub(line.p1).normalize();
  const origin = end === "end" ? Vec2.from(line.p2) : Vec2.from(line.p1);
  const rayDir = end === "end" ? dir : dir.neg();
  let bestT = Infinity;
  let bestPoint = null;
  const consider = (point) => {
    const rel = Vec2.from(point).sub(origin);
    const t = rel.dot(rayDir);
    if (t > EPS && t < bestT && Math.abs(rel.cross(rayDir)) < 1e-6) {
      bestT = t;
      bestPoint = Vec2.from(point);
    }
  };
  for (const boundary of boundaryEntities) {
    if (boundary.type === "line") {
      const denom = rayDir.cross(Vec2.from(boundary.p2).sub(boundary.p1));
      if (Math.abs(denom) < EPS) continue;
      const t = Vec2.from(boundary.p1).sub(origin).cross(Vec2.from(boundary.p2).sub(boundary.p1)) / denom;
      const point = origin.add(rayDir.scale(t));
      const segT = closestPointOnSegment(point, boundary.p1, boundary.p2);
      if (segT.distance < 1e-6) consider(point);
    } else if (boundary.type === "circle" || boundary.type === "arc") {
      const far = origin.add(rayDir.scale(1e6));
      for (const hit of lineCircleIntersections(origin, far, boundary.center, boundary.radius)) {
        consider(hit.point);
      }
    }
  }
  if (!bestPoint) return cloneEntity(line);
  const copy = cloneEntity(line);
  if (end === "end") copy.p2 = { x: bestPoint.x, y: bestPoint.y };
  else copy.p1 = { x: bestPoint.x, y: bestPoint.y };
  return copy;
}
export function breakEntity(entity, breakPoint) {
  if (entity.type === "line") {
    const hit = closestPointOnSegment(breakPoint, entity.p1, entity.p2);
    if (hit.t <= EPS || hit.t >= 1 - EPS) return [cloneEntity(entity)];
    return [
      createLine(entity.p1, hit.point, { layer: entity.layer }),
      createLine(hit.point, entity.p2, { layer: entity.layer }),
    ];
  }
  if (entity.type === "circle") {
    const angle = Math.atan2(breakPoint.y - entity.center.y, breakPoint.x - entity.center.x);
    return [createArc(entity.center, entity.radius, angle, angle + TAU - 1e-6, { layer: entity.layer })];
  }
  if (entity.type === "arc") {
    const angle = Math.atan2(breakPoint.y - entity.center.y, breakPoint.x - entity.center.x);
    if (!angleInSweep(angle, entity.startAngle, entity.endAngle, entity.ccw !== false)) return [cloneEntity(entity)];
    return [
      createArc(entity.center, entity.radius, entity.startAngle, angle, { layer: entity.layer, ccw: entity.ccw }),
      createArc(entity.center, entity.radius, angle, entity.endAngle, { layer: entity.layer, ccw: entity.ccw }),
    ];
  }
  if (entity.type === "polyline" && !entity.closed) {
    let bestSeg = 0;
    let bestDist = Infinity;
    let bestT = 0;
    for (let i = 0; i < entity.points.length - 1; i++) {
      const hit = closestPointOnSegment(breakPoint, entity.points[i], entity.points[i + 1]);
      if (hit.distance < bestDist) {
        bestDist = hit.distance;
        bestSeg = i;
        bestT = hit.t;
      }
    }
    const breakPt = Vec2.from(entity.points[bestSeg]).lerpTo(entity.points[bestSeg + 1], bestT);
    const left = [...entity.points.slice(0, bestSeg + 1), { x: breakPt.x, y: breakPt.y }];
    const right = [{ x: breakPt.x, y: breakPt.y }, ...entity.points.slice(bestSeg + 1)];
    return [createPolyline(left, { layer: entity.layer }), createPolyline(right, { layer: entity.layer })];
  }
  throw new TypeError(`cannot break entity type ${entity.type}`);
}
export function filletLines(line1, line2, radius) {
  if (!(radius > 0)) throw new RangeError("fillet radius must be positive");
  const d1 = Vec2.from(line1.p2).sub(line1.p1).normalize();
  const d2 = Vec2.from(line2.p2).sub(line2.p1).normalize();
  const denom = d1.cross(d2);
  if (Math.abs(denom) < EPS) throw new RangeError("cannot fillet parallel lines");
  const t = Vec2.from(line2.p1).sub(line1.p1).cross(d2) / denom;
  const corner = Vec2.from(line1.p1).add(d1.scale(t));
  const farA = Vec2.from(line1.p1).distanceTo(corner) > Vec2.from(line1.p2).distanceTo(corner) ? line1.p1 : line1.p2;
  const farB = Vec2.from(line2.p1).distanceTo(corner) > Vec2.from(line2.p2).distanceTo(corner) ? line2.p1 : line2.p2;
  const toA = Vec2.from(farA).sub(corner).normalize();
  const toB = Vec2.from(farB).sub(corner).normalize();
  const angle = Math.acos(clamp(toA.dot(toB), -1, 1));
  const tangentDist = radius / Math.tan(angle / 2);
  const tangentA = corner.add(toA.scale(tangentDist));
  const tangentB = corner.add(toB.scale(tangentDist));
  const bisector = toA.add(toB).normalize();
  const centerDist = radius / Math.sin(angle / 2);
  const center = corner.add(bisector.scale(centerDist));
  const startAngle = Math.atan2(tangentA.y - center.y, tangentA.x - center.x);
  const endAngle = Math.atan2(tangentB.y - center.y, tangentB.x - center.x);
  const cross = toA.cross(toB);
  const arc = createArc(center, radius, startAngle, endAngle, { layer: line1.layer, ccw: cross > 0 });
  const trimmed1 = createLine(farA, tangentA, { layer: line1.layer });
  const trimmed2 = createLine(tangentB, farB, { layer: line2.layer });
  return { lines: [trimmed1, trimmed2], arc, corner: { x: corner.x, y: corner.y }, tangentPoints: [tangentA, tangentB] };
}
export function chamferLines(line1, line2, dist1, dist2 = dist1) {
  const d1 = Vec2.from(line1.p2).sub(line1.p1).normalize();
  const d2 = Vec2.from(line2.p2).sub(line2.p1).normalize();
  const denom = d1.cross(d2);
  if (Math.abs(denom) < EPS) throw new RangeError("cannot chamfer parallel lines");
  const t = Vec2.from(line2.p1).sub(line1.p1).cross(d2) / denom;
  const corner = Vec2.from(line1.p1).add(d1.scale(t));
  const farA = Vec2.from(line1.p1).distanceTo(corner) < Vec2.from(line1.p2).distanceTo(corner) ? line1.p2 : line1.p1;
  const farB = Vec2.from(line2.p1).distanceTo(corner) < Vec2.from(line2.p2).distanceTo(corner) ? line2.p2 : line2.p1;
  const toA = Vec2.from(farA).sub(corner).normalize();
  const toB = Vec2.from(farB).sub(corner).normalize();
  const cutA = corner.add(toA.scale(dist1));
  const cutB = corner.add(toB.scale(dist2));
  return {
    lines: [
      createLine(farA, cutA, { layer: line1.layer }),
      createLine(cutB, farB, { layer: line2.layer }),
      createLine(cutA, cutB, { layer: line1.layer }),
    ],
    corner: { x: corner.x, y: corner.y },
  };
}
export function explodeEntity(entity) {
  if (entity.type === "polyline" || entity.type === "polygon") {
    const out = [];
    const n = entity.closed || entity.type === "polygon" ? entity.points.length : entity.points.length - 1;
    for (let i = 0; i < n; i++) {
      const a = entity.points[i];
      const b = entity.points[(i + 1) % entity.points.length];
      const bulge = entity.bulges?.[i] ?? 0;
      if (Math.abs(bulge) < EPS) out.push(createLine(a, b, { layer: entity.layer }));
      else {
        const pts = sampleEntity({ ...entity, points: [a, b], bulges: [bulge, 0], closed: false }, 16);
        out.push(createPolyline(pts, { layer: entity.layer }));
      }
    }
    return out;
  }
  if (entity.type === "dimension") return entity.geometry.map(cloneEntity);
  if (entity.type === "hatch") return [createPolyline(entity.boundary, { layer: entity.layer, closed: true })];
  return [cloneEntity(entity)];
}
export function joinEntities(entities, tolerance = 1e-6) {
  const segments = [];
  for (const e of entities) {
    if (e.type === "line") segments.push([e.p1, e.p2]);
    else if (e.type === "polyline" && !e.closed) {
      for (let i = 0; i < e.points.length - 1; i++) segments.push([e.points[i], e.points[i + 1]]);
    } else if (e.type === "arc") {
      const full = sweepAngle(e.startAngle, e.endAngle, e.ccw !== false);
      if (Math.abs(full - TAU) < EPS) continue;
      segments.push([arcStartPoint(e), arcEndPoint(e)]);
    }
  }
  if (!segments.length) return null;
  const chain = [segments[0][0], segments[0][1]];
  const remaining = segments.slice(1);
  let progressed = true;
  while (remaining.length && progressed) {
    progressed = false;
    for (let i = 0; i < remaining.length; i++) {
      const [a, b] = remaining[i];
      const head = chain[0];
      const tail = chain[chain.length - 1];
      if (distance(tail, a) <= tolerance) {
        chain.push(b);
      } else if (distance(tail, b) <= tolerance) {
        chain.push(a);
      } else if (distance(head, b) <= tolerance) {
        chain.unshift(a);
      } else if (distance(head, a) <= tolerance) {
        chain.unshift(b);
      } else continue;
      remaining.splice(i, 1);
      progressed = true;
      break;
    }
  }
  const closed = chain.length > 2 && distance(chain[0], chain[chain.length - 1]) <= tolerance;
  if (closed) chain.pop();
  return createPolyline(chain, { closed, layer: entities[0].layer });
}
export function stretchEntities(entities, box, dx, dy) {
  return entities.map((entity) => {
    const e = cloneEntity(entity);
    const moveIfInside = (p) => (box.containsPoint(p) ? { x: p.x + dx, y: p.y + dy } : p);
    if (e.type === "line") {
      e.p1 = moveIfInside(e.p1);
      e.p2 = moveIfInside(e.p2);
    } else if (Array.isArray(e.points)) {
      e.points = e.points.map(moveIfInside);
    } else if (e.center) {
      e.center = moveIfInside(e.center);
    } else if (e.type === "point") {
      e.position = moveIfInside(e.position);
    }
    return e;
  });
}
export function alignEntities(entities, source1, source2, dest1, dest2, scaleToFit = false) {
  const srcDir = Vec2.from(source2).sub(source1);
  const dstDir = Vec2.from(dest2).sub(dest1);
  const angle = dstDir.angle() - srcDir.angle();
  const scale = scaleToFit ? dstDir.length() / srcDir.length() : 1;
  const matrix = Mat3.translation(dest1.x, dest1.y)
    .multiply(Mat3.rotation(angle))
    .multiply(Mat3.scaling(scale))
    .multiply(Mat3.translation(-source1.x, -source1.y));
  return entities.map((e) => transformEntity(e, matrix));
}
export function entityIntersections(a, b) {
  const out = [];
  const segsA = a.type === "line" ? [[a.p1, a.p2]] : null;
  const segsB = b.type === "line" ? [[b.p1, b.p2]] : null;
  if (segsA && segsB) {
    const hit = segmentSegmentIntersection(a.p1, a.p2, b.p1, b.p2);
    if (hit && !hit.collinear) out.push({ x: hit.point.x, y: hit.point.y });
    return out;
  }
  if (a.type === "line" && (b.type === "circle" || b.type === "arc")) {
    for (const hit of lineCircleIntersections(a.p1, a.p2, b.center, b.radius)) {
      if (hit.t >= 0 && hit.t <= 1) out.push({ x: hit.point.x, y: hit.point.y });
    }
    return out;
  }
  if (b.type === "line" && (a.type === "circle" || a.type === "arc")) return entityIntersections(b, a);
  if ((a.type === "circle" || a.type === "arc") && (b.type === "circle" || b.type === "arc")) {
    return circleCircleIntersections(a.center, a.radius, b.center, b.radius).map((p) => ({ x: p.x, y: p.y }));
  }
  const ptsA = sampleEntity(a, 64);
  const ptsB = sampleEntity(b, 64);
  for (let i = 0; i < ptsA.length - 1; i++) {
    for (let j = 0; j < ptsB.length - 1; j++) {
      const hit = segmentSegmentIntersection(ptsA[i], ptsA[i + 1], ptsB[j], ptsB[j + 1]);
      if (hit && !hit.collinear) out.push({ x: hit.point.x, y: hit.point.y });
    }
  }
  return out;
}
export function normalizeAngleExport(a) {
  return normalizeAngle(a);
}
