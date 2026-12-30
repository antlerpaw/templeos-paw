import { clamp } from "./rng.mjs";
import { DAY_NAMES } from "./content.mjs";
import { formatTimetable } from "./schedule.mjs";
export function bar(value, max = 100, width = 16, filled = "█", empty = "░") {
  const ratio = clamp(value / max, 0, 1);
  const n = Math.round(ratio * width);
  return filled.repeat(n) + empty.repeat(width - n);
}
export function box(title, lines, width = 52) {
  const inner = width - 4;
  const out = [];
  out.push("╭" + "─".repeat(width - 2) + "╮");
  out.push("│ " + pad(title, inner) + " │");
  out.push("├" + "─".repeat(width - 2) + "┤");
  for (const line of lines) {
    for (const wrapped of wrapText(String(line), inner)) out.push("│ " + pad(wrapped, inner) + " │");
  }
  out.push("╰" + "─".repeat(width - 2) + "╯");
  return out.join("\n");
}
export function pad(str, width) {
  const s = String(str);
  const visible = [...s].length;
  return visible >= width ? [...s].slice(0, width).join("") : s + " ".repeat(width - visible);
}
export function wrapText(text, width) {
  const words = String(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines = [];
  let current = "";
  for (const w of words) {
    if ([...current].length + [...w].length + 1 > width && current) {
      lines.push(current);
      current = w;
    } else {
      current = current ? current + " " + w : w;
    }
  }
  if (current) lines.push(current);
  return lines;
}
export function renderHud(state) {
  const p = state.player;
  const lines = [
    state.calendarLabel + "   weather: " + state.weather.name,
    "energy " + bar(p.energy) + " " + Math.round(p.energy),
    "mood   " + bar(p.mood) + " " + Math.round(p.mood),
    "focus  " + bar(p.focus * 100) + " " + Math.round(p.focus * 100),
    "coins  " + state.wallet.coins + "c    stamps " + Object.keys(state.quests.stamps).length,
    "festival readiness " + bar(state.festival.readiness) + " " + Math.round(state.festival.readiness),
  ];
  return box("☁ Cloudbell School — " + p.name, lines);
}
export function renderDayPlan(plan) {
  const lines = [plan.label + " (" + plan.dayName + ")"];
  for (const lesson of plan.lessons) {
    lines.push(lesson.label + " " + lesson.short.padEnd(5) + lesson.room.padEnd(9) + lesson.topic + (lesson.isExam ? "  [EXAM]" : ""));
  }
  lines.push("12:00 LUNCH courtyard / sata andagi");
  lines.push("15:00 CLUB  gentle club time");
  for (const e of plan.events) lines.push("★ " + e.label);
  return box("Today at school", lines);
}
export function renderTimetable(grid) {
  return box("Weekly timetable", formatTimetable(grid).split("\n"));
}
export function renderMastery(mastery) {
  const lines = Object.values(mastery)
    .sort((a, b) => b.level - a.level)
    .map((e) => e.subjectId.padEnd(11) + bar(e.level, 100, 14) + " " + String(Math.round(e.level)).padStart(3));
  return box("Subject mastery", lines);
}
export function renderFriends(npcs, limit = 8) {
  const sorted = [...npcs].sort((a, b) => b.affinity - a.affinity).slice(0, limit);
  const lines = sorted.map((n) => n.firstName.padEnd(9) + bar(n.affinity, 100, 12, "♥", "·") + " " + Math.round(n.affinity) + "  " + n.hobby);
  return box("Friends", lines.length ? lines : ["no friends yet... say hello slowly"]);
}
export function renderStampBook(book) {
  const lines = [];
  for (let i = 0; i < book.length; i += 2) {
    const a = book[i];
    const b = book[i + 1];
    const fmt = (s) => s ? (s.owned ? s.icon : "·") + " " + pad(s.name, 20) : "";
    lines.push(fmt(a) + " " + fmt(b));
  }
  return box("Stamp book", lines);
}
export function renderCourtyard(state, width = 46, height = 12) {
  const grid = Array.from({ length: height }, () => new Array(width).fill(" "));
  const put = (x, y, ch) => {
    if (x >= 0 && x < width && y >= 0 && y < height) grid[y][x] = ch;
  };
  const text = (x, y, s) => [...s].forEach((ch, i) => put(x + i, y, ch));
  for (let x = 0; x < width; x++) put(x, height - 1, "─");
  text(2, 1, "☁   ☁      ☁");
  text(3, 3, "╭────────╮");
  text(3, 4, "│ SCHOOL │");
  text(3, 5, "│  ♡ ♡   │");
  text(3, 6, "╰──┬──┬──╯");
  text(30, 4, "✿ ✿ ✿");
  text(30, 5, " grass");
  if (state.festival.deerInvited || state.counters?.deer > 0) text(33, 7, "(\\_/) deer guest");
  text(8, 8, "● sata andagi stall");
  text(8, 9, "☁ cloud bench");
  const day = state.day ?? 0;
  put(20 + (day % 10), 8, "☺");
  if (state.weather?.id === "rain") {
    for (let i = 0; i < width; i += 4) put(i, 2 + (i % 3), "╱");
  }
  if (state.weather?.id === "rainbow") text(24, 1, "🌈".slice(0, 2) + " rainbow");
  return grid.map((r) => r.join("")).join("\n");
}
export function renderAll(state) {
  return [renderHud(state), renderDayPlan(state.today), renderMastery(state.mastery), renderFriends(state.npcs), renderCourtyard(state)].join("\n\n");
}
export class HeadlessCanvas {
  constructor(width = 480, height = 320) {
    this.width = width;
    this.height = height;
    this.commands = [];
  }
  clear(color = "#eaf4ff") {
    this.commands.push({ op: "clear", color });
    return this;
  }
  rect(x, y, w, h, color, r = 0) {
    this.commands.push({ op: "rect", x, y, w, h, color, r });
    return this;
  }
  circle(x, y, r, color) {
    this.commands.push({ op: "circle", x, y, r, color });
    return this;
  }
  ellipse(x, y, rx, ry, color) {
    this.commands.push({ op: "ellipse", x, y, rx, ry, color });
    return this;
  }
  line(x1, y1, x2, y2, color, width = 2) {
    this.commands.push({ op: "line", x1, y1, x2, y2, color, width });
    return this;
  }
  text(str, x, y, color = "#33415c", size = 14, align = "left") {
    this.commands.push({ op: "text", text: String(str), x, y, color, size, align });
    return this;
  }
  cloud(x, y, scale = 1, color = "#ffffff") {
    this.ellipse(x, y, 34 * scale, 18 * scale, color);
    this.ellipse(x - 24 * scale, y + 5 * scale, 22 * scale, 13 * scale, color);
    this.ellipse(x + 25 * scale, y + 5 * scale, 24 * scale, 14 * scale, color);
    return this;
  }
  deer(x, y, scale = 1) {
    this.ellipse(x, y, 26 * scale, 16 * scale, "#d9a066");
    this.circle(x + 26 * scale, y - 16 * scale, 12 * scale, "#e3b07c");
    this.line(x + 22 * scale, y - 26 * scale, x + 16 * scale, y - 40 * scale, "#8a5a33", 3);
    this.line(x + 30 * scale, y - 26 * scale, x + 36 * scale, y - 40 * scale, "#8a5a33", 3);
    this.circle(x + 30 * scale, y - 18 * scale, 2.4 * scale, "#333333");
    this.line(x - 14 * scale, y + 13 * scale, x - 14 * scale, y + 30 * scale, "#b57f4a", 4);
    this.line(x + 14 * scale, y + 13 * scale, x + 14 * scale, y + 30 * scale, "#b57f4a", 4);
    return this;
  }
  stamp(x, y, icon, owned = true) {
    this.circle(x, y, 17, owned ? "#ffd9e8" : "#e6e9f0");
    this.text(icon, x, y + 6, owned ? "#b23a6d" : "#9aa3b2", 18, "center");
    return this;
  }
  progressBar(x, y, w, ratio, color = "#7fb2e5") {
    this.rect(x, y, w, 12, "#e6eef7");
    this.rect(x, y, Math.round(w * clamp(ratio, 0, 1)), 12, color);
    return this;
  }
  toCommands() {
    return [...this.commands];
  }
  rasterize(cols = 64, rows = 24) {
    const grid = Array.from({ length: rows }, () => new Array(cols).fill(" "));
    const sx = (x) => clamp(Math.floor((x / this.width) * cols), 0, cols - 1);
    const sy = (y) => clamp(Math.floor((y / this.height) * rows), 0, rows - 1);
    for (const cmd of this.commands) {
      if (cmd.op === "rect") {
        for (let y = sy(cmd.y); y <= sy(cmd.y + cmd.h); y++) for (let x = sx(cmd.x); x <= sx(cmd.x + cmd.w); x++) grid[y][x] = "▓";
      } else if (cmd.op === "circle" || cmd.op === "ellipse") {
        grid[sy(cmd.y)][sx(cmd.x)] = "●";
      } else if (cmd.op === "text") {
        const y = sy(cmd.y);
        [...cmd.text].slice(0, 24).forEach((ch, i) => {
          const x = sx(cmd.x) + i;
          if (x < cols) grid[y][x] = ch;
        });
      } else if (cmd.op === "line") {
        grid[sy(cmd.y1)][sx(cmd.x1)] = "╱";
        grid[sy(cmd.y2)][sx(cmd.x2)] = "╱";
      }
    }
    return grid.map((r) => r.join("")).join("\n");
  }
  applyTo(ctx) {
    for (const cmd of this.commands) {
      if (cmd.op === "clear") {
        ctx.fillStyle = cmd.color;
        ctx.fillRect(0, 0, this.width, this.height);
      } else if (cmd.op === "rect") {
        ctx.fillStyle = cmd.color;
        if (cmd.r && typeof ctx.roundRect === "function") {
          ctx.beginPath();
          ctx.roundRect(cmd.x, cmd.y, cmd.w, cmd.h, cmd.r);
          ctx.fill();
        } else {
          ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
        }
      } else if (cmd.op === "circle") {
        ctx.fillStyle = cmd.color;
        ctx.beginPath();
        ctx.arc(cmd.x, cmd.y, cmd.r, 0, Math.PI * 2);
        ctx.fill();
      } else if (cmd.op === "ellipse") {
        ctx.fillStyle = cmd.color;
        ctx.beginPath();
        ctx.ellipse(cmd.x, cmd.y, cmd.rx, cmd.ry, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (cmd.op === "line") {
        ctx.strokeStyle = cmd.color;
        ctx.lineWidth = cmd.width;
        ctx.beginPath();
        ctx.moveTo(cmd.x1, cmd.y1);
        ctx.lineTo(cmd.x2, cmd.y2);
        ctx.stroke();
      } else if (cmd.op === "text") {
        ctx.fillStyle = cmd.color;
        ctx.font = cmd.size + "px sans-serif";
        ctx.textAlign = cmd.align;
        ctx.fillText(cmd.text, cmd.x, cmd.y);
      }
    }
    return ctx;
  }
}
export function drawSchoolScene(state, width = 640, height = 400) {
  const c = new HeadlessCanvas(width, height);
  c.clear(state.weather?.id === "rain" ? "#cfdcec" : "#eaf4ff");
  c.cloud(90, 55, 1);
  c.cloud(300, 42, 0.8);
  c.cloud(520, 66, 1.15);
  c.rect(0, height - 70, width, 70, "#bfe3b4");
  c.rect(70, 150, 240, 180, "#fff3d6");
  c.line(55, 150, 190, 95, "#c96f4a", 10);
  c.line(190, 95, 325, 150, "#c96f4a", 10);
  c.rect(165, 255, 50, 75, "#a9744f");
  for (let r = 0; r < 2; r++) for (let col = 0; col < 3; col++) c.rect(95 + col * 70, 180 + r * 55, 38, 34, "#bfe0f5");
  c.text("Cloudbell School", 190, 140, "#5a4632", 18, "center");
  c.deer(500, 300, 1.1);
  c.circle(410, 315, 16, "#ffd9e8");
  c.text("☺", 410, 322, "#b23a6d", 20, "center");
  const dayText = state.calendarLabel ?? "";
  const coinsText = "coins " + (state.wallet?.coins ?? 0) + "c";
  // Biała chmurka przy (90, 55) siedzi dokładnie pod napisem coins (20, 52)
  // i napis ginie na niej. Miękka półprzezroczysta kartka pod HUD-em, jak
  // w pet: szerokość z dłuższej linii, przycięta do ramki.
  const chipW = Math.min(width - 24, Math.max(dayText.length * 9, coinsText.length * 7.5) + 24);
  c.rect(12, 8, chipW, 52, "rgba(255,248,236,0.82)", 14);
  c.text(dayText, 20, 28, "#33415c", 16);
  c.text(coinsText, 20, 52, "#33415c", 14);
  c.progressBar(20, height - 34, 180, (state.player?.energy ?? 50) / 100, "#8fd6a8");
  c.progressBar(220, height - 34, 180, (state.festival?.readiness ?? 0) / 100, "#f2a7c3");
  c.text("energy", 20, height - 40, "#33415c", 11);
  c.text("festival", 220, height - 40, "#33415c", 11);
  const stamps = Object.values(state.quests?.stamps ?? {});
  stamps.slice(0, 8).forEach((s, i) => c.stamp(450 + i * 24, 34, s.icon, true));
  if (state.weather?.id === "rain") {
    for (let i = 0; i < 26; i++) c.line(20 + i * 24, 90 + (i % 5) * 22, 14 + i * 24, 112 + (i % 5) * 22, "#7fa8c9", 2);
  }
  if (state.weather?.id === "rainbow") {
    ["#f28b82", "#fbbc04", "#8fd6a8", "#7fb2e5"].forEach((color, i) => c.line(360, 150 - i * 8, 620, 70 - i * 8, color, 5));
  }
  return c;
}
export function weekdayHeader() {
  return DAY_NAMES.slice(0, 5).join(" ");
}
