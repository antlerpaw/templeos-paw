import { TAU, assertSampleRate, clamp, clamp01, midiToFreq, SeededRandom } from './util.mjs';
export function sineWave(sampleRate, frequency, seconds, amplitude = 0.5, phase = 0) {
  assertSampleRate(sampleRate);
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = Math.sin(TAU * frequency * (i / sampleRate) + phase) * amplitude;
  }
  return out;
}
export function squareWave(sampleRate, frequency, seconds, amplitude = 0.4, duty = 0.5) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const phase = (i * frequency / sampleRate) % 1;
    out[i] = (phase < duty ? 1 : -1) * amplitude;
  }
  return out;
}
export function sawtoothWave(sampleRate, frequency, seconds, amplitude = 0.4) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const phase = (i * frequency / sampleRate) % 1;
    out[i] = (phase * 2 - 1) * amplitude;
  }
  return out;
}
export function whiteNoise(sampleRate, seconds, amplitude = 0.4, seed = 7) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  const random = new SeededRandom(seed);
  for (let i = 0; i < length; i++) out[i] = (random.next() * 2 - 1) * amplitude;
  return out;
}
export function pinkNoise(sampleRate, seconds, amplitude = 0.4, seed = 11) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  const random = new SeededRandom(seed);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = random.next() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    out[i] = clamp(pink * 0.11, -1, 1) * amplitude * 2;
  }
  return out;
}
export function sineSweep(sampleRate, startHz, endHz, seconds, amplitude = 0.5, logarithmic = true) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = length <= 1 ? 0 : i / (length - 1);
    const freq = logarithmic
      ? startHz * Math.pow(endHz / startHz, t)
      : startHz + (endHz - startHz) * t;
    phase += TAU * freq / sampleRate;
    out[i] = Math.sin(phase) * amplitude;
  }
  return out;
}
export function impulseTrain(sampleRate, intervalMs, seconds, amplitude = 0.8) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  const interval = Math.max(1, Math.round((intervalMs / 1000) * sampleRate));
  for (let i = 0; i < length; i += interval) out[i] = amplitude;
  return out;
}
export function pluckedString(sampleRate, frequency, seconds, options = {}) {
  assertSampleRate(sampleRate);
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  const period = Math.max(2, Math.round(sampleRate / frequency));
  const delay = new Float32Array(period);
  const random = new SeededRandom(options.seed ?? 99);
  const brightness = clamp01(options.brightness ?? 0.65);
  for (let i = 0; i < period; i++) {
    delay[i] = (random.next() * 2 - 1) * (options.amplitude ?? 0.55);
  }
  const damping = options.damping ?? 0.996;
  let index = 0;
  for (let i = 0; i < length; i++) {
    const current = delay[index];
    const next = delay[(index + 1) % period];
    const filtered = damping * (brightness * current + (1 - brightness) * 0.5 * (current + next));
    const blend = 0.5 * (current + next);
    delay[index] = damping * (brightness * filtered + (1 - brightness) * blend);
    out[i] = current;
    index = (index + 1) % period;
  }
  return out;
}
export function guitarNote(sampleRate, midiNote, seconds, options = {}) {
  const frequency = midiToFreq(midiNote);
  return pluckedString(sampleRate, frequency, seconds, options);
}
export function chordBuffer(sampleRate, midiNotes, seconds, options = {}) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  const strumMs = options.strumMs ?? 14;
  midiNotes.forEach((note, noteIndex) => {
    const noteBuffer = guitarNote(sampleRate, note, seconds, {
      ...options,
      seed: (options.seed ?? 100) + noteIndex * 17,
      amplitude: (options.amplitude ?? 0.42) / Math.sqrt(midiNotes.length),
    });
    const offset = Math.round((strumMs * noteIndex / 1000) * sampleRate);
    for (let i = 0; i + offset < length && i < noteBuffer.length; i++) {
      out[i + offset] += noteBuffer[i];
    }
  });
  return out;
}
export const CHORD_SHAPES = Object.freeze({
  E5: [40, 47, 52, 59],
  A5: [45, 52, 57, 64],
  D5: [50, 57, 62, 69],
  G5: [43, 50, 55, 62],
  Em: [40, 47, 52, 55, 59, 64],
  Am: [45, 52, 57, 60, 64],
  C: [48, 52, 55, 60, 64],
  G: [43, 47, 50, 55, 59, 67],
  D: [50, 57, 62, 66],
});
export function powerChord(sampleRate, rootMidi, seconds, options = {}) {
  return chordBuffer(sampleRate, [rootMidi, rootMidi + 7, rootMidi + 12, rootMidi + 19], seconds, options);
}
export function riffSequence(sampleRate, notes, bpm = 120, options = {}) {
  const secondsPerBeat = 60 / bpm;
  const totalBeats = notes.reduce((sum, note) => sum + (note.beats ?? 0.5), 0);
  const totalSeconds = totalBeats * secondsPerBeat + 0.6;
  const length = Math.round(totalSeconds * sampleRate);
  const out = new Float32Array(length);
  let cursorBeats = 0;
  notes.forEach((note, index) => {
    const startSeconds = cursorBeats * secondsPerBeat;
    const duration = (note.beats ?? 0.5) * secondsPerBeat + 0.45;
    let noteBuffer;
    if (note.chord) {
      noteBuffer = chordBuffer(sampleRate, note.chord, duration, { ...options, seed: 200 + index * 13 });
    } else if (note.midi !== undefined) {
      noteBuffer = guitarNote(sampleRate, note.midi, duration, { ...options, seed: 200 + index * 13 });
    } else {
      noteBuffer = new Float32Array(Math.round(duration * sampleRate));
    }
    if (note.palmMute) {
      const muteSamples = Math.round(0.09 * sampleRate);
      for (let i = muteSamples; i < noteBuffer.length; i++) {
        noteBuffer[i] *= Math.exp(-(i - muteSamples) / (0.045 * sampleRate));
      }
    }
    const offset = Math.round(startSeconds * sampleRate);
    const velocity = note.velocity ?? 1;
    for (let i = 0; i + offset < length && i < noteBuffer.length; i++) {
      out[i + offset] += noteBuffer[i] * velocity;
    }
    cursorBeats += note.beats ?? 0.5;
  });
  return out;
}
export function demoRiff(sampleRate = 48000) {
  return riffSequence(sampleRate, [
    { midi: 40, beats: 0.5, palmMute: true },
    { midi: 40, beats: 0.5, palmMute: true },
    { chord: CHORD_SHAPES.E5, beats: 1 },
    { midi: 43, beats: 0.5, palmMute: true },
    { chord: CHORD_SHAPES.G5, beats: 1 },
    { midi: 45, beats: 0.5, palmMute: true },
    { chord: CHORD_SHAPES.A5, beats: 1.5 },
  ], 112, { amplitude: 0.5 });
}
export function applyEnvelope(buffer, sampleRate, attackMs = 5, releaseMs = 80) {
  const out = new Float32Array(buffer.length);
  const attackSamples = Math.max(1, Math.round((attackMs / 1000) * sampleRate));
  const releaseSamples = Math.max(1, Math.round((releaseMs / 1000) * sampleRate));
  for (let i = 0; i < buffer.length; i++) {
    let gain = 1;
    if (i < attackSamples) gain = Math.min(gain, i / attackSamples);
    const remaining = buffer.length - i;
    if (remaining < releaseSamples) gain = Math.min(gain, remaining / releaseSamples);
    out[i] = buffer[i] * gain;
  }
  return out;
}
export function mixDown(buffers, gains) {
  let length = 0;
  for (const buffer of buffers) length = Math.max(length, buffer.length);
  const out = new Float32Array(length);
  buffers.forEach((buffer, index) => {
    const gain = gains?.[index] ?? 1;
    for (let i = 0; i < buffer.length; i++) out[i] += buffer[i] * gain;
  });
  return out;
}
