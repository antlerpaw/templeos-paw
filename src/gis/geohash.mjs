const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
const DECODE = new Map([...BASE32].map((c, i) => [c, i]));
export function geohashEncode(lat, lon, precision = 12) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new RangeError(`invalid lat ${lat}`);
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new RangeError(`invalid lon ${lon}`);
  if (!Number.isInteger(precision) || precision < 1 || precision > 12) throw new RangeError("precision must be 1..12");
  let latRange = [-90, 90];
  let lonRange = [-180, 180];
  let hash = "";
  let bits = 0;
  let ch = 0;
  let even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lonRange[0] + lonRange[1]) / 2;
      if (lon >= mid) {
        ch = (ch << 1) | 1;
        lonRange[0] = mid;
      } else {
        ch = ch << 1;
        lonRange[1] = mid;
      }
    } else {
      const mid = (latRange[0] + latRange[1]) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        latRange[0] = mid;
      } else {
        ch = ch << 1;
        latRange[1] = mid;
      }
    }
    even = !even;
    bits++;
    if (bits === 5) {
      hash += BASE32[ch];
      bits = 0;
      ch = 0;
    }
  }
  return hash;
}
export function geohashDecode(hash) {
  const bbox = geohashBbox(hash);
  return {
    lat: (bbox.minLat + bbox.maxLat) / 2,
    lon: (bbox.minLon + bbox.maxLon) / 2,
    latError: (bbox.maxLat - bbox.minLat) / 2,
    lonError: (bbox.maxLon - bbox.minLon) / 2,
    bbox,
  };
}
export function geohashBbox(hash) {
  if (typeof hash !== "string" || !hash.length) throw new TypeError("geohash must be a non-empty string");
  let latRange = [-90, 90];
  let lonRange = [-180, 180];
  let even = true;
  for (const c of hash.toLowerCase()) {
    const cd = DECODE.get(c);
    if (cd === undefined) throw new SyntaxError(`invalid geohash character: ${c}`);
    for (let mask = 16; mask > 0; mask >>= 1) {
      if (even) {
        const mid = (lonRange[0] + lonRange[1]) / 2;
        if (cd & mask) lonRange[0] = mid;
        else lonRange[1] = mid;
      } else {
        const mid = (latRange[0] + latRange[1]) / 2;
        if (cd & mask) latRange[0] = mid;
        else latRange[1] = mid;
      }
      even = !even;
    }
  }
  return { minLat: latRange[0], maxLat: latRange[1], minLon: lonRange[0], maxLon: lonRange[1] };
}
export function geohashNeighbors(hash) {
  const center = geohashDecode(hash);
  const latStep = center.latError * 2;
  const lonStep = center.lonError * 2;
  const precision = hash.length;
  const at = (dLat, dLon) => {
    let lat = center.lat + dLat * latStep;
    let lon = center.lon + dLon * lonStep;
    if (lat > 90) lat = 180 - lat;
    if (lat < -90) lat = -180 - lat;
    lon = ((lon + 540) % 360) - 180;
    return geohashEncode(lat, lon, precision);
  };
  return {
    n: at(1, 0),
    ne: at(1, 1),
    e: at(0, 1),
    se: at(-1, 1),
    s: at(-1, 0),
    sw: at(-1, -1),
    w: at(0, -1),
    nw: at(1, -1),
  };
}
export function geohashNeighbor(hash, direction) {
  const all = geohashNeighbors(hash);
  if (!(direction in all)) throw new RangeError(`unknown direction ${direction}`);
  return all[direction];
}
export function geohashParent(hash) {
  if (hash.length <= 1) return null;
  return hash.slice(0, -1);
}
export function geohashChildren(hash) {
  if (hash.length >= 12) return [];
  return [...BASE32].map((c) => hash + c);
}
export function geohashPrecisionForRadius(radiusM) {
  const table = [
    [2500000, 1],
    [630000, 2],
    [78000, 3],
    [20000, 4],
    [2400, 5],
    [610, 6],
    [76, 7],
    [19, 8],
    [2.4, 9],
    [0.6, 10],
    [0.074, 11],
    [0, 12],
  ];
  for (const [limit, precision] of table) {
    if (radiusM >= limit) return precision;
  }
  return 12;
}
export function geohashCellSizeMeters(precision, lat = 0) {
  const hash = geohashEncode(lat, 0, precision);
  const bbox = geohashBbox(hash);
  const heightM = (bbox.maxLat - bbox.minLat) * 111320;
  const widthM = (bbox.maxLon - bbox.minLon) * 111320 * Math.cos((lat * Math.PI) / 180);
  return { widthM, heightM, widthDeg: bbox.maxLon - bbox.minLon, heightDeg: bbox.maxLat - bbox.minLat };
}
export function geohashesForBbox(bbox, precision) {
  const result = new Set();
  const sample = geohashDecode(geohashEncode(bbox.minLat, bbox.minLon, precision));
  const latStep = sample.latError * 2;
  const lonStep = sample.lonError * 2;
  for (let lat = bbox.minLat; lat <= bbox.maxLat + latStep / 2; lat += latStep) {
    for (let lon = bbox.minLon; lon <= bbox.maxLon + lonStep / 2; lon += lonStep) {
      result.add(geohashEncode(Math.min(90, lat), Math.min(180, lon), precision));
      if (result.size > 100000) throw new RangeError("bbox covers too many geohash cells");
    }
  }
  result.add(geohashEncode(bbox.maxLat, bbox.maxLon, precision));
  return [...result];
}
export function isValidGeohash(hash) {
  return typeof hash === "string" && hash.length >= 1 && hash.length <= 12 && [...hash.toLowerCase()].every((c) => DECODE.has(c));
}
