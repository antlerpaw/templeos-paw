const GEOMETRY_TYPES = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"]);
export function isPosition(value) {
  return Array.isArray(value) && value.length >= 2 && value.every((n) => typeof n === "number" && Number.isFinite(n));
}
function validatePosition(pos, path, errors) {
  if (!isPosition(pos)) {
    errors.push({ path, message: "position must be an array of at least two finite numbers" });
    return;
  }
  const [lon, lat] = pos;
  if (lon < -180 || lon > 180) errors.push({ path, message: `longitude ${lon} out of [-180, 180]` });
  if (lat < -90 || lat > 90) errors.push({ path, message: `latitude ${lat} out of [-90, 90]` });
}
function validateLine(coords, path, errors, min = 2) {
  if (!Array.isArray(coords) || coords.length < min) {
    errors.push({ path, message: `line needs at least ${min} positions` });
    return;
  }
  coords.forEach((pos, i) => validatePosition(pos, `${path}[${i}]`, errors));
}
function validateRing(coords, path, errors) {
  if (!Array.isArray(coords) || coords.length < 4) {
    errors.push({ path, message: "linear ring needs at least 4 positions" });
    return;
  }
  coords.forEach((pos, i) => validatePosition(pos, `${path}[${i}]`, errors));
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (isPosition(first) && isPosition(last) && (first[0] !== last[0] || first[1] !== last[1])) {
    errors.push({ path, message: "linear ring is not closed (first != last)" });
  }
}
export function validateGeometry(geom, path = "geometry") {
  const errors = [];
  if (!geom || typeof geom !== "object") {
    return [{ path, message: "geometry must be an object" }];
  }
  if (!GEOMETRY_TYPES.has(geom.type)) {
    errors.push({ path: `${path}.type`, message: `unknown geometry type ${geom.type}` });
    return errors;
  }
  if (geom.type === "GeometryCollection") {
    if (!Array.isArray(geom.geometries)) errors.push({ path: `${path}.geometries`, message: "geometries must be an array" });
    else geom.geometries.forEach((g, i) => errors.push(...validateGeometry(g, `${path}.geometries[${i}]`)));
    return errors;
  }
  const c = geom.coordinates;
  if (geom.type === "Point") validatePosition(c, `${path}.coordinates`, errors);
  else if (geom.type === "MultiPoint") validateLine(c, `${path}.coordinates`, errors, 1);
  else if (geom.type === "LineString") validateLine(c, `${path}.coordinates`, errors, 2);
  else if (geom.type === "MultiLineString") {
    if (!Array.isArray(c) || !c.length) errors.push({ path: `${path}.coordinates`, message: "MultiLineString needs lines" });
    else c.forEach((line, i) => validateLine(line, `${path}.coordinates[${i}]`, errors, 2));
  } else if (geom.type === "Polygon") {
    if (!Array.isArray(c) || !c.length) errors.push({ path: `${path}.coordinates`, message: "Polygon needs rings" });
    else c.forEach((ring, i) => validateRing(ring, `${path}.coordinates[${i}]`, errors));
  } else if (geom.type === "MultiPolygon") {
    if (!Array.isArray(c) || !c.length) errors.push({ path: `${path}.coordinates`, message: "MultiPolygon needs polygons" });
    else {
      c.forEach((poly, i) => {
        if (!Array.isArray(poly) || !poly.length) errors.push({ path: `${path}.coordinates[${i}]`, message: "polygon needs rings" });
        else poly.forEach((ring, j) => validateRing(ring, `${path}.coordinates[${i}][${j}]`, errors));
      });
    }
  }
  if (geom.bbox !== undefined) errors.push(...validateBbox(geom.bbox, `${path}.bbox`));
  return errors;
}
export function validateBbox(bbox, path = "bbox") {
  const errors = [];
  if (!Array.isArray(bbox) || (bbox.length !== 4 && bbox.length !== 6) || !bbox.every(Number.isFinite)) {
    errors.push({ path, message: "bbox must be [west, south, east, north] finite numbers" });
    return errors;
  }
  const [west, south, east, north] = bbox.length === 4 ? bbox : [bbox[0], bbox[1], bbox[3], bbox[4]];
  if (west < -180 || east > 180) errors.push({ path, message: "bbox longitude out of range" });
  if (south < -90 || north > 90) errors.push({ path, message: "bbox latitude out of range" });
  if (south > north) errors.push({ path, message: "bbox south greater than north" });
  return errors;
}
export function validateFeature(feature, path = "feature") {
  const errors = [];
  if (!feature || feature.type !== "Feature") {
    return [{ path, message: 'type must be "Feature"' }];
  }
  if (!("geometry" in feature)) errors.push({ path: `${path}.geometry`, message: "feature needs geometry member (may be null)" });
  else if (feature.geometry !== null) errors.push(...validateGeometry(feature.geometry, `${path}.geometry`));
  if (!("properties" in feature)) errors.push({ path: `${path}.properties`, message: "feature needs properties member (may be null)" });
  else if (feature.properties !== null && typeof feature.properties !== "object") {
    errors.push({ path: `${path}.properties`, message: "properties must be an object or null" });
  }
  if (feature.bbox !== undefined) errors.push(...validateBbox(feature.bbox, `${path}.bbox`));
  return errors;
}
export function validateGeoJson(doc) {
  if (!doc || typeof doc !== "object") return [{ path: "$", message: "document must be an object" }];
  if (doc.type === "FeatureCollection") {
    const errors = [];
    if (!Array.isArray(doc.features)) errors.push({ path: "features", message: "features must be an array" });
    else doc.features.forEach((f, i) => errors.push(...validateFeature(f, `features[${i}]`)));
    if (doc.bbox !== undefined) errors.push(...validateBbox(doc.bbox));
    return errors;
  }
  if (doc.type === "Feature") return validateFeature(doc);
  if (GEOMETRY_TYPES.has(doc.type)) return validateGeometry(doc, "$");
  return [{ path: "type", message: `unknown GeoJSON type ${doc.type}` }];
}
export function assertValidGeoJson(doc) {
  const errors = validateGeoJson(doc);
  if (errors.length) {
    const err = new SyntaxError(`invalid GeoJSON: ${errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
    err.errors = errors;
    throw err;
  }
  return doc;
}
export function parseGeoJson(text) {
  if (typeof text !== "string") throw new TypeError("parseGeoJson expects a string");
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new SyntaxError(`GeoJSON is not valid JSON: ${e.message}`);
  }
  return assertValidGeoJson(doc);
}
export function stringifyGeoJson(doc, space = 0) {
  assertValidGeoJson(doc);
  return JSON.stringify(doc, null, space);
}
export function makePoint(lon, lat, properties = {}, id = undefined) {
  const feature = { type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] }, properties };
  if (id !== undefined) feature.id = id;
  return assertValidGeoJson(feature);
}
export function makeLineString(coords, properties = {}) {
  return assertValidGeoJson({ type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties });
}
export function makePolygon(rings, properties = {}) {
  return assertValidGeoJson({ type: "Feature", geometry: { type: "Polygon", coordinates: rings }, properties });
}
export function makeFeatureCollection(features) {
  return assertValidGeoJson({ type: "FeatureCollection", features });
}
export function eachPosition(geom, callback) {
  if (!geom) return;
  const walkCoords = (coords, depth) => {
    if (depth === 0) {
      callback(coords);
      return;
    }
    for (const child of coords) walkCoords(child, depth - 1);
  };
  const depths = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
  if (geom.type === "GeometryCollection") {
    geom.geometries.forEach((g) => eachPosition(g, callback));
  } else if (geom.type in depths) {
    walkCoords(geom.coordinates, depths[geom.type]);
  }
}
export function collectPositions(doc) {
  const positions = [];
  const visitGeom = (g) => eachPosition(g, (p) => positions.push(p));
  if (doc.type === "FeatureCollection") doc.features.forEach((f) => f.geometry && visitGeom(f.geometry));
  else if (doc.type === "Feature") {
    if (doc.geometry) visitGeom(doc.geometry);
  } else visitGeom(doc);
  return positions;
}
export function geoJsonBbox(doc) {
  const positions = collectPositions(doc);
  if (!positions.length) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of positions) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [west, south, east, north];
}
export function withBbox(doc) {
  const copy = structuredClone(doc);
  const bbox = geoJsonBbox(copy);
  if (bbox) copy.bbox = bbox;
  return copy;
}
export function mapPositions(geom, fn) {
  if (!geom) return null;
  if (geom.type === "GeometryCollection") {
    return { type: "GeometryCollection", geometries: geom.geometries.map((g) => mapPositions(g, fn)) };
  }
  const depths = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
  const mapCoords = (coords, depth) => {
    if (depth === 0) return fn(coords.slice());
    return coords.map((c) => mapCoords(c, depth - 1));
  };
  return { type: geom.type, coordinates: mapCoords(geom.coordinates, depths[geom.type]) };
}
export function roundCoordinates(doc, decimals = 6) {
  const factor = 10 ** decimals;
  const roundGeom = (g) => mapPositions(g, (pos) => pos.map((n) => Math.round(n * factor) / factor));
  if (doc.type === "FeatureCollection") {
    return { ...doc, features: doc.features.map((f) => ({ ...f, geometry: f.geometry ? roundGeom(f.geometry) : null })) };
  }
  if (doc.type === "Feature") return { ...doc, geometry: doc.geometry ? roundGeom(doc.geometry) : null };
  return roundGeom(doc);
}
export function flipCoordinates(doc) {
  const flipGeom = (g) => mapPositions(g, ([a, b, ...rest]) => [b, a, ...rest]);
  if (doc.type === "FeatureCollection") {
    return { ...doc, features: doc.features.map((f) => ({ ...f, geometry: f.geometry ? flipGeom(f.geometry) : null })) };
  }
  if (doc.type === "Feature") return { ...doc, geometry: doc.geometry ? flipGeom(doc.geometry) : null };
  return flipGeom(doc);
}
export function explodeFeatureCollection(doc) {
  const features = [];
  const push = (geometry, properties) => features.push({ type: "Feature", geometry, properties: { ...properties } });
  const source = doc.type === "FeatureCollection" ? doc.features : [doc];
  for (const feature of source) {
    const g = feature.geometry;
    if (!g) continue;
    const props = feature.properties ?? {};
    if (g.type === "MultiPoint") g.coordinates.forEach((c) => push({ type: "Point", coordinates: c }, props));
    else if (g.type === "MultiLineString") g.coordinates.forEach((c) => push({ type: "LineString", coordinates: c }, props));
    else if (g.type === "MultiPolygon") g.coordinates.forEach((c) => push({ type: "Polygon", coordinates: c }, props));
    else if (g.type === "GeometryCollection") g.geometries.forEach((sub) => push(sub, props));
    else push(g, props);
  }
  return { type: "FeatureCollection", features };
}
export function featureCollectionFromPoints(points) {
  const features = points.map((p, i) => {
    const lon = Array.isArray(p) ? p[0] : p.lon;
    const lat = Array.isArray(p) ? p[1] : p.lat;
    const { lat: _lat, lon: _lon, ...rest } = Array.isArray(p) ? {} : p;
    return { type: "Feature", id: i, geometry: { type: "Point", coordinates: [lon, lat] }, properties: rest };
  });
  return makeFeatureCollection(features);
}
export function ndjsonParse(text) {
  const features = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      features.push(parseGeoJson(trimmed));
    } catch (e) {
      throw new SyntaxError(`line ${i + 1}: ${e.message}`);
    }
  });
  return features;
}
export function ndjsonStringify(features) {
  return features.map((f) => stringifyGeoJson(f)).join("\n") + (features.length ? "\n" : "");
}
export function geometryToWkt(geom) {
  const pos = (p) => p.join(" ");
  const line = (coords) => `(${coords.map(pos).join(", ")})`;
  switch (geom.type) {
    case "Point":
      return `POINT (${pos(geom.coordinates)})`;
    case "MultiPoint":
      return `MULTIPOINT (${geom.coordinates.map((c) => `(${pos(c)})`).join(", ")})`;
    case "LineString":
      return `LINESTRING ${line(geom.coordinates)}`;
    case "MultiLineString":
      return `MULTILINESTRING (${geom.coordinates.map(line).join(", ")})`;
    case "Polygon":
      return `POLYGON (${geom.coordinates.map(line).join(", ")})`;
    case "MultiPolygon":
      return `MULTIPOLYGON (${geom.coordinates.map((poly) => `(${poly.map(line).join(", ")})`).join(", ")})`;
    case "GeometryCollection":
      return `GEOMETRYCOLLECTION (${geom.geometries.map(geometryToWkt).join(", ")})`;
    default:
      throw new RangeError(`cannot write WKT for ${geom.type}`);
  }
}
export function countFeatures(doc) {
  if (doc.type === "FeatureCollection") return doc.features.length;
  if (doc.type === "Feature") return 1;
  return 0;
}
export function filterFeatures(doc, predicate) {
  if (doc.type !== "FeatureCollection") throw new TypeError("expected FeatureCollection");
  return { type: "FeatureCollection", features: doc.features.filter(predicate) };
}
