import { Vec3, AABB, Plane, EPS } from './math3d.mjs';
export function rayTriangleIntersect(ray, a, b, c, cullBackFaces = false) {
  const edge1 = b.sub(a);
  const edge2 = c.sub(a);
  const pvec = ray.direction.cross(edge2);
  const det = edge1.dot(pvec);
  if (cullBackFaces && det < EPS) return null;
  if (Math.abs(det) < EPS) return null;
  const invDet = 1 / det;
  const tvec = ray.origin.sub(a);
  const u = tvec.dot(pvec) * invDet;
  if (u < 0 || u > 1) return null;
  const qvec = tvec.cross(edge1);
  const v = ray.direction.dot(qvec) * invDet;
  if (v < 0 || u + v > 1) return null;
  const t = edge2.dot(qvec) * invDet;
  if (t < 0) return null;
  const normal = edge1.cross(edge2).normalize();
  return { t, point: ray.at(t), normal, barycentric: { u: 1 - u - v, v: u, w: v } };
}
export function rayMeshIntersect(ray, mesh, modelMatrix = null) {
  let localRay = ray;
  if (modelMatrix) {
    const inv = modelMatrix.inverse();
    localRay = ray.transformed(inv);
  }
  let best = null;
  for (let t = 0; t < mesh.triangleCount(); t++) {
    const { a, b, c, pa, pb, pc } = mesh.getTriangle(t);
    const hit = rayTriangleIntersect(localRay, pa, pb, pc);
    if (hit && (!best || hit.t < best.t)) {
      best = { ...hit, triangleIndex: t, indices: [a, b, c] };
    }
  }
  if (!best) return null;
  if (modelMatrix) {
    best.point = modelMatrix.transformPoint(best.point);
    best.normal = modelMatrix.transformNormal(best.normal);
    best.t = best.point.distanceTo(ray.origin);
  }
  return best;
}
export function pickScene(ray, scene) {
  let best = null;
  for (const node of scene.renderables()) {
    const sphere = node.worldBoundingSphere();
    if (sphere && !ray.intersectSphere(sphere.center, sphere.radius)) continue;
    const hit = rayMeshIntersect(ray, node.mesh, node.worldMatrix());
    if (hit && (!best || hit.t < best.t)) best = { ...hit, node };
  }
  return best;
}
export class Octree {
  constructor(bounds, maxDepth = 6, maxItems = 8, depth = 0) {
    this.bounds = bounds;
    this.maxDepth = maxDepth;
    this.maxItems = maxItems;
    this.depth = depth;
    this.items = [];
    this.children = null;
  }
  isLeaf() {
    return this.children === null;
  }
  insert(item) {
    if (!this.bounds.containsPoint(item.position)) return false;
    if (this.isLeaf() && (this.items.length < this.maxItems || this.depth >= this.maxDepth)) {
      this.items.push(item);
      return true;
    }
    if (this.isLeaf()) this.subdivide();
    for (const child of this.children) {
      if (child.insert(item)) return true;
    }
    this.items.push(item);
    return true;
  }
  subdivide() {
    const center = this.bounds.center();
    const min = this.bounds.min;
    const max = this.bounds.max;
    this.children = [];
    for (let i = 0; i < 8; i++) {
      const childMin = new Vec3(
        i & 1 ? center.x : min.x,
        i & 2 ? center.y : min.y,
        i & 4 ? center.z : min.z,
      );
      const childMax = new Vec3(
        i & 1 ? max.x : center.x,
        i & 2 ? max.y : center.y,
        i & 4 ? max.z : center.z,
      );
      this.children.push(new Octree(new AABB(childMin, childMax), this.maxDepth, this.maxItems, this.depth + 1));
    }
    const existing = this.items;
    this.items = [];
    for (const item of existing) {
      let placed = false;
      for (const child of this.children) {
        if (child.bounds.containsPoint(item.position)) {
          child.insert(item);
          placed = true;
          break;
        }
      }
      if (!placed) this.items.push(item);
    }
  }
  querySphere(center, radius, results = []) {
    if (!this.bounds.intersectsSphere(center, radius)) return results;
    for (const item of this.items) {
      if (item.position.distanceSqTo(center) <= radius * radius) results.push(item);
    }
    if (this.children) {
      for (const child of this.children) child.querySphere(center, radius, results);
    }
    return results;
  }
  queryBox(box, results = []) {
    if (!this.bounds.intersectsBox(box)) return results;
    for (const item of this.items) {
      if (box.containsPoint(item.position)) results.push(item);
    }
    if (this.children) {
      for (const child of this.children) child.queryBox(box, results);
    }
    return results;
  }
  queryFrustum(frustum, results = []) {
    if (!frustum.intersectsAABB(this.bounds)) return results;
    for (const item of this.items) {
      if (frustum.containsPoint(item.position)) results.push(item);
    }
    if (this.children) {
      for (const child of this.children) child.queryFrustum(frustum, results);
    }
    return results;
  }
  nearest(point, maxDistance = Infinity) {
    let best = null;
    let bestDist = maxDistance;
    const search = (node) => {
      if (node.bounds.distanceToPoint(point) > bestDist) return;
      for (const item of node.items) {
        const d = item.position.distanceTo(point);
        if (d < bestDist) {
          bestDist = d;
          best = item;
        }
      }
      if (node.children) {
        const sorted = [...node.children].sort((a, b) => a.bounds.distanceToPoint(point) - b.bounds.distanceToPoint(point));
        for (const child of sorted) search(child);
      }
    };
    search(this);
    return best ? { item: best, distance: bestDist } : null;
  }
  count() {
    let total = this.items.length;
    if (this.children) {
      for (const child of this.children) total += child.count();
    }
    return total;
  }
  nodeCount() {
    let total = 1;
    if (this.children) {
      for (const child of this.children) total += child.nodeCount();
    }
    return total;
  }
  clear() {
    this.items = [];
    this.children = null;
  }
  static fromPoints(points, padding = 0.1) {
    const box = AABB.fromPoints(points.map((p) => p.position ?? p));
    box.expandByScalar(padding);
    const tree = new Octree(box);
    points.forEach((p, i) => {
      tree.insert({ position: p.position ?? p, index: i, data: p });
    });
    return tree;
  }
}
export class BSPNode {
  constructor(plane, polygons) {
    this.plane = plane;
    this.polygons = polygons;
    this.front = null;
    this.back = null;
  }
}
export class BSPTree {
  constructor() {
    this.root = null;
  }
  static polygonFromTriangle(pa, pb, pc, data = null) {
    return { vertices: [pa.clone(), pb.clone(), pc.clone()], plane: Plane.fromPoints(pa, pb, pc), data };
  }
  static fromMesh(mesh) {
    const polygons = [];
    for (let t = 0; t < mesh.triangleCount(); t++) {
      const { pa, pb, pc } = mesh.getTriangle(t);
      polygons.push(BSPTree.polygonFromTriangle(pa, pb, pc, t));
    }
    const tree = new BSPTree();
    tree.root = BSPTree.build(polygons);
    return tree;
  }
  static build(polygons) {
    if (polygons.length === 0) return null;
    const splitter = polygons[0];
    const coplanar = [splitter];
    const front = [];
    const back = [];
    for (let i = 1; i < polygons.length; i++) {
      const classification = BSPTree.classifyPolygon(polygons[i], splitter.plane);
      if (classification === 'front') front.push(polygons[i]);
      else if (classification === 'back') back.push(polygons[i]);
      else if (classification === 'coplanar') coplanar.push(polygons[i]);
      else {
        const [frontPart, backPart] = BSPTree.splitPolygon(polygons[i], splitter.plane);
        if (frontPart) front.push(frontPart);
        if (backPart) back.push(backPart);
      }
    }
    const node = new BSPNode(splitter.plane, coplanar);
    node.front = BSPTree.build(front);
    node.back = BSPTree.build(back);
    return node;
  }
  static classifyPoint(point, plane) {
    const d = plane.distanceToPoint(point);
    if (d > 1e-6) return 'front';
    if (d < -1e-6) return 'back';
    return 'coplanar';
  }
  static classifyPolygon(polygon, plane) {
    let hasFront = false;
    let hasBack = false;
    for (const vertex of polygon.vertices) {
      const side = BSPTree.classifyPoint(vertex, plane);
      if (side === 'front') hasFront = true;
      if (side === 'back') hasBack = true;
    }
    if (hasFront && hasBack) return 'spanning';
    if (hasFront) return 'front';
    if (hasBack) return 'back';
    return 'coplanar';
  }
  static splitPolygon(polygon, plane) {
    const frontVerts = [];
    const backVerts = [];
    const verts = polygon.vertices;
    for (let i = 0; i < verts.length; i++) {
      const current = verts[i];
      const next = verts[(i + 1) % verts.length];
      const currSide = BSPTree.classifyPoint(current, plane);
      const nextSide = BSPTree.classifyPoint(next, plane);
      if (currSide !== 'back') frontVerts.push(current.clone());
      if (currSide !== 'front') backVerts.push(current.clone());
      if ((currSide === 'front' && nextSide === 'back') || (currSide === 'back' && nextSide === 'front')) {
        const dCurr = plane.distanceToPoint(current);
        const dNext = plane.distanceToPoint(next);
        const t = dCurr / (dCurr - dNext);
        const intersection = current.lerp(next, t);
        frontVerts.push(intersection.clone());
        backVerts.push(intersection.clone());
      }
    }
    const makePolygon = (vertices) => {
      if (vertices.length < 3) return null;
      return { vertices, plane: polygon.plane, data: polygon.data };
    };
    return [makePolygon(frontVerts), makePolygon(backVerts)];
  }
  traverseBackToFront(viewPoint, callback) {
    const walk = (node) => {
      if (!node) return;
      const side = BSPTree.classifyPoint(viewPoint, node.plane);
      if (side === 'front') {
        walk(node.back);
        for (const poly of node.polygons) callback(poly);
        walk(node.front);
      } else {
        walk(node.front);
        for (const poly of node.polygons) callback(poly);
        walk(node.back);
      }
    };
    walk(this.root);
  }
  traverseFrontToBack(viewPoint, callback) {
    const order = [];
    this.traverseBackToFront(viewPoint, (poly) => order.push(poly));
    for (let i = order.length - 1; i >= 0; i--) callback(order[i]);
  }
  raycast(ray) {
    const polygons = [];
    this.traverseFrontToBack(ray.origin, (poly) => polygons.push(poly));
    let best = null;
    for (const poly of polygons) {
      for (let i = 1; i + 1 < poly.vertices.length; i++) {
        const hit = rayTriangleIntersect(ray, poly.vertices[0], poly.vertices[i], poly.vertices[i + 1]);
        if (hit && (!best || hit.t < best.t)) best = { ...hit, data: poly.data };
      }
    }
    return best;
  }
  containsPoint(point) {
    let node = this.root;
    while (node) {
      const side = BSPTree.classifyPoint(point, node.plane);
      if (side === 'front') node = node.front;
      else if (side === 'back') node = node.back;
      else return true;
    }
    return false;
  }
  polygonCount() {
    let count = 0;
    const walk = (node) => {
      if (!node) return;
      count += node.polygons.length;
      walk(node.front);
      walk(node.back);
    };
    walk(this.root);
    return count;
  }
  depth() {
    const measure = (node) => {
      if (!node) return 0;
      return 1 + Math.max(measure(node.front), measure(node.back));
    };
    return measure(this.root);
  }
}
export class BVH {
  constructor(triangles) {
    this.triangles = triangles;
    this.root = BVH.build(triangles.map((tri, i) => ({ tri, index: i, bounds: AABB.fromPoints([tri.a, tri.b, tri.c]), centroid: tri.a.add(tri.b).add(tri.c).scale(1 / 3) })));
  }
  static fromMesh(mesh) {
    const triangles = [];
    for (let t = 0; t < mesh.triangleCount(); t++) {
      const { pa, pb, pc } = mesh.getTriangle(t);
      triangles.push({ a: pa, b: pb, c: pc });
    }
    return new BVH(triangles);
  }
  static build(items) {
    const bounds = new AABB();
    for (const item of items) bounds.expandByBox(item.bounds);
    if (items.length <= 4) return { bounds, items, left: null, right: null };
    const size = bounds.size();
    let axis = 'x';
    if (size.y > size.x && size.y >= size.z) axis = 'y';
    else if (size.z > size.x && size.z > size.y) axis = 'z';
    const sorted = [...items].sort((a, b) => a.centroid[axis] - b.centroid[axis]);
    const mid = Math.floor(sorted.length / 2);
    if (mid === 0 || mid === sorted.length) return { bounds, items, left: null, right: null };
    return {
      bounds,
      items: null,
      left: BVH.build(sorted.slice(0, mid)),
      right: BVH.build(sorted.slice(mid)),
    };
  }
  raycast(ray) {
    let best = null;
    const stack = [this.root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      const boxHit = ray.intersectAABB(node.bounds);
      if (!boxHit) continue;
      if (best && boxHit.t > best.t) continue;
      if (node.items) {
        for (const item of node.items) {
          const hit = rayTriangleIntersect(ray, item.tri.a, item.tri.b, item.tri.c);
          if (hit && (!best || hit.t < best.t)) best = { ...hit, triangleIndex: item.index };
        }
      } else {
        stack.push(node.left);
        stack.push(node.right);
      }
    }
    return best;
  }
  nodeCount() {
    let count = 0;
    const stack = [this.root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      count++;
      if (node.left) stack.push(node.left);
      if (node.right) stack.push(node.right);
    }
    return count;
  }
}
export function sphereSphereIntersect(aCenter, aRadius, bCenter, bRadius) {
  const distance = aCenter.distanceTo(bCenter);
  if (distance > aRadius + bRadius) return null;
  const normal = distance > EPS ? bCenter.sub(aCenter).scale(1 / distance) : new Vec3(1, 0, 0);
  return { normal, penetration: aRadius + bRadius - distance, point: aCenter.add(normal.scale(aRadius)) };
}
export function segmentClosestPoints(p1, q1, p2, q2) {
  const d1 = q1.sub(p1);
  const d2 = q2.sub(p2);
  const r = p1.sub(p2);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  if (a <= EPS && e <= EPS) return { point1: p1.clone(), point2: p2.clone(), distance: p1.distanceTo(p2) };
  if (a <= EPS) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1.dot(r);
    if (e <= EPS) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom > EPS ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }
  const point1 = p1.add(d1.scale(s));
  const point2 = p2.add(d2.scale(t));
  return { point1, point2, distance: point1.distanceTo(point2), s, t };
}
