import { CROP_BY_ID } from "./data-crops.mjs";
import { SPECIES_BY_ID } from "./data-animals.mjs";
import { cropStage, isCropReady } from "./farm.mjs";

export function tileChar(tile) {
  if (tile.crop) {
    const crop = CROP_BY_ID[tile.crop.cropId];
    if (tile.crop.pests > 0) return "!";
    if (isCropReady(tile.crop, crop)) return crop.icon.toUpperCase();
    const stage = cropStage(tile.crop, crop);
    return [".", ",", "i", crop.icon, crop.icon][stage] ?? crop.icon;
  }
  if (tile.buildingId) return "#";
  if (tile.type === "water") return "~";
  if (tile.type === "tree") return "T";
  if (tile.type === "rock") return "^";
  if (tile.type === "path") return "-";
  if (tile.tilled) return tile.moisture > 0 ? "=" : "_";
  return tile.moisture > 0 ? "," : ".";
}
export function renderAscii(farm) {
  const lines = [];
  const summary = farm.summary();
  lines.push(`☁ farma chmurkowa — rok ${summary.year}, ${summary.seasonName}, dzień ${summary.day}/28, ${summary.phase} ${summary.hour}:00`);
  lines.push(`pogoda: ${summary.weatherName}, ${summary.temperature}°C | monety: ${summary.money} | energia: ${summary.energy}/${summary.maxEnergy}`);
  if (summary.festival) lines.push(`festiwal: ${summary.festival} ✿ pieczątki: ${summary.stamps.length}`);
  const animalAt = new Map(farm.animals.map((animal) => [`${animal.x},${animal.y}`, animal]));
  const border = `+${"-".repeat(farm.width * 2)}+`;
  lines.push(border);
  for (let y = 0; y < farm.height; y += 1) {
    let row = "|";
    for (let x = 0; x < farm.width; x += 1) {
      const animal = animalAt.get(`${x},${y}`);
      if (animal) row += `${SPECIES_BY_ID[animal.speciesId].icon} `;
      else row += `${tileChar(farm.tileAt(x, y))} `;
    }
    lines.push(`${row}|`);
  }
  lines.push(border);
  lines.push("legenda: . trawa  _/= ziemia sucha/mokra  ~ staw  T drzewo  ! szkodniki  WIELKA litera = gotowe");
  const ready = farm.readyCrops().length;
  const growing = farm.cropsGrowing().length;
  lines.push(`uprawy: ${growing} rośnie, ${ready} gotowych | zwierzątka: ${farm.animals.length} | wartość farmy: ${summary.farmValue}`);
  return lines.join("\n");
}
export function renderHud(farm) {
  const s = farm.summary();
  return [
    `dzień ${s.day} ${s.seasonName} rok ${s.year}`,
    `${s.phase} ${s.hour}:00, ${s.weatherName} ${s.temperature}°C`,
    `monety ${s.money}, energia ${s.energy}/${s.maxEnergy}`,
    `prognoza: ${farm.forecast.join(", ") || "chmury milczą"}`,
  ].join(" | ");
}
export function renderInventory(farm) {
  const items = farm.inventoryList();
  if (!items.length) return "koszyk jest pusty, tylko okruchy sata andagi";
  return items.map(({ info, quantity }) => `${info.icon} ${info.name} ×${quantity}`).join("\n");
}
export function renderMarket(farm, limit = 14) {
  const rows = farm.inventoryList()
    .slice(0, limit)
    .map(({ itemId, info, quantity }) => `${info.name}: sprzedaż ${farm.sellPrice(itemId)} (masz ${quantity})`);
  return rows.length ? rows.join("\n") : "rynek czeka na pierwsze plony";
}
export function renderAnimals(farm) {
  if (!farm.animals.length) return "łąka jest cicha, może jelonek-gość zajrzy";
  return farm.animals
    .map((animal) => {
      const species = SPECIES_BY_ID[animal.speciesId];
      const product = animal.productReady ? `, gotowe: ${species.productName}` : "";
      return `${species.icon} ${animal.name} (${species.name}) szczęście ${animal.happiness}${product}`;
    })
    .join("\n");
}
export function renderQuests(farm) {
  const active = Object.entries(farm.quests).filter(([, state]) => state.status === "active");
  if (!active.length) return "tablica ogłoszeń jest pusta, pani Popołudnie drzemie";
  return active
    .map(([questId, state]) => {
      const progress = farm.questProgress(questId);
      return `${progress.quest.title}: ${progress.have}/${progress.need} ${progress.quest.itemId}, zostało dni ${state.daysLeft}`;
    })
    .join("\n");
}
export function renderCalendar(farm) {
  const marks = [];
  for (let day = 1; day <= 28; day += 1) {
    marks.push(day === farm.day ? `[${day}]` : String(day));
  }
  return `${farm.seasonDef.name}: ${marks.join(" ")}`;
}
function skyColor(farm) {
  if (farm.hour < 5 || farm.hour >= 20) return "#2b3a67";
  if (farm.hour < 8) return "#f9c6d3";
  if (farm.hour < 17) return "#aee2ff";
  return "#ffb880";
}
function tileColor(farm, tile) {
  if (tile.type === "water") return "#6ec6e8";
  if (tile.type === "path") return "#e8d8b0";
  if (tile.type === "tree") return "#5d9c59";
  if (tile.type === "rock") return "#9aa3a8";
  if (tile.tilled) return tile.moisture > 0 ? "#7a4a2b" : "#a9744f";
  if (farm.season === "winter") return "#eef6fb";
  if (farm.season === "autumn") return "#c9a86a";
  return "#8fce62";
}
export function canvasCommands(farm, options = {}) {
  const tileSize = options.tileSize ?? 32;
  const commands = [];
  const widthPx = farm.width * tileSize;
  const heightPx = farm.height * tileSize + 64;
  commands.push({ op: "rect", x: 0, y: 0, w: widthPx, h: 64, color: skyColor(farm) });
  const sunX = (farm.hour / 24) * widthPx;
  const sunY = farm.hour < 6 || farm.hour > 19 ? 18 : 34 - Math.sin(((farm.hour - 6) / 13) * Math.PI) * 18;
  commands.push({ op: farm.hour >= 20 || farm.hour < 5 ? "moon" : "sun", x: sunX, y: Math.max(10, sunY), r: 13, color: farm.hour >= 20 || farm.hour < 5 ? "#f5f0d8" : "#ffd93f" });
  for (const cloud of farm.clouds) {
    commands.push({
      op: "cloud",
      x: cloud.x * tileSize,
      y: 8 + cloud.y * 9,
      w: cloud.size * 34,
      h: 16,
      color: farm.weather === "storm" ? "#8a94a6" : "#ffffff",
      alpha: farm.weather === "fog" ? 0.55 : 0.92,
    });
  }
  if (farm.weather === "rain" || farm.weather === "storm") {
    for (let i = 0; i < 40; i += 1) {
      commands.push({ op: "rain", x: (i * 53) % widthPx, y: (i * 37) % 64, len: 9, color: "#5b8fd6" });
    }
  }
  if (farm.weather === "snow") {
    for (let i = 0; i < 36; i += 1) {
      commands.push({ op: "snow", x: (i * 61) % widthPx, y: (i * 29) % 64, r: 2.2, color: "#ffffff" });
    }
  }
  if (farm.weather === "rainbow") {
    commands.push({ op: "rainbow", x: widthPx / 2, y: 62, r: widthPx / 3, colors: ["#f28b82", "#fbbc04", "#34a853", "#4285f4"] });
  }
  for (const tile of farm.tiles) {
    const x = tile.x * tileSize;
    const y = 64 + tile.y * tileSize;
    commands.push({ op: "rect", x, y, w: tileSize, h: tileSize, color: tileColor(farm, tile) });
    if (tile.crop) {
      const crop = CROP_BY_ID[tile.crop.cropId];
      const stage = cropStage(tile.crop, crop);
      const ready = isCropReady(tile.crop, crop);
      commands.push({
        op: "crop",
        x: x + tileSize / 2,
        y: y + tileSize - 4,
        stage,
        ready,
        pests: tile.crop.pests,
        color: crop.color,
        icon: crop.icon,
        cropId: crop.id,
      });
    }
    if (tile.type === "tree") commands.push({ op: "tree", x: x + tileSize / 2, y: y + tileSize, color: "#3f7d3a" });
    if (tile.buildingId) commands.push({ op: "building", x, y, w: tileSize, h: tileSize, buildingId: tile.buildingId, color: "#c89b7b" });
  }
  for (const [buildingId, level] of Object.entries(farm.buildings)) {
    commands.push({ op: "buildingBadge", buildingId, level, x: 8, y: 64 + 8, color: "#8a5a3b" });
  }
  for (const animal of farm.animals) {
    const species = SPECIES_BY_ID[animal.speciesId];
    commands.push({
      op: "animal",
      x: animal.x * tileSize + tileSize / 2,
      y: 64 + animal.y * tileSize + tileSize / 2,
      speciesId: animal.speciesId,
      name: animal.name,
      happiness: animal.happiness,
      productReady: animal.productReady,
      icon: species.icon,
      color: species.color,
    });
  }
  const seasonText = `${farm.seasonDef.name} dzień ${farm.day} — ${farm.weatherDef.name}`;
  const moneyText = `monety ${farm.money}  energia ${farm.energy}  pieczątki ${farm.stamps.length}`;
  // Miękka kartka pod HUD-em: chmurki dryfują przez pas nieba, a nocą
  // ciemny napis ginie na ciemnym niebie; kartka trzyma kontrast zawsze.
  const chipW = Math.min(widthPx - 8,
    Math.max(seasonText.length * 8, moneyText.length * 7.5) + 16);
  commands.push({ op: "rect", x: 4, y: 4, w: chipW, h: 38, color: "rgba(255,248,236,0.82)" });
  commands.push({
    op: "text",
    x: 8,
    y: 16,
    text: seasonText,
    color: "#334155",
    font: "14px sans-serif",
  });
  commands.push({
    op: "text",
    x: 8,
    y: 34,
    text: moneyText,
    color: "#334155",
    font: "13px sans-serif",
  });
  if (farm.festivalToday) {
    commands.push({ op: "banner", x: widthPx / 2, y: 52, text: farm.festivalToday.name, color: "#e85d75" });
  }
  commands.push({ op: "frame", x: 0, y: 0, w: widthPx, h: heightPx, color: "#8a5a3b" });
  return commands;
}
export function applyCanvasCommands(ctx, commands) {
  if (!ctx) return { ok: false, reason: "brak kontekstu canvas" };
  let drawn = 0;
  for (const command of commands) {
    ctx.save();
    if (command.alpha !== undefined && "globalAlpha" in ctx) ctx.globalAlpha = command.alpha;
    if (command.op === "rect" || command.op === "frame") {
      ctx.fillStyle = command.color;
      if (command.op === "rect") ctx.fillRect(command.x, command.y, command.w, command.h);
      else ctx.strokeRect?.(command.x, command.y, command.w, command.h);
    } else if (command.op === "sun" || command.op === "moon" || command.op === "snow") {
      ctx.fillStyle = command.color;
      ctx.beginPath();
      ctx.arc(command.x, command.y, command.r, 0, Math.PI * 2);
      ctx.fill();
    } else if (command.op === "cloud") {
      ctx.fillStyle = command.color;
      ctx.beginPath();
      ctx.ellipse?.(command.x, command.y, command.w / 2, command.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (command.op === "rain") {
      ctx.strokeStyle = command.color;
      ctx.beginPath();
      ctx.moveTo(command.x, command.y);
      ctx.lineTo(command.x - 2, command.y + command.len);
      ctx.stroke();
    } else if (command.op === "rainbow") {
      command.colors.forEach((color, index) => {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.arc(command.x, command.y, command.r - index * 5, Math.PI, Math.PI * 2);
        ctx.stroke();
      });
    } else if (command.op === "crop" || command.op === "tree" || command.op === "animal") {
      ctx.fillStyle = command.color;
      ctx.font = command.op === "animal" ? "18px sans-serif" : "16px sans-serif";
      ctx.fillText(command.icon ?? "T", command.x - 6, command.y);
    } else if (command.op === "text" || command.op === "banner") {
      ctx.fillStyle = command.color;
      ctx.font = command.font ?? "14px sans-serif";
      ctx.fillText(command.text, command.x, command.y);
    } else if (command.op === "building" || command.op === "buildingBadge") {
      ctx.fillStyle = command.color;
      ctx.fillRect(command.x, command.y, command.w ?? 10, command.h ?? 10);
    }
    ctx.restore();
    drawn += 1;
  }
  return { ok: true, drawn };
}
