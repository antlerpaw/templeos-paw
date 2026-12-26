// CAD4 simulation FEM module: mesh, elements, assembly, solvers, thermal,
// post-processing, export and analytical validation. Zero dependencies.
export * from './linalg.mjs';
export * from './materials.mjs';
export * from './mesh.mjs';
export * from './elements.mjs';
export * from './assembly.mjs';
export * from './solvers.mjs';
export * from './post.mjs';
export * from './thermal.mjs';
export * from './validation.mjs';

import {
  assembleMass, assembleStiffness, BoundaryConditions, LoadVector,
} from './assembly.mjs';
import { getMaterial } from './materials.mjs';
import {
  modalAnalysis, newmarkTransient, solveStatic,
} from './solvers.mjs';
import {
  exportJSON, exportVTK, nodalAveragedVonMises, recoverElementStresses,
  stressSummary,
} from './post.mjs';
import { solveSteadyThermal, solveTransientThermal } from './thermal.mjs';
import { meshSummary } from './mesh.mjs';

// High-level facade tying mesh + material + BCs + loads into one object.
export class Cad4Simulation {
  constructor(mesh, options = {}) {
    this.mesh = mesh;
    this.material = options.material ? getMaterial(options.material) : null;
    this.section = options.section ?? null;
    this.thickness = options.thickness ?? 1;
    this.model = options.model ?? 'planeStress';
    this.assembled = null;
    this.bcs = null;
    this.loads = null;
    this.result = null;
    this.elementResults = null;
  }
  assemble() {
    this.assembled = assembleStiffness(this.mesh, {
      material: this.material ?? undefined,
      section: this.section ?? undefined,
      thickness: this.thickness,
      model: this.model,
    });
    this.bcs = new BoundaryConditions(this.assembled.dofsPerNode);
    this.loads = new LoadVector(this.assembled.nDof, this.assembled.dofsPerNode);
    return this;
  }
  ensureAssembled() {
    if (!this.assembled) this.assemble();
    return this;
  }
  fix(nodes, components = null, value = 0) {
    this.ensureAssembled();
    const list = Array.isArray(nodes) ? nodes : [nodes];
    this.bcs.fixNodes(list, components, value);
    return this;
  }
  fixSet(name, components = null, value = 0) {
    const set = this.mesh.nodeSets.get(name);
    if (!set) throw new Error(`unknown node set ${name}`);
    return this.fix(set, components, value);
  }
  load(node, component, value) {
    this.ensureAssembled();
    this.loads.nodal(node, component, value);
    return this;
  }
  loadSet(name, component, total) {
    this.ensureAssembled();
    const set = this.mesh.nodeSets.get(name);
    if (!set) throw new Error(`unknown node set ${name}`);
    this.loads.distribute(set, component, total);
    return this;
  }
  solve(options = {}) {
    this.ensureAssembled();
    this.result = solveStatic(this.assembled, this.loads.force, this.bcs, options);
    this.elementResults = recoverElementStresses(this.mesh, this.result.u, {
      material: this.material ?? undefined,
      section: this.section ?? undefined,
      thickness: this.thickness,
      model: this.model,
      dofsPerNode: this.assembled.dofsPerNode,
    });
    return this.result;
  }
  modal(nModes = 5, options = {}) {
    this.ensureAssembled();
    const mass = assembleMass(this.mesh, {
      material: this.material ?? undefined,
      section: this.section ?? undefined,
      thickness: this.thickness,
      lumped: options.lumped ?? false,
    });
    return modalAnalysis(this.assembled.matrix, mass.matrix, this.bcs, {
      nModes,
      ...options,
    });
  }
  transient(options) {
    this.ensureAssembled();
    const mass = assembleMass(this.mesh, {
      material: this.material ?? undefined,
      section: this.section ?? undefined,
      thickness: this.thickness,
    });
    return newmarkTransient(this.assembled.matrix, mass.matrix, this.bcs, options);
  }
  thermal(options = {}) {
    return solveSteadyThermal(this.mesh, {
      material: this.material ?? undefined,
      thickness: this.thickness,
      ...options,
    });
  }
  transientThermal(options) {
    return solveTransientThermal(this.mesh, {
      material: this.material ?? undefined,
      thickness: this.thickness,
      ...options,
    });
  }
  summary() {
    const base = { mesh: meshSummary(this.mesh) };
    if (this.result) {
      base.static = {
        method: this.result.method,
        maxDisplacement: this.result.maxDisplacement,
        maxDisplacementNode: this.result.maxDisplacementNode,
        strainEnergy: this.result.strainEnergy,
        residual: this.result.residual,
      };
    }
    if (this.elementResults) {
      base.stress = stressSummary(this.elementResults, this.material);
    }
    return base;
  }
  toVTK(options = {}) {
    const pointData = {};
    const cellData = {};
    if (this.result) {
      const dpn = this.assembled.dofsPerNode;
      pointData.displacement = this.mesh.nodes.map((n) => [
        this.result.u[n.id * dpn] ?? 0,
        dpn > 1 ? this.result.u[n.id * dpn + 1] : 0,
        dpn > 2 && this.mesh.elements[0]?.type !== 'beam2d'
          ? this.result.u[n.id * dpn + 2]
          : 0,
      ]);
      if (this.elementResults) {
        pointData.vonMises = Array.from(
          nodalAveragedVonMises(this.mesh, this.elementResults));
        cellData.vonMises = this.elementResults.map((r) => r.vonMises);
      }
    }
    return exportVTK(this.mesh, { pointData, cellData, ...options });
  }
  toJSON() {
    return exportJSON(this.mesh, {
      displacements: this.result?.u,
      dofsPerNode: this.assembled?.dofsPerNode,
      elementResults: this.elementResults ?? undefined,
      summary: this.summary(),
    });
  }
}
export function createSimulation(mesh, options) {
  return new Cad4Simulation(mesh, options);
}
export const CAD4_VERSION = '13.0.0';
export const CAD4_CAPABILITIES = Object.freeze([
  'mesh:beam', 'mesh:plate-tri', 'mesh:plate-quad', 'mesh:tet-box',
  'mesh:hex-box', 'mesh:disk', 'mesh:l-plate', 'mesh:truss-bridge',
  'mesh:portal-frame', 'mesh:extrude', 'mesh:refinement',
  'element:truss2d', 'element:truss3d', 'element:beam2d', 'element:beam3d',
  'element:cst', 'element:q4', 'element:tet4', 'element:hex8',
  'solver:cholesky', 'solver:cg', 'solver:pcg-jacobi', 'solver:pcg-ssor',
  'solver:gmres', 'solver:modal-subspace', 'solver:buckling',
  'solver:newmark', 'solver:harmonic',
  'thermal:steady', 'thermal:transient', 'thermal:convection',
  'post:von-mises', 'post:principal', 'post:zz-error',
  'export:vtk', 'export:json', 'export:csv', 'export:svg',
  'validation:cantilever', 'validation:plate', 'validation:tet',
  'validation:thermal', 'validation:modal',
]);
