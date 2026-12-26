import { BpmMap, TimeSignatureMap } from "./timing.mjs";
import { clamp, createRng, hashValue, mean, maxValue, assertRange } from "./util.mjs";

export const NoteType = Object.freeze({
  TAP: "tap",
  HOLD: "hold",
  SLIDE: "slide",
  FLICK: "flick",
});
export const NOTE_TYPES = Object.values(NoteType);
export const FLICK_DIRECTIONS = ["up", "down", "left", "right"];
export const SUPPORTED_LANES = [4, 6, 8];
let nextNoteId = 1;
export function createNote({ beat, lane, type = NoteType.TAP, durationBeats = 0, endLane = null, direction = null, id = null }) {
  if (!NOTE_TYPES.includes(type)) throw new TypeError(`unknown note type ${type}`);
  const note = {
    id: id ?? nextNoteId++,
    beat,
    lane,
    type,
    durationBeats: type === NoteType.HOLD || type === NoteType.SLIDE ? durationBeats : 0,
    endLane: type === NoteType.SLIDE ? (endLane ?? lane) : null,
    direction: type === NoteType.FLICK ? (direction ?? "up") : null,
  };
  return note;
}
export function noteEndBeat(note) {
  return note.beat + (note.durationBeats || 0);
}
export function isLongNote(note) {
  return note.type === NoteType.HOLD || note.type === NoteType.SLIDE;
}
export function createChart(options = {}) {
  const chart = {
    id: options.id ?? "untitled-cloud",
    title: options.title ?? "Popoludnie na chmurce",
    artist: options.artist ?? "Pani Popoludnie",
    lanes: options.lanes ?? 4,
    difficultyName: options.difficultyName ?? "normal",
    level: options.level ?? 5,
    bpmMap: options.bpmMap instanceof BpmMap ? options.bpmMap : BpmMap.fromJSON(options.bpmMap ?? { segments: [{ beat: 0, bpm: options.bpm ?? 120 }], offsetSeconds: options.offsetSeconds ?? 0 }),
    signatures: options.signatures instanceof TimeSignatureMap ? options.signatures : TimeSignatureMap.fromJSON(options.signatures ?? [{ beat: 0, numerator: 4, denominator: 4 }]),
    notes: [],
    meta: { flavor: "sata andagi", ...(options.meta ?? {}) },
  };
  for (const note of options.notes ?? []) addNote(chart, note);
  sortNotes(chart);
  return chart;
}
export function addNote(chart, noteInput) {
  const note = noteInput.type && noteInput.id !== undefined && "durationBeats" in noteInput ? { ...noteInput } : createNote(noteInput);
  chart.notes.push(note);
  return note;
}
export function sortNotes(chart) {
  chart.notes.sort((a, b) => a.beat - b.beat || a.lane - b.lane || a.id - b.id);
  return chart;
}
export function cloneChart(chart) {
  return createChart({
    id: chart.id,
    title: chart.title,
    artist: chart.artist,
    lanes: chart.lanes,
    difficultyName: chart.difficultyName,
    level: chart.level,
    bpmMap: chart.bpmMap.clone(),
    signatures: TimeSignatureMap.fromJSON(chart.signatures.toJSON()),
    notes: chart.notes.map((note) => ({ ...note })),
    meta: { ...chart.meta },
  });
}
export function validateChart(chart) {
  const errors = [];
  const warnings = [];
  if (!SUPPORTED_LANES.includes(chart.lanes)) errors.push(`lanes must be one of ${SUPPORTED_LANES.join(",")}`);
  if (!chart.title) warnings.push("chart has no title");
  const occupied = new Map();
  for (const note of chart.notes) {
    if (!Number.isFinite(note.beat) || note.beat < 0) errors.push(`note ${note.id} has invalid beat`);
    if (!Number.isInteger(note.lane) || note.lane < 0 || note.lane >= chart.lanes) errors.push(`note ${note.id} lane out of range`);
    if (isLongNote(note) && !(note.durationBeats > 0)) errors.push(`note ${note.id} long note needs duration`);
    if (note.type === NoteType.SLIDE) {
      if (!Number.isInteger(note.endLane) || note.endLane < 0 || note.endLane >= chart.lanes) errors.push(`note ${note.id} slide end lane out of range`);
      if (note.endLane === note.lane) warnings.push(`note ${note.id} slide does not move`);
    }
    if (note.type === NoteType.FLICK && !FLICK_DIRECTIONS.includes(note.direction)) errors.push(`note ${note.id} flick direction invalid`);
    const key = `${note.beat.toFixed(6)}:${note.lane}`;
    if (occupied.has(key)) errors.push(`notes ${occupied.get(key)} and ${note.id} overlap at beat ${note.beat} lane ${note.lane}`);
    occupied.set(key, note.id);
  }
  const sorted = [...chart.notes].sort((a, b) => a.beat - b.beat);
  for (const note of sorted) {
    if (!isLongNote(note)) continue;
    for (const other of sorted) {
      if (other === note) continue;
      const insideHold = other.beat > note.beat && other.beat < noteEndBeat(note) && other.lane === note.lane;
      if (insideHold) errors.push(`note ${other.id} sits inside hold ${note.id} on same lane`);
    }
  }
  if (chart.notes.length === 0) warnings.push("chart has no notes");
  const density = chartStats(chart).notesPerSecond;
  if (density > 12) warnings.push("chart density is extremely high");
  return { valid: errors.length === 0, errors, warnings };
}
export function chartDurationBeats(chart) {
  let end = 0;
  for (const note of chart.notes) end = Math.max(end, noteEndBeat(note));
  return end;
}
export function chartDurationSeconds(chart) {
  return chart.bpmMap.beatToTime(chartDurationBeats(chart));
}
export function notesInBeatRange(chart, fromBeat, toBeat) {
  return chart.notes.filter((note) => note.beat >= fromBeat && note.beat <= toBeat);
}
export function notesInTimeRange(chart, fromTime, toTime) {
  return chart.notes.filter((note) => {
    const time = chart.bpmMap.beatToTime(note.beat);
    return time >= fromTime && time <= toTime;
  });
}
export function chartStats(chart) {
  const counts = { tap: 0, hold: 0, slide: 0, flick: 0 };
  const laneCounts = new Array(chart.lanes).fill(0);
  for (const note of chart.notes) {
    counts[note.type] += 1;
    if (laneCounts[note.lane] !== undefined) laneCounts[note.lane] += 1;
  }
  const duration = Math.max(chartDurationSeconds(chart), 0.001);
  const byBeat = new Map();
  for (const note of chart.notes) {
    const key = note.beat.toFixed(6);
    byBeat.set(key, (byBeat.get(key) ?? 0) + 1);
  }
  let maxSimultaneous = 0;
  let chordCount = 0;
  for (const count of byBeat.values()) {
    maxSimultaneous = Math.max(maxSimultaneous, count);
    if (count >= 2) chordCount += 1;
  }
  const gaps = [];
  const sorted = [...chart.notes].sort((a, b) => a.beat - b.beat);
  for (let i = 1; i < sorted.length; i += 1) gaps.push(sorted[i].beat - sorted[i - 1].beat);
  const peakWindow = peakDensity(chart, 2);
  return {
    totalNotes: chart.notes.length,
    counts,
    laneCounts,
    durationBeats: chartDurationBeats(chart),
    durationSeconds: duration,
    notesPerSecond: chart.notes.length / duration,
    notesPerBeat: chartDurationBeats(chart) > 0 ? chart.notes.length / chartDurationBeats(chart) : 0,
    maxSimultaneous,
    chordCount,
    averageGapBeats: gaps.length ? mean(gaps) : 0,
    minGapBeats: gaps.length ? Math.min(...gaps) : 0,
    peakNotesIn2Seconds: peakWindow,
    longNoteRatio: chart.notes.length ? (counts.hold + counts.slide) / chart.notes.length : 0,
  };
}
export function peakDensity(chart, windowSeconds) {
  const times = chart.notes.map((note) => chart.bpmMap.beatToTime(note.beat)).sort((a, b) => a - b);
  let best = 0;
  let left = 0;
  for (let right = 0; right < times.length; right += 1) {
    while (times[right] - times[left] > windowSeconds) left += 1;
    best = Math.max(best, right - left + 1);
  }
  return best;
}
export function estimateDifficulty(chart) {
  const stats = chartStats(chart);
  const densityScore = clamp(stats.notesPerSecond / 8, 0, 1.4);
  const chordScore = clamp(stats.maxSimultaneous / chart.lanes, 0, 1);
  const speedScore = clamp(chart.bpmMap.averageBpm(0, Math.max(1, stats.durationBeats)) / 200, 0, 1.2);
  const varietyScore = clamp((stats.counts.flick + stats.counts.slide) / Math.max(1, stats.totalNotes) * 3, 0, 1);
  const raw = densityScore * 5 + chordScore * 2 + speedScore * 2 + varietyScore * 1.5 + stats.peakNotesIn2Seconds / 8;
  const level = clamp(Math.round(raw), 1, 15);
  const label = level <= 3 ? "easy" : level <= 6 ? "normal" : level <= 9 ? "hard" : level <= 12 ? "expert" : "cloud-master";
  return { level, label, raw, densityScore, chordScore, speedScore, varietyScore };
}
export function detectPatterns(chart) {
  const sorted = [...chart.notes].sort((a, b) => a.beat - b.beat || a.lane - b.lane);
  const patterns = { streams: 0, trills: 0, stairs: 0, chords: 0, jacks: 0, holds: 0 };
  let streamRun = 1;
  let stairRun = 1;
  let stairDirection = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    const previous = sorted[i - 1];
    const current = sorted[i];
    const gap = current.beat - previous.beat;
    if (gap > 0 && gap <= 0.5) {
      streamRun += 1;
      if (streamRun === 8) patterns.streams += 1;
    } else streamRun = 1;
    if (gap === 0) patterns.chords += 1;
    if (current.lane === previous.lane && gap > 0 && gap <= 0.5) patterns.jacks += 1;
    const laneDelta = current.lane - previous.lane;
    if (Math.abs(laneDelta) === 1 && gap > 0 && gap <= 0.5) {
      if (laneDelta === stairDirection) stairRun += 1;
      else {
        stairDirection = laneDelta;
        stairRun = 2;
      }
      if (stairRun === 4) patterns.stairs += 1;
    } else {
      stairRun = 1;
      stairDirection = 0;
    }
    if (i >= 2) {
      const before = sorted[i - 2];
      const trill = before.lane === current.lane && previous.lane !== current.lane && gap <= 0.5 && previous.beat - before.beat <= 0.5;
      if (trill) patterns.trills += 1;
    }
  }
  patterns.holds = chart.notes.filter((note) => note.type === NoteType.HOLD).length;
  return patterns;
}
export function serializeChartText(chart) {
  const lines = [];
  lines.push(`id: ${chart.id}`);
  lines.push(`title: ${chart.title}`);
  lines.push(`artist: ${chart.artist}`);
  lines.push(`lanes: ${chart.lanes}`);
  lines.push(`difficulty: ${chart.difficultyName}`);
  lines.push(`level: ${chart.level}`);
  lines.push(`offset: ${chart.bpmMap.offsetSeconds}`);
  for (const segment of chart.bpmMap.segments) lines.push(`bpm: ${segment.beat} ${segment.bpm}`);
  for (const entry of chart.signatures.entries) lines.push(`signature: ${entry.beat} ${entry.numerator}/${entry.denominator}`);
  lines.push("---");
  for (const note of [...chart.notes].sort((a, b) => a.beat - b.beat || a.lane - b.lane)) {
    if (note.type === NoteType.HOLD) lines.push(`${note.beat} ${note.lane} hold ${note.durationBeats}`);
    else if (note.type === NoteType.SLIDE) lines.push(`${note.beat} ${note.lane} slide ${note.durationBeats} ${note.endLane}`);
    else if (note.type === NoteType.FLICK) lines.push(`${note.beat} ${note.lane} flick ${note.direction}`);
    else lines.push(`${note.beat} ${note.lane} tap`);
  }
  return lines.join("\n") + "\n";
}
export function parseChartText(text) {
  const header = { bpmSegments: [], signatures: [] };
  const notes = [];
  let inNotes = false;
  const lines = text.split(/\r?\n/);
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber += 1) {
    const line = lines[lineNumber].trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "---") {
      inNotes = true;
      continue;
    }
    if (!inNotes) {
      const colon = line.indexOf(":");
      if (colon < 0) throw new SyntaxError(`line ${lineNumber + 1}: expected header key: value`);
      const key = line.slice(0, colon).trim();
      const value = line.slice(colon + 1).trim();
      if (key === "bpm") {
        const [beat, bpm] = value.split(/\s+/).map(Number);
        header.bpmSegments.push({ beat, bpm });
      } else if (key === "signature") {
        const [beatText, sigText] = value.split(/\s+/);
        const [numerator, denominator] = sigText.split("/").map(Number);
        header.signatures.push({ beat: Number(beatText), numerator, denominator });
      } else if (key === "lanes" || key === "level") header[key] = Number(value);
      else if (key === "offset") header.offsetSeconds = Number(value);
      else if (key === "difficulty") header.difficultyName = value;
      else header[key] = value;
    } else {
      const parts = line.split(/\s+/);
      const beat = Number(parts[0]);
      const lane = Number(parts[1]);
      const type = parts[2] ?? "tap";
      if (!Number.isFinite(beat) || !Number.isInteger(lane)) throw new SyntaxError(`line ${lineNumber + 1}: invalid note`);
      if (type === "hold") notes.push(createNote({ beat, lane, type, durationBeats: Number(parts[3]) }));
      else if (type === "slide") notes.push(createNote({ beat, lane, type, durationBeats: Number(parts[3]), endLane: Number(parts[4]) }));
      else if (type === "flick") notes.push(createNote({ beat, lane, type, direction: parts[3] ?? "up" }));
      else if (type === "tap") notes.push(createNote({ beat, lane, type }));
      else throw new SyntaxError(`line ${lineNumber + 1}: unknown note type ${type}`);
    }
  }
  return createChart({
    id: header.id,
    title: header.title,
    artist: header.artist,
    lanes: header.lanes,
    difficultyName: header.difficultyName,
    level: header.level,
    bpmMap: { segments: header.bpmSegments.length ? header.bpmSegments : [{ beat: 0, bpm: 120 }], offsetSeconds: header.offsetSeconds ?? 0 },
    signatures: header.signatures.length ? header.signatures : undefined,
    notes,
  });
}
export function serializeChartJson(chart) {
  return JSON.stringify({
    id: chart.id,
    title: chart.title,
    artist: chart.artist,
    lanes: chart.lanes,
    difficultyName: chart.difficultyName,
    level: chart.level,
    bpmMap: chart.bpmMap.toJSON(),
    signatures: chart.signatures.toJSON(),
    notes: chart.notes,
    meta: chart.meta,
  });
}
export function parseChartJson(text) {
  const data = JSON.parse(text);
  return createChart(data);
}
export function chartHash(chart) {
  const canonical = {
    id: chart.id,
    lanes: chart.lanes,
    bpm: chart.bpmMap.toJSON(),
    notes: [...chart.notes].sort((a, b) => a.beat - b.beat || a.lane - b.lane).map((note) => [note.beat, note.lane, note.type, note.durationBeats, note.endLane, note.direction]),
  };
  return hashValue(canonical);
}
export function mirrorChart(chart) {
  const copy = cloneChart(chart);
  for (const note of copy.notes) {
    note.lane = chart.lanes - 1 - note.lane;
    if (note.endLane !== null) note.endLane = chart.lanes - 1 - note.endLane;
    if (note.direction === "left") note.direction = "right";
    else if (note.direction === "right") note.direction = "left";
  }
  copy.id = `${chart.id}-mirror`;
  return sortNotes(copy);
}
export function transposeChart(chart, laneShift) {
  const copy = cloneChart(chart);
  for (const note of copy.notes) {
    note.lane = clamp(note.lane + laneShift, 0, chart.lanes - 1);
    if (note.endLane !== null) note.endLane = clamp(note.endLane + laneShift, 0, chart.lanes - 1);
  }
  return sortNotes(copy);
}
export function scaleChartTempo(chart, factor) {
  assertRange("factor", factor, 0.25, 4);
  const copy = cloneChart(chart);
  copy.bpmMap = new BpmMap(chart.bpmMap.segments.map((s) => ({ beat: s.beat, bpm: s.bpm * factor })), chart.bpmMap.offsetSeconds);
  copy.id = `${chart.id}-x${factor}`;
  return copy;
}
export function thinChart(chart, keepRatio, seed = 1) {
  const rng = createRng(seed);
  const copy = cloneChart(chart);
  copy.notes = copy.notes.filter((note) => note.beat % 1 === 0 || rng() < keepRatio);
  copy.difficultyName = "thinned";
  return copy;
}
export function densifyChart(chart, subdivision = 2, seed = 7) {
  const rng = createRng(seed);
  const copy = cloneChart(chart);
  const occupied = new Set(copy.notes.map((note) => `${note.beat}:${note.lane}`));
  const additions = [];
  const end = chartDurationBeats(chart);
  for (let beat = 0; beat < end; beat += 1 / subdivision) {
    if (beat % 1 === 0) continue;
    if (!rng.chance(0.45)) continue;
    const lane = rng.int(0, chart.lanes - 1);
    const key = `${beat}:${lane}`;
    if (occupied.has(key)) continue;
    occupied.add(key);
    additions.push(createNote({ beat, lane, type: NoteType.TAP }));
  }
  copy.notes.push(...additions);
  return sortNotes(copy);
}
export function generatePatternChart(options = {}) {
  const lanes = options.lanes ?? 4;
  const bars = options.bars ?? 8;
  const bpm = options.bpm ?? 128;
  const density = clamp(options.density ?? 0.55, 0.05, 1);
  const rng = createRng(options.seed ?? 42);
  const chart = createChart({
    id: options.id ?? "sata-cloud-pattern",
    title: options.title ?? "Sata Andagi na Chmurce",
    artist: options.artist ?? "Pani Popoludnie",
    lanes,
    bpm,
    difficultyName: options.difficultyName ?? "normal",
    level: options.level ?? 6,
  });
  const patternNames = ["stream", "stairs", "trill", "chord", "hold", "slide", "flick", "rest"];
  let laneCursor = Math.floor(lanes / 2);
  for (let bar = 0; bar < bars; bar += 1) {
    const pattern = patternNames[Math.floor(rng() * patternNames.length)];
    const barBeat = bar * 4;
    if (pattern === "rest" && bar > 0) continue;
    if (pattern === "stream") {
      for (let step = 0; step < 8; step += 1) {
        if (!rng.chance(density + 0.25)) continue;
        laneCursor = clamp(laneCursor + rng.int(-2, 2), 0, lanes - 1);
        addNote(chart, { beat: barBeat + step * 0.5, lane: laneCursor, type: NoteType.TAP });
      }
    } else if (pattern === "stairs") {
      const direction = rng.chance(0.5) ? 1 : -1;
      let lane = direction > 0 ? 0 : lanes - 1;
      for (let step = 0; step < 8; step += 1) {
        addNote(chart, { beat: barBeat + step * 0.5, lane, type: NoteType.TAP });
        lane += direction;
        if (lane < 0 || lane >= lanes) {
          lane = clamp(lane, 0, lanes - 1);
          break;
        }
      }
    } else if (pattern === "trill") {
      const a = rng.int(0, lanes - 2);
      for (let step = 0; step < 8; step += 1) {
        addNote(chart, { beat: barBeat + step * 0.5, lane: step % 2 === 0 ? a : a + 1, type: NoteType.TAP });
      }
    } else if (pattern === "chord") {
      for (let beatOffset = 0; beatOffset < 4; beatOffset += 1) {
        const first = rng.int(0, lanes - 1);
        let second = rng.int(0, lanes - 1);
        if (second === first) second = (second + 1) % lanes;
        addNote(chart, { beat: barBeat + beatOffset, lane: first, type: NoteType.TAP });
        if (rng.chance(density)) addNote(chart, { beat: barBeat + beatOffset, lane: second, type: NoteType.TAP });
      }
    } else if (pattern === "hold") {
      const lane = rng.int(0, lanes - 1);
      addNote(chart, { beat: barBeat, lane, type: NoteType.HOLD, durationBeats: 2 });
      addNote(chart, { beat: barBeat + 2, lane: (lane + 2) % lanes, type: NoteType.TAP });
      addNote(chart, { beat: barBeat + 3, lane: (lane + 1) % lanes, type: NoteType.TAP });
    } else if (pattern === "slide") {
      const from = rng.int(0, lanes - 1);
      let to = rng.int(0, lanes - 1);
      if (to === from) to = (to + 1) % lanes;
      addNote(chart, { beat: barBeat, lane: from, type: NoteType.SLIDE, durationBeats: 2, endLane: to });
      addNote(chart, { beat: barBeat + 2, lane: to, type: NoteType.TAP });
      addNote(chart, { beat: barBeat + 3.5, lane: from, type: NoteType.TAP });
    } else if (pattern === "flick") {
      for (let beatOffset = 0; beatOffset < 4; beatOffset += 1) {
        const lane = rng.int(0, lanes - 1);
        const direction = FLICK_DIRECTIONS[rng.int(0, FLICK_DIRECTIONS.length - 1)];
        addNote(chart, { beat: barBeat + beatOffset, lane, type: beatOffset % 2 === 0 ? NoteType.FLICK : NoteType.TAP, direction });
      }
    }
  }
  sortNotes(chart);
  chart.level = estimateDifficulty(chart).level;
  return chart;
}
export function splitChartBySection(chart, beatsPerSection = 16) {
  const sections = new Map();
  for (const note of chart.notes) {
    const index = Math.floor(note.beat / beatsPerSection);
    if (!sections.has(index)) sections.set(index, []);
    sections.get(index).push(note);
  }
  return [...sections.entries()].map(([index, notes]) => ({
    index,
    startBeat: index * beatsPerSection,
    endBeat: (index + 1) * beatsPerSection,
    notes,
    density: notes.length / beatsPerSection,
  }));
}
export function hardestSection(chart, beatsPerSection = 16) {
  const sections = splitChartBySection(chart, beatsPerSection);
  if (sections.length === 0) return null;
  return sections.reduce((best, section) => (section.density > best.density ? section : best), sections[0]);
}
export function laneBalance(chart) {
  const stats = chartStats(chart);
  const expected = stats.totalNotes / chart.lanes || 1;
  const deviations = stats.laneCounts.map((count) => Math.abs(count - expected) / expected);
  return { laneCounts: stats.laneCounts, maxDeviation: maxValue(deviations), balanced: maxValue(deviations) < 0.6 };
}
