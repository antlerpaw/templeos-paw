import { getRecipe, getFestival, WEATHERS } from "./catalog.mjs";
import { cloudDrift, clamp } from "./rng.mjs";
import { decorStats, cafeSnapshot } from "./simulation.mjs";
import { stampCardView } from "./customers.mjs";
export function bar(value, max, width = 18, filled = "█", empty = "░") {
  const ratio = max > 0 ? clamp(value / max, 0, 1) : 0;
  const count = Math.round(ratio * width);
  return filled.repeat(count) + empty.repeat(width - count);
}
export function money(value) {
  return `${Number(value).toFixed(2).replace(".", ",")} zł`;
}
export function seasonName(id) {
  return { spring: "wiosna", summer: "lato", autumn: "jesień", winter: "zima" }[id] ?? "—";
}
export function weatherName(id) {
  return WEATHERS.find((weather) => weather.id === id)?.name ?? "—";
}
export function clockText(minute) {
  const hour = Math.floor(minute / 60) % 24;
  const min = Math.floor(minute % 60);
  return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
export function cloudLine(seed, tick, width = 46) {
  const drift = cloudDrift(seed, tick);
  const offset = Math.floor(drift * Math.max(0, width - 14));
  const cloud = tick % 3 === 0 ? "☁  ☁" : tick % 3 === 1 ? "  ☁ ☁" : "☁   ☁";
  return `${" ".repeat(offset)}${cloud}`.padEnd(width, " ").slice(0, width);
}
export function jelonekAscii(mood = "happy") {
  if (mood === "sleepy") return ["  /\\_/\\   ", " ( -.- )  ", "  > ♡ <   ", "  /| |\\   "];
  if (mood === "stamp") return ["  /\\_/\\   ", " ( ^.^ )✦ ", "  > ● <   ", "  /| |\\   "];
  return ["  /\\_/\\   ", " ( ^ω^ )  ", "  > ♡ <   ", "  /| |\\   "];
}
export function sataAscii(count = 3) {
  const pieces = [];
  for (let i = 0; i < count; i += 1) pieces.push(i % 2 ? "◍" : "●");
  return pieces.join(" ");
}
export function renderAscii(state, options = {}) {
  const snap = cafeSnapshot(state);
  const decor = decorStats(state);
  const width = options.width ?? 58;
  const lines = [];
  const border = "═".repeat(width);
  lines.push(`╔${border}╗`);
  lines.push(padLine(`☁ ${state.name}  dzień ${state.day}  ${clockText(state.minute)}  ${seasonName(state.season)}/${state.weather.name}`, width));
  lines.push(padLine(cloudLine(state.seed, state.day * 10 + Math.floor(state.minute / 30), width - 2), width));
  lines.push(padLine(`kasa ${money(snap.cash)}  reputacja ${snap.reputation} ${bar(snap.reputation, 100, 14)}`, width));
  lines.push(padLine(`poziom ${snap.level}  obsłużeni ${snap.servedTotal}  utraceni ${snap.lostTotal}  kolejka ${snap.queue}`, width));
  lines.push(padLine(`urok ${decor.cute}  komfort ${decor.comfort}  dekoracje ${decor.count}  wolne miejsca ${snap.seatsFree}`, width));
  if (snap.festival) lines.push(padLine(`✦ festiwal: ${getFestival(snap.festival).name} ✦`, width));
  lines.push(padLine(seatMap(state), width));
  const jelonek = jelonekAscii(snap.festival ? "stamp" : "happy");
  lines.push(padLine(`${jelonek[0]}   sata andagi: ${sataAscii(5)}`, width));
  lines.push(padLine(`${jelonek[1]}   pieczątki czekają na gości...`, width));
  lines.push(padLine(`${jelonek[2]}   spiżarnia: ${snap.inventoryHealth.score}/100`, width));
  lines.push(padLine(`${jelonek[3]}   zamówienia aktywne: ${snap.activeOrders}`, width));
  const top = Object.entries(state.salesByRecipe).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (top.length) {
    lines.push(padLine("bestsellery:", width));
    for (const [recipeId, sold] of top) lines.push(padLine(`  ${getRecipe(recipeId).name}: ${sold}`, width));
  }
  lines.push(`╚${border}╝`);
  return lines.join("\n");
}
export function padLine(text, width) {
  const clean = String(text).slice(0, width);
  return `║ ${clean.padEnd(width - 2, " ")} ║`;
}
export function seatMap(state) {
  const symbols = { window: "□", sofa: "▭", table: "○", counter: "▤", "cloud-corner": "☁" };
  return state.seats.map((seat) => (seat.occupiedBy ? "●" : symbols[seat.kind] ?? "○")).join(" ");
}
export function renderMenuBoard(state, limit = 10) {
  const lines = [`menu — ${state.name}`, "─".repeat(44)];
  const items = Object.values(state.menu.items).filter((item) => item.available);
  items.sort((a, b) => Number(b.featured) - Number(a.featured) || b.sold - a.sold);
  for (const item of items.slice(0, limit)) {
    const recipe = getRecipe(item.recipeId);
    const star = item.featured ? "✦" : " ";
    const discount = item.discount ? ` -${Math.round(item.discount * 100)}%` : "";
    lines.push(`${star} ${recipe.name.padEnd(28, ".")} ${money(item.price)}${discount}`);
  }
  return lines.join("\n");
}
export function renderStampCard(card, name = "gość") {
  return [`karta pieczątek: ${name}`, stampCardView(card), `pieczątki: ${card.stamps}  nagrody: ${card.rewardsClaimed}`].join("\n");
}
export function renderDayReport(result) {
  const lines = [];
  lines.push(`dzień ${result.day} (${seasonName(result.season)}, ${weatherName(result.weather)})${result.festival ? ` festiwal ${getFestival(result.festival).name}` : ""}`);
  lines.push(`goście: przybyli ${result.arrivals}, obsłużeni ${result.served}, utraceni ${result.lost}`);
  lines.push(`ocena: ${result.averageSatisfaction ?? "-"}  reputacja: ${result.reputation}`);
  lines.push(`przychód ${money(result.income)}  wydatki ${money(Math.abs(result.expenses))}  zysk ${money(result.profit)}`);
  lines.push(`kasa: ${money(result.cash)}  spiżarnia: ${result.inventoryHealth.score}/100`);
  if (result.claimedQuests?.length) lines.push(`zadania: ${result.claimedQuests.map((q) => q.name).join(", ")}`);
  if (result.challenge) lines.push(`wyzwanie dnia: ${result.challenge.text} (${result.challenge.progress}/${result.challenge.target})`);
  return lines.join("\n");
}
export function canvasCommands(state, options = {}) {
  // Lay out once in the browser canvas coordinate system, then fit other viewports.
  const width = 960, height = 540;
  const snap = cafeSnapshot(state);
  const commands = [];
  commands.push({ op: "rect", x: 0, y: 0, w: width, h: height, fill: "#fff4f7" });
  commands.push({ op: "rect", x: 0, y: height * 0.72, w: width, h: height * 0.28, fill: "#f6d9c8" });
  for (let i = 0; i < 6; i += 1) {
    const drift = cloudDrift(state.seed, state.day * 7 + i * 13);
    const x = 64 + drift * (width - 180);
    const y = 36 + i * 34;
    commands.push({ op: "cloud", x: Math.round(x), y, r: 26 + (i % 3) * 8, fill: "#ffffff", alpha: 0.88 });
  }
  commands.push({ op: "text", maxWidth: 660, x: 32, y: 42, text: state.name, size: 30, fill: "#7a4a5a", font: "rounded" });
  commands.push({ op: "text", maxWidth: 660, x: 32, y: 74, text: `dzień ${state.day} ${clockText(state.minute)} ${state.weather.name}`, size: 18, fill: "#9a6a7a" });
  commands.push({ op: "text", maxWidth: 660, x: 32, y: 104, text: `kasa ${money(snap.cash)} reputacja ${snap.reputation}`, size: 18, fill: "#7a4a5a" });
  const seatCols = 7;
  const rowHeight = Math.min(88, 200 / Math.ceil(state.seats.length / seatCols));
  state.seats.forEach((seat, index) => {
    const x = 32 + (index % seatCols) * 96;
    const y = 268 + Math.floor(index / seatCols) * rowHeight;
    commands.push({ op: "seat", id: seat.id, kind: seat.kind, x, y, w: 72, h: Math.min(48, rowHeight * 0.8), occupied: Boolean(seat.occupiedBy), fill: seat.occupiedBy ? "#f2a7bb" : "#cfe8ff" });
  });
  commands.push({ op: "jelonek", x: width - 150, y: height - 244, scale: 1.2, mood: snap.festival ? "stamp" : "happy" });
  commands.push({ op: "sata-plate", x: width - 150, y: height - 120, count: 5 });
  commands.push({ op: "stamp-wall", x: width - 225, y: 90, stamps: Object.values(state.stampCards).reduce((acc, card) => acc + card.totalStamps, 0) });
  if (snap.festival) commands.push({ op: "banner", size: 24, maxWidth: width - 64, x: width / 2, y: 184, text: getFestival(snap.festival).name, fill: "#ff8fab" });
  commands.push({ op: "bar", x: 32, y: height - 42, w: 240, h: 14, value: snap.reputation / 100, fill: "#ffb3c6", label: "reputacja" });
  commands.push({ op: "bar", x: 300, y: height - 42, w: 240, h: 14, value: snap.inventoryHealth.score / 100, fill: "#a7d8b8", label: "spiżarnia" });
  const w = options.width ?? width, h = options.height ?? height;
  const scale = Math.min(w / width, h / height);
  if (w !== width || h !== height) {
    for (const c of commands) {
      if (c.op === "rect") {
        c.w = w;
        c.y *= h / height;
        c.h = h - c.y;
        continue;
      }
      c.x = (w - width * scale) / 2 + c.x * scale;
      c.y = (h - height * scale) / 2 + c.y * scale;
      for (const key of ["w", "h", "r", "size", "scale", "maxWidth"]) {
        if (key in c) c[key] *= scale;
      }
    }
  }
  return { width: w, height: h, commands };
}
export function renderCanvasHeadless(state, options = {}) {
  const scene = canvasCommands(state, options);
  const calls = [];
  const ctx = {
    fillStyle: "",
    globalAlpha: 1,
    font: "",
    fillRect(x, y, w, h) { calls.push({ method: "fillRect", x, y, w, h, fill: this.fillStyle }); },
    fillText(text, x, y) { calls.push({ method: "fillText", text, x, y, fill: this.fillStyle, font: this.font }); },
    beginPath() { calls.push({ method: "beginPath" }); },
    arc(x, y, r) { calls.push({ method: "arc", x, y, r }); },
    fill() { calls.push({ method: "fill", fill: this.fillStyle }); },
  };
  for (const command of scene.commands) {
    if (command.op === "rect" || command.op === "seat") {
      ctx.fillStyle = command.fill;
      ctx.fillRect(command.x, command.y, command.w ?? 72, command.h ?? 48);
    } else if (command.op === "text" || command.op === "banner") {
      ctx.fillStyle = command.fill;
      ctx.font = `${command.size ?? 24}px sans-serif`;
      ctx.fillText(command.text, command.x, command.y);
    } else if (command.op === "cloud") {
      ctx.fillStyle = command.fill;
      ctx.globalAlpha = command.alpha;
      ctx.beginPath();
      ctx.arc(command.x, command.y, command.r, 0, Math.PI * 2);
      ctx.arc(command.x + command.r, command.y + 4, command.r * 0.75, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    } else if (command.op === "bar") {
      ctx.fillStyle = "#eeeeee";
      ctx.fillRect(command.x, command.y, command.w, command.h);
      ctx.fillStyle = command.fill;
      ctx.fillRect(command.x, command.y, command.w * clamp(command.value, 0, 1), command.h);
      ctx.fillStyle = "#7a4a5a";
      ctx.fillText(command.label, command.x, command.y - 6);
    } else {
      calls.push({ method: command.op, ...command });
    }
  }
  return { scene, calls, callCount: calls.length };
}
export function svgScene(state, options = {}) {
  const scene = canvasCommands(state, options);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}">`];
  for (const command of scene.commands) {
    if (command.op === "rect" || command.op === "seat") {
      parts.push(`<rect x="${command.x}" y="${command.y}" width="${command.w ?? 72}" height="${command.h ?? 48}" rx="14" fill="${command.fill}"/>`);
    } else if (command.op === "cloud") {
      parts.push(`<g fill="${command.fill}" opacity="${command.alpha}"><circle cx="${command.x}" cy="${command.y}" r="${command.r}"/><circle cx="${command.x + command.r}" cy="${command.y + 4}" r="${Math.round(command.r * 0.75)}"/></g>`);
    } else if (command.op === "text" || command.op === "banner") {
      const text = String(command.text).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
      parts.push(`<text x="${command.x}" y="${command.y}" text-anchor="${command.op === "banner" ? "middle" : "start"}" font-size="${command.size ?? 24}" fill="${command.fill}" font-family="sans-serif">${text}</text>`);
    } else if (command.op === "jelonek") {
      parts.push(`<g transform="translate(${command.x} ${command.y}) scale(${command.scale})"><ellipse cx="0" cy="30" rx="42" ry="34" fill="#d9b38c"/><circle cx="-24" cy="-12" r="12" fill="#d9b38c"/><circle cx="24" cy="-12" r="12" fill="#d9b38c"/><circle cx="-12" cy="22" r="4" fill="#333"/><circle cx="12" cy="22" r="4" fill="#333"/><text x="-8" y="44" font-size="18">♡</text></g>`);
    } else if (command.op === "bar") {
      parts.push(`<rect x="${command.x}" y="${command.y}" width="${command.w}" height="${command.h}" rx="7" fill="#eeeeee"/><rect x="${command.x}" y="${command.y}" width="${Math.round(command.w * clamp(command.value, 0, 1))}" height="${command.h}" rx="7" fill="${command.fill}"/>`);
    }
  }
  parts.push("</svg>");
  return parts.join("\n");
}
export function dashboardText(state) {
  const snap = cafeSnapshot(state);
  return [
    renderAscii(state),
    "",
    renderMenuBoard(state, 6),
    "",
    `spiżarnia ${bar(snap.inventoryHealth.score, 100)} ${snap.inventoryHealth.score}/100`,
    `reputacja ${bar(snap.reputation, 100)} ${snap.reputation}/100`,
  ].join("\n");
}
