import { requireFinite, requirePositive, requireArray, requireObject, clamp } from "./core.mjs";
export function escapeCsvField(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const text = String(value);
  if (text.includes(",") || text.includes('"') || text.includes("\n")) {
    return '"' + text.replaceAll('"', '""') + '"';
  }
  return text;
}
export function rowsToCsv(rows, columns = null) {
  requireArray(rows, "rows", 0);
  if (rows.length === 0) {
    return columns === null ? "" : columns.join(",") + "\n";
  }
  const cols = columns ?? Object.keys(rows[0]);
  const lines = [];
  lines.push(cols.map(escapeCsvField).join(","));
  for (const row of rows) {
    const fields = cols.map((col) => escapeCsvField(row[col]));
    lines.push(fields.join(","));
  }
  return lines.join("\n") + "\n";
}
export function profileToCsv(profile) {
  requireArray(profile, "profile", 1);
  return rowsToCsv(profile, ["depth", "totalStress", "porePressure", "effectiveStress"]);
}
export function settlementCurveToCsv(curve) {
  requireArray(curve, "curve", 1);
  return rowsToCsv(curve.map((row) => ({ time: row.time, degree: row.degree, settlement: row.settlement })), ["time", "degree", "settlement"]);
}
export function catalogToCsv(soils) {
  requireArray(soils, "soils", 1);
  const columns = ["id", "name", "uscs", "aashto", "unitWeight", "phiDeg", "cohesion", "cu", "elasticModulus", "permeability", "cc", "cvM2PerYear"];
  return rowsToCsv(soils, columns);
}
export function toJson(data, indent = 2) {
  return JSON.stringify(data, null, indent) + "\n";
}
export function analysisReportJson(report) {
  requireObject(report, "report");
  const payload = {
    generatedBy: "cad10 geotech",
    version: "run19",
    title: report.title ?? "Geotechnical analysis",
    inputs: report.inputs ?? {},
    results: report.results ?? {},
    checks: report.checks ?? [],
  };
  return toJson(payload);
}
export function escapeXml(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
export function svgDocument(input) {
  requireObject(input, "input");
  const width = requirePositive(input.width ?? 640, "width");
  const height = requirePositive(input.height ?? 420, "height");
  const title = escapeXml(input.title ?? "cad10 chart");
  const body = input.body ?? "";
  const lines = [];
  lines.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">');
  lines.push("<title>" + title + "</title>");
  lines.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="#ffffff"/>');
  lines.push('<text x="' + width / 2 + '" y="24" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#222222">' + title + "</text>");
  lines.push(body);
  lines.push("</svg>");
  return lines.join("\n") + "\n";
}
export function scaleLinear(domainMin, domainMax, rangeMin, rangeMax) {
  requireFinite(domainMin, "domainMin");
  requireFinite(domainMax, "domainMax");
  requireFinite(rangeMin, "rangeMin");
  requireFinite(rangeMax, "rangeMax");
  if (domainMax === domainMin) {
    throw new RangeError("domain must have width");
  }
  return (value) => rangeMin + (value - domainMin) * (rangeMax - rangeMin) / (domainMax - domainMin);
}
export function axisTicks(min, max, count = 5) {
  requireFinite(min, "min");
  requireFinite(max, "max");
  const ticks = [];
  const n = Math.max(2, Math.floor(count));
  for (let i = 0; i < n; i++) {
    ticks.push(min + (max - min) * i / (n - 1));
  }
  return ticks;
}
export function lineChartSvg(input) {
  requireObject(input, "input");
  const points = requireArray(input.points, "points", 2);
  const width = input.width ?? 640;
  const height = input.height ?? 420;
  const margin = { left: 64, right: 24, top: 44, bottom: 52 };
  const xs = points.map((p) => requireFinite(p.x, "point.x"));
  const ys = points.map((p) => requireFinite(p.y, "point.y"));
  const xMin = input.xMin ?? Math.min(...xs);
  const xMax = input.xMax ?? Math.max(...xs);
  const yMin = input.yMin ?? Math.min(0, Math.min(...ys));
  const yMax = input.yMax ?? Math.max(...ys) * 1.05;
  const xScale = scaleLinear(xMin, xMax === xMin ? xMin + 1 : xMax, margin.left, width - margin.right);
  const yScale = scaleLinear(yMin, yMax === yMin ? yMin + 1 : yMax, height - margin.bottom, margin.top);
  const parts = [];
  parts.push('<line x1="' + margin.left + '" y1="' + (height - margin.bottom) + '" x2="' + (width - margin.right) + '" y2="' + (height - margin.bottom) + '" stroke="#333333"/>');
  parts.push('<line x1="' + margin.left + '" y1="' + margin.top + '" x2="' + margin.left + '" y2="' + (height - margin.bottom) + '" stroke="#333333"/>');
  for (const tick of axisTicks(xMin, xMax, 6)) {
    const x = xScale(tick);
    parts.push('<line x1="' + x + '" y1="' + (height - margin.bottom) + '" x2="' + x + '" y2="' + (height - margin.bottom + 5) + '" stroke="#333333"/>');
    parts.push('<text x="' + x + '" y="' + (height - margin.bottom + 20) + '" text-anchor="middle" font-family="sans-serif" font-size="11">' + tick.toFixed(2) + "</text>");
  }
  for (const tick of axisTicks(yMin, yMax, 6)) {
    const y = yScale(tick);
    parts.push('<line x1="' + (margin.left - 5) + '" y1="' + y + '" x2="' + margin.left + '" y2="' + y + '" stroke="#333333"/>');
    parts.push('<text x="' + (margin.left - 8) + '" y="' + (y + 4) + '" text-anchor="end" font-family="sans-serif" font-size="11">' + tick.toFixed(2) + "</text>");
    parts.push('<line x1="' + margin.left + '" y1="' + y + '" x2="' + (width - margin.right) + '" y2="' + y + '" stroke="#e5e5e5"/>');
  }
  const polyline = points.map((p) => xScale(p.x).toFixed(2) + "," + yScale(p.y).toFixed(2)).join(" ");
  parts.push('<polyline fill="none" stroke="' + (input.color ?? "#2563eb") + '" stroke-width="2.5" points="' + polyline + '"/>');
  for (const point of points) {
    parts.push('<circle cx="' + xScale(point.x).toFixed(2) + '" cy="' + yScale(point.y).toFixed(2) + '" r="3" fill="' + (input.color ?? "#2563eb") + '"/>');
  }
  parts.push('<text x="' + width / 2 + '" y="' + (height - 10) + '" text-anchor="middle" font-family="sans-serif" font-size="13">' + escapeXml(input.xLabel ?? "x") + "</text>");
  parts.push('<text x="18" y="' + height / 2 + '" text-anchor="middle" font-family="sans-serif" font-size="13" transform="rotate(-90 18 ' + height / 2 + ')">' + escapeXml(input.yLabel ?? "y") + "</text>");
  return svgDocument({ width, height, title: input.title ?? "Line chart", body: parts.join("\n") });
}
export function pressureDiagramSvg(input) {
  requireObject(input, "input");
  const layers = requireArray(input.layers, "layers", 1);
  const points = [];
  for (const layer of layers) {
    points.push({ x: layer.pressureTop, y: -layer.topDepth });
    points.push({ x: layer.pressureBottom, y: -layer.bottomDepth });
  }
  return lineChartSvg({ points, title: input.title ?? "Earth pressure diagram", xLabel: "pressure kPa", yLabel: "elevation m", color: "#b45309", width: input.width, height: input.height });
}
export function settlementTimeSvg(curve, options = {}) {
  requireArray(curve, "curve", 2);
  const points = curve.map((row) => ({ x: row.time, y: row.settlement * 1000 }));
  return lineChartSvg({ points, title: options.title ?? "Consolidation settlement vs time", xLabel: "time", yLabel: "settlement mm", color: "#047857", width: options.width, height: options.height });
}
export function proctorCurveSvg(input) {
  requireObject(input, "input");
  const points = requireArray(input.points, "points", 2).map((p) => ({ x: p.waterContent * 100, y: p.dryUnitWeight }));
  const svg = lineChartSvg({ points, title: input.title ?? "Proctor compaction curve", xLabel: "water content %", yLabel: "dry unit weight kN/m3", color: "#7c3aed", width: input.width, height: input.height });
  return svg;
}
export function gradationCurveSvg(sieveData, options = {}) {
  requireArray(sieveData, "sieveData", 2);
  const points = sieveData.map((row) => ({ x: Math.log10(requirePositive(row.sizeMm, "sizeMm")), y: row.percentPassing }));
  points.sort((a, b) => a.x - b.x);
  return lineChartSvg({ points, title: options.title ?? "Gradation curve log10 size", xLabel: "log10 particle size mm", yLabel: "percent passing", color: "#0f766e", yMin: 0, yMax: 100, width: options.width, height: options.height });
}
export function mohrCircleSvg(input) {
  requireObject(input, "input");
  const center = requireFinite(input.center, "center");
  const radius = requirePositive(input.radius, "radius");
  const width = input.width ?? 640;
  const height = input.height ?? 420;
  const margin = 60;
  const xMin = Math.min(0, center - radius * 1.2);
  const xMax = center + radius * 1.2;
  const yMax = radius * 1.3;
  const xScale = scaleLinear(xMin, xMax, margin, width - margin);
  const yScale = scaleLinear(0, yMax, height - margin, margin);
  const cx = xScale(center);
  const cy = yScale(0);
  const rx = Math.abs(xScale(center + radius) - cx);
  const ry = Math.abs(yScale(radius) - cy);
  const phi = input.phiDeg ?? 0;
  const cohesion = input.cohesion ?? 0;
  const x1 = xScale(0);
  const y1 = yScale(cohesion);
  const x2 = xScale(xMax);
  const y2 = yScale(cohesion + xMax * Math.tan(phi * Math.PI / 180));
  const parts = [];
  parts.push('<line x1="' + margin + '" y1="' + cy + '" x2="' + (width - margin) + '" y2="' + cy + '" stroke="#333333"/>');
  parts.push('<line x1="' + xScale(0) + '" y1="' + margin + '" x2="' + xScale(0) + '" y2="' + cy + '" stroke="#333333"/>');
  parts.push('<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="none" stroke="#2563eb" stroke-width="2.5"/>');
  parts.push('<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + Math.max(margin, y2) + '" stroke="#dc2626" stroke-width="2"/>');
  parts.push('<circle cx="' + cx + '" cy="' + cy + '" r="4" fill="#2563eb"/>');
  parts.push('<text x="' + width / 2 + '" y="' + (height - 14) + '" text-anchor="middle" font-family="sans-serif" font-size="13">normal effective stress kPa</text>');
  parts.push('<text x="18" y="' + height / 2 + '" text-anchor="middle" font-family="sans-serif" font-size="13" transform="rotate(-90 18 ' + height / 2 + ')">shear stress kPa</text>');
  return svgDocument({ width, height, title: input.title ?? "Mohr circle and failure envelope", body: parts.join("\n") });
}
export function slopeSectionSvg(input) {
  requireObject(input, "input");
  const geometry = input.geometry;
  requireObject(geometry, "geometry");
  const width = input.width ?? 720;
  const height = input.height ?? 440;
  const margin = 50;
  const points = geometry.points;
  const xMin = Math.min(...points.map((p) => p.x), input.centerX !== undefined ? input.centerX - input.radius : Infinity);
  const xMax = Math.max(...points.map((p) => p.x));
  const yMin = -0.3 * geometry.height;
  const yMax = geometry.height * 1.35;
  const xScale = scaleLinear(xMin, xMax, margin, width - margin);
  const yScale = scaleLinear(yMin, yMax, height - margin, margin);
  const parts = [];
  const ground = points.map((p) => xScale(p.x).toFixed(2) + "," + yScale(p.y).toFixed(2)).join(" ");
  parts.push('<polyline fill="none" stroke="#92400e" stroke-width="3" points="' + ground + '"/>');
  if (input.slices) {
    for (const slice of input.slices) {
      const x = xScale(slice.x);
      parts.push('<line x1="' + x + '" y1="' + yScale(slice.topY) + '" x2="' + x + '" y2="' + yScale(slice.baseY) + '" stroke="#9ca3af" stroke-width="1"/>');
    }
    const arc = input.slices.map((slice) => xScale(slice.x).toFixed(2) + "," + yScale(slice.baseY).toFixed(2)).join(" ");
    parts.push('<polyline fill="none" stroke="#dc2626" stroke-width="2.5" points="' + arc + '"/>');
  }
  if (input.centerX !== undefined) {
    parts.push('<circle cx="' + xScale(input.centerX) + '" cy="' + yScale(input.centerY) + '" r="5" fill="#2563eb"/>');
  }
  if (input.factorOfSafety !== undefined) {
    parts.push('<text x="' + (width - margin) + '" y="52" text-anchor="end" font-family="sans-serif" font-size="15">FS = ' + Number(input.factorOfSafety).toFixed(3) + "</text>");
  }
  parts.push('<text x="' + width / 2 + '" y="' + (height - 12) + '" text-anchor="middle" font-family="sans-serif" font-size="13">distance m</text>');
  return svgDocument({ width, height, title: input.title ?? "Slope cross section", body: parts.join("\n") });
}
export function flowNetSvg(input) {
  requireObject(input, "input");
  const solution = input.solution;
  requireObject(solution, "solution");
  const width = input.width ?? 720;
  const height = input.height ?? 420;
  const margin = 40;
  const cellW = (width - 2 * margin) / (solution.nx - 1);
  const cellH = (height - 2 * margin) / (solution.ny - 1);
  const minHead = Math.min(...solution.grid.flat());
  const maxHead = Math.max(...solution.grid.flat());
  const parts = [];
  for (let j = 0; j < solution.ny - 1; j++) {
    for (let i = 0; i < solution.nx - 1; i++) {
      const head = solution.grid[j][i];
      const frac = maxHead === minHead ? 0.5 : (head - minHead) / (maxHead - minHead);
      const blue = Math.round(80 + frac * 160);
      const red = Math.round(240 - frac * 180);
      parts.push('<rect x="' + (margin + i * cellW) + '" y="' + (margin + j * cellH) + '" width="' + (cellW + 1) + '" height="' + (cellH + 1) + '" fill="rgb(' + red + ",220," + blue + ')"/>');
    }
  }
  parts.push('<rect x="' + margin + '" y="' + margin + '" width="' + (width - 2 * margin) + '" height="' + (height - 2 * margin) + '" fill="none" stroke="#333333"/>');
  parts.push('<text x="' + margin + '" y="' + (height - 12) + '" font-family="sans-serif" font-size="12">downstream head ' + minHead.toFixed(2) + "</text>");
  parts.push('<text x="' + (width - margin) + '" y="' + (height - 12) + '" text-anchor="end" font-family="sans-serif" font-size="12">upstream head ' + maxHead.toFixed(2) + "</text>");
  return svgDocument({ width, height, title: input.title ?? "Flow net lite head field", body: parts.join("\n") });
}
export function barChartSvg(input) {
  requireObject(input, "input");
  const bars = requireArray(input.bars, "bars", 1);
  const width = input.width ?? 640;
  const height = input.height ?? 420;
  const margin = { left: 64, right: 24, top: 44, bottom: 64 };
  const maxValue = Math.max(...bars.map((bar) => requireFinite(bar.value, "bar.value")), 0);
  const yScale = scaleLinear(0, maxValue === 0 ? 1 : maxValue * 1.1, height - margin.bottom, margin.top);
  const slot = (width - margin.left - margin.right) / bars.length;
  const parts = [];
  parts.push('<line x1="' + margin.left + '" y1="' + (height - margin.bottom) + '" x2="' + (width - margin.right) + '" y2="' + (height - margin.bottom) + '" stroke="#333333"/>');
  bars.forEach((bar, index) => {
    const x = margin.left + index * slot + slot * 0.18;
    const barWidth = slot * 0.64;
    const y = yScale(Math.max(0, bar.value));
    const barHeight = height - margin.bottom - y;
    parts.push('<rect x="' + x + '" y="' + y + '" width="' + barWidth + '" height="' + barHeight + '" fill="' + (bar.color ?? "#2563eb") + '"/>');
    parts.push('<text x="' + (x + barWidth / 2) + '" y="' + (y - 6) + '" text-anchor="middle" font-family="sans-serif" font-size="11">' + bar.value.toFixed(1) + "</text>");
    parts.push('<text x="' + (x + barWidth / 2) + '" y="' + (height - margin.bottom + 18) + '" text-anchor="middle" font-family="sans-serif" font-size="11">' + escapeXml(bar.label) + "</text>");
  });
  return svgDocument({ width, height, title: input.title ?? "Bar chart", body: parts.join("\n") });
}
export function markdownTable(rows, columns = null) {
  requireArray(rows, "rows", 0);
  if (rows.length === 0) {
    return "";
  }
  const cols = columns ?? Object.keys(rows[0]);
  const lines = [];
  lines.push("| " + cols.join(" | ") + " |");
  lines.push("| " + cols.map(() => "---").join(" | ") + " |");
  for (const row of rows) {
    lines.push("| " + cols.map((col) => String(row[col] ?? "")).join(" | ") + " |");
  }
  return lines.join("\n") + "\n";
}
export function summaryReportMarkdown(input) {
  requireObject(input, "input");
  const lines = [];
  lines.push("# " + (input.title ?? "Geotechnical summary"));
  lines.push("");
  if (input.description) {
    lines.push(input.description);
    lines.push("");
  }
  if (input.rows) {
    lines.push(markdownTable(input.rows, input.columns));
  }
  if (input.checks) {
    lines.push("## Checks");
    for (const check of input.checks) {
      lines.push("- " + check.name + ": " + (check.passes ? "PASS" : "FAIL") + " (" + check.value + " vs " + check.limit + ")");
    }
    lines.push("");
  }
  return lines.join("\n");
}
export function clampSvgCoordinate(value, max) {
  return clamp(requireFinite(value, "value"), 0, requirePositive(max, "max"));
}
