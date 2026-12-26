// uv.mjs - UV unwrapping: projections (planar/box/cylindrical/
// spherical), per-face atlas with shelf packing, angle-based island
// flattening (simple LSCM-flavoured relaxation), seam detection and
// UV utilities (transform, pack, check overlap / stretch).
import { Mesh } from './mesh.mjs';
import {
  add, sub, scale, dot, cross, normalize, clamp01, tangentBasis, EPS,
} from './vec.mjs';

function withUVs(mesh, faceUVs) {
  const out = mesh.clone();
  out.faceUVs = faceUVs;
  return out;
}
function boundsUV(faceUVs) {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const f of faceUVs) for (const [u, v] of f) {
    minU = Math.min(minU, u); minV = Math.min(minV, v);
    maxU = Math.max(maxU, u); maxV = Math.max(maxV, v);
  }
  return { minU, minV, maxU, maxV };
}
// Normalize UVs into [0,1]^2 preserving aspect (uniform scale).
export function normalizeUVs(mesh, { margin = 0 } = {}) {
  if (!mesh.faceUVs) return mesh.clone();
  const b = boundsUV(mesh.faceUVs);
  const span = Math.max(b.maxU - b.minU, b.maxV - b.minV) || 1;
  const s = (1 - 2 * margin) / span;
  return withUVs(mesh, mesh.faceUVs.map((f) => f.map(([u, v]) => [
    margin + (u - b.minU) * s, margin + (v - b.minV) * s,
  ])));
}
export function transformUVs(mesh, { scaleUV = [1, 1], offset = [0, 0], rotation = 0 } = {}) {
  if (!mesh.faceUVs) return mesh.clone();
  const c = Math.cos(rotation), s = Math.sin(rotation);
  return withUVs(mesh, mesh.faceUVs.map((f) => f.map(([u, v]) => {
    const x = (u - 0.5) * scaleUV[0], y = (v - 0.5) * scaleUV[1];
    return [0.5 + x * c - y * s + offset[0], 0.5 + x * s + y * c + offset[1]];
  })));
}

// Planar projection along an axis ('x'|'y'|'z') or arbitrary normal.
export function uvPlanar(mesh, { axis = 'y', normal = null } = {}) {
  const n = normal ? normalize(normal)
    : axis === 'x' ? [1, 0, 0] : axis === 'z' ? [0, 0, 1] : [0, 1, 0];
  const { tangent, bitangent } = tangentBasis(n);
  const b = mesh.bounds();
  const faceUVs = mesh.faces.map((f) => f.map((v) => {
    const p = sub(mesh.positions[v], b.center);
    return [dot(p, tangent), dot(p, bitangent)];
  }));
  return normalizeUVs(withUVs(mesh, faceUVs));
}
// Box projection: each face projected along its dominant axis.
export function uvBox(mesh, { scaleUV = 1 } = {}) {
  const b = mesh.bounds();
  const size = Math.max(b.size[0], b.size[1], b.size[2]) || 1;
  const faceUVs = mesh.faces.map((f, fi) => {
    const n = mesh.faceNormal(fi);
    const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
    return f.map((v) => {
      const p = mesh.positions[v];
      let uv;
      if (ax >= ay && ax >= az) uv = [p[2], p[1]];
      else if (ay >= ax && ay >= az) uv = [p[0], p[2]];
      else uv = [p[0], p[1]];
      return [uv[0] / size * scaleUV + 0.5, uv[1] / size * scaleUV + 0.5];
    });
  });
  return withUVs(mesh, faceUVs);
}
// Cylindrical projection around Y (or given axis).
export function uvCylindrical(mesh, { axis = 'y' } = {}) {
  const b = mesh.bounds();
  const faceUVs = mesh.faces.map((f) => {
    // Seam handling: unwrap u within the face so it doesn't stretch
    // across the whole texture.
    let us = f.map((v) => {
      const p = sub(mesh.positions[v], b.center);
      const [a, c] = axis === 'x' ? [p[2], p[1]] : axis === 'z' ? [p[0], p[1]] : [p[0], p[2]];
      return Math.atan2(a, c) / (Math.PI * 2) + 0.5;
    });
    const mid = us[0];
    us = us.map((u) => {
      while (u - mid > 0.5) u -= 1;
      while (u - mid < -0.5) u += 1;
      return u;
    });
    return f.map((v, i) => {
      const p = mesh.positions[v];
      const h = axis === 'x' ? (p[0] - b.min[0]) / (b.size[0] || 1)
        : axis === 'z' ? (p[2] - b.min[2]) / (b.size[2] || 1)
        : (p[1] - b.min[1]) / (b.size[1] || 1);
      return [us[i], clamp01(h)];
    });
  });
  return withUVs(mesh, faceUVs);
}
// Spherical projection around bounds centre.
export function uvSpherical(mesh) {
  const b = mesh.bounds();
  const faceUVs = mesh.faces.map((f) => {
    let us = f.map((v) => {
      const p = sub(mesh.positions[v], b.center);
      return Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5;
    });
    const mid = us[0];
    us = us.map((u) => {
      while (u - mid > 0.5) u -= 1;
      while (u - mid < -0.5) u += 1;
      return u;
    });
    return f.map((v, i) => {
      const p = normalize(sub(mesh.positions[v], b.center));
      const vCoord = Math.acos(Math.min(1, Math.max(-1, p[1]))) / Math.PI;
      return [us[i], 1 - vCoord];
    });
  });
  return withUVs(mesh, faceUVs);
}

// Flatten one face into 2D preserving edge lengths as well as a
// simple fan layout allows: place v0 at origin, v1 on +x, then each
// next vertex by trilateration from v0 and previous vertex.
export function flattenFace(points) {
  const n = points.length;
  const out = new Array(n);
  out[0] = [0, 0];
  if (n === 1) return out;
  const d01 = Math.hypot(...sub(points[1], points[0]));
  out[1] = [d01, 0];
  for (let i = 2; i < n; i++) {
    const d0 = Math.hypot(...sub(points[i], points[0]));
    const dPrev = Math.hypot(...sub(points[i], points[i - 1]));
    const [px, py] = out[i - 1];
    const base = Math.hypot(px, py) || EPS;
    // Circle intersection: centre0=(0,0) r=d0, centrePrev=(px,py) r=dPrev
    const a = (d0 * d0 - dPrev * dPrev + base * base) / (2 * base);
    const h = Math.sqrt(Math.max(0, d0 * d0 - a * a));
    const ux = px / base, uy = py / base;
    // Choose side consistent with polygon orientation (above edge).
    out[i] = [a * ux - h * uy, a * uy + h * ux];
  }
  return out;
}

// Per-face atlas: flatten every face, shelf-pack into [0,1]^2.
export function uvAtlas(mesh, { padding = 0.01 } = {}) {
  const islands = mesh.faces.map((f, fi) => {
    const flat = flattenFace(mesh.facePoints(fi));
    const b = boundsUV([flat]);
    return { fi, flat, w: b.maxU - b.minU, h: b.maxV - b.minV, minU: b.minU, minV: b.minV };
  });
  const packed = packIslands(islands, padding);
  const faceUVs = new Array(mesh.faceCount);
  for (const isl of packed) {
    faceUVs[isl.fi] = isl.flat.map(([u, v]) => [
      (u - isl.minU + isl.x) * isl.scale,
      (v - isl.minV + isl.y) * isl.scale,
    ]);
  }
  return withUVs(mesh, faceUVs);
}
// Shelf packing: sort by height desc, lay out rows; final uniform
// scale fits everything into the unit square.
export function packIslands(islands, padding = 0.01) {
  const sorted = [...islands].sort((a, b) => b.h - a.h);
  const totalArea = sorted.reduce((s, i) => s + (i.w + padding) * (i.h + padding), 0);
  const rowWidth = Math.max(Math.sqrt(totalArea), ...sorted.map((i) => i.w + padding));
  let x = 0, y = 0, rowH = 0;
  for (const isl of sorted) {
    if (x + isl.w > rowWidth && x > 0) { x = 0; y += rowH + padding; rowH = 0; }
    isl.x = x; isl.y = y;
    x += isl.w + padding;
    rowH = Math.max(rowH, isl.h);
  }
  const totalH = y + rowH;
  const scaleFactor = 1 / Math.max(rowWidth, totalH, EPS);
  for (const isl of sorted) {
    isl.x *= 1; isl.y *= 1; isl.scale = scaleFactor;
    isl.x = isl.x; isl.y = isl.y;
  }
  // Store pre-scale offsets; caller multiplies (x+u)*scale via fields:
  for (const isl of sorted) { isl.x = isl.x; isl.y = isl.y; }
  return sorted;
}

// Islands by dihedral angle: faces separated by sharp edges
// (> angleThreshold) or boundary become separate islands. Each
// island is flattened by projecting onto its average normal plane,
// then all islands are shelf-packed. This is the classic
// "smart UV project".
export function uvSmartProject(mesh, { angleThreshold = Math.PI / 3, padding = 0.01 } = {}) {
  const islands = findUVIslands(mesh, angleThreshold);
  const packedInput = [];
  const islandData = islands.map((faceList) => {
    // Average normal.
    let n = [0, 0, 0];
    for (const fi of faceList) n = add(n, scale(mesh.faceNormal(fi), mesh.faceArea(fi)));
    n = Math.hypot(n[0], n[1], n[2]) < 1e-9
      ? mesh.faceNormal(faceList[0]) : normalize(n);
    const { tangent, bitangent } = tangentBasis(n);
    const perFace = new Map();
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    for (const fi of faceList) {
      const uvs = mesh.faces[fi].map((v) => {
        const p = mesh.positions[v];
        const uv = [dot(p, tangent), dot(p, bitangent)];
        minU = Math.min(minU, uv[0]); maxU = Math.max(maxU, uv[0]);
        minV = Math.min(minV, uv[1]); maxV = Math.max(maxV, uv[1]);
        return uv;
      });
      perFace.set(fi, uvs);
    }
    const data = { perFace, w: maxU - minU, h: maxV - minV, minU, minV, x: 0, y: 0, scale: 1 };
    packedInput.push(data);
    return data;
  });
  packIslands(packedInput, padding);
  const faceUVs = new Array(mesh.faceCount);
  for (const data of islandData) {
    for (const [fi, uvs] of data.perFace) {
      faceUVs[fi] = uvs.map(([u, v]) => [
        (u - data.minU + data.x) * data.scale,
        (v - data.minV + data.y) * data.scale,
      ]);
    }
  }
  return withUVs(mesh, faceUVs);
}
export function findUVIslands(mesh, angleThreshold = Math.PI / 3) {
  const adj = mesh.faceAdjacency();
  const visited = new Array(mesh.faceCount).fill(false);
  const islands = [];
  for (let start = 0; start < mesh.faceCount; start++) {
    if (visited[start]) continue;
    const island = [];
    const stack = [start];
    visited[start] = true;
    // Also limit deviation from the seed face normal so a smooth
    // closed surface (sphere/torus) splits into projectable patches
    // instead of one island whose average normal cancels out.
    const seedNormal = mesh.faceNormal(start);
    while (stack.length) {
      const fi = stack.pop();
      island.push(fi);
      for (const nb of adj[fi]) {
        if (visited[nb]) continue;
        const ang = Math.acos(Math.min(1, Math.max(-1,
          dot(mesh.faceNormal(fi), mesh.faceNormal(nb)))));
        const seedAng = Math.acos(Math.min(1, Math.max(-1,
          dot(seedNormal, mesh.faceNormal(nb)))));
        if (ang <= angleThreshold && seedAng <= Math.PI / 2.2) {
          visited[nb] = true;
          stack.push(nb);
        }
      }
    }
    islands.push(island);
  }
  return islands;
}
// Seam edges: boundary edges + edges sharper than threshold.
export function findSeams(mesh, angleThreshold = Math.PI / 3) {
  const seams = [];
  for (const [key, uses] of mesh.edgeFaceMap()) {
    const edge = key.split('_').map(Number);
    if (uses.length !== 2) { seams.push(edge); continue; }
    const ang = Math.acos(Math.min(1, Math.max(-1,
      dot(mesh.faceNormal(uses[0].face), mesh.faceNormal(uses[1].face)))));
    if (ang > angleThreshold) seams.push(edge);
  }
  return seams;
}

// Relax UVs toward preserving 3D edge lengths (spring relaxation in
// UV space, per-corner averaged by shared vertex+island). Simple
// iterative solver; good enough to reduce stretch after projection.
export function relaxUVs(mesh, { iterations = 20, strength = 0.5 } = {}) {
  if (!mesh.faceUVs) return uvPlanar(mesh);
  // Work on per-vertex UVs averaged from corners (seams will blur;
  // documented limitation of this quick relax).
  const vertexUV = mesh.positions.map(() => [0, 0]);
  const counts = new Array(mesh.vertexCount).fill(0);
  mesh.faces.forEach((f, fi) => {
    f.forEach((v, ci) => {
      vertexUV[v][0] += mesh.faceUVs[fi][ci][0];
      vertexUV[v][1] += mesh.faceUVs[fi][ci][1];
      counts[v]++;
    });
  });
  vertexUV.forEach((uv, i) => {
    if (counts[i]) { uv[0] /= counts[i]; uv[1] /= counts[i]; }
  });
  const edges = mesh.edges();
  // Target UV edge length proportional to 3D length, scaled so total
  // UV area roughly matches current.
  const avgRatio = (() => {
    let sum3 = 0, sumUV = 0;
    for (const [a, b] of edges) {
      sum3 += Math.hypot(...sub(mesh.positions[b], mesh.positions[a]));
      sumUV += Math.hypot(vertexUV[b][0] - vertexUV[a][0], vertexUV[b][1] - vertexUV[a][1]);
    }
    return sum3 > EPS ? sumUV / sum3 : 1;
  })();
  for (let it = 0; it < iterations; it++) {
    const delta = vertexUV.map(() => [0, 0]);
    const wsum = new Array(mesh.vertexCount).fill(0);
    for (const [a, b] of edges) {
      const target = Math.hypot(...sub(mesh.positions[b], mesh.positions[a])) * avgRatio;
      const du = vertexUV[b][0] - vertexUV[a][0];
      const dv = vertexUV[b][1] - vertexUV[a][1];
      const cur = Math.hypot(du, dv) || EPS;
      const diff = (cur - target) / cur * 0.5;
      delta[a][0] += du * diff; delta[a][1] += dv * diff;
      delta[b][0] -= du * diff; delta[b][1] -= dv * diff;
      wsum[a]++; wsum[b]++;
    }
    vertexUV.forEach((uv, i) => {
      if (wsum[i]) {
        uv[0] += (delta[i][0] / wsum[i]) * strength * 2;
        uv[1] += (delta[i][1] / wsum[i]) * strength * 2;
      }
    });
  }
  const faceUVs = mesh.faces.map((f) => f.map((v) => [...vertexUV[v]]));
  return normalizeUVs(withUVs(mesh, faceUVs));
}

// Diagnostics: UV area vs 3D area ratio per face (stretch), and
// whether UVs stay inside [0,1]^2.
export function uvStats(mesh) {
  if (!mesh.faceUVs) return { hasUVs: false };
  let uvArea = 0, area3d = 0, maxStretch = 0, minStretch = Infinity;
  mesh.faces.forEach((f, fi) => {
    const uvs = mesh.faceUVs[fi];
    let a = 0;
    for (let i = 1; i + 1 < uvs.length; i++) {
      a += Math.abs((uvs[i][0] - uvs[0][0]) * (uvs[i + 1][1] - uvs[0][1]) -
        (uvs[i + 1][0] - uvs[0][0]) * (uvs[i][1] - uvs[0][1])) / 2;
    }
    const a3 = mesh.faceArea(fi);
    uvArea += a; area3d += a3;
    if (a3 > EPS && a > EPS) {
      const ratio = Math.sqrt(a / a3);
      maxStretch = Math.max(maxStretch, ratio);
      minStretch = Math.min(minStretch, ratio);
    }
  });
  const b = boundsUV(mesh.faceUVs);
  return {
    hasUVs: true,
    uvArea, area3d,
    bounds: b,
    insideUnitSquare: b.minU >= -1e-6 && b.minV >= -1e-6 && b.maxU <= 1 + 1e-6 && b.maxV <= 1 + 1e-6,
    stretchRatio: minStretch === Infinity ? 1 : maxStretch / minStretch,
  };
}
// Checkerboard-friendly: assign each face a solid UV tile index
// (for debug materials). Returns mesh with UVs at tile centres.
export function uvDebugTiles(mesh, tilesPerRow = 8) {
  const faceUVs = mesh.faces.map((f, fi) => {
    const tx = fi % tilesPerRow, ty = Math.floor(fi / tilesPerRow) % tilesPerRow;
    const u = (tx + 0.5) / tilesPerRow, v = (ty + 0.5) / tilesPerRow;
    return f.map(() => [u, v]);
  });
  return withUVs(mesh, faceUVs);
}
export { Mesh };
