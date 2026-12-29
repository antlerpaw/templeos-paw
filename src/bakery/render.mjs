// render.mjs - widok piekarni headless: ASCII do terminala i komendy rysowania canvas.
// Renderer nie dotyka DOM; zwraca dane, ktore UI (przegladarka/terminal/test) wykonuje.
import { RECIPE_BY_ID } from "./catalog.mjs";
import { patienceLabel, patienceRatio, queueSummary } from "./customers.mjs";
import { batchStatus, itemFreshnessLabel } from "./oven.mjs";
import { festivalBanner, reputationLabel, stampAlbumSummary, visibleQuests } from "./quests.mjs";
import { clamp01, formatClock, formatCoins, gradeEmoji, hearts, progressBar } from "./util.mjs";

export const PALETTE = {
  skyTop: "#bfe7ff",
  skyBottom: "#ffe3f0",
  cream: "#fff6df",
  pink: "#ff8fbf",
  deepPink: "#e7548c",
  plum: "#7a2e5a",
  ink: "#4a2c3a",
  mint: "#b7e4a8",
  butter: "#ffe066",
  white: "#fffdf7",
};

export const CANVAS_W = 480;
export const CANVAS_H = 360;

export function hudLine(state) {
  const festival = state.festival ? ` ${state.festival.emoji}` : "";
  return (
    `☁️ ${state.name} · dzień ${state.day} ${formatClock(state.minute)} · ` +
    `${formatCoins(state.coins)} · rep ${Math.round(state.reputation)} ${hearts(state.reputation / 100)} · ` +
    `poz ${state.level}${festival}`
  );
}

export function weatherLine(state) {
  const banner = festivalBanner(state);
  const base = `${state.weather.emoji} ${state.weather.name} · ${reputationLabel(state.reputation)}`;
  return banner ? `${base}\n${banner}` : base;
}

export function ovenLines(state) {
  const lines = [];
  const oven = state.oven;
  lines.push(`🔥 piec ${Math.round(oven.temp)}C -> ${oven.targetTemp}C · miejsca ${oven.batches.length}/${oven.slots}`);
  if (!oven.batches.length) lines.push("   piec pusty... sata andagi czekaja na swoja chwile 🍩");
  for (const batch of oven.batches) {
    const status = batchStatus(batch);
    const bar = progressBar(Math.min(1, status.doneness), 14);
    const flag = status.ready ? " ✨ WYJMUJ" : status.danger ? " 💨 PALI SIE" : "";
    lines.push(
      `   #${status.id} ${status.emoji} ${status.name} x${status.qty} [${bar}] ` +
        `${status.elapsed}/${status.idealMinutes}min ${status.label} ~${status.projectedGrade}${flag}`,
    );
  }
  return lines;
}

export function counterLines(state) {
  const lines = [];
  lines.push(`🪟 witryna ${state.counter.length} wypiekow`);
  if (!state.counter.length) lines.push("   pusto... tylko chmurka za szyba ☁️");
  const grouped = groupCounter(state.counter);
  for (const group of grouped) {
    lines.push(
      `   ${group.emoji} ${group.name} x${group.count} · najlepsze ${group.bestGrade}${gradeEmoji(group.bestGrade)} · ` +
        `${group.minPrice}-${group.maxPrice} 🪙 · ${group.freshness}`,
    );
  }
  return lines;
}

export function groupCounter(counter) {
  const groups = new Map();
  for (const item of counter) {
    if (!groups.has(item.recipeId)) {
      groups.set(item.recipeId, {
        recipeId: item.recipeId,
        name: item.name,
        emoji: item.emoji,
        count: 0,
        bestScore: -1,
        bestGrade: "F",
        minPrice: Infinity,
        maxPrice: 0,
        freshness: itemFreshnessLabel(item),
      });
    }
    const group = groups.get(item.recipeId);
    group.count += 1;
    if (item.score > group.bestScore) {
      group.bestScore = item.score;
      group.bestGrade = item.grade;
      group.freshness = itemFreshnessLabel(item);
    }
    group.minPrice = Math.min(group.minPrice, item.price);
    group.maxPrice = Math.max(group.maxPrice, item.price);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

export function queueLines(state) {
  const lines = [];
  const summary = queueSummary(state.customers);
  lines.push(`🌸 kolejka: ${summary.guests} gosci, zamowien do zrobienia ${summary.totalRemaining}`);
  if (!state.customers.length) lines.push("   cisza... moze jelonek zajrzy 🦌");
  for (const customer of state.customers) {
    const recipe = RECIPE_BY_ID[customer.order.recipeId];
    const bar = progressBar(patienceRatio(customer), 10);
    const remaining = customer.order.qty - customer.order.served;
    lines.push(
      `   ${customer.emoji} ${customer.name}: ${recipe?.emoji ?? "🍩"} ${recipe?.name ?? customer.order.recipeId}` +
        ` x${remaining} (min ${customer.order.minGrade}) [${bar}] ${patienceLabel(customer)}`,
    );
  }
  return lines;
}

export function questLines(state, limit = 4) {
  const lines = ["🐾 questy"];
  const quests = visibleQuests(state)
    .filter((q) => !q.claimed)
    .slice(0, limit);
  if (!quests.length) lines.push("   wszystko odebrane, album pieczatek szczesliwy");
  for (const quest of quests) {
    const bar = progressBar(quest.ratio, 10);
    const done = quest.done ? " ✨ ODBIERZ" : "";
    lines.push(`   ${quest.emoji} ${quest.name} [${bar}] ${quest.progress}/${quest.target}${done}`);
  }
  return lines;
}

export function stampLines(state) {
  const parts = stampAlbumSummary(state.stamps)
    .filter((stamp) => stamp.count > 0)
    .map((stamp) => `${stamp.emoji}x${stamp.count}`);
  if (!parts.length) return ["📔 album pieczatek pusty... jeszcze"];
  return [`📔 pieczatki: ${parts.join(" ")} (razem ${state.stamps.total})`];
}

export function eventLines(state, limit = 5) {
  return state.events.slice(-limit).map((event) => `   · ${event.text}`);
}

export function asciiScene(state) {
  const deer = state.customers.some((c) => c.archetypeId === "deer") ? "🦌" : "  ";
  const sata = state.counter.some((i) => RECIPE_BY_ID[i.recipeId]?.tags.includes("osaka")) ? "🍩🍩🍩" : "      ";
  const ovenGlow = state.oven.batches.length ? "🔥🔥" : "    ";
  return [
    "        ☁️        ☁️           ☁️",
    "     ┌──────────────────────────────┐",
    `     │  🌸 ${padRight(state.name, 22)} │`,
    "     │   ┌────────┐    ┌─────────┐  │",
    `     │   │ witryna│    │ piec ${ovenGlow} │  │`,
    `     │   │ ${sata} │    │  ${Math.round(state.oven.temp)}C     │  │`,
    "     │   └────────┘    └─────────┘  │",
    `     │   ☁️ osaka      ${deer} jelonek   │`,
    "     └──────────────────────────────┘",
    "        🌸   🐾   🌸   🐾   🌸",
  ];
}

function padRight(text, width) {
  const chars = [...String(text)];
  if (chars.length >= width) return chars.slice(0, width).join("");
  return String(text) + " ".repeat(width - chars.length);
}

export function renderAscii(state, options = {}) {
  const lines = [];
  lines.push(hudLine(state));
  lines.push(weatherLine(state));
  if (options.scene !== false) lines.push(...asciiScene(state));
  lines.push(...ovenLines(state));
  lines.push(...counterLines(state));
  lines.push(...queueLines(state));
  lines.push(...questLines(state, options.questLimit ?? 3));
  lines.push(...stampLines(state));
  if (options.events !== false) {
    lines.push("📜 ostatnie chwile");
    lines.push(...eventLines(state, options.eventLimit ?? 4));
  }
  return lines.join("\n");
}

// --- canvas: lista komend rysowania (headless, testowalna) ---
export function canvasCommands(state, options = {}) {
  const width = options.width ?? CANVAS_W;
  const height = options.height ?? CANVAS_H;
  const t = options.t ?? state.tick;
  const cmds = [];
  cmds.push({ op: "gradient", x: 0, y: 0, w: width, h: height, from: PALETTE.skyTop, to: PALETTE.skyBottom });
  for (let i = 0; i < 5; i++) {
    const cx = ((i * 137 + t * 0.4) % (width + 90)) - 45;
    const cy = 34 + (i % 3) * 30;
    cmds.push({ op: "emoji", text: "☁️", x: cx, y: cy, size: 34 });
  }
  cmds.push({ op: "rect", x: 0, y: height - 42, w: width, h: 42, fill: PALETTE.mint });
  drawBakeryHouse(cmds, state, width, height);
  drawOven(cmds, state, width, height);
  drawCounter(cmds, state, width, height);
  drawQueue(cmds, state, width, height);
  drawHud(cmds, state, width);
  const banner = [
    state.festival && `${state.festival.emoji} ${state.festival.name}`,
    state.combo >= 2 && `seria ×${state.combo} ⚡`,
  ].filter(Boolean).join(" · ");
  if (banner) {
    cmds.push({
      op: "text",
      text: banner,
      x: width / 2,
      y: 115,
      maxWidth: width - 100,
      size: 17,
      color: PALETTE.plum,
      align: "center",
    });
  }
  return cmds;
}

function drawBakeryHouse(cmds, state, width, height) {
  const houseW = Math.min(400, width - 60);
  const houseX = (width - houseW) / 2;
  const houseY = 74;
  const houseH = height - 150;
  cmds.push({ op: "roundRect", x: houseX, y: houseY, w: houseW, h: houseH, r: 22, fill: PALETTE.white, stroke: PALETTE.ink, lineWidth: 4 });
  cmds.push({ op: "roundRect", x: houseX - 12, y: houseY - 26, w: houseW + 24, h: 42, r: 20, fill: PALETTE.pink, stroke: PALETTE.ink, lineWidth: 4 });
  cmds.push({
    op: "text",
    text: `🌸 ${state.name}`,
    maxWidth: houseW - 12,
    x: width / 2,
    y: houseY + 2,
    size: 19,
    color: PALETTE.white,
    align: "center",
  });
  cmds.push({ op: "emoji", text: "☁️", x: houseX + 42, y: houseY + houseH - 18, size: 34 });
  const deerPresent = state.customers.some((c) => c.archetypeId === "deer");
  cmds.push({
    op: "emoji",
    text: deerPresent ? "🦌" : "🌸",
    x: houseX + houseW - 42,
    y: houseY + houseH - 18,
    size: 34,
  });
}

function drawOven(cmds, state, width, height) {
  const x = width / 2 + 38;
  const y = 128;
  cmds.push({ op: "roundRect", x, y, w: 132, h: 96, r: 16, fill: "#ffe9d6", stroke: PALETTE.ink, lineWidth: 3 });
  cmds.push({ op: "text", text: `🔥 ${Math.round(state.oven.temp)}°C`, x: x + 66, y: y + 24, size: 17, color: PALETTE.ink, align: "center" });
  if (!state.oven.batches.length) {
    cmds.push({ op: "text", text: "piec pusty", x: x + 66, y: y + 56, size: 15, color: PALETTE.plum, align: "center" });
    cmds.push({ op: "emoji", text: "🍩", x: x + 66, y: y + 84, size: 26 });
  }
  state.oven.batches.slice(0, 3).forEach((batch, i) => {
    const status = batchStatus(batch);
    const by = y + 40 + i * 20;
    cmds.push({ op: "emoji", text: status.emoji, x: x + 22, y: by + 6, size: 19 });
    cmds.push({ op: "bar", x: x + 42, y: by - 6, w: 72, h: 11, ratio: clamp01(status.doneness), fill: status.danger ? "#e75454" : PALETTE.butter });
    cmds.push({ op: "text", text: status.projectedGrade, x: x + 122, y: by + 5, size: 14, color: PALETTE.ink, align: "center" });
  });
  void height;
}

function drawCounter(cmds, state, width, height) {
  const x = width / 2 - 172;
  const y = 128;
  cmds.push({ op: "roundRect", x, y, w: 188, h: 96, r: 16, fill: "#ffffff", stroke: PALETTE.ink, lineWidth: 3 });
  cmds.push({ op: "text", text: "witryna", x: x + 94, y: y + 22, size: 16, color: PALETTE.plum, align: "center" });
  if (!state.counter.length) {
    cmds.push({ op: "text", text: "pusto ☁️", x: x + 94, y: y + 58, size: 16, color: PALETTE.ink, align: "center" });
  }
  state.counter.slice(0, 10).forEach((item, i) => {
    const ix = x + 28 + (i % 5) * 36;
    const iy = y + 54 + Math.floor(i / 5) * 34;
    cmds.push({ op: "emoji", text: item.emoji, x: ix, y: iy, size: 27 });
    if (item.grade === "S") cmds.push({ op: "emoji", text: "🌟", x: ix + 12, y: iy - 14, size: 14 });
  });
  void height;
}

function queuePositions(state, width) {
  const guests = state.customers;
  const step = (width - 32) / Math.max(1, guests.length);
  return guests.map((customer, i) => ({ customer, cx: 16 + (i + 0.5) * step }));
}

function drawQueue(cmds, state, width, height) {
  const baseY = height - 58;
  queuePositions(state, width).forEach(({ customer, cx }, i) => {
    const bob = Math.sin((state.tick + i * 7) / 6) * 3;
    cmds.push({ op: "emoji", text: customer.emoji, x: cx, y: baseY + bob, size: 36 });
    const recipe = RECIPE_BY_ID[customer.order.recipeId];
    cmds.push({ op: "emoji", text: recipe?.emoji ?? "🍩", x: cx + 18, y: baseY - 34 + bob, size: 20 });
    cmds.push({
      op: "bar",
      x: cx - 20,
      y: baseY + 10,
      w: 40,
      h: 7,
      ratio: patienceRatio(customer),
      fill: patienceRatio(customer) < 0.3 ? "#e75454" : PALETTE.pink,
    });
  });
  if (!state.customers.length) {
    cmds.push({ op: "text", text: "cisza… chmurki płyną ☁️", x: width / 2, y: baseY, size: 16, color: PALETTE.plum, align: "center" });
  }
}

function drawHud(cmds, state, width) {
  cmds.push({
    op: "text",
    text: `dzień ${state.day} · ${formatClock(state.minute)} · ${formatCoins(state.coins)} · 💗 ${Math.round(state.reputation)} · poz. ${state.level}`,
    maxWidth: width - 24,
    x: width / 2,
    y: 26,
    size: 16,
    color: PALETTE.ink,
    align: "center",
  });
}

export function applyCanvasCommands(ctx, commands) {
  // Minimalny wykonawca komend dla prawdziwego CanvasRenderingContext2D.
  for (const cmd of commands) {
    if (cmd.op === "gradient") {
      const grad = ctx.createLinearGradient(0, cmd.y, 0, cmd.y + cmd.h);
      grad.addColorStop(0, cmd.from);
      grad.addColorStop(1, cmd.to);
      ctx.fillStyle = grad;
      ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
    } else if (cmd.op === "rect") {
      ctx.fillStyle = cmd.fill;
      ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
    } else if (cmd.op === "roundRect") {
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(cmd.x, cmd.y, cmd.w, cmd.h, cmd.r);
      else ctx.rect(cmd.x, cmd.y, cmd.w, cmd.h);
      if (cmd.fill) {
        ctx.fillStyle = cmd.fill;
        ctx.fill();
      }
      if (cmd.stroke) {
        ctx.strokeStyle = cmd.stroke;
        ctx.lineWidth = cmd.lineWidth ?? 2;
        ctx.stroke();
      }
    } else if (cmd.op === "emoji") {
      ctx.font = `${cmd.size}px serif`;
      ctx.textAlign = "center";
      ctx.fillText(cmd.text, cmd.x, cmd.y);
      ctx.textAlign = "left";
    } else if (cmd.op === "text") {
      ctx.fillStyle = cmd.color;
      ctx.font = `800 ${cmd.size}px system-ui`;
      ctx.textAlign = cmd.align ?? "left";
      if (cmd.maxWidth) ctx.fillText(cmd.text, cmd.x, cmd.y, cmd.maxWidth);
      else ctx.fillText(cmd.text, cmd.x, cmd.y);
      ctx.textAlign = "left";
    } else if (cmd.op === "bar") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
      ctx.fillStyle = cmd.fill;
      ctx.fillRect(cmd.x, cmd.y, cmd.w * clamp01(cmd.ratio), cmd.h);
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cmd.x, cmd.y, cmd.w, cmd.h);
    }
  }
  return commands.length;
}

export function hitBoxes(state, options = {}) {
  // Obszary klikalne dla UI: witryna, piec, kolejka. Wspolrzedne jak w canvasCommands.
  const width = options.width ?? CANVAS_W;
  const height = options.height ?? CANVAS_H;
  const boxes = [];
  boxes.push({ id: "counter", x: width / 2 - 172, y: 128, w: 188, h: 96 });
  boxes.push({ id: "oven", x: width / 2 + 38, y: 128, w: 132, h: 96 });
  queuePositions(state, width).forEach(({ customer, cx }) => {
    boxes.push({ id: `customer:${customer.id}`, x: cx - 26, y: height - 104, w: 52, h: 64 });
  });
  return boxes;
}

export function hitTest(boxes, x, y) {
  for (const box of boxes) {
    if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return box.id;
  }
  return null;
}
