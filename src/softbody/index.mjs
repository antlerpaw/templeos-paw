// index.mjs - PHYSICS2 SOFTBODY public API (TempleOS-paw run8)
export * from './vec3.mjs';
export * from './mat3.mjs';
export * from './rng.mjs';
export * from './particle.mjs';
export * from './constraints.mjs';
export * from './collision.mjs';
export * from './cloth.mjs';
export * from './rope.mjs';
export * from './softbody.mjs';
export * from './fem.mjs';
export * from './plasticity.mjs';
export * from './rigid.mjs';
export * from './sph.mjs';
export * from './diagnostics.mjs';
export * from './solver.mjs';
export const SOFTBODY_VERSION = 'run8-physics2-1.0.0';
export const SOFTBODY_FEATURES = Object.freeze([
  'xpbd-distance', 'xpbd-bending', 'xpbd-angle', 'xpbd-volume', 'pressure',
  'cloth', 'rope', 'soft-sphere', 'soft-box', 'capsule', 'fem-tetra',
  'ground-collision', 'sphere-collision', 'box-collision', 'aabb-collision',
  'capsule-collision', 'self-collision-spatial-hash', 'tearing', 'plasticity',
  'rigid-coupling', 'sph-lite', 'energy-momentum-diagnostics',
  'deterministic-substeps',
]);
