// fem.mjs - FEM-lite tetrahedral elements (StVK / corotated-lite / neo-Hookean energy)
import { DistanceConstraint, VolumeConstraint } from './constraints.mjs';
import {
  determinant, frobeniusInner, identity, inverse, multiply, scaleMat, subMat, trace, transpose,
} from './mat3.mjs';
import { createParticle, excludePair } from './particle.mjs';
import { clone, sub } from './vec3.mjs';
export function lameParameters(youngsModulus, poissonRatio) {
  const mu = youngsModulus / (2 * (1 + poissonRatio));
  const lambda = (youngsModulus * poissonRatio)
    / ((1 + poissonRatio) * (1 - 2 * poissonRatio));
  return { mu, lambda };
}
export class TetraElement {
  constructor(particles, indices, options = {}) {
    this.particles = particles;
    this.indices = indices;
    const [a, b, c, d] = indices.map((i) => particles[i].p);
    this.restPositions = indices.map((i) => clone(particles[i].p));
    const dm = [
      b[0] - a[0], c[0] - a[0], d[0] - a[0],
      b[1] - a[1], c[1] - a[1], d[1] - a[1],
      b[2] - a[2], c[2] - a[2], d[2] - a[2],
    ];
    this.dm = dm;
    this.dmInv = inverse(dm);
    if (!this.dmInv) throw new Error('degenerate tetrahedron element');
    this.restVolume = Math.abs(determinant(dm)) / 6;
    this.signedRestVolume = determinant(dm) / 6;
    const { mu, lambda } = lameParameters(
      options.youngsModulus ?? 1000, options.poissonRatio ?? 0.3,
    );
    this.mu = options.mu ?? mu;
    this.lambda = options.lambda ?? lambda;
    this.damping = options.damping ?? 0.1;
    this.model = options.model ?? 'stvk';
  }
  nodes() { return this.indices.map((i) => this.particles[i]); }
  deformationGradient() {
    const [a, b, c, d] = this.nodes().map((p) => p.p);
    const ds = [
      b[0] - a[0], c[0] - a[0], d[0] - a[0],
      b[1] - a[1], c[1] - a[1], d[1] - a[1],
      b[2] - a[2], c[2] - a[2], d[2] - a[2],
    ];
    return multiply(ds, this.dmInv);
  }
  currentVolume() {
    const f = this.deformationGradient();
    return determinant(f) * this.signedRestVolume;
  }
  greenStrain(f = this.deformationGradient()) {
    const ftf = multiply(transpose(f), f);
    return scaleMat(subMat(ftf, identity()), 0.5);
  }
  strainEnergy() {
    const f = this.deformationGradient();
    if (this.model === 'neo-hookean') {
      const j = determinant(f);
      const i1 = frobeniusInner(f, f);
      const energyDensity = 0.5 * this.mu * (i1 - 3)
        - this.mu * Math.log(Math.max(1e-9, j))
        + 0.5 * this.lambda * Math.pow(Math.log(Math.max(1e-9, j)), 2);
      return energyDensity * this.restVolume;
    }
    const e = this.greenStrain(f);
    const energyDensity = this.mu * frobeniusInner(e, e)
      + 0.5 * this.lambda * trace(e) * trace(e);
    return energyDensity * this.restVolume;
  }
  firstPiolaStress(f = this.deformationGradient()) {
    if (this.model === 'neo-hookean') {
      const j = determinant(f);
      const fInvT = transpose(inverse(f) ?? identity());
      const coeff = this.lambda * Math.log(Math.max(1e-9, j)) - this.mu;
      return f.map((value, i) => this.mu * value + coeff * fInvT[i]);
    }
    const e = this.greenStrain(f);
    const traceE = trace(e);
    const s = e.map((value, i) => 2 * this.mu * value + (i % 4 === 0 ? this.lambda * traceE : 0));
    return multiply(f, s);
  }
  nodalForces() {
    const f = this.deformationGradient();
    const p = this.firstPiolaStress(f);
    // H = -V * P * Dm^{-T}; columns are forces on nodes b, c, d.
    const h = scaleMat(multiply(p, transpose(this.dmInv)), -this.restVolume);
    const forceB = [h[0], h[3], h[6]];
    const forceC = [h[1], h[4], h[7]];
    const forceD = [h[2], h[5], h[8]];
    const forceA = [
      -(forceB[0] + forceC[0] + forceD[0]),
      -(forceB[1] + forceC[1] + forceD[1]),
      -(forceB[2] + forceC[2] + forceD[2]),
    ];
    return [forceA, forceB, forceC, forceD];
  }
  applyForces(scaleFactor = 1) {
    const forces = this.nodalForces();
    const nodes = this.nodes();
    for (let i = 0; i < 4; i++) {
      const particle = nodes[i];
      particle.force[0] += forces[i][0] * scaleFactor;
      particle.force[1] += forces[i][1] * scaleFactor;
      particle.force[2] += forces[i][2] * scaleFactor;
      // Simple viscous damping toward element mean velocity.
      particle.force[0] -= this.damping * particle.v[0];
      particle.force[1] -= this.damping * particle.v[1];
      particle.force[2] -= this.damping * particle.v[2];
    }
    return forces;
  }
  maxPrincipalStrainApprox() {
    const e = this.greenStrain();
    return Math.max(Math.abs(e[0]), Math.abs(e[4]), Math.abs(e[8]));
  }
  isInverted() { return determinant(this.deformationGradient()) < 0; }
}
export class FemBody {
  constructor(particles, elements, options = {}) {
    this.kind = 'fem';
    this.particles = particles;
    this.elements = elements;
    this.constraints = options.constraints ?? [];
    this.allParticles = particles;
  }
  applyForces(scaleFactor = 1) {
    for (const element of this.elements) element.applyForces(scaleFactor);
  }
  totalEnergy() {
    return this.elements.reduce((sum, element) => sum + element.strainEnergy(), 0);
  }
  totalVolume() {
    return this.elements.reduce((sum, element) => sum + Math.abs(element.currentVolume()), 0);
  }
  restVolume() {
    return this.elements.reduce((sum, element) => sum + element.restVolume, 0);
  }
  volumeRatio() { return this.totalVolume() / Math.max(1e-12, this.restVolume()); }
  maxStrain() {
    return this.elements.reduce(
      (max, element) => Math.max(max, element.maxPrincipalStrainApprox()), 0,
    );
  }
  invertedCount() { return this.elements.filter((element) => element.isInverted()).length; }
}
export function createFemCube(options = {}) {
  const center = options.center ?? [0, 1, 0];
  const size = options.size ?? [1, 1, 1];
  const divisions = options.divisions ?? 2;
  const particles = [];
  const indexMap = new Map();
  const key = (i, j, k) => `${i},${j},${k}`;
  const getIndex = (i, j, k) => {
    const kkey = key(i, j, k);
    if (indexMap.has(kkey)) return indexMap.get(kkey);
    const index = particles.length;
    particles.push(createParticle([
      center[0] + (i / divisions - 0.5) * size[0],
      center[1] + (j / divisions - 0.5) * size[1],
      center[2] + (k / divisions - 0.5) * size[2],
    ], {
      mass: options.massPerParticle ?? 0.2,
      radius: options.particleRadius ?? 0.05,
      group: options.group ?? 7,
      friction: options.friction ?? 0.6,
      damping: options.damping ?? 0.02,
    }));
    indexMap.set(kkey, index);
    return index;
  };
  for (let i = 0; i <= divisions; i++) {
    for (let j = 0; j <= divisions; j++) {
      for (let k = 0; k <= divisions; k++) getIndex(i, j, k);
    }
  }
  const elementIndices = [];
  // 6-tet decomposition of each cube cell around the main diagonal.
  for (let i = 0; i < divisions; i++) {
    for (let j = 0; j < divisions; j++) {
      for (let k = 0; k < divisions; k++) {
        const v000 = getIndex(i, j, k);
        const v100 = getIndex(i + 1, j, k);
        const v010 = getIndex(i, j + 1, k);
        const v110 = getIndex(i + 1, j + 1, k);
        const v001 = getIndex(i, j, k + 1);
        const v101 = getIndex(i + 1, j, k + 1);
        const v011 = getIndex(i, j + 1, k + 1);
        const v111 = getIndex(i + 1, j + 1, k + 1);
        elementIndices.push(
          [v000, v100, v110, v111],
          [v000, v110, v010, v111],
          [v000, v010, v011, v111],
          [v000, v011, v001, v111],
          [v000, v001, v101, v111],
          [v000, v101, v100, v111],
        );
      }
    }
  }
  const elements = elementIndices.map(
    (indices) => new TetraElement(particles, indices, options),
  );
  const constraints = [];
  if (options.xpbdConstraints !== false) {
    const edgeSeen = new Set();
    for (const indices of elementIndices) {
      for (let a = 0; a < 4; a++) {
        for (let b = a + 1; b < 4; b++) {
          const i = Math.min(indices[a], indices[b]);
          const j = Math.max(indices[a], indices[b]);
          const ekey = `${i}:${j}`;
          if (edgeSeen.has(ekey)) continue;
          edgeSeen.add(ekey);
          constraints.push(new DistanceConstraint(particles[i], particles[j], {
            compliance: options.edgeCompliance ?? 1e-5,
          }));
          excludePair(particles[i], particles[j]);
        }
      }
      constraints.push(new VolumeConstraint(
        particles[indices[0]], particles[indices[1]],
        particles[indices[2]], particles[indices[3]],
        { compliance: options.volumeCompliance ?? 1e-6 },
      ));
    }
  }
  const body = new FemBody(particles, elements, { constraints });
  body.divisions = divisions;
  body.getIndex = getIndex;
  return body;
}
export function createFemBeam(options = {}) {
  return createFemCube({
    ...options,
    size: options.size ?? [2, 0.4, 0.4],
    divisions: options.divisions ?? 4,
  });
}
export function pinFemFace(body, axis = 0, side = 0) {
  const positions = body.particles.map((particle) => particle.p[axis]);
  const target = side === 0 ? Math.min(...positions) : Math.max(...positions);
  let pinned = 0;
  for (const particle of body.particles) {
    if (Math.abs(particle.p[axis] - target) < 1e-9) {
      particle.pinned = true;
      particle.invMass = 0;
      particle.v = [0, 0, 0];
      pinned++;
    }
  }
  return pinned;
}
export function femStressReport(body) {
  return {
    elements: body.elements.length,
    totalEnergy: body.totalEnergy(),
    volumeRatio: body.volumeRatio(),
    maxStrain: body.maxStrain(),
    inverted: body.invertedCount(),
  };
}
export function elementEdgeLengths(element) {
  const nodes = element.nodes();
  const lengths = [];
  for (let a = 0; a < 4; a++) {
    for (let b = a + 1; b < 4; b++) {
      lengths.push(Math.sqrt(
        sub([0, 0, 0], nodes[a].p, nodes[b].p).reduce((sum, x) => sum + x * x, 0),
      ));
    }
  }
  return lengths;
}
