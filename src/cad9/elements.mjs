// Finite elements: 2D/3D frame (Euler-Bernoulli + optional Timoshenko),
// truss/bar, geometric stiffness, consistent/lumped mass, end releases.
import { zeros, matMat, transpose, inverse, cloneMat } from "./linalg.mjs";

export function frame2dLocalStiffness(props, L) {
  const { E, A, I } = props;
  const k = zeros(6);
  const ea = (E * A) / L;
  let phi = 0;
  if (props.shearDeformation && props.AvZ) {
    const G = props.G ?? E / 2.6;
    phi = (12 * E * I) / (G * props.AvZ * L * L);
  }
  const ei = E * I;
  const a = (12 * ei) / (Math.pow(L, 3) * (1 + phi));
  const b = (6 * ei) / (L * L * (1 + phi));
  const c = (ei * (4 + phi)) / (L * (1 + phi));
  const d = (ei * (2 - phi)) / (L * (1 + phi));
  k[0][0] = ea;
  k[0][3] = -ea;
  k[3][0] = -ea;
  k[3][3] = ea;
  k[1][1] = a;
  k[1][2] = b;
  k[1][4] = -a;
  k[1][5] = b;
  k[2][1] = b;
  k[2][2] = c;
  k[2][4] = -b;
  k[2][5] = d;
  k[4][1] = -a;
  k[4][2] = -b;
  k[4][4] = a;
  k[4][5] = -b;
  k[5][1] = b;
  k[5][2] = d;
  k[5][4] = -b;
  k[5][5] = c;
  return k;
}
export function frame2dTransform(dx, dy) {
  const L = Math.hypot(dx, dy);
  if (L === 0) throw new Error("zero-length element");
  const c = dx / L;
  const s = dy / L;
  const t = zeros(6);
  const block = [
    [c, s, 0],
    [-s, c, 0],
    [0, 0, 1],
  ];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      t[i][j] = block[i][j];
      t[i + 3][j + 3] = block[i][j];
    }
  return { t, L, c, s };
}
export function frame2dStiffness(props, dx, dy) {
  const { t, L } = frame2dTransform(dx, dy);
  const kLocal = frame2dLocalStiffness(props, L);
  const kGlobal = matMat(transpose(t), matMat(kLocal, t));
  return { kLocal, kGlobal, transform: t, L };
}
// Equivalent nodal load vector (local) for distributed loads wx, wy [N/m]
// plus a transverse point load py at distance a from node 1, axial px.
export function frame2dEquivalentLoads(L, load = {}) {
  const wx = load.wx ?? 0;
  const wy = load.wy ?? 0;
  const p = new Array(6).fill(0);
  p[0] += (wx * L) / 2;
  p[3] += (wx * L) / 2;
  p[1] += (wy * L) / 2;
  p[2] += (wy * L * L) / 12;
  p[4] += (wy * L) / 2;
  p[5] += (-wy * L * L) / 12;
  if (load.py !== undefined && load.py !== 0) {
    const a = load.a ?? L / 2;
    const b = L - a;
    const py = load.py;
    p[1] += (py * b * b * (L + 2 * a)) / Math.pow(L, 3);
    p[2] += (py * a * b * b) / (L * L);
    p[4] += (py * a * a * (L + 2 * b)) / Math.pow(L, 3);
    p[5] += (-py * a * a * b) / (L * L);
  }
  if (load.px !== undefined && load.px !== 0) {
    const a = load.a ?? L / 2;
    p[0] += (load.px * (L - a)) / L;
    p[3] += (load.px * a) / L;
  }
  if (load.mz !== undefined && load.mz !== 0) {
    const a = load.a ?? L / 2;
    const b = L - a;
    const mz = load.mz;
    p[1] += (-6 * mz * a * b) / Math.pow(L, 3);
    p[2] += (mz * b * (2 * a - b)) / (L * L);
    p[4] += (6 * mz * a * b) / Math.pow(L, 3);
    p[5] += (mz * a * (2 * b - a)) / (L * L);
  }
  // Triangular distributed load, zero at node1, w2 at node2 (transverse).
  if (load.wy2 !== undefined && load.wy2 !== 0) {
    const w = load.wy2;
    p[1] += (3 * w * L) / 20;
    p[2] += (w * L * L) / 30;
    p[4] += (7 * w * L) / 20;
    p[5] += (-w * L * L) / 20;
  }
  if (load.wy1 !== undefined && load.wy1 !== 0) {
    const w = load.wy1;
    p[1] += (7 * w * L) / 20;
    p[2] += (w * L * L) / 20;
    p[4] += (3 * w * L) / 20;
    p[5] += (-w * L * L) / 30;
  }
  return p;
}
// Geometric stiffness (local) for axial force N (tensile positive), 2D frame.
export function frame2dGeometricStiffness(N, L) {
  const k = zeros(6);
  const f = N / L;
  const idx = [1, 2, 4, 5];
  const g = [
    [6 / 5, L / 10, -6 / 5, L / 10],
    [L / 10, (2 * L * L) / 15, -L / 10, (-L * L) / 30],
    [-6 / 5, -L / 10, 6 / 5, -L / 10],
    [L / 10, (-L * L) / 30, -L / 10, (2 * L * L) / 15],
  ];
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) k[idx[i]][idx[j]] = f * g[i][j];
  return k;
}
export function frame2dConsistentMass(props, L) {
  const m = (props.density ?? 0) * props.A * L;
  const M = zeros(6);
  const axial = [
    [1 / 3, 1 / 6],
    [1 / 6, 1 / 3],
  ];
  M[0][0] = m * axial[0][0];
  M[0][3] = m * axial[0][1];
  M[3][0] = m * axial[1][0];
  M[3][3] = m * axial[1][1];
  const bend = [
    [156, 22 * L, 54, -13 * L],
    [22 * L, 4 * L * L, 13 * L, -3 * L * L],
    [54, 13 * L, 156, -22 * L],
    [-13 * L, -3 * L * L, -22 * L, 4 * L * L],
  ];
  const idx = [1, 2, 4, 5];
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) M[idx[i]][idx[j]] = (m / 420) * bend[i][j];
  return M;
}
export function frame2dLumpedMass(props, L) {
  const m = (props.density ?? 0) * props.A * L;
  const M = zeros(6);
  M[0][0] = m / 2;
  M[1][1] = m / 2;
  M[3][3] = m / 2;
  M[4][4] = m / 2;
  const rotary = (m * L * L) / 24;
  M[2][2] = rotary;
  M[5][5] = rotary;
  return M;
}
// Static condensation of released DOFs (local indices) with optional
// rotational spring stiffness at a released hinge.
export function condenseReleases(kLocal, pLocal, releases = [], springs = {}) {
  if (!releases.length) return { k: kLocal, p: pLocal, kept: kLocal.map((_, i) => i) };
  const n = kLocal.length;
  const k = cloneMat(kLocal);
  for (const idx of releases) {
    const ks = springs[idx];
    if (ks) k[idx][idx] += ks;
  }
  const kept = [];
  for (let i = 0; i < n; i++) if (!releases.includes(i)) kept.push(i);
  const rel = releases.slice();
  const kAA = kept.map((i) => kept.map((j) => k[i][j]));
  const kAB = kept.map((i) => rel.map((j) => k[i][j]));
  const kBA = rel.map((i) => kept.map((j) => k[i][j]));
  const kBB = rel.map((i) => rel.map((j) => k[i][j]));
  const kBBinv = inverse(kBB);
  const correction = matMat(matMat(kAB, kBBinv), kBA);
  const kCond = kAA.map((row, i) => row.map((v, j) => v - correction[i][j]));
  let pCond = kept.map((i) => pLocal[i]);
  if (pLocal) {
    const pB = rel.map((i) => pLocal[i]);
    const tmp = matMat(kAB, kBBinv);
    pCond = pCond.map((v, i) => {
      let s = v;
      for (let j = 0; j < rel.length; j++) s -= tmp[i][j] * pB[j];
      return s;
    });
  }
  const fullK = zeros(n);
  kept.forEach((gi, i) =>
    kept.forEach((gj, j) => {
      fullK[gi][gj] = kCond[i][j];
    }),
  );
  const fullP = new Array(n).fill(0);
  kept.forEach((gi, i) => {
    fullP[gi] = pCond[i];
  });
  return { k: fullK, p: fullP, kept, released: rel, kBBinv, kBA };
}
// Recover released DOF values from kept displacements: uB = -Kbb^-1 Kba uA
// (+ Kbb^-1 pB when equivalent loads act on released DOFs).
export function recoverReleased(condensed, uLocal, pLocal) {
  const u = uLocal.slice();
  if (!condensed.released) return u;
  const { kept, released, kBBinv, kBA } = condensed;
  const uA = kept.map((i) => uLocal[i]);
  for (let i = 0; i < released.length; i++) {
    let s = 0;
    for (let j = 0; j < kept.length; j++) {
      let rowDot = 0;
      for (let q = 0; q < released.length; q++)
        rowDot += kBBinv[i][q] * kBA[q][j];
      s -= rowDot * uA[j];
    }
    if (pLocal) {
      let sp = 0;
      for (let q = 0; q < released.length; q++)
        sp += kBBinv[i][q] * pLocal[released[q]];
      s += sp;
    }
    u[released[i]] = s;
  }
  return u;
}
export function truss2dStiffness(props, dx, dy) {
  const L = Math.hypot(dx, dy);
  if (L === 0) throw new Error("zero-length truss element");
  const c = dx / L;
  const s = dy / L;
  const ea = (props.E * props.A) / L;
  const k = zeros(4);
  const base = [
    [c * c, c * s, -c * c, -c * s],
    [c * s, s * s, -c * s, -s * s],
    [-c * c, -c * s, c * c, c * s],
    [-c * s, -s * s, c * s, s * s],
  ];
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) k[i][j] = ea * base[i][j];
  return { kGlobal: k, L, c, s };
}
export function truss3dStiffness(props, d) {
  const L = Math.hypot(d[0], d[1], d[2]);
  if (L === 0) throw new Error("zero-length truss element");
  const dir = d.map((v) => v / L);
  const ea = (props.E * props.A) / L;
  const k = zeros(6);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const v = ea * dir[i] * dir[j];
      k[i][j] = v;
      k[i][j + 3] = -v;
      k[i + 3][j] = -v;
      k[i + 3][j + 3] = v;
    }
  return { kGlobal: k, L, dir };
}
export function trussGeometricStiffness2d(N, dx, dy) {
  const L = Math.hypot(dx, dy);
  const c = dx / L;
  const s = dy / L;
  const f = N / L;
  const perp = [
    [s * s, -s * c, -s * s, s * c],
    [-s * c, c * c, s * c, -c * c],
    [-s * s, s * c, s * s, -s * c],
    [s * c, -c * c, -s * c, c * c],
  ];
  return perp.map((row) => row.map((v) => f * v));
}
// ---------- 3D frame element ----------
export function frame3dLocalStiffness(props, L) {
  const { E, G, A, Iy, Iz, J } = props;
  const k = zeros(12);
  const ea = (E * A) / L;
  const gj = (G * J) / L;
  let phiY = 0;
  let phiZ = 0;
  if (props.shearDeformation) {
    if (props.AvY) phiY = (12 * E * Iz) / (G * props.AvY * L * L);
    if (props.AvZ) phiZ = (12 * E * Iy) / (G * props.AvZ * L * L);
  }
  const az = (12 * E * Iz) / (Math.pow(L, 3) * (1 + phiY));
  const bz = (6 * E * Iz) / (L * L * (1 + phiY));
  const cz = (E * Iz * (4 + phiY)) / (L * (1 + phiY));
  const dz = (E * Iz * (2 - phiY)) / (L * (1 + phiY));
  const ay = (12 * E * Iy) / (Math.pow(L, 3) * (1 + phiZ));
  const by = (6 * E * Iy) / (L * L * (1 + phiZ));
  const cy = (E * Iy * (4 + phiZ)) / (L * (1 + phiZ));
  const dy = (E * Iy * (2 - phiZ)) / (L * (1 + phiZ));
  const set = (i, j, v) => {
    k[i][j] = v;
    k[j][i] = v;
  };
  set(0, 0, ea);
  set(0, 6, -ea);
  set(6, 6, ea);
  set(3, 3, gj);
  set(3, 9, -gj);
  set(9, 9, gj);
  // Bending about z (v displacement, theta z): DOFs 1,5,7,11
  set(1, 1, az);
  set(1, 5, bz);
  set(1, 7, -az);
  set(1, 11, bz);
  set(5, 5, cz);
  set(5, 7, -bz);
  set(5, 11, dz);
  set(7, 7, az);
  set(7, 11, -bz);
  set(11, 11, cz);
  // Bending about y (w displacement, theta y): DOFs 2,4,8,10, sign-flipped.
  set(2, 2, ay);
  set(2, 4, -by);
  set(2, 8, -ay);
  set(2, 10, -by);
  set(4, 4, cy);
  set(4, 8, by);
  set(4, 10, dy);
  set(8, 8, ay);
  set(8, 10, by);
  set(10, 10, cy);
  return k;
}
// Local axes: x along element; reference vector picks local z (default global Z,
// or global Y for near-vertical elements). Returns 3x3 rotation rows = local axes.
export function frame3dAxes(d, refVector = null) {
  const L = Math.hypot(d[0], d[1], d[2]);
  if (L === 0) throw new Error("zero-length 3D element");
  const ex = d.map((v) => v / L);
  let ref = refVector;
  if (!ref) ref = Math.abs(ex[2]) < 0.95 ? [0, 0, 1] : [0, 1, 0];
  const dotRef = ex[0] * ref[0] + ex[1] * ref[1] + ex[2] * ref[2];
  let ez = ref.map((v, i) => v - dotRef * ex[i]);
  const ezLen = Math.hypot(ez[0], ez[1], ez[2]);
  if (ezLen < 1e-12) throw new Error("reference vector parallel to element axis");
  ez = ez.map((v) => v / ezLen);
  const ey = [
    ez[1] * ex[2] - ez[2] * ex[1],
    ez[2] * ex[0] - ez[0] * ex[2],
    ez[0] * ex[1] - ez[1] * ex[0],
  ];
  return { ex, ey, ez, L };
}
export function frame3dTransform(d, refVector = null) {
  const { ex, ey, ez, L } = frame3dAxes(d, refVector);
  const r = [ex, ey, ez];
  const t = zeros(12);
  for (let block = 0; block < 4; block++)
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) t[block * 3 + i][block * 3 + j] = r[i][j];
  return { t, L, axes: { ex, ey, ez } };
}
export function frame3dStiffness(props, d, refVector = null) {
  const { t, L, axes } = frame3dTransform(d, refVector);
  const kLocal = frame3dLocalStiffness(props, L);
  const kGlobal = matMat(transpose(t), matMat(kLocal, t));
  return { kLocal, kGlobal, transform: t, L, axes };
}
export function frame3dEquivalentLoads(L, load = {}) {
  const p = new Array(12).fill(0);
  const wx = load.wx ?? 0;
  const wy = load.wy ?? 0;
  const wz = load.wz ?? 0;
  p[0] += (wx * L) / 2;
  p[6] += (wx * L) / 2;
  p[1] += (wy * L) / 2;
  p[5] += (wy * L * L) / 12;
  p[7] += (wy * L) / 2;
  p[11] += (-wy * L * L) / 12;
  p[2] += (wz * L) / 2;
  p[4] += (-wz * L * L) / 12;
  p[8] += (wz * L) / 2;
  p[10] += (wz * L * L) / 12;
  if (load.py) {
    const a = load.a ?? L / 2;
    const b = L - a;
    p[1] += (load.py * b * b * (L + 2 * a)) / Math.pow(L, 3);
    p[5] += (load.py * a * b * b) / (L * L);
    p[7] += (load.py * a * a * (L + 2 * b)) / Math.pow(L, 3);
    p[11] += (-load.py * a * a * b) / (L * L);
  }
  if (load.pz) {
    const a = load.a ?? L / 2;
    const b = L - a;
    p[2] += (load.pz * b * b * (L + 2 * a)) / Math.pow(L, 3);
    p[4] += (-load.pz * a * b * b) / (L * L);
    p[8] += (load.pz * a * a * (L + 2 * b)) / Math.pow(L, 3);
    p[10] += (load.pz * a * a * b) / (L * L);
  }
  if (load.mx) {
    p[3] += load.mx / 2;
    p[9] += load.mx / 2;
  }
  return p;
}
export function frame3dGeometricStiffness(N, L) {
  const k = zeros(12);
  const f = N / L;
  const blocks = [
    { idx: [1, 5, 7, 11], sign: 1 },
    { idx: [2, 4, 8, 10], sign: -1 },
  ];
  for (const { idx, sign } of blocks) {
    const g = [
      [6 / 5, (sign * L) / 10, -6 / 5, (sign * L) / 10],
      [(sign * L) / 10, (2 * L * L) / 15, (-sign * L) / 10, (-L * L) / 30],
      [-6 / 5, (-sign * L) / 10, 6 / 5, (-sign * L) / 10],
      [(sign * L) / 10, (-L * L) / 30, (-sign * L) / 10, (2 * L * L) / 15],
    ];
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) k[idx[i]][idx[j]] += f * g[i][j];
  }
  return k;
}
export function frame3dConsistentMass(props, L) {
  const m = (props.density ?? 0) * props.A * L;
  const M = zeros(12);
  const axialIdx = [0, 6];
  const axial = [
    [1 / 3, 1 / 6],
    [1 / 6, 1 / 3],
  ];
  axialIdx.forEach((gi, i) =>
    axialIdx.forEach((gj, j) => {
      M[gi][gj] = m * axial[i][j];
    }),
  );
  const torsionIdx = [3, 9];
  const ip = (props.Iy + props.Iz) / props.A;
  torsionIdx.forEach((gi, i) =>
    torsionIdx.forEach((gj, j) => {
      M[gi][gj] = m * ip * axial[i][j];
    }),
  );
  const bendZ = [
    [156, 22 * L, 54, -13 * L],
    [22 * L, 4 * L * L, 13 * L, -3 * L * L],
    [54, 13 * L, 156, -22 * L],
    [-13 * L, -3 * L * L, -22 * L, 4 * L * L],
  ];
  const idxZ = [1, 5, 7, 11];
  idxZ.forEach((gi, i) =>
    idxZ.forEach((gj, j) => {
      M[gi][gj] = (m / 420) * bendZ[i][j];
    }),
  );
  const bendY = [
    [156, -22 * L, 54, 13 * L],
    [-22 * L, 4 * L * L, -13 * L, -3 * L * L],
    [54, -13 * L, 156, 22 * L],
    [13 * L, -3 * L * L, 22 * L, 4 * L * L],
  ];
  const idxY = [2, 4, 8, 10];
  idxY.forEach((gi, i) =>
    idxY.forEach((gj, j) => {
      M[gi][gj] = (m / 420) * bendY[i][j];
    }),
  );
  return M;
}
export function frame3dLumpedMass(props, L) {
  const m = (props.density ?? 0) * props.A * L;
  const M = zeros(12);
  for (const i of [0, 1, 2, 6, 7, 8]) M[i][i] = m / 2;
  const rotary = (m * L * L) / 24;
  for (const i of [4, 5, 10, 11]) M[i][i] = rotary;
  const ip = (props.Iy + props.Iz) / props.A;
  M[3][3] = (m * ip) / 2;
  M[9][9] = (m * ip) / 2;
  return M;
}
// Elastic support / spring element between two nodes (or ground when a is null
// handled by the model assembler): diagonal stiffness in global axes.
export function springStiffness(kx, ky, kz = 0) {
  const diag = [kx, ky, kz];
  const k = zeros(6);
  for (let i = 0; i < 3; i++) {
    k[i][i] = diag[i];
    k[i][i + 3] = -diag[i];
    k[i + 3][i] = -diag[i];
    k[i + 3][i + 3] = diag[i];
  }
  return k;
}
// Winkler foundation beam: frame element on elastic foundation, stiffness
// correction by numerical integration of k_s * N^T N with Hermite shapes.
export function winklerBeamStiffness(props, L, ks, width = 1) {
  const k = frame2dLocalStiffness(props, L);
  const gauss = [
    [-0.8611363116, 0.3478548451],
    [-0.3399810436, 0.6521451549],
    [0.3399810436, 0.6521451549],
    [0.8611363116, 0.3478548451],
  ];
  const idx = [1, 2, 4, 5];
  for (const [xi, w] of gauss) {
    const x = ((xi + 1) / 2) * L;
    const s = x / L;
    const shapes = [
      1 - 3 * s * s + 2 * s * s * s,
      L * (s - 2 * s * s + s * s * s),
      3 * s * s - 2 * s * s * s,
      L * (-s * s + s * s * s),
    ];
    const factor = ks * width * w * (L / 2);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++)
        k[idx[i]][idx[j]] += factor * shapes[i] * shapes[j];
  }
  return k;
}
// Cable element: truss with Ernst equivalent modulus for sag.
export function cableEquivalentModulus(E, gamma, Lh, sigma) {
  const sagTerm = (Math.pow(gamma * Lh, 2) * E) / (12 * Math.pow(sigma, 3));
  return E / (1 + sagTerm);
}
export function cableSag(w, L, H) {
  return (w * L * L) / (8 * H);
}
export function cableLengthApprox(L, sag) {
  return L * (1 + (8 / 3) * Math.pow(sag / L, 2) - (32 / 5) * Math.pow(sag / L, 4));
}
// Shape functions for post-processing deflected shape of a 2D frame element.
export function hermiteShapes(s, L) {
  return [
    1 - 3 * s * s + 2 * s * s * s,
    L * (s - 2 * s * s + s * s * s),
    3 * s * s - 2 * s * s * s,
    L * (-s * s + s * s * s),
  ];
}
export function elementDeflection2d(uLocal, L, samples = 11, load = {}, props = null) {
  const pts = [];
  for (let i = 0; i < samples; i++) {
    const s = samples === 1 ? 0 : i / (samples - 1);
    const shapes = hermiteShapes(s, L);
    let v =
      shapes[0] * uLocal[1] +
      shapes[1] * uLocal[2] +
      shapes[2] * uLocal[4] +
      shapes[3] * uLocal[5];
    const u = (1 - s) * uLocal[0] + s * uLocal[3];
    if (props && load.wy) {
      const x = s * L;
      const particular =
        (load.wy * x * x * Math.pow(L - x, 2)) / (24 * props.E * props.I);
      v += particular;
    }
    pts.push({ x: s * L, u, v });
  }
  return pts;
}
