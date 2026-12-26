// selection.mjs - vertex / edge / face selection model + queries.
// A Selection holds three Sets and a mode; conversions between modes
// follow editor conventions (face -> its verts, etc.).
import { HalfEdgeMesh } from './mesh.mjs';
import { dot, distance, sub, length, EPS } from './vec.mjs';

export class Selection {
  constructor(mode = 'face') {
    this.mode = mode; // 'vertex' | 'edge' | 'face'
    this.vertices = new Set();
    this.edges = new Set(); // edge ids in HalfEdgeMesh order
    this.faces = new Set();
  }
  clone() {
    const s = new Selection(this.mode);
    s.vertices = new Set(this.vertices);
    s.edges = new Set(this.edges);
    s.faces = new Set(this.faces);
    return s;
  }
  clear() { this.vertices.clear(); this.edges.clear(); this.faces.clear(); return this; }
  get size() {
    return this.mode === 'vertex' ? this.vertices.size
      : this.mode === 'edge' ? this.edges.size : this.faces.size;
  }
  isEmpty() { return this.size === 0; }
  addVertex(v) { this.vertices.add(v); return this; }
  addEdge(e) { this.edges.add(e); return this; }
  addFace(f) { this.faces.add(f); return this; }
  toggleVertex(v) { this.vertices.has(v) ? this.vertices.delete(v) : this.vertices.add(v); return this; }
  toggleEdge(e) { this.edges.has(e) ? this.edges.delete(e) : this.edges.add(e); return this; }
  toggleFace(f) { this.faces.has(f) ? this.faces.delete(f) : this.faces.add(f); return this; }
  selectAll(mesh) {
    if (this.mode === 'vertex') {
      this.vertices = new Set(mesh.positions.map((_, i) => i));
    } else if (this.mode === 'face') {
      this.faces = new Set(mesh.faces.map((_, i) => i));
    } else {
      this.edges = new Set(new HalfEdgeMesh(mesh).edges.map((_, i) => i));
    }
    return this;
  }
  invert(mesh) {
    if (this.mode === 'vertex') {
      this.vertices = new Set(mesh.positions.map((_, i) => i).filter((i) => !this.vertices.has(i)));
    } else if (this.mode === 'face') {
      this.faces = new Set(mesh.faces.map((_, i) => i).filter((i) => !this.faces.has(i)));
    } else {
      const he = new HalfEdgeMesh(mesh);
      this.edges = new Set(he.edges.map((_, i) => i).filter((i) => !this.edges.has(i)));
    }
    return this;
  }
  // Convert selection to another mode, deriving the new set.
  convertTo(mesh, mode) {
    const out = new Selection(mode);
    const verts = this.selectedVertices(mesh);
    if (mode === 'vertex') {
      out.vertices = verts;
    } else if (mode === 'face') {
      // Faces whose all vertices are selected (when coming from
      // vertex/edge), or the faces themselves.
      if (this.mode === 'face') out.faces = new Set(this.faces);
      else {
        mesh.faces.forEach((f, fi) => {
          if (f.every((v) => verts.has(v))) out.faces.add(fi);
        });
      }
    } else if (mode === 'edge') {
      const he = new HalfEdgeMesh(mesh);
      if (this.mode === 'edge') out.edges = new Set(this.edges);
      else if (this.mode === 'face') {
        for (const fi of this.faces) {
          for (const heId of he.faceLoop(fi)) out.edges.add(he.halfEdges[heId].edge);
        }
      } else {
        he.edges.forEach((e, ei) => {
          if (verts.has(e.a) && verts.has(e.b)) out.edges.add(ei);
        });
      }
    }
    return out;
  }
  selectedVertices(mesh) {
    if (this.mode === 'vertex') return new Set(this.vertices);
    const out = new Set();
    if (this.mode === 'face') {
      for (const fi of this.faces) for (const v of mesh.faces[fi]) out.add(v);
    } else {
      const he = new HalfEdgeMesh(mesh);
      for (const ei of this.edges) {
        out.add(he.edges[ei].a); out.add(he.edges[ei].b);
      }
    }
    return out;
  }
  selectedFaces(mesh) {
    if (this.mode === 'face') return new Set(this.faces);
    const verts = this.selectedVertices(mesh);
    const out = new Set();
    mesh.faces.forEach((f, fi) => {
      if (f.every((v) => verts.has(v))) out.add(fi);
    });
    return out;
  }
  // Grow selection by one ring (mode-aware).
  grow(mesh) {
    if (this.mode === 'vertex') {
      const adj = mesh.vertexAdjacency();
      const next = new Set(this.vertices);
      for (const v of this.vertices) for (const u of adj[v]) next.add(u);
      this.vertices = next;
    } else if (this.mode === 'face') {
      const adj = mesh.faceAdjacency();
      const next = new Set(this.faces);
      for (const fi of this.faces) for (const nb of adj[fi]) next.add(nb);
      this.faces = next;
    } else {
      const he = new HalfEdgeMesh(mesh);
      const next = new Set(this.edges);
      const verts = this.selectedVertices(mesh);
      he.edges.forEach((e, ei) => {
        if (verts.has(e.a) || verts.has(e.b)) next.add(ei);
      });
      this.edges = next;
    }
    return this;
  }
  // Shrink: drop elements touching unselected neighbours.
  shrink(mesh) {
    if (this.mode === 'vertex') {
      const adj = mesh.vertexAdjacency();
      this.vertices = new Set([...this.vertices].filter((v) =>
        [...adj[v]].every((u) => this.vertices.has(u))));
    } else if (this.mode === 'face') {
      const adj = mesh.faceAdjacency();
      this.faces = new Set([...this.faces].filter((fi) =>
        adj[fi].every((nb) => this.faces.has(nb))));
    } else {
      const he = new HalfEdgeMesh(mesh);
      const verts = this.selectedVertices(mesh);
      this.edges = new Set([...this.edges].filter((ei) => {
        const e = he.edges[ei];
        return verts.has(e.a) && verts.has(e.b);
      }));
    }
    return this;
  }
  toJSON() {
    return {
      mode: this.mode,
      vertices: [...this.vertices], edges: [...this.edges], faces: [...this.faces],
    };
  }
  static fromJSON(json) {
    const s = new Selection(json.mode);
    s.vertices = new Set(json.vertices || []);
    s.edges = new Set(json.edges || []);
    s.faces = new Set(json.faces || []);
    return s;
  }
}

// ---- selection queries (return Sets / arrays) ----
// Faces whose normal faces a direction within angle.
export function selectFacesByNormal(mesh, direction, maxAngle = Math.PI / 4) {
  const d = direction;
  const out = new Set();
  mesh.faces.forEach((_, fi) => {
    const n = mesh.faceNormal(fi);
    const ang = Math.acos(Math.min(1, Math.max(-1, dot(n, d))));
    if (ang <= maxAngle) out.add(fi);
  });
  return out;
}
// Flood fill from a face, crossing only edges flatter than threshold.
export function selectConnectedFaces(mesh, startFace, angleThreshold = Math.PI / 3) {
  const adj = mesh.faceAdjacency();
  const out = new Set([startFace]);
  const stack = [startFace];
  while (stack.length) {
    const fi = stack.pop();
    for (const nb of adj[fi]) {
      if (out.has(nb)) continue;
      const ang = Math.acos(Math.min(1, Math.max(-1,
        dot(mesh.faceNormal(fi), mesh.faceNormal(nb)))));
      if (ang <= angleThreshold) { out.add(nb); stack.push(nb); }
    }
  }
  return out;
}
// All faces in the same connected component as startFace.
export function selectComponent(mesh, startFace) {
  return selectConnectedFaces(mesh, startFace, Math.PI);
}
// Faces sharing a group/material name.
export function selectByGroup(mesh, group) {
  const out = new Set();
  if (!mesh.groups) return out;
  mesh.groups.forEach((g, fi) => { if (g === group) out.add(fi); });
  return out;
}
// Vertices within radius of a point (brush-style selection).
export function selectVerticesInRadius(mesh, center, radius) {
  const out = new Set();
  mesh.positions.forEach((p, i) => {
    if (distance(p, center) <= radius) out.add(i);
  });
  return out;
}
// Vertices inside an axis-aligned box.
export function selectVerticesInBox(mesh, min, max) {
  const out = new Set();
  mesh.positions.forEach((p, i) => {
    if (p[0] >= min[0] && p[0] <= max[0] &&
        p[1] >= min[1] && p[1] <= max[1] &&
        p[2] >= min[2] && p[2] <= max[2]) out.add(i);
  });
  return out;
}
// Vertices on one side of a plane.
export function selectVerticesByPlane(mesh, normal, w, side = 'front') {
  const out = new Set();
  mesh.positions.forEach((p, i) => {
    const d = dot(normal, p) - w;
    if (side === 'front' ? d > 0 : d < 0) out.add(i);
  });
  return out;
}
// Boundary vertices / edges.
export function selectBoundaryVertices(mesh) {
  const he = new HalfEdgeMesh(mesh);
  const out = new Set();
  mesh.positions.forEach((_, v) => { if (he.isBoundaryVertex(v)) out.add(v); });
  return out;
}
export function selectBoundaryEdges(mesh) {
  const he = new HalfEdgeMesh(mesh);
  const out = new Set();
  he.edges.forEach((_, ei) => { if (he.isBoundaryEdge(ei)) out.add(ei); });
  return out;
}
// Sharp edges (dihedral angle above threshold).
export function selectSharpEdges(mesh, angleThreshold = Math.PI / 3) {
  const he = new HalfEdgeMesh(mesh);
  const out = new Set();
  he.edges.forEach((_, ei) => {
    const ang = he.dihedralAngle(ei);
    if (ang !== null && ang > angleThreshold) out.add(ei);
  });
  return out;
}
// Edge loop / ring through a given edge (quad meshes).
export function selectEdgeLoop(mesh, edgeId) {
  return new Set(new HalfEdgeMesh(mesh).edgeLoop(edgeId));
}
export function selectEdgeRing(mesh, edgeId) {
  return new Set(new HalfEdgeMesh(mesh).edgeRing(edgeId));
}
// Shortest path (by edge length) between two vertices, Dijkstra.
export function shortestPath(mesh, from, to) {
  const adj = mesh.vertexAdjacency();
  const dist = new Array(mesh.vertexCount).fill(Infinity);
  const prev = new Array(mesh.vertexCount).fill(-1);
  const visited = new Set();
  dist[from] = 0;
  while (true) {
    let u = -1, best = Infinity;
    for (let i = 0; i < dist.length; i++) {
      if (!visited.has(i) && dist[i] < best) { best = dist[i]; u = i; }
    }
    if (u === -1 || u === to) break;
    visited.add(u);
    for (const v of adj[u]) {
      const w = length(sub(mesh.positions[v], mesh.positions[u]));
      if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; }
    }
  }
  if (dist[to] === Infinity) return null;
  const path = [];
  for (let cur = to; cur !== -1; cur = prev[cur]) path.unshift(cur);
  return { path, length: dist[to] };
}
// Faces with area in a range / degenerate faces.
export function selectFacesByArea(mesh, minArea = 0, maxArea = Infinity) {
  const out = new Set();
  mesh.faces.forEach((_, fi) => {
    const a = mesh.faceArea(fi);
    if (a >= minArea && a <= maxArea) out.add(fi);
  });
  return out;
}
// Vertices by valence (e.g. poles valence != 4 in quad meshes).
export function selectVerticesByValence(mesh, valence) {
  const adj = mesh.vertexAdjacency();
  const out = new Set();
  adj.forEach((neighbours, v) => { if (neighbours.size === valence) out.add(v); });
  return out;
}
// Random selection (seeded via provided rng) - useful for scatter.
export function selectRandomFaces(mesh, fraction, rng = Math.random) {
  const out = new Set();
  mesh.faces.forEach((_, fi) => { if (rng() < fraction) out.add(fi); });
  return out;
}
// Checkerboard pattern over face adjacency (BFS 2-colouring where
// possible; conflicts keep first colour).
export function selectCheckerboard(mesh) {
  const adj = mesh.faceAdjacency();
  const colour = new Array(mesh.faceCount).fill(-1);
  for (let start = 0; start < mesh.faceCount; start++) {
    if (colour[start] !== -1) continue;
    colour[start] = 0;
    const queue = [start];
    while (queue.length) {
      const fi = queue.shift();
      for (const nb of adj[fi]) {
        if (colour[nb] === -1) { colour[nb] = 1 - colour[fi]; queue.push(nb); }
      }
    }
  }
  return new Set(colour.map((c, i) => (c === 0 ? i : -1)).filter((i) => i >= 0));
}
// Similar faces: same vertex count and area within tolerance.
export function selectSimilarFaces(mesh, referenceFace, areaTolerance = 0.1) {
  const refArea = mesh.faceArea(referenceFace);
  const refCount = mesh.faces[referenceFace].length;
  const out = new Set();
  mesh.faces.forEach((f, fi) => {
    if (f.length !== refCount) return;
    const a = mesh.faceArea(fi);
    if (refArea < EPS || Math.abs(a - refArea) / refArea <= areaTolerance) out.add(fi);
  });
  return out;
}
