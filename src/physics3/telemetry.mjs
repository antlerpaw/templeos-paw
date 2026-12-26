import { Vec3, clamp, lerp } from './vec.mjs';
export class TelemetryRecorder {
  constructor(options = {}) {
    this.sampleInterval = options.sampleInterval ?? 0.05;
    this.maxSamples = options.maxSamples ?? 20000;
    this.samples = [];
    this.accumulator = 0;
  }
  record(vehicle, dt, force = false) {
    this.accumulator += dt;
    if (!force && this.accumulator < this.sampleInterval) return null;
    this.accumulator = 0;
    const sample = vehicle.telemetry();
    sample.position = sample.position.toArray();
    sample.velocity = sample.velocity.toArray();
    this.samples.push(sample);
    if (this.samples.length > this.maxSamples) this.samples.shift();
    return sample;
  }
  clear() { this.samples.length = 0; }
  summary() {
    if (this.samples.length === 0) return null;
    let maxSpeed = 0;
    let maxRpm = 0;
    let sumSpeed = 0;
    let maxLatAccel = 0;
    let prev = null;
    for (const sample of this.samples) {
      maxSpeed = Math.max(maxSpeed, sample.speed);
      maxRpm = Math.max(maxRpm, sample.rpm);
      sumSpeed += sample.speed;
      if (prev) {
        const dt = sample.time - prev.time;
        if (dt > 0) {
          const dvx = sample.velocity[0] - prev.velocity[0];
          const dvz = sample.velocity[2] - prev.velocity[2];
          const accel = Math.hypot(dvx, dvz) / dt;
          maxLatAccel = Math.max(maxLatAccel, accel);
        }
      }
      prev = sample;
    }
    return {
      samples: this.samples.length,
      duration: this.samples[this.samples.length - 1].time - this.samples[0].time,
      maxSpeedKmh: maxSpeed * 3.6,
      avgSpeedKmh: sumSpeed / this.samples.length * 3.6,
      maxRpm,
      maxAccelG: maxLatAccel / 9.81,
    };
  }
  channel(name) {
    return this.samples.map((s) => s[name]);
  }
  toCSV() {
    const header = 'time,x,y,z,speedKmh,rpm,gear,throttle,brake,steer';
    const rows = this.samples.map((s) => [
      s.time.toFixed(3), s.position[0].toFixed(3), s.position[1].toFixed(3),
      s.position[2].toFixed(3), s.speedKmh.toFixed(2), Math.round(s.rpm),
      s.gear, s.throttle.toFixed(3), s.brake.toFixed(3), s.steer.toFixed(3),
    ].join(','));
    return [header, ...rows].join('\n');
  }
}
export class Checkpoint {
  constructor(position, radius = 9, name = '') {
    this.position = Array.isArray(position) ? Vec3.fromArray(position) : position.clone();
    this.radius = radius;
    this.name = name;
  }
  contains(point) {
    return point.distanceXZTo(this.position) <= this.radius;
  }
}
export class LapTimer {
  constructor(checkpoints, options = {}) {
    this.checkpoints = checkpoints.map((cp, i) => (
      cp instanceof Checkpoint ? cp : new Checkpoint(cp.position || cp, cp.radius, cp.name || `sector${i}`)
    ));
    this.sectorCount = options.sectorCount ?? Math.max(1, this.checkpoints.length);
    this.currentCheckpoint = 0;
    this.lap = 0;
    this.lapStartTime = null;
    this.lastCheckpointTime = null;
    this.sectorTimes = [];
    this.currentSectors = [];
    this.lapTimes = [];
    this.bestLap = null;
    this.bestSectors = new Array(this.sectorCount).fill(null);
    this.started = false;
    this.invalidLap = false;
  }
  reset() {
    this.currentCheckpoint = 0;
    this.lap = 0;
    this.lapStartTime = null;
    this.lastCheckpointTime = null;
    this.currentSectors = [];
    this.lapTimes = [];
    this.bestLap = null;
    this.bestSectors.fill(null);
    this.started = false;
    this.invalidLap = false;
  }
  update(position, time) {
    if (this.checkpoints.length === 0) return null;
    const target = this.checkpoints[this.currentCheckpoint];
    if (!target.contains(position)) return null;
    const events = [];
    if (!this.started) {
      this.started = true;
      this.lapStartTime = time;
      this.lastCheckpointTime = time;
      this.currentCheckpoint = (this.currentCheckpoint + 1) % this.checkpoints.length;
      events.push({ type: 'lapStart', lap: this.lap + 1, time });
      return events;
    }
    const sectorTime = time - this.lastCheckpointTime;
    this.currentSectors.push(sectorTime);
    this.lastCheckpointTime = time;
    const sectorIndex = this.currentSectors.length - 1;
    if (sectorIndex < this.bestSectors.length) {
      if (this.bestSectors[sectorIndex] === null || sectorTime < this.bestSectors[sectorIndex]) {
        this.bestSectors[sectorIndex] = sectorTime;
      }
    }
    events.push({
      type: 'sector', lap: this.lap + 1, sector: sectorIndex + 1,
      sectorTime, time,
    });
    const hitStartFinish = this.currentCheckpoint === 0;
    this.currentCheckpoint = (this.currentCheckpoint + 1) % this.checkpoints.length;
    if (hitStartFinish && this.currentSectors.length >= this.checkpoints.length) {
      const lapTime = time - this.lapStartTime;
      this.lap++;
      this.lapTimes.push(lapTime);
      this.sectorTimes.push(this.currentSectors.slice());
      if (!this.invalidLap && (this.bestLap === null || lapTime < this.bestLap)) {
        this.bestLap = lapTime;
      }
      events.push({
        type: 'lapComplete', lap: this.lap, lapTime,
        sectors: this.currentSectors.slice(), invalid: this.invalidLap, time,
      });
      this.currentSectors = [];
      this.lapStartTime = time;
      this.invalidLap = false;
    }
    return events;
  }
  invalidateLap() { this.invalidLap = true; }
  currentLapTime(time) {
    if (!this.started || this.lapStartTime === null) return 0;
    return time - this.lapStartTime;
  }
  theoreticalBest() {
    if (this.bestSectors.some((s) => s === null)) return null;
    return this.bestSectors.reduce((a, b) => a + b, 0);
  }
  deltaToBest(time) {
    if (this.bestLap === null) return null;
    return this.currentLapTime(time) - this.bestLap;
  }
}
export function formatLapTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--.---';
  const minutes = Math.floor(seconds / 60);
  const secs = seconds - minutes * 60;
  const secText = secs.toFixed(3).padStart(6, '0');
  return `${minutes}:${secText}`;
}
export class SkidMarkSystem {
  constructor(options = {}) {
    this.maxSegments = options.maxSegments ?? 4000;
    this.segments = [];
    this.lastPoints = new Map();
    this.slipThreshold = options.slipThreshold ?? 0.22;
    this.minSpeed = options.minSpeed ?? 4;
  }
  update(vehicle, time) {
    for (const wheel of vehicle.wheels) {
      const sliding = wheel.grounded
        && vehicle.speed() > this.minSpeed
        && (Math.abs(wheel.slipRatio) > this.slipThreshold
          || Math.abs(wheel.slipAngle) > 0.2
          || wheel.isLocked());
      const point = wheel.contactPoint.clone();
      point.y += 0.02;
      if (sliding) {
        const last = this.lastPoints.get(wheel.name);
        if (last && last.distanceXZTo(point) > 0.25) {
          const intensity = clamp(
            Math.abs(wheel.slipRatio) + Math.abs(wheel.slipAngle), 0, 1.4,
          ) / 1.4;
          this.segments.push({
            from: last.clone(), to: point.clone(),
            width: wheel.width, intensity,
            surface: wheel.surface ? wheel.surface.name : 'asphalt',
            time, wheel: wheel.name,
          });
          if (this.segments.length > this.maxSegments) this.segments.shift();
        }
        this.lastPoints.set(wheel.name, point);
      } else {
        this.lastPoints.delete(wheel.name);
      }
    }
  }
  clear() {
    this.segments.length = 0;
    this.lastPoints.clear();
  }
  fadeOlderThan(time, maxAge) {
    this.segments = this.segments.filter((s) => time - s.time <= maxAge);
  }
}
export class ParticleSystem {
  constructor(options = {}) {
    this.maxParticles = options.maxParticles ?? 2000;
    this.particles = [];
    this.gravity = options.gravity ?? -9.81;
  }
  emit(position, velocity, options = {}) {
    const count = options.count ?? 1;
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.maxParticles) this.particles.shift();
      const spread = options.spread ?? 0.6;
      const jitter = new Vec3(
        (hash01(this.particles.length * 3 + i) - 0.5) * spread,
        hash01(this.particles.length * 5 + i + 7) * spread * 0.7,
        (hash01(this.particles.length * 7 + i + 13) - 0.5) * spread,
      );
      this.particles.push({
        position: position.clone(),
        velocity: velocity.clone().add(jitter),
        life: 0,
        maxLife: options.maxLife ?? 0.9,
        size: options.size ?? 0.22,
        kind: options.kind || 'smoke',
        opacity: options.opacity ?? 0.55,
      });
    }
  }
  emitFromWheels(vehicle) {
    for (const wheel of vehicle.wheels) {
      if (!wheel.grounded) continue;
      const slip = Math.abs(wheel.slipRatio) + Math.abs(wheel.slipAngle);
      const surface = wheel.surface;
      if (slip > 0.35 && vehicle.speed() > 5) {
        const back = vehicle.body.forward().negate().scale(2.2);
        const up = new Vec3(0, 1.1, 0);
        this.emit(wheel.contactPoint, back.add(up), {
          count: slip > 0.7 ? 3 : 1,
          kind: surface && surface.spray > 0.5 ? 'spray' : 'smoke',
          size: 0.3,
          maxLife: 1.1,
        });
      } else if (surface && surface.spray > 0.65 && vehicle.speed() > 14) {
        const back = vehicle.body.forward().negate().scale(3.5);
        this.emit(wheel.contactPoint, back.add(new Vec3(0, 1.8, 0)), {
          count: 1, kind: 'spray', size: 0.18, maxLife: 0.7, opacity: 0.35,
        });
      }
    }
  }
  update(dt) {
    for (const particle of this.particles) {
      particle.life += dt;
      particle.velocity.y += this.gravity * dt * (particle.kind === 'smoke' ? -0.12 : 0.55);
      particle.velocity.scaleInPlace(Math.max(0, 1 - dt * 1.4));
      particle.position.addScaledInPlace(particle.velocity, dt);
      particle.size += dt * (particle.kind === 'smoke' ? 0.55 : 0.12);
    }
    this.particles = this.particles.filter((p) => p.life < p.maxLife);
  }
  clear() { this.particles.length = 0; }
  countByKind() {
    const counts = {};
    for (const particle of this.particles) {
      counts[particle.kind] = (counts[particle.kind] || 0) + 1;
    }
    return counts;
  }
}
function hash01(n) {
  let x = Math.imul(n + 1, 2654435761) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 1274126177) >>> 0;
  return (x >>> 0) / 4294967296;
}
export class ReplayRecorder {
  constructor(options = {}) {
    this.dt = options.dt ?? 1 / 120;
    this.frames = [];
    this.initialSnapshot = null;
    this.preset = options.preset || null;
    this.seed = options.seed ?? 1;
  }
  begin(vehicle) {
    this.initialSnapshot = vehicle.snapshot();
    this.frames = [];
    this.preset = vehicle.presetName;
  }
  record(input) {
    this.frames.push({
      throttle: input.throttle ?? 0,
      brake: input.brake ?? 0,
      steer: input.steer ?? 0,
      handbrake: input.handbrake ?? 0,
      gear: input.gear ?? null,
      shiftUp: Boolean(input.shiftUp),
      shiftDown: Boolean(input.shiftDown),
    });
  }
  duration() { return this.frames.length * this.dt; }
  serialize() {
    return JSON.stringify({
      dt: this.dt,
      preset: this.preset,
      seed: this.seed,
      initialSnapshot: this.initialSnapshot,
      frames: this.frames,
    });
  }
  static deserialize(json) {
    const data = typeof json === 'string' ? JSON.parse(json) : json;
    const replay = new ReplayRecorder({ dt: data.dt, preset: data.preset, seed: data.seed });
    replay.initialSnapshot = data.initialSnapshot;
    replay.frames = data.frames;
    return replay;
  }
}
export function playReplay(vehicle, replay) {
  if (replay.initialSnapshot) vehicle.restore(replay.initialSnapshot);
  const hashes = [];
  for (let i = 0; i < replay.frames.length; i++) {
    vehicle.step(replay.frames[i], replay.dt);
    if (i % 60 === 0) hashes.push(vehicle.stateHash());
  }
  hashes.push(vehicle.stateHash());
  return { hashes, finalHash: vehicle.stateHash(), frames: replay.frames.length };
}
export function verifyDeterminism(createVehicle, inputs, dt = 1 / 120) {
  const runOnce = () => {
    const vehicle = createVehicle();
    for (const input of inputs) vehicle.step(input, dt);
    return vehicle.stateHash();
  };
  const first = runOnce();
  const second = runOnce();
  return { deterministic: first === second, first, second };
}
export function interpolateSnapshots(a, b, t) {
  const position = a.body.position.map((v, i) => lerp(v, b.body.position[i], t));
  const velocity = a.body.velocity.map((v, i) => lerp(v, b.body.velocity[i], t));
  return { position, velocity, time: lerp(a.time, b.time, t) };
}
export class GhostRecorder {
  constructor(interval = 0.1) {
    this.interval = interval;
    this.frames = [];
    this.accumulator = 0;
  }
  record(vehicle, dt) {
    this.accumulator += dt;
    if (this.accumulator < this.interval) return;
    this.accumulator = 0;
    this.frames.push({
      time: vehicle.time,
      position: vehicle.position.toArray(),
      heading: vehicle.heading(),
      speed: vehicle.speed(),
    });
  }
  sampleAt(time) {
    if (this.frames.length === 0) return null;
    if (time <= this.frames[0].time) return this.frames[0];
    const last = this.frames[this.frames.length - 1];
    if (time >= last.time) return last;
    for (let i = 1; i < this.frames.length; i++) {
      if (this.frames[i].time >= time) {
        const a = this.frames[i - 1];
        const b = this.frames[i];
        const t = (time - a.time) / Math.max(1e-9, b.time - a.time);
        return {
          time,
          position: a.position.map((v, j) => lerp(v, b.position[j], t)),
          heading: lerp(a.heading, b.heading, t),
          speed: lerp(a.speed, b.speed, t),
        };
      }
    }
    return last;
  }
  clear() { this.frames.length = 0; }
}
