// cloth.mjs - grid cloth builder (structural/shear/bending), wind, pinning patterns
import { AngleConstraint, BendingConstraint, DistanceConstraint } from './constraints.mjs';
import { createParticle, excludePair } from './particle.mjs';
import { cross, normalize, scale, sub, triangleArea } from './vec3.mjs';
export function createCloth(options = {}) {
  const cols = options.cols ?? 10;
  const rows = options.rows ?? 10;
  const spacing = options.spacing ?? 0.1;
  const origin = options.origin ?? [0, 1, 0];
  const orientation = options.orientation ?? 'vertical'; // vertical: XY plane, horizontal: XZ
  const massPerParticle = options.massPerParticle ?? 0.1;
  const radius = options.radius ?? spacing * 0.45;
  const compliance = options.compliance ?? 0;
  const shearCompliance = options.shearCompliance ?? compliance;
  const bendingCompliance = options.bendingCompliance ?? 1e-4;
  const group = options.group ?? 1;
  const particles = [];
  const index = (col, row) => row * cols + col;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const u = (col - (cols - 1) / 2) * spacing;
      const v = row * spacing;
      const position = orientation === 'horizontal'
        ? [origin[0] + u, origin[1], origin[2] + v - ((rows - 1) * spacing) / 2]
        : [origin[0] + u, origin[1] - v, origin[2]];
      particles.push(createParticle(position, {
        mass: massPerParticle, radius, group,
        friction: options.friction ?? 0.6,
        damping: options.damping ?? 0.01,
      }));
    }
  }
  const constraints = [];
  const faces = [];
  const structural = [];
  const shear = [];
  const bending = [];
  const addDistance = (i, j, comp, bucket, extra = {}) => {
    const constraint = new DistanceConstraint(particles[i], particles[j], {
      compliance: comp, tearable: options.tearable ?? false,
      breakStrain: options.breakStrain ?? Infinity, ...extra,
    });
    constraints.push(constraint);
    bucket.push(constraint);
    excludePair(particles[i], particles[j]);
    return constraint;
  };
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (col + 1 < cols) addDistance(index(col, row), index(col + 1, row), compliance, structural);
      if (row + 1 < rows) addDistance(index(col, row), index(col, row + 1), compliance, structural);
      if (options.shear !== false && col + 1 < cols && row + 1 < rows) {
        addDistance(index(col, row), index(col + 1, row + 1), shearCompliance, shear);
        addDistance(index(col + 1, row), index(col, row + 1), shearCompliance, shear);
      }
      if (col + 1 < cols && row + 1 < rows) {
        faces.push([index(col, row), index(col + 1, row), index(col, row + 1)]);
        faces.push([index(col + 1, row), index(col + 1, row + 1), index(col, row + 1)]);
      }
    }
  }
  if (options.bending !== false) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col + 2 < cols; col++) {
        const constraint = new BendingConstraint(
          particles[index(col, row)], particles[index(col + 1, row)],
          particles[index(col + 1, row)], particles[index(col + 2, row)],
          { compliance: bendingCompliance },
        );
        constraints.push(constraint); bending.push(constraint);
      }
    }
    for (let row = 0; row + 2 < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const constraint = new BendingConstraint(
          particles[index(col, row)], particles[index(col, row + 1)],
          particles[index(col, row + 1)], particles[index(col, row + 2)],
          { compliance: bendingCompliance },
        );
        constraints.push(constraint); bending.push(constraint);
      }
    }
  }
  if (options.angleBending) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col + 2 < cols; col++) {
        constraints.push(new AngleConstraint(
          particles[index(col, row)], particles[index(col + 1, row)], particles[index(col + 2, row)],
          { compliance: options.angleCompliance ?? 1e-3 },
        ));
      }
    }
  }
  const cloth = {
    kind: 'cloth', particles, constraints, faces, cols, rows, spacing,
    structural, shear, bending, index,
    pinTopRow() { return pinRow(cloth, 0); },
    pinCorners() { return pinParticles(cloth, [index(0, 0), index(cols - 1, 0)]); },
    width: (cols - 1) * spacing,
    height: (rows - 1) * spacing,
  };
  if (options.pinTopRow) cloth.pinTopRow();
  if (options.pinCorners) cloth.pinCorners();
  if (options.pinIndices) pinParticles(cloth, options.pinIndices);
  return cloth;
}
export function pinParticles(cloth, indices) {
  for (const i of indices) {
    const particle = cloth.particles[i];
    particle.pinned = true;
    particle.invMass = 0;
    particle.v = [0, 0, 0];
  }
  return cloth;
}
export function pinRow(cloth, row) {
  const indices = [];
  for (let col = 0; col < cloth.cols; col++) indices.push(cloth.index(col, row));
  return pinParticles(cloth, indices);
}
export function pinColumn(cloth, col) {
  const indices = [];
  for (let row = 0; row < cloth.rows; row++) indices.push(cloth.index(col, row));
  return pinParticles(cloth, indices);
}
export function clothArea(cloth) {
  let area = 0;
  for (const [i, j, k] of cloth.faces) {
    area += triangleArea(cloth.particles[i].p, cloth.particles[j].p, cloth.particles[k].p);
  }
  return area;
}
export function clothRestArea(cloth) { return cloth.width * cloth.height; }
export function clothStretchStats(cloth) {
  let maxStrain = 0; let sumAbs = 0;
  for (const constraint of cloth.structural) {
    const strain = Math.abs(constraint.strain());
    maxStrain = Math.max(maxStrain, strain);
    sumAbs += strain;
  }
  return {
    maxStrain,
    meanStrain: cloth.structural.length ? sumAbs / cloth.structural.length : 0,
    areaRatio: clothRestArea(cloth) > 0 ? clothArea(cloth) / clothRestArea(cloth) : 1,
  };
}
export function applyWindToCloth(cloth, windVelocity, coefficient = 1) {
  let totalForce = [0, 0, 0];
  for (const [i, j, k] of cloth.faces) {
    const a = cloth.particles[i]; const b = cloth.particles[j]; const c = cloth.particles[k];
    const ab = sub([0, 0, 0], b.p, a.p);
    const ac = sub([0, 0, 0], c.p, a.p);
    const normalRaw = cross([0, 0, 0], ab, ac);
    const area2 = Math.sqrt(normalRaw[0] ** 2 + normalRaw[1] ** 2 + normalRaw[2] ** 2);
    if (area2 < 1e-12) continue;
    const normal = scale([0, 0, 0], normalRaw, 1 / area2);
    const centroidVelocity = [0, 1, 2].map((axis) => (a.v[axis] + b.v[axis] + c.v[axis]) / 3);
    const relative = sub([0, 0, 0], windVelocity, centroidVelocity);
    const facing = normal[0] * relative[0] + normal[1] * relative[1] + normal[2] * relative[2];
    const magnitude = coefficient * facing * (area2 / 2);
    const force = scale([0, 0, 0], normal, magnitude / 3);
    for (const particle of [a, b, c]) {
      particle.force[0] += force[0];
      particle.force[1] += force[1];
      particle.force[2] += force[2];
    }
    totalForce = [totalForce[0] + force[0] * 3, totalForce[1] + force[1] * 3, totalForce[2] + force[2] * 3];
  }
  return totalForce;
}
export function applyPressureToCloth(cloth, pressure) {
  // One-sided pressure (like a sail / flag) along face normals.
  for (const [i, j, k] of cloth.faces) {
    const a = cloth.particles[i]; const b = cloth.particles[j]; const c = cloth.particles[k];
    const normal = normalize([0, 0, 0], cross(
      [0, 0, 0], sub([0, 0, 0], b.p, a.p), sub([0, 0, 0], c.p, a.p),
    ));
    const area = triangleArea(a.p, b.p, c.p);
    const force = scale([0, 0, 0], normal, pressure * area / 3);
    for (const particle of [a, b, c]) {
      particle.force[0] += force[0];
      particle.force[1] += force[1];
      particle.force[2] += force[2];
    }
  }
}
export function drapeOverSphere(cloth, center, radius) {
  // Initial placement helper: project cloth particles onto a sphere surface.
  for (const particle of cloth.particles) {
    const delta = sub([0, 0, 0], particle.p, center);
    const normal = normalize([0, 0, 0], delta, [0, 1, 0]);
    particle.p = [
      center[0] + normal[0] * (radius + particle.radius),
      center[1] + normal[1] * (radius + particle.radius),
      center[2] + normal[2] * (radius + particle.radius),
    ];
    particle.prev = [...particle.p];
  }
  return cloth;
}
export function clothNormals(cloth) {
  const normals = cloth.particles.map(() => [0, 0, 0]);
  for (const [i, j, k] of cloth.faces) {
    const a = cloth.particles[i].p; const b = cloth.particles[j].p; const c = cloth.particles[k].p;
    const normal = cross([0, 0, 0], sub([0, 0, 0], b, a), sub([0, 0, 0], c, a));
    for (const index of [i, j, k]) {
      normals[index][0] += normal[0];
      normals[index][1] += normal[1];
      normals[index][2] += normal[2];
    }
  }
  return normals.map((normal) => normalize([0, 0, 0], normal, [0, 0, 1]));
}
export function cutCloth(cloth, predicate) {
  const removed = [];
  cloth.constraints = cloth.constraints.filter((constraint) => {
    if (constraint.type === 'distance' && predicate(constraint)) {
      removed.push(constraint);
      constraint.enabled = false;
      return false;
    }
    return true;
  });
  return removed;
}
