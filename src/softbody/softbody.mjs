// softbody.mjs - pressure soft bodies: sphere/box/capsule shells + internal structure
import {
  DistanceConstraint, PressureConstraint, VolumeConstraint, meshVolume,
} from './constraints.mjs';
import { createParticle, excludePair } from './particle.mjs';
import { distance } from './vec3.mjs';
function uniqueEdgesFromFaces(faces) {
  const seen = new Set();
  const edges = [];
  for (const [a, b, c] of faces) {
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      if (!seen.has(key)) { seen.add(key); edges.push([Math.min(i, j), Math.max(i, j)]); }
    }
  }
  return edges;
}
function buildShell(particles, faces, options, kind) {
  const edges = uniqueEdgesFromFaces(faces);
  const constraints = [];
  const edgeConstraints = [];
  for (const [i, j] of edges) {
    const constraint = new DistanceConstraint(particles[i], particles[j], {
      compliance: options.edgeCompliance ?? 1e-6,
      tearable: options.tearable ?? false,
      breakStrain: options.breakStrain ?? Infinity,
    });
    constraints.push(constraint);
    edgeConstraints.push(constraint);
    excludePair(particles[i], particles[j]);
  }
  const restVolume = meshVolume(particles, faces);
  const pressureConstraint = new PressureConstraint(particles, faces, {
    compliance: options.pressureCompliance ?? 0,
    pressure: options.pressure ?? 1,
  });
  constraints.push(pressureConstraint);
  const body = {
    kind, particles, constraints, faces, edges, edgeConstraints,
    pressureConstraint, restVolume,
    volume() { return meshVolume(particles, faces); },
    volumeRatio() { return restVolume !== 0 ? this.volume() / restVolume : 1; },
    setPressure(value) { pressureConstraint.setPressure(value); return body; },
  };
  return body;
}
export function createSoftSphere(options = {}) {
  const center = options.center ?? [0, 1, 0];
  const radius = options.radius ?? 0.5;
  const latSegments = options.latSegments ?? 8;
  const lonSegments = options.lonSegments ?? 12;
  const particles = [];
  const faces = [];
  const particleOptions = {
    mass: options.massPerParticle ?? 0.1,
    radius: options.particleRadius ?? 0.04,
    group: options.group ?? 3,
    friction: options.friction ?? 0.6,
    damping: options.damping ?? 0.01,
  };
  // Top pole, rings, bottom pole.
  particles.push(createParticle([center[0], center[1] + radius, center[2]], particleOptions));
  const ringStart = [];
  for (let lat = 1; lat < latSegments; lat++) {
    ringStart.push(particles.length);
    const phi = (lat / latSegments) * Math.PI;
    const y = Math.cos(phi) * radius;
    const ringRadius = Math.sin(phi) * radius;
    for (let lon = 0; lon < lonSegments; lon++) {
      const theta = (lon / lonSegments) * Math.PI * 2;
      particles.push(createParticle([
        center[0] + ringRadius * Math.cos(theta),
        center[1] + y,
        center[2] + ringRadius * Math.sin(theta),
      ], particleOptions));
    }
  }
  const bottomPole = particles.length;
  particles.push(createParticle([center[0], center[1] - radius, center[2]], particleOptions));
  for (let lon = 0; lon < lonSegments; lon++) {
    const next = (lon + 1) % lonSegments;
    faces.push([0, ringStart[0] + next, ringStart[0] + lon]);
  }
  for (let ring = 0; ring + 1 < ringStart.length; ring++) {
    for (let lon = 0; lon < lonSegments; lon++) {
      const next = (lon + 1) % lonSegments;
      const a = ringStart[ring] + lon;
      const b = ringStart[ring] + next;
      const c = ringStart[ring + 1] + lon;
      const d = ringStart[ring + 1] + next;
      faces.push([a, b, c]);
      faces.push([b, d, c]);
    }
  }
  const lastRing = ringStart[ringStart.length - 1];
  for (let lon = 0; lon < lonSegments; lon++) {
    const next = (lon + 1) % lonSegments;
    faces.push([bottomPole, lastRing + lon, lastRing + next]);
  }
  const body = buildShell(particles, faces, options, 'soft-sphere');
  if (Math.abs(body.restVolume) < 1e-9) throw new Error('soft sphere volume degenerate');
  if (options.centerParticle !== false) addCenterParticle(body, center, options);
  return body;
}
export function addCenterParticle(body, center, options = {}) {
  const centerParticle = createParticle(center, {
    mass: options.centerMass ?? 0.5,
    radius: options.particleRadius ?? 0.04,
    group: body.particles[0]?.group ?? 3,
    damping: options.damping ?? 0.01,
  });
  const spokes = [];
  for (const particle of body.particles) {
    const spoke = new DistanceConstraint(centerParticle, particle, {
      compliance: options.spokeCompliance ?? 1e-5,
    });
    spokes.push(spoke);
    body.constraints.push(spoke);
    excludePair(centerParticle, particle);
  }
  body.centerParticle = centerParticle;
  body.spokes = spokes;
  body.allParticles = [...body.particles, centerParticle];
  return body;
}
export function createSoftBox(options = {}) {
  const center = options.center ?? [0, 1, 0];
  const size = options.size ?? [1, 1, 1];
  const divisions = options.divisions ?? 2;
  const particles = [];
  const indexMap = new Map();
  const particleOptions = {
    mass: options.massPerParticle ?? 0.1,
    radius: options.particleRadius ?? 0.04,
    group: options.group ?? 4,
    friction: options.friction ?? 0.6,
    damping: options.damping ?? 0.01,
  };
  const key = (i, j, k) => `${i},${j},${k}`;
  const getIndex = (i, j, k) => {
    const kkey = key(i, j, k);
    if (indexMap.has(kkey)) return indexMap.get(kkey);
    const position = [
      center[0] + (i / divisions - 0.5) * size[0],
      center[1] + (j / divisions - 0.5) * size[1],
      center[2] + (k / divisions - 0.5) * size[2],
    ];
    const index = particles.length;
    particles.push(createParticle(position, particleOptions));
    indexMap.set(kkey, index);
    return index;
  };
  const faces = [];
  const addQuad = (a, b, c, d) => { faces.push([a, b, c]); faces.push([b, d, c]); };
  for (let i = 0; i < divisions; i++) {
    for (let j = 0; j < divisions; j++) {
      // front (k=divisions) and back (k=0), wound outward
      addQuad(getIndex(i, j, divisions), getIndex(i + 1, j, divisions),
        getIndex(i, j + 1, divisions), getIndex(i + 1, j + 1, divisions));
      addQuad(getIndex(i + 1, j, 0), getIndex(i, j, 0),
        getIndex(i + 1, j + 1, 0), getIndex(i, j + 1, 0));
      // right (i=divisions) and left (i=0)
      addQuad(getIndex(divisions, j, i), getIndex(divisions, j + 1, i),
        getIndex(divisions, j, i + 1), getIndex(divisions, j + 1, i + 1));
      addQuad(getIndex(0, j, i + 1), getIndex(0, j + 1, i + 1),
        getIndex(0, j, i), getIndex(0, j + 1, i));
      // top (j=divisions) and bottom (j=0)
      addQuad(getIndex(i, divisions, j), getIndex(i, divisions, j + 1),
        getIndex(i + 1, divisions, j), getIndex(i + 1, divisions, j + 1));
      addQuad(getIndex(i, 0, j + 1), getIndex(i, 0, j),
        getIndex(i + 1, 0, j + 1), getIndex(i + 1, 0, j));
    }
  }
  const body = buildShell(particles, faces, options, 'soft-box');
  if (body.restVolume < 0) {
    // Flip winding if needed so volume/pressure sign is consistent.
    for (const face of faces) { const tmp = face[1]; face[1] = face[2]; face[2] = tmp; }
    body.restVolume = meshVolume(particles, faces);
    body.pressureConstraint.restVolume = body.restVolume;
  }
  if (options.centerParticle) addCenterParticle(body, center, options);
  else body.allParticles = particles;
  return body;
}
export function createTetraBody(options = {}) {
  const center = options.center ?? [0, 1, 0];
  const s = options.size ?? 0.5;
  const offsets = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
  const particles = offsets.map((offset) => createParticle([
    center[0] + offset[0] * s, center[1] + offset[1] * s, center[2] + offset[2] * s,
  ], {
    mass: options.massPerParticle ?? 0.25,
    radius: options.particleRadius ?? 0.05,
    group: options.group ?? 5,
    friction: options.friction ?? 0.6,
  }));
  const faces = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]];
  const body = buildShell(particles, faces, options, 'tetra');
  if (body.restVolume < 0) {
    for (const face of faces) { const tmp = face[1]; face[1] = face[2]; face[2] = tmp; }
    body.restVolume = meshVolume(particles, faces);
    body.pressureConstraint.restVolume = body.restVolume;
  }
  const volumeConstraint = new VolumeConstraint(
    particles[0], particles[1], particles[2], particles[3],
    { compliance: options.volumeCompliance ?? 0 },
  );
  body.constraints.push(volumeConstraint);
  body.volumeConstraint = volumeConstraint;
  body.allParticles = particles;
  return body;
}
export function createCapsuleBody(options = {}) {
  const center = options.center ?? [0, 1, 0];
  const radius = options.radius ?? 0.3;
  const halfLength = options.halfLength ?? 0.4;
  const radial = options.radialSegments ?? 10;
  const rings = options.rings ?? 5;
  const particles = [];
  const faces = [];
  const particleOptions = {
    mass: options.massPerParticle ?? 0.1,
    radius: options.particleRadius ?? 0.04,
    group: options.group ?? 6,
    friction: options.friction ?? 0.6,
  };
  const ringStart = [];
  for (let ring = 0; ring < rings; ring++) {
    ringStart.push(particles.length);
    const t = rings === 1 ? 0.5 : ring / (rings - 1);
    const y = center[1] + (t - 0.5) * 2 * halfLength;
    const capScale = Math.sqrt(Math.max(0.05, 1 - Math.pow(Math.abs(t - 0.5) * 2, 4) * 0.6));
    for (let i = 0; i < radial; i++) {
      const theta = (i / radial) * Math.PI * 2;
      particles.push(createParticle([
        center[0] + radius * capScale * Math.cos(theta), y,
        center[2] + radius * capScale * Math.sin(theta),
      ], particleOptions));
    }
  }
  const topPole = particles.length;
  particles.push(createParticle([center[0], center[1] + halfLength + radius * 0.6, center[2]], particleOptions));
  const bottomPole = particles.length;
  particles.push(createParticle([center[0], center[1] - halfLength - radius * 0.6, center[2]], particleOptions));
  for (let ring = 0; ring + 1 < rings; ring++) {
    for (let i = 0; i < radial; i++) {
      const next = (i + 1) % radial;
      const a = ringStart[ring] + i; const b = ringStart[ring] + next;
      const c = ringStart[ring + 1] + i; const d = ringStart[ring + 1] + next;
      faces.push([a, c, b]); faces.push([b, c, d]);
    }
  }
  for (let i = 0; i < radial; i++) {
    const next = (i + 1) % radial;
    faces.push([topPole, ringStart[rings - 1] + i, ringStart[rings - 1] + next]);
    faces.push([bottomPole, ringStart[0] + next, ringStart[0] + i]);
  }
  const body = buildShell(particles, faces, options, 'capsule');
  if (body.restVolume < 0) {
    for (const face of faces) { const tmp = face[1]; face[1] = face[2]; face[2] = tmp; }
    body.restVolume = meshVolume(particles, faces);
    body.pressureConstraint.restVolume = body.restVolume;
  }
  body.allParticles = particles;
  return body;
}
export function inflate(body, factor) {
  body.setPressure(factor);
  return body;
}
export function deflate(body, factor = 0.7) {
  body.setPressure(factor);
  return body;
}
export function bodyCentroid(body) {
  const out = [0, 0, 0];
  for (const particle of body.particles) {
    out[0] += particle.p[0]; out[1] += particle.p[1]; out[2] += particle.p[2];
  }
  const n = Math.max(1, body.particles.length);
  return [out[0] / n, out[1] / n, out[2] / n];
}
export function bodyRadius(body) {
  const centroid = bodyCentroid(body);
  return body.particles.reduce((max, p) => Math.max(max, distance(p.p, centroid)), 0);
}
export function applyImpulseToBody(body, impulse, point = null) {
  const centroid = bodyCentroid(body);
  for (const particle of body.particles) {
    if (particle.invMass === 0) continue;
    let weight = 1 / body.particles.length;
    if (point) {
      const d = distance(particle.p, point);
      weight *= 1 / (1 + d * 4);
    }
    particle.v[0] += impulse[0] * weight * particle.invMass;
    particle.v[1] += impulse[1] * weight * particle.invMass;
    particle.v[2] += impulse[2] * weight * particle.invMass;
  }
  return centroid;
}
export { uniqueEdgesFromFaces };
