import { clamp, mod } from "./theory.mjs";
import { buildChord, arpeggioNotes } from "./chords.mjs";
import { voiceLeadProgression } from "./voiceLeading.mjs";
import { drumEvents, euclidean, patternToEvents, applySwing, humanizeTiming, humanizeVelocity } from "./rhythm.mjs";
import { bassLineFromChords } from "./melody.mjs";
export function makeEvent(start, duration, pitch, options = {}) {
  return {
    start, duration, pitch,
    velocity: options.velocity ?? 90,
    channel: options.channel ?? 0,
    track: options.track ?? "melody",
    ...(options.section ? { section: options.section } : {}),
  };
}
export function sortEvents(events) {
  return [...events].sort((a, b) =>
    a.start - b.start || (a.channel ?? 0) - (b.channel ?? 0) || a.pitch - b.pitch);
}
export function mergeEvents(...eventLists) {
  return sortEvents(eventLists.flat());
}
export function transposeEvents(events, semitones) {
  return events.map((event) => ({ ...event, pitch: clamp(event.pitch + semitones, 0, 127) }));
}
export function shiftEvents(events, beats) {
  return events.map((event) => ({ ...event, start: event.start + beats }));
}
export function scaleVelocity(events, factor) {
  return events.map((event) => ({
    ...event, velocity: clamp(Math.round((event.velocity ?? 90) * factor), 1, 127),
  }));
}
export function filterEvents(events, options = {}) {
  return events.filter((event) => {
    if (options.track && event.track !== options.track) return false;
    if (options.channel !== undefined && event.channel !== options.channel) return false;
    if (options.from !== undefined && event.start < options.from) return false;
    if (options.to !== undefined && event.start >= options.to) return false;
    if (options.minPitch !== undefined && event.pitch < options.minPitch) return false;
    if (options.maxPitch !== undefined && event.pitch > options.maxPitch) return false;
    return true;
  });
}
export function renderChords(chords, options = {}) {
  const {
    startBeat = 0, beatsPerChord = 4, style = "block", velocity = 78,
    channel = 1, track = "chords", low = 48, high = 76, section = null,
  } = options;
  const voiced = voiceLeadProgression(chords, { low, high });
  const events = [];
  voiced.forEach((chord, chordIndex) => {
    const chordStart = startBeat + chordIndex * beatsPerChord;
    if (style === "block" || style === "pad") {
      for (const pitch of chord.notes) {
        events.push(makeEvent(chordStart, beatsPerChord * (style === "pad" ? 0.98 : 0.92),
          pitch, { velocity, channel, track, section }));
      }
    } else if (style === "arp" || style === "arpeggio") {
      const rootMidi = chord.notes[0];
      const notes = arpeggioNotes(rootMidi, chord.quality ?? "major", "upDown", 1);
      const step = beatsPerChord / Math.max(1, notes.length);
      notes.forEach((pitch, i) => {
        events.push(makeEvent(chordStart + i * step, step * 0.9, pitch,
          { velocity: velocity - 4 + (i % 4 === 0 ? 10 : 0), channel, track, section }));
      });
    } else if (style === "stabs" || style === "comping") {
      const hits = style === "stabs" ? [0, 1.5, 2.5] : [0, 1.5, 3];
      for (const hit of hits) {
        if (hit >= beatsPerChord) continue;
        for (const pitch of chord.notes) {
          events.push(makeEvent(chordStart + hit, 0.42, pitch,
            { velocity, channel, track, section }));
        }
      }
    } else if (style === "alberti") {
      const notes = chord.notes;
      const pattern = notes.length >= 3
        ? [notes[0], notes[2], notes[1], notes[2]] : notes;
      const steps = Math.floor(beatsPerChord / 0.5);
      for (let i = 0; i < steps; i++) {
        events.push(makeEvent(chordStart + i * 0.5, 0.44, pattern[i % pattern.length],
          { velocity, channel, track, section }));
      }
    } else if (style === "broken") {
      chord.notes.forEach((pitch, i) => {
        events.push(makeEvent(chordStart + i * 0.25, beatsPerChord - i * 0.25, pitch,
          { velocity, channel, track, section }));
      });
    }
  });
  return sortEvents(events);
}
export function renderMelody(notes, options = {}) {
  const {
    startBeat = 0, stepBeats = 0.5, durationRatio = 0.9, velocity = 96,
    channel = 0, track = "melody", section = null, durations = null,
  } = options;
  const events = [];
  let cursor = startBeat;
  notes.forEach((note, i) => {
    const duration = durations?.[i] ?? stepBeats;
    if (note !== null && note !== undefined) {
      const pitches = Array.isArray(note) ? note : [note];
      for (const pitch of pitches) {
        events.push(makeEvent(cursor, duration * durationRatio, pitch, {
          velocity: velocity + (i % 4 === 0 ? 6 : 0), channel, track, section,
        }));
      }
    }
    cursor += duration;
  });
  return events;
}
export function renderBass(chords, options = {}) {
  const {
    startBeat = 0, beatsPerChord = 4, pattern = "rootFifth",
    velocity = 104, channel = 2, track = "bass", section = null,
  } = options;
  const events = [];
  chords.forEach((chord, chordIndex) => {
    const line = bassLineFromChords([chord], pattern);
    const step = beatsPerChord / line.length;
    line.forEach((pitch, i) => {
      if (pitch === null) return;
      events.push(makeEvent(startBeat + chordIndex * beatsPerChord + i * step,
        step * 0.92, pitch, { velocity, channel, track, section }));
    });
  });
  return events;
}
export function renderArpeggio(chords, rng, options = {}) {
  const {
    startBeat = 0, beatsPerChord = 4, stepBeats = 0.25, velocity = 82,
    channel = 3, track = "arp", pattern = "upDown", section = null, density = 0.9,
  } = options;
  const events = [];
  chords.forEach((chord, chordIndex) => {
    const rootMidi = 60 - mod(60, 12) + mod(chord.rootPc, 12) + 12;
    const notes = arpeggioNotes(rootMidi, chord.quality ?? "major", pattern, 1);
    const steps = Math.floor(beatsPerChord / stepBeats);
    for (let i = 0; i < steps; i++) {
      if (rng && !rng.bool(density)) continue;
      events.push(makeEvent(
        startBeat + chordIndex * beatsPerChord + i * stepBeats,
        stepBeats * 0.85, notes[i % notes.length],
        { velocity: velocity + (i % 4 === 0 ? 12 : 0), channel, track, section }));
    }
  });
  return events;
}
export function renderDrums(bars, genre = "techno", options = {}) {
  return drumEvents(genre, bars, options)
    .map((event) => ({ ...event, section: options.section ?? event.section }));
}
export function renderEuclideanLayer(pulses, steps, bars, options = {}) {
  const pattern = euclidean(pulses, steps, options.rotation ?? 0);
  const repeated = Array.from({ length: bars * Math.ceil(16 / steps) }, () => pattern).flat()
    .slice(0, bars * 16);
  return patternToEvents(repeated, {
    startBeat: options.startBeat ?? 0, stepBeats: 0.25,
    pitch: options.pitch ?? 42, duration: 0.1,
    velocity: options.velocity ?? 80, channel: options.channel ?? 9,
    track: options.track ?? "percussion",
  });
}
export function renderSection(section, chords, melodyNotes, rng, options = {}) {
  const {
    genre = "pop", swing = 0.5, chordStyle = "block", bassPattern = "rootFifth",
    beatsPerBar = 4, humanize = 0,
  } = options;
  const beatsPerChord = section.durationBeats / Math.max(1, chords.length);
  const layers = new Set(section.layers);
  let events = [];
  if (layers.has("chords") || layers.has("pad")) {
    events.push(...renderChords(chords, {
      startBeat: section.startBeat, beatsPerChord,
      style: layers.has("pad") && !layers.has("chords") ? "pad" : chordStyle,
      velocity: Math.round(58 + section.energy * 34), section: section.type,
    }));
  }
  if (layers.has("bass")) {
    events.push(...renderBass(chords, {
      startBeat: section.startBeat, beatsPerChord, pattern: bassPattern,
      velocity: Math.round(82 + section.energy * 30), section: section.type,
    }));
  }
  if (layers.has("drums")) {
    events.push(...renderDrums(section.bars, genre, {
      startBeat: section.startBeat, swing,
      velocity: Math.round(76 + section.energy * 38), section: section.type,
    }));
  }
  if (layers.has("melody") && melodyNotes?.length) {
    const stepBeats = section.durationBeats / melodyNotes.length;
    events.push(...renderMelody(melodyNotes, {
      startBeat: section.startBeat, stepBeats,
      velocity: Math.round(78 + section.energy * 30), section: section.type,
    }));
  }
  if (layers.has("arp")) {
    events.push(...renderArpeggio(chords, rng, {
      startBeat: section.startBeat, beatsPerChord, section: section.type,
      density: section.density,
    }));
  }
  void beatsPerBar;
  if (swing !== 0.5) {
    events = events.map((event) =>
      event.channel === 9 ? event : event);
    events = applySwing(events.filter((e) => e.channel !== 9), swing, 0.5)
      .concat(events.filter((e) => e.channel === 9));
  }
  if (humanize > 0 && rng) {
    events = humanizeVelocity(rng, humanizeTiming(rng, events, humanize), 7);
  }
  return sortEvents(events);
}
export function renderSong(sectionsData, rng, options = {}) {
  const events = [];
  for (const data of sectionsData) {
    events.push(...renderSection(data.section, data.chords, data.melody, rng, options));
  }
  const seen = new Set();
  const deduped = sortEvents(events).filter((event) => {
    const key = `${event.start.toFixed(6)}:${event.pitch}:${event.channel}:${event.track}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return removeOverlaps(deduped);
}
export function eventsDuration(events) {
  return events.reduce((max, event) => Math.max(max, event.start + event.duration), 0);
}
export function eventsByTrack(events) {
  const grouped = {};
  for (const event of events) {
    const track = event.track ?? "melody";
    if (!grouped[track]) grouped[track] = [];
    grouped[track].push(event);
  }
  return grouped;
}
export function trackStats(events) {
  const grouped = eventsByTrack(events);
  return Object.fromEntries(Object.entries(grouped).map(([track, list]) => [track, {
    count: list.length,
    pitchRange: list.length ? [Math.min(...list.map((e) => e.pitch)), Math.max(...list.map((e) => e.pitch))] : [],
    averageVelocity: list.length ? list.reduce((s, e) => s + (e.velocity ?? 90), 0) / list.length : 0,
    duration: eventsDuration(list),
  }]));
}
export function removeOverlaps(events) {
  const sorted = sortEvents(events);
  const lastByKey = new Map();
  return sorted.map((event) => {
    const key = `${event.channel}:${event.pitch}`;
    const previous = lastByKey.get(key);
    let adjusted = { ...event };
    if (previous && previous.start + previous.duration > event.start) {
      previous.duration = Math.max(0.05, event.start - previous.start - 0.01);
    }
    lastByKey.set(key, adjusted);
    return adjusted;
  });
}
export function gateEvents(events, gate = 0.85) {
  return events.map((event) => ({ ...event, duration: event.duration * gate }));
}
export function legatoEvents(events) {
  const byTrack = eventsByTrack(events);
  const out = [];
  for (const list of Object.values(byTrack)) {
    const sorted = sortEvents(list);
    sorted.forEach((event, i) => {
      const next = sorted[i + 1];
      out.push(next && next.start > event.start
        ? { ...event, duration: Math.max(event.duration, next.start - event.start) }
        : event);
    });
  }
  return sortEvents(out);
}
export function addEcho(events, delayBeats = 0.75, repeats = 2, decay = 0.55) {
  const echoes = [];
  for (const event of events) {
    for (let i = 1; i <= repeats; i++) {
      echoes.push({
        ...event, start: event.start + delayBeats * i,
        velocity: clamp(Math.round((event.velocity ?? 90) * Math.pow(decay, i)), 1, 127),
        track: `${event.track ?? "melody"}Echo`,
      });
    }
  }
  return sortEvents([...events, ...echoes]);
}
export function crescendoEvents(events, fromBeat, toBeat, startScale = 0.6, endScale = 1.15) {
  return events.map((event) => {
    const ratio = clamp((event.start - fromBeat) / Math.max(0.001, toBeat - fromBeat), 0, 1);
    const scale = startScale + (endScale - startScale) * ratio;
    return { ...event, velocity: clamp(Math.round((event.velocity ?? 90) * scale), 1, 127) };
  });
}
export function buildChordEvent(chord, start, duration, velocity = 80) {
  const rootMidi = 60 - mod(60, 12) + mod(chord.rootPc, 12);
  return buildChord(rootMidi, chord.quality ?? "major")
    .map((pitch) => makeEvent(start, duration, pitch, { velocity, track: "chords", channel: 1 }));
}
export function summarizeEvents(events, bpm = 120) {
  const durationBeats = eventsDuration(events);
  return {
    count: events.length,
    durationBeats,
    durationSeconds: durationBeats * 60 / bpm,
    tracks: trackStats(events),
    pitchRange: events.length
      ? [Math.min(...events.map((e) => e.pitch)), Math.max(...events.map((e) => e.pitch))] : [],
  };
}
