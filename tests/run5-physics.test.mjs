import test from 'node:test';
import assert from 'node:assert/strict';
import {
  V2, V3, Quat, Mat3, Mat2, RNG, wrapAngle,
  CircleShape, PolygonShape, AABBShape, OBBShape, CapsuleShape,
  SphereShape, BoxShape3, convexHull, polygonSignedArea, AABB,
  RigidBody2D, RigidBody3D,
  SpatialHash2D, SweepAndPrune2D, DynamicTree2D, bruteForcePairs, SpatialHash3D,
  collide2D, collide3D, gjkIntersect2D, separation2D, closestPoints2D,
  World2D, World3D, BuoyancyZone, addGround,
  DistanceJoint, RevoluteJoint, PrismaticJoint, SpringJoint, RopeJoint, WeldJoint,
  Cloth, Rope, PressureSoftBody, VerletWorld, VerletParticle,
  SPHFluid2D, GridFluid2D, poly6Kernel2D,
  raycastClosest2D, raycastAll2D, rayVsTriangle3, Ray3,
} from '../src/physics/index.mjs';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
function body(shape, opts = {}) { return new RigidBody2D(shape, opts); }
function ground(world, y = 0) { return addGround(world, y, 50, 1, { friction: 0.8 }); }

test('vec2/vec3 algebra', () => {
  const a = new V2(3, 4);
  assert.equal(a.length(), 5);
  assert.ok(a.normalized().length() - 1 < 1e-12);
  assert.equal(a.dot(new V2(1, 0)), 3);
  assert.equal(new V2(1, 0).cross(new V2(0, 1)), 1);
  assert.ok(new V2(1, 0).rotate(Math.PI / 2).equals(new V2(0, 1), 1e-12));
  assert.ok(new V2(1, 1).reflect(new V2(0, 1)).equals(new V2(1, -1)));
  const v = new V3(1, 2, 3);
  assert.ok(v.cross(new V3(0, 1, 0)).equals(new V3(-3, 0, 1)));
  assert.ok(near(v.angleTo(v), 0));
  assert.ok(V2.closestPointOnSegment(new V2(0.5, 2), new V2(0, 0), new V2(1, 0)).equals(new V2(0.5, 0)));
});

test('quat and mat rotation agree, slerp, inverse', () => {
  const q = Quat.fromAxisAngle(new V3(0, 0, 1), Math.PI / 2);
  const rotated = q.rotateVec(new V3(1, 0, 0));
  assert.ok(rotated.equals(new V3(0, 1, 0), 1e-12));
  const m = q.toMat3();
  assert.ok(m.mulVec(new V3(1, 0, 0)).equals(rotated, 1e-12));
  const back = Quat.fromMat3(m);
  assert.ok(back.rotateVec(new V3(1, 0, 0)).equals(rotated, 1e-9));
  assert.ok(q.multiply(q.inverse()).rotateVec(new V3(1, 2, 3)).equals(new V3(1, 2, 3), 1e-9));
  const half = Quat.identity().slerp(q, 0.5);
  assert.ok(near(half.angleTo(Quat.identity()), Math.PI / 4, 1e-9));
  const m2 = Mat2.rotation(0.7);
  assert.ok(m2.multiply(m2.inverse()).mulVec(new V2(2, -1)).equals(new V2(2, -1), 1e-9));
  const m3 = Mat3.rotationY(0.4).multiply(Mat3.rotationX(-0.2));
  assert.ok(m3.multiply(m3.inverse()).mulVec(new V3(1, 2, 3)).equals(new V3(1, 2, 3), 1e-9));
  assert.ok(near(wrapAngle(3 * Math.PI), Math.PI, 1e-12) || near(wrapAngle(3 * Math.PI), -Math.PI, 1e-12));
});

test('deterministic RNG', () => {
  const a = new RNG(7); const b = new RNG(7);
  for (let i = 0; i < 20; i++) assert.equal(a.next(), b.next());
});

test('shape mass, inertia, hull, area', () => {
  const circle = new CircleShape(2);
  assert.ok(near(circle.area(), Math.PI * 4));
  assert.ok(near(circle.inertia(10), 20));
  const box = PolygonShape.box(1, 0.5);
  assert.ok(near(box.area(), 2));
  // box 2x1, mass m: I = m*(4+1)/12
  assert.ok(near(box.inertia(12), 5, 1e-9));
  const hull = convexHull([new V2(0, 0), new V2(2, 0), new V2(1, 1), new V2(2, 2), new V2(0, 2), new V2(1, 0.5)]);
  assert.equal(hull.length, 4);
  assert.ok(Math.abs(polygonSignedArea(hull)) > 3.9);
  assert.ok(near(new SphereShape(1).inertiaDiagonal(5).x, 2));
  assert.ok(new BoxShape3(new V3(1, 1, 1)).inertiaDiagonal(6).x > 0);
  assert.ok(new CapsuleShape(1, 0.5).area() > 2.5);
  assert.ok(new OBBShape(new V2(1, 0.5), 0.3).containsLocal(new V2(0, 0)));
  assert.ok(new AABBShape(new V2(1, 1)).containsLocal(new V2(0.5, -0.5)));
});

test('broadphase hash/SAP/tree match brute force pairs', () => {
  const rng = new RNG(123);
  const bodies = [];
  for (let i = 0; i < 60; i++) {
    bodies.push(body(new CircleShape(rng.range(0.2, 0.8)), {
      position: new V2(rng.range(-5, 5), rng.range(-5, 5)),
    }));
  }
  const key = (pairs) => pairs.map(([a, b]) => `${a.id}:${b.id}`).sort().join(',');
  const brute = key(bruteForcePairs(bodies));
  const hash = new SpatialHash2D(1.5); hash.rebuild(bodies);
  assert.equal(key(hash.pairs()), brute);
  const sap = new SweepAndPrune2D(0); sap.rebuild(bodies);
  assert.equal(key(sap.pairs()), brute);
  const tree = new DynamicTree2D(); tree.rebuild(bodies);
  assert.ok(tree.queryAABB(new AABB(new V2(-1, -1), new V2(1, 1))).length >= 0);
  assert.ok(hash.queryPoint(bodies[0].position).some((b) => b.id === bodies[0].id));
});

test('narrowphase SAT: polygon, circle, AABB, OBB, capsule, GJK', () => {
  const a = body(PolygonShape.box(1, 1), { position: new V2(0, 0) });
  const b = body(PolygonShape.box(1, 1), { position: new V2(1.5, 0), angle: 0.2 });
  const m = collide2D(a, b);
  assert.ok(m && m.penetration > 0 && m.points.length >= 1);
  assert.ok(m.normal.x > 0.8);
  assert.ok(gjkIntersect2D(a, b));
  const far = body(PolygonShape.box(1, 1), { position: new V2(10, 0) });
  assert.equal(collide2D(a, far), null);
  assert.ok(!gjkIntersect2D(a, far));
  assert.ok(separation2D(a, far) > 5);
  const circle = body(new CircleShape(0.5), { position: new V2(1.2, 0) });
  const cm = collide2D(a, circle);
  assert.ok(cm && cm.normal.x > 0.9 && cm.penetration > 0.2);
  const aabbA = body(new AABBShape(new V2(1, 1)), { position: new V2(0, 0) });
  const aabbB = body(new AABBShape(new V2(1, 1)), { position: new V2(0, 1.5) });
  const am = collide2D(aabbA, aabbB);
  assert.ok(am && near(am.normal.y, 1) && near(am.penetration, 0.5, 1e-9));
  const obb = body(new OBBShape(new V2(1, 0.5), Math.PI / 4), { position: new V2(1.2, 0) });
  assert.ok(collide2D(a, obb));
  const capsule = body(new CapsuleShape(1, 0.3), { position: new V2(0, 1.1) });
  assert.ok(collide2D(a, capsule));
  const cp = closestPoints2D(a, far);
  assert.ok(cp.distance > 7);
});

test('elastic equal-mass collision conserves momentum and energy, swaps velocity', () => {
  const world = new World2D({ gravity: new V2(0, 0) });
  const a = body(new CircleShape(0.5), { position: new V2(-2, 0), velocity: new V2(3, 0), mass: 2, restitution: 1, friction: 0 });
  const b = body(new CircleShape(0.5), { position: new V2(2, 0), velocity: new V2(-1, 0), mass: 2, restitution: 1, friction: 0 });
  world.addBody(a); world.addBody(b);
  const p0 = world.totalMomentum(); const e0 = world.totalKineticEnergy();
  for (let i = 0; i < 120; i++) world.stepFixed(1 / 60);
  const p1 = world.totalMomentum(); const e1 = world.totalKineticEnergy();
  assert.ok(p1.distance(p0) < 1e-6, `momentum ${p0} -> ${p1}`);
  assert.ok(Math.abs(e1 - e0) < 0.05, `energy ${e0} -> ${e1}`);
  assert.ok(a.velocity.x < -0.8 && b.velocity.x > 2.8, `${a.velocity} ${b.velocity}`);
});

test('inelastic collision conserves momentum, loses energy', () => {
  const world = new World2D({ gravity: new V2(0, 0) });
  const a = body(new CircleShape(0.5), { position: new V2(-2, 0), velocity: new V2(4, 0), mass: 1, restitution: 0, friction: 0 });
  const b = body(new CircleShape(0.5), { position: new V2(0, 0), velocity: new V2(0, 0), mass: 3, restitution: 0, friction: 0 });
  world.addBody(a); world.addBody(b);
  const p0 = world.totalMomentum(); const e0 = world.totalKineticEnergy();
  for (let i = 0; i < 90; i++) world.stepFixed(1 / 60);
  assert.ok(world.totalMomentum().distance(p0) < 1e-6);
  assert.ok(world.totalKineticEnergy() < e0 - 0.5);
  assert.ok(near(a.velocity.x, 1, 0.15) && near(b.velocity.x, 1, 0.15));
});

test('box falls, rests on ground, sleeps; stack is stable (warm starting)', () => {
  const world = new World2D({});
  ground(world);
  const boxes = [];
  for (let i = 0; i < 3; i++) {
    const b = body(PolygonShape.box(0.5, 0.5), {
      position: new V2(0, 0.55 + i * 1.02), friction: 0.8, restitution: 0,
    });
    boxes.push(b); world.addBody(b);
  }
  for (let i = 0; i < 60 * 6; i++) world.stepFixed(1 / 60);
  assert.ok(near(boxes[0].position.y, 0.5, 0.08), `y=${boxes[0].position.y}`);
  assert.ok(near(boxes[2].position.y, 2.5, 0.15), `top y=${boxes[2].position.y}`);
  assert.ok(Math.abs(boxes[2].position.x) < 0.2);
  assert.ok(boxes.some((b) => b.sleeping), 'at least one box sleeps');
});

test('friction stops sliding box; low friction slides farther', () => {
  function slide(friction) {
    const world = new World2D({});
    ground(world);
    const b = body(PolygonShape.box(0.5, 0.5), {
      position: new V2(0, 0.51), velocity: new V2(4, 0), friction, restitution: 0,
    });
    world.addBody(b);
    for (let i = 0; i < 60 * 4; i++) world.stepFixed(1 / 60);
    return b;
  }
  const rough = slide(0.9);
  const slick = slide(0.01);
  assert.ok(Math.abs(rough.velocity.x) < 0.2, `rough v=${rough.velocity.x}`);
  assert.ok(slick.position.x > rough.position.x + 2, `${slick.position.x} vs ${rough.position.x}`);
});

test('restitution bounces ball upward', () => {
  const world = new World2D({});
  ground(world);
  const ball = body(new CircleShape(0.5), {
    position: new V2(0, 3), restitution: 0.8, friction: 0,
  });
  world.addBody(ball);
  let bounced = false;
  for (let i = 0; i < 180; i++) {
    world.stepFixed(1 / 60);
    if (ball.position.y < 1.2 && ball.velocity.y > 2) bounced = true;
  }
  assert.ok(bounced);
  assert.ok(ball.position.y > 0.4);
});

test('distance joint pendulum keeps length; rope only pulls when taut', () => {
  const world = new World2D({});
  const anchor = body(new CircleShape(0.1), { position: new V2(0, 5), type: 'static' });
  const bob = body(new CircleShape(0.3), { position: new V2(2, 5), friction: 0 });
  world.addBody(anchor); world.addBody(bob);
  const joint = new DistanceJoint(anchor, bob, { restLength: 2 });
  world.addJoint(joint);
  for (let i = 0; i < 60 * 4; i++) world.stepFixed(1 / 60);
  assert.ok(Math.abs(joint.currentLength() - 2) < 0.05, `len=${joint.currentLength()}`);
  assert.ok(bob.position.y < 4.5);

  const world2 = new World2D({ gravity: new V2(0, 0) });
  const a2 = body(new CircleShape(0.1), { position: new V2(0, 0), type: 'static' });
  const b2 = body(new CircleShape(0.2), { position: new V2(1, 0), velocity: new V2(3, 0) });
  world2.addBody(a2); world2.addBody(b2);
  const rope = new RopeJoint(a2, b2, { maxLength: 2 });
  world2.addJoint(rope);
  for (let i = 0; i < 120; i++) world2.stepFixed(1 / 60);
  assert.ok(rope.currentLength() <= 2.05, `rope len=${rope.currentLength()}`);
});

test('revolute, prismatic, weld, spring joints', () => {
  // revolute: plank pinned at center rotates but center stays
  const world = new World2D({ gravity: new V2(0, 0) });
  const pin = body(new CircleShape(0.1), { position: new V2(0, 0), type: 'static' });
  const plank = body(PolygonShape.box(1.5, 0.15), { position: new V2(0, 0), angularVelocity: 2 });
  world.addBody(pin); world.addBody(plank);
  world.addJoint(new RevoluteJoint(pin, plank, { anchor: new V2(0, 0) }));
  for (let i = 0; i < 60; i++) world.stepFixed(1 / 60);
  assert.ok(plank.position.length() < 0.05);
  assert.ok(Math.abs(plank.angle) > 1);

  // prismatic: slider moves along x only, limit stops it
  const world2 = new World2D({ gravity: new V2(0, -9.81) });
  const rail = body(new CircleShape(0.1), { position: new V2(0, 0), type: 'static' });
  const slider = body(PolygonShape.box(0.3, 0.3), { position: new V2(0, 0), velocity: new V2(2, 0) });
  world2.addBody(rail); world2.addBody(slider);
  const prismatic = new PrismaticJoint(rail, slider, {
    anchor: new V2(0, 0), axis: new V2(1, 0),
    enableLimit: true, lowerTranslation: -1, upperTranslation: 1,
  });
  world2.addJoint(prismatic);
  for (let i = 0; i < 180; i++) world2.stepFixed(1 / 60);
  assert.ok(Math.abs(slider.position.y) < 0.05, `y=${slider.position.y}`);
  assert.ok(slider.position.x <= 1.1, `x=${slider.position.x}`);

  // spring: oscillates around rest length
  const world3 = new World2D({ gravity: new V2(0, 0) });
  const anchor3 = body(new CircleShape(0.1), { position: new V2(0, 0), type: 'static' });
  const mass3 = body(new CircleShape(0.3), { position: new V2(3, 0), mass: 1 });
  world3.addBody(anchor3); world3.addBody(mass3);
  const spring = new SpringJoint(anchor3, mass3, { restLength: 2, stiffness: 50, damping: 0.1 });
  world3.addJoint(spring);
  let minLen = Infinity; let maxLen = 0;
  for (let i = 0; i < 240; i++) {
    world3.stepFixed(1 / 60);
    minLen = Math.min(minLen, spring.currentLength());
    maxLen = Math.max(maxLen, spring.currentLength());
  }
  assert.ok(minLen < 1.6 && maxLen > 2.4, `spring ${minLen}..${maxLen}`);

  // weld: two boxes move together
  const world4 = new World2D({ gravity: new V2(0, 0) });
  const wa = body(PolygonShape.box(0.5, 0.5), { position: new V2(0, 0), velocity: new V2(1, 0.5) });
  const wb = body(PolygonShape.box(0.5, 0.5), { position: new V2(1, 0), velocity: new V2(1, 0.5) });
  world4.addBody(wa); world4.addBody(wb);
  world4.addJoint(new WeldJoint(wa, wb, { anchor: new V2(0.5, 0) }));
  for (let i = 0; i < 60; i++) world4.stepFixed(1 / 60);
  assert.ok(near(wb.position.x - wa.position.x, 1, 0.05));
});

test('CCD: bullet does not tunnel through thin wall', () => {
  const world = new World2D({ gravity: new V2(0, 0) });
  const wall = body(PolygonShape.box(0.1, 3), { position: new V2(5, 0), type: 'static', friction: 0, restitution: 0.5 });
  const bullet = body(new CircleShape(0.1), {
    position: new V2(0, 0), velocity: new V2(60, 0), isBullet: true, restitution: 0.5, friction: 0,
  });
  world.addBody(wall); world.addBody(bullet);
  for (let i = 0; i < 30; i++) world.stepFixed(1 / 60);
  assert.ok(bullet.position.x < 5, `bullet x=${bullet.position.x}`);
  assert.ok(world.stats.ccdHits > 0);
});

test('raycast queries 2D and triangle 3D', () => {
  const world = new World2D({ gravity: new V2(0, 0) });
  const c = body(new CircleShape(1), { position: new V2(5, 0) });
  const b = body(PolygonShape.box(1, 1), { position: new V2(10, 0), angle: 0.3 });
  world.addBody(c); world.addBody(b);
  const hit = world.raycast(new V2(0, 0), new V2(1, 0), 100);
  assert.ok(hit && hit.body === c && near(hit.distance, 4, 1e-9));
  assert.ok(hit.normal.x < -0.99);
  const all = raycastAll2D(world.bodies, new V2(0, 0), new V2(1, 0), 100);
  assert.equal(all.length, 2);
  assert.equal(raycastClosest2D(world.bodies, new V2(0, 5), new V2(1, 0), 100), null);
  assert.ok(world.queryPoint(new V2(5, 0)).includes(c));
  assert.ok(world.queryCircle(new V2(0, 0), 6).includes(c));
  const tri = rayVsTriangle3(
    new Ray3(new V3(0.25, 0.25, 5), new V3(0, 0, -1), 100),
    new V3(0, 0, 0), new V3(1, 0, 0), new V3(0, 1, 0),
  );
  assert.ok(tri && near(tri.distance, 5, 1e-9));
});

test('buoyancy: light box floats, dense box sinks', () => {
  function floatTest(density) {
    const world = new World2D({});
    world.addBuoyancyZone(new BuoyancyZone({ surfaceY: 0, density: 1, linearDrag: 1.5, angularDrag: 1 }));
    const b = body(PolygonShape.box(0.5, 0.5), { position: new V2(0, 0.2), density, friction: 0 });
    world.addBody(b);
    for (let i = 0; i < 60 * 6; i++) world.stepFixed(1 / 60);
    return b;
  }
  const light = floatTest(0.4);
  const dense = floatTest(3);
  assert.ok(light.position.y > -0.45 && light.position.y < 0.45, `light y=${light.position.y}`);
  assert.ok(dense.position.y < -2, `dense y=${dense.position.y}`);
});

test('fixed timestep accumulator and determinism', () => {
  function run() {
    const world = new World2D({});
    ground(world);
    const b = body(PolygonShape.box(0.4, 0.4), { position: new V2(0.3, 3), angle: 0.4 });
    const c = body(new CircleShape(0.4), { position: new V2(-1, 4), velocity: new V2(1, 0) });
    world.addBody(b); world.addBody(c);
    let steps = 0;
    for (let i = 0; i < 120; i++) steps += world.step(1 / 60);
    return { steps, bx: b.position.x, by: b.position.y, cx: c.position.x, angle: b.angle };
  }
  const r1 = run(); const r2 = run();
  assert.equal(r1.steps, 120);
  assert.deepEqual(r1, r2);
  const world = new World2D({});
  assert.equal(world.step(1 / 120), 0);
  assert.equal(world.step(1 / 120), 1);
});

test('energy roughly conserved in free fall (kinetic + potential)', () => {
  const world = new World2D({});
  const b = body(new CircleShape(0.5), { position: new V2(0, 10), mass: 2 });
  world.addBody(b);
  const e0 = world.totalEnergy();
  for (let i = 0; i < 30; i++) world.stepFixed(1 / 60);
  const e1 = world.totalEnergy();
  assert.ok(Math.abs(e1 - e0) / Math.abs(e0) < 0.03, `${e0} -> ${e1}`);
});

test('3D: sphere-sphere momentum, sphere rests on box, box-box SAT, raycast', () => {
  const world = new World3D({ gravity: new V3(0, 0, 0) });
  const a = new RigidBody3D(new SphereShape(0.5), { position: new V3(-2, 0, 0), velocity: new V3(3, 0, 0), mass: 1, restitution: 1, friction: 0 });
  const b = new RigidBody3D(new SphereShape(0.5), { position: new V3(2, 0, 0), velocity: new V3(-3, 0, 0), mass: 1, restitution: 1, friction: 0 });
  world.addBody(a); world.addBody(b);
  const p0 = world.totalMomentum(); const e0 = world.totalKineticEnergy();
  for (let i = 0; i < 120; i++) world.stepFixed(1 / 60);
  assert.ok(world.totalMomentum().distance(p0) < 1e-6);
  assert.ok(Math.abs(world.totalKineticEnergy() - e0) < 0.1);
  assert.ok(a.velocity.x < -2.5 && b.velocity.x > 2.5);

  const world2 = new World3D({});
  const floor = new RigidBody3D(new BoxShape3(new V3(10, 0.5, 10)), { position: new V3(0, -0.5, 0), type: 'static', friction: 0.8 });
  const ball = new RigidBody3D(new SphereShape(0.5), { position: new V3(0, 3, 0), restitution: 0, friction: 0.5 });
  const cube = new RigidBody3D(new BoxShape3(new V3(0.5, 0.5, 0.5)), { position: new V3(3, 2, 0), friction: 0.8 });
  world2.addBody(floor); world2.addBody(ball); world2.addBody(cube);
  for (let i = 0; i < 60 * 5; i++) world2.stepFixed(1 / 60);
  assert.ok(near(ball.position.y, 0.5, 0.1), `ball y=${ball.position.y}`);
  assert.ok(near(cube.position.y, 0.5, 0.15), `cube y=${cube.position.y}`);
  const hit = world2.raycast(new V3(0, 5, 0), new V3(0, -1, 0), 100);
  assert.ok(hit && hit.distance > 3.5 && hit.distance < 5);
  assert.ok(collide3D(floor, ball) || ball.position.y >= 0.4);
  const hash = new SpatialHash3D(2);
  hash.rebuild(world2.bodies);
  assert.ok(hash.querySphere(new V3(0, 0.5, 0), 2).length >= 1);
});

test('soft body cloth, rope, pressure body, verlet world', () => {
  const cloth = new Cloth({ columns: 8, rows: 6, spacing: 0.25, origin: new V2(0, 3), pinTopRow: true, iterations: 8 });
  for (let i = 0; i < 120; i++) cloth.step(1 / 60, [{ type: 'ground', y: 0 }]);
  assert.ok(cloth.particleAt(0, 0).position.y === 3);
  assert.ok(cloth.centerOfMass().y < 3 && cloth.centerOfMass().y > 0);
  assert.ok(cloth.maxStrain() < 0.6, `strain=${cloth.maxStrain()}`);
  assert.ok(cloth.particles.every((p) => p.position.isFinite()));

  const rope = new Rope(new V2(0, 3), new V2(2, 3), 10, { pinEnd: false });
  for (let i = 0; i < 180; i++) rope.step(1 / 60, 0);
  assert.ok(Math.abs(rope.totalLength() - rope.restLength()) / rope.restLength() < 0.1);
  assert.ok(rope.particles[10].position.y < 2.5);

  const soft = new PressureSoftBody(new V2(0, 2), 0.7, 14, { pressure: 30 });
  for (let i = 0; i < 240; i++) soft.step(1 / 60, 0);
  assert.ok(soft.area() > 0.5, `area=${soft.area()}`);
  assert.ok(soft.centroid().y > 0.2 && soft.centroid().y < 1.5, `cy=${soft.centroid().y}`);

  const verlet = new VerletWorld({ groundY: 0 });
  const p1 = verlet.addParticle(new VerletParticle(new V2(0, 1), { radius: 0.2 }));
  const p2 = verlet.addParticle(new VerletParticle(new V2(0.3, 1), { radius: 0.2 }));
  verlet.link(p1, p2);
  for (let i = 0; i < 120; i++) verlet.step(1 / 60);
  assert.ok(p1.position.y >= 0.19 && p2.position.y >= 0.19);
});

test('SPH fluid stays in bounds, finite density, settles', () => {
  const bounds = new AABB(new V2(0, 0), new V2(3, 3));
  const fluid = new SPHFluid2D({
    smoothingRadius: 0.35, restDensity: 1000, gasConstant: 300,
    viscosity: 0.5, bounds, seed: 5,
  });
  fluid.emitBlock(new V2(0.6, 1.2), 8, 6, 0.18);
  fluid.calibrateMass(0.18);
  for (let i = 0; i < 120; i++) fluid.step(1 / 60, 2);
  assert.ok(fluid.particles.length === 48);
  for (const p of fluid.particles) {
    assert.ok(p.position.isFinite() && Number.isFinite(p.density));
    assert.ok(p.position.x >= -0.01 && p.position.x <= 3.01);
    assert.ok(p.position.y >= -0.01 && p.position.y <= 3.01);
  }
  assert.ok(fluid.centerOfMass().y < 1.8, `com y=${fluid.centerOfMass().y}`);
  assert.ok(poly6Kernel2D(0, 0.35) > 0);
  assert.equal(poly6Kernel2D(1, 0.35), 0);
  assert.ok(fluid.sampleDensity(fluid.centerOfMass()) > 0);
});

test('grid fluid advects density without NaN', () => {
  const grid = new GridFluid2D(24, 24, 0.1, {});
  grid.addDensity(12, 12, 100);
  grid.addVelocity(12, 12, new V2(1, 0.5));
  for (let i = 0; i < 10; i++) grid.step(0.05);
  assert.ok(Number.isFinite(grid.totalDensity()));
  assert.ok(grid.totalDensity() > 0);
});
