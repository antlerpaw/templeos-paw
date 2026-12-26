// rigid.mjs - rigid body state + two-way coupling to soft particles
import { AttachmentConstraint } from './constraints.mjs';
import { inertiaBox, inertiaSphere, inverse, multiplyVec, quaternionToMat } from './mat3.mjs';
import { addScaled, clone, cross, dot, length, normalize, scale, sub } from './vec3.mjs';
export function quatIdentity() { return [0, 0, 0, 1]; }
export function quatNormalize(q) {
  const len = Math.sqrt(q[0] ** 2 + q[1] ** 2 + q[2] ** 2 + q[3] ** 2) || 1;
  return q.map((value) => value / len);
}
export function quatMultiply(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatFromAxisAngle(axis, angle) {
  const n = normalize([0, 0, 0], axis);
  const half = angle / 2;
  const s = Math.sin(half);
  return quatNormalize([n[0] * s, n[1] * s, n[2] * s, Math.cos(half)]);
}
export function quatRotate(q, v) {
  const [x, y, z, w] = q;
  const uv = cross([0, 0, 0], [x, y, z], v);
  const uuv = cross([0, 0, 0], [x, y, z], uv);
  return [
    v[0] + 2 * (w * uv[0] + uuv[0]),
    v[1] + 2 * (w * uv[1] + uuv[1]),
    v[2] + 2 * (w * uv[2] + uuv[2]),
  ];
}
export function quatIntegrate(q, angularVelocity, dt) {
  const omega = [angularVelocity[0], angularVelocity[1], angularVelocity[2], 0];
  const derivative = quatMultiply(omega, q).map((value) => 0.5 * value);
  return quatNormalize(q.map((value, i) => value + derivative[i] * dt));
}
export class RigidBody {
  constructor(options = {}) {
    this.position = clone(options.position ?? [0, 1, 0]);
    this.velocity = clone(options.velocity ?? [0, 0, 0]);
    this.orientation = quatNormalize(options.orientation ?? quatIdentity());
    this.angularVelocity = clone(options.angularVelocity ?? [0, 0, 0]);
    this.mass = options.mass ?? 1;
    this.invMass = options.kinematic ? 0 : 1 / this.mass;
    this.kinematic = options.kinematic ?? false;
    this.inertiaBody = options.inertiaBody
      ?? (options.size
        ? inertiaBox(this.mass, options.size)
        : inertiaSphere(this.mass, options.radius ?? 0.5));
    this.invInertiaBody = inverse(this.inertiaBody);
    this.force = [0, 0, 0];
    this.torque = [0, 0, 0];
    this.gravityScale = options.gravityScale ?? 1;
    this.linearDamping = options.linearDamping ?? 0.01;
    this.angularDamping = options.angularDamping ?? 0.05;
    this.radius = options.radius ?? 0.5;
    this.size = options.size ?? null;
  }
  rotationMatrix() { return quaternionToMat(this.orientation); }
  invInertiaWorld() {
    const rotation = this.rotationMatrix();
    const rotationT = [rotation[0], rotation[3], rotation[6],
      rotation[1], rotation[4], rotation[7], rotation[2], rotation[5], rotation[8]];
    // R * I^-1 * R^T
    const tmp = new Array(9).fill(0);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        tmp[3 * r + c] = rotation[3 * r] * this.invInertiaBody[c]
          + rotation[3 * r + 1] * this.invInertiaBody[3 + c]
          + rotation[3 * r + 2] * this.invInertiaBody[6 + c];
      }
    }
    const out = new Array(9).fill(0);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out[3 * r + c] = tmp[3 * r] * rotationT[c]
          + tmp[3 * r + 1] * rotationT[3 + c]
          + tmp[3 * r + 2] * rotationT[6 + c];
      }
    }
    return out;
  }
  worldPoint(localPoint) {
    const rotated = quatRotate(this.orientation, localPoint);
    return [
      this.position[0] + rotated[0],
      this.position[1] + rotated[1],
      this.position[2] + rotated[2],
    ];
  }
  localPoint(worldPoint) {
    const inverseQuat = [-this.orientation[0], -this.orientation[1],
      -this.orientation[2], this.orientation[3]];
    return quatRotate(inverseQuat, sub([0, 0, 0], worldPoint, this.position));
  }
  pointVelocity(worldPoint) {
    const r = sub([0, 0, 0], worldPoint, this.position);
    const rotational = cross([0, 0, 0], this.angularVelocity, r);
    return [
      this.velocity[0] + rotational[0],
      this.velocity[1] + rotational[1],
      this.velocity[2] + rotational[2],
    ];
  }
  applyForce(force, worldPoint = null) {
    this.force[0] += force[0]; this.force[1] += force[1]; this.force[2] += force[2];
    if (worldPoint) {
      const r = sub([0, 0, 0], worldPoint, this.position);
      const torque = cross([0, 0, 0], r, force);
      this.torque[0] += torque[0]; this.torque[1] += torque[1]; this.torque[2] += torque[2];
    }
  }
  applyImpulse(impulse, worldPoint = null) {
    if (this.invMass === 0) return;
    this.velocity[0] += impulse[0] * this.invMass;
    this.velocity[1] += impulse[1] * this.invMass;
    this.velocity[2] += impulse[2] * this.invMass;
    if (worldPoint) {
      const r = sub([0, 0, 0], worldPoint, this.position);
      const angularImpulse = cross([0, 0, 0], r, impulse);
      const deltaOmega = multiplyVec(this.invInertiaWorld(), angularImpulse);
      this.angularVelocity[0] += deltaOmega[0];
      this.angularVelocity[1] += deltaOmega[1];
      this.angularVelocity[2] += deltaOmega[2];
    }
  }
  kineticEnergy() {
    const linear = 0.5 * this.mass * dot(this.velocity, this.velocity);
    const inertiaWorld = multiplyVec(
      // approximate with body inertia in world frame via rotation of omega
      this.inertiaBody, this.angularVelocity,
    );
    const angular = 0.5 * dot(this.angularVelocity, inertiaWorld);
    return linear + angular;
  }
  momentum() { return scale([0, 0, 0], this.velocity, this.mass); }
  integrate(dt, gravity = [0, -9.81, 0]) {
    if (!this.kinematic && this.invMass > 0) {
      this.velocity[0] += (gravity[0] * this.gravityScale + this.force[0] * this.invMass) * dt;
      this.velocity[1] += (gravity[1] * this.gravityScale + this.force[1] * this.invMass) * dt;
      this.velocity[2] += (gravity[2] * this.gravityScale + this.force[2] * this.invMass) * dt;
      const angularAccel = multiplyVec(this.invInertiaWorld(), this.torque);
      this.angularVelocity[0] += angularAccel[0] * dt;
      this.angularVelocity[1] += angularAccel[1] * dt;
      this.angularVelocity[2] += angularAccel[2] * dt;
    }
    const linearKeep = Math.max(0, 1 - this.linearDamping * dt);
    const angularKeep = Math.max(0, 1 - this.angularDamping * dt);
    scale(this.velocity, this.velocity, linearKeep);
    scale(this.angularVelocity, this.angularVelocity, angularKeep);
    addScaled(this.position, this.position, this.velocity, dt);
    this.orientation = quatIntegrate(this.orientation, this.angularVelocity, dt);
    this.force = [0, 0, 0];
    this.torque = [0, 0, 0];
  }
  collideGround(height = 0, friction = 0.5) {
    const lowest = this.position[1] - this.radius;
    if (lowest >= height) return 0;
    const penetration = height - lowest;
    this.position[1] += penetration;
    if (this.velocity[1] < 0) this.velocity[1] = 0;
    this.velocity[0] *= Math.max(0, 1 - friction);
    this.velocity[2] *= Math.max(0, 1 - friction);
    scale(this.angularVelocity, this.angularVelocity, Math.max(0, 1 - friction));
    return penetration;
  }
}
export function coupleParticleToRigid(particle, rigidBody, localPoint, options = {}) {
  const couplingStrength = options.couplingStrength ?? 1;
  const constraint = new AttachmentConstraint(
    particle,
    () => rigidBody.worldPoint(localPoint),
    {
      compliance: options.compliance ?? 0,
      rest: options.rest ?? 0,
      onCorrection: (correction, attachedParticle, dt) => {
        if (rigidBody.invMass === 0 || couplingStrength === 0) return;
        // Reaction: rigid body receives opposite positional impulse.
        const reaction = scale([0, 0, 0], correction, -couplingStrength);
        const impulse = scale(
          [0, 0, 0], reaction, attachedParticle.mass / Math.max(dt, 1e-9),
        );
        rigidBody.applyImpulse(
          scale([0, 0, 0], impulse, dt), attachedParticle.p,
        );
      },
    },
  );
  constraint.rigidBody = rigidBody;
  constraint.localPoint = clone(localPoint);
  return constraint;
}
export function coupleBodyToRigid(body, rigidBody, options = {}) {
  const constraints = [];
  const indices = options.indices ?? body.particles.map((_, i) => i);
  for (const index of indices) {
    const particle = body.particles[index];
    const localPoint = rigidBody.localPoint(particle.p);
    constraints.push(coupleParticleToRigid(particle, rigidBody, localPoint, options));
  }
  return constraints;
}
export function rigidSoftMomentum(rigidBody, particles) {
  const total = rigidBody.momentum();
  for (const particle of particles) {
    if (particle.invMass === 0) continue;
    total[0] += particle.mass * particle.v[0];
    total[1] += particle.mass * particle.v[1];
    total[2] += particle.mass * particle.v[2];
  }
  return total;
}
export function syncRigidToParticles(rigidBody, particles) {
  const centroid = [0, 0, 0];
  let totalMass = 0;
  for (const particle of particles) {
    const mass = particle.invMass > 0 ? particle.mass : 0;
    totalMass += mass;
    centroid[0] += particle.p[0] * mass;
    centroid[1] += particle.p[1] * mass;
    centroid[2] += particle.p[2] * mass;
  }
  if (totalMass <= 0) return rigidBody;
  rigidBody.position = scale([0, 0, 0], centroid, 1 / totalMass);
  const velocity = [0, 0, 0];
  for (const particle of particles) {
    if (particle.invMass === 0) continue;
    velocity[0] += particle.v[0] * particle.mass;
    velocity[1] += particle.v[1] * particle.mass;
    velocity[2] += particle.v[2] * particle.mass;
  }
  rigidBody.velocity = scale([0, 0, 0], velocity, 1 / totalMass);
  return rigidBody;
}
export function angularVelocityFromParticles(particles, center, inertiaApprox = 1) {
  const angularMomentum = [0, 0, 0];
  for (const particle of particles) {
    if (particle.invMass === 0) continue;
    const r = sub([0, 0, 0], particle.p, center);
    const momentumVec = scale([0, 0, 0], particle.v, particle.mass);
    const contribution = cross([0, 0, 0], r, momentumVec);
    angularMomentum[0] += contribution[0];
    angularMomentum[1] += contribution[1];
    angularMomentum[2] += contribution[2];
  }
  return scale([0, 0, 0], angularMomentum, 1 / Math.max(1e-9, inertiaApprox));
}
export { length as rigidSpeedHelper };
