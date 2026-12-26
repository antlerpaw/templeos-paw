import { Vec2, Vec3, EPS } from './vec.mjs';
import { Mesh } from './mesh.mjs';
export function signedPolygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}
export function polygonArea(points) {
  return Math.abs(signedPolygonArea(points));
}
export function polygonPerimeter(points) {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    total += points[i].distanceTo(points[(i + 1) % points.length]);
  }
  return total;
}
export function polygonCentroid(points) {
  const area = signedPolygonArea(points);
  if (Math.abs(area) < EPS) {
    let s = Vec2.zero();
    for (const p of points) s = s.add(p);
    return s.scale(1 / Math.max(1, points.length));
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  return new Vec2(cx / (6 * area), cy / (6 * area));
}
export function ensureCCW(points) {
  const pts = points.map((p) => p.clone());
  if (signedPolygonArea(pts) < 0) pts.reverse();
  return pts;
}
export function ensureCW(points) {
  const pts = points.map((p) => p.clone());
  if (signedPolygonArea(pts) > 0) pts.reverse();
  return pts;
}
export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    const crosses = a.y > point.y !== b.y > point.y;
    if (crosses) {
      const xAtY = a.x + ((point.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (point.x < xAtY) inside = !inside;
    }
  }
  return inside;
}
export function isConvexPolygon(points) {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const c = points[(i + 2) % points.length];
    const cross = b.sub(a).cross(c.sub(b));
    if (Math.abs(cross) > EPS) {
      const s = Math.sign(cross);
      if (sign !== 0 && s !== sign) return false;
      sign = s;
    }
  }
  return true;
}
function pointInTriangle2(p, a, b, c) {
  const d1 = b.sub(a).cross(p.sub(a));
  const d2 = c.sub(b).cross(p.sub(b));
  const d3 = a.sub(c).cross(p.sub(c));
  const hasNeg = d1 < -EPS || d2 < -EPS || d3 < -EPS;
  const hasPos = d1 > EPS || d2 > EPS || d3 > EPS;
  return !(hasNeg && hasPos);
}
export function triangulatePolygon(pointsIn) {
  const points = ensureCCW(pointsIn);
  const indices = points.map((_, i) => i);
  const triangles = [];
  let guard = points.length * points.length + 10;
  while (indices.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const prev = indices[(i + indices.length - 1) % indices.length];
      const curr = indices[i];
      const next = indices[(i + 1) % indices.length];
      const a = points[prev];
      const b = points[curr];
      const c = points[next];
      if (b.sub(a).cross(c.sub(b)) <= EPS) continue;
      let ear = true;
      for (const idx of indices) {
        if (idx === prev || idx === curr || idx === next) continue;
        if (pointInTriangle2(points[idx], a, b, c)) {
          ear = false;
          break;
        }
      }
      if (!ear) continue;
      triangles.push([prev, curr, next]);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (indices.length === 3) triangles.push([...indices]);
  const originalOrder = signedPolygonArea(pointsIn) < 0;
  if (!originalOrder) return { points, triangles };
  const n = points.length;
  const remapped = triangles.map((t) => t.map((i) => n - 1 - i));
  return { points: pointsIn.map((p) => p.clone()), triangles: remapped };
}
export class Profile2D {
  constructor(points, name = 'profile') {
    if (points.length < 3) throw new RangeError('profile needs at least 3 points');
    this.points = points.map((p) => (p instanceof Vec2 ? p.clone() : new Vec2(p[0], p[1])));
    this.name = name;
  }
  static rectangle(width, height, centered = true) {
    const x0 = centered ? -width / 2 : 0;
    const y0 = centered ? -height / 2 : 0;
    return new Profile2D([
      new Vec2(x0, y0),
      new Vec2(x0 + width, y0),
      new Vec2(x0 + width, y0 + height),
      new Vec2(x0, y0 + height),
    ], 'rectangle');
  }
  static regularPolygon(sides, radius, rotation = 0) {
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const a = rotation + (i / sides) * Math.PI * 2;
      pts.push(new Vec2(radius * Math.cos(a), radius * Math.sin(a)));
    }
    return new Profile2D(pts, `polygon${sides}`);
  }
  static circle(radius, segments = 64) {
    return Profile2D.regularPolygon(segments, radius);
  }
  static roundedRectangle(width, height, radius, cornerSegments = 8) {
    const hw = width / 2 - radius;
    const hh = height / 2 - radius;
    const centers = [
      [hw, hh, 0],
      [-hw, hh, Math.PI / 2],
      [-hw, -hh, Math.PI],
      [hw, -hh, (3 * Math.PI) / 2],
    ];
    const pts = [];
    for (const [cx, cy, start] of centers) {
      for (let i = 0; i <= cornerSegments; i++) {
        const a = start + (i / cornerSegments) * (Math.PI / 2);
        pts.push(new Vec2(cx + radius * Math.cos(a), cy + radius * Math.sin(a)));
      }
    }
    return new Profile2D(pts, 'rounded-rectangle');
  }
  static star(pointsCount, outerRadius, innerRadius) {
    const pts = [];
    for (let i = 0; i < pointsCount * 2; i++) {
      const r = i % 2 === 0 ? outerRadius : innerRadius;
      const a = (i / (pointsCount * 2)) * Math.PI * 2;
      pts.push(new Vec2(r * Math.cos(a), r * Math.sin(a)));
    }
    return new Profile2D(pts, 'star');
  }
  area() {
    return polygonArea(this.points);
  }
  perimeter() {
    return polygonPerimeter(this.points);
  }
  centroid() {
    return polygonCentroid(this.points);
  }
  bounds() {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of this.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    return { min: new Vec2(minX, minY), max: new Vec2(maxX, maxY) };
  }
  translated(dx, dy) {
    return new Profile2D(this.points.map((p) => new Vec2(p.x + dx, p.y + dy)), this.name);
  }
  scaled(sx, sy) {
    return new Profile2D(this.points.map((p) => new Vec2(p.x * sx, p.y * sy)), this.name);
  }
  rotated(angle) {
    return new Profile2D(this.points.map((p) => p.rotate(angle)), this.name);
  }
  resample(count) {
    const per = this.perimeter();
    const step = per / count;
    const out = [];
    let edge = 0;
    let distOnEdge = 0;
    let remaining = 0;
    while (out.length < count) {
      const a = this.points[edge % this.points.length];
      const b = this.points[(edge + 1) % this.points.length];
      const edgeLen = a.distanceTo(b);
      if (remaining <= edgeLen - distOnEdge) {
        distOnEdge += remaining;
        const t = edgeLen < EPS ? 0 : distOnEdge / edgeLen;
        out.push(a.lerpTo(b, t));
        remaining = step;
      } else {
        remaining -= edgeLen - distOnEdge;
        distOnEdge = 0;
        edge++;
      }
    }
    return new Profile2D(out, this.name);
  }
}
function asPoints(profile) {
  if (profile instanceof Profile2D) return profile.points;
  return profile.map((p) => (p instanceof Vec2 ? p : new Vec2(p[0], p[1])));
}
export function extrudeProfile(profile, depth, options = {}) {
  if (!(depth !== 0)) throw new RangeError('depth must be non-zero');
  const { capped = true, name = 'extrude', z0 = 0 } = options;
  const raw = asPoints(profile);
  const points = ensureCCW(raw);
  const n = points.length;
  const verts = [];
  for (const p of points) verts.push(new Vec3(p.x, p.y, z0));
  for (const p of points) verts.push(new Vec3(p.x, p.y, z0 + depth));
  const mesh = new Mesh(verts, [], name);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (depth > 0) mesh.addQuad(i, j, n + j, n + i);
    else mesh.addQuad(i, n + i, n + j, j);
  }
  if (capped) {
    const { triangles } = triangulatePolygon(points);
    for (const t of triangles) {
      if (depth > 0) {
        mesh.addFace(t[0], t[2], t[1]);
        mesh.addFace(n + t[0], n + t[1], n + t[2]);
      } else {
        mesh.addFace(t[0], t[1], t[2]);
        mesh.addFace(n + t[0], n + t[2], n + t[1]);
      }
    }
  }
  return mesh.ensureOutward();
}
export function extrudeWithTaper(profile, depth, taperScale, options = {}) {
  const raw = ensureCCW(asPoints(profile));
  const centroid = polygonCentroid(raw);
  const top = raw.map((p) => centroid.add(p.sub(centroid).scale(taperScale)));
  return loftProfiles(
    [{ points: raw, z: 0 }, { points: top, z: depth }],
    { ...options, name: options.name ?? 'tapered-extrude' },
  );
}
export function revolveProfile(profile, segments = 64, angle = Math.PI * 2, options = {}) {
  const points = asPoints(profile);
  const full = Math.abs(Math.abs(angle) - Math.PI * 2) < 1e-9;
  const rings = full ? segments : segments + 1;
  const verts = [];
  for (let i = 0; i < rings; i++) {
    const a = (i / segments) * angle;
    const c = Math.cos(a);
    const s = Math.sin(a);
    for (const p of points) verts.push(new Vec3(p.x * c, p.x * s, p.y));
  }
  const mesh = new Mesh(verts, [], options.name ?? 'revolve');
  const m = points.length;
  const ringPairs = full ? segments : segments;
  for (let i = 0; i < ringPairs; i++) {
    const next = full ? (i + 1) % segments : i + 1;
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j;
      const b = next * m + j;
      const cIdx = next * m + j + 1;
      const d = i * m + j + 1;
      mesh.addQuad(a, b, cIdx, d);
    }
    if (options.closedProfile) {
      const a = i * m + m - 1;
      const b = next * m + m - 1;
      const cIdx = next * m;
      const d = i * m;
      mesh.addQuad(a, b, cIdx, d);
    }
  }
  return mesh.weld(1e-9).ensureOutward();
}
export function loftProfiles(sections, options = {}) {
  if (sections.length < 2) throw new RangeError('loft needs at least 2 sections');
  const prepared = sections.map((s) => {
    const pts = ensureCCW(asPoints(s.points ?? s.profile));
    return { points: pts, z: s.z ?? 0, offset: s.offset ?? new Vec2(0, 0) };
  });
  const count = prepared[0].points.length;
  for (const s of prepared) {
    if (s.points.length !== count) throw new RangeError('loft sections must share point count; resample first');
  }
  const verts = [];
  for (const s of prepared) {
    for (const p of s.points) verts.push(new Vec3(p.x + s.offset.x, p.y + s.offset.y, s.z));
  }
  const mesh = new Mesh(verts, [], options.name ?? 'loft');
  for (let ring = 0; ring < prepared.length - 1; ring++) {
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const a = ring * count + i;
      const b = ring * count + j;
      const c = (ring + 1) * count + j;
      const d = (ring + 1) * count + i;
      mesh.addQuad(a, b, c, d);
    }
  }
  if (options.capped !== false) {
    const first = triangulatePolygon(prepared[0].points).triangles;
    for (const t of first) mesh.addFace(t[0], t[2], t[1]);
    const lastOffset = (prepared.length - 1) * count;
    const last = triangulatePolygon(prepared[prepared.length - 1].points).triangles;
    for (const t of last) mesh.addFace(lastOffset + t[0], lastOffset + t[1], lastOffset + t[2]);
  }
  return mesh.ensureOutward();
}
export function sweepProfile(profile, path, options = {}) {
  const points = ensureCCW(asPoints(profile));
  if (path.length < 2) throw new RangeError('sweep path needs at least 2 points');
  const frames = [];
  let prevNormal = null;
  for (let i = 0; i < path.length; i++) {
    const prev = path[Math.max(0, i - 1)];
    const next = path[Math.min(path.length - 1, i + 1)];
    const tangent = next.sub(prev).normalize();
    let normal;
    if (prevNormal === null) {
      normal = tangent.anyPerpendicular();
    } else {
      normal = prevNormal.rejectFrom(tangent).normalize();
      if (normal.lengthSq() < EPS) normal = tangent.anyPerpendicular();
    }
    const binormal = tangent.cross(normal).normalize();
    frames.push({ tangent, normal, binormal });
    prevNormal = normal;
  }
  const verts = [];
  for (let i = 0; i < path.length; i++) {
    const { normal, binormal } = frames[i];
    for (const p of points) {
      verts.push(path[i].add(normal.scale(p.x)).add(binormal.scale(p.y)));
    }
  }
  const mesh = new Mesh(verts, [], options.name ?? 'sweep');
  const count = points.length;
  for (let ring = 0; ring < path.length - 1; ring++) {
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      mesh.addQuad(ring * count + i, ring * count + j, (ring + 1) * count + j, (ring + 1) * count + i);
    }
  }
  if (options.capped !== false) {
    const tris = triangulatePolygon(points).triangles;
    for (const t of tris) mesh.addFace(t[0], t[2], t[1]);
    const off = (path.length - 1) * count;
    for (const t of tris) mesh.addFace(off + t[0], off + t[1], off + t[2]);
  }
  return mesh.ensureOutward();
}
export function pipeAlongPath(path, radius, segments = 24) {
  const profile = Profile2D.circle(radius, segments);
  return sweepProfile(profile, path, { name: 'pipe' });
}
export function helixPath(radius, height, turns, pointsPerTurn = 32) {
  const total = Math.max(2, Math.round(turns * pointsPerTurn));
  const path = [];
  for (let i = 0; i <= total; i++) {
    const t = i / total;
    const a = t * turns * Math.PI * 2;
    path.push(new Vec3(radius * Math.cos(a), radius * Math.sin(a), t * height));
  }
  return path;
}
