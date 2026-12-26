const MAX_LAT = 85.05112878;
export function lonToTileX(lon, zoom) {
  assertZoom(zoom);
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  return Math.max(0, Math.min(n - 1, x));
}
export function latToTileY(lat, zoom) {
  assertZoom(zoom);
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  const n = 2 ** zoom;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return Math.max(0, Math.min(n - 1, y));
}
export function tileXToLon(x, zoom) {
  assertZoom(zoom);
  return (x / 2 ** zoom) * 360 - 180;
}
export function tileYToLat(y, zoom) {
  assertZoom(zoom);
  const n = Math.PI - (2 * Math.PI * y) / 2 ** zoom;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}
export function assertZoom(zoom) {
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 22) throw new RangeError(`zoom must be integer 0..22, got ${zoom}`);
}
export function latLonToTile(lat, lon, zoom) {
  return { z: zoom, x: lonToTileX(lon, zoom), y: latToTileY(lat, zoom) };
}
export function tileBbox(z, x, y) {
  assertZoom(z);
  const n = 2 ** z;
  if (x < 0 || x >= n || y < 0 || y >= n) throw new RangeError(`tile ${z}/${x}/${y} out of range`);
  return {
    minLon: tileXToLon(x, z),
    maxLon: tileXToLon(x + 1, z),
    maxLat: tileYToLat(y, z),
    minLat: tileYToLat(y + 1, z),
    west: tileXToLon(x, z),
    east: tileXToLon(x + 1, z),
    north: tileYToLat(y, z),
    south: tileYToLat(y + 1, z),
  };
}
export function tileCenter(z, x, y) {
  const b = tileBbox(z, x, y);
  return { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2 };
}
export function tileParent(z, x, y) {
  if (z === 0) return null;
  return { z: z - 1, x: Math.floor(x / 2), y: Math.floor(y / 2) };
}
export function tileChildren(z, x, y) {
  assertZoom(z + 1);
  return [
    { z: z + 1, x: x * 2, y: y * 2 },
    { z: z + 1, x: x * 2 + 1, y: y * 2 },
    { z: z + 1, x: x * 2, y: y * 2 + 1 },
    { z: z + 1, x: x * 2 + 1, y: y * 2 + 1 },
  ];
}
export function tileNeighbors(z, x, y, wrapX = true) {
  const n = 2 ** z;
  const out = {};
  const dirs = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };
  for (const [name, [dx, dy]] of Object.entries(dirs)) {
    let nx = x + dx;
    const ny = y + dy;
    if (ny < 0 || ny >= n) {
      out[name] = null;
      continue;
    }
    if (wrapX) nx = ((nx % n) + n) % n;
    else if (nx < 0 || nx >= n) {
      out[name] = null;
      continue;
    }
    out[name] = { z, x: nx, y: ny };
  }
  return out;
}
export function quadkeyFromTile(z, x, y) {
  assertZoom(z);
  let key = "";
  for (let i = z; i > 0; i--) {
    let digit = 0;
    const mask = 1 << (i - 1);
    if (x & mask) digit += 1;
    if (y & mask) digit += 2;
    key += String(digit);
  }
  return key;
}
export function tileFromQuadkey(quadkey) {
  if (typeof quadkey !== "string" || !/^[0-3]*$/.test(quadkey)) throw new SyntaxError(`invalid quadkey ${quadkey}`);
  const z = quadkey.length;
  let x = 0;
  let y = 0;
  for (let i = 0; i < z; i++) {
    const mask = 1 << (z - i - 1);
    const digit = Number(quadkey[i]);
    if (digit & 1) x |= mask;
    if (digit & 2) y |= mask;
  }
  return { z, x, y };
}
export function tmsY(z, y) {
  return 2 ** z - 1 - y;
}
export function tileUrl(template, z, x, y, opts = {}) {
  if (typeof template !== "string") throw new TypeError("template must be a string");
  let url = template;
  const subdomains = opts.subdomains ?? "abc";
  const s = subdomains[Math.abs(x + y) % subdomains.length];
  url = url.replaceAll("{z}", String(z));
  url = url.replaceAll("{x}", String(x));
  url = url.replaceAll("{y}", String(opts.tms ? tmsY(z, y) : y));
  url = url.replaceAll("{s}", s);
  url = url.replaceAll("{quadkey}", quadkeyFromTile(z, x, y));
  url = url.replaceAll("{r}", opts.retina ? "@2x" : "");
  return url;
}
export function metersPerPixel(lat, zoom, tileSize = 256) {
  assertZoom(zoom);
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom * (256 / tileSize);
}
export function groundResolutionMetersPerPixel(lat, zoom) {
  return metersPerPixel(lat, zoom);
}
export function zoomForScale(scaleDenominator, lat = 0) {
  const mpp = scaleDenominator * 0.00028;
  const zoom = Math.log2((156543.03392 * Math.cos((lat * Math.PI) / 180)) / mpp);
  return Math.max(0, Math.min(22, Math.round(zoom)));
}
export function scaleForZoom(zoom, lat = 0) {
  return metersPerPixel(lat, zoom) / 0.00028;
}
export function tilesForBbox(bbox, zoom, maxTiles = 10000) {
  assertZoom(zoom);
  const xMin = lonToTileX(bbox.minLon, zoom);
  const xMax = lonToTileX(bbox.maxLon, zoom);
  const yMin = latToTileY(bbox.maxLat, zoom);
  const yMax = latToTileY(bbox.minLat, zoom);
  const count = (xMax - xMin + 1) * (yMax - yMin + 1);
  if (count > maxTiles) throw new RangeError(`bbox needs ${count} tiles at z${zoom}, limit ${maxTiles}`);
  const tiles = [];
  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) tiles.push({ z: zoom, x, y });
  }
  return tiles;
}
export function tileRangeForBbox(bbox, zoom) {
  return {
    z: zoom,
    xMin: lonToTileX(bbox.minLon, zoom),
    xMax: lonToTileX(bbox.maxLon, zoom),
    yMin: latToTileY(bbox.maxLat, zoom),
    yMax: latToTileY(bbox.minLat, zoom),
  };
}
export function worldPixel(lat, lon, zoom, tileSize = 256) {
  assertZoom(zoom);
  const scale = tileSize * 2 ** zoom;
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const sinLat = Math.sin((clamped * Math.PI) / 180);
  const x = ((lon + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}
export function latLonFromWorldPixel(x, y, zoom, tileSize = 256) {
  assertZoom(zoom);
  const scale = tileSize * 2 ** zoom;
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lat, lon };
}
export function pixelInTile(lat, lon, zoom, tileSize = 256) {
  const tile = latLonToTile(lat, lon, zoom);
  const wp = worldPixel(lat, lon, zoom, tileSize);
  return { tile, pixelX: wp.x - tile.x * tileSize, pixelY: wp.y - tile.y * tileSize };
}
export function fitZoom(bbox, viewportWidthPx, viewportHeightPx, tileSize = 256, maxZoom = 18) {
  for (let z = maxZoom; z >= 0; z--) {
    const nw = worldPixel(bbox.maxLat, bbox.minLon, z, tileSize);
    const se = worldPixel(bbox.minLat, bbox.maxLon, z, tileSize);
    if (Math.abs(se.x - nw.x) <= viewportWidthPx && Math.abs(se.y - nw.y) <= viewportHeightPx) return z;
  }
  return 0;
}
export function tileKey(z, x, y) {
  return `${z}/${x}/${y}`;
}
export function parseTileKey(key) {
  const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(key);
  if (!m) throw new SyntaxError(`invalid tile key ${key}`);
  return { z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };
}
