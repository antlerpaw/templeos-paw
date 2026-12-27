// Export helpers (CSV / JSON / SVG) and analytic validation checks that
// tie the numerical models back to closed-form traffic theory.
import { TriangularFD, CellTransmissionModel } from "./macro.mjs";
import { mm1, md1, deterministicQueue } from "./queues.mjs";
import { websterOptimumCycle, uniformDelayS } from "./signals.mjs";
import { bprTimeS, twoRouteEquilibrium } from "./assignment.mjs";
import { gapAcceptanceCapacity } from "./capacity.mjs";
import { IdmParameters } from "./micro.mjs";
import { clamp } from "./rng.mjs";

export function toCsv(rows, columns) {
  const cols = columns ?? (rows.length ? Object.keys(rows[0]) : []);
  const escape = (value) => {
    if (value === null || value === undefined) return "";
    const text = String(value);
    if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
    return text;
  };
  const lines = [cols.join(",")];
  for (const row of rows) {
    lines.push(cols.map((col) => escape(row[col])).join(","));
  }
  return lines.join("\n") + "\n";
}

export function parseCsv(text) {
  const lines = text.trim().split("\n");
  if (!lines.length) return [];
  const header = splitCsvLine(lines[0]);
  const rows = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const values = splitCsvLine(line);
    const row = {};
    header.forEach((col, i) => {
      const raw = values[i] ?? "";
      const numeric = Number(raw);
      row[col] = raw !== "" && Number.isFinite(numeric) ? numeric : raw;
    });
    rows.push(row);
  }
  return rows;
}

function splitCsvLine(line) {
  const out = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') inQuotes = false;
      else current += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      out.push(current);
      current = "";
    } else current += ch;
  }
  out.push(current);
  return out;
}

export function linkResultsCsv(assignment) {
  return toCsv(
    assignment.linkResults.map((r) => ({
      link: r.link,
      from: r.from,
      to: r.to,
      volume_veh_h: round(r.volumeVehH, 1),
      capacity_veh_h: r.capacityVehH,
      vc_ratio: round(r.vcRatio, 3),
      travel_time_s: round(r.travelTimeS, 1),
      speed_kmh: round(r.speedKmh, 1),
    })),
  );
}

export function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function assignmentJson(assignment, network) {
  return JSON.stringify(
    {
      network: network?.name ?? null,
      method: assignment.method ?? null,
      iterations: assignment.iterations ?? null,
      relativeGap: assignment.relativeGap,
      totalDemandVehH: assignment.totalDemandVehH,
      totalTravelTimeVehH: assignment.totalTravelTimeVehH,
      avgTripTimeS: assignment.avgTripTimeS,
      avgSpeedKmh: assignment.avgSpeedKmh,
      links: assignment.linkResults,
    },
    null,
    2,
  );
}

function xmlEscape(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function vcColour(vc) {
  if (vc < 0.6) return "#2e9e5b";
  if (vc < 0.85) return "#8bc34a";
  if (vc < 1.0) return "#f2a900";
  if (vc < 1.2) return "#e4572e";
  return "#b71c1c";
}

// SVG network diagram; link width/colour encode volume and v/c.
export function networkSvg(network, assignment, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const padding = options.padding ?? 40;
  const bounds = network.bounds();
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.min((width - 2 * padding) / spanX, (height - 2 * padding) / spanY);
  const project = (node) => ({
    x: padding + (node.x - bounds.minX) * scale,
    y: height - padding - (node.y - bounds.minY) * scale,
  });
  const byLink = new Map();
  if (assignment) {
    for (const result of assignment.linkResults) byLink.set(result.link, result);
  }
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="#fdfdf8"/>`);
  parts.push(`<text x="${padding}" y="24" font-family="sans-serif" font-size="16">${xmlEscape(options.title ?? network.name)}</text>`);
  for (const link of network.links.values()) {
    const a = project(network.getNode(link.from));
    const b = project(network.getNode(link.to));
    const result = byLink.get(link.id);
    const vc = result ? result.vcRatio : 0;
    const strokeWidth = result ? clamp(1 + result.volumeVehH / 400, 1, 8) : 1.5;
    const colour = result ? vcColour(vc) : "#888888";
    // Offset two-way pairs slightly so both directions stay visible.
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const offset = 2.5;
    const ox = (-dy / length) * offset;
    const oy = (dx / length) * offset;
    parts.push(
      `<line x1="${round(a.x + ox, 1)}" y1="${round(a.y + oy, 1)}" x2="${round(b.x + ox, 1)}" y2="${round(b.y + oy, 1)}" stroke="${colour}" stroke-width="${round(strokeWidth, 1)}" stroke-linecap="round"><title>${xmlEscape(link.id)} v/c=${round(vc, 2)}</title></line>`,
    );
  }
  for (const node of network.nodes.values()) {
    const p = project(node);
    const fill = node.signalized ? "#1a237e" : "#555555";
    parts.push(`<circle cx="${round(p.x, 1)}" cy="${round(p.y, 1)}" r="4" fill="${fill}"/>`);
    if (options.labels) {
      parts.push(`<text x="${round(p.x + 6, 1)}" y="${round(p.y - 6, 1)}" font-family="sans-serif" font-size="10">${xmlEscape(node.label)}</text>`);
    }
  }
  const legend = [
    ["v/c < 0.60", vcColour(0.5)],
    ["0.60-0.85", vcColour(0.7)],
    ["0.85-1.00", vcColour(0.9)],
    ["1.00-1.20", vcColour(1.1)],
    ["> 1.20", vcColour(1.3)],
  ];
  legend.forEach(([label, colour], i) => {
    const y = height - padding - i * 16;
    parts.push(`<rect x="${padding}" y="${y - 9}" width="18" height="9" fill="${colour}"/>`);
    parts.push(`<text x="${padding + 24}" y="${y}" font-family="sans-serif" font-size="11">${label}</text>`);
  });
  parts.push("</svg>");
  return parts.join("\n");
}

// Time-space diagram for a coordinated corridor.
export function timeSpaceSvg(junctions, cycleS, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 500;
  const padding = 50;
  const maxDistance = Math.max(...junctions.map((j) => j.distanceM), 1);
  const cyclesShown = options.cycles ?? 2;
  const totalTime = cycleS * cyclesShown;
  const x = (t) => padding + (t / totalTime) * (width - 2 * padding);
  const y = (d) => height - padding - (d / maxDistance) * (height - 2 * padding);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(`<text x="${padding}" y="24" font-family="sans-serif" font-size="15">time-space diagram (cycle ${cycleS} s)</text>`);
  for (const junction of junctions) {
    const jy = y(junction.distanceM);
    parts.push(`<line x1="${padding}" y1="${round(jy, 1)}" x2="${width - padding}" y2="${round(jy, 1)}" stroke="#cccccc"/>`);
    for (let c = 0; c < cyclesShown; c++) {
      const greenStart = c * cycleS + junction.offsetS + (junction.greenStartS ?? 0);
      const greenEnd = greenStart + junction.greenS;
      parts.push(
        `<rect x="${round(x(greenStart), 1)}" y="${round(jy - 4, 1)}" width="${round(x(greenEnd) - x(greenStart), 1)}" height="8" fill="#2e9e5b"/>`,
      );
      const redStart = greenEnd;
      const redEnd = (c + 1) * cycleS + junction.offsetS + (junction.greenStartS ?? 0);
      parts.push(
        `<rect x="${round(x(redStart), 1)}" y="${round(jy - 4, 1)}" width="${round(Math.max(0, x(Math.min(redEnd, totalTime)) - x(redStart)), 1)}" height="8" fill="#e4572e" opacity="0.55"/>`,
      );
    }
    parts.push(`<text x="6" y="${round(jy + 3, 1)}" font-family="sans-serif" font-size="10">${xmlEscape(junction.id ?? "")}</text>`);
  }
  if (options.progressionSpeedKmh) {
    const speedMs = options.progressionSpeedKmh / 3.6;
    const travelS = maxDistance / speedMs;
    parts.push(
      `<line x1="${round(x(0), 1)}" y1="${round(y(0), 1)}" x2="${round(x(travelS), 1)}" y2="${round(y(maxDistance), 1)}" stroke="#1a237e" stroke-width="2" stroke-dasharray="6 4"/>`,
    );
  }
  parts.push(`<text x="${width - padding - 60}" y="${height - 14}" font-family="sans-serif" font-size="11">time (s)</text>`);
  parts.push("</svg>");
  return parts.join("\n");
}

export function fundamentalDiagramSvg(fd, options = {}) {
  const width = options.width ?? 640;
  const height = options.height ?? 420;
  const padding = 50;
  const samples = fd.sample(41);
  const maxFlow = Math.max(...samples.map((s) => s.flowVehH)) * 1.1;
  const x = (k) => padding + (k / fd.jamDensityVehKm) * (width - 2 * padding);
  const y = (q) => height - padding - (q / maxFlow) * (height - 2 * padding);
  const points = samples
    .map((s) => `${round(x(s.densityVehKm), 1)},${round(y(s.flowVehH), 1)}`)
    .join(" ");
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(`<line x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}" stroke="#333333"/>`);
  parts.push(`<line x1="${padding}" y1="${padding}" x2="${padding}" y2="${height - padding}" stroke="#333333"/>`);
  parts.push(`<polyline points="${points}" fill="none" stroke="#1a237e" stroke-width="2.5"/>`);
  parts.push(
    `<circle cx="${round(x(fd.criticalDensityVehKm), 1)}" cy="${round(y(fd.capacityVehH), 1)}" r="5" fill="#e4572e"/>`,
  );
  parts.push(`<text x="${padding}" y="26" font-family="sans-serif" font-size="14">fundamental diagram: capacity ${fd.capacityVehH} veh/h</text>`);
  parts.push(`<text x="${width - padding - 130}" y="${height - 16}" font-family="sans-serif" font-size="11">density (veh/km)</text>`);
  parts.push(`<text x="8" y="${padding}" font-family="sans-serif" font-size="11">flow (veh/h)</text>`);
  parts.push("</svg>");
  return parts.join("\n");
}

export function seriesSvg(series, options = {}) {
  const width = options.width ?? 720;
  const height = options.height ?? 360;
  const padding = 46;
  if (!series.length) return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"></svg>`;
  const xKey = options.xKey ?? "tS";
  const yKey = options.yKey ?? "queueVeh";
  const maxX = Math.max(...series.map((p) => p[xKey]), 1);
  const maxY = Math.max(...series.map((p) => p[yKey]), 1) * 1.1;
  const x = (v) => padding + (v / maxX) * (width - 2 * padding);
  const y = (v) => height - padding - (v / maxY) * (height - 2 * padding);
  const points = series
    .map((p) => `${round(x(p[xKey]), 1)},${round(y(p[yKey]), 1)}`)
    .join(" ");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<polyline points="${points}" fill="none" stroke="#2e7d6b" stroke-width="2"/>`,
    `<text x="${padding}" y="24" font-family="sans-serif" font-size="13">${xmlEscape(options.title ?? yKey)}</text>`,
    "</svg>",
  ].join("\n");
}

// --- Analytic validation suite ---

function check(name, actual, expected, tolerance) {
  const error = Math.abs(actual - expected);
  const scale = Math.max(1, Math.abs(expected));
  return {
    name,
    actual,
    expected,
    absError: error,
    relError: error / scale,
    pass: error <= tolerance * scale,
  };
}

export function runAnalyticValidations() {
  const checks = [];
  // Webster: L=12, Y=0.7 -> (18+5)/0.3 = 76.67 s.
  checks.push(check("webster-cycle", websterOptimumCycle(12, 0.7), 23 / 0.3, 1e-9));
  // BPR at v=c: t = t0 * 1.15.
  checks.push(check("bpr-at-capacity", bprTimeS(100, 1800, 1800), 115, 1e-9));
  checks.push(check("bpr-free-flow", bprTimeS(100, 0, 1800), 100, 1e-9));
  // M/M/1: lambda=800, mu=1000 -> rho=0.8, Lq = 3.2 veh.
  checks.push(check("mm1-mean-queue", mm1(800, 1000).meanQueueVeh, 3.2, 1e-9));
  // M/D/1 queue is exactly half the M/M/1 queue.
  checks.push(
    check("md1-half-mm1", md1(800, 1000).meanQueueVeh, mm1(800, 1000).meanQueueVeh / 2, 1e-9),
  );
  // Little's law consistency inside M/M/1 output.
  const queue = mm1(600, 1000);
  checks.push(
    check("littles-law", (600 / 3600) * queue.meanWaitS, queue.meanQueueVeh, 1e-9),
  );
  // Gap acceptance tends to 3600/tf as conflicting flow -> 0.
  checks.push(check("gap-acceptance-limit", gapAcceptanceCapacity(0, 6.5, 4), 900, 1e-9));
  // Uniform delay with g=C is zero; with g=0 it is C/2 at low x.
  checks.push(check("uniform-delay-full-green", uniformDelayS(90, 90, 0.5), 0, 1e-9));
  checks.push(check("uniform-delay-no-green", uniformDelayS(90, 0, 0), 45, 1e-9));
  // Deterministic queue: demand 1800 for 0.5 h vs capacity 1200.
  const det = deterministicQueue(
    [
      { durationS: 1800, rateVehH: 1800 },
      { durationS: 1800, rateVehH: 600 },
    ],
    1200,
    { dtS: 5 },
  );
  checks.push(check("deterministic-max-queue", det.maxQueueVeh, 300, 0.01));
  // Triangular FD: flow at critical density equals capacity.
  const fd = new TriangularFD({ freeFlowKmh: 100, capacityVehH: 2000, jamDensityVehKm: 140 });
  checks.push(check("fd-capacity-point", fd.flowVehH(fd.criticalDensityVehKm), 2000, 1e-9));
  checks.push(check("fd-jam-flow", fd.flowVehH(140), 0, 1e-9));
  // CTM mass conservation with a bottleneck.
  const ctm = new CellTransmissionModel({
    fd,
    cells: 12,
    cellLengthKm: 0.25,
    bottleneckCapacityVehH: 1200,
  });
  const initial = ctm.totalVehicles();
  ctm.run(1, 1800);
  checks.push(check("ctm-mass-balance", ctm.massBalanceError(initial), 0, 1e-6));
  // Two-route Wardrop: equal costs on used routes.
  const eq = twoRouteEquilibrium(
    3000,
    { freeFlowS: 600, capacityVehH: 2000 },
    { freeFlowS: 900, capacityVehH: 2000 },
  );
  checks.push(
    check(
      "wardrop-equal-cost",
      bprTimeS(600, eq.flowA, 2000),
      bprTimeS(900, eq.flowB, 2000),
      1e-6,
    ),
  );
  checks.push(check("wardrop-flow-sum", eq.flowA + eq.flowB, 3000, 1e-9));
  // IDM equilibrium: acceleration ~0 at equilibrium gap, equal speeds.
  const idm = new IdmParameters({ desiredSpeedMs: 100 / 3.6 });
  const speed = 60 / 3.6;
  const gap = idm.equilibriumGapM(speed);
  checks.push(check("idm-equilibrium-accel", idm.accelerationMs2(speed, gap, speed), 0, 1e-6));
  return {
    checks,
    passed: checks.filter((c) => c.pass).length,
    total: checks.length,
    allPass: checks.every((c) => c.pass),
  };
}

export function validationReportMarkdown(validation) {
  const lines = [
    "# cad14 analytic validation",
    "",
    `passed ${validation.passed}/${validation.total}`,
    "",
    "| check | actual | expected | rel. error | pass |",
    "|---|---|---|---|---|",
  ];
  for (const entry of validation.checks) {
    lines.push(
      `| ${entry.name} | ${round(entry.actual, 4)} | ${round(entry.expected, 4)} | ${entry.relError.toExponential(2)} | ${entry.pass ? "yes" : "NO"} |`,
    );
  }
  return lines.join("\n") + "\n";
}
