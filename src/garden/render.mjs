// Headless rendering: ASCII garden, HUD panels and a canvas command list
// (plain data ops a browser/canvas front-end can execute verbatim).
import { clamp, round2 } from "./rng.mjs";
import { displayName, getPlant } from "./catalog.mjs";
import { describeWeather, forecast, moonPhase } from "./weather.mjs";
import { soilQuality } from "./soil.mjs";
import { STAGE_GLYPHS } from "./plants.mjs";
import { inventoryList } from "./economy.mjs";
import { stampAlbum, socialSummary } from "./npc.mjs";

export const PALETTE = Object.freeze({
  soilDry: "#c9a06c", soilWet: "#7a5636", soilTilled: "#9a7048",
  grass: "#8fce62", water: "#6db8e8", cloud: "#f4f8ff", ink: "#2e2a26",
  accent: "#f2a65a", good: "#3fae6a", bad: "#e04848", gold: "#f7c948",
  sky: "#bfe3ff", night: "#2b3350",
});

export function cellGlyph(plot) {
  if (plot.decor) {
    return { "bee-hive": "🐝", scarecrow: "🧑", "cloud-lantern": "🏮" }[plot.decor] || "🎀";
  }
  if (plot.plant) {
    const def = getPlant(plot.plant.plantId);
    if (plot.plant.stage === "withered") return "🥀";
    if (plot.plant.progress >= 1) return def.glyph;
    if (plot.pest && plot.pest.scouted) return "🐛";
    return STAGE_GLYPHS[plot.plant.stage] || "🌱";
  }
  if (plot.tilled) return plot.moisture > 0.6 ? "🟫" : "⬜";
  return plot.weed > 0.6 ? "🌾" : "🟩";
}

export function cellChar(plot) {
  if (plot.decor) return "*";
  if (plot.plant) {
    if (plot.plant.stage === "withered") return "x";
    if (plot.plant.progress >= 1) return getPlant(plot.plant.plantId).name[0].toUpperCase();
    return ["s", "t", "y", "g", "b"][Math.min(4, Math.floor(plot.plant.progress * 5))];
  }
  if (plot.tilled) return plot.moisture > 0.6 ? "#" : "=";
  return plot.weed > 0.6 ? '"' : ".";
}

export function renderAscii(state, opts = {}) {
  const { width, height } = state.grid;
  const lines = [];
  const header = opts.header !== false;
  if (header) {
    lines.push(`☁️ ogród sata andagi — dzień ${state.day} (${state.weather.season})`);
    lines.push(describeWeather(state.weather));
    lines.push(`🪙 ${state.wallet.coins}  ⚡ ${Math.round(state.energy)}/${state.maxEnergy}`
      + `  ⭐ poz. ${state.level}  🦌 zaufanie ${state.social.deer.trust}`);
  }
  const border = "+" + "-".repeat(width * 2 + 1) + "+";
  lines.push(border);
  for (let y = 0; y < height; y++) {
    let row = "| ";
    for (let x = 0; x < width; x++) {
      const plot = state.grid.plots[y * width + x];
      row += (opts.emoji ? cellGlyph(plot) : cellChar(plot)) + " ";
    }
    lines.push(row + "|");
  }
  lines.push(border);
  if (opts.legend) {
    lines.push("legenda: . dzikie  = zaorane  # mokre  s/t/y/g/b wzrost  WIELKA = gotowe  x uschłe");
  }
  const ready = state.grid.plots.filter((p) => p.plant?.progress >= 1);
  if (ready.length) {
    lines.push(`✨ gotowe do zbioru: ${ready.map((p) =>
      `${getPlant(p.plant.plantId).name} (${p.x},${p.y})`).join(", ")}`);
  }
  const thirsty = state.grid.plots.filter((p) => p.plant && p.moisture < 0.25);
  if (thirsty.length) lines.push(`💧 spragnione grządki: ${thirsty.length}`);
  const infested = state.grid.plots.filter((p) => p.pest?.scouted);
  if (infested.length) lines.push(`🐛 szkodniki na: ${infested.map((p) => `(${p.x},${p.y})`).join(" ")}`);
  return lines.join("\n");
}

export function renderMinimap(state) {
  const rows = [];
  for (let y = 0; y < state.grid.height; y++) {
    let row = "";
    for (let x = 0; x < state.grid.width; x++) {
      row += cellChar(state.grid.plots[y * state.grid.width + x]);
    }
    rows.push(row);
  }
  return rows.join("\n");
}

export function progressBar(value, width = 12, fill = "█", empty = "░") {
  const n = Math.round(clamp(value, 0, 1) * width);
  return fill.repeat(n) + empty.repeat(width - n);
}

export function heartsBar(hearts, max = 10) {
  return "♥".repeat(Math.min(hearts, max)) + "♡".repeat(Math.max(0, max - hearts));
}

export function renderHud(state) {
  const moon = moonPhase(state.day);
  return [
    `dzień ${state.day} · ${state.weather.season} · ${describeWeather(state.weather)}`,
    `księżyc: ${moon.glyph} ${moon.name}`,
    `monety ${state.wallet.coins}${state.wallet.debt ? ` (dług ${state.wallet.debt})` : ""}`
      + ` · energia ${progressBar(state.energy / state.maxEnergy)} ${Math.round(state.energy)}`,
    `poziom ${state.level} · xp ${state.xp}/${state.level * 120}`,
    `pieczątki ${state.social.stamps.length} · jelonek 🦌 ${state.social.deer.trust}/100`,
  ].join("\n");
}

export function renderInventory(state, limit = 14) {
  const items = inventoryList(state.inventory).slice(0, limit);
  if (!items.length) return "koszyk pusty…";
  const lines = items.map((e) => `  ${e.name} ×${e.qty}  (~${e.baseValue}🪙)`);
  return ["🧺 koszyk:", ...lines].join("\n");
}

export function renderShop(state) {
  if (!state.shop.length) return "sklep zamknięty (chmury zasłoniły szyld)";
  const lines = state.shop.map((s) => `  ${displayName(s.id)} ×${s.qty} — ${s.price}🪙`);
  return ["🏪 sklepik:", ...lines].join("\n");
}

export function renderQuests(state) {
  const open = state.quests.filter((q) => q.status === "open" || q.status === "ready");
  if (!open.length) return "brak questów — cisza i chmury";
  return open.map((q) => `${q.status === "ready" ? "✅" : "📌"} ${q.title} `
    + `[${q.progress}/${q.qty}] do dnia ${q.dueDay}`).join("\n");
}

export function renderFriends(state) {
  const summary = socialSummary(state.social);
  return summary.friends.map((f) =>
    `${f.glyph} ${f.name} ${heartsBar(f.hearts)} ${f.label}`).join("\n");
}

export function renderStamps(state) {
  return stampAlbum(state.social).map((s) =>
    `${s.owned ? s.glyph : "⬜"} ${s.name}${s.count > 1 ? ` ×${s.count}` : ""}`).join("\n");
}

export function renderForecast(state, days = 4) {
  const fc = forecast(state.weather, days, state.rng);
  return fc.map((f) => `dzień ${f.day}: ${f.glyph} ${f.temp}°C deszcz ${Math.round(f.rainChance * 100)}%`)
    .join("\n");
}

export function renderEvents(state, limit = 8) {
  return state.events.slice(-limit)
    .map((e) => `[dzień ${e.day}] ${e.text || e.kind}`).join("\n");
}

export function wrapText(text, width = 42) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    if ((line + " " + word).trim().length > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = (line + " " + word).trim();
    }
  }
  if (line) lines.push(line);
  return lines.join("\n");
}

// --- Canvas command list --------------------------------------------------
export function soilColor(plot) {
  if (!plot.tilled && !plot.plant) return PALETTE.grass;
  if (plot.moisture > 0.65) return PALETTE.soilWet;
  if (plot.moisture < 0.25) return PALETTE.soilDry;
  return PALETTE.soilTilled;
}

export function canvasCommands(state, opts = {}) {
  const cell = opts.cellSize ?? 48;
  const pad = opts.padding ?? 16;
  const hudH = 56;
  const w = pad * 2 + state.grid.width * cell;
  const h = pad * 2 + hudH + state.grid.height * cell;
  const cmds = [];
  const night = opts.night || false;
  cmds.push({ op: "resize", width: w, height: h });
  cmds.push({ op: "rect", x: 0, y: 0, w, h, fill: night ? PALETTE.night : PALETTE.sky });
  // Drifting clouds in the sky band.
  for (let i = 0; i < 4; i++) {
    const cx = ((state.day * 23 + i * 137) % Math.max(1, w)) ;
    cmds.push({ op: "cloud", x: cx, y: 14 + (i % 2) * 16, r: 16 + i * 3,
      fill: PALETTE.cloud, alpha: 0.85 });
  }
  const dayText = `dzień ${state.day} ${state.weather.glyph}`;
  const coinsText = `🪙 ${state.wallet.coins}  ⚡ ${Math.round(state.energy)}  ⭐ ${state.level}`;
  // Miękka kartka pod HUD-em: chmurki dryfują przez pas nieba (y 14/30)
  // i bez niej napis dzień/monety ginie na białym (a nocą na ciemnym tle).
  const chipW = Math.min(w - pad * 2,
    Math.max(dayText.length * 9.5, coinsText.length * 8) + 20);
  cmds.push({ op: "rect", x: pad - 8, y: 6, w: chipW, h: 46,
    fill: "rgba(255,248,236,0.82)", radius: 14 });
  cmds.push({ op: "text", x: pad, y: 24, text: dayText,
    fill: PALETTE.ink, font: "bold 16px sans-serif" });
  cmds.push({ op: "text", x: pad, y: 44, text: coinsText,
    fill: PALETTE.ink, font: "14px sans-serif" });
  for (const plot of state.grid.plots) {
    const x = pad + plot.x * cell;
    const y = pad + hudH + plot.y * cell;
    cmds.push({ op: "rect", x: x + 2, y: y + 2, w: cell - 4, h: cell - 4,
      fill: soilColor(plot), radius: 8 });
    if (plot.moisture > 0.15) {
      cmds.push({ op: "rect", x: x + 4, y: y + cell - 10, w: (cell - 8) * plot.moisture,
        h: 4, fill: PALETTE.water, radius: 2 });
    }
    if (plot.plant) {
      const def = getPlant(plot.plant.plantId);
      const scale = 0.35 + plot.plant.progress * 0.65;
      cmds.push({ op: "text", x: x + cell / 2, y: y + cell / 2 + 6, align: "center",
        text: plot.plant.progress >= 1 ? def.glyph : STAGE_GLYPHS[plot.plant.stage],
        font: `${Math.round(cell * 0.55 * scale)}px sans-serif` });
      if (plot.plant.progress < 1) {
        cmds.push({ op: "rect", x: x + 6, y: y + 5, w: (cell - 12) * plot.plant.progress,
          h: 3, fill: PALETTE.good, radius: 2 });
      }
      if (plot.plant.health < 0.45) {
        cmds.push({ op: "text", x: x + cell - 10, y: y + 14, text: "💧", font: "11px sans-serif" });
      }
      if (plot.plant.genes.mutation) {
        cmds.push({ op: "sparkle", x: x + cell / 2, y: y + cell / 2, r: cell * 0.4,
          fill: PALETTE.gold });
      }
    } else if (plot.decor) {
      cmds.push({ op: "text", x: x + cell / 2, y: y + cell / 2 + 6, align: "center",
        text: cellGlyph(plot), font: `${Math.round(cell * 0.5)}px sans-serif` });
    }
    if (plot.pest?.scouted) {
      cmds.push({ op: "text", x: x + 8, y: y + 14, text: "🐛", font: "12px sans-serif" });
    }
    if (opts.debug) {
      cmds.push({ op: "text", x: x + 4, y: y + cell - 14,
        text: `${Math.round(soilQuality(plot) * 100)}`, fill: PALETTE.ink,
        font: "9px monospace" });
    }
  }
  if (state.weather.rain > 0.1) {
    const drops = Math.round(state.weather.rain * 60);
    for (let i = 0; i < drops; i++) {
      const rx = (i * 53 + state.day * 31) % w;
      const ry = (i * 37) % h;
      cmds.push({ op: "line", x1: rx, y1: ry, x2: rx - 3, y2: ry + 9,
        stroke: PALETTE.water, alpha: 0.6 });
    }
  }
  if (state.social.deer.lastVisitDay === state.day) {
    cmds.push({ op: "text", x: w - pad - 30, y: pad + hudH + 24, text: "🦌",
      font: "28px sans-serif" });
  }
  return { width: w, height: h, commands: cmds };
}

// Execute command list on any ctx-like object (real canvas or a recorder).
export function drawCommands(ctx, render) {
  let drawn = 0;
  for (const cmd of render.commands) {
    ctx.save?.();
    if (cmd.alpha !== undefined && "globalAlpha" in ctx) ctx.globalAlpha = cmd.alpha;
    switch (cmd.op) {
      case "resize":
        if ("canvas" in ctx && ctx.canvas) { ctx.canvas.width = cmd.width; ctx.canvas.height = cmd.height; }
        break;
      case "rect":
        ctx.fillStyle = cmd.fill;
        if (cmd.radius && ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(cmd.x, cmd.y, cmd.w, cmd.h, cmd.radius);
          ctx.fill();
        } else ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
        break;
      case "text":
        if (cmd.fill) ctx.fillStyle = cmd.fill;
        if (cmd.font) ctx.font = cmd.font;
        if (cmd.align) ctx.textAlign = cmd.align;
        ctx.fillText(cmd.text, cmd.x, cmd.y);
        break;
      case "line":
        ctx.strokeStyle = cmd.stroke;
        ctx.beginPath();
        ctx.moveTo(cmd.x1, cmd.y1);
        ctx.lineTo(cmd.x2, cmd.y2);
        ctx.stroke();
        break;
      case "cloud":
        ctx.fillStyle = cmd.fill;
        ctx.beginPath();
        ctx.arc(cmd.x, cmd.y, cmd.r, 0, Math.PI * 2);
        ctx.arc(cmd.x + cmd.r, cmd.y + 3, cmd.r * 0.75, 0, Math.PI * 2);
        ctx.arc(cmd.x - cmd.r, cmd.y + 3, cmd.r * 0.7, 0, Math.PI * 2);
        ctx.fill();
        break;
      case "sparkle":
        ctx.fillStyle = cmd.fill;
        ctx.fillText("✨", cmd.x, cmd.y);
        break;
      default:
        break;
    }
    ctx.restore?.();
    drawn++;
  }
  return drawn;
}

export function renderSummaryCard(state) {
  return [renderHud(state), "", renderAscii(state, { header: false, legend: true }),
    "", renderQuests(state)].join("\n");
}

export function qualityColor(score) {
  if (score >= 0.8) return PALETTE.gold;
  if (score >= 0.6) return PALETTE.good;
  if (score >= 0.4) return PALETTE.accent;
  return PALETTE.bad;
}

export function frameStats(render) {
  const byOp = {};
  for (const c of render.commands) byOp[c.op] = (byOp[c.op] || 0) + 1;
  return { width: render.width, height: render.height,
    commands: render.commands.length, byOp, aspect: round2(render.width / render.height) };
}

// --- Inspector panels. ----------------------------------------------------
export function renderPlotInspector(state, x, y) {
  const plot = state.grid.plots[y * state.grid.width + x];
  if (!plot) return "poza ogrodem… tam są tylko chmury";
  const lines = [`grządka (${x},${y}) — ${plot.soilType}`,
    `wilgotność ${progressBar(plot.moisture)} ${Math.round(plot.moisture * 100)}%`,
    `NPK n ${progressBar(plot.nutrients.n)} p ${progressBar(plot.nutrients.p)}`
      + ` k ${progressBar(plot.nutrients.k)}`,
    `pH ${plot.ph} · próchnica ${Math.round(plot.organic * 100)}%`
      + ` · chwasty ${Math.round(plot.weed * 100)}% · jakość ${Math.round(soilQuality(plot) * 100)}%`];
  if (plot.plant) {
    const def = getPlant(plot.plant.plantId);
    lines.push(`${def.glyph} ${def.name} — ${plot.plant.stage}`
      + ` ${progressBar(plot.plant.progress)} ${Math.round(plot.plant.progress * 100)}%`);
    lines.push(`zdrowie ${progressBar(plot.plant.health)}`
      + (plot.plant.genes.mutation ? ` · mutacja: ${plot.plant.genes.mutation} ✨` : ""));
    if (plot.pest) lines.push(`🐛 ${plot.pest.pestId} ${Math.round(plot.pest.severity * 100)}%`);
  } else if (plot.decor) {
    lines.push(`dekoracja: ${plot.decor}`);
  } else {
    lines.push(plot.tilled ? "zaorana, czeka na nasiona" : "dzika — zaoraj ją");
  }
  return lines.join("\n");
}

export function renderCalendar(state) {
  const lines = [`📅 dzień ${state.day} (${state.weather.season})`];
  for (let i = 0; i < 14; i++) {
    const day = state.day + i;
    const marks = [];
    if (i === 0) marks.push("dziś");
    const moon = moonPhase(day);
    if (moon.isFull) marks.push("pełnia 🌕");
    lines.push(`  dzień ${day}${marks.length ? " · " + marks.join(", ") : ""}`);
  }
  return lines.join("\n");
}

export function renderSoilMap(state) {
  const rows = [];
  for (let y = 0; y < state.grid.height; y++) {
    let row = "";
    for (let x = 0; x < state.grid.width; x++) {
      const q = soilQuality(state.grid.plots[y * state.grid.width + x]);
      row += q >= 0.75 ? "█" : q >= 0.55 ? "▓" : q >= 0.35 ? "▒" : "░";
    }
    rows.push(row);
  }
  return ["mapa jakości ziemi (█ najlepsza):", ...rows].join("\n");
}

export function renderMoistureMap(state) {
  const rows = [];
  for (let y = 0; y < state.grid.height; y++) {
    let row = "";
    for (let x = 0; x < state.grid.width; x++) {
      const m = state.grid.plots[y * state.grid.width + x].moisture;
      row += m >= 0.8 ? "~" : m >= 0.55 ? "≈" : m >= 0.3 ? "-" : ".";
    }
    rows.push(row);
  }
  return ["mapa wilgotności (~ mokro, . sucho):", ...rows].join("\n");
}
