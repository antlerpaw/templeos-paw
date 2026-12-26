import {
  Vec2, BBox, Mat3, EPS, TAU, assertFinite, clamp, toPoint, distance,
  normalizeAngle, sweepAngle, angleInSweep, ellipsePoint, ellipseCircumference,
  catmullRom, cubicBezier, polygonArea, polygonPerimeter, polygonCentroid,
  closestPointOnSegment, distancePointToSegment,
} from "./geometry.mjs";
let nextId = 1;
export function resetEntityIds(start = 1) {
  nextId = start;
}
export function makeId(prefix = "e") {
  return `${prefix}${nextId++}`;
}
function baseEntity(type, opts = {}) {
  return {
    id: opts.id ?? makeId(type.slice(0, 2)),
    type,
    layer: opts.layer ?? "0",
    color: opts.color ?? null,
    linetype: opts.linetype ?? null,
    lineweight: opts.lineweight ?? null,
    visible: opts.visible ?? true,
    locked: opts.locked ?? false,
    name: opts.name ?? "",
    userdata: opts.userdata ? structuredClone(opts.userdata) : {},
  };
}
function needPoint(p, name) {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new TypeError(`${name} must be a point`);
  return toPoint(p);
}
function needPositive(v, name) {
  assertFinite(v, name);
  if (v <= 0) throw new RangeError(`${name} must be positive`);
  return v;
}
export function createPoint(position, opts = {}) {
  return { ...baseEntity("point", opts), position: needPoint(position, "position") };
}
export function createLine(p1, p2, opts = {}) {
  const a = needPoint(p1, "p1");
  const b = needPoint(p2, "p2");
  if (distance(a, b) < EPS && !opts.allowDegenerate) throw new RangeError("line endpoints coincide");
  return { ...baseEntity("line", opts), p1: a, p2: b };
}
export function createCircle(center, radius, opts = {}) {
  return { ...baseEntity("circle", opts), center: needPoint(center, "center"), radius: needPositive(radius, "radius") };
}
export function createArc(center, radius, startAngle, endAngle, opts = {}) {
  return {
    ...baseEntity("arc", opts),
    center: needPoint(center, "center"),
    radius: needPositive(radius, "radius"),
    startAngle: normalizeAngle(assertFinite(startAngle, "startAngle")),
    endAngle: normalizeAngle(assertFinite(endAngle, "endAngle")),
    ccw: opts.ccw ?? true,
  };
}
export function createArcFromPoints(start, mid, end, opts = {}) {
  const d = 2 * (start.x * (mid.y - end.y) + mid.x * (end.y - start.y) + end.x * (start.y - mid.y));
  if (Math.abs(d) < EPS) throw new RangeError("arc points are collinear");
  const sSq = start.x ** 2 + start.y ** 2;
  const mSq = mid.x ** 2 + mid.y ** 2;
  const eSq = end.x ** 2 + end.y ** 2;
  const cx = (sSq * (mid.y - end.y) + mSq * (end.y - start.y) + eSq * (start.y - mid.y)) / d;
  const cy = (sSq * (end.x - mid.x) + mSq * (start.x - end.x) + eSq * (mid.x - start.x)) / d;
  const center = { x: cx, y: cy };
  const a0 = Math.atan2(start.y - cy, start.x - cx);
  const a1 = Math.atan2(mid.y - cy, mid.x - cx);
  const a2 = Math.atan2(end.y - cy, end.x - cx);
  const ccw = angleInSweep(a1, a0, a2, true);
  return createArc(center, distance(center, start), a0, a2, { ...opts, ccw });
}
export function createEllipse(center, rx, ry, rotation = 0, opts = {}) {
  return {
    ...baseEntity("ellipse", opts),
    center: needPoint(center, "center"),
    rx: needPositive(rx, "rx"),
    ry: needPositive(ry, "ry"),
    rotation: assertFinite(rotation, "rotation"),
    startAngle: opts.startAngle ?? 0,
    endAngle: opts.endAngle ?? TAU,
  };
}
export function createPolyline(points, opts = {}) {
  if (!Array.isArray(points) || points.length < 2) throw new RangeError("polyline needs at least two points");
  const pts = points.map((p, i) => needPoint(p, `points[${i}]`));
  const bulges = opts.bulges ? [...opts.bulges] : pts.map(() => 0);
  if (bulges.length !== pts.length) throw new RangeError("bulges length must match points");
  return { ...baseEntity("polyline", opts), points: pts, closed: opts.closed ?? false, bulges };
}
export function createPolygon(points, opts = {}) {
  if (!Array.isArray(points) || points.length < 3) throw new RangeError("polygon needs at least three points");
  const e = createPolyline(points, { ...opts, closed: true });
  e.type = "polygon";
  return e;
}
export function createRectangle(corner1, corner2, opts = {}) {
  const x1 = Math.min(corner1.x, corner2.x);
  const x2 = Math.max(corner1.x, corner2.x);
  const y1 = Math.min(corner1.y, corner2.y);
  const y2 = Math.max(corner1.y, corner2.y);
  if (x2 - x1 < EPS || y2 - y1 < EPS) throw new RangeError("rectangle has zero area");
  const pts = [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 },
  ];
  const e = createPolygon(pts, opts);
  e.shape = "rectangle";
  return e;
}
export function createRegularPolygon(center, radius, sides, rotation = 0, opts = {}) {
  if (!Number.isInteger(sides) || sides < 3) throw new RangeError("regular polygon needs at least 3 sides");
  needPositive(radius, "radius");
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = rotation + (i / sides) * TAU;
    pts.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) });
  }
  const e = createPolygon(pts, opts);
  e.shape = "regular";
  e.sides = sides;
  return e;
}
export function createSpline(controlPoints, opts = {}) {
  if (!Array.isArray(controlPoints) || controlPoints.length < 2) throw new RangeError("spline needs at least two points");
  return {
    ...baseEntity("spline", opts),
    points: controlPoints.map((p, i) => needPoint(p, `points[${i}]`)),
    closed: opts.closed ?? false,
    kind: opts.kind ?? "catmull-rom",
    tension: opts.tension ?? 0.5,
  };
}
export function createBezier(p0, p1, p2, p3, opts = {}) {
  return {
    ...baseEntity("bezier", opts),
    points: [needPoint(p0, "p0"), needPoint(p1, "p1"), needPoint(p2, "p2"), needPoint(p3, "p3")],
  };
}
export function createText(position, text, opts = {}) {
  if (typeof text !== "string" || text.length === 0) throw new TypeError("text must be a non-empty string");
  return {
    ...baseEntity("text", opts),
    position: needPoint(position, "position"),
    text,
    height: opts.height ?? 2.5,
    rotation: opts.rotation ?? 0,
    align: opts.align ?? "left",
    font: opts.font ?? "sans-serif",
  };
}
export function createHatchEntity(boundary, pattern = "ANSI31", opts = {}) {
  if (!Array.isArray(boundary) || boundary.length < 3) throw new RangeError("hatch boundary needs 3+ points");
  return {
    ...baseEntity("hatch", opts),
    boundary: boundary.map((p, i) => needPoint(p, `boundary[${i}]`)),
    holes: (opts.holes ?? []).map((hole) => hole.map((p) => needPoint(p, "hole point"))),
    pattern,
    scale: opts.scale ?? 1,
    angle: opts.angle ?? 0,
    spacing: opts.spacing ?? null,
  };
}
export function cloneEntity(entity) {
  return structuredClone(entity);
}
export function arcStartPoint(arc) {
  return {
    x: arc.center.x + arc.radius * Math.cos(arc.startAngle),
    y: arc.center.y + arc.radius * Math.sin(arc.startAngle),
  };
}
export function arcEndPoint(arc) {
  return {
    x: arc.center.x + arc.radius * Math.cos(arc.endAngle),
    y: arc.center.y + arc.radius * Math.sin(arc.endAngle),
  };
}
export function arcMidPoint(arc) {
  const sweep = sweepAngle(arc.startAngle, arc.endAngle, arc.ccw !== false);
  const mid = arc.ccw === false ? arc.startAngle - sweep / 2 : arc.startAngle + sweep / 2;
  return { x: arc.center.x + arc.radius * Math.cos(mid), y: arc.center.y + arc.radius * Math.sin(mid) };
}
export function bulgeToArc(p1, p2, bulge) {
  if (Math.abs(bulge) < EPS) return null;
  const chord = distance(p1, p2);
  const sagitta = (Math.abs(bulge) * chord) / 2;
  const radius = (chord * chord) / (8 * sagitta) + sagitta / 2;
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const dir = Vec2.from(p2).sub(p1).normalize();
  const perp = dir.perpendicular(bulge > 0);
  const centerDist = radius - sagitta;
  const center = Vec2.from(mid).sub(perp.scale(centerDist));
  return { center: toPoint(center), radius, sweep: 4 * Math.atan(Math.abs(bulge)), ccw: bulge > 0 };
}
export function sampleEntity(entity, segments = 64) {
  switch (entity.type) {
    case "point":
      return [toPoint(entity.position)];
    case "line":
      return [toPoint(entity.p1), toPoint(entity.p2)];
    case "circle": {
      const pts = [];
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * TAU;
        pts.push({ x: entity.center.x + entity.radius * Math.cos(a), y: entity.center.y + entity.radius * Math.sin(a) });
      }
      return pts;
    }
    case "arc": {
      const sweep = sweepAngle(entity.startAngle, entity.endAngle, entity.ccw !== false);
      const n = Math.max(2, Math.ceil((sweep / TAU) * segments));
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const dir = entity.ccw === false ? -1 : 1;
        const a = entity.startAngle + dir * sweep * (i / n);
        pts.push({ x: entity.center.x + entity.radius * Math.cos(a), y: entity.center.y + entity.radius * Math.sin(a) });
      }
      return pts;
    }
    case "ellipse": {
      const start = entity.startAngle ?? 0;
      const end = entity.endAngle ?? TAU;
      const pts = [];
      for (let i = 0; i <= segments; i++) {
        const a = start + ((end - start) * i) / segments;
        pts.push(toPoint(ellipsePoint(entity.center, entity.rx, entity.ry, entity.rotation, a)));
      }
      return pts;
    }
    case "polyline":
    case "polygon": {
      const pts = [];
      const n = entity.closed ? entity.points.length : entity.points.length - 1;
      for (let i = 0; i < n; i++) {
        const a = entity.points[i];
        const b = entity.points[(i + 1) % entity.points.length];
        const bulge = entity.bulges?.[i] ?? 0;
        if (Math.abs(bulge) < EPS) {
          if (i === 0) pts.push(toPoint(a));
          pts.push(toPoint(b));
        } else {
          const arcInfo = bulgeToArc(a, b, bulge);
          const steps = Math.max(4, Math.ceil(Math.abs(arcInfo.sweep) / (Math.PI / 16)));
          const a0 = Math.atan2(a.y - arcInfo.center.y, a.x - arcInfo.center.x);
          for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
            const ang = a0 + (arcInfo.ccw ? 1 : -1) * arcInfo.sweep * (s / steps);
            pts.push({ x: arcInfo.center.x + arcInfo.radius * Math.cos(ang), y: arcInfo.center.y + arcInfo.radius * Math.sin(ang) });
          }
        }
      }
      return pts;
    }
    case "spline": {
      const pts = entity.points;
      const out = [];
      const per = Math.max(4, Math.floor(segments / Math.max(1, pts.length - 1)));
      const get = (i) => {
        if (entity.closed) return pts[((i % pts.length) + pts.length) % pts.length];
        return pts[clamp(i, 0, pts.length - 1)];
      };
      const spans = entity.closed ? pts.length : pts.length - 1;
      for (let s = 0; s < spans; s++) {
        for (let i = s === 0 ? 0 : 1; i <= per; i++) {
          out.push(toPoint(catmullRom(get(s - 1), get(s), get(s + 1), get(s + 2), i / per)));
        }
      }
      return out;
    }
    case "bezier": {
      const [p0, p1, p2, p3] = entity.points;
      const out = [];
      for (let i = 0; i <= segments; i++) out.push(toPoint(cubicBezier(p0, p1, p2, p3, i / segments)));
      return out;
    }
    case "text":
      return [toPoint(entity.position)];
    case "hatch":
      return entity.boundary.map((p) => toPoint(p));
    case "dimension":
      return (entity.geometry ?? []).flatMap((g) => sampleEntity(g, 16));
    default:
      throw new TypeError(`unknown entity type: ${entity.type}`);
  }
}
export function entityBounds(entity) {
  if (entity.type === "circle") {
    const { center, radius } = entity;
    return new BBox(center.x - radius, center.y - radius, center.x + radius, center.y + radius);
  }
  if (entity.type === "text") {
    const w = entity.text.length * entity.height * 0.6;
    const local = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: entity.height },
      { x: 0, y: entity.height },
    ];
    const m = Mat3.translation(entity.position.x, entity.position.y).multiply(Mat3.rotation(entity.rotation));
    return BBox.fromPoints(local.map((p) => m.apply(p)));
  }
  return BBox.fromPoints(sampleEntity(entity, 72));
}
export function entityLength(entity) {
  switch (entity.type) {
    case "point":
    case "text":
      return 0;
    case "line":
      return distance(entity.p1, entity.p2);
    case "circle":
      return TAU * entity.radius;
    case "arc":
      return entity.radius * sweepAngle(entity.startAngle, entity.endAngle, entity.ccw !== false);
    case "ellipse": {
      const full = ellipseCircumference(entity.rx, entity.ry);
      const frac = Math.abs((entity.endAngle ?? TAU) - (entity.startAngle ?? 0)) / TAU;
      return full * Math.min(1, frac);
    }
    case "polyline":
    case "polygon": {
      let total = 0;
      const n = entity.closed ? entity.points.length : entity.points.length - 1;
      for (let i = 0; i < n; i++) {
        const a = entity.points[i];
        const b = entity.points[(i + 1) % entity.points.length];
        const bulge = entity.bulges?.[i] ?? 0;
        if (Math.abs(bulge) < EPS) total += distance(a, b);
        else {
          const info = bulgeToArc(a, b, bulge);
          total += info.radius * info.sweep;
        }
      }
      return total;
    }
    case "spline":
    case "bezier": {
      const pts = sampleEntity(entity, 256);
      let total = 0;
      for (let i = 1; i < pts.length; i++) total += distance(pts[i - 1], pts[i]);
      return total;
    }
    case "hatch":
      return polygonPerimeter(entity.boundary, true);
    default:
      return 0;
  }
}
export function entityArea(entity) {
  switch (entity.type) {
    case "circle":
      return Math.PI * entity.radius ** 2;
    case "ellipse":
      return Math.PI * entity.rx * entity.ry;
    case "polygon":
      return polygonArea(entity.points);
    case "polyline":
      return entity.closed ? polygonArea(entity.points) : 0;
    case "arc": {
      const sweep = sweepAngle(entity.startAngle, entity.endAngle, entity.ccw !== false);
      return 0.5 * entity.radius ** 2 * (sweep - Math.sin(sweep));
    }
    case "hatch": {
      let area = polygonArea(entity.boundary);
      for (const hole of entity.holes ?? []) area -= polygonArea(hole);
      return Math.max(0, area);
    }
    default:
      return 0;
  }
}
export function entityCentroid(entity) {
  switch (entity.type) {
    case "point":
      return toPoint(entity.position);
    case "line":
      return { x: (entity.p1.x + entity.p2.x) / 2, y: (entity.p1.y + entity.p2.y) / 2 };
    case "circle":
    case "ellipse":
    case "arc":
      return toPoint(entity.center);
    case "polygon":
      return toPoint(polygonCentroid(entity.points));
    case "polyline":
    case "spline":
    case "bezier": {
      const pts = sampleEntity(entity, 64);
      const sum = pts.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
      return { x: sum.x / pts.length, y: sum.y / pts.length };
    }
    case "text":
      return toPoint(entity.position);
    case "hatch":
      return toPoint(polygonCentroid(entity.boundary));
    default:
      return toPoint(entityBounds(entity).center());
  }
}
export function gripPoints(entity) {
  switch (entity.type) {
    case "point":
      return [{ role: "position", point: toPoint(entity.position) }];
    case "line":
      return [
        { role: "start", point: toPoint(entity.p1) },
        { role: "mid", point: entityCentroid(entity) },
        { role: "end", point: toPoint(entity.p2) },
      ];
    case "circle":
      return [
        { role: "center", point: toPoint(entity.center) },
        { role: "quadrant0", point: { x: entity.center.x + entity.radius, y: entity.center.y } },
        { role: "quadrant1", point: { x: entity.center.x, y: entity.center.y + entity.radius } },
        { role: "quadrant2", point: { x: entity.center.x - entity.radius, y: entity.center.y } },
        { role: "quadrant3", point: { x: entity.center.x, y: entity.center.y - entity.radius } },
      ];
    case "arc":
      return [
        { role: "start", point: arcStartPoint(entity) },
        { role: "mid", point: arcMidPoint(entity) },
        { role: "end", point: arcEndPoint(entity) },
        { role: "center", point: toPoint(entity.center) },
      ];
    case "ellipse":
      return [
        { role: "center", point: toPoint(entity.center) },
        { role: "major", point: toPoint(ellipsePoint(entity.center, entity.rx, entity.ry, entity.rotation, 0)) },
        { role: "minor", point: toPoint(ellipsePoint(entity.center, entity.rx, entity.ry, entity.rotation, Math.PI / 2)) },
      ];
    case "polyline":
    case "polygon":
    case "spline":
    case "bezier":
      return entity.points.map((p, i) => ({ role: `vertex${i}`, index: i, point: toPoint(p) }));
    case "text":
      return [{ role: "insertion", point: toPoint(entity.position) }];
    case "hatch":
      return entity.boundary.map((p, i) => ({ role: `boundary${i}`, index: i, point: toPoint(p) }));
    default:
      return [];
  }
}
export function distanceToEntity(entity, p) {
  const v = Vec2.from(p);
  switch (entity.type) {
    case "point":
      return v.distanceTo(entity.position);
    case "line":
      return distancePointToSegment(v, entity.p1, entity.p2);
    case "circle":
      return Math.abs(v.distanceTo(entity.center) - entity.radius);
    case "arc": {
      const ang = Math.atan2(v.y - entity.center.y, v.x - entity.center.x);
      if (angleInSweep(ang, entity.startAngle, entity.endAngle, entity.ccw !== false)) {
        return Math.abs(v.distanceTo(entity.center) - entity.radius);
      }
      return Math.min(v.distanceTo(arcStartPoint(entity)), v.distanceTo(arcEndPoint(entity)));
    }
    case "text":
      return entityBounds(entity).containsPoint(v) ? 0 : entityBounds(entity).distanceToPoint(v);
    default: {
      const pts = sampleEntity(entity, 96);
      if (pts.length === 1) return v.distanceTo(pts[0]);
      let best = Infinity;
      const closed = entity.closed || entity.type === "polygon" || entity.type === "ellipse";
      const n = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        best = Math.min(best, distancePointToSegment(v, pts[i], pts[(i + 1) % pts.length]));
      }
      return best;
    }
  }
}
export function closestPointOnEntity(entity, p) {
  const v = Vec2.from(p);
  if (entity.type === "line") return toPoint(closestPointOnSegment(v, entity.p1, entity.p2).point);
  if (entity.type === "circle") {
    const dir = v.sub(entity.center);
    if (dir.length() < EPS) return { x: entity.center.x + entity.radius, y: entity.center.y };
    return toPoint(Vec2.from(entity.center).add(dir.normalize().scale(entity.radius)));
  }
  if (entity.type === "point") return toPoint(entity.position);
  const pts = sampleEntity(entity, 128);
  let best = pts[0];
  let bestDist = Infinity;
  const closed = entity.closed || entity.type === "polygon" || entity.type === "ellipse";
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const hit = closestPointOnSegment(v, pts[i], pts[(i + 1) % pts.length]);
    if (hit.distance < bestDist) {
      bestDist = hit.distance;
      best = toPoint(hit.point);
    }
  }
  return best;
}
export function transformEntity(entity, matrix) {
  const e = cloneEntity(entity);
  const m = matrix;
  const scale = m.scaleFactors();
  const uniform = Math.abs(scale.x - scale.y) < 1e-9;
  const applyPt = (p) => toPoint(m.apply(p));
  switch (e.type) {
    case "point":
      e.position = applyPt(e.position);
      break;
    case "line":
      e.p1 = applyPt(e.p1);
      e.p2 = applyPt(e.p2);
      break;
    case "circle":
      e.center = applyPt(e.center);
      if (uniform) e.radius *= scale.x;
      else {
        e.type = "ellipse";
        e.rx = e.radius * scale.x;
        e.ry = e.radius * scale.y;
        e.rotation = m.rotationAngle();
        e.startAngle = 0;
        e.endAngle = TAU;
        delete e.radius;
      }
      break;
    case "arc": {
      e.center = applyPt(e.center);
      e.radius *= scale.x;
      const rot = m.rotationAngle();
      const flip = m.determinant() < 0;
      if (flip) {
        const oldStart = e.startAngle;
        e.startAngle = normalizeAngle(Math.PI - e.endAngle + rot);
        e.endAngle = normalizeAngle(Math.PI - oldStart + rot);
        e.ccw = !(e.ccw !== false);
      } else {
        e.startAngle = normalizeAngle(e.startAngle + rot);
        e.endAngle = normalizeAngle(e.endAngle + rot);
      }
      break;
    }
    case "ellipse":
      e.center = applyPt(e.center);
      e.rx *= scale.x;
      e.ry *= scale.y;
      e.rotation += m.rotationAngle();
      break;
    case "polyline":
    case "polygon":
    case "spline":
    case "bezier":
      e.points = e.points.map(applyPt);
      if (m.determinant() < 0 && e.bulges) e.bulges = e.bulges.map((b) => -b);
      break;
    case "text":
      e.position = applyPt(e.position);
      e.rotation += m.rotationAngle();
      e.height *= scale.y;
      break;
    case "hatch":
      e.boundary = e.boundary.map(applyPt);
      e.holes = (e.holes ?? []).map((hole) => hole.map(applyPt));
      break;
    case "dimension":
      e.geometry = (e.geometry ?? []).map((g) => transformEntity(g, m));
      if (e.textPosition) e.textPosition = applyPt(e.textPosition);
      break;
    default:
      break;
  }
  return e;
}
export function translateEntity(entity, dx, dy) {
  return transformEntity(entity, Mat3.translation(dx, dy));
}
export function rotateEntity(entity, angle, center = { x: 0, y: 0 }) {
  return transformEntity(entity, Mat3.rotation(angle, center));
}
export function scaleEntity(entity, sx, sy = sx, center = { x: 0, y: 0 }) {
  return transformEntity(entity, Mat3.scaling(sx, sy, center));
}
export function mirrorEntity(entity, p1, p2) {
  return transformEntity(entity, Mat3.reflectionAcrossLine(p1, p2));
}
export function isClosedEntity(entity) {
  if (entity.type === "circle" || entity.type === "ellipse" || entity.type === "polygon" || entity.type === "hatch") return true;
  if ((entity.type === "polyline" || entity.type === "spline") && entity.closed) return true;
  return false;
}
export function validateEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return ["entity is not an object"];
  if (!entity.id) errors.push("missing id");
  if (!entity.type) errors.push("missing type");
  try {
    const box = entityBounds(entity);
    if (box.isEmpty()) errors.push("empty bounds");
    if (!Number.isFinite(box.minX) || !Number.isFinite(box.maxY)) errors.push("non-finite bounds");
  } catch (err) {
    errors.push(err.message);
  }
  if ((entity.type === "circle" || entity.type === "arc") && !(entity.radius > 0)) errors.push("radius must be positive");
  if (entity.type === "ellipse" && (!(entity.rx > 0) || !(entity.ry > 0))) errors.push("ellipse radii must be positive");
  if (entity.type === "line" && distance(entity.p1, entity.p2) < EPS) errors.push("degenerate line");
  return errors;
}
export function entitySummary(entity) {
  const box = entityBounds(entity);
  return {
    id: entity.id,
    type: entity.type,
    layer: entity.layer,
    length: entityLength(entity),
    area: entityArea(entity),
    centroid: entityCentroid(entity),
    bounds: box.toJSON(),
    closed: isClosedEntity(entity),
  };
}
