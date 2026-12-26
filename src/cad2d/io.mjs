import { BBox, Vec2, TAU, normalizeAngle, sweepAngle, formatNumber } from "./geometry.mjs";
import {
  createLine, createCircle, createArc, createEllipse, createPolyline,
  createPolygon, createSpline, createText, createPoint, sampleEntity,
  entityBounds, arcStartPoint, arcEndPoint,
} from "./primitives.mjs";
import { generateHatchSegments } from "./hatch.mjs";
function escXml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function n(v) {
  return formatNumber(v, 6);
}
export function entityToSVGPath(entity) {
  switch (entity.type) {
    case "line":
      return `M ${n(entity.p1.x)} ${n(entity.p1.y)} L ${n(entity.p2.x)} ${n(entity.p2.y)}`;
    case "polyline":
    case "polygon": {
      const pts = sampleEntity(entity, 72);
      let d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${n(p.x)} ${n(p.y)}`).join(" ");
      if (entity.closed || entity.type === "polygon") d += " Z";
      return d;
    }
    case "arc": {
      const start = arcStartPoint(entity);
      const end = arcEndPoint(entity);
      const sweep = sweepAngle(entity.startAngle, entity.endAngle, entity.ccw !== false);
      const large = sweep > Math.PI ? 1 : 0;
      const sweepFlag = entity.ccw === false ? 0 : 1;
      return `M ${n(start.x)} ${n(start.y)} A ${n(entity.radius)} ${n(entity.radius)} 0 ${large} ${sweepFlag} ${n(end.x)} ${n(end.y)}`;
    }
    case "spline":
    case "bezier": {
      if (entity.type === "bezier") {
        const [p0, p1, p2, p3] = entity.points;
        return `M ${n(p0.x)} ${n(p0.y)} C ${n(p1.x)} ${n(p1.y)}, ${n(p2.x)} ${n(p2.y)}, ${n(p3.x)} ${n(p3.y)}`;
      }
      const pts = sampleEntity(entity, 96);
      let d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${n(p.x)} ${n(p.y)}`).join(" ");
      if (entity.closed) d += " Z";
      return d;
    }
    case "ellipse": {
      const pts = sampleEntity(entity, 72);
      return pts.map((p, i) => `${i === 0 ? "M" : "L"} ${n(p.x)} ${n(p.y)}`).join(" ") + " Z";
    }
    case "hatch": {
      let d = entity.boundary.map((p, i) => `${i === 0 ? "M" : "L"} ${n(p.x)} ${n(p.y)}`).join(" ") + " Z";
      for (const hole of entity.holes ?? []) {
        d += " " + hole.map((p, i) => `${i === 0 ? "M" : "L"} ${n(p.x)} ${n(p.y)}`).join(" ") + " Z";
      }
      return d;
    }
    default:
      return "";
  }
}
export function exportSVG(entities, opts = {}) {
  const layerManager = opts.layerManager ?? null;
  const visible = entities.filter((e) => e.visible !== false && (!layerManager || layerManager.isEntityVisible(e)));
  let bounds = opts.bounds ?? null;
  if (!bounds) {
    bounds = new BBox();
    for (const e of visible) bounds.expandByBox(entityBounds(e));
    if (bounds.isEmpty()) bounds = new BBox(0, 0, 100, 100);
    bounds = bounds.inflated(opts.padding ?? 5);
  }
  const flipY = opts.flipY ?? true;
  const width = opts.width ?? 800;
  const height = opts.height ?? Math.round((width * bounds.height()) / Math.max(1e-9, bounds.width()));
  const lines = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(bounds.minX)} ${n(bounds.minY)} ${n(bounds.width())} ${n(bounds.height())}">`);
  if (opts.background) lines.push(`<rect x="${n(bounds.minX)}" y="${n(bounds.minY)}" width="${n(bounds.width())}" height="${n(bounds.height())}" fill="${escXml(opts.background)}"/>`);
  if (flipY) lines.push(`<g transform="translate(0 ${n(bounds.minY + bounds.maxY)}) scale(1 -1)">`);
  else lines.push(`<g>`);
  const byLayer = new Map();
  for (const e of visible) {
    if (!byLayer.has(e.layer)) byLayer.set(e.layer, []);
    byLayer.get(e.layer).push(e);
  }
  for (const [layerName, layerEntities] of byLayer) {
    lines.push(`<g id="layer-${escXml(layerName)}" data-layer="${escXml(layerName)}">`);
    for (const entity of layerEntities) {
      const style = layerManager ? layerManager.resolveStyle(entity) : { hex: "#000000", lineweight: 0.25, linetype: "Continuous" };
      const stroke = entity.type === "hatch" && entity.pattern === "SOLID" ? "none" : style.hex;
      const fill = entity.type === "hatch" && entity.pattern === "SOLID" ? style.hex : entity.type === "polygon" && opts.fillPolygons ? style.hex : "none";
      const common = `stroke="${escXml(stroke)}" fill="${escXml(fill)}" stroke-width="${n(style.lineweight ?? 0.25)}" data-id="${escXml(entity.id)}" data-type="${escXml(entity.type)}"`;
      if (entity.type === "circle") {
        lines.push(`<circle cx="${n(entity.center.x)}" cy="${n(entity.center.y)}" r="${n(entity.radius)}" ${common}/>`);
      } else if (entity.type === "ellipse" && Math.abs((entity.endAngle ?? TAU) - (entity.startAngle ?? 0)) >= TAU - 1e-9) {
        const deg = (entity.rotation * 180) / Math.PI;
        lines.push(`<ellipse cx="${n(entity.center.x)}" cy="${n(entity.center.y)}" rx="${n(entity.rx)}" ry="${n(entity.ry)}" transform="rotate(${n(deg)} ${n(entity.center.x)} ${n(entity.center.y)})" ${common}/>`);
      } else if (entity.type === "point") {
        lines.push(`<circle cx="${n(entity.position.x)}" cy="${n(entity.position.y)}" r="${n(opts.pointRadius ?? 0.5)}" fill="${escXml(style.hex)}" data-id="${escXml(entity.id)}" data-type="point"/>`);
      } else if (entity.type === "text") {
        const deg = (-entity.rotation * 180) / Math.PI;
        const anchor = entity.align === "center" ? "middle" : entity.align === "right" ? "end" : "start";
        const transform = flipY
          ? `translate(${n(entity.position.x)} ${n(entity.position.y)}) scale(1 -1) rotate(${n(-deg)})`
          : `translate(${n(entity.position.x)} ${n(entity.position.y)}) rotate(${n(deg)})`;
        lines.push(`<text transform="${transform}" font-size="${n(entity.height)}" font-family="${escXml(entity.font)}" fill="${escXml(style.hex)}" text-anchor="${anchor}" data-id="${escXml(entity.id)}" data-type="text">${escXml(entity.text)}</text>`);
      } else if (entity.type === "hatch") {
        lines.push(`<path d="${entityToSVGPath(entity)}" ${common} fill-rule="evenodd"/>`);
        if (entity.pattern !== "SOLID") {
          const segments = generateHatchSegments(entity.boundary, { pattern: entity.pattern, scale: entity.scale, angle: entity.angle, holes: entity.holes });
          for (const seg of segments) {
            lines.push(`<line x1="${n(seg.p1.x)}" y1="${n(seg.p1.y)}" x2="${n(seg.p2.x)}" y2="${n(seg.p2.y)}" stroke="${escXml(style.hex)}" stroke-width="${n((style.lineweight ?? 0.25) / 2)}"/>`);
          }
        }
      } else if (entity.type === "dimension") {
        for (const geom of entity.geometry ?? []) {
          if (geom.type === "text") {
            lines.push(`<text x="${n(geom.position.x)}" y="${n(geom.position.y)}" font-size="${n(geom.height)}" fill="${escXml(style.hex)}" text-anchor="middle" transform="translate(0 ${n(2 * geom.position.y)}) scale(1 -1)">${escXml(geom.text)}</text>`);
          } else {
            lines.push(`<path d="${entityToSVGPath(geom)}" stroke="${escXml(style.hex)}" fill="none" stroke-width="${n(style.lineweight ?? 0.25)}"/>`);
          }
        }
      } else {
        lines.push(`<path d="${entityToSVGPath(entity)}" ${common}/>`);
      }
    }
    lines.push(`</g>`);
  }
  lines.push(`</g>`);
  lines.push(`</svg>`);
  return lines.join("\n");
}
function parseAttrs(tag) {
  const attrs = {};
  const re = /([a-zA-Z][a-zA-Z0-9_:-]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(tag)) !== null) attrs[m[1]] = m[2];
  return attrs;
}
export function parseSVGPath(d, opts = {}) {
  const tokens = d.match(/[MLHVCSQTAZmlhvcsqtaz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? [];
  const entities = [];
  let i = 0;
  let cmd = null;
  let current = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };
  let polyPoints = [];
  let closed = false;
  const flushPoly = () => {
    if (polyPoints.length >= 2) {
      if (closed && polyPoints.length >= 3) entities.push(createPolygon(polyPoints, opts));
      else if (polyPoints.length === 2) entities.push(createLine(polyPoints[0], polyPoints[1], opts));
      else entities.push(createPolyline(polyPoints, { ...opts, closed }));
    }
    polyPoints = [];
    closed = false;
  };
  const num = () => parseFloat(tokens[i++]);
  const isCmd = (t) => /^[A-Za-z]$/.test(t);
  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++];
    if (!cmd) break;
    const relative = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();
    if (upper === "Z") {
      closed = true;
      current = { ...start };
      flushPoly();
      cmd = null;
      continue;
    }
    if (upper === "M") {
      flushPoly();
      const x = num();
      const y = num();
      current = relative ? { x: current.x + x, y: current.y + y } : { x, y };
      start = { ...current };
      polyPoints = [{ ...current }];
      cmd = relative ? "l" : "L";
      continue;
    }
    if (upper === "L") {
      const x = num();
      const y = num();
      current = relative ? { x: current.x + x, y: current.y + y } : { x, y };
      polyPoints.push({ ...current });
      continue;
    }
    if (upper === "H") {
      const x = num();
      current = { x: relative ? current.x + x : x, y: current.y };
      polyPoints.push({ ...current });
      continue;
    }
    if (upper === "V") {
      const y = num();
      current = { x: current.x, y: relative ? current.y + y : y };
      polyPoints.push({ ...current });
      continue;
    }
    if (upper === "C") {
      flushPoly();
      const pts = [{ ...current }];
      for (let k = 0; k < 3; k++) {
        const x = num();
        const y = num();
        pts.push(relative ? { x: current.x + x, y: current.y + y } : { x, y });
      }
      const bezier = { id: `bz${entities.length + 1}`, type: "bezier", layer: opts.layer ?? "0", points: pts, visible: true };
      entities.push(bezier);
      current = pts[3];
      polyPoints = [{ ...current }];
      continue;
    }
    if (upper === "Q") {
      const cx = num();
      const cy = num();
      const x = num();
      const y = num();
      const control = relative ? { x: current.x + cx, y: current.y + cy } : { x: cx, y: cy };
      const end = relative ? { x: current.x + x, y: current.y + y } : { x, y };
      for (let s = 1; s <= 16; s++) {
        const t = s / 16;
        const u = 1 - t;
        polyPoints.push({
          x: u * u * current.x + 2 * u * t * control.x + t * t * end.x,
          y: u * u * current.y + 2 * u * t * control.y + t * t * end.y,
        });
      }
      current = end;
      continue;
    }
    if (upper === "A") {
      const rx = num();
      const ry = num();
      num();
      const largeArc = num();
      const sweepFlag = num();
      const x = num();
      const y = num();
      const end = relative ? { x: current.x + x, y: current.y + y } : { x, y };
      if (Math.abs(rx - ry) < 1e-9 && rx > 0) {
        const mid = { x: (current.x + end.x) / 2, y: (current.y + end.y) / 2 };
        const chord = Math.hypot(end.x - current.x, end.y - current.y);
        const h = Math.sqrt(Math.max(0, rx * rx - (chord / 2) ** 2));
        const dir = Vec2.from(end).sub(current).normalize();
        const perp = dir.perpendicular(sweepFlag === 1);
        const sign = largeArc === sweepFlag ? -1 : 1;
        const center = Vec2.from(mid).add(perp.scale(h * sign));
        const a0 = Math.atan2(current.y - center.y, current.x - center.x);
        const a1 = Math.atan2(end.y - center.y, end.x - center.x);
        flushPoly();
        entities.push(createArc(center, rx, a0, a1, { ...opts, ccw: sweepFlag === 1 }));
      } else {
        polyPoints.push(end);
      }
      current = end;
      continue;
    }
    break;
  }
  flushPoly();
  return entities;
}
export function importSVG(svgText, opts = {}) {
  const entities = [];
  const tagRe = /<(circle|ellipse|line|rect|polyline|polygon|path|text)\b([^>]*)>(?:([^<]*)<\/\1>)?/g;
  let match;
  while ((match = tagRe.exec(svgText)) !== null) {
    const [, tag, attrText, textContent] = match;
    const attrs = parseAttrs(attrText);
    const layer = attrs["data-layer"] ?? opts.layer ?? "0";
    const entityOpts = { layer };
    if (tag === "circle") {
      entities.push(createCircle({ x: parseFloat(attrs.cx), y: parseFloat(attrs.cy) }, parseFloat(attrs.r), entityOpts));
    } else if (tag === "ellipse") {
      entities.push(createEllipse({ x: parseFloat(attrs.cx), y: parseFloat(attrs.cy) }, parseFloat(attrs.rx), parseFloat(attrs.ry), 0, entityOpts));
    } else if (tag === "line") {
      entities.push(createLine({ x: parseFloat(attrs.x1), y: parseFloat(attrs.y1) }, { x: parseFloat(attrs.x2), y: parseFloat(attrs.y2) }, entityOpts));
    } else if (tag === "rect") {
      const x = parseFloat(attrs.x ?? 0);
      const y = parseFloat(attrs.y ?? 0);
      const w = parseFloat(attrs.width);
      const h = parseFloat(attrs.height);
      entities.push(createPolygon([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], entityOpts));
    } else if (tag === "polyline" || tag === "polygon") {
      const nums = (attrs.points ?? "").trim().split(/[\s,]+/).map(parseFloat).filter(Number.isFinite);
      const pts = [];
      for (let k = 0; k + 1 < nums.length; k += 2) pts.push({ x: nums[k], y: nums[k + 1] });
      if (pts.length >= 2) entities.push(tag === "polygon" ? createPolygon(pts, entityOpts) : createPolyline(pts, entityOpts));
    } else if (tag === "path") {
      entities.push(...parseSVGPath(attrs.d ?? "", entityOpts));
    } else if (tag === "text" && textContent) {
      entities.push(createText({ x: parseFloat(attrs.x ?? 0), y: parseFloat(attrs.y ?? 0) }, textContent.trim(), { ...entityOpts, height: parseFloat(attrs["font-size"] ?? 2.5) }));
    }
  }
  return entities;
}
function dxfPair(code, value) {
  return `${String(code).padStart(3, " ")}\n${value}\n`;
}
export function exportDXF(entities, opts = {}) {
  const layerManager = opts.layerManager ?? null;
  let out = "";
  out += dxfPair(0, "SECTION");
  out += dxfPair(2, "HEADER");
  out += dxfPair(9, "$ACADVER");
  out += dxfPair(1, "AC1032");
  out += dxfPair(9, "$INSUNITS");
  out += dxfPair(70, opts.insUnits ?? 4);
  out += dxfPair(0, "ENDSEC");
  out += dxfPair(0, "SECTION");
  out += dxfPair(2, "TABLES");
  out += dxfPair(0, "TABLE");
  out += dxfPair(2, "LAYER");
  const layers = layerManager ? layerManager.list() : [{ name: "0", color: 7, linetype: "Continuous" }];
  out += dxfPair(70, layers.length);
  for (const layer of layers) {
    out += dxfPair(0, "LAYER");
    out += dxfPair(2, layer.name);
    out += dxfPair(70, layer.frozen ? 1 : 0);
    out += dxfPair(62, typeof layer.color === "number" ? layer.color : 7);
    out += dxfPair(6, layer.linetype ?? "Continuous");
  }
  out += dxfPair(0, "ENDTAB");
  out += dxfPair(0, "ENDSEC");
  out += dxfPair(0, "SECTION");
  out += dxfPair(2, "ENTITIES");
  const writeCommon = (entity) => {
    let s = dxfPair(8, entity.layer ?? "0");
    if (entity.color !== null && entity.color !== undefined && typeof entity.color === "number") s += dxfPair(62, entity.color);
    if (entity.linetype) s += dxfPair(6, entity.linetype);
    return s;
  };
  for (const entity of entities) {
    if (entity.visible === false && !opts.includeHidden) continue;
    if (entity.type === "line") {
      out += dxfPair(0, "LINE");
      out += writeCommon(entity);
      out += dxfPair(10, n(entity.p1.x)) + dxfPair(20, n(entity.p1.y)) + dxfPair(30, 0);
      out += dxfPair(11, n(entity.p2.x)) + dxfPair(21, n(entity.p2.y)) + dxfPair(31, 0);
    } else if (entity.type === "circle") {
      out += dxfPair(0, "CIRCLE");
      out += writeCommon(entity);
      out += dxfPair(10, n(entity.center.x)) + dxfPair(20, n(entity.center.y)) + dxfPair(30, 0);
      out += dxfPair(40, n(entity.radius));
    } else if (entity.type === "arc") {
      out += dxfPair(0, "ARC");
      out += writeCommon(entity);
      out += dxfPair(10, n(entity.center.x)) + dxfPair(20, n(entity.center.y)) + dxfPair(30, 0);
      out += dxfPair(40, n(entity.radius));
      out += dxfPair(50, n((normalizeAngle(entity.startAngle) * 180) / Math.PI));
      out += dxfPair(51, n((normalizeAngle(entity.endAngle) * 180) / Math.PI));
    } else if (entity.type === "ellipse") {
      out += dxfPair(0, "ELLIPSE");
      out += writeCommon(entity);
      out += dxfPair(10, n(entity.center.x)) + dxfPair(20, n(entity.center.y)) + dxfPair(30, 0);
      out += dxfPair(11, n(entity.rx * Math.cos(entity.rotation))) + dxfPair(21, n(entity.rx * Math.sin(entity.rotation))) + dxfPair(31, 0);
      out += dxfPair(40, n(entity.ry / entity.rx));
      out += dxfPair(41, n(entity.startAngle ?? 0));
      out += dxfPair(42, n(entity.endAngle ?? TAU));
    } else if (entity.type === "polyline" || entity.type === "polygon") {
      out += dxfPair(0, "LWPOLYLINE");
      out += writeCommon(entity);
      out += dxfPair(90, entity.points.length);
      out += dxfPair(70, entity.closed || entity.type === "polygon" ? 1 : 0);
      entity.points.forEach((p, i) => {
        out += dxfPair(10, n(p.x)) + dxfPair(20, n(p.y));
        const bulge = entity.bulges?.[i] ?? 0;
        if (bulge) out += dxfPair(42, n(bulge));
      });
    } else if (entity.type === "spline" || entity.type === "bezier") {
      const pts = entity.type === "bezier" ? entity.points : entity.points;
      out += dxfPair(0, "SPLINE");
      out += writeCommon(entity);
      out += dxfPair(70, entity.closed ? 1 : 0);
      out += dxfPair(71, 3);
      out += dxfPair(72, pts.length + 4);
      out += dxfPair(73, pts.length);
      for (let k = 0; k < pts.length + 4; k++) out += dxfPair(40, k < 4 ? 0 : k > pts.length - 1 ? pts.length - 3 : k - 3);
      for (const p of pts) out += dxfPair(10, n(p.x)) + dxfPair(20, n(p.y)) + dxfPair(30, 0);
    } else if (entity.type === "point") {
      out += dxfPair(0, "POINT");
      out += writeCommon(entity);
      out += dxfPair(10, n(entity.position.x)) + dxfPair(20, n(entity.position.y)) + dxfPair(30, 0);
    } else if (entity.type === "text") {
      out += dxfPair(0, "TEXT");
      out += writeCommon(entity);
      out += dxfPair(10, n(entity.position.x)) + dxfPair(20, n(entity.position.y)) + dxfPair(30, 0);
      out += dxfPair(40, n(entity.height));
      out += dxfPair(1, entity.text);
      out += dxfPair(50, n((entity.rotation * 180) / Math.PI));
    } else if (entity.type === "hatch") {
      out += dxfPair(0, "HATCH");
      out += writeCommon(entity);
      out += dxfPair(2, entity.pattern);
      out += dxfPair(70, entity.pattern === "SOLID" ? 1 : 0);
      out += dxfPair(71, 0);
      out += dxfPair(91, 1 + (entity.holes?.length ?? 0));
      const writeBoundary = (pts) => {
        let s = dxfPair(92, 2);
        s += dxfPair(72, 0);
        s += dxfPair(73, 1);
        s += dxfPair(93, pts.length);
        for (const p of pts) s += dxfPair(10, n(p.x)) + dxfPair(20, n(p.y));
        s += dxfPair(97, 0);
        return s;
      };
      out += writeBoundary(entity.boundary);
      for (const hole of entity.holes ?? []) out += writeBoundary(hole);
      out += dxfPair(75, 0);
      out += dxfPair(76, 1);
      out += dxfPair(52, n(entity.angle ?? 0));
      out += dxfPair(41, n(entity.scale ?? 1));
    } else if (entity.type === "dimension") {
      for (const geom of entity.geometry ?? []) {
        out += exportDXFEntitiesOnly([geom]);
      }
    }
  }
  out += dxfPair(0, "ENDSEC");
  out += dxfPair(0, "EOF");
  return out;
}
function exportDXFEntitiesOnly(entities) {
  const full = exportDXF(entities);
  const start = full.indexOf("ENTITIES");
  const end = full.lastIndexOf("ENDSEC");
  const segment = full.slice(start, end);
  const firstNewline = segment.indexOf("\n", segment.indexOf("ENTITIES"));
  return segment.slice(firstNewline + 1);
}
export function parseDXFPairs(text) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push({ code, value: lines[i + 1].trim() });
  }
  return pairs;
}
export function importDXF(text) {
  const pairs = parseDXFPairs(text);
  const entities = [];
  const layers = [];
  let section = null;
  let i = 0;
  const readEntityData = (startIndex) => {
    const data = [];
    let j = startIndex;
    while (j < pairs.length && pairs[j].code !== 0) {
      data.push(pairs[j]);
      j += 1;
    }
    return { data, next: j };
  };
  const getAll = (data, code) => data.filter((p) => p.code === code).map((p) => p.value);
  const getNum = (data, code, fallback = 0) => {
    const found = data.find((p) => p.code === code);
    return found ? parseFloat(found.value) : fallback;
  };
  const getStr = (data, code, fallback = "") => {
    const found = data.find((p) => p.code === code);
    return found ? found.value : fallback;
  };
  while (i < pairs.length) {
    const pair = pairs[i];
    if (pair.code === 0 && pair.value === "SECTION") {
      section = pairs[i + 1]?.value ?? null;
      i += 2;
      continue;
    }
    if (pair.code === 0 && pair.value === "ENDSEC") {
      section = null;
      i += 1;
      continue;
    }
    if (pair.code === 0 && pair.value === "LAYER" && section === "TABLES") {
      const { data, next } = readEntityData(i + 1);
      layers.push({
        name: getStr(data, 2, "0"),
        color: Math.abs(getNum(data, 62, 7)),
        linetype: getStr(data, 6, "Continuous"),
        frozen: (getNum(data, 70, 0) & 1) === 1,
      });
      i = next;
      continue;
    }
    if (pair.code === 0 && section === "ENTITIES") {
      const type = pair.value;
      const { data, next } = readEntityData(i + 1);
      const layer = getStr(data, 8, "0");
      const opts = { layer };
      try {
        if (type === "LINE") {
          entities.push(createLine({ x: getNum(data, 10), y: getNum(data, 20) }, { x: getNum(data, 11), y: getNum(data, 21) }, opts));
        } else if (type === "CIRCLE") {
          entities.push(createCircle({ x: getNum(data, 10), y: getNum(data, 20) }, getNum(data, 40), opts));
        } else if (type === "ARC") {
          entities.push(createArc(
            { x: getNum(data, 10), y: getNum(data, 20) },
            getNum(data, 40),
            (getNum(data, 50) * Math.PI) / 180,
            (getNum(data, 51) * Math.PI) / 180,
            opts,
          ));
        } else if (type === "ELLIPSE") {
          const majorX = getNum(data, 11);
          const majorY = getNum(data, 21);
          const rx = Math.hypot(majorX, majorY);
          const ratio = getNum(data, 40, 1);
          entities.push(createEllipse(
            { x: getNum(data, 10), y: getNum(data, 20) },
            rx,
            rx * ratio,
            Math.atan2(majorY, majorX),
            { ...opts, startAngle: getNum(data, 41, 0), endAngle: getNum(data, 42, TAU) },
          ));
        } else if (type === "LWPOLYLINE" || type === "POLYLINE") {
          const xs = getAll(data, 10).map(parseFloat);
          const ys = getAll(data, 20).map(parseFloat);
          const pts = xs.map((x, k) => ({ x, y: ys[k] ?? 0 }));
          const closed = (getNum(data, 70, 0) & 1) === 1;
          if (pts.length >= 3 && closed) entities.push(createPolygon(pts, opts));
          else if (pts.length >= 2) entities.push(createPolyline(pts, { ...opts, closed }));
        } else if (type === "POINT") {
          entities.push(createPoint({ x: getNum(data, 10), y: getNum(data, 20) }, opts));
        } else if (type === "TEXT" || type === "MTEXT") {
          entities.push(createText(
            { x: getNum(data, 10), y: getNum(data, 20) },
            getStr(data, 1, "text"),
            { ...opts, height: getNum(data, 40, 2.5), rotation: (getNum(data, 50, 0) * Math.PI) / 180 },
          ));
        } else if (type === "SPLINE") {
          const xs = getAll(data, 10).map(parseFloat);
          const ys = getAll(data, 20).map(parseFloat);
          const pts = xs.map((x, k) => ({ x, y: ys[k] ?? 0 }));
          if (pts.length >= 2) entities.push(createSpline(pts, { ...opts, closed: (getNum(data, 70, 0) & 1) === 1 }));
        }
      } catch {
        // skip malformed entity, keep importing the rest
      }
      i = next;
      continue;
    }
    i += 1;
  }
  return { entities, layers };
}
export function exportJSON(documentData) {
  return JSON.stringify(documentData, null, 2);
}
export function importJSON(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.entities)) throw new TypeError("invalid CAD JSON: entities array missing");
  return data;
}
