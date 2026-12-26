// boolean.mjs - boolean-ish operations.
// Real BSP-tree CSG (union / subtract / intersect) in the style of
// the classic csg.js algorithm, working on triangulated polygons,
// plus exact half-space clipping (plane cut) which is often what an
// editor actually wants and never produces non-manifold soup.
import { Mesh, meshFromTriangles, meshToTriangles, weldVertices } from './mesh.mjs';
import { triangulate } from './ops.mjs';
import {
  add, sub, scale, cross, dot, normalize, lerp, EPS,
} from './vec.mjs';

const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;

class Plane {
  constructor(normal, w) { this.normal = normal; this.w = w; }
  static fromPoints(a, b, c) {
    const n = normalize(cross(sub(b, a), sub(c, a)));
    return new Plane(n, dot(n, a));
  }
  flip() { this.normal = scale(this.normal, -1); this.w = -this.w; }
  // Split polygon (array of points) into coplanar-front/back,
  // front and back lists.
  splitPolygon(polygon, coplanarFront, coplanarBack, front, back) {
    const EPSILON = 1e-5;
    let polygonType = 0;
    const types = polygon.map((p) => {
      const t = dot(this.normal, p) - this.w;
      const type = t < -EPSILON ? BACK : t > EPSILON ? FRONT : COPLANAR;
      polygonType |= type;
      return type;
    });
    switch (polygonType) {
      case COPLANAR:
        (dot(this.normal, polygonNormal(polygon)) > 0 ? coplanarFront : coplanarBack).push(polygon);
        break;
      case FRONT: front.push(polygon); break;
      case BACK: back.push(polygon); break;
      case SPANNING: {
        const f = [], b = [];
        for (let i = 0; i < polygon.length; i++) {
          const j = (i + 1) % polygon.length;
          const ti = types[i], tj = types[j];
          const vi = polygon[i], vj = polygon[j];
          if (ti !== BACK) f.push(vi);
          if (ti !== FRONT) b.push(vi);
          if ((ti | tj) === SPANNING) {
            const t = (this.w - dot(this.normal, vi)) / dot(this.normal, sub(vj, vi));
            const v = lerp(vi, vj, t);
            f.push(v); b.push(v);
          }
        }
        if (f.length >= 3) front.push(f);
        if (b.length >= 3) back.push(b);
        break;
      }
      default: break;
    }
  }
}
function polygonNormal(poly) {
  // Newell
  const n = [0, 0, 0];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return normalize(n);
}
function flipPolygon(poly) { return [...poly].reverse(); }

class BSPNode {
  constructor(polygons = []) {
    this.plane = null;
    this.front = null;
    this.back = null;
    this.polygons = [];
    if (polygons.length) this.build(polygons);
  }
  clone() {
    const node = new BSPNode();
    node.plane = this.plane ? new Plane([...this.plane.normal], this.plane.w) : null;
    node.front = this.front ? this.front.clone() : null;
    node.back = this.back ? this.back.clone() : null;
    node.polygons = this.polygons.map((p) => p.map((v) => [...v]));
    return node;
  }
  invert() {
    for (const p of this.polygons) p.reverse();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    [this.front, this.back] = [this.back, this.front];
  }
  clipPolygons(polygons) {
    if (!this.plane) return polygons.map((p) => p.map((v) => [...v]));
    let front = [], back = [];
    for (const polygon of polygons) {
      this.plane.splitPolygon(polygon, front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  }
  clipTo(bsp) {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  }
  allPolygons() {
    let polygons = this.polygons.map((p) => p.map((v) => [...v]));
    if (this.front) polygons = polygons.concat(this.front.allPolygons());
    if (this.back) polygons = polygons.concat(this.back.allPolygons());
    return polygons;
  }
  build(polygons) {
    if (!polygons.length) return;
    if (!this.plane) {
      const p = polygons[0];
      this.plane = Plane.fromPoints(p[0], p[1], p[2]);
    }
    const front = [], back = [];
    for (const polygon of polygons) {
      this.plane.splitPolygon(polygon, this.polygons, this.polygons, front, back);
    }
    if (front.length) {
      if (!this.front) this.front = new BSPNode();
      this.front.build(front);
    }
    if (back.length) {
      if (!this.back) this.back = new BSPNode();
      this.back.build(back);
    }
  }
}

function meshToPolygons(mesh) {
  return meshToTriangles(triangulate(mesh));
}
function polygonsToMesh(polygons, name) {
  const triangles = [];
  for (const poly of polygons) {
    for (let i = 1; i + 1 < poly.length; i++) {
      triangles.push([poly[0], poly[i], poly[i + 1]]);
    }
  }
  return weldVertices(meshFromTriangles(triangles, name), 1e-6);
}

// CSG operations. Inputs should be closed solids for sane results.
export function booleanUnion(a, b) {
  const nodeA = new BSPNode(meshToPolygons(a));
  const nodeB = new BSPNode(meshToPolygons(b));
  nodeA.clipTo(nodeB);
  nodeB.clipTo(nodeA);
  nodeB.invert();
  nodeB.clipTo(nodeA);
  nodeB.invert();
  nodeA.build(nodeB.allPolygons());
  return polygonsToMesh(nodeA.allPolygons(), `${a.name}+${b.name}`);
}
export function booleanSubtract(a, b) {
  const nodeA = new BSPNode(meshToPolygons(a));
  const nodeB = new BSPNode(meshToPolygons(b));
  nodeA.invert();
  nodeA.clipTo(nodeB);
  nodeB.clipTo(nodeA);
  nodeB.invert();
  nodeB.clipTo(nodeA);
  nodeB.invert();
  nodeA.build(nodeB.allPolygons());
  nodeA.invert();
  return polygonsToMesh(nodeA.allPolygons(), `${a.name}-${b.name}`);
}
export function booleanIntersect(a, b) {
  const nodeA = new BSPNode(meshToPolygons(a));
  const nodeB = new BSPNode(meshToPolygons(b));
  nodeA.invert();
  nodeB.clipTo(nodeA);
  nodeB.invert();
  nodeA.clipTo(nodeB);
  nodeB.clipTo(nodeA);
  nodeA.build(nodeB.allPolygons());
  nodeA.invert();
  return polygonsToMesh(nodeA.allPolygons(), `${a.name}&${b.name}`);
}
export function booleanOp(a, b, op) {
  if (op === 'union') return booleanUnion(a, b);
  if (op === 'subtract' || op === 'difference') return booleanSubtract(a, b);
  if (op === 'intersect' || op === 'intersection') return booleanIntersect(a, b);
  throw new Error(`unknown boolean op: ${op}`);
}

// ---- half-space clipping ----
// Keep the part of the mesh where dot(normal, p) <= w (keep='back')
// or >= w (keep='front'). Sutherland-Hodgman per polygon, then
// optionally cap the cut with a fan over the cut boundary polygon
// (works cleanly for convex-ish cuts; cap uses centroid fan).
export function clipByPlane(mesh, normal, w, { keep = 'back', cap = true } = {}) {
  const n = normalize(normal);
  const sign = keep === 'back' ? 1 : -1;
  const dist = (p) => sign * (dot(n, p) - w); // <=0 kept
  const polygons = [];
  const capPoints = [];
  for (const f of mesh.faces) {
    const pts = f.map((v) => mesh.positions[v]);
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const da = dist(a), db = dist(b);
      if (da <= EPS) out.push(a);
      if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) {
        const t = da / (da - db);
        const p = lerp(a, b, t);
        out.push(p);
        capPoints.push(p);
      }
    }
    if (out.length >= 3) polygons.push(out);
  }
  const triangles = [];
  for (const poly of polygons) {
    for (let i = 1; i + 1 < poly.length; i++) triangles.push([poly[0], poly[i], poly[i + 1]]);
  }
  let result = weldVertices(meshFromTriangles(triangles, `${mesh.name}-clipped`), 1e-7);
  if (cap && capPoints.length >= 3) {
    result = capCut(result, n, w, sign);
  }
  return result;
}
function capCut(mesh, n, w, sign) {
  // Boundary vertices lying on the cut plane, ordered around their
  // centroid in the plane basis, fanned into a cap facing outward
  // (normal = sign * n, pointing away from the kept side).
  const onPlane = mesh.positions
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => Math.abs(dot(n, p) - w) < 1e-5);
  if (onPlane.length < 3) return mesh;
  const cen = onPlane.reduce((s, { p }) => add(s, p), [0, 0, 0]);
  const center = scale(cen, 1 / onPlane.length);
  const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = normalize(cross(helper, n));
  const v = cross(n, u);
  const sorted = [...onPlane].sort((p, q) => {
    const dp = sub(p.p, center), dq = sub(q.p, center);
    return Math.atan2(dot(dp, v), dot(dp, u)) - Math.atan2(dot(dq, v), dot(dq, u));
  });
  // Dedupe near-identical points.
  const ring = [];
  for (const item of sorted) {
    if (!ring.length || Math.hypot(...sub(item.p, ring[ring.length - 1].p)) > 1e-6) ring.push(item);
  }
  if (ring.length < 3) return mesh;
  const out = mesh.clone();
  const cenId = out.addVertex(center);
  // Cap normal should be sign*n. The (u,v) basis with v=cross(n,u)
  // makes increasing angle CCW around +n, so fan [cen, a, b] faces
  // +n; flip when sign is negative.
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i].i, b = ring[(i + 1) % ring.length].i;
    out.faces.push(sign > 0 ? [cenId, a, b] : [cenId, b, a]);
  }
  return out;
}
// Slice into two halves along a plane; returns [back, front] capped.
export function sliceByPlane(mesh, normal, w) {
  return [
    clipByPlane(mesh, normal, w, { keep: 'back', cap: true }),
    clipByPlane(mesh, normal, w, { keep: 'front', cap: true }),
  ];
}
// Approximate "boolean-ish" fast paths used by editors for previews:
// merge + weld (union look without removing interior faces), and
// vertex-inside culling subtract (removes faces of A inside B's
// bounds) - documented as approximate.
export function mergeUnion(a, b) {
  const positions = [...a.positions.map((p) => [...p]), ...b.positions.map((p) => [...p])];
  const faces = [...a.faces.map((f) => [...f]),
    ...b.faces.map((f) => f.map((v) => v + a.vertexCount))];
  return weldVertices(new Mesh(positions, faces, { name: `${a.name}+${b.name}` }), 1e-7);
}
export function pointInMesh(mesh, point) {
  // Ray casting along +X against triangles; odd crossings = inside.
  let crossings = 0;
  const dir = [1, 0.0137, 0.0071]; // slight tilt avoids edge hits
  for (const [a, b, c] of meshToTriangles(triangulate(mesh))) {
    const e1 = sub(b, a), e2 = sub(c, a);
    const pv = cross(dir, e2);
    const det = dot(e1, pv);
    if (Math.abs(det) < EPS) continue;
    const inv = 1 / det;
    const tv = sub(point, a);
    const u = dot(tv, pv) * inv;
    if (u < 0 || u > 1) continue;
    const qv = cross(tv, e1);
    const v = dot(dir, qv) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = dot(e2, qv) * inv;
    if (t > EPS) crossings++;
  }
  return crossings % 2 === 1;
}
export function cullInside(a, b) {
  const kept = a.faces.filter((f) => {
    const cen = f.reduce((s, v) => add(s, a.positions[v]), [0, 0, 0]);
    return !pointInMesh(b, scale(cen, 1 / f.length));
  });
  return new Mesh(a.positions, kept, { name: `${a.name}-culled` });
}
