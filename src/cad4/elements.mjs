// Element formulations: truss, beam, CST, Q4, tet4, hex8 and thermal variants.
// DOF conventions:
//   truss2d/beam2d plane problems use per-node DOFs as documented per element.
//   Solid/plate elements use [ux, uy] (2D) or [ux, uy, uz] (3D) per node.
import {
  btDb, cross3, det3, identity, inv2, inv3, matMat, matVec, norm,
  scaleMatrix, transpose, zeroMatrix,
} from './linalg.mjs';
import { getMaterial } from './materials.mjs';
import { signedTriangleArea2d, tetVolume } from './mesh.mjs';

export function elementMaterial(el, fallback) {
  if (el.material !== undefined) return getMaterial(el.material);
  if (fallback !== undefined) return getMaterial(fallback);
  throw new Error(`element ${el.id} has no material`);
}
function sectionOf(el, fallback) {
  const s = el.section ?? fallback;
  if (!s) throw new Error(`element ${el.id} has no section`);
  return s;
}
// ---------- truss / rod ----------
export function truss2dStiffness(p, material, area) {
  const dx = p[1][0] - p[0][0];
  const dy = p[1][1] - p[0][1];
  const length = Math.hypot(dx, dy);
  if (length === 0) throw new Error('zero-length truss element');
  const c = dx / length;
  const s = dy / length;
  const k = (material.E * area) / length;
  const ke = zeroMatrix(4);
  const cc = c * c;
  const cs = c * s;
  const ss = s * s;
  ke[0][0] = k * cc; ke[0][1] = k * cs; ke[0][2] = -k * cc; ke[0][3] = -k * cs;
  ke[1][0] = k * cs; ke[1][1] = k * ss; ke[1][2] = -k * cs; ke[1][3] = -k * ss;
  ke[2][0] = -k * cc; ke[2][1] = -k * cs; ke[2][2] = k * cc; ke[2][3] = k * cs;
  ke[3][0] = -k * cs; ke[3][1] = -k * ss; ke[3][2] = k * cs; ke[3][3] = k * ss;
  return { ke, length, direction: [c, s] };
}
export function truss3dStiffness(p, material, area) {
  const d = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const length = norm(d);
  if (length === 0) throw new Error('zero-length truss element');
  const u = d.map((v) => v / length);
  const k = (material.E * area) / length;
  const ke = zeroMatrix(6);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const v = k * u[i] * u[j];
      ke[i][j] = v;
      ke[i][j + 3] = -v;
      ke[i + 3][j] = -v;
      ke[i + 3][j + 3] = v;
    }
  }
  return { ke, length, direction: u };
}
export function trussMass(length, material, area, dofsPerNode = 2, lumped = false) {
  const n = 2 * dofsPerNode;
  const me = zeroMatrix(n);
  const total = material.rho * area * length;
  if (lumped) {
    for (let i = 0; i < n; i++) me[i][i] = total / 2;
    return me;
  }
  for (let a = 0; a < dofsPerNode; a++) {
    me[a][a] = total / 3;
    me[a + dofsPerNode][a + dofsPerNode] = total / 3;
    me[a][a + dofsPerNode] = total / 6;
    me[a + dofsPerNode][a] = total / 6;
  }
  return me;
}
export function trussStress(p, u, material) {
  const d = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const length = norm(d);
  const dir = d.map((v) => v / length);
  let du;
  if (u.length === 4) {
    du = (u[2] - u[0]) * dir[0] + (u[3] - u[1]) * dir[1];
  } else {
    du = (u[3] - u[0]) * dir[0] + (u[4] - u[1]) * dir[1] + (u[5] - u[2]) * dir[2];
  }
  const strain = du / length;
  return { strain, stress: material.E * strain, length };
}
// ---------- Euler-Bernoulli beam 2D (ux, uy, rz per node) ----------
export function beam2dLocalStiffness(length, material, section) {
  const { E } = material;
  const { area, iz } = section;
  const ke = zeroMatrix(6);
  const ea = (E * area) / length;
  const a = (12 * E * iz) / length ** 3;
  const b = (6 * E * iz) / length ** 2;
  const c = (4 * E * iz) / length;
  const d = (2 * E * iz) / length;
  ke[0][0] = ea; ke[0][3] = -ea;
  ke[3][0] = -ea; ke[3][3] = ea;
  ke[1][1] = a; ke[1][2] = b; ke[1][4] = -a; ke[1][5] = b;
  ke[2][1] = b; ke[2][2] = c; ke[2][4] = -b; ke[2][5] = d;
  ke[4][1] = -a; ke[4][2] = -b; ke[4][4] = a; ke[4][5] = -b;
  ke[5][1] = b; ke[5][2] = d; ke[5][4] = -b; ke[5][5] = c;
  return ke;
}
export function beam2dTransform(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = zeroMatrix(6);
  const block = [[c, s, 0], [-s, c, 0], [0, 0, 1]];
  for (let blk = 0; blk < 2; blk++) {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) t[blk * 3 + i][blk * 3 + j] = block[i][j];
    }
  }
  return t;
}
export function beam2dStiffness(p, material, section) {
  const dx = p[1][0] - p[0][0];
  const dy = p[1][1] - p[0][1];
  const length = Math.hypot(dx, dy);
  if (length === 0) throw new Error('zero-length beam element');
  const angle = Math.atan2(dy, dx);
  const local = beam2dLocalStiffness(length, material, section);
  const t = beam2dTransform(angle);
  const ke = matMat(transpose(t), matMat(local, t));
  return { ke, local, transform: t, length, angle };
}
export function beam2dMass(length, material, section, lumped = false) {
  const me = zeroMatrix(6);
  const m = material.rho * section.area * length;
  if (lumped) {
    me[0][0] = m / 2;
    me[3][3] = m / 2;
    me[1][1] = m / 2;
    me[4][4] = m / 2;
    const rot = (m * length * length) / 24;
    me[2][2] = rot;
    me[5][5] = rot;
    return me;
  }
  const r = material.rho * section.area;
  const l = length;
  me[0][0] = (r * l) / 3; me[0][3] = (r * l) / 6;
  me[3][0] = (r * l) / 6; me[3][3] = (r * l) / 3;
  const f = (r * l) / 420;
  me[1][1] = 156 * f; me[1][2] = 22 * l * f; me[1][4] = 54 * f; me[1][5] = -13 * l * f;
  me[2][1] = 22 * l * f; me[2][2] = 4 * l * l * f; me[2][4] = 13 * l * f;
  me[2][5] = -3 * l * l * f;
  me[4][1] = 54 * f; me[4][2] = 13 * l * f; me[4][4] = 156 * f; me[4][5] = -22 * l * f;
  me[5][1] = -13 * l * f; me[5][2] = -3 * l * l * f; me[5][4] = -22 * l * f;
  me[5][5] = 4 * l * l * f;
  return me;
}
// Consistent nodal loads for uniform transverse load q (force/length, +y local).
export function beam2dUniformLoad(length, q) {
  return Float64Array.from([
    0, (q * length) / 2, (q * length * length) / 12,
    0, (q * length) / 2, -(q * length * length) / 12,
  ]);
}
export function beam2dPointLoad(length, force, a) {
  // Transverse point load at distance a from node 1 (local +y).
  const b = length - a;
  const l = length;
  return Float64Array.from([
    0,
    (force * b * b * (l + 2 * a)) / l ** 3,
    (force * a * b * b) / (l * l),
    0,
    (force * a * a * (l + 2 * b)) / l ** 3,
    -(force * a * a * b) / (l * l),
  ]);
}
// Geometric stiffness (for buckling), local coordinates, axial force N (+tension).
export function beam2dGeometricStiffness(length, axialForce) {
  const ke = zeroMatrix(6);
  const l = length;
  const f = axialForce / l;
  ke[1][1] = (6 / 5) * f; ke[1][2] = (l / 10) * f;
  ke[1][4] = -(6 / 5) * f; ke[1][5] = (l / 10) * f;
  ke[2][1] = (l / 10) * f; ke[2][2] = (2 * l * l / 15) * f;
  ke[2][4] = -(l / 10) * f; ke[2][5] = -(l * l / 30) * f;
  ke[4][1] = -(6 / 5) * f; ke[4][2] = -(l / 10) * f;
  ke[4][4] = (6 / 5) * f; ke[4][5] = -(l / 10) * f;
  ke[5][1] = (l / 10) * f; ke[5][2] = -(l * l / 30) * f;
  ke[5][4] = -(l / 10) * f; ke[5][5] = (2 * l * l / 15) * f;
  return ke;
}
// Recover end forces and extreme fibre stress for a beam2d element.
export function beam2dForces(p, uGlobal, material, section) {
  const { local, transform, length } = beam2dStiffness(p, material, section);
  const uLocal = matVec(transform, uGlobal);
  const forces = matVec(local, uLocal);
  const axialStress = forces[0] / section.area;
  const moment1 = forces[2];
  const moment2 = forces[5];
  const bend1 = Math.abs(moment1) * section.cz / section.iz;
  const bend2 = Math.abs(moment2) * section.cz / section.iz;
  return {
    length,
    axialForce: -forces[0],
    shearForce: forces[1],
    momentStart: moment1,
    momentEnd: moment2,
    axialStress: -axialStress,
    maxBendingStress: Math.max(bend1, bend2),
    maxStress: Math.abs(axialStress) + Math.max(bend1, bend2),
    localDisplacements: uLocal,
    localForces: forces,
  };
}
// ---------- 3D beam (6 DOF per node) ----------
export function beam3dLocalAxes(p, upHint = [0, 0, 1]) {
  const d = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const length = norm(d);
  if (length === 0) throw new Error('zero-length beam3d element');
  const ex = d.map((v) => v / length);
  let up = upHint;
  if (Math.abs(ex[0] * up[0] + ex[1] * up[1] + ex[2] * up[2]) > 0.95) up = [0, 1, 0];
  let ey = cross3(up, ex);
  ey = ey.map((v) => v / norm(ey));
  const ez = cross3(ex, ey);
  return { ex, ey, ez, length };
}
export function beam3dLocalStiffness(length, material, section) {
  const { E } = material;
  const g = material.shearModulus;
  const { area, iy, iz, j } = section;
  const l = length;
  const ke = zeroMatrix(12);
  const ea = (E * area) / l;
  ke[0][0] = ea; ke[0][6] = -ea; ke[6][0] = -ea; ke[6][6] = ea;
  const gj = (g * j) / l;
  ke[3][3] = gj; ke[3][9] = -gj; ke[9][3] = -gj; ke[9][9] = gj;
  // Bending about z (deflection in y).
  const az = (12 * E * iz) / l ** 3;
  const bz = (6 * E * iz) / l ** 2;
  const cz = (4 * E * iz) / l;
  const dz = (2 * E * iz) / l;
  ke[1][1] = az; ke[1][5] = bz; ke[1][7] = -az; ke[1][11] = bz;
  ke[5][1] = bz; ke[5][5] = cz; ke[5][7] = -bz; ke[5][11] = dz;
  ke[7][1] = -az; ke[7][5] = -bz; ke[7][7] = az; ke[7][11] = -bz;
  ke[11][1] = bz; ke[11][5] = dz; ke[11][7] = -bz; ke[11][11] = cz;
  // Bending about y (deflection in z); sign convention flips coupling.
  const ay = (12 * E * iy) / l ** 3;
  const by = (6 * E * iy) / l ** 2;
  const cy = (4 * E * iy) / l;
  const dy = (2 * E * iy) / l;
  ke[2][2] = ay; ke[2][4] = -by; ke[2][8] = -ay; ke[2][10] = -by;
  ke[4][2] = -by; ke[4][4] = cy; ke[4][8] = by; ke[4][10] = dy;
  ke[8][2] = -ay; ke[8][4] = by; ke[8][8] = ay; ke[8][10] = by;
  ke[10][2] = -by; ke[10][4] = dy; ke[10][8] = by; ke[10][10] = cy;
  return ke;
}
export function beam3dStiffness(p, material, section, upHint) {
  const axes = beam3dLocalAxes(p, upHint);
  const local = beam3dLocalStiffness(axes.length, material, section);
  const r = [axes.ex, axes.ey, axes.ez];
  const t = zeroMatrix(12);
  for (let blk = 0; blk < 4; blk++) {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) t[blk * 3 + i][blk * 3 + j] = r[i][j];
    }
  }
  const ke = matMat(transpose(t), matMat(local, t));
  return { ke, local, transform: t, length: axes.length, axes };
}
export function beam3dMass(length, material, section) {
  const me = zeroMatrix(12);
  const r = material.rho * section.area;
  const l = length;
  me[0][0] = (r * l) / 3; me[0][6] = (r * l) / 6;
  me[6][0] = (r * l) / 6; me[6][6] = (r * l) / 3;
  const polar = material.rho * (section.iy + section.iz) * l;
  me[3][3] = polar / 3; me[3][9] = polar / 6;
  me[9][3] = polar / 6; me[9][9] = polar / 3;
  const f = (r * l) / 420;
  // y-bending plane (uy, rz).
  me[1][1] = 156 * f; me[1][5] = 22 * l * f; me[1][7] = 54 * f; me[1][11] = -13 * l * f;
  me[5][1] = 22 * l * f; me[5][5] = 4 * l * l * f; me[5][7] = 13 * l * f;
  me[5][11] = -3 * l * l * f;
  me[7][1] = 54 * f; me[7][5] = 13 * l * f; me[7][7] = 156 * f; me[7][11] = -22 * l * f;
  me[11][1] = -13 * l * f; me[11][5] = -3 * l * l * f; me[11][7] = -22 * l * f;
  me[11][11] = 4 * l * l * f;
  // z-bending plane (uz, ry) with flipped rotation signs.
  me[2][2] = 156 * f; me[2][4] = -22 * l * f; me[2][8] = 54 * f; me[2][10] = 13 * l * f;
  me[4][2] = -22 * l * f; me[4][4] = 4 * l * l * f; me[4][8] = -13 * l * f;
  me[4][10] = -3 * l * l * f;
  me[8][2] = 54 * f; me[8][4] = -13 * l * f; me[8][8] = 156 * f; me[8][10] = 22 * l * f;
  me[10][2] = 13 * l * f; me[10][4] = -3 * l * l * f; me[10][8] = 22 * l * f;
  me[10][10] = 4 * l * l * f;
  return me;
}
// Recover end forces and extreme fibre stress for a beam3d element.
export function beam3dForces(p, uGlobal, material, section, upHint) {
  const { local, transform, length } = beam3dStiffness(p, material, section, upHint);
  const uLocal = matVec(transform, uGlobal);
  const forces = matVec(local, uLocal);
  const axialStress = Math.abs(forces[0]) / section.area;
  const bendZ = Math.max(Math.abs(forces[5]), Math.abs(forces[11]))
    * section.cz / section.iz;
  const bendY = Math.max(Math.abs(forces[4]), Math.abs(forces[10]))
    * section.cy / section.iy;
  const torsionShear = Math.abs(forces[3])
    * Math.max(section.cy, section.cz) / section.j;
  const normalStress = axialStress + bendY + bendZ;
  return {
    length,
    axialForce: -forces[0],
    torque: forces[3],
    momentYStart: forces[4],
    momentZStart: forces[5],
    momentYEnd: forces[10],
    momentZEnd: forces[11],
    axialStress,
    bendingStressY: bendY,
    bendingStressZ: bendZ,
    torsionShearStress: torsionShear,
    maxStress: Math.sqrt(normalStress ** 2 + 3 * torsionShear ** 2),
    localDisplacements: uLocal,
    localForces: forces,
  };
}
// ---------- CST triangle ----------
export function cstShapeGradients(p) {
  const area2 = 2 * signedTriangleArea2d(p);
  if (Math.abs(area2) < 1e-300) throw new Error('degenerate triangle element');
  const b = [
    p[1][1] - p[2][1],
    p[2][1] - p[0][1],
    p[0][1] - p[1][1],
  ];
  const c = [
    p[2][0] - p[1][0],
    p[0][0] - p[2][0],
    p[1][0] - p[0][0],
  ];
  const grads = b.map((bi, i) => [bi / area2, c[i] / area2]);
  return { grads, area: Math.abs(area2) / 2, signedArea: area2 / 2 };
}
export function cstBMatrix(p) {
  const { grads, area } = cstShapeGradients(p);
  const b = zeroMatrix(3, 6);
  for (let i = 0; i < 3; i++) {
    b[0][2 * i] = grads[i][0];
    b[1][2 * i + 1] = grads[i][1];
    b[2][2 * i] = grads[i][1];
    b[2][2 * i + 1] = grads[i][0];
  }
  return { b, area, grads };
}
export function cstStiffness(p, material, thickness, model = 'planeStress') {
  const { b, area } = cstBMatrix(p);
  const d = model === 'planeStrain' ? material.planeStrainD() : material.planeStressD();
  const ke = scaleMatrix(thickness * area, btDb(b, d));
  return { ke, b, d, area };
}
export function cstMass(p, material, thickness, lumped = false) {
  const { area } = cstShapeGradients(p);
  const me = zeroMatrix(6);
  const total = material.rho * thickness * area;
  if (lumped) {
    for (let i = 0; i < 6; i++) me[i][i] = total / 3;
    return me;
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const v = (total / 12) * (i === j ? 2 : 1);
      me[2 * i][2 * j] = v;
      me[2 * i + 1][2 * j + 1] = v;
    }
  }
  return me;
}
export function cstStress(p, u, material, model = 'planeStress') {
  const { b } = cstBMatrix(p);
  const d = model === 'planeStrain' ? material.planeStrainD() : material.planeStressD();
  const strain = matVec(b, u);
  const stress = matVec(d, strain);
  return { strain, stress };
}
export function cstBodyForce(p, thickness, bodyForce) {
  const { area } = cstShapeGradients(p);
  const fe = new Float64Array(6);
  for (let i = 0; i < 3; i++) {
    fe[2 * i] = (thickness * area * bodyForce[0]) / 3;
    fe[2 * i + 1] = (thickness * area * bodyForce[1]) / 3;
  }
  return fe;
}
// Edge traction (force/area) on triangle edge (i,j): consistent nodal loads.
export function edgeTractionLoad(pa, pb, traction, thickness) {
  const length = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
  const f = (thickness * length) / 2;
  return Float64Array.from([
    f * traction[0], f * traction[1], f * traction[0], f * traction[1],
  ]);
}
// ---------- Q4 quadrilateral (2x2 Gauss) ----------
export const GAUSS_2PT = Object.freeze([
  { xi: -1 / Math.sqrt(3), eta: -1 / Math.sqrt(3), w: 1 },
  { xi: 1 / Math.sqrt(3), eta: -1 / Math.sqrt(3), w: 1 },
  { xi: 1 / Math.sqrt(3), eta: 1 / Math.sqrt(3), w: 1 },
  { xi: -1 / Math.sqrt(3), eta: 1 / Math.sqrt(3), w: 1 },
]);
export function quadShape(xi, eta) {
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const n = signs.map(([sx, sy]) => 0.25 * (1 + sx * xi) * (1 + sy * eta));
  const dnDxi = signs.map(([sx, sy]) => 0.25 * sx * (1 + sy * eta));
  const dnDeta = signs.map(([sx, sy]) => 0.25 * sy * (1 + sx * xi));
  return { n, dnDxi, dnDeta };
}
export function quadBMatrix(p, xi, eta) {
  const { n, dnDxi, dnDeta } = quadShape(xi, eta);
  const jac = zeroMatrix(2);
  for (let i = 0; i < 4; i++) {
    jac[0][0] += dnDxi[i] * p[i][0];
    jac[0][1] += dnDxi[i] * p[i][1];
    jac[1][0] += dnDeta[i] * p[i][0];
    jac[1][1] += dnDeta[i] * p[i][1];
  }
  const detJ = det2Safe(jac);
  if (Math.abs(detJ) < 1e-300) throw new Error('degenerate quad element');
  const invJ = inv2(jac);
  const grads = [];
  const b = zeroMatrix(3, 8);
  for (let i = 0; i < 4; i++) {
    const dndx = invJ[0][0] * dnDxi[i] + invJ[0][1] * dnDeta[i];
    const dndy = invJ[1][0] * dnDxi[i] + invJ[1][1] * dnDeta[i];
    grads.push([dndx, dndy]);
    b[0][2 * i] = dndx;
    b[1][2 * i + 1] = dndy;
    b[2][2 * i] = dndy;
    b[2][2 * i + 1] = dndx;
  }
  return { b, detJ, grads, shape: n };
}
function det2Safe(a) {
  return a[0][0] * a[1][1] - a[0][1] * a[1][0];
}
export function quadStiffness(p, material, thickness, model = 'planeStress') {
  const d = model === 'planeStrain' ? material.planeStrainD() : material.planeStressD();
  const ke = zeroMatrix(8);
  let area = 0;
  for (const gp of GAUSS_2PT) {
    const { b, detJ } = quadBMatrix(p, gp.xi, gp.eta);
    const contrib = scaleMatrix(thickness * detJ * gp.w, btDb(b, d));
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) ke[i][j] += contrib[i][j];
    }
    area += detJ * gp.w;
  }
  return { ke, d, area };
}
export function quadMass(p, material, thickness, lumped = false) {
  const me = zeroMatrix(8);
  let area = 0;
  for (const gp of GAUSS_2PT) {
    const { shape, detJ } = quadBMatrix(p, gp.xi, gp.eta);
    area += detJ * gp.w;
    if (lumped) continue;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const v = material.rho * thickness * shape[i] * shape[j] * detJ * gp.w;
        me[2 * i][2 * j] += v;
        me[2 * i + 1][2 * j + 1] += v;
      }
    }
  }
  if (lumped) {
    const total = material.rho * thickness * area;
    for (let i = 0; i < 8; i++) me[i][i] = total / 4;
  }
  return me;
}
export function quadStressAt(p, u, material, xi = 0, eta = 0, model = 'planeStress') {
  const { b } = quadBMatrix(p, xi, eta);
  const d = model === 'planeStrain' ? material.planeStrainD() : material.planeStressD();
  const strain = matVec(b, u);
  return { strain, stress: matVec(d, strain) };
}
export function quadBodyForce(p, thickness, bodyForce) {
  const fe = new Float64Array(8);
  for (const gp of GAUSS_2PT) {
    const { shape, detJ } = quadBMatrix(p, gp.xi, gp.eta);
    for (let i = 0; i < 4; i++) {
      fe[2 * i] += thickness * shape[i] * bodyForce[0] * detJ * gp.w;
      fe[2 * i + 1] += thickness * shape[i] * bodyForce[1] * detJ * gp.w;
    }
  }
  return fe;
}
// ---------- Tet4 ----------
export function tetShapeGradients(p) {
  const m = [
    Float64Array.from([1, p[0][0], p[0][1], p[0][2]]),
    Float64Array.from([1, p[1][0], p[1][1], p[1][2]]),
    Float64Array.from([1, p[2][0], p[2][1], p[2][2]]),
    Float64Array.from([1, p[3][0], p[3][1], p[3][2]]),
  ];
  // Gradients from inverse of the coordinate matrix (rows = nodes).
  const volume = tetVolume(p);
  if (Math.abs(volume) < 1e-300) throw new Error('degenerate tet element');
  // Solve M^T * [a_i, grad_i]^T = e_i via explicit inverse of 4x4 by blocks:
  // use edge matrix E = [p1-p0, p2-p0, p3-p0] columns; grads of N1..N3 are
  // rows of E^-1, grad of N0 is the negative sum.
  const e = zeroMatrix(3);
  for (let i = 0; i < 3; i++) {
    e[i][0] = p[1][i] - p[0][i];
    e[i][1] = p[2][i] - p[0][i];
    e[i][2] = p[3][i] - p[0][i];
  }
  const invE = inv3(e);
  const grads = [[0, 0, 0]];
  for (let a = 0; a < 3; a++) {
    grads.push([invE[a][0], invE[a][1], invE[a][2]]);
  }
  for (let i = 0; i < 3; i++) {
    grads[0][i] = -(grads[1][i] + grads[2][i] + grads[3][i]);
  }
  void m;
  return { grads, volume, absVolume: Math.abs(volume) };
}
export function tetBMatrix(p) {
  const { grads, volume, absVolume } = tetShapeGradients(p);
  const b = zeroMatrix(6, 12);
  for (let i = 0; i < 4; i++) {
    const [gx, gy, gz] = grads[i];
    const c = 3 * i;
    b[0][c] = gx;
    b[1][c + 1] = gy;
    b[2][c + 2] = gz;
    b[3][c] = gy;
    b[3][c + 1] = gx;
    b[4][c + 1] = gz;
    b[4][c + 2] = gy;
    b[5][c] = gz;
    b[5][c + 2] = gx;
  }
  return { b, grads, volume, absVolume };
}
export function tetStiffness(p, material) {
  const { b, absVolume } = tetBMatrix(p);
  const d = material.solidD();
  const ke = scaleMatrix(absVolume, btDb(b, d));
  return { ke, b, d, volume: absVolume };
}
export function tetMass(p, material, lumped = false) {
  const { absVolume } = tetShapeGradients(p);
  const me = zeroMatrix(12);
  const total = material.rho * absVolume;
  if (lumped) {
    for (let i = 0; i < 12; i++) me[i][i] = total / 4;
    return me;
  }
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const v = (total / 20) * (i === j ? 2 : 1);
      for (let a = 0; a < 3; a++) me[3 * i + a][3 * j + a] = v;
    }
  }
  return me;
}
export function tetStress(p, u, material) {
  const { b } = tetBMatrix(p);
  const d = material.solidD();
  const strain = matVec(b, u);
  return { strain, stress: matVec(d, strain) };
}
export function tetBodyForce(p, bodyForce) {
  const { absVolume } = tetShapeGradients(p);
  const fe = new Float64Array(12);
  for (let i = 0; i < 4; i++) {
    for (let a = 0; a < 3; a++) fe[3 * i + a] = (absVolume * bodyForce[a]) / 4;
  }
  return fe;
}
// Face pressure load on tet face (i,j,k): resultant split equally.
export function tetFacePressure(p, pressure, outwardNormal) {
  const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
  const cr = cross3(u, v);
  const area = 0.5 * norm(cr);
  let n = cr.map((x) => x / (2 * area || 1));
  if (outwardNormal) {
    const dotN = n[0] * outwardNormal[0] + n[1] * outwardNormal[1]
      + n[2] * outwardNormal[2];
    if (dotN < 0) n = n.map((x) => -x);
  }
  const fe = new Float64Array(9);
  for (let i = 0; i < 3; i++) {
    for (let a = 0; a < 3; a++) fe[3 * i + a] = (-pressure * area * n[a]) / 3;
  }
  return { fe, area, normal: n };
}
// ---------- Hex8 ----------
export const HEX_SIGNS = Object.freeze([
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
]);
export function hexShape(xi, eta, zeta) {
  const n = [];
  const derivs = [];
  for (const [sx, sy, sz] of HEX_SIGNS) {
    n.push(0.125 * (1 + sx * xi) * (1 + sy * eta) * (1 + sz * zeta));
    derivs.push([
      0.125 * sx * (1 + sy * eta) * (1 + sz * zeta),
      0.125 * sy * (1 + sx * xi) * (1 + sz * zeta),
      0.125 * sz * (1 + sx * xi) * (1 + sy * eta),
    ]);
  }
  return { n, derivs };
}
export function hexBMatrix(p, xi, eta, zeta) {
  const { n, derivs } = hexShape(xi, eta, zeta);
  const jac = zeroMatrix(3);
  for (let i = 0; i < 8; i++) {
    for (let a = 0; a < 3; a++) {
      for (let bIdx = 0; bIdx < 3; bIdx++) {
        jac[a][bIdx] += derivs[i][a] * p[i][bIdx];
      }
    }
  }
  const detJ = det3(jac);
  if (Math.abs(detJ) < 1e-300) throw new Error('degenerate hex element');
  const invJ = inv3(jac);
  const b = zeroMatrix(6, 24);
  const grads = [];
  for (let i = 0; i < 8; i++) {
    const g = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      for (let k = 0; k < 3; k++) g[a] += invJ[a][k] * derivs[i][k];
    }
    grads.push(g);
    const c = 3 * i;
    b[0][c] = g[0];
    b[1][c + 1] = g[1];
    b[2][c + 2] = g[2];
    b[3][c] = g[1];
    b[3][c + 1] = g[0];
    b[4][c + 1] = g[2];
    b[4][c + 2] = g[1];
    b[5][c] = g[2];
    b[5][c + 2] = g[0];
  }
  return { b, detJ, grads, shape: n };
}
const GAUSS_1D = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
export function hexStiffness(p, material) {
  const d = material.solidD();
  const ke = zeroMatrix(24);
  let volume = 0;
  for (const xi of GAUSS_1D) {
    for (const eta of GAUSS_1D) {
      for (const zeta of GAUSS_1D) {
        const { b, detJ } = hexBMatrix(p, xi, eta, zeta);
        const contrib = scaleMatrix(detJ, btDb(b, d));
        for (let i = 0; i < 24; i++) {
          for (let j = 0; j < 24; j++) ke[i][j] += contrib[i][j];
        }
        volume += detJ;
      }
    }
  }
  return { ke, d, volume };
}
export function hexMass(p, material, lumped = false) {
  const me = zeroMatrix(24);
  let volume = 0;
  for (const xi of GAUSS_1D) {
    for (const eta of GAUSS_1D) {
      for (const zeta of GAUSS_1D) {
        const { shape, detJ } = hexBMatrix(p, xi, eta, zeta);
        volume += detJ;
        if (lumped) continue;
        for (let i = 0; i < 8; i++) {
          for (let j = 0; j < 8; j++) {
            const v = material.rho * shape[i] * shape[j] * detJ;
            for (let a = 0; a < 3; a++) me[3 * i + a][3 * j + a] += v;
          }
        }
      }
    }
  }
  if (lumped) {
    const total = material.rho * volume;
    for (let i = 0; i < 24; i++) me[i][i] = total / 8;
  }
  return me;
}
export function hexStressAt(p, u, material, xi = 0, eta = 0, zeta = 0) {
  const { b } = hexBMatrix(p, xi, eta, zeta);
  const strain = matVec(b, u);
  return { strain, stress: matVec(material.solidD(), strain) };
}
// ---------- thermal elements (1 DOF per node) ----------
export function rodThermalStiffness(length, material, area) {
  const k = (material.thermalConductivity * area) / length;
  return [Float64Array.from([k, -k]), Float64Array.from([-k, k])];
}
export function triThermalStiffness(p, material, thickness) {
  const { grads, area } = cstShapeGradients(p);
  const k = material.thermalConductivity;
  const ke = zeroMatrix(3);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      ke[i][j] = thickness * area * k
        * (grads[i][0] * grads[j][0] + grads[i][1] * grads[j][1]);
    }
  }
  return { ke, area, grads };
}
export function quadThermalStiffness(p, material, thickness) {
  const k = material.thermalConductivity;
  const ke = zeroMatrix(4);
  let area = 0;
  for (const gp of GAUSS_2PT) {
    const { grads, detJ } = quadBMatrix(p, gp.xi, gp.eta);
    area += detJ * gp.w;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        ke[i][j] += thickness * k * detJ * gp.w
          * (grads[i][0] * grads[j][0] + grads[i][1] * grads[j][1]);
      }
    }
  }
  return { ke, area };
}
export function tetThermalStiffness(p, material) {
  const { grads, absVolume } = tetShapeGradients(p);
  const k = material.thermalConductivity;
  const ke = zeroMatrix(4);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let dotG = 0;
      for (let a = 0; a < 3; a++) dotG += grads[i][a] * grads[j][a];
      ke[i][j] = absVolume * k * dotG;
    }
  }
  return { ke, volume: absVolume, grads };
}
export function hexThermalStiffness(p, material) {
  const k = material.thermalConductivity;
  const ke = zeroMatrix(8);
  let volume = 0;
  for (const xi of GAUSS_1D) {
    for (const eta of GAUSS_1D) {
      for (const zeta of GAUSS_1D) {
        const { grads, detJ } = hexBMatrix(p, xi, eta, zeta);
        volume += detJ;
        for (let i = 0; i < 8; i++) {
          for (let j = 0; j < 8; j++) {
            let dotG = 0;
            for (let a = 0; a < 3; a++) dotG += grads[i][a] * grads[j][a];
            ke[i][j] += k * detJ * dotG;
          }
        }
      }
    }
  }
  return { ke, volume };
}
// Thermal capacitance (consistent) for tri / tet / quad / hex via shape mass.
export function triThermalCapacitance(p, material, thickness) {
  const { area } = cstShapeGradients(p);
  const total = material.rho * material.specificHeat * thickness * area;
  const ce = zeroMatrix(3);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) ce[i][j] = (total / 12) * (i === j ? 2 : 1);
  }
  return ce;
}
export function tetThermalCapacitance(p, material) {
  const { absVolume } = tetShapeGradients(p);
  const total = material.rho * material.specificHeat * absVolume;
  const ce = zeroMatrix(4);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) ce[i][j] = (total / 20) * (i === j ? 2 : 1);
  }
  return ce;
}
export function quadThermalCapacitance(p, material, thickness) {
  const ce = zeroMatrix(4);
  for (const gp of GAUSS_2PT) {
    const { shape, detJ } = quadBMatrix(p, gp.xi, gp.eta);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        ce[i][j] += material.rho * material.specificHeat * thickness
          * shape[i] * shape[j] * detJ * gp.w;
      }
    }
  }
  return ce;
}
// Convection on a 2D edge (length L, thickness t): h * t * L/6 * [[2,1],[1,2]].
export function edgeConvection(length, thickness, h) {
  const f = (h * thickness * length) / 6;
  return [Float64Array.from([2 * f, f]), Float64Array.from([f, 2 * f])];
}
export function edgeConvectionLoad(length, thickness, h, tAmbient) {
  const f = (h * thickness * length * tAmbient) / 2;
  return Float64Array.from([f, f]);
}
// ---------- dispatch helpers used by assembly ----------
export function structuralDofsPerNode(el) {
  switch (el.type) {
    case 'truss2d': return 2;
    case 'truss3d': return 3;
    case 'beam2d': return 3;
    case 'beam3d': return 6;
    case 'tri3': return 2;
    case 'quad4': return 2;
    case 'tet4': return 3;
    case 'hex8': return 3;
    case 'rod': return 1;
    default: throw new Error(`no DOF layout for ${el.type}`);
  }
}
export function elementStiffness(mesh, el, options = {}) {
  const material = elementMaterial(el, options.material);
  const p = mesh.elementCoords(el);
  const thickness = el.thickness ?? options.thickness ?? 1;
  switch (el.type) {
    case 'truss2d': {
      const area = el.area ?? sectionOf(el, options.section).area;
      return truss2dStiffness(p, material, area).ke;
    }
    case 'truss3d': {
      const area = el.area ?? sectionOf(el, options.section).area;
      return truss3dStiffness(p, material, area).ke;
    }
    case 'beam2d':
      return beam2dStiffness(p, material, sectionOf(el, options.section)).ke;
    case 'beam3d':
      return beam3dStiffness(p, material, sectionOf(el, options.section), el.upHint).ke;
    case 'tri3':
      return cstStiffness(p, material, thickness, options.model).ke;
    case 'quad4':
      return quadStiffness(p, material, thickness, options.model).ke;
    case 'tet4':
      return tetStiffness(p, material).ke;
    case 'hex8':
      return hexStiffness(p, material).ke;
    case 'rod': {
      const area = el.area ?? sectionOf(el, options.section).area;
      const length = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]);
      const k = (material.E * area) / length;
      return [Float64Array.from([k, -k]), Float64Array.from([-k, k])];
    }
    default:
      throw new Error(`no stiffness for ${el.type}`);
  }
}
export function elementMass(mesh, el, options = {}) {
  const material = elementMaterial(el, options.material);
  const p = mesh.elementCoords(el);
  const thickness = el.thickness ?? options.thickness ?? 1;
  const lumped = options.lumped ?? false;
  switch (el.type) {
    case 'truss2d': {
      const area = el.area ?? sectionOf(el, options.section).area;
      const length = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
      return trussMass(length, material, area, 2, lumped);
    }
    case 'truss3d': {
      const area = el.area ?? sectionOf(el, options.section).area;
      const length = norm([p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]]);
      return trussMass(length, material, area, 3, lumped);
    }
    case 'beam2d': {
      const section = sectionOf(el, options.section);
      const length = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
      const local = beam2dMass(length, material, section, lumped);
      const t = beam2dTransform(Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]));
      return matMat(transpose(t), matMat(local, t));
    }
    case 'beam3d': {
      const section = sectionOf(el, options.section);
      const { transform, length } = beam3dStiffness(p, material, section, el.upHint);
      const local = beam3dMass(length, material, section);
      return matMat(transpose(transform), matMat(local, transform));
    }
    case 'tri3':
      return cstMass(p, material, thickness, lumped);
    case 'quad4':
      return quadMass(p, material, thickness, lumped);
    case 'tet4':
      return tetMass(p, material, lumped);
    case 'hex8':
      return hexMass(p, material, lumped);
    default:
      throw new Error(`no mass for ${el.type}`);
  }
}
export function elementThermalStiffness(mesh, el, options = {}) {
  const material = elementMaterial(el, options.material);
  const p = mesh.elementCoords(el);
  const thickness = el.thickness ?? options.thickness ?? 1;
  switch (el.type) {
    case 'tri3': return triThermalStiffness(p, material, thickness).ke;
    case 'quad4': return quadThermalStiffness(p, material, thickness).ke;
    case 'tet4': return tetThermalStiffness(p, material).ke;
    case 'hex8': return hexThermalStiffness(p, material).ke;
    case 'rod':
    case 'truss2d':
    case 'truss3d': {
      const area = el.area ?? sectionOf(el, options.section).area;
      const length = norm([p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]]);
      return rodThermalStiffness(length, material, area);
    }
    default:
      throw new Error(`no thermal stiffness for ${el.type}`);
  }
}
export function elementThermalCapacitance(mesh, el, options = {}) {
  const material = elementMaterial(el, options.material);
  const p = mesh.elementCoords(el);
  const thickness = el.thickness ?? options.thickness ?? 1;
  switch (el.type) {
    case 'tri3': return triThermalCapacitance(p, material, thickness);
    case 'quad4': return quadThermalCapacitance(p, material, thickness);
    case 'tet4': return tetThermalCapacitance(p, material);
    case 'rod':
    case 'truss2d':
    case 'truss3d': {
      const area = el.area ?? sectionOf(el, options.section).area;
      const length = norm([p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]]);
      const total = material.rho * material.specificHeat * area * length;
      return [
        Float64Array.from([total / 3, total / 6]),
        Float64Array.from([total / 6, total / 3]),
      ];
    }
    default:
      throw new Error(`no thermal capacitance for ${el.type}`);
  }
}
export { identity };
