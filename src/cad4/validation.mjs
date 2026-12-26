// Analytical reference solutions and FEM-vs-theory validation studies.
import {
  assembleMass, assembleStiffness, BoundaryConditions, LoadVector,
} from './assembly.mjs';
import { beamMesh, boxMesh, plateMesh, refineMesh } from './mesh.mjs';
import { getMaterial, rectangularSection } from './materials.mjs';
import { modalAnalysis, solveStatic } from './solvers.mjs';
import { recoverElementStresses, stressSummary } from './post.mjs';
import { solveSteadyThermal } from './thermal.mjs';

// ---------- closed-form beam theory ----------
export function cantileverTipDeflection(load, length, E, I) {
  return (load * length ** 3) / (3 * E * I);
}
export function cantileverTipSlope(load, length, E, I) {
  return (load * length ** 2) / (2 * E * I);
}
export function cantileverMaxStress(load, length, c, I) {
  return (load * length * c) / I;
}
export function simplySupportedCenterDeflection(load, length, E, I) {
  return (load * length ** 3) / (48 * E * I);
}
export function uniformLoadCantileverTip(q, length, E, I) {
  return (q * length ** 4) / (8 * E * I);
}
export function uniformLoadSimplySupportedMid(q, length, E, I) {
  return (5 * q * length ** 4) / (384 * E * I);
}
export function axialBarElongation(load, length, E, area) {
  return (load * length) / (E * area);
}
export function eulerBucklingLoad(E, I, length, kFactor = 1) {
  return (Math.PI ** 2 * E * I) / (kFactor * length) ** 2;
}
export function cantileverFirstFrequency(E, I, rho, area, length) {
  const betaL = 1.8751040687;
  return ((betaL ** 2) / (2 * Math.PI))
    * Math.sqrt((E * I) / (rho * area * length ** 4));
}
export function simplySupportedFirstFrequency(E, I, rho, area, length) {
  return (Math.PI / 2) * Math.sqrt((E * I) / (rho * area * length ** 4));
}
export function fixedFixedFirstFrequency(E, I, rho, area, length) {
  const betaL = 4.7300407449;
  return ((betaL ** 2) / (2 * Math.PI))
    * Math.sqrt((E * I) / (rho * area * length ** 4));
}
export function barAxialFrequency(E, rho, length, mode = 1) {
  // Fixed-free bar.
  return ((2 * mode - 1) / (4 * length)) * Math.sqrt(E / rho);
}
export function plateTensionStress(load, width, thickness) {
  return load / (width * thickness);
}
export function thermalStressFullyConstrained(E, alpha, deltaT) {
  return -E * alpha * deltaT;
}
export function relativeError(computed, reference) {
  if (reference === 0) return Math.abs(computed);
  return Math.abs(computed - reference) / Math.abs(reference);
}
// ---------- FEM validation cases ----------
export function validateCantilever(options = {}) {
  const length = options.length ?? 2;
  const nElements = options.nElements ?? 10;
  const load = options.load ?? 1000;
  const material = getMaterial(options.material ?? 'steel');
  const section = options.section ?? rectangularSection(0.05, 0.1);
  const mesh = beamMesh(length, nElements, { type: 'beam2d' });
  const assembled = assembleStiffness(mesh, { material, section });
  const bcs = new BoundaryConditions(3);
  bcs.fix(0);
  const loads = new LoadVector(assembled.nDof, 3);
  loads.nodal(nElements, 1, -load);
  const result = solveStatic(assembled, loads.force, bcs);
  const tipDeflection = Math.abs(result.u[nElements * 3 + 1]);
  const tipSlope = Math.abs(result.u[nElements * 3 + 2]);
  const exactDeflection = cantileverTipDeflection(load, length, material.E, section.iz);
  const exactSlope = cantileverTipSlope(load, length, material.E, section.iz);
  const stresses = recoverElementStresses(mesh, result.u, {
    material, section, dofsPerNode: 3,
  });
  const maxStress = stressSummary(stresses).maxVonMises;
  const exactStress = cantileverMaxStress(load, length, section.cz, section.iz);
  return {
    case: 'cantileverTipLoad',
    tipDeflection,
    exactDeflection,
    deflectionError: relativeError(tipDeflection, exactDeflection),
    tipSlope,
    exactSlope,
    slopeError: relativeError(tipSlope, exactSlope),
    maxStress,
    exactStress,
    stressError: relativeError(maxStress, exactStress),
    reactions: result.reactions,
    residual: result.residual,
  };
}
export function validateSimplySupported(options = {}) {
  const length = options.length ?? 3;
  const nElements = options.nElements ?? 20;
  const load = options.load ?? 5000;
  const material = getMaterial(options.material ?? 'steel');
  const section = options.section ?? rectangularSection(0.05, 0.15);
  const mesh = beamMesh(length, nElements, { type: 'beam2d' });
  const assembled = assembleStiffness(mesh, { material, section });
  const bcs = new BoundaryConditions(3);
  bcs.fix(0, 0);
  bcs.fix(0, 1);
  bcs.fix(nElements, 1);
  const loads = new LoadVector(assembled.nDof, 3);
  const mid = Math.floor(nElements / 2);
  loads.nodal(mid, 1, -load);
  const result = solveStatic(assembled, loads.force, bcs);
  const midDeflection = Math.abs(result.u[mid * 3 + 1]);
  const exact = simplySupportedCenterDeflection(load, length, material.E, section.iz);
  return {
    case: 'simplySupportedCenterLoad',
    midDeflection,
    exactDeflection: exact,
    deflectionError: relativeError(midDeflection, exact),
    residual: result.residual,
  };
}
export function validateAxialBar(options = {}) {
  const length = options.length ?? 1.5;
  const nElements = options.nElements ?? 5;
  const load = options.load ?? 20000;
  const material = getMaterial(options.material ?? 'aluminum');
  const section = options.section ?? rectangularSection(0.02, 0.02);
  const mesh = beamMesh(length, nElements, { type: 'truss2d' });
  const assembled = assembleStiffness(mesh, { material, section });
  const bcs = new BoundaryConditions(2);
  bcs.fix(0);
  bcs.fixNodes(mesh.nodes.map((n) => n.id), [1]);
  const loads = new LoadVector(assembled.nDof, 2);
  loads.nodal(nElements, 0, load);
  const result = solveStatic(assembled, loads.force, bcs);
  const elongation = result.u[nElements * 2];
  const exact = axialBarElongation(load, length, material.E, section.area);
  const stresses = recoverElementStresses(mesh, result.u, {
    material, section, dofsPerNode: 2,
  });
  return {
    case: 'axialBar',
    elongation,
    exactElongation: exact,
    elongationError: relativeError(elongation, exact),
    stress: stresses[0].vonMises,
    exactStress: load / section.area,
    stressError: relativeError(stresses[0].vonMises, load / section.area),
  };
}
export function validatePlateTension(options = {}) {
  const width = options.width ?? 1;
  const height = options.height ?? 0.5;
  const thickness = options.thickness ?? 0.01;
  const stressTarget = options.stress ?? 100e6;
  const material = getMaterial(options.material ?? 'steel');
  const mesh = plateMesh(width, height, options.nx ?? 8, options.ny ?? 4, {
    element: options.element ?? 'tri',
  });
  const assembled = assembleStiffness(mesh, { material, thickness });
  const bcs = new BoundaryConditions(2);
  bcs.fixNodes(mesh.nodeSets.get('left'), [0]);
  bcs.fix(mesh.nodeSets.get('left')[0], 1);
  const loads = new LoadVector(assembled.nDof, 2);
  const totalForce = stressTarget * height * thickness;
  // Tributary-length weighting on the right edge.
  const right = mesh.nodeSets.get('right');
  for (let i = 0; i < right.length; i++) {
    const weight = (i === 0 || i === right.length - 1) ? 0.5 : 1;
    loads.nodal(right[i], 0, (totalForce * weight) / (right.length - 1));
  }
  const result = solveStatic(assembled, loads.force, bcs);
  const stresses = recoverElementStresses(mesh, result.u, {
    material, thickness, dofsPerNode: 2,
  });
  const meanSxx = stresses.reduce((s, r) => s + r.stress[0], 0) / stresses.length;
  const tipUx = Math.max(...right.map((n) => result.u[n * 2]));
  const exactUx = (stressTarget / material.E) * width;
  return {
    case: 'plateTension',
    meanSxx,
    exactStress: stressTarget,
    stressError: relativeError(meanSxx, stressTarget),
    tipUx,
    exactUx,
    displacementError: relativeError(tipUx, exactUx),
    residual: result.residual,
  };
}
export function validateTetUniaxial(options = {}) {
  const size = options.size ?? 0.1;
  const divisions = options.divisions ?? 2;
  const stressTarget = options.stress ?? 50e6;
  const material = getMaterial(options.material ?? 'steel');
  const mesh = boxMesh(size, size, size, divisions, divisions, divisions);
  const assembled = assembleStiffness(mesh, { material });
  const bcs = new BoundaryConditions(3);
  bcs.fixNodes(mesh.nodeSets.get('xMin'), [0]);
  bcs.fix(0, 1);
  bcs.fix(0, 2);
  // Prevent rigid rotation about x: fix y of a node on xMin with z>0.
  const rotNode = mesh.nodes.find((n) => n.x === 0 && n.z > 0 && n.y === 0);
  if (rotNode) bcs.fix(rotNode.id, 1);
  const loads = new LoadVector(assembled.nDof, 3);
  const right = mesh.nodeSets.get('xMax');
  const totalForce = stressTarget * size * size;
  // Area-weighted nodal loads via tributary weights on the face grid.
  for (const nodeId of right) {
    const n = mesh.nodes[nodeId];
    const wy = (n.y === 0 || Math.abs(n.y - size) < 1e-12) ? 0.5 : 1;
    const wz = (n.z === 0 || Math.abs(n.z - size) < 1e-12) ? 0.5 : 1;
    loads.nodal(nodeId, 0, (totalForce * wy * wz) / (divisions * divisions));
  }
  const result = solveStatic(assembled, loads.force, bcs);
  const stresses = recoverElementStresses(mesh, result.u, {
    material, dofsPerNode: 3,
  });
  const meanSxx = stresses.reduce((s, r) => s + r.stress[0], 0) / stresses.length;
  const meanUx = right.reduce((s, n) => s + result.u[n * 3], 0) / right.length;
  const exactUx = (stressTarget / material.E) * size;
  return {
    case: 'tetUniaxial',
    meanSxx,
    exactStress: stressTarget,
    stressError: relativeError(meanSxx, stressTarget),
    meanUx,
    exactUx,
    displacementError: relativeError(meanUx, exactUx),
    maxVonMises: stressSummary(stresses).maxVonMises,
    residual: result.residual,
  };
}
export function validateThermalSlab(options = {}) {
  const width = options.width ?? 1;
  const height = options.height ?? 0.2;
  const tLeft = options.tLeft ?? 100;
  const tRight = options.tRight ?? 0;
  const material = getMaterial(options.material ?? 'copper');
  const mesh = plateMesh(width, height, options.nx ?? 10, options.ny ?? 2);
  const bcs = new BoundaryConditions(1);
  bcs.fixNodes(mesh.nodeSets.get('left'), [0], tLeft);
  bcs.fixNodes(mesh.nodeSets.get('right'), [0], tRight);
  const result = solveSteadyThermal(mesh, { material, bcs, thickness: 1 });
  let maxError = 0;
  for (const n of mesh.nodes) {
    const exact = tLeft + ((tRight - tLeft) * n.x) / width;
    maxError = Math.max(maxError, Math.abs(result.temperature[n.id] - exact));
  }
  const meanFlux = result.flux.reduce((s, f) => s + f.flux[0], 0) / result.flux.length;
  const exactFlux = (-material.thermalConductivity * (tRight - tLeft)) / width;
  return {
    case: 'thermalSlab',
    maxTemperatureError: maxError,
    meanFluxX: meanFlux,
    exactFluxX: exactFlux,
    fluxError: relativeError(meanFlux, exactFlux),
  };
}
export function validateCantileverModal(options = {}) {
  const length = options.length ?? 2;
  const nElements = options.nElements ?? 20;
  const material = getMaterial(options.material ?? 'steel');
  const section = options.section ?? rectangularSection(0.05, 0.1);
  const mesh = beamMesh(length, nElements, { type: 'beam2d' });
  const stiffness = assembleStiffness(mesh, { material, section });
  const mass = assembleMass(mesh, { material, section });
  const bcs = new BoundaryConditions(3);
  bcs.fix(0);
  const modal = modalAnalysis(stiffness.matrix, mass.matrix, bcs, { nModes: 3 });
  const exact = cantileverFirstFrequency(
    material.E, section.iz, material.rho, section.area, length);
  return {
    case: 'cantileverModal',
    frequenciesHz: modal.modes.map((m) => m.frequencyHz),
    exactFirstHz: exact,
    firstModeError: relativeError(modal.modes[0].frequencyHz, exact),
    iterations: modal.iterations,
  };
}
// Plate cantilever (CST) convergence toward beam theory under refinement.
export function plateCantileverConvergence(options = {}) {
  const length = options.length ?? 2;
  const height = options.height ?? 0.2;
  const thickness = options.thickness ?? 0.01;
  const load = options.load ?? 100;
  const material = getMaterial(options.material ?? 'steel');
  const levels = options.levels ?? [4, 8, 16, 32];
  const iz = (thickness * height ** 3) / 12;
  const exact = cantileverTipDeflection(load, length, material.E, iz);
  const rows = [];
  for (const nx of levels) {
    const ny = Math.max(2, Math.round(nx * height / length * 2));
    const mesh = plateMesh(length, height, nx, ny, { element: 'tri' });
    const assembled = assembleStiffness(mesh, { material, thickness });
    const bcs = new BoundaryConditions(2);
    bcs.fixNodes(mesh.nodeSets.get('left'));
    const loads = new LoadVector(assembled.nDof, 2);
    loads.distribute(mesh.nodeSets.get('right'), 1, -load);
    const result = solveStatic(assembled, loads.force, bcs, options.solver ?? {});
    const tipNodes = mesh.nodeSets.get('right');
    const tip = Math.abs(
      tipNodes.reduce((s, n) => s + result.u[n * 2 + 1], 0) / tipNodes.length);
    rows.push({
      nx,
      ny,
      elements: mesh.elements.length,
      dofs: assembled.nDof,
      tipDeflection: tip,
      exactBeamDeflection: exact,
      relativeError: relativeError(tip, exact),
      ratio: tip / exact,
    });
  }
  return rows;
}
// Generic convergence driver: solve on successively refined meshes.
export function convergenceStudy(baseMesh, solveFn, levels = 3) {
  const rows = [];
  let mesh = baseMesh;
  for (let level = 0; level < levels; level++) {
    const value = solveFn(mesh, level);
    rows.push({
      level,
      nodes: mesh.nodes.length,
      elements: mesh.elements.length,
      value,
    });
    if (level < levels - 1) mesh = refineMesh(mesh, 1);
  }
  for (let i = 1; i < rows.length; i++) {
    rows[i].change = Math.abs(rows[i].value - rows[i - 1].value);
    rows[i].relativeChange = rows[i].value !== 0
      ? rows[i].change / Math.abs(rows[i].value)
      : rows[i].change;
  }
  return rows;
}
export function runAllValidations() {
  return [
    validateCantilever(),
    validateSimplySupported(),
    validateAxialBar(),
    validatePlateTension(),
    validateTetUniaxial(),
    validateThermalSlab(),
    validateCantileverModal(),
  ];
}
export function validationReport(results) {
  const lines = ['case,metric,computed,exact,relativeError'];
  const push = (c, metric, computed, exact, err) => {
    lines.push(`${c},${metric},${computed},${exact},${err}`);
  };
  for (const r of results) {
    if (r.case === 'cantileverTipLoad') {
      push(r.case, 'tipDeflection', r.tipDeflection, r.exactDeflection, r.deflectionError);
      push(r.case, 'maxStress', r.maxStress, r.exactStress, r.stressError);
    } else if (r.case === 'simplySupportedCenterLoad') {
      push(r.case, 'midDeflection', r.midDeflection, r.exactDeflection, r.deflectionError);
    } else if (r.case === 'axialBar') {
      push(r.case, 'elongation', r.elongation, r.exactElongation, r.elongationError);
    } else if (r.case === 'plateTension') {
      push(r.case, 'meanSxx', r.meanSxx, r.exactStress, r.stressError);
    } else if (r.case === 'tetUniaxial') {
      push(r.case, 'meanSxx', r.meanSxx, r.exactStress, r.stressError);
    } else if (r.case === 'thermalSlab') {
      push(r.case, 'fluxX', r.meanFluxX, r.exactFluxX, r.fluxError);
    } else if (r.case === 'cantileverModal') {
      push(r.case, 'f1Hz', r.frequenciesHz[0], r.exactFirstHz, r.firstModeError);
    }
  }
  return lines.join('\n') + '\n';
}
