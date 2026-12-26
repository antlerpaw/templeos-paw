// primitives.mjs - parametric primitive meshes with sensible UVs.
// All primitives are centred at the origin, Y-up, outward winding.
import { Mesh, weldVertices, ensureOutward } from './mesh.mjs';
import { normalize, add, scale } from './vec.mjs';

function quadUVs() { return [[0, 0], [1, 0], [1, 1], [0, 1]]; }

// Axis-aligned box; segments subdivide each face into a grid.
export function box({ width = 1, height = 1, depth = 1, segX = 1, segY = 1, segZ = 1 } = {}) {
  const hx = width / 2, hy = height / 2, hz = depth / 2;
  // Each face: origin corner, u axis, v axis, u length, v length, segs.
  // Winding chosen so normal = cross(u, v) points outward.
  const faceDefs = [
    { o: [-hx, -hy, hz], u: [1, 0, 0], v: [0, 1, 0], lu: width, lv: height, su: segX, sv: segY }, // +Z
    { o: [hx, -hy, -hz], u: [-1, 0, 0], v: [0, 1, 0], lu: width, lv: height, su: segX, sv: segY }, // -Z
    { o: [hx, -hy, hz], u: [0, 0, -1], v: [0, 1, 0], lu: depth, lv: height, su: segZ, sv: segY }, // +X
    { o: [-hx, -hy, -hz], u: [0, 0, 1], v: [0, 1, 0], lu: depth, lv: height, su: segZ, sv: segY }, // -X
    { o: [-hx, hy, hz], u: [1, 0, 0], v: [0, 0, -1], lu: width, lv: depth, su: segX, sv: segZ }, // +Y
    { o: [-hx, -hy, -hz], u: [1, 0, 0], v: [0, 0, 1], lu: width, lv: depth, su: segX, sv: segZ }, // -Y
  ];
  const positions = [], faces = [], faceUVs = [];
  for (const fd of faceDefs) {
    const base = positions.length;
    for (let j = 0; j <= fd.sv; j++) {
      for (let i = 0; i <= fd.su; i++) {
        const p = add(fd.o, add(scale(fd.u, (i / fd.su) * fd.lu), scale(fd.v, (j / fd.sv) * fd.lv)));
        positions.push(p);
      }
    }
    for (let j = 0; j < fd.sv; j++) {
      for (let i = 0; i < fd.su; i++) {
        const a = base + j * (fd.su + 1) + i;
        const b = a + 1, c = a + fd.su + 2, d = a + fd.su + 1;
        faces.push([a, b, c, d]);
        faceUVs.push([
          [i / fd.su, j / fd.sv], [(i + 1) / fd.su, j / fd.sv],
          [(i + 1) / fd.su, (j + 1) / fd.sv], [i / fd.su, (j + 1) / fd.sv],
        ]);
      }
    }
  }
  // Weld so the box is a closed manifold (UVs become approximate at
  // seams, which is fine for editing; exporters can re-unwrap).
  const welded = weldVertices(new Mesh(positions, faces, { faceUVs, name: 'box' }), 1e-9);
  welded.name = 'box';
  return welded;
}
export function cube(size = 1, segments = 1) {
  return box({ width: size, height: size, depth: size, segX: segments, segY: segments, segZ: segments });
}

// Flat grid in XZ plane facing +Y.
export function plane({ width = 1, depth = 1, segX = 1, segZ = 1 } = {}) {
  const positions = [], faces = [], faceUVs = [];
  for (let j = 0; j <= segZ; j++) {
    for (let i = 0; i <= segX; i++) {
      positions.push([(i / segX - 0.5) * width, 0, (j / segZ - 0.5) * depth]);
    }
  }
  for (let j = 0; j < segZ; j++) {
    for (let i = 0; i < segX; i++) {
      const a = j * (segX + 1) + i, b = a + 1, c = a + segX + 2, d = a + segX + 1;
      // +Y normal needs clockwise seen from above in XZ (x right, z toward viewer)
      faces.push([a, d, c, b]);
      faceUVs.push([[i / segX, j / segZ], [i / segX, (j + 1) / segZ],
        [(i + 1) / segX, (j + 1) / segZ], [(i + 1) / segX, j / segZ]]);
    }
  }
  return new Mesh(positions, faces, { faceUVs, name: 'plane' });
}

// UV sphere (lat/long). Poles are single vertices, quads elsewhere.
export function sphere({ radius = 0.5, widthSegs = 24, heightSegs = 16 } = {}) {
  const positions = [[0, radius, 0]];
  const faces = [], faceUVs = [];
  for (let j = 1; j < heightSegs; j++) {
    const phi = (j / heightSegs) * Math.PI; // from +Y
    for (let i = 0; i < widthSegs; i++) {
      const theta = (i / widthSegs) * Math.PI * 2;
      positions.push([
        radius * Math.sin(phi) * Math.sin(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.cos(theta),
      ]);
    }
  }
  const south = positions.length;
  positions.push([0, -radius, 0]);
  const ringStart = (j) => 1 + (j - 1) * widthSegs; // j in 1..heightSegs-1
  // North cap triangles.
  for (let i = 0; i < widthSegs; i++) {
    const a = ringStart(1) + i, b = ringStart(1) + ((i + 1) % widthSegs);
    faces.push([0, b, a]);
    faceUVs.push([[ (i + 0.5) / widthSegs, 1], [(i + 1) / widthSegs, 1 - 1 / heightSegs], [i / widthSegs, 1 - 1 / heightSegs]]);
  }
  for (let j = 1; j < heightSegs - 1; j++) {
    for (let i = 0; i < widthSegs; i++) {
      const i2 = (i + 1) % widthSegs;
      const a = ringStart(j) + i, b = ringStart(j) + i2;
      const c = ringStart(j + 1) + i2, d = ringStart(j + 1) + i;
      faces.push([a, b, c, d]);
      faceUVs.push([
        [i / widthSegs, 1 - j / heightSegs], [(i + 1) / widthSegs, 1 - j / heightSegs],
        [(i + 1) / widthSegs, 1 - (j + 1) / heightSegs], [i / widthSegs, 1 - (j + 1) / heightSegs],
      ]);
    }
  }
  const lastRing = ringStart(heightSegs - 1);
  for (let i = 0; i < widthSegs; i++) {
    const a = lastRing + i, b = lastRing + ((i + 1) % widthSegs);
    faces.push([a, b, south]);
    faceUVs.push([[i / widthSegs, 1 / heightSegs], [(i + 1) / widthSegs, 1 / heightSegs], [(i + 0.5) / widthSegs, 0]]);
  }
  return ensureOutward(new Mesh(positions, faces, { faceUVs, name: 'sphere' }));
}

// Icosphere: subdivided icosahedron projected to radius.
export function icosphere({ radius = 0.5, subdivisions = 2 } = {}) {
  const t = (1 + Math.sqrt(5)) / 2;
  let positions = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((p) => scale(normalize(p), radius));
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < subdivisions; s++) {
    const midCache = new Map();
    const midpoint = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (!midCache.has(key)) {
        const m = scale(normalize(add(positions[a], positions[b])), radius);
        midCache.set(key, positions.length);
        positions.push(m);
      }
      return midCache.get(key);
    };
    const next = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return ensureOutward(new Mesh(positions, faces, { name: 'icosphere' }));
}

// Cylinder along Y; radiusTop=0 gives a cone-ish apex ring (use cone()).
export function cylinder({
  radiusTop = 0.5, radiusBottom = 0.5, height = 1,
  radialSegs = 24, heightSegs = 1, capped = true,
} = {}) {
  const positions = [], faces = [], faceUVs = [];
  for (let j = 0; j <= heightSegs; j++) {
    const v = j / heightSegs;
    const r = radiusBottom + (radiusTop - radiusBottom) * v;
    const y = (v - 0.5) * height;
    for (let i = 0; i < radialSegs; i++) {
      const theta = (i / radialSegs) * Math.PI * 2;
      positions.push([r * Math.sin(theta), y, r * Math.cos(theta)]);
    }
  }
  for (let j = 0; j < heightSegs; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const i2 = (i + 1) % radialSegs;
      const a = j * radialSegs + i, b = j * radialSegs + i2;
      const c = (j + 1) * radialSegs + i2, d = (j + 1) * radialSegs + i;
      faces.push([a, b, c, d]);
      faceUVs.push([[i / radialSegs, j / heightSegs], [(i + 1) / radialSegs, j / heightSegs],
        [(i + 1) / radialSegs, (j + 1) / heightSegs], [i / radialSegs, (j + 1) / heightSegs]]);
    }
  }
  if (capped) {
    const topCenter = positions.length;
    positions.push([0, height / 2, 0]);
    const bottomCenter = positions.length;
    positions.push([0, -height / 2, 0]);
    const topRing = heightSegs * radialSegs;
    for (let i = 0; i < radialSegs; i++) {
      const i2 = (i + 1) % radialSegs;
      if (radiusTop > 1e-9) {
        faces.push([topCenter, topRing + i, topRing + i2]);
        faceUVs.push([[0.5, 0.5], [0.5 + 0.5 * Math.sin(i / radialSegs * 6.283), 0.5 + 0.5 * Math.cos(i / radialSegs * 6.283)],
          [0.5 + 0.5 * Math.sin((i + 1) / radialSegs * 6.283), 0.5 + 0.5 * Math.cos((i + 1) / radialSegs * 6.283)]]);
      }
      if (radiusBottom > 1e-9) {
        faces.push([bottomCenter, i2, i]);
        faceUVs.push([[0.5, 0.5], [0.5, 0], [0.5, 0]]);
      }
    }
  }
  return ensureOutward(new Mesh(positions, faces, { faceUVs, name: 'cylinder' }));
}
export function cone({ radius = 0.5, height = 1, radialSegs = 24 } = {}) {
  const m = cylinder({ radiusTop: 0, radiusBottom: radius, height, radialSegs, capped: true });
  m.name = 'cone';
  return weldVertices(m, 1e-9);
}

// Torus in XZ plane (axis = Y).
export function torus({ radius = 0.35, tube = 0.15, radialSegs = 32, tubeSegs = 16 } = {}) {
  const positions = [], faces = [], faceUVs = [];
  for (let i = 0; i < radialSegs; i++) {
    const theta = (i / radialSegs) * Math.PI * 2;
    const cx = radius * Math.cos(theta), cz = radius * Math.sin(theta);
    for (let j = 0; j < tubeSegs; j++) {
      const phi = (j / tubeSegs) * Math.PI * 2;
      const r = radius + tube * Math.cos(phi);
      positions.push([r * Math.cos(theta), tube * Math.sin(phi), r * Math.sin(theta)]);
      void cx; void cz;
    }
  }
  for (let i = 0; i < radialSegs; i++) {
    const i2 = (i + 1) % radialSegs;
    for (let j = 0; j < tubeSegs; j++) {
      const j2 = (j + 1) % tubeSegs;
      const a = i * tubeSegs + j, b = i2 * tubeSegs + j;
      const c = i2 * tubeSegs + j2, d = i * tubeSegs + j2;
      faces.push([a, b, c, d]);
      faceUVs.push([[i / radialSegs, j / tubeSegs], [(i + 1) / radialSegs, j / tubeSegs],
        [(i + 1) / radialSegs, (j + 1) / tubeSegs], [i / radialSegs, (j + 1) / tubeSegs]]);
    }
  }
  return ensureOutward(new Mesh(positions, faces, { faceUVs, name: 'torus' }));
}

// Regular n-gon prism (like a coin / nut blank).
export function prism({ radius = 0.5, height = 1, sides = 6 } = {}) {
  return cylinder({ radiusTop: radius, radiusBottom: radius, height, radialSegs: sides, capped: true });
}

// Pyramid with n-gon base.
export function pyramid({ radius = 0.5, height = 1, sides = 4 } = {}) {
  const positions = [];
  for (let i = 0; i < sides; i++) {
    const theta = (i / sides) * Math.PI * 2 + Math.PI / sides;
    positions.push([radius * Math.sin(theta), -height / 2, radius * Math.cos(theta)]);
  }
  const apex = positions.length;
  positions.push([0, height / 2, 0]);
  const faces = [], faceUVs = [];
  for (let i = 0; i < sides; i++) {
    const i2 = (i + 1) % sides;
    faces.push([i, i2, apex]);
    faceUVs.push([[i / sides, 0], [(i + 1) / sides, 0], [(i + 0.5) / sides, 1]]);
  }
  faces.push([...Array(sides).keys()].reverse());
  faceUVs.push(Array.from({ length: sides }, (_, i) => [i / sides, 0]));
  return ensureOutward(new Mesh(positions, faces, { faceUVs, name: 'pyramid' }));
}

// Flat disc facing +Y.
export function disc({ radius = 0.5, segs = 24, innerRadius = 0 } = {}) {
  const positions = [], faces = [], faceUVs = [];
  if (innerRadius <= 0) {
    positions.push([0, 0, 0]);
    for (let i = 0; i < segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      positions.push([radius * Math.cos(t), 0, radius * Math.sin(t)]);
    }
    for (let i = 0; i < segs; i++) {
      const a = 1 + i, b = 1 + ((i + 1) % segs);
      faces.push([0, b, a]); // +Y
      faceUVs.push([[0.5, 0.5], [0.5, 0], [0.5, 0]]);
    }
  } else {
    for (let i = 0; i < segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      positions.push([innerRadius * Math.cos(t), 0, innerRadius * Math.sin(t)]);
      positions.push([radius * Math.cos(t), 0, radius * Math.sin(t)]);
    }
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      faces.push([i * 2, i2 * 2, i2 * 2 + 1, i * 2 + 1]);
      faceUVs.push(quadUVs());
    }
    // fix winding to +Y
    const m = new Mesh(positions, faces, { faceUVs, name: 'annulus' });
    if (m.faceNormal(0)[1] < 0) m.faces = m.faces.map((f) => [...f].reverse());
    return m;
  }
  return new Mesh(positions, faces, { faceUVs, name: 'disc' });
}

// Capsule: cylinder + hemispherical caps, axis Y.
export function capsule({ radius = 0.25, length = 0.5, radialSegs = 20, capSegs = 8 } = {}) {
  const positions = [], faces = [], faceUVs = [];
  const rings = [];
  // bottom cap rings (phi from -90..0), straight section, top cap.
  const profile = [];
  for (let j = 0; j <= capSegs; j++) {
    const phi = -Math.PI / 2 + (j / capSegs) * (Math.PI / 2);
    profile.push({ r: radius * Math.cos(phi), y: -length / 2 + radius * Math.sin(phi) });
  }
  for (let j = 1; j <= capSegs; j++) {
    const phi = (j / capSegs) * (Math.PI / 2);
    profile.push({ r: radius * Math.cos(phi), y: length / 2 + radius * Math.sin(phi) });
  }
  for (const { r, y } of profile) {
    const ring = [];
    for (let i = 0; i < radialSegs; i++) {
      const t = (i / radialSegs) * Math.PI * 2;
      ring.push(positions.length);
      positions.push([r * Math.sin(t), y, r * Math.cos(t)]);
    }
    rings.push(ring);
  }
  for (let j = 0; j + 1 < rings.length; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const i2 = (i + 1) % radialSegs;
      faces.push([rings[j][i], rings[j][i2], rings[j + 1][i2], rings[j + 1][i]]);
      faceUVs.push(quadUVs());
    }
  }
  const welded = weldVertices(new Mesh(positions, faces, { faceUVs, name: 'capsule' }), 1e-9);
  return ensureOutward(welded);
}

// Platonic solids via known coordinates.
export function tetrahedron(radius = 0.5) {
  const s = radius / Math.sqrt(3);
  const positions = [[s, s, s], [s, -s, -s], [-s, s, -s], [-s, -s, s]]
    .map((p) => scale(normalize(p), radius));
  const faces = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]];
  return ensureOutward(new Mesh(positions, faces, { name: 'tetrahedron' }));
}
export function octahedron(radius = 0.5) {
  const positions = [
    [radius, 0, 0], [-radius, 0, 0], [0, radius, 0],
    [0, -radius, 0], [0, 0, radius], [0, 0, -radius],
  ];
  const faces = [
    [2, 4, 0], [2, 0, 5], [2, 5, 1], [2, 1, 4],
    [3, 0, 4], [3, 5, 0], [3, 1, 5], [3, 4, 1],
  ];
  return ensureOutward(new Mesh(positions, faces, { name: 'octahedron' }));
}
export function dodecahedron(radius = 0.5) {
  // Dual of icosahedron: face centroids of icosphere(0) become verts;
  // simpler: use golden-ratio coordinates and known face list.
  const phi = (1 + Math.sqrt(5)) / 2, ip = 1 / phi;
  const raw = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) raw.push([sx, sy, sz]);
  for (const s1 of [-1, 1]) for (const s2 of [-1, 1]) {
    raw.push([0, s1 * ip, s2 * phi]);
    raw.push([s1 * ip, s2 * phi, 0]);
    raw.push([s1 * phi, 0, s2 * ip]);
  }
  const positions = raw.map((p) => scale(normalize(p), radius));
  // Build faces as convex hull facets via supporting planes: for each
  // triple, keep it if all points lie on one side. 20 verts -> fine.
  const faceSet = new Map();
  const n = positions.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    const a = positions[i], b = positions[j], c = positions[k];
    const normal = normalize([
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ]);
    if (normal[0] === 0 && normal[1] === 0 && normal[2] === 0) continue;
    const d = normal[0] * a[0] + normal[1] * a[1] + normal[2] * a[2];
    let allIn = true, allOut = true;
    const onPlane = [];
    for (let m = 0; m < n; m++) {
      const dm = normal[0] * positions[m][0] + normal[1] * positions[m][1] + normal[2] * positions[m][2] - d;
      if (Math.abs(dm) < 1e-6) onPlane.push(m);
      else if (dm > 0) allIn = false;
      else allOut = false;
    }
    if ((allIn || allOut) && onPlane.length >= 3) {
      const key = [...onPlane].sort((x, y) => x - y).join('_');
      if (!faceSet.has(key)) faceSet.set(key, { verts: onPlane, normal: allOut ? normal : scale(normal, -1) });
    }
  }
  const faces = [];
  for (const { verts, normal } of faceSet.values()) {
    const center = verts.reduce((s, v) => add(s, positions[v]), [0, 0, 0]);
    const cen = scale(center, 1 / verts.length);
    const ref = Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = normalize([ref[1] * normal[2] - ref[2] * normal[1],
      ref[2] * normal[0] - ref[0] * normal[2], ref[0] * normal[1] - ref[1] * normal[0]]);
    const v = [normal[1] * u[2] - normal[2] * u[1],
      normal[2] * u[0] - normal[0] * u[2], normal[0] * u[1] - normal[1] * u[0]];
    const sorted = [...verts].sort((p, q) => {
      const dp = [positions[p][0] - cen[0], positions[p][1] - cen[1], positions[p][2] - cen[2]];
      const dq = [positions[q][0] - cen[0], positions[q][1] - cen[1], positions[q][2] - cen[2]];
      const ap = Math.atan2(dp[0] * v[0] + dp[1] * v[1] + dp[2] * v[2],
        dp[0] * u[0] + dp[1] * u[1] + dp[2] * u[2]);
      const aq = Math.atan2(dq[0] * v[0] + dq[1] * v[1] + dq[2] * v[2],
        dq[0] * u[0] + dq[1] * u[1] + dq[2] * u[2]);
      return ap - aq;
    });
    faces.push(sorted);
  }
  return ensureOutward(new Mesh(positions, faces, { name: 'dodecahedron' }));
}

// Tube swept along a polyline path with parallel-transport-ish frames.
export function tubeAlongPath(points, { radius = 0.1, radialSegs = 12, capped = true } = {}) {
  if (points.length < 2) throw new Error('tubeAlongPath needs at least 2 points');
  const positions = [], faces = [], faceUVs = [];
  let normal = null;
  const rings = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)], next = points[Math.min(points.length - 1, i + 1)];
    const tangent = normalize([next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]]);
    if (!normal) {
      const helper = Math.abs(tangent[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      normal = normalize([
        helper[1] * tangent[2] - helper[2] * tangent[1],
        helper[2] * tangent[0] - helper[0] * tangent[2],
        helper[0] * tangent[1] - helper[1] * tangent[0],
      ]);
    } else {
      // Project previous normal onto plane perpendicular to tangent.
      const d = normal[0] * tangent[0] + normal[1] * tangent[1] + normal[2] * tangent[2];
      normal = normalize([normal[0] - d * tangent[0], normal[1] - d * tangent[1], normal[2] - d * tangent[2]]);
    }
    const binormal = [
      tangent[1] * normal[2] - tangent[2] * normal[1],
      tangent[2] * normal[0] - tangent[0] * normal[2],
      tangent[0] * normal[1] - tangent[1] * normal[0],
    ];
    const ring = [];
    for (let j = 0; j < radialSegs; j++) {
      const t = (j / radialSegs) * Math.PI * 2;
      const dir = add(scale(normal, Math.cos(t)), scale(binormal, Math.sin(t)));
      ring.push(positions.length);
      positions.push(add(points[i], scale(dir, radius)));
    }
    rings.push(ring);
  }
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const j2 = (j + 1) % radialSegs;
      faces.push([rings[i][j], rings[i][j2], rings[i + 1][j2], rings[i + 1][j]]);
      faceUVs.push(quadUVs());
    }
  }
  if (capped) {
    const startC = positions.length; positions.push([...points[0]]);
    const endC = positions.length; positions.push([...points[points.length - 1]]);
    for (let j = 0; j < radialSegs; j++) {
      const j2 = (j + 1) % radialSegs;
      faces.push([startC, rings[0][j2], rings[0][j]]);
      faceUVs.push([[0.5, 0.5], [0, 0], [1, 0]]);
      const last = rings[rings.length - 1];
      faces.push([endC, last[j], last[j2]]);
      faceUVs.push([[0.5, 0.5], [0, 0], [1, 0]]);
    }
  }
  return ensureOutward(new Mesh(positions, faces, { faceUVs, name: 'tube' }));
}

// Lathe: revolve a 2D profile [[r,y],...] around Y axis.
export function lathe(profile, { segs = 32 } = {}) {
  const positions = [], faces = [], faceUVs = [];
  const rings = profile.map(([r, y]) => {
    const ring = [];
    for (let i = 0; i < segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      ring.push(positions.length);
      positions.push([r * Math.sin(t), y, r * Math.cos(t)]);
    }
    return ring;
  });
  for (let j = 0; j + 1 < rings.length; j++) {
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      faces.push([rings[j][i], rings[j][i2], rings[j + 1][i2], rings[j + 1][i]]);
      faceUVs.push(quadUVs());
    }
  }
  const welded = weldVertices(new Mesh(positions, faces, { faceUVs, name: 'lathe' }), 1e-9);
  return welded;
}

// Heightfield grid from a function h(x,z).
export function heightfield({ width = 2, depth = 2, segX = 32, segZ = 32, heightFn = () => 0 } = {}) {
  const m = plane({ width, depth, segX, segZ });
  m.positions = m.positions.map(([x, , z]) => [x, heightFn(x, z), z]);
  m.name = 'heightfield';
  return m;
}

export const PRIMITIVES = {
  box, cube, plane, sphere, icosphere, cylinder, cone, torus,
  prism, pyramid, disc, capsule, tetrahedron, octahedron,
  dodecahedron, lathe, heightfield,
};
export function createPrimitive(name, opts = {}) {
  const fn = PRIMITIVES[name];
  if (!fn) throw new Error(`unknown primitive: ${name}`);
  // cube/tetrahedron/etc take positional args; handle the common ones.
  if (name === 'cube') return cube(opts.size ?? 1, opts.segments ?? 1);
  if (name === 'tetrahedron' || name === 'octahedron' || name === 'dodecahedron') {
    return fn(opts.radius ?? 0.5);
  }
  if (name === 'lathe') return lathe(opts.profile, opts);
  return fn(opts);
}
