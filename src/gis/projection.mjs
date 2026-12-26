const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const A = 6378137.0;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const E = Math.sqrt(E2);
export const WEB_MERCATOR_MAX_LAT = 85.05112878;
export const WEB_MERCATOR_EXTENT = Math.PI * A;
function checkLatLon(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new TypeError("lat/lon must be finite");
  if (lat < -90 || lat > 90) throw new RangeError(`lat out of range: ${lat}`);
  if (lon < -180 || lon > 180) throw new RangeError(`lon out of range: ${lon}`);
}
function normLon(lon) {
  return ((lon + 540) % 360) - 180;
}
export function webMercatorForward(lat, lon) {
  checkLatLon(lat, lon);
  const clamped = Math.max(-WEB_MERCATOR_MAX_LAT, Math.min(WEB_MERCATOR_MAX_LAT, lat));
  const x = A * lon * DEG;
  const y = A * Math.log(Math.tan(Math.PI / 4 + (clamped * DEG) / 2));
  return { x, y };
}
export function webMercatorInverse(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("x/y must be finite");
  const lon = (x / A) * RAD;
  const lat = (2 * Math.atan(Math.exp(y / A)) - Math.PI / 2) * RAD;
  return { lat, lon: normLon(lon) };
}
export function webMercatorScaleFactor(lat) {
  return 1 / Math.cos(Math.max(-WEB_MERCATOR_MAX_LAT, Math.min(WEB_MERCATOR_MAX_LAT, lat)) * DEG);
}
export function equirectangularForward(lat, lon, standardParallel = 0, centralMeridian = 0) {
  checkLatLon(lat, lon);
  const x = A * normLon(lon - centralMeridian) * DEG * Math.cos(standardParallel * DEG);
  const y = A * lat * DEG;
  return { x, y };
}
export function equirectangularInverse(x, y, standardParallel = 0, centralMeridian = 0) {
  const lat = (y / A) * RAD;
  const lon = centralMeridian + (x / (A * Math.cos(standardParallel * DEG))) * RAD;
  return { lat, lon: normLon(lon) };
}
export function mercatorEllipsoidalForward(lat, lon, centralMeridian = 0) {
  checkLatLon(lat, lon);
  const phi = lat * DEG;
  const x = A * normLon(lon - centralMeridian) * DEG;
  const ts = Math.tan(Math.PI / 4 - phi / 2) / Math.pow((1 - E * Math.sin(phi)) / (1 + E * Math.sin(phi)), E / 2);
  const y = -A * Math.log(ts);
  return { x, y };
}
export function mercatorEllipsoidalInverse(x, y, centralMeridian = 0) {
  const lon = centralMeridian + (x / A) * RAD;
  const ts = Math.exp(-y / A);
  let phi = Math.PI / 2 - 2 * Math.atan(ts);
  for (let i = 0; i < 15; i++) {
    const s = Math.sin(phi);
    const next = Math.PI / 2 - 2 * Math.atan(ts * Math.pow((1 - E * s) / (1 + E * s), E / 2));
    if (Math.abs(next - phi) < 1e-12) {
      phi = next;
      break;
    }
    phi = next;
  }
  return { lat: phi * RAD, lon: normLon(lon) };
}
export function utmZone(lon) {
  if (!Number.isFinite(lon)) throw new TypeError("lon must be finite");
  return Math.floor((normLon(lon) + 180) / 6) + 1;
}
export function utmCentralMeridian(zone) {
  if (!Number.isInteger(zone) || zone < 1 || zone > 60) throw new RangeError(`invalid UTM zone ${zone}`);
  return (zone - 1) * 6 - 180 + 3;
}
export function utmBand(lat) {
  const bands = "CDEFGHJKLMNPQRSTUVWX";
  if (lat < -80 || lat > 84) return null;
  const idx = Math.min(bands.length - 1, Math.floor((lat + 80) / 8));
  return bands[idx];
}
function meridionalArc(phi) {
  const e4 = E2 * E2;
  const e6 = e4 * E2;
  return A * ((1 - E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi - ((3 * E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) + ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) - ((35 * e6) / 3072) * Math.sin(6 * phi));
}
export function transverseMercatorForward(lat, lon, centralMeridian, k0 = 0.9996, falseEasting = 500000, falseNorthing = 0) {
  checkLatLon(lat, lon);
  const phi = lat * DEG;
  const lam = normLon(lon - centralMeridian) * DEG;
  const ep2 = E2 / (1 - E2);
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);
  const N = A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = ep2 * cosPhi * cosPhi;
  const Av = lam * cosPhi;
  const M = meridionalArc(phi);
  const x = falseEasting + k0 * N * (Av + ((1 - T + C) * Av ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Av ** 5) / 120);
  const y = falseNorthing + k0 * (M + N * tanPhi * ((Av * Av) / 2 + ((5 - T + 9 * C + 4 * C * C) * Av ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Av ** 6) / 720));
  return { x, y, easting: x, northing: y };
}
export function transverseMercatorInverse(x, y, centralMeridian, k0 = 0.9996, falseEasting = 500000, falseNorthing = 0) {
  const ep2 = E2 / (1 - E2);
  const M = (y - falseNorthing) / k0;
  const mu = M / (A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const phi1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sin1 = Math.sin(phi1);
  const cos1 = Math.cos(phi1);
  const tan1 = Math.tan(phi1);
  const N1 = A / Math.sqrt(1 - E2 * sin1 * sin1);
  const R1 = (A * (1 - E2)) / Math.pow(1 - E2 * sin1 * sin1, 1.5);
  const T1 = tan1 * tan1;
  const C1 = ep2 * cos1 * cos1;
  const D = (x - falseEasting) / (N1 * k0);
  const lat = phi1 - ((N1 * tan1) / R1) * ((D * D) / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6) / 720);
  const lonRad = (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 8 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5) / 120) / cos1;
  return { lat: lat * RAD, lon: normLon(centralMeridian + lonRad * RAD) };
}
export function utmForward(lat, lon, zone = utmZone(lon)) {
  checkLatLon(lat, lon);
  if (lat < -80 || lat > 84) throw new RangeError("UTM only defined for -80..84 latitude");
  const cm = utmCentralMeridian(zone);
  const falseNorthing = lat < 0 ? 10000000 : 0;
  const r = transverseMercatorForward(lat, lon, cm, 0.9996, 500000, falseNorthing);
  return { zone, hemisphere: lat < 0 ? "S" : "N", band: utmBand(lat), easting: r.x, northing: r.y, x: r.x, y: r.y };
}
export function utmInverse(easting, northing, zone, hemisphere = "N") {
  const cm = utmCentralMeridian(zone);
  const falseNorthing = hemisphere === "S" ? 10000000 : 0;
  return transverseMercatorInverse(easting, northing, cm, 0.9996, 500000, falseNorthing);
}
export function utmScaleFactor(lat, lon, zone = utmZone(lon)) {
  const cm = utmCentralMeridian(zone);
  const phi = lat * DEG;
  const lam = normLon(lon - cm) * DEG;
  const ep2 = E2 / (1 - E2);
  const C = ep2 * Math.cos(phi) ** 2;
  const Av = lam * Math.cos(phi);
  return 0.9996 * (1 + ((1 + C) * Av * Av) / 2 + ((5 - 4 * Math.tan(phi) ** 2) * Av ** 4) / 24);
}
export function lambertConformalForward(lat, lon, lat1 = 33, lat2 = 45, lat0 = 0, lon0 = 0) {
  checkLatLon(lat, lon);
  const phi = lat * DEG;
  const phi1 = lat1 * DEG;
  const phi2 = lat2 * DEG;
  const phi0 = lat0 * DEG;
  const m = (p) => Math.cos(p) / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  const t = (p) => Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - E * Math.sin(p)) / (1 + E * Math.sin(p)), E / 2);
  const n = Math.abs(phi1 - phi2) < 1e-12 ? Math.sin(phi1) : Math.log(m(phi1) / m(phi2)) / Math.log(t(phi1) / t(phi2));
  const Fv = m(phi1) / (n * Math.pow(t(phi1), n));
  const rho = A * Fv * Math.pow(t(phi), n);
  const rho0 = A * Fv * Math.pow(t(phi0), n);
  const theta = n * normLon(lon - lon0) * DEG;
  return { x: rho * Math.sin(theta), y: rho0 - rho * Math.cos(theta) };
}
export function lambertConformalInverse(x, y, lat1 = 33, lat2 = 45, lat0 = 0, lon0 = 0) {
  const phi1 = lat1 * DEG;
  const phi2 = lat2 * DEG;
  const phi0 = lat0 * DEG;
  const m = (p) => Math.cos(p) / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  const t = (p) => Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - E * Math.sin(p)) / (1 + E * Math.sin(p)), E / 2);
  const n = Math.abs(phi1 - phi2) < 1e-12 ? Math.sin(phi1) : Math.log(m(phi1) / m(phi2)) / Math.log(t(phi1) / t(phi2));
  const Fv = m(phi1) / (n * Math.pow(t(phi1), n));
  const rho0 = A * Fv * Math.pow(t(phi0), n);
  const rho = Math.sign(n) * Math.hypot(x, rho0 - y);
  const theta = Math.atan2(x, rho0 - y);
  const tv = Math.pow(rho / (A * Fv), 1 / n);
  let phi = Math.PI / 2 - 2 * Math.atan(tv);
  for (let i = 0; i < 15; i++) {
    const s = Math.sin(phi);
    const next = Math.PI / 2 - 2 * Math.atan(tv * Math.pow((1 - E * s) / (1 + E * s), E / 2));
    if (Math.abs(next - phi) < 1e-12) break;
    phi = next;
  }
  return { lat: phi * RAD, lon: normLon(lon0 + (theta / n) * RAD) };
}
export function azimuthalEquidistantForward(lat, lon, centerLat = 0, centerLon = 0) {
  checkLatLon(lat, lon);
  const phi = lat * DEG;
  const phi0 = centerLat * DEG;
  const dLam = normLon(lon - centerLon) * DEG;
  const cosC = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dLam);
  const c = Math.acos(Math.max(-1, Math.min(1, cosC)));
  if (c < 1e-12) return { x: 0, y: 0 };
  const k = c / Math.sin(c);
  const x = A * k * Math.cos(phi) * Math.sin(dLam);
  const y = A * k * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(dLam));
  return { x, y };
}
export function azimuthalEquidistantInverse(x, y, centerLat = 0, centerLon = 0) {
  const rho = Math.hypot(x, y);
  if (rho < 1e-9) return { lat: centerLat, lon: centerLon };
  const c = rho / A;
  const phi0 = centerLat * DEG;
  const lat = Math.asin(Math.cos(c) * Math.sin(phi0) + (y * Math.sin(c) * Math.cos(phi0)) / rho);
  const lon = centerLon + Math.atan2(x * Math.sin(c), rho * Math.cos(phi0) * Math.cos(c) - y * Math.sin(phi0) * Math.sin(c)) * RAD;
  return { lat: lat * RAD, lon: normLon(lon) };
}
export function stereographicForward(lat, lon, centerLat = 90, centerLon = 0) {
  checkLatLon(lat, lon);
  const phi = lat * DEG;
  const phi0 = centerLat * DEG;
  const dLam = normLon(lon - centerLon) * DEG;
  const denom = 1 + Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dLam);
  if (Math.abs(denom) < 1e-12) throw new RangeError("stereographic singularity at antipode");
  const k = 2 / denom;
  return { x: A * k * Math.cos(phi) * Math.sin(dLam), y: A * k * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(dLam)) };
}
export function stereographicInverse(x, y, centerLat = 90, centerLon = 0) {
  const rho = Math.hypot(x, y);
  const phi0 = centerLat * DEG;
  if (rho < 1e-9) return { lat: centerLat, lon: centerLon };
  const c = 2 * Math.atan(rho / (2 * A));
  const lat = Math.asin(Math.cos(c) * Math.sin(phi0) + (y * Math.sin(c) * Math.cos(phi0)) / rho);
  const lon = centerLon + Math.atan2(x * Math.sin(c), rho * Math.cos(phi0) * Math.cos(c) - y * Math.sin(phi0) * Math.sin(c)) * RAD;
  return { lat: lat * RAD, lon: normLon(lon) };
}
export function mollweideForward(lat, lon, centralMeridian = 0) {
  checkLatLon(lat, lon);
  const phi = lat * DEG;
  let theta = phi;
  for (let i = 0; i < 20; i++) {
    const denom = 2 * Math.cos(theta) + 2;
    if (Math.abs(denom) < 1e-12) break;
    const delta = -(2 * theta + Math.sin(2 * theta) - Math.PI * Math.sin(phi)) / denom;
    theta += delta;
    if (Math.abs(delta) < 1e-12) break;
  }
  const x = ((2 * Math.SQRT2) / Math.PI) * A * normLon(lon - centralMeridian) * DEG * Math.cos(theta);
  const y = Math.SQRT2 * A * Math.sin(theta);
  return { x, y };
}
export function mollweideInverse(x, y, centralMeridian = 0) {
  const ratio = y / (Math.SQRT2 * A);
  if (Math.abs(ratio) > 1) throw new RangeError("point outside Mollweide ellipse");
  const theta = Math.asin(ratio);
  const lat = Math.asin((2 * theta + Math.sin(2 * theta)) / Math.PI) * RAD;
  const cosT = Math.cos(theta);
  const lon = Math.abs(cosT) < 1e-12 ? centralMeridian : centralMeridian + ((Math.PI * x) / (2 * Math.SQRT2 * A * cosT)) * RAD;
  return { lat, lon: normLon(lon) };
}
export function sinusoidalForward(lat, lon, centralMeridian = 0) {
  checkLatLon(lat, lon);
  return { x: A * normLon(lon - centralMeridian) * DEG * Math.cos(lat * DEG), y: A * lat * DEG };
}
export function sinusoidalInverse(x, y, centralMeridian = 0) {
  const lat = (y / A) * RAD;
  const lon = centralMeridian + (x / (A * Math.cos(lat * DEG))) * RAD;
  return { lat, lon: normLon(lon) };
}
export function project(name, lat, lon, opts = {}) {
  switch (name) {
    case "web-mercator":
    case "epsg:3857":
      return webMercatorForward(lat, lon);
    case "equirectangular":
    case "epsg:4326-planar":
      return equirectangularForward(lat, lon, opts.standardParallel ?? 0, opts.centralMeridian ?? 0);
    case "utm":
      return utmForward(lat, lon, opts.zone);
    case "lambert":
      return lambertConformalForward(lat, lon, opts.lat1, opts.lat2, opts.lat0, opts.lon0);
    case "azimuthal-equidistant":
      return azimuthalEquidistantForward(lat, lon, opts.centerLat, opts.centerLon);
    case "stereographic":
      return stereographicForward(lat, lon, opts.centerLat, opts.centerLon);
    case "mollweide":
      return mollweideForward(lat, lon, opts.centralMeridian);
    case "sinusoidal":
      return sinusoidalForward(lat, lon, opts.centralMeridian);
    default:
      throw new RangeError(`unknown projection: ${name}`);
  }
}
export function unproject(name, x, y, opts = {}) {
  switch (name) {
    case "web-mercator":
    case "epsg:3857":
      return webMercatorInverse(x, y);
    case "equirectangular":
      return equirectangularInverse(x, y, opts.standardParallel ?? 0, opts.centralMeridian ?? 0);
    case "utm":
      if (!opts.zone) throw new TypeError("utm unproject needs zone");
      return utmInverse(x, y, opts.zone, opts.hemisphere ?? "N");
    case "lambert":
      return lambertConformalInverse(x, y, opts.lat1, opts.lat2, opts.lat0, opts.lon0);
    case "azimuthal-equidistant":
      return azimuthalEquidistantInverse(x, y, opts.centerLat, opts.centerLon);
    case "stereographic":
      return stereographicInverse(x, y, opts.centerLat, opts.centerLon);
    case "mollweide":
      return mollweideInverse(x, y, opts.centralMeridian);
    case "sinusoidal":
      return sinusoidalInverse(x, y, opts.centralMeridian);
    default:
      throw new RangeError(`unknown projection: ${name}`);
  }
}
export function projectPoints(name, points, opts = {}) {
  return points.map((p) => {
    const lat = Array.isArray(p) ? p[1] : p.lat;
    const lon = Array.isArray(p) ? p[0] : p.lon;
    return project(name, lat, lon, opts);
  });
}
export function tissotDistortion(lat, projection = "web-mercator") {
  const eps = 1e-5;
  const p = project(projection, lat, 0);
  const pLat = project(projection, lat + eps, 0);
  const pLon = project(projection, lat, eps);
  const h = Math.hypot(pLat.x - p.x, pLat.y - p.y) / (eps * DEG * A);
  const k = Math.hypot(pLon.x - p.x, pLon.y - p.y) / (eps * DEG * A * Math.cos(lat * DEG));
  return { meridianScale: h, parallelScale: k, areaScale: h * k, maxAngularDistortionDeg: Math.abs(Math.asin(Math.max(-1, Math.min(1, Math.abs(h - k) / (h + k)))) * RAD * 2) };
}
