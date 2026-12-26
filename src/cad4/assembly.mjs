// Global assembly, boundary conditions and load application.
import {
  CSRMatrix, TripletBuilder, matVec, norm, subVec,
} from './linalg.mjs';
import {
  beam2dUniformLoad, cstBodyForce, edgeTractionLoad, elementMass,
  elementStiffness, elementThermalCapacitance, elementThermalStiffness,
  quadBodyForce, structuralDofsPerNode, tetBodyForce,
} from './elements.mjs';
import { boundaryEdges } from './mesh.mjs';

export function dofsPerNodeFor(mesh, options = {}) {
  if (options.dofsPerNode) return options.dofsPerNode;
  if (mesh.elements.length === 0) throw new Error('empty mesh has no DOF layout');
  const first = structuralDofsPerNode(mesh.elements[0]);
  for (const el of mesh.elements) {
    if (structuralDofsPerNode(el) !== first) {
      throw new Error('mixed DOF layouts need explicit dofsPerNode and element mapping');
    }
  }
  return first;
}
export function elementDofs(el, dofsPerNode) {
  const dofs = [];
  for (const node of el.nodes) {
    for (let a = 0; a < dofsPerNode; a++) dofs.push(node * dofsPerNode + a);
  }
  return dofs;
}
export function assembleMatrix(mesh, elementFn, options = {}) {
  const dofsPerNode = options.dofsPerNode ?? dofsPerNodeFor(mesh, options);
  const nDof = mesh.nodes.length * dofsPerNode;
  const builder = new TripletBuilder(nDof);
  for (const el of mesh.elements) {
    const ke = elementFn(mesh, el, options);
    builder.addBlock(elementDofs(el, dofsPerNode), ke);
  }
  return { matrix: builder.build(), dofsPerNode, nDof };
}
export function assembleStiffness(mesh, options = {}) {
  return assembleMatrix(mesh, elementStiffness, options);
}
export function assembleMass(mesh, options = {}) {
  return assembleMatrix(mesh, elementMass, options);
}
export function assembleThermal(mesh, options = {}) {
  return assembleMatrix(mesh, elementThermalStiffness, { ...options, dofsPerNode: 1 });
}
export function assembleCapacitance(mesh, options = {}) {
  return assembleMatrix(mesh, elementThermalCapacitance, { ...options, dofsPerNode: 1 });
}
// Boundary condition set: map global DOF -> prescribed value.
export class BoundaryConditions {
  constructor(dofsPerNode) {
    this.dofsPerNode = dofsPerNode;
    this.prescribed = new Map();
  }
  fix(node, component = null, value = 0) {
    if (component === null) {
      for (let a = 0; a < this.dofsPerNode; a++) {
        this.prescribed.set(node * this.dofsPerNode + a, value);
      }
    } else {
      this.prescribed.set(node * this.dofsPerNode + component, value);
    }
    return this;
  }
  fixNodes(nodes, components = null, value = 0) {
    const comps = typeof components === 'number' ? [components] : components;
    for (const node of nodes) {
      if (comps === null) this.fix(node, null, value);
      else for (const c of comps) this.fix(node, c, value);
    }
    return this;
  }
  prescribe(node, component, value) {
    return this.fix(node, component, value);
  }
  release(node, component = null) {
    if (component === null) {
      for (let a = 0; a < this.dofsPerNode; a++) {
        this.prescribed.delete(node * this.dofsPerNode + a);
      }
    } else {
      this.prescribed.delete(node * this.dofsPerNode + component);
    }
    return this;
  }
  get size() {
    return this.prescribed.size;
  }
  constrainedDofs() {
    return [...this.prescribed.keys()].sort((a, b) => a - b);
  }
  freeDofs(nDof) {
    const out = [];
    for (let i = 0; i < nDof; i++) if (!this.prescribed.has(i)) out.push(i);
    return out;
  }
}
// Reduce K u = f with prescribed DOFs: returns free system and expansion.
export function applyBoundaryConditions(matrix, force, bcs) {
  const nDof = force.length;
  const free = bcs.freeDofs(nDof);
  const constrained = bcs.constrainedDofs();
  const kFree = matrix.submatrix(free);
  const rhs = new Float64Array(free.length);
  for (let a = 0; a < free.length; a++) {
    let s = force[free[a]];
    for (const c of constrained) {
      s -= matrix.get(free[a], c) * bcs.prescribed.get(c);
    }
    rhs[a] = s;
  }
  const expand = (uFree) => {
    const u = new Float64Array(nDof);
    for (let a = 0; a < free.length; a++) u[free[a]] = uFree[a];
    for (const c of constrained) u[c] = bcs.prescribed.get(c);
    return u;
  };
  return { kFree, rhs, free, constrained, expand };
}
// Penalty method alternative (keeps full system size).
export function penaltyBoundaryConditions(matrix, force, bcs, penalty = null) {
  const diag = matrix.diagonal();
  let maxDiag = 0;
  for (const d of diag) maxDiag = Math.max(maxDiag, Math.abs(d));
  const p = penalty ?? maxDiag * 1e8;
  const rows = [];
  const cols = [];
  const vals = [];
  for (let i = 0; i < matrix.nRows; i++) {
    for (let k = matrix.rowPtr[i]; k < matrix.rowPtr[i + 1]; k++) {
      rows.push(i);
      cols.push(matrix.colIdx[k]);
      vals.push(matrix.values[k]);
    }
  }
  const rhs = Float64Array.from(force);
  for (const [dof, value] of bcs.prescribed) {
    rows.push(dof);
    cols.push(dof);
    vals.push(p);
    rhs[dof] += p * value;
  }
  const penalized = CSRMatrix.fromTriplets(matrix.nRows, matrix.nCols, rows, cols, vals);
  return { matrix: penalized, rhs, penalty: p };
}
// Reactions at constrained DOFs: r = K u - f.
export function computeReactions(matrix, u, force, bcs) {
  const ku = matrix.matVec(u);
  const reactions = new Map();
  for (const dof of bcs.constrainedDofs()) {
    reactions.set(dof, ku[dof] - force[dof]);
  }
  return reactions;
}
export function reactionSummary(reactions, dofsPerNode) {
  const totals = new Float64Array(dofsPerNode);
  for (const [dof, value] of reactions) totals[dof % dofsPerNode] += value;
  return totals;
}
export function equilibriumError(matrix, u, force, bcs, dofsPerNode) {
  const reactions = computeReactions(matrix, u, force, bcs);
  const totals = reactionSummary(reactions, dofsPerNode);
  const applied = new Float64Array(dofsPerNode);
  for (let i = 0; i < force.length; i++) applied[i % dofsPerNode] += force[i];
  const residual = new Float64Array(dofsPerNode);
  for (let a = 0; a < dofsPerNode; a++) residual[a] = totals[a] + applied[a];
  return { residual, reactions, totals, applied };
}
// Load vector builder.
export class LoadVector {
  constructor(nDof, dofsPerNode) {
    this.force = new Float64Array(nDof);
    this.dofsPerNode = dofsPerNode;
  }
  nodal(node, component, value) {
    this.force[node * this.dofsPerNode + component] += value;
    return this;
  }
  nodalVector(node, vector) {
    for (let a = 0; a < Math.min(vector.length, this.dofsPerNode); a++) {
      this.force[node * this.dofsPerNode + a] += vector[a];
    }
    return this;
  }
  distribute(nodes, component, total) {
    const each = total / nodes.length;
    for (const node of nodes) this.nodal(node, component, each);
    return this;
  }
  addElementLoad(el, fe) {
    const dofs = elementDofs(el, this.dofsPerNode);
    for (let i = 0; i < dofs.length; i++) this.force[dofs[i]] += fe[i];
    return this;
  }
  total(component) {
    let s = 0;
    for (let i = component; i < this.force.length; i += this.dofsPerNode) s += this.force[i];
    return s;
  }
}
// Gravity / body force over all elements of supported types.
export function applyBodyForce(mesh, loads, options = {}) {
  const gravity = options.gravity ?? [0, -9.81, 0];
  const thickness = options.thickness ?? 1;
  for (const el of mesh.elements) {
    const material = options.materialFor
      ? options.materialFor(el)
      : null;
    const density = material?.rho ?? options.density;
    if (density === undefined) throw new Error('body force needs density or materialFor');
    const bf = gravity.map((g) => density * g);
    const p = mesh.elementCoords(el);
    const t = el.thickness ?? thickness;
    let fe = null;
    if (el.type === 'tri3') fe = cstBodyForce(p, t, bf);
    else if (el.type === 'quad4') fe = quadBodyForce(p, t, bf);
    else if (el.type === 'tet4') fe = tetBodyForce(p, bf);
    else if (el.type === 'beam2d' || el.type === 'truss2d') {
      const section = el.section ?? options.section;
      const area = el.area ?? section?.area;
      if (!area) throw new Error('line element body force needs area/section');
      const length = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
      const weight = density * area * length;
      if (el.type === 'beam2d') {
        // Project gravity onto local transverse direction.
        const angle = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]);
        const qLocal = density * area
          * (-Math.sin(angle) * gravity[0] + Math.cos(angle) * gravity[1]);
        const qAxial = density * area
          * (Math.cos(angle) * gravity[0] + Math.sin(angle) * gravity[1]);
        const local = beam2dUniformLoad(length, qLocal);
        local[0] += (qAxial * length) / 2;
        local[3] += (qAxial * length) / 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        fe = new Float64Array(6);
        for (let blk = 0; blk < 2; blk++) {
          const fx = local[blk * 3];
          const fy = local[blk * 3 + 1];
          fe[blk * 3] = c * fx - s * fy;
          fe[blk * 3 + 1] = s * fx + c * fy;
          fe[blk * 3 + 2] = local[blk * 3 + 2];
        }
      } else {
        void weight;
        fe = Float64Array.from([
          (density * area * length * gravity[0]) / 2,
          (density * area * length * gravity[1]) / 2,
          (density * area * length * gravity[0]) / 2,
          (density * area * length * gravity[1]) / 2,
        ]);
      }
    }
    if (fe) loads.addElementLoad(el, fe);
  }
  return loads;
}
// Uniform pressure/traction on boundary edges of a 2D mesh selected by predicate.
export function applyBoundaryTraction(mesh, loads, traction, options = {}) {
  const thickness = options.thickness ?? 1;
  const select = options.select ?? (() => true);
  let appliedEdges = 0;
  for (const edge of boundaryEdges(mesh)) {
    const pa = mesh.coords(edge.a);
    const pb = mesh.coords(edge.b);
    const mid = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
    if (!select(mid, edge)) continue;
    let t = traction;
    if (typeof traction === 'function') {
      // Outward normal from edge direction (CCW boundary assumed).
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const len = Math.hypot(dx, dy) || 1;
      const normal = [dy / len, -dx / len];
      t = traction(mid, normal, edge);
    }
    const fe = edgeTractionLoad(pa, pb, t, thickness);
    loads.force[edge.a * loads.dofsPerNode] += fe[0];
    loads.force[edge.a * loads.dofsPerNode + 1] += fe[1];
    loads.force[edge.b * loads.dofsPerNode] += fe[2];
    loads.force[edge.b * loads.dofsPerNode + 1] += fe[3];
    appliedEdges++;
  }
  return appliedEdges;
}
// Uniform load q (force/length, global direction) on beam2d elements.
export function applyBeamUniformLoad(mesh, loads, qVector, options = {}) {
  const select = options.select ?? (() => true);
  for (const el of mesh.elements) {
    if (el.type !== 'beam2d' || !select(el)) continue;
    const p = mesh.elementCoords(el);
    const dx = p[1][0] - p[0][0];
    const dy = p[1][1] - p[0][1];
    const length = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const qAxial = c * qVector[0] + s * qVector[1];
    const qTrans = -s * qVector[0] + c * qVector[1];
    const local = beam2dUniformLoad(length, qTrans);
    local[0] += (qAxial * length) / 2;
    local[3] += (qAxial * length) / 2;
    const fe = new Float64Array(6);
    for (let blk = 0; blk < 2; blk++) {
      const fx = local[blk * 3];
      const fy = local[blk * 3 + 1];
      fe[blk * 3] = c * fx - s * fy;
      fe[blk * 3 + 1] = s * fx + c * fy;
      fe[blk * 3 + 2] = local[blk * 3 + 2];
    }
    loads.addElementLoad(el, fe);
  }
  return loads;
}
// Thermal load vector from uniform temperature change (plane/solid).
export function thermalLoadVector(mesh, options = {}) {
  const dofsPerNode = options.dofsPerNode ?? dofsPerNodeFor(mesh, options);
  const loads = new LoadVector(mesh.nodes.length * dofsPerNode, dofsPerNode);
  const deltaT = options.deltaT ?? 0;
  for (const el of mesh.elements) {
    const material = options.materialFor?.(el);
    if (!material) throw new Error('thermalLoadVector needs materialFor(el)');
    const p = mesh.elementCoords(el);
    if (el.type === 'tri3' || el.type === 'quad4') {
      const model = options.model ?? 'planeStress';
      const d = model === 'planeStrain' ? material.planeStrainD() : material.planeStressD();
      const epsT = material.thermalStrain(deltaT, model);
      const sigmaT = [0, 1, 2].map((i) => d[i][0] * epsT[0] + d[i][1] * epsT[1]
        + d[i][2] * epsT[2]);
      const thickness = el.thickness ?? options.thickness ?? 1;
      if (el.type === 'tri3') {
        // fe = t*A*B^T*sigmaT with constant B.
        const area2 = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1])
          - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
        const area = Math.abs(area2) / 2;
        const b = [
          (p[1][1] - p[2][1]) / area2,
          (p[2][1] - p[0][1]) / area2,
          (p[0][1] - p[1][1]) / area2,
        ];
        const c = [
          (p[2][0] - p[1][0]) / area2,
          (p[0][0] - p[2][0]) / area2,
          (p[1][0] - p[0][0]) / area2,
        ];
        const fe = new Float64Array(6);
        for (let i = 0; i < 3; i++) {
          fe[2 * i] = thickness * area * (b[i] * sigmaT[0] + c[i] * sigmaT[2]);
          fe[2 * i + 1] = thickness * area * (c[i] * sigmaT[1] + b[i] * sigmaT[2]);
        }
        loads.addElementLoad(el, fe);
      } else {
        throw new Error('thermal load for quad4: use element integration helper');
      }
    } else if (el.type === 'truss2d' || el.type === 'truss3d') {
      const area = el.area ?? (el.section ?? options.section)?.area;
      const force = material.E * area * material.thermalExpansion * deltaT;
      const dvec = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
      const length = norm(dvec);
      const u = dvec.map((v) => v / length);
      const fe = new Float64Array(2 * dofsPerNode);
      for (let a = 0; a < dofsPerNode; a++) {
        fe[a] = -force * u[a];
        fe[a + dofsPerNode] = force * u[a];
      }
      loads.addElementLoad(el, fe);
    } else {
      throw new Error(`thermal load not implemented for ${el.type}`);
    }
  }
  return loads;
}
// Check a stiffness matrix for rigid-body modes (near-zero eigenvalues proxy:
// row sums for translational DOFs should vanish for unsupported structure).
export function rigidBodyCheck(matrix, dofsPerNode, nNodes, nTranslations = null) {
  const modes = [];
  // beam2d has 3 DOFs/node but only 2 translations; tet/beam3d have 3.
  const translations = nTranslations
    ?? (dofsPerNode === 6 ? 3 : Math.min(dofsPerNode, 2));
  for (let a = 0; a < translations; a++) {
    const u = new Float64Array(nNodes * dofsPerNode);
    for (let i = 0; i < nNodes; i++) u[i * dofsPerNode + a] = 1;
    const ku = matrix.matVec(u);
    modes.push({ mode: `translation${a}`, residual: norm(ku) });
  }
  return modes;
}
export function matrixStats(matrix) {
  const diag = matrix.diagonal();
  let minDiag = Infinity;
  let maxDiag = 0;
  for (const d of diag) {
    minDiag = Math.min(minDiag, d);
    maxDiag = Math.max(maxDiag, Math.abs(d));
  }
  return {
    size: matrix.nRows,
    nnz: matrix.nnz,
    density: matrix.nnz / Math.max(1, matrix.nRows * matrix.nCols),
    minDiagonal: minDiag,
    maxDiagonal: maxDiag,
    symmetryError: matrix.symmetryError(),
  };
}
export function residualNorm(matrix, u, force) {
  return norm(subVec(matrix.matVec(u), force));
}
export { matVec };
