import { Vec2, Vec3, AABB, triangleNormal, triangleArea, fbm2 } from './math3d.mjs';
export class Mesh {
  constructor(name = 'mesh') {
    this.name = name;
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.colors = [];
    this.indices = [];
    this.tangents = [];
    this.skinIndices = [];
    this.skinWeights = [];
  }
  vertexCount() {
    return this.positions.length;
  }
  triangleCount() {
    return Math.floor(this.indices.length / 3);
  }
  addVertex(position, normal = null, uv = null, color = null) {
    this.positions.push(position.clone());
    this.normals.push(normal ? normal.clone() : new Vec3(0, 1, 0));
    this.uvs.push(uv ? uv.clone() : new Vec2(0, 0));
    this.colors.push(color ? color.clone() : null);
    return this.positions.length - 1;
  }
  addTriangle(a, b, c) {
    this.indices.push(a, b, c);
    return this;
  }
  addQuad(a, b, c, d) {
    this.addTriangle(a, b, c);
    this.addTriangle(a, c, d);
    return this;
  }
  getTriangle(i) {
    const a = this.indices[i * 3];
    const b = this.indices[i * 3 + 1];
    const c = this.indices[i * 3 + 2];
    return { a, b, c, pa: this.positions[a], pb: this.positions[b], pc: this.positions[c] };
  }
  computeFlatNormals() {
    const out = new Mesh(this.name);
    for (let t = 0; t < this.triangleCount(); t++) {
      const { a, b, c, pa, pb, pc } = this.getTriangle(t);
      const n = triangleNormal(pa, pb, pc);
      const ia = out.addVertex(pa, n, this.uvs[a], this.colors[a]);
      const ib = out.addVertex(pb, n, this.uvs[b], this.colors[b]);
      const ic = out.addVertex(pc, n, this.uvs[c], this.colors[c]);
      out.addTriangle(ia, ib, ic);
    }
    return out;
  }
  computeVertexNormals() {
    const sums = this.positions.map(() => new Vec3(0, 0, 0));
    for (let t = 0; t < this.triangleCount(); t++) {
      const { a, b, c, pa, pb, pc } = this.getTriangle(t);
      const edge1 = pb.sub(pa);
      const edge2 = pc.sub(pa);
      const face = edge1.cross(edge2);
      sums[a] = sums[a].add(face);
      sums[b] = sums[b].add(face);
      sums[c] = sums[c].add(face);
    }
    this.normals = sums.map((s) => (s.lengthSq() > 1e-12 ? s.normalize() : new Vec3(0, 1, 0)));
    return this;
  }
  computeTangents() {
    const tanSums = this.positions.map(() => new Vec3(0, 0, 0));
    for (let t = 0; t < this.triangleCount(); t++) {
      const { a, b, c, pa, pb, pc } = this.getTriangle(t);
      const e1 = pb.sub(pa);
      const e2 = pc.sub(pa);
      const duv1 = this.uvs[b].sub(this.uvs[a]);
      const duv2 = this.uvs[c].sub(this.uvs[a]);
      const det = duv1.x * duv2.y - duv2.x * duv1.y;
      if (Math.abs(det) < 1e-12) continue;
      const r = 1 / det;
      const tangent = e1.scale(duv2.y * r).sub(e2.scale(duv1.y * r));
      tanSums[a] = tanSums[a].add(tangent);
      tanSums[b] = tanSums[b].add(tangent);
      tanSums[c] = tanSums[c].add(tangent);
    }
    this.tangents = tanSums.map((t, i) => {
      const n = this.normals[i] || new Vec3(0, 1, 0);
      const ortho = t.sub(n.scale(n.dot(t)));
      return ortho.lengthSq() > 1e-12 ? ortho.normalize() : new Vec3(1, 0, 0);
    });
    return this;
  }
  bounds() {
    return AABB.fromPoints(this.positions);
  }
  boundingSphere() {
    const box = this.bounds();
    const center = box.center();
    let radius = 0;
    for (const p of this.positions) radius = Math.max(radius, p.distanceTo(center));
    return { center, radius };
  }
  centroid() {
    if (this.positions.length === 0) return Vec3.zero();
    let sum = Vec3.zero();
    for (const p of this.positions) sum = sum.add(p);
    return sum.scale(1 / this.positions.length);
  }
  surfaceArea() {
    let area = 0;
    for (let t = 0; t < this.triangleCount(); t++) {
      const { pa, pb, pc } = this.getTriangle(t);
      area += triangleArea(pa, pb, pc);
    }
    return area;
  }
  signedVolume() {
    let volume = 0;
    for (let t = 0; t < this.triangleCount(); t++) {
      const { pa, pb, pc } = this.getTriangle(t);
      volume += pa.dot(pb.cross(pc)) / 6;
    }
    return volume;
  }
  transformed(matrix) {
    const out = new Mesh(this.name);
    for (let i = 0; i < this.vertexCount(); i++) {
      const p = matrix.transformPoint(this.positions[i]);
      const n = matrix.transformNormal(this.normals[i]);
      out.addVertex(p, n, this.uvs[i], this.colors[i]);
    }
    out.indices = [...this.indices];
    return out;
  }
  translated(offset) {
    const out = this.clone();
    out.positions = out.positions.map((p) => p.add(offset));
    return out;
  }
  scaled(factor) {
    const out = this.clone();
    if (typeof factor === 'number') {
      out.positions = out.positions.map((p) => p.scale(factor));
    } else {
      out.positions = out.positions.map((p) => p.mul(factor));
      out.computeVertexNormals();
    }
    return out;
  }
  clone() {
    const out = new Mesh(this.name);
    out.positions = this.positions.map((p) => p.clone());
    out.normals = this.normals.map((n) => n.clone());
    out.uvs = this.uvs.map((u) => u.clone());
    out.colors = this.colors.map((c) => (c ? c.clone() : null));
    out.indices = [...this.indices];
    out.tangents = this.tangents.map((t) => t.clone());
    out.skinIndices = this.skinIndices.map((s) => [...s]);
    out.skinWeights = this.skinWeights.map((s) => [...s]);
    return out;
  }
  flipWinding() {
    for (let i = 0; i < this.indices.length; i += 3) {
      const tmp = this.indices[i + 1];
      this.indices[i + 1] = this.indices[i + 2];
      this.indices[i + 2] = tmp;
    }
    this.normals = this.normals.map((n) => n.negate());
    return this;
  }
  weldVertices(epsilon = 1e-6) {
    const out = new Mesh(this.name);
    const map = new Map();
    const remap = new Array(this.vertexCount());
    const keyOf = (p, uv) => {
      const q = (v) => Math.round(v / epsilon);
      return `${q(p.x)},${q(p.y)},${q(p.z)},${q(uv.x)},${q(uv.y)}`;
    };
    for (let i = 0; i < this.vertexCount(); i++) {
      const key = keyOf(this.positions[i], this.uvs[i]);
      if (map.has(key)) {
        remap[i] = map.get(key);
      } else {
        const idx = out.addVertex(this.positions[i], this.normals[i], this.uvs[i], this.colors[i]);
        map.set(key, idx);
        remap[i] = idx;
      }
    }
    out.indices = this.indices.map((i) => remap[i]);
    return out;
  }
  removeDegenerateTriangles() {
    const kept = [];
    for (let t = 0; t < this.triangleCount(); t++) {
      const { a, b, c, pa, pb, pc } = this.getTriangle(t);
      if (a === b || b === c || a === c) continue;
      if (triangleArea(pa, pb, pc) < 1e-12) continue;
      kept.push(a, b, c);
    }
    this.indices = kept;
    return this;
  }
  validate() {
    const problems = [];
    if (this.indices.length % 3 !== 0) problems.push('index count not multiple of 3');
    for (const idx of this.indices) {
      if (idx < 0 || idx >= this.vertexCount()) problems.push(`index out of range: ${idx}`);
    }
    for (let i = 0; i < this.vertexCount(); i++) {
      if (!this.positions[i].isFinite()) problems.push(`non-finite position at ${i}`);
    }
    return { valid: problems.length === 0, problems };
  }
  static merge(meshes, name = 'merged') {
    const out = new Mesh(name);
    for (const mesh of meshes) {
      const offset = out.vertexCount();
      for (let i = 0; i < mesh.vertexCount(); i++) {
        out.addVertex(mesh.positions[i], mesh.normals[i], mesh.uvs[i], mesh.colors[i]);
      }
      for (const idx of mesh.indices) out.indices.push(idx + offset);
    }
    return out;
  }
}
function gridIndices(mesh, cols, rows, flip = false) {
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const a = y * (cols + 1) + x;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      if (flip) mesh.addQuad(a, c, d, b);
      else mesh.addQuad(a, b, d, c);
    }
  }
}
export function createPlane(width = 1, depth = 1, segX = 1, segZ = 1) {
  const mesh = new Mesh('plane');
  for (let z = 0; z <= segZ; z++) {
    for (let x = 0; x <= segX; x++) {
      const u = x / segX;
      const v = z / segZ;
      const px = (u - 0.5) * width;
      const pz = (v - 0.5) * depth;
      mesh.addVertex(new Vec3(px, 0, pz), new Vec3(0, 1, 0), new Vec2(u, v));
    }
  }
  gridIndices(mesh, segX, segZ, true);
  return mesh;
}
export function createBox(width = 1, height = 1, depth = 1) {
  const mesh = new Mesh('box');
  const hx = width / 2;
  const hy = height / 2;
  const hz = depth / 2;
  const faces = [
    { normal: new Vec3(0, 0, 1), corners: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { normal: new Vec3(0, 0, -1), corners: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    { normal: new Vec3(1, 0, 0), corners: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { normal: new Vec3(-1, 0, 0), corners: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { normal: new Vec3(0, 1, 0), corners: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { normal: new Vec3(0, -1, 0), corners: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
  ];
  const uvs = [new Vec2(0, 0), new Vec2(1, 0), new Vec2(1, 1), new Vec2(0, 1)];
  for (const face of faces) {
    const base = mesh.vertexCount();
    face.corners.forEach((c, i) => {
      mesh.addVertex(new Vec3(c[0], c[1], c[2]), face.normal, uvs[i]);
    });
    mesh.addQuad(base, base + 1, base + 2, base + 3);
  }
  return mesh;
}
export function createSphere(radius = 1, widthSegs = 24, heightSegs = 16) {
  const mesh = new Mesh('sphere');
  for (let y = 0; y <= heightSegs; y++) {
    const v = y / heightSegs;
    const phi = v * Math.PI;
    for (let x = 0; x <= widthSegs; x++) {
      const u = x / widthSegs;
      const theta = u * Math.PI * 2;
      const px = -radius * Math.cos(theta) * Math.sin(phi);
      const py = radius * Math.cos(phi);
      const pz = radius * Math.sin(theta) * Math.sin(phi);
      const pos = new Vec3(px, py, pz);
      mesh.addVertex(pos, pos.normalize(), new Vec2(u, 1 - v));
    }
  }
  gridIndices(mesh, widthSegs, heightSegs, false);
  mesh.removeDegenerateTriangles();
  return mesh;
}
export function createCylinder(radiusTop = 1, radiusBottom = 1, height = 2, radialSegs = 24, capped = true) {
  const mesh = new Mesh('cylinder');
  const half = height / 2;
  for (let y = 0; y <= 1; y++) {
    const radius = y === 0 ? radiusBottom : radiusTop;
    const py = y === 0 ? -half : half;
    for (let x = 0; x <= radialSegs; x++) {
      const u = x / radialSegs;
      const theta = u * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = Math.cos(theta);
      const slope = (radiusBottom - radiusTop) / height;
      const normal = new Vec3(sin, slope, cos).normalize();
      mesh.addVertex(new Vec3(radius * sin, py, radius * cos), normal, new Vec2(u, y));
    }
  }
  gridIndices(mesh, radialSegs, 1, false);
  if (capped && radiusTop > 0) {
    const center = mesh.addVertex(new Vec3(0, half, 0), new Vec3(0, 1, 0), new Vec2(0.5, 0.5));
    const ringStart = radialSegs + 1;
    for (let x = 0; x < radialSegs; x++) mesh.addTriangle(center, ringStart + x + 1, ringStart + x);
  }
  if (capped && radiusBottom > 0) {
    const center = mesh.addVertex(new Vec3(0, -half, 0), new Vec3(0, -1, 0), new Vec2(0.5, 0.5));
    for (let x = 0; x < radialSegs; x++) mesh.addTriangle(center, x, x + 1);
  }
  return mesh;
}
export function createCone(radius = 1, height = 2, radialSegs = 24) {
  return createCylinder(0, radius, height, radialSegs, true);
}
export function createTorus(radius = 1, tube = 0.35, radialSegs = 32, tubularSegs = 16) {
  const mesh = new Mesh('torus');
  for (let j = 0; j <= tubularSegs; j++) {
    const v = j / tubularSegs;
    const phi = v * Math.PI * 2;
    for (let i = 0; i <= radialSegs; i++) {
      const u = i / radialSegs;
      const theta = u * Math.PI * 2;
      const cx = radius * Math.cos(theta);
      const cz = radius * Math.sin(theta);
      const px = (radius + tube * Math.cos(phi)) * Math.cos(theta);
      const py = tube * Math.sin(phi);
      const pz = (radius + tube * Math.cos(phi)) * Math.sin(theta);
      const normal = new Vec3(px - cx, py, pz - cz).normalize();
      mesh.addVertex(new Vec3(px, py, pz), normal, new Vec2(u, v));
    }
  }
  gridIndices(mesh, radialSegs, tubularSegs, false);
  return mesh;
}
export function createTerrain(size = 10, segments = 32, heightScale = 2, seedOffset = 0) {
  const mesh = new Mesh('terrain');
  const heights = [];
  for (let z = 0; z <= segments; z++) {
    heights.push([]);
    for (let x = 0; x <= segments; x++) {
      const u = x / segments;
      const v = z / segments;
      const h = fbm2(u * 5 + seedOffset, v * 5 + seedOffset * 1.7, 5);
      const edgeFalloff = Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
      heights[z].push((h - 0.5) * 2 * heightScale * edgeFalloff);
    }
  }
  for (let z = 0; z <= segments; z++) {
    for (let x = 0; x <= segments; x++) {
      const u = x / segments;
      const v = z / segments;
      const px = (u - 0.5) * size;
      const pz = (v - 0.5) * size;
      mesh.addVertex(new Vec3(px, heights[z][x], pz), new Vec3(0, 1, 0), new Vec2(u, v));
    }
  }
  gridIndices(mesh, segments, segments, true);
  mesh.computeVertexNormals();
  mesh.heightAt = (worldX, worldZ) => {
    const u = worldX / size + 0.5;
    const v = worldZ / size + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) return 0;
    const gx = u * segments;
    const gz = v * segments;
    const x0 = Math.min(segments - 1, Math.floor(gx));
    const z0 = Math.min(segments - 1, Math.floor(gz));
    const tx = gx - x0;
    const tz = gz - z0;
    const h00 = heights[z0][x0];
    const h10 = heights[z0][x0 + 1];
    const h01 = heights[z0 + 1][x0];
    const h11 = heights[z0 + 1][x0 + 1];
    const top = h00 + (h10 - h00) * tx;
    const bottom = h01 + (h11 - h01) * tx;
    return top + (bottom - top) * tz;
  };
  return mesh;
}
export function createIcosphere(radius = 1, subdivisions = 2) {
  const t = (1 + Math.sqrt(5)) / 2;
  let vertices = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => new Vec3(v[0], v[1], v[2]).normalize().scale(radius));
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < subdivisions; s++) {
    const midpointCache = new Map();
    const midpoint = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (midpointCache.has(key)) return midpointCache.get(key);
      const mid = vertices[a].add(vertices[b]).normalize().scale(radius);
      vertices.push(mid);
      const idx = vertices.length - 1;
      midpointCache.set(key, idx);
      return idx;
    };
    const next = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  const mesh = new Mesh('icosphere');
  for (const v of vertices) {
    const uv = new Vec2(0.5 + Math.atan2(v.z, v.x) / (Math.PI * 2), 0.5 - Math.asin(v.y / radius) / Math.PI);
    mesh.addVertex(v, v.normalize(), uv);
  }
  for (const [a, b, c] of faces) mesh.addTriangle(a, b, c);
  return mesh;
}
export function createCapsule(radius = 0.5, length = 1, radialSegs = 16, capSegs = 8) {
  const mesh = new Mesh('capsule');
  const rows = [];
  for (let i = 0; i <= capSegs; i++) {
    const phi = (i / capSegs) * Math.PI / 2;
    rows.push({ y: length / 2 + radius * Math.sin(phi), r: radius * Math.cos(phi), ny: Math.sin(phi) });
  }
  for (let i = capSegs; i >= 0; i--) {
    const phi = (i / capSegs) * Math.PI / 2;
    rows.push({ y: -length / 2 - radius * Math.sin(phi), r: radius * Math.cos(phi), ny: -Math.sin(phi) });
  }
  rows.forEach((row, rowIdx) => {
    for (let x = 0; x <= radialSegs; x++) {
      const u = x / radialSegs;
      const theta = u * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = Math.cos(theta);
      const radial = Math.sqrt(Math.max(0, 1 - row.ny * row.ny));
      const normal = new Vec3(sin * radial, row.ny, cos * radial).normalize();
      mesh.addVertex(new Vec3(row.r * sin, row.y, row.r * cos), normal, new Vec2(u, rowIdx / (rows.length - 1)));
    }
  });
  gridIndices(mesh, radialSegs, rows.length - 1, false);
  mesh.removeDegenerateTriangles();
  return mesh;
}
export function createDisc(radius = 1, segments = 32) {
  const mesh = new Mesh('disc');
  mesh.addVertex(new Vec3(0, 0, 0), new Vec3(0, 1, 0), new Vec2(0.5, 0.5));
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    mesh.addVertex(new Vec3(x, 0, z), new Vec3(0, 1, 0), new Vec2(0.5 + x / (2 * radius), 0.5 + z / (2 * radius)));
  }
  for (let i = 0; i < segments; i++) mesh.addTriangle(0, i + 2, i + 1);
  return mesh;
}
export function createRing(inner = 0.5, outer = 1, segments = 32) {
  const mesh = new Mesh('ring');
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    mesh.addVertex(new Vec3(cos * inner, 0, sin * inner), new Vec3(0, 1, 0), new Vec2(i / segments, 0));
    mesh.addVertex(new Vec3(cos * outer, 0, sin * outer), new Vec3(0, 1, 0), new Vec2(i / segments, 1));
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    mesh.addQuad(a, a + 2, a + 3, a + 1);
  }
  return mesh;
}
export function extrudePolygon(points2d, depth = 1) {
  const mesh = new Mesh('extruded');
  const n = points2d.length;
  const half = depth / 2;
  for (const p of points2d) mesh.addVertex(new Vec3(p.x, p.y, half), new Vec3(0, 0, 1), new Vec2(p.x, p.y));
  for (const p of points2d) mesh.addVertex(new Vec3(p.x, p.y, -half), new Vec3(0, 0, -1), new Vec2(p.x, p.y));
  for (let i = 1; i < n - 1; i++) mesh.addTriangle(0, i, i + 1);
  for (let i = 1; i < n - 1; i++) mesh.addTriangle(n, n + i + 1, n + i);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const edge = points2d[j].sub(points2d[i]);
    const normal = new Vec3(edge.y, -edge.x, 0).normalize();
    const a = mesh.addVertex(new Vec3(points2d[i].x, points2d[i].y, half), normal, new Vec2(0, 0));
    const b = mesh.addVertex(new Vec3(points2d[j].x, points2d[j].y, half), normal, new Vec2(1, 0));
    const c = mesh.addVertex(new Vec3(points2d[j].x, points2d[j].y, -half), normal, new Vec2(1, 1));
    const d = mesh.addVertex(new Vec3(points2d[i].x, points2d[i].y, -half), normal, new Vec2(0, 1));
    mesh.addQuad(a, b, c, d);
  }
  return mesh;
}
export function latheProfile(profile, segments = 24) {
  const mesh = new Mesh('lathe');
  profile.forEach((point, row) => {
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      const x = point.x * Math.sin(theta);
      const z = point.x * Math.cos(theta);
      mesh.addVertex(new Vec3(x, point.y, z), new Vec3(Math.sin(theta), 0, Math.cos(theta)), new Vec2(i / segments, row / (profile.length - 1)));
    }
  });
  gridIndices(mesh, segments, profile.length - 1, false);
  mesh.computeVertexNormals();
  return mesh;
}
export function subdivideMesh(mesh) {
  const out = new Mesh(mesh.name + '-subdiv');
  const midpointCache = new Map();
  const vertexMap = new Map();
  const copyVertex = (i) => {
    if (vertexMap.has(i)) return vertexMap.get(i);
    const idx = out.addVertex(mesh.positions[i], mesh.normals[i], mesh.uvs[i], mesh.colors[i]);
    vertexMap.set(i, idx);
    return idx;
  };
  const midpoint = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (midpointCache.has(key)) return midpointCache.get(key);
    const pos = mesh.positions[a].add(mesh.positions[b]).scale(0.5);
    const normal = mesh.normals[a].add(mesh.normals[b]).normalize();
    const uv = mesh.uvs[a].add(mesh.uvs[b]).scale(0.5);
    const idx = out.addVertex(pos, normal, uv, null);
    midpointCache.set(key, idx);
    return idx;
  };
  for (let t = 0; t < mesh.triangleCount(); t++) {
    const { a, b, c } = mesh.getTriangle(t);
    const ia = copyVertex(a);
    const ib = copyVertex(b);
    const ic = copyVertex(c);
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    out.addTriangle(ia, ab, ca);
    out.addTriangle(ib, bc, ab);
    out.addTriangle(ic, ca, bc);
    out.addTriangle(ab, bc, ca);
  }
  return out;
}
