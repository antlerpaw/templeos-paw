// ops.mjs - editing operations: transforms, extrude, inset, bevel,
// subdivision (Catmull-Clark / Loop / simple), triangulate, solidify,
// mirror, smoothing and edge collapse. All return new Mesh objects.
import { Mesh, HalfEdgeMesh, weldVertices, compactMesh, flipFaces } from './mesh.mjs';
import {
  add, sub, scale, normalize, centroidOf, lerp, midpoint,
  matTransformPoint, matTranslation, matFromEuler, matScaling,
  matMultiply, length, dot, cross, EPS,
} from './vec.mjs';

// ---- transforms ----
export function transformMesh(mesh, matrix) {
  const out = mesh.clone();
  out.positions = out.positions.map((p) => matTransformPoint(matrix, p));
  // Negative determinant mirrors winding; flip to stay outward.
  const det =
    matrix[0] * (matrix[5] * matrix[10] - matrix[9] * matrix[6]) -
    matrix[4] * (matrix[1] * matrix[10] - matrix[9] * matrix[2]) +
    matrix[8] * (matrix[1] * matrix[6] - matrix[5] * matrix[2]);
  if (det < 0) out.faces = out.faces.map((f) => [...f].reverse());
  return out;
}
export function translate(mesh, offset) {
  return transformMesh(mesh, matTranslation(offset));
}
export function rotate(mesh, euler, pivot = [0, 0, 0]) {
  const m = matMultiply(matTranslation(pivot),
    matMultiply(matFromEuler(euler[0], euler[1], euler[2]), matTranslation(scale(pivot, -1))));
  return transformMesh(mesh, m);
}
export function scaleMesh(mesh, factors, pivot = [0, 0, 0]) {
  const f = Array.isArray(factors) ? factors : [factors, factors, factors];
  const m = matMultiply(matTranslation(pivot),
    matMultiply(matScaling(f), matTranslation(scale(pivot, -1))));
  return transformMesh(mesh, m);
}
export function centerMesh(mesh) {
  const c = mesh.bounds().center;
  return translate(mesh, scale(c, -1));
}
export function normalizeSize(mesh, target = 1) {
  const size = mesh.bounds().size;
  const maxDim = Math.max(size[0], size[1], size[2]);
  if (maxDim < EPS) return mesh.clone();
  return scaleMesh(centerMesh(mesh), target / maxDim);
}
export function snapVertices(mesh, step) {
  const out = mesh.clone();
  out.positions = out.positions.map((p) => p.map((c) => Math.round(c / step) * step));
  return weldVertices(out, step * 1e-6);
}

// ---- extrude ----
// Extrude a set of faces as one region: boundary edges of the region
// get side walls, the region's faces move by `offset` (or along their
// average normal * distance). Interior edges stay shared.
export function extrudeFaces(mesh, faceIndices, { distance = 0.25, offset = null, scaleTop = 1 } = {}) {
  const selected = new Set(faceIndices);
  if (!selected.size) return mesh.clone();
  const out = mesh.clone();
  // Average normal of region for direction.
  let dir = offset ? [...offset] : [0, 0, 0];
  if (!offset) {
    const n = [0, 0, 0];
    for (const fi of selected) {
      const fn = mesh.faceNormal(fi);
      n[0] += fn[0]; n[1] += fn[1]; n[2] += fn[2];
    }
    dir = scale(normalize(n), distance);
  }
  // Region centroid for optional top scaling.
  const regionVerts = [...new Set([...selected].flatMap((fi) => mesh.faces[fi]))];
  const cen = centroidOf(regionVerts.map((v) => mesh.positions[v]));
  // Duplicate region vertices at offset position.
  const dup = new Map();
  for (const v of regionVerts) {
    let p = add(mesh.positions[v], dir);
    if (scaleTop !== 1) {
      const topCen = add(cen, dir);
      p = add(topCen, scale(sub(p, topCen), scaleTop));
    }
    dup.set(v, out.addVertex(p));
  }
  // Boundary edges: directed edges of selected faces whose twin face
  // is not selected (or boundary of mesh).
  const edgeUses = mesh.edgeFaceMap();
  const newFaces = [];
  const newUVs = out.faceUVs ? [] : null;
  const newGroups = out.groups ? [] : null;
  mesh.faces.forEach((f, fi) => {
    if (selected.has(fi)) {
      newFaces.push(f.map((v) => dup.get(v)));
    } else {
      newFaces.push([...f]);
    }
    if (newUVs) newUVs.push(mesh.faceUVs[fi].map((u) => [...u]));
    if (newGroups) newGroups.push(mesh.groups[fi]);
  });
  for (const fi of selected) {
    const f = mesh.faces[fi];
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const uses = edgeUses.get(key) || [];
      const neighbourSelected = uses.some((u) => u.face !== fi && selected.has(u.face));
      if (neighbourSelected) continue;
      // Side wall: a -> b -> b' -> a' (winding outward if region is).
      newFaces.push([a, b, dup.get(b), dup.get(a)]);
      if (newUVs) newUVs.push([[0, 0], [1, 0], [1, 1], [0, 1]]);
      if (newGroups) newGroups.push(mesh.groups ? mesh.groups[fi] : 'extrude');
    }
  }
  out.faces = newFaces;
  out.faceUVs = newUVs;
  out.groups = newGroups;
  return out;
}
export function extrudeFace(mesh, fi, opts = {}) {
  return extrudeFaces(mesh, [fi], opts);
}
// Extrude each selected face independently (own walls all around).
export function extrudeFacesIndividual(mesh, faceIndices, { distance = 0.25 } = {}) {
  let result = mesh;
  // Process in order; indices stay valid because extrudeFaces keeps
  // face order and appends walls at the end.
  const sorted = [...faceIndices].sort((a, b) => a - b);
  for (const fi of sorted) {
    result = extrudeFaces(result, [fi], { distance });
  }
  return result;
}
// Extrude along a path: sweep the face through several offsets,
// creating a bent tube of the face's cross-section.
export function extrudeAlongPath(mesh, fi, offsets) {
  let result = mesh;
  for (const offset of offsets) {
    result = extrudeFaces(result, [fi], { offset });
  }
  return result;
}

// ---- inset ----
// Inset selected faces: shrink each toward its centroid by `amount`
// (fraction of the way, or absolute-ish via amount<1 semantics) and
// bridge with a ring of quads. Original face replaced by ring + cap.
export function insetFaces(mesh, faceIndices, { amount = 0.2, depth = 0 } = {}) {
  const selected = new Set(faceIndices);
  const out = mesh.clone();
  const newFaces = [], newUVs = out.faceUVs ? [] : null, newGroups = out.groups ? [] : null;
  mesh.faces.forEach((f, fi) => {
    if (!selected.has(fi)) {
      newFaces.push([...f]);
      if (newUVs) newUVs.push(mesh.faceUVs[fi]);
      if (newGroups) newGroups.push(mesh.groups[fi]);
      return;
    }
    const cen = mesh.faceCentroid(fi);
    const n = mesh.faceNormal(fi);
    const inner = f.map((v) => {
      const p = lerp(mesh.positions[v], cen, amount);
      return out.addVertex(add(p, scale(n, depth)));
    });
    for (let i = 0; i < f.length; i++) {
      const i2 = (i + 1) % f.length;
      newFaces.push([f[i], f[i2], inner[i2], inner[i]]);
      if (newUVs) newUVs.push([[0, 0], [1, 0], [1, 1], [0, 1]]);
      if (newGroups) newGroups.push(mesh.groups ? mesh.groups[fi] : 'inset');
    }
    newFaces.push(inner);
    if (newUVs) newUVs.push(inner.map(() => [0.5, 0.5]));
    if (newGroups) newGroups.push(mesh.groups ? mesh.groups[fi] : 'inset');
  });
  out.faces = newFaces; out.faceUVs = newUVs; out.groups = newGroups;
  return compactMesh(out);
}

// ---- bevel ----
// Chamfer every edge of a closed manifold mesh: each face is inset
// toward its centroid, inset edges of adjacent faces are bridged by
// quads, and each original vertex becomes a small polygon. `amount`
// is the inset fraction (0..0.5). This is a real flat bevel; run
// Catmull-Clark after it for a rounded look.
export function bevelMesh(mesh, { amount = 0.15 } = {}) {
  const he = new HalfEdgeMesh(mesh);
  const positions = [];
  // inset vertex per (face, corner)
  const insetId = mesh.faces.map((f, fi) => {
    const cen = mesh.faceCentroid(fi);
    return f.map((v) => {
      const p = lerp(mesh.positions[v], cen, amount);
      positions.push(p);
      return positions.length - 1;
    });
  });
  const faces = [];
  // Cap faces (inset polygons).
  mesh.faces.forEach((f, fi) => faces.push([...insetId[fi]]));
  // Bridge quads across each interior edge.
  for (const edge of he.edges) {
    const heId = edge.halfEdge;
    const twin = he.halfEdges[heId].twin;
    if (twin === -1) continue;
    // Only once per edge: handle when heId < twin.
    if (heId > twin) continue;
    const f1 = he.halfEdges[heId].face;
    const f2 = he.halfEdges[twin].face;
    const a = he.halfEdges[heId].origin;
    const b = he.destination(heId);
    const cornerIn = (fi, v) => insetId[fi][mesh.faces[fi].indexOf(v)];
    // Quad: inset-a in f1, inset-b in f1, inset-b in f2, inset-a in f2
    // Winding follows f1's direction a->b.
    faces.push([cornerIn(f1, a), cornerIn(f1, b), cornerIn(f2, b), cornerIn(f2, a)]);
  }
  // Vertex polygons: connect inset corners around each vertex in fan
  // order (reverse so normal points outward).
  for (let v = 0; v < mesh.vertexCount; v++) {
    const outgoing = he.vertexOutgoing(v);
    if (outgoing.length < 3) continue;
    if (he.isBoundaryVertex(v)) continue;
    const poly = outgoing.map((heId) => {
      const fi = he.halfEdges[heId].face;
      return insetId[fi][mesh.faces[fi].indexOf(v)];
    });
    faces.push(poly.reverse());
  }
  const out = new Mesh(positions, faces, { name: `${mesh.name}-beveled` });
  return out;
}
// Bevel then subdivide for a rounded bevel.
export function roundedBevel(mesh, { amount = 0.12, levels = 1 } = {}) {
  let m = bevelMesh(mesh, { amount });
  for (let i = 0; i < levels; i++) m = catmullClark(m);
  return m;
}

// ---- subdivision ----
// Catmull-Clark subdivision for polygon meshes (quads stay quads,
// n-gons become n quads). Boundary vertices/edges use the standard
// boundary rules so open meshes keep their silhouette.
export function catmullClark(mesh) {
  const he = new HalfEdgeMesh(mesh);
  const facePoints = mesh.faces.map((_, fi) => mesh.faceCentroid(fi));
  // Edge points: average of edge endpoints + adjacent face points;
  // boundary edges just take the midpoint.
  const edgePoints = he.edges.map((edge) => {
    const faces = he.edgeFaces(he.edges.indexOf(edge));
    const a = mesh.positions[edge.a], b = mesh.positions[edge.b];
    if (faces.length < 2) return midpoint(a, b);
    return scale(add(add(a, b), add(facePoints[faces[0]], facePoints[faces[1]])), 0.25);
  });
  const vertexAdj = mesh.vertexAdjacency();
  const vertexFaces = mesh.vertexFaces();
  const newVertexPoints = mesh.positions.map((p, v) => {
    if (he.isBoundaryVertex(v)) {
      // Boundary rule: (6P + B1 + B2) / 8 over boundary neighbours.
      const boundaryNeighbours = [];
      for (const heId of he.vertexOutgoing(v)) {
        if (he.halfEdges[heId].twin === -1) boundaryNeighbours.push(he.destination(heId));
      }
      // Also the start of the fan: prev edge may be boundary.
      const outgoing = he.vertexOutgoing(v);
      if (outgoing.length) {
        const firstPrev = he.halfEdges[outgoing[0]].prev;
        if (he.halfEdges[firstPrev].twin === -1) {
          boundaryNeighbours.push(he.halfEdges[firstPrev].origin);
        }
      }
      const uniq = [...new Set(boundaryNeighbours)];
      if (uniq.length === 2) {
        return scale(add(scale(p, 6), add(mesh.positions[uniq[0]], mesh.positions[uniq[1]])), 1 / 8);
      }
      return [...p];
    }
    const n = vertexAdj[v].size;
    if (n === 0) return [...p];
    const F = centroidOf(vertexFaces[v].map((fi) => facePoints[fi]));
    const edgeMids = [...vertexAdj[v]].map((u) => midpoint(p, mesh.positions[u]));
    const R = centroidOf(edgeMids);
    // (F + 2R + (n-3)P) / n
    return scale(add(add(F, scale(R, 2)), scale(p, n - 3)), 1 / n);
  });
  const positions = [];
  const vId = newVertexPoints.map((p) => { positions.push(p); return positions.length - 1; });
  const eId = edgePoints.map((p) => { positions.push(p); return positions.length - 1; });
  const fId = facePoints.map((p) => { positions.push(p); return positions.length - 1; });
  const edgeIdOf = new Map();
  he.edges.forEach((e, i) => edgeIdOf.set(`${e.a}_${e.b}`, i));
  const faces = [];
  mesh.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const v = f[i];
      const prev = f[(i + f.length - 1) % f.length];
      const next = f[(i + 1) % f.length];
      const ePrev = edgeIdOf.get(prev < v ? `${prev}_${v}` : `${v}_${prev}`);
      const eNext = edgeIdOf.get(v < next ? `${v}_${next}` : `${next}_${v}`);
      faces.push([vId[v], eId[eNext], fId[fi], eId[ePrev]]);
    }
  });
  return new Mesh(positions, faces, { name: `${mesh.name}-cc` });
}
export function subdivide(mesh, { levels = 1, scheme = 'catmull-clark' } = {}) {
  let m = mesh;
  for (let i = 0; i < levels; i++) {
    if (scheme === 'catmull-clark') m = catmullClark(m);
    else if (scheme === 'loop') m = loopSubdivide(m);
    else if (scheme === 'simple') m = simpleSubdivide(m);
    else throw new Error(`unknown subdivision scheme: ${scheme}`);
  }
  return m;
}
// Simple (linear) subdivision: split each face at edge midpoints +
// centroid, no smoothing. Quads -> 4 quads.
export function simpleSubdivide(mesh) {
  const he = new HalfEdgeMesh(mesh);
  const positions = mesh.positions.map((p) => [...p]);
  const edgeMid = he.edges.map((e) => {
    positions.push(midpoint(mesh.positions[e.a], mesh.positions[e.b]));
    return positions.length - 1;
  });
  const edgeIdOf = new Map(he.edges.map((e, i) => [`${e.a}_${e.b}`, i]));
  const faces = [];
  mesh.faces.forEach((f, fi) => {
    const cenId = positions.length;
    positions.push(mesh.faceCentroid(fi));
    for (let i = 0; i < f.length; i++) {
      const v = f[i], next = f[(i + 1) % f.length];
      const prev = f[(i + f.length - 1) % f.length];
      const eNext = edgeMid[edgeIdOf.get(v < next ? `${v}_${next}` : `${next}_${v}`)];
      const ePrev = edgeMid[edgeIdOf.get(prev < v ? `${prev}_${v}` : `${v}_${prev}`)];
      faces.push([v, eNext, cenId, ePrev]);
    }
  });
  return new Mesh(positions, faces, { name: `${mesh.name}-sub` });
}
// Loop subdivision for triangle meshes.
export function loopSubdivide(mesh) {
  if (!mesh.isTriangleMesh()) {
    mesh = triangulate(mesh);
  }
  const he = new HalfEdgeMesh(mesh);
  const edgeIdOf = new Map(he.edges.map((e, i) => [`${e.a}_${e.b}`, i]));
  const positions = [];
  // Odd (edge) vertices: 3/8(a+b) + 1/8(c+d) interior, midpoint boundary.
  const edgeVert = he.edges.map((e, ei) => {
    const faces = he.edgeFaces(ei);
    const a = mesh.positions[e.a], b = mesh.positions[e.b];
    let p;
    if (faces.length < 2) {
      p = midpoint(a, b);
    } else {
      const opposite = faces.map((fi) => mesh.faces[fi].find((v) => v !== e.a && v !== e.b));
      p = add(scale(add(a, b), 3 / 8),
        scale(add(mesh.positions[opposite[0]], mesh.positions[opposite[1]]), 1 / 8));
    }
    positions.push(p);
    return positions.length - 1;
  });
  // Even (original) vertices with Loop beta weights.
  const adj = mesh.vertexAdjacency();
  const vertId = mesh.positions.map((p, v) => {
    const neighbours = [...adj[v]];
    const n = neighbours.length;
    let np;
    if (he.isBoundaryVertex(v)) {
      const bn = [];
      for (const heId of he.vertexOutgoing(v)) {
        if (he.halfEdges[heId].twin === -1) bn.push(he.destination(heId));
      }
      const outgoing = he.vertexOutgoing(v);
      if (outgoing.length) {
        const fp = he.halfEdges[outgoing[0]].prev;
        if (he.halfEdges[fp].twin === -1) bn.push(he.halfEdges[fp].origin);
      }
      const uniq = [...new Set(bn)];
      np = uniq.length === 2
        ? add(scale(p, 0.75), scale(add(mesh.positions[uniq[0]], mesh.positions[uniq[1]]), 0.125))
        : [...p];
    } else if (n === 0) {
      np = [...p];
    } else {
      const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
      const sum = neighbours.reduce((s, u) => add(s, mesh.positions[u]), [0, 0, 0]);
      np = add(scale(p, 1 - n * beta), scale(sum, beta));
    }
    positions.push(np);
    return positions.length - 1;
  });
  const faces = [];
  const ev = (a, b) => edgeVert[edgeIdOf.get(a < b ? `${a}_${b}` : `${b}_${a}`)];
  for (const [a, b, c] of mesh.faces) {
    const ab = ev(a, b), bc = ev(b, c), ca = ev(c, a);
    faces.push([vertId[a], ab, ca], [vertId[b], bc, ab],
      [vertId[c], ca, bc], [ab, bc, ca]);
  }
  return new Mesh(positions, faces, { name: `${mesh.name}-loop` });
}

// ---- triangulation / quad conversion ----
export function triangulate(mesh) {
  const faces = [], faceUVs = mesh.faceUVs ? [] : null, groups = mesh.groups ? [] : null;
  mesh.faces.forEach((f, fi) => {
    for (let i = 1; i + 1 < f.length; i++) {
      faces.push([f[0], f[i], f[i + 1]]);
      if (faceUVs) faceUVs.push([mesh.faceUVs[fi][0], mesh.faceUVs[fi][i], mesh.faceUVs[fi][i + 1]]);
      if (groups) groups.push(mesh.groups[fi]);
    }
  });
  return new Mesh(mesh.positions, faces, { faceUVs, groups, name: mesh.name });
}
// Merge coplanar adjacent triangles back into quads where possible
// (greedy pairing across the longest shared edge).
export function quadify(mesh, { angleTolerance = 0.01 } = {}) {
  const tri = mesh.isTriangleMesh() ? mesh.clone() : triangulate(mesh);
  const edgeMap = tri.edgeFaceMap();
  const used = new Set();
  const faces = [];
  // Candidate pairs sorted by shared edge length descending.
  const candidates = [];
  for (const [key, uses] of edgeMap) {
    if (uses.length !== 2) continue;
    const [a, b] = key.split('_').map(Number);
    candidates.push({ a, b, f1: uses[0].face, f2: uses[1].face,
      len: length(sub(tri.positions[b], tri.positions[a])) });
  }
  candidates.sort((x, y) => y.len - x.len);
  for (const { a, b, f1, f2 } of candidates) {
    if (used.has(f1) || used.has(f2)) continue;
    const n1 = tri.faceNormal(f1), n2 = tri.faceNormal(f2);
    if (Math.acos(Math.min(1, Math.max(-1, dot(n1, n2)))) > angleTolerance) continue;
    const c = tri.faces[f1].find((v) => v !== a && v !== b);
    const d = tri.faces[f2].find((v) => v !== a && v !== b);
    // Order quad c-a-d-b following f1 winding a->b or b->a.
    const f1face = tri.faces[f1];
    const aIdx = f1face.indexOf(a), bIdx = f1face.indexOf(b);
    const quad = (bIdx === (aIdx + 1) % 3) ? [c, a, d, b] : [c, b, d, a];
    // Convexity check: all cross products same sign around quad.
    const pts = quad.map((v) => tri.positions[v]);
    let ok = true;
    for (let i = 0; i < 4; i++) {
      const e1 = sub(pts[(i + 1) % 4], pts[i]);
      const e2 = sub(pts[(i + 2) % 4], pts[(i + 1) % 4]);
      if (dot(cross(e1, e2), n1) < -EPS) { ok = false; break; }
    }
    if (!ok) continue;
    used.add(f1); used.add(f2);
    faces.push(quad);
  }
  tri.faces.forEach((f, fi) => { if (!used.has(fi)) faces.push([...f]); });
  return new Mesh(tri.positions, faces, { name: `${mesh.name}-quad` });
}

// ---- solidify / mirror / smoothing ----
// Give an open surface thickness: duplicate offset along vertex
// normals, flip the copy, stitch boundary loops.
export function solidify(mesh, { thickness = 0.05 } = {}) {
  const normals = mesh.vertexNormals();
  const positions = mesh.positions.map((p) => [...p]);
  const offsetId = mesh.positions.map((p, i) => {
    positions.push(add(p, scale(normals[i], -thickness)));
    return positions.length - 1;
  });
  const faces = mesh.faces.map((f) => [...f]);
  for (const f of mesh.faces) {
    faces.push(f.map((v) => offsetId[v]).reverse());
  }
  const he = new HalfEdgeMesh(mesh);
  for (const loop of he.boundaryLoops()) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      // Wall must traverse the boundary edge opposite to the top
      // face (b->a) to stay consistently oriented / outward.
      faces.push([b, a, offsetId[a], offsetId[b]]);
    }
  }
  return compactMesh(new Mesh(positions, faces, { name: `${mesh.name}-solid` }));
}
// Mirror across an axis plane through origin; optionally merge+weld
// with the original (classic mirror modifier).
export function mirror(mesh, { axis = 'x', merge = true, weldTolerance = 1e-6 } = {}) {
  const idx = { x: 0, y: 1, z: 2 }[axis];
  const mirrored = mesh.clone();
  mirrored.positions = mirrored.positions.map((p) => {
    const q = [...p]; q[idx] = -q[idx]; return q;
  });
  mirrored.faces = mirrored.faces.map((f) => [...f].reverse());
  if (!merge) return mirrored;
  const positions = [...mesh.positions.map((p) => [...p]), ...mirrored.positions];
  const off = mesh.vertexCount;
  const faces = [...mesh.faces.map((f) => [...f]),
    ...mirrored.faces.map((f) => f.map((v) => v + off))];
  return weldVertices(new Mesh(positions, faces, { name: `${mesh.name}-mirrored` }), weldTolerance);
}
// Laplacian smoothing (shrinks); Taubin alternates +lambda/-mu to
// avoid shrinkage. Boundary vertices can be pinned.
export function smooth(mesh, { iterations = 1, lambda = 0.5, pinBoundary = true } = {}) {
  let positions = mesh.positions.map((p) => [...p]);
  const adj = mesh.vertexAdjacency();
  const he = new HalfEdgeMesh(mesh);
  const boundary = mesh.positions.map((_, v) => pinBoundary && he.isBoundaryVertex(v));
  for (let it = 0; it < iterations; it++) {
    positions = positions.map((p, v) => {
      if (boundary[v] || adj[v].size === 0) return p;
      const avg = centroidOf([...adj[v]].map((u) => positions[u]));
      return lerp(p, avg, lambda);
    });
  }
  const out = mesh.clone();
  out.positions = positions;
  return out;
}
export function taubinSmooth(mesh, { iterations = 5, lambda = 0.5, mu = -0.53 } = {}) {
  let m = mesh;
  for (let i = 0; i < iterations; i++) {
    m = smooth(m, { iterations: 1, lambda });
    m = smooth(m, { iterations: 1, lambda: mu });
  }
  return m;
}
// Push vertices along normals by a constant (inflate/deflate).
export function offsetAlongNormals(mesh, amount) {
  const normals = mesh.vertexNormals();
  const out = mesh.clone();
  out.positions = out.positions.map((p, i) => add(p, scale(normals[i], amount)));
  return out;
}

// ---- decimation-ish: collapse shortest edges ----
// Repeatedly collapse the shortest edge below `maxLength` (or until
// target face count) to its midpoint, dropping degenerate faces.
export function collapseShortEdges(mesh, { maxLength = 0.01, targetFaces = null, maxCollapses = 10000 } = {}) {
  let m = mesh.clone();
  for (let iter = 0; iter < maxCollapses; iter++) {
    if (targetFaces !== null && m.faceCount <= targetFaces) break;
    const edges = m.edges()
      .map(([a, b]) => ({ a, b, len: length(sub(m.positions[b], m.positions[a])) }))
      .sort((x, y) => x.len - y.len);
    const candidate = targetFaces !== null ? edges[0] : edges.find((e) => e.len < maxLength);
    if (!candidate) break;
    if (targetFaces === null && candidate.len >= maxLength) break;
    m = collapseEdge(m, candidate.a, candidate.b);
    if (m.faceCount === 0) break;
  }
  return compactMesh(m);
}
export function collapseEdge(mesh, a, b) {
  const mid = midpoint(mesh.positions[a], mesh.positions[b]);
  const positions = mesh.positions.map((p) => [...p]);
  positions[a] = mid;
  const faces = [];
  for (const f of mesh.faces) {
    const mapped = f.map((v) => (v === b ? a : v));
    const cleaned = mapped.filter((v, i) => v !== mapped[(i + 1) % mapped.length]);
    if (cleaned.length >= 3 && new Set(cleaned).size >= 3) faces.push(cleaned);
  }
  return compactMesh(new Mesh(positions, faces, { name: mesh.name }));
}
// Delete faces (and compact). Returns new mesh.
export function deleteFaces(mesh, faceIndices) {
  const drop = new Set(faceIndices);
  const faces = mesh.faces.filter((_, fi) => !drop.has(fi));
  const faceUVs = mesh.faceUVs ? mesh.faceUVs.filter((_, fi) => !drop.has(fi)) : null;
  const groups = mesh.groups ? mesh.groups.filter((_, fi) => !drop.has(fi)) : null;
  return compactMesh(new Mesh(mesh.positions, faces, { faceUVs, groups, name: mesh.name }));
}
// Fill boundary loops with a triangle fan around the loop centroid
// (or a single n-gon when the loop is planar-ish and fan=false).
export function fillHoles(mesh, { fan = true } = {}) {
  const he = new HalfEdgeMesh(mesh);
  const out = mesh.clone();
  for (const loop of he.boundaryLoops()) {
    if (loop.length < 3) continue;
    if (!fan) {
      // Boundary loop direction follows face winding; cap reverses it.
      out.faces.push([...loop].reverse());
      if (out.faceUVs) out.faceUVs.push(loop.map(() => [0.5, 0.5]));
      if (out.groups) out.groups.push('fill');
    } else {
      const cen = centroidOf(loop.map((v) => mesh.positions[v]));
      const cenId = out.addVertex(cen);
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i], b = loop[(i + 1) % loop.length];
        out.faces.push([b, a, cenId]);
        if (out.faceUVs) out.faceUVs.push([[0, 0], [1, 0], [0.5, 1]]);
        if (out.groups) out.groups.push('fill');
      }
    }
  }
  return out;
}
export { flipFaces };
