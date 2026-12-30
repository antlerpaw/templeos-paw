import { clamp, formatClock, formatMoney, sparkline } from "./util.mjs";
export const PALETTE = {
  bg: "#fff7ec",
  track: "#b08968",
  station: "#f2a65a",
  train: "#e76f51",
  cloud: "#ffffff",
  deer: "#a9dfbf",
  text: "#4a3f35",
  accent: "#7fb3d5",
};
function project(point, bounds, width, height) {
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const x = Math.round(((point.x - bounds.minX) / spanX) * (width - 1));
  const y = Math.round((1 - (point.y - bounds.minY) / spanY) * (height - 1));
  return { x: clamp(x, 0, width - 1), y: clamp(y, 0, height - 1) };
}
export function renderAsciiMap(network, options = {}) {
  const width = options.width ?? 57;
  const height = options.height ?? 19;
  const grid = [];
  for (let y = 0; y < height; y++) {
    grid.push(new Array(width).fill(" "));
  }
  const bounds = network.bounds();
  const padded = { minX: bounds.minX - 1.5, maxX: bounds.maxX + 1.5, minY: bounds.minY - 1.5, maxY: bounds.maxY + 1.5 };
  for (const cloud of options.clouds || []) {
    const p = project(cloud, padded, width, height);
    if (grid[p.y][p.x] === " ") {
      grid[p.y][p.x] = "~";
    }
    if (p.x + 1 < width && grid[p.y][p.x + 1] === " ") {
      grid[p.y][p.x + 1] = "~";
    }
  }
  for (const track of network.tracks.values()) {
    const a = network.stations.get(track.a);
    const b = network.stations.get(track.b);
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const point = { x: a.x + (b.x - a.x) * (i / steps), y: a.y + (b.y - a.y) * (i / steps) };
      const p = project(point, padded, width, height);
      if (grid[p.y][p.x] === " " || grid[p.y][p.x] === "~") {
        grid[p.y][p.x] = track.closed ? "x" : ".";
      }
    }
  }
  for (const station of network.stations.values()) {
    const p = project(station, padded, width, height);
    grid[p.y][p.x] = station.closed ? "X" : station.name.charAt(0).toUpperCase();
  }
  if (options.deer?.present) {
    const station = network.stations.get(options.deer.stationId);
    if (station) {
      const p = project({ x: station.x + 0.7, y: station.y + 0.7 }, padded, width, height);
      grid[p.y][p.x] = "D";
    }
  }
  for (const train of options.trains || []) {
    const pos = typeof train.position === "function" ? train.position(network) : train;
    const p = project(pos, padded, width, height);
    grid[p.y][p.x] = "T";
  }
  const lines = grid.map((row) => row.join("").replace(/\s+$/, ""));
  if (options.legend !== false) {
    lines.push("T=train  D=jelonek  ~=cloud  .=track  letter=station");
    for (const station of network.stations.values()) {
      lines.push(`${station.name.charAt(0).toUpperCase()} ${station.name} (${station.id})`);
    }
  }
  return lines.join("\n");
}
export function renderDepartureBoard(timetable, network, stationId, minute, limit = 8) {
  const station = network.stations.get(stationId);
  const rows = timetable.departuresFrom(stationId, minute, limit);
  const lines = [`departures from ${station ? station.name : stationId} at ${formatClock(minute)}`];
  if (!rows.length) {
    lines.push("  no more trains today... the clouds will wait with you");
    return lines.join("\n");
  }
  for (const row of rows) {
    const destination = network.stations.get(row.destination);
    const delay = row.delayMinutes > 0 ? ` +${Math.round(row.delayMinutes)}m` : "";
    lines.push(`  ${row.clock}${delay}  ${row.lineId.padEnd(14)} -> ${destination ? destination.name : row.destination}  platform ${row.platform}`);
  }
  return lines.join("\n");
}
export function renderHud(report) {
  const lines = [];
  lines.push(`day ${report.day} ${formatClock(report.minute)}  weather ${report.weather}`);
  lines.push(`balance ${formatMoney(report.balance)}  tickets ${report.ticketsSold}  andagi ${report.andagiSold} (stock ${report.andagiStock})`);
  lines.push(`passengers waiting ${report.waiting} riding ${report.riding} done ${report.done} left ${report.leftAngry}`);
  lines.push(`satisfaction ${Math.round(report.averageSatisfaction)}  cuteness ${report.cuteness}/10  quests done ${report.questsCompleted}`);
  lines.push(report.deer);
  if (report.festival) {
    lines.push(`festival: ${report.festival}`);
  }
  return lines.join("\n");
}
export function renderBarChart(values, labels = [], width = 24) {
  if (!values.length) {
    return "(no data)";
  }
  const max = Math.max(...values, 1);
  const lines = [];
  for (let i = 0; i < values.length; i++) {
    const barLength = Math.round((values[i] / max) * width);
    const label = (labels[i] || String(i)).padEnd(12);
    lines.push(`${label} ${"#".repeat(barLength)} ${values[i]}`);
  }
  return lines.join("\n");
}
export function renderSparkline(values, label = "") {
  return `${label} [${sparkline(values)}]`;
}
export function canvasCommands(network, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 520;
  const bounds = network.bounds();
  const padded = { minX: bounds.minX - 2, maxX: bounds.maxX + 2, minY: bounds.minY - 2, maxY: bounds.maxY + 2 };
  const toPx = (point) => {
    const p = project(point, padded, width, height);
    return p;
  };
  const commands = [];
  commands.push({ type: "rect", x: 0, y: 0, w: width, h: height, fill: PALETTE.bg });
  for (const cloud of options.clouds || []) {
    const p = toPx(cloud);
    const r = 16 * cloud.size;
    commands.push({ type: "ellipse", x: p.x, y: p.y, rx: r * 1.5, ry: r * 0.62, fill: PALETTE.cloud, alpha: 0.9, shape: cloud.shape });
    commands.push({ type: "ellipse", x: p.x + r * 0.6, y: p.y - r * 0.3, rx: r, ry: r * 0.55, fill: PALETTE.cloud, alpha: 0.9 });
  }
  for (const track of network.tracks.values()) {
    const a = toPx(network.stations.get(track.a));
    const b = toPx(network.stations.get(track.b));
    commands.push({ type: "line", x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: track.closed ? "#c0392b" : PALETTE.track, width: track.tracks * 2 + 1, dash: track.closed ? [6, 6] : [] });
  }
  for (const station of network.stations.values()) {
    const p = toPx(station);
    commands.push({ type: "circle", x: p.x, y: p.y, r: 9 + station.cuteness * 0.5, fill: PALETTE.station, stroke: PALETTE.text });
    // Label flips to the left of the dot near the right edge (Sleepy Harbor
    // was cut off); ~7.5px per char at 13px is a safe width estimate.
    const labelW = station.name.length * 7.5;
    const flip = p.x + 12 + labelW > width - 4;
    commands.push({ type: "text", x: flip ? p.x - 12 : p.x + 12, y: clamp(p.y + 4, 14, height - 6), text: station.name, fill: PALETTE.text, font: "13px sans-serif", align: flip ? "right" : "left" });
    if (station.amenities.includes("andagi-stall")) {
      commands.push({ type: "circle", x: p.x - 12, y: p.y - 12, r: 5, fill: "#e8a04c", stroke: "#9c6644", label: "sata andagi" });
    }
    if (station.amenities.includes("stamp-desk")) {
      commands.push({ type: "rect", x: p.x + 8, y: p.y - 16, w: 9, h: 9, fill: PALETTE.accent, label: "stamp" });
    }
  }
  if (options.deer?.present) {
    const station = network.stations.get(options.deer.stationId);
    if (station) {
      const p = toPx({ x: station.x + 0.8, y: station.y + 0.8 });
      commands.push({ type: "circle", x: p.x, y: p.y, r: 11, fill: PALETTE.deer, stroke: PALETTE.text, label: "jelonek" });
      commands.push({ type: "text", x: p.x - 6, y: p.y + 4, text: "D", fill: PALETTE.text, font: "bold 12px sans-serif" });
    }
  }
  for (const train of options.trains || []) {
    const pos = typeof train.position === "function" ? train.position(network) : train;
    const p = toPx(pos);
    commands.push({ type: "rect", x: p.x - 14, y: p.y - 8, w: 28, h: 16, fill: PALETTE.train, stroke: PALETTE.text, label: train.name || train.id });
    commands.push({ type: "circle", x: p.x - 8, y: p.y + 9, r: 3.5, fill: PALETTE.text });
    commands.push({ type: "circle", x: p.x + 8, y: p.y + 9, r: 3.5, fill: PALETTE.text });
    if (train.onboard) {
      commands.push({ type: "text", x: p.x - 8, y: p.y - 12, text: String(train.onboard), fill: PALETTE.text, font: "11px sans-serif" });
    }
  }
  if (options.title) {
    commands.push({ type: "text", x: 16, y: 28, text: options.title, fill: PALETTE.text, font: "bold 20px sans-serif" });
  }
  return commands;
}
export function applyCanvasCommands(ctx, commands) {
  let applied = 0;
  for (const command of commands) {
    ctx.save?.();
    if (command.alpha !== undefined) {
      ctx.globalAlpha = command.alpha;
    }
    if (command.type === "rect") {
      ctx.fillStyle = command.fill;
      ctx.fillRect(command.x, command.y, command.w, command.h);
    } else if (command.type === "circle") {
      ctx.beginPath();
      ctx.arc(command.x, command.y, command.r, 0, Math.PI * 2);
      ctx.fillStyle = command.fill;
      ctx.fill();
      if (command.stroke) {
        ctx.strokeStyle = command.stroke;
        ctx.stroke();
      }
    } else if (command.type === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(command.x, command.y, command.rx, command.ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = command.fill;
      ctx.fill();
    } else if (command.type === "line") {
      ctx.beginPath();
      ctx.setLineDash?.(command.dash || []);
      ctx.moveTo(command.x1, command.y1);
      ctx.lineTo(command.x2, command.y2);
      ctx.strokeStyle = command.stroke;
      ctx.lineWidth = command.width || 2;
      ctx.stroke();
    } else if (command.type === "text") {
      ctx.fillStyle = command.fill;
      ctx.font = command.font;
      ctx.textAlign = command.align || "left";
      ctx.fillText(command.text, command.x, command.y);
    }
    ctx.restore?.();
    applied += 1;
  }
  return applied;
}
export function frameDiff(previous, next) {
  const prevLines = String(previous).split("\n");
  const nextLines = String(next).split("\n");
  const changed = [];
  const total = Math.max(prevLines.length, nextLines.length);
  for (let i = 0; i < total; i++) {
    if (prevLines[i] !== nextLines[i]) {
      changed.push({ line: i, before: prevLines[i] ?? "", after: nextLines[i] ?? "" });
    }
  }
  return changed;
}
