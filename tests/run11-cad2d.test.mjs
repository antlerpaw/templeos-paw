import test from "node:test";
import assert from "node:assert/strict";
import * as cad from "../src/cad2d/index.mjs";

const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);
const sq = (x, y, s) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];

test("Vec2 arithmetic, rotation, projection", () => {
  const a = new cad.Vec2(3, 4);
  approx(a.length(), 5);
  approx(a.dot(new cad.Vec2(1, 0)), 3);
  approx(a.cross(new cad.Vec2(1, 0)), -4);
  const r = new cad.Vec2(1, 0).rotate(Math.PI / 2);
  approx(r.x, 0); approx(r.y, 1);
  approx(new cad.Vec2(2, 2).projectOnto(new cad.Vec2(1, 0)).x, 2);
  assert.throws(() => new cad.Vec2(0, 0).normalize(), RangeError);
});

test("Mat3 compose, inverse, reflection", () => {
  const m = cad.Mat3.translation(10, 5).multiply(cad.Mat3.rotation(Math.PI / 2));
  const p = m.apply({ x: 1, y: 0 });
  approx(p.x, 10); approx(p.y, 6);
  const back = m.inverse().apply(p);
  approx(back.x, 1); approx(back.y, 0);
  const refl = cad.Mat3.reflectionAcrossLine({ x: 0, y: 0 }, { x: 1, y: 1 }).apply({ x: 2, y: 0 });
  approx(refl.x, 0); approx(refl.y, 2);
  assert.ok(cad.Mat3.rotation(0.7).isRigid());
});

test("BBox operations", () => {
  const box = cad.BBox.fromPoints([{ x: -1, y: 2 }, { x: 3, y: 5 }]);
  approx(box.width(), 4); approx(box.height(), 3); approx(box.area(), 12);
  assert.ok(box.containsPoint({ x: 0, y: 3 }));
  assert.ok(box.intersects(new cad.BBox(3, 5, 9, 9)));
  approx(box.intersection(new cad.BBox(0, 0, 10, 4)).area(), 6);
  approx(box.distanceToPoint({ x: 6, y: 3 }), 3);
});

test("intersections line/circle/segment", () => {
  const hit = cad.segmentSegmentIntersection({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 });
  approx(hit.point.x, 5); approx(hit.point.y, 5);
  assert.equal(cad.segmentSegmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 5 }, { x: 1, y: 5 }), null);
  assert.equal(cad.lineCircleIntersections({ x: -10, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, 5).length, 2);
  assert.equal(cad.circleCircleIntersections({ x: 0, y: 0 }, 5, { x: 8, y: 0 }, 5).length, 2);
  assert.equal(cad.tangentPointsFromPoint({ x: 10, y: 0 }, { x: 0, y: 0 }, 5).length, 2);
  approx(cad.distancePointToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
});

test("polygon area, centroid, point-in-polygon", () => {
  approx(cad.polygonArea(sq(0, 0, 10)), 100);
  const c = cad.polygonCentroid(sq(0, 0, 10));
  approx(c.x, 5); approx(c.y, 5);
  assert.ok(cad.pointInPolygon({ x: 5, y: 5 }, sq(0, 0, 10)));
  assert.ok(!cad.pointInPolygon({ x: 15, y: 5 }, sq(0, 0, 10)));
  assert.ok(cad.isPolygonCCW(sq(0, 0, 10)));
});

test("primitives length/area/bounds", () => {
  approx(cad.entityLength(cad.createLine({ x: 0, y: 0 }, { x: 3, y: 4 })), 5);
  approx(cad.entityArea(cad.createCircle({ x: 0, y: 0 }, 2)), Math.PI * 4);
  approx(cad.entityLength(cad.createArc({ x: 0, y: 0 }, 10, 0, Math.PI / 2)), 5 * Math.PI);
  approx(cad.entityArea(cad.createEllipse({ x: 0, y: 0 }, 3, 2)), Math.PI * 6);
  const rect = cad.createRectangle({ x: 10, y: 10 }, { x: 0, y: 0 });
  approx(cad.entityArea(rect), 100);
  approx(cad.entityBounds(cad.createCircle({ x: 5, y: 5 }, 3)).width(), 6);
  assert.throws(() => cad.createCircle({ x: 0, y: 0 }, -1), RangeError);
  assert.throws(() => cad.createLine({ x: 1, y: 1 }, { x: 1, y: 1 }), RangeError);
});

test("arc from three points and spline/bezier sampling", () => {
  const arc = cad.createArcFromPoints({ x: 10, y: 0 }, { x: 0, y: 10 }, { x: -10, y: 0 });
  approx(arc.center.x, 0); approx(arc.center.y, 0); approx(arc.radius, 10);
  approx(cad.entityLength(arc), 10 * Math.PI, 1e-5);
  const spline = cad.createSpline([{ x: 0, y: 0 }, { x: 5, y: 10 }, { x: 10, y: 0 }]);
  assert.ok(cad.sampleEntity(spline, 32).length > 10);
  assert.ok(cad.entityLength(spline) > 10);
  const bez = cad.createBezier({ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 });
  const mid = cad.sampleEntity(bez, 2)[1];
  approx(mid.x, 5); approx(mid.y, 7.5);
});

test("polyline bulge length exceeds chord", () => {
  const pl = cad.createPolyline([{ x: 0, y: 0 }, { x: 10, y: 0 }], { bulges: [1, 0] });
  approx(cad.entityLength(pl), 5 * Math.PI, 1e-6);
  const pts = cad.sampleEntity(pl, 32);
  assert.ok(Math.min(...pts.map((p) => p.y)) < -4.9); // positive bulge = CCW arc (DXF semantics)
});

test("entity transforms incl mirror and non-uniform circle", () => {
  const moved = cad.translateEntity(cad.createCircle({ x: 0, y: 0 }, 2), 5, 5);
  approx(moved.center.x, 5);
  const rotated = cad.rotateEntity(cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 }), Math.PI / 2);
  approx(rotated.p2.x, 0, 1e-9); approx(rotated.p2.y, 10);
  const mirrored = cad.mirrorEntity(cad.createLine({ x: 1, y: 2 }, { x: 3, y: 2 }), { x: 0, y: 0 }, { x: 0, y: 10 });
  approx(mirrored.p1.x, -1);
  const squashed = cad.scaleEntity(cad.createCircle({ x: 0, y: 0 }, 4), 2, 1);
  assert.equal(squashed.type, "ellipse");
  approx(squashed.rx, 8); approx(squashed.ry, 4);
});

test("layers: manager, style resolution, purge, isolate", () => {
  const lm = new cad.LayerManager();
  cad.createStandardLayers(lm);
  assert.ok(lm.has("WALLS"));
  lm.setCurrent("WALLS");
  assert.equal(lm.current().name, "WALLS");
  const style = lm.resolveStyle({ layer: "WALLS", color: null, visible: true });
  assert.equal(style.hex, "#ffffff");
  assert.throws(() => lm.remove("0"), /cannot delete/);
  lm.isolate("WALLS");
  assert.ok(!lm.get("DOORS").visible);
  lm.showAll();
  const removed = lm.purge(new Set(["WALLS"]));
  assert.ok(removed.includes("DOORS"));
  assert.equal(cad.aciToHex(1), "#ff0000");
  assert.deepEqual(cad.dashPatternFor("Hidden", 2), [12, 6]);
  assert.ok(cad.dashSegments({ x: 0, y: 0 }, { x: 20, y: 0 }, [6, 3]).length >= 2);
});

test("constraint solver distance + horizontal", () => {
  const s = new cad.ConstraintSolver();
  s.addPoint("a", 0, 0, true);
  s.addPoint("b", 3, 4);
  s.add(cad.distanceConstraint("a", "b", 10));
  s.add(cad.horizontalConstraint("a", "b"));
  const result = s.solve();
  assert.ok(result.converged);
  approx(Math.abs(s.getPoint("b").x), 10, 1e-4);
  approx(s.getPoint("b").y, 0, 1e-4);
  assert.equal(result.dof.dof, 0);
});

test("constraint solver coincident, angle, perpendicular, tangent", () => {
  const s = new cad.ConstraintSolver();
  s.addPoint("o", 0, 0, true);
  s.addPoint("a", 10, 2);
  s.addPoint("b", 1, 10);
  s.add(cad.angleConstraint("a", "o", "b", Math.PI / 2));
  s.add(cad.distanceConstraint("o", "a", 10));
  s.add(cad.distanceConstraint("o", "b", 10));
  assert.ok(s.solve().converged);

  const s2 = new cad.ConstraintSolver();
  s2.addPoint("p", 5, 5);
  s2.addPoint("q", 9, 9);
  s2.add(cad.coincident("p", "q"));
  assert.ok(s2.solve().converged);
  approx(s2.getPoint("p").x, s2.getPoint("q").x, 1e-5);

  const s3 = new cad.ConstraintSolver();
  s3.addPoint("c", 0, 0, true);
  s3.addRadius("r", 5);
  s3.addPoint("l1", -10, 8);
  s3.addPoint("l2", 10, 8);
  s3.add(cad.tangentLineCircle("l1", "l2", "c", "r"));
  s3.add(cad.horizontalConstraint("l1", "l2"));
  s3.add(cad.fixedConstraint("l1", { x: -10, y: 5 }));
  s3.add(cad.fixedConstraint("l2", { x: 10, y: 5 }));
  assert.ok(s3.solve().converged);
});

test("constraint solver parallel + equal length + midpoint + symmetric", () => {
  const s = new cad.ConstraintSolver();
  s.addPoint("a", 0, 0, true);
  s.addPoint("b", 10, 0, true);
  s.addPoint("c", 0, 5);
  s.addPoint("d", 8, 7);
  s.add(cad.parallelConstraint("a", "b", "c", "d"));
  s.add(cad.equalLengthConstraint("a", "b", "c", "d"));
  assert.ok(s.solve().converged);
  approx(s.getPoint("c").y, s.getPoint("d").y, 1e-4);

  const s2 = new cad.ConstraintSolver();
  s2.addPoint("a", 0, 0, true);
  s2.addPoint("b", 10, 0, true);
  s2.addPoint("m", 1, 3);
  s2.add(cad.midpointConstraint("m", "a", "b"));
  assert.ok(s2.solve().converged);
  approx(s2.getPoint("m").x, 5, 1e-5);
});

test("snap endpoint/midpoint/center/intersection/grid", () => {
  const line = cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 });
  const mid = cad.findSnap({ x: 5.1, y: 0.1 }, [line], { aperture: 1, modes: ["endpoint", "midpoint"] });
  assert.equal(mid.mode, "midpoint");
  const end = cad.findSnap({ x: 0.05, y: 0.05 }, [line], { aperture: 1, modes: ["endpoint"] });
  assert.equal(end.mode, "endpoint");
  const circle = cad.createCircle({ x: 20, y: 20 }, 5);
  const center = cad.findSnap({ x: 20.2, y: 19.9 }, [circle], { aperture: 1, modes: ["center", "quadrant"] });
  assert.equal(center.mode, "center");
  const cross = cad.findSnap({ x: 5.1, y: 5.1 }, [
    cad.createLine({ x: 0, y: 0 }, { x: 10, y: 10 }),
    cad.createLine({ x: 0, y: 10 }, { x: 10, y: 0 }),
  ], { aperture: 1, modes: ["intersection"] });
  assert.equal(cross.mode, "intersection");
  approx(cross.point.x, 5, 1e-6);
  const grid = new cad.GridSettings({ spacing: 5 });
  const snapped = grid.snapPoint({ x: 7.4, y: 12.6 });
  approx(snapped.x, 5); approx(snapped.y, 15);
  assert.deepEqual(cad.orthoConstrain({ x: 0, y: 0 }, { x: 10, y: 2 }), { x: 10, y: 0 });
  assert.ok(cad.polarConstrain({ x: 0, y: 0 }, { x: 10, y: 0.5 }, 45, 5).snapped);
});

test("selection hit-test, window vs crossing, fence, lasso", () => {
  const inside = cad.createLine({ x: 1, y: 1 }, { x: 2, y: 2 });
  const crossing = cad.createLine({ x: 5, y: 5 }, { x: 20, y: 5 });
  const outside = cad.createCircle({ x: 50, y: 50 }, 2);
  const entities = [inside, crossing, outside];
  const box = new cad.BBox(0, 0, 10, 10);
  assert.deepEqual(cad.windowSelect(box, entities, "window"), [inside.id]);
  assert.equal(cad.windowSelect(box, entities, "crossing").length, 2);
  assert.equal(cad.crossingSelectPrecise(box, entities).length, 2);
  assert.equal(cad.hitTest({ x: 1.5, y: 1.6 }, entities, 0.5).entity.id, inside.id);
  assert.equal(cad.fenceSelect([{ x: 6, y: 0 }, { x: 6, y: 10 }], entities).length, 1);
  assert.ok(cad.lassoSelect(sq(0, 0, 10), entities, "window").includes(inside.id));
  const sel = new cad.SelectionSet([inside.id]);
  sel.toggle(crossing.id);
  assert.equal(sel.size, 2);
  assert.equal(sel.invert([inside.id, crossing.id, outside.id]).size, 1);
});

test("grip editing moves line endpoint and circle radius", () => {
  const line = cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 });
  const grips = cad.gripPoints(line);
  const moved = cad.moveGrip(line, grips.find((g) => g.role === "end"), { x: 10, y: 10 });
  approx(moved.p2.y, 10);
  const circle = cad.createCircle({ x: 0, y: 0 }, 5);
  const resized = cad.moveGrip(circle, cad.gripPoints(circle)[1], { x: 8, y: 0 });
  approx(resized.radius, 8);
});

test("boolean polygon operations on overlapping squares", () => {
  const a = sq(0, 0, 10);
  const b = sq(5, 5, 10);
  approx(cad.polygonIntersection(a, b).reduce((s, p) => s + cad.polygonArea(p), 0), 25);
  approx(cad.polygonUnion(a, b).reduce((s, p) => s + cad.polygonArea(p), 0), 175);
  approx(cad.polygonDifference(a, b).reduce((s, p) => s + cad.polygonArea(p), 0), 75);
  approx(cad.polygonXor(a, b).reduce((s, p) => s + cad.polygonArea(p), 0), 150);
  const contained = cad.polygonDifference(a, sq(2, 2, 4));
  approx(cad.signedAreaSum(contained), 84);
  assert.equal(cad.polygonIntersection(a, sq(50, 50, 5)).length, 0);
});

test("clipping, hull, simplify, offset, triangulate", () => {
  const clipped = cad.clipPolygonToRect(sq(-5, -5, 20), new cad.BBox(0, 0, 10, 10));
  approx(cad.polygonArea(clipped), 100);
  const hull = cad.convexHull([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
  assert.equal(hull.length, 4);
  const simplified = cad.simplifyPolyline([{ x: 0, y: 0 }, { x: 5, y: 0.01 }, { x: 10, y: 0 }], 0.1);
  assert.equal(simplified.length, 2);
  approx(cad.polygonArea(cad.offsetPolygon(sq(0, 0, 10), 2)), 196);
  approx(cad.polygonArea(cad.offsetPolygon(sq(0, 0, 10), -2)), 36);
  const tris = cad.triangulatePolygon(sq(0, 0, 10));
  assert.equal(tris.length, 2);
  approx(tris.reduce((s, t) => s + cad.polygonArea(t), 0), 100);
  assert.ok(cad.isConvexPolygon(sq(0, 0, 5)));
  assert.ok(!cad.polygonSelfIntersects(sq(0, 0, 5)).intersects);
});

test("hatch generation with hole", () => {
  const boundary = sq(0, 0, 20);
  const segments = cad.generateHatchSegments(boundary, { pattern: "ANSI31", spacing: 5 });
  assert.ok(segments.length >= 4);
  for (const seg of segments) {
    assert.ok(cad.pointInPolygon({ x: (seg.p1.x + seg.p2.x) / 2, y: (seg.p1.y + seg.p2.y) / 2 }, boundary));
  }
  const withHole = cad.generateHatchSegments(boundary, {
    pattern: "NET", spacing: 5, holes: [sq(8, 8, 4)],
  });
  assert.ok(withHole.length > 0);
  approx(cad.hatchArea(boundary, [sq(8, 8, 4)]), 384);
  assert.deepEqual(cad.validateHatchBoundary(boundary, [sq(8, 8, 4)]), []);
  assert.equal(cad.generateHatchSegments(boundary, { pattern: "SOLID" }).length, 0);
});

test("dimensions linear/angular/radial/diameter/format", () => {
  approx(cad.linearDimension({ x: 0, y: 0 }, { x: 25.4, y: 5 }, 10).value, 25.4);
  assert.equal(cad.linearDimension({ x: 0, y: 0 }, { x: 25.4, y: 0 }, 10).text, "25.4");
  approx(cad.alignedDimension({ x: 0, y: 0 }, { x: 3, y: 4 }, 5).value, 5);
  assert.equal(cad.angularDimension({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, 15).text, "90.0°");
  assert.equal(cad.radialDimension({ x: 0, y: 0 }, 5, 0).text, "R5");
  assert.equal(cad.diameterDimension({ x: 0, y: 0 }, 5, 0).text, "⌀10");
  assert.equal(cad.formatArchitectural(304.8), `1'-0"`);
  assert.equal(cad.chainDimensions([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 30, y: 0 }], 8).length, 2);
  assert.ok(cad.arrowhead({ x: 10, y: 0 }, { x: 1, y: 0 }).points.length === 3);
});

test("edit ops: array, offset, trim, fillet, chamfer, join, explode", () => {
  assert.equal(cad.rectangularArray(cad.createCircle({ x: 0, y: 0 }, 1), 3, 4, 10, 10).length, 12);
  const polar = cad.polarArray(cad.createCircle({ x: 10, y: 0 }, 1), 4, { x: 0, y: 0 });
  approx(polar[1].center.y, 10, 1e-9);
  const offset = cad.offsetEntity(cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 }), 2, { x: 5, y: 5 });
  approx(offset.p1.y, 2);
  approx(cad.offsetEntity(cad.createCircle({ x: 0, y: 0 }, 5), 2).radius, 7);
  const trimmed = cad.trimLine(
    cad.createLine({ x: 0, y: 0 }, { x: 20, y: 0 }),
    [cad.createLine({ x: 10, y: -5 }, { x: 10, y: 5 })],
    { x: 2, y: 0 },
  );
  approx(trimmed[0].p2.x, 10);
  const fillet = cad.filletLines(
    cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 }),
    cad.createLine({ x: 10, y: 0 }, { x: 10, y: 10 }),
    2,
  );
  approx(fillet.arc.center.x, 8); approx(fillet.arc.center.y, 2);
  approx(fillet.lines[0].p2.x, 8);
  const chamfer = cad.chamferLines(
    cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 }),
    cad.createLine({ x: 10, y: 0 }, { x: 10, y: 10 }),
    2,
  );
  assert.equal(chamfer.lines.length, 3);
  const joined = cad.joinEntities([
    cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 }),
    cad.createLine({ x: 10, y: 0 }, { x: 10, y: 10 }),
  ]);
  assert.equal(joined.points.length, 3);
  assert.equal(cad.explodeEntity(cad.createRectangle({ x: 0, y: 0 }, { x: 10, y: 5 })).length, 4);
  assert.equal(cad.breakEntity(cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 }), { x: 4, y: 0 }).length, 2);
});

test("spatial index grid/quadtree/rtree", () => {
  const entities = [
    cad.createCircle({ x: 0, y: 0 }, 2),
    cad.createCircle({ x: 50, y: 50 }, 2),
    cad.createLine({ x: 0, y: 20 }, { x: 10, y: 20 }),
  ];
  const grid = new cad.GridIndex(5);
  entities.forEach((e) => grid.insertEntity(e));
  assert.deepEqual(grid.queryPoint({ x: 0, y: 0 }, 1), [entities[0].id]);
  assert.equal(grid.nearest({ x: 49, y: 49 }).id, entities[1].id);
  grid.remove(entities[0].id);
  assert.equal(grid.size, 2);
  const quad = cad.QuadTree.fromEntities(entities);
  assert.ok(quad.queryBox(new cad.BBox(-5, -5, 5, 5)).includes(entities[0].id));
  const rtree = new cad.RTreeLite();
  entities.forEach((e) => rtree.insertEntity(e));
  assert.ok(rtree.queryPoint({ x: 50, y: 50 }, 1).includes(entities[1].id));
});

test("undo/redo command stack with transaction", () => {
  const doc = new cad.CadDocument();
  doc.addEntity(cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 }), { record: true });
  assert.equal(doc.size, 1);
  doc.undo();
  assert.equal(doc.size, 0);
  doc.redo();
  assert.equal(doc.size, 1);
  doc.history.beginTransaction("add two");
  doc.history.execute(new cad.AddEntitiesCommand(doc, [cad.createCircle({ x: 0, y: 0 }, 1)]));
  doc.history.execute(new cad.AddEntitiesCommand(doc, [cad.createCircle({ x: 5, y: 0 }, 1)]));
  doc.history.commitTransaction();
  assert.equal(doc.size, 3);
  doc.undo();
  assert.equal(doc.size, 1);
  doc.history.beginTransaction("rollback me");
  doc.history.execute(new cad.AddEntitiesCommand(doc, [cad.createPoint({ x: 1, y: 1 })]));
  doc.history.rollbackTransaction();
  assert.equal(doc.size, 1);
});

test("document integration: stats, pick, select, move, audit, JSON", () => {
  const doc = new cad.CadDocument({ standardLayers: true, name: "plan" });
  doc.addEntity(cad.createRectangle({ x: 0, y: 0 }, { x: 10, y: 10 }, { layer: "WALLS" }));
  doc.addEntity(cad.createCircle({ x: 5, y: 5 }, 2, { layer: "FURNITURE" }));
  const stats = doc.stats();
  assert.equal(stats.entityCount, 2);
  approx(stats.bounds.maxX, 10);
  assert.ok(doc.pick({ x: 7, y: 5 }, 0.5));
  doc.selectWindow(new cad.BBox(-1, -1, 11, 11), "window");
  assert.equal(doc.selection.size, 2);
  doc.moveSelected(100, 0);
  approx(doc.bounds().minX, 100);
  doc.undo();
  approx(doc.bounds().minX, 0);
  assert.deepEqual(doc.audit(), []);
  const restored = cad.CadDocument.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())));
  assert.equal(restored.size, 2);
  assert.ok(restored.layers.has("WALLS"));
});

test("SVG export and import roundtrip basics", () => {
  const doc = new cad.CadDocument({ standardLayers: true });
  doc.addEntity(cad.createLine({ x: 0, y: 0 }, { x: 10, y: 10 }, { layer: "WALLS" }));
  doc.addEntity(cad.createCircle({ x: 5, y: 5 }, 3));
  doc.addEntity(cad.createText({ x: 1, y: 12 }, "pokój <1>"));
  const svg = doc.exportSVG();
  assert.ok(svg.includes("<svg"));
  assert.ok(svg.includes("layer-WALLS"));
  assert.ok(svg.includes("pokój &lt;1&gt;"));
  const imported = cad.importSVG(
    `<svg><circle cx="5" cy="5" r="2"/><path d="M 0 0 L 10 0 L 10 10 Z"/><rect x="1" y="1" width="4" height="3"/><line x1="0" y1="0" x2="3" y2="4"/></svg>`,
  );
  assert.deepEqual(imported.map((e) => e.type), ["circle", "polygon", "polygon", "line"]);
  const pathEntities = cad.parseSVGPath("M 0 0 H 10 V 10 L 0 10 Z");
  assert.equal(pathEntities[0].type, "polygon");
  approx(cad.entityArea(pathEntities[0]), 100);
});

test("DXF export/import roundtrip", () => {
  const doc = new cad.CadDocument({ standardLayers: true });
  doc.addEntities([
    cad.createLine({ x: 0, y: 0 }, { x: 10, y: 10 }, { layer: "WALLS" }),
    cad.createCircle({ x: 5, y: 5 }, 3),
    cad.createArc({ x: 0, y: 0 }, 5, 0, Math.PI / 2),
    cad.createEllipse({ x: 20, y: 0 }, 6, 3, 0),
    cad.createPolyline([{ x: 0, y: 20 }, { x: 10, y: 20 }, { x: 10, y: 30 }], { closed: true }),
    cad.createText({ x: 1, y: 2 }, "hello"),
    cad.createPoint({ x: 3, y: 4 }),
    cad.createSpline([{ x: 0, y: 40 }, { x: 5, y: 45 }, { x: 10, y: 40 }]),
  ]);
  const dxf = doc.exportDXF();
  assert.ok(dxf.includes("SECTION"));
  assert.ok(dxf.includes("LWPOLYLINE"));
  assert.ok(dxf.trimEnd().endsWith("EOF"));
  const back = cad.CadDocument.fromDXF(dxf);
  assert.deepEqual(
    back.listEntities().map((e) => e.type),
    ["line", "circle", "arc", "ellipse", "polygon", "text", "point", "spline"],
  );
  assert.ok(back.layers.has("WALLS"));
  const line = back.listEntities()[0];
  approx(line.p2.x, 10); approx(line.p2.y, 10);
  assert.equal(back.listEntities()[5].text, "hello");
});

test("distance to entity and closest point", () => {
  const circle = cad.createCircle({ x: 0, y: 0 }, 5);
  approx(cad.distanceToEntity(circle, { x: 8, y: 0 }), 3);
  const closest = cad.closestPointOnEntity(circle, { x: 8, y: 0 });
  approx(closest.x, 5); approx(closest.y, 0);
  const arc = cad.createArc({ x: 0, y: 0 }, 5, 0, Math.PI / 2);
  approx(cad.distanceToEntity(arc, { x: -5, y: 0 }), Math.hypot(5, 5), 1e-9);
});

test("entity intersections and align/stretch", () => {
  const hits = cad.entityIntersections(
    cad.createLine({ x: -10, y: 0 }, { x: 10, y: 0 }),
    cad.createCircle({ x: 0, y: 0 }, 5),
  );
  assert.equal(hits.length, 2);
  const aligned = cad.alignEntities(
    [cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 })],
    { x: 0, y: 0 }, { x: 10, y: 0 },
    { x: 0, y: 0 }, { x: 0, y: 20 },
    true,
  );
  approx(aligned[0].p2.x, 0, 1e-9);
  approx(aligned[0].p2.y, 20);
  const stretched = cad.stretchEntities(
    [cad.createLine({ x: 0, y: 0 }, { x: 10, y: 0 })],
    new cad.BBox(9, -1, 11, 1),
    5, 0,
  );
  approx(stretched[0].p2.x, 15);
  approx(stretched[0].p1.x, 0);
});
