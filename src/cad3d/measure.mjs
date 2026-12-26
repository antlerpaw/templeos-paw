import { Vec3, radToDeg, clamp, closestPointOnTriangle } from './vec.mjs';
import { Mesh } from './mesh.mjs';
export class Plane {
  constructor(point, normal) {
    this.point = point.clone();
    this.normal = normal.normalize();
  }
  static fromPoints(a, b, c) {
    const normal = b.sub(a).cross(c.sub(a)).normalize();
    return new Plane(a, normal);
  }
  static xy(z = 0) {
    return new Plane(new Vec3(0, 0, z), Vec3.unitZ());
  }
  static xz(y = 0) {
    return new Plane(new Vec3(0, y, 0), Vec3.unitY());
  }
  static yz(x = 0) {
    return new Plane(new Vec3(x, 0, 0), Vec3.unitX());
  }
  signedDistance(p) {
    return p.sub(this.point).dot(this.normal);
  }
  distanceTo(p) {
    return Math.abs(this.signedDistance(p));
  }
  projectPoint(p) {
    return p.sub(this.normal.scale(this.signedDistance(p)));
  }
  reflectPoint(p) {
    return p.sub(this.normal.scale(2 * this.signedDistance(p)));
  }
  flipped() {
    return new Plane(this.point, this.normal.neg());
  }
  basis() {
    const tangent = this.normal.anyPerpendicular();
    const bitangent = this.normal.cross(tangent).normalize();
    return { tangent, bitangent };
  }
  toLocal(p) {
    const { tangent, bitangent } = this.basis();
    const d = p.sub(this.point);
    return [d.dot(tangent), d.dot(bitangent)];
  }
  fromLocal(u, v) {
    const { tangent, bitangent } = this.basis();
    return this.point.add(tangent.scale(u)).add(bitangent.scale(v));
  }
}
export function measureDistance(a, b) {
  return a.distanceTo(b);
}
export function measureAngle(a, vertex, c) {
  return a.sub(vertex).angleTo(c.sub(vertex));
}
export function measureAngleDeg(a, vertex, c) {
  return radToDeg(measureAngle(a, vertex, c));
}
export function measureDihedral(mesh, faceA, faceB) {
  const n1 = mesh.faceNormal(mesh.faces[faceA]);
  const n2 = mesh.faceNormal(mesh.faces[faceB]);
  return Math.PI - n1.angleTo(n2);
}
export function angleBetweenPlanes(planeA, planeB) {
  return planeA.normal.angleTo(planeB.normal);
}
export function distancePointToLine(p, linePoint, lineDir) {
  const d = lineDir.normalize();
  const ap = p.sub(linePoint);
  return ap.sub(d.scale(ap.dot(d))).length();
}
export function distanceBetweenLines(p1, d1, p2, d2) {
  const n = d1.cross(d2);
  if (n.lengthSq() < 1e-12) return distancePointToLine(p2, p1, d1);
  return Math.abs(p2.sub(p1).dot(n.normalize()));
}
export function distancePointToMesh(mesh, point) {
  let best = Infinity;
  let bestPoint = null;
  let bestFace = -1;
  mesh.faces.forEach((face, i) => {
    const [a, b, c] = mesh.faceVertices(face);
    const closest = closestPointOnTriangle(point, a, b, c);
    const d = point.distanceTo(closest);
    if (d < best) {
      best = d;
      bestPoint = closest;
      bestFace = i;
    }
  });
  return { distance: best, point: bestPoint, faceIndex: bestFace };
}
export function meshDimensions(mesh) {
  const bounds = mesh.bounds();
  return {
    width: bounds.size.x,
    depth: bounds.size.y,
    height: bounds.size.z,
    diagonal: bounds.size.length(),
    bounds,
  };
}
export function dimensionLabel(value, unit = 'mm', decimals = 2) {
  return `${value.toFixed(decimals)} ${unit}`;
}
export function linearDimension(a, b, unit = 'mm') {
  const value = measureDistance(a, b);
  return { type: 'linear', a: a.clone(), b: b.clone(), value, label: dimensionLabel(value, unit) };
}
export function angularDimension(a, vertex, c) {
  const value = measureAngleDeg(a, vertex, c);
  return { type: 'angular', value, label: `${value.toFixed(1)}°` };
}
export function radiusDimension(center, pointOnCircle, unit = 'mm') {
  const value = measureDistance(center, pointOnCircle);
  return { type: 'radius', value, label: `R${dimensionLabel(value, unit)}` };
}
export function diameterDimension(center, pointOnCircle, unit = 'mm') {
  const value = 2 * measureDistance(center, pointOnCircle);
  return { type: 'diameter', value, label: `⌀${dimensionLabel(value, unit)}` };
}
function clipPolygonByPlane(polygon, plane, keepPositive) {
  const out = [];
  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i];
    const next = polygon[(i + 1) % polygon.length];
    const dCurrent = plane.signedDistance(current) * (keepPositive ? 1 : -1);
    const dNext = plane.signedDistance(next) * (keepPositive ? 1 : -1);
    const currentIn = dCurrent >= -1e-10;
    const nextIn = dNext >= -1e-10;
    if (currentIn) out.push(current);
    if (currentIn !== nextIn) {
      const t = dCurrent / (dCurrent - dNext);
      out.push(current.lerpTo(next, clamp(t, 0, 1)));
    }
  }
  return out;
}
export function clipMeshByPlane(mesh, plane, keepPositive = true, cap = false) {
  const verts = [];
  const faces = [];
  const cache = new Map();
  const addVertex = (p) => {
    const key = `${p.x.toFixed(9)},${p.y.toFixed(9)},${p.z.toFixed(9)}`;
    if (cache.has(key)) return cache.get(key);
    verts.push(p.clone());
    cache.set(key, verts.length - 1);
    return verts.length - 1;
  };
  const capPoints = [];
  for (const face of mesh.faces) {
    const polygon = mesh.faceVertices(face);
    const clipped = clipPolygonByPlane(polygon, plane, keepPositive);
    if (clipped.length < 3) continue;
    const indices = clipped.map(addVertex);
    for (let i = 1; i + 1 < indices.length; i++) {
      faces.push([indices[0], indices[i], indices[i + 1]]);
    }
    if (cap) {
      for (const p of clipped) {
        if (Math.abs(plane.signedDistance(p)) < 1e-8) capPoints.push(p);
      }
    }
  }
  const result = new Mesh(verts, faces, mesh.name);
  if (cap && capPoints.length >= 3) {
    const unique = [];
    const seen = new Set();
    for (const p of capPoints) {
      const key = `${p.x.toFixed(8)},${p.y.toFixed(8)},${p.z.toFixed(8)}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(p);
      }
    }
    if (unique.length >= 3) {
      let centroid = Vec3.zero();
      for (const p of unique) centroid = centroid.add(p);
      centroid = centroid.scale(1 / unique.length);
      const { tangent, bitangent } = plane.basis();
      unique.sort((a, b) => {
        const da = a.sub(centroid);
        const db = b.sub(centroid);
        return Math.atan2(da.dot(bitangent), da.dot(tangent)) -
          Math.atan2(db.dot(bitangent), db.dot(tangent));
      });
      const centerIdx = addVertex(centroid);
      const ring = unique.map(addVertex);
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        if (keepPositive) faces.push([centerIdx, ring[j], ring[i]]);
        else faces.push([centerIdx, ring[i], ring[j]]);
      }
      result.faces = faces;
      result.vertices = verts;
    }
  }
  return result;
}
export function sectionSegments(mesh, plane) {
  const segments = [];
  for (const face of mesh.faces) {
    const pts = mesh.faceVertices(face);
    const distances = pts.map((p) => plane.signedDistance(p));
    const crossings = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      if ((distances[i] < 0) === (distances[j] < 0)) continue;
      const t = distances[i] / (distances[i] - distances[j]);
      crossings.push(pts[i].lerpTo(pts[j], t));
    }
    if (crossings.length === 2) segments.push(crossings);
  }
  return segments;
}
export function sectionArea(mesh, plane) {
  const clipped = clipMeshByPlane(mesh, plane, true, true);
  const segments = sectionSegments(mesh, plane);
  if (segments.length === 0) return { area: 0, segments, clippedVolume: clipped.volume() };
  const points = [];
  const seen = new Set();
  for (const [a, b] of segments) {
    for (const p of [a, b]) {
      const key = `${p.x.toFixed(8)},${p.y.toFixed(8)},${p.z.toFixed(8)}`;
      if (!seen.has(key)) {
        seen.add(key);
        points.push(p);
      }
    }
  }
  let centroid = Vec3.zero();
  for (const p of points) centroid = centroid.add(p);
  centroid = centroid.scale(1 / points.length);
  const { tangent, bitangent } = plane.basis();
  const local = points
    .map((p) => {
      const d = p.sub(centroid);
      return { u: d.dot(tangent), v: d.dot(bitangent) };
    })
    .sort((a, b) => Math.atan2(a.v, a.u) - Math.atan2(b.v, b.u));
  let area2 = 0;
  for (let i = 0; i < local.length; i++) {
    const a = local[i];
    const b = local[(i + 1) % local.length];
    area2 += a.u * b.v - b.u * a.v;
  }
  return { area: Math.abs(area2) / 2, segments, clippedVolume: clipped.volume(), points };
}
export function crossSectionAtZ(mesh, z) {
  return sectionArea(mesh, Plane.xy(z));
}
export function sliceVolumes(mesh, plane) {
  const positive = clipMeshByPlane(mesh, plane, true, true);
  const negative = clipMeshByPlane(mesh, plane, false, true);
  return { positive: positive.volume(), negative: negative.volume(), positiveMesh: positive, negativeMesh: negative };
}
