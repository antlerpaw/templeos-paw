export const EARTH_RADIUS_M = 6371008.8;
export const EARTH_RADIUS_KM = 6371.0088;
export const WGS84_A = 6378137.0;
export const WGS84_F = 1 / 298.257223563;
export const WGS84_B = WGS84_A * (1 - WGS84_F);
export const WGS84_E2 = WGS84_F * (2 - WGS84_F);
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export function toRad(deg) {
  if (!Number.isFinite(deg)) throw new TypeError("degrees must be finite");
  return deg * DEG;
}
export function toDeg(rad) {
  if (!Number.isFinite(rad)) throw new TypeError("radians must be finite");
  return rad * RAD;
}
export function normalizeLon(lon) {
  if (!Number.isFinite(lon)) throw new TypeError("lon must be finite");
  let x = ((lon + 540) % 360) - 180;
  if (x === -180 && lon > 0) x = 180;
  return x;
}
export function normalizeBearing(deg) {
  if (!Number.isFinite(deg)) throw new TypeError("bearing must be finite");
  return ((deg % 360) + 360) % 360;
}
export function clampLat(lat, limit = 90) {
  if (!Number.isFinite(lat)) throw new TypeError("lat must be finite");
  return Math.max(-limit, Math.min(limit, lat));
}
export function isValidLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}
export function assertLatLon(p, name = "point") {
  if (!p || typeof p !== "object") throw new TypeError(`${name} must be an object {lat, lon}`);
  const lat = p.lat ?? p.latitude;
  const lon = p.lon ?? p.lng ?? p.longitude;
  if (!isValidLatLon(lat, lon)) throw new RangeError(`${name} has invalid lat/lon: ${lat}, ${lon}`);
  return { lat, lon };
}
export function toLatLon(input) {
  if (Array.isArray(input)) {
    if (input.length < 2) throw new TypeError("coordinate array needs [lon, lat]");
    return assertLatLon({ lon: input[0], lat: input[1] });
  }
  return assertLatLon(input);
}
export function toLonLatArray(p) {
  const q = assertLatLon(p);
  return [q.lon, q.lat];
}
export function haversineMeters(a, b) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  const dLat = toRad(p2.lat - p1.lat);
  const dLon = toRad(p2.lon - p1.lon);
  const lat1 = toRad(p1.lat);
  const lat2 = toRad(p2.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function haversineKm(a, b) {
  return haversineMeters(a, b) / 1000;
}
export function lawOfCosinesMeters(a, b) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  const lat1 = toRad(p1.lat);
  const lat2 = toRad(p2.lat);
  const dLon = toRad(p2.lon - p1.lon);
  const c = Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return EARTH_RADIUS_M * Math.acos(Math.max(-1, Math.min(1, c)));
}
export function vincentyMeters(a, b, maxIter = 200) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  if (p1.lat === p2.lat && p1.lon === p2.lon) return 0;
  const L = toRad(p2.lon - p1.lon);
  const U1 = Math.atan((1 - WGS84_F) * Math.tan(toRad(p1.lat)));
  const U2 = Math.atan((1 - WGS84_F) * Math.tan(toRad(p2.lat)));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);
  let lambda = L;
  let sinSigma = 0;
  let cosSigma = 0;
  let sigma = 0;
  let cosSqAlpha = 0;
  let cos2SigmaM = 0;
  for (let i = 0; i < maxIter; i++) {
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    const t1 = cosU2 * sinLambda;
    const t2 = cosU1 * sinU2 - sinU1 * cosU2 * cosLambda;
    sinSigma = Math.hypot(t1, t2);
    if (sinSigma === 0) return 0;
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha === 0 ? 0 : cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha;
    const C = (WGS84_F / 16) * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
    const prev = lambda;
    lambda = L + (1 - C) * WGS84_F * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
    if (Math.abs(lambda - prev) < 1e-12) break;
    if (i === maxIter - 1) return haversineMeters(p1, p2);
  }
  const uSq = (cosSqAlpha * (WGS84_A ** 2 - WGS84_B ** 2)) / WGS84_B ** 2;
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const delta = B * sinSigma * (cos2SigmaM + (B / 4) * (cosSigma * (-1 + 2 * cos2SigmaM ** 2) - (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
  return WGS84_B * A * (sigma - delta);
}
export function initialBearingDeg(a, b) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  const lat1 = toRad(p1.lat);
  const lat2 = toRad(p2.lat);
  const dLon = toRad(p2.lon - p1.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeBearing(toDeg(Math.atan2(y, x)));
}
export function finalBearingDeg(a, b) {
  return normalizeBearing(initialBearingDeg(b, a) + 180);
}
export function destinationPoint(start, distanceM, bearingDeg) {
  const p = toLatLon(start);
  if (!Number.isFinite(distanceM) || distanceM < 0) throw new RangeError("distance must be >= 0");
  const delta = distanceM / EARTH_RADIUS_M;
  const theta = toRad(normalizeBearing(bearingDeg));
  const lat1 = toRad(p.lat);
  const lon1 = toRad(p.lon);
  const sinLat2 = Math.sin(lat1) * Math.cos(delta) + Math.cos(lat1) * Math.sin(delta) * Math.cos(theta);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const y = Math.sin(theta) * Math.sin(delta) * Math.cos(lat1);
  const x = Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2);
  const lon2 = lon1 + Math.atan2(y, x);
  return { lat: toDeg(lat2), lon: normalizeLon(toDeg(lon2)) };
}
export function midpoint(a, b) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  const lat1 = toRad(p1.lat);
  const lat2 = toRad(p2.lat);
  const dLon = toRad(p2.lon - p1.lon);
  const bx = Math.cos(lat2) * Math.cos(dLon);
  const by = Math.cos(lat2) * Math.sin(dLon);
  const lat3 = Math.atan2(Math.sin(lat1) + Math.sin(lat2), Math.hypot(Math.cos(lat1) + bx, by));
  const lon3 = toRad(p1.lon) + Math.atan2(by, Math.cos(lat1) + bx);
  return { lat: toDeg(lat3), lon: normalizeLon(toDeg(lon3)) };
}
export function interpolateGreatCircle(a, b, fraction) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  if (!(fraction >= 0 && fraction <= 1)) throw new RangeError("fraction must be in [0,1]");
  const d = haversineMeters(p1, p2) / EARTH_RADIUS_M;
  if (d === 0) return { ...p1 };
  const lat1 = toRad(p1.lat);
  const lon1 = toRad(p1.lon);
  const lat2 = toRad(p2.lat);
  const lon2 = toRad(p2.lon);
  const sinD = Math.sin(d);
  const A = Math.sin((1 - fraction) * d) / sinD;
  const B = Math.sin(fraction * d) / sinD;
  const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
  const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
  const z = A * Math.sin(lat1) + B * Math.sin(lat2);
  return { lat: toDeg(Math.atan2(z, Math.hypot(x, y))), lon: normalizeLon(toDeg(Math.atan2(y, x))) };
}
export function greatCirclePoints(a, b, segments = 32) {
  if (!Number.isInteger(segments) || segments < 1) throw new RangeError("segments must be a positive integer");
  const pts = [];
  for (let i = 0; i <= segments; i++) pts.push(interpolateGreatCircle(a, b, i / segments));
  return pts;
}
export function crossTrackMeters(point, lineStart, lineEnd) {
  const d13 = haversineMeters(lineStart, point) / EARTH_RADIUS_M;
  const t13 = toRad(initialBearingDeg(lineStart, point));
  const t12 = toRad(initialBearingDeg(lineStart, lineEnd));
  return Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(t13 - t12)))) * EARTH_RADIUS_M;
}
export function alongTrackMeters(point, lineStart, lineEnd) {
  const d13 = haversineMeters(lineStart, point) / EARTH_RADIUS_M;
  const xt = crossTrackMeters(point, lineStart, lineEnd) / EARTH_RADIUS_M;
  const cosAt = Math.cos(d13) / Math.cos(xt);
  return Math.acos(Math.max(-1, Math.min(1, cosAt))) * EARTH_RADIUS_M;
}
export function rhumbDistanceMeters(a, b) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  const lat1 = toRad(p1.lat);
  const lat2 = toRad(p2.lat);
  let dLon = toRad(p2.lon - p1.lon);
  if (Math.abs(dLon) > Math.PI) dLon = dLon > 0 ? dLon - 2 * Math.PI : dLon + 2 * Math.PI;
  const dLat = lat2 - lat1;
  const dPhi = Math.log(Math.tan(Math.PI / 4 + lat2 / 2) / Math.tan(Math.PI / 4 + lat1 / 2));
  const q = Math.abs(dPhi) > 1e-12 ? dLat / dPhi : Math.cos(lat1);
  return Math.hypot(dLat, q * dLon) * EARTH_RADIUS_M;
}
export function rhumbBearingDeg(a, b) {
  const p1 = toLatLon(a);
  const p2 = toLatLon(b);
  let dLon = toRad(p2.lon - p1.lon);
  if (Math.abs(dLon) > Math.PI) dLon = dLon > 0 ? dLon - 2 * Math.PI : dLon + 2 * Math.PI;
  const dPhi = Math.log(Math.tan(Math.PI / 4 + toRad(p2.lat) / 2) / Math.tan(Math.PI / 4 + toRad(p1.lat) / 2));
  return normalizeBearing(toDeg(Math.atan2(dLon, dPhi)));
}
export function rhumbDestination(start, distanceM, bearingDeg) {
  const p = toLatLon(start);
  const delta = distanceM / EARTH_RADIUS_M;
  const theta = toRad(normalizeBearing(bearingDeg));
  const lat1 = toRad(p.lat);
  const dLat = delta * Math.cos(theta);
  let lat2 = lat1 + dLat;
  if (Math.abs(lat2) > Math.PI / 2) lat2 = lat2 > 0 ? Math.PI - lat2 : -Math.PI - lat2;
  const dPhi = Math.log(Math.tan(Math.PI / 4 + lat2 / 2) / Math.tan(Math.PI / 4 + lat1 / 2));
  const q = Math.abs(dPhi) > 1e-12 ? dLat / dPhi : Math.cos(lat1);
  const dLon = (delta * Math.sin(theta)) / q;
  return { lat: toDeg(lat2), lon: normalizeLon(p.lon + toDeg(dLon)) };
}
export function bearingToCompass(deg, points = 16) {
  const names16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const names8 = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const names = points === 8 ? names8 : names16;
  const idx = Math.round(normalizeBearing(deg) / (360 / names.length)) % names.length;
  return names[idx];
}
export function angularDifferenceDeg(a, b) {
  let d = normalizeBearing(a) - normalizeBearing(b);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}
export function turnAngleDeg(prev, current, next) {
  const inB = initialBearingDeg(prev, current);
  const outB = initialBearingDeg(current, next);
  return angularDifferenceDeg(outB, inB);
}
export function pathLengthMeters(points) {
  if (!Array.isArray(points)) throw new TypeError("points must be an array");
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineMeters(points[i - 1], points[i]);
  return total;
}
export function cumulativeDistances(points) {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + haversineMeters(points[i - 1], points[i]));
  return out;
}
export function pointAtDistance(points, distanceM) {
  if (!points.length) throw new RangeError("empty path");
  if (distanceM <= 0) return toLatLon(points[0]);
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const seg = haversineMeters(points[i - 1], points[i]);
    if (acc + seg >= distanceM) {
      const f = seg === 0 ? 0 : (distanceM - acc) / seg;
      return interpolateGreatCircle(points[i - 1], points[i], f);
    }
    acc += seg;
  }
  return toLatLon(points[points.length - 1]);
}
export function resamplePath(points, spacingM) {
  if (!(spacingM > 0)) throw new RangeError("spacing must be positive");
  const total = pathLengthMeters(points);
  const out = [];
  for (let d = 0; d < total; d += spacingM) out.push(pointAtDistance(points, d));
  out.push(toLatLon(points[points.length - 1]));
  return out;
}
export function boundingBox(points) {
  if (!points.length) throw new RangeError("empty points");
  let minLat = 90;
  let maxLat = -90;
  let minLon = 180;
  let maxLon = -180;
  for (const raw of points) {
    const p = toLatLon(raw);
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
  }
  return { minLat, maxLat, minLon, maxLon, west: minLon, south: minLat, east: maxLon, north: maxLat };
}
export function bboxCenter(bbox) {
  return { lat: (bbox.minLat + bbox.maxLat) / 2, lon: (bbox.minLon + bbox.maxLon) / 2 };
}
export function bboxContains(bbox, point) {
  const p = toLatLon(point);
  if (p.lat < bbox.minLat || p.lat > bbox.maxLat) return false;
  if (bbox.minLon <= bbox.maxLon) return p.lon >= bbox.minLon && p.lon <= bbox.maxLon;
  return p.lon >= bbox.minLon || p.lon <= bbox.maxLon;
}
export function bboxExpand(bbox, meters) {
  const center = bboxCenter(bbox);
  const dLat = toDeg(meters / EARTH_RADIUS_M);
  const cosLat = Math.max(0.01, Math.cos(toRad(center.lat)));
  const dLon = dLat / cosLat;
  return {
    minLat: Math.max(-90, bbox.minLat - dLat),
    maxLat: Math.min(90, bbox.maxLat + dLat),
    minLon: normalizeLon(bbox.minLon - dLon),
    maxLon: normalizeLon(bbox.maxLon + dLon),
    west: normalizeLon(bbox.minLon - dLon),
    south: Math.max(-90, bbox.minLat - dLat),
    east: normalizeLon(bbox.maxLon + dLon),
    north: Math.min(90, bbox.maxLat + dLat),
  };
}
export function bboxIntersects(a, b) {
  if (a.maxLat < b.minLat || b.maxLat < a.minLat) return false;
  return a.minLon <= b.maxLon && b.minLon <= a.maxLon;
}
export function metersPerDegreeLat(lat) {
  const phi = toRad(lat);
  return 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi) - 0.0023 * Math.cos(6 * phi);
}
export function metersPerDegreeLon(lat) {
  const phi = toRad(lat);
  return 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi);
}
export function localEnuMeters(origin, point) {
  const o = toLatLon(origin);
  const p = toLatLon(point);
  const east = (p.lon - o.lon) * metersPerDegreeLon(o.lat);
  const north = (p.lat - o.lat) * metersPerDegreeLat(o.lat);
  return { east, north, x: east, y: north };
}
export function fromLocalEnuMeters(origin, enu) {
  const o = toLatLon(origin);
  const lat = o.lat + enu.north / metersPerDegreeLat(o.lat);
  const lon = o.lon + enu.east / metersPerDegreeLon(o.lat);
  return { lat, lon: normalizeLon(lon) };
}
export function formatLatLon(p, decimals = 6) {
  const q = toLatLon(p);
  const ns = q.lat >= 0 ? "N" : "S";
  const ew = q.lon >= 0 ? "E" : "W";
  return `${Math.abs(q.lat).toFixed(decimals)}° ${ns}, ${Math.abs(q.lon).toFixed(decimals)}° ${ew}`;
}
export function decimalToDms(value, isLat) {
  const hemi = isLat ? (value >= 0 ? "N" : "S") : value >= 0 ? "E" : "W";
  const abs = Math.abs(value);
  const d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  const m = Math.floor(mFloat);
  const s = (mFloat - m) * 60;
  return { degrees: d, minutes: m, seconds: s, hemisphere: hemi, text: `${d}°${m}'${s.toFixed(2)}"${hemi}` };
}
export function dmsToDecimal(d, m, s, hemisphere) {
  let v = Math.abs(d) + m / 60 + s / 3600;
  if (hemisphere === "S" || hemisphere === "W" || d < 0) v = -v;
  return v;
}
export function parseLatLonString(text) {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 2) throw new SyntaxError(`expected "lat, lon", got: ${text}`);
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  return assertLatLon({ lat, lon });
}
export function nearestPoint(points, target) {
  if (!points.length) return null;
  let best = null;
  let bestDist = Infinity;
  let bestIndex = -1;
  points.forEach((p, i) => {
    const d = haversineMeters(p, target);
    if (d < bestDist) {
      bestDist = d;
      best = p;
      bestIndex = i;
    }
  });
  return { point: best, index: bestIndex, distanceMeters: bestDist };
}
export function sortByDistance(points, target) {
  return points
    .map((point, index) => ({ point, index, distanceMeters: haversineMeters(point, target) }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}
export function circlePoints(center, radiusM, segments = 64) {
  const pts = [];
  for (let i = 0; i < segments; i++) pts.push(destinationPoint(center, radiusM, (i / segments) * 360));
  return pts;
}
