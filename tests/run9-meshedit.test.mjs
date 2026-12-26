// run9-meshedit.test.mjs - no-deps tests (node:test + node:assert).
// Run: node --test tests/run9-meshedit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/meshedit/index.mjs';

const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const approxVec = (a, b, eps = 1e-6) =>
  a.every((v, i) => Math.abs(v - b[i]) <= eps);

// ---------- vec / mat ----------
test('vec math basics', () => {
  assert.deepEqual(M.add([1, 2, 3], [4, 5, 6]), [5, 7, 9]);
  assert.deepEqual(M.cross([1, 0, 0], [0, 1, 0]), [0, 0, 1]);
  assert.equal(M.dot([1, 2, 3], [4, 5, 6]), 32);
  assert.ok(approx(M.length(M.normalize([3, 0, 4])), 1));
  assert.ok(approx(M.angleBetween([1, 0, 0], [0, 1, 0]), Math.PI / 2));
  assert.ok(approxVec(M.rotateAroundAxis([1, 0, 0], [0, 1, 0], Math.PI / 2), [0, 0, -1], 1e-9));
  const hit = M.rayTriangle([0, 0, 5], [0, 0, -1], [-1, -1, 0], [1, -1, 0], [0, 1, 0]);
  assert.ok(hit && approx(hit.t, 5));
  assert.equal(M.rayTriangle([5, 5, 5], [0, 0, -1], [-1, -1, 0], [1, -1, 0], [0, 1, 0]), null);
});

test('mat4 compose / invert round-trip', () => {
  const m = M.matCompose([1, 2, 3], [0.3, -0.5, 0.8], [2, 1, 0.5]);
  const inv = M.matInvert(m);
  assert.ok(inv);
  const p = [0.4, -0.7, 1.2];
  assert.ok(approxVec(M.matTransformPoint(inv, M.matTransformPoint(m, p)), p, 1e-9));
  assert.ok(approxVec(M.matTransformPoint(M.matIdentity(), p), p));
});

// ---------- primitives + half-edge ----------
test('cube: counts, volume, area, euler, closed manifold', () => {
  const c = M.cube(2);
  assert.equal(c.vertexCount, 8);
  assert.equal(c.faceCount, 6);
  assert.equal(c.edgeCount(), 12);
  assert.ok(approx(c.volume(), 8));
  assert.ok(approx(c.surfaceArea(), 24));
  assert.equal(c.eulerCharacteristic(), 2);
  assert.ok(c.isClosed() && c.isManifold() && c.isConsistentlyOriented());
  assert.ok(c.validate().ok);
  assert.ok(approxVec(c.bounds().size, [2, 2, 2]));
});

test('half-edge structure: twins, loops, valence, genus', () => {
  const c = M.cube(1);
  const he = new M.HalfEdgeMesh(c);
  assert.equal(he.halfEdges.length, 24);
  assert.equal(he.edges.length, 12);
  assert.ok(he.validate().ok);
  assert.equal(he.genus(), 0);
  for (let v = 0; v < 8; v++) {
    assert.equal(he.vertexValence(v), 3);
    assert.equal(he.vertexFaces(v).length, 3);
    assert.equal(he.isBoundaryVertex(v), false);
  }
  assert.equal(he.faceLoop(0).length, 4);
  assert.ok(approx(he.dihedralAngle(0), Math.PI / 2));
  const torus = new M.HalfEdgeMesh(M.torus({ radialSegs: 12, tubeSegs: 8 }));
  assert.equal(torus.genus(), 1);
  assert.equal(torus.eulerCharacteristic(), 0);
});

test('half-edge boundary loops on open plane', () => {
  const p = M.plane({ segX: 3, segZ: 2 });
  const he = new M.HalfEdgeMesh(p);
  const loops = he.boundaryLoops();
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 10); // perimeter of 3x2 grid
  assert.ok(!p.isClosed());
  assert.ok(approxVec(p.faceNormal(0), [0, 1, 0]));
});

test('all primitives are valid; closed ones have positive volume', () => {
  const closed = ['box', 'cube', 'sphere', 'icosphere', 'cylinder', 'cone',
    'torus', 'prism', 'pyramid', 'capsule', 'tetrahedron', 'octahedron',
    'dodecahedron'];
  for (const name of closed) {
    const m = M.createPrimitive(name, {});
    assert.ok(m.validate().ok, `${name}: ${m.validate().issues}`);
    assert.ok(m.isClosed(), `${name} not closed`);
    assert.ok(m.volume() > 0, `${name} volume`);
    assert.ok(m.signedVolume() > 0, `${name} outward winding`);
  }
  const sphereVol = M.sphere({ radius: 0.5, widthSegs: 48, heightSegs: 32 }).volume();
  assert.ok(approx(sphereVol, (4 / 3) * Math.PI * 0.125, 0.01));
  const cylVol = M.cylinder({ radiusTop: 0.5, radiusBottom: 0.5, height: 2, radialSegs: 64 }).volume();
  assert.ok(approx(cylVol, Math.PI * 0.25 * 2, 0.01));
  assert.equal(M.dodecahedron(0.5).faceCount, 12);
  assert.equal(M.icosphere({ subdivisions: 2 }).faceCount, 320);
});

test('lathe, tube, heightfield, disc/annulus', () => {
  const cup = M.lathe([[0, -0.5], [0.4, -0.5], [0.4, 0.5], [0, 0.5]], { segs: 32 });
  assert.ok(cup.volume() > 0.4);
  const tube = M.tubeAlongPath([[0, 0, 0], [1, 0, 0], [1, 1, 0]], { radius: 0.1 });
  assert.ok(tube.isClosed() && tube.volume() > 0);
  const hf = M.heightfield({ segX: 8, segZ: 8, heightFn: (x, z) => Math.sin(x) * Math.cos(z) * 0.2 });
  assert.equal(hf.faceCount, 64);
  assert.ok(hf.bounds().size[1] > 0.1);
  assert.ok(approxVec(M.disc({ radius: 1 }).faceNormal(0), [0, 1, 0]));
  assert.ok(approxVec(M.disc({ radius: 1, innerRadius: 0.5 }).faceNormal(0), [0, 1, 0]));
});

// ---------- ops: extrude / inset / bevel ----------
test('extrude single face adds volume and stays closed', () => {
  const c = M.cube(1);
  const ex = M.extrudeFace(c, 0, { distance: 0.5 });
  assert.equal(ex.faceCount, 10);
  assert.equal(ex.vertexCount, 12);
  assert.ok(approx(ex.volume(), 1.5, 1e-9));
  assert.ok(ex.isClosed() && ex.validate().ok);
  // Original untouched (clone-on-write).
  assert.equal(c.faceCount, 6);
});

test('extrude region of adjacent faces shares interior edge', () => {
  const c = M.cube(1, 2); // subdivided faces
  const topFaces = [...M.selectFacesByNormal(c, [0, 1, 0], 0.01)];
  assert.equal(topFaces.length, 4);
  const ex = M.extrudeFaces(c, topFaces, { distance: 0.5 });
  assert.ok(ex.isClosed());
  assert.ok(approx(ex.volume(), 1.5, 1e-9));
});

test('extrude with scaleTop tapers', () => {
  const ex = M.extrudeFace(M.cube(1), 0, { distance: 1, scaleTop: 0.5 });
  assert.ok(ex.volume() > 1 && ex.volume() < 2);
  assert.ok(ex.isClosed());
});

test('inset face creates ring + cap', () => {
  const m = M.insetFaces(M.cube(1), [0], { amount: 0.25 });
  assert.equal(m.faceCount, 10); // 5 untouched + 4 ring + 1 cap
  assert.ok(m.isClosed());
  assert.ok(approx(m.volume(), 1, 1e-9)); // flat inset keeps volume
});

test('bevel chamfers every edge, stays closed, loses a little volume', () => {
  const c = M.cube(1);
  const bv = M.bevelMesh(c, { amount: 0.15 });
  // 6 caps + 12 edge quads + 8 vertex polygons
  assert.equal(bv.faceCount, 26);
  assert.equal(bv.vertexCount, 24);
  assert.ok(bv.isClosed() && bv.validate().ok);
  assert.ok(bv.volume() < 1 && bv.volume() > 0.4);
  assert.equal(bv.eulerCharacteristic(), 2);
  const rounded = M.roundedBevel(c, { amount: 0.12, levels: 1 });
  assert.ok(rounded.isClosed() && rounded.faceCount > bv.faceCount);
});

// ---------- subdivision ----------
test('catmull-clark: cube -> 24 quads, shrinks toward sphere-ish', () => {
  const c = M.cube(1);
  const cc1 = M.catmullClark(c);
  assert.equal(cc1.faceCount, 24);
  assert.equal(cc1.vertexCount, 26);
  assert.ok(cc1.isQuadMesh() && cc1.isClosed());
  const cc3 = M.subdivide(c, { levels: 3 });
  assert.equal(cc3.faceCount, 24 * 16);
  assert.ok(cc3.volume() < cc1.volume());
  assert.ok(cc3.volume() > 0.3);
  // Limit surface stays inside original bounds.
  const b = cc3.bounds();
  assert.ok(b.max[0] <= 0.5 + 1e-9 && b.min[0] >= -0.5 - 1e-9);
});

test('catmull-clark boundary rules keep open plane flat', () => {
  const p = M.plane({ segX: 2, segZ: 2 });
  const cc = M.catmullClark(p);
  assert.ok(cc.positions.every((v) => approx(v[1], 0, 1e-12)));
  assert.ok(!cc.isClosed());
});

test('loop subdivision quadruples triangles and smooths', () => {
  const ico = M.icosphere({ radius: 0.5, subdivisions: 1 });
  const loop = M.loopSubdivide(ico);
  assert.equal(loop.faceCount, ico.faceCount * 4);
  assert.ok(loop.isTriangleMesh() && loop.isClosed());
  assert.ok(loop.volume() > 0.35 && loop.volume() < 0.53);
});

test('simple subdivision and triangulate / quadify round-trip', () => {
  const c = M.cube(1);
  assert.equal(M.simpleSubdivide(c).faceCount, 24);
  const tri = M.triangulate(c);
  assert.equal(tri.faceCount, 12);
  assert.ok(tri.isTriangleMesh());
  const quad = M.quadify(tri);
  assert.equal(quad.faceCount, 6);
  assert.ok(quad.isQuadMesh());
  assert.ok(approx(quad.volume(), 1, 1e-9));
});

// ---------- boolean-ish ----------
test('BSP boolean union/subtract/intersect volumes', () => {
  const a = M.cube(1);
  const b = M.translate(M.cube(1), [0.5, 0, 0]);
  assert.ok(approx(M.booleanUnion(a, b).volume(), 1.5, 1e-6));
  assert.ok(approx(M.booleanSubtract(a, b).volume(), 0.5, 1e-6));
  assert.ok(approx(M.booleanIntersect(a, b).volume(), 0.5, 1e-6));
  // Disjoint union keeps both volumes; subtract disjoint = original.
  const far = M.translate(M.cube(1), [5, 0, 0]);
  assert.ok(approx(M.booleanUnion(a, far).volume(), 2, 1e-6));
  assert.ok(approx(M.booleanSubtract(a, far).volume(), 1, 1e-6));
  // Sphere minus cube-ish sanity.
  const s = M.sphere({ radius: 0.6, widthSegs: 24, heightSegs: 16 });
  const cut = M.booleanSubtract(s, M.cube(0.8));
  assert.ok(cut.volume() > 0 && cut.volume() < s.volume());
});

test('plane clip halves a cube and caps it; slice gives two solids', () => {
  const c = M.cube(1);
  const half = M.clipByPlane(c, [1, 0, 0], 0);
  assert.ok(approx(half.volume(), 0.5, 1e-6));
  assert.ok(half.isClosed());
  const [back, front] = M.sliceByPlane(c, [0, 1, 0], 0.1);
  assert.ok(approx(back.volume() + front.volume(), 1, 1e-6));
  assert.ok(back.isClosed() && front.isClosed());
});

test('pointInMesh and cullInside', () => {
  const c = M.cube(1);
  assert.ok(M.pointInMesh(c, [0, 0, 0]));
  assert.ok(!M.pointInMesh(c, [2, 0, 0]));
  const culled = M.cullInside(M.sphere({ widthSegs: 12, heightSegs: 8 }), c);
  assert.ok(culled.faceCount < 12 * 8);
});

// ---------- transforms / misc ops ----------
test('transforms: translate/rotate/scale/mirror/solidify', () => {
  const c = M.cube(1);
  assert.ok(approxVec(M.translate(c, [1, 2, 3]).centroid(), [1, 2, 3]));
  const rot = M.rotate(c, [0, Math.PI / 2, 0]);
  assert.ok(approx(rot.volume(), 1, 1e-9));
  assert.ok(approx(M.scaleMesh(c, 2).volume(), 8, 1e-9));
  assert.ok(approx(M.scaleMesh(c, [2, 1, 1]).volume(), 2, 1e-9));
  const half = M.clipByPlane(M.sphere({ widthSegs: 16, heightSegs: 12 }),
    [1, 0, 0], 0, { cap: false });
  const mirrored = M.mirror(half, { axis: 'x' });
  assert.ok(mirrored.isClosed());
  const solid = M.solidify(M.plane({ width: 1, depth: 1, segX: 2, segZ: 2 }), { thickness: 0.1 });
  assert.ok(solid.isClosed());
  assert.ok(approx(solid.volume(), 0.1, 0.02));
});

test('weld, compact, merge, components, fill holes, collapse', () => {
  const soup = M.meshFromTriangles(M.meshToTriangles(M.cube(1)));
  assert.equal(soup.vertexCount, 8);
  const merged = M.mergeMeshes([M.cube(1), M.translate(M.cube(1), [3, 0, 0])]);
  assert.equal(M.connectedComponents(merged).length, 2);
  const open = M.deleteFaces(M.cube(1), [0]);
  assert.ok(!open.isClosed());
  assert.ok(M.fillHoles(open).isClosed());
  assert.ok(M.fillHoles(open, { fan: false }).isClosed());
  const decimated = M.collapseShortEdges(
    M.sphere({ widthSegs: 16, heightSegs: 12 }), { targetFaces: 80 });
  assert.ok(decimated.faceCount <= 90);
  assert.ok(decimated.validate().ok);
});

test('smoothing reduces noise; taubin preserves volume better', () => {
  const noisy = M.displaceByNoise(M.sphere({ widthSegs: 24, heightSegs: 16 }),
    { amount: 0.05, frequency: 6, seed: 5 });
  const smoothed = M.smooth(noisy, { iterations: 5, lambda: 0.5, pinBoundary: false });
  const radiusVar = (m) => {
    const rs = m.positions.map((p) => Math.hypot(...p));
    const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
    return rs.reduce((s, r) => s + (r - mean) ** 2, 0) / rs.length;
  };
  assert.ok(radiusVar(smoothed) < radiusVar(noisy));
  const taubin = M.taubinSmooth(M.sphere({ widthSegs: 24, heightSegs: 16 }), { iterations: 10 });
  const lap = M.smooth(M.sphere({ widthSegs: 24, heightSegs: 16 }),
    { iterations: 20, lambda: 0.5, pinBoundary: false });
  assert.ok(taubin.volume() > lap.volume());
});

// ---------- UV ----------
test('uv projections produce UVs in range', () => {
  const torus = M.torus({ radialSegs: 16, tubeSegs: 10 });
  for (const fn of [M.uvPlanar, M.uvBox, M.uvSmartProject, M.uvAtlas]) {
    const stats = M.uvStats(fn(torus));
    assert.ok(stats.hasUVs && stats.uvArea > 0);
    assert.ok(stats.insideUnitSquare, JSON.stringify(stats.bounds));
  }
  const cyl = M.uvCylindrical(M.cylinder({ radialSegs: 16 }));
  assert.ok(M.uvStats(cyl).uvArea > 0.5);
  const sph = M.uvSpherical(M.sphere({ widthSegs: 16, heightSegs: 12 }));
  assert.ok(M.uvStats(sph).uvArea > 0.3);
});

test('uv smart project: cube gives 6 islands, seams on sharp edges', () => {
  const c = M.cube(1);
  assert.equal(M.findUVIslands(c, Math.PI / 3).length, 6);
  assert.equal(M.findSeams(c, Math.PI / 3).length, 12);
  const stats = M.uvStats(M.uvSmartProject(c));
  assert.ok(stats.insideUnitSquare);
  assert.ok(approx(stats.stretchRatio, 1, 1e-6)); // flat faces, no stretch
});

test('uv atlas preserves face areas (stretch ratio ~1)', () => {
  const stats = M.uvStats(M.uvAtlas(M.sphere({ widthSegs: 12, heightSegs: 8 })));
  assert.ok(approx(stats.stretchRatio, 1, 0.05));
  assert.ok(stats.insideUnitSquare);
});

test('uv relax + normalize + transform', () => {
  const m = M.uvPlanar(M.sphere({ widthSegs: 16, heightSegs: 12 }));
  const relaxed = M.relaxUVs(m, { iterations: 10 });
  assert.ok(M.uvStats(relaxed).insideUnitSquare);
  const moved = M.transformUVs(m, { scaleUV: [0.5, 0.5], offset: [0.1, 0] });
  assert.ok(M.uvStats(moved).bounds.maxU <= 0.85);
});

// ---------- sculpt ----------
test('sculpt brushes change geometry in expected direction', () => {
  const s = M.sphere({ radius: 0.5, widthSegs: 24, heightSegs: 16 });
  const dab = { center: [0, 0.5, 0], radius: 0.45, strength: 0.1 };
  assert.ok(M.brushInflate(s, dab).volume() > s.volume());
  assert.ok(M.brushInflate(s, { ...dab, strength: -0.1 }).volume() < s.volume());
  const grabbed = M.brushGrab(s, { ...dab, delta: [0, 0.3, 0] });
  assert.ok(grabbed.bounds().max[1] > s.bounds().max[1] + 0.1);
  const flattened = M.brushFlatten(s, { ...dab, strength: 1, normal: [0, 1, 0] });
  assert.ok(flattened.bounds().max[1] <= s.bounds().max[1] + 1e-9);
  const pinched = M.brushPinch(s, { ...dab, strength: 0.5 });
  assert.ok(pinched.volume() !== s.volume());
  for (const name of Object.keys(M.BRUSHES)) {
    const out = M.applyBrush(s, name, {
      ...dab, delta: [0, 0.1, 0], direction: [0, 1, 0], normal: [0, 1, 0],
    });
    assert.ok(out.validate().ok, `brush ${name}`);
    assert.equal(out.faceCount, s.faceCount);
  }
  assert.throws(() => M.applyBrush(s, 'nope', dab));
});

test('sculpt symmetry, stroke, falloffs, masks', () => {
  const s = M.sphere({ radius: 0.5, widthSegs: 24, heightSegs: 16 });
  const sym = M.brushInflate(s, {
    center: [0.45, 0, 0], radius: 0.3, strength: 0.1, symmetry: ['x'],
  });
  assert.ok(approx(sym.bounds().max[0], -sym.bounds().min[0], 1e-6));
  const stroke = M.brushStroke(s, 'inflate',
    [[-0.3, 0.4, 0], [0, 0.5, 0], [0.3, 0.4, 0]], { radius: 0.25, strength: 0.05 });
  assert.ok(stroke.volume() > s.volume());
  assert.equal(M.falloffWeight('smooth', 0), 1);
  assert.equal(M.falloffWeight('smooth', 1), 0);
  assert.ok(M.falloffWeight('gaussian', 0.5) > M.falloffWeight('sharp', 0.5));
  const mask = M.blurMask(s, M.maskByDistance(s, [0, 0.5, 0], 0.5), 2);
  const masked = M.applyMasked(s, M.brushInflate(s, { center: [0, 0.5, 0], radius: 1, strength: 0.2 }), mask);
  assert.ok(masked.volume() > s.volume());
  assert.ok(masked.volume() < M.brushInflate(s, { center: [0, 0.5, 0], radius: 1, strength: 0.2 }).volume());
});

test('noise displacement is deterministic', () => {
  const s = M.sphere({ widthSegs: 12, heightSegs: 8 });
  const a = M.displaceByNoise(s, { seed: 42 });
  const b = M.displaceByNoise(s, { seed: 42 });
  assert.deepEqual(a.positions, b.positions);
  const c = M.displaceByNoise(s, { seed: 43 });
  assert.notDeepEqual(a.positions, c.positions);
});

// ---------- selection ----------
test('selection modes, convert, grow/shrink, invert', () => {
  const c = M.cube(1);
  const sel = new M.Selection('face');
  sel.addFace(0);
  assert.equal(sel.selectedVertices(c).size, 4);
  const asVerts = sel.convertTo(c, 'vertex');
  assert.equal(asVerts.vertices.size, 4);
  const asEdges = sel.convertTo(c, 'edge');
  assert.equal(asEdges.edges.size, 4);
  sel.grow(c);
  assert.equal(sel.faces.size, 5);
  sel.shrink(c);
  assert.equal(sel.faces.size, 1);
  sel.invert(c);
  assert.equal(sel.faces.size, 5);
  sel.selectAll(c);
  assert.equal(sel.faces.size, 6);
  const roundTrip = M.Selection.fromJSON(JSON.parse(JSON.stringify(sel.toJSON())));
  assert.equal(roundTrip.faces.size, 6);
});

test('selection queries: normal, flood, loop/ring, path, sharp', () => {
  const c = M.cube(1);
  assert.equal(M.selectFacesByNormal(c, [0, 1, 0], 0.01).size, 1);
  // Flood with 100deg threshold crosses cube edges -> all faces.
  assert.equal(M.selectConnectedFaces(c, 0, 1.8).size, 6);
  // Flood with 30deg stays on one face.
  assert.equal(M.selectConnectedFaces(c, 0, 0.5).size, 1);
  assert.equal(M.selectSharpEdges(c, Math.PI / 3).size, 12);
  const grid = M.cube(1, 3);
  const loop = M.selectEdgeLoop(grid, 0);
  assert.ok(loop.size >= 4);
  assert.ok(M.selectEdgeRing(grid, 0).size >= 4);
  const path = M.shortestPath(c, 0, 6);
  assert.ok(path && approx(path.length, 3));
  assert.equal(M.selectBoundaryVertices(M.plane({ segX: 2, segZ: 2 })).size, 8);
  assert.equal(M.selectVerticesByValence(c, 3).size, 8);
});

// ---------- IO ----------
test('OBJ round-trip preserves geometry, UVs, groups', () => {
  const c = M.uvBox(M.cube(1));
  c.groups = ['a', 'a', 'b', 'b', 'c', 'c'];
  const text = M.exportOBJ(c);
  assert.ok(text.includes('\nv ') && text.includes('\nvt ') && text.includes('\nf '));
  const back = M.importOBJ(text);
  assert.equal(back.vertexCount, 8);
  assert.equal(back.faceCount, 6);
  assert.ok(approx(back.volume(), 1, 1e-6));
  assert.ok(back.faceUVs);
  assert.ok(back.groups && back.groups.includes('b'));
});

test('OBJ import handles negative indices and bare faces', () => {
  const text = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf -4 -3 -2\nf 1 2 4\n';
  const m = M.importOBJ(text);
  assert.equal(m.faceCount, 2);
  assert.deepEqual(m.faces[0], [0, 1, 2]);
});

test('STL ascii + binary round-trip', () => {
  const c = M.cube(1);
  const ascii = M.exportSTLAscii(c);
  assert.ok(ascii.startsWith('solid'));
  assert.ok(approx(M.importSTL(ascii).volume(), 1, 1e-6));
  const binary = M.exportSTLBinary(c);
  assert.equal(binary.byteLength, 84 + 12 * 50);
  const back = M.importSTL(binary);
  assert.equal(back.faceCount, 12);
  assert.equal(back.vertexCount, 8);
  assert.ok(approx(back.volume(), 1, 1e-6));
  assert.ok(approx(M.importSTL(new Uint8Array(binary)).volume(), 1, 1e-6));
});

test('PLY and JSON round-trip; format detection', () => {
  const c = M.uvBox(M.cube(1));
  const ply = M.importPLY(M.exportPLY(c));
  assert.ok(approx(ply.volume(), 1, 1e-6));
  assert.ok(ply.faceUVs);
  const json = M.importJSON(M.exportJSON(c));
  assert.deepEqual(json.faces, c.faces);
  assert.equal(M.detectFormat('model.obj'), 'obj');
  assert.equal(M.detectFormat('model.STL'), 'stl');
  assert.equal(M.detectFormat('', 'solid x\nendsolid x'), 'stl');
  assert.ok(approx(M.importMesh(M.exportOBJ(c), 'x.obj').volume(), 1, 1e-6));
});

// ---------- editor ----------
test('editor: add, select, extrude, undo/redo, export', () => {
  const ed = new M.MeshEditor();
  ed.addPrimitive('cube', { size: 1 });
  ed.addPrimitive('sphere', { radius: 0.4 });
  assert.equal(ed.objects.length, 2);
  ed.setActive(0);
  ed.active.selection.faces.add(0);
  ed.extrudeSelected({ distance: 0.5 });
  assert.ok(approx(ed.activeMesh.volume(), 1.5, 1e-9));
  assert.ok(ed.undo());
  assert.ok(approx(ed.activeMesh.volume(), 1, 1e-9));
  assert.ok(ed.redo());
  assert.ok(approx(ed.activeMesh.volume(), 1.5, 1e-9));
  const obj = ed.exportActive('obj');
  assert.ok(obj.includes('f '));
  const stats = ed.sceneStats();
  assert.equal(stats.objects, 2);
  assert.ok(stats.faces > 100);
});

test('editor boolean + uv + sculpt commands', () => {
  const ed = new M.MeshEditor();
  ed.addPrimitive('cube', { size: 1 });
  ed.addObject(M.translate(M.cube(1), [0.5, 0, 0]));
  ed.setActive(0);
  ed.booleanWith(1, 'subtract');
  assert.equal(ed.objects.length, 1);
  assert.ok(approx(ed.activeMesh.volume(), 0.5, 1e-6));
  ed.uvUnwrapActive('smart');
  assert.ok(ed.activeMesh.faceUVs);
  const before = ed.activeMesh.volume();
  ed.sculptActive('inflate', { center: [0, 0, 0.5], radius: 1, strength: 0.05 });
  assert.ok(ed.activeMesh.volume() > before);
});

test('picking: raycast, closest, snap, proportional move', () => {
  const c = M.cube(1);
  const hit = M.raycastMesh(c, [0, 0, 5], [0, 0, -1]);
  assert.ok(hit && approx(hit.t, 4.5) && approxVec(hit.point, [0, 0, 0.5]));
  assert.equal(M.raycastMesh(c, [5, 5, 5], [0, 0, -1]), null);
  assert.ok(M.closestVertex(c, [0.6, 0.6, 0.6]).distance < 0.2);
  assert.equal(M.closestFace(c, [0, 0, 2]).index, 0); // +Z face first
  const snapped = M.snapPoint(c, [0.51, 0.49, 0.5], { threshold: 0.1 });
  assert.equal(snapped.type, 'vertex');
  const moved = M.proportionalMove(c, [0], [0, 0.5, 0], { radius: 1.5 });
  assert.ok(moved.positions[0][1] > c.positions[0][1] + 0.49);
  assert.ok(approx(M.measureDistance(c, 0, 1), 1));
});
