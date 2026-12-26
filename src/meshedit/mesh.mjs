// mesh.mjs - indexed polygon mesh + half-edge structure.
// A Mesh is the editor's working representation:
//   positions : [[x,y,z], ...]
//   faces     : [[i,j,k,...], ...]   polygons, CCW seen from outside
//   faceUVs   : [[[u,v],...], ...] | null   per-corner UVs
//   groups    : [name per face] | null
// Operations in ops.mjs / sculpt.mjs etc. return new Mesh objects
// (clone-on-write) so undo stacks can hold onto old ones safely.
import {
  add, sub, scale, cross, dot, length, normalize, centroidOf,
  triangleArea, tetraVolume, minVec, maxVec, hashPoint, EPS,
} from './vec.mjs';

export class Mesh {
  constructor(positions = [], faces = [], opts = {}) {
    this.positions = positions.map((p) => [p[0], p[1], p[2]]);
    this.faces = faces.map((f) => [...f]);
    this.faceUVs = opts.faceUVs
      ? opts.faceUVs.map((f) => f.map((uv) => [uv[0], uv[1]]))
      : null;
    this.groups = opts.groups ? [...opts.groups] : null;
    this.name = opts.name || 'mesh';
  }
  get vertexCount() { return this.positions.length; }
  get faceCount() { return this.faces.length; }
  clone() {
    return new Mesh(this.positions, this.faces, {
      faceUVs: this.faceUVs, groups: this.groups, name: this.name,
    });
  }
  addVertex(p) { this.positions.push([p[0], p[1], p[2]]); return this.positions.length - 1; }
  addFace(indices, uvs = null, group = null) {
    this.faces.push([...indices]);
    if (this.faceUVs || uvs) {
      if (!this.faceUVs) this.faceUVs = this.faces.slice(0, -1).map((f) => f.map(() => [0, 0]));
      this.faceUVs.push(uvs ? uvs.map((u) => [u[0], u[1]]) : indices.map(() => [0, 0]));
    }
    if (this.groups || group) {
      if (!this.groups) this.groups = new Array(this.faces.length - 1).fill('default');
      this.groups.push(group || 'default');
    }
    return this.faces.length - 1;
  }
  facePoints(fi) { return this.faces[fi].map((i) => this.positions[i]); }
  faceCentroid(fi) { return centroidOf(this.facePoints(fi)); }
  // Newell's method: robust normal for (near-)planar polygons.
  faceNormal(fi) {
    const pts = this.facePoints(fi);
    const n = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]);
      n[1] += (a[2] - b[2]) * (a[0] + b[0]);
      n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return normalize(n);
  }
  faceArea(fi) {
    const pts = this.facePoints(fi);
    let area = 0;
    for (let i = 1; i + 1 < pts.length; i++) area += triangleArea(pts[0], pts[i], pts[i + 1]);
    return area;
  }
  surfaceArea() {
    let s = 0;
    for (let i = 0; i < this.faceCount; i++) s += this.faceArea(i);
    return s;
  }
  // Signed volume via divergence theorem (fan triangulation).
  signedVolume() {
    let v = 0;
    for (const f of this.faces) {
      const a = this.positions[f[0]];
      for (let i = 1; i + 1 < f.length; i++) {
        v += tetraVolume(a, this.positions[f[i]], this.positions[f[i + 1]]);
      }
    }
    return v;
  }
  volume() { return Math.abs(this.signedVolume()); }
  bounds() {
    if (!this.positions.length) return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], center: [0, 0, 0] };
    let min = [...this.positions[0]], max = [...this.positions[0]];
    for (const p of this.positions) { min = minVec(min, p); max = maxVec(max, p); }
    return { min, max, size: sub(max, min), center: scale(add(min, max), 0.5) };
  }
  centroid() { return centroidOf(this.positions); }
  // Area-weighted centroid of the surface.
  surfaceCentroid() {
    const acc = [0, 0, 0];
    let total = 0;
    for (let i = 0; i < this.faceCount; i++) {
      const a = this.faceArea(i);
      const c = this.faceCentroid(i);
      acc[0] += c[0] * a; acc[1] += c[1] * a; acc[2] += c[2] * a;
      total += a;
    }
    return total < EPS ? this.centroid() : scale(acc, 1 / total);
  }
  // Unique undirected edges as [a,b] with a<b, in first-seen order.
  edges() {
    const seen = new Map();
    for (const f of this.faces) {
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (!seen.has(key)) seen.set(key, a < b ? [a, b] : [b, a]);
      }
    }
    return [...seen.values()];
  }
  edgeCount() { return this.edges().length; }
  // Map "a_b" (a<b) -> list of {face, from, to} directed uses.
  edgeFaceMap() {
    const map = new Map();
    this.faces.forEach((f, fi) => {
      for (let i = 0; i < f.length; i++) {
        const from = f[i], to = f[(i + 1) % f.length];
        const key = from < to ? `${from}_${to}` : `${to}_${from}`;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push({ face: fi, from, to });
      }
    });
    return map;
  }
  // vertex -> set of adjacent vertices
  vertexAdjacency() {
    const adj = this.positions.map(() => new Set());
    for (const f of this.faces) {
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        adj[a].add(b); adj[b].add(a);
      }
    }
    return adj;
  }
  // vertex -> list of incident face indices
  vertexFaces() {
    const vf = this.positions.map(() => []);
    this.faces.forEach((f, fi) => { for (const v of f) vf[v].push(fi); });
    return vf;
  }
  // face -> list of neighbouring faces sharing an edge
  faceAdjacency() {
    const adj = this.faces.map(() => new Set());
    for (const uses of this.edgeFaceMap().values()) {
      for (const u of uses) for (const w of uses) {
        if (u.face !== w.face) adj[u.face].add(w.face);
      }
    }
    return adj.map((s) => [...s]);
  }
  // Smooth (area-weighted) vertex normals.
  vertexNormals() {
    const normals = this.positions.map(() => [0, 0, 0]);
    this.faces.forEach((f, fi) => {
      const n = scale(this.faceNormal(fi), this.faceArea(fi));
      for (const v of f) normals[v] = add(normals[v], n);
    });
    return normals.map((n) => normalize(n));
  }
  // Angle-weighted vertex normals (nicer on irregular meshes).
  vertexNormalsAngleWeighted() {
    const normals = this.positions.map(() => [0, 0, 0]);
    this.faces.forEach((f, fi) => {
      const n = this.faceNormal(fi);
      for (let i = 0; i < f.length; i++) {
        const prev = this.positions[f[(i + f.length - 1) % f.length]];
        const cur = this.positions[f[i]];
        const next = this.positions[f[(i + 1) % f.length]];
        const e1 = normalize(sub(prev, cur)), e2 = normalize(sub(next, cur));
        const ang = Math.acos(Math.min(1, Math.max(-1, dot(e1, e2))));
        normals[f[i]] = add(normals[f[i]], scale(n, ang));
      }
    });
    return normals.map((n) => normalize(n));
  }
  isTriangleMesh() { return this.faces.every((f) => f.length === 3); }
  isQuadMesh() { return this.faces.every((f) => f.length === 4); }
  eulerCharacteristic() {
    return this.vertexCount - this.edgeCount() + this.faceCount;
  }
  // Boundary edges: used by exactly one face.
  boundaryEdges() {
    const out = [];
    for (const [key, uses] of this.edgeFaceMap()) {
      if (uses.length === 1) out.push(key.split('_').map(Number));
    }
    return out;
  }
  nonManifoldEdges() {
    const out = [];
    for (const [key, uses] of this.edgeFaceMap()) {
      if (uses.length > 2) out.push({ edge: key.split('_').map(Number), uses: uses.length });
    }
    return out;
  }
  isClosed() { return this.boundaryEdges().length === 0 && this.faceCount > 0; }
  isManifold() { return this.nonManifoldEdges().length === 0; }
  // Consistently oriented? Every interior edge used once each way.
  isConsistentlyOriented() {
    for (const uses of this.edgeFaceMap().values()) {
      if (uses.length === 2 && uses[0].from === uses[1].from) return false;
    }
    return true;
  }
  degenerateFaces(eps = 1e-12) {
    const out = [];
    this.faces.forEach((f, fi) => {
      if (new Set(f).size !== f.length || this.faceArea(fi) <= eps) out.push(fi);
    });
    return out;
  }
  unusedVertices() {
    const used = new Set();
    for (const f of this.faces) for (const v of f) used.add(v);
    return this.positions.map((_, i) => i).filter((i) => !used.has(i));
  }
  validate() {
    const issues = [];
    this.faces.forEach((f, fi) => {
      if (f.length < 3) issues.push(`face ${fi} has ${f.length} vertices`);
      for (const v of f) {
        if (v < 0 || v >= this.vertexCount) issues.push(`face ${fi} references vertex ${v}`);
      }
    });
    for (const fi of this.degenerateFaces()) issues.push(`face ${fi} is degenerate`);
    for (const e of this.nonManifoldEdges()) {
      issues.push(`edge ${e.edge.join('-')} used by ${e.uses} faces`);
    }
    if (this.faceUVs && this.faceUVs.length !== this.faceCount) {
      issues.push('faceUVs length does not match face count');
    }
    return { ok: issues.length === 0, issues };
  }
  stats() {
    const b = this.bounds();
    return {
      name: this.name,
      vertices: this.vertexCount,
      faces: this.faceCount,
      edges: this.edgeCount(),
      triangles: this.faces.reduce((s, f) => s + Math.max(0, f.length - 2), 0),
      euler: this.eulerCharacteristic(),
      closed: this.isClosed(),
      manifold: this.isManifold(),
      oriented: this.isConsistentlyOriented(),
      area: this.surfaceArea(),
      volume: this.volume(),
      signedVolume: this.signedVolume(),
      bounds: b,
      centroid: this.centroid(),
    };
  }
  // Fan-triangulated index list (for renderers / STL / raycast).
  triangulatedIndices() {
    const out = [];
    for (const f of this.faces) {
      for (let i = 1; i + 1 < f.length; i++) out.push(f[0], f[i], f[i + 1]);
    }
    return out;
  }
  // Flat-shaded render buffers: positions/normals/uvs expanded per corner.
  toRenderBuffers() {
    const positions = [], normals = [], uvs = [], indices = [];
    let cursor = 0;
    this.faces.forEach((f, fi) => {
      const n = this.faceNormal(fi);
      f.forEach((v, ci) => {
        positions.push(...this.positions[v]);
        normals.push(...n);
        const uv = this.faceUVs ? this.faceUVs[fi][ci] : [0, 0];
        uvs.push(uv[0], uv[1]);
      });
      for (let i = 1; i + 1 < f.length; i++) indices.push(cursor, cursor + i, cursor + i + 1);
      cursor += f.length;
    });
    return { positions, normals, uvs, indices };
  }
  // Smooth-shaded render buffers sharing vertices.
  toSmoothBuffers() {
    const normals = this.vertexNormals();
    return {
      positions: this.positions.flat(),
      normals: normals.flat(),
      indices: this.triangulatedIndices(),
    };
  }
}

// ---------------------------------------------------------------------
// Half-edge structure built from a Mesh.
// halfEdges[i] = { origin, twin, next, prev, face, edge }
//   origin : vertex index this half-edge starts at
//   twin   : opposite half-edge index, or -1 on boundary
//   next/prev : around the face
//   face   : face index, or -1 (never for built half-edges)
//   edge   : undirected edge id
// vertices[i] = { halfEdge }  one outgoing half-edge (or -1)
// faces[i]    = { halfEdge }  one half-edge of the loop
// edges[i]    = { halfEdge, a, b }
// ---------------------------------------------------------------------
export class HalfEdgeMesh {
  constructor(mesh) {
    this.mesh = mesh;
    this.halfEdges = [];
    this.vertices = mesh.positions.map(() => ({ halfEdge: -1 }));
    this.faces = [];
    this.edges = [];
    const directed = new Map(); // "from_to" -> halfEdge id
    const undirected = new Map(); // "a_b" -> edge id
    mesh.faces.forEach((f, fi) => {
      const start = this.halfEdges.length;
      this.faces.push({ halfEdge: start });
      for (let i = 0; i < f.length; i++) {
        const from = f[i], to = f[(i + 1) % f.length];
        const key = from < to ? `${from}_${to}` : `${to}_${from}`;
        let edgeId = undirected.get(key);
        if (edgeId === undefined) {
          edgeId = this.edges.length;
          undirected.set(key, edgeId);
          this.edges.push({ halfEdge: this.halfEdges.length, a: Math.min(from, to), b: Math.max(from, to) });
        }
        const id = this.halfEdges.length;
        this.halfEdges.push({
          origin: from, twin: -1,
          next: start + ((i + 1) % f.length),
          prev: start + ((i + f.length - 1) % f.length),
          face: fi, edge: edgeId,
        });
        directed.set(`${from}_${to}`, id);
        if (this.vertices[from].halfEdge === -1) this.vertices[from].halfEdge = id;
      }
    });
    // Link twins.
    this.halfEdges.forEach((he, id) => {
      const to = this.halfEdges[he.next].origin;
      const twin = directed.get(`${to}_${he.origin}`);
      he.twin = twin === undefined ? -1 : twin;
    });
  }
  destination(heId) { return this.halfEdges[this.halfEdges[heId].next].origin; }
  // Half-edge ids around a face, in order.
  faceLoop(fi) {
    const out = [];
    let cur = this.faces[fi].halfEdge;
    do { out.push(cur); cur = this.halfEdges[cur].next; } while (cur !== this.faces[fi].halfEdge);
    return out;
  }
  faceVertices(fi) { return this.faceLoop(fi).map((he) => this.halfEdges[he].origin); }
  // Outgoing half-edges of a vertex, walking twin->next around it.
  // Stops at boundary; for closed meshes this visits the full fan.
  vertexOutgoing(vi) {
    const start = this.vertices[vi].halfEdge;
    if (start === -1) return [];
    const out = [];
    let cur = start;
    const guard = this.halfEdges.length + 1;
    for (let step = 0; step < guard; step++) {
      out.push(cur);
      const twin = this.halfEdges[cur].twin;
      if (twin === -1) break;
      cur = this.halfEdges[twin].next;
      if (cur === start) break;
    }
    // If we hit a boundary, also walk the other direction to collect
    // the rest of the fan (prev->twin steps).
    const last = out[out.length - 1];
    if (this.halfEdges[last].twin === -1 && out.length > 0) {
      cur = start;
      for (let step = 0; step < guard; step++) {
        const prevHe = this.halfEdges[cur].prev;
        const twin = this.halfEdges[prevHe].twin;
        if (twin === -1) break;
        cur = twin;
        if (cur === start || out.includes(cur)) break;
        out.unshift(cur);
      }
    }
    return out;
  }
  vertexNeighbors(vi) {
    return this.vertexOutgoing(vi).map((he) => this.destination(he));
  }
  vertexFaces(vi) {
    return this.vertexOutgoing(vi).map((he) => this.halfEdges[he].face);
  }
  vertexValence(vi) { return this.vertexNeighbors(vi).length; }
  isBoundaryVertex(vi) {
    return this.vertexOutgoing(vi).some((he) => this.halfEdges[he].twin === -1);
  }
  isBoundaryEdge(edgeId) {
    const he = this.edges[edgeId].halfEdge;
    return this.halfEdges[he].twin === -1;
  }
  edgeFaces(edgeId) {
    const he = this.edges[edgeId].halfEdge;
    const twin = this.halfEdges[he].twin;
    const faces = [this.halfEdges[he].face];
    if (twin !== -1) faces.push(this.halfEdges[twin].face);
    return faces;
  }
  edgeLength(edgeId) {
    const e = this.edges[edgeId];
    return length(sub(this.mesh.positions[e.b], this.mesh.positions[e.a]));
  }
  // Dihedral angle across an edge (angle between face normals), or
  // null on the boundary.
  dihedralAngle(edgeId) {
    const faces = this.edgeFaces(edgeId);
    if (faces.length < 2) return null;
    const n1 = this.mesh.faceNormal(faces[0]);
    const n2 = this.mesh.faceNormal(faces[1]);
    return Math.acos(Math.min(1, Math.max(-1, dot(n1, n2))));
  }
  // Ordered boundary loops (vertex lists) of an open mesh.
  boundaryLoops() {
    const boundary = this.halfEdges
      .map((he, id) => ({ he, id }))
      .filter(({ he }) => he.twin === -1);
    const byOrigin = new Map();
    for (const { he, id } of boundary) {
      if (!byOrigin.has(he.origin)) byOrigin.set(he.origin, []);
      byOrigin.get(he.origin).push(id);
    }
    const visited = new Set();
    const loops = [];
    for (const { id } of boundary) {
      if (visited.has(id)) continue;
      const loop = [];
      let cur = id;
      while (cur !== undefined && !visited.has(cur)) {
        visited.add(cur);
        loop.push(this.halfEdges[cur].origin);
        const dest = this.destination(cur);
        const nexts = byOrigin.get(dest) || [];
        cur = nexts.find((n) => !visited.has(n));
      }
      if (loop.length) loops.push(loop);
    }
    return loops;
  }
  // Walk an edge loop: from a half-edge, repeatedly cross to the
  // opposite edge of the adjacent quad (classic quad loop walk).
  // Returns edge ids; stops on non-quad / boundary / revisit.
  edgeLoop(startEdgeId) {
    const loop = [startEdgeId];
    const seen = new Set(loop);
    let he = this.edges[startEdgeId].halfEdge;
    for (let guard = 0; guard < this.edges.length + 1; guard++) {
      // In the face of `he`, opposite edge is two steps around a quad.
      const faceVerts = this.faceVertices(this.halfEdges[he].face);
      if (faceVerts.length !== 4) break;
      const opp = this.halfEdges[this.halfEdges[he].next].next;
      const oppEdge = this.halfEdges[opp].edge;
      if (seen.has(oppEdge)) break;
      loop.push(oppEdge); seen.add(oppEdge);
      const twin = this.halfEdges[opp].twin;
      if (twin === -1) break;
      he = twin;
    }
    return loop;
  }
  // Edge ring: edges parallel-ish around... the set of edges reached
  // by crossing faces perpendicular to the loop direction: for each
  // edge in the loop take the two side edges of its quad.
  edgeRing(startEdgeId) {
    const ring = new Set();
    for (const eid of this.edgeLoop(startEdgeId)) {
      const he = this.edges[eid].halfEdge;
      ring.add(this.halfEdges[this.halfEdges[he].next].edge);
      ring.add(this.halfEdges[this.halfEdges[he].prev].edge);
    }
    return [...ring];
  }
  validate() {
    const issues = [];
    this.halfEdges.forEach((he, id) => {
      if (this.halfEdges[he.next].prev !== id) issues.push(`half-edge ${id} next/prev mismatch`);
      if (this.halfEdges[he.prev].next !== id) issues.push(`half-edge ${id} prev/next mismatch`);
      if (he.twin !== -1) {
        if (this.halfEdges[he.twin].twin !== id) issues.push(`half-edge ${id} twin not symmetric`);
        if (this.destination(he.twin) !== he.origin) issues.push(`half-edge ${id} twin origin mismatch`);
      }
    });
    return { ok: issues.length === 0, issues };
  }
  eulerCharacteristic() {
    return this.vertices.length - this.edges.length + this.faces.length;
  }
  genus() {
    // For a closed orientable mesh: chi = 2 - 2g.
    if (!this.mesh.isClosed()) return null;
    return (2 - this.eulerCharacteristic()) / 2;
  }
}

// Weld coincident vertices (within tolerance) and drop degenerate
// faces. Returns a new mesh. Spatial hashing keeps it O(n).
export function weldVertices(mesh, tolerance = 1e-6) {
  const cell = Math.max(tolerance, 1e-9);
  const grid = new Map();
  const remap = new Array(mesh.vertexCount);
  const positions = [];
  const keyOf = (p) => [
    Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell),
  ];
  mesh.positions.forEach((p, i) => {
    const [cx, cy, cz] = keyOf(p);
    let found = -1;
    outer:
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (!bucket) continue;
      for (const idx of bucket) {
        const q = positions[idx];
        if (Math.abs(q[0] - p[0]) <= tolerance &&
            Math.abs(q[1] - p[1]) <= tolerance &&
            Math.abs(q[2] - p[2]) <= tolerance) { found = idx; break outer; }
      }
    }
    if (found === -1) {
      found = positions.length;
      positions.push([...p]);
      const k = `${cx},${cy},${cz}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(found);
    }
    remap[i] = found;
  });
  const faces = [];
  const faceUVs = mesh.faceUVs ? [] : null;
  const groups = mesh.groups ? [] : null;
  mesh.faces.forEach((f, fi) => {
    const mapped = f.map((v) => remap[v]);
    // Remove consecutive duplicates (incl. wrap-around).
    const cleaned = mapped.filter((v, i) => v !== mapped[(i + 1) % mapped.length]);
    if (cleaned.length >= 3 && new Set(cleaned).size >= 3) {
      faces.push(cleaned);
      if (faceUVs) faceUVs.push(mesh.faceUVs[fi].slice(0, cleaned.length));
      if (groups) groups.push(mesh.groups[fi]);
    }
  });
  return new Mesh(positions, faces, { faceUVs, groups, name: mesh.name });
}

// Remove vertices not referenced by any face.
export function compactMesh(mesh) {
  const used = [...new Set(mesh.faces.flat())].sort((a, b) => a - b);
  const remap = new Map(used.map((v, i) => [v, i]));
  return new Mesh(
    used.map((v) => mesh.positions[v]),
    mesh.faces.map((f) => f.map((v) => remap.get(v))),
    { faceUVs: mesh.faceUVs, groups: mesh.groups, name: mesh.name },
  );
}

// Merge several meshes into one (no welding; see weldVertices).
export function mergeMeshes(meshes, name = 'merged') {
  const positions = [], faces = [], groups = [];
  let offset = 0;
  let anyUV = meshes.some((m) => m.faceUVs);
  const faceUVs = anyUV ? [] : null;
  for (const m of meshes) {
    positions.push(...m.positions.map((p) => [...p]));
    m.faces.forEach((f, fi) => {
      faces.push(f.map((v) => v + offset));
      groups.push(m.groups ? m.groups[fi] : m.name);
      if (faceUVs) {
        faceUVs.push(m.faceUVs ? m.faceUVs[fi] : f.map(() => [0, 0]));
      }
    });
    offset += m.vertexCount;
  }
  return new Mesh(positions, faces, { faceUVs, groups, name });
}

// Split a mesh into connected components (by shared vertices).
export function connectedComponents(mesh) {
  const adj = mesh.vertexAdjacency();
  const compOf = new Array(mesh.vertexCount).fill(-1);
  const comps = [];
  for (let start = 0; start < mesh.vertexCount; start++) {
    if (compOf[start] !== -1) continue;
    const id = comps.length;
    const stack = [start];
    const verts = [];
    compOf[start] = id;
    while (stack.length) {
      const v = stack.pop();
      verts.push(v);
      for (const n of adj[v]) {
        if (compOf[n] === -1) { compOf[n] = id; stack.push(n); }
      }
    }
    comps.push(verts);
  }
  return comps.map((verts, id) => {
    const remap = new Map(verts.map((v, i) => [v, i]));
    const faces = [], faceUVs = mesh.faceUVs ? [] : null, groups = mesh.groups ? [] : null;
    mesh.faces.forEach((f, fi) => {
      if (remap.has(f[0])) {
        faces.push(f.map((v) => remap.get(v)));
        if (faceUVs) faceUVs.push(mesh.faceUVs[fi]);
        if (groups) groups.push(mesh.groups[fi]);
      }
    });
    return new Mesh(verts.map((v) => mesh.positions[v]), faces,
      { faceUVs, groups, name: `${mesh.name}-${id}` });
  }).filter((m) => m.faceCount > 0);
}

// Reverse winding of every face (flip inside-out).
export function flipFaces(mesh) {
  const out = mesh.clone();
  out.faces = out.faces.map((f) => [...f].reverse());
  if (out.faceUVs) out.faceUVs = out.faceUVs.map((f) => [...f].reverse());
  return out;
}

// Ensure outward orientation: if signed volume is negative, flip.
export function ensureOutward(mesh) {
  return mesh.signedVolume() < 0 ? flipFaces(mesh) : mesh.clone();
}

// Key for exact vertex lookup (used by CSG / IO welding).
export function vertexKey(p, precision = 6) { return hashPoint(p, precision); }

// Build a mesh from triangle soup [[a,b,c],...] welding vertices.
export function meshFromTriangles(triangles, name = 'soup') {
  const map = new Map();
  const positions = [], faces = [];
  const idx = (p) => {
    const k = vertexKey(p);
    if (!map.has(k)) { map.set(k, positions.length); positions.push([...p]); }
    return map.get(k);
  };
  for (const [a, b, c] of triangles) {
    const f = [idx(a), idx(b), idx(c)];
    if (new Set(f).size === 3) faces.push(f);
  }
  return new Mesh(positions, faces, { name });
}

// Triangle soup of a mesh (fan triangulation), points copied.
export function meshToTriangles(mesh) {
  const tris = [];
  for (const f of mesh.faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      tris.push([
        [...mesh.positions[f[0]]],
        [...mesh.positions[f[i]]],
        [...mesh.positions[f[i + 1]]],
      ]);
    }
  }
  return tris;
}
