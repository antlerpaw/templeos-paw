import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as cad4 from '../src/cad4/index.mjs';

const close = (a, b, tol = 1e-9) => {
  assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)),
    `${a} !~= ${b} (tol ${tol})`);
};

describe('linalg', () => {
  it('dense solve / cholesky / inverse agree', () => {
    const a = [
      Float64Array.from([4, 1, 0]),
      Float64Array.from([1, 3, 1]),
      Float64Array.from([0, 1, 2]),
    ];
    const b = Float64Array.from([1, 2, 3]);
    const x1 = cad4.solveDense(a, b);
    const x2 = cad4.solveSPD(a, b);
    const x3 = cad4.matVec(cad4.inverse(a), b);
    for (let i = 0; i < 3; i++) {
      close(x1[i], x2[i], 1e-12);
      close(x1[i], x3[i], 1e-12);
    }
    close(cad4.norm(cad4.subVec(cad4.matVec(a, x1), b)), 0, 1e-12);
  });
  it('jacobi eigen of known matrix', () => {
    const a = [Float64Array.from([2, 1]), Float64Array.from([1, 2])];
    const { values } = cad4.jacobiEigen(a);
    close(values[0], 1, 1e-10);
    close(values[1], 3, 1e-10);
  });
  it('CSR matvec, submatrix, CG and PCG', () => {
    const n = 50;
    const builder = new cad4.TripletBuilder(n);
    for (let i = 0; i < n; i++) {
      builder.add(i, i, 2);
      if (i > 0) builder.add(i, i - 1, -1);
      if (i < n - 1) builder.add(i, i + 1, -1);
    }
    const a = builder.build();
    const b = new Float64Array(n).fill(1);
    const cg = cad4.conjugateGradient(a, b, { tol: 1e-12 });
    const pcg = cad4.preconditionedCG(a, b, cad4.jacobiPreconditioner(a), { tol: 1e-12 });
    const ssor = cad4.preconditionedCG(a, b, cad4.ssorPreconditioner(a), { tol: 1e-12 });
    for (const res of [cg, pcg, ssor]) {
      assert.ok(cad4.norm(cad4.subVec(a.matVec(res.x), b)) < 1e-8);
    }
    assert.equal(a.submatrix([0, 1, 2]).nRows, 3);
    close(a.symmetryError(), 0, 1e-15);
    const g = cad4.gmres(a, b, { tol: 1e-10 });
    assert.ok(cad4.norm(cad4.subVec(a.matVec(g.x), b)) < 1e-7);
  });
  it('power and inverse iteration', () => {
    const a = [Float64Array.from([2, 0]), Float64Array.from([0, 5])];
    close(cad4.powerIteration((x) => cad4.matVec(a, x), 2).value, 5, 1e-8);
    close(cad4.inverseIteration(a, 0).value, 2, 1e-8);
  });
});

describe('materials', () => {
  it('library and derived properties', () => {
    const steel = cad4.getMaterial('steel');
    close(steel.shearModulus, steel.E / (2 * 1.3), 1e-12);
    assert.ok(steel.barWaveSpeed > 5000 && steel.barWaveSpeed < 5300);
    assert.ok(cad4.listMaterials().includes('aluminum'));
    assert.throws(() => cad4.getMaterial('unobtainium'));
    assert.throws(() => new cad4.Material({ E: -1 }));
    assert.throws(() => new cad4.Material({ E: 1e9, nu: 0.6 }));
  });
  it('constitutive matrices are symmetric, D*eps uniaxial', () => {
    const m = cad4.getMaterial('aluminum');
    for (const d of [m.planeStressD(), m.planeStrainD(), m.solidD()]) {
      assert.ok(cad4.symmetryError(d) < 1e-3);
    }
    const stress = m.stressFromStrain(Float64Array.from([0.001, -m.nu * 0.001, 0]));
    close(stress[0], m.E * 0.001, 1e-9);
    close(stress[1], 0, 1e-9);
  });
  it('sections', () => {
    const rect = cad4.rectangularSection(0.1, 0.2);
    close(rect.area, 0.02, 1e-12);
    close(rect.iz, (0.1 * 0.2 ** 3) / 12, 1e-12);
    const circ = cad4.circularSection(0.1);
    close(circ.j, 2 * circ.iz, 1e-12);
    const ib = cad4.iBeamSection(0.3, 0.15, 0.01, 0.007);
    assert.ok(ib.iz > ib.iy && ib.area > 0);
    assert.ok(cad4.rankMaterialsBy('specificStiffness')[0].value > 0);
  });
});

describe('mesh generation', () => {
  it('beam / plate / box measures', () => {
    const beam = cad4.beamMesh(2, 10);
    assert.equal(beam.nodes.length, 11);
    assert.equal(beam.elements.length, 10);
    const plate = cad4.plateMesh(2, 1, 10, 5);
    close(cad4.meshMeasure(plate), 2, 1e-12);
    const plateQ = cad4.plateMesh(2, 1, 10, 5, { element: 'quad' });
    close(cad4.meshMeasure(plateQ), 2, 1e-12);
    const box = cad4.boxMesh(1, 2, 3, 2, 2, 2);
    close(cad4.meshMeasure(box), 6, 1e-9);
    const hexBox = cad4.boxMesh(1, 1, 1, 2, 2, 2, { element: 'hex' });
    close(cad4.meshMeasure(hexBox), 1, 1e-9);
  });
  it('disk, L-plate, truss bridge, portal, extrude', () => {
    const disk = cad4.diskMesh(1, 4, 16);
    assert.ok(Math.abs(cad4.meshMeasure(disk) - Math.PI) / Math.PI < 0.05);
    const annulus = cad4.diskMesh(1, 3, 12, { innerRadius: 0.5 });
    assert.ok(cad4.meshMeasure(annulus) > 2 && cad4.meshMeasure(annulus) < Math.PI);
    const l = cad4.lPlateMesh(1, 4, 4);
    close(cad4.meshMeasure(l), 0.75, 1e-12);
    const truss = cad4.trussBridgeMesh(10, 2, 5);
    assert.ok(truss.elements.length > 15);
    const portal = cad4.portalFrameMesh(4, 3, 4);
    assert.equal(portal.nodeSets.get('bases').length, 2);
    const extruded = cad4.extrudeTriMesh(cad4.plateMesh(1, 1, 2, 2), 0.5, 2);
    close(cad4.meshMeasure(extruded), 0.5, 1e-9);
  });
  it('quality, boundary, json roundtrip, merge', () => {
    const plate = cad4.plateMesh(1, 1, 4, 4);
    const q = cad4.meshQuality(plate);
    assert.ok(q.minQuality > 0.5 && q.orphanNodes === 0);
    assert.equal(cad4.boundaryNodes(plate).length, 16);
    const back = cad4.Mesh.fromJSON(JSON.parse(JSON.stringify(plate.toJSON())));
    assert.equal(back.nodes.length, plate.nodes.length);
    assert.equal(back.elements.length, plate.elements.length);
    const box = cad4.boxMesh(1, 1, 1, 1, 1, 1);
    assert.ok(cad4.boundaryFaces(box).length > 0);
    const dup = cad4.plateMesh(1, 1, 1, 1);
    dup.addNode(0, 0, 0);
    assert.equal(dup.duplicateNodes().length, 1);
  });
  it('refinement preserves measure and multiplies elements', () => {
    const plate = cad4.plateMesh(1, 1, 2, 2);
    const refined = cad4.refineTriMesh(plate);
    assert.equal(refined.elements.length, plate.elements.length * 4);
    close(cad4.meshMeasure(refined), 1, 1e-12);
    const quad = cad4.refineQuadMesh(cad4.plateMesh(1, 1, 2, 2, { element: 'quad' }));
    close(cad4.meshMeasure(quad), 1, 1e-12);
    const tet = cad4.refineTetMesh(cad4.boxMesh(1, 1, 1, 1, 1, 1));
    assert.equal(tet.elements.length, 48);
    close(cad4.meshMeasure(tet), 1, 1e-9);
    const line = cad4.refineLineMesh(cad4.beamMesh(1, 4));
    assert.equal(line.elements.length, 8);
    assert.equal(cad4.refineMesh(plate, 2).elements.length, plate.elements.length * 16);
    assert.ok(cad4.markElements(Float64Array.from([1, 0.1, 2]), 0.5).length === 2);
  });
});

describe('elements', () => {
  it('element stiffness symmetric with rigid body modes', () => {
    const steel = cad4.getMaterial('steel');
    const section = cad4.rectangularSection(0.05, 0.1);
    const cases = [
      cad4.truss2dStiffness([[0, 0, 0], [1, 1, 0]], steel, 0.01).ke,
      cad4.beam2dStiffness([[0, 0, 0], [1, 0, 0]], steel, section).ke,
      cad4.beam3dStiffness([[0, 0, 0], [1, 0.2, 0.1]], steel, section).ke,
      cad4.cstStiffness([[0, 0, 0], [1, 0, 0], [0, 1, 0]], steel, 0.01).ke,
      cad4.quadStiffness([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], steel, 0.01).ke,
      cad4.tetStiffness([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], steel).ke,
      cad4.hexStiffness(cad4.boxMesh(1, 1, 1, 1, 1, 1, { element: 'hex' })
        .elementCoords({ nodes: [0, 1, 3, 2, 4, 5, 7, 6] }), steel).ke,
    ];
    for (const ke of cases) {
      const scale = Math.max(...ke.map((r) => Math.max(...r.map(Math.abs))));
      assert.ok(cad4.symmetryError(ke) / scale < 1e-10, 'symmetry');
    }
    // CST rigid translation gives zero force.
    const { ke } = cad4.cstStiffness([[0, 0, 0], [1, 0, 0], [0, 1, 0]], steel, 0.01);
    const f = cad4.matVec(ke, Float64Array.from([1, 2, 1, 2, 1, 2]));
    assert.ok(cad4.norm(f) < 1e-3);
  });
  it('mass matrices sum to total mass', () => {
    const steel = cad4.getMaterial('steel');
    const plate = cad4.plateMesh(1, 0.5, 4, 2);
    const mass = cad4.assembleMass(plate, { material: steel, thickness: 0.01 });
    const onesX = new Float64Array(mass.nDof);
    for (let i = 0; i < plate.nodes.length; i++) onesX[i * 2] = 1;
    close(cad4.dot(onesX, mass.matrix.matVec(onesX)),
      steel.rho * 0.01 * 0.5, 1e-9);
    const box = cad4.boxMesh(0.1, 0.1, 0.1, 2, 2, 2);
    const tetMass = cad4.assembleMass(box, { material: steel });
    const ones3 = new Float64Array(tetMass.nDof);
    for (let i = 0; i < box.nodes.length; i++) ones3[i * 3] = 1;
    close(cad4.dot(ones3, tetMass.matrix.matVec(ones3)),
      steel.rho * 0.001, 1e-9);
  });
});

describe('static solvers vs analytical', () => {
  it('cantilever beam exact', () => {
    const r = cad4.validateCantilever();
    assert.ok(r.deflectionError < 1e-9, `err ${r.deflectionError}`);
    assert.ok(r.stressError < 1e-9);
  });
  it('simply supported, axial bar, plate tension, tet, thermal slab', () => {
    assert.ok(cad4.validateSimplySupported().deflectionError < 1e-9);
    assert.ok(cad4.validateAxialBar().elongationError < 1e-12);
    assert.ok(cad4.validatePlateTension().stressError < 1e-9);
    assert.ok(cad4.validatePlateTension({ element: 'quad' }).stressError < 1e-9);
    const tet = cad4.validateTetUniaxial();
    assert.ok(tet.stressError < 1e-9);
    assert.ok(tet.displacementError < 0.03);
    assert.ok(cad4.validateThermalSlab().maxTemperatureError < 1e-9);
  });
  it('plate cantilever converges to beam theory', () => {
    const rows = cad4.plateCantileverConvergence();
    assert.ok(rows.at(-1).ratio > 0.8 && rows.at(-1).ratio < 1.05);
    assert.ok(rows.at(-1).relativeError < rows[0].relativeError);
  });
  it('CG path matches Cholesky on plate', () => {
    const mesh = cad4.plateMesh(2, 0.2, 32, 6);
    const sim = () => {
      const s = cad4.createSimulation(mesh, { material: 'steel', thickness: 0.01 });
      s.fixSet('left');
      s.loadSet('right', 1, -100);
      return s;
    };
    const dense = sim().solve({ method: 'dense' });
    const cg = sim().solve({ method: 'cg', preconditioner: 'ssor' });
    assert.equal(cg.method, 'pcg-ssor');
    close(cg.maxDisplacement, dense.maxDisplacement, 1e-7);
  });
  it('reactions balance applied loads; penalty BCs', () => {
    const mesh = cad4.beamMesh(2, 8);
    const section = cad4.rectangularSection(0.05, 0.1);
    const assembled = cad4.assembleStiffness(mesh, { material: 'steel', section });
    const bcs = new cad4.BoundaryConditions(3);
    bcs.fix(0);
    const loads = new cad4.LoadVector(assembled.nDof, 3);
    loads.nodal(8, 1, -1000);
    const result = cad4.solveStatic(assembled, loads.force, bcs);
    const eq = cad4.equilibriumError(assembled.matrix, result.u, loads.force, bcs, 3);
    assert.ok(Math.abs(eq.residual[1]) < 1e-6);
    const pen = cad4.penaltyBoundaryConditions(assembled.matrix, loads.force, bcs);
    const uPen = cad4.solveLinearSystem(pen.matrix, pen.rhs, { method: 'dense' }).x;
    close(uPen[8 * 3 + 1], result.u[8 * 3 + 1], 1e-5);
    assert.ok(cad4.rigidBodyCheck(assembled.matrix, 3, mesh.nodes.length)
      .every((m) => m.residual < 1e-3));
  });
  it('truss bridge, portal frame, beam3d and hex solve', () => {
    const truss = cad4.trussBridgeMesh(10, 2, 5);
    const s1 = cad4.createSimulation(truss, {
      material: 'steel', section: cad4.circularSection(0.05),
    });
    s1.fix(truss.nodeSets.get('supports')[0]);
    s1.fix(truss.nodeSets.get('supports')[1], 1);
    s1.load(truss.nodeSets.get('deck')[2], 1, -50000);
    assert.ok(s1.solve().maxDisplacement > 0);
    assert.ok(s1.summary().stress.maxVonMises > 0);

    const portal = cad4.portalFrameMesh(4, 3, 4);
    const s2 = cad4.createSimulation(portal, {
      material: 'steel', section: cad4.iBeamSection(0.3, 0.15, 0.01, 0.007),
    });
    s2.fixSet('bases');
    s2.load(portal.nodeSets.get('leftTop')[0], 0, 10000);
    assert.ok(s2.solve().maxDisplacement > 0);

    const beam3d = cad4.beamMesh(2, 4, { type: 'beam3d', direction: [1, 0, 0] });
    const s3 = cad4.createSimulation(beam3d, {
      material: 'steel', section: cad4.rectangularSection(0.05, 0.1),
    });
    s3.fix(0);
    s3.load(4, 2, -1000);
    const r3 = s3.solve();
    const exact = cad4.cantileverTipDeflection(1000, 2, 210e9,
      cad4.rectangularSection(0.05, 0.1).iy);
    close(Math.abs(r3.u[4 * 6 + 2]), exact, 1e-9);

    const hex = cad4.boxMesh(1, 0.2, 0.2, 4, 1, 1, { element: 'hex' });
    const s4 = cad4.createSimulation(hex, { material: 'steel' });
    s4.fixSet('xMin');
    s4.loadSet('xMax', 2, -1000);
    assert.ok(s4.solve().maxDisplacement > 0);
  });
  it('body force and boundary traction', () => {
    const mesh = cad4.plateMesh(1, 0.1, 10, 2);
    const assembled = cad4.assembleStiffness(mesh, { material: 'steel', thickness: 0.01 });
    const bcs = new cad4.BoundaryConditions(2);
    bcs.fixNodes(mesh.nodeSets.get('left'));
    const loads = new cad4.LoadVector(assembled.nDof, 2);
    cad4.applyBodyForce(mesh, loads, { density: 7850, thickness: 0.01 });
    close(loads.total(1), -7850 * 9.81 * 0.1 * 0.01, 1e-9);
    const result = cad4.solveStatic(assembled, loads.force, bcs);
    assert.ok(result.maxDisplacement > 0);
    const loads2 = new cad4.LoadVector(assembled.nDof, 2);
    const edges = cad4.applyBoundaryTraction(mesh, loads2, [1e6, 0], {
      thickness: 0.01,
      select: (mid) => Math.abs(mid[0] - 1) < 1e-9,
    });
    assert.equal(edges, 2);
    close(loads2.total(0), 1e6 * 0.1 * 0.01, 1e-9);
  });
});

describe('modal / buckling / transient / harmonic', () => {
  it('cantilever modal matches theory, modes ordered', () => {
    const r = cad4.validateCantileverModal();
    assert.ok(r.firstModeError < 0.005, `err ${r.firstModeError}`);
    assert.ok(r.frequenciesHz[0] < r.frequenciesHz[1]);
    assert.ok(r.frequenciesHz[1] < r.frequenciesHz[2]);
  });
  it('buckling load factor near Euler', () => {
    const length = 2;
    const section = cad4.rectangularSection(0.05, 0.1);
    const material = cad4.getMaterial('steel');
    const mesh = cad4.beamMesh(length, 10);
    const assembled = cad4.assembleStiffness(mesh, { material, section });
    const builder = new cad4.TripletBuilder(assembled.nDof);
    for (const el of mesh.elements) {
      const p = mesh.elementCoords(el);
      const elLength = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
      // Unit compressive axial force: Kg for N=-1.
      builder.addBlock(cad4.elementDofs(el, 3),
        cad4.beam2dGeometricStiffness(elLength, -1));
    }
    const bcs = new cad4.BoundaryConditions(3);
    bcs.fix(0);
    const buckling = cad4.bucklingAnalysis(assembled.matrix, builder.build(), bcs);
    const euler = cad4.eulerBucklingLoad(material.E, section.iz, length, 2);
    assert.ok(Math.abs(buckling.loadFactor / euler - 1) < 0.02,
      `${buckling.loadFactor} vs ${euler}`);
  });
  it('newmark transient: static limit and oscillation', () => {
    const mesh = cad4.beamMesh(1, 4);
    const section = cad4.rectangularSection(0.05, 0.05);
    const sim = cad4.createSimulation(mesh, { material: 'steel', section });
    sim.fix(0);
    const modal = sim.modal(1);
    const period = modal.modes[0].period;
    const force = new Float64Array(sim.assembled.nDof);
    force[4 * 3 + 1] = -100;
    const res = sim.transient({
      dt: period / 50, steps: 100, forceAt: () => force,
    });
    const tipValues = res.history.map((h) => h.u[4 * 3 + 1]);
    assert.ok(Math.min(...tipValues) < 0);
    // Undamped step response peaks near twice the static deflection.
    const statik = cad4.cantileverTipDeflection(100, 1, 210e9, section.iz);
    const peak = Math.max(...tipValues.map(Math.abs));
    assert.ok(peak / statik > 1.7 && peak / statik < 2.1, `peak ratio ${peak / statik}`);
    const damping = cad4.rayleighDamping(10, 100, 0.02);
    assert.ok(damping.alpha > 0 && damping.beta > 0);
  });
  it('harmonic response peaks near resonance', () => {
    const mesh = cad4.beamMesh(1, 8);
    const section = cad4.rectangularSection(0.05, 0.05);
    const sim = cad4.createSimulation(mesh, { material: 'steel', section });
    sim.fix(0);
    const modal = sim.modal(3);
    const force = new Float64Array(sim.assembled.nDof);
    force[8 * 3 + 1] = 100;
    const f1 = modal.modes[0].frequencyHz;
    const [off, on] = cad4.harmonicResponse(modal.modes, force, [f1 * 0.5, f1]);
    assert.ok(on.maxAmplitude > off.maxAmplitude * 3);
  });
});

describe('thermal', () => {
  it('steady slab with convection cools toward ambient', () => {
    const mesh = cad4.plateMesh(1, 0.2, 10, 2);
    const bcs = new cad4.BoundaryConditions(1);
    bcs.fixNodes(mesh.nodeSets.get('left'), [0], 100);
    const result = cad4.solveSteadyThermal(mesh, {
      material: 'aluminum', bcs, thickness: 0.01,
      convection: { h: 50, tAmbient: 20 },
    });
    assert.ok(result.tMax <= 100 + 1e-9);
    assert.ok(result.tMin > 20 && result.tMin < 100);
    assert.ok(result.flux.every((f) => Number.isFinite(f.fluxMagnitude)));
  });
  it('transient thermal approaches steady state, energy grows', () => {
    const mesh = cad4.plateMesh(0.1, 0.02, 5, 1);
    const bcs = new cad4.BoundaryConditions(1);
    bcs.fixNodes(mesh.nodeSets.get('left'), [0], 100);
    bcs.fixNodes(mesh.nodeSets.get('right'), [0], 0);
    const res = cad4.solveTransientThermal(mesh, {
      material: 'copper', bcs, thickness: 0.01, dt: 0.5, steps: 40,
      initialTemperature: 0, theta: 0.5,
    });
    const mid = mesh.nearestNode(0.05, 0.01);
    assert.ok(Math.abs(res.finalTemperature[mid] - 50) < 5);
    const energy = cad4.thermalEnergy(mesh, res.finalTemperature, {
      material: 'copper', thickness: 0.01,
    });
    assert.ok(energy > 0);
    assert.ok(cad4.biotNumber(10, 0.1, 50) > 0);
    assert.ok(cad4.fourierNumber(1e-4, 10, 0.1) > 0);
  });
  it('tet thermal solve', () => {
    const mesh = cad4.boxMesh(0.1, 0.1, 0.1, 2, 2, 2);
    const bcs = new cad4.BoundaryConditions(1);
    bcs.fixNodes(mesh.nodeSets.get('xMin'), [0], 80);
    bcs.fixNodes(mesh.nodeSets.get('xMax'), [0], 20);
    const result = cad4.solveSteadyThermal(mesh, { material: 'steel', bcs });
    assert.ok(result.tMin >= 20 - 1e-9 && result.tMax <= 80 + 1e-9);
    const center = mesh.nearestNode(0.05, 0.05, 0.05);
    assert.ok(Math.abs(result.temperature[center] - 50) < 1);
  });
});

describe('post and export', () => {
  it('von Mises and principal stresses', () => {
    close(cad4.vonMises2d(Float64Array.from([100e6, 0, 0])), 100e6, 1e-12);
    close(cad4.vonMises3d(Float64Array.from([0, 0, 0, 50e6, 0, 0])),
      Math.sqrt(3) * 50e6, 1e-12);
    const p = cad4.principalStresses2d(Float64Array.from([100, 0, 0]));
    close(p.s1, 100, 1e-12);
    close(p.s2, 0, 1e-12);
    const p3 = cad4.principalStresses3d(Float64Array.from([3, 2, 1, 0, 0, 0]));
    close(p3.s1, 3, 1e-12);
  });
  it('VTK / JSON / CSV / SVG export', () => {
    const mesh = cad4.plateMesh(1, 0.5, 4, 2);
    const sim = cad4.createSimulation(mesh, { material: 'steel', thickness: 0.01 });
    sim.fixSet('left');
    sim.loadSet('right', 1, -1000);
    sim.solve();
    const vtk = sim.toVTK();
    assert.ok(vtk.includes('UNSTRUCTURED_GRID'));
    assert.ok(vtk.includes('POINT_DATA'));
    assert.ok(vtk.includes('CELL_DATA'));
    const json = JSON.parse(sim.toJSON());
    assert.equal(json.format, 'cad4-json-1');
    assert.ok(json.results.summary.stress.maxVonMises > 0);
    assert.ok(cad4.exportNodesCSV(mesh).startsWith('id,x,y,z'));
    assert.ok(cad4.exportElementsCSV(mesh, sim.elementResults).includes('vonMises'));
    const nodal = cad4.nodalAveragedVonMises(mesh, sim.elementResults);
    assert.ok(cad4.exportSVG(mesh, nodal).includes('<svg'));
    const zz = cad4.zzErrorIndicators(mesh, sim.elementResults);
    assert.ok(zz.totalError >= 0 && zz.indicators.length === mesh.elements.length);
    const probe = cad4.probeNode(mesh, sim.result.u, 2, [1, 0.25]);
    assert.ok(probe.values[1] < 0);
  });
  it('validation report and facade summary', () => {
    const results = cad4.runAllValidations();
    assert.equal(results.length, 7);
    const report = cad4.validationReport(results);
    assert.ok(report.includes('cantileverTipLoad'));
    assert.ok(cad4.CAD4_CAPABILITIES.length > 30);
  });
});
