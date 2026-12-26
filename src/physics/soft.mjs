import { V2, EPS } from './vec.mjs';
import { polygonSignedArea, polygonCentroid } from './shapes.mjs';

let nextParticleId = 1;

export class VerletParticle {
  constructor(position, options = {}) {
    this.id = options.id ?? nextParticleId++;
    this.position = position.clone();
    this.previous = position.clone();
    this.acceleration = new V2();
    this.mass = options.mass ?? 1;
    this.invMass = this.mass > 0 ? 1 / this.mass : 0;
    this.pinned = options.pinned ?? false;
    this.pinPosition = position.clone();
    this.radius = options.radius ?? 0.05;
    this.damping = options.damping ?? 0.01;
    this.friction = options.friction ?? 0.5;
  }
  velocity(dt) {
    if (dt <= EPS) return new V2();
    return this.position.sub(this.previous).scale(1 / dt);
  }
  setVelocity(velocity, dt) {
    this.previous = this.position.sub(velocity.scale(dt));
  }
  addForce(force) {
    if (this.pinned) return;
    this.acceleration.addScaledEq(force, this.invMass);
  }
  addAcceleration(accel) {
    if (this.pinned) return;
    this.acceleration.addEq(accel);
  }
  pin(position = null) {
    this.pinned = true;
    if (position) {
      this.pinPosition.copy(position);
      this.position.copy(position);
      this.previous.copy(position);
    } else {
      this.pinPosition.copy(this.position);
    }
  }
  unpin() {
    this.pinned = false;
  }
  integrate(dt, gravity) {
    if (this.pinned) {
      this.position.copy(this.pinPosition);
      this.previous.copy(this.pinPosition);
      this.acceleration.set(0, 0);
      return;
    }
    const velocity = this.position.sub(this.previous).scale(1 - this.damping);
    const next = this.position.add(velocity)
      .addScaled(gravity.add(this.acceleration), dt * dt);
    this.previous.copy(this.position);
    this.position.copy(next);
    this.acceleration.set(0, 0);
  }
  kineticEnergy(dt) {
    const v = this.velocity(dt);
    return 0.5 * this.mass * v.lengthSq();
  }
}

export class DistanceConstraint {
  constructor(a, b, options = {}) {
    this.a = a;
    this.b = b;
    this.restLength = options.restLength ?? a.position.distance(b.position);
    this.stiffness = options.stiffness ?? 1;
    this.tearStrain = options.tearStrain ?? Infinity;
    this.active = true;
    this.broken = false;
  }
  currentLength() {
    return this.a.position.distance(this.b.position);
  }
  strain() {
    if (this.restLength <= EPS) return 0;
    return Math.abs(this.currentLength() - this.restLength) / this.restLength;
  }
  solve() {
    if (!this.active || this.broken) return 0;
    const delta = this.b.position.sub(this.a.position);
    const length = Math.max(delta.length(), EPS);
    if (this.strain() > this.tearStrain) {
      this.broken = true;
      this.active = false;
      return length - this.restLength;
    }
    const difference = (length - this.restLength) / length;
    const invMassSum = this.a.invMass + this.b.invMass;
    if (invMassSum <= EPS) return 0;
    const correction = delta.scale(difference * this.stiffness);
    if (!this.a.pinned) {
      this.a.position.addEq(correction.scale(this.a.invMass / invMassSum));
    }
    if (!this.b.pinned) {
      this.b.position.subEq(correction.scale(this.b.invMass / invMassSum));
    }
    return length - this.restLength;
  }
}
export class BendingConstraint {
  constructor(a, b, c, options = {}) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.stiffness = options.stiffness ?? 0.2;
    this.restAngle = this.currentAngle();
  }
  currentAngle() {
    const ab = this.b.position.sub(this.a.position);
    const cb = this.b.position.sub(this.c.position);
    return Math.atan2(ab.cross(cb), ab.dot(cb));
  }
  solve() {
    const midpoint = this.a.position.add(this.c.position).scale(0.5);
    const delta = this.b.position.sub(midpoint);
    const invMassSum = this.a.invMass + this.c.invMass + 2 * this.b.invMass;
    if (invMassSum <= EPS) return 0;
    const correction = delta.scale(this.stiffness);
    if (!this.b.pinned) {
      this.b.position.subEq(correction.scale(2 * this.b.invMass / invMassSum));
    }
    if (!this.a.pinned) {
      this.a.position.addEq(correction.scale(this.a.invMass / invMassSum));
    }
    if (!this.c.pinned) {
      this.c.position.addEq(correction.scale(this.c.invMass / invMassSum));
    }
    return delta.length();
  }
}

export class Cloth {
  constructor(options = {}) {
    this.columns = options.columns ?? 10;
    this.rows = options.rows ?? 10;
    this.spacing = options.spacing ?? 0.2;
    this.origin = options.origin ? options.origin.clone() : new V2();
    this.particles = [];
    this.constraints = [];
    this.bendingConstraints = [];
    this.gravity = options.gravity ? options.gravity.clone() : new V2(0, -9.81);
    this.wind = options.wind ? options.wind.clone() : new V2();
    this.iterations = options.iterations ?? 5;
    this.time = 0;
    const mass = options.particleMass ?? 0.1;
    const tearStrain = options.tearStrain ?? Infinity;
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.columns; col++) {
        const position = this.origin.add(new V2(col * this.spacing, -row * this.spacing));
        const particle = new VerletParticle(position, {
          mass,
          damping: options.damping ?? 0.01,
          radius: options.particleRadius ?? 0.03,
        });
        this.particles.push(particle);
      }
    }
    const index = (col, row) => row * this.columns + col;
    const addConstraint = (a, b, stiffness = 1) => {
      this.constraints.push(new DistanceConstraint(a, b, { stiffness, tearStrain }));
    };
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.columns; col++) {
        const p = this.particles[index(col, row)];
        if (col + 1 < this.columns) addConstraint(p, this.particles[index(col + 1, row)], 1);
        if (row + 1 < this.rows) addConstraint(p, this.particles[index(col, row + 1)], 1);
        if (options.shear !== false && col + 1 < this.columns && row + 1 < this.rows) {
          addConstraint(p, this.particles[index(col + 1, row + 1)], 0.8);
          addConstraint(
            this.particles[index(col + 1, row)],
            this.particles[index(col, row + 1)],
            0.8,
          );
        }
        if (col + 2 < this.columns) {
          this.bendingConstraints.push(new BendingConstraint(
            p,
            this.particles[index(col + 1, row)],
            this.particles[index(col + 2, row)],
            { stiffness: options.bendingStiffness ?? 0.1 },
          ));
        }
        if (row + 2 < this.rows) {
          this.bendingConstraints.push(new BendingConstraint(
            p,
            this.particles[index(col, row + 1)],
            this.particles[index(col, row + 2)],
            { stiffness: options.bendingStiffness ?? 0.1 },
          ));
        }
      }
    }
    if (options.pinTopRow) this.pinRow(0);
    if (options.pinCorners) {
      this.particleAt(0, 0).pin();
      this.particleAt(this.columns - 1, 0).pin();
    }
  }
  particleAt(col, row) {
    return this.particles[row * this.columns + col];
  }
  pinRow(row) {
    for (let col = 0; col < this.columns; col++) this.particleAt(col, row).pin();
  }
  pinColumn(col) {
    for (let row = 0; row < this.rows; row++) this.particleAt(col, row).pin();
  }
  setWind(wind) {
    this.wind.copy(wind);
  }
  applyWind() {
    if (this.wind.lengthSq() < EPS) return;
    for (let row = 0; row < this.rows - 1; row++) {
      for (let col = 0; col < this.columns - 1; col++) {
        const a = this.particleAt(col, row);
        const b = this.particleAt(col + 1, row);
        const c = this.particleAt(col, row + 1);
        const edge1 = b.position.sub(a.position);
        const edge2 = c.position.sub(a.position);
        const normal = new V2(edge1.y - edge2.y, edge2.x - edge1.x);
        const area = Math.abs(edge1.cross(edge2)) / 2;
        const force = this.wind.scale(Math.abs(normal.normalized().dot(this.wind.normalized())) * area);
        a.addForce(force.scale(1 / 3));
        b.addForce(force.scale(1 / 3));
        c.addForce(force.scale(1 / 3));
      }
    }
  }
  collideGround(y, friction = 0.5) {
    for (const particle of this.particles) {
      if (particle.pinned) continue;
      if (particle.position.y < y + particle.radius) {
        particle.position.y = y + particle.radius;
        const vx = particle.position.x - particle.previous.x;
        particle.previous.x = particle.position.x - vx * (1 - friction);
        particle.previous.y = particle.position.y;
      }
    }
  }
  collideCircle(center, radius) {
    for (const particle of this.particles) {
      if (particle.pinned) continue;
      const delta = particle.position.sub(center);
      const dist = delta.length();
      const minDist = radius + particle.radius;
      if (dist < minDist) {
        const normal = dist < EPS ? new V2(0, 1) : delta.scale(1 / dist);
        particle.position.copy(center.addScaled(normal, minDist));
      }
    }
  }
  collideAABB(box) {
    for (const particle of this.particles) {
      if (particle.pinned) continue;
      if (!box.expand(particle.radius).containsPoint(particle.position)) continue;
      const distances = [
        { value: particle.position.x - box.min.x, axis: 'x', target: box.min.x - particle.radius },
        { value: box.max.x - particle.position.x, axis: 'x', target: box.max.x + particle.radius },
        { value: particle.position.y - box.min.y, axis: 'y', target: box.min.y - particle.radius },
        { value: box.max.y - particle.position.y, axis: 'y', target: box.max.y + particle.radius },
      ];
      distances.sort((a, b) => a.value - b.value);
      particle.position[distances[0].axis] = distances[0].target;
    }
  }
  step(dt, colliders = []) {
    this.applyWind();
    for (const particle of this.particles) particle.integrate(dt, this.gravity);
    for (let iteration = 0; iteration < this.iterations; iteration++) {
      for (const constraint of this.constraints) constraint.solve();
      for (const constraint of this.bendingConstraints) constraint.solve();
      for (const collider of colliders) {
        if (collider.type === 'ground') this.collideGround(collider.y, collider.friction);
        else if (collider.type === 'circle') this.collideCircle(collider.center, collider.radius);
        else if (collider.type === 'aabb') this.collideAABB(collider.box);
      }
    }
    this.constraints = this.constraints.filter((constraint) => !constraint.broken);
    this.time += dt;
  }
  centerOfMass() {
    let mass = 0;
    const out = new V2();
    for (const particle of this.particles) {
      mass += particle.mass;
      out.addScaledEq(particle.position, particle.mass);
    }
    return mass > EPS ? out.scale(1 / mass) : out;
  }
  kineticEnergy(dt) {
    return this.particles.reduce((sum, p) => sum + p.kineticEnergy(dt), 0);
  }
  averageStrain() {
    if (!this.constraints.length) return 0;
    return this.constraints.reduce((sum, c) => sum + c.strain(), 0) / this.constraints.length;
  }
  maxStrain() {
    return this.constraints.reduce((max, c) => Math.max(max, c.strain()), 0);
  }
  bounds() {
    let minX = Infinity; let minY = Infinity;
    let maxX = -Infinity; let maxY = -Infinity;
    for (const p of this.particles) {
      minX = Math.min(minX, p.position.x);
      minY = Math.min(minY, p.position.y);
      maxX = Math.max(maxX, p.position.x);
      maxY = Math.max(maxY, p.position.y);
    }
    return { min: new V2(minX, minY), max: new V2(maxX, maxY) };
  }
}

export class Rope {
  constructor(start, end, segments = 10, options = {}) {
    this.particles = [];
    this.constraints = [];
    this.gravity = options.gravity ? options.gravity.clone() : new V2(0, -9.81);
    this.iterations = options.iterations ?? 10;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const position = start.lerp(end, t);
      if (options.sag) position.y -= Math.sin(t * Math.PI) * options.sag;
      this.particles.push(new VerletParticle(position, {
        mass: options.particleMass ?? 0.1,
        damping: options.damping ?? 0.01,
      }));
    }
    for (let i = 0; i < segments; i++) {
      this.constraints.push(new DistanceConstraint(
        this.particles[i],
        this.particles[i + 1],
        { stiffness: options.stiffness ?? 1 },
      ));
    }
    if (options.pinStart !== false) this.particles[0].pin();
    if (options.pinEnd) this.particles[segments].pin();
  }
  totalLength() {
    return this.constraints.reduce((sum, c) => sum + c.currentLength(), 0);
  }
  restLength() {
    return this.constraints.reduce((sum, c) => sum + c.restLength, 0);
  }
  step(dt, groundY = null) {
    for (const particle of this.particles) particle.integrate(dt, this.gravity);
    for (let i = 0; i < this.iterations; i++) {
      for (const constraint of this.constraints) constraint.solve();
      if (groundY != null) {
        for (const particle of this.particles) {
          if (!particle.pinned && particle.position.y < groundY + particle.radius) {
            particle.position.y = groundY + particle.radius;
          }
        }
      }
    }
  }
  attachBody(body, particleIndex = this.particles.length - 1) {
    const particle = this.particles[particleIndex];
    particle.position.copy(body.position);
    particle.previous.copy(body.position.sub(body.velocity.scale(1 / 60)));
    return particle;
  }
}

export class PressureSoftBody {
  constructor(center, radius, segments = 16, options = {}) {
    this.particles = [];
    this.constraints = [];
    this.gravity = options.gravity ? options.gravity.clone() : new V2(0, -9.81);
    this.pressure = options.pressure ?? 10;
    this.iterations = options.iterations ?? 8;
    this.restArea = Math.PI * radius * radius;
    for (let i = 0; i < segments; i++) {
      const angle = i * Math.PI * 2 / segments;
      const position = center.add(V2.fromAngle(angle, radius));
      this.particles.push(new VerletParticle(position, {
        mass: options.particleMass ?? 0.2,
        damping: options.damping ?? 0.02,
        radius: options.particleRadius ?? 0.05,
      }));
    }
    for (let i = 0; i < segments; i++) {
      const a = this.particles[i];
      const b = this.particles[(i + 1) % segments];
      this.constraints.push(new DistanceConstraint(a, b, { stiffness: options.stiffness ?? 0.8 }));
      const opposite = this.particles[(i + Math.floor(segments / 2)) % segments];
      if (i < segments / 2) {
        this.constraints.push(new DistanceConstraint(a, opposite, { stiffness: 0.05 }));
      }
    }
  }
  area() {
    return Math.abs(polygonSignedArea(this.particles.map((p) => p.position)));
  }
  centroid() {
    return polygonCentroid(this.particles.map((p) => p.position));
  }
  applyPressure() {
    const area = Math.max(this.area(), EPS);
    const centroid = this.centroid();
    const pressureForce = this.pressure * (this.restArea / area);
    for (let i = 0; i < this.particles.length; i++) {
      const a = this.particles[i];
      const b = this.particles[(i + 1) % this.particles.length];
      const edge = b.position.sub(a.position);
      const normal = new V2(edge.y, -edge.x).normalized();
      const outward = a.position.add(b.position).scale(0.5).sub(centroid);
      const direction = normal.dot(outward) >= 0 ? normal : normal.neg();
      const force = direction.scale(pressureForce * edge.length() / this.particles.length);
      a.addForce(force.scale(0.5));
      b.addForce(force.scale(0.5));
    }
  }
  step(dt, groundY = null) {
    this.applyPressure();
    for (const particle of this.particles) particle.integrate(dt, this.gravity);
    for (let i = 0; i < this.iterations; i++) {
      for (const constraint of this.constraints) constraint.solve();
      if (groundY != null) {
        for (const particle of this.particles) {
          if (particle.position.y < groundY + particle.radius) {
            particle.position.y = groundY + particle.radius;
            particle.previous.y = particle.position.y;
          }
        }
      }
    }
  }
  kineticEnergy(dt) {
    return this.particles.reduce((sum, p) => sum + p.kineticEnergy(dt), 0);
  }
}

export class VerletWorld {
  constructor(options = {}) {
    this.particles = [];
    this.constraints = [];
    this.gravity = options.gravity ? options.gravity.clone() : new V2(0, -9.81);
    this.iterations = options.iterations ?? 8;
    this.groundY = options.groundY ?? null;
  }
  addParticle(particle) {
    this.particles.push(particle);
    return particle;
  }
  addConstraint(constraint) {
    this.constraints.push(constraint);
    return constraint;
  }
  link(a, b, options = {}) {
    return this.addConstraint(new DistanceConstraint(a, b, options));
  }
  step(dt) {
    for (const particle of this.particles) particle.integrate(dt, this.gravity);
    for (let i = 0; i < this.iterations; i++) {
      for (const constraint of this.constraints) constraint.solve();
      this.collideParticles();
      if (this.groundY != null) this.collideGround(this.groundY);
    }
  }
  collideGround(y) {
    for (const particle of this.particles) {
      if (!particle.pinned && particle.position.y < y + particle.radius) {
        particle.position.y = y + particle.radius;
      }
    }
  }
  collideParticles() {
    for (let i = 0; i < this.particles.length; i++) {
      for (let j = i + 1; j < this.particles.length; j++) {
        const a = this.particles[i];
        const b = this.particles[j];
        const delta = b.position.sub(a.position);
        const dist = delta.length();
        const minDist = a.radius + b.radius;
        if (dist >= minDist || dist < EPS) continue;
        const correction = delta.scale((minDist - dist) / dist / 2);
        if (!a.pinned) a.position.subEq(correction);
        if (!b.pinned) b.position.addEq(correction);
      }
    }
  }
  totalMomentum(dt) {
    const out = new V2();
    for (const particle of this.particles) {
      out.addScaledEq(particle.velocity(dt), particle.mass);
    }
    return out;
  }
  clampParticleSpeed(maxSpeed, dt) {
    for (const particle of this.particles) {
      const velocity = particle.velocity(dt);
      if (velocity.length() > maxSpeed) {
        particle.setVelocity(velocity.clampLength(maxSpeed), dt);
      }
    }
  }
}
