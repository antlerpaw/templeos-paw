import { HydraulicsError, formatNumber } from "./core.mjs";

function csvEscape(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}
export function toCsv(rows, columns = null) {
  if (!Array.isArray(rows)) throw new HydraulicsError("rows must be an array", "VALIDATION");
  if (rows.length === 0) return columns ? `${columns.join(",")}\n` : "";
  const cols = columns ?? Object.keys(rows[0]);
  const lines = [cols.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(cols.map((col) => {
      const value = row[col];
      return csvEscape(typeof value === "number" ? formatNumber(value, 8) : value);
    }).join(","));
  }
  return `${lines.join("\n")}\n`;
}
export function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length === 0) return [];
  const splitLine = (line) => {
    const cells = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        cells.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells;
  };
  const headers = splitLine(lines[0]);
  return lines.slice(1).filter((l) => l.length > 0).map((line) => {
    const cells = splitLine(line);
    const row = {};
    headers.forEach((header, i) => {
      const raw = cells[i] ?? "";
      const numeric = Number(raw);
      row[header] = raw !== "" && Number.isFinite(numeric) ? numeric : raw;
    });
    return row;
  });
}
export function networkToCsv(result) {
  const nodeCsv = toCsv(result.nodes, ["id", "elevation", "demand", "head", "pressureHead", "pressurePa"]);
  const pipeCsv = toCsv(result.pipes, ["id", "from", "to", "flow", "velocity", "headLoss", "reynolds", "frictionFactor"]);
  return { nodes: nodeCsv, pipes: pipeCsv };
}
export function toJson(data, pretty = true) {
  return JSON.stringify(data, (key, value) => {
    if (typeof value === "function") return undefined;
    if (typeof value === "number" && !Number.isFinite(value)) return String(value);
    return value;
  }, pretty ? 2 : 0);
}
export function fromJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new HydraulicsError(`invalid JSON: ${error.message}`, "VALIDATION");
  }
}
function svgEscape(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function scaleLinear(domainMin, domainMax, rangeMin, rangeMax) {
  const span = domainMax - domainMin || 1;
  return (value) => rangeMin + ((value - domainMin) / span) * (rangeMax - rangeMin);
}
export function svgLineChart({ series, width = 800, height = 450, title = "", xLabel = "", yLabel = "", colors = ["#2563eb", "#dc2626", "#059669", "#d97706"] }) {
  if (!Array.isArray(series) || series.length === 0) throw new HydraulicsError("series required", "VALIDATION");
  const margin = { left: 70, right: 20, top: 40, bottom: 55 };
  const allPoints = series.flatMap((s) => s.points);
  const xMin = Math.min(...allPoints.map((p) => p.x));
  const xMax = Math.max(...allPoints.map((p) => p.x));
  const yMin = Math.min(...allPoints.map((p) => p.y));
  const yMax = Math.max(...allPoints.map((p) => p.y));
  const yPad = (yMax - yMin || 1) * 0.08;
  const xScale = scaleLinear(xMin, xMax, margin.left, width - margin.right);
  const yScale = scaleLinear(yMin - yPad, yMax + yPad, height - margin.bottom, margin.top);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="white"/>`);
  if (title) parts.push(`<text x="${width / 2}" y="24" text-anchor="middle" font-size="16" font-family="sans-serif">${svgEscape(title)}</text>`);
  for (let i = 0; i <= 5; i++) {
    const xValue = xMin + ((xMax - xMin) * i) / 5;
    const yValue = yMin - yPad + (((yMax + yPad) - (yMin - yPad)) * i) / 5;
    const x = xScale(xValue);
    const y = yScale(yValue);
    parts.push(`<line x1="${x}" y1="${margin.top}" x2="${x}" y2="${height - margin.bottom}" stroke="#e5e7eb"/>`);
    parts.push(`<line x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}" stroke="#e5e7eb"/>`);
    parts.push(`<text x="${x}" y="${height - margin.bottom + 18}" text-anchor="middle" font-size="11" font-family="sans-serif">${formatNumber(xValue, 4)}</text>`);
    parts.push(`<text x="${margin.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" font-family="sans-serif">${formatNumber(yValue, 4)}</text>`);
  }
  parts.push(`<rect x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${height - margin.top - margin.bottom}" fill="none" stroke="#374151"/>`);
  series.forEach((s, index) => {
    const color = s.color ?? colors[index % colors.length];
    const pointsAttr = s.points.map((p) => `${xScale(p.x).toFixed(2)},${yScale(p.y).toFixed(2)}`).join(" ");
    parts.push(`<polyline points="${pointsAttr}" fill="none" stroke="${color}" stroke-width="2"/>`);
    if (s.label) {
      parts.push(`<text x="${margin.left + 10 + index * 160}" y="${margin.top + 16}" font-size="12" fill="${color}" font-family="sans-serif">${svgEscape(s.label)}</text>`);
    }
    if (s.markers) {
      for (const p of s.points) {
        parts.push(`<circle cx="${xScale(p.x).toFixed(2)}" cy="${yScale(p.y).toFixed(2)}" r="3" fill="${color}"/>`);
      }
    }
  });
  if (xLabel) parts.push(`<text x="${width / 2}" y="${height - 8}" text-anchor="middle" font-size="13" font-family="sans-serif">${svgEscape(xLabel)}</text>`);
  if (yLabel) parts.push(`<text x="18" y="${height / 2}" text-anchor="middle" font-size="13" font-family="sans-serif" transform="rotate(-90 18 ${height / 2})">${svgEscape(yLabel)}</text>`);
  parts.push("</svg>");
  return parts.join("\n");
}
export function svgPumpCurve(pumpCurve, systemCurve, options = {}) {
  const maxFlow = options.maxFlow ?? 0.1;
  const steps = options.steps ?? 50;
  const pumpPoints = [];
  const systemPoints = [];
  for (let i = 0; i <= steps; i++) {
    const flow = (maxFlow * i) / steps;
    pumpPoints.push({ x: flow, y: pumpCurve.headAt(flow) });
    if (systemCurve) systemPoints.push({ x: flow, y: systemCurve.headAt(flow) });
  }
  const series = [{ label: "pump", points: pumpPoints }];
  if (systemCurve) series.push({ label: "system", points: systemPoints });
  return svgLineChart({
    series,
    title: options.title ?? "Pump and system curves",
    xLabel: "Flow [m3/s]",
    yLabel: "Head [m]",
    width: options.width,
    height: options.height,
  });
}
export function svgProfile(profilePoints, options = {}) {
  const ground = profilePoints.map((p) => ({ x: p.chainage, y: p.elevation }));
  const hgl = profilePoints.map((p) => ({ x: p.chainage, y: p.hydraulicGradeLine ?? p.waterSurface }));
  return svgLineChart({
    series: [
      { label: "ground/bed", points: ground, color: "#92400e" },
      { label: "HGL", points: hgl, color: "#2563eb" },
    ],
    title: options.title ?? "Longitudinal profile",
    xLabel: "Chainage [m]",
    yLabel: "Elevation [m]",
    width: options.width,
    height: options.height,
  });
}
export function svgChannelSection(section, depth, options = {}) {
  const width = options.width ?? 600;
  const height = options.height ?? 350;
  const margin = 50;
  let topWidth;
  let bottomWidth;
  if (section.type === "rectangular") {
    topWidth = section.width;
    bottomWidth = section.width;
  } else if (section.type === "trapezoidal" || section.type === "triangular") {
    bottomWidth = section.bottomWidth ?? 0;
    topWidth = bottomWidth + 2 * section.sideSlope * depth;
  } else if (section.type === "circular") {
    topWidth = section.diameter;
    bottomWidth = section.diameter;
  } else {
    throw new HydraulicsError(`svgChannelSection unsupported for ${section.type}`, "VALIDATION");
  }
  const xScale = scaleLinear(-topWidth / 2 - 0.5, topWidth / 2 + 0.5, margin, width - margin);
  const yScale = scaleLinear(-0.3, depth * 1.3 + 0.3, height - margin, margin);
  const bl = xScale(-bottomWidth / 2);
  const br = xScale(bottomWidth / 2);
  const tl = xScale(-topWidth / 2);
  const tr = xScale(topWidth / 2);
  const yBed = yScale(0);
  const yWater = yScale(depth);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="white"/>`);
  parts.push(`<polygon points="${tl},${yWater} ${bl},${yBed} ${br},${yBed} ${tr},${yWater}" fill="#bfdbfe" stroke="#2563eb"/>`);
  parts.push(`<polyline points="${tl - 20},${yWater} ${tl},${yWater} ${bl},${yBed} ${br},${yBed} ${tr},${yWater} ${tr + 20},${yWater}" fill="none" stroke="#374151" stroke-width="2"/>`);
  parts.push(`<text x="${width / 2}" y="28" text-anchor="middle" font-size="15" font-family="sans-serif">${svgEscape(options.title ?? "Channel cross-section")}</text>`);
  parts.push(`<text x="${width / 2}" y="${height - 14}" text-anchor="middle" font-size="12" font-family="sans-serif">depth ${formatNumber(depth, 3)} m, top width ${formatNumber(topWidth, 3)} m</text>`);
  parts.push("</svg>");
  return parts.join("\n");
}
export function svgNetwork(network, result, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const positioned = network.nodes.map((node, i) => ({
    ...node,
    x: node.x ?? 100 + (i % 5) * 150,
    y: node.y ?? 100 + Math.floor(i / 5) * 150,
  }));
  const byId = new Map(positioned.map((n) => [n.id, n]));
  const resultById = new Map(result.nodes.map((n) => [n.id, n]));
  const pipeResultById = new Map(result.pipes.map((p) => [p.id, p]));
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="white"/>`);
  parts.push(`<text x="${width / 2}" y="28" text-anchor="middle" font-size="16" font-family="sans-serif">${svgEscape(options.title ?? "Pipe network")}</text>`);
  for (const pipe of network.pipes) {
    const a = byId.get(pipe.from);
    const b = byId.get(pipe.to);
    const flow = pipeResultById.get(pipe.id)?.flow ?? 0;
    const strokeWidth = 1 + Math.min(6, Math.abs(flow) * 40);
    const color = flow >= 0 ? "#2563eb" : "#dc2626";
    parts.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${color}" stroke-width="${strokeWidth.toFixed(2)}"/>`);
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    parts.push(`<text x="${midX}" y="${midY - 4}" text-anchor="middle" font-size="10" font-family="sans-serif">${svgEscape(pipe.id)} ${formatNumber(flow, 4)}</text>`);
  }
  for (const node of positioned) {
    const nodeResult = resultById.get(node.id);
    const isReservoir = node.fixedHead !== undefined;
    const fill = isReservoir ? "#059669" : nodeResult?.negativePressure ? "#dc2626" : "#f59e0b";
    parts.push(`<circle cx="${node.x}" cy="${node.y}" r="12" fill="${fill}" stroke="#111827"/>`);
    parts.push(`<text x="${node.x}" y="${node.y + 4}" text-anchor="middle" font-size="10" fill="white" font-family="sans-serif">${svgEscape(node.id)}</text>`);
    if (nodeResult) {
      parts.push(`<text x="${node.x}" y="${node.y + 28}" text-anchor="middle" font-size="10" font-family="sans-serif">H=${formatNumber(nodeResult.head, 2)} p=${formatNumber(nodeResult.pressureHead, 2)}m</text>`);
    }
  }
  parts.push("</svg>");
  return parts.join("\n");
}
export function markdownTable(rows, columns = null) {
  if (!rows.length) return "";
  const cols = columns ?? Object.keys(rows[0]);
  const header = `| ${cols.join(" | ")} |`;
  const separator = `| ${cols.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${cols.map((col) => {
    const value = row[col];
    return typeof value === "number" ? formatNumber(value, 5) : String(value ?? "");
  }).join(" | ")} |`);
  return [header, separator, ...body].join("\n");
}
export function networkReportMarkdown(network, result, title = "Hydraulic network report") {
  const lines = [];
  lines.push(`# ${title}`);
  lines.push("");
  lines.push(`Method: ${result.diagnostics.method}, iterations: ${result.diagnostics.iterations}, converged: ${result.diagnostics.converged}`);
  lines.push(`Max continuity residual: ${formatNumber(result.diagnostics.maxContinuityResidual, 10)} m3/s`);
  lines.push("");
  lines.push("## Nodes");
  lines.push(markdownTable(result.nodes, ["id", "elevation", "demand", "head", "pressureHead"]));
  lines.push("");
  lines.push("## Pipes");
  lines.push(markdownTable(result.pipes, ["id", "from", "to", "flow", "velocity", "headLoss", "regime"]));
  if (result.warnings.length) {
    lines.push("");
    lines.push("## Warnings");
    for (const warning of result.warnings) lines.push(`- ${warning}`);
  }
  void network;
  return `${lines.join("\n")}\n`;
}
export function epanetInpExport(network, title = "cad11 export") {
  const lines = [];
  lines.push("[TITLE]");
  lines.push(title);
  lines.push("");
  lines.push("[JUNCTIONS]");
  for (const node of network.nodes) {
    if (node.fixedHead === undefined) {
      lines.push(`${node.id}\t${node.elevation ?? 0}\t${(node.demand ?? 0) * 1000}`);
    }
  }
  lines.push("");
  lines.push("[RESERVOIRS]");
  for (const node of network.nodes) {
    if (node.fixedHead !== undefined) lines.push(`${node.id}\t${node.fixedHead}`);
  }
  lines.push("");
  lines.push("[PIPES]");
  for (const pipe of network.pipes) {
    const roughnessMm = (pipe.roughness ?? 0.000045) * 1000;
    lines.push(`${pipe.id}\t${pipe.from}\t${pipe.to}\t${pipe.length}\t${pipe.diameter * 1000}\t${roughnessMm}\t${pipe.minorK ?? 0}\tOPEN`);
  }
  lines.push("");
  lines.push("[OPTIONS]");
  lines.push("UNITS\tLPS");
  lines.push("HEADLOSS\tD-W");
  lines.push("");
  lines.push("[END]");
  return `${lines.join("\n")}\n`;
}
export function geoJsonNetwork(network, result = null) {
  const byId = new Map(network.nodes.map((n) => [n.id, n]));
  const features = [];
  for (const node of network.nodes) {
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [node.x ?? 0, node.y ?? 0] },
      properties: { id: node.id, elevation: node.elevation ?? 0, demand: node.demand ?? 0 },
    });
  }
  for (const pipe of network.pipes) {
    const a = byId.get(pipe.from);
    const b = byId.get(pipe.to);
    const pipeResult = result?.pipes.find((p) => p.id === pipe.id);
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: [[a.x ?? 0, a.y ?? 0], [b.x ?? 0, b.y ?? 0]] },
      properties: {
        id: pipe.id,
        diameter: pipe.diameter,
        length: pipe.length,
        flow: pipeResult ? pipeResult.flow : null,
        velocity: pipeResult ? pipeResult.velocity : null,
      },
    });
  }
  return { type: "FeatureCollection", features };
}
