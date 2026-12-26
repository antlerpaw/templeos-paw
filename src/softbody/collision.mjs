// collision.mjs - ground/sphere/box/AABB/capsule colliders + spatial-hash self-collision
import {
  addScaled, clone, closestPointOnSegment, copy, distance, dot, length, normalize, scale, sub,
} from './vec3.mjs';
function applyFriction(particle, normal, friction) {
  if (friction <= 0) return;
  const delta = sub([0, 0, 0], particle.p, particle.prev);
  const normalComponent = dot(delta, normal);
  const tangent = [
    delta[0] - normalComponent * normal[0],
    delta[1] - normalComponent * normal[1],
    delta[2] - normalComponent * normal[2],
  ];
  const keep = Math.max(0, 1 - friction);
  particle.prev[0] = particle.p[0] - normalComponent * normal[0] - tangent[0] * keep;
  particle.prev[1] = particle.p[1] - normalComponent * normal[1] - tangent[1] * keep;
  particle.prev[2] = particle.p[2] - normalComponent * normal[2] - tangent[2] * keep;
}
export class Collider {
  constructor(type, options = {}) {
    this.type = type;
    this.friction = options.friction ?? 0.5;
    this.restitution = options.restitution ?? 0;
    this.enabled = options.enabled ?? true;
    this.contacts = 0;
  }
  collide(_particle) { return 0; }
  resetStats() { this.contacts = 0; }
}
export class GroundPlane extends Collider {
  constructor(height = 0, options = {}) {
    super('ground', options);
    this.height = height;
    this.normal = normalize([0, 0, 0], options.normal ?? [0, 1, 0]);
    this.point = options.point ?? [0, height, 0];
  }
  signedDistance(p) { return dot(sub([0, 0, 0], p, this.point), this.normal); }
  collide(particle) {
    if (!this.enabled || particle.invMass === 0) return 0;
    const dist = this.signedDistance(particle.p);
    const penetration = particle.radius - dist;
    if (penetration <= 0) return 0;
    addScaled(particle.p, particle.p, this.normal, penetration);
    applyFriction(particle, this.normal, Math.min(1, this.friction * particle.friction * 2));
    this.contacts++;
    return penetration;
  }
}
export class SphereCollider extends Collider {
  constructor(center, radius, options = {}) {
    super('sphere', options);
    this.center = clone(center);
    this.radius = radius;
    this.inverted = options.inverted ?? false; // true: keep particles inside
  }
  collide(particle) {
    if (!this.enabled || particle.invMass === 0) return 0;
    const delta = sub([0, 0, 0], particle.p, this.center);
    const dist = length(delta);
    if (this.inverted) {
      const maxDist = this.radius - particle.radius;
      if (dist <= maxDist || dist < 1e-12) return 0;
      const normal = scale([0, 0, 0], delta, 1 / dist);
      copy(particle.p, addScaled([0, 0, 0], this.center, normal, maxDist));
      this.contacts++;
      return dist - maxDist;
    }
    const minDist = this.radius + particle.radius;
    if (dist >= minDist) return 0;
    const normal = dist < 1e-12 ? [0, 1, 0] : scale([0, 0, 0], delta, 1 / dist);
    copy(particle.p, addScaled([0, 0, 0], this.center, normal, minDist));
    applyFriction(particle, normal, this.friction * particle.friction);
    this.contacts++;
    return minDist - dist;
  }
}
export class AABBCollider extends Collider {
  constructor(min, max, options = {}) {
    super('aabb', options);
    this.min = clone(min);
    this.max = clone(max);
  }
  contains(p, margin = 0) {
    return p[0] > this.min[0] - margin && p[0] < this.max[0] + margin
      && p[1] > this.min[1] - margin && p[1] < this.max[1] + margin
      && p[2] > this.min[2] - margin && p[2] < this.max[2] + margin;
  }
  closestPoint(p) {
    return [0, 1, 2].map((axis) => Math.max(this.min[axis], Math.min(this.max[axis], p[axis])));
  }
  collide(particle) {
    if (!this.enabled || particle.invMass === 0) return 0;
    const r = particle.radius;
    const expandedMin = this.min.map((value) => value - r);
    const expandedMax = this.max.map((value) => value + r);
    const inside = [0, 1, 2].every(
      (axis) => particle.p[axis] > expandedMin[axis] && particle.p[axis] < expandedMax[axis],
    );
    if (!inside) return 0;
    let bestAxis = 0; let bestSide = -1; let bestDepth = Infinity;
    for (let axis = 0; axis < 3; axis++) {
      const depthLow = particle.p[axis] - expandedMin[axis];
      const depthHigh = expandedMax[axis] - particle.p[axis];
      if (depthLow < bestDepth) { bestDepth = depthLow; bestAxis = axis; bestSide = -1; }
      if (depthHigh < bestDepth) { bestDepth = depthHigh; bestAxis = axis; bestSide = 1; }
    }
    particle.p[bestAxis] = bestSide < 0 ? expandedMin[bestAxis] : expandedMax[bestAxis];
    const normal = [0, 0, 0]; normal[bestAxis] = bestSide;
    applyFriction(particle, normal, this.friction * particle.friction);
    this.contacts++;
    return bestDepth;
  }
}
export class BoxCollider extends Collider {
  // Oriented box defined by center, half extents and orthonormal axes.
  constructor(center, halfExtents, axes = null, options = {}) {
    super('box', options);
    this.center = clone(center);
    this.halfExtents = clone(halfExtents);
    this.axes = axes ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  }
  toLocal(p) {
    const delta = sub([0, 0, 0], p, this.center);
    return this.axes.map((axis) => dot(delta, axis));
  }
  toWorld(local) {
    const out = clone(this.center);
    for (let axis = 0; axis < 3; axis++) addScaled(out, out, this.axes[axis], local[axis]);
    return out;
  }
  collide(particle) {
    if (!this.enabled || particle.invMass === 0) return 0;
    const local = this.toLocal(particle.p);
    const expanded = this.halfExtents.map((value) => value + particle.radius);
    const inside = [0, 1, 2].every((axis) => Math.abs(local[axis]) < expanded[axis]);
    if (!inside) return 0;
    let bestAxis = 0; let bestDepth = Infinity; let bestSide = 1;
    for (let axis = 0; axis < 3; axis++) {
      const depth = expanded[axis] - Math.abs(local[axis]);
      if (depth < bestDepth) {
        bestDepth = depth; bestAxis = axis; bestSide = local[axis] >= 0 ? 1 : -1;
      }
    }
    local[bestAxis] = bestSide * expanded[bestAxis];
    copy(particle.p, this.toWorld(local));
    const normal = scale([0, 0, 0], this.axes[bestAxis], bestSide);
    applyFriction(particle, normal, this.friction * particle.friction);
    this.contacts++;
    return bestDepth;
  }
}
export class CapsuleCollider extends Collider {
  constructor(a, b, radius, options = {}) {
    super('capsule', options);
    this.a = clone(a); this.b = clone(b); this.radius = radius;
  }
  collide(particle) {
    if (!this.enabled || particle.invMass === 0) return 0;
    const closest = closestPointOnSegment([0, 0, 0], particle.p, this.a, this.b);
    const delta = sub([0, 0, 0], particle.p, closest);
    const dist = length(delta);
    const minDist = this.radius + particle.radius;
    if (dist >= minDist) return 0;
    const normal = dist < 1e-12 ? [0, 1, 0] : scale([0, 0, 0], delta, 1 / dist);
    copy(particle.p, addScaled([0, 0, 0], closest, normal, minDist));
    applyFriction(particle, normal, this.friction * particle.friction);
    this.contacts++;
    return minDist - dist;
  }
}
export class CylinderCollider extends Collider {
  constructor(center, radius, halfHeight, options = {}) {
    super('cylinder', options);
    this.center = clone(center); this.radius = radius; this.halfHeight = halfHeight;
  }
  collide(particle) {
    if (!this.enabled || particle.invMass === 0) return 0;
    const dy = particle.p[1] - this.center[1];
    if (Math.abs(dy) > this.halfHeight + particle.radius) return 0;
    const radial = [particle.p[0] - this.center[0], 0, particle.p[2] - this.center[2]];
    const radialDist = length(radial);
    const minRadial = this.radius + particle.radius;
    const topDepth = this.halfHeight + particle.radius - Math.abs(dy);
    const radialDepth = minRadial - radialDist;
    if (radialDepth <= 0 || topDepth <= 0) return 0;
    if (topDepth < radialDepth) {
      particle.p[1] = this.center[1] + Math.sign(dy || 1) * (this.halfHeight + particle.radius);
      this.contacts++;
      return topDepth;
    }
    const normal = radialDist < 1e-12 ? [1, 0, 0] : scale([0, 0, 0], radial, 1 / radialDist);
    particle.p[0] = this.center[0] + normal[0] * minRadial;
    particle.p[2] = this.center[2] + normal[2] * minRadial;
    applyFriction(particle, normal, this.friction * particle.friction);
    this.contacts++;
    return radialDepth;
  }
}
export class SpatialHash {
  constructor(cellSize = 0.2) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }
  keyFor(p) {
    const cs = this.cellSize;
    return `${Math.floor(p[0] / cs)},${Math.floor(p[1] / cs)},${Math.floor(p[2] / cs)}`;
  }
  cellCoords(p) {
    const cs = this.cellSize;
    return [Math.floor(p[0] / cs), Math.floor(p[1] / cs), Math.floor(p[2] / cs)];
  }
  clear() { this.cells.clear(); }
  insert(particle) {
    const key = this.keyFor(particle.p);
    if (!this.cells.has(key)) this.cells.set(key, []);
    this.cells.get(key).push(particle);
  }
  build(particles) {
    this.clear();
    for (const particle of particles) this.insert(particle);
    return this;
  }
  queryRadius(p, radius, callback) {
    const [cx, cy, cz] = this.cellCoords(p);
    const range = Math.max(1, Math.ceil(radius / this.cellSize));
    let visited = 0;
    for (let x = cx - range; x <= cx + range; x++) {
      for (let y = cy - range; y <= cy + range; y++) {
        for (let z = cz - range; z <= cz + range; z++) {
          const cell = this.cells.get(`${x},${y},${z}`);
          if (!cell) continue;
          for (const particle of cell) {
            visited++;
            if (distance(p, particle.p) <= radius) callback(particle);
          }
        }
      }
    }
    return visited;
  }
  pairs(maxDistance) {
    const result = [];
    const seen = new Set();
    for (const cell of this.cells.values()) {
      for (const particle of cell) {
        this.queryRadius(particle.p, maxDistance, (other) => {
          if (other.id <= particle.id) return;
          const key = `${particle.id}:${other.id}`;
          if (seen.has(key)) return;
          seen.add(key);
          result.push([particle, other]);
        });
      }
    }
    result.sort((a, b) => a[0].id - b[0].id || a[1].id - b[1].id);
    return result;
  }
  get cellCount() { return this.cells.size; }
}
export function solveSelfCollision(particles, options = {}) {
  const thickness = options.thickness ?? 0;
  const stiffness = options.stiffness ?? 1;
  const maxRadius = particles.reduce((max, p) => Math.max(max, p.radius), 0);
  const cellSize = options.cellSize ?? Math.max(0.05, (maxRadius * 2 + thickness) * 1.5);
  const hash = new SpatialHash(cellSize).build(particles);
  const searchDistance = maxRadius * 2 + thickness + 1e-9;
  const pairs = hash.pairs(searchDistance);
  let contacts = 0; let maxPenetration = 0;
  for (const [a, b] of pairs) {
    if (a.exclude.has(b.id) || b.exclude.has(a.id)) continue;
    if (options.sameGroupOnly && a.group !== b.group) continue;
    if (options.skipSameGroup && a.group === b.group && a.group !== 0) continue;
    const minDist = a.radius + b.radius + thickness;
    const delta = sub([0, 0, 0], a.p, b.p);
    const dist = length(delta);
    if (dist >= minDist) continue;
    const wSum = a.invMass + b.invMass;
    if (wSum < 1e-12) continue;
    const normal = dist < 1e-12
      ? [((a.id * 2654435761) % 100) / 100 - 0.5, 1, 0]
      : scale([0, 0, 0], delta, 1 / dist);
    normalize(normal, normal);
    const penetration = (minDist - dist) * stiffness;
    addScaled(a.p, a.p, normal, penetration * (a.invMass / wSum));
    addScaled(b.p, b.p, normal, -penetration * (b.invMass / wSum));
    contacts++;
    maxPenetration = Math.max(maxPenetration, minDist - dist);
  }
  return { contacts, maxPenetration, candidatePairs: pairs.length };
}
export function collideWithAll(particles, colliders) {
  let contacts = 0; let maxPenetration = 0;
  for (const particle of particles) {
    for (const collider of colliders) {
      const penetration = collider.collide(particle);
      if (penetration > 0) {
        contacts++;
        maxPenetration = Math.max(maxPenetration, penetration);
      }
    }
  }
  return { contacts, maxPenetration };
}
export function aabbOverlap(aMin, aMax, bMin, bMax) {
  return aMin[0] <= bMax[0] && aMax[0] >= bMin[0]
    && aMin[1] <= bMax[1] && aMax[1] >= bMin[1]
    && aMin[2] <= bMax[2] && aMax[2] >= bMin[2];
}
export function sphereAabbOverlap(center, radius, min, max) {
  const closest = [0, 1, 2].map((axis) => Math.max(min[axis], Math.min(max[axis], center[axis])));
  return distance(center, closest) <= radius;
}
export function raySphere(origin, direction, center, radius) {
  const oc = sub([0, 0, 0], origin, center);
  const b = dot(oc, direction);
  const c = dot(oc, oc) - radius * radius;
  const discriminant = b * b - c;
  if (discriminant < 0) return null;
  const sqrtDisc = Math.sqrt(discriminant);
  const t = -b - sqrtDisc >= 0 ? -b - sqrtDisc : -b + sqrtDisc;
  if (t < 0) return null;
  const point = addScaled([0, 0, 0], origin, direction, t);
  const normal = normalize([0, 0, 0], sub([0, 0, 0], point, center));
  return { t, point, normal };
}
export function rayPlane(origin, direction, point, normal) {
  const denom = dot(direction, normal);
  if (Math.abs(denom) < 1e-12) return null;
  const t = dot(sub([0, 0, 0], point, origin), normal) / denom;
  if (t < 0) return null;
  return { t, point: addScaled([0, 0, 0], origin, direction, t), normal: clone(normal) };
}
export { applyFriction };
