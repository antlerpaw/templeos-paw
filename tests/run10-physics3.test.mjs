import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Vec3, Quat, Mat3, RigidBody, Vehicle, Heightfield, FlatGround,
  pacejka, TireModel, estimatePeakSlip, Engine, Gearbox,
  differentialSplit, BrakeSystem, Steering, Aerodynamics,
  CollisionWorld, sphereVsBox, BoxCollider, makeOvalLine,
  PurePursuitDriver, LapTimer, Checkpoint, formatLapTime,
  TelemetryRecorder, SkidMarkSystem, ParticleSystem,
  ReplayRecorder, playReplay, verifyDeterminism,
  listPresets, measureAcceleration, measureBraking, createWorld,
} from '../src/physics3/index.mjs';

const DT = 1 / 120;
function settledVehicle(preset = 'sportsCoupe', options = {}) {
  const vehicle = new Vehicle({ preset, ...options });
  vehicle.settle();
  return vehicle;
}
function drive(vehicle, input, seconds) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) vehicle.step(input, DT);
}

test('vec3 arithmetic, cross/dot, rotation', () => {
  const a = new Vec3(1, 2, 3);
  const b = new Vec3(4, -1, 2);
  assert.equal(a.dot(b), 8);
  assert.ok(a.cross(b).equals(new Vec3(7, 10, -9)));
  assert.ok(Math.abs(new Vec3(3, 4, 0).length() - 5) < 1e-9);
  const rotated = Vec3.forward().rotateY(Math.PI / 2);
  assert.ok(Math.abs(rotated.x - 1) < 1e-9 && Math.abs(rotated.z) < 1e-9);
  assert.ok(new Vec3(0, 3, 4).normalized().length() - 1 < 1e-9);
});

test('quaternion yaw/pitch, slerp, inverse rotation', () => {
  const q = Quat.fromYaw(Math.PI / 2);
  const forward = q.forward();
  assert.ok(Math.abs(forward.x - 1) < 1e-9);
  const v = new Vec3(1, 2, 3);
  assert.ok(q.inverseRotateVec(q.rotateVec(v)).equals(v, 1e-9));
  const half = Quat.identity().slerpTo(q, 0.5);
  assert.ok(Math.abs(half.yaw() - Math.PI / 4) < 1e-9);
  const euler = Quat.fromEuler(0.1, 0.5, -0.2);
  assert.ok(Math.abs(euler.length() - 1) < 1e-9);
});

test('mat3 inverse and quat conversion roundtrip', () => {
  const m = Mat3.rotationY(0.7).multiply(Mat3.rotationX(-0.3));
  const product = m.multiply(m.inverse());
  const identity = Mat3.identity();
  for (let i = 0; i < 9; i++) assert.ok(Math.abs(product.e[i] - identity.e[i]) < 1e-9);
  const q = Quat.fromEuler(0.2, -0.6, 0.15);
  const back = Mat3.fromQuat(q).toQuat();
  assert.ok(q.angleTo(back) < 1e-6);
});

test('rigid body impulse, momentum and kinetic energy', () => {
  const body = new RigidBody({ mass: 100, position: new Vec3(0, 10, 0) });
  body.applyImpulse(new Vec3(500, 0, 0));
  assert.equal(body.velocity.x, 5);
  assert.equal(body.momentum().x, 500);
  assert.ok(Math.abs(body.kineticEnergy() - 1250) < 1e-9);
  const before = body.totalEnergy();
  for (let i = 0; i < 120; i++) body.integrate(DT);
  assert.ok(body.position.y < 10);
  assert.ok(Math.abs(body.totalEnergy() - before) / before < 0.03);
});

test('pacejka curve rises, peaks and falls off', () => {
  const at = (slip) => pacejka(slip, 15, 1.65, 4000, 0.6);
  assert.equal(at(0), 0);
  assert.ok(at(0.05) > 1500);
  assert.ok(at(0.12) > at(0.05));
  assert.ok(at(0.12) > at(1.0));
  assert.ok(at(-0.12) < 0);
  const peak = estimatePeakSlip('sport');
  assert.ok(peak.slip > 0.03 && peak.slip < 0.35);
});

test('tire model load sensitivity and combined slip cap', () => {
  const settledForce = (load) => {
    const model = new TireModel({ compound: 'sport', radius: 0.34 });
    let result;
    for (let i = 0; i < 40; i++) {
      result = model.computeForces({
        load, muLong: 1, muLat: 1, wheelAngularSpeed: 32,
        longitudinalVelocity: 10, lateralVelocity: 0, dt: DT,
      });
    }
    return result;
  };
  const light = settledForce(2000);
  const heavy = settledForce(6000);
  const tire = new TireModel({ compound: 'sport', radius: 0.34 });
  assert.ok(heavy.forceLong > light.forceLong);
  assert.ok(heavy.forceLong / 6000 < light.forceLong / 2000 + 0.05);
  const combined = tire.computeForces({
    load: 4000, muLong: 1, muLat: 1, wheelAngularSpeed: 45,
    longitudinalVelocity: 10, lateralVelocity: -6, dt: DT,
  });
  assert.ok(Math.hypot(combined.forceLong, combined.forceLat) <= 4000 * 1.4);
});

test('heightfield sampling, normal, surface zones, raycast', () => {
  const terrain = new Heightfield({ width: 32, depth: 32, cellSize: 4, surface: 'grass' });
  terrain.fillFromFunction((x, z) => 0.02 * x + 0.01 * z);
  assert.ok(Math.abs(terrain.sampleHeight(10, 20) - 0.4) < 0.05);
  const normal = terrain.sampleNormal(0, 0);
  assert.ok(normal.y > 0.99 && normal.x < 0);
  terrain.addRectZone(-5, -5, 5, 5, 'ice', 2);
  assert.equal(terrain.sampleSurface(0, 0).name, 'ice');
  assert.equal(terrain.sampleSurface(40, 40).name, 'grass');
  const hit = terrain.raycastDown(new Vec3(0, 5, 0), 10);
  assert.ok(hit.hit && hit.distance > 4 && hit.distance < 6);
  const flat = new FlatGround(2, 'gravel');
  assert.equal(flat.sampleHeight(99, 99), 2);
  assert.equal(flat.sampleSurface(0, 0).name, 'gravel');
});

test('engine torque curve, gearbox ratios and auto shift data', () => {
  const engine = new Engine('v8');
  assert.ok(engine.torqueAt(4800) > engine.torqueAt(1200));
  assert.ok(engine.peakPower().kw > 250);
  const gearbox = new Gearbox('manual6');
  assert.ok(gearbox.totalRatio(1) > gearbox.totalRatio(6));
  assert.ok(gearbox.speedAtRpm(6000, 0.34, 6) > gearbox.speedAtRpm(6000, 0.34, 1));
  assert.ok(Math.abs(gearbox.rpmAtSpeed(gearbox.speedAtRpm(5000, 0.34, 3), 0.34, 3) - 5000) < 1);
});

test('differential split biases away from spinning wheel', () => {
  const open = differentialSplit(100, 10, 'open');
  assert.equal(open.left, 0.5);
  const lsd = differentialSplit(100, 10, 'lsd');
  assert.ok(lsd.left < 0.5 && lsd.right > 0.5);
  assert.ok(Math.abs(lsd.left + lsd.right - 1) < 1e-9);
  const locked = differentialSplit(100, 10, 'locked');
  assert.ok(locked.right > lsd.right);
});

test('ackermann steering gives inner wheel more angle', () => {
  const steering = new Steering({ wheelbase: 2.7, track: 1.55, maxAngle: 0.6 });
  steering.angle = 0.4;
  const angles = steering.ackermannAngles();
  assert.ok(angles.right > angles.left);
  assert.ok(angles.left > 0.25);
  steering.angle = -0.4;
  const leftTurn = steering.ackermannAngles();
  assert.ok(Math.abs(leftTurn.left) > Math.abs(leftTurn.right));
  assert.ok(steering.maxAngleAtSpeed(40) < steering.maxAngleAtSpeed(0));
});

test('aerodynamics drag grows quadratically, downforce presses down', () => {
  const aero = new Aerodynamics({ dragCoeff: 0.3, frontalArea: 2.2, downforceCoeffFront: 0.3, downforceCoeffRear: 0.4 });
  const ratio = aero.dragForceMagnitude(40) / aero.dragForceMagnitude(20);
  assert.ok(Math.abs(ratio - 4) < 1e-9);
  assert.ok(aero.downforceMagnitude(40) > aero.downforceMagnitude(20) * 3.9);
  assert.ok(aero.terminalSpeed(200000) > 55);
});

test('brake system ABS modulates locked wheel', () => {
  const brakes = new BrakeSystem({ abs: true });
  const wheel = {
    isFront: true, grounded: true, slipRatio: -0.7, angularSpeed: 0.5,
    absActive: false,
  };
  const modulated = brakes.torqueForWheel(wheel, 1, 0, DT);
  assert.ok(wheel.absActive);
  const noAbs = new BrakeSystem({ abs: false });
  const full = noAbs.torqueForWheel({ ...wheel, slipRatio: 0, angularSpeed: 50 }, 1, 0, DT);
  assert.ok(modulated < full * 0.5);
  assert.ok(brakes.stoppingDistance(27.8) > 35 && brakes.stoppingDistance(27.8) < 45);
});

test('collision sphere vs box, wall bounce and damage event', () => {
  const box = new BoxCollider(new Vec3(0, 0.5, 6), new Vec3(2, 0.5, 0.4));
  const hit = sphereVsBox(new Vec3(0, 0.5, 5.45), 0.35, box);
  assert.ok(hit && hit.penetration > 0 && hit.normal.z < 0);
  const world = new CollisionWorld();
  world.addBox(new Vec3(0, 0.5, 8), new Vec3(3, 0.6, 0.4), { id: 'barrier' });
  const vehicle = settledVehicle('sportsCoupe', { collisionWorld: world });
  drive(vehicle, { throttle: 1 }, 3);
  assert.ok(vehicle.position.z < 8.6);
  assert.ok(world.events.length > 0 || vehicle.events.length > 0);
});

test('vehicle settles on suspension with balanced loads', () => {
  const vehicle = settledVehicle('sedan');
  assert.ok(vehicle.groundedWheels >= 3);
  assert.ok(vehicle.position.y > 0.35 && vehicle.position.y < 0.75);
  const totalLoad = vehicle.wheels.reduce((sum, w) => sum + w.load, 0);
  assert.ok(Math.abs(totalLoad - vehicle.mass * 9.81) / (vehicle.mass * 9.81) < 0.18);
  assert.ok(vehicle.speed() < 0.6);
});

test('acceleration: sports coupe reaches speed, supercar faster', () => {
  const sports = measureAcceleration('sportsCoupe', 6);
  const supercar = measureAcceleration('supercar', 6);
  const hatch = measureAcceleration('hatchback', 6);
  assert.ok(sports.finalSpeedKmh > 80, `sports ${sports.finalSpeedKmh}`);
  assert.ok(supercar.finalSpeedKmh > sports.finalSpeedKmh);
  assert.ok(hatch.finalSpeedKmh > 45);
  assert.ok(sports.distance > 55);
  assert.ok(sports.gear >= 2);
});

test('braking from 100 km/h stops in plausible distance', () => {
  const result = measureBraking('sportsCoupe', 27.8);
  assert.ok(result.stoppingDistance > 28 && result.stoppingDistance < 65,
    `distance ${result.stoppingDistance}`);
  assert.ok(result.stoppingTime > 2 && result.stoppingTime < 5);
  assert.ok(result.finalSpeed < 0.6);
});

test('steering turns vehicle and generates lateral displacement', () => {
  const vehicle = settledVehicle('sportsCoupe');
  vehicle.body.velocity.set(0, 0, 16);
  for (const wheel of vehicle.wheels) wheel.angularSpeed = 16 / wheel.radius;
  const headingBefore = vehicle.heading();
  drive(vehicle, { throttle: 0.35, steer: 0.35 }, 2.5);
  assert.ok(Math.abs(vehicle.heading() - headingBefore) > 0.5);
  assert.ok(vehicle.position.x > 4);
  assert.ok(vehicle.speed() > 7);
  assert.ok(Math.abs(vehicle.orientation.roll()) < 0.45);
});

test('coasting loses energy monotonically-ish to drag and rolling', () => {
  const vehicle = settledVehicle('sedan');
  drive(vehicle, { throttle: 1 }, 4);
  const speedBefore = vehicle.speed();
  const energyBefore = vehicle.kineticEnergy();
  drive(vehicle, {}, 3);
  assert.ok(vehicle.speed() < speedBefore);
  assert.ok(vehicle.speed() > speedBefore * 0.55);
  assert.ok(vehicle.kineticEnergy() < energyBefore);
});

test('determinism: identical inputs give identical state hash', () => {
  const inputs = [];
  for (let i = 0; i < 480; i++) {
    inputs.push({
      throttle: i < 300 ? 0.9 : 0.2,
      steer: Math.sin(i / 55) * 0.4,
      brake: i > 420 ? 0.7 : 0,
    });
  }
  const result = verifyDeterminism(() => settledVehicle('rally'), inputs, DT);
  assert.ok(result.deterministic);
  assert.equal(result.first, result.second);
});

test('replay recording reproduces final state', () => {
  const vehicle = settledVehicle('sportsCoupe');
  const replay = new ReplayRecorder({ dt: DT });
  replay.begin(vehicle);
  for (let i = 0; i < 360; i++) {
    const input = { throttle: 0.85, steer: Math.sin(i / 70) * 0.3 };
    replay.record(input);
    vehicle.step(input, DT);
  }
  const expectedHash = vehicle.stateHash();
  const restored = settledVehicle('sportsCoupe');
  const serialized = ReplayRecorder.deserialize(replay.serialize());
  const played = playReplay(restored, serialized);
  assert.equal(played.finalHash, expectedHash);
  assert.ok(Math.abs(replay.duration() - 3) < 1e-9);
});

test('snapshot/restore returns vehicle to same trajectory', () => {
  const vehicle = settledVehicle('evSedan');
  drive(vehicle, { throttle: 1 }, 2);
  const snap = vehicle.snapshot();
  drive(vehicle, { throttle: 0.6, steer: 0.25 }, 1.5);
  const hashA = vehicle.stateHash();
  vehicle.restore(snap);
  drive(vehicle, { throttle: 0.6, steer: 0.25 }, 1.5);
  assert.equal(vehicle.stateHash(), hashA);
});

test('AI pure-pursuit follows oval racing line', () => {
  const line = makeOvalLine(90, 60, 64);
  const vehicle = settledVehicle('sportsCoupe', { position: [0, 1, 60], yaw: Math.PI / 2 });
  const driver = new PurePursuitDriver(line);
  let maxLateral = 0;
  for (let i = 0; i < 120 * 30; i++) {
    vehicle.step(driver.computeInput(vehicle), DT);
    if (i % 12 === 0) {
      maxLateral = Math.max(maxLateral, Math.abs(line.closestPoint(vehicle.position).lateralOffset));
    }
  }
  assert.ok(vehicle.distanceTravelled > 420, `dist ${vehicle.distanceTravelled}`);
  assert.ok(maxLateral < 7, `maxLat ${maxLateral}`);
  assert.ok(vehicle.speed() > 8);
});

test('lap timer sectors, best lap and formatting', () => {
  const timer = new LapTimer([
    new Checkpoint(new Vec3(0, 0, 0), 6),
    new Checkpoint(new Vec3(100, 0, 0), 6),
    new Checkpoint(new Vec3(100, 0, 100), 6),
    new Checkpoint(new Vec3(0, 0, 100), 6),
  ]);
  timer.update(new Vec3(0, 0, 0), 0);
  timer.update(new Vec3(100, 0, 0), 20);
  timer.update(new Vec3(100, 0, 100), 45);
  timer.update(new Vec3(0, 0, 100), 65);
  const events = timer.update(new Vec3(0, 0, 0), 88);
  assert.ok(events.some((e) => e.type === 'lapComplete' && Math.abs(e.lapTime - 88) < 1e-9));
  assert.equal(timer.bestLap, 88);
  assert.equal(timer.theoreticalBest(), 88);
  assert.equal(formatLapTime(88.123), '1:28.123');
});

test('telemetry, skid marks and particles collect data', () => {
  const vehicle = settledVehicle('sportsCoupe');
  const telemetry = new TelemetryRecorder({ sampleInterval: 0.05 });
  const skids = new SkidMarkSystem();
  const particles = new ParticleSystem();
  for (let i = 0; i < 120 * 5; i++) {
    vehicle.step({ throttle: 1, steer: i > 240 ? 0.42 : 0, handbrake: i > 420 ? 0.6 : 0 }, DT);
    telemetry.record(vehicle, DT);
    skids.update(vehicle, vehicle.time);
    particles.emitFromWheels(vehicle);
    particles.update(DT);
  }
  const summary = telemetry.summary();
  assert.ok(summary.samples > 60);
  assert.ok(summary.maxSpeedKmh > 35);
  assert.ok(telemetry.toCSV().split('\n').length > 60);
  assert.ok(skids.segments.length + particles.particles.length > 0);
});

test('all presets spawn, settle and drive forward', () => {
  for (const preset of listPresets()) {
    const vehicle = settledVehicle(preset);
    drive(vehicle, { throttle: 1 }, 2.5);
    assert.ok(vehicle.speed() > 2.5, `${preset} speed ${vehicle.speed()}`);
    assert.ok(vehicle.position.isFinite(), preset);
    assert.ok(vehicle.distanceTravelled > 3, preset);
  }
});

test('drivetrain layouts drive correct axles; reverse works', () => {
  const fwd = settledVehicle('hatchback');
  assert.ok(fwd.drivetrain.isDriven(fwd.wheels[0]));
  assert.ok(!fwd.drivetrain.isDriven(fwd.wheels[2]));
  const rwd = settledVehicle('sportsCoupe');
  assert.ok(!rwd.drivetrain.isDriven(rwd.wheels[0]));
  assert.ok(rwd.drivetrain.isDriven(rwd.wheels[2]));
  const awd = settledVehicle('rally');
  assert.ok(awd.wheels.every((w) => awd.drivetrain.isDriven(w)));
  const reversing = settledVehicle('sedan');
  reversing.step({ gear: -1 }, DT);
  drive(reversing, { throttle: 0.8 }, 2.5);
  assert.ok(reversing.forwardSpeed() < -1.5, `reverse ${reversing.forwardSpeed()}`);
});

test('low grip surface lengthens braking versus asphalt', () => {
  const onIce = settledVehicle('sportsCoupe', { terrain: new FlatGround(0, 'ice') });
  onIce.body.velocity.set(0, 0, 22);
  for (const wheel of onIce.wheels) wheel.angularSpeed = 22 / wheel.radius;
  const startIce = onIce.position.clone();
  drive(onIce, { brake: 1 }, 4);
  const iceDistance = onIce.position.distanceXZTo(startIce);
  const asphalt = measureBraking('sportsCoupe', 22);
  assert.ok(iceDistance > asphalt.stoppingDistance * 1.25,
    `ice ${iceDistance} asphalt ${asphalt.stoppingDistance}`);
});

test('world helper steps multiple vehicles', () => {
  const world = createWorld();
  const a = world.addVehicle('hatchback', { position: [-3, 1, 0] });
  const b = world.addVehicle('sportsCoupe', { position: [3, 1, 0] });
  a.settle(0.5); b.settle(0.5);
  for (let i = 0; i < 240; i++) world.step([{ throttle: 1 }, { throttle: 1 }], DT);
  assert.ok(a.speed() > 5 && b.speed() > 5);
  assert.ok(b.distanceTravelled > a.distanceTravelled);
});
