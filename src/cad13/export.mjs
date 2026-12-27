import { assertArray, assertFinite } from "./constants.mjs";
import { psychrometricChartPoints, saturationHumidityRatio } from "./psychro.mjs";
function csvEscape(value) {
  const text = String(value ?? "");
  if (text.includes(",") || text.includes('"') || text.includes("\n")) {
    return '"' + text.replaceAll('"', '""') + '"';
  }
  return text;
}
export function rowsToCsv(rows, columns = null) {
  assertArray("rows", rows);
  if (rows.length === 0) return columns === null ? "" : columns.join(",");
  const cols = columns ?? Object.keys(rows[0]);
  const lines = [cols.map(csvEscape).join(",")];
  for (const row of rows) lines.push(cols.map((col) => csvEscape(row[col])).join(","));
  return lines.join("\n");
}
export function parseCsv(text) {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  const lines = text.trim().split("\n");
  if (lines.length === 0 || lines[0] === "") return [];
  const headers = splitCsvLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const values = splitCsvLine(lines[i]);
    const row = {};
    for (let j = 0; j < headers.length; j++) {
      const raw = values[j] ?? "";
      const numeric = Number(raw);
      row[headers[j]] = raw !== "" && Number.isFinite(numeric) ? numeric : raw;
    }
    rows.push(row);
  }
  return rows;
}
function splitCsvLine(line) {
  const values = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else current += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      values.push(current);
      current = "";
    } else current += ch;
  }
  values.push(current);
  return values;
}
export function designToJson(design, pretty = true) {
  return JSON.stringify(design, null, pretty ? 2 : 0);
}
export function designFromJson(text) {
  const parsed = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null) throw new TypeError("design JSON must be an object");
  return parsed;
}
export function loadScheduleCsv(zones) {
  assertArray("zones", zones, 1);
  const rows = zones.map((zone) => ({
    zone: zone.name,
    floorAreaM2: zone.floorAreaM2,
    sensibleKw: round6(zone.sensibleW / 1000),
    latentKw: round6(zone.latentW / 1000),
    totalKw: round6(zone.totalW / 1000),
    supplyAirflowM3s: round6(zone.supplyAirflowM3s ?? 0),
  }));
  return rowsToCsv(rows);
}
export function ductScheduleCsv(segments) {
  assertArray("segments", segments, 1);
  const rows = segments.map((segment) => ({
    name: segment.name,
    flowM3s: round6(segment.volumeFlowM3s),
    diameterMm: segment.diameterM ? Math.round(segment.diameterM * 1000) : "",
    widthMm: segment.widthM ? Math.round(segment.widthM * 1000) : "",
    heightMm: segment.heightM ? Math.round(segment.heightM * 1000) : "",
    lengthM: segment.lengthM,
    velocityMs: round6(segment.velocityMs ?? 0),
    pressureDropPa: round6(segment.pressureDropPa ?? 0),
  }));
  return rowsToCsv(rows);
}
export function equipmentScheduleCsv(equipment) {
  assertArray("equipment", equipment, 1);
  const rows = equipment.map((item) => ({
    tag: item.tag,
    type: item.type,
    capacityKw: round6(item.capacityKw),
    powerKw: round6(item.powerKw),
    efficiency: round6(item.efficiency),
    quantity: item.quantity ?? 1,
  }));
  return rowsToCsv(rows);
}
function round6(value) {
  assertFinite("value", value);
  return Math.round(value * 1e6) / 1e6;
}
function svgEscape(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
export function psychrometricChartSvg(width = 800, height = 520, states = []) {
  const margin = { left: 60, right: 30, top: 40, bottom: 50 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const tempMin = -10;
  const tempMax = 45;
  const wMax = 0.03;
  const x = (t) => margin.left + (t - tempMin) / (tempMax - tempMin) * plotW;
  const y = (w) => margin.top + plotH - w / wMax * plotH;
  const parts = [];
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">');
  parts.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="white"/>');
  parts.push('<text x="' + width / 2 + '" y="24" text-anchor="middle" font-family="sans-serif" font-size="16">Psychrometric Chart</text>');
  for (let t = tempMin; t <= tempMax; t += 5) {
    parts.push('<line x1="' + x(t) + '" y1="' + margin.top + '" x2="' + x(t) + '" y2="' + (margin.top + plotH) + '" stroke="#dddddd"/>');
    parts.push('<text x="' + x(t) + '" y="' + (height - 30) + '" text-anchor="middle" font-size="11" font-family="sans-serif">' + t + "</text>");
  }
  for (let w = 0; w <= wMax + 1e-9; w += 0.005) {
    parts.push('<line x1="' + margin.left + '" y1="' + y(w) + '" x2="' + (margin.left + plotW) + '" y2="' + y(w) + '" stroke="#eeeeee"/>');
    parts.push('<text x="' + (margin.left - 6) + '" y="' + (y(w) + 4) + '" text-anchor="end" font-size="11" font-family="sans-serif">' + (w * 1000).toFixed(0) + "</text>");
  }
  const points = psychrometricChartPoints(101325, tempMin, tempMax, 1);
  for (const rh of [0.2, 0.4, 0.6, 0.8, 1]) {
    const curve = points.filter((p) => p.relativeHumidity === rh && p.humidityRatio <= wMax);
    const d = curve.map((p, i) => (i === 0 ? "M" : "L") + x(p.tempC).toFixed(1) + " " + y(p.humidityRatio).toFixed(1)).join(" ");
    parts.push('<path d="' + d + '" fill="none" stroke="' + (rh === 1 ? "#c0392b" : "#7fb3d5") + '" stroke-width="' + (rh === 1 ? 2 : 1) + '"/>');
    const last = curve[curve.length - 1];
    if (last) parts.push('<text x="' + (x(last.tempC) - 34) + '" y="' + (y(last.humidityRatio) - 4) + '" font-size="10" font-family="sans-serif">' + Math.round(rh * 100) + "%</text>");
  }
  for (const state of states) {
    parts.push('<circle cx="' + x(state.tempC) + '" cy="' + y(state.humidityRatio) + '" r="5" fill="#e67e22" stroke="white"/>');
    if (state.label) parts.push('<text x="' + (x(state.tempC) + 8) + '" y="' + (y(state.humidityRatio) - 6) + '" font-size="11" font-family="sans-serif">' + svgEscape(state.label) + "</text>");
  }
  parts.push('<text x="' + (margin.left + plotW / 2) + '" y="' + (height - 8) + '" text-anchor="middle" font-size="12" font-family="sans-serif">Dry bulb temperature [C]</text>');
  parts.push('<text x="16" y="' + (margin.top + plotH / 2) + '" text-anchor="middle" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ' + (margin.top + plotH / 2) + ')">Humidity ratio [g/kg]</text>');
  parts.push("</svg>");
  return parts.join("\n");
}
export function fanCurveSvg(shutoffPressurePa, maxFlowM3s, systemResistance, width = 720, height = 460) {
  const margin = { left: 64, right: 30, top: 40, bottom: 50 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const x = (q) => margin.left + q / maxFlowM3s * plotW;
  const y = (p) => margin.top + plotH - p / shutoffPressurePa * plotH;
  const fanPoints = [];
  const systemPoints = [];
  for (let i = 0; i <= 50; i++) {
    const q = maxFlowM3s * i / 50;
    fanPoints.push((i === 0 ? "M" : "L") + x(q).toFixed(1) + " " + y(shutoffPressurePa * (1 - (q / maxFlowM3s) ** 2)).toFixed(1));
    const systemP = Math.min(shutoffPressurePa, systemResistance * q * q);
    systemPoints.push((i === 0 ? "M" : "L") + x(q).toFixed(1) + " " + y(systemP).toFixed(1));
  }
  const parts = [];
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">');
  parts.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="white"/>');
  parts.push('<text x="' + width / 2 + '" y="24" text-anchor="middle" font-family="sans-serif" font-size="16">Fan and System Curve</text>');
  parts.push('<path d="' + fanPoints.join(" ") + '" fill="none" stroke="#2471a3" stroke-width="2.5"/>');
  parts.push('<path d="' + systemPoints.join(" ") + '" fill="none" stroke="#c0392b" stroke-width="2.5"/>');
  parts.push('<text x="' + (margin.left + plotW - 90) + '" y="' + (margin.top + 20) + '" font-size="12" font-family="sans-serif" fill="#2471a3">Fan</text>');
  parts.push('<text x="' + (margin.left + plotW - 90) + '" y="' + (margin.top + 40) + '" font-size="12" font-family="sans-serif" fill="#c0392b">System</text>');
  parts.push('<text x="' + (margin.left + plotW / 2) + '" y="' + (height - 10) + '" text-anchor="middle" font-size="12" font-family="sans-serif">Volume flow [m3/s]</text>');
  parts.push('<text x="18" y="' + (margin.top + plotH / 2) + '" text-anchor="middle" font-size="12" font-family="sans-serif" transform="rotate(-90 18 ' + (margin.top + plotH / 2) + ')">Pressure [Pa]</text>');
  parts.push("</svg>");
  return parts.join("\n");
}
export function barChartSvg(data, title = "Chart", width = 720, height = 420, unit = "") {
  assertArray("data", data, 1);
  const margin = { left: 60, right: 24, top: 44, bottom: 56 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const maxValue = Math.max(...data.map((d) => d.value)) * 1.1 || 1;
  const barW = plotW / data.length * 0.68;
  const step = plotW / data.length;
  const parts = [];
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">');
  parts.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="white"/>');
  parts.push('<text x="' + width / 2 + '" y="26" text-anchor="middle" font-family="sans-serif" font-size="16">' + svgEscape(title) + "</text>");
  for (let i = 0; i <= 4; i++) {
    const value = maxValue * i / 4;
    const yy = margin.top + plotH - value / maxValue * plotH;
    parts.push('<line x1="' + margin.left + '" y1="' + yy + '" x2="' + (margin.left + plotW) + '" y2="' + yy + '" stroke="#e5e5e5"/>');
    parts.push('<text x="' + (margin.left - 6) + '" y="' + (yy + 4) + '" text-anchor="end" font-size="11" font-family="sans-serif">' + value.toFixed(0) + "</text>");
  }
  data.forEach((datum, i) => {
    const barH = datum.value / maxValue * plotH;
    const xx = margin.left + i * step + (step - barW) / 2;
    const yy = margin.top + plotH - barH;
    parts.push('<rect x="' + xx.toFixed(1) + '" y="' + yy.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + barH.toFixed(1) + '" fill="' + (datum.color ?? "#5dade2") + '"/>');
    parts.push('<text x="' + (xx + barW / 2) + '" y="' + (yy - 5) + '" text-anchor="middle" font-size="11" font-family="sans-serif">' + datum.value.toFixed(1) + svgEscape(unit) + "</text>");
    parts.push('<text x="' + (xx + barW / 2) + '" y="' + (height - 34) + '" text-anchor="middle" font-size="11" font-family="sans-serif">' + svgEscape(datum.label) + "</text>");
  });
  parts.push("</svg>");
  return parts.join("\n");
}
export function ductNetworkSvg(nodes, branches, width = 800, height = 500) {
  assertArray("nodes", nodes, 1);
  assertArray("branches", branches, 1);
  const parts = [];
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">');
  parts.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="white"/>');
  for (const branch of branches) {
    const a = nodes[branch.from];
    const b = nodes[branch.to];
    const strokeWidth = Math.max(2, Math.min(14, (branch.diameterM ?? 0.3) * 28));
    parts.push('<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="#5d6d7e" stroke-width="' + strokeWidth.toFixed(1) + '" stroke-linecap="round"/>');
    if (branch.label) {
      parts.push('<text x="' + ((a.x + b.x) / 2) + '" y="' + ((a.y + b.y) / 2 - 8) + '" text-anchor="middle" font-size="11" font-family="sans-serif">' + svgEscape(branch.label) + "</text>");
    }
  }
  for (const node of nodes) {
    parts.push('<circle cx="' + node.x + '" cy="' + node.y + '" r="9" fill="#2471a3" stroke="white" stroke-width="2"/>');
    if (node.label) parts.push('<text x="' + node.x + '" y="' + (node.y + 24) + '" text-anchor="middle" font-size="11" font-family="sans-serif">' + svgEscape(node.label) + "</text>");
  }
  parts.push("</svg>");
  return parts.join("\n");
}
export function summaryReportText(design) {
  const lines = [];
  lines.push("HVAC design summary: " + (design.name ?? "unnamed"));
  lines.push("Floor area: " + design.floorAreaM2 + " m2");
  lines.push("Heating load: " + design.heatingLoadKw.toFixed(2) + " kW");
  lines.push("Cooling load: " + design.coolingLoadKw.toFixed(2) + " kW");
  lines.push("Supply airflow: " + design.supplyAirflowM3s.toFixed(3) + " m3/s");
  lines.push("Fan pressure: " + design.fanPressurePa.toFixed(0) + " Pa");
  lines.push("Annual energy: " + design.annualEnergyKwh.toFixed(0) + " kWh");
  lines.push("EUI: " + (design.annualEnergyKwh / design.floorAreaM2).toFixed(1) + " kWh/m2/year");
  return lines.join("\n");
}
export function saturationCurveCsv(pressurePa = 101325) {
  const rows = [];
  for (let t = -10; t <= 45; t += 5) {
    rows.push({ tempC: t, saturationHumidityRatio: round6(saturationHumidityRatio(t, pressurePa)) });
  }
  return rowsToCsv(rows);
}
