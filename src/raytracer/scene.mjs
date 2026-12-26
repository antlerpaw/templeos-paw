import { Vec3, degreesToRadians } from './vec.mjs';
import { Sphere, Plane, Box, Triangle, Quad, Disc, Cylinder, Translate, RotateY } from './primitives.mjs';
import { BVH } from './bvh.mjs';
import { materialFromJSON, Lambertian, Metal, Dielectric, Emissive } from './material.mjs';
import { Camera } from './camera.mjs';
import { RNG } from './rng.mjs';
export class Scene {
  constructor(opts = {}) {
    this.objects = opts.objects || [];
    this.background = opts.background || { type: 'gradient', top: [0.5, 0.7, 1], bottom: [1, 1, 1] };
    this.cameraSpec = opts.camera || null;
    this.name = opts.name || 'scene';
    this.settings = opts.settings || {};
    this.rebuild();
  }
  rebuild() {
    this.bvh = new BVH(this.objects);
    this.lights = this.objects.filter((o) => o.isLight && o.isLight());
    return this;
  }
  add(object) { this.objects.push(object); this.rebuild(); return this; }
  hit(ray, tMin = 0.001, tMax = Infinity) { return this.bvh.hit(ray, tMin, tMax); }
  occluded(ray, tMin, tMax, ignore = null) { return this.bvh.anyHit(ray, tMin, tMax, ignore); }
  backgroundColor(ray) {
    const bg = this.background;
    if (!bg || bg.type === 'none' || bg.type === 'black') return Vec3.zero();
    if (bg.type === 'solid') return Vec3.of(bg.color);
    if (bg.type === 'gradient') {
      const unit = ray.direction.normalized();
      const t = 0.5 * (unit.y + 1);
      return Vec3.of(bg.bottom).lerp(Vec3.of(bg.top), t);
    }
    if (bg.type === 'sky') {
      const unit = ray.direction.normalized();
      const t = Math.max(0, unit.y);
      const horizon = Vec3.of(bg.horizon || [0.9, 0.95, 1]);
      const zenith = Vec3.of(bg.zenith || [0.2, 0.45, 0.9]);
      let col = horizon.lerp(zenith, Math.pow(t, 0.6));
      if (bg.sunDirection) {
        const sunDir = Vec3.of(bg.sunDirection).normalized();
        const cos = Math.max(0, unit.dot(sunDir));
        col = col.add(Vec3.of(bg.sunColor || [1, 0.9, 0.7]).scale(Math.pow(cos, bg.sunSharpness ?? 350) * (bg.sunIntensity ?? 3)));
        col = col.add(Vec3.of(bg.sunColor || [1, 0.9, 0.7]).scale(Math.pow(cos, 8) * 0.15));
      }
      if (unit.y < 0) col = col.lerp(Vec3.of(bg.ground || [0.35, 0.3, 0.25]), Math.min(1, -unit.y * 3));
      return col;
    }
    return Vec3.zero();
  }
  makeCamera(aspectRatio) {
    return new Camera({ ...(this.cameraSpec || {}), aspectRatio: aspectRatio ?? this.cameraSpec?.aspectRatio ?? 16 / 9 });
  }
  stats() {
    return { name: this.name, objects: this.objects.length, lights: this.lights.length, bvh: this.bvh.stats };
  }
}
function requireField(spec, field, ctx) {
  if (spec[field] === undefined) throw new Error(`${ctx}: missing ${field}`);
  return spec[field];
}
export function primitiveFromJSON(spec, materials) {
  if (!spec || !spec.type) throw new Error('primitive missing type');
  const mat = spec.material !== undefined ? materialFromJSON(spec.material, materials) : new Lambertian([0.8, 0.8, 0.8]);
  let obj;
  switch (spec.type.toLowerCase()) {
    case 'sphere':
      obj = new Sphere(requireField(spec, 'center', 'sphere'), requireField(spec, 'radius', 'sphere'), mat, { center2: spec.center2, name: spec.name });
      break;
    case 'plane':
      obj = new Plane(spec.point || [0, 0, 0], spec.normal || [0, 1, 0], mat, { name: spec.name });
      break;
    case 'box':
      if (spec.center && spec.size) obj = Box.fromCenterSize(spec.center, spec.size, mat, { rotation: spec.rotation ? spec.rotation.map(degreesToRadians) : null, name: spec.name });
      else obj = new Box(requireField(spec, 'min', 'box'), requireField(spec, 'max', 'box'), mat, { rotation: spec.rotation ? spec.rotation.map(degreesToRadians) : null, name: spec.name });
      break;
    case 'triangle':
      obj = new Triangle(requireField(spec, 'v0', 'triangle'), requireField(spec, 'v1', 'triangle'), requireField(spec, 'v2', 'triangle'), mat, { normals: spec.normals, uvs: spec.uvs, doubleSided: spec.doubleSided, name: spec.name });
      break;
    case 'quad':
      if (spec.center) obj = Quad.fromCenter(spec.center, requireField(spec, 'u', 'quad'), requireField(spec, 'v', 'quad'), mat, { name: spec.name });
      else obj = new Quad(requireField(spec, 'corner', 'quad'), requireField(spec, 'u', 'quad'), requireField(spec, 'v', 'quad'), mat, { name: spec.name });
      break;
    case 'disc': case 'disk':
      obj = new Disc(requireField(spec, 'center', 'disc'), spec.normal || [0, 1, 0], requireField(spec, 'radius', 'disc'), mat, { name: spec.name });
      break;
    case 'cylinder':
      obj = new Cylinder(requireField(spec, 'base', 'cylinder'), spec.axis || [0, 1, 0], requireField(spec, 'radius', 'cylinder'), requireField(spec, 'height', 'cylinder'), mat, { capped: spec.capped, name: spec.name });
      break;
    case 'mesh': {
      const verts = requireField(spec, 'vertices', 'mesh');
      const indices = requireField(spec, 'indices', 'mesh');
      const tris = [];
      for (let i = 0; i + 2 < indices.length; i += 3) {
        tris.push(new Triangle(verts[indices[i]], verts[indices[i + 1]], verts[indices[i + 2]], mat, { name: spec.name }));
      }
      obj = new BVH(tris);
      obj.material = mat;
      break;
    }
    default: throw new Error(`unknown primitive type: ${spec.type}`);
  }
  if (spec.rotateY) obj = new RotateY(obj, spec.rotateY);
  if (spec.translate) obj = new Translate(obj, spec.translate);
  return obj;
}
export function loadScene(spec) {
  if (typeof spec === 'string') spec = JSON.parse(spec);
  if (!spec || typeof spec !== 'object') throw new Error('scene spec must be object or JSON string');
  const materials = {};
  if (spec.materials) {
    for (const [name, mspec] of Object.entries(spec.materials)) materials[name] = materialFromJSON({ ...mspec, name }, materials);
  }
  const objects = (spec.objects || []).map((o) => primitiveFromJSON(o, materials));
  return new Scene({ objects, background: spec.background, camera: spec.camera, name: spec.name, settings: spec.settings || {} });
}
export function validateSceneSpec(spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object') return ['spec not object'];
  if (!Array.isArray(spec.objects)) errors.push('objects must be array');
  else spec.objects.forEach((o, i) => { if (!o.type) errors.push(`objects[${i}] missing type`); });
  if (spec.camera && spec.camera.vfov !== undefined && (spec.camera.vfov <= 0 || spec.camera.vfov >= 180)) errors.push('camera.vfov out of range');
  return errors;
}
export function cornellBoxScene() {
  const red = new Lambertian([0.65, 0.05, 0.05], 'red');
  const white = new Lambertian([0.73, 0.73, 0.73], 'white');
  const green = new Lambertian([0.12, 0.45, 0.15], 'green');
  const light = new Emissive([1, 1, 1], 15, 'light');
  const objects = [
    new Quad([0, 0, 0], [0, 555, 0], [0, 0, 555], green, { name: 'left' }),
    new Quad([555, 0, 555], [0, 555, 0], [0, 0, -555], red, { name: 'right' }),
    new Quad([0, 0, 0], [555, 0, 0], [0, 0, 555], white, { name: 'floor' }),
    new Quad([555, 555, 555], [-555, 0, 0], [0, 0, -555], white, { name: 'ceiling' }),
    new Quad([0, 0, 555], [555, 0, 0], [0, 555, 0], white, { name: 'back' }),
    new Quad([213, 554, 227], [130, 0, 0], [0, 0, 105], light, { name: 'light' }),
    new Translate(new RotateY(Box.fromCenterSize([0, 82.5, 0], [165, 165, 165], white), 15), [265, 0, 295]),
    new Translate(new RotateY(Box.fromCenterSize([0, 165, 0], [165, 330, 165], white), -18), [130, 0, 65]),
  ];
  return new Scene({
    name: 'cornell', objects, background: { type: 'black' },
    camera: { lookFrom: [278, 278, -800], lookAt: [278, 278, 0], vfov: 40 },
    settings: { width: 400, height: 400, samplesPerPixel: 64, maxDepth: 20 },
  });
}
export function threeSpheresScene() {
  const ground = new Lambertian({ type: 'checker', scale: 0.32, even: [0.2, 0.3, 0.1], odd: [0.9, 0.9, 0.9] });
  const objects = [
    new Sphere([0, -1000, 0], 1000, ground, { name: 'ground' }),
    new Sphere([0, 1, 0], 1, new Dielectric(1.5), { name: 'glass' }),
    new Sphere([-4, 1, 0], 1, new Lambertian([0.4, 0.2, 0.1]), { name: 'diffuse' }),
    new Sphere([4, 1, 0], 1, new Metal([0.7, 0.6, 0.5], 0), { name: 'metal' }),
  ];
  return new Scene({
    name: 'three-spheres', objects,
    camera: { lookFrom: [13, 2, 3], lookAt: [0, 0, 0], vfov: 20, aperture: 0.1, focusDistance: 10 },
  });
}
export function randomSpheresScene(seed = 42, count = 80) {
  const rng = new RNG(seed);
  const objects = [new Sphere([0, -1000, 0], 1000, new Lambertian([0.5, 0.5, 0.5]))];
  for (let a = -6; a < 6 && objects.length < count; a++) {
    for (let b = -6; b < 6 && objects.length < count; b++) {
      const choose = rng.nextFloat();
      const center = new Vec3(a + 0.9 * rng.nextFloat(), 0.2, b + 0.9 * rng.nextFloat());
      if (center.distanceTo(new Vec3(4, 0.2, 0)) <= 0.9) continue;
      let mat;
      if (choose < 0.7) mat = new Lambertian(rng.color().mul(rng.color()));
      else if (choose < 0.9) mat = new Metal(rng.color(0.5, 1), rng.range(0, 0.5));
      else mat = new Dielectric(1.5);
      const center2 = choose < 0.7 ? center.add(new Vec3(0, rng.range(0, 0.5), 0)) : null;
      objects.push(new Sphere(center, 0.2, mat, { center2 }));
    }
  }
  objects.push(new Sphere([0, 1, 0], 1, new Dielectric(1.5)));
  objects.push(new Sphere([-4, 1, 0], 1, new Lambertian([0.4, 0.2, 0.1])));
  objects.push(new Sphere([4, 1, 0], 1, new Metal([0.7, 0.6, 0.5], 0)));
  return new Scene({ name: 'random-spheres', objects, camera: { lookFrom: [13, 2, 3], lookAt: [0, 0, 0], vfov: 20, aperture: 0.1, focusDistance: 10 } });
}
export function emissiveScene() {
  const objects = [
    new Sphere([0, -1000, 0], 1000, new Lambertian([0.5, 0.5, 0.5])),
    new Sphere([0, 2, 0], 1, new Lambertian([0.7, 0.3, 0.3])),
    new Quad([3, 1, -2], [2, 0, 0], [0, 2, 0], new Emissive([1, 1, 1], 4), { name: 'light-quad' }),
    new Sphere([-3, 3, -2], 0.8, new Emissive([1, 0.8, 0.6], 6), { name: 'light-sphere' }),
  ];
  return new Scene({ name: 'emissive', objects, background: { type: 'black' }, camera: { lookFrom: [0, 2, 8], lookAt: [0, 1.5, 0], vfov: 40 } });
}
export function meshBoxScene() {
  const spec = {
    name: 'mesh-box',
    materials: { wall: { type: 'lambertian', albedo: [0.8, 0.8, 0.8] } },
    objects: [
      { type: 'plane', point: [0, 0, 0], normal: [0, 1, 0], material: 'wall' },
      { type: 'box', center: [0, 0.5, 0], size: [1, 1, 1], rotation: [0, 30, 0], material: { type: 'metal', albedo: [0.8, 0.85, 0.88], fuzz: 0.1 } },
      { type: 'triangle', v0: [-2, 0, -2], v1: [2, 0, -2], v2: [0, 2, -2], material: { type: 'lambertian', albedo: [0.2, 0.4, 0.8] } },
    ],
    camera: { lookFrom: [0, 2, 6], lookAt: [0, 0.5, 0], vfov: 45 },
  };
  return loadScene(spec);
}
