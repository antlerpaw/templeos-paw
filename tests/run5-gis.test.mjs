import { test } from "node:test";
import assert from "node:assert/strict";
import * as gis from "../src/gis/index.mjs";

const WARSAW = { lat: 52.2297, lon: 21.0122 };
const KRAKOW = { lat: 50.0647, lon: 19.945 };
const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ""} ${a} !~= ${b}`);

test("haversine Warsaw-Krakow ~252km", () => {
  const d = gis.haversineMeters(WARSAW, KRAKOW);
  assert.ok(d > 245000 && d < 260000, String(d));
  close(gis.haversineMeters(WARSAW, WARSAW), 0, 1e-9);
  close(gis.vincentyMeters(WARSAW, KRAKOW), d, 3000);
  close(gis.lawOfCosinesMeters(WARSAW, KRAKOW), d, 10);
});
test("bearing and destination roundtrip", () => {
  const bearing = gis.initialBearingDeg(WARSAW, KRAKOW);
  assert.ok(bearing > 180 && bearing < 220, String(bearing));
  const dest = gis.destinationPoint(WARSAW, gis.haversineMeters(WARSAW, KRAKOW), bearing);
  close(dest.lat, KRAKOW.lat, 0.01);
  close(dest.lon, KRAKOW.lon, 0.01);
  assert.equal(gis.bearingToCompass(0), "N");
  assert.equal(gis.bearingToCompass(90), "E");
  close(gis.angularDifferenceDeg(350, 10), -20, 1e-9);
});
test("midpoint, interpolation, rhumb, cross-track", () => {
  const mid = gis.midpoint(WARSAW, KRAKOW);
  close(gis.haversineMeters(WARSAW, mid), gis.haversineMeters(mid, KRAKOW), 1);
  const gc = gis.greatCirclePoints(WARSAW, KRAKOW, 10);
  assert.equal(gc.length, 11);
  assert.ok(gis.rhumbDistanceMeters(WARSAW, KRAKOW) >= gis.haversineMeters(WARSAW, KRAKOW) - 1);
  const rhumbDest = gis.rhumbDestination(WARSAW, 10000, 90);
  close(gis.rhumbDistanceMeters(WARSAW, rhumbDest), 10000, 50);
  close(gis.crossTrackMeters(mid, WARSAW, KRAKOW), 0, 1);
  assert.ok(gis.alongTrackMeters(mid, WARSAW, KRAKOW) > 100000);
});
test("path utilities and bbox", () => {
  const path = [WARSAW, { lat: 51.5, lon: 20.5 }, KRAKOW];
  assert.ok(gis.pathLengthMeters(path) > gis.haversineMeters(WARSAW, KRAKOW));
  assert.equal(gis.cumulativeDistances(path).length, 3);
  const at = gis.pointAtDistance(path, 0);
  close(at.lat, WARSAW.lat, 1e-9);
  assert.ok(gis.resamplePath(path, 50000).length >= 5);
  const bbox = gis.boundingBox(path);
  assert.ok(gis.bboxContains(bbox, WARSAW));
  assert.ok(gis.bboxIntersects(bbox, gis.bboxExpand(bbox, 1000)));
  assert.equal(gis.nearestPoint(path, WARSAW).index, 0);
  assert.equal(gis.circlePoints(WARSAW, 1000, 8).length, 8);
  const enu = gis.localEnuMeters(WARSAW, KRAKOW);
  const back = gis.fromLocalEnuMeters(WARSAW, enu);
  close(back.lat, KRAKOW.lat, 0.05);
  assert.match(gis.formatLatLon(WARSAW), /N/);
  const dms = gis.decimalToDms(52.5, true);
  close(gis.dmsToDecimal(dms.degrees, dms.minutes, dms.seconds, dms.hemisphere), 52.5, 1e-9);
  assert.deepEqual(gis.parseLatLonString("52.2297, 21.0122"), WARSAW);
});
test("web mercator roundtrip and clamp", () => {
  const p = gis.webMercatorForward(WARSAW.lat, WARSAW.lon);
  const back = gis.webMercatorInverse(p.x, p.y);
  close(back.lat, WARSAW.lat, 1e-9);
  close(back.lon, WARSAW.lon, 1e-9);
  const pole = gis.webMercatorForward(89, 0);
  assert.ok(Number.isFinite(pole.y));
  close(gis.webMercatorForward(0, 180).x, gis.WEB_MERCATOR_EXTENT, 1);
  assert.ok(gis.webMercatorScaleFactor(60) > 1.9);
});
test("equirectangular and other projections roundtrip", () => {
  for (const name of ["equirectangular", "mollweide", "sinusoidal"]) {
    const p = gis.project(name, WARSAW.lat, WARSAW.lon);
    const back = gis.unproject(name, p.x, p.y);
    close(back.lat, WARSAW.lat, 1e-6, name);
    close(back.lon, WARSAW.lon, 1e-6, name);
  }
  const lam = gis.lambertConformalForward(WARSAW.lat, WARSAW.lon, 49, 54, 52, 19);
  const lamBack = gis.lambertConformalInverse(lam.x, lam.y, 49, 54, 52, 19);
  close(lamBack.lat, WARSAW.lat, 1e-6);
  close(lamBack.lon, WARSAW.lon, 1e-6);
  const az = gis.azimuthalEquidistantForward(KRAKOW.lat, KRAKOW.lon, WARSAW.lat, WARSAW.lon);
  close(Math.hypot(az.x, az.y), gis.haversineMeters(WARSAW, KRAKOW), 2000);
  const azBack = gis.azimuthalEquidistantInverse(az.x, az.y, WARSAW.lat, WARSAW.lon);
  close(azBack.lat, KRAKOW.lat, 1e-6);
  const st = gis.stereographicForward(WARSAW.lat, WARSAW.lon, 52, 21);
  const stBack = gis.stereographicInverse(st.x, st.y, 52, 21);
  close(stBack.lat, WARSAW.lat, 1e-6);
  const ell = gis.mercatorEllipsoidalForward(WARSAW.lat, WARSAW.lon);
  const ellBack = gis.mercatorEllipsoidalInverse(ell.x, ell.y);
  close(ellBack.lat, WARSAW.lat, 1e-8);
  assert.throws(() => gis.project("nope", 0, 0), /unknown projection/);
});
test("UTM forward/inverse Warsaw zone 34", () => {
  assert.equal(gis.utmZone(21.0122), 34);
  assert.equal(gis.utmCentralMeridian(34), 21);
  assert.equal(gis.utmBand(52.2), "U");
  const utm = gis.utmForward(WARSAW.lat, WARSAW.lon);
  assert.equal(utm.zone, 34);
  assert.equal(utm.hemisphere, "N");
  close(utm.easting, 500000, 5000);
  const back = gis.utmInverse(utm.easting, utm.northing, utm.zone, utm.hemisphere);
  close(back.lat, WARSAW.lat, 1e-6);
  close(back.lon, WARSAW.lon, 1e-6);
  const south = gis.utmForward(-33.86, 151.21);
  assert.equal(south.hemisphere, "S");
  const southBack = gis.utmInverse(south.easting, south.northing, south.zone, "S");
  close(southBack.lat, -33.86, 1e-6);
  assert.ok(gis.utmScaleFactor(WARSAW.lat, WARSAW.lon) > 0.999);
  assert.throws(() => gis.utmForward(89, 0), /UTM/);
});
test("geohash encode/decode/neighbors", () => {
  assert.equal(gis.geohashEncode(57.64911, 10.40744, 11), "u4pruydqqvj");
  const hash = gis.geohashEncode(WARSAW.lat, WARSAW.lon, 7);
  const decoded = gis.geohashDecode(hash);
  close(decoded.lat, WARSAW.lat, decoded.latError + 1e-9);
  close(decoded.lon, WARSAW.lon, decoded.lonError + 1e-9);
  const neighbors = gis.geohashNeighbors(hash);
  assert.equal(Object.keys(neighbors).length, 8);
  assert.equal(gis.geohashNeighbors(neighbors.e).w, hash);
  assert.equal(gis.geohashNeighbors(neighbors.n).s, hash);
  assert.equal(gis.geohashParent(hash).length, 6);
  assert.equal(gis.geohashChildren(hash).length, 32);
  assert.ok(gis.isValidGeohash(hash));
  assert.ok(!gis.isValidGeohash("a!"));
  assert.ok(gis.geohashesForBbox({ minLat: 52.2, maxLat: 52.25, minLon: 21.0, maxLon: 21.05 }, 6).length > 0);
  assert.ok(gis.geohashCellSizeMeters(7, 52).widthM > 0);
});
test("tile math XYZ, quadkey, urls, fit zoom", () => {
  const tile = gis.latLonToTile(WARSAW.lat, WARSAW.lon, 12);
  const bbox = gis.tileBbox(tile.z, tile.x, tile.y);
  assert.ok(WARSAW.lon >= bbox.minLon && WARSAW.lon <= bbox.maxLon);
  assert.ok(WARSAW.lat >= bbox.minLat && WARSAW.lat <= bbox.maxLat);
  const center = gis.tileCenter(tile.z, tile.x, tile.y);
  assert.deepEqual(gis.latLonToTile(center.lat, center.lon, 12), tile);
  assert.equal(gis.tileChildren(tile.z, tile.x, tile.y).length, 4);
  assert.deepEqual(gis.tileParent(tile.z, tile.x, tile.y).z, 11);
  assert.equal(gis.tileNeighbors(2, 0, 0).w.x, 3);
  const quad = gis.quadkeyFromTile(12, tile.x, tile.y);
  assert.deepEqual(gis.tileFromQuadkey(quad), tile);
  assert.equal(gis.tmsY(2, 0), 3);
  assert.equal(gis.tileUrl("https://{s}.tile/{z}/{x}/{y}.png", 12, tile.x, tile.y).includes("/12/"), true);
  assert.ok(gis.metersPerPixel(0, 0) > 150000);
  assert.ok(gis.tilesForBbox(bbox, 12).length >= 1);
  const wp = gis.worldPixel(WARSAW.lat, WARSAW.lon, 12);
  const ll = gis.latLonFromWorldPixel(wp.x, wp.y, 12);
  close(ll.lat, WARSAW.lat, 1e-8);
  close(ll.lon, WARSAW.lon, 1e-8);
  assert.ok(gis.fitZoom({ minLat: 49, maxLat: 55, minLon: 14, maxLon: 24 }, 800, 600) >= 4);
  assert.deepEqual(gis.parseTileKey(gis.tileKey(3, 4, 5)), { z: 3, x: 4, y: 5 });
});
test("point in polygon with hole, area, centroid", () => {
  const polygon = [
    [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
    [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
  ];
  assert.ok(gis.pointInPolygon([2, 2], polygon));
  assert.ok(!gis.pointInPolygon([5, 5], polygon));
  assert.ok(!gis.pointInPolygon([20, 2], polygon));
  assert.ok(gis.pointInPolygon([0, 5], polygon));
  assert.ok(!gis.pointInPolygon([0, 5], polygon, true));
  assert.notEqual(gis.windingNumber([2, 2], polygon[0]), 0);
  const area = gis.polygonAreaM2([[[21, 52], [21.01, 52], [21.01, 52.01], [21, 52.01], [21, 52]]]);
  assert.ok(area > 700000 && area < 850000, String(area));
  const centroid = gis.polygonCentroid(polygon);
  close(centroid.x, 5, 1e-9);
  close(centroid.y, 5, 1e-9);
  assert.equal(gis.ringOrientation(polygon[0]), "counterclockwise");
  assert.ok(gis.isClosedRing(polygon[0]));
  assert.ok(gis.isSimpleRing(polygon[0]));
  assert.ok(!gis.isSimpleRing([[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]]));
});
test("simplification, hull, clipping, smoothing", () => {
  const line = [[0, 0], [1, 0.01], [2, 0], [3, 1], [4, 0]];
  const simplified = gis.simplifyDouglasPeucker(line, 0.1);
  assert.ok(simplified.length < line.length);
  assert.deepEqual(simplified[0], [0, 0]);
  assert.deepEqual(simplified[simplified.length - 1], [4, 0]);
  assert.equal(gis.simplifyVisvalingam(line, 3).length, 3);
  assert.ok(gis.simplifyRadialDistance(line, 1.5).length >= 2);
  const hull = gis.convexHull([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2]]);
  assert.equal(hull.length, 4);
  const clipped = gis.clipPolygonSutherlandHodgman([[0, 0], [10, 0], [10, 10], [0, 10]], [[2, 2], [8, 2], [8, 8], [2, 8]]);
  close(gis.planarRingArea(clipped), 36, 1e-9);
  assert.ok(gis.clipLineToBbox([-5, 5], [15, 5], { minX: 0, minY: 0, maxX: 10, maxY: 10 }));
  assert.equal(gis.clipLineToBbox([-5, -5], [-1, -1], { minX: 0, minY: 0, maxX: 10, maxY: 10 }), null);
  assert.ok(gis.chaikinSmooth(line, 1).length > line.length);
  assert.equal(gis.bufferPointPolygon(WARSAW, 1000, 16)[0].length, 17);
  assert.ok(gis.segmentsIntersect([0, 0], [2, 2], [0, 2], [2, 0]));
  close(gis.distancePointToSegment([1, 1], [0, 0], [2, 0]), 1, 1e-12);
  assert.ok(gis.polygonsIntersect([[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]], [[[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]]));
});
test("GeoJSON parse, validate, write, bbox, explode", () => {
  const fc = gis.makeFeatureCollection([
    gis.makePoint(21.0122, 52.2297, { name: "Warszawa" }),
    gis.makeLineString([[21, 52.2], [19.945, 50.0647]], { name: "route" }),
    gis.makePolygon([[[21, 52], [21.1, 52], [21.1, 52.1], [21, 52.1], [21, 52]]]),
  ]);
  const text = gis.stringifyGeoJson(fc);
  assert.deepEqual(gis.parseGeoJson(text), fc);
  assert.equal(gis.validateGeoJson(fc).length, 0);
  assert.ok(gis.validateGeoJson({ type: "Feature", geometry: { type: "Point", coordinates: [200, 95] }, properties: {} }).length >= 2);
  assert.ok(gis.validateGeoJson({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }).length >= 1);
  assert.throws(() => gis.parseGeoJson("{nope"), /not valid JSON/);
  const bbox = gis.geoJsonBbox(fc);
  assert.ok(bbox[0] <= 19.945 && bbox[3] >= 52.2297);
  assert.equal(gis.withBbox(fc).bbox.length, 4);
  assert.equal(gis.collectPositions(fc).length, 8);
  const rounded = gis.roundCoordinates(gis.makePoint(21.012345678, 52.229765432), 4);
  assert.deepEqual(rounded.geometry.coordinates, [21.0123, 52.2298]);
  assert.deepEqual(gis.flipCoordinates(gis.makePoint(21, 52)).geometry.coordinates, [52, 21]);
  const exploded = gis.explodeFeatureCollection({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "MultiPoint", coordinates: [[1, 2], [3, 4]] }, properties: {} }] });
  assert.equal(exploded.features.length, 2);
  assert.match(gis.geometryToWkt({ type: "Point", coordinates: [21, 52] }), /POINT/);
  const nd = gis.ndjsonStringify(fc.features);
  assert.equal(gis.ndjsonParse(nd).length, 3);
});
test("R-tree insert, bulk load, search, remove, nearest", () => {
  const tree = new gis.RTree(4);
  const items = [];
  for (let i = 0; i < 200; i++) items.push({ id: i, x: (i % 20), y: Math.floor(i / 20) });
  tree.load(items);
  assert.equal(tree.size, 200);
  const found = tree.search({ minX: 0, minY: 0, maxX: 2, maxY: 2 });
  assert.equal(found.length, 9);
  assert.ok(tree.collides({ minX: 5, minY: 5, maxX: 5, maxY: 5 }));
  assert.ok(!tree.collides({ minX: 100, minY: 100, maxX: 101, maxY: 101 }));
  tree.insert({ id: 999, x: 50, y: 50 });
  assert.equal(tree.size, 201);
  assert.equal(tree.nearest(50, 50, 1)[0].item.id, 999);
  assert.ok(tree.remove({ id: 999, x: 50, y: 50 }));
  assert.equal(tree.size, 200);
  assert.equal(tree.all().length, 200);
  const restored = gis.RTree.fromJSON(tree.toJSON());
  assert.equal(restored.size, 200);
  const incremental = new gis.RTree(4);
  items.forEach((item) => incremental.insert({ ...item }));
  assert.equal(incremental.search({ minX: 0, minY: 0, maxX: 19, maxY: 9 }).length, 200);
});
test("quadtree and grid index", () => {
  const quad = new gis.QuadTree({ minX: 0, minY: 0, maxX: 100, maxY: 100 }, 4);
  for (let i = 0; i < 100; i++) quad.insert({ id: i, x: i % 10 * 10, y: Math.floor(i / 10) * 10 });
  assert.equal(quad.size, 100);
  assert.ok(quad.queryRange({ minX: 0, minY: 0, maxX: 20, maxY: 20 }).length >= 9);
  assert.ok(quad.queryCircle(0, 0, 15).length >= 3);
  assert.equal(quad.nearest(1, 1).point.id, 0);
  const grid = new gis.GridIndex(10);
  for (let i = 0; i < 50; i++) grid.insert({ id: i, x: i, y: i });
  assert.equal(grid.size, 50);
  assert.ok(grid.queryRadius(10, 10, 2).length >= 1);
  assert.ok(grid.queryBbox({ minX: 0, minY: 0, maxX: 5, maxY: 5 }).length === 6);
});
test("road graph Dijkstra, A*, bidirectional agree", () => {
  const graph = gis.gridGraph(6, 6, 52.0, 21.0, 500);
  assert.equal(graph.nodeCount(), 36);
  const dij = gis.dijkstra(graph, "0,0", "5,5", "distance");
  const astar = gis.aStar(graph, "0,0", "5,5", "distance");
  const bidir = gis.bidirectionalDijkstra(graph, "0,0", "5,5", "distance");
  close(dij.cost, astar.cost, 1e-6);
  close(dij.cost, bidir.cost, 1e-6);
  close(dij.distanceMeters, 5000, 100);
  assert.equal(dij.path[0], "0,0");
  assert.equal(dij.path[dij.path.length - 1], "5,5");
  const byTime = gis.aStar(graph, "0,0", "5,5", "time");
  assert.ok(byTime.durationSeconds > 0);
  assert.equal(gis.dijkstra(graph, "0,0", "0,0").distanceMeters, 0);
});
test("oneway, weights, turn-by-turn, isochrone", () => {
  const graph = new gis.RoadGraph();
  graph.addNode("a", 52.0, 21.0);
  graph.addNode("b", 52.01, 21.0);
  graph.addNode("c", 52.01, 21.01);
  graph.addNode("d", 52.02, 21.01);
  graph.addEdge("a", "b", { name: "North Street", roadClass: "primary" });
  graph.addEdge("b", "c", { name: "East Street", roadClass: "residential", oneway: true });
  graph.addEdge("c", "d", { name: "East Street" });
  graph.addEdge("a", "d", { name: "Slow Lane", roadClass: "living_street", distanceMeters: 5000 });
  const route = gis.aStar(graph, "a", "d", "time");
  assert.deepEqual(route.path, ["a", "b", "c", "d"]);
  assert.equal(gis.aStar(graph, "c", "b", "distance")?.path.join(","), "c,d,a,b");
  const instructions = gis.turnByTurn(graph, route);
  assert.equal(instructions[0].type, "depart");
  assert.equal(instructions[instructions.length - 1].type, "arrive");
  assert.ok(instructions.some((i) => /right/i.test(i.text)));
  assert.equal(gis.turnInstruction(90), "turn right");
  assert.equal(gis.turnInstruction(-90), "turn left");
  assert.match(gis.formatDistance(1500), /km/);
  assert.match(gis.formatDuration(3661), /h/);
  const iso = gis.isochrone(graph, "a", 100000);
  assert.equal(iso.reachableCount, 4);
  assert.ok(iso.polygon.length >= 1);
  const multi = gis.multiStopRoute(graph, ["a", "c", "d"]);
  assert.ok(multi.distanceMeters > 0);
  const tsp = gis.nearestNeighborTsp(graph, "a", ["c", "d"]);
  assert.equal(tsp.order.length, 3);
  const snapped = gis.routeBetweenPoints(graph, { lat: 52.0, lon: 21.0 }, { lat: 52.02, lon: 21.01 });
  assert.ok(snapped.distanceMeters > 0);
});
test("road graph from GeoJSON", () => {
  const doc = gis.makeFeatureCollection([
    gis.makeLineString([[21, 52], [21.01, 52], [21.01, 52.01]], { name: "Testowa", highway: "primary" }),
  ]);
  const graph = gis.RoadGraph.fromGeoJson(doc);
  assert.equal(graph.nodeCount(), 3);
  assert.equal(graph.edgeCount(), 2);
  assert.equal(graph.toGeoJson().features.length, 2);
  assert.ok(graph.nearestNode(52, 21).distanceMeters < 1);
});
test("DBSCAN, k-means, grid cluster, heatmap", () => {
  const points = [];
  for (let i = 0; i < 10; i++) points.push({ lat: 52.23 + i * 0.0005, lon: 21.01 + i * 0.0005 });
  for (let i = 0; i < 10; i++) points.push({ lat: 50.06 + i * 0.0005, lon: 19.94 + i * 0.0005 });
  points.push({ lat: 54.35, lon: 18.65 });
  const db = gis.dbscan(points, 500, 3);
  assert.equal(db.clusters.length, 2);
  assert.equal(db.noise.length, 1);
  const km = gis.kMeans(points.slice(0, 20), 2, { seed: 7 });
  assert.equal(km.clusters.length, 2);
  assert.equal(km.clusters.reduce((s, c) => s + c.count, 0), 20);
  assert.ok(gis.silhouetteScore(points.slice(0, 20), km.assignments) > 0.5);
  assert.ok(gis.gridCluster(points, 0.1).length >= 2);
  assert.ok(gis.clusterByZoom(points, 10).length >= 1);
  assert.ok(gis.hierarchicalCluster(points.slice(0, 20), 5000).length >= 2);
  const heat = gis.heatmapGrid(points, { minLon: 19, maxLon: 22, minLat: 49.5, maxLat: 53 }, 10, 10);
  assert.equal(heat.cells.reduce((s, v) => s + v, 0), 20);
  assert.ok(heat.max >= 1);
  const kde = gis.kernelDensityGrid(points.slice(0, 20), { minLon: 19, maxLon: 22, minLat: 49.5, maxLat: 53 }, 5, 5, 60000);
  assert.ok(kde.max > 0);
  assert.ok(gis.hexbin(points, 0.05).length >= 2);
  close(gis.weightedCentroid([{ lat: 0, lon: 0, weight: 1 }, { lat: 0, lon: 10, weight: 3 }]).lon, 7.5, 1e-9);
});
test("GPX import/export roundtrip and stats", () => {
  const data = {
    metadata: { name: "Spacer & test" },
    waypoints: [{ lat: 52.2297, lon: 21.0122, name: "Start <A>", ele: 110 }],
    routes: [{ name: "Trasa", points: [{ lat: 52.23, lon: 21.01 }, { lat: 52.24, lon: 21.02 }] }],
    tracks: [{
      name: "Track",
      segments: [[
        { lat: 52.23, lon: 21.01, ele: 100, time: "2026-12-26T10:00:00Z" },
        { lat: 52.24, lon: 21.02, ele: 130, time: "2026-12-26T10:10:00Z" },
        { lat: 52.25, lon: 21.02, ele: 120, time: "2026-12-26T10:20:00Z" },
      ]],
    }],
  };
  const xml = gis.buildGpx(data);
  assert.match(xml, /<gpx/);
  assert.match(xml, /&amp;/);
  const parsed = gis.parseGpx(xml);
  assert.equal(parsed.waypoints.length, 1);
  assert.equal(parsed.waypoints[0].name, "Start <A>");
  assert.equal(parsed.routes[0].points.length, 2);
  assert.equal(parsed.tracks[0].segments[0].length, 3);
  const stats = gis.trackStats(parsed.tracks[0].segments[0]);
  assert.ok(stats.distanceMeters > 1500);
  assert.equal(stats.elevationGainMeters, 30);
  assert.equal(stats.elevationLossMeters, 10);
  assert.equal(stats.durationSeconds, 1200);
  assert.equal(gis.elevationProfile(parsed.tracks[0].segments[0]).length, 3);
  const geojson = gis.gpxToGeoJson(parsed);
  assert.equal(geojson.features.length, 3);
  const backXml = gis.geoJsonToGpx(geojson);
  assert.ok(gis.parseGpx(backXml).tracks.length >= 1);
  assert.throws(() => gis.parseGpx("<html></html>"), /not a GPX/);
});
test("SVG and ASCII renderers", () => {
  const fc = gis.makeFeatureCollection([
    gis.makePolygon([[[21, 52.2], [21.05, 52.2], [21.05, 52.25], [21, 52.25], [21, 52.2]]], { name: "Park" }),
    gis.makeLineString([[21, 52.2], [21.05, 52.25]]),
    gis.makePoint(21.025, 52.225, { name: "Sata <andagi>" }),
  ]);
  const svg = gis.renderSvg(fc, { title: "Mapa", graticule: true, scaleBar: true, northArrow: true });
  assert.match(svg, /<svg/);
  assert.match(svg, /Sata &lt;andagi&gt;/);
  assert.match(svg, /Mapa/);
  const tile = gis.latLonToTile(52.225, 21.025, 13);
  assert.match(gis.renderTileSvg(tile.z, tile.x, tile.y, fc), /<svg/);
  const ascii = gis.renderAscii(fc, { cols: 40, rows: 15 });
  const lines = ascii.split("\n");
  assert.equal(lines.length, 17);
  assert.ok(ascii.includes("*"));
  assert.ok(ascii.includes("#"));
  const heat = gis.heatmapGrid([{ lat: 52.22, lon: 21.02 }], { minLon: 21, maxLon: 21.05, minLat: 52.2, maxLat: 52.25 }, 5, 5);
  assert.equal(gis.renderHeatmapAscii(heat).split("\n").length, 5);
  assert.match(gis.choroplethColor(5, 0, 10), /^#/);
  assert.equal(gis.interpolateColor("#000000", "#ffffff", 0.5), "#808080");
});
test("min heap ordering", () => {
  const heap = new gis.MinHeap();
  [5, 1, 9, 3].forEach((v) => heap.push(v, v));
  assert.deepEqual([heap.pop(), heap.pop(), heap.pop(), heap.pop()], [1, 3, 5, 9]);
});
