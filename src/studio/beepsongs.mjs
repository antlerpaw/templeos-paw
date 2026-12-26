import { clamp } from '../audio/util.mjs';
import {
  bpmToSecondsPerBeat, midiToFreq, midiToName, parseDurationToken,
  parseNoteName,
} from '../audio/notes.mjs';
import {
  PIT_CLOCK_HZ, PcSpeaker, freqToPitDivisor, parseTempleSong,
  pitDivisorToFreq, quantizedSpeakerFreq, renderBeepSequence,
} from '../audio/speaker.mjs';
export const BEEP_SONGS = {
  sataAndagiMorning: {
    title: 'sata andagi morning',
    bpm: 112,
    notes: [
      ['C5', 0.5], ['E5', 0.5], ['G5', 0.5], ['E5', 0.5],
      ['A5', 1], ['G5', 0.5], ['E5', 0.5], ['D5', 1],
      ['C5', 0.5], ['D5', 0.5], ['E5', 0.5], ['G5', 0.5],
      ['E5', 1.5], ['R', 0.5], ['C5', 2],
    ],
  },
  cloudNap: {
    title: 'cloud nap',
    bpm: 84,
    notes: [
      ['E4', 1], ['G4', 1], ['A4', 1.5], ['G4', 0.5],
      ['E4', 1], ['D4', 1], ['E4', 2], ['R', 1],
      ['C4', 1], ['D4', 1], ['E4', 1.5], ['D4', 0.5],
      ['C4', 3],
    ],
  },
  pawSteps: {
    title: 'paw steps',
    bpm: 132,
    notes: [
      ['C4', 0.25], ['C4', 0.25], ['E4', 0.25], ['G4', 0.25],
      ['A4', 0.5], ['G4', 0.25], ['E4', 0.25], ['D4', 0.5],
      ['C4', 0.25], ['D4', 0.25], ['E4', 0.25], ['D4', 0.25],
      ['C4', 1],
    ],
  },
  templeBootCute: {
    title: 'temple boot cute',
    bpm: 144,
    notes: [
      ['C4', 0.5], ['E4', 0.5], ['G4', 0.5], ['C5', 0.5],
      ['E5', 0.5], ['G5', 0.5], ['C6', 1], ['R', 0.5],
      ['G5', 0.5], ['E5', 0.5], ['C5', 1.5],
    ],
  },
  rainyWindow: {
    title: 'rainy window',
    bpm: 96,
    notes: [
      ['A4', 0.75], ['G4', 0.25], ['E4', 1], ['D4', 1],
      ['E4', 0.75], ['F4', 0.25], ['E4', 1], ['C4', 2],
      ['D4', 0.75], ['E4', 0.25], ['G4', 1], ['A4', 1],
      ['G4', 3],
    ],
  },
  snackTime: {
    title: 'snack time',
    bpm: 120,
    notes: [
      ['G4', 0.5], ['A4', 0.5], ['C5', 0.5], ['A4', 0.5],
      ['G4', 0.5], ['E4', 0.5], ['D4', 1], ['E4', 0.5],
      ['G4', 0.5], ['A4', 0.5], ['G4', 1.5], ['R', 0.5],
      ['E4', 2],
    ],
  },
};
export function listBeepSongs() {
  return Object.entries(BEEP_SONGS).map(([name, song]) => ({
    name,
    title: song.title,
    bpm: song.bpm,
    noteCount: song.notes.filter(([note]) => note !== 'R').length,
    totalBeats: song.notes.reduce((sum, [, beats]) => sum + beats, 0),
  }));
}
export function getBeepSong(name) {
  const song = BEEP_SONGS[name];
  if (!song) throw new RangeError(`unknown beep song ${name}`);
  return structuredClone(song);
}
export function parseBeepMelody(text, opts = {}) {
  const bpm = opts.bpm ?? 120;
  const tokens = String(text).trim().split(/\s+/).filter(Boolean);
  const events = [];
  let beat = 0;
  for (const token of tokens) {
    const [notePart, durationPart] = token.split(':');
    let beats = 1;
    if (durationPart !== undefined) {
      const numeric = Number(durationPart);
      beats = Number.isFinite(numeric) && numeric > 0
        ? numeric
        : parseDurationToken(durationPart);
    }
    if (/^r$/i.test(notePart)) {
      events.push({ type: 'rest', midi: null, name: 'R', startBeat: beat, beats });
    } else {
      const midi = parseNoteName(notePart);
      events.push({
        type: 'note',
        midi,
        name: midiToName(midi),
        startBeat: beat,
        beats,
      });
    }
    beat += beats;
  }
  return { bpm, events, totalBeats: beat };
}
export function melodyToEvents(notes, bpm = 120) {
  let beat = 0;
  const events = [];
  for (const entry of notes) {
    const [note, beats] = Array.isArray(entry)
      ? entry
      : [entry.name ?? entry.midi, entry.beats ?? entry.durationBeats ?? 1];
    if (note === 'R' || note === null || note === 'rest') {
      events.push({ type: 'rest', midi: null, name: 'R', startBeat: beat, beats });
    } else {
      const midi = typeof note === 'number' ? note : parseNoteName(note);
      events.push({
        type: 'note', midi, name: midiToName(midi), startBeat: beat, beats,
      });
    }
    beat += beats;
  }
  return { bpm, events, totalBeats: beat };
}
export function compileBeepSong(songOrName, opts = {}) {
  const song = typeof songOrName === 'string'
    ? (BEEP_SONGS[songOrName] ? getBeepSong(songOrName) : null)
    : songOrName;
  let parsed;
  if (song && Array.isArray(song.notes)) {
    parsed = melodyToEvents(song.notes, opts.bpm ?? song.bpm ?? 120);
  } else if (typeof songOrName === 'string') {
    parsed = parseBeepMelody(songOrName, opts);
  } else if (song && Array.isArray(song.events)) {
    parsed = { bpm: opts.bpm ?? song.bpm ?? 120, events: song.events, totalBeats: song.totalBeats };
  } else {
    throw new RangeError('beep song must be a name, melody text, or song object');
  }
  const bpm = clamp(opts.bpm ?? parsed.bpm ?? 120, 30, 300);
  const transpose = Math.round(opts.transpose ?? 0);
  const gapRatio = clamp(opts.gapRatio ?? 0.08, 0, 0.5);
  const secondsPerBeat = bpmToSecondsPerBeat(bpm);
  const sequence = [];
  let startSeconds = 0;
  for (const event of parsed.events) {
    const durationSeconds = event.beats * secondsPerBeat;
    if (event.type === 'rest' || event.midi === null) {
      sequence.push({
        type: 'rest',
        midi: null,
        name: 'R',
        freq: 0,
        pitDivisor: 0,
        quantizedFreq: 0,
        centsError: 0,
        startBeat: event.startBeat,
        beats: event.beats,
        startSeconds,
        durationSeconds,
        gateSeconds: durationSeconds,
      });
    } else {
      const midi = clamp(event.midi + transpose, 0, 127);
      const freq = midiToFreq(midi);
      const divisor = freqToPitDivisor(freq);
      const quantizedFreq = pitDivisorToFreq(divisor);
      sequence.push({
        type: 'note',
        midi,
        name: midiToName(midi),
        freq,
        pitDivisor: divisor,
        quantizedFreq,
        centsError: 1200 * Math.log2(quantizedFreq / freq),
        startBeat: event.startBeat,
        beats: event.beats,
        startSeconds,
        durationSeconds,
        gateSeconds: durationSeconds * (1 - gapRatio),
      });
    }
    startSeconds += durationSeconds;
  }
  return {
    title: song?.title ?? opts.title ?? 'beep song',
    bpm,
    transpose,
    pitClockHz: PIT_CLOCK_HZ,
    totalBeats: parsed.totalBeats ?? sequence.reduce((s, e) => s + e.beats, 0),
    totalSeconds: startSeconds,
    sequence,
  };
}
export function beepSequenceStats(compiled) {
  const notes = compiled.sequence.filter((e) => e.type === 'note');
  const rests = compiled.sequence.filter((e) => e.type === 'rest');
  const midis = notes.map((e) => e.midi);
  const errors = notes.map((e) => Math.abs(e.centsError));
  return {
    noteCount: notes.length,
    restCount: rests.length,
    totalBeats: compiled.totalBeats,
    totalSeconds: compiled.totalSeconds,
    lowestMidi: midis.length ? Math.min(...midis) : null,
    highestMidi: midis.length ? Math.max(...midis) : null,
    lowestName: midis.length ? midiToName(Math.min(...midis)) : null,
    highestName: midis.length ? midiToName(Math.max(...midis)) : null,
    maxCentsError: errors.length ? Math.max(...errors) : 0,
    meanCentsError: errors.length
      ? errors.reduce((a, b) => a + b, 0) / errors.length
      : 0,
    uniquePitches: new Set(midis).size,
  };
}
export function renderCompiledBeepSong(compiled, opts = {}) {
  const sampleRate = opts.sampleRate ?? 44100;
  const volume = clamp(opts.volume ?? 0.32, 0, 1);
  const totalSamples = Math.ceil(compiled.totalSeconds * sampleRate);
  const out = new Float32Array(totalSamples);
  for (const event of compiled.sequence) {
    if (event.type !== 'note') continue;
    const startSample = Math.round(event.startSeconds * sampleRate);
    const gateSamples = Math.round(event.gateSeconds * sampleRate);
    const freq = quantizedSpeakerFreq(event.freq);
    let phase = 0;
    for (let i = 0; i < gateSamples; i++) {
      const index = startSample + i;
      if (index >= out.length) break;
      const fade = Math.min(1, i / 64, (gateSamples - i) / 64);
      out[index] += (phase < 0.5 ? volume : -volume) * Math.max(0, fade);
      phase += freq / sampleRate;
      if (phase >= 1) phase -= Math.floor(phase);
    }
  }
  return out;
}
export function renderBeepSong(nameOrSong, opts = {}) {
  const compiled = compileBeepSong(nameOrSong, opts);
  return renderCompiledBeepSong(compiled, opts);
}
export function renderBeepSongViaSpeaker(nameOrSong, opts = {}) {
  const compiled = compileBeepSong(nameOrSong, opts);
  const events = compiled.sequence.map((event) => ({
    type: event.type,
    freq: event.freq,
    midi: event.midi ?? undefined,
    duration: event.durationSeconds,
  }));
  return renderBeepSequence(events, opts);
}
export function transposeBeepSong(song, semitones) {
  const copy = structuredClone(song);
  copy.notes = copy.notes.map(([note, beats]) => {
    if (note === 'R') return [note, beats];
    const midi = clamp(parseNoteName(note) + semitones, 0, 127);
    return [midiToName(midi), beats];
  });
  return copy;
}
export function scaleBeepSongTempo(song, factor) {
  if (!(factor > 0)) throw new RangeError('tempo factor must be > 0');
  const copy = structuredClone(song);
  copy.bpm = clamp(Math.round(copy.bpm * factor), 30, 300);
  return copy;
}
export function repeatBeepSong(song, times) {
  if (!Number.isInteger(times) || times < 1) {
    throw new RangeError('repeat times must be a positive integer');
  }
  const copy = structuredClone(song);
  const original = structuredClone(song.notes);
  for (let i = 1; i < times; i++) copy.notes.push(...structuredClone(original));
  return copy;
}
export function beepSongToPianoNotes(compiledOrSong, opts = {}) {
  const compiled = compiledOrSong.sequence
    ? compiledOrSong
    : compileBeepSong(compiledOrSong, opts);
  return compiled.sequence
    .filter((e) => e.type === 'note')
    .map((e) => ({
      midi: e.midi,
      startBeat: e.startBeat,
      durationBeats: e.beats * 0.92,
      velocity: opts.velocity ?? 96,
      channel: 0,
    }));
}
export function pianoNotesToBeepSong(notes, opts = {}) {
  const bpm = opts.bpm ?? 120;
  const sorted = notes.slice().sort((a, b) => a.startBeat - b.startBeat || b.midi - a.midi);
  const monophonic = [];
  let cursorBeat = 0;
  let occupiedUntil = 0;
  for (const note of sorted) {
    if (note.startBeat < occupiedUntil - 1e-9) continue;
    if (note.startBeat > cursorBeat + 1e-9) {
      monophonic.push(['R', note.startBeat - cursorBeat]);
      cursorBeat = note.startBeat;
    }
    monophonic.push([midiToName(note.midi), note.durationBeats]);
    cursorBeat = note.startBeat + note.durationBeats;
    occupiedUntil = cursorBeat;
  }
  return { title: opts.title ?? 'from piano roll', bpm, notes: monophonic };
}
export function arpeggiateChordsToBeep(chords, opts = {}) {
  const bpm = opts.bpm ?? 132;
  const stepBeats = opts.stepBeats ?? 0.25;
  const notes = [];
  for (const chord of chords) {
    const midis = chord.midis ?? chord;
    const ordered = opts.direction === 'down' ? midis.slice().reverse() : midis;
    for (const midi of ordered) notes.push([midiToName(midi), stepBeats]);
  }
  return { title: opts.title ?? 'beep arpeggio', bpm, notes };
}
export function compileTempleSongText(text, opts = {}) {
  const bpm = opts.bpm ?? 120;
  const events = parseTempleSong(text, { bpm, octave: opts.octave ?? 4 });
  let beat = 0;
  const notes = events.map((event) => {
    const entry = event.type === 'rest'
      ? ['R', event.beats]
      : [midiToName(event.midi), event.beats];
    beat += event.beats;
    return entry;
  });
  return compileBeepSong({ title: 'temple song', bpm, notes }, opts);
}
export function pitRegisterWrites(compiled) {
  const writes = [];
  for (const event of compiled.sequence) {
    if (event.type === 'note') {
      writes.push({ port: 0x43, value: 0xb6, atSeconds: event.startSeconds });
      writes.push({ port: 0x42, value: event.pitDivisor & 0xff, atSeconds: event.startSeconds });
      writes.push({
        port: 0x42,
        value: (event.pitDivisor >> 8) & 0xff,
        atSeconds: event.startSeconds,
      });
      writes.push({ port: 0x61, value: 0x03, atSeconds: event.startSeconds });
      writes.push({
        port: 0x61,
        value: 0x00,
        atSeconds: event.startSeconds + event.gateSeconds,
      });
    }
  }
  writes.sort((a, b) => a.atSeconds - b.atSeconds);
  return writes;
}
export function createSpeakerPlayer(compiled, opts = {}) {
  const speaker = new PcSpeaker(opts);
  for (const event of compiled.sequence) {
    if (event.type === 'rest') speaker.rest(event.durationSeconds);
    else speaker.beep(event.freq, event.gateSeconds);
  }
  return speaker;
}
export function beepSongToText(song) {
  return song.notes.map(([note, beats]) => `${note}:${beats}`).join(' ');
}
export function validateBeepSong(song) {
  const problems = [];
  if (!song || !Array.isArray(song.notes)) {
    return { ok: false, problems: ['song.notes must be an array'] };
  }
  song.notes.forEach(([note, beats], index) => {
    if (!(beats > 0)) problems.push(`note ${index} has invalid beats`);
    if (note !== 'R') {
      try {
        parseNoteName(note);
      } catch {
        problems.push(`note ${index} has invalid name ${note}`);
      }
    }
  });
  if (!(song.bpm > 0)) problems.push('bpm must be > 0');
  return { ok: problems.length === 0, problems };
}
