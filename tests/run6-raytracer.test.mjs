import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Vec3, Mat3, RNG, pixelRNG, halton, Ray, AABB, Sphere, Plane, Box, Triangle, Quad, Disc, Cylinder,
  BVH, bruteForceHit, Lambertian, Metal, Dielectric, Emissive, Glossy, Camera, OrthographicCamera,
  Scene, loadScene, cornellBoxScene, threeSpheresScene, emissiveScene, validateSceneSpec,
  pathTrace, render, renderToPPM, HDRImage, imageToPPM, parsePPM, toneMap, acesFilmic, reinhard,
  cosineHemisphere, cosineHemispherePdf, powerHeuristic, fresnelDielectric, schlickApprox,
  CheckerTexture, NoiseTexture, ImageTexture, parseOBJ, meshToOBJ, uvSphereMesh, cubeMesh, torusMesh, icosphereMesh,
  sdfSphere, sdfBox, sdfSmoothUnion, SDFPrimitive, EnvironmentMap, directionToEquirect, equirectToDirection,
  PointLight, SpotLight, RectAreaLight, estimateAnalyticDirect, Transform, instanceGrid,
  applyToneMapping, bilateralFilter, gaussianBlur, bloom, resizeBilinear,
} from '../src/raytracer/index.mjs';
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);
const vecApprox = (v, exp, eps = 1e-6) => { approx(v.x, exp[0], eps); approx(v.y, exp[1], eps); approx(v.z, exp[2], eps); };

test('vec math: ops, reflect, refract, basis, matrix', () => {
  const a = new Vec3(1, 2, 3), b = new Vec3(4, -5, 6);
  vecApprox(a.add(b), [5, -3, 9]); approx(a.dot(b), 12);
  vecApprox(new Vec3(1, 0, 0).cross(new Vec3(0, 1, 0)), [0, 0, 1]);
  vecApprox(new Vec3(1, -1, 0).normalized().reflect(new Vec3(0, 1, 0)), [Math.SQRT1_2, Math.SQRT1_2, 0]);
  const refracted = new Vec3(0, -1, 0).refract(new Vec3(0, 1, 0), 1 / 1.5);
  vecApprox(refracted, [0, -1, 0], 1e-9);
  const basis = new Vec3(0, 1, 0).orthonormalBasis();
  approx(basis.u.dot(basis.v), 0, 1e-9); approx(basis.u.length(), 1, 1e-9);
  const m = Mat3.rotationY(Math.PI / 2);
  vecApprox(m.transform(new Vec3(1, 0, 0)), [0, 0, -1], 1e-9);
  vecApprox(m.multiply(m.inverse()).transform(new Vec3(2, 3, 4)), [2, 3, 4], 1e-9);
  approx(new Vec3(3, 4, 0).length(), 5);
  assert.ok(new Vec3(1e-9, 0, 0).nearZero());
});

test('rng deterministic, fork, distributions, halton', () => {
  const r1 = new RNG(42), r2 = new RNG(42);
  for (let i = 0; i < 100; i++) assert.equal(r1.nextFloat(), r2.nextFloat());
  const r3 = new RNG(43);
  assert.notEqual(new RNG(42).nextFloat(), r3.nextFloat());
  const forked = new RNG(7).fork('pixel');
  assert.equal(forked.nextFloat(), new RNG(7).fork('pixel').nextFloat());
  const rng = new RNG(1);
  for (let i = 0; i < 1000; i++) { const v = rng.nextFloat(); assert.ok(v >= 0 && v < 1); }
  approx(pixelRNG(3, 4, 0, 9).nextFloat(), pixelRNG(3, 4, 0, 9).nextFloat(), 0);
  const shuffled = new RNG(5).shuffle([1, 2, 3, 4, 5]);
  assert.deepEqual([...shuffled].sort(), [1, 2, 3, 4, 5]);
  approx(halton(0, 2), 0.5); approx(halton(1, 2), 0.25);
  const g = new RNG(11);
  let sum = 0; for (let i = 0; i < 4000; i++) sum += g.gaussian();
  assert.ok(Math.abs(sum / 4000) < 0.08);
});

test('sampling pdfs and fresnel', () => {
  const rng = new RNG(3);
  for (let i = 0; i < 200; i++) {
    const d = cosineHemisphere(rng.nextFloat(), rng.nextFloat());
    approx(d.length(), 1, 1e-9); assert.ok(d.z >= 0);
  }
  approx(cosineHemispherePdf(1), 1 / Math.PI);
  approx(powerHeuristic(1, 0.5, 1, 0.5), 0.5);
  approx(schlickApprox(1, 1.5), 0.04, 1e-9);
  assert.ok(fresnelDielectric(1, 1, 1.5) > 0.03 && fresnelDielectric(1, 1, 1.5) < 0.05);
  assert.equal(fresnelDielectric(0.1, 1.5, 1), 1);
});

test('ray and AABB slab test', () => {
  const ray = new Ray([0, 0, 5], [0, 0, -1]);
  vecApprox(ray.at(5), [0, 0, 0]);
  const box = new AABB([-1, -1, -1], [1, 1, 1]);
  assert.ok(box.hit(ray, 0.001, Infinity));
  assert.ok(!box.hit(new Ray([5, 0, 5], [0, 0, -1]), 0.001, Infinity));
  approx(box.surfaceArea(), 24); approx(box.volume(), 8);
  vecApprox(box.centroid(), [0, 0, 0]);
  const interval = box.hitInterval(ray, 0.001, Infinity);
  approx(interval.tMin, 4); approx(interval.tMax, 6);
});

test('primitives: sphere plane box triangle quad disc cylinder', () => {
  const mat = new Lambertian([0.8, 0.2, 0.2]);
  const sphere = new Sphere([0, 0, 0], 1, mat);
  const hit = sphere.hit(new Ray([0, 0, 5], [0, 0, -1]), 0.001, Infinity);
  approx(hit.t, 4); vecApprox(hit.normal, [0, 0, 1]); assert.ok(hit.frontFace);
  assert.equal(sphere.hit(new Ray([5, 0, 5], [0, 0, -1]), 0.001, Infinity), null);
  const plane = new Plane([0, -1, 0], [0, 1, 0], mat);
  approx(plane.hit(new Ray([0, 1, 0], [0, -1, 0]), 0.001, Infinity).t, 2);
  const box = Box.fromCenterSize([0, 0, 0], [2, 2, 2], mat);
  const bh = box.hit(new Ray([0, 0, 5], [0, 0, -1]), 0.001, Infinity);
  approx(bh.t, 4); vecApprox(bh.normal, [0, 0, 1]);
  const tri = new Triangle([-1, -1, 0], [1, -1, 0], [0, 1, 0], mat);
  const th = tri.hit(new Ray([0, 0, 5], [0, 0, -1]), 0.001, Infinity);
  assert.ok(th); approx(th.t, 5); approx(th.barycentric.reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.equal(tri.hit(new Ray([5, 5, 5], [0, 0, -1]), 0.001, Infinity), null);
  const quad = Quad.fromCenter([0, 0, 0], [2, 0, 0], [0, 2, 0], mat);
  approx(quad.hit(new Ray([0.5, 0.5, 5], [0, 0, -1]), 0.001, Infinity).t, 5);
  assert.equal(quad.hit(new Ray([2, 0, 5], [0, 0, -1]), 0.001, Infinity), null);
  const disc = new Disc([0, 0, 0], [0, 0, 1], 1, mat);
  assert.ok(disc.hit(new Ray([0, 0, 5], [0, 0, -1]), 0.001, Infinity));
  assert.equal(disc.hit(new Ray([2, 0, 5], [0, 0, -1]), 0.001, Infinity), null);
  const cyl = new Cylinder([0, -1, 0], [0, 1, 0], 1, 2, mat);
  const ch = cyl.hit(new Ray([0, 0, 5], [0, 0, -1]), 0.001, Infinity);
  assert.ok(ch); approx(ch.t, 4, 1e-6);
  const moving = new Sphere([0, 0, 0], 1, mat, { center2: [0, 2, 0] });
  vecApprox(moving.centerAt(0.5), [0, 1, 0]);
});

test('BVH matches brute force on random scene', () => {
  const rng = new RNG(99);
  const mat = new Lambertian([0.5, 0.5, 0.5]);
  const objects = [];
  for (let i = 0; i < 60; i++) {
    objects.push(new Sphere([rng.range(-5, 5), rng.range(-3, 3), rng.range(-5, 0)], rng.range(0.2, 0.8), mat));
  }
  objects.push(new Plane([0, -3, 0], [0, 1, 0], mat));
  const bvh = new BVH(objects);
  assert.ok(bvh.stats.nodes > 1);
  assert.equal(bvh.stats.unboundedCount, 1);
  let hits = 0;
  for (let i = 0; i < 300; i++) {
    const ray = new Ray([rng.range(-4, 4), rng.range(-2, 2), 6], [rng.range(-0.4, 0.4), rng.range(-0.4, 0.4), -1]);
    const a = bvh.hit(ray, 0.001, Infinity);
    const b = bruteForceHit(objects, ray, 0.001, Infinity);
    assert.equal(!!a, !!b);
    if (a) { hits++; approx(a.t, b.t, 1e-9); }
  }
  assert.ok(hits > 20, `expected hits, got ${hits}`);
  assert.ok(bvh.anyHit(new Ray([0, 0, 6], [0, 0, -1]), 0.001, Infinity) === !!bvh.hit(new Ray([0, 0, 6], [0, 0, -1]), 0.001, Infinity));
});

test('materials scatter: lambert metal dielectric emissive glossy', () => {
  const rng = new RNG(2);
  const sphere = new Sphere([0, 0, 0], 1, new Lambertian([1, 0, 0]));
  const ray = new Ray([0, 0, 5], [0, 0, -1]);
  const hit = sphere.hit(ray, 0.001, Infinity);
  const scattered = sphere.material.scatter(ray, hit, rng);
  assert.ok(scattered.ray.direction.dot(hit.normal) > 0);
  vecApprox(scattered.attenuation, [1, 0, 0]);
  assert.ok(sphere.material.scatteringPdf(ray, hit, hit.normal) > 0);
  const metal = new Metal([0.9, 0.9, 0.9], 0);
  const ms = metal.scatter(ray, hit, rng);
  vecApprox(ms.ray.direction.normalized(), [0, 0, 1], 1e-9);
  assert.ok(ms.specular);
  const glass = new Dielectric(1.5);
  const gs = glass.scatter(ray, hit, new RNG(12345));
  assert.ok(gs.specular); approx(gs.ray.direction.length(), 1, 1e-6);
  const light = new Emissive([1, 0.5, 0], 4);
  vecApprox(light.emitted(0, 0, hit.point), [4, 2, 0]);
  assert.equal(light.scatter(ray, hit, rng), null);
  const glossy = new Glossy([0.8, 0.8, 0.8], 0.3, 0);
  assert.ok(glossy.evaluate(ray, hit, hit.normal).length() > 0);
  assert.ok(glossy.scatter(ray, hit, rng));
});

test('textures: checker noise image', () => {
  const checker = new CheckerTexture(1, [1, 1, 1], [0, 0, 0]);
  vecApprox(checker.value(0, 0, new Vec3(0.1, 0.1, 0.1)), [1, 1, 1]);
  vecApprox(checker.value(0, 0, new Vec3(1.1, 0.1, 0.1)), [0, 0, 0]);
  const noise = new NoiseTexture(2, [0, 0, 0], [1, 1, 1]);
  const n = noise.value(0, 0, new Vec3(0.3, 0.7, 1.2));
  assert.ok(n.x >= 0 && n.x <= 1);
  vecApprox(noise.value(0, 0, new Vec3(0.3, 0.7, 1.2)), n.toArray(), 0);
  const img = ImageTexture.fromPixels(2, 2, [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]]);
  assert.ok(img.value(0, 1, Vec3.zero()).x > 0.9);
});

test('camera: ray through center, DOF offsets, project, ortho', () => {
  const cam = new Camera({ lookFrom: [0, 0, 5], lookAt: [0, 0, 0], vfov: 40, aspectRatio: 1 });
  const ray = cam.getRay(0.5, 0.5, new RNG(1));
  vecApprox(ray.direction.normalized(), [0, 0, -1], 1e-9);
  const proj = cam.project(new Vec3(0, 0, 0));
  approx(proj.s, 0.5, 1e-9); approx(proj.t, 0.5, 1e-9); assert.ok(proj.inFrame);
  const dof = new Camera({ lookFrom: [0, 0, 5], lookAt: [0, 0, 0], vfov: 40, aspectRatio: 1, aperture: 1, focusDistance: 5 });
  const origins = new Set();
  const rng = new RNG(8);
  for (let i = 0; i < 20; i++) origins.add(dof.getRay(0.5, 0.5, rng).origin.toArray().join(','));
  assert.ok(origins.size > 10);
  const focusHit = dof.getRay(0.5, 0.5, new RNG(4));
  const t = (0 - focusHit.origin.z) / focusHit.direction.z;
  vecApprox(focusHit.at(t), [0, 0, 0], 1e-6);
  const ortho = new OrthographicCamera({ lookFrom: [0, 0, 5], lookAt: [0, 0, 0], viewWidth: 4, aspectRatio: 1 });
  vecApprox(ortho.getRay(0.5, 0.5).direction, [0, 0, -1]);
});

test('tone mapping and PPM roundtrip', () => {
  vecApprox(reinhard(new Vec3(1, 1, 1)), [0.5, 0.5, 0.5]);
  const aces = acesFilmic(new Vec3(10, 0.5, 0));
  assert.ok(aces.x <= 1 && aces.x > 0.9 && aces.z === 0);
  const mapped = toneMap(new Vec3(2, 1, 0.5), { operator: 'aces', exposure: 1 });
  assert.ok(mapped.x > mapped.y && mapped.y > mapped.z);
  const img = new HDRImage(4, 2);
  img.fill([0.25, 0.5, 0.75]);
  const ppm = imageToPPM(img, { toneMapped: true });
  assert.ok(ppm.startsWith('P3\n4 2\n255\n'));
  const parsed = parsePPM(ppm);
  assert.equal(parsed.width, 4); approx(parsed.get(0, 0).y, 128 / 255, 0.01);
  const binary = imageToPPM(img, { toneMapped: true, binary: true });
  assert.ok(Buffer.isBuffer(binary));
  const parsedBin = parsePPM(binary);
  approx(parsedBin.get(3, 1).z, parsed.get(3, 1).z, 0.01);
  const toned = applyToneMapping(img, { operator: 'reinhard' });
  assert.ok(toned.get(0, 0).x > 0 && toned.get(0, 0).x < 1);
});

test('scene loader JSON, named materials, presets, validation', () => {
  const scene = loadScene({
    name: 'json-scene',
    materials: { red: { type: 'lambertian', albedo: [1, 0, 0] }, glass: { type: 'glass', ior: 1.5 } },
    background: { type: 'solid', color: [0.1, 0.2, 0.3] },
    camera: { lookFrom: [0, 1, 6], lookAt: [0, 0, 0], vfov: 45 },
    objects: [
      { type: 'sphere', center: [0, 0, 0], radius: 1, material: 'red' },
      { type: 'box', center: [2, 0, 0], size: [1, 1, 1], rotation: [0, 30, 0], material: { type: 'metal', albedo: [0.8, 0.8, 0.8], fuzz: 0.1 } },
      { type: 'triangle', v0: [-2, -1, 0], v1: [-1, -1, 0], v2: [-1.5, 1, 0], material: 'glass' },
      { type: 'plane', point: [0, -1, 0], normal: [0, 1, 0], material: { type: 'lambertian', albedo: { type: 'checker', scale: 1, even: [1, 1, 1], odd: [0, 0, 0] } } },
      { type: 'quad', center: [0, 3, 0], u: [2, 0, 0], v: [0, 0, 2], material: { type: 'emissive', color: [1, 1, 1], intensity: 5 } },
    ],
  });
  assert.equal(scene.objects.length, 5);
  assert.equal(scene.lights.length, 1);
  assert.ok(scene.hit(new Ray([0, 0, 6], [0, 0, -1]), 0.001, Infinity));
  vecApprox(scene.backgroundColor(new Ray([0, 0, 0], [0, 0, -1])), [0.1, 0.2, 0.3]);
  assert.deepEqual(validateSceneSpec({ objects: [] }), []);
  assert.ok(validateSceneSpec({}).length > 0);
  assert.throws(() => loadScene({ objects: [{ type: 'nope' }] }), /unknown primitive/);
  assert.ok(cornellBoxScene().objects.length >= 8);
  assert.ok(threeSpheresScene().objects.length === 4);
  assert.equal(emissiveScene().lights.length, 2);
});

test('path tracing: background, emissive, diffuse bounce, RR stats', () => {
  const empty = new Scene({ objects: [], background: { type: 'solid', color: [0.2, 0.4, 0.6] } });
  vecApprox(pathTrace(new Ray([0, 0, 0], [0, 0, -1]), empty, new RNG(1)), [0.2, 0.4, 0.6]);
  const lightScene = new Scene({
    objects: [new Sphere([0, 0, -5], 1, new Emissive([1, 0.5, 0.25], 3))],
    background: { type: 'black' },
  });
  vecApprox(pathTrace(new Ray([0, 0, 0], [0, 0, -1]), lightScene, new RNG(1)), [3, 1.5, 0.75]);
  const diffuse = new Scene({
    objects: [
      new Sphere([0, 0, -5], 1, new Lambertian([1, 1, 1])),
      new Sphere([0, 5, 0], 1, new Emissive([1, 1, 1], 10)),
    ],
    background: { type: 'black' },
  });
  let sum = 0;
  for (let i = 0; i < 64; i++) sum += pathTrace(new Ray([0, 0, 0], [0, 0, -1]), diffuse, new RNG(i)).luminance();
  assert.ok(sum / 64 > 0.01, `diffuse radiance too low ${sum / 64}`);
  const stats = { rays: 0, hits: 0, bounces: 0, shadowRays: 0, rrTests: 0, rrKills: 0 };
  pathTrace(new Ray([0, 0, 0], [0, 0, -1]), diffuse, new RNG(2), { maxDepth: 20, minDepthForRR: 1 }, stats);
  assert.ok(stats.rays >= 1 && stats.hits >= 1);
});

test('render small deterministic image and PPM', () => {
  const scene = threeSpheresScene();
  const cam = scene.makeCamera(2);
  const opts = { width: 32, height: 16, samplesPerPixel: 4, maxDepth: 8, seed: 7 };
  const a = render(scene, cam, opts);
  const b = render(scene, scene.makeCamera(2), opts);
  assert.equal(a.image.width, 32);
  assert.ok(!a.image.hasNaN());
  assert.ok(a.image.averageLuminance() > 0.05);
  for (let i = 0; i < a.image.data.length; i++) approx(a.image.data[i], b.image.data[i], 0);
  assert.ok(a.stats.rays > 32 * 16);
  const { ppm } = renderToPPM(scene, scene.makeCamera(2), { ...opts, width: 16, height: 8, samplesPerPixel: 2 });
  assert.ok(ppm.startsWith('P3'));
  const cornell = cornellBoxScene();
  const c = render(cornell, cornell.makeCamera(1), { width: 24, height: 24, samplesPerPixel: 8, maxDepth: 10, seed: 3 });
  assert.ok(c.image.averageLuminance() > 0.001);
  assert.ok(!c.image.hasNaN());
  const normal = render(scene, scene.makeCamera(1), { width: 8, height: 8, samplesPerPixel: 1, mode: 'normal' });
  assert.ok(normal.image.maxLuminance() <= 1.01);
});

test('mesh OBJ roundtrip and generated meshes', () => {
  const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 4 2\n';
  const mesh = parseOBJ(obj);
  assert.equal(mesh.triangleCount(), 2);
  assert.ok(mesh.surfaceArea() > 0);
  const round = parseOBJ(meshToOBJ(mesh));
  assert.equal(round.triangleCount(), 2);
  assert.equal(uvSphereMesh(1, 12, 8).triangleCount(), 12 * 8 * 2);
  assert.equal(cubeMesh(2).triangleCount(), 12);
  assert.ok(torusMesh(1, 0.3, 16, 8).surfaceArea() > 1);
  assert.equal(icosphereMesh(1, 1).triangleCount(), 80);
  const prim = cubeMesh(2).toPrimitive(new Lambertian([1, 0, 0]));
  assert.ok(prim.hit(new Ray([0, 0, 5], [0, 0, -1]), 0.001, Infinity));
});

test('SDF primitives and CSG', () => {
  approx(sdfSphere(new Vec3(2, 0, 0), [0, 0, 0], 1), 1);
  assert.ok(sdfBox(new Vec3(0, 0, 0), [0, 0, 0], [1, 1, 1]) < 0);
  assert.ok(sdfSmoothUnion(0.5, 0.5, 0.5) < 0.5);
  const prim = new SDFPrimitive((p) => sdfSphere(p, [0, 0, 0], 1), new Lambertian([1, 1, 1]), new AABB([-1, -1, -1], [1, 1, 1]));
  const hit = prim.hit(new Ray([0, 0, 5], [0, 0, -1]), 0.001, Infinity);
  assert.ok(hit); approx(hit.t, 4, 0.01); vecApprox(hit.normal, [0, 0, 1], 0.01);
});

test('environment map, lights, transform, postprocess', () => {
  const dir = equirectToDirection(0.25, 0.5);
  const uv = directionToEquirect(dir);
  approx(uv.u, 0.25, 1e-9); approx(uv.v, 0.5, 1e-9);
  const env = EnvironmentMap.gradientSky(32, 16, [0, 0, 1], [1, 1, 1], [0, 0, 0], [0, 1, 0]);
  assert.ok(env.sampleDirection(new Vec3(0, 1, 0)).z > 0.5);
  const sample = env.sample(new RNG(4));
  assert.ok(sample.direction.length() > 0.99);
  const scene = new Scene({ objects: [new Sphere([0, 0, -5], 1, new Lambertian([1, 1, 1]))], background: { type: 'black' } });
  const ray = new Ray([0, 0, 0], [0, 0, -1]);
  const hit = scene.hit(ray, 0.001, Infinity);
  const direct = estimateAnalyticDirect(scene, hit, ray, [new PointLight([0, 5, -2], [1, 1, 1], 20)], new RNG(1));
  assert.ok(direct.luminance() > 0);
  const spot = new SpotLight([0, 5, 0], [0, 0, 0], { innerAngle: 10, outerAngle: 20 });
  assert.ok(spot.sample(new Vec3(0, 0, 0)).radiance.x > 0);
  assert.equal(spot.sample(new Vec3(10, 0, 0)).radiance.x, 0);
  const rect = new RectAreaLight([0, 3, 0], [2, 0, 0], [0, 0, 2], [1, 1, 1], 5);
  assert.ok(rect.sample(new Vec3(0, 0, 0), new RNG(2)).pdf > 0);
  const moved = Transform.translate(new Sphere([0, 0, 0], 1, new Lambertian([1, 0, 0])), [0, 0, -5]);
  approx(moved.hit(ray, 0.001, Infinity).t, 4, 1e-9);
  assert.equal(instanceGrid(new Sphere([0, 0, 0], 0.4, new Lambertian([1, 1, 1])), 2, 2, 1, [2, 2, 2]).length, 4);
  const img = new HDRImage(8, 8); img.fill([2, 1, 0.5]); img.set(4, 4, [10, 10, 10]);
  assert.ok(gaussianBlur(img, 1).get(4, 4).x < 10);
  assert.ok(bilateralFilter(img, 2, 0.5, 1).get(0, 0).x > 0);
  assert.ok(bloom(img, 1, 0.5, 2).get(4, 4).x >= 10);
  assert.equal(resizeBilinear(img, 4, 4).width, 4);
});
