// Mesh data structures, generators, quality metrics and refinement.
import { cross3, norm } from './linalg.mjs';

export const ELEMENT_NODE_COUNT = Object.freeze({
  truss2d: 2, truss3d: 2, beam2d: 2, beam3d: 2, rod: 2,
  tri3: 3, quad4: 4, tet4: 4, hex8: 8,
});
export class Mesh {
  constructor(name = 'mesh') {
    this.name = name;
    this.nodes = [];
    this.elements = [];
    this.nodeSets = new Map();
    this.elementSets = new Map();
    this.meta = {};
  }
  addNode(x, y = 0, z = 0) {
    const id = this.nodes.length;
    this.nodes.push({ id, x, y, z });
    return id;
  }
  addElement(type, nodes, props = {}) {
    const expected = ELEMENT_NODE_COUNT[type];
    if (expected === undefined) throw new Error(`unknown element type ${type}`);
    if (nodes.length !== expected) {
      throw new Error(`${type} needs ${expected} nodes, got ${nodes.length}`);
    }
    for (const n of nodes) {
      if (!Number.isInteger(n) || n < 0 || n >= this.nodes.length) {
        throw new Error(`element references missing node ${n}`);
      }
    }
    const id = this.elements.length;
    const el = { id, type, nodes: [...nodes], ...props };
    this.elements.push(el);
    return id;
  }
  get nodeCount() {
    return this.nodes.length;
  }
  get elementCount() {
    return this.elements.length;
  }
  node(id) {
    return this.nodes[id];
  }
  coords(id) {
    const n = this.nodes[id];
    return [n.x, n.y, n.z];
  }
  elementCoords(el) {
    return el.nodes.map((id) => this.coords(id));
  }
  defineNodeSet(name, ids) {
    this.nodeSets.set(name, [...new Set(ids)]);
    return this;
  }
  defineElementSet(name, ids) {
    this.elementSets.set(name, [...new Set(ids)]);
    return this;
  }
  nodesWhere(predicate) {
    const out = [];
    for (const n of this.nodes) if (predicate(n)) out.push(n.id);
    return out;
  }
  nodesOnPlane(axis, value, tol = 1e-9) {
    return this.nodesWhere((n) => Math.abs(n[axis] - value) <= tol);
  }
  nearestNode(x, y = 0, z = 0) {
    let best = -1;
    let bestDist = Infinity;
    for (const n of this.nodes) {
      const d = (n.x - x) ** 2 + (n.y - y) ** 2 + (n.z - z) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = n.id;
      }
    }
    return best;
  }
  boundingBox() {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const n of this.nodes) {
      const c = [n.x, n.y, n.z];
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], c[i]);
        max[i] = Math.max(max[i], c[i]);
      }
    }
    return { min, max, size: max.map((v, i) => v - min[i]) };
  }
  centroid() {
    const c = [0, 0, 0];
    for (const n of this.nodes) {
      c[0] += n.x;
      c[1] += n.y;
      c[2] += n.z;
    }
    const s = this.nodes.length || 1;
    return c.map((v) => v / s);
  }
  // Map node id -> element ids touching it.
  nodeElements() {
    const map = this.nodes.map(() => []);
    for (const el of this.elements) {
      for (const n of el.nodes) map[n].push(el.id);
    }
    return map;
  }
  orphanNodes() {
    const used = new Set();
    for (const el of this.elements) for (const n of el.nodes) used.add(n);
    return this.nodes.filter((n) => !used.has(n.id)).map((n) => n.id);
  }
  duplicateNodes(tol = 1e-12) {
    const pairs = [];
    for (let i = 0; i < this.nodes.length; i++) {
      for (let j = i + 1; j < this.nodes.length; j++) {
        const a = this.nodes[i];
        const b = this.nodes[j];
        const d2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
        if (d2 <= tol * tol) pairs.push([i, j]);
      }
    }
    return pairs;
  }
  // Merge coincident nodes, remapping element connectivity.
  mergeDuplicateNodes(tol = 1e-9) {
    const kept = [];
    const remap = new Int32Array(this.nodes.length);
    for (const n of this.nodes) {
      let found = -1;
      for (let i = 0; i < kept.length; i++) {
        const k = kept[i];
        const d2 = (n.x - k.x) ** 2 + (n.y - k.y) ** 2 + (n.z - k.z) ** 2;
        if (d2 <= tol * tol) {
          found = i;
          break;
        }
      }
      if (found === -1) {
        remap[n.id] = kept.length;
        kept.push({ id: kept.length, x: n.x, y: n.y, z: n.z });
      } else {
        remap[n.id] = found;
      }
    }
    const out = new Mesh(this.name);
    out.nodes = kept;
    for (const el of this.elements) {
      const { id, type, nodes, ...props } = el;
      out.addElement(type, nodes.map((n) => remap[n]), props);
    }
    out.meta = { ...this.meta, mergedFrom: this.nodes.length };
    return out;
  }
  translate(dx, dy = 0, dz = 0) {
    for (const n of this.nodes) {
      n.x += dx;
      n.y += dy;
      n.z += dz;
    }
    return this;
  }
  scale(sx, sy = sx, sz = sx) {
    for (const n of this.nodes) {
      n.x *= sx;
      n.y *= sy;
      n.z *= sz;
    }
    return this;
  }
  rotateZ(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    for (const n of this.nodes) {
      const x = c * n.x - s * n.y;
      const y = s * n.x + c * n.y;
      n.x = x;
      n.y = y;
    }
    return this;
  }
  clone() {
    const out = new Mesh(this.name);
    for (const n of this.nodes) out.addNode(n.x, n.y, n.z);
    for (const el of this.elements) {
      const { id, type, nodes, ...props } = el;
      out.addElement(type, [...nodes], { ...props });
    }
    for (const [k, v] of this.nodeSets) out.defineNodeSet(k, v);
    for (const [k, v] of this.elementSets) out.defineElementSet(k, v);
    out.meta = { ...this.meta };
    return out;
  }
  toJSON() {
    return {
      name: this.name,
      nodes: this.nodes.map((n) => [n.x, n.y, n.z]),
      elements: this.elements.map((el) => {
        const { id, ...rest } = el;
        return rest;
      }),
      nodeSets: Object.fromEntries(this.nodeSets),
      elementSets: Object.fromEntries(this.elementSets),
      meta: this.meta,
    };
  }
  static fromJSON(obj) {
    const mesh = new Mesh(obj.name ?? 'mesh');
    for (const [x, y, z] of obj.nodes) mesh.addNode(x, y, z ?? 0);
    for (const el of obj.elements) {
      const { type, nodes, ...props } = el;
      mesh.addElement(type, nodes, props);
    }
    for (const [k, v] of Object.entries(obj.nodeSets ?? {})) mesh.defineNodeSet(k, v);
    for (const [k, v] of Object.entries(obj.elementSets ?? {})) {
      mesh.defineElementSet(k, v);
    }
    mesh.meta = obj.meta ?? {};
    return mesh;
  }
}
// ---------- geometry helpers ----------
export function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
export function triangleArea(p) {
  const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
  return 0.5 * norm(cross3(u, v));
}
export function signedTriangleArea2d(p) {
  return 0.5 * ((p[1][0] - p[0][0]) * (p[2][1] - p[0][1])
    - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]));
}
export function tetVolume(p) {
  const a = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const b = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
  const c = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
  const cr = cross3(b, c);
  return (a[0] * cr[0] + a[1] * cr[1] + a[2] * cr[2]) / 6;
}
export function quadArea(p) {
  return triangleArea([p[0], p[1], p[2]]) + triangleArea([p[0], p[2], p[3]]);
}
export function elementMeasure(mesh, el) {
  const p = mesh.elementCoords(el);
  if (el.type === 'tri3') return triangleArea(p);
  if (el.type === 'quad4') return quadArea(p);
  if (el.type === 'tet4') return Math.abs(tetVolume(p));
  if (el.type === 'hex8') {
    // Divergence theorem over the six outward-oriented quad faces,
    // each split into two triangles: V = sum dot(a, cross(b, c)) / 6.
    const faces = [
      [0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4],
      [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5],
    ];
    let v = 0;
    for (const f of faces) {
      for (const tri of [[f[0], f[1], f[2]], [f[0], f[2], f[3]]]) {
        const [a, b, c] = tri.map((i) => p[i]);
        const cr = cross3(b, c);
        v += (a[0] * cr[0] + a[1] * cr[1] + a[2] * cr[2]) / 6;
      }
    }
    return Math.abs(v);
  }
  return distance(p[0], p[1]);
}
export function meshMeasure(mesh) {
  let total = 0;
  for (const el of mesh.elements) total += elementMeasure(mesh, el);
  return total;
}
export function edgeLengths(mesh, el) {
  const p = mesh.elementCoords(el);
  const pairs = [];
  if (el.nodes.length === 2) pairs.push([0, 1]);
  else if (el.type === 'tri3') pairs.push([0, 1], [1, 2], [2, 0]);
  else if (el.type === 'quad4') pairs.push([0, 1], [1, 2], [2, 3], [3, 0]);
  else if (el.type === 'tet4') pairs.push([0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]);
  else {
    pairs.push([0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7]);
  }
  return pairs.map(([a, b]) => distance(p[a], p[b]));
}
// Quality: 1 is ideal. Triangles use 4*sqrt(3)*A / sum(edge^2).
export function elementQuality(mesh, el) {
  const p = mesh.elementCoords(el);
  const edges = edgeLengths(mesh, el);
  const maxEdge = Math.max(...edges);
  const minEdge = Math.min(...edges);
  const aspect = minEdge > 0 ? maxEdge / minEdge : Infinity;
  let quality = 1 / aspect;
  if (el.type === 'tri3') {
    const sumSq = edges.reduce((s, e) => s + e * e, 0);
    quality = sumSq > 0 ? (4 * Math.sqrt(3) * triangleArea(p)) / sumSq : 0;
  } else if (el.type === 'tet4') {
    const v = Math.abs(tetVolume(p));
    const sumSq = edges.reduce((s, e) => s + e * e, 0);
    quality = sumSq > 0 ? (12 * Math.pow(3 * v, 2 / 3)) / sumSq : 0;
  } else if (el.type === 'quad4') {
    quality = Math.min(1, quadArea(p) / (maxEdge * maxEdge));
  }
  return { quality, aspectRatio: aspect, minEdge, maxEdge, measure: elementMeasure(mesh, el) };
}
export function meshQuality(mesh) {
  let minQ = Infinity;
  let maxAspect = 0;
  let sumQ = 0;
  let worst = -1;
  for (const el of mesh.elements) {
    const q = elementQuality(mesh, el);
    sumQ += q.quality;
    maxAspect = Math.max(maxAspect, q.aspectRatio);
    if (q.quality < minQ) {
      minQ = q.quality;
      worst = el.id;
    }
  }
  const n = mesh.elements.length || 1;
  return {
    minQuality: minQ === Infinity ? 0 : minQ,
    meanQuality: sumQ / n,
    maxAspectRatio: maxAspect,
    worstElement: worst,
    totalMeasure: meshMeasure(mesh),
    orphanNodes: mesh.orphanNodes().length,
  };
}
// Boundary edges of a 2D mesh (edges used by exactly one element).
export function boundaryEdges(mesh) {
  const counts = new Map();
  const add = (a, b, elId) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const rec = counts.get(key) ?? { a, b, count: 0, elements: [] };
    rec.count++;
    rec.elements.push(elId);
    counts.set(key, rec);
  };
  for (const el of mesh.elements) {
    if (el.type === 'tri3') {
      add(el.nodes[0], el.nodes[1], el.id);
      add(el.nodes[1], el.nodes[2], el.id);
      add(el.nodes[2], el.nodes[0], el.id);
    } else if (el.type === 'quad4') {
      for (let i = 0; i < 4; i++) add(el.nodes[i], el.nodes[(i + 1) % 4], el.id);
    }
  }
  return [...counts.values()].filter((e) => e.count === 1);
}
export function boundaryNodes(mesh) {
  const set = new Set();
  for (const e of boundaryEdges(mesh)) {
    set.add(e.a);
    set.add(e.b);
  }
  return [...set].sort((a, b) => a - b);
}
// Boundary faces of a tet mesh.
export function boundaryFaces(mesh) {
  const counts = new Map();
  const faceDefs = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]];
  for (const el of mesh.elements) {
    if (el.type !== 'tet4') continue;
    for (const f of faceDefs) {
      const nodes = f.map((i) => el.nodes[i]);
      const key = [...nodes].sort((a, b) => a - b).join('_');
      const rec = counts.get(key) ?? { nodes, count: 0, elements: [] };
      rec.count++;
      rec.elements.push(el.id);
      counts.set(key, rec);
    }
  }
  return [...counts.values()].filter((f) => f.count === 1);
}
// ---------- generators ----------
export function beamMesh(length, nElements, options = {}) {
  const mesh = new Mesh(options.name ?? 'beam');
  const type = options.type ?? 'beam2d';
  const start = options.start ?? [0, 0, 0];
  const dir = options.direction ?? [1, 0, 0];
  const dl = Math.hypot(...dir);
  const u = dir.map((v) => v / dl);
  for (let i = 0; i <= nElements; i++) {
    const t = (length * i) / nElements;
    mesh.addNode(start[0] + u[0] * t, start[1] + u[1] * t, start[2] + u[2] * t);
  }
  for (let i = 0; i < nElements; i++) {
    mesh.addElement(type, [i, i + 1], { ...(options.elementProps ?? {}) });
  }
  mesh.defineNodeSet('start', [0]);
  mesh.defineNodeSet('end', [nElements]);
  mesh.meta = { kind: 'beam', length, nElements };
  return mesh;
}
export function gradedBeamMesh(length, nElements, grading = 1.5, options = {}) {
  const mesh = new Mesh(options.name ?? 'gradedBeam');
  const type = options.type ?? 'beam2d';
  for (let i = 0; i <= nElements; i++) {
    const t = Math.pow(i / nElements, grading);
    mesh.addNode(length * t, 0, 0);
  }
  for (let i = 0; i < nElements; i++) {
    mesh.addElement(type, [i, i + 1], { ...(options.elementProps ?? {}) });
  }
  mesh.meta = { kind: 'beam', length, nElements, grading };
  return mesh;
}
export function plateMesh(width, height, nx, ny, options = {}) {
  const mesh = new Mesh(options.name ?? 'plate');
  const kind = options.element ?? 'tri';
  const x0 = options.x0 ?? 0;
  const y0 = options.y0 ?? 0;
  const id = (i, j) => j * (nx + 1) + i;
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      mesh.addNode(x0 + (width * i) / nx, y0 + (height * j) / ny, 0);
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = id(i, j);
      const b = id(i + 1, j);
      const c = id(i + 1, j + 1);
      const d = id(i, j + 1);
      if (kind === 'quad') {
        mesh.addElement('quad4', [a, b, c, d], { ...(options.elementProps ?? {}) });
      } else if ((i + j) % 2 === 0 || options.diagonal === 'ac') {
        mesh.addElement('tri3', [a, b, c], { ...(options.elementProps ?? {}) });
        mesh.addElement('tri3', [a, c, d], { ...(options.elementProps ?? {}) });
      } else {
        mesh.addElement('tri3', [a, b, d], { ...(options.elementProps ?? {}) });
        mesh.addElement('tri3', [b, c, d], { ...(options.elementProps ?? {}) });
      }
    }
  }
  mesh.defineNodeSet('left', Array.from({ length: ny + 1 }, (_, j) => id(0, j)));
  mesh.defineNodeSet('right', Array.from({ length: ny + 1 }, (_, j) => id(nx, j)));
  mesh.defineNodeSet('bottom', Array.from({ length: nx + 1 }, (_, i) => id(i, 0)));
  mesh.defineNodeSet('top', Array.from({ length: nx + 1 }, (_, i) => id(i, ny)));
  mesh.meta = { kind: 'plate', width, height, nx, ny, element: kind };
  return mesh;
}
// L-shaped plate: union of two rectangles on a structured grid.
export function lPlateMesh(size, nx, ny, options = {}) {
  const mesh = new Mesh(options.name ?? 'lPlate');
  const id = new Map();
  const getId = (i, j) => {
    const key = `${i}_${j}`;
    if (!id.has(key)) {
      id.set(key, mesh.addNode((size * i) / nx, (size * j) / ny, 0));
    }
    return id.get(key);
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const inNotch = i >= nx / 2 && j >= ny / 2;
      if (inNotch) continue;
      const a = getId(i, j);
      const b = getId(i + 1, j);
      const c = getId(i + 1, j + 1);
      const d = getId(i, j + 1);
      if ((options.element ?? 'tri') === 'quad') {
        mesh.addElement('quad4', [a, b, c, d], { ...(options.elementProps ?? {}) });
      } else {
        mesh.addElement('tri3', [a, b, c], { ...(options.elementProps ?? {}) });
        mesh.addElement('tri3', [a, c, d], { ...(options.elementProps ?? {}) });
      }
    }
  }
  mesh.meta = { kind: 'lPlate', size, nx, ny };
  return mesh;
}
// Polar disk / annulus mesh.
export function diskMesh(radius, nRadial, nAngular, options = {}) {
  const mesh = new Mesh(options.name ?? 'disk');
  const inner = options.innerRadius ?? 0;
  const cx = options.center?.[0] ?? 0;
  const cy = options.center?.[1] ?? 0;
  if (inner === 0) mesh.addNode(cx, cy, 0);
  const ringStart = [];
  const firstRing = inner === 0 ? 1 : 0;
  for (let r = firstRing; r <= nRadial; r++) {
    ringStart[r] = mesh.nodes.length;
    const rad = inner + ((radius - inner) * r) / nRadial;
    for (let a = 0; a < nAngular; a++) {
      const theta = (2 * Math.PI * a) / nAngular;
      mesh.addNode(cx + rad * Math.cos(theta), cy + rad * Math.sin(theta), 0);
    }
  }
  const nodeAt = (r, a) => ringStart[r] + ((a % nAngular) + nAngular) % nAngular;
  if (inner === 0) {
    for (let a = 0; a < nAngular; a++) {
      mesh.addElement('tri3', [0, nodeAt(1, a), nodeAt(1, a + 1)],
        { ...(options.elementProps ?? {}) });
    }
  }
  const r0 = inner === 0 ? 1 : 0;
  for (let r = r0; r < nRadial; r++) {
    for (let a = 0; a < nAngular; a++) {
      const n00 = nodeAt(r, a);
      const n01 = nodeAt(r, a + 1);
      const n11 = nodeAt(r + 1, a + 1);
      const n10 = nodeAt(r + 1, a);
      if ((options.element ?? 'tri') === 'quad') {
        mesh.addElement('quad4', [n00, n10, n11, n01], { ...(options.elementProps ?? {}) });
      } else {
        mesh.addElement('tri3', [n00, n10, n11], { ...(options.elementProps ?? {}) });
        mesh.addElement('tri3', [n00, n11, n01], { ...(options.elementProps ?? {}) });
      }
    }
  }
  mesh.meta = { kind: 'disk', radius, innerRadius: inner, nRadial, nAngular };
  return mesh;
}
// Structured box split into 6 tets per cube (or hex8 elements).
export function boxMesh(lx, ly, lz, nx, ny, nz, options = {}) {
  const mesh = new Mesh(options.name ?? 'box');
  const kind = options.element ?? 'tet';
  const id = (i, j, k) => (k * (ny + 1) + j) * (nx + 1) + i;
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        mesh.addNode((lx * i) / nx, (ly * j) / ny, (lz * k) / nz);
      }
    }
  }
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const v000 = id(i, j, k);
        const v100 = id(i + 1, j, k);
        const v110 = id(i + 1, j + 1, k);
        const v010 = id(i, j + 1, k);
        const v001 = id(i, j, k + 1);
        const v101 = id(i + 1, j, k + 1);
        const v111 = id(i + 1, j + 1, k + 1);
        const v011 = id(i, j + 1, k + 1);
        const props = { ...(options.elementProps ?? {}) };
        if (kind === 'hex') {
          mesh.addElement('hex8',
            [v000, v100, v110, v010, v001, v101, v111, v011], props);
        } else {
          // Six tets around the v000-v111 diagonal.
          const tets = [
            [v000, v100, v110, v111],
            [v000, v110, v010, v111],
            [v000, v010, v011, v111],
            [v000, v011, v001, v111],
            [v000, v001, v101, v111],
            [v000, v101, v100, v111],
          ];
          for (const t of tets) mesh.addElement('tet4', t, { ...props });
        }
      }
    }
  }
  const face = (predicate) => mesh.nodesWhere(predicate);
  mesh.defineNodeSet('xMin', face((n) => Math.abs(n.x) < 1e-12));
  mesh.defineNodeSet('xMax', face((n) => Math.abs(n.x - lx) < 1e-12));
  mesh.defineNodeSet('yMin', face((n) => Math.abs(n.y) < 1e-12));
  mesh.defineNodeSet('yMax', face((n) => Math.abs(n.y - ly) < 1e-12));
  mesh.defineNodeSet('zMin', face((n) => Math.abs(n.z) < 1e-12));
  mesh.defineNodeSet('zMax', face((n) => Math.abs(n.z - lz) < 1e-12));
  mesh.meta = { kind: 'box', lx, ly, lz, nx, ny, nz, element: kind };
  return mesh;
}
// Warren / Pratt style planar truss bridge.
export function trussBridgeMesh(span, height, nPanels, options = {}) {
  const mesh = new Mesh(options.name ?? 'trussBridge');
  const type = options.type ?? 'truss2d';
  const bottom = [];
  const top = [];
  for (let i = 0; i <= nPanels; i++) {
    bottom.push(mesh.addNode((span * i) / nPanels, 0, 0));
  }
  for (let i = 0; i <= nPanels; i++) {
    top.push(mesh.addNode((span * i) / nPanels, height, 0));
  }
  const props = { ...(options.elementProps ?? {}) };
  for (let i = 0; i < nPanels; i++) {
    mesh.addElement(type, [bottom[i], bottom[i + 1]], { ...props, chord: 'bottom' });
    mesh.addElement(type, [top[i], top[i + 1]], { ...props, chord: 'top' });
    mesh.addElement(type, [bottom[i], top[i]], { ...props, chord: 'vertical' });
    if (i % 2 === 0) {
      mesh.addElement(type, [bottom[i], top[i + 1]], { ...props, chord: 'diagonal' });
    } else {
      mesh.addElement(type, [top[i], bottom[i + 1]], { ...props, chord: 'diagonal' });
    }
  }
  mesh.addElement(type, [bottom[nPanels], top[nPanels]], { ...props, chord: 'vertical' });
  mesh.defineNodeSet('supports', [bottom[0], bottom[nPanels]]);
  mesh.defineNodeSet('deck', bottom);
  mesh.meta = { kind: 'trussBridge', span, height, nPanels };
  return mesh;
}
// Rectangular frame (portal) of beam elements.
export function portalFrameMesh(width, height, nPerMember, options = {}) {
  const mesh = new Mesh(options.name ?? 'portalFrame');
  const type = options.type ?? 'beam2d';
  const props = { ...(options.elementProps ?? {}) };
  const leftBase = mesh.addNode(0, 0, 0);
  let prev = leftBase;
  const leftTopIndex = nPerMember;
  for (let i = 1; i <= nPerMember; i++) {
    const id = mesh.addNode(0, (height * i) / nPerMember, 0);
    mesh.addElement(type, [prev, id], { ...props, member: 'leftColumn' });
    prev = id;
  }
  for (let i = 1; i <= nPerMember; i++) {
    const id = mesh.addNode((width * i) / nPerMember, height, 0);
    mesh.addElement(type, [prev, id], { ...props, member: 'beam' });
    prev = id;
  }
  for (let i = 1; i <= nPerMember; i++) {
    const id = mesh.addNode(width, height - (height * i) / nPerMember, 0);
    mesh.addElement(type, [prev, id], { ...props, member: 'rightColumn' });
    prev = id;
  }
  mesh.defineNodeSet('bases', [leftBase, prev]);
  mesh.defineNodeSet('leftTop', [leftTopIndex]);
  mesh.meta = { kind: 'portalFrame', width, height, nPerMember };
  return mesh;
}
// Extrude a 2D tri mesh into tet layers (each prism -> 3 tets).
export function extrudeTriMesh(mesh2d, depth, nLayers, options = {}) {
  const mesh = new Mesh(options.name ?? `${mesh2d.name}Extruded`);
  const n2 = mesh2d.nodes.length;
  for (let layer = 0; layer <= nLayers; layer++) {
    const z = (depth * layer) / nLayers;
    for (const n of mesh2d.nodes) mesh.addNode(n.x, n.y, z);
  }
  for (let layer = 0; layer < nLayers; layer++) {
    const b = layer * n2;
    const t = (layer + 1) * n2;
    for (const el of mesh2d.elements) {
      if (el.type !== 'tri3') continue;
      const [a, bb, c] = el.nodes;
      const props = { ...(options.elementProps ?? {}) };
      mesh.addElement('tet4', [b + a, b + bb, b + c, t + c], { ...props });
      mesh.addElement('tet4', [b + a, b + bb, t + bb, t + c], { ...props });
      mesh.addElement('tet4', [b + a, t + a, t + bb, t + c], { ...props });
    }
  }
  mesh.meta = { kind: 'extruded', depth, nLayers, source: mesh2d.name };
  return mesh;
}
// ---------- refinement ----------
// Uniform 1-to-4 refinement of a triangle mesh (conforming midpoints).
export function refineTriMesh(mesh) {
  const out = new Mesh(`${mesh.name}Refined`);
  for (const n of mesh.nodes) out.addNode(n.x, n.y, n.z);
  const midCache = new Map();
  const midpoint = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!midCache.has(key)) {
      const na = mesh.nodes[a];
      const nb = mesh.nodes[b];
      midCache.set(key, out.addNode(
        0.5 * (na.x + nb.x), 0.5 * (na.y + nb.y), 0.5 * (na.z + nb.z)));
    }
    return midCache.get(key);
  };
  for (const el of mesh.elements) {
    if (el.type !== 'tri3') throw new Error('refineTriMesh needs tri3 elements');
    const [a, b, c] = el.nodes;
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    const { id, type, nodes, ...props } = el;
    out.addElement('tri3', [a, ab, ca], { ...props });
    out.addElement('tri3', [ab, b, bc], { ...props });
    out.addElement('tri3', [ca, bc, c], { ...props });
    out.addElement('tri3', [ab, bc, ca], { ...props });
  }
  out.meta = { ...mesh.meta, refinedFrom: mesh.elements.length };
  return out;
}
// Uniform 1-to-4 refinement of a quad mesh.
export function refineQuadMesh(mesh) {
  const out = new Mesh(`${mesh.name}Refined`);
  for (const n of mesh.nodes) out.addNode(n.x, n.y, n.z);
  const midCache = new Map();
  const midpoint = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!midCache.has(key)) {
      const na = mesh.nodes[a];
      const nb = mesh.nodes[b];
      midCache.set(key, out.addNode(
        0.5 * (na.x + nb.x), 0.5 * (na.y + nb.y), 0.5 * (na.z + nb.z)));
    }
    return midCache.get(key);
  };
  for (const el of mesh.elements) {
    if (el.type !== 'quad4') throw new Error('refineQuadMesh needs quad4 elements');
    const [a, b, c, d] = el.nodes;
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const cd = midpoint(c, d);
    const da = midpoint(d, a);
    const center = out.addNode(
      0.25 * (mesh.nodes[a].x + mesh.nodes[b].x + mesh.nodes[c].x + mesh.nodes[d].x),
      0.25 * (mesh.nodes[a].y + mesh.nodes[b].y + mesh.nodes[c].y + mesh.nodes[d].y),
      0.25 * (mesh.nodes[a].z + mesh.nodes[b].z + mesh.nodes[c].z + mesh.nodes[d].z));
    const { id, type, nodes, ...props } = el;
    out.addElement('quad4', [a, ab, center, da], { ...props });
    out.addElement('quad4', [ab, b, bc, center], { ...props });
    out.addElement('quad4', [center, bc, c, cd], { ...props });
    out.addElement('quad4', [da, center, cd, d], { ...props });
  }
  out.meta = { ...mesh.meta, refinedFrom: mesh.elements.length };
  return out;
}
// Split every 2-node element in half.
export function refineLineMesh(mesh) {
  const out = new Mesh(`${mesh.name}Refined`);
  for (const n of mesh.nodes) out.addNode(n.x, n.y, n.z);
  for (const el of mesh.elements) {
    if (el.nodes.length !== 2) throw new Error('refineLineMesh needs 2-node elements');
    const [a, b] = el.nodes;
    const na = mesh.nodes[a];
    const nb = mesh.nodes[b];
    const mid = out.addNode(
      0.5 * (na.x + nb.x), 0.5 * (na.y + nb.y), 0.5 * (na.z + nb.z));
    const { id, type, nodes, ...props } = el;
    out.addElement(type, [a, mid], { ...props });
    out.addElement(type, [mid, b], { ...props });
  }
  out.meta = { ...mesh.meta, refinedFrom: mesh.elements.length };
  return out;
}
// Red refinement of tets: 4 corner tets + central octahedron split in 4.
export function refineTetMesh(mesh) {
  const out = new Mesh(`${mesh.name}Refined`);
  for (const n of mesh.nodes) out.addNode(n.x, n.y, n.z);
  const midCache = new Map();
  const midpoint = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!midCache.has(key)) {
      const na = mesh.nodes[a];
      const nb = mesh.nodes[b];
      midCache.set(key, out.addNode(
        0.5 * (na.x + nb.x), 0.5 * (na.y + nb.y), 0.5 * (na.z + nb.z)));
    }
    return midCache.get(key);
  };
  for (const el of mesh.elements) {
    if (el.type !== 'tet4') throw new Error('refineTetMesh needs tet4 elements');
    const [a, b, c, d] = el.nodes;
    const ab = midpoint(a, b);
    const ac = midpoint(a, c);
    const ad = midpoint(a, d);
    const bc = midpoint(b, c);
    const bd = midpoint(b, d);
    const cd = midpoint(c, d);
    const { id, type, nodes, ...props } = el;
    out.addElement('tet4', [a, ab, ac, ad], { ...props });
    out.addElement('tet4', [ab, b, bc, bd], { ...props });
    out.addElement('tet4', [ac, bc, c, cd], { ...props });
    out.addElement('tet4', [ad, bd, cd, d], { ...props });
    // Octahedron vertices ab, ac, ad, bc, bd, cd; diagonal ad-bc.
    out.addElement('tet4', [ad, bc, ab, ac], { ...props });
    out.addElement('tet4', [ad, bc, ac, cd], { ...props });
    out.addElement('tet4', [ad, bc, cd, bd], { ...props });
    out.addElement('tet4', [ad, bc, bd, ab], { ...props });
  }
  out.meta = { ...mesh.meta, refinedFrom: mesh.elements.length };
  return out;
}
// Refine only elements flagged by a predicate, via uniform refinement of
// flagged triangles and longest-edge bisection fallback is avoided by
// refining the whole mesh when any element is flagged (documented behavior:
// returns mesh plus the set that motivated refinement). For graded meshes
// use repeated structured regeneration instead.
export function refineMesh(mesh, levels = 1) {
  let current = mesh;
  for (let i = 0; i < levels; i++) {
    const type = current.elements[0]?.type;
    if (type === 'tri3') current = refineTriMesh(current);
    else if (type === 'quad4') current = refineQuadMesh(current);
    else if (type === 'tet4') current = refineTetMesh(current);
    else if (current.elements[0]?.nodes.length === 2) current = refineLineMesh(current);
    else throw new Error(`cannot refine element type ${type}`);
  }
  return current;
}
// Adaptive loop helper: mark elements whose error indicator exceeds a
// fraction of the maximum (Doerfler-style marking).
export function markElements(indicators, theta = 0.5) {
  const max = Math.max(...indicators, 0);
  const marked = [];
  for (let i = 0; i < indicators.length; i++) {
    if (indicators[i] >= theta * max && indicators[i] > 0) marked.push(i);
  }
  return marked;
}
export function meshSummary(mesh) {
  const byType = {};
  for (const el of mesh.elements) byType[el.type] = (byType[el.type] ?? 0) + 1;
  const quality = meshQuality(mesh);
  return {
    name: mesh.name,
    nodes: mesh.nodes.length,
    elements: mesh.elements.length,
    byType,
    boundingBox: mesh.boundingBox(),
    totalMeasure: quality.totalMeasure,
    minQuality: quality.minQuality,
    meanQuality: quality.meanQuality,
    maxAspectRatio: quality.maxAspectRatio,
  };
}
