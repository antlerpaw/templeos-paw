import { NoteType, noteEndBeat } from "./chart.mjs";
import { applyEasing, clamp, clamp01, createRng, formatPercent, formatScore, formatTime, lerp, lerpColor } from "./util.mjs";

export const THEMES = Object.freeze({
  cloudAfternoon: Object.freeze({
    name: "cloudAfternoon",
    background: "#fdf3e3",
    lane: "#ffe8c9",
    laneAlt: "#fff6e8",
    receptor: "#f2a65a",
    tap: "#ff9eb5",
    hold: "#8fd0ff",
    slide: "#b8a7ff",
    flick: "#ffd166",
    text: "#5b4a3f",
    accent: "#e76f8a",
  }),
  sunsetStamp: Object.freeze({
    name: "sunsetStamp",
    background: "#2b2135",
    lane: "#3d2f4d",
    laneAlt: "#46365a",
    receptor: "#ffb4a2",
    tap: "#ff8fab",
    hold: "#7bdff2",
    slide: "#cdb4ff",
    flick: "#ffe066",
    text: "#fff1e6",
    accent: "#ff8fab",
  }),
  sataShop: Object.freeze({
    name: "sataShop",
    background: "#fff8ec",
    lane: "#f7e3c3",
    laneAlt: "#fdf0d8",
    receptor: "#c97b3f",
    tap: "#e8a15c",
    hold: "#a7c957",
    slide: "#6a994e",
    flick: "#f2cc8f",
    text: "#4a3220",
    accent: "#bc6c25",
  }),
});
export function resolveTheme(theme) {
  if (typeof theme === "string") return THEMES[theme] ?? THEMES.cloudAfternoon;
  return { ...THEMES.cloudAfternoon, ...(theme ?? {}) };
}
export function laneLayout(lanes, width = 720, height = 960) {
  const playWidth = Math.min(width * 0.82, lanes * 110);
  const laneWidth = playWidth / lanes;
  const left = (width - playWidth) / 2;
  const judgeY = height * 0.84;
  const topY = height * 0.08;
  const laneCenters = [];
  for (let lane = 0; lane < lanes; lane += 1) laneCenters.push(left + laneWidth * (lane + 0.5));
  return { lanes, width, height, left, playWidth, laneWidth, judgeY, topY, laneCenters };
}
export function noteY(noteTime, currentTime, layout, approachSeconds = 1.8) {
  const progress = 1 - (noteTime - currentTime) / approachSeconds;
  return lerp(layout.topY, layout.judgeY, progress);
}
export function noteScale(noteTime, currentTime, approachSeconds = 1.8) {
  const progress = clamp01(1 - (noteTime - currentTime) / approachSeconds);
  return lerp(0.55, 1, applyEasing("easeOutQuad", progress));
}
export function judgePopup(judge, ageSeconds) {
  const life = 0.55;
  if (!judge || ageSeconds > life) return null;
  const t = ageSeconds / life;
  const labels = { perfect: "PERFECT", great: "GREAT", good: "GOOD", miss: "MISS" };
  const colors = { perfect: "#ffcf56", great: "#7bdff2", good: "#a7c957", miss: "#9a8c98" };
  return {
    label: labels[judge],
    color: colors[judge],
    alpha: 1 - t * t,
    scale: 1 + 0.35 * applyEasing("easeOutBack", clamp01(ageSeconds / 0.18)) - 0.1 * t,
    yOffset: -46 * t,
  };
}
export function cloudDecorations(seed = 5, count = 9, width = 720, height = 960) {
  const rng = createRng(seed);
  const clouds = [];
  for (let i = 0; i < count; i += 1) {
    clouds.push({
      x: rng.range(0, width),
      y: rng.range(0, height * 0.7),
      radius: rng.range(26, 74),
      speed: rng.range(4, 16),
      alpha: rng.range(0.18, 0.5),
      puffs: rng.int(3, 6),
    });
  }
  return clouds;
}
export function cloudCommands(clouds, time, theme) {
  const commands = [];
  for (const cloud of clouds) {
    const x = ((cloud.x + time * cloud.speed) % 860) - 70;
    for (let puff = 0; puff < cloud.puffs; puff += 1) {
      commands.push({
        type: "circle",
        x: x + (puff - cloud.puffs / 2) * cloud.radius * 0.55,
        y: cloud.y + Math.sin(puff * 1.7) * cloud.radius * 0.16,
        radius: cloud.radius * (0.62 + 0.1 * Math.sin(puff * 2.3)),
        fill: "#ffffff",
        alpha: cloud.alpha,
        layer: "background",
      });
    }
  }
  void theme;
  return commands;
}
export function sataAndagiCommands(x, y, radius, rotation = 0) {
  const commands = [];
  commands.push({ type: "circle", x, y, radius, fill: "#e8a15c", stroke: "#bc6c25", layer: "mascot" });
  const rng = createRng(Math.floor(x + y + radius));
  for (let i = 0; i < 7; i += 1) {
    const angle = rotation + rng.range(0, Math.PI * 2);
    const distance = rng.range(0, radius * 0.62);
    commands.push({
      type: "circle",
      x: x + Math.cos(angle) * distance,
      y: y + Math.sin(angle) * distance,
      radius: radius * rng.range(0.08, 0.16),
      fill: "#c97b3f",
      alpha: 0.65,
      layer: "mascot",
    });
  }
  return commands;
}
export class ParticleSystem {
  constructor(capacity = 400) {
    this.capacity = capacity;
    this.particles = [];
  }
  burst(x, y, options = {}) {
    const rng = createRng(options.seed ?? Math.floor(x * 31 + y * 17 + this.particles.length));
    const count = options.count ?? 18;
    for (let i = 0; i < count; i += 1) {
      const angle = rng.range(0, Math.PI * 2);
      const speed = rng.range(40, options.speed ?? 220);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        life: rng.range(0.35, 0.85),
        age: 0,
        radius: rng.range(2, 6),
        color: options.color ?? "#ff9eb5",
        shape: options.shape ?? "circle",
      });
    }
    if (this.particles.length > this.capacity) {
      this.particles.splice(0, this.particles.length - this.capacity);
    }
    return this.particles.length;
  }
  update(dt) {
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 340 * dt;
      particle.vx *= 0.985;
    }
    this.particles = this.particles.filter((particle) => particle.age < particle.life);
    return this.particles.length;
  }
  commands() {
    return this.particles.map((particle) => ({
      type: particle.shape === "star" ? "star" : "circle",
      x: particle.x,
      y: particle.y,
      radius: particle.radius * (1 - particle.age / particle.life),
      fill: particle.color,
      alpha: 1 - particle.age / particle.life,
      layer: "particles",
    }));
  }
  clear() {
    this.particles.length = 0;
  }
}
export function buildRenderCommands(game, time, options = {}) {
  const theme = resolveTheme(options.theme);
  const width = options.width ?? 720;
  const height = options.height ?? 960;
  const approachSeconds = options.approachSeconds ?? 1.8;
  const layout = laneLayout(game.chart.lanes, width, height);
  const commands = [];
  commands.push({ type: "rect", x: 0, y: 0, width, height, fill: theme.background, layer: "background" });
  commands.push(...cloudCommands(options.clouds ?? cloudDecorations(5, 7, width, height), time, theme));
  for (let lane = 0; lane < layout.lanes; lane += 1) {
    commands.push({
      type: "rect",
      x: layout.left + lane * layout.laneWidth,
      y: layout.topY,
      width: layout.laneWidth,
      height: layout.judgeY - layout.topY + 54,
      fill: lane % 2 === 0 ? theme.lane : theme.laneAlt,
      alpha: game.heldLanes.has(lane) ? 0.95 : 0.72,
      layer: "lanes",
    });
    commands.push({
      type: "line",
      x1: layout.left + lane * layout.laneWidth,
      y1: layout.topY,
      x2: layout.left + lane * layout.laneWidth,
      y2: layout.judgeY + 54,
      stroke: theme.receptor,
      alpha: 0.28,
      layer: "lanes",
    });
  }
  commands.push({
    type: "line",
    x1: layout.left,
    y1: layout.judgeY,
    x2: layout.left + layout.playWidth,
    y2: layout.judgeY,
    stroke: theme.receptor,
    lineWidth: 3,
    layer: "judge-line",
  });
  for (let lane = 0; lane < layout.lanes; lane += 1) {
    const pressed = game.heldLanes.has(lane);
    commands.push({
      type: "circle",
      x: layout.laneCenters[lane],
      y: layout.judgeY,
      radius: layout.laneWidth * (pressed ? 0.4 : 0.34),
      fill: pressed ? theme.accent : theme.receptor,
      alpha: pressed ? 0.9 : 0.55,
      stroke: "#ffffff",
      layer: "receptors",
      lane,
    });
  }
  const visible = game.visibleNotes(time, approachSeconds);
  for (const note of visible) {
    const x = layout.laneCenters[note.lane];
    const y = noteY(note.time, time, layout, approachSeconds);
    const scale = noteScale(note.time, time, approachSeconds);
    const radius = layout.laneWidth * 0.36 * scale;
    const color = theme[note.type] ?? theme.tap;
    if (note.type === NoteType.HOLD || note.type === NoteType.SLIDE) {
      const endY = noteY(note.endTime, time, layout, approachSeconds);
      const endX = note.type === NoteType.SLIDE ? layout.laneCenters[note.endLane] : x;
      commands.push({
        type: "path",
        points: [
          { x, y: Math.min(y, layout.judgeY) },
          { x: lerp(x, endX, 0.5), y: (Math.min(y, layout.judgeY) + endY) / 2 },
          { x: endX, y: endY },
        ],
        stroke: color,
        lineWidth: radius * 1.15,
        alpha: note.state === "holding" ? 0.95 : 0.62,
        layer: "notes",
        noteId: note.id,
      });
      commands.push({ type: "circle", x: endX, y: endY, radius: radius * 0.82, fill: color, stroke: "#ffffff", layer: "notes", noteId: note.id });
    }
    commands.push({
      type: "circle",
      x,
      y,
      radius,
      fill: color,
      stroke: "#ffffff",
      lineWidth: 3,
      alpha: note.state === "missed" ? 0.35 : 1,
      layer: "notes",
      noteId: note.id,
      noteType: note.type,
    });
    if (note.type === NoteType.FLICK) {
      const arrows = { up: "↑", down: "↓", left: "←", right: "→" };
      commands.push({
        type: "text",
        x,
        y: y + radius * 0.34,
        text: arrows[note.direction] ?? "↑",
        fontSize: radius * 1.05,
        fill: "#ffffff",
        align: "center",
        layer: "notes",
        noteId: note.id,
      });
    }
    if (note.state === "holding") {
      commands.push({
        type: "ring",
        x,
        y: layout.judgeY,
        radius: radius * (1.25 + 0.12 * Math.sin(time * 14)),
        stroke: color,
        alpha: 0.8,
        layer: "effects",
        noteId: note.id,
      });
    }
  }
  commands.push(...hudCommands(game, layout, theme, time));
  if (options.particles) commands.push(...options.particles.commands());
  return { layout, theme, commands };
}
export function hudCommands(game, layout, theme, time) {
  const commands = [];
  const snapshot = game.snapshot(time);
  commands.push({ type: "text", x: 28, y: 46, text: formatScore(snapshot.score), fontSize: 34, fill: theme.text, align: "left", layer: "hud" });
  commands.push({ type: "text", x: layout.width - 28, y: 46, text: formatPercent(snapshot.accuracy), fontSize: 26, fill: theme.text, align: "right", layer: "hud" });
  if (snapshot.combo >= 2) {
    commands.push({
      type: "text",
      x: layout.width / 2,
      y: layout.height * 0.3,
      text: `${snapshot.combo} COMBO`,
      fontSize: 38 + Math.min(18, snapshot.combo / 8),
      fill: theme.accent,
      align: "center",
      layer: "hud",
    });
  }
  const popup = judgePopup(snapshot.lastJudge, snapshot.lastJudgeAge);
  if (popup) {
    commands.push({
      type: "text",
      x: layout.width / 2,
      y: layout.height * 0.42 + popup.yOffset,
      text: popup.label,
      fontSize: 44 * popup.scale,
      fill: popup.color,
      alpha: popup.alpha,
      align: "center",
      layer: "hud",
    });
  }
  commands.push({ type: "rect", x: 28, y: 64, width: 220, height: 14, fill: "#ffffff", alpha: 0.55, layer: "hud" });
  commands.push({
    type: "rect",
    x: 28,
    y: 64,
    width: 220 * clamp01(snapshot.health / 100),
    height: 14,
    fill: lerpColor("#e76f8a", "#a7c957", clamp01(snapshot.health / 100)),
    layer: "hud",
  });
  commands.push({ type: "rect", x: 28, y: 86, width: 220, height: 10, fill: "#ffffff", alpha: 0.45, layer: "hud" });
  commands.push({
    type: "rect",
    x: 28,
    y: 86,
    width: 220 * clamp01(snapshot.fever / 100),
    height: 10,
    fill: snapshot.feverActive ? "#ffcf56" : theme.accent,
    layer: "hud",
  });
  const duration = game.chart.bpmMap.beatToTime(Math.max(0, ...game.chart.notes.map((note) => noteEndBeat(note))));
  commands.push({ type: "text", x: layout.width - 28, y: 84, text: `${formatTime(time)} / ${formatTime(duration)}`, fontSize: 18, fill: theme.text, align: "right", layer: "hud" });
  commands.push(...sataAndagiCommands(layout.width - 62, layout.height - 62, 34, time * 0.6));
  return commands;
}
export function resultsCommands(results, options = {}) {
  const theme = resolveTheme(options.theme);
  const width = options.width ?? 720;
  const height = options.height ?? 960;
  const commands = [];
  commands.push({ type: "rect", x: 0, y: 0, width, height, fill: theme.background, layer: "background" });
  commands.push(...cloudCommands(cloudDecorations(17, 8, width, height), 2, theme));
  commands.push({ type: "text", x: width / 2, y: 130, text: results.title, fontSize: 40, fill: theme.text, align: "center", layer: "results" });
  commands.push({ type: "text", x: width / 2, y: 260, text: results.grade, fontSize: 150, fill: theme.accent, align: "center", layer: "results" });
  commands.push({ type: "text", x: width / 2, y: 350, text: formatScore(results.score), fontSize: 48, fill: theme.text, align: "center", layer: "results" });
  const rows = [
    ["Accuracy", formatPercent(results.accuracy)],
    ["Max Combo", String(results.maxCombo)],
    ["Perfect", String(results.counts.perfect)],
    ["Great", String(results.counts.great)],
    ["Good", String(results.counts.good)],
    ["Miss", String(results.counts.miss)],
  ];
  rows.forEach(([label, value], index) => {
    const y = 440 + index * 52;
    commands.push({ type: "text", x: width * 0.3, y, text: label, fontSize: 28, fill: theme.text, align: "left", layer: "results" });
    commands.push({ type: "text", x: width * 0.7, y, text: value, fontSize: 28, fill: theme.text, align: "right", layer: "results" });
  });
  if (results.fullCombo) {
    commands.push({ type: "text", x: width / 2, y: 790, text: results.allPerfect ? "ALL PERFECT!" : "FULL COMBO!", fontSize: 38, fill: theme.accent, align: "center", layer: "results" });
  }
  commands.push(...sataAndagiCommands(width / 2, 880, 42, 0.4));
  return commands;
}
export function menuCommands(progressSummary, campaignMapEntries, options = {}) {
  const theme = resolveTheme(options.theme);
  const width = options.width ?? 720;
  const commands = [{ type: "rect", x: 0, y: 0, width, height: options.height ?? 960, fill: theme.background, layer: "background" }];
  commands.push({ type: "text", x: width / 2, y: 80, text: "Chmurkowy Rytm", fontSize: 46, fill: theme.accent, align: "center", layer: "menu" });
  commands.push({
    type: "text",
    x: width / 2,
    y: 126,
    text: `Pieczatki: ${progressSummary.totalStamps}  Gwiazdki: ${progressSummary.stars}/${progressSummary.maxStars}`,
    fontSize: 24,
    fill: theme.text,
    align: "center",
    layer: "menu",
  });
  campaignMapEntries.forEach((stage, index) => {
    const y = 190 + index * 76;
    commands.push({
      type: "rect",
      x: 70,
      y: y - 32,
      width: width - 140,
      height: 62,
      fill: stage.unlocked ? theme.lane : "#d8cfc4",
      alpha: stage.unlocked ? 1 : 0.55,
      layer: "menu",
      stageId: stage.id,
    });
    commands.push({ type: "text", x: 100, y: y + 8, text: stage.unlocked ? stage.title : "???", fontSize: 27, fill: theme.text, align: "left", layer: "menu" });
    commands.push({ type: "text", x: width - 100, y: y + 8, text: "★".repeat(stage.stars) + "☆".repeat(3 - stage.stars), fontSize: 26, fill: theme.accent, align: "right", layer: "menu" });
  });
  return commands;
}
export function countCommandsByLayer(commands) {
  const counts = {};
  for (const command of commands) counts[command.layer] = (counts[command.layer] ?? 0) + 1;
  return counts;
}
export function validateCommands(commands) {
  const errors = [];
  const allowed = new Set(["rect", "circle", "line", "text", "path", "ring", "star"]);
  for (const command of commands) {
    if (!allowed.has(command.type)) errors.push(`unknown command type ${command.type}`);
    if (command.alpha !== undefined && (command.alpha < 0 || command.alpha > 1)) errors.push("alpha out of range");
  }
  return errors;
}
export function interpolateNotePosition(note, time, layout, approachSeconds = 1.8) {
  const y = noteY(note.time ?? time, time, layout, approachSeconds);
  return { x: layout.laneCenters[note.lane], y, progress: clamp(1 - ((note.time ?? time) - time) / approachSeconds, 0, 1.2) };
}
