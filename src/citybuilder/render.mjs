import { buildingDef, TERRAINS, ZONES } from "./catalog.mjs";
import { clamp } from "./rng.mjs";
export function tileGlyph(city, tile, overlay = "normal") {
  if (overlay === "power") {
    if (tile.buildingId !== null) return tile.powered ? "⚡" : "x";
    if (tile.road) return tile.powered ? "+" : "-";
    return tile.powered ? "·" : " ";
  }
  if (overlay === "water") {
    if (tile.buildingId !== null) return tile.watered ? "💧" : "x";
    if (tile.road) return tile.watered ? "+" : "-";
    return tile.watered ? "·" : " ";
  }
  if (overlay === "pollution") return scaleGlyph(tile.pollution, 60);
  if (overlay === "landValue") return scaleGlyph(tile.landValue, 110);
  if (overlay === "happiness") return tile.buildingId !== null ? scaleGlyph(tile.happiness, 100) : " ";
  if (overlay === "traffic") return tile.road ? scaleGlyph(tile.traffic, 60) : " ";
  if (overlay === "services") {
    const best = Math.max(0, ...Object.values(tile.services));
    return scaleGlyph(best * 100, 100);
  }
  if (tile.buildingId !== null) {
    const building = city.buildings.get(tile.buildingId);
    if (!building) return "?";
    if (building.abandoned) return "✕";
    if (building.x !== tile.x || building.y !== tile.y) return "·";
    const def = buildingDef(building.type);
    if (!building.powered && def.powerUse > 0) return def.glyph.toLowerCase();
    return def.glyph;
  }
  if (tile.road) return roadGlyph(city, tile);
  if (tile.zone) return ZONES[tile.zone].glyph;
  return TERRAINS[tile.terrain].glyph;
}
export function scaleGlyph(value, max) {
  const chars = " .:-=+*#%@";
  const index = Math.round(clamp(value / max, 0, 1) * (chars.length - 1));
  return chars[index];
}
export function roadGlyph(city, tile) {
  const north = city.grid.tile(tile.x, tile.y - 1);
  const south = city.grid.tile(tile.x, tile.y + 1);
  const east = city.grid.tile(tile.x + 1, tile.y);
  const west = city.grid.tile(tile.x - 1, tile.y);
  const n = Boolean(north && north.road);
  const s = Boolean(south && south.road);
  const e = Boolean(east && east.road);
  const w = Boolean(west && west.road);
  const count = [n, s, e, w].filter(Boolean).length;
  if (count >= 3) return "╬";
  if (n && s && !e && !w) return "║";
  if (e && w && !n && !s) return "═";
  if (n && e) return "╚";
  if (n && w) return "╝";
  if (s && e) return "╔";
  if (s && w) return "╗";
  if (n || s) return "║";
  return "═";
}
export function renderAscii(city, options = {}) {
  const overlay = options.overlay || "normal";
  const x0 = options.x ?? 0;
  const y0 = options.y ?? 0;
  const width = options.width ?? city.grid.width;
  const height = options.height ?? city.grid.height;
  const lines = [];
  if (options.header !== false) {
    lines.push(`${city.name} — ${city.title} — ${monthName(city.month)} ${city.year} — pop ${city.population} — funds ${Math.round(city.funds)} — 🍩`);
  }
  const border = "+" + "-".repeat(width) + "+";
  lines.push(border);
  for (let y = y0; y < Math.min(city.grid.height, y0 + height); y++) {
    let row = "|";
    for (let x = x0; x < Math.min(city.grid.width, x0 + width); x++) {
      row += tileGlyph(city, city.grid.tile(x, y), overlay);
    }
    row += "|";
    lines.push(row);
  }
  lines.push(border);
  if (options.legend !== false) lines.push(legendLine(overlay));
  return lines.join("\n");
}
export function legendLine(overlay) {
  if (overlay === "power") return "legend: ⚡ powered building, x unpowered, + powered road";
  if (overlay === "water") return "legend: 💧 watered building, x dry, + watered road";
  if (overlay === "pollution") return "legend: pollution scale ' .:-=+*#%@'";
  if (overlay === "landValue") return "legend: land value scale ' .:-=+*#%@'";
  if (overlay === "happiness") return "legend: happiness scale ' .:-=+*#%@'";
  if (overlay === "traffic") return "legend: traffic scale on roads ' .:-=+*#%@'";
  if (overlay === "services") return "legend: best service coverage scale ' .:-=+*#%@'";
  return "legend: H house A apartment S shop O office F factory D warehouse ═ road r/c/i zoned T forest ~ water 🍩 sata andagi";
}
export function monthName(month) {
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return names[((month - 1) % 12 + 12) % 12];
}
const TILE_COLORS = {
  land: "#8fbf6f", forest: "#3e7d44", hill: "#9a8a7a", water: "#3a7bd5", beach: "#e6d29a",
};
export function tileColor(city, tile) {
  if (tile.buildingId !== null) {
    const building = city.buildings.get(tile.buildingId);
    if (!building) return "#888888";
    if (building.abandoned) return "#555555";
    const def = buildingDef(building.type);
    if (def.zone) return ZONES[def.zone].color;
    if (def.category === "utility") return "#f2c94c";
    if (def.category === "service") return "#bb6bd9";
    if (def.category === "amenity") return "#6fcf97";
    return "#cccccc";
  }
  if (tile.road) return tile.traffic > 40 ? "#c0392b" : "#4f4f4f";
  if (tile.zone) return ZONES[tile.zone].color + "66";
  return TILE_COLORS[tile.terrain] || "#8fbf6f";
}
export function renderCommands(city, options = {}) {
  const tileSize = options.tileSize ?? 16;
  const overlay = options.overlay || "normal";
  const commands = [];
  commands.push({ op: "clear", color: "#1b2a1e", width: city.grid.width * tileSize, height: city.grid.height * tileSize });
  for (const tile of city.grid.all()) {
    let color = tileColor(city, tile);
    if (overlay === "pollution") color = heatColor(tile.pollution / 70);
    if (overlay === "landValue") color = heatColor(tile.landValue / 110);
    if (overlay === "happiness") color = heatColor(tile.happiness / 100);
    if (overlay === "power") color = tile.powered ? "#f7d154" : "#333333";
    if (overlay === "water") color = tile.watered ? "#56ccf2" : "#333333";
    commands.push({
      op: "rect", x: tile.x * tileSize, y: tile.y * tileSize,
      w: tileSize, h: tileSize, color, tileX: tile.x, tileY: tile.y,
    });
    const glyph = tileGlyph(city, tile, overlay);
    if (glyph.trim() && glyph !== "." && glyph !== "·") {
      commands.push({
        op: "text", x: tile.x * tileSize + tileSize / 2, y: tile.y * tileSize + tileSize / 2,
        text: glyph, align: "center", baseline: "middle",
        font: `${Math.max(9, tileSize - 3)}px monospace`, color: "#ffffff",
        tileX: tile.x, tileY: tile.y,
      });
    }
    if (tile.damage > 25) {
      commands.push({
        op: "rect", x: tile.x * tileSize, y: tile.y * tileSize + tileSize - 3,
        w: tileSize * clamp(tile.damage / 100, 0, 1), h: 3, color: "#eb5757",
        tileX: tile.x, tileY: tile.y,
      });
    }
  }
  for (const building of city.buildings.values()) {
    const def = buildingDef(building.type);
    if (building.w > 1 || building.h > 1) {
      commands.push({
        op: "strokeRect", x: building.x * tileSize, y: building.y * tileSize,
        w: building.w * tileSize, h: building.h * tileSize,
        color: "#ffffff", lineWidth: 1, buildingId: building.id, label: def.name,
      });
    }
    if ((!building.powered && def.powerUse > 0) || (!building.watered && def.waterUse > 0)) {
      commands.push({
        op: "text", x: building.x * tileSize + 3, y: building.y * tileSize + 8,
        text: !building.powered && def.powerUse > 0 ? "⚡?" : "💧?",
        font: "9px monospace", color: "#ffe082", buildingId: building.id,
      });
    }
  }
  const hudText = `${city.name} · pop ${city.population} · funds ${Math.round(city.funds)} · 🍩`;
  // Ciemna kartka pod HUD-em: biały napis leżał wprost na kafelkach
  // i ginął na jasnych (plaża, strefy, utility); kartka trzyma kontrast.
  const chipW = Math.min(city.grid.width * tileSize - 8, hudText.length * 7.5 + 16);
  commands.push({ op: "rect", x: 4, y: 10, w: chipW, h: 22, color: "rgba(27,42,30,0.78)" });
  commands.push({
    op: "text", x: 8, y: 16, align: "left", baseline: "top",
    text: hudText,
    font: "bold 13px sans-serif", color: "#ffffff",
  });
  return commands;
}
export function heatColor(t) {
  const value = clamp(t, 0, 1);
  const r = Math.round(40 + value * 215);
  const g = Math.round(180 - Math.abs(value - 0.5) * 160);
  const b = Math.round(220 - value * 200);
  return `rgb(${r},${g},${b})`;
}
export function applyRenderCommands(ctx, commands) {
  let drawn = 0;
  for (const command of commands) {
    if (command.op === "clear") {
      ctx.fillStyle = command.color;
      ctx.fillRect(0, 0, command.width, command.height);
    } else if (command.op === "rect") {
      ctx.fillStyle = command.color;
      ctx.fillRect(command.x, command.y, command.w, command.h);
    } else if (command.op === "strokeRect") {
      ctx.strokeStyle = command.color;
      ctx.lineWidth = command.lineWidth || 1;
      ctx.strokeRect(command.x, command.y, command.w, command.h);
    } else if (command.op === "text") {
      ctx.fillStyle = command.color;
      ctx.font = command.font;
      ctx.textAlign = command.align || "left";
      ctx.textBaseline = command.baseline || "alphabetic";
      ctx.fillText(command.text, command.x, command.y);
    } else {
      continue;
    }
    drawn++;
  }
  return drawn;
}
export function reportText(city) {
  const lines = [];
  lines.push(`🍩 ${city.name} (${city.title}) — ${monthName(city.month)} ${city.year}, month ${city.tickCount}`);
  lines.push(`Population ${city.population} · happiness ${city.happiness.toFixed(1)} · funds ${Math.round(city.funds)} · debt ${Math.round(city.debt)}`);
  lines.push(`Jobs ${city.employment.jobs} · filled ${city.employment.filledJobs} · unemployment ${(city.employment.unemployment * 100).toFixed(1)}%`);
  lines.push(`Demand R ${city.demand.R} / C ${city.demand.C} / I ${city.demand.I}`);
  lines.push(`Power ${city.networks.power.supplied}/${city.networks.power.demand} (cap ${city.networks.power.capacity}) · Water ${city.networks.water.supplied}/${city.networks.water.demand} (cap ${city.networks.water.capacity})`);
  lines.push(`Pollution avg ${city.pollution.average.toFixed(1)} · land value avg ${city.landValue.average.toFixed(1)} · congestion ${(city.congestion * 100).toFixed(0)}%`);
  lines.push(`Education ${city.education.toFixed(0)} · health ${city.health.toFixed(0)} · crime ${(city.crime * 100).toFixed(1)}%`);
  if (city.lastBudget) {
    lines.push(`Last month: taxes +${city.lastBudget.tax.total}, upkeep -${city.lastBudget.upkeep.total}, interest -${city.lastBudget.interest}, balance ${city.lastBudget.balance >= 0 ? "+" : ""}${city.lastBudget.balance}`);
  }
  lines.push(`Taxes R ${city.taxes.residential}% C ${city.taxes.commercial}% I ${city.taxes.industrial}% · credit ${city.credit}`);
  return lines.join("\n");
}
export function sparkline(values, width = 24) {
  if (!values.length) return "";
  const chars = "▁▂▃▄▅▆▇█";
  const slice = values.slice(-width);
  const min = Math.min(...slice);
  const max = Math.max(...slice);
  const span = max - min || 1;
  return slice.map((v) => chars[Math.round(((v - min) / span) * (chars.length - 1))]).join("");
}
