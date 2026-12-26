import { Vec3 } from './vec.mjs';
import { Mesh } from './mesh.mjs';
function requirePositive(name, value) {
  if (!(value > 0) || !Number.isFinite(value)) throw new RangeError(`${name} must be positive`);
}
function requireSegments(name, value, min = 3) {
  if (!Number.isInteger(value) || value < min) throw new RangeError(`${name} must be integer >= ${min}`);
}
export function boxMesh(sx, sy, sz, name = 'box') {
  requirePositive('sx', sx);
  requirePositive('sy', sy);
  requirePositive('sz', sz);
  const x = sx / 2;
  const y = sy / 2;
  const z = sz / 2;
  const verts = [
    new Vec3(-x, -y, -z), new Vec3(x, -y, -z), new Vec3(x, y, -z), new Vec3(-x, y, -z),
    new Vec3(-x, -y, z), new Vec3(x, -y, z), new Vec3(x, y, z), new Vec3(-x, y, z),
  ];
  const mesh = new Mesh(verts, [], name);
  mesh.addQuad(0, 3, 2, 1);
  mesh.addQuad(4, 5, 6, 7);
  mesh.addQuad(0, 1, 5, 4);
  mesh.addQuad(2, 3, 7, 6);
  mesh.addQuad(0, 4, 7, 3);
  mesh.addQuad(1, 2, 6, 5);
  return mesh.ensureOutward();
}
export function boxVolume(sx, sy, sz) {
  return sx * sy * sz;
}
export function boxArea(sx, sy, sz) {
  return 2 * (sx * sy + sy * sz + sx * sz);
}
export function cylinderMesh(radius, height, segments = 48, capped = true, name = 'cylinder') {
  requirePositive('radius', radius);
  requirePositive('height', height);
  requireSegments('segments', segments);
  const verts = [];
  const h = height / 2;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    verts.push(new Vec3(radius * Math.cos(a), radius * Math.sin(a), -h));
  }
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    verts.push(new Vec3(radius * Math.cos(a), radius * Math.sin(a), h));
  }
  const mesh = new Mesh(verts, [], name);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    mesh.addQuad(i, j, segments + j, segments + i);
  }
  if (capped) {
    const bottomCenter = mesh.addVertex(new Vec3(0, 0, -h));
    const topCenter = mesh.addVertex(new Vec3(0, 0, h));
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      mesh.addFace(bottomCenter, j, i);
      mesh.addFace(topCenter, segments + i, segments + j);
    }
  }
  return mesh.ensureOutward();
}
export function cylinderVolume(radius, height) {
  return Math.PI * radius * radius * height;
}
export function cylinderArea(radius, height) {
  return 2 * Math.PI * radius * (radius + height);
}
export function coneMesh(radius, height, segments = 48, capped = true, name = 'cone') {
  requirePositive('radius', radius);
  requirePositive('height', height);
  requireSegments('segments', segments);
  const verts = [];
  const h = height / 2;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    verts.push(new Vec3(radius * Math.cos(a), radius * Math.sin(a), -h));
  }
  const apex = verts.length;
  verts.push(new Vec3(0, 0, h));
  const mesh = new Mesh(verts, [], name);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    mesh.addFace(i, j, apex);
  }
  if (capped) {
    const center = mesh.addVertex(new Vec3(0, 0, -h));
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      mesh.addFace(center, j, i);
    }
  }
  return mesh.ensureOutward();
}
export function coneVolume(radius, height) {
  return (Math.PI * radius * radius * height) / 3;
}
export function coneArea(radius, height) {
  const slant = Math.sqrt(radius * radius + height * height);
  return Math.PI * radius * (radius + slant);
}
export function frustumMesh(radiusBottom, radiusTop, height, segments = 48, name = 'frustum') {
  requirePositive('radiusBottom', radiusBottom);
  if (radiusTop < 0) throw new RangeError('radiusTop must be >= 0');
  requirePositive('height', height);
  requireSegments('segments', segments);
  if (radiusTop === 0) return coneMesh(radiusBottom, height, segments, true, name);
  const verts = [];
  const h = height / 2;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    verts.push(new Vec3(radiusBottom * Math.cos(a), radiusBottom * Math.sin(a), -h));
  }
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    verts.push(new Vec3(radiusTop * Math.cos(a), radiusTop * Math.sin(a), h));
  }
  const mesh = new Mesh(verts, [], name);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    mesh.addQuad(i, j, segments + j, segments + i);
  }
  const bc = mesh.addVertex(new Vec3(0, 0, -h));
  const tc = mesh.addVertex(new Vec3(0, 0, h));
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    mesh.addFace(bc, j, i);
    mesh.addFace(tc, segments + i, segments + j);
  }
  return mesh.ensureOutward();
}
export function frustumVolume(rb, rt, height) {
  return (Math.PI * height * (rb * rb + rb * rt + rt * rt)) / 3;
}
export function sphereMesh(radius, widthSegments = 48, heightSegments = 32, name = 'sphere') {
  requirePositive('radius', radius);
  requireSegments('widthSegments', widthSegments);
  requireSegments('heightSegments', heightSegments, 2);
  const verts = [new Vec3(0, 0, radius)];
  for (let iy = 1; iy < heightSegments; iy++) {
    const phi = (iy / heightSegments) * Math.PI;
    const z = radius * Math.cos(phi);
    const r = radius * Math.sin(phi);
    for (let ix = 0; ix < widthSegments; ix++) {
      const theta = (ix / widthSegments) * Math.PI * 2;
      verts.push(new Vec3(r * Math.cos(theta), r * Math.sin(theta), z));
    }
  }
  const bottom = verts.length;
  verts.push(new Vec3(0, 0, -radius));
  const mesh = new Mesh(verts, [], name);
  const ringStart = (iy) => 1 + (iy - 1) * widthSegments;
  for (let ix = 0; ix < widthSegments; ix++) {
    const j = (ix + 1) % widthSegments;
    mesh.addFace(0, ringStart(1) + j, ringStart(1) + ix);
  }
  for (let iy = 1; iy < heightSegments - 1; iy++) {
    const a0 = ringStart(iy);
    const b0 = ringStart(iy + 1);
    for (let ix = 0; ix < widthSegments; ix++) {
      const j = (ix + 1) % widthSegments;
      mesh.addQuad(a0 + ix, a0 + j, b0 + j, b0 + ix);
    }
  }
  const last = ringStart(heightSegments - 1);
  for (let ix = 0; ix < widthSegments; ix++) {
    const j = (ix + 1) % widthSegments;
    mesh.addFace(bottom, last + ix, last + j);
  }
  return mesh.ensureOutward();
}
export function sphereVolume(radius) {
  return (4 / 3) * Math.PI * radius ** 3;
}
export function sphereArea(radius) {
  return 4 * Math.PI * radius * radius;
}
export function torusMesh(majorRadius, minorRadius, majorSegments = 64, minorSegments = 32, name = 'torus') {
  requirePositive('majorRadius', majorRadius);
  requirePositive('minorRadius', minorRadius);
  requireSegments('majorSegments', majorSegments);
  requireSegments('minorSegments', minorSegments);
  const verts = [];
  for (let i = 0; i < majorSegments; i++) {
    const u = (i / majorSegments) * Math.PI * 2;
    for (let j = 0; j < minorSegments; j++) {
      const v = (j / minorSegments) * Math.PI * 2;
      const r = majorRadius + minorRadius * Math.cos(v);
      verts.push(new Vec3(r * Math.cos(u), r * Math.sin(u), minorRadius * Math.sin(v)));
    }
  }
  const mesh = new Mesh(verts, [], name);
  const idx = (i, j) => (i % majorSegments) * minorSegments + (j % minorSegments);
  for (let i = 0; i < majorSegments; i++) {
    for (let j = 0; j < minorSegments; j++) {
      mesh.addQuad(idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1));
    }
  }
  return mesh.ensureOutward();
}
export function torusVolume(majorRadius, minorRadius) {
  return 2 * Math.PI * Math.PI * majorRadius * minorRadius * minorRadius;
}
export function torusArea(majorRadius, minorRadius) {
  return 4 * Math.PI * Math.PI * majorRadius * minorRadius;
}
export function prismMesh(sides, radius, height, name = 'prism') {
  requireSegments('sides', sides);
  requirePositive('radius', radius);
  requirePositive('height', height);
  const verts = [];
  const h = height / 2;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    verts.push(new Vec3(radius * Math.cos(a), radius * Math.sin(a), -h));
  }
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    verts.push(new Vec3(radius * Math.cos(a), radius * Math.sin(a), h));
  }
  const mesh = new Mesh(verts, [], name);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    mesh.addQuad(i, j, sides + j, sides + i);
  }
  const bc = mesh.addVertex(new Vec3(0, 0, -h));
  const tc = mesh.addVertex(new Vec3(0, 0, h));
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    mesh.addFace(bc, j, i);
    mesh.addFace(tc, sides + i, sides + j);
  }
  return mesh.ensureOutward();
}
export function prismVolume(sides, radius, height) {
  return 0.5 * sides * radius * radius * Math.sin((2 * Math.PI) / sides) * height;
}
export function pyramidMesh(baseSize, height, name = 'pyramid') {
  requirePositive('baseSize', baseSize);
  requirePositive('height', height);
  const b = baseSize / 2;
  const h = height / 2;
  const verts = [
    new Vec3(-b, -b, -h), new Vec3(b, -b, -h), new Vec3(b, b, -h), new Vec3(-b, b, -h),
    new Vec3(0, 0, h),
  ];
  const mesh = new Mesh(verts, [], name);
  mesh.addQuad(0, 3, 2, 1);
  mesh.addFace(0, 1, 4);
  mesh.addFace(1, 2, 4);
  mesh.addFace(2, 3, 4);
  mesh.addFace(3, 0, 4);
  return mesh.ensureOutward();
}
export function capsuleMesh(radius, length, segments = 32, capSegments = 12, name = 'capsule') {
  requirePositive('radius', radius);
  requirePositive('length', length);
  requireSegments('segments', segments);
  const half = length / 2;
  const profile = [];
  for (let i = 0; i <= capSegments; i++) {
    const phi = Math.PI - (i / capSegments) * (Math.PI / 2);
    profile.push([radius * Math.sin(phi), -half + radius * Math.cos(phi)]);
  }
  for (let i = 1; i <= capSegments; i++) {
    const phi = Math.PI / 2 - (i / capSegments) * (Math.PI / 2);
    profile.push([radius * Math.sin(phi), half + radius * Math.cos(phi)]);
  }
  const verts = [];
  for (const [r, z] of profile) {
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      verts.push(new Vec3(r * Math.cos(a), r * Math.sin(a), z));
    }
  }
  const mesh = new Mesh(verts, [], name);
  for (let ring = 0; ring < profile.length - 1; ring++) {
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      const a = ring * segments + i;
      const b = ring * segments + j;
      const c = (ring + 1) * segments + j;
      const d = (ring + 1) * segments + i;
      if (profile[ring][0] < 1e-12) mesh.addFace(a, c, d);
      else if (profile[ring + 1][0] < 1e-12) mesh.addFace(a, b, c);
      else mesh.addQuad(a, b, c, d);
    }
  }
  return mesh.weld(1e-9).ensureOutward();
}
export function capsuleVolume(radius, length) {
  return Math.PI * radius * radius * length + sphereVolume(radius);
}
export class Solid {
  constructor(kind, params, mesh, analyticVolume, analyticArea) {
    this.kind = kind;
    this.params = params;
    this.mesh = mesh;
    this.analyticVolume = analyticVolume;
    this.analyticArea = analyticArea;
  }
  volume() {
    return this.analyticVolume;
  }
  area() {
    return this.analyticArea;
  }
  bounds() {
    return this.mesh.bounds();
  }
  centroid() {
    return this.mesh.centroid();
  }
}
export function makeSolid(kind, params = {}) {
  switch (kind) {
    case 'box': {
      const { sx = 1, sy = 1, sz = 1 } = params;
      return new Solid(kind, params, boxMesh(sx, sy, sz), boxVolume(sx, sy, sz), boxArea(sx, sy, sz));
    }
    case 'cylinder': {
      const { radius = 1, height = 2, segments = 64 } = params;
      return new Solid(kind, params, cylinderMesh(radius, height, segments), cylinderVolume(radius, height), cylinderArea(radius, height));
    }
    case 'sphere': {
      const { radius = 1, widthSegments = 64, heightSegments = 48 } = params;
      return new Solid(kind, params, sphereMesh(radius, widthSegments, heightSegments), sphereVolume(radius), sphereArea(radius));
    }
    case 'cone': {
      const { radius = 1, height = 2, segments = 64 } = params;
      return new Solid(kind, params, coneMesh(radius, height, segments), coneVolume(radius, height), coneArea(radius, height));
    }
    case 'torus': {
      const { majorRadius = 2, minorRadius = 0.5 } = params;
      return new Solid(kind, params, torusMesh(majorRadius, minorRadius), torusVolume(majorRadius, minorRadius), torusArea(majorRadius, minorRadius));
    }
    case 'prism': {
      const { sides = 6, radius = 1, height = 2 } = params;
      const side = 2 * radius * Math.sin(Math.PI / sides);
      const area = 2 * (prismVolume(sides, radius, 1)) + sides * side * height;
      return new Solid(kind, params, prismMesh(sides, radius, height), prismVolume(sides, radius, height), area);
    }
    default:
      throw new Error(`unknown solid kind ${kind}`);
  }
}
