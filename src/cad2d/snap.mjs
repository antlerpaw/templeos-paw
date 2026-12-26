import { Vec2, EPS, clamp, segmentSegmentIntersection, lineCircleIntersections, circleCircleIntersections, tangentPointsFromPoint, closestPointOnSegment } from "./geometry.mjs";
import { gripPoints, arcStartPoint, arcEndPoint, arcMidPoint, sampleEntity } from "./primitives.mjs";
export const SnapMode = {
  Endpoint: "endpoint",
  Midpoint: "midpoint",
  Center: "center",
  Quadrant: "quadrant",
  Intersection: "intersection",
  Perpendicular: "perpendicular",
  Tangent: "tangent",
  Nearest: "nearest",
  Grid: "grid",
  Node: "node",
  Insertion: "insertion",
};
export const SNAP_PRIORITY = {
  endpoint: 0,
  intersection: 1,
  center: 2,
  midpoint: 3,
  quadrant: 4,
  node: 5,
  insertion: 5,
  perpendicular: 6,
  tangent: 7,
  nearest: 8,
  grid: 9,
};
export class GridSettings {
  constructor(opts = {}) {
    this.spacingX = opts.spacingX ?? opts.spacing ?? 1;
    this.spacingY = opts.spacingY ?? opts.spacing ?? 1;
    this.origin = opts.origin ?? { x: 0, y: 0 };
    this.snapEnabled = opts.snapEnabled ?? true;
    this.gridVisible = opts.gridVisible ?? true;
    this.majorEvery = opts.majorEvery ?? 10;
    this.isometric = opts.isometric ?? false;
    this.angle = opts.angle ?? 0;
  }
  snapPoint(p) {
    const v = Vec2.from(p).sub(this.origin).rotate(-this.angle);
    let snapped;
    if (this.isometric) {
      const rowHeight = this.spacingY * (Math.sqrt(3) / 2);
      const row = Math.round(v.y / rowHeight);
      const offset = row % 2 === 0 ? 0 : this.spacingX / 2;
      const col = Math.round((v.x - offset) / this.spacingX);
      snapped = new Vec2(col * this.spacingX + offset, row * rowHeight);
    } else {
      snapped = new Vec2(
        Math.round(v.x / this.spacingX) * this.spacingX,
        Math.round(v.y / this.spacingY) * this.spacingY,
      );
    }
    return snapped.rotate(this.angle).add(this.origin);
  }
  gridLines(bounds) {
    const vertical = [];
    const horizontal = [];
    const startX = Math.ceil((bounds.minX - this.origin.x) / this.spacingX);
    const endX = Math.floor((bounds.maxX - this.origin.x) / this.spacingX);
    for (let i = startX; i <= endX; i++) {
      vertical.push({ x: this.origin.x + i * this.spacingX, major: i % this.majorEvery === 0 });
    }
    const startY = Math.ceil((bounds.minY - this.origin.y) / this.spacingY);
    const endY = Math.floor((bounds.maxY - this.origin.y) / this.spacingY);
    for (let i = startY; i <= endY; i++) {
      horizontal.push({ y: this.origin.y + i * this.spacingY, major: i % this.majorEvery === 0 });
    }
    return { vertical, horizontal };
  }
  gridPoints(bounds, limit = 10000) {
    const { vertical, horizontal } = this.gridLines(bounds);
    const pts = [];
    for (const v of vertical) {
      for (const h of horizontal) {
        pts.push({ x: v.x, y: h.y, major: v.major && h.major });
        if (pts.length >= limit) return pts;
      }
    }
    return pts;
  }
}
export function orthoConstrain(from, to) {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  return dx >= dy ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
}
export function polarConstrain(from, to, incrementDegrees = 45, toleranceDegrees = 5) {
  const v = Vec2.from(to).sub(from);
  const angle = v.angle();
  const inc = (incrementDegrees * Math.PI) / 180;
  const snapped = Math.round(angle / inc) * inc;
  const diffDeg = Math.abs(((angle - snapped) * 180) / Math.PI);
  if (diffDeg > toleranceDegrees) return { point: { x: to.x, y: to.y }, snapped: false, angle };
  const p = Vec2.from(from).add(Vec2.polar(v.length(), snapped));
  return { point: { x: p.x, y: p.y }, snapped: true, angle: snapped };
}
export function angleSnap(from, to, incrementDegrees) {
  return polarConstrain(from, to, incrementDegrees, 180).point;
}
function entitySnapCandidates(entity, modes, fromPoint) {
  const out = [];
  const push = (mode, point, extra = {}) => {
    if (modes.has(mode)) out.push({ mode, point: { x: point.x, y: point.y }, entityId: entity.id, ...extra });
  };
  if (entity.type === "line") {
    push("endpoint", entity.p1, { role: "start" });
    push("endpoint", entity.p2, { role: "end" });
    push("midpoint", { x: (entity.p1.x + entity.p2.x) / 2, y: (entity.p1.y + entity.p2.y) / 2 });
    if (fromPoint && modes.has("perpendicular")) {
      const hit = closestPointOnSegment(fromPoint, entity.p1, entity.p2);
      push("perpendicular", hit.point);
    }
  } else if (entity.type === "circle") {
    push("center", entity.center);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      push("quadrant", { x: entity.center.x + entity.radius * Math.cos(a), y: entity.center.y + entity.radius * Math.sin(a) });
    }
    if (fromPoint && modes.has("tangent")) {
      for (const p of tangentPointsFromPoint(fromPoint, entity.center, entity.radius)) push("tangent", p);
    }
    if (fromPoint && modes.has("perpendicular")) {
      const dir = Vec2.from(fromPoint).sub(entity.center);
      if (dir.length() > EPS) {
        const near = Vec2.from(entity.center).add(dir.normalize().scale(entity.radius));
        push("perpendicular", near);
      }
    }
  } else if (entity.type === "arc") {
    push("endpoint", arcStartPoint(entity), { role: "start" });
    push("endpoint", arcEndPoint(entity), { role: "end" });
    push("midpoint", arcMidPoint(entity));
    push("center", entity.center);
  } else if (entity.type === "ellipse") {
    push("center", entity.center);
    for (const grip of gripPoints(entity)) {
      if (grip.role === "major" || grip.role === "minor") push("quadrant", grip.point);
    }
  } else if (Array.isArray(entity.points)) {
    entity.points.forEach((p, i) => push("endpoint", p, { role: `vertex${i}` }));
    const n = entity.closed ? entity.points.length : entity.points.length - 1;
    for (let i = 0; i < n; i++) {
      const a = entity.points[i];
      const b = entity.points[(i + 1) % entity.points.length];
      push("midpoint", { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      if (fromPoint && modes.has("perpendicular")) {
        push("perpendicular", closestPointOnSegment(fromPoint, a, b).point);
      }
    }
  } else if (entity.type === "point") {
    push("node", entity.position);
    push("endpoint", entity.position);
  } else if (entity.type === "text") {
    push("insertion", entity.position);
  } else if (entity.type === "hatch") {
    entity.boundary.forEach((p, i) => push("endpoint", p, { role: `boundary${i}` }));
  }
  return out;
}
export function intersectionCandidates(entities) {
  const out = [];
  const segmentsOf = (e) => {
    if (e.type === "line") return [[e.p1, e.p2]];
    if (Array.isArray(e.points)) {
      const segs = [];
      const n = e.closed || e.type === "polygon" ? e.points.length : e.points.length - 1;
      for (let i = 0; i < n; i++) segs.push([e.points[i], e.points[(i + 1) % e.points.length]]);
      return segs;
    }
    return [];
  };
  for (let i = 0; i < entities.length; i++) {
    for (let j = i + 1; j < entities.length; j++) {
      const a = entities[i];
      const b = entities[j];
      for (const [a1, a2] of segmentsOf(a)) {
        for (const [b1, b2] of segmentsOf(b)) {
          const hit = segmentSegmentIntersection(a1, a2, b1, b2);
          if (hit && !hit.collinear) out.push({ mode: "intersection", point: { x: hit.point.x, y: hit.point.y }, entityId: a.id, otherId: b.id });
        }
        if (b.type === "circle" || b.type === "arc") {
          for (const hit of lineCircleIntersections(a1, a2, b.center, b.radius)) {
            if (hit.t >= 0 && hit.t <= 1) out.push({ mode: "intersection", point: { x: hit.point.x, y: hit.point.y }, entityId: a.id, otherId: b.id });
          }
        }
      }
      for (const [b1, b2] of segmentsOf(b)) {
        if (a.type === "circle" || a.type === "arc") {
          for (const hit of lineCircleIntersections(b1, b2, a.center, a.radius)) {
            if (hit.t >= 0 && hit.t <= 1) out.push({ mode: "intersection", point: { x: hit.point.x, y: hit.point.y }, entityId: a.id, otherId: b.id });
          }
        }
      }
      if ((a.type === "circle" || a.type === "arc") && (b.type === "circle" || b.type === "arc")) {
        for (const p of circleCircleIntersections(a.center, a.radius, b.center, b.radius)) {
          out.push({ mode: "intersection", point: { x: p.x, y: p.y }, entityId: a.id, otherId: b.id });
        }
      }
    }
  }
  return out;
}
export function findSnap(cursor, entities, opts = {}) {
  const modes = new Set(opts.modes ?? Object.values(SnapMode));
  const aperture = opts.aperture ?? 0.5;
  const fromPoint = opts.fromPoint ?? null;
  const candidates = [];
  for (const entity of entities) {
    if (entity.visible === false) continue;
    candidates.push(...entitySnapCandidates(entity, modes, fromPoint));
    if (modes.has("nearest")) {
      const pts = sampleEntity(entity, 64);
      let best = null;
      let bestDist = Infinity;
      const n = entity.closed || entity.type === "polygon" ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const hit = closestPointOnSegment(cursor, pts[i], pts[(i + 1) % pts.length]);
        if (hit.distance < bestDist) {
          bestDist = hit.distance;
          best = hit.point;
        }
      }
      if (best) candidates.push({ mode: "nearest", point: { x: best.x, y: best.y }, entityId: entity.id });
    }
  }
  if (modes.has("intersection")) candidates.push(...intersectionCandidates(entities));
  if (modes.has("grid") && opts.grid) {
    const snapped = opts.grid.snapPoint(cursor);
    candidates.push({ mode: "grid", point: { x: snapped.x, y: snapped.y }, entityId: null });
  }
  const scored = candidates
    .map((c) => ({ ...c, distance: Math.hypot(c.point.x - cursor.x, c.point.y - cursor.y) }))
    .filter((c) => c.distance <= aperture || c.mode === "grid" && c.distance <= Math.max(aperture, opts.grid?.spacingX ?? 0))
    .sort((a, b) => {
      const priorityDiff = (SNAP_PRIORITY[a.mode] ?? 99) - (SNAP_PRIORITY[b.mode] ?? 99);
      if (Math.abs(a.distance - b.distance) > aperture * 0.25 && priorityDiff !== 0) return a.distance - b.distance;
      return priorityDiff !== 0 ? priorityDiff : a.distance - b.distance;
    });
  return scored[0] ?? null;
}
export class SnapEngine {
  constructor(opts = {}) {
    this.modes = new Set(opts.modes ?? ["endpoint", "midpoint", "center", "intersection", "grid"]);
    this.aperturePixels = opts.aperturePixels ?? 12;
    this.grid = opts.grid ?? new GridSettings();
    this.ortho = opts.ortho ?? false;
    this.polar = opts.polar ?? false;
    this.polarIncrement = opts.polarIncrement ?? 45;
  }
  enable(mode) {
    this.modes.add(mode);
    return this;
  }
  disable(mode) {
    this.modes.delete(mode);
    return this;
  }
  toggle(mode) {
    if (this.modes.has(mode)) this.modes.delete(mode);
    else this.modes.add(mode);
    return this.modes.has(mode);
  }
  apertureWorld(viewScale) {
    return this.aperturePixels / Math.max(EPS, viewScale);
  }
  snap(cursor, entities, opts = {}) {
    let working = { x: cursor.x, y: cursor.y };
    if (this.ortho && opts.fromPoint) working = orthoConstrain(opts.fromPoint, working);
    else if (this.polar && opts.fromPoint) working = polarConstrain(opts.fromPoint, working, this.polarIncrement).point;
    const aperture = opts.aperture ?? this.apertureWorld(opts.viewScale ?? 1);
    const hit = findSnap(working, entities, {
      modes: [...this.modes],
      aperture,
      fromPoint: opts.fromPoint,
      grid: this.grid.snapEnabled ? this.grid : null,
    });
    if (hit) return { ...hit, raw: cursor };
    return { mode: null, point: working, distance: 0, entityId: null, raw: cursor };
  }
}
export function trackingPoint(from, angle, distanceValue) {
  return {
    x: from.x + distanceValue * Math.cos(angle),
    y: from.y + distanceValue * Math.sin(angle),
  };
}
export function clampToBounds(p, bounds) {
  return {
    x: clamp(p.x, bounds.minX, bounds.maxX),
    y: clamp(p.y, bounds.minY, bounds.maxY),
  };
}
