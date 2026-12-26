// rope.mjs - rope/chain builder with bending, sag initialization, catenary approximation
import { AngleConstraint, BendingConstraint, DistanceConstraint } from './constraints.mjs';
import { createParticle, excludePair } from './particle.mjs';
import { clone, distance, lerp } from './vec3.mjs';
export function createRope(options = {}) {
  const segments = options.segments ?? 12;
  const segmentLength = options.segmentLength ?? 0.1;
  const start = options.start ?? [0, 1, 0];
  const direction = options.direction ?? [0, -1, 0];
  const massPerParticle = options.massPerParticle ?? 0.05;
  const particles = [];
  for (let i = 0; i <= segments; i++) {
    const position = [
      start[0] + direction[0] * segmentLength * i,
      start[1] + direction[1] * segmentLength * i,
      start[2] + direction[2] * segmentLength * i,
    ];
    particles.push(createParticle(position, {
      mass: massPerParticle,
      radius: options.radius ?? segmentLength * 0.4,
      group: options.group ?? 2,
      friction: options.friction ?? 0.5,
      damping: options.damping ?? 0.01,
    }));
  }
  const constraints = [];
  const links = [];
  for (let i = 0; i < segments; i++) {
    const link = new DistanceConstraint(particles[i], particles[i + 1], {
      rest: segmentLength,
      compliance: options.compliance ?? 0,
      tearable: options.tearable ?? false,
      breakStrain: options.breakStrain ?? Infinity,
      onlyStretch: options.onlyStretch ?? false,
    });
    constraints.push(link);
    links.push(link);
    excludePair(particles[i], particles[i + 1]);
    if (i + 2 <= segments) excludePair(particles[i], particles[i + 2]);
  }
  const bending = [];
  if (options.bending !== false) {
    for (let i = 0; i + 2 <= segments; i++) {
      const constraint = options.angleBending
        ? new AngleConstraint(particles[i], particles[i + 1], particles[i + 2], {
          compliance: options.bendingCompliance ?? 1e-3,
        })
        : new BendingConstraint(
          particles[i], particles[i + 1], particles[i + 1], particles[i + 2],
          { compliance: options.bendingCompliance ?? 1e-4 },
        );
      constraints.push(constraint);
      bending.push(constraint);
    }
  }
  const rope = {
    kind: 'rope', particles, constraints, links, bending, segments, segmentLength,
    restLength: segments * segmentLength,
    pinStart() { pinRopeEnd(rope, 0); return rope; },
    pinEnd() { pinRopeEnd(rope, segments); return rope; },
    pinBoth() { rope.pinStart(); rope.pinEnd(); return rope; },
  };
  if (options.pinStart) rope.pinStart();
  if (options.pinEnd) rope.pinEnd();
  if (options.pinBoth) rope.pinBoth();
  return rope;
}
export function pinRopeEnd(rope, index) {
  const particle = rope.particles[index];
  particle.pinned = true;
  particle.invMass = 0;
  particle.v = [0, 0, 0];
  return rope;
}
export function createRopeBetween(start, end, options = {}) {
  const straight = distance(start, end);
  const slack = options.slack ?? 1.2;
  const segments = options.segments ?? Math.max(2, Math.round(straight * 10));
  const segmentLength = (straight * slack) / segments;
  const rope = createRope({
    ...options, segments, segmentLength, start, direction: [0, 0, 0],
  });
  const sag = options.sag ?? straight * 0.15 * (slack - 1 + 0.2);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const point = lerp([0, 0, 0], start, end, t);
    point[1] -= Math.sin(Math.PI * t) * sag;
    rope.particles[i].p = clone(point);
    rope.particles[i].prev = clone(point);
  }
  // Bending rest shape must follow the placed (sagging) geometry, not the
  // degenerate pre-placement positions used while building the rope.
  for (const constraint of rope.bending) {
    if (constraint.type === 'bending') {
      constraint.rest = distance(constraint.a.p, constraint.d.p);
      constraint.restOriginal = constraint.rest;
    } else if (constraint.type === 'angle') {
      constraint.restAngle = constraint.currentAngle();
    }
  }
  // Re-measure link rest lengths only if caller wants the sag shape as rest shape.
  if (options.restFromSag) {
    for (const link of rope.links) {
      link.rest = distance(link.a.p, link.b.p);
      link.restOriginal = link.rest;
    }
  }
  return rope;
}
export function ropeLength(rope) {
  let total = 0;
  for (let i = 0; i < rope.particles.length - 1; i++) {
    total += distance(rope.particles[i].p, rope.particles[i + 1].p);
  }
  return total;
}
export function ropeStretch(rope) {
  return rope.restLength > 0 ? ropeLength(rope) / rope.restLength - 1 : 0;
}
export function ropeTensionEstimate(rope, gravity = 9.81) {
  // Rough static tension at the anchor: weight below each link.
  const tensions = [];
  let massBelow = 0;
  for (let i = rope.links.length - 1; i >= 0; i--) {
    massBelow += rope.particles[i + 1].mass;
    tensions[i] = massBelow * gravity;
  }
  return tensions;
}
export function catenaryPoint(start, end, slack, t) {
  // Parabolic approximation of a hanging chain, good enough for initialization.
  const point = lerp([0, 0, 0], start, end, t);
  const straight = distance(start, end);
  const sag = straight * Math.sqrt(Math.max(0, slack * slack - 1)) * 0.5;
  point[1] -= 4 * sag * t * (1 - t);
  return point;
}
export function sampleCatenary(start, end, slack, samples) {
  const points = [];
  for (let i = 0; i <= samples; i++) points.push(catenaryPoint(start, end, slack, i / samples));
  return points;
}
export function applyRopeDrag(rope, coefficient = 0.1) {
  for (const particle of rope.particles) {
    particle.force[0] -= coefficient * particle.v[0];
    particle.force[1] -= coefficient * particle.v[1];
    particle.force[2] -= coefficient * particle.v[2];
  }
}
export function ropeBoundingBox(rope) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const particle of rope.particles) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], particle.p[axis]);
      max[axis] = Math.max(max[axis], particle.p[axis]);
    }
  }
  return { min, max };
}
export function splitRope(rope, linkIndex) {
  const link = rope.links[linkIndex];
  if (!link) return null;
  link.enabled = false;
  rope.constraints = rope.constraints.filter((constraint) => constraint !== link);
  return {
    left: rope.particles.slice(0, linkIndex + 1),
    right: rope.particles.slice(linkIndex + 1),
    removed: link,
  };
}
