import assert from 'node:assert/strict';
import test from 'node:test';
import * as S from '../src/softbody/index.mjs';

const finite = (particles) => assert.deepEqual(S.findNonFinite(particles), []);

test('vec3/mat3/rng primitives are deterministic and correct', () => {
  assert.equal(S.dot([1, 2, 3], [4, 5, 6]), 32);
  assert.deepEqual(S.cross([0, 0, 0], [1, 0, 0], [0, 1, 0]), [0, 0, 1]);
  assert.ok(Math.abs(S.determinant(S.identity()) - 1) < 1e-12);
  const m = S.rotationZ(Math.PI / 2);
  const rotated = S.multiplyVec(m, [1, 0, 0]);
  assert.ok(Math.abs(rotated[1] - 1) < 1e-12);
  const a = new S.Rng(42); const b = new S.Rng(42);
  assert.deepEqual([a.next(), a.next(), a.next()], [b.next(), b.next(), b.next()]);
});

test('distance constraint error decreases over XPBD iterations', () => {
  const a = S.createParticle([0, 0, 0], { mass: 1 });
  const b = S.createParticle([2, 0, 0], { mass: 1 });
  const constraint = new S.DistanceConstraint(a, b, { rest: 1 });
  const errors = [Math.abs(constraint.error())];
  for (let i = 0; i < 5; i++) {
    constraint.solve(1 / 60);
    errors.push(Math.abs(constraint.error()));
  }
  assert.ok(errors[1] < errors[0]);
  assert.ok(errors.at(-1) < 1e-9);
  finite([a, b]);
});

test('XPBD compliance makes a hanging particle stretch more', () => {
  const stretchFor = (compliance) => {
    const world = new S.SoftWorld({ substeps: 20 });
    const anchor = S.createParticle([0, 1, 0], { pinned: true });
    const mass = S.createParticle([0, 0.5, 0], { mass: 1 });
    world.addParticles([anchor, mass]);
    world.addConstraint(new S.DistanceConstraint(anchor, mass, { rest: 0.5, compliance }));
    world.stepFixed(120);
    return S.distance(anchor.p, mass.p);
  };
  assert.ok(stretchFor(0.01) > stretchFor(0) + 0.01);
});

test('pinned cloth is stable, low strain, no NaN', () => {
  const world = new S.SoftWorld({ substeps: 10 });
  const cloth = S.createCloth({
    cols: 8, rows: 8, spacing: 0.1, origin: [0, 1.5, 0], pinTopRow: true,
  });
  world.addBody(cloth);
  world.addCollider(new S.GroundPlane(0));
  world.stepFixed(120);
  finite(cloth.particles);
  const stats = S.clothStretchStats(cloth);
  assert.ok(stats.maxStrain < 0.05, `maxStrain ${stats.maxStrain}`);
  assert.ok(Math.abs(stats.areaRatio - 1) < 0.05);
  assert.ok(world.lastStats.constraintStats.meanAbs < 0.005);
  assert.ok(S.stabilityReport(world).stable);
});

test('wind deflects cloth out of plane', () => {
  const world = new S.SoftWorld({ substeps: 10 });
  const cloth = S.createCloth({
    cols: 6, rows: 6, spacing: 0.1, origin: [0, 1.2, 0], pinTopRow: true,
  });
  world.addBody(cloth);
  world.on('beforeSubstep', () => S.applyWindToCloth(cloth, [0, 0, 6], 8));
  world.stepFixed(90);
  finite(cloth.particles);
  const bottom = cloth.particles.at(-1);
  assert.ok(Math.abs(bottom.p[2]) > 0.02, `z=${bottom.p[2]}`);
});

test('rope between anchors sags and keeps its length', () => {
  const world = new S.SoftWorld({ substeps: 10 });
  const rope = S.createRopeBetween([-0.5, 1.5, 0], [0.5, 1.5, 0], {
    segments: 16, slack: 1.3, pinBoth: true,
  });
  world.addBody(rope);
  world.stepFixed(180);
  finite(rope.particles);
  assert.ok(Math.abs(S.ropeStretch(rope)) < 0.03);
  assert.ok(rope.particles[8].p[1] < 1.48, `mid y=${rope.particles[8].p[1]}`);
});

test('angle and bending constraints restore shape', () => {
  const a = S.createParticle([-1, 0.2, 0], { mass: 1 });
  const b = S.createParticle([0, 0, 0], { pinned: true });
  const c = S.createParticle([1, 0.2, 0], { mass: 1 });
  const angle = new S.AngleConstraint(a, b, c, { restAngle: Math.PI });
  const before = Math.abs(angle.error());
  for (let i = 0; i < 20; i++) angle.solve(1 / 60);
  assert.ok(Math.abs(angle.error()) < before);
  const d = S.createParticle([2, 0, 0], { mass: 1 });
  const bending = new S.BendingConstraint(a, b, c, d, {});
  bending.rest = 3; bending.restOriginal = 3;
  const bendingBefore = Math.abs(bending.error());
  bending.solve(1 / 60);
  assert.ok(Math.abs(bending.error()) < bendingBefore);
});

test('tetra volume constraint restores volume', () => {
  const body = S.createTetraBody({ center: [0, 0, 0], size: 0.5 });
  body.particles[0].p[1] -= 0.2;
  const constraint = body.volumeConstraint;
  const before = Math.abs(constraint.error());
  for (let i = 0; i < 10; i++) constraint.solve(1 / 60);
  assert.ok(Math.abs(constraint.error()) < before * 0.2);
  finite(body.particles);
});

test('pressure soft sphere drops, rests and preserves volume', () => {
  const world = new S.SoftWorld({ substeps: 10 });
  const ball = S.createSoftSphere({ center: [0, 1, 0], radius: 0.4 });
  world.addBody(ball);
  world.addCollider(new S.GroundPlane(0));
  world.stepFixed(150);
  finite(ball.allParticles);
  assert.ok(Math.abs(ball.volumeRatio() - 1) < 0.05, `ratio ${ball.volumeRatio()}`);
  const centroid = S.bodyCentroid(ball);
  assert.ok(centroid[1] > 0.25 && centroid[1] < 0.65, `y=${centroid[1]}`);
});

test('soft box and capsule preserve volume on ground', () => {
  for (const body of [
    S.createSoftBox({ center: [0, 1, 0], size: [0.6, 0.6, 0.6], divisions: 2 }),
    S.createCapsuleBody({ center: [0, 1, 0] }),
  ]) {
    const world = new S.SoftWorld({ substeps: 10 });
    world.addBody(body);
    world.addCollider(new S.GroundPlane(0));
    world.stepFixed(90);
    finite(body.allParticles);
    assert.ok(Math.abs(body.volumeRatio() - 1) < 0.08, `${body.kind} ${body.volumeRatio()}`);
  }
});

test('inflating pressure increases soft body volume', () => {
  const world = new S.SoftWorld({ substeps: 10, gravity: [0, 0, 0] });
  const ball = S.createSoftSphere({ center: [0, 0, 0], radius: 0.4, edgeCompliance: 1e-4 });
  world.addBody(ball);
  S.inflate(ball, 1.4);
  world.stepFixed(60);
  finite(ball.allParticles);
  assert.ok(ball.volumeRatio() > 1.05, `ratio ${ball.volumeRatio()}`);
});

test('FEM cube: zero rest energy, positive compressed energy, stable drop', () => {
  const fem = S.createFemCube({
    center: [0, 0.8, 0], size: [0.6, 0.6, 0.6], divisions: 2, youngsModulus: 500,
  });
  assert.ok(Math.abs(fem.totalEnergy()) < 1e-9);
  assert.ok(Math.abs(fem.volumeRatio() - 1) < 1e-9);
  const compressed = S.createFemCube({ center: [0, 0, 0], divisions: 1 });
  for (const particle of compressed.particles) particle.p[1] *= 0.7;
  assert.ok(compressed.totalEnergy() > 0);
  assert.ok(compressed.maxStrain() > 0.01);
  const world = new S.SoftWorld({ substeps: 5 });
  world.addBody(fem);
  world.addCollider(new S.GroundPlane(0));
  world.stepFixed(90);
  finite(fem.particles);
  const report = S.femStressReport(fem);
  assert.equal(report.inverted, 0);
  assert.ok(Math.abs(report.volumeRatio - 1) < 0.1);
});

test('FEM beam pinned at one face bends under gravity without NaN', () => {
  const beam = S.createFemBeam({ center: [0, 1, 0], divisions: 3, youngsModulus: 300 });
  const pinned = S.pinFemFace(beam, 0, 0);
  assert.ok(pinned > 0);
  const world = new S.SoftWorld({ substeps: 5 });
  world.addBody(beam);
  world.stepFixed(60);
  finite(beam.particles);
  assert.equal(beam.invertedCount(), 0);
});

test('colliders push particles out: ground, sphere, box, AABB, capsule', () => {
  const cases = [
    [new S.GroundPlane(0), [0, 0.01, 0], (p) => p.p[1] >= 0.049],
    [new S.SphereCollider([0, 0, 0], 0.5), [0.3, 0, 0],
      (p) => S.distance(p.p, [0, 0, 0]) >= 0.549],
    [new S.AABBCollider([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]), [0.45, 0, 0],
      (p) => Math.abs(p.p[0]) >= 0.549],
    [new S.BoxCollider([0, 0, 0], [0.5, 0.5, 0.5]), [0, 0.45, 0],
      (p) => Math.abs(p.p[1]) >= 0.549],
    [new S.CapsuleCollider([0, -1, 0], [0, 1, 0], 0.3), [0.2, 0, 0],
      (p) => Math.abs(p.p[0]) >= 0.349],
    [new S.CylinderCollider([0, 0, 0], 0.4, 1), [0.3, 0, 0],
      (p) => Math.abs(p.p[0]) >= 0.449],
  ];
  for (const [collider, position, check] of cases) {
    const particle = S.createParticle(position, { mass: 1, radius: 0.05 });
    const penetration = collider.collide(particle);
    assert.ok(penetration > 0, collider.type);
    assert.ok(check(particle), `${collider.type} -> ${particle.p}`);
    finite([particle]);
  }
});

test('spatial hash finds pairs and self-collision separates overlap', () => {
  const a = S.createParticle([0, 0, 0], { mass: 1, radius: 0.1 });
  const b = S.createParticle([0.08, 0, 0], { mass: 1, radius: 0.1 });
  const far = S.createParticle([5, 0, 0], { mass: 1, radius: 0.1 });
  const hash = new S.SpatialHash(0.3).build([a, b, far]);
  assert.equal(hash.pairs(0.25).length, 1);
  const result = S.solveSelfCollision([a, b, far], {});
  assert.equal(result.contacts, 1);
  assert.ok(S.distance(a.p, b.p) >= 0.199);
  finite([a, b, far]);
});

test('self-colliding cloth pile stays finite', () => {
  const world = new S.SoftWorld({ substeps: 8, selfCollision: true });
  const cloth = S.createCloth({
    cols: 6, rows: 6, spacing: 0.1, origin: [0, 0.6, 0], orientation: 'horizontal',
  });
  world.addBody(cloth);
  world.addCollider(new S.GroundPlane(0));
  world.stepFixed(60);
  finite(cloth.particles);
  assert.ok(cloth.particles.every((p) => p.p[1] >= -0.01));
});

test('tearing removes overstretched constraints and records events', () => {
  const world = new S.SoftWorld({
    substeps: 5, gravity: [0, 0, 0], tearing: { breakStrain: 0.2 },
  });
  const rope = S.createRope({ segments: 4, segmentLength: 0.1, pinStart: true });
  S.markTearable(rope.links, 0.2);
  world.addBody(rope);
  rope.particles.at(-1).p[1] -= 0.5; // overstretch last links
  const before = world.constraints.length;
  world.step(1 / 60);
  assert.ok(world.constraints.length < before);
  assert.ok(world.tearing.events.length >= 1);
  finite(rope.particles);
});

test('plasticity creeps rest length beyond yield and can recover', () => {
  const a = S.createParticle([0, 0, 0], { pinned: true });
  const b = S.createParticle([1.3, 0, 0], { mass: 1 });
  const constraint = new S.DistanceConstraint(a, b, { rest: 1, plastic: true });
  const manager = new S.PlasticityManager({
    yieldStrain: 0.05, creepRate: 5, recoveryRate: 1,
  });
  for (let i = 0; i < 30; i++) manager.update([constraint], 1 / 60);
  assert.ok(constraint.rest > 1.05, `rest ${constraint.rest}`);
  assert.ok(manager.plasticStrainOf(constraint) > 0.05);
  b.p = [constraint.rest, 0, 0];
  const plasticBefore = manager.plasticStrainOf(constraint);
  for (let i = 0; i < 30; i++) manager.update([constraint], 1 / 60);
  assert.ok(manager.plasticStrainOf(constraint) < plasticBefore);
});

test('rigid coupling: particle follows kinematic rigid body', () => {
  const rigid = new S.RigidBody({ position: [0, 1, 0], kinematic: true, radius: 0.3 });
  const particle = S.createParticle([0.3, 1, 0], { mass: 0.5 });
  const world = new S.SoftWorld({ substeps: 10, gravity: [0, 0, 0] });
  world.addParticle(particle);
  world.addRigidBody(rigid);
  world.addConstraint(S.coupleParticleToRigid(particle, rigid, [0.3, 0, 0], {}));
  rigid.velocity = [0.5, 0, 0];
  world.stepFixed(60);
  finite([particle]);
  assert.ok(particle.p[0] > 0.6, `x=${particle.p[0]}`);
  assert.ok(S.distance(particle.p, rigid.worldPoint([0.3, 0, 0])) < 0.05);
});

test('rigid body integrates, rotates and rests on ground', () => {
  const rigid = new S.RigidBody({
    position: [0, 1, 0], radius: 0.4, angularVelocity: [0, 0, 2],
  });
  rigid.groundHeight = 0;
  for (let i = 0; i < 180; i++) {
    rigid.integrate(1 / 60);
    rigid.collideGround(0);
  }
  assert.ok(Math.abs(rigid.position[1] - 0.4) < 0.02);
  assert.ok(rigid.orientation.every(Number.isFinite));
  assert.ok(Number.isFinite(rigid.kineticEnergy()));
});

test('SPH kernels decay and dam-break stays finite with bounded energy', () => {
  assert.ok(S.poly6Kernel(0, 0.2) > S.poly6Kernel(0.1, 0.2));
  assert.equal(S.poly6Kernel(0.3, 0.2), 0);
  assert.ok(S.spikyGradient(0.1, 0.2) < 0);
  assert.ok(S.viscosityLaplacian(0.1, 0.2) > 0);
  const sph = S.createSphDamBreak({
    spacing: 0.1,
    bounds: { min: [-0.6, 0, -0.4], max: [0.8, 1, 0.4] },
  });
  sph.computeDensities();
  const initial = sph.stats();
  assert.ok(initial.meanDensity > 300 && initial.meanDensity < 1200);
  for (let i = 0; i < 30; i++) sph.step(1 / 60, 4);
  finite(sph.particles);
  const stats = sph.stats();
  assert.ok(Number.isFinite(stats.kineticEnergy));
  assert.ok(stats.kineticEnergy < 100, `KE ${stats.kineticEnergy}`);
  assert.ok(sph.centroid()[1] < 0.6);
});

test('momentum is conserved without gravity or damping', () => {
  const world = new S.SoftWorld({ substeps: 10, gravity: [0, 0, 0], damping: 0 });
  const a = S.createParticle([-0.5, 0, 0], { mass: 1, velocity: [1, 0.2, 0], damping: 0 });
  const b = S.createParticle([0.5, 0, 0], { mass: 2, velocity: [-0.5, 0.1, 0], damping: 0 });
  world.addParticles([a, b]);
  world.addConstraint(new S.DistanceConstraint(a, b, { rest: 1 }));
  const before = S.totalMomentum(world.particles);
  world.stepFixed(120);
  const after = S.totalMomentum(world.particles);
  assert.ok(S.momentumDrift(before, after).magnitude < 0.05,
    `drift ${S.momentumDrift(before, after).magnitude}`);
  finite(world.particles);
});

test('energy stays bounded for falling cloth and diagnostics agree', () => {
  const world = new S.SoftWorld({ substeps: 10 });
  const cloth = S.createCloth({
    cols: 6, rows: 6, spacing: 0.1, origin: [0, 1.2, 0], orientation: 'horizontal',
  });
  world.addBody(cloth);
  world.addCollider(new S.GroundPlane(0));
  const tracker = new S.EnergyTracker();
  tracker.record(S.energyReport(world.particles, world.constraints, world.gravity), 0);
  for (let i = 0; i < 90; i++) {
    world.step(1 / 60);
    tracker.record(world.lastStats.energy, world.time);
  }
  finite(cloth.particles);
  assert.ok(tracker.isBounded(3));
  assert.ok(world.lastStats.energy.kinetic < tracker.history[0].total + 1);
});

test('deterministic stepping: identical worlds give identical checksum', () => {
  const run = () => {
    const world = new S.SoftWorld({ substeps: 8 });
    const cloth = S.createCloth({
      cols: 6, rows: 6, spacing: 0.1, origin: [0, 1.2, 0], pinCorners: true,
    });
    world.addBody(cloth);
    world.addCollider(new S.SphereCollider([0, 0.55, 0], 0.35));
    world.stepFixed(90);
    return S.stateChecksum(world);
  };
  assert.equal(run(), run());
});

test('more substeps reduce constraint error', () => {
  const errorFor = (substeps) => {
    const world = new S.SoftWorld({ substeps });
    const cloth = S.createCloth({
      cols: 8, rows: 8, spacing: 0.1, origin: [0, 1.5, 0], pinTopRow: true,
    });
    world.addBody(cloth);
    world.stepFixed(60);
    return world.lastStats.constraintStats.meanAbs;
  };
  assert.ok(errorFor(20) <= errorFor(1) + 1e-9,
    `sub20=${errorFor(20)} sub1=${errorFor(1)}`);
});

test('snapshot/restore reproduces state and stability report is sane', () => {
  const world = new S.SoftWorld({ substeps: 5 });
  const rope = S.createRope({ segments: 8, pinStart: true });
  world.addBody(rope);
  world.stepFixed(30);
  const snapshot = S.snapshotState(world);
  world.stepFixed(30);
  const checksumAfter = S.stateChecksum(world);
  S.restoreState(world, snapshot);
  assert.equal(S.stateChecksum(world), snapshot.checksum);
  world.stepFixed(30);
  assert.equal(S.stateChecksum(world), checksumAfter);
  const report = S.stabilityReport(world);
  assert.ok(report.stable);
  assert.equal(report.nonFinite.length, 0);
});
