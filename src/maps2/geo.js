// geo.js — Web-Mercator projection, slippy-tile math and small geometry
// helpers shared by the maps2 offline-tile modules. No dependencies.
// Coordinates are [lon, lat] degrees unless a name says otherwise.

export const EARTH_RADIUS_M = 6378137;
export const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * EARTH_RADIUS_M;
export const MAX_LATITUDE = 85.05112878;
export const TILE_SIZE = 256;

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export function clamp(value, min, max) {
  if (!Number.isFinite(value)) throw new TypeError(`clamp: not finite: ${value}`);
  return Math.min(max, Math.max(min, value));
}

export function clampLatitude(lat) {
  return clamp(lat, -MAX_LATITUDE, MAX_LATITUDE);
}

export function wrapLongitude(lon) {
  if (!Number.isFinite(lon)) throw new TypeError(`wrapLongitude: not finite: ${lon}`);
  let wrapped = ((lon + 180) % 360 + 360) % 360 - 180;
  // Keep +180 representable instead of folding it to -180.
  if (wrapped === -180 && lon > 0) wrapped = 180;
  return wrapped;
}

export function lonLatToMercator(lon, lat) {
  const phi = clampLatitude(lat) * DEG;
  return {
    x: EARTH_RADIUS_M * wrapLongitude(lon) * DEG,
    y: EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
  };
}

export function mercatorToLonLat(x, y) {
  return {
    lon: (x / EARTH_RADIUS_M) * RAD,
    lat: (2 * Math.atan(Math.exp(y / EARTH_RADIUS_M)) - Math.PI / 2) * RAD,
  };
}

/** Normalized world coordinates in [0,1] x [0,1], origin top-left. */
export function lonLatToWorld(lon, lat) {
  const phi = clampLatitude(lat) * DEG;
  return {
    x: (wrapLongitude(lon) + 180) / 360,
    y: (1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2,
  };
}

export function worldToLonLat(x, y) {
  const n = Math.PI * (1 - 2 * y);
  return {
    lon: x * 360 - 180,
    lat: Math.atan(Math.sinh(n)) * RAD,
  };
}

/** Pixel coordinates at a (possibly fractional) zoom, 256px tiles. */
export function lonLatToPixel(lon, lat, zoom, tileSize = TILE_SIZE) {
  const scale = tileSize * 2 ** zoom;
  const world = lonLatToWorld(lon, lat);
  return { x: world.x * scale, y: world.y * scale };
}

export function pixelToLonLat(x, y, zoom, tileSize = TILE_SIZE) {
  const scale = tileSize * 2 ** zoom;
  return worldToLonLat(x / scale, y / scale);
}

export function metersPerPixel(lat, zoom, tileSize = TILE_SIZE) {
  return (Math.cos(clampLatitude(lat) * DEG) * EARTH_CIRCUMFERENCE_M)
    / (tileSize * 2 ** zoom);
}

export function zoomForMetersPerPixel(mpp, lat, tileSize = TILE_SIZE) {
  if (!(mpp > 0)) throw new RangeError('zoomForMetersPerPixel: mpp must be > 0');
  return Math.log2((Math.cos(clampLatitude(lat) * DEG) * EARTH_CIRCUMFERENCE_M)
    / (tileSize * mpp));
}

function assertZoom(z) {
  if (!Number.isInteger(z) || z < 0 || z > 30) {
    throw new RangeError(`invalid zoom: ${z}`);
  }
}

export function lonLatToTile(lon, lat, z) {
  assertZoom(z);
  const n = 2 ** z;
  const world = lonLatToWorld(lon, lat);
  return {
    z,
    x: clamp(Math.floor(world.x * n), 0, n - 1),
    y: clamp(Math.floor(world.y * n), 0, n - 1),
  };
}

/** Fractional tile position, useful for projecting into a tile extent. */
export function lonLatToTileFraction(lon, lat, z) {
  assertZoom(z);
  const n = 2 ** z;
  const world = lonLatToWorld(lon, lat);
  return { z, x: world.x * n, y: world.y * n };
}

export function tileToBBox(z, x, y) {
  assertZoom(z);
  const n = 2 ** z;
  const nw = worldToLonLat(x / n, y / n);
  const se = worldToLonLat((x + 1) / n, (y + 1) / n);
  return { west: nw.lon, south: se.lat, east: se.lon, north: nw.lat };
}

export function tileCenter(z, x, y) {
  const b = tileToBBox(z, x, y);
  return { lon: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 };
}

export function tileParent(z, x, y) {
  assertZoom(z);
  if (z === 0) return null;
  return { z: z - 1, x: Math.floor(x / 2), y: Math.floor(y / 2) };
}

export function tileChildren(z, x, y) {
  assertZoom(z);
  return [
    { z: z + 1, x: x * 2, y: y * 2 },
    { z: z + 1, x: x * 2 + 1, y: y * 2 },
    { z: z + 1, x: x * 2, y: y * 2 + 1 },
    { z: z + 1, x: x * 2 + 1, y: y * 2 + 1 },
  ];
}

export function tileAncestors(z, x, y) {
  const out = [];
  let current = tileParent(z, x, y);
  while (current) {
    out.push(current);
    current = tileParent(current.z, current.x, current.y);
  }
  return out;
}

export function tileNeighbors(z, x, y, { wrapX = true } = {}) {
  assertZoom(z);
  const n = 2 ** z;
  const out = {};
  const dirs = {
    north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0],
    northWest: [-1, -1], northEast: [1, -1], southWest: [-1, 1], southEast: [1, 1],
  };
  for (const [name, [dx, dy]] of Object.entries(dirs)) {
    let nx = x + dx;
    const ny = y + dy;
    if (ny < 0 || ny >= n) { out[name] = null; continue; }
    if (wrapX) nx = ((nx % n) + n) % n;
    else if (nx < 0 || nx >= n) { out[name] = null; continue; }
    out[name] = { z, x: nx, y: ny };
  }
  return out;
}

export function tileKey(z, x, y) {
  return `${z}/${x}/${y}`;
}

export function parseTileKey(key) {
  const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(String(key).trim());
  if (!m) throw new TypeError(`invalid tile key: ${key}`);
  const tile = { z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };
  assertZoom(tile.z);
  const n = 2 ** tile.z;
  if (tile.x >= n || tile.y >= n) throw new RangeError(`tile out of range: ${key}`);
  return tile;
}

export function tileToQuadkey(z, x, y) {
  assertZoom(z);
  let quad = '';
  for (let i = z; i > 0; i--) {
    let digit = 0;
    const mask = 1 << (i - 1);
    if (x & mask) digit += 1;
    if (y & mask) digit += 2;
    quad += String(digit);
  }
  return quad;
}

export function quadkeyToTile(quadkey) {
  const q = String(quadkey);
  if (!/^[0-3]*$/.test(q)) throw new TypeError(`invalid quadkey: ${quadkey}`);
  let x = 0;
  let y = 0;
  for (let i = 0; i < q.length; i++) {
    const mask = 1 << (q.length - i - 1);
    const digit = Number(q[i]);
    if (digit & 1) x |= mask;
    if (digit & 2) y |= mask;
  }
  return { z: q.length, x, y };
}

/** TMS row (origin bottom-left) <-> XYZ row (origin top-left). */
export function xyzToTmsY(z, y) {
  assertZoom(z);
  return 2 ** z - 1 - y;
}

export function bboxContains(bbox, lon, lat) {
  return lon >= bbox.west && lon <= bbox.east
    && lat >= bbox.south && lat <= bbox.north;
}

export function bboxIntersects(a, b) {
  return a.west <= b.east && a.east >= b.west
    && a.south <= b.north && a.north >= b.south;
}

export function bboxUnion(a, b) {
  return {
    west: Math.min(a.west, b.west),
    south: Math.min(a.south, b.south),
    east: Math.max(a.east, b.east),
    north: Math.max(a.north, b.north),
  };
}

export function bboxExpand(bbox, marginDeg) {
  return {
    west: bbox.west - marginDeg,
    south: clampLatitude(bbox.south - marginDeg),
    east: bbox.east + marginDeg,
    north: clampLatitude(bbox.north + marginDeg),
  };
}

export function bboxCenter(bbox) {
  return { lon: (bbox.west + bbox.east) / 2, lat: (bbox.south + bbox.north) / 2 };
}

export function bboxAreaKm2(bbox) {
  const widthM = haversineMeters(bbox.west, bbox.south, bbox.east, bbox.south);
  const heightM = haversineMeters(bbox.west, bbox.south, bbox.west, bbox.north);
  return (widthM * heightM) / 1e6;
}

export function tileRangeForBBox(bbox, z) {
  assertZoom(z);
  const nw = lonLatToTile(bbox.west, bbox.north, z);
  const se = lonLatToTile(bbox.east, bbox.south, z);
  return { z, minX: nw.x, maxX: se.x, minY: nw.y, maxY: se.y };
}

export function countTilesForBBox(bbox, minZoom, maxZoom) {
  let total = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const r = tileRangeForBBox(bbox, z);
    total += (r.maxX - r.minX + 1) * (r.maxY - r.minY + 1);
  }
  return total;
}

export function tilesForBBox(bbox, minZoom, maxZoom, { maxTiles = 100000 } = {}) {
  const total = countTilesForBBox(bbox, minZoom, maxZoom);
  if (total > maxTiles) {
    throw new RangeError(
      `tilesForBBox: ${total} tiles exceeds cap ${maxTiles}; narrow bbox or zooms`,
    );
  }
  const tiles = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const r = tileRangeForBBox(bbox, z);
    for (let x = r.minX; x <= r.maxX; x++) {
      for (let y = r.minY; y <= r.maxY; y++) tiles.push({ z, x, y });
    }
  }
  return tiles;
}

export function haversineMeters(lon1, lat1, lon2, lat2) {
  const dLat = (lat2 - lat1) * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearingDegrees(lon1, lat1, lon2, lat2) {
  const dLon = (lon2 - lon1) * DEG;
  const phi1 = lat1 * DEG;
  const phi2 = lat2 * DEG;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2)
    - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (Math.atan2(y, x) * RAD + 360) % 360;
}

export function destinationPoint(lon, lat, bearingDeg, distanceM) {
  const delta = distanceM / EARTH_RADIUS_M;
  const theta = bearingDeg * DEG;
  const phi1 = lat * DEG;
  const lambda1 = lon * DEG;
  const phi2 = Math.asin(
    Math.sin(phi1) * Math.cos(delta)
    + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta),
  );
  const lambda2 = lambda1 + Math.atan2(
    Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
    Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
  );
  return { lon: wrapLongitude(lambda2 * RAD), lat: phi2 * RAD };
}

export function lineLengthMeters(coords) {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineMeters(
      coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1],
    );
  }
  return total;
}

/** Distance from point p to segment a-b in the points' own units. */
export function distancePointToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2, 0, 1);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function closestPointOnSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return { point: [a[0], a[1]], t: 0 };
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2, 0, 1);
  return { point: [a[0] + t * dx, a[1] + t * dy], t };
}

/** Douglas-Peucker simplification; tolerance in coordinate units. */
export function simplifyLine(coords, tolerance) {
  if (coords.length <= 2 || tolerance <= 0) return coords.map((c) => [...c]);
  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxDist = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = distancePointToSegment(coords[i], coords[first], coords[last]);
      if (d > maxDist) { maxDist = d; index = i; }
    }
    if (index !== -1 && maxDist > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return coords.filter((_, i) => keep[i]).map((c) => [...c]);
}

export function pointInPolygon(point, ring) {
  let inside = false;
  const [px, py] = point;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = (yi > py) !== (yj > py)
      && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Signed area (shoelace); positive for counter-clockwise in x/y-up space. */
export function ringSignedArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

export function ringCentroid(ring) {
  const area = ringSignedArea(ring);
  if (Math.abs(area) < 1e-12) {
    const n = Math.max(1, ring.length);
    return [
      ring.reduce((s, p) => s + p[0], 0) / n,
      ring.reduce((s, p) => s + p[1], 0) / n,
    ];
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    const cross = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  return [cx / (6 * area), cy / (6 * area)];
}

export function ensureRingWinding(ring, wantClockwise) {
  const area = ringSignedArea(ring);
  const isClockwise = area < 0;
  if (area === 0 || isClockwise === wantClockwise) return ring.map((p) => [...p]);
  return [...ring].reverse().map((p) => [...p]);
}

/** Sutherland-Hodgman clip of a polygon ring to an axis-aligned box. */
export function clipPolygonToBox(ring, box) {
  const edges = [
    { inside: (p) => p[0] >= box.minX, intersect: (a, b) => intersectAtX(a, b, box.minX) },
    { inside: (p) => p[0] <= box.maxX, intersect: (a, b) => intersectAtX(a, b, box.maxX) },
    { inside: (p) => p[1] >= box.minY, intersect: (a, b) => intersectAtY(a, b, box.minY) },
    { inside: (p) => p[1] <= box.maxY, intersect: (a, b) => intersectAtY(a, b, box.maxY) },
  ];
  let output = ring.map((p) => [...p]);
  for (const edge of edges) {
    const input = output;
    output = [];
    if (!input.length) break;
    let prev = input[input.length - 1];
    let prevInside = edge.inside(prev);
    for (const current of input) {
      const currentInside = edge.inside(current);
      if (currentInside) {
        if (!prevInside) output.push(edge.intersect(prev, current));
        output.push([...current]);
      } else if (prevInside) {
        output.push(edge.intersect(prev, current));
      }
      prev = current;
      prevInside = currentInside;
    }
  }
  return output;
}

function intersectAtX(a, b, x) {
  const t = (x - a[0]) / (b[0] - a[0] || 1e-12);
  return [x, a[1] + t * (b[1] - a[1])];
}

function intersectAtY(a, b, y) {
  const t = (y - a[1]) / (b[1] - a[1] || 1e-12);
  return [a[0] + t * (b[0] - a[0]), y];
}

/** Clip a polyline to a box, returning zero or more sub-lines. */
export function clipLineToBox(coords, box) {
  const lines = [];
  let current = [];
  const flush = () => {
    if (current.length >= 2) lines.push(current);
    current = [];
  };
  for (let i = 1; i < coords.length; i++) {
    const seg = clipSegment(coords[i - 1], coords[i], box);
    if (!seg) { flush(); continue; }
    const [a, b] = seg;
    const last = current[current.length - 1];
    if (!last || last[0] !== a[0] || last[1] !== a[1]) {
      flush();
      current.push(a);
    }
    current.push(b);
  }
  flush();
  return lines;
}

function clipSegment(a, b, box) {
  // Liang-Barsky.
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const checks = [
    [-dx, a[0] - box.minX], [dx, box.maxX - a[0]],
    [-dy, a[1] - box.minY], [dy, box.maxY - a[1]],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [
    [a[0] + t0 * dx, a[1] + t0 * dy],
    [a[0] + t1 * dx, a[1] + t1 * dy],
  ];
}

/** Google encoded-polyline (precision 5 by default). */
export function encodePolyline(coords, precision = 5) {
  const factor = 10 ** precision;
  let prevLat = 0;
  let prevLon = 0;
  let out = '';
  const encodeValue = (value) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    let chunk = '';
    while (v >= 0x20) {
      chunk += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    chunk += String.fromCharCode(v + 63);
    return chunk;
  };
  for (const [lon, lat] of coords) {
    const iLat = Math.round(lat * factor);
    const iLon = Math.round(lon * factor);
    out += encodeValue(iLat - prevLat) + encodeValue(iLon - prevLon);
    prevLat = iLat;
    prevLon = iLon;
  }
  return out;
}

export function decodePolyline(str, precision = 5) {
  const factor = 10 ** precision;
  const coords = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const readValue = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      if (index >= str.length) throw new TypeError('decodePolyline: truncated input');
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < str.length) {
    lat += readValue();
    lon += readValue();
    coords.push([lon / factor, lat / factor]);
  }
  return coords;
}

export function coordsBBox(coords) {
  if (!coords.length) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of coords) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { west, south, east, north };
}
