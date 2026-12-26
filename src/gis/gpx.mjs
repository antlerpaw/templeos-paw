function escapeXml(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function unescapeXml(text) {
  return String(text)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}
function tagText(block, tag) {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(block);
  return match ? unescapeXml(match[1].trim()) : null;
}
function attrValue(attrs, name) {
  const match = new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(attrs);
  return match ? match[1] : null;
}
function parsePointBlock(attrs, inner) {
  const lat = Number(attrValue(attrs, "lat"));
  const lon = Number(attrValue(attrs, "lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new SyntaxError(`GPX point missing lat/lon: ${attrs}`);
  const point = { lat, lon };
  const ele = tagText(inner, "ele");
  if (ele !== null && ele !== "") point.ele = Number(ele);
  const time = tagText(inner, "time");
  if (time) point.time = time;
  const name = tagText(inner, "name");
  if (name) point.name = name;
  const desc = tagText(inner, "desc");
  if (desc) point.desc = desc;
  const sym = tagText(inner, "sym");
  if (sym) point.sym = sym;
  const type = tagText(inner, "type");
  if (type) point.type = type;
  const course = tagText(inner, "course");
  if (course) point.course = Number(course);
  const speed = tagText(inner, "speed");
  if (speed) point.speed = Number(speed);
  const fix = tagText(inner, "fix");
  if (fix) point.fix = fix;
  const sat = tagText(inner, "sat");
  if (sat) point.sat = Number(sat);
  const hdop = tagText(inner, "hdop");
  if (hdop) point.hdop = Number(hdop);
  return point;
}
export function parseGpx(text) {
  if (typeof text !== "string") throw new TypeError("GPX input must be a string");
  if (!/<gpx[\s>]/.test(text)) throw new SyntaxError("not a GPX document (missing <gpx>)");
  const result = { version: null, creator: null, metadata: {}, waypoints: [], routes: [], tracks: [] };
  const gpxTag = /<gpx([^>]*)>/.exec(text);
  if (gpxTag) {
    result.version = attrValue(gpxTag[1], "version");
    result.creator = attrValue(gpxTag[1], "creator");
  }
  const metadataBlock = /<metadata>([\s\S]*?)<\/metadata>/.exec(text);
  if (metadataBlock) {
    const inner = metadataBlock[1];
    const name = tagText(inner, "name");
    if (name) result.metadata.name = name;
    const desc = tagText(inner, "desc");
    if (desc) result.metadata.desc = desc;
    const time = tagText(inner, "time");
    if (time) result.metadata.time = time;
    const keywords = tagText(inner, "keywords");
    if (keywords) result.metadata.keywords = keywords;
    const bounds = /<bounds([^>]*)\/>/.exec(inner);
    if (bounds) {
      result.metadata.bounds = {
        minLat: Number(attrValue(bounds[1], "minlat")),
        minLon: Number(attrValue(bounds[1], "minlon")),
        maxLat: Number(attrValue(bounds[1], "maxlat")),
        maxLon: Number(attrValue(bounds[1], "maxlon")),
      };
    }
  }
  for (const match of text.matchAll(/<wpt([^>]*)>([\s\S]*?)<\/wpt>/g)) {
    result.waypoints.push(parsePointBlock(match[1], match[2]));
  }
  for (const match of text.matchAll(/<wpt([^>]*)\/>/g)) {
    result.waypoints.push(parsePointBlock(match[1], ""));
  }
  for (const routeMatch of text.matchAll(/<rte>([\s\S]*?)<\/rte>/g)) {
    const inner = routeMatch[1];
    const route = { name: tagText(inner, "name"), desc: tagText(inner, "desc"), points: [] };
    for (const pointMatch of inner.matchAll(/<rtept([^>]*)>([\s\S]*?)<\/rtept>/g)) {
      route.points.push(parsePointBlock(pointMatch[1], pointMatch[2]));
    }
    for (const pointMatch of inner.matchAll(/<rtept([^>]*)\/>/g)) {
      route.points.push(parsePointBlock(pointMatch[1], ""));
    }
    result.routes.push(route);
  }
  for (const trackMatch of text.matchAll(/<trk>([\s\S]*?)<\/trk>/g)) {
    const inner = trackMatch[1];
    const track = { name: tagText(inner, "name"), desc: tagText(inner, "desc"), type: tagText(inner, "type"), segments: [] };
    const segmentBlocks = [...inner.matchAll(/<trkseg>([\s\S]*?)<\/trkseg>/g)];
    if (segmentBlocks.length) {
      for (const segmentMatch of segmentBlocks) {
        const segment = [];
        for (const pointMatch of segmentMatch[1].matchAll(/<trkpt([^>]*)>([\s\S]*?)<\/trkpt>/g)) {
          segment.push(parsePointBlock(pointMatch[1], pointMatch[2]));
        }
        for (const pointMatch of segmentMatch[1].matchAll(/<trkpt([^>]*)\/>/g)) {
          segment.push(parsePointBlock(pointMatch[1], ""));
        }
        track.segments.push(segment);
      }
    } else {
      const segment = [];
      for (const pointMatch of inner.matchAll(/<trkpt([^>]*)>([\s\S]*?)<\/trkpt>/g)) {
        segment.push(parsePointBlock(pointMatch[1], pointMatch[2]));
      }
      if (segment.length) track.segments.push(segment);
    }
    result.tracks.push(track);
  }
  return result;
}
function pointToXml(tag, point, indent) {
  const lines = [`${indent}<${tag} lat="${point.lat}" lon="${point.lon}">`];
  if (point.ele !== undefined && point.ele !== null) lines.push(`${indent}  <ele>${point.ele}</ele>`);
  if (point.time) lines.push(`${indent}  <time>${escapeXml(point.time)}</time>`);
  if (point.name) lines.push(`${indent}  <name>${escapeXml(point.name)}</name>`);
  if (point.desc) lines.push(`${indent}  <desc>${escapeXml(point.desc)}</desc>`);
  if (point.sym) lines.push(`${indent}  <sym>${escapeXml(point.sym)}</sym>`);
  if (point.type) lines.push(`${indent}  <type>${escapeXml(point.type)}</type>`);
  if (point.course !== undefined) lines.push(`${indent}  <course>${point.course}</course>`);
  if (point.speed !== undefined) lines.push(`${indent}  <speed>${point.speed}</speed>`);
  if (point.fix) lines.push(`${indent}  <fix>${escapeXml(point.fix)}</fix>`);
  if (point.sat !== undefined) lines.push(`${indent}  <sat>${point.sat}</sat>`);
  if (point.hdop !== undefined) lines.push(`${indent}  <hdop>${point.hdop}</hdop>`);
  lines.push(`${indent}</${tag}>`);
  return lines.join("\n");
}
export function buildGpx(data, opts = {}) {
  const creator = opts.creator ?? data.creator ?? "templeos-paw gis";
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(`<gpx version="1.1" creator="${escapeXml(creator)}" xmlns="http://www.topografix.com/GPX/1/1">`);
  const metadata = data.metadata ?? {};
  if (metadata.name || metadata.desc || metadata.time || metadata.bounds) {
    lines.push("  <metadata>");
    if (metadata.name) lines.push(`    <name>${escapeXml(metadata.name)}</name>`);
    if (metadata.desc) lines.push(`    <desc>${escapeXml(metadata.desc)}</desc>`);
    if (metadata.time) lines.push(`    <time>${escapeXml(metadata.time)}</time>`);
    if (metadata.bounds) {
      const b = metadata.bounds;
      lines.push(`    <bounds minlat="${b.minLat}" minlon="${b.minLon}" maxlat="${b.maxLat}" maxlon="${b.maxLon}"/>`);
    }
    lines.push("  </metadata>");
  }
  for (const waypoint of data.waypoints ?? []) lines.push(pointToXml("wpt", waypoint, "  "));
  for (const route of data.routes ?? []) {
    lines.push("  <rte>");
    if (route.name) lines.push(`    <name>${escapeXml(route.name)}</name>`);
    if (route.desc) lines.push(`    <desc>${escapeXml(route.desc)}</desc>`);
    for (const point of route.points ?? []) lines.push(pointToXml("rtept", point, "    "));
    lines.push("  </rte>");
  }
  for (const track of data.tracks ?? []) {
    lines.push("  <trk>");
    if (track.name) lines.push(`    <name>${escapeXml(track.name)}</name>`);
    if (track.desc) lines.push(`    <desc>${escapeXml(track.desc)}</desc>`);
    if (track.type) lines.push(`    <type>${escapeXml(track.type)}</type>`);
    const segments = track.segments ?? (track.points ? [track.points] : []);
    for (const segment of segments) {
      lines.push("    <trkseg>");
      for (const point of segment) lines.push(pointToXml("trkpt", point, "      "));
      lines.push("    </trkseg>");
    }
    lines.push("  </trk>");
  }
  lines.push("</gpx>");
  return lines.join("\n") + "\n";
}
export function gpxToGeoJson(gpx) {
  const features = [];
  for (const waypoint of gpx.waypoints ?? []) {
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: waypoint.ele !== undefined ? [waypoint.lon, waypoint.lat, waypoint.ele] : [waypoint.lon, waypoint.lat] },
      properties: { name: waypoint.name ?? null, desc: waypoint.desc ?? null, sym: waypoint.sym ?? null, kind: "waypoint" },
    });
  }
  for (const route of gpx.routes ?? []) {
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: route.points.map((p) => [p.lon, p.lat]) },
      properties: { name: route.name ?? null, kind: "route" },
    });
  }
  for (const track of gpx.tracks ?? []) {
    const segments = track.segments ?? [];
    if (segments.length === 1) {
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: segments[0].map((p) => (p.ele !== undefined ? [p.lon, p.lat, p.ele] : [p.lon, p.lat])) },
        properties: { name: track.name ?? null, kind: "track" },
      });
    } else if (segments.length > 1) {
      features.push({
        type: "Feature",
        geometry: { type: "MultiLineString", coordinates: segments.map((seg) => seg.map((p) => [p.lon, p.lat])) },
        properties: { name: track.name ?? null, kind: "track" },
      });
    }
  }
  return { type: "FeatureCollection", features };
}
export function geoJsonToGpx(doc, opts = {}) {
  const features = doc.type === "FeatureCollection" ? doc.features : [doc];
  const data = { metadata: { name: opts.name ?? null }, waypoints: [], routes: [], tracks: [] };
  for (const feature of features) {
    const geom = feature.geometry;
    if (!geom) continue;
    const props = feature.properties ?? {};
    if (geom.type === "Point") {
      data.waypoints.push({ lat: geom.coordinates[1], lon: geom.coordinates[0], ele: geom.coordinates[2], name: props.name ?? undefined });
    } else if (geom.type === "LineString") {
      data.tracks.push({
        name: props.name ?? undefined,
        segments: [geom.coordinates.map((c) => ({ lat: c[1], lon: c[0], ele: c[2] }))],
      });
    } else if (geom.type === "MultiLineString") {
      data.tracks.push({
        name: props.name ?? undefined,
        segments: geom.coordinates.map((line) => line.map((c) => ({ lat: c[1], lon: c[0], ele: c[2] }))),
      });
    } else if (geom.type === "MultiPoint") {
      for (const c of geom.coordinates) data.waypoints.push({ lat: c[1], lon: c[0], ele: c[2] });
    }
  }
  return buildGpx(data, opts);
}
export function trackStats(segment) {
  const R = 6371008.8;
  const DEG = Math.PI / 180;
  let distance = 0;
  let elevationGain = 0;
  let elevationLoss = 0;
  let minEle = Infinity;
  let maxEle = -Infinity;
  for (let i = 0; i < segment.length; i++) {
    const p = segment[i];
    if (p.ele !== undefined) {
      minEle = Math.min(minEle, p.ele);
      maxEle = Math.max(maxEle, p.ele);
    }
    if (i > 0) {
      const prev = segment[i - 1];
      const dLat = (p.lat - prev.lat) * DEG;
      const dLon = (p.lon - prev.lon) * DEG;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(prev.lat * DEG) * Math.cos(p.lat * DEG) * Math.sin(dLon / 2) ** 2;
      distance += 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
      if (p.ele !== undefined && prev.ele !== undefined) {
        const delta = p.ele - prev.ele;
        if (delta > 0) elevationGain += delta;
        else elevationLoss -= delta;
      }
    }
  }
  const times = segment.filter((p) => p.time).map((p) => Date.parse(p.time)).filter(Number.isFinite);
  const durationSeconds = times.length >= 2 ? (Math.max(...times) - Math.min(...times)) / 1000 : null;
  return {
    pointCount: segment.length,
    distanceMeters: distance,
    elevationGainMeters: elevationGain,
    elevationLossMeters: elevationLoss,
    minElevation: minEle === Infinity ? null : minEle,
    maxElevation: maxEle === -Infinity ? null : maxEle,
    durationSeconds,
    averageSpeedKmh: durationSeconds ? distance / durationSeconds * 3.6 : null,
  };
}
export function elevationProfile(segment) {
  const stats = trackStats(segment);
  let cumulative = 0;
  const R = 6371008.8;
  const DEG = Math.PI / 180;
  return segment.map((p, i) => {
    if (i > 0) {
      const prev = segment[i - 1];
      const dLat = (p.lat - prev.lat) * DEG;
      const dLon = (p.lon - prev.lon) * DEG;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(prev.lat * DEG) * Math.cos(p.lat * DEG) * Math.sin(dLon / 2) ** 2;
      cumulative += 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
    }
    return { distanceMeters: cumulative, elevation: p.ele ?? null, lat: p.lat, lon: p.lon, totalDistanceMeters: stats.distanceMeters };
  });
}
