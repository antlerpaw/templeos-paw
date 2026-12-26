import { Vec2, EPS, clamp, normalizeAngleSigned } from "./geometry.mjs";
export const ConstraintType = {
  Coincident: "coincident",
  Distance: "distance",
  HorizontalDistance: "horizontalDistance",
  VerticalDistance: "verticalDistance",
  Angle: "angle",
  Parallel: "parallel",
  Perpendicular: "perpendicular",
  Tangent: "tangent",
  Horizontal: "horizontal",
  Vertical: "vertical",
  PointOnLine: "pointOnLine",
  PointOnCircle: "pointOnCircle",
  EqualLength: "equalLength",
  Fixed: "fixed",
  Radius: "radius",
  Symmetric: "symmetric",
  Midpoint: "midpoint",
};
let constraintSeq = 1;
function makeConstraint(type, fields) {
  return { id: `c${constraintSeq++}`, type, weight: 1, ...fields };
}
export function coincident(a, b) {
  return makeConstraint("coincident", { a, b });
}
export function distanceConstraint(a, b, value) {
  if (!(value >= 0)) throw new RangeError("distance constraint value must be >= 0");
  return makeConstraint("distance", { a, b, value });
}
export function horizontalDistance(a, b, value) {
  return makeConstraint("horizontalDistance", { a, b, value });
}
export function verticalDistance(a, b, value) {
  return makeConstraint("verticalDistance", { a, b, value });
}
export function angleConstraint(a, vertex, b, value) {
  return makeConstraint("angle", { a, vertex, b, value });
}
export function lineAngleConstraint(a, b, value) {
  return makeConstraint("lineAngle", { a, b, value });
}
export function parallelConstraint(a, b, c, d) {
  return makeConstraint("parallel", { a, b, c, d });
}
export function perpendicularConstraint(a, b, c, d) {
  return makeConstraint("perpendicular", { a, b, c, d });
}
export function tangentLineCircle(lineA, lineB, center, radiusRef) {
  return makeConstraint("tangentLineCircle", { a: lineA, b: lineB, center, radiusRef });
}
export function tangentCircles(centerA, radiusA, centerB, radiusB, internal = false) {
  return makeConstraint("tangentCircles", { a: centerA, b: centerB, radiusA, radiusB, internal });
}
export function horizontalConstraint(a, b) {
  return makeConstraint("horizontal", { a, b });
}
export function verticalConstraint(a, b) {
  return makeConstraint("vertical", { a, b });
}
export function pointOnLineConstraint(p, a, b) {
  return makeConstraint("pointOnLine", { p, a, b });
}
export function pointOnCircleConstraint(p, center, radiusRef) {
  return makeConstraint("pointOnCircle", { p, center, radiusRef });
}
export function equalLengthConstraint(a, b, c, d) {
  return makeConstraint("equalLength", { a, b, c, d });
}
export function fixedConstraint(p, position = null) {
  return makeConstraint("fixed", { p, position });
}
export function radiusConstraint(center, radiusRef, value) {
  return makeConstraint("radius", { center, radiusRef, value });
}
export function symmetricConstraint(a, b, axisA, axisB) {
  return makeConstraint("symmetric", { a, b, axisA, axisB });
}
export function midpointConstraint(mid, a, b) {
  return makeConstraint("midpoint", { mid, a, b });
}
export class ConstraintSolver {
  constructor(opts = {}) {
    this.points = new Map();
    this.radii = new Map();
    this.constraints = [];
    this.maxIterations = opts.maxIterations ?? 500;
    this.tolerance = opts.tolerance ?? 1e-7;
    this.relaxation = opts.relaxation ?? 1;
  }
  addPoint(name, x, y, fixed = false) {
    this.points.set(name, { x, y, fixed, homeX: x, homeY: y });
    return this;
  }
  addRadius(name, value, fixed = false) {
    this.radii.set(name, { value, fixed });
    return this;
  }
  getPoint(name) {
    const p = this.points.get(name);
    if (!p) throw new Error(`unknown solver point: ${name}`);
    return { x: p.x, y: p.y };
  }
  getRadius(name) {
    const r = this.radii.get(name);
    if (!r) throw new Error(`unknown solver radius: ${name}`);
    return r.value;
  }
  add(constraint) {
    this.constraints.push(constraint);
    return constraint;
  }
  addAll(list) {
    for (const c of list) this.add(c);
    return this;
  }
  remove(id) {
    const before = this.constraints.length;
    this.constraints = this.constraints.filter((c) => c.id !== id);
    return this.constraints.length !== before;
  }
  movePoint(name, dx, dy, share = 1) {
    const p = this.points.get(name);
    if (!p || p.fixed) return 0;
    p.x += dx * share * this.relaxation;
    p.y += dy * share * this.relaxation;
    return Math.hypot(dx * share, dy * share);
  }
  movePair(aName, bName, correction) {
    const a = this.points.get(aName);
    const b = this.points.get(bName);
    const movable = (a && !a.fixed ? 1 : 0) + (b && !b.fixed ? 1 : 0);
    if (movable === 0) return 0;
    let moved = 0;
    if (a && !a.fixed) moved += this.movePoint(aName, -correction.x / movable, -correction.y / movable);
    if (b && !b.fixed) moved += this.movePoint(bName, correction.x / movable, correction.y / movable);
    return moved;
  }
  vec(name) {
    const p = this.points.get(name);
    return new Vec2(p.x, p.y);
  }
  residualOf(c) {
    switch (c.type) {
      case "coincident":
        return this.vec(c.a).distanceTo(this.vec(c.b));
      case "distance":
        return Math.abs(this.vec(c.a).distanceTo(this.vec(c.b)) - c.value);
      case "horizontalDistance":
        return Math.abs(this.points.get(c.b).x - this.points.get(c.a).x - c.value);
      case "verticalDistance":
        return Math.abs(this.points.get(c.b).y - this.points.get(c.a).y - c.value);
      case "horizontal":
        return Math.abs(this.points.get(c.b).y - this.points.get(c.a).y);
      case "vertical":
        return Math.abs(this.points.get(c.b).x - this.points.get(c.a).x);
      case "angle": {
        const v = this.vec(c.vertex);
        const a1 = this.vec(c.a).sub(v).angle();
        const a2 = this.vec(c.b).sub(v).angle();
        return Math.abs(Math.abs(normalizeAngleSigned(a2 - a1)) - Math.abs(c.value));
      }
      case "lineAngle": {
        const ang = this.vec(c.b).sub(this.vec(c.a)).angle();
        return Math.abs(normalizeAngleSigned(ang - c.value));
      }
      case "parallel": {
        const d1 = this.vec(c.b).sub(this.vec(c.a)).normalizedOrZero();
        const d2 = this.vec(c.d).sub(this.vec(c.c)).normalizedOrZero();
        return Math.abs(d1.cross(d2));
      }
      case "perpendicular": {
        const d1 = this.vec(c.b).sub(this.vec(c.a)).normalizedOrZero();
        const d2 = this.vec(c.d).sub(this.vec(c.c)).normalizedOrZero();
        return Math.abs(d1.dot(d2));
      }
      case "pointOnLine": {
        const a = this.vec(c.a);
        const dir = this.vec(c.b).sub(a);
        if (dir.length() < EPS) return this.vec(c.p).distanceTo(a);
        return Math.abs(dir.cross(this.vec(c.p).sub(a))) / dir.length();
      }
      case "pointOnCircle":
        return Math.abs(this.vec(c.p).distanceTo(this.vec(c.center)) - this.getRadius(c.radiusRef));
      case "equalLength":
        return Math.abs(this.vec(c.a).distanceTo(this.vec(c.b)) - this.vec(c.c).distanceTo(this.vec(c.d)));
      case "fixed": {
        const target = c.position ?? { x: this.points.get(c.p).homeX, y: this.points.get(c.p).homeY };
        return this.vec(c.p).distanceTo(target);
      }
      case "radius":
        return Math.abs(this.getRadius(c.radiusRef) - c.value);
      case "tangentLineCircle": {
        const a = this.vec(c.a);
        const dir = this.vec(c.b).sub(a);
        const dist = Math.abs(dir.cross(this.vec(c.center).sub(a))) / Math.max(EPS, dir.length());
        return Math.abs(dist - this.getRadius(c.radiusRef));
      }
      case "tangentCircles": {
        const target = c.internal
          ? Math.abs(this.getRadius(c.radiusA) - this.getRadius(c.radiusB))
          : this.getRadius(c.radiusA) + this.getRadius(c.radiusB);
        return Math.abs(this.vec(c.a).distanceTo(this.vec(c.b)) - target);
      }
      case "symmetric": {
        const reflected = this.vec(c.a).reflectAcrossLine(this.vec(c.axisA), this.vec(c.axisB));
        return reflected.distanceTo(this.vec(c.b));
      }
      case "midpoint": {
        const mid = this.vec(c.a).midpoint(this.vec(c.b));
        return this.vec(c.mid).distanceTo(mid);
      }
      default:
        return 0;
    }
  }
  project(c) {
    switch (c.type) {
      case "coincident": {
        const diff = this.vec(c.b).sub(this.vec(c.a));
        return this.movePair(c.a, c.b, diff.scale(-0.5));
      }
      case "distance": {
        const a = this.vec(c.a);
        const b = this.vec(c.b);
        const diff = b.sub(a);
        const dist = Math.max(EPS, diff.length());
        const err = dist - c.value;
        return this.movePair(c.a, c.b, diff.normalize().scale(-err / 2));
      }
      case "horizontalDistance": {
        const err = this.points.get(c.b).x - this.points.get(c.a).x - c.value;
        return this.movePair(c.a, c.b, new Vec2(-err / 2, 0));
      }
      case "verticalDistance": {
        const err = this.points.get(c.b).y - this.points.get(c.a).y - c.value;
        return this.movePair(c.a, c.b, new Vec2(0, -err / 2));
      }
      case "horizontal": {
        const err = this.points.get(c.b).y - this.points.get(c.a).y;
        return this.movePair(c.a, c.b, new Vec2(0, -err / 2));
      }
      case "vertical": {
        const err = this.points.get(c.b).x - this.points.get(c.a).x;
        return this.movePair(c.a, c.b, new Vec2(-err / 2, 0));
      }
      case "lineAngle": {
        const a = this.vec(c.a);
        const b = this.vec(c.b);
        const mid = a.midpoint(b);
        const half = a.distanceTo(b) / 2;
        const dir = Vec2.polar(half, c.value);
        let moved = 0;
        moved += this.movePoint(c.a, mid.x - dir.x - a.x, mid.y - dir.y - a.y);
        moved += this.movePoint(c.b, mid.x + dir.x - b.x, mid.y + dir.y - b.y);
        return moved;
      }
      case "angle": {
        const v = this.vec(c.vertex);
        const a = this.vec(c.a);
        const b = this.vec(c.b);
        const current = normalizeAngleSigned(b.sub(v).angle() - a.sub(v).angle());
        const target = (current < 0 ? -1 : 1) * Math.abs(c.value);
        const halfErr = normalizeAngleSigned(target - current) / 2;
        let moved = 0;
        const newA = a.rotate(-halfErr, v);
        const newB = b.rotate(halfErr, v);
        moved += this.movePoint(c.a, newA.x - a.x, newA.y - a.y);
        moved += this.movePoint(c.b, newB.x - b.x, newB.y - b.y);
        return moved;
      }
      case "parallel":
      case "perpendicular": {
        const a = this.vec(c.a);
        const b = this.vec(c.b);
        const cc = this.vec(c.c);
        const d = this.vec(c.d);
        let ang1 = b.sub(a).angle();
        let ang2 = d.sub(cc).angle();
        if (c.type === "perpendicular") ang2 -= Math.PI / 2;
        const mean = ang1 + normalizeAngleSigned(ang2 - ang1) / 2;
        const target2 = c.type === "perpendicular" ? mean + Math.PI / 2 : mean;
        let moved = 0;
        const rotateSegment = (pName, qName, p, q, target) => {
          const mid = p.midpoint(q);
          const half = p.distanceTo(q) / 2;
          const dir = Vec2.polar(half, target);
          moved += this.movePoint(pName, mid.x - dir.x - p.x, mid.y - dir.y - p.y);
          moved += this.movePoint(qName, mid.x + dir.x - q.x, mid.y + dir.y - q.y);
        };
        rotateSegment(c.a, c.b, a, b, mean);
        rotateSegment(c.c, c.d, cc, d, target2);
        return moved;
      }
      case "pointOnLine": {
        const a = this.vec(c.a);
        const b = this.vec(c.b);
        const p = this.vec(c.p);
        const dir = b.sub(a);
        const t = clamp(p.sub(a).dot(dir) / Math.max(EPS, dir.lengthSq()), 0, 1);
        const closest = a.add(dir.scale(t));
        return this.movePoint(c.p, closest.x - p.x, closest.y - p.y);
      }
      case "pointOnCircle": {
        const center = this.vec(c.center);
        const p = this.vec(c.p);
        const dir = p.sub(center);
        const dist = Math.max(EPS, dir.length());
        const target = center.add(dir.scale(this.getRadius(c.radiusRef) / dist));
        return this.movePoint(c.p, target.x - p.x, target.y - p.y);
      }
      case "equalLength": {
        const len1 = this.vec(c.a).distanceTo(this.vec(c.b));
        const len2 = this.vec(c.c).distanceTo(this.vec(c.d));
        const target = (len1 + len2) / 2;
        let moved = 0;
        const resize = (pName, qName, len) => {
          if (len < EPS) return;
          const p = this.vec(pName);
          const q = this.vec(qName);
          const mid = p.midpoint(q);
          const dir = q.sub(p).normalize().scale(target / 2);
          moved += this.movePoint(pName, mid.x - dir.x - p.x, mid.y - dir.y - p.y);
          moved += this.movePoint(qName, mid.x + dir.x - q.x, mid.y + dir.y - q.y);
        };
        resize(c.a, c.b, len1);
        resize(c.c, c.d, len2);
        return moved;
      }
      case "fixed": {
        const p = this.points.get(c.p);
        const target = c.position ?? { x: p.homeX, y: p.homeY };
        const wasFixed = p.fixed;
        p.fixed = false;
        const moved = this.movePoint(c.p, target.x - p.x, target.y - p.y);
        p.fixed = wasFixed;
        return moved;
      }
      case "radius": {
        const r = this.radii.get(c.radiusRef);
        if (r.fixed) return 0;
        const delta = c.value - r.value;
        r.value = c.value;
        return Math.abs(delta);
      }
      case "tangentLineCircle": {
        const a = this.vec(c.a);
        const b = this.vec(c.b);
        const center = this.vec(c.center);
        const dir = b.sub(a).normalize();
        const normal = dir.perpendicular();
        const signed = center.sub(a).dot(normal);
        const radius = this.getRadius(c.radiusRef);
        const targetSigned = (signed < 0 ? -1 : 1) * radius;
        const shift = normal.scale(targetSigned - signed);
        return this.movePoint(c.center, shift.x, shift.y);
      }
      case "tangentCircles": {
        const target = c.internal
          ? Math.abs(this.getRadius(c.radiusA) - this.getRadius(c.radiusB))
          : this.getRadius(c.radiusA) + this.getRadius(c.radiusB);
        const a = this.vec(c.a);
        const b = this.vec(c.b);
        const diff = b.sub(a);
        const dist = Math.max(EPS, diff.length());
        return this.movePair(c.a, c.b, diff.normalize().scale((target - dist) / 2));
      }
      case "symmetric": {
        const reflectedA = this.vec(c.a).reflectAcrossLine(this.vec(c.axisA), this.vec(c.axisB));
        const reflectedB = this.vec(c.b).reflectAcrossLine(this.vec(c.axisA), this.vec(c.axisB));
        let moved = 0;
        const targetB = this.vec(c.b).midpoint(reflectedA);
        const targetA = this.vec(c.a).midpoint(reflectedB);
        moved += this.movePoint(c.a, targetA.x - this.points.get(c.a).x, targetA.y - this.points.get(c.a).y);
        moved += this.movePoint(c.b, targetB.x - this.points.get(c.b).x, targetB.y - this.points.get(c.b).y);
        return moved;
      }
      case "midpoint": {
        const mid = this.vec(c.a).midpoint(this.vec(c.b));
        const p = this.vec(c.mid);
        return this.movePoint(c.mid, mid.x - p.x, mid.y - p.y);
      }
      default:
        return 0;
    }
  }
  totalResidual() {
    let sum = 0;
    let max = 0;
    for (const c of this.constraints) {
      const r = this.residualOf(c) * (c.weight ?? 1);
      sum += r * r;
      max = Math.max(max, r);
    }
    return { rms: Math.sqrt(sum / Math.max(1, this.constraints.length)), max, sumSq: sum };
  }
  degreesOfFreedom() {
    let vars = 0;
    for (const p of this.points.values()) if (!p.fixed) vars += 2;
    for (const r of this.radii.values()) if (!r.fixed) vars += 1;
    const equations = this.constraints.reduce((acc, c) => acc + (c.type === "coincident" || c.type === "fixed" || c.type === "midpoint" ? 2 : 1), 0);
    return { variables: vars, equations, dof: vars - equations };
  }
  solve(opts = {}) {
    const maxIter = opts.maxIterations ?? this.maxIterations;
    const tol = opts.tolerance ?? this.tolerance;
    let iterations = 0;
    let residual = this.totalResidual();
    for (; iterations < maxIter; iterations++) {
      if (residual.max <= tol) break;
      let moved = 0;
      for (const c of this.constraints) moved += this.project(c);
      residual = this.totalResidual();
      if (moved < tol * 0.1 && residual.max > tol) break;
    }
    return {
      converged: residual.max <= Math.max(tol, 1e-6),
      iterations,
      residual,
      dof: this.degreesOfFreedom(),
      points: Object.fromEntries([...this.points.keys()].map((k) => [k, this.getPoint(k)])),
      radii: Object.fromEntries([...this.radii.keys()].map((k) => [k, this.getRadius(k)])),
      unsatisfied: this.constraints.filter((c) => this.residualOf(c) > Math.max(tol, 1e-6)).map((c) => ({ id: c.id, type: c.type, residual: this.residualOf(c) })),
    };
  }
  snapshot() {
    return {
      points: Object.fromEntries([...this.points.entries()].map(([k, v]) => [k, { ...v }])),
      radii: Object.fromEntries([...this.radii.entries()].map(([k, v]) => [k, { ...v }])),
      constraints: structuredClone(this.constraints),
    };
  }
  restore(snap) {
    this.points = new Map(Object.entries(snap.points).map(([k, v]) => [k, { ...v }]));
    this.radii = new Map(Object.entries(snap.radii).map(([k, v]) => [k, { ...v }]));
    this.constraints = structuredClone(snap.constraints);
  }
}
export function extractSolverPoints(entities) {
  const points = [];
  for (const e of entities) {
    if (e.type === "line") {
      points.push({ name: `${e.id}:start`, x: e.p1.x, y: e.p1.y, entityId: e.id, role: "start" });
      points.push({ name: `${e.id}:end`, x: e.p2.x, y: e.p2.y, entityId: e.id, role: "end" });
    } else if (e.type === "circle" || e.type === "arc" || e.type === "ellipse") {
      points.push({ name: `${e.id}:center`, x: e.center.x, y: e.center.y, entityId: e.id, role: "center" });
    } else if (Array.isArray(e.points)) {
      e.points.forEach((p, i) => points.push({ name: `${e.id}:v${i}`, x: p.x, y: p.y, entityId: e.id, role: `v${i}` }));
    } else if (e.type === "point") {
      points.push({ name: `${e.id}:position`, x: e.position.x, y: e.position.y, entityId: e.id, role: "position" });
    }
  }
  return points;
}
export function applySolverPoints(entities, solvedPoints) {
  return entities.map((entity) => {
    const e = structuredClone(entity);
    const get = (role) => solvedPoints[`${e.id}:${role}`];
    if (e.type === "line") {
      if (get("start")) e.p1 = get("start");
      if (get("end")) e.p2 = get("end");
    } else if (e.center && get("center")) {
      e.center = get("center");
    } else if (Array.isArray(e.points)) {
      e.points = e.points.map((p, i) => get(`v${i}`) ?? p);
    } else if (e.type === "point" && get("position")) {
      e.position = get("position");
    }
    return e;
  });
}
export function detectConflicts(solver) {
  const conflicts = [];
  const seen = new Map();
  for (const c of solver.constraints) {
    const key = `${c.type}:${[c.a, c.b, c.c, c.d, c.p].filter(Boolean).sort().join("|")}`;
    if (seen.has(key)) {
      const prev = seen.get(key);
      if (prev.value !== undefined && c.value !== undefined && Math.abs(prev.value - c.value) > 1e-9) {
        conflicts.push({ a: prev.id, b: c.id, reason: "same constraint with different value" });
      }
    } else seen.set(key, c);
  }
  return conflicts;
}
