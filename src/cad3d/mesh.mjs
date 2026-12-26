import { Vec3, EPS, triangleArea } from './vec.mjs';
export class Mesh {
  constructor(vertices = [], faces = [], name = '') {
    this.vertices = vertices;
    this.faces = faces;
    this.name = name;
  }
  static empty(name = '') {
    return new Mesh([], [], name);
  }
  clone() {
    return new Mesh(
      this.vertices.map((v) => v.clone()),
      this.faces.map((f) => [...f]),
      this.name,
    );
  }
  vertexCount() {
    return this.vertices.length;
  }
  faceCount() {
    return this.faces.length;
  }
  addVertex(v) {
    this.vertices.push(v.clone ? v.clone() : Vec3.fromArray(v));
    return this.vertices.length - 1;
  }
  addFace(a, b, c) {
    this.faces.push([a, b, c]);
    return this.faces.length - 1;
  }
  addQuad(a, b, c, d) {
    this.addFace(a, b, c);
    this.addFace(a, c, d);
  }
  faceVertices(face) {
    return [this.vertices[face[0]], this.vertices[face[1]], this.vertices[face[2]]];
  }
  faceNormal(face) {
    const [a, b, c] = this.faceVertices(face);
    return b.sub(a).cross(c.sub(a)).normalize();
  }
  faceArea(face) {
    const [a, b, c] = this.faceVertices(face);
    return triangleArea(a, b, c);
  }
  faceCentroid(face) {
    const [a, b, c] = this.faceVertices(face);
    return a.add(b).add(c).scale(1 / 3);
  }
  surfaceArea() {
    let total = 0;
    for (const f of this.faces) total += this.faceArea(f);
    return total;
  }
  signedVolume() {
    let total = 0;
    for (const f of this.faces) {
      const [a, b, c] = this.faceVertices(f);
      total += a.dot(b.cross(c)) / 6;
    }
    return total;
  }
  volume() {
    return Math.abs(this.signedVolume());
  }
  centroid() {
    let vol = 0;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const f of this.faces) {
      const [a, b, c] = this.faceVertices(f);
      const v = a.dot(b.cross(c)) / 6;
      vol += v;
      cx += (v * (a.x + b.x + c.x)) / 4;
      cy += (v * (a.y + b.y + c.y)) / 4;
      cz += (v * (a.z + b.z + c.z)) / 4;
    }
    if (Math.abs(vol) < EPS) {
      if (this.vertices.length === 0) return Vec3.zero();
      let s = Vec3.zero();
      for (const v of this.vertices) s = s.add(v);
      return s.scale(1 / this.vertices.length);
    }
    return new Vec3(cx / vol, cy / vol, cz / vol);
  }
  vertexNormals() {
    const normals = this.vertices.map(() => Vec3.zero());
    for (const f of this.faces) {
      const [a, b, c] = this.faceVertices(f);
      const n = b.sub(a).cross(c.sub(a));
      for (const idx of f) normals[idx] = normals[idx].add(n);
    }
    return normals.map((n) => n.normalize());
  }
  faceNormals() {
    return this.faces.map((f) => this.faceNormal(f));
  }
  bounds() {
    if (this.vertices.length === 0) {
      return { min: Vec3.zero(), max: Vec3.zero(), size: Vec3.zero(), center: Vec3.zero() };
    }
    let min = this.vertices[0].clone();
    let max = this.vertices[0].clone();
    for (const v of this.vertices) {
      min = min.componentMin(v);
      max = max.componentMax(v);
    }
    return { min, max, size: max.sub(min), center: min.add(max).scale(0.5) };
  }
  transformed(mat) {
    const flip = mat.determinant() < 0;
    const verts = this.vertices.map((v) => mat.transformPoint(v));
    const faces = this.faces.map((f) => (flip ? [f[0], f[2], f[1]] : [...f]));
    return new Mesh(verts, faces, this.name);
  }
  translated(dx, dy, dz) {
    return new Mesh(
      this.vertices.map((v) => new Vec3(v.x + dx, v.y + dy, v.z + dz)),
      this.faces.map((f) => [...f]),
      this.name,
    );
  }
  scaled(sx, sy, sz) {
    const flip = sx * sy * sz < 0;
    return new Mesh(
      this.vertices.map((v) => new Vec3(v.x * sx, v.y * sy, v.z * sz)),
      this.faces.map((f) => (flip ? [f[0], f[2], f[1]] : [...f])),
      this.name,
    );
  }
  flipped() {
    return new Mesh(
      this.vertices.map((v) => v.clone()),
      this.faces.map((f) => [f[0], f[2], f[1]]),
      this.name,
    );
  }
  ensureOutward() {
    if (this.signedVolume() < 0) return this.flipped();
    return this.clone();
  }
  merge(other) {
    const offset = this.vertices.length;
    const verts = [...this.vertices.map((v) => v.clone()), ...other.vertices.map((v) => v.clone())];
    const faces = [
      ...this.faces.map((f) => [...f]),
      ...other.faces.map((f) => [f[0] + offset, f[1] + offset, f[2] + offset]),
    ];
    return new Mesh(verts, faces, this.name);
  }
  static mergeAll(meshes, name = '') {
    let result = Mesh.empty(name);
    for (const m of meshes) result = result.merge(m);
    result.name = name;
    return result;
  }
  weld(tolerance = 1e-9) {
    const map = new Map();
    const verts = [];
    const remap = new Array(this.vertices.length);
    const inv = tolerance > 0 ? 1 / tolerance : 1e9;
    for (let i = 0; i < this.vertices.length; i++) {
      const v = this.vertices[i];
      const key = `${Math.round(v.x * inv)},${Math.round(v.y * inv)},${Math.round(v.z * inv)}`;
      if (map.has(key)) {
        remap[i] = map.get(key);
      } else {
        remap[i] = verts.length;
        map.set(key, verts.length);
        verts.push(v.clone());
      }
    }
    const faces = [];
    for (const f of this.faces) {
      const nf = [remap[f[0]], remap[f[1]], remap[f[2]]];
      if (nf[0] !== nf[1] && nf[1] !== nf[2] && nf[0] !== nf[2]) faces.push(nf);
    }
    return new Mesh(verts, faces, this.name);
  }
  removeDegenerate(minArea = 1e-14) {
    const faces = this.faces.filter((f) => this.faceArea(f) > minArea);
    return new Mesh(this.vertices.map((v) => v.clone()), faces, this.name);
  }
  edgeMap() {
    const map = new Map();
    const add = (a, b, faceIdx) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (!map.has(key)) map.set(key, { a: Math.min(a, b), b: Math.max(a, b), faces: [], directed: [] });
      const entry = map.get(key);
      entry.faces.push(faceIdx);
      entry.directed.push([a, b]);
    };
    this.faces.forEach((f, i) => {
      add(f[0], f[1], i);
      add(f[1], f[2], i);
      add(f[2], f[0], i);
    });
    return map;
  }
  edges() {
    return [...this.edgeMap().values()].map((e) => [e.a, e.b]);
  }
  isWatertight() {
    if (this.faces.length === 0) return false;
    for (const e of this.edgeMap().values()) {
      if (e.faces.length !== 2) return false;
    }
    return true;
  }
  boundaryEdges() {
    const out = [];
    for (const e of this.edgeMap().values()) {
      if (e.faces.length === 1) out.push([e.a, e.b]);
    }
    return out;
  }
  eulerCharacteristic() {
    const welded = this.weld(1e-9);
    return welded.vertices.length - welded.edges().length + welded.faces.length;
  }
  inertiaTensor(density = 1) {
    let ixx = 0;
    let iyy = 0;
    let izz = 0;
    let ixy = 0;
    let ixz = 0;
    let iyz = 0;
    for (const f of this.faces) {
      const [a, b, c] = this.faceVertices(f);
      const v = a.dot(b.cross(c)) / 6;
      const verts = [a, b, c];
      let sxx = 0;
      let syy = 0;
      let szz = 0;
      let sxy = 0;
      let sxz = 0;
      let syz = 0;
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          const w = i === j ? 2 : 1;
          sxx += w * verts[i].x * verts[j].x;
          syy += w * verts[i].y * verts[j].y;
          szz += w * verts[i].z * verts[j].z;
          sxy += w * verts[i].x * verts[j].y;
          sxz += w * verts[i].x * verts[j].z;
          syz += w * verts[i].y * verts[j].z;
        }
      }
      const k = (density * v) / 10;
      ixx += k * (syy + szz);
      iyy += k * (sxx + szz);
      izz += k * (sxx + syy);
      ixy -= k * sxy;
      ixz -= k * sxz;
      iyz -= k * syz;
    }
    return { ixx, iyy, izz, ixy, ixz, iyz };
  }
  massProperties(density = 1) {
    const volume = this.volume();
    return {
      volume,
      area: this.surfaceArea(),
      centroid: this.centroid(),
      mass: volume * density,
      inertia: this.inertiaTensor(density),
      bounds: this.bounds(),
    };
  }
  subdivide() {
    const verts = this.vertices.map((v) => v.clone());
    const cache = new Map();
    const midpoint = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (cache.has(key)) return cache.get(key);
      const mid = verts[a].add(verts[b]).scale(0.5);
      verts.push(mid);
      cache.set(key, verts.length - 1);
      return verts.length - 1;
    };
    const faces = [];
    for (const f of this.faces) {
      const ab = midpoint(f[0], f[1]);
      const bc = midpoint(f[1], f[2]);
      const ca = midpoint(f[2], f[0]);
      faces.push([f[0], ab, ca], [ab, f[1], bc], [ca, bc, f[2]], [ab, bc, ca]);
    }
    return new Mesh(verts, faces, this.name);
  }
  smooth(iterations = 1, lambda = 0.5, preserveVolume = false) {
    let current = this.clone();
    const targetVolume = this.volume();
    for (let iter = 0; iter < iterations; iter++) {
      const neighbors = current.vertices.map(() => new Set());
      for (const e of current.edges()) {
        neighbors[e[0]].add(e[1]);
        neighbors[e[1]].add(e[0]);
      }
      const moved = current.vertices.map((v, i) => {
        if (neighbors[i].size === 0) return v.clone();
        let avg = Vec3.zero();
        for (const n of neighbors[i]) avg = avg.add(current.vertices[n]);
        avg = avg.scale(1 / neighbors[i].size);
        return v.lerpTo(avg, lambda);
      });
      current = new Mesh(moved, current.faces.map((f) => [...f]), current.name);
    }
    if (preserveVolume && current.volume() > EPS) {
      const s = Math.cbrt(targetVolume / current.volume());
      const c = current.centroid();
      current = new Mesh(
        current.vertices.map((v) => c.add(v.sub(c).scale(s))),
        current.faces,
        current.name,
      );
    }
    return current;
  }
  validate() {
    const problems = [];
    const n = this.vertices.length;
    this.faces.forEach((f, i) => {
      for (const idx of f) {
        if (idx < 0 || idx >= n) problems.push(`face ${i} index ${idx} out of range`);
      }
      if (f[0] === f[1] || f[1] === f[2] || f[0] === f[2]) problems.push(`face ${i} repeated vertex`);
    });
    this.vertices.forEach((v, i) => {
      if (!v.isFinite()) problems.push(`vertex ${i} not finite`);
    });
    return { ok: problems.length === 0, problems };
  }
  toJSON() {
    return {
      name: this.name,
      vertices: this.vertices.map((v) => v.toArray()),
      faces: this.faces.map((f) => [...f]),
    };
  }
  static fromJSON(data) {
    return new Mesh(
      data.vertices.map((v) => Vec3.fromArray(v)),
      data.faces.map((f) => [...f]),
      data.name ?? '',
    );
  }
}
export function rayTriangleIntersect(origin, dir, a, b, c) {
  const e1 = b.sub(a);
  const e2 = c.sub(a);
  const p = dir.cross(e2);
  const det = e1.dot(p);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const tvec = origin.sub(a);
  const u = tvec.dot(p) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const q = tvec.cross(e1);
  const v = dir.dot(q) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return null;
  const t = e2.dot(q) * inv;
  if (t < 1e-9) return null;
  return { t, u, v, point: origin.add(dir.scale(t)) };
}
export function pointInMesh(mesh, point) {
  const dir = new Vec3(1, 0.3713906763541037, 0.529919264233205);
  let crossings = 0;
  for (const f of mesh.faces) {
    const [a, b, c] = mesh.faceVertices(f);
    if (rayTriangleIntersect(point, dir, a, b, c)) crossings++;
  }
  return crossings % 2 === 1;
}
export function meshRaycast(mesh, origin, dir) {
  let best = null;
  mesh.faces.forEach((f, i) => {
    const [a, b, c] = mesh.faceVertices(f);
    const hit = rayTriangleIntersect(origin, dir, a, b, c);
    if (hit && (!best || hit.t < best.t)) {
      best = { ...hit, faceIndex: i, normal: mesh.faceNormal(f) };
    }
  });
  return best;
}
