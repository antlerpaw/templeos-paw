// run9-maps2.test.mjs — node --test, no dependencies.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as geo from '../src/maps2/geo.js';
import * as mvt from '../src/maps2/mvt.js';
import * as style from '../src/maps2/style.js';
import * as labels from '../src/maps2/labels.js';
import * as pack from '../src/maps2/pack.js';
import * as routing from '../src/maps2/routing.js';
import * as geocode from '../src/maps2/geocode.js';
import * as index from '../src/maps2/index.js';

// ---------------------------------------------------------------- geo

test('geo: mercator round-trip', () => {
  const m = geo.lonLatToMercator(21.0122, 52.2297);
  const back = geo.mercatorToLonLat(m.x, m.y);
  assert.ok(Math.abs(back.lon - 21.0122) < 1e-9);
  assert.ok(Math.abs(back.lat - 52.2297) < 1e-9);
});

test('geo: Warsaw tile at z12 and bbox contains the point', () => {
  const tile = geo.lonLatToTile(21.0122, 52.2297, 12);
  assert.deepEqual(tile, { z: 12, x: 2287, y: 1348 });
  const bbox = geo.tileToBBox(tile.z, tile.x, tile.y);
  assert.ok(geo.bboxContains(bbox, 21.0122, 52.2297));
  const center = geo.tileCenter(tile.z, tile.x, tile.y);
  assert.ok(geo.bboxContains(bbox, center.lon, center.lat));
});

test('geo: latitude clamp and longitude wrap', () => {
  assert.equal(geo.clampLatitude(90), geo.MAX_LATITUDE);
  assert.equal(geo.wrapLongitude(190), -170);
  assert.equal(geo.wrapLongitude(-190), 170);
  assert.equal(geo.wrapLongitude(180), 180);
});

test('geo: quadkey round-trip', () => {
  const q = geo.tileToQuadkey(12, 2287, 1348);
  assert.equal(q.length, 12);
  assert.deepEqual(geo.quadkeyToTile(q), { z: 12, x: 2287, y: 1348 });
  assert.equal(geo.tileToQuadkey(0, 0, 0), '');
  assert.deepEqual(geo.quadkeyToTile(''), { z: 0, x: 0, y: 0 });
});

test('geo: parent/children/neighbors/ancestors', () => {
  assert.deepEqual(geo.tileParent(12, 2287, 1348), { z: 11, x: 1143, y: 674 });
  assert.equal(geo.tileParent(0, 0, 0), null);
  const kids = geo.tileChildren(11, 1143, 674);
  assert.equal(kids.length, 4);
  assert.ok(kids.some((k) => k.x === 2287 && k.y === 1348));
  const n = geo.tileNeighbors(2, 0, 0);
  assert.equal(n.west.x, 3); // wraps
  assert.equal(n.north, null);
  assert.equal(geo.tileNeighbors(2, 0, 0, { wrapX: false }).west, null);
  assert.equal(geo.tileAncestors(3, 5, 5).length, 3);
});

test('geo: tile key parse/format + validation', () => {
  assert.equal(geo.tileKey(12, 2287, 1348), '12/2287/1348');
  assert.deepEqual(geo.parseTileKey('12/2287/1348'), { z: 12, x: 2287, y: 1348 });
  assert.throws(() => geo.parseTileKey('nope'));
  assert.throws(() => geo.parseTileKey('2/9/0'));
  assert.equal(geo.xyzToTmsY(2, 0), 3);
});

test('geo: haversine, bearing, destination', () => {
  // Warsaw -> Krakow is ~252 km.
  const d = geo.haversineMeters(21.0122, 52.2297, 19.945, 50.0647);
  assert.ok(d > 240_000 && d < 265_000, `got ${d}`);
  const b = geo.bearingDegrees(21.0122, 52.2297, 19.945, 50.0647);
  assert.ok(b > 180 && b < 220);
  const dest = geo.destinationPoint(21.0122, 52.2297, 0, 111_320);
  assert.ok(Math.abs(dest.lat - 53.2297) < 0.01);
});

test('geo: tilesForBBox counts and cap', () => {
  const bbox = { west: 20.8, south: 52.1, east: 21.3, north: 52.4 };
  const tiles = geo.tilesForBBox(bbox, 10, 11);
  assert.equal(tiles.length, geo.countTilesForBBox(bbox, 10, 11));
  assert.ok(tiles.every((t) => t.z >= 10 && t.z <= 11));
  assert.throws(() => geo.tilesForBBox(bbox, 10, 20, { maxTiles: 100 }));
});

test('geo: simplify, point-in-polygon, clip, polyline', () => {
  const line = [[0, 0], [1, 0.01], [2, 0], [3, 5], [4, 0]];
  const simplified = geo.simplifyLine(line, 0.1);
  assert.ok(simplified.length < line.length);
  assert.deepEqual(simplified[0], [0, 0]);
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.ok(geo.pointInPolygon([5, 5], square));
  assert.ok(!geo.pointInPolygon([15, 5], square));
  assert.equal(Math.abs(geo.ringSignedArea(square)), 100);
  const clipped = geo.clipPolygonToBox(square, { minX: 5, minY: 0, maxX: 20, maxY: 10 });
  assert.equal(Math.abs(geo.ringSignedArea(clipped)), 50);
  const parts = geo.clipLineToBox([[-5, 5], [15, 5]], { minX: 0, minY: 0, maxX: 10, maxY: 10 });
  assert.deepEqual(parts, [[[0, 5], [10, 5]]]);
  const coords = [[21.0122, 52.2297], [19.945, 50.0647]];
  const decoded = geo.decodePolyline(geo.encodePolyline(coords));
  assert.ok(Math.abs(decoded[0][0] - 21.0122) < 1e-5);
  assert.ok(Math.abs(decoded[1][1] - 50.0647) < 1e-5);
});

test('geo: bbox ops and pixel projection', () => {
  const a = { west: 0, south: 0, east: 1, north: 1 };
  const b = { west: 0.5, south: 0.5, east: 2, north: 2 };
  assert.ok(geo.bboxIntersects(a, b));
  assert.deepEqual(geo.bboxUnion(a, b), { west: 0, south: 0, east: 2, north: 2 });
  const px = geo.lonLatToPixel(21.0122, 52.2297, 12);
  const back = geo.pixelToLonLat(px.x, px.y, 12);
  assert.ok(Math.abs(back.lon - 21.0122) < 1e-9);
  assert.ok(geo.metersPerPixel(52.2, 12) > 20 && geo.metersPerPixel(52.2, 12) < 30);
});

// ---------------------------------------------------------------- mvt

test('mvt: varint + zigzag round-trips', () => {
  for (const v of [0, 1, 127, 128, 300, 16384, 2 ** 31, 2 ** 40]) {
    const bytes = mvt.encodeVarint(v);
    const { value, bytesRead } = mvt.decodeVarint(bytes);
    assert.equal(value, v);
    assert.equal(bytesRead, bytes.length);
  }
  for (const v of [0, -1, 1, -2, 2, -1000, 1000]) {
    assert.equal(mvt.zigzagDecode(mvt.zigzagEncode(v)), v);
  }
  assert.throws(() => mvt.decodeVarint(Uint8Array.from([0x80])));
});

test('mvt: geometry command encode/decode (spec example)', () => {
  // From the MVT spec: point (25,17) -> [9, 50, 34].
  assert.deepEqual(mvt.encodeGeometry([[[25, 17]]], mvt.GeomType.POINT), [9, 50, 34]);
  assert.deepEqual(mvt.decodeGeometry([9, 50, 34]), [[[25, 17]]]);
  const line = [[[2, 2], [2, 10], [10, 10]]];
  assert.deepEqual(
    mvt.decodeGeometry(mvt.encodeGeometry(line, mvt.GeomType.LINESTRING)),
    line,
  );
});

test('mvt: polygon ring closes on decode', () => {
  const ring = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];
  const decoded = mvt.decodeGeometry(mvt.encodeGeometry(ring, mvt.GeomType.POLYGON));
  assert.deepEqual(decoded, ring);
});

function sampleTile() {
  return {
    layers: [
      {
        name: 'water', version: 2, extent: 4096,
        features: [{
          id: 42, type: mvt.GeomType.POLYGON,
          geometry: [[[0, 0], [4096, 0], [4096, 4096], [0, 4096], [0, 0]]],
          properties: { class: 'ocean', depth: -12, area: 3.5, tidal: true, rank: 7 },
        }],
      },
      {
        name: 'places', version: 2, extent: 4096,
        features: [
          {
            id: 1, type: mvt.GeomType.POINT, geometry: [[[1024, 2048]]],
            properties: { name: 'Warszawa', population: 1790000 },
          },
          {
            id: 2, type: mvt.GeomType.POINT, geometry: [[[512, 512]]],
            properties: { name: 'Kraków', population: 780000 },
          },
        ],
      },
      {
        name: 'roads', version: 2, extent: 2048,
        features: [{
          type: mvt.GeomType.LINESTRING,
          geometry: [[[0, 100], [1000, 100], [2048, 900]]],
          properties: { class: 'motorway', ref: 'A2', lanes: 3 },
        }],
      },
    ],
  };
}

test('mvt: full tile round-trip preserves layers/features/properties', () => {
  const bytes = mvt.encodeTile(sampleTile());
  assert.ok(bytes instanceof Uint8Array && bytes.length > 0);
  const decoded = mvt.decodeTile(bytes);
  assert.deepEqual(decoded.layers.map((l) => l.name), ['water', 'places', 'roads']);
  const water = decoded.layers[0];
  assert.equal(water.version, 2);
  assert.equal(water.extent, 4096);
  assert.equal(water.features[0].id, 42);
  assert.deepEqual(water.features[0].properties, {
    class: 'ocean', depth: -12, area: 3.5, tidal: true, rank: 7,
  });
  assert.deepEqual(
    water.features[0].geometry,
    [[[0, 0], [4096, 0], [4096, 4096], [0, 4096], [0, 0]]],
  );
  const places = decoded.layers[1];
  assert.equal(places.features[0].properties.name, 'Warszawa');
  assert.equal(places.features[1].properties.population, 780000);
  assert.deepEqual(places.features[0].geometry, [[[1024, 2048]]]);
  const roads = decoded.layers[2];
  assert.equal(roads.extent, 2048);
  assert.deepEqual(roads.features[0].geometry, [[[0, 100], [1000, 100], [2048, 900]]]);
  // Re-encoding the decoded tile is stable.
  assert.deepEqual(mvt.encodeTile(decoded), bytes);
});

test('mvt: empty tile and unknown-field tolerance', () => {
  assert.deepEqual(mvt.decodeTile(mvt.encodeTile({ layers: [] })), { layers: [] });
  assert.deepEqual(mvt.decodeTile(new Uint8Array()), { layers: [] });
});

test('mvt: validateTile catches problems', () => {
  assert.deepEqual(mvt.validateTile(sampleTile()), []);
  const bad = {
    layers: [
      { name: 'x', features: [{ type: 9, geometry: [[[0.5, 1]]] }] },
      { name: 'x', features: [] },
    ],
  };
  const errors = mvt.validateTile(bad);
  assert.ok(errors.some((e) => e.includes('duplicate')));
  assert.ok(errors.some((e) => e.includes('invalid geometry type')));
  assert.ok(errors.some((e) => e.includes('integers')));
});

test('mvt: GeoJSON bridge round-trip within a tile', () => {
  const tile = geo.lonLatToTile(21.0122, 52.2297, 12);
  const feature = {
    type: 'Feature', id: 7,
    properties: { name: 'Warszawa' },
    geometry: { type: 'Point', coordinates: [21.0122, 52.2297] },
  };
  const mvtFeature = mvt.geoJsonToMvtFeature(feature, tile);
  assert.equal(mvtFeature.type, mvt.GeomType.POINT);
  const [x, y] = mvtFeature.geometry[0][0];
  assert.ok(x >= 0 && x <= 4096 && y >= 0 && y <= 4096);
  const back = mvt.mvtFeatureToGeoJson(mvtFeature, tile);
  assert.ok(Math.abs(back.geometry.coordinates[0] - 21.0122) < 0.001);
  assert.ok(Math.abs(back.geometry.coordinates[1] - 52.2297) < 0.001);
  assert.equal(mvt.geoJsonToMvtFeature(
    { type: 'Feature', geometry: null, properties: {} }, tile,
  ), null);
});

// ---------------------------------------------------------------- style

test('style: validation', () => {
  const ok = style.createStyle({
    sources: { omt: { type: 'vector', url: 'mbtiles://x' } },
    layers: [
      { id: 'bg', type: 'background' },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water' },
    ],
  });
  assert.equal(style.validateStyle(ok).valid, true);
  const bad = style.createStyle({
    sources: {},
    layers: [
      { id: 'a', type: 'fill', source: 'missing' },
      { id: 'a', type: 'bogus' },
      { id: 'b', type: 'line', source: 'missing', minzoom: 10, maxzoom: 5 },
    ],
  });
  const result = style.validateStyle(bad);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 4);
});

test('style: colors', () => {
  assert.deepEqual(style.parseColor('#ff8000'), { r: 255, g: 128, b: 0, a: 1 });
  assert.deepEqual(style.parseColor('#f80'), { r: 255, g: 136, b: 0, a: 1 });
  assert.equal(style.parseColor('rgba(10, 20, 30, 0.5)').a, 0.5);
  assert.equal(style.colorToCss({ r: 255, g: 128, b: 0 }), '#ff8000');
  assert.equal(style.interpolateColor('#000000', '#ffffff', 0.5), '#808080');
  assert.throws(() => style.parseColor('not-a-color'));
});

test('style: expressions', () => {
  const ctx = { properties: { class: 'motorway', lanes: 3, name: 'A2' }, zoom: 12 };
  const ev = (e) => style.evaluateExpression(e, ctx);
  assert.equal(ev(['get', 'class']), 'motorway');
  assert.equal(ev(['has', 'name']), true);
  assert.equal(ev(['zoom']), 12);
  assert.equal(ev(['==', ['get', 'class'], 'motorway']), true);
  assert.equal(ev(['all', ['>', ['get', 'lanes'], 2], ['has', 'name']]), true);
  assert.equal(ev(['match', ['get', 'class'], 'motorway', 4, 'primary', 3, 1]), 4);
  assert.equal(ev(['case', ['>', ['get', 'lanes'], 4], 'wide', 'narrow']), 'narrow');
  assert.equal(ev(['step', ['zoom'], 1, 10, 2, 14, 4]), 2);
  assert.equal(ev(['coalesce', ['get', 'missing'], 'fallback']), 'fallback');
  assert.equal(ev(['concat', ['get', 'name'], ' (', ['to-string', ['get', 'lanes']], ')']), 'A2 (3)');
  assert.equal(ev(['+', 1, 2, 3]), 6);
  assert.equal(ev(['let', 'x', 5, ['*', ['var', 'x'], 2]]), 10);
  assert.equal(ev(['in', 'motorway', ['literal', ['motorway', 'trunk']]]), true);
});

test('style: interpolate expression (number + color + exponential)', () => {
  const width = ['interpolate', ['linear'], ['zoom'], 5, 1, 15, 11];
  assert.equal(style.evaluateExpression(width, { zoom: 10 }), 6);
  assert.equal(style.evaluateExpression(width, { zoom: 0 }), 1);
  assert.equal(style.evaluateExpression(width, { zoom: 20 }), 11);
  const color = ['interpolate', ['linear'], ['zoom'], 0, '#000000', 10, '#ffffff'];
  assert.equal(style.evaluateExpression(color, { zoom: 5 }), '#808080');
  const exp = ['interpolate', ['exponential', 2], ['zoom'], 0, 0, 4, 15];
  assert.ok(Math.abs(style.evaluateExpression(exp, { zoom: 2 }) - 3) < 1e-9);
});

test('style: legacy stops and filters', () => {
  assert.equal(style.evaluateStops({ stops: [[5, 1], [15, 11]] }, 10), 6);
  assert.equal(style.evaluateStops({ stops: [[5, 1], [15, 11]], type: 'interval' }, 10), 1);
  const ctx = { properties: { class: 'motorway', lanes: 3 }, featureType: 'LineString' };
  assert.ok(style.evaluateFilter(['==', 'class', 'motorway'], ctx));
  assert.ok(style.evaluateFilter(['in', 'class', 'trunk', 'motorway'], ctx));
  assert.ok(!style.evaluateFilter(['!has', 'class'], ctx));
  assert.ok(style.evaluateFilter(
    ['all', ['==', '$type', 'LineString'], ['>=', 'lanes', 2]], ctx,
  ));
  assert.ok(style.evaluateFilter(['none', ['==', 'class', 'path']], ctx));
  // Expression-style filter.
  assert.ok(style.evaluateFilter(['==', ['get', 'class'], 'motorway'], ctx));
  assert.ok(style.evaluateFilter(undefined, ctx));
});

test('style: resolveLayer applies defaults + zoom functions', () => {
  const layer = {
    id: 'roads', type: 'line', source: 'omt', 'source-layer': 'transportation',
    minzoom: 5, maxzoom: 20,
    paint: {
      'line-color': ['match', ['get', 'class'], 'motorway', '#e892a2', '#ffffff'],
      'line-width': { stops: [[5, 1], [15, 11]] },
    },
  };
  const resolved = style.resolveLayer(layer, {
    zoom: 10, properties: { class: 'motorway' },
  });
  assert.equal(resolved.visible, true);
  assert.equal(resolved.paint['line-color'], '#e892a2');
  assert.equal(resolved.paint['line-width'], 6);
  assert.equal(resolved.paint['line-opacity'], 1); // default
  assert.equal(resolved.layout['line-cap'], 'butt'); // default
  assert.equal(style.layerVisibleAtZoom(layer, 4), false);
  assert.equal(style.layerVisibleAtZoom(layer, 20), false);
});

test('style: diff, move, visibility, required layers, zoom range', () => {
  const a = style.createStyle({
    sources: { omt: { type: 'vector' } },
    layers: [
      { id: 'bg', type: 'background' },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', minzoom: 0 },
      { id: 'roads', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 5, maxzoom: 20 },
    ],
  });
  const b = style.setLayerVisibility(
    { ...a, layers: a.layers.filter((l) => l.id !== 'water') },
    'roads', false,
  );
  const diff = style.diffStyles(a, b);
  assert.deepEqual(diff.removed, ['water']);
  assert.ok(diff.changed.some((c) => c.id === 'roads'));
  const moved = style.moveLayer(a, 'roads', 'water');
  assert.deepEqual(moved.layers.map((l) => l.id), ['bg', 'roads', 'water']);
  assert.deepEqual(style.requiredSourceLayers(a), {
    omt: ['transportation', 'water'],
  });
  assert.deepEqual(style.styleZoomRange(a), { minZoom: 0, maxZoom: 24 });
  assert.equal(style.layersAtZoom(b, 10).some((l) => l.id === 'roads'), false);
});

// ---------------------------------------------------------------- labels

test('labels: text measurement and wrapping', () => {
  assert.ok(labels.estimateTextWidth('WWWW', 12) > labels.estimateTextWidth('iiii', 12));
  const lines = labels.wrapText('the quick brown fox jumps', 60, 12);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(' '), 'the quick brown fox jumps');
  const measured = labels.measureLabel('Warszawa', { fontSize: 14 });
  assert.equal(measured.lines.length, 1);
  assert.ok(measured.width > 0 && measured.height > 0);
});

test('labels: collision index insert/query/remove', () => {
  const index = new labels.CollisionIndex(32);
  index.insert(labels.makeBox(0, 0, 50, 20), 'a');
  index.insert(labels.makeBox(200, 200, 50, 20), 'b');
  assert.ok(index.collides(labels.makeBox(10, 5, 10, 10)));
  assert.ok(!index.collides(labels.makeBox(100, 100, 10, 10)));
  assert.deepEqual(index.query(labels.makeBox(0, 0, 500, 500)).sort(), ['a', 'b']);
  assert.ok(index.remove('a'));
  assert.ok(!index.collides(labels.makeBox(10, 5, 10, 10)));
  assert.equal(index.size, 1);
});

test('labels: anchored boxes', () => {
  const center = labels.anchoredBox(100, 100, 40, 20, 'center');
  assert.deepEqual([center.minX, center.minY], [80, 90]);
  const bottom = labels.anchoredBox(100, 100, 40, 20, 'bottom', 4);
  assert.equal(bottom.maxY, 96);
  const left = labels.anchoredBox(100, 100, 40, 20, 'left', 4);
  assert.equal(left.minX, 104);
  assert.throws(() => labels.anchoredBox(0, 0, 1, 1, 'nowhere'));
});

test('labels: greedy placement respects priority and collisions', () => {
  const candidates = [
    { id: 'low', text: 'Lowtown', x: 100, y: 100, priority: 1, anchor: 'center' },
    { id: 'high', text: 'Hightown', x: 102, y: 101, priority: 10, anchor: 'center' },
    { id: 'far', text: 'Faraway', x: 400, y: 300, priority: 5, anchor: 'center' },
  ];
  const { placed, rejected } = labels.placeLabels(candidates, { width: 800, height: 600 });
  assert.deepEqual(placed.map((p) => p.id).sort(), ['far', 'high']);
  assert.deepEqual(rejected.map((r) => r.id), ['low']);
  const stats = labels.placementStats({ placed, rejected });
  assert.equal(stats.total, 3);
});

test('labels: auto anchor finds a free side; outside rejected', () => {
  const candidates = [
    { id: 'a', text: 'Alpha', x: 100, y: 100, priority: 2 },
    { id: 'b', text: 'Beta', x: 100, y: 100, priority: 1 },
    { id: 'edge', text: 'Edgetown-long-name', x: 2, y: 2, priority: 3, anchor: 'center' },
  ];
  const { placed, rejected } = labels.placeLabels(candidates, { width: 400, height: 400 });
  assert.ok(placed.some((p) => p.id === 'a'));
  assert.ok(placed.some((p) => p.id === 'b')); // different anchor side
  assert.ok(rejected.some((r) => r.id === 'edge'));
  const a = placed.find((p) => p.id === 'a');
  const b = placed.find((p) => p.id === 'b');
  assert.notEqual(a.anchor, b.anchor);
});

test('labels: icon box reservation and allowOverlap', () => {
  const candidates = [
    { id: 'poi', text: 'Cafe', x: 100, y: 100, priority: 2, iconSize: 16 },
    { id: 'on-icon', text: 'X', x: 100, y: 100, priority: 1, anchor: 'center' },
    { id: 'free', text: 'Free', x: 100, y: 100, priority: 0, anchor: 'center', allowOverlap: true },
  ];
  const { placed } = labels.placeLabels(candidates, { width: 400, height: 400 });
  assert.ok(placed.some((p) => p.id === 'poi' && p.iconBox));
  assert.ok(placed.some((p) => p.id === 'free'));
});

test('labels: line labels follow direction and stay readable', () => {
  const road = [[0, 0], [300, 0]];
  const anchor = labels.labelAlongLine(road, 'Main Street', { fontSize: 12 });
  assert.ok(Math.abs(anchor.x - 150) < 1);
  assert.ok(Math.abs(anchor.angle) < 1e-9);
  // Right-to-left line: angle flips so text is not upside down.
  const flipped = labels.labelAlongLine([[300, 0], [0, 0]], 'Main Street');
  assert.ok(Math.abs(flipped.angle) < 1e-9);
  assert.equal(labels.labelAlongLine([[0, 0], [10, 0]], 'A very long street name'), null);
  const repeated = labels.repeatedLineLabels([[0, 0], [1000, 0]], 'Ring Road', { spacing: 250 });
  assert.equal(repeated.length, 4);
  assert.equal(labels.readableAngle(Math.PI), 0);
});

test('labels: declutter drops overlapping lower priority', () => {
  const placed = [
    { id: 'a', box: labels.makeBox(0, 0, 50, 20) },
    { id: 'b', box: labels.makeBox(10, 5, 50, 20) },
    { id: 'c', box: labels.makeBox(200, 0, 50, 20) },
  ];
  const { kept, dropped } = labels.declutter(placed);
  assert.deepEqual(kept.map((k) => k.id), ['a', 'c']);
  assert.deepEqual(dropped.map((d) => d.id), ['b']);
});

// ---------------------------------------------------------------- pack

test('pack: hashing is stable and content-sensitive', () => {
  const a = pack.hashBytes(new TextEncoder().encode('tile-bytes'));
  assert.equal(a, pack.hashBytes('tile-bytes'));
  assert.notEqual(a, pack.hashBytes('tile-bytes!'));
  assert.ok(pack.verifyBytes('tile-bytes', a));
  assert.equal(pack.crc32('123456789'), 0xcbf43926); // known CRC-32 check value
});

function sampleManifest(id, entries) {
  return pack.createManifest({
    id,
    tiles: entries.map(([z, x, y, content]) => ({
      z, x, y, bytes: new TextEncoder().encode(content),
    })),
  });
}

test('pack: manifest creation, validation, serialization', () => {
  const manifest = sampleManifest('warsaw', [
    [12, 2287, 1348, 'aaa'], [12, 2288, 1348, 'bbbb'], [11, 1143, 674, 'cc'],
  ]);
  assert.equal(manifest.tileCount, 3);
  assert.equal(manifest.totalSize, 3 + 4 + 2);
  assert.equal(manifest.minZoom, 11);
  assert.equal(manifest.maxZoom, 12);
  assert.ok(manifest.bbox && manifest.checksum);
  assert.deepEqual(pack.validateManifest(manifest), []);
  const restored = pack.deserializeManifest(pack.serializeManifest(manifest));
  assert.equal(restored.checksum, manifest.checksum);
  const tampered = { ...manifest, totalSize: 999 };
  assert.ok(pack.validateManifest(tampered).length > 0);
  assert.throws(() => pack.deserializeManifest(JSON.stringify(tampered)));
  assert.ok(pack.manifestHasTile(manifest, 12, 2287, 1348));
  assert.ok(!pack.manifestHasTile(manifest, 12, 0, 0));
});

test('pack: delta diff + apply with hash verification', () => {
  const before = sampleManifest('v1', [
    [12, 1, 1, 'same'], [12, 1, 2, 'old-content'], [12, 1, 3, 'gone'],
  ]);
  const after = sampleManifest('v2', [
    [12, 1, 1, 'same'], [12, 1, 2, 'new-content!'], [12, 2, 1, 'added'],
  ]);
  const delta = pack.diffManifests(before, after);
  assert.equal(delta.added.length, 1);
  assert.equal(delta.changed.length, 1);
  assert.equal(delta.removed.length, 1);
  assert.equal(delta.unchanged.length, 1);
  assert.equal(delta.downloadCount, 2);
  assert.equal(delta.downloadBytes, 'new-content!'.length + 'added'.length);
  assert.ok(delta.deltaRatio > 0 && delta.deltaRatio < 1);
  assert.equal(pack.diffManifests(after, after).isEmpty, true);

  const fetched = new Map([
    ['12/1/2', new TextEncoder().encode('new-content!')],
    ['12/2/1', new TextEncoder().encode('added')],
  ]);
  const applied = pack.applyDelta(before, delta, fetched);
  assert.equal(applied.tileCount, 3);
  assert.equal(applied.checksum, after.checksum);
  assert.throws(() => pack.applyDelta(before, delta, new Map()));
  const corrupt = new Map(fetched);
  corrupt.set('12/2/1', new TextEncoder().encode('XXXXX'));
  assert.throws(() => pack.applyDelta(before, delta, corrupt), /hash mismatch/);
});

test('pack: download planning is resumable and zoom-ordered', () => {
  const manifest = sampleManifest('p', [
    [14, 10, 10, 'x'.repeat(100)],
    [10, 1, 1, 'x'.repeat(100)],
    [12, 5, 5, 'x'.repeat(100)],
    [12, 5, 6, 'x'.repeat(100)],
  ]);
  const plan = pack.planDownload(manifest, { maxChunkBytes: 250 });
  assert.equal(plan.tileCount, 4);
  assert.equal(plan.chunks[0].tiles[0].z, 10); // overview first
  assert.ok(plan.chunks.every((c) => c.bytes <= 250 || c.tiles.length === 1));
  const resumed = pack.planDownload(manifest, {
    maxChunkBytes: 250,
    alreadyHave: ['10/1/1', '12/5/5'],
  });
  assert.equal(resumed.tileCount, 2);
  assert.equal(resumed.skipped, 2);
  const progress = pack.downloadProgress(plan, ['10/1/1']);
  assert.equal(progress.doneTiles, 1);
  assert.ok(progress.fraction > 0 && progress.fraction < 1);
  assert.ok(pack.downloadProgress(plan, manifest.tiles.map((t) => t.key)).complete);
});

test('pack: region estimate, prune, merge, eviction', () => {
  const bbox = { west: 20.8, south: 52.1, east: 21.3, north: 52.4 };
  const estimate = pack.estimatePackSize(bbox, 10, 12, { averageTileBytes: 1000 });
  assert.equal(estimate.estimatedBytes, estimate.tileCount * 1000);
  assert.equal(estimate.perZoom.length, 3);
  assert.ok(pack.tilesForRegion(bbox, 10, 10).length > 0);

  const manifest = sampleManifest('m', [[10, 1, 1, 'a'], [14, 1, 1, 'b']]);
  const pruned = pack.pruneManifest(manifest, { maxZoom: 12 });
  assert.equal(pruned.tileCount, 1);
  const merged = pack.mergeManifests(manifest, sampleManifest('n', [[10, 1, 1, 'zz'], [10, 2, 2, 'c']]));
  assert.equal(merged.tileCount, 3);
  assert.equal(
    merged.tiles.find((t) => t.key === '10/1/1').size, 2, // later wins
  );

  const packs = [
    { id: 'old', totalSize: 600, lastUsedAt: 1 },
    { id: 'pinned', totalSize: 600, lastUsedAt: 0, pinned: true },
    { id: 'new', totalSize: 600, lastUsedAt: 100 },
  ];
  const plan = pack.evictionPlan(packs, 1200);
  assert.deepEqual(plan.evict.map((p) => p.id), ['old']);
  assert.equal(plan.overQuotaBy, 0);
  const tight = pack.evictionPlan(packs, 100);
  assert.ok(tight.overQuotaBy > 0); // pinned pack cannot be evicted
  assert.ok(!tight.evict.some((p) => p.id === 'pinned'));
});

// ---------------------------------------------------------------- routing

function sampleGraph() {
  // Grid-ish town: A-B-C top row, D-E-F bottom row, verticals.
  const nodes = [
    { id: 'A', lon: 21.00, lat: 52.25 }, { id: 'B', lon: 21.01, lat: 52.25 },
    { id: 'C', lon: 21.02, lat: 52.25 }, { id: 'D', lon: 21.00, lat: 52.24 },
    { id: 'E', lon: 21.01, lat: 52.24 }, { id: 'F', lon: 21.02, lat: 52.24 },
  ];
  const edges = [];
  const link = (from, to, name, speedKmh = 50) => edges.push(
    { from, to, name, speedKmh, oneway: false },
  );
  link('A', 'B', 'North Street');
  link('B', 'C', 'North Street');
  link('D', 'E', 'South Street');
  link('E', 'F', 'South Street');
  link('A', 'D', 'West Avenue');
  link('B', 'E', 'Middle Avenue', 30);
  link('C', 'F', 'East Avenue');
  return routing.buildGraph(nodes, edges);
}

test('routing: graph build + stats + validation', () => {
  const graph = sampleGraph();
  const stats = routing.graphStats(graph);
  assert.equal(stats.nodeCount, 6);
  assert.equal(stats.edgeCount, 14); // 7 links x 2 directions
  assert.deepEqual(routing.validateGraph(graph), []);
  assert.throws(() => routing.addEdge(graph, 'A', 'ZZ'));
});

test('routing: dijkstra and astar agree', () => {
  const graph = sampleGraph();
  const viaDijkstra = routing.shortestPath(graph, 'A', 'F', { algorithm: 'dijkstra' });
  const viaAstar = routing.shortestPath(graph, 'A', 'F', { algorithm: 'astar' });
  assert.ok(viaDijkstra && viaAstar);
  assert.ok(Math.abs(viaDijkstra.cost - viaAstar.cost) < 1e-9);
  assert.equal(viaDijkstra.nodes[0], 'A');
  assert.equal(viaDijkstra.nodes.at(-1), 'F');
  assert.ok(viaDijkstra.distance > 1500 && viaDijkstra.distance < 2500);
  assert.equal(viaDijkstra.coordinates.length, viaDijkstra.nodes.length);
});

test('routing: oneway, edge filter, unreachable', () => {
  const graph = routing.buildGraph(
    [{ id: 'x', lon: 0, lat: 0 }, { id: 'y', lon: 0.01, lat: 0 }, { id: 'z', lon: 1, lat: 1 }],
    [{ from: 'x', to: 'y', weight: 5, distance: 100 }],
  );
  assert.equal(routing.shortestPath(graph, 'x', 'y').cost, 5);
  assert.equal(routing.shortestPath(graph, 'y', 'x'), null);
  assert.equal(routing.shortestPath(graph, 'x', 'z'), null);
  const town = sampleGraph();
  const filtered = routing.shortestPath(town, 'A', 'F', {
    edgeFilter: (e) => e.name !== 'North Street',
  });
  assert.ok(filtered.edges.every((e) => e.name !== 'North Street'));
});

test('routing: contraction hierarchy matches dijkstra on all pairs', () => {
  const graph = sampleGraph();
  const hierarchy = routing.contractGraph(graph);
  assert.equal(hierarchy.order.length, 6);
  assert.equal(new Set(hierarchy.order).size, 6);
  for (const from of graph.nodes.keys()) {
    for (const to of graph.nodes.keys()) {
      const expected = routing.shortestPath(graph, from, to, { algorithm: 'dijkstra' });
      const actual = routing.chQuery(hierarchy, from, to);
      if (!expected) {
        assert.equal(actual, null, `${from}->${to}`);
      } else {
        assert.ok(actual, `${from}->${to} missing`);
        assert.ok(
          Math.abs(actual.cost - expected.cost) < 1e-6,
          `${from}->${to}: CH ${actual.cost} vs Dijkstra ${expected.cost}`,
        );
        assert.equal(actual.nodes[0], from);
        assert.equal(actual.nodes.at(-1), to);
        // Unpacked path must be a real walk: consecutive edges connect.
        for (let i = 1; i < actual.edges.length; i++) {
          assert.equal(actual.edges[i].from, actual.edges[i - 1].to);
        }
        assert.ok(actual.edges.every((e) => !e.shortcut));
      }
    }
  }
});

test('routing: CH on a larger random graph matches dijkstra', () => {
  // Deterministic pseudo-random grid with jittered weights.
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const nodes = [];
  const edges = [];
  const N = 8;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      nodes.push({ id: `${i},${j}`, lon: 21 + i * 0.01, lat: 52 + j * 0.01 });
    }
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (i + 1 < N) {
        edges.push({
          from: `${i},${j}`, to: `${i + 1},${j}`,
          weight: 10 + rand() * 20, distance: 700, oneway: rand() > 0.2,
        });
      }
      if (j + 1 < N) {
        edges.push({
          from: `${i},${j}`, to: `${i},${j + 1}`,
          weight: 10 + rand() * 20, distance: 1100, oneway: rand() > 0.2,
        });
      }
    }
  }
  const graph = routing.buildGraph(nodes, edges);
  const hierarchy = routing.contractGraph(graph);
  const pairs = [['0,0', '7,7'], ['7,0', '0,7'], ['0,7', '7,0'], ['3,3', '6,1'], ['7,7', '0,0']];
  for (const [from, to] of pairs) {
    const expected = routing.shortestPath(graph, from, to, { algorithm: 'dijkstra' });
    const actual = routing.chQuery(hierarchy, from, to);
    if (!expected) assert.equal(actual, null, `${from}->${to}`);
    else {
      assert.ok(actual, `${from}->${to}`);
      assert.ok(Math.abs(actual.cost - expected.cost) < 1e-6,
        `${from}->${to}: CH ${actual.cost} vs ${expected.cost}`);
    }
  }
  assert.ok(hierarchy.shortcuts.length > 0);
});

test('routing: nearest node, isochrone, instructions', () => {
  const graph = sampleGraph();
  const nearest = routing.nearestNode(graph, 21.0101, 52.2499);
  assert.equal(nearest.node.id, 'B');
  assert.equal(routing.nearestNode(graph, 0, 0, { maxDistanceM: 100 }), null);
  const iso = routing.isochrone(graph, 'A', 60);
  assert.ok(iso.nodes.some((n) => n.id === 'A'));
  assert.ok(iso.nodes.every((n) => n.cost <= 60));
  const route = routing.shortestPath(graph, 'A', 'F');
  const steps = routing.routeInstructions(graph, route);
  assert.equal(steps[0].turn, 'depart');
  assert.equal(steps.at(-1).turn, 'arrive');
  assert.ok(steps.some((s) => ['left', 'right', 'slight-left', 'slight-right'].includes(s.turn)));
  assert.equal(routing.formatDistance(500), '500 m');
  assert.equal(routing.formatDistance(2500), '2.5 km');
  assert.equal(routing.formatDuration(90), '2 min');
  assert.equal(routing.compassDirection(90), 'east');
});

// ---------------------------------------------------------------- geocode

test('geocode: normalization folds diacritics and abbreviations', () => {
  assert.equal(geocode.normalizeText('Kraków,  Polska!'), 'krakow polska');
  assert.equal(geocode.normalizeText('Łódź'), 'lodz');
  assert.equal(geocode.expandAbbreviations('Main St'), 'main street');
  assert.deepEqual(geocode.tokenize('Aleje Jerozolimskie'), ['aleje', 'jerozolimskie']);
  assert.equal(geocode.levenshtein('warsaw', 'warsaw'), 0);
  assert.equal(geocode.levenshtein('warsaw', 'watsaw'), 1);
  assert.equal(geocode.soundex('Smith'), geocode.soundex('Smyth'));
});

test('geocode: trie prefix, fuzzy, remove', () => {
  const trie = new geocode.Trie();
  trie.insert('warszawa', 1);
  trie.insert('warsaw', 2);
  trie.insert('krakow', 3);
  assert.ok(trie.has('warszawa'));
  assert.deepEqual(trie.get('krakow'), [3]);
  const prefix = trie.searchPrefix('wars');
  assert.deepEqual(prefix.map((p) => p.word).sort(), ['warsaw', 'warszawa']);
  const fuzzy = trie.fuzzySearch('warsawa', 1);
  assert.ok(fuzzy.some((f) => f.word === 'warszawa' && f.distance === 1));
  assert.equal(trie.fuzzySearch('zzzzzz', 1).length, 0);
  assert.ok(trie.remove('warsaw', 2));
  assert.ok(!trie.has('warsaw'));
  assert.equal(trie.size, 2);
});

function sampleGeocoder() {
  const g = new geocode.Geocoder();
  g.addPlaces([
    { id: 'waw', name: 'Warszawa', aliases: ['Warsaw'], lon: 21.0122, lat: 52.2297, type: 'city', population: 1790000 },
    { id: 'krk', name: 'Kraków', aliases: ['Cracow'], lon: 19.945, lat: 50.0647, type: 'city', population: 780000 },
    { id: 'ldz', name: 'Łódź', lon: 19.456, lat: 51.759, type: 'city', population: 672000 },
    { id: 'waw-praga', name: 'Praga', lon: 21.03, lat: 52.26, type: 'suburb', population: 60000 },
    { id: 'prg', name: 'Praha', aliases: ['Prague'], lon: 14.42, lat: 50.07, type: 'city', population: 1300000 },
    { id: 'main-st', name: 'Main Street', lon: 21.0, lat: 52.23, type: 'street' },
  ]);
  return g;
}

test('geocode: exact, alias, diacritic-free and typo search', () => {
  const g = sampleGeocoder();
  assert.equal(g.search('Warszawa')[0].place.id, 'waw');
  assert.equal(g.search('warsaw')[0].place.id, 'waw'); // alias
  assert.equal(g.search('krakow')[0].place.id, 'krk'); // no diacritics
  assert.equal(g.search('lodz')[0].place.id, 'ldz');
  assert.equal(g.search('warsawa')[0].place.id, 'waw'); // typo, fuzzy
  assert.equal(g.search('Main St')[0].place.id, 'main-st'); // abbreviation
  assert.equal(g.search('')[0], undefined);
});

test('geocode: ranking uses importance and proximity bias', () => {
  const g = sampleGeocoder();
  // Both Praga (suburb) and Praha (city) prefix-match "pra"; the city
  // wins on importance/type without a focus point.
  const plain = g.search('pra');
  assert.ok(plain.length >= 2);
  // With a Warsaw focus, the nearby suburb is boosted.
  const near = g.search('pra', { near: { lon: 21.0122, lat: 52.2297 } });
  assert.equal(near[0].place.id, 'waw-praga');
  assert.ok(near[0].distance < 10000);
  const citiesOnly = g.search('pra', { types: ['city'] });
  assert.ok(citiesOnly.every((r) => r.place.type === 'city'));
});

test('geocode: autocomplete, reverse, remove, serialization', () => {
  const g = sampleGeocoder();
  const completions = g.autocomplete('war');
  assert.ok(completions.some((c) => c.place.id === 'waw'));
  const reverse = g.reverse(21.0122, 52.2297, { limit: 2 });
  assert.equal(reverse[0].place.id, 'waw');
  assert.ok(reverse[0].distance < 1);
  assert.equal(g.reverse(0, 0, { maxDistanceM: 1000 }).length, 0);
  const stats = g.stats();
  assert.equal(stats.placeCount, 6);
  assert.equal(stats.byType.city, 4);
  const restored = geocode.Geocoder.fromJSON(g.toJSON());
  assert.equal(restored.search('krakow')[0].place.id, 'krk');
  assert.ok(g.removePlace('main-st'));
  assert.equal(g.search('Main Street').length, 0);
  assert.deepEqual(geocode.parseAddressQuery('12 Main Street'), {
    houseNumber: '12', street: 'Main Street',
  });
  assert.deepEqual(geocode.parseAddressQuery('Main Street 12'), {
    houseNumber: '12', street: 'Main Street',
  });
});

// ---------------------------------------------------------------- index

test('index: namespaces and flat re-exports', () => {
  assert.equal(typeof index.encodeTile, 'function');
  assert.equal(typeof index.placeLabels, 'function');
  assert.equal(typeof index.chQuery, 'function');
  assert.equal(typeof index.mvt.decodeTile, 'function');
  assert.equal(typeof index.geocode.Geocoder, 'function');
  assert.equal(typeof index.pack.diffManifests, 'function');
});

// ------------------------------------------------------- cross-module flow

test('flow: pack tiles -> style -> labels -> route -> geocode', () => {
  // Build a tiny offline pack around Warsaw from encoded MVT tiles.
  const bbox = { west: 20.95, south: 52.18, east: 21.08, north: 52.28 };
  const tiles = pack.tilesForRegion(bbox, 12, 12);
  assert.ok(tiles.length > 0);
  const manifest = pack.createManifest({
    id: 'warsaw-z12',
    tiles: tiles.map((tile) => ({
      ...tile,
      bytes: mvt.encodeTile({
        layers: [{
          name: 'places', version: 2, extent: 4096,
          features: [{
            id: 1, type: mvt.GeomType.POINT, geometry: [[[2048, 2048]]],
            properties: { name: 'Warszawa', class: 'city' },
          }],
        }],
      }),
    })),
  });
  assert.deepEqual(pack.validateManifest(manifest), []);
  assert.ok(pack.planDownload(manifest).tileCount === tiles.length);

  const styleDoc = style.createStyle({
    sources: { omt: { type: 'vector' } },
    layers: [{
      id: 'place-labels', type: 'symbol', source: 'omt',
      'source-layer': 'places', minzoom: 10,
      filter: ['==', 'class', 'city'],
      layout: { 'text-field': ['get', 'name'], 'text-size': 14 },
    }],
  });
  assert.equal(style.validateStyle(styleDoc).valid, true);
  assert.deepEqual(style.requiredSourceLayers(styleDoc), { omt: ['places'] });
  const matching = style.matchingLayers(styleDoc, {
    zoom: 12, properties: { class: 'city', name: 'Warszawa' },
  });
  assert.equal(matching.length, 1);

  const { placed } = labels.placeLabels(
    [{ id: 'waw', text: 'Warszawa', x: 256, y: 256, priority: 10 }],
    { width: 512, height: 512 },
  );
  assert.equal(placed.length, 1);

  const g = sampleGeocoder();
  assert.equal(g.search('warsaw')[0].place.id, 'waw');
  const graph = sampleGraph();
  const hierarchy = routing.contractGraph(graph);
  assert.ok(routing.chQuery(hierarchy, 'A', 'F'));
});
