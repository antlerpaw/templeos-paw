import { clamp, formatTime, lerp } from "./rng.mjs";
import { minimapPoint } from "./track.mjs";
import { sortedByPosition } from "./race.mjs";
import { getItem } from "./items.mjs";
export function createCamera(options = {}) {
  return {
    x: options.x ?? 0, y: options.y ?? 0,
    zoom: options.zoom ?? 3.2,
    rotation: options.rotation ?? 0,
    followKartId: options.followKartId || null,
    lookAhead: options.lookAhead ?? 14,
    smoothing: options.smoothing ?? 4.5,
    width: options.width ?? 960,
    height: options.height ?? 540,
  };
}
export function updateCamera(camera, race, dt) {
  const kart = race.karts.find((k) => k.id === camera.followKartId)
    || race.karts.find((k) => k.id === race.playerKartId)
    || race.karts[0];
  if (!kart) return camera;
  const targetX = kart.x + Math.cos(kart.heading) * camera.lookAhead * clamp(Math.abs(kart.speed) / 55, 0, 1);
  const targetY = kart.y + Math.sin(kart.heading) * camera.lookAhead * clamp(Math.abs(kart.speed) / 55, 0, 1);
  const blend = clamp(dt * camera.smoothing, 0, 1);
  camera.x = lerp(camera.x, targetX, blend);
  camera.y = lerp(camera.y, targetY, blend);
  const speedZoom = 3.45 - clamp(Math.abs(kart.speed) / 90, 0, 0.75);
  camera.zoom = lerp(camera.zoom, speedZoom, clamp(dt * 1.6, 0, 1));
  return camera;
}
export function worldToScreen(camera, point) {
  const dx = point.x - camera.x;
  const dy = point.y - camera.y;
  const cos = Math.cos(-camera.rotation);
  const sin = Math.sin(-camera.rotation);
  return {
    x: camera.width / 2 + (dx * cos - dy * sin) * camera.zoom,
    y: camera.height / 2 + (dx * sin + dy * cos) * camera.zoom,
  };
}
export function screenToWorld(camera, point) {
  const dx = (point.x - camera.width / 2) / camera.zoom;
  const dy = (point.y - camera.height / 2) / camera.zoom;
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  return {
    x: camera.x + dx * cos - dy * sin,
    y: camera.y + dx * sin + dy * cos,
  };
}
function isVisible(camera, point, margin = 90) {
  const s = worldToScreen(camera, point);
  return s.x >= -margin && s.x <= camera.width + margin && s.y >= -margin && s.y <= camera.height + margin;
}
function polyCommand(camera, points, fill, layer, extra = {}) {
  return {
    type: "polygon", layer, fill, stroke: extra.stroke || null,
    lineWidth: extra.lineWidth || 1, alpha: extra.alpha ?? 1,
    points: points.map((p) => worldToScreen(camera, p)),
    closed: extra.closed ?? true,
  };
}
function circleCommand(camera, point, radiusWorld, fill, layer, extra = {}) {
  const s = worldToScreen(camera, point);
  return {
    type: "circle", layer, x: s.x, y: s.y,
    radius: radiusWorld * camera.zoom, fill,
    stroke: extra.stroke || null, lineWidth: extra.lineWidth || 1,
    alpha: extra.alpha ?? 1,
  };
}
export function trackRenderCommands(race, camera, time = race.time) {
  const track = race.track;
  const theme = track.theme;
  const commands = [];
  commands.push({ type: "rect", layer: "background", x: 0, y: 0, width: camera.width, height: camera.height, fill: theme.sky, alpha: 1 });
  commands.push({ type: "rect", layer: "background", x: 0, y: camera.height * 0.55, width: camera.width, height: camera.height * 0.45, fill: theme.ground, alpha: 0.55 });
  const placedSataLabels = [];
  for (const deco of track.decorations) {
    if (!isVisible(camera, deco, 160)) continue;
    const bob = Math.sin(time * deco.bobSpeed + deco.phase) * 1.4;
    const pos = { x: deco.x, y: deco.y + bob * 0.3 };
    if (deco.kind === "cloud" || deco.kind === "pillow") {
      commands.push(circleCommand(camera, pos, 7 * deco.scale, deco.color, "decorations", { alpha: 0.92 }));
      commands.push(circleCommand(camera, { x: pos.x + 5 * deco.scale, y: pos.y + 1 }, 5 * deco.scale, deco.color, "decorations", { alpha: 0.9 }));
      commands.push(circleCommand(camera, { x: pos.x - 5 * deco.scale, y: pos.y + 1.2 }, 4.6 * deco.scale, deco.color, "decorations", { alpha: 0.9 }));
    } else if (deco.kind === "sata-stall") {
      commands.push(circleCommand(camera, pos, 4.6 * deco.scale, "#ffb84d", "decorations", { stroke: "#e8590c", lineWidth: 2 }));
      commands.push(circleCommand(camera, pos, 1.8 * deco.scale, "#fff4d6", "decorations"));
      const s = worldToScreen(camera, pos);
      const labelY = s.y - 16 * deco.scale;
      // etykiety sata nie nachodza na siebie: bliska druga znika, stragan zostaje
      if (!placedSataLabels.some((q) => Math.abs(q.x - s.x) < 38 && Math.abs(q.y - labelY) < 16)) {
        placedSataLabels.push({ x: s.x, y: labelY });
        commands.push({ type: "text", layer: "decorations", x: s.x, y: labelY, text: "sata", fontSize: 11, fill: "#a61e4d", align: "center", alpha: 0.95, weight: "bold", halo: "rgba(255,248,236,.9)" });
      }
    } else if (deco.kind === "balloon" || deco.kind === "lantern" || deco.kind === "moon-lamp") {
      commands.push(circleCommand(camera, pos, 3.4 * deco.scale, theme.accent, "decorations", { alpha: 0.95 }));
      const s = worldToScreen(camera, pos);
      commands.push({ type: "line", layer: "decorations", x1: s.x, y1: s.y + 10, x2: s.x, y2: s.y + 30 * deco.scale, stroke: "#868e96", lineWidth: 1.5, alpha: 0.7 });
    } else {
      commands.push(circleCommand(camera, pos, 3.8 * deco.scale, deco.color, "decorations", { stroke: theme.edge, lineWidth: 1.5 }));
    }
  }
  const ribbon = track.ribbon;
  commands.push(polyCommand(camera, ribbon.polygon, theme.edge, "track-edge", { alpha: 1 }));
  const innerLeft = [];
  const innerRight = [];
  for (let s = 0; s < track.length; s += 9) {
    const f = track.spline.sampleAtDistance(s);
    innerLeft.push({ x: f.x + f.nx * (track.width / 2 - 1.6), y: f.y + f.ny * (track.width / 2 - 1.6) });
    innerRight.push({ x: f.x - f.nx * (track.width / 2 - 1.6), y: f.y - f.ny * (track.width / 2 - 1.6) });
  }
  commands.push(polyCommand(camera, innerLeft.concat(innerRight.reverse()), theme.road, "track"));
  for (let s = 0; s < track.length; s += 18) {
    const f = track.spline.sampleAtDistance(s);
    if (!isVisible(camera, f, 60)) continue;
    const a = worldToScreen(camera, { x: f.x - f.tx * 3, y: f.y - f.ty * 3 });
    const b = worldToScreen(camera, { x: f.x + f.tx * 3, y: f.y + f.ty * 3 });
    commands.push({ type: "line", layer: "track-markings", x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: "#ffffff", lineWidth: 3, alpha: 0.65, dash: [6, 6] });
  }
  const start = track.checkpoints[0];
  if (start && isVisible(camera, start, 120)) {
    const squares = 8;
    for (let i = 0; i < squares; i++) {
      const t0 = -track.width / 2 + (track.width * i) / squares;
      const t1 = -track.width / 2 + (track.width * (i + 1)) / squares;
      const f = track.spline.sampleAtDistance(0);
      const quad = [
        { x: f.x + f.nx * t0, y: f.y + f.ny * t0 },
        { x: f.x + f.nx * t1, y: f.y + f.ny * t1 },
        { x: f.x + f.nx * t1 + f.tx * 4.5, y: f.y + f.ny * t1 + f.ty * 4.5 },
        { x: f.x + f.nx * t0 + f.tx * 4.5, y: f.y + f.ny * t0 + f.ty * 4.5 },
      ];
      commands.push(polyCommand(camera, quad, i % 2 === 0 ? "#212529" : "#ffffff", "start-line"));
    }
  }
  for (const pad of track.boostPads) {
    if (!isVisible(camera, pad, 80)) continue;
    const f = track.spline.frameAtDistance(pad.s, pad.offset);
    const chevron = [
      { x: f.x + f.tx * 7, y: f.y + f.ty * 7 },
      { x: f.x - f.tx * 4 + f.nx * 4.5, y: f.y - f.ty * 4 + f.ny * 4.5 },
      { x: f.x - f.tx * 1, y: f.y - f.ty * 1 },
      { x: f.x - f.tx * 4 - f.nx * 4.5, y: f.y - f.ty * 4 - f.ny * 4.5 },
    ];
    const pulse = 0.65 + Math.sin(time * 6 + pad.id) * 0.25;
    commands.push(polyCommand(camera, chevron, "#ffa94d", "boost-pads", { alpha: pulse, stroke: "#e8590c", lineWidth: 2 }));
  }
  for (const box of track.itemBoxes) {
    if (!box.active || !isVisible(camera, box, 60)) continue;
    const bob = Math.sin(time * 3 + box.spinPhase) * 0.8;
    const s = worldToScreen(camera, { x: box.x, y: box.y + bob * 0.4 });
    const size = 4.6 * camera.zoom;
    commands.push({
      type: "rect", layer: "item-boxes", x: s.x - size / 2, y: s.y - size / 2,
      width: size, height: size, fill: "#fff3bf", stroke: "#f08c00",
      lineWidth: 2.5, alpha: 0.95, rotation: time * 1.4 + box.spinPhase, radius: 4,
    });
    commands.push({ type: "text", layer: "item-boxes", x: s.x, y: s.y + 5, text: "?", fontSize: Math.max(12, size * 0.55), fill: "#e8590c", align: "center", alpha: 1 });
  }
  return commands;
}
export function kartRenderCommands(race, camera, time = race.time) {
  const commands = [];
  const sorted = race.karts.slice().sort((a, b) => a.y - b.y);
  for (const kart of sorted) {
    if (!isVisible(camera, kart, 90)) continue;
    const bob = Math.sin(time * 7 + kart.gridSlot * 1.7) * clamp(Math.abs(kart.speed) / 60, 0, 1) * 0.35;
    const center = { x: kart.x, y: kart.y + bob * 0.25 };
    const cos = Math.cos(kart.heading);
    const sin = Math.sin(kart.heading);
    const local = (lx, ly) => ({ x: center.x + lx * cos - ly * sin, y: center.y + lx * sin + ly * cos });
    commands.push(circleCommand(camera, { x: kart.x + 1.2, y: kart.y + 1.8 }, kart.radius * 1.25, "#000000", "kart-shadows", { alpha: 0.16 }));
    if (kart.starTimer > 0) {
      const pulse = 1 + Math.sin(time * 14) * 0.16;
      commands.push(circleCommand(camera, center, kart.radius * 2.05 * pulse, "#ffd43b", "kart-aura", { alpha: 0.34 }));
    }
    if (kart.shieldCharges > 0) {
      commands.push(circleCommand(camera, center, kart.radius * 1.85, "#d0ebff", "kart-aura", { alpha: 0.38, stroke: "#74c0fc", lineWidth: 2.5 }));
    }
    const wheelOffsets = [[2.1, -2.15], [2.1, 2.15], [-2.15, -2.3], [-2.15, 2.3]];
    for (const [lx, ly] of wheelOffsets) {
      commands.push(circleCommand(camera, local(lx, ly), 1.05, "#343a40", "karts"));
      commands.push(circleCommand(camera, local(lx, ly), 0.45, "#e9ecef", "karts"));
    }
    const bodyPoly = [local(3.6, 0), local(2.4, -1.9), local(-2.7, -2.1), local(-3.4, 0), local(-2.7, 2.1), local(2.4, 1.9)];
    commands.push(polyCommand(camera, bodyPoly, kart.color, "karts", { stroke: "#ffffff", lineWidth: 2 }));
    const seatPoly = [local(0.6, -1.25), local(-2.2, -1.25), local(-2.2, 1.25), local(0.6, 1.25)];
    commands.push(polyCommand(camera, seatPoly, kart.accentColor || "#ffffff", "karts", { alpha: 0.92 }));
    const nose = local(3.1, 0);
    commands.push(circleCommand(camera, nose, 0.95, "#ffb84d", "karts", { stroke: "#e8590c", lineWidth: 1.5 }));
    const driver = local(-0.75, 0);
    commands.push(circleCommand(camera, driver, 1.55, "#ffe3c2", "drivers", { stroke: "#ffffff", lineWidth: 1.5 }));
    const hat = local(-0.95, 0);
    commands.push(circleCommand(camera, hat, 1.15, kart.color, "drivers", { alpha: 0.95 }));
    if (kart.spinTimer > 0) {
      const s = worldToScreen(camera, center);
      commands.push({ type: "text", layer: "kart-labels", x: s.x, y: s.y - 30, text: "💤", fontSize: 18, fill: "#9775fa", align: "center", alpha: 1 });
    }
    if (kart.id === race.playerKartId) {
      const s = worldToScreen(camera, center);
      commands.push({
        type: "polygon", layer: "kart-labels", fill: "#ff6b9d", alpha: 0.95,
        points: [{ x: s.x - 8, y: s.y - 42 }, { x: s.x + 8, y: s.y - 42 }, { x: s.x, y: s.y - 30 }],
        closed: true,
      });
    }
    const labelPos = worldToScreen(camera, center);
    commands.push({
      type: "text", layer: "kart-labels", x: labelPos.x, y: labelPos.y - 20,
      text: `${kart.position} ${kart.name}`, fontSize: 11,
      fill: "#343a40", align: "center", alpha: 0.82,
    });
  }
  return commands;
}
export function entityRenderCommands(race, camera, time = race.time) {
  const commands = [];
  for (const puddle of race.puddles) {
    if (!isVisible(camera, puddle, 60)) continue;
    const wobble = 1 + Math.sin(time * 4 + puddle.wobblePhase) * 0.12;
    commands.push(circleCommand(camera, puddle, puddle.radius * wobble, "#b197fc", "puddles", { alpha: puddle.armTimer > 0 ? 0.4 : 0.78, stroke: "#9775fa", lineWidth: 2 }));
    const s = worldToScreen(camera, puddle);
    commands.push({ type: "text", layer: "puddles", x: s.x, y: s.y + 4, text: "z", fontSize: 13, fill: "#5f3dc4", align: "center", alpha: 0.9 });
  }
  for (const proj of race.projectiles) {
    if (!isVisible(camera, proj, 60)) continue;
    commands.push(circleCommand(camera, proj, proj.radius, "#ff6b9d", "projectiles", { stroke: "#ffffff", lineWidth: 2 }));
    const tail = { x: proj.x - Math.cos(proj.heading) * 7, y: proj.y - Math.sin(proj.heading) * 7 };
    const a = worldToScreen(camera, proj);
    const b = worldToScreen(camera, tail);
    commands.push({ type: "line", layer: "projectiles", x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: "#ffa8c5", lineWidth: 4, alpha: 0.75 });
  }
  if (race.ghostPlayer) {
    const ghost = race.ghostPlayer.sampleAt(race.time);
    if (ghost.active && isVisible(camera, ghost, 90)) {
      commands.push(circleCommand(camera, ghost, 3.1, "#e7f5ff", "ghost", { alpha: ghost.alpha, stroke: "#74c0fc", lineWidth: 2 }));
      const s = worldToScreen(camera, ghost);
      commands.push({ type: "text", layer: "ghost", x: s.x, y: s.y - 18, text: `👻 ${race.ghostPlayer.name}`, fontSize: 11, fill: "#1971c2", align: "center", alpha: 0.85 });
    }
  }
  return commands;
}
export function minimapCommands(race, options = {}) {
  const x = options.x ?? 18;
  const y = options.y ?? 18;
  const size = options.size ?? 168;
  const commands = [];
  commands.push({
    type: "rect", layer: "minimap", x, y, width: size, height: size,
    fill: "#ffffff", stroke: "#dee2e6", lineWidth: 2, alpha: 0.82, radius: 14,
  });
  const points = race.track.minimap.points.map((p) => ({ x: x + p.x * size, y: y + p.y * size }));
  commands.push({
    type: "polyline", layer: "minimap", points, closed: true,
    stroke: race.track.theme.edge, lineWidth: Math.max(5, size * 0.045), alpha: 0.95,
  });
  commands.push({
    type: "polyline", layer: "minimap", points, closed: true,
    stroke: race.track.theme.road, lineWidth: Math.max(3, size * 0.03), alpha: 1,
  });
  for (const box of race.track.itemBoxes) {
    if (!box.active) continue;
    const p = minimapPoint(race.track, box);
    commands.push({ type: "circle", layer: "minimap", x: x + p.x * size, y: y + p.y * size, radius: 2.4, fill: "#f08c00", alpha: 0.85 });
  }
  for (const kart of sortedByPosition(race).slice().reverse()) {
    const p = minimapPoint(race.track, kart);
    const isPlayer = kart.id === race.playerKartId;
    commands.push({
      type: "circle", layer: "minimap",
      x: x + p.x * size, y: y + p.y * size,
      radius: isPlayer ? 6 : 4.2, fill: kart.color,
      stroke: isPlayer ? "#212529" : "#ffffff", lineWidth: isPlayer ? 2.4 : 1.4, alpha: 1,
    });
    if (isPlayer) {
      const dotX = x + p.x * size, dotY = y + p.y * size;
      // "you" zawsze w ramce minimapy: przy gorze pod kropka, x przyciete do srodka
      const labelY = dotY - 10 < y + 12 ? dotY + 20 : dotY - 10;
      commands.push({ type: "text", layer: "minimap", x: clamp(dotX, x + 16, x + size - 16), y: clamp(labelY, y + 12, y + size - 6), text: "you", fontSize: 10, fill: "#212529", align: "center", alpha: 1, weight: "bold", halo: "rgba(255,255,255,.9)" });
    }
  }
  if (race.ghostPlayer) {
    const ghost = race.ghostPlayer.sampleAt(race.time);
    const p = minimapPoint(race.track, ghost);
    commands.push({ type: "circle", layer: "minimap", x: x + p.x * size, y: y + p.y * size, radius: 4.6, fill: "#e7f5ff", stroke: "#74c0fc", lineWidth: 1.6, alpha: 0.8 });
  }
  return commands;
}
export function hudCommands(race, camera) {
  const commands = [];
  const player = race.karts.find((k) => k.id === race.playerKartId) || race.karts[0];
  const w = camera.width;
  const h = camera.height;
  commands.push({ type: "rect", layer: "hud", x: w - 252, y: 16, width: 236, height: 92, fill: "#ffffff", stroke: "#dee2e6", lineWidth: 2, alpha: 0.86, radius: 14 });
  if (player) {
    commands.push({ type: "text", layer: "hud", x: w - 236, y: 48, text: `${player.position}${ordinalSuffix(player.position)} / ${race.karts.length}`, fontSize: 30, fill: "#212529", align: "left", alpha: 1, weight: "bold" });
    commands.push({ type: "text", layer: "hud", x: w - 236, y: 74, text: `Lap ${Math.min(player.lap, race.laps)}/${race.laps}   ${formatTime(race.time)}`, fontSize: 16, fill: "#495057", align: "left", alpha: 1 });
    commands.push({ type: "text", layer: "hud", x: w - 236, y: 96, text: `Best ${player.bestLap ? formatTime(player.bestLap) : "--:--.---"}  ${Math.round(Math.abs(player.speed) * 3.2)} km/h`, fontSize: 13, fill: "#868e96", align: "left", alpha: 1 });
    if (player.wrongWay) {
      commands.push({ type: "text", layer: "hud", x: w / 2, y: 84, text: "⚠ Wrong way!", fontSize: 30, fill: "#e03131", align: "center", alpha: 1, weight: "bold" });
    }
    const itemDef = player.pendingItem ? null : getItem(player.item);
    commands.push({ type: "rect", layer: "hud", x: 18, y: h - 104, width: 86, height: 86, fill: "#ffffff", stroke: itemDef ? itemDef.color : "#dee2e6", lineWidth: 3, alpha: 0.88, radius: 16 });
    commands.push({
      type: "text", layer: "hud", x: 61, y: h - 52,
      text: player.pendingItem ? "🎲" : itemDef ? itemDef.icon : "·",
      fontSize: 34, fill: "#212529", align: "center", alpha: 1,
    });
    if (itemDef && player.itemCount > 1) {
      commands.push({ type: "text", layer: "hud", x: 92, y: h - 28, text: `×${player.itemCount}`, fontSize: 16, fill: "#212529", align: "center", alpha: 1, weight: "bold" });
    }
    if (player.drift.active) {
      const tierColor = player.drift.tier >= 2 ? "#ff922b" : player.drift.tier === 1 ? "#4dabf7" : "#ced4da";
      commands.push({ type: "rect", layer: "hud", x: w / 2 - 90, y: h - 42, width: 180, height: 14, fill: "#e9ecef", alpha: 0.85, radius: 7 });
      commands.push({ type: "rect", layer: "hud", x: w / 2 - 90, y: h - 42, width: 180 * clamp(player.drift.charge / 1.55, 0, 1), height: 14, fill: tierColor, alpha: 1, radius: 7 });
    }
  }
  const standings = sortedByPosition(race);
  commands.push({ type: "rect", layer: "hud", x: w - 188, y: 120, width: 172, height: 24 + standings.length * 19, fill: "#ffffff", stroke: "#dee2e6", lineWidth: 1.5, alpha: 0.72, radius: 12 });
  standings.forEach((kart, i) => {
    commands.push({
      type: "circle", layer: "hud", x: w - 168, y: 140 + i * 19, radius: 6,
      fill: kart.color, stroke: "#ffffff", lineWidth: 1.4, alpha: 1,
    });
    commands.push({
      type: "text", layer: "hud", x: w - 156, y: 145 + i * 19,
      text: `${kart.position}. ${kart.name}${kart.finished ? " 🏁" : ""}`,
      fontSize: 13, fill: kart.id === race.playerKartId ? "#c2255c" : "#343a40",
      align: "left", alpha: 1, weight: kart.id === race.playerKartId ? "bold" : "normal",
    });
  });
  if (race.phase === "countdown") {
    const value = Math.ceil(race.countdown);
    commands.push({
      type: "text", layer: "hud", x: w / 2, y: h / 2,
      text: value > 0 ? String(value) : "GO!",
      fontSize: 96, fill: "#ff6b9d", align: "center", alpha: 1, weight: "bold",
    });
    commands.push({ type: "text", layer: "hud", x: w / 2, y: h / 2 + 52, text: race.track.name, fontSize: 24, fill: "#343a40", align: "center", alpha: 0.95 });
  }
  if (race.phase === "finished" && race.results) {
    commands.push({ type: "rect", layer: "hud", x: w / 2 - 210, y: 90, width: 420, height: 70 + race.results.length * 30, fill: "#ffffff", stroke: "#ffd43b", lineWidth: 3, alpha: 0.94, radius: 18 });
    commands.push({ type: "text", layer: "hud", x: w / 2, y: 132, text: "🏁 Results", fontSize: 30, fill: "#212529", align: "center", alpha: 1, weight: "bold" });
    race.results.forEach((result, i) => {
      commands.push({
        type: "text", layer: "hud", x: w / 2 - 180, y: 170 + i * 30,
        text: `${result.position}. ${result.name}  ${result.finishTimeText}`,
        fontSize: 18, fill: "#343a40", align: "left", alpha: 1,
      });
    });
  }
  return commands;
}
export function ordinalSuffix(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  switch (n % 10) {
    case 1: return "st";
    case 2: return "nd";
    case 3: return "rd";
    default: return "th";
  }
}
export function buildRenderCommands(race, camera = createCamera(), options = {}) {
  const time = options.time ?? race.time;
  const commands = [];
  commands.push(...trackRenderCommands(race, camera, time));
  commands.push(...entityRenderCommands(race, camera, time));
  if (race.particles) {
    const transform = (p) => worldToScreen(camera, p);
    transform.scale = camera.zoom;
    commands.push(...race.particles.renderCommands(transform));
  }
  commands.push(...kartRenderCommands(race, camera, time));
  if (options.minimap !== false) {
    commands.push(...minimapCommands(race, options.minimapOptions || {}));
  }
  if (options.hud !== false) commands.push(...hudCommands(race, camera));
  return commands;
}
export function applyRenderCommands(ctx, commands) {
  if (!ctx) throw new TypeError("a canvas 2d context is required");
  for (const cmd of commands) {
    ctx.save();
    ctx.globalAlpha = cmd.alpha ?? 1;
    if (cmd.type === "rect") {
      if (cmd.rotation) {
        ctx.translate(cmd.x + cmd.width / 2, cmd.y + cmd.height / 2);
        ctx.rotate(cmd.rotation);
        ctx.translate(-cmd.width / 2, -cmd.height / 2);
        drawRectPath(ctx, 0, 0, cmd.width, cmd.height, cmd.radius || 0);
      } else {
        drawRectPath(ctx, cmd.x, cmd.y, cmd.width, cmd.height, cmd.radius || 0);
      }
      if (cmd.fill) { ctx.fillStyle = cmd.fill; ctx.fill(); }
      if (cmd.stroke) { ctx.strokeStyle = cmd.stroke; ctx.lineWidth = cmd.lineWidth || 1; ctx.stroke(); }
    } else if (cmd.type === "circle") {
      ctx.beginPath();
      ctx.arc(cmd.x, cmd.y, Math.max(0.1, cmd.radius), 0, Math.PI * 2);
      if (cmd.fill) { ctx.fillStyle = cmd.fill; ctx.fill(); }
      if (cmd.stroke) { ctx.strokeStyle = cmd.stroke; ctx.lineWidth = cmd.lineWidth || 1; ctx.stroke(); }
    } else if (cmd.type === "polygon" || cmd.type === "polyline") {
      if (cmd.points.length) {
        ctx.beginPath();
        ctx.moveTo(cmd.points[0].x, cmd.points[0].y);
        for (let i = 1; i < cmd.points.length; i++) ctx.lineTo(cmd.points[i].x, cmd.points[i].y);
        if (cmd.closed) ctx.closePath();
        if (cmd.fill) { ctx.fillStyle = cmd.fill; ctx.fill(); }
        if (cmd.stroke) {
          ctx.strokeStyle = cmd.stroke;
          ctx.lineWidth = cmd.lineWidth || 1;
          ctx.lineJoin = "round";
          ctx.lineCap = "round";
          ctx.stroke();
        }
      }
    } else if (cmd.type === "line") {
      ctx.beginPath();
      if (cmd.dash && ctx.setLineDash) ctx.setLineDash(cmd.dash);
      ctx.moveTo(cmd.x1, cmd.y1);
      ctx.lineTo(cmd.x2, cmd.y2);
      ctx.strokeStyle = cmd.stroke || "#000000";
      ctx.lineWidth = cmd.lineWidth || 1;
      ctx.lineCap = "round";
      ctx.stroke();
    } else if (cmd.type === "text") {
      ctx.font = `${cmd.weight || "normal"} ${cmd.fontSize || 14}px system-ui, sans-serif`;
      ctx.textAlign = cmd.align || "left";
      if (cmd.halo && ctx.strokeText) { ctx.strokeStyle = cmd.halo; ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.strokeText(cmd.text, cmd.x, cmd.y); }
      ctx.fillStyle = cmd.fill || "#212529";
      ctx.fillText(cmd.text, cmd.x, cmd.y);
    } else if (cmd.type === "star") {
      drawStar(ctx, cmd.x, cmd.y, cmd.radius, cmd.rotation || 0);
      ctx.fillStyle = cmd.color || "#ffd43b";
      ctx.fill();
    }
    ctx.restore();
  }
  return commands.length;
}
function drawRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  if (r <= 0) { ctx.rect(x, y, width, height); return; }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}
function drawStar(ctx, cx, cy, radius, rotation) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.45;
    const a = rotation + (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}
