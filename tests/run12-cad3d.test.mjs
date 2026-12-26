import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2, Vec3, triangleArea } from '../src/cad3d/vec.mjs';
import { Mat4, Quaternion } from '../src/cad3d/mat.mjs';
import { pointInMesh, meshRaycast } from '../src/cad3d/mesh.mjs';
import {
  boxMesh, cylinderMesh, sphereMesh, coneMesh, torusMesh, prismMesh,
  boxVolume, cylinderVolume, sphereVolume, coneVolume, torusVolume, prismVolume, makeSolid,
} from '../src/cad3d/primitives.mjs';
import { Profile2D, extrudeProfile, revolveProfile, loftProfiles, sweepProfile, pipeAlongPath, helixPath, polygonArea } from '../src/cad3d/profile.mjs';
import {
  sdfBox, sdfSphere, sdfCylinder, sdfUnion, sdfSubtract, sdfIntersect,
  sdfSmoothUnion, sdfChamferUnion, sdfVolumeEstimate, voxelizeSdf, CsgNode,
} from '../src/cad3d/sdf.mjs';
import { marchingCubes, estimateMeshQuality, voxelSurfaceMesh } from '../src/cad3d/marching.mjs';
import { exportStlAscii, importStlAscii, exportStlBinary, importStlBinary, exportObj, importObj, exportPlyAscii, importPlyAscii } from '../src/cad3d/io.mjs';
import { Sketch, rectangleSketch, triangleSketch } from '../src/cad3d/sketch.mjs';
import { FeatureTree, bracketPart } from '../src/cad3d/feature.mjs';
import { Assembly, Aabb, Bvh, meshesInterfere } from '../src/cad3d/assembly.mjs';
import { Plane, clipMeshByPlane, sectionSegments, crossSectionAtZ, measureAngleDeg, linearDimension, sliceVolumes } from '../src/cad3d/measure.mjs';
import { Camera, renderWireframeSvg, renderShadedSvg, extractEdges } from '../src/cad3d/render.mjs';

function approx(actual, expected, tol, msg = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${msg} expected ${expected} ±${tol}, got ${actual}`);
}
function relApprox(actual, expected, rel, msg = '') {
  approx(actual, expected, Math.abs(expected) * rel, msg);
}

test('vec/mat/quaternion algebra', () => {
  const a = new Vec3(1, 2, 3);
  const b = new Vec3(4, -1, 2);
  assert.equal(a.dot(b), 8);
  assert.ok(a.cross(b).dot(a) === 0 || Math.abs(a.cross(b).dot(a)) < 1e-12);
  const q = Quaternion.fromAxisAngle(Vec3.unitZ(), Math.PI / 2);
  const rotated = q.rotateVec3(Vec3.unitX());
  approx(rotated.x, 0, 1e-12);
  approx(rotated.y, 1, 1e-12);
  const m = Mat4.translation(1, 2, 3).multiply(Mat4.rotationZ(Math.PI / 2));
  const p = m.transformPoint(new Vec3(1, 0, 0));
  approx(p.x, 1, 1e-12);
  approx(p.y, 3, 1e-12);
  const inv = m.inverse();
  const back = inv.transformPoint(p);
  approx(back.x, 1, 1e-10);
  approx(back.y, 0, 1e-10);
  approx(triangleArea(Vec3.zero(), Vec3.unitX(), Vec3.unitY()), 0.5, 1e-12);
  const slerped = Quaternion.identity().slerp(q, 0.5).rotateVec3(Vec3.unitX());
  approx(slerped.x, Math.SQRT1_2, 1e-10);
});

test('box volume area centroid watertight', () => {
  const mesh = boxMesh(2, 3, 4);
  approx(mesh.volume(), boxVolume(2, 3, 4), 1e-9);
  approx(mesh.surfaceArea(), 52, 1e-9);
  assert.ok(mesh.centroid().length() < 1e-12);
  assert.ok(mesh.isWatertight());
  assert.equal(mesh.eulerCharacteristic(), 2);
});

test('cylinder volume approximates analytic', () => {
  const mesh = cylinderMesh(1.5, 4, 128);
  relApprox(mesh.volume(), cylinderVolume(1.5, 4), 0.002);
  assert.ok(mesh.isWatertight());
  approx(mesh.bounds().size.z, 4, 1e-12);
});

test('sphere volume and area approximate analytic', () => {
  const mesh = sphereMesh(2, 96, 64);
  relApprox(mesh.volume(), sphereVolume(2), 0.005);
  relApprox(mesh.surfaceArea(), 4 * Math.PI * 4, 0.005);
  assert.ok(mesh.weld(1e-9).isWatertight());
});

test('cone volume approximates analytic', () => {
  const mesh = coneMesh(2, 5, 128);
  relApprox(mesh.volume(), coneVolume(2, 5), 0.002);
  approx(mesh.centroid().z, -5 / 2 + 5 / 4, 0.02);
});

test('torus volume approximates analytic and genus euler', () => {
  const mesh = torusMesh(3, 1, 96, 48);
  relApprox(mesh.volume(), torusVolume(3, 1), 0.005);
  assert.equal(mesh.eulerCharacteristic(), 0);
  assert.ok(mesh.isWatertight());
});

test('prism volume exact for hexagon', () => {
  const mesh = prismMesh(6, 2, 3);
  approx(mesh.volume(), prismVolume(6, 2, 3), 1e-9);
  const solid = makeSolid('prism', { sides: 6, radius: 2, height: 3 });
  approx(solid.volume(), mesh.volume(), 1e-9);
});

test('extrude rectangle and L profile volume', () => {
  const rect = Profile2D.rectangle(4, 2);
  const mesh = extrudeProfile(rect, 3);
  approx(mesh.volume(), 24, 1e-9);
  assert.ok(mesh.isWatertight());
  const lShape = new Profile2D([[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]]);
  approx(polygonArea(lShape.points), 5, 1e-12);
  const lMesh = extrudeProfile(lShape, 2);
  approx(lMesh.volume(), 10, 1e-9);
  assert.ok(lMesh.isWatertight());
});

test('revolve profile makes cylinder-like solid', () => {
  const profile = [[0.001, -1], [2, -1], [2, 1], [0.001, 1]];
  const mesh = revolveProfile(profile, 96, Math.PI * 2, { closedProfile: true });
  relApprox(mesh.volume(), Math.PI * 4 * 2, 0.01);
});

test('loft between squares volume', () => {
  const small = Profile2D.rectangle(2, 2);
  const big = Profile2D.rectangle(4, 4);
  const mesh = loftProfiles([{ points: small.points, z: 0 }, { points: big.points, z: 3 }]);
  const expected = (3 / 3) * (4 + 16 + Math.sqrt(4 * 16));
  approx(mesh.volume(), expected, 1e-8);
  assert.ok(mesh.isWatertight());
});

test('sweep pipe along straight and helix path', () => {
  const straight = pipeAlongPath([new Vec3(0, 0, 0), new Vec3(0, 0, 5)], 1, 64);
  relApprox(straight.volume(), Math.PI * 5, 0.01);
  const helix = sweepProfile(Profile2D.circle(0.25, 24), helixPath(2, 4, 2, 24));
  assert.ok(helix.volume() > 0.5);
  assert.ok(helix.faces.length > 100);
});

test('CSG subtract cylinder hole from box volume via marching cubes', () => {
  const box = sdfBox(Vec3.zero(), new Vec3(2, 2, 0.5));
  const hole = sdfCylinder(Vec3.zero(), 0.5, 2);
  const sdf = sdfSubtract(box, hole);
  const mesh = marchingCubes(sdf, new Vec3(-2.4, -2.4, -1), new Vec3(2.4, 2.4, 1), 64);
  const expected = 4 * 4 * 1 - Math.PI * 0.25 * 1;
  relApprox(mesh.volume(), expected, 0.03);
  const quality = estimateMeshQuality(mesh);
  assert.ok(quality.faces > 200);
});

test('CSG union and intersect volumes via voxel estimate', () => {
  const a = sdfSphere(new Vec3(-0.7, 0, 0), 1);
  const b = sdfSphere(new Vec3(0.7, 0, 0), 1);
  const min = new Vec3(-2, -1.4, -1.4);
  const max = new Vec3(2, 1.4, 1.4);
  const unionVol = sdfVolumeEstimate(sdfUnion(a, b), min, max, 72);
  const interVol = sdfVolumeEstimate(sdfIntersect(a, b), min, max, 72);
  const single = sphereVolume(1);
  assert.ok(unionVol > single && unionVol < 2 * single);
  assert.ok(interVol > 0.2 && interVol < single);
  approx(unionVol + interVol, 2 * single, 0.35);
});

test('marching cubes sphere watertight-ish', () => {
  const mesh = marchingCubes(sdfSphere(Vec3.zero(), 1.5), new Vec3(-2, -2, -2), new Vec3(2, 2, 2), 56);
  relApprox(mesh.volume(), sphereVolume(1.5), 0.02);
  const quality = estimateMeshQuality(mesh);
  assert.equal(quality.boundaryEdges, 0);
  assert.equal(quality.nonManifoldEdges, 0);
  assert.ok(quality.watertight);
});

test('smooth union fillet and chamfer change volume monotonically', () => {
  const a = sdfSphere(new Vec3(-0.8, 0, 0), 1);
  const b = sdfSphere(new Vec3(0.8, 0, 0), 1);
  const min = new Vec3(-2.2, -1.5, -1.5);
  const max = new Vec3(2.2, 1.5, 1.5);
  const plain = sdfVolumeEstimate(sdfUnion(a, b), min, max, 64);
  const filleted = sdfVolumeEstimate(sdfSmoothUnion(a, b, 0.6), min, max, 64);
  const chamfered = sdfVolumeEstimate(sdfChamferUnion(a, b, 0.4), min, max, 64);
  assert.ok(filleted > plain);
  assert.ok(chamfered >= plain - 0.05);
});

test('voxel surface mesh and CsgNode', () => {
  const grid = voxelizeSdf(sdfBox(Vec3.zero(), new Vec3(1, 1, 1)), new Vec3(-1.55, -1.55, -1.55), new Vec3(1.55, 1.55, 1.55), 31);
  const mesh = voxelSurfaceMesh(grid);
  relApprox(mesh.volume(), 8, 0.08);
  const node = CsgNode.subtract(
    CsgNode.leaf(sdfBox(Vec3.zero(), new Vec3(1, 1, 1))),
    CsgNode.leaf(sdfSphere(Vec3.zero(), 0.5)),
  );
  assert.ok(node.evaluate(Vec3.zero()) > 0);
  assert.ok(node.evaluate(new Vec3(0.9, 0, 0)) < 0);
  assert.equal(node.nodeCount(), 3);
});

test('STL ascii and binary roundtrip preserve volume', () => {
  const mesh = cylinderMesh(1, 3, 48);
  const ascii = exportStlAscii(mesh, 'cyl');
  assert.ok(ascii.startsWith('solid cyl'));
  const backAscii = importStlAscii(ascii);
  relApprox(backAscii.volume(), mesh.volume(), 1e-6);
  const binary = exportStlBinary(mesh);
  assert.equal(binary.length, 84 + mesh.faces.length * 50);
  const backBinary = importStlBinary(binary);
  relApprox(backBinary.volume(), mesh.volume(), 1e-5);
  assert.equal(backBinary.faces.length, mesh.faces.length);
});

test('OBJ and PLY roundtrip', () => {
  const mesh = boxMesh(2, 2, 2);
  const obj = exportObj(mesh);
  assert.ok(obj.includes('vn '));
  const back = importObj(obj);
  approx(back.volume(), 8, 1e-9);
  const ply = exportPlyAscii(mesh);
  const backPly = importPlyAscii(ply);
  approx(backPly.volume(), 8, 1e-9);
});

test('sketch rectangle solver converges', () => {
  const sketch = rectangleSketch(4, 3);
  const result = sketch.solve();
  assert.ok(result.converged, `residual ${result.residual}`);
  assert.ok(result.residual < 1e-8);
  const pts = sketch.points;
  approx(pts[0].distanceTo(pts[1]), 4, 1e-7);
  approx(pts[1].distanceTo(pts[2]), 3, 1e-7);
  approx(pts[2].x, 4, 1e-7);
  approx(pts[2].y, 3, 1e-7);
});

test('sketch distance angle coincident constraints converge', () => {
  const sketch = new Sketch();
  const a = sketch.addPoint(0, 0);
  const b = sketch.addPoint(2.5, 0.4);
  const c = sketch.addPoint(0.3, 2.2);
  const d = sketch.addPoint(1, 1);
  sketch.fixPoint(a);
  sketch.horizontal(a, b);
  sketch.distance(a, b, 3);
  sketch.distance(a, c, 3);
  sketch.angle(b, a, c, Math.PI / 2);
  sketch.coincident(d, c);
  const result = sketch.solve();
  assert.ok(result.converged, `residual ${result.residual}`);
  approx(sketch.points[d].distanceTo(sketch.points[c]), 0, 1e-7);
  approx(sketch.points[c].y, 3, 1e-6);
  const tri = triangleSketch(3, 4, 5);
  const triResult = tri.solve();
  assert.ok(triResult.converged);
  approx(tri.points[0].distanceTo(tri.points[2]), 4, 1e-6);
});

test('feature tree recompute after parameter change', () => {
  const tree = new FeatureTree('block');
  tree.addParameter('width', 2);
  tree.addParameter('height', 3);
  tree.addBox('base', ['width', 'height', 1]);
  tree.addTransform('moved', 'base', () => Mat4.translation(10, 0, 0));
  const first = tree.finalMesh();
  approx(first.volume(), 6, 1e-9);
  approx(first.centroid().x, 10, 1e-9);
  const countsBefore = tree.features.map((f) => f.computeCount);
  tree.recompute();
  assert.deepEqual(tree.features.map((f) => f.computeCount), countsBefore);
  tree.setParameter('width', 4);
  const second = tree.finalMesh();
  approx(second.volume(), 12, 1e-9);
  assert.ok(tree.features[0].computeCount > countsBefore[0]);
});

test('bracket feature tree with CSG hole volume', () => {
  const tree = bracketPart();
  const volume = tree.volume();
  const expected = 4 * 3 * 0.6 - Math.PI * 0.45 * 0.45 * 0.6;
  relApprox(volume, expected, 0.04);
  tree.setParameter('holeRadius', 0.9);
  assert.ok(tree.volume() < volume);
});

test('assembly interference and clearance', () => {
  const assembly = new Assembly();
  assembly.addPart('a', boxMesh(2, 2, 2));
  assembly.addPart('b', boxMesh(2, 2, 2), Mat4.translation(1, 0, 0));
  assembly.addPart('c', boxMesh(2, 2, 2), Mat4.translation(10, 0, 0));
  const pairs = assembly.interferencePairs();
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].a, 'a');
  assert.equal(pairs[0].b, 'b');
  approx(assembly.clearanceBetween('a', 'c'), 8, 1e-12);
  approx(assembly.totalVolume(), 24, 1e-9);
  assert.ok(!meshesInterfere(boxMesh(1, 1, 1), boxMesh(1, 1, 1).translated(5, 0, 0)).interferes);
});

test('BVH raycast and AABB queries', () => {
  const mesh = sphereMesh(2, 48, 32);
  const bvh = Bvh.fromMesh(mesh);
  const hit = bvh.raycast(new Vec3(-10, 0, 0), Vec3.unitX());
  assert.ok(hit);
  approx(hit.t, 8, 0.05);
  assert.ok(bvh.depth() > 2);
  const box = new Aabb(new Vec3(1.5, -1, -1), new Vec3(2.5, 1, 1));
  assert.ok(bvh.queryAabb(box).length > 0);
  assert.ok(pointInMesh(mesh, Vec3.zero()));
  assert.ok(!pointInMesh(mesh, new Vec3(5, 0, 0)));
  const direct = meshRaycast(boxMesh(2, 2, 2), new Vec3(-5, 0, 0), Vec3.unitX());
  approx(direct.t, 4, 1e-9);
});

test('section clipping halves box and measures area', () => {
  const mesh = boxMesh(4, 2, 2);
  const plane = Plane.yz(0);
  const clipped = clipMeshByPlane(mesh, plane, true, true);
  approx(clipped.volume(), 8, 1e-8);
  const segments = sectionSegments(mesh, plane);
  assert.ok(segments.length >= 4);
  const section = crossSectionAtZ(cylinderMesh(2, 4, 96), 0);
  relApprox(section.area, Math.PI * 4, 0.01);
  const slices = sliceVolumes(mesh, plane);
  approx(slices.positive + slices.negative, 16, 1e-8);
});

test('measure angle and dimension labels', () => {
  approx(measureAngleDeg(Vec3.unitX(), Vec3.zero(), Vec3.unitY()), 90, 1e-10);
  const dim = linearDimension(Vec3.zero(), new Vec3(3, 4, 0));
  approx(dim.value, 5, 1e-12);
  assert.equal(dim.label, '5.00 mm');
});

test('wireframe and shaded SVG projection', () => {
  const mesh = boxMesh(2, 2, 2);
  const svg = renderWireframeSvg(mesh, { camera: Camera.isometric(), title: 'box' });
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('<line'));
  assert.ok(svg.includes('<title>box</title>'));
  const shaded = renderShadedSvg(sphereMesh(1, 24, 16), { wireframe: true });
  assert.ok(shaded.includes('<polygon'));
  assert.equal(extractEdges(mesh).length, 18);
  assert.equal(extractEdges(mesh, 30).length, 12);
});

test('mesh transform normals and subdivision preserve volume', () => {
  const mesh = boxMesh(2, 2, 2);
  const moved = mesh.transformed(Mat4.translation(5, 0, 0).multiply(Mat4.rotationZ(Math.PI / 4)));
  approx(moved.volume(), 8, 1e-9);
  approx(moved.centroid().x, 5, 1e-9);
  for (const n of mesh.vertexNormals()) approx(n.length(), 1, 1e-9);
  const subdivided = mesh.subdivide();
  approx(subdivided.volume(), 8, 1e-9);
  assert.equal(subdivided.faces.length, mesh.faces.length * 4);
  const smoothed = sphereMesh(1, 24, 16).smooth(2, 0.3, true);
  assert.ok(smoothed.volume() > 3.5);
});
