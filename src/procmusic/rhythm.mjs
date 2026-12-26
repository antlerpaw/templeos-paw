import { mod, clamp } from "./theory.mjs";
export const NOTE_VALUES = {
  whole: 4, dottedHalf: 3, half: 2, dottedQuarter: 1.5, quarter: 1,
  dottedEighth: 0.75, eighth: 0.5, tripletQuarter: 2 / 3,
  sixteenth: 0.25, tripletEighth: 1 / 3, thirtySecond: 0.125,
};
export const DRUM_NOTES = {
  kick: 36, snare: 38, clap: 39, closedHat: 42, openHat: 46,
  lowTom: 45, midTom: 47, highTom: 50, crash: 49, ride: 51,
  shaker: 70, cowbell: 56, rim: 37,
};
export const RHYTHM_PATTERNS = {
  fourOnFloor: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
  backbeat: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  offbeatHat: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
  tresillo: [1, 0, 0, 1, 0, 0, 1, 0],
  cinquillo: [1, 0, 1, 1, 0, 1, 1, 0],
  clave32: [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0],
  clave23: [0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  bossa: [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0],
  funkKick: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
  breakbeat: [1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0],
  waltz: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  lofiKick: [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0],
};
export function euclidean(pulses, steps, rotation = 0) {
  if (!Number.isInteger(pulses) || !Number.isInteger(steps) || steps <= 0) {
    throw new RangeError("euclidean needs integer pulses and positive steps");
  }
  if (pulses < 0 || pulses > steps) throw new RangeError("pulses out of range");
  if (pulses === 0) return Array(steps).fill(0);
  if (pulses === steps) return Array(steps).fill(1);
  let pattern = [];
  let counts = [];
  let remainders = [pulses];
  let divisor = steps - pulses;
  let level = 0;
  while (true) {
    counts.push(Math.floor(divisor / remainders[level]));
    remainders.push(divisor % remainders[level]);
    divisor = remainders[level];
    level++;
    if (remainders[level] <= 1) break;
  }
  counts.push(divisor);
  const build = (lvl) => {
    if (lvl === -1) pattern.push(0);
    else if (lvl === -2) pattern.push(1);
    else {
      for (let i = 0; i < counts[lvl]; i++) build(lvl - 1);
      if (remainders[lvl] !== 0) build(lvl - 2);
    }
  };
  build(level);
  const firstOne = pattern.indexOf(1);
  if (firstOne > 0) pattern = [...pattern.slice(firstOne), ...pattern.slice(0, firstOne)];
  return rotatePattern(pattern, rotation);
}
export function rotatePattern(pattern, rotation = 0) {
  if (!pattern.length) return [];
  const shift = mod(rotation, pattern.length);
  return [...pattern.slice(shift), ...pattern.slice(0, shift)];
}
export function invertPattern(pattern) {
  return pattern.map((value) => value ? 0 : 1);
}
export function combinePatterns(a, b, mode = "or") {
  const length = lcm(a.length, b.length);
  return Array.from({ length }, (_, i) => {
    const x = a[i % a.length];
    const y = b[i % b.length];
    if (mode === "and") return x && y ? 1 : 0;
    if (mode === "xor") return x ^ y ? 1 : 0;
    return x || y ? 1 : 0;
  });
}
export function gcd(a, b) {
  return b === 0 ? Math.abs(a) : gcd(b, a % b);
}
export function lcm(a, b) {
  return Math.abs(a * b) / gcd(a, b);
}
export function polyrhythm(layers) {
  const lengths = layers.map((layer) => layer.pattern?.length ?? layer.steps);
  const cycle = lengths.reduce((acc, length) => lcm(acc, length), 1);
  const events = [];
  layers.forEach((layer, layerIndex) => {
    const pattern = layer.pattern ?? euclidean(layer.pulses, layer.steps, layer.rotation ?? 0);
    for (let step = 0; step < cycle; step++) {
      if (pattern[step % pattern.length]) {
        events.push({
          step, layer: layerIndex, name: layer.name ?? `layer${layerIndex}`,
          velocity: layer.velocity ?? 96,
        });
      }
    }
  });
  return { cycle, events: events.sort((a, b) => a.step - b.step || a.layer - b.layer) };
}
export function polymeter(barLengths, bars = 4) {
  const cycle = barLengths.reduce((acc, length) => lcm(acc, length), 1);
  return { cycleBeats: cycle, bars: cycle / Math.min(...barLengths), requestedBars: bars };
}
export function swingTime(time, swing = 0.5, subdivision = 0.5) {
  if (swing < 0 || swing > 0.75) throw new RangeError("swing out of range");
  const step = Math.round(time / subdivision);
  const isOffbeat = Math.abs(step % 2) === 1;
  const offset = isOffbeat ? (swing - 0.5) * subdivision * 2 : 0;
  return time + offset;
}
export function applySwing(events, swing = 0.58, subdivision = 0.5) {
  return events.map((event) => ({ ...event, start: swingTime(event.start, swing, subdivision) }));
}
export function quantizeTime(time, grid = 0.25, strength = 1) {
  const snapped = Math.round(time / grid) * grid;
  return time + (snapped - time) * clamp(strength, 0, 1);
}
export function humanizeTiming(rng, events, amount = 0.01) {
  return events.map((event) => ({
    ...event, start: Math.max(0, event.start + rng.gaussian(0, amount)),
  }));
}
export function humanizeVelocity(rng, events, amount = 8) {
  return events.map((event) => ({
    ...event, velocity: clamp(Math.round((event.velocity ?? 90) + rng.gaussian(0, amount)), 1, 127),
  }));
}
export function accentPattern(length, accents = [0, 4, 8, 12]) {
  return Array.from({ length }, (_, i) => accents.includes(i % 16) ? 1 : i % 2 === 0 ? 0.7 : 0.45);
}
export function velocityForStep(step, base = 90, pattern = null) {
  const accents = pattern ?? accentPattern(16);
  return clamp(Math.round(base * accents[mod(step, accents.length)]), 1, 127);
}
export function patternToEvents(pattern, options = {}) {
  const {
    startBeat = 0, stepBeats = 0.25, pitch = 60, duration = 0.22,
    velocity = 96, channel = 0, track = "pattern", swing = 0.5,
  } = options;
  const events = [];
  pattern.forEach((value, i) => {
    if (!value) return;
    const rawStart = startBeat + i * stepBeats;
    events.push({
      start: swing === 0.5 ? rawStart : swingTime(rawStart, swing, stepBeats * 2),
      duration: typeof duration === "function" ? duration(i) : duration,
      pitch: typeof pitch === "function" ? pitch(i) : pitch,
      velocity: velocityForStep(i, velocity),
      channel, track, step: i,
    });
  });
  return events;
}
export function generateRhythm(rng, options = {}) {
  const { steps = 16, density = 0.4, downbeatBias = 0.85 } = options;
  return Array.from({ length: steps }, (_, i) => {
    if (i === 0) return rng.bool(downbeatBias) ? 1 : 0;
    const metricWeight = i % 8 === 0 ? 1.2 : i % 4 === 0 ? 1 : i % 2 === 0 ? 0.8 : 0.55;
    return rng.bool(clamp(density * metricWeight, 0, 0.95)) ? 1 : 0;
  });
}
export function markovRhythm(rng, training = [1, 0, 0, 1, 0, 1, 0, 0], length = 16) {
  const transitions = { 0: [], 1: [] };
  for (let i = 0; i + 1 < training.length; i++) transitions[training[i]].push(training[i + 1]);
  let current = training[0];
  const out = [];
  for (let i = 0; i < length; i++) {
    out.push(current);
    const options = transitions[current];
    current = options.length ? rng.pick(options) : rng.bool(0.4) ? 1 : 0;
  }
  return out;
}
export function drumPattern(genre = "techno", bars = 1) {
  const patterns = {
    techno: { kick: "fourOnFloor", snare: null, clap: "backbeat", closedHat: "offbeatHat" },
    house: { kick: "fourOnFloor", clap: "backbeat", closedHat: "offbeatHat", openHat: null },
    hiphop: { kick: "lofiKick", snare: "backbeat", closedHat: null },
    lofi: { kick: "lofiKick", snare: "backbeat", closedHat: null },
    breakbeat: { kick: "breakbeat", snare: "backbeat", closedHat: null },
    jazz: { ride: null, kick: null, snare: null },
    chiptune: { kick: "fourOnFloor", snare: "backbeat", closedHat: "offbeatHat" },
  };
  const spec = patterns[genre] ?? patterns.techno;
  const tracks = {};
  for (const [drum, patternName] of Object.entries(spec)) {
    let pattern;
    if (patternName) pattern = RHYTHM_PATTERNS[patternName];
    else if (drum === "closedHat") pattern = euclidean(11, 16);
    else if (drum === "ride") pattern = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0];
    else if (drum === "kick") pattern = euclidean(3, 16, 0);
    else if (drum === "snare") pattern = euclidean(5, 16, 4);
    else pattern = Array(16).fill(0);
    tracks[drum] = Array.from({ length: bars }, () => [...pattern]).flat();
  }
  return tracks;
}
export function drumEvents(genre, bars = 4, options = {}) {
  const { startBeat = 0, swing = 0.5, velocity = 100 } = options;
  const tracks = drumPattern(genre, bars);
  const events = [];
  for (const [drum, pattern] of Object.entries(tracks)) {
    events.push(...patternToEvents(pattern, {
      startBeat, stepBeats: 0.25, pitch: DRUM_NOTES[drum] ?? 36,
      duration: drum.includes("Hat") ? 0.08 : 0.18,
      velocity: drum === "kick" ? velocity : velocity - 12,
      channel: 9, track: drum, swing,
    }));
  }
  return events.sort((a, b) => a.start - b.start);
}
export function fillPattern(rng, steps = 16, intensity = 0.7) {
  return Array.from({ length: steps }, (_, i) => {
    const ramp = i / steps;
    return rng.bool(clamp(intensity * (0.3 + ramp), 0, 0.98)) ? 1 : 0;
  });
}
export function syncopationScore(pattern) {
  let score = 0;
  let hits = 0;
  pattern.forEach((value, i) => {
    if (!value) return;
    hits++;
    if (i % 4 === 2) score += 0.4;
    else if (i % 2 === 1) score += 1;
    else if (i % 4 !== 0) score += 0.2;
  });
  return hits ? score / hits : 0;
}
export function densityOf(pattern) {
  return pattern.length ? pattern.filter(Boolean).length / pattern.length : 0;
}
export function grooveTemplate(name = "straight") {
  const templates = {
    straight: Array(16).fill(0),
    swing: Array.from({ length: 16 }, (_, i) => i % 2 ? 0.08 : 0),
    laidBack: Array.from({ length: 16 }, (_, i) => i % 4 === 2 ? 0.05 : 0.015),
    rushed: Array.from({ length: 16 }, (_, i) => i % 2 ? -0.03 : -0.01),
    shuffle: Array.from({ length: 16 }, (_, i) => i % 2 ? 0.11 : 0),
  };
  return templates[name] ?? templates.straight;
}
export function applyGroove(events, groove = "swing", stepBeats = 0.25) {
  const offsets = grooveTemplate(groove);
  return events.map((event) => {
    const step = Math.round(event.start / stepBeats);
    return { ...event, start: Math.max(0, event.start + offsets[mod(step, 16)] * stepBeats * 2) };
  });
}
export function timeSignatureBeats(numerator = 4, denominator = 4) {
  return numerator * 4 / denominator;
}
export function barOf(time, beatsPerBar = 4) {
  return Math.floor(time / beatsPerBar);
}
export function beatInBar(time, beatsPerBar = 4) {
  return mod(time, beatsPerBar);
}
export function isDownbeat(time, beatsPerBar = 4) {
  return Math.abs(beatInBar(time, beatsPerBar)) < 1e-9;
}
export function subdivisionEvents(startBeat, beats, subdivisions, pitch) {
  const step = beats / subdivisions;
  return Array.from({ length: subdivisions }, (_, i) => ({
    start: startBeat + i * step, duration: step * 0.9, pitch, velocity: 88, channel: 0,
  }));
}
