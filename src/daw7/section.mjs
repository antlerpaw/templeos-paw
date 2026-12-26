import { BrassInstrument, balanceGain, getInstrument } from "./instruments.mjs";
import { clamp, gaussian, mulberry32 } from "./theory.mjs";
export function equalPowerPan(pan) {
  const clamped = clamp(pan, -1, 1);
  const angle = ((clamped + 1) * Math.PI) / 4;
  return { left: Math.cos(angle), right: Math.sin(angle) };
}
export function linearPan(pan) {
  const clamped = clamp(pan, -1, 1);
  return { left: (1 - clamped) / 2, right: (1 + clamped) / 2 };
}
export function playerPan(index, players, centerPan = 0, spread = 0.55) {
  if (players <= 1) return centerPan;
  const t = index / (players - 1);
  return clamp(centerPan + (t * 2 - 1) * spread * 0.5, -1, 1);
}
export function assignDivisi(notes, players, mode = "split") {
  if (players < 1) throw new RangeError("players must be >= 1");
  const assignments = Array.from({ length: players }, () => []);
  const sorted = [...notes].sort((a, b) => (a.start ?? 0) - (b.start ?? 0) || b.midi - a.midi);
  if (mode === "unison") {
    for (let p = 0; p < players; p++) assignments[p] = sorted.map((note) => ({ ...note }));
    return assignments;
  }
  if (mode === "octaves") {
    for (let p = 0; p < players; p++) {
      const shift = p === 0 ? 0 : p % 2 === 1 ? -12 : 12;
      assignments[p] = sorted.map((note) => ({ ...note, midi: note.midi + shift }));
    }
    return assignments;
  }
  if (mode === "roundRobin") {
    sorted.forEach((note, i) => assignments[i % players].push({ ...note }));
    return assignments;
  }
  if (mode === "split") {
    const groups = new Map();
    for (const note of sorted) {
      const key = Math.round((note.start ?? 0) * 1000);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(note);
    }
    for (const group of groups.values()) {
      const ordered = [...group].sort((a, b) => b.midi - a.midi);
      if (ordered.length === 1) {
        for (let p = 0; p < players; p++) assignments[p].push({ ...ordered[0] });
      } else {
        ordered.forEach((note, voiceIndex) => {
          const perVoice = Math.max(1, Math.floor(players / ordered.length));
          const startPlayer = voiceIndex * perVoice;
          const endPlayer = voiceIndex === ordered.length - 1 ? players : startPlayer + perVoice;
          for (let p = startPlayer; p < endPlayer; p++) assignments[p].push({ ...note });
        });
      }
    }
    return assignments;
  }
  if (mode === "a2") {
    const pairs = Math.ceil(players / 2);
    return assignDivisi(notes, pairs, "split").flatMap((part) => [part, part.map((n) => ({ ...n }))]).slice(0, players);
  }
  throw new RangeError("unknown divisi mode: " + mode);
}
export function humanizeEvents(events, options = {}) {
  const rng = mulberry32(options.seed ?? 4242);
  const timingMs = options.timingMs ?? 9;
  const velocitySpread = options.velocitySpread ?? 7;
  const detuneCents = options.detuneCents ?? 6;
  const durationSpread = options.durationSpread ?? 0.04;
  return events.map((event) => {
    const timing = gaussian(rng) * (timingMs / 1000);
    const velocity = clamp(Math.round((event.velocity ?? 88) + gaussian(rng) * velocitySpread), 1, 127);
    const detune = (event.detuneCents ?? 0) + gaussian(rng) * detuneCents;
    const duration = Math.max(0.03, event.duration * (1 + gaussian(rng) * durationSpread));
    return {
      ...event,
      start: Math.max(0, (event.start ?? 0) + timing),
      velocity,
      detuneCents: detune,
      duration,
      humanized: true,
    };
  });
}
export function staggerBreathing(notes, players, options = {}) {
  const phraseLimit = options.phraseLimitSec ?? 9;
  const breathGap = options.breathGapSec ?? 0.35;
  const perPlayer = Array.from({ length: players }, () => []);
  for (const note of notes) {
    if (note.duration <= phraseLimit || players === 1) {
      for (let p = 0; p < players; p++) perPlayer[p].push({ ...note });
      continue;
    }
    for (let p = 0; p < players; p++) {
      const offset = (phraseLimit / players) * p + phraseLimit * 0.55;
      let cursor = note.start ?? 0;
      const end = cursor + note.duration;
      let first = true;
      let nextBreath = cursor + offset;
      while (cursor < end - 0.05) {
        const segmentEnd = Math.min(end, nextBreath);
        if (segmentEnd > cursor + 0.05) {
          perPlayer[p].push({
            ...note,
            start: cursor,
            duration: segmentEnd - cursor,
            articulation: first ? note.articulation : "legato",
            staggered: !first,
          });
        }
        first = false;
        cursor = segmentEnd + breathGap;
        nextBreath = cursor + phraseLimit * 0.8;
      }
    }
  }
  return perPlayer;
}
export function tuningDriftCents(timeSec, seed = 7, amountCents = 5) {
  const rngPhase = mulberry32(seed)() * Math.PI * 2;
  const slow = Math.sin(timeSec * 0.11 + rngPhase);
  const faster = Math.sin(timeSec * 0.53 + rngPhase * 2) * 0.35;
  return (slow + faster) * amountCents;
}
export class BrassSection {
  constructor(instrumentId, options = {}) {
    this.instrumentId = instrumentId;
    this.def = getInstrument(instrumentId);
    this.players = options.players ?? 4;
    this.sampleRate = options.sampleRate ?? 44100;
    this.centerPan = options.pan ?? this.def.defaultPan;
    this.spread = options.spread ?? 0.55;
    this.humanize = options.humanize ?? true;
    this.seed = options.seed ?? 2026;
    this.mute = options.mute ?? "none";
    this.gain = options.gain ?? balanceGain(instrumentId, this.players);
    this.instruments = [];
    for (let p = 0; p < this.players; p++) {
      this.instruments.push(
        new BrassInstrument(instrumentId, {
          sampleRate: this.sampleRate,
          seed: this.seed + p * 104729,
          mute: this.mute,
        }),
      );
    }
  }
  playerProfile(index) {
    const rng = mulberry32(this.seed + index * 31337);
    return {
      index,
      pan: playerPan(index, this.players, this.centerPan, this.spread),
      detuneCents: (rng() * 2 - 1) * 5,
      timingMs: (rng() * 2 - 1) * 7,
      velocityScale: 0.92 + rng() * 0.16,
      brightnessOffset: (rng() * 2 - 1) * 0.05,
      isPrincipal: index === 0,
    };
  }
  prepareAssignments(notes, options = {}) {
    const mode = options.divisi ?? "split";
    let assignments;
    if (options.staggerBreathing) {
      assignments = staggerBreathing(notes, this.players, options);
    } else {
      assignments = assignDivisi(notes, this.players, mode);
    }
    if (this.humanize && options.humanize !== false) {
      assignments = assignments.map((part, p) =>
        humanizeEvents(part, {
          seed: this.seed + p * 8191,
          timingMs: options.timingMs ?? (p === 0 ? 4 : 10),
          velocitySpread: options.velocitySpread ?? 6,
          detuneCents: options.detuneCents ?? 5,
        }),
      );
    }
    return assignments;
  }
  renderNotes(notes, options = {}) {
    const assignments = this.prepareAssignments(notes, options);
    const totalDuration =
      notes.reduce((max, note) => Math.max(max, (note.start ?? 0) + note.duration), 0) +
      (options.tailSec ?? 0.25);
    const frames = Math.ceil(totalDuration * this.sampleRate);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let p = 0; p < this.players; p++) {
      const profile = this.playerProfile(p);
      const pan = equalPowerPan(profile.pan);
      const instrument = this.instruments[p];
      for (const note of assignments[p]) {
        const buffer = instrument.renderNote(note.midi, {
          duration: note.duration,
          velocity: clamp(Math.round((note.velocity ?? 88) * profile.velocityScale), 1, 127),
          articulation: note.articulation ?? options.articulation ?? "normal",
          mute: note.mute ?? options.mute ?? this.mute,
          growl: note.growl ?? options.growl ?? 0,
          flutter: note.flutter ?? options.flutter ?? 0,
          bend: note.bend ?? options.bend,
          fromMidi: note.fromMidi,
          glissandoSec: note.glissandoSec,
          detuneCents:
            (note.detuneCents ?? 0) +
            profile.detuneCents +
            tuningDriftCents(note.start ?? 0, this.seed + p, 3),
          vibratoDepthCents: note.vibratoDepthCents ?? options.vibratoDepthCents,
          seed: this.seed + p * 100003 + Math.round((note.start ?? 0) * 1000) + note.midi,
        });
        const offset = Math.max(0, Math.round(((note.start ?? 0) + profile.timingMs / 1000) * this.sampleRate));
        const playerGain = this.gain * (profile.isPrincipal ? 1.08 : 0.96);
        for (let i = 0; i < buffer.length && offset + i < frames; i++) {
          left[offset + i] += buffer[i] * pan.left * playerGain;
          right[offset + i] += buffer[i] * pan.right * playerGain;
        }
      }
    }
    for (let i = 0; i < frames; i++) {
      left[i] = Math.tanh(left[i]);
      right[i] = Math.tanh(right[i]);
    }
    return { left, right, sampleRate: this.sampleRate, duration: frames / this.sampleRate };
  }
  renderChord(midis, options = {}) {
    const notes = midis.map((midi) => ({
      midi,
      start: 0,
      duration: options.duration ?? 1.5,
      velocity: options.velocity ?? 92,
      articulation: options.articulation ?? "tenuto",
      mute: options.mute,
      growl: options.growl,
      flutter: options.flutter,
    }));
    return this.renderNotes(notes, options);
  }
  renderUnison(midi, options = {}) {
    return this.renderNotes(
      [{ midi, start: 0, duration: options.duration ?? 1.5, velocity: options.velocity ?? 92 }],
      { ...options, divisi: "unison" },
    );
  }
}
export function createSection(instrumentId, options) {
  return new BrassSection(instrumentId, options);
}
export function sectionFromLineupEntry(entry, options = {}) {
  return new BrassSection(entry.instrument, {
    players: entry.players,
    sampleRate: options.sampleRate,
    seed: (options.seed ?? 5000) + entry.instrument.length * 131,
    pan: options.pan,
  });
}
export function blendStereo(buffers, gains) {
  let frames = 0;
  for (const buffer of buffers) frames = Math.max(frames, buffer.left.length);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  buffers.forEach((buffer, idx) => {
    const gain = gains?.[idx] ?? 1;
    for (let i = 0; i < buffer.left.length; i++) {
      left[i] += buffer.left[i] * gain;
      right[i] += buffer.right[i] * gain;
    }
  });
  return { left, right };
}
export function chorusWidthEstimate(section) {
  const profiles = [];
  for (let p = 0; p < section.players; p++) profiles.push(section.playerProfile(p));
  const detunes = profiles.map((p) => p.detuneCents);
  const mean = detunes.reduce((a, b) => a + b, 0) / detunes.length;
  const variance = detunes.reduce((sum, d) => sum + (d - mean) * (d - mean), 0) / detunes.length;
  return {
    players: section.players,
    detuneStdCents: Math.sqrt(variance),
    panRange: [Math.min(...profiles.map((p) => p.pan)), Math.max(...profiles.map((p) => p.pan))],
  };
}
