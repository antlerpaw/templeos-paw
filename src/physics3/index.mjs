export * from './vec.mjs';
export * from './quat.mjs';
export * from './rigid.mjs';
export * from './terrain.mjs';
export * from './tire.mjs';
export * from './suspension.mjs';
export * from './drivetrain.mjs';
export * from './aero.mjs';
export * from './collision.mjs';
export * from './presets.mjs';
export * from './vehicle.mjs';
export * from './ai.mjs';
export * from './telemetry.mjs';
import { Vehicle } from './vehicle.mjs';
import { FlatGround, Heightfield } from './terrain.mjs';
import { CollisionWorld } from './collision.mjs';
import { makeCircuitLine, PurePursuitDriver } from './ai.mjs';
import { Vec3 } from './vec.mjs';
export function createVehicle(preset = 'sportsCoupe', options = {}) {
  return new Vehicle({ preset, ...options });
}
export function createWorld(options = {}) {
  const terrain = options.terrain || new FlatGround(0, options.surface || 'asphalt');
  const collisionWorld = new CollisionWorld();
  const vehicles = [];
  return {
    terrain,
    collisionWorld,
    vehicles,
    time: 0,
    addVehicle(preset, vehicleOptions = {}) {
      const vehicle = new Vehicle({
        preset,
        terrain,
        collisionWorld,
        ...vehicleOptions,
      });
      vehicles.push(vehicle);
      return vehicle;
    },
    step(inputs, dt = 1 / 120) {
      vehicles.forEach((vehicle, i) => {
        const input = Array.isArray(inputs) ? inputs[i] : inputs;
        vehicle.step(input || {}, dt);
      });
      this.time += dt;
    },
  };
}
export function createDemoScene() {
  const terrain = new Heightfield({ width: 96, depth: 96, cellSize: 5, surface: 'grass' });
  terrain.addStripZone(-90, -70, 90, -70, 10, 'asphalt', 2);
  terrain.addStripZone(-90, 70, 90, 70, 10, 'asphalt', 2);
  terrain.addStripZone(-90, -70, -90, 70, 10, 'asphalt', 2);
  terrain.addStripZone(90, -70, 90, 70, 10, 'asphalt', 2);
  const world = createWorld({ terrain });
  const player = world.addVehicle('sportsCoupe', { position: [0, 1, -70], yaw: Math.PI / 2 });
  const line = makeCircuitLine();
  const aiVehicle = world.addVehicle('sedan', { position: [-12, 1, -70], yaw: Math.PI / 2 });
  const aiDriver = new PurePursuitDriver(line);
  world.collisionWorld.addBarrierRun(new Vec3(-100, 0, -84), new Vec3(100, 0, -84), 1, 0.4);
  return { world, player, aiVehicle, aiDriver, line };
}
export const PHYSICS3_VERSION = '1.0.0';
export const PHYSICS3_MODULES = [
  'vec', 'quat', 'rigid', 'terrain', 'tire', 'suspension',
  'drivetrain', 'aero', 'collision', 'presets', 'vehicle', 'ai', 'telemetry',
];
