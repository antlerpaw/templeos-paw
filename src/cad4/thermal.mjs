// Steady and transient heat conduction FEM with convection boundaries.
import {
  CSRMatrix, TripletBuilder, axpy, choleskyFactor, choleskySolve, dot,
  norm, scaleVec, subVec,
} from './linalg.mjs';
import {
  assembleCapacitance, assembleThermal, BoundaryConditions,
} from './assembly.mjs';
import {
  edgeConvection, edgeConvectionLoad, elementMaterial,
  triThermalStiffness, tetThermalStiffness,
} from './elements.mjs';
import { boundaryEdges, boundaryFaces } from './mesh.mjs';
import { solveLinearSystem } from './solvers.mjs';

// Add convection (Robin) terms on selected boundary edges of a 2D mesh.
export function convectionTerms(mesh, h, tAmbient, options = {}) {
  const thickness = options.thickness ?? 1;
  const select = options.select ?? (() => true);
  const builder = new TripletBuilder(mesh.nodes.length);
  const load = new Float64Array(mesh.nodes.length);
  let edges = 0;
  for (const edge of boundaryEdges(mesh)) {
    const pa = mesh.coords(edge.a);
    const pb = mesh.coords(edge.b);
    const mid = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
    if (!select(mid, edge)) continue;
    const length = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
    const ke = edgeConvection(length, thickness, h);
    const fe = edgeConvectionLoad(length, thickness, h, tAmbient);
    const dofs = [edge.a, edge.b];
    builder.addBlock(dofs, ke);
    load[edge.a] += fe[0];
    load[edge.b] += fe[1];
    edges++;
  }
  return { matrix: builder.build(), load, edges };
}
// Convection on tet boundary faces: h*A/12 * (1 + delta_ij) pattern.
export function convectionTerms3d(mesh, h, tAmbient, options = {}) {
  const select = options.select ?? (() => true);
  const builder = new TripletBuilder(mesh.nodes.length);
  const load = new Float64Array(mesh.nodes.length);
  let faces = 0;
  for (const face of boundaryFaces(mesh)) {
    const p = face.nodes.map((id) => mesh.coords(id));
    const centroid = [0, 1, 2].map((a) => (p[0][a] + p[1][a] + p[2][a]) / 3);
    if (!select(centroid, face)) continue;
    const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const cr = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const area = 0.5 * norm(cr);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        builder.add(face.nodes[i], face.nodes[j],
          (h * area / 12) * (i === j ? 2 : 1));
      }
      load[face.nodes[i]] += (h * area * tAmbient) / 3;
    }
    faces++;
  }
  return { matrix: builder.build(), load, faces };
}
// Volumetric heat source load (W/m^3, or W/m^2 for 2D with thickness).
export function heatSourceLoad(mesh, source, options = {}) {
  const load = new Float64Array(mesh.nodes.length);
  const thickness = options.thickness ?? 1;
  for (const el of mesh.elements) {
    const p = mesh.elementCoords(el);
    const centroid = [0, 1, 2].map((a) => (
      p.reduce((s, pt) => s + pt[a], 0) / p.length));
    const q = typeof source === 'function' ? source(centroid, el) : source;
    let measure = 0;
    if (el.type === 'tri3') {
      measure = triThermalStiffness(p, elementMaterial(el, options.material), 1).area
        * (el.thickness ?? thickness);
    } else if (el.type === 'tet4') {
      measure = tetThermalStiffness(p, elementMaterial(el, options.material)).volume;
    } else if (el.type === 'quad4') {
      const { quadArea } = options;
      void quadArea;
      measure = (el.thickness ?? thickness)
        * Math.abs((p[2][0] - p[0][0]) * (p[2][1] - p[0][1]));
      // Exact quad area via two triangles:
      const tri = (a, b, c) => Math.abs(
        (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
      measure = (el.thickness ?? thickness)
        * (tri(p[0], p[1], p[2]) + tri(p[0], p[2], p[3]));
    } else {
      continue;
    }
    for (const node of el.nodes) load[node] += (q * measure) / el.nodes.length;
  }
  return load;
}
// Steady conduction solve with Dirichlet BCs and optional convection/source.
export function solveSteadyThermal(mesh, options = {}) {
  const assembled = assembleThermal(mesh, options);
  let matrix = assembled.matrix;
  let load = options.load ? Float64Array.from(options.load)
    : new Float64Array(mesh.nodes.length);
  if (options.source !== undefined) {
    const src = heatSourceLoad(mesh, options.source, options);
    load = axpy(1, src, load);
  }
  if (options.convection) {
    const conv = mesh.elements[0]?.type === 'tet4'
      ? convectionTerms3d(mesh, options.convection.h, options.convection.tAmbient,
        options.convection)
      : convectionTerms(mesh, options.convection.h, options.convection.tAmbient,
        { ...options.convection, thickness: options.thickness });
    matrix = matrix.add(conv.matrix);
    load = axpy(1, conv.load, load);
  }
  const bcs = options.bcs ?? new BoundaryConditions(1);
  const free = bcs.freeDofs(mesh.nodes.length);
  const kFree = matrix.submatrix(free);
  const rhs = new Float64Array(free.length);
  for (let a = 0; a < free.length; a++) {
    let s = load[free[a]];
    for (const c of bcs.constrainedDofs()) {
      s -= matrix.get(free[a], c) * bcs.prescribed.get(c);
    }
    rhs[a] = s;
  }
  const solved = solveLinearSystem(kFree, rhs, options);
  const temperature = new Float64Array(mesh.nodes.length);
  for (let a = 0; a < free.length; a++) temperature[free[a]] = solved.x[a];
  for (const c of bcs.constrainedDofs()) temperature[c] = bcs.prescribed.get(c);
  const flux = heatFluxRecovery(mesh, temperature, options);
  let tMin = Infinity;
  let tMax = -Infinity;
  for (const t of temperature) {
    tMin = Math.min(tMin, t);
    tMax = Math.max(tMax, t);
  }
  return {
    temperature,
    flux,
    method: solved.method,
    iterations: solved.iterations,
    tMin,
    tMax,
    matrix,
    load,
  };
}
// Element heat flux q = -k grad T (constant per tri/tet element).
export function heatFluxRecovery(mesh, temperature, options = {}) {
  const results = [];
  for (const el of mesh.elements) {
    const material = elementMaterial(el, options.material);
    const p = mesh.elementCoords(el);
    const te = el.nodes.map((n) => temperature[n]);
    let grad = [0, 0, 0];
    if (el.type === 'tri3') {
      const { grads } = triThermalStiffness(p, material, 1);
      for (let i = 0; i < 3; i++) {
        grad[0] += grads[i][0] * te[i];
        grad[1] += grads[i][1] * te[i];
      }
    } else if (el.type === 'tet4') {
      const { grads } = tetThermalStiffness(p, material);
      for (let i = 0; i < 4; i++) {
        for (let a = 0; a < 3; a++) grad[a] += grads[i][a] * te[i];
      }
    } else if (el.type === 'quad4' || el.type === 'hex8') {
      // Center gradient via averaged nodal differences is avoided; use
      // shape gradients at center from elements module through thermal ke
      // is not direct, so approximate with least-squares fit.
      grad = leastSquaresGradient(p, te);
    } else if (el.nodes.length === 2) {
      const length = norm([p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]]);
      const dir = [0, 1, 2].map((a) => (p[1][a] - p[0][a]) / length);
      const dtdx = (te[1] - te[0]) / length;
      grad = dir.map((d) => d * dtdx);
    }
    const k = material.thermalConductivity;
    const flux = grad.map((g) => -k * g);
    results.push({
      elementId: el.id,
      gradient: grad,
      flux,
      fluxMagnitude: norm(flux),
    });
  }
  return results;
}
function leastSquaresGradient(p, values) {
  // Fit T ~ a + g.x by normal equations on centered coordinates.
  const n = p.length;
  const centroid = [0, 1, 2].map((a) => p.reduce((s, pt) => s + pt[a], 0) / n);
  const tMean = values.reduce((s, v) => s + v, 0) / n;
  const ata = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const atb = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const d = [p[i][0] - centroid[0], p[i][1] - centroid[1], p[i][2] - centroid[2]];
    for (let a = 0; a < 3; a++) {
      atb[a] += d[a] * (values[i] - tMean);
      for (let b = 0; b < 3; b++) ata[a][b] += d[a] * d[b];
    }
  }
  // Solve 3x3 with regularization for planar elements.
  for (let a = 0; a < 3; a++) ata[a][a] += 1e-14;
  const m = ata.map((row) => Float64Array.from(row));
  // Gaussian elimination.
  const aug = m.map((row, i) => [...row, atb[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    if (Math.abs(aug[col][col]) < 1e-300) continue;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = aug[r][col] / aug[col][col];
      for (let j = col; j < 4; j++) aug[r][j] -= f * aug[col][j];
    }
  }
  return [0, 1, 2].map((i) => (Math.abs(aug[i][i]) > 0 ? aug[i][3] / aug[i][i] : 0));
}
// Transient conduction: theta method (0.5 = Crank-Nicolson, 1 = backward Euler).
export function solveTransientThermal(mesh, options = {}) {
  const dt = options.dt;
  const steps = options.steps;
  if (!(dt > 0) || !(steps > 0)) throw new Error('transient thermal needs dt, steps');
  const theta = options.theta ?? 1;
  const kAssembled = assembleThermal(mesh, options);
  const cAssembled = assembleCapacitance(mesh, options);
  let stiffness = kAssembled.matrix;
  let baseLoad = options.load ? Float64Array.from(options.load)
    : new Float64Array(mesh.nodes.length);
  if (options.source !== undefined) {
    baseLoad = axpy(1, heatSourceLoad(mesh, options.source, options), baseLoad);
  }
  if (options.convection) {
    const conv = mesh.elements[0]?.type === 'tet4'
      ? convectionTerms3d(mesh, options.convection.h, options.convection.tAmbient,
        options.convection)
      : convectionTerms(mesh, options.convection.h, options.convection.tAmbient,
        { ...options.convection, thickness: options.thickness });
    stiffness = stiffness.add(conv.matrix);
    baseLoad = axpy(1, conv.load, baseLoad);
  }
  const bcs = options.bcs ?? new BoundaryConditions(1);
  const free = bcs.freeDofs(mesh.nodes.length);
  const capacitance = cAssembled.matrix;
  const aMatrix = capacitance.scale(1 / dt).add(stiffness.scale(theta));
  const bMatrix = capacitance.scale(1 / dt).add(stiffness.scale(-(1 - theta)));
  const aFree = aMatrix.submatrix(free);
  const fact = choleskyFactor(aFree.toDense());
  let temperature = new Float64Array(mesh.nodes.length);
  const t0 = options.initialTemperature ?? 0;
  if (typeof t0 === 'function') {
    for (const n of mesh.nodes) temperature[n.id] = t0(n);
  } else if (t0 instanceof Float64Array || Array.isArray(t0)) {
    temperature = Float64Array.from(t0);
  } else {
    temperature.fill(t0);
  }
  for (const c of bcs.constrainedDofs()) temperature[c] = bcs.prescribed.get(c);
  const history = [{ t: 0, temperature: Float64Array.from(temperature) }];
  const recordEvery = options.recordEvery ?? 1;
  for (let step = 1; step <= steps; step++) {
    const rhsFull = axpy(1, baseLoad, bMatrix.matVec(temperature));
    const rhs = new Float64Array(free.length);
    for (let a = 0; a < free.length; a++) {
      let s = rhsFull[free[a]];
      for (const c of bcs.constrainedDofs()) {
        s -= aMatrix.get(free[a], c) * bcs.prescribed.get(c);
      }
      rhs[a] = s;
    }
    const solved = choleskySolve(fact, rhs);
    const next = Float64Array.from(temperature);
    for (let a = 0; a < free.length; a++) next[free[a]] = solved[a];
    for (const c of bcs.constrainedDofs()) next[c] = bcs.prescribed.get(c);
    temperature = next;
    if (step % recordEvery === 0 || step === steps) {
      history.push({ t: step * dt, temperature: Float64Array.from(temperature) });
    }
  }
  return { history, finalTemperature: temperature, dt, steps, theta };
}
// Total thermal energy relative to reference temperature.
export function thermalEnergy(mesh, temperature, options = {}) {
  const cAssembled = assembleCapacitance(mesh, options);
  const ref = options.reference ?? 0;
  const delta = Float64Array.from(temperature.map((t) => t - ref));
  const ones = new Float64Array(mesh.nodes.length).fill(1);
  return dot(ones, cAssembled.matrix.matVec(delta));
}
// Reaction heat flow at Dirichlet nodes (W): (K T - f)_constrained.
export function thermalReactions(matrix, temperature, load, bcs) {
  const kt = matrix.matVec(temperature);
  const out = new Map();
  for (const dof of bcs.constrainedDofs()) out.set(dof, kt[dof] - load[dof]);
  return out;
}
// 1D fin / rod steady solution helper through the general solver path.
export function analyticSlabTemperature(x, length, tLeft, tRight) {
  return tLeft + ((tRight - tLeft) * x) / length;
}
export function analyticSlabHeatFlux(k, length, tLeft, tRight) {
  return (-k * (tRight - tLeft)) / length;
}
export function biotNumber(h, characteristicLength, k) {
  return (h * characteristicLength) / k;
}
export function fourierNumber(diffusivity, time, length) {
  return (diffusivity * time) / (length * length);
}
export { CSRMatrix, scaleVec, subVec };
