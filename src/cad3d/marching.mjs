import { Vec3 } from './vec.mjs';
import { Mesh } from './mesh.mjs';
import { voxelizeSdf } from './sdf.mjs';
const CUBE_CORNERS = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
];
const TETRAHEDRA = [
  [0, 5, 1, 6],
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
];
function interpolate(a, b, va, vb, iso) {
  const denom = vb - va;
  const t = Math.abs(denom) < 1e-12 ? 0.5 : (iso - va) / denom;
  const clamped = Math.max(0, Math.min(1, t));
  return a.lerpTo(b, clamped);
}
function polygonizeTetrahedron(positions, values, iso, emit) {
  const inside = values.map((v) => v < iso);
  const count = inside.filter(Boolean).length;
  if (count === 0 || count === 4) return;
  const edgePoint = (i, j) => interpolate(positions[i], positions[j], values[i], values[j], iso);
  const insideIdx = [0, 1, 2, 3].filter((i) => inside[i]);
  const outsideIdx = [0, 1, 2, 3].filter((i) => !inside[i]);
  if (count === 1) {
    const a = insideIdx[0];
    const pts = outsideIdx.map((o) => edgePoint(a, o));
    emit(pts[0], pts[1], pts[2], positions[a]);
    return;
  }
  if (count === 3) {
    const a = outsideIdx[0];
    const pts = insideIdx.map((o) => edgePoint(a, o));
    const interior = insideIdx
      .map((i) => positions[i])
      .reduce((s, p) => s.add(p), Vec3.zero())
      .scale(1 / 3);
    emit(pts[0], pts[1], pts[2], interior);
    return;
  }
  const [i0, i1] = insideIdx;
  const [o0, o1] = outsideIdx;
  const p00 = edgePoint(i0, o0);
  const p01 = edgePoint(i0, o1);
  const p10 = edgePoint(i1, o0);
  const p11 = edgePoint(i1, o1);
  const interior = positions[i0].add(positions[i1]).scale(0.5);
  emit(p00, p10, p11, interior);
  emit(p00, p11, p01, interior);
}
export function marchingCubesGrid(grid, iso = 0, name = 'marching-cubes') {
  const [nx, ny, nz] = grid.dims;
  const verts = [];
  const faces = [];
  const vertexCache = new Map();
  const addVertex = (p) => {
    const key = `${p.x.toFixed(9)},${p.y.toFixed(9)},${p.z.toFixed(9)}`;
    if (vertexCache.has(key)) return vertexCache.get(key);
    verts.push(p);
    vertexCache.set(key, verts.length - 1);
    return verts.length - 1;
  };
  const emit = (a, b, c, interiorPoint) => {
    const normal = b.sub(a).cross(c.sub(a));
    const centroid = a.add(b).add(c).scale(1 / 3);
    const outward = centroid.sub(interiorPoint);
    let tri = [addVertex(a), addVertex(b), addVertex(c)];
    if (normal.dot(outward) < 0) tri = [tri[0], tri[2], tri[1]];
    if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) faces.push(tri);
  };
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const cornerPos = CUBE_CORNERS.map(([di, dj, dk]) => grid.pointAt(i + di, j + dj, k + dk));
        const cornerVal = CUBE_CORNERS.map(([di, dj, dk]) => grid.get(i + di, j + dj, k + dk));
        const anyInside = cornerVal.some((v) => v < iso);
        const anyOutside = cornerVal.some((v) => v >= iso);
        if (!anyInside || !anyOutside) continue;
        for (const tet of TETRAHEDRA) {
          polygonizeTetrahedron(
            tet.map((idx) => cornerPos[idx]),
            tet.map((idx) => cornerVal[idx]),
            iso,
            emit,
          );
        }
      }
    }
  }
  return new Mesh(verts, faces, name).removeDegenerate(1e-14);
}
export function marchingCubes(sdf, min, max, resolution = 48, name = 'marching-cubes') {
  const grid = voxelizeSdf(sdf, min, max, resolution);
  return marchingCubesGrid(grid, 0, name);
}
export function csgToMesh(sdf, min, max, resolution = 48, name = 'csg') {
  return marchingCubes(sdf, min, max, resolution, name);
}
export function voxelSurfaceMesh(grid, iso = 0, name = 'voxels') {
  const [nx, ny, nz] = grid.dims;
  const verts = [];
  const faces = [];
  const s = grid.voxelSize;
  const dirs = [
    { d: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
    { d: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
    { d: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
    { d: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
    { d: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
    { d: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
  ];
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (grid.get(i, j, k) >= iso) continue;
        const base = grid.pointAt(i, j, k).sub(new Vec3(s / 2, s / 2, s / 2));
        for (const { d, corners } of dirs) {
          if (grid.get(i + d[0], j + d[1], k + d[2]) < iso) continue;
          const start = verts.length;
          for (const c of corners) {
            verts.push(new Vec3(base.x + c[0] * s, base.y + c[1] * s, base.z + c[2] * s));
          }
          faces.push([start, start + 1, start + 2], [start, start + 2, start + 3]);
        }
      }
    }
  }
  return new Mesh(verts, faces, name).weld(1e-9).ensureOutward();
}
export function dualContouringLite(sdf, min, max, resolution = 32, name = 'dual-contouring') {
  const grid = voxelizeSdf(sdf, min, max, resolution);
  const [nx, ny, nz] = grid.dims;
  const cellVertex = new Map();
  const verts = [];
  const cellKey = (i, j, k) => `${i},${j},${k}`;
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const vals = CUBE_CORNERS.map(([di, dj, dk]) => grid.get(i + di, j + dj, k + dk));
        if (!vals.some((v) => v < 0) || !vals.some((v) => v >= 0)) continue;
        const crossings = [];
        const edges = [
          [0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4],
          [0, 4], [1, 5], [2, 6], [3, 7],
        ];
        for (const [a, b] of edges) {
          if ((vals[a] < 0) === (vals[b] < 0)) continue;
          const pa = grid.pointAt(i + CUBE_CORNERS[a][0], j + CUBE_CORNERS[a][1], k + CUBE_CORNERS[a][2]);
          const pb = grid.pointAt(i + CUBE_CORNERS[b][0], j + CUBE_CORNERS[b][1], k + CUBE_CORNERS[b][2]);
          crossings.push(interpolate(pa, pb, vals[a], vals[b], 0));
        }
        if (crossings.length === 0) continue;
        let avg = Vec3.zero();
        for (const c of crossings) avg = avg.add(c);
        avg = avg.scale(1 / crossings.length);
        cellVertex.set(cellKey(i, j, k), verts.length);
        verts.push(avg);
      }
    }
  }
  const faces = [];
  const quad = (a, b, c, d, flip) => {
    if ([a, b, c, d].some((v) => v === undefined)) return;
    if (flip) faces.push([a, c, b], [a, d, c]);
    else faces.push([a, b, c], [a, c, d]);
  };
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const v000 = grid.get(i, j, k);
        if (i + 1 < nx - 1 && j > 0 && k > 0) {
          const v100 = grid.get(i + 1, j, k);
          if ((v000 < 0) !== (v100 < 0)) {
            quad(
              cellVertex.get(cellKey(i, j - 1, k - 1)),
              cellVertex.get(cellKey(i, j, k - 1)),
              cellVertex.get(cellKey(i, j, k)),
              cellVertex.get(cellKey(i, j - 1, k)),
              v000 >= 0,
            );
          }
        }
        if (j + 1 < ny - 1 && i > 0 && k > 0) {
          const v010 = grid.get(i, j + 1, k);
          if ((v000 < 0) !== (v010 < 0)) {
            quad(
              cellVertex.get(cellKey(i - 1, j, k - 1)),
              cellVertex.get(cellKey(i - 1, j, k)),
              cellVertex.get(cellKey(i, j, k)),
              cellVertex.get(cellKey(i, j, k - 1)),
              v000 >= 0,
            );
          }
        }
        if (k + 1 < nz - 1 && i > 0 && j > 0) {
          const v001 = grid.get(i, j, k + 1);
          if ((v000 < 0) !== (v001 < 0)) {
            quad(
              cellVertex.get(cellKey(i - 1, j - 1, k)),
              cellVertex.get(cellKey(i, j - 1, k)),
              cellVertex.get(cellKey(i, j, k)),
              cellVertex.get(cellKey(i - 1, j, k)),
              v000 >= 0,
            );
          }
        }
      }
    }
  }
  return new Mesh(verts, faces, name).removeDegenerate(1e-14);
}
export function estimateMeshQuality(mesh) {
  const welded = mesh.weld(1e-9);
  const edges = welded.edgeMap();
  let boundary = 0;
  let nonManifold = 0;
  for (const e of edges.values()) {
    if (e.faces.length === 1) boundary++;
    if (e.faces.length > 2) nonManifold++;
  }
  let minAngle = Math.PI;
  let maxAspect = 0;
  for (const f of welded.faces) {
    const [a, b, c] = welded.faceVertices(f);
    const sides = [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)];
    const longest = Math.max(...sides);
    const shortest = Math.min(...sides);
    if (shortest > 0) maxAspect = Math.max(maxAspect, longest / shortest);
    const angles = [
      b.sub(a).angleTo(c.sub(a)),
      a.sub(b).angleTo(c.sub(b)),
      a.sub(c).angleTo(b.sub(c)),
    ];
    minAngle = Math.min(minAngle, ...angles);
  }
  return {
    vertices: welded.vertices.length,
    faces: welded.faces.length,
    boundaryEdges: boundary,
    nonManifoldEdges: nonManifold,
    watertight: boundary === 0 && nonManifold === 0 && welded.faces.length > 0,
    euler: welded.eulerCharacteristic(),
    minAngleDeg: (minAngle * 180) / Math.PI,
    maxAspect,
  };
}
