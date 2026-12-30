import { getSpecies, getWeather } from "./data.mjs";
import { snapshot, formName, stageName, timeLabel } from "./core.mjs";
import { clamp } from "./rng.mjs";

export const MOOD_FACES = {
  ecstatic: "(≧▽≦)", happy: "(´꒳`)", content: "(˘ᵕ˘)", bored: "(¬_¬)",
  sleepy: "(－ω－) zzZ", hungry: "(º﹃º)", grumpy: "(>_<)", sad: "(；ω；)", sick: "(×_×)",
};
export function needBar(value, width = 10) {
  const filled = Math.round(clamp(value, 0, 100) / 100 * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}
export function petAscii(state) {
  const species = getSpecies(state.pet.speciesId);
  const face = MOOD_FACES[state.pet.mood] ?? "(˘ᵕ˘)";
  const stage = state.pet.stage;
  const ears = stage >= 2 ? " /\\_/\\ " : "  /\\_/\\";
  const body = stage >= 3 ? " (  ☁ ☁  )" : " ( ☁ ☁ )";
  const feet = stage >= 1 ? "  u    u" : "   u  u";
  const accessory = state.pet.branch === "stamp" ? "  [pieczątka]"
    : state.pet.branch === "festival" ? "  ♪ festival ribbon"
    : state.pet.branch === "cloud" ? "  ☁ cloud scarf" : "";
  return [
    ears,
    ` ${face}${accessory}`,
    body,
    feet,
    ` ${species.cry}`,
  ];
}
export function renderAscii(state, options = {}) {
  const snap = snapshot(state);
  const width = options.width ?? 44;
  const border = "─".repeat(width);
  const lines = [];
  lines.push(`╭${border}╮`);
  lines.push(` ${snap.name} · ${snap.form} · Lv${snap.level}`);
  lines.push(` Day ${snap.day} ${snap.clock} (${snap.phase}) ${snap.weatherSymbol} ${snap.weather}`);
  lines.push(` Mood: ${snap.mood} (${snap.moodScore})  Coins: ${snap.coins}  Stamps: ${snap.stamps.length}`);
  if (snap.illness) lines.push(` Illness: ${snap.illness} — rest & care!`);
  lines.push(border);
  for (const line of petAscii(state)) lines.push(` ${line}`);
  lines.push(border);
  const labels = { hunger: "Hunger ", energy: "Energy ", hygiene: "Hygiene", fun: "Fun    ", health: "Health " };
  for (const key of Object.keys(labels)) {
    const value = Math.round(snap.needs[key]);
    lines.push(` ${labels[key]} ${needBar(value)} ${String(value).padStart(3)}`);
  }
  lines.push(` Affection ${needBar(snap.affection)} ${Math.round(snap.affection)}`);
  lines.push(` XP ${snap.xp}/${snap.xpNeeded} · stage ${stageName(state)} · hash ${snap.hash}`);
  lines.push(`╰${border}╯`);
  return lines.join("\n");
}
export function canvasCommands(state, options = {}) {
  const width = options.width ?? 640;
  const height = options.height ?? 400;
  const species = getSpecies(state.pet.speciesId);
  const weather = getWeather(state.weatherId);
  const time = timeLabel(state);
  const commands = [];
  const sky = time.isNight ? "#1d2440" : state.weatherId === "rainy" ? "#8fa8bf" : "#bfe8ff";
  commands.push({ op: "rect", x: 0, y: 0, w: width, h: height, fill: sky });
  commands.push({ op: "circle", x: width - 80, y: 64, r: 30, fill: time.isNight ? "#f5f0d8" : "#ffd93d" });
  const cloudCount = state.weatherId === "sunny" ? 3 : 6;
  for (let i = 0; i < cloudCount; i += 1) {
    const cx = 60 + i * (width - 120) / Math.max(1, cloudCount - 1);
    const cy = 46 + (i % 3) * 26;
    commands.push({ op: "cloud", x: cx, y: cy, scale: 1 + (i % 2) * 0.35, fill: "#ffffff" });
  }
  if (state.weatherId === "rainy") {
    for (let i = 0; i < 24; i += 1) {
      commands.push({ op: "line", x1: 20 + i * 26, y1: 90 + (i % 4) * 18, x2: 14 + i * 26, y2: 112 + (i % 4) * 18, stroke: "#5b84ad" });
    }
  }
  if (state.weatherId === "snowy") {
    for (let i = 0; i < 24; i += 1) {
      commands.push({ op: "circle", x: 24 + i * 26, y: 96 + (i % 5) * 22, r: 3, fill: "#ffffff" });
    }
  }
  if (state.weatherId === "rainbow") {
    const colors = ["#ff8fab", "#ffb703", "#8ecae6", "#95d5b2"];
    colors.forEach((color, i) => {
      commands.push({ op: "arc", x: width / 2, y: height - 90, r: 210 - i * 16, start: Math.PI, end: 0, stroke: color, lineWidth: 12 });
    });
  }
  commands.push({ op: "rect", x: 0, y: height - 86, w: width, h: 86, fill: "#a8dba8" });
  commands.push({ op: "ellipse", x: width / 2, y: height - 66, rx: 150, ry: 26, fill: "#ffffff" });
  const [bodyColor, accentColor, detailColor] = species.colorPalette;
  const scale = 0.8 + state.pet.stage * 0.16;
  const px = width / 2;
  const py = height - 150;
  commands.push({ op: "ellipse", x: px, y: py, rx: 72 * scale, ry: 58 * scale, fill: bodyColor });
  commands.push({ op: "circle", x: px - 46 * scale, y: py - 52 * scale, r: 18 * scale, fill: accentColor });
  commands.push({ op: "circle", x: px + 46 * scale, y: py - 52 * scale, r: 18 * scale, fill: accentColor });
  commands.push({ op: "circle", x: px - 24 * scale, y: py - 10 * scale, r: 6, fill: "#333333" });
  commands.push({ op: "circle", x: px + 24 * scale, y: py - 10 * scale, r: 6, fill: "#333333" });
  commands.push({ op: "circle", x: px - 40 * scale, y: py + 10 * scale, r: 9, fill: accentColor });
  commands.push({ op: "circle", x: px + 40 * scale, y: py + 10 * scale, r: 9, fill: accentColor });
  commands.push({ op: "arc", x: px, y: py + 6 * scale, r: 14, start: 0.15 * Math.PI, end: 0.85 * Math.PI, stroke: detailColor, lineWidth: 3 });
  if (state.pet.branch === "stamp") {
    commands.push({ op: "rect", x: px + 58 * scale, y: py + 18, w: 34, h: 34, fill: "#e63946" });
    commands.push({ op: "text", x: px + 75 * scale, y: py + 42, text: "印", size: 20, fill: "#ffffff", align: "center" });
  }
  if (state.pet.branch === "festival") {
    commands.push({ op: "text", x: px, y: py - 86 * scale, text: "♪ ♪ ♪", size: 22, fill: accentColor, align: "center" });
  }
  if (state.pet.illnessId) {
    commands.push({ op: "text", x: px + 70, y: py - 60, text: "💤 chory", size: 18, fill: time.isNight ? "#fff8ec" : "#555555", align: "left" });
  }
  const ink = time.isNight ? "#fff8ec" : "#22303c";
  const titleText = `${state.pet.name} · ${formName(state)}`;
  const dayText = `dzień ${state.day} ${time.clock} ${weather.symbol} ${weather.name}`;
  // Chmury płyną przez górę ekranu dokładnie pod HUD-em; bez kartki napis
  // z dniem i godziną ginie na białych chmurkach. Miękka półprzezroczysta
  // kartka pod tekstem (szerokość z dłuższej linii, przycięta do ramki).
  const chipW = Math.min(width - 20, Math.max(titleText.length * 11, dayText.length * 8.5) + 24);
  commands.push({ op: "rect", x: 10, y: 8, w: chipW, h: 56, r: 14, fill: time.isNight ? "rgba(29,36,64,0.55)" : "rgba(255,248,236,0.8)" });
  commands.push({ op: "text", x: 18, y: 30, text: titleText, size: 20, fill: ink, align: "left" });
  commands.push({ op: "text", x: 18, y: 56, text: dayText, size: 15, fill: ink, align: "left" });
  const needKeys = ["hunger", "energy", "hygiene", "fun", "health"];
  const needPl = { hunger: "sytość", energy: "energia", hygiene: "czystość", fun: "zabawa", health: "zdrowie" };
  needKeys.forEach((key, i) => {
    const y = height - 74 + i * 14;
    commands.push({ op: "text", x: 14, y: y + 4, text: needPl[key], size: 11, fill: "#22303c", align: "left" });
    commands.push({ op: "rect", x: 76, y, w: 110, h: 8, fill: "#e5e5e5" });
    commands.push({ op: "rect", x: 76, y, w: 110 * clamp(state.pet.needs[key], 0, 100) / 100, h: 8, fill: accentColor });
  });
  commands.push({ op: "text", x: width - 16, y: height - 16, text: `monety ${state.coins} · pieczątki ${state.stamps.length}`, size: 14, fill: "#22303c", align: "right" });
  return commands;
}
export function applyCanvasCommands(ctx, commands) {
  for (const command of commands) {
    if (command.op === "rect") {
      ctx.fillStyle = command.fill;
      if (command.r && typeof ctx.roundRect === "function") {
        ctx.beginPath();
        ctx.roundRect(command.x, command.y, command.w, command.h, command.r);
        ctx.fill();
      } else {
        ctx.fillRect(command.x, command.y, command.w, command.h);
      }
    } else if (command.op === "circle") {
      ctx.fillStyle = command.fill;
      ctx.beginPath();
      ctx.arc(command.x, command.y, command.r, 0, Math.PI * 2);
      ctx.fill();
    } else if (command.op === "ellipse") {
      ctx.fillStyle = command.fill;
      ctx.beginPath();
      ctx.ellipse(command.x, command.y, command.rx, command.ry, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (command.op === "line") {
      ctx.strokeStyle = command.stroke;
      ctx.beginPath();
      ctx.moveTo(command.x1, command.y1);
      ctx.lineTo(command.x2, command.y2);
      ctx.stroke();
    } else if (command.op === "arc") {
      ctx.strokeStyle = command.stroke;
      ctx.lineWidth = command.lineWidth ?? 2;
      ctx.beginPath();
      ctx.arc(command.x, command.y, command.r, command.start, command.end);
      ctx.stroke();
    } else if (command.op === "cloud") {
      ctx.fillStyle = command.fill;
      ctx.beginPath();
      ctx.arc(command.x, command.y, 22 * command.scale, 0, Math.PI * 2);
      ctx.arc(command.x + 26 * command.scale, command.y + 4, 17 * command.scale, 0, Math.PI * 2);
      ctx.arc(command.x - 26 * command.scale, command.y + 5, 15 * command.scale, 0, Math.PI * 2);
      ctx.fill();
    } else if (command.op === "text") {
      ctx.fillStyle = command.fill;
      ctx.font = `${command.size}px sans-serif`;
      ctx.textAlign = command.align ?? "left";
      ctx.fillText(command.text, command.x, command.y);
    }
  }
  return commands.length;
}
