import { clamp01, parseNoteName } from "./util.mjs";
export const DURATION_VALUES = {
  w: 4,
  h: 2,
  q: 1,
  e: 0.5,
  s: 0.25,
  t: 0.125,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
};
export function parseDurationToken(token) {
  const text = String(token).trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(text)) {
    return Number.parseFloat(text);
  }
  const dotted = text.endsWith(".");
  const base = dotted ? text.slice(0, -1) : text;
  if (base in DURATION_VALUES) {
    const value = DURATION_VALUES[base];
    return dotted ? value * 1.5 : value;
  }
  const fraction = /^(\d+)\/(\d+)$/.exec(text);
  if (fraction) {
    return (4 * Number(fraction[1])) / Number(fraction[2]);
  }
  throw new Error("invalid duration token: " + token);
}
export function compileScore(text, options = {}) {
  const bpm = options.bpm ?? 120;
  const secondsPerBeat = 60 / bpm;
  const defaultDivision = options.division ?? "great";
  const defaultVelocity = options.velocity ?? 0.85;
  const events = [];
  const directives = {
    bpm,
    title: options.title ?? "",
    temperament: options.temperament ?? "equal",
  };
  let cursorBeats = 0;
  let currentDivision = defaultDivision;
  let currentVelocity = defaultVelocity;
  let currentDurationBeats = 1;
  const lines = String(text).split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const rawLine = lines[lineIndex].trim();
    if (!rawLine) {
      continue;
    }
    if (rawLine.startsWith("#") || rawLine.startsWith("//")) {
      continue;
    }
    if (rawLine.startsWith("@")) {
      parseDirective(rawLine, directives, (next) => {
        if (next.division) {
          currentDivision = next.division;
        }
        if (next.velocity !== undefined) {
          currentVelocity = next.velocity;
        }
        if (next.bpm) {
          directives.bpm = next.bpm;
        }
      });
      continue;
    }
    const divisionPrefix = /^(great|swell|choir|pedal)\s*:\s*(.*)$/i.exec(rawLine);
    let lineDivision = currentDivision;
    let body = rawLine;
    if (divisionPrefix) {
      lineDivision = divisionPrefix[1].toLowerCase();
      body = divisionPrefix[2];
    }
    const tokens = tokenizeScoreLine(body);
    for (const token of tokens) {
      if (token === "|") {
        continue;
      }
      if (token.toLowerCase() === "r" || token.toLowerCase().startsWith("r:")) {
        const parts = token.split(":");
        const beats = parts[1] ? parseDurationToken(parts[1]) : currentDurationBeats;
        cursorBeats += beats;
        continue;
      }
      const parsed = parseNoteToken(token, currentDurationBeats);
      currentDurationBeats = parsed.durationBeats;
      for (const midi of parsed.midis) {
        events.push({
          midi,
          startBeats: cursorBeats,
          durationBeats: parsed.durationBeats,
          startSeconds: cursorBeats * (60 / directives.bpm),
          durationSeconds: parsed.durationBeats * (60 / directives.bpm) * (parsed.legato ?? 0.96),
          division: parsed.division ?? lineDivision,
          velocity: clamp01(parsed.velocity ?? currentVelocity),
          sourceLine: lineIndex + 1,
        });
      }
      if (!parsed.chordContinuation) {
        cursorBeats += parsed.durationBeats;
      }
    }
  }
  events.sort((a, b) => a.startSeconds - b.startSeconds || a.midi - b.midi);
  return {
    events,
    directives,
    bpm: directives.bpm,
    durationBeats: cursorBeats,
    durationSeconds: cursorBeats * (60 / directives.bpm),
  };
}
function parseDirective(line, directives, apply) {
  const match = /^@(\w+)\s+(.+)$/.exec(line);
  if (!match) {
    throw new Error("invalid directive: " + line);
  }
  const key = match[1].toLowerCase();
  const value = match[2].trim();
  if (key === "bpm" || key === "tempo") {
    apply({
      bpm: Number.parseFloat(value),
    });
    return;
  }
  if (key === "division") {
    apply({
      division: value.toLowerCase(),
    });
    return;
  }
  if (key === "velocity") {
    apply({
      velocity: clamp01(Number.parseFloat(value)),
    });
    return;
  }
  if (key === "title") {
    directives.title = value;
    return;
  }
  if (key === "temperament") {
    directives.temperament = value;
    return;
  }
  directives[key] = value;
}
export function tokenizeScoreLine(line) {
  const tokens = [];
  let current = "";
  let depth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "[") {
      depth += 1;
    }
    if (ch === "]") {
      depth -= 1;
    }
    if (/\s/.test(ch) && depth === 0) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    if (ch === "|" && depth === 0) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      tokens.push("|");
      continue;
    }
    current += ch;
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}
export function parseNoteToken(token, defaultDurationBeats = 1) {
  let text = String(token).trim();
  let velocity = null;
  let division = null;
  const velocityMatch = /!(\d+(?:\.\d+)?)$/.exec(text);
  if (velocityMatch) {
    const raw = Number.parseFloat(velocityMatch[1]);
    velocity = raw > 1 ? raw / 127 : raw;
    text = text.slice(0, velocityMatch.index);
  }
  const divisionMatch = /\((great|swell|choir|pedal)\)$/i.exec(text);
  if (divisionMatch) {
    division = divisionMatch[1].toLowerCase();
    text = text.slice(0, divisionMatch.index);
  }
  let durationBeats = defaultDurationBeats;
  const colonIndex = text.lastIndexOf(":");
  if (colonIndex > 0) {
    const durationText = text.slice(colonIndex + 1);
    if (/^[a-z0-9./]+$/i.test(durationText)) {
      durationBeats = parseDurationToken(durationText);
      text = text.slice(0, colonIndex);
    }
  }
  const chordContinuation = text.endsWith("+");
  if (chordContinuation) {
    text = text.slice(0, -1);
  }
  let noteTexts = [];
  if (text.startsWith("[") && text.endsWith("]")) {
    noteTexts = text.slice(1, -1).split(/[+,]/).filter(Boolean);
  } else if (text.includes("+")) {
    noteTexts = text.split("+").filter(Boolean);
  } else {
    noteTexts = [text];
  }
  const midis = noteTexts.map((noteText) => {
    if (/^\d+$/.test(noteText)) {
      return Number.parseInt(noteText, 10);
    }
    return parseNoteName(noteText);
  });
  return {
    midis,
    durationBeats,
    velocity,
    division,
    chordContinuation,
    legato: 0.96,
  };
}
export function eventsToScoreText(events, options = {}) {
  const bpm = options.bpm ?? 120;
  const secondsPerBeat = 60 / bpm;
  const sorted = events.slice().sort((a, b) => a.startSeconds - b.startSeconds);
  const lines = [];
  lines.push("@bpm " + bpm);
  if (options.title) {
    lines.push("@title " + options.title);
  }
  let cursorBeats = 0;
  let index = 0;
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const nameOf = (midi) => names[((midi % 12) + 12) % 12] + String(Math.floor(midi / 12) - 1);
  while (index < sorted.length) {
    const event = sorted[index];
    const startBeats = event.startSeconds / secondsPerBeat;
    if (startBeats > cursorBeats + 0.001) {
      const restBeats = startBeats - cursorBeats;
      lines.push("r:" + trimNumber(restBeats));
      cursorBeats = startBeats;
    }
    const group = [event];
    index += 1;
    while (index < sorted.length && Math.abs(sorted[index].startSeconds - event.startSeconds) < 0.001) {
      group.push(sorted[index]);
      index += 1;
    }
    const durationBeats = event.durationSeconds / secondsPerBeat / 0.96;
    const notes = group.map((row) => nameOf(row.midi)).join("+");
    const division = event.division && event.division !== "great" ? event.division + ": " : "";
    lines.push(division + notes + ":" + trimNumber(durationBeats));
    cursorBeats += durationBeats;
  }
  return lines.join("\n") + "\n";
}
function trimNumber(value) {
  return String(Math.round(value * 1000) / 1000);
}
export function transposeEvents(events, semitones) {
  return events.map((event) => {
    return {
      ...event,
      midi: event.midi + semitones,
    };
  });
}
export function quantizeEvents(events, options = {}) {
  const bpm = options.bpm ?? 120;
  const gridBeats = options.gridBeats ?? 0.25;
  const secondsPerBeat = 60 / bpm;
  const gridSeconds = gridBeats * secondsPerBeat;
  return events.map((event) => {
    return {
      ...event,
      startSeconds: Math.round(event.startSeconds / gridSeconds) * gridSeconds,
      durationSeconds: Math.max(gridSeconds, Math.round(event.durationSeconds / gridSeconds) * gridSeconds),
    };
  });
}
export function humanizeEvents(events, options = {}) {
  const timing = options.timingSeconds ?? 0.008;
  const velocityAmount = options.velocityAmount ?? 0.06;
  let seed = options.seed ?? 99;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return events.map((event) => {
    return {
      ...event,
      startSeconds: Math.max(0, event.startSeconds + (random() * 2 - 1) * timing),
      velocity: clamp01((event.velocity ?? 0.85) + (random() * 2 - 1) * velocityAmount),
    };
  });
}
export function mergeVoices(voiceTexts, options = {}) {
  const allEvents = [];
  let maxDuration = 0;
  for (const voice of voiceTexts) {
    const compiled = compileScore(voice.text, {
      ...options,
      division: voice.division ?? options.division,
      velocity: voice.velocity ?? options.velocity,
    });
    for (const event of compiled.events) {
      allEvents.push(event);
    }
    maxDuration = Math.max(maxDuration, compiled.durationSeconds);
  }
  allEvents.sort((a, b) => a.startSeconds - b.startSeconds || a.midi - b.midi);
  return {
    events: allEvents,
    durationSeconds: maxDuration,
    bpm: options.bpm ?? 120,
  };
}
export function buildChord(rootMidi, quality = "major") {
  const intervals = {
    major: [0, 4, 7],
    minor: [0, 3, 7],
    diminished: [0, 3, 6],
    augmented: [0, 4, 8],
    major7: [0, 4, 7, 11],
    minor7: [0, 3, 7, 10],
    dominant7: [0, 4, 7, 10],
    sus4: [0, 5, 7],
    sus2: [0, 2, 7],
    power: [0, 7, 12],
  };
  const rows = intervals[quality];
  if (!rows) {
    throw new Error("unknown chord quality: " + quality);
  }
  return rows.map((interval) => rootMidi + interval);
}
export function buildScale(rootMidi, mode = "major", octaves = 1) {
  const modes = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    locrian: [0, 1, 3, 5, 6, 8, 10],
    harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
    melodicMinor: [0, 2, 3, 5, 7, 9, 11],
    wholeTone: [0, 2, 4, 6, 8, 10],
    chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  };
  const steps = modes[mode];
  if (!steps) {
    throw new Error("unknown scale mode: " + mode);
  }
  const notes = [];
  for (let octave = 0; octave < octaves; octave += 1) {
    for (const step of steps) {
      notes.push(rootMidi + octave * 12 + step);
    }
  }
  notes.push(rootMidi + octaves * 12);
  return notes;
}
export function scaleEvents(rootMidi, mode, options = {}) {
  const bpm = options.bpm ?? 120;
  const beatsPerNote = options.beatsPerNote ?? 0.5;
  const notes = buildScale(rootMidi, mode, options.octaves ?? 1);
  const sequence = options.descending ? notes.concat(notes.slice(0, -1).reverse()) : notes;
  return sequence.map((midi, index) => {
    return {
      midi,
      startSeconds: index * beatsPerNote * (60 / bpm),
      durationSeconds: beatsPerNote * (60 / bpm) * 0.95,
      division: options.division ?? "great",
      velocity: options.velocity ?? 0.85,
    };
  });
}
export function arpeggioEvents(rootMidi, quality, options = {}) {
  const bpm = options.bpm ?? 120;
  const beatsPerNote = options.beatsPerNote ?? 0.25;
  const chord = buildChord(rootMidi, quality);
  const pattern = options.pattern ?? "upDown";
  let sequence = chord.slice();
  if (pattern === "upDown") {
    sequence = chord.concat(chord.slice(0, -1).reverse());
  }
  if (pattern === "down") {
    sequence = chord.slice().reverse();
  }
  const repeats = options.repeats ?? 2;
  const events = [];
  let index = 0;
  for (let repeat = 0; repeat < repeats; repeat += 1) {
    for (const midi of sequence) {
      events.push({
        midi: midi + repeat * (options.octavePerRepeat ? 12 : 0),
        startSeconds: index * beatsPerNote * (60 / bpm),
        durationSeconds: beatsPerNote * (60 / bpm) * 0.95,
        division: options.division ?? "great",
        velocity: options.velocity ?? 0.85,
      });
      index += 1;
    }
  }
  return events;
}
export const DEMO_SCORE = [
  "@title Sata Andagi Cloud Clock",
  "@bpm 92",
  "great: C4+E4+G4:2 F4+A4+C5:2",
  "great: G4+B4+D5:2 C5:2",
  "swell: E5:1 D5:1 C5:2",
  "pedal: C2:2 G2:2 C3:2",
].join("\n");
