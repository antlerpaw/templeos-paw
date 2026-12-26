import { Vec3, PI, TAU } from './vec.mjs';
import { Triangle } from './primitives.mjs';
import { BVH } from './bvh.mjs';
export class Mesh {
  constructor(vertices, indices, opts = {}) {
    this.vertices = vertices.map((v) => Vec3.of(v));
    this.indices = [...indices];
    this.normals = opts.normals ? opts.normals.map((n) => Vec3.of(n).normalized()) : null;
    this.uvs = opts.uvs || null;
    this.name = opts.name || 'mesh';
    if (!this.normals && opts.computeNormals !== false) this.computeVertexNormals();
  }
  triangleCount() { return Math.floor(this.indices.length / 3); }
  computeVertexNormals() {
    const normals = this.vertices.map(() => Vec3.zero());
    for (let i = 0; i + 2 < this.indices.length; i += 3) {
      const [a, b, c] = [this.indices[i], this.indices[i + 1], this.indices[i + 2]];
      const e1 = this.vertices[b].sub(this.vertices[a]);
      const e2 = this.vertices[c].sub(this.vertices[a]);
      const n = e1.cross(e2);
      normals[a] = normals[a].add(n); normals[b] = normals[b].add(n); normals[c] = normals[c].add(n);
    }
    this.normals = normals.map((n) => n.lengthSquared() > 0 ? n.normalized() : new Vec3(0, 1, 0));
    return this;
  }
  faceNormal(triIndex) {
    const [a, b, c] = this.indices.slice(triIndex * 3, triIndex * 3 + 3);
    return this.vertices[b].sub(this.vertices[a]).cross(this.vertices[c].sub(this.vertices[a])).normalized();
  }
  surfaceArea() {
    let area = 0;
    for (let i = 0; i + 2 < this.indices.length; i += 3) {
      const [a, b, c] = [this.indices[i], this.indices[i + 1], this.indices[i + 2]];
      area += this.vertices[b].sub(this.vertices[a]).cross(this.vertices[c].sub(this.vertices[a])).length() / 2;
    }
    return area;
  }
  bounds() {
    let mn = this.vertices[0].clone(), mx = this.vertices[0].clone();
    for (const v of this.vertices) { mn = mn.componentMin(v); mx = mx.componentMax(v); }
    return { min: mn, max: mx, center: mn.add(mx).scale(0.5), size: mx.sub(mn) };
  }
  transform(matrix, translation = Vec3.zero()) {
    this.vertices = this.vertices.map((v) => matrix.transform(v).add(translation));
    if (this.normals) {
      const nm = matrix.inverse().transpose();
      this.normals = this.normals.map((n) => nm.transform(n).normalized());
    }
    return this;
  }
  translate(offset) { const o = Vec3.of(offset); this.vertices = this.vertices.map((v) => v.add(o)); return this; }
  scale(s) {
    const sv = Vec3.of(s);
    this.vertices = this.vertices.map((v) => v.mul(sv));
    this.computeVertexNormals();
    return this;
  }
  toTriangles(material, opts = {}) {
    const tris = [];
    for (let i = 0; i + 2 < this.indices.length; i += 3) {
      const [a, b, c] = [this.indices[i], this.indices[i + 1], this.indices[i + 2]];
      tris.push(new Triangle(this.vertices[a], this.vertices[b], this.vertices[c], material, {
        normals: opts.smooth !== false && this.normals ? [this.normals[a], this.normals[b], this.normals[c]] : null,
        uvs: this.uvs ? [this.uvs[a], this.uvs[b], this.uvs[c]] : null,
        doubleSided: opts.doubleSided ?? true, name: this.name,
      }));
    }
    return tris;
  }
  toPrimitive(material, opts = {}) {
    const prim = new BVH(this.toTriangles(material, opts));
    prim.material = material; prim.name = this.name;
    prim.isLight = () => !!(material && material.isEmissive && material.isEmissive());
    return prim;
  }
  merge(other) {
    const offset = this.vertices.length;
    return new Mesh(
      [...this.vertices, ...other.vertices],
      [...this.indices, ...other.indices.map((i) => i + offset)],
      { name: `${this.name}+${other.name}` },
    );
  }
}
export function parseOBJ(text) {
  const vertices = [], normals = [], uvs = [], indices = [], normalIndices = [], uvIndices = [];
  const faceVerts = [];
  for (const rawLine of String(text).split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const kind = parts[0];
    if (kind === 'v') vertices.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
    else if (kind === 'vn') normals.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
    else if (kind === 'vt') uvs.push([parseFloat(parts[1]), parseFloat(parts[2])]);
    else if (kind === 'f') {
      const corners = parts.slice(1).map((token) => {
        const seg = token.split('/');
        const resolve = (s, count) => { const n = parseInt(s, 10); return n < 0 ? count + n : n - 1; };
        return {
          v: resolve(seg[0], vertices.length),
          vt: seg[1] ? resolve(seg[1], uvs.length) : -1,
          vn: seg[2] ? resolve(seg[2], normals.length) : -1,
        };
      });
      for (let i = 1; i + 1 < corners.length; i++) {
        for (const corner of [corners[0], corners[i], corners[i + 1]]) {
          indices.push(corner.v); normalIndices.push(corner.vn); uvIndices.push(corner.vt);
          faceVerts.push(corner);
        }
      }
    }
  }
  const mesh = new Mesh(vertices, indices, { computeNormals: false });
  if (normals.length && normalIndices.every((i) => i >= 0)) {
    const perVertex = vertices.map(() => null);
    indices.forEach((vi, k) => { perVertex[vi] = normals[normalIndices[k]]; });
    if (perVertex.every(Boolean)) mesh.normals = perVertex.map((n) => Vec3.of(n).normalized());
    else mesh.computeVertexNormals();
  } else mesh.computeVertexNormals();
  if (uvs.length && uvIndices.every((i) => i >= 0)) {
    const perVertex = vertices.map(() => [0, 0]);
    indices.forEach((vi, k) => { perVertex[vi] = uvs[uvIndices[k]]; });
    mesh.uvs = perVertex;
  }
  return mesh;
}
export function meshToOBJ(mesh) {
  let out = `# ${mesh.name}\n`;
  for (const v of mesh.vertices) out += `v ${v.x} ${v.y} ${v.z}\n`;
  if (mesh.uvs) for (const uv of mesh.uvs) out += `vt ${uv[0]} ${uv[1]}\n`;
  if (mesh.normals) for (const n of mesh.normals) out += `vn ${n.x} ${n.y} ${n.z}\n`;
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const f = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]].map((idx) => {
      const one = idx + 1;
      if (mesh.uvs && mesh.normals) return `${one}/${one}/${one}`;
      if (mesh.normals) return `${one}//${one}`;
      return `${one}`;
    });
    out += `f ${f.join(' ')}\n`;
  }
  return out;
}
export function uvSphereMesh(radius = 1, widthSegs = 24, heightSegs = 16, center = [0, 0, 0]) {
  const vertices = [], uvs = [], indices = [];
  const c = Vec3.of(center);
  for (let y = 0; y <= heightSegs; y++) {
    const v = y / heightSegs, theta = v * PI;
    for (let x = 0; x <= widthSegs; x++) {
      const u = x / widthSegs, phi = u * TAU;
      vertices.push(c.add(new Vec3(-radius * Math.cos(phi) * Math.sin(theta), radius * Math.cos(theta), radius * Math.sin(phi) * Math.sin(theta))));
      uvs.push([u, 1 - v]);
    }
  }
  for (let y = 0; y < heightSegs; y++) for (let x = 0; x < widthSegs; x++) {
    const a = y * (widthSegs + 1) + x, b = a + widthSegs + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return new Mesh(vertices, indices, { uvs, name: 'uv-sphere' });
}
export function cubeMesh(size = 1, center = [0, 0, 0]) {
  const s = size / 2, c = Vec3.of(center);
  const corners = [[-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s], [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s]].map((p) => c.add(Vec3.of(p)));
  const faces = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  const vertices = [], indices = [];
  for (const face of faces) {
    const base = vertices.length;
    for (const idx of face) vertices.push(corners[idx]);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return new Mesh(vertices, indices, { name: 'cube' });
}
export function planeGridMesh(width = 2, depth = 2, segX = 8, segZ = 8, heightFn = null) {
  const vertices = [], uvs = [], indices = [];
  for (let z = 0; z <= segZ; z++) for (let x = 0; x <= segX; x++) {
    const u = x / segX, v = z / segZ;
    const px = (u - 0.5) * width, pz = (v - 0.5) * depth;
    vertices.push(new Vec3(px, heightFn ? heightFn(px, pz, u, v) : 0, pz));
    uvs.push([u, v]);
  }
  for (let z = 0; z < segZ; z++) for (let x = 0; x < segX; x++) {
    const a = z * (segX + 1) + x, b = a + segX + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return new Mesh(vertices, indices, { uvs, name: 'plane-grid' });
}
export function torusMesh(majorRadius = 1, minorRadius = 0.35, radialSegs = 32, tubularSegs = 16, center = [0, 0, 0]) {
  const vertices = [], uvs = [], indices = [], c = Vec3.of(center);
  for (let i = 0; i <= radialSegs; i++) {
    const u = i / radialSegs * TAU;
    for (let j = 0; j <= tubularSegs; j++) {
      const v = j / tubularSegs * TAU;
      const x = (majorRadius + minorRadius * Math.cos(v)) * Math.cos(u);
      const y = minorRadius * Math.sin(v);
      const z = (majorRadius + minorRadius * Math.cos(v)) * Math.sin(u);
      vertices.push(c.add(new Vec3(x, y, z)));
      uvs.push([i / radialSegs, j / tubularSegs]);
    }
  }
  for (let i = 0; i < radialSegs; i++) for (let j = 0; j < tubularSegs; j++) {
    const a = i * (tubularSegs + 1) + j, b = a + tubularSegs + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return new Mesh(vertices, indices, { uvs, name: 'torus' });
}
export function icosphereMesh(radius = 1, subdivisions = 2, center = [0, 0, 0]) {
  const t = (1 + Math.sqrt(5)) / 2;
  let vertices = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((v) => Vec3.of(v).normalized().scale(radius));
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let s = 0; s < subdivisions; s++) {
    const cache = new Map();
    const midpoint = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (cache.has(key)) return cache.get(key);
      const mid = vertices[a].add(vertices[b]).normalized().scale(radius);
      vertices.push(mid);
      cache.set(key, vertices.length - 1);
      return vertices.length - 1;
    };
    const next = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  const c = Vec3.of(center);
  return new Mesh(vertices.map((v) => v.add(c)), faces.flat(), { name: 'icosphere' });
}
