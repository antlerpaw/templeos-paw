import { Rng, clamp, mod, seedFrom } from "./rng.mjs";
import { ClosedSpline, makeHarmonicPoints, ribbonPolygons, splineSelfDistanceWarning } from "./spline.mjs";
import { boundsOf, dist } from "./vec.mjs";
export const TRACK_THEMES = {
  "sata-clouds": {
    id: "sata-clouds", name: "Sata Clouds", sky: "#bfe8ff", ground: "#a8e6b8",
    road: "#fff4d6", edge: "#ff9ec6", accent: "#ffb84d", cloud: "#ffffff",
    decorationKinds: ["cloud", "sata-stall", "sugar-tree", "balloon"],
  },
  "sleepy-sky": {
    id: "sleepy-sky", name: "Sleepy Sky", sky: "#d9d2ff", ground: "#b8c8ff",
    road: "#f3efff", edge: "#9a8cff", accent: "#ffd166", cloud: "#f8f5ff",
    decorationKinds: ["cloud", "moon-lamp", "pillow", "star-post"],
  },
  "melon-soda": {
    id: "melon-soda", name: "Melon Soda Bay", sky: "#c8fff2", ground: "#8fe3c0",
    road: "#fff8dc", edge: "#2ec4a6", accent: "#ff6b9d", cloud: "#ffffff",
    decorationKinds: ["cloud", "soda-fountain", "melon", "umbrella"],
  },
  "peach-dusk": {
    id: "peach-dusk", name: "Peach Dusk", sky: "#ffd9c2", ground: "#ffc2d4",
    road: "#fff1e0", edge: "#ff7b7b", accent: "#845ef7", cloud: "#fff0f5",
    decorationKinds: ["cloud", "lantern", "peach-tree", "sata-stall"],
  },
};
export const TRACK_PRESETS = [
  {
    id: "sata-andagi-loop", name: "Sata Andagi Loop", theme: "sata-clouds",
    description: "A gentle golden loop over soft clouds. Good first race.",
    baseRadius: 225, squashY: 0.8, count: 12, width: 30, difficulty: 1,
    harmonics: [{ k: 2, amp: 0.1, phase: 0.4 }, { k: 3, amp: 0.05, phase: 2.1 }],
  },
  {
    id: "cloud-clock-circuit", name: "Cloud Clock Circuit", theme: "sleepy-sky",
    description: "Hands of a sleepy clock sweep the corners around.",
    baseRadius: 245, squashY: 0.86, count: 14, width: 28, difficulty: 2,
    harmonics: [{ k: 3, amp: 0.14, phase: 0 }, { k: 5, amp: 0.05, phase: 1.0 }],
  },
  {
    id: "melon-soda-shore", name: "Melon Soda Shore", theme: "melon-soda",
    description: "Fizzy straights and a bubbly hairpin by the bay.",
    baseRadius: 255, squashY: 0.72, count: 14, width: 29, difficulty: 2,
    harmonics: [{ k: 2, amp: 0.18, phase: 1.2 }, { k: 4, amp: 0.07, phase: 0.3 }],
  },
  {
    id: "sleepy-pillow-peaks", name: "Sleepy Pillow Peaks", theme: "sleepy-sky",
    description: "Tight drowsy turns. Yawn carefully, drift softly.",
    baseRadius: 235, squashY: 0.9, count: 16, width: 26, difficulty: 3,
    harmonics: [{ k: 4, amp: 0.13, phase: 0.7 }, { k: 6, amp: 0.05, phase: 2.4 }],
  },
  {
    id: "peach-lantern-drift", name: "Peach Lantern Drift", theme: "peach-dusk",
    description: "Lantern-lit esses made for long, happy drifts.",
    baseRadius: 265, squashY: 0.76, count: 16, width: 28, difficulty: 3,
    harmonics: [{ k: 3, amp: 0.16, phase: 2.0 }, { k: 5, amp: 0.08, phase: 0.1 }],
  },
  {
    id: "grand-sata-skyway", name: "Grand Sata Skyway", theme: "sata-clouds",
    description: "The big championship finale above everything.",
    baseRadius: 290, squashY: 0.82, count: 18, width: 30, difficulty: 4,
    harmonics: [{ k: 2, amp: 0.13, phase: 0.2 }, { k: 4, amp: 0.09, phase: 1.7 }, { k: 7, amp: 0.035, phase: 0.9 }],
  },
];
export function getPreset(id) {
  return TRACK_PRESETS.find((p) => p.id === id) || TRACK_PRESETS[0];
}
export const SURFACES = {
  road: { id: "road", grip: 1, drag: 0, maxSpeedFactor: 1, rumble: 0 },
  cloudfluff: { id: "cloudfluff", grip: 0.72, drag: 1.15, maxSpeedFactor: 0.52, rumble: 0.35 },
  sugar: { id: "sugar", grip: 0.9, drag: 0.35, maxSpeedFactor: 0.82, rumble: 0.12 },
  boostpad: { id: "boostpad", grip: 1, drag: 0, maxSpeedFactor: 1.25, rumble: 0, boost: true },
  puddle: { id: "puddle", grip: 0.35, drag: 0.2, maxSpeedFactor: 0.9, rumble: 0.1, slippery: true },
  barrier: { id: "barrier", grip: 0.6, drag: 2, maxSpeedFactor: 0.4, rumble: 0.8 },
};
function buildCheckpoints(spline, width, count) {
  const checkpoints = [];
  for (let i = 0; i < count; i++) {
    const s = (spline.length * i) / count;
    const f = spline.sampleAtDistance(s);
    checkpoints.push({
      index: i, s, x: f.x, y: f.y, angle: f.angle,
      nx: f.nx, ny: f.ny, width,
      isStart: i === 0,
      left: { x: f.x + f.nx * (width / 2), y: f.y + f.ny * (width / 2) },
      right: { x: f.x - f.nx * (width / 2), y: f.y - f.ny * (width / 2) },
    });
  }
  return checkpoints;
}
function buildItemBoxRows(spline, width, rng, rows) {
  const boxes = [];
  let id = 0;
  for (let r = 0; r < rows; r++) {
    const s = mod(spline.length * ((r + 0.62) / rows) + rng.range(-12, 12), spline.length);
    const offsets = [-width * 0.28, 0, width * 0.28];
    for (const offset of offsets) {
      const p = spline.pointAtDistance(s, offset);
      boxes.push({
        id: id++, row: r, s, offset, x: p.x, y: p.y,
        radius: 3.4, active: true, respawnTimer: 0, spinPhase: rng.range(0, Math.PI * 2),
      });
    }
  }
  return boxes;
}
function buildBoostPads(spline, width, rng, count) {
  const pads = [];
  for (let i = 0; i < count; i++) {
    let bestS = (spline.length * (i + 0.35)) / count;
    let bestScore = -Infinity;
    for (let probe = 0; probe < 14; probe++) {
      const s = mod(bestS + rng.range(-70, 70), spline.length);
      const straightness = 1 / (0.004 + spline.curvatureAhead(s, 60).maxAbs);
      if (straightness > bestScore) { bestScore = straightness; bestS = s; }
    }
    const offset = rng.pick([-width * 0.22, 0, width * 0.22]);
    const f = spline.frameAtDistance(bestS, offset);
    pads.push({
      id: i, s: bestS, offset, x: f.x, y: f.y, angle: f.angle,
      length: 16, width: 9, radius: 7.5,
    });
  }
  return pads;
}
function buildSugarZones(spline, width, rng, count) {
  const zones = [];
  for (let i = 0; i < count; i++) {
    const s = rng.range(0, spline.length);
    const side = rng.sign();
    const offset = side * (width / 2 + rng.range(2, 9));
    const p = spline.pointAtDistance(s, offset);
    zones.push({ id: i, kind: "sugar", s, offset, x: p.x, y: p.y, radius: rng.range(13, 22) });
  }
  return zones;
}
function buildDecorations(spline, width, theme, rng, count) {
  const decorations = [];
  for (let i = 0; i < count; i++) {
    const s = rng.range(0, spline.length);
    const side = rng.sign();
    const offset = side * (width / 2 + rng.range(16, 74));
    const p = spline.pointAtDistance(s, offset);
    const kind = rng.pick(theme.decorationKinds);
    decorations.push({
      id: i, kind, x: p.x, y: p.y, s, offset,
      scale: rng.range(0.75, 1.7), rotation: rng.range(0, Math.PI * 2),
      phase: rng.range(0, Math.PI * 2), bobSpeed: rng.range(0.4, 1.1),
      color: rng.pick(["#ffffff", "#ffe3ec", "#fff3bf", "#d3f9d8", "#e7f5ff"]),
    });
  }
  return decorations;
}
function buildStartGrid(spline, width, slots) {
  const grid = [];
  for (let i = 0; i < slots; i++) {
    const row = Math.floor(i / 2);
    const col = i % 2;
    const back = 14 + row * 13;
    const offset = (col === 0 ? -1 : 1) * Math.min(width * 0.24, 7.5);
    const s = mod(-back, spline.length);
    const f = spline.frameAtDistance(s, offset);
    grid.push({
      slot: i, row, col, s, offset, backDistance: back,
      x: f.x, y: f.y, heading: f.angle,
    });
  }
  return grid;
}
function computeSectorBoundaries(spline, sectors = 3) {
  const out = [];
  for (let i = 0; i < sectors; i++) {
    out.push({ index: i, startS: (spline.length * i) / sectors, endS: (spline.length * (i + 1)) / sectors });
  }
  return out;
}
function estimateLapTime(spline, width) {
  let time = 0;
  const step = 10;
  for (let s = 0; s < spline.length; s += step) {
    const curv = spline.curvatureAhead(s, 45).maxAbs;
    const target = clamp(66 - curv * 620, 26, 66);
    time += step / target;
  }
  void width;
  return time;
}
export function generateTrack(options = {}) {
  const preset = options.presetId ? getPreset(options.presetId) : null;
  const seed = seedFrom(options.seed ?? preset?.id ?? "sata-andagi-loop");
  const rng = new Rng(seed);
  const themeId = options.theme || preset?.theme || "sata-clouds";
  const theme = TRACK_THEMES[themeId] || TRACK_THEMES["sata-clouds"];
  const width = options.width ?? preset?.width ?? 29;
  let controlPoints = options.controlPoints ? options.controlPoints.map((p) => ({ x: p.x, y: p.y })) : null;
  if (!controlPoints) {
    const jitterScale = options.procedural ? 1 : 0.35;
    controlPoints = makeHarmonicPoints({
      count: options.count ?? preset?.count ?? 13,
      baseRadius: options.baseRadius ?? preset?.baseRadius ?? 240,
      squashY: options.squashY ?? preset?.squashY ?? 0.8,
      harmonics: options.harmonics ?? preset?.harmonics ?? [{ k: 2, amp: 0.14, phase: rng.range(0, 6) }, { k: 4, amp: 0.06, phase: rng.range(0, 6) }],
      jitter: (options.jitter ?? 7) * jitterScale,
    }, rng);
  }
  const spline = new ClosedSpline(controlPoints, {
    tension: options.tension ?? 0.5,
    samplesPerSegment: options.samplesPerSegment ?? 28,
  });
  const checkpointCount = options.checkpointCount ?? 12;
  const track = {
    id: options.id || preset?.id || `procedural-${seed.toString(16)}`,
    name: options.name || preset?.name || "Procedural Cloud Circuit",
    description: options.description || preset?.description || "A brand new circuit dreamed up by clouds.",
    presetId: preset?.id || null,
    seed,
    theme,
    themeId: theme.id,
    width,
    difficulty: options.difficulty ?? preset?.difficulty ?? 2,
    controlPoints,
    spline,
    length: spline.length,
    checkpoints: buildCheckpoints(spline, width, checkpointCount),
    itemBoxes: buildItemBoxRows(spline, width, rng, options.itemRows ?? 4),
    boostPads: buildBoostPads(spline, width, rng, options.boostPads ?? 4),
    sugarZones: buildSugarZones(spline, width, rng, options.sugarZones ?? 5),
    decorations: buildDecorations(spline, width, theme, rng, options.decorations ?? 90),
    startGrid: buildStartGrid(spline, width, options.gridSlots ?? 12),
    sectors: computeSectorBoundaries(spline, 3),
    bounds: spline.bounds(width),
    barrierDistance: width / 2 + (options.runoff ?? 15),
    runoff: options.runoff ?? 15,
  };
  track.estimatedLapTime = estimateLapTime(spline, width);
  track.selfDistance = splineSelfDistanceWarning(spline, width + 6);
  track.ribbon = ribbonPolygons(spline, width, 9);
  track.minimap = buildMinimapData(track);
  return track;
}
export function buildMinimapData(track, padding = 0.06) {
  const b = track.bounds;
  const spanX = Math.max(1, b.width);
  const spanY = Math.max(1, b.height);
  const span = Math.max(spanX, spanY);
  const project = (p) => ({
    x: 0.5 + ((p.x - b.center.x) / span) * (1 - padding * 2),
    y: 0.5 + ((p.y - b.center.y) / span) * (1 - padding * 2),
  });
  const points = [];
  for (let s = 0; s < track.length; s += Math.max(6, track.length / 140)) {
    points.push(project(track.spline.pointAtDistance(s, 0)));
  }
  return { points, project, bounds: b, span };
}
export function minimapPoint(track, pos) {
  const b = track.bounds;
  const span = Math.max(1, Math.max(b.width, b.height));
  return {
    x: clamp(0.5 + ((pos.x - b.center.x) / span) * 0.88, 0, 1),
    y: clamp(0.5 + ((pos.y - b.center.y) / span) * 0.88, 0, 1),
  };
}
export function nearestOnTrack(track, pos, hintIndex = -1) {
  const near = track.spline.nearest(pos, hintIndex, 72);
  const half = track.width / 2;
  return {
    ...near,
    onRoad: Math.abs(near.lateral) <= half,
    offBy: Math.max(0, Math.abs(near.lateral) - half),
    side: Math.sign(near.lateral) || 1,
  };
}
export function surfaceAt(track, pos, near = null) {
  const info = near || nearestOnTrack(track, pos);
  for (const pad of track.boostPads) {
    if (dist(pos, pad) <= pad.radius) return { ...SURFACES.boostpad, padId: pad.id, near: info };
  }
  if (info.onRoad) return { ...SURFACES.road, near: info };
  for (const zone of track.sugarZones) {
    if (dist(pos, zone) <= zone.radius) return { ...SURFACES.sugar, zoneId: zone.id, near: info };
  }
  if (Math.abs(info.lateral) > track.barrierDistance) return { ...SURFACES.barrier, near: info };
  return { ...SURFACES.cloudfluff, near: info };
}
export function racingLinePoint(track, s, personalOffset = 0) {
  const offset = clamp(
    track.spline.racingLineOffset(s, track.width) + personalOffset,
    -(track.width / 2 - 2.6), track.width / 2 - 2.6,
  );
  const frame = track.spline.frameAtDistance(s, offset);
  return { ...frame, racingOffset: offset };
}
export function targetSpeedForCurvature(curvature, baseMax = 64) {
  return clamp(baseMax - Math.abs(curvature) * 640, 24, baseMax);
}
export function checkpointIndexAt(track, s) {
  const n = track.checkpoints.length;
  return clamp(Math.floor((mod(s, track.length) / track.length) * n), 0, n - 1);
}
export function sectorIndexAt(track, s) {
  const wrapped = mod(s, track.length);
  for (const sector of track.sectors) {
    if (wrapped >= sector.startS && wrapped < sector.endS) return sector.index;
  }
  return track.sectors.length - 1;
}
export function crossedCheckpoint(track, prevTotal, newTotal) {
  const crossed = [];
  if (newTotal <= prevTotal) return crossed;
  const n = track.checkpoints.length;
  const spacing = track.length / n;
  const first = Math.floor(prevTotal / spacing) + 1;
  const last = Math.floor(newTotal / spacing);
  for (let k = first; k <= last; k++) {
    crossed.push({ checkpointIndex: mod(k, n), atTotal: k * spacing, lapBoundary: mod(k, n) === 0 });
  }
  return crossed;
}
export function progressDelta(track, prevS, newS) {
  let d = newS - prevS;
  const half = track.length / 2;
  if (d > half) d -= track.length;
  if (d < -half) d += track.length;
  return d;
}
export function trackSummary(track) {
  let maxCurv = 0;
  let curvSum = 0;
  for (const sm of track.spline.samples) {
    maxCurv = Math.max(maxCurv, Math.abs(sm.curvature));
    curvSum += Math.abs(sm.curvature);
  }
  return {
    id: track.id, name: track.name, theme: track.themeId,
    length: Math.round(track.length), width: track.width,
    checkpoints: track.checkpoints.length,
    itemBoxes: track.itemBoxes.length,
    boostPads: track.boostPads.length,
    estimatedLapTime: Math.round(track.estimatedLapTime * 10) / 10,
    maxCurvature: Math.round(maxCurv * 10000) / 10000,
    meanCurvature: Math.round((curvSum / track.spline.samples.length) * 10000) / 10000,
    difficulty: track.difficulty,
    selfDistanceOk: track.selfDistance.ok,
  };
}
export function validateTrack(track) {
  const problems = [];
  if (!track || !track.spline) problems.push("missing spline");
  if (track && track.length < 400) problems.push("track too short");
  if (track && track.width < 16) problems.push("track too narrow");
  if (track && track.checkpoints.length < 4) problems.push("too few checkpoints");
  if (track && track.startGrid.length < 2) problems.push("grid too small");
  if (track) {
    const b = boundsOf(track.controlPoints);
    if (b.width < 100 || b.height < 80) problems.push("control points too clustered");
  }
  return { ok: problems.length === 0, problems };
}
export function serializeTrackRef(track) {
  return {
    id: track.id, name: track.name, presetId: track.presetId, seed: track.seed,
    themeId: track.themeId, width: track.width,
    controlPoints: track.controlPoints.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 })),
  };
}
export function deserializeTrackRef(ref) {
  if (!ref || !Array.isArray(ref.controlPoints)) throw new TypeError("invalid track reference");
  return generateTrack({
    id: ref.id, name: ref.name, presetId: ref.presetId, seed: ref.seed,
    theme: ref.themeId, width: ref.width, controlPoints: ref.controlPoints,
  });
}
export function resetItemBoxes(track) {
  for (const box of track.itemBoxes) {
    box.active = true;
    box.respawnTimer = 0;
  }
}
export function updateItemBoxes(track, dt) {
  const respawned = [];
  for (const box of track.itemBoxes) {
    if (!box.active) {
      box.respawnTimer -= dt;
      if (box.respawnTimer <= 0) {
        box.active = true;
        box.respawnTimer = 0;
        respawned.push(box.id);
      }
    }
  }
  return respawned;
}
