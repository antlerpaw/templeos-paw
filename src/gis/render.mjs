function escapeXml(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function projectToViewport(lon, lat, bbox, width, height) {
  const x = ((lon - bbox.minLon) / (bbox.maxLon - bbox.minLon)) * width;
  const y = ((bbox.maxLat - lat) / (bbox.maxLat - bbox.minLat)) * height;
  return { x, y };
}
function mercatorY(lat) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  return Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
}
function projectMercator(lon, lat, bbox, width, height) {
  const x = ((lon - bbox.minLon) / (bbox.maxLon - bbox.minLon)) * width;
  const yTop = mercatorY(bbox.maxLat);
  const yBottom = mercatorY(bbox.minLat);
  const y = ((yTop - mercatorY(lat)) / (yTop - yBottom)) * height;
  return { x, y };
}
export function renderSvg(features, opts = {}) {
  const width = opts.width ?? 800;
  const height = opts.height ?? 600;
  const padding = opts.padding ?? 20;
  const background = opts.background ?? "#f2efe9";
  const list = Array.isArray(features) ? features : features.type === "FeatureCollection" ? features.features : [features];
  const positions = [];
  const collect = (geom) => {
    if (!geom) return;
    if (geom.type === "GeometryCollection") geom.geometries.forEach(collect);
    else {
      const walk = (coords) => {
        if (typeof coords[0] === "number") positions.push(coords);
        else coords.forEach(walk);
      };
      walk(geom.coordinates);
    }
  };
  list.forEach((f) => collect(f.geometry ?? f));
  if (!positions.length) throw new RangeError("no positions to render");
  let bbox = opts.bbox;
  if (!bbox) {
    bbox = {
      minLon: Math.min(...positions.map((p) => p[0])),
      maxLon: Math.max(...positions.map((p) => p[0])),
      minLat: Math.min(...positions.map((p) => p[1])),
      maxLat: Math.max(...positions.map((p) => p[1])),
    };
    const lonPad = Math.max((bbox.maxLon - bbox.minLon) * 0.05, 0.001);
    const latPad = Math.max((bbox.maxLat - bbox.minLat) * 0.05, 0.001);
    bbox.minLon -= lonPad;
    bbox.maxLon += lonPad;
    bbox.minLat -= latPad;
    bbox.maxLat += latPad;
  }
  const project = (lon, lat) => {
    const p = opts.projection === "equirectangular" ? projectToViewport(lon, lat, bbox, width - padding * 2, height - padding * 2) : projectMercator(lon, lat, bbox, width - padding * 2, height - padding * 2);
    return { x: p.x + padding, y: p.y + padding };
  };
  const pathFromLine = (coords) => coords.map((c, i) => {
    const p = project(c[0], c[1]);
    return `${i === 0 ? "M" : "L"}${p.x.toFixed(2)},${p.y.toFixed(2)}`;
  }).join(" ");
  const elements = [];
  elements.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${background}"/>`);
  if (opts.graticule) elements.push(...graticuleElements(bbox, project, width, height));
  const styleFor = (feature) => {
    const props = feature.properties ?? {};
    return {
      stroke: props.stroke ?? opts.stroke ?? "#3366cc",
      fill: props.fill ?? opts.fill ?? "rgba(51,102,204,0.25)",
      strokeWidth: props["stroke-width"] ?? opts.strokeWidth ?? 2,
      radius: props.radius ?? opts.pointRadius ?? 4,
    };
  };
  const renderGeometry = (geom, feature) => {
    if (!geom) return;
    const style = styleFor(feature);
    if (geom.type === "Point") {
      const p = project(geom.coordinates[0], geom.coordinates[1]);
      elements.push(`<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="${style.radius}" fill="${style.stroke}" stroke="#ffffff" stroke-width="1.5"/>`);
      const label = feature.properties?.name;
      if (label && opts.labels !== false) {
        elements.push(`<text x="${(p.x + 7).toFixed(2)}" y="${(p.y + 4).toFixed(2)}" font-family="sans-serif" font-size="12" fill="#222222">${escapeXml(label)}</text>`);
      }
    } else if (geom.type === "MultiPoint") {
      geom.coordinates.forEach((c) => renderGeometry({ type: "Point", coordinates: c }, feature));
    } else if (geom.type === "LineString") {
      elements.push(`<path d="${pathFromLine(geom.coordinates)}" fill="none" stroke="${style.stroke}" stroke-width="${style.strokeWidth}" stroke-linejoin="round" stroke-linecap="round"/>`);
    } else if (geom.type === "MultiLineString") {
      geom.coordinates.forEach((line) => renderGeometry({ type: "LineString", coordinates: line }, feature));
    } else if (geom.type === "Polygon") {
      const d = geom.coordinates.map((ring) => `${pathFromLine(ring)} Z`).join(" ");
      elements.push(`<path d="${d}" fill="${style.fill}" fill-rule="evenodd" stroke="${style.stroke}" stroke-width="${style.strokeWidth}" stroke-linejoin="round"/>`);
    } else if (geom.type === "MultiPolygon") {
      geom.coordinates.forEach((poly) => renderGeometry({ type: "Polygon", coordinates: poly }, feature));
    } else if (geom.type === "GeometryCollection") {
      geom.geometries.forEach((g) => renderGeometry(g, feature));
    }
  };
  for (const feature of list) renderGeometry(feature.geometry ?? feature, feature);
  if (opts.title) {
    elements.push(`<text x="${width / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="bold" fill="#222222">${escapeXml(opts.title)}</text>`);
  }
  if (opts.scaleBar) elements.push(scaleBarElement(bbox, width, height));
  if (opts.northArrow) elements.push(northArrowElement(width));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n${elements.join("\n")}\n</svg>\n`;
}
function graticuleElements(bbox, project, width, height) {
  const elements = [];
  const lonStep = niceStep(bbox.maxLon - bbox.minLon);
  const latStep = niceStep(bbox.maxLat - bbox.minLat);
  for (let lon = Math.ceil(bbox.minLon / lonStep) * lonStep; lon <= bbox.maxLon; lon += lonStep) {
    const top = project(lon, bbox.maxLat);
    const bottom = project(lon, bbox.minLat);
    elements.push(`<line x1="${top.x.toFixed(1)}" y1="0" x2="${bottom.x.toFixed(1)}" y2="${height}" stroke="#cccccc" stroke-width="0.5" stroke-dasharray="3,3"/>`);
    elements.push(`<text x="${(top.x + 2).toFixed(1)}" y="12" font-family="sans-serif" font-size="9" fill="#888888">${lon.toFixed(2)}°</text>`);
  }
  for (let lat = Math.ceil(bbox.minLat / latStep) * latStep; lat <= bbox.maxLat; lat += latStep) {
    const left = project(bbox.minLon, lat);
    elements.push(`<line x1="0" y1="${left.y.toFixed(1)}" x2="${width}" y2="${left.y.toFixed(1)}" stroke="#cccccc" stroke-width="0.5" stroke-dasharray="3,3"/>`);
    elements.push(`<text x="2" y="${(left.y - 2).toFixed(1)}" font-family="sans-serif" font-size="9" fill="#888888">${lat.toFixed(2)}°</text>`);
  }
  return elements;
}
function niceStep(span) {
  const rough = span / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  if (normalized < 1.5) return magnitude;
  if (normalized < 3.5) return 2 * magnitude;
  if (normalized < 7.5) return 5 * magnitude;
  return 10 * magnitude;
}
function scaleBarElement(bbox, width, height) {
  const centerLat = (bbox.minLat + bbox.maxLat) / 2;
  const metersPerDegreeLon = 111320 * Math.cos((centerLat * Math.PI) / 180);
  const bboxWidthMeters = (bbox.maxLon - bbox.minLon) * metersPerDegreeLon;
  const targetMeters = bboxWidthMeters / 4;
  const magnitude = 10 ** Math.floor(Math.log10(targetMeters));
  const niceMeters = [1, 2, 5, 10].map((m) => m * magnitude).find((m) => m >= targetMeters) ?? 10 * magnitude;
  const barWidth = (niceMeters / bboxWidthMeters) * width;
  const label = niceMeters >= 1000 ? `${niceMeters / 1000} km` : `${niceMeters} m`;
  const x = width - barWidth - 20;
  const y = height - 24;
  return [
    `<rect x="${x.toFixed(1)}" y="${y}" width="${(barWidth / 2).toFixed(1)}" height="6" fill="#222222"/>`,
    `<rect x="${(x + barWidth / 2).toFixed(1)}" y="${y}" width="${(barWidth / 2).toFixed(1)}" height="6" fill="#ffffff" stroke="#222222"/>`,
    `<text x="${(x + barWidth / 2).toFixed(1)}" y="${y - 4}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#222222">${label}</text>`,
  ].join("\n");
}
function northArrowElement(width) {
  const x = width - 32;
  return [
    `<polygon points="${x},14 ${x - 8},38 ${x + 8},38" fill="#222222"/>`,
    `<text x="${x}" y="52" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="bold" fill="#222222">N</text>`,
  ].join("\n");
}
export function renderAscii(features, opts = {}) {
  const cols = opts.cols ?? 80;
  const rows = opts.rows ?? 30;
  const list = Array.isArray(features) ? features : features.type === "FeatureCollection" ? features.features : [features];
  const positions = [];
  const geometries = [];
  const collect = (geom) => {
    if (!geom) return;
    geometries.push(geom);
    if (geom.type === "GeometryCollection") geom.geometries.forEach(collect);
    else {
      const walk = (coords) => {
        if (typeof coords[0] === "number") positions.push(coords);
        else coords.forEach(walk);
      };
      walk(geom.coordinates);
    }
  };
  list.forEach((f) => collect(f.geometry ?? f));
  if (!positions.length) throw new RangeError("no positions to render");
  const bbox = opts.bbox ?? {
    minLon: Math.min(...positions.map((p) => p[0])),
    maxLon: Math.max(...positions.map((p) => p[0])),
    minLat: Math.min(...positions.map((p) => p[1])),
    maxLat: Math.max(...positions.map((p) => p[1])),
  };
  if (bbox.maxLon === bbox.minLon) {
    bbox.minLon -= 0.001;
    bbox.maxLon += 0.001;
  }
  if (bbox.maxLat === bbox.minLat) {
    bbox.minLat -= 0.001;
    bbox.maxLat += 0.001;
  }
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(opts.emptyChar ?? " "));
  const toCell = (lon, lat) => {
    const col = Math.floor(((lon - bbox.minLon) / (bbox.maxLon - bbox.minLon)) * (cols - 1));
    const row = Math.floor(((bbox.maxLat - lat) / (bbox.maxLat - bbox.minLat)) * (rows - 1));
    return { col: Math.max(0, Math.min(cols - 1, col)), row: Math.max(0, Math.min(rows - 1, row)) };
  };
  const plot = (lon, lat, ch) => {
    if (lon < bbox.minLon || lon > bbox.maxLon || lat < bbox.minLat || lat > bbox.maxLat) return;
    const { col, row } = toCell(lon, lat);
    grid[row][col] = ch;
  };
  const drawLine = (a, b, ch) => {
    const steps = Math.max(2, Math.ceil(Math.max(Math.abs(b[0] - a[0]) / (bbox.maxLon - bbox.minLon), Math.abs(b[1] - a[1]) / (bbox.maxLat - bbox.minLat)) * Math.max(cols, rows) * 2));
    for (let i = 0; i <= steps; i++) {
      const lon = a[0] + ((b[0] - a[0]) * i) / steps;
      const lat = a[1] + ((b[1] - a[1]) * i) / steps;
      plot(lon, lat, ch);
    }
  };
  const pointInRing = (lon, lat, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const drawGeometry = (geom) => {
    if (geom.type === "Point") plot(geom.coordinates[0], geom.coordinates[1], opts.pointChar ?? "*");
    else if (geom.type === "MultiPoint") geom.coordinates.forEach((c) => plot(c[0], c[1], opts.pointChar ?? "*"));
    else if (geom.type === "LineString") {
      for (let i = 1; i < geom.coordinates.length; i++) drawLine(geom.coordinates[i - 1], geom.coordinates[i], opts.lineChar ?? "#");
    } else if (geom.type === "MultiLineString") geom.coordinates.forEach((line) => drawGeometry({ type: "LineString", coordinates: line }));
    else if (geom.type === "Polygon") {
      if (opts.fill !== false) {
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const lon = bbox.minLon + (col / (cols - 1)) * (bbox.maxLon - bbox.minLon);
            const lat = bbox.maxLat - (row / (rows - 1)) * (bbox.maxLat - bbox.minLat);
            if (pointInRing(lon, lat, geom.coordinates[0])) grid[row][col] = opts.fillChar ?? ".";
          }
        }
      }
      geom.coordinates.forEach((ring) => {
        for (let i = 1; i < ring.length; i++) drawLine(ring[i - 1], ring[i], opts.lineChar ?? "#");
      });
    } else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly) => drawGeometry({ type: "Polygon", coordinates: poly }));
    else if (geom.type === "GeometryCollection") geom.geometries.forEach(drawGeometry);
  };
  geometries.forEach(drawGeometry);
  if (opts.border !== false) {
    const top = "+" + "-".repeat(cols) + "+";
    const body = grid.map((row) => "|" + row.join("") + "|");
    return [top, ...body, top].join("\n");
  }
  return grid.map((row) => row.join("")).join("\n");
}
export function renderHeatmapAscii(heatmap, chars = " .:-=+*#%@") {
  const lines = [];
  for (let row = 0; row < heatmap.rows; row++) {
    let line = "";
    for (let col = 0; col < heatmap.cols; col++) {
      const value = heatmap.normalized[row * heatmap.cols + col];
      const idx = Math.min(chars.length - 1, Math.floor(value * chars.length));
      line += chars[idx];
    }
    lines.push(line);
  }
  return lines.join("\n");
}
export function renderTileSvg(z, x, y, features, opts = {}) {
  const n = 2 ** z;
  const minLon = (x / n) * 360 - 180;
  const maxLon = ((x + 1) / n) * 360 - 180;
  const latOf = (yy) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI - (2 * Math.PI * yy) / n));
  const bbox = { minLon, maxLon, maxLat: latOf(y), minLat: latOf(y + 1) };
  return renderSvg(features, { ...opts, bbox, width: opts.width ?? 256, height: opts.height ?? 256, padding: 0 });
}
export function choroplethColor(value, min, max, palette = ["#ffffcc", "#a1dab4", "#41b6c4", "#2c7fb8", "#253494"]) {
  if (max <= min) return palette[0];
  const t = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const idx = Math.min(palette.length - 1, Math.floor(t * palette.length));
  return palette[idx];
}
export function interpolateColor(colorA, colorB, t) {
  const parse = (hex) => {
    const clean = hex.replace("#", "");
    return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
  };
  const a = parse(colorA);
  const b = parse(colorB);
  const mixed = a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))));
  return "#" + mixed.map((v) => v.toString(16).padStart(2, "0")).join("");
}
