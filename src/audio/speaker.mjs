import { clamp } from './util.mjs';
import { midiToFreq, parseNoteName, bpmToSecondsPerBeat } from './notes.mjs';
export const PIT_CLOCK_HZ = 1193182;
export function freqToPitDivisor(freq) {
  if (!(freq > 0)) throw new RangeError('freq must be > 0');
  const divisor = Math.round(PIT_CLOCK_HZ / freq);
  return clamp(divisor, 1, 65535);
}
export function pitDivisorToFreq(divisor) {
  if (!(divisor > 0)) throw new RangeError('divisor must be > 0');
  return PIT_CLOCK_HZ / divisor;
}
export function quantizedSpeakerFreq(freq) {
  return pitDivisorToFreq(freqToPitDivisor(freq));
}
export class PcSpeaker {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.volume = clamp(opts.volume ?? 0.35, 0, 1);
    this.phase = 0;
    this.frequency = 0;
    this.enabled = false;
    this.queue = [];
    this.current = null;
    this.samplesLeft = 0;
    this.gapSamples = Math.round((opts.gapMs ?? 8) * 0.001 *
      this.sampleRate);
    this.gapLeft = 0;
    this.quantizeToPit = opts.quantizeToPit ?? true;
  }
  beep(freq, durationSeconds) {
    const f = this.quantizeToPit ? quantizedSpeakerFreq(freq) : freq;
    this.queue.push({ freq: f, durationSeconds, type: 'beep' });
    return this;
  }
  rest(durationSeconds) {
    this.queue.push({ freq: 0, durationSeconds, type: 'rest' });
    return this;
  }
  note(midi, durationSeconds) {
    return this.beep(midiToFreq(midi), durationSeconds);
  }
  noteName(name, durationSeconds) {
    return this.note(parseNoteName(name), durationSeconds);
  }
  clearQueue() {
    this.queue = [];
    this.current = null;
    this.samplesLeft = 0;
    this.enabled = false;
  }
  get queuedSeconds() {
    let total = this.samplesLeft / this.sampleRate;
    for (const item of this.queue) total += item.durationSeconds;
    return total;
  }
  startNext() {
    this.current = this.queue.shift() ?? null;
    if (!this.current) {
      this.enabled = false;
      this.frequency = 0;
      this.samplesLeft = 0;
      return false;
    }
    this.frequency = this.current.freq;
    this.enabled = this.current.type === 'beep' && this.frequency > 0;
    this.samplesLeft = Math.max(1,
      Math.round(this.current.durationSeconds * this.sampleRate));
    this.phase = 0;
    return true;
  }
  nextSample() {
    if (this.gapLeft > 0) {
      this.gapLeft--;
      if (this.gapLeft === 0) this.startNext();
      return 0;
    }
    if (!this.current) {
      if (!this.startNext()) return 0;
    }
    let value = 0;
    if (this.enabled && this.frequency > 0) {
      value = this.phase < 0.5 ? this.volume : -this.volume;
      this.phase += this.frequency / this.sampleRate;
      if (this.phase >= 1) this.phase -= Math.floor(this.phase);
    }
    this.samplesLeft--;
    if (this.samplesLeft <= 0) {
      this.current = null;
      this.enabled = false;
      if (this.queue.length > 0 && this.gapSamples > 0) {
        this.gapLeft = this.gapSamples;
      }
    }
    return value;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.nextSample();
    return out;
  }
  renderAll(extraSeconds = 0.05) {
    const seconds = this.queuedSeconds + extraSeconds +
      this.queue.length * this.gapSamples / this.sampleRate;
    return this.render(Math.ceil(seconds * this.sampleRate));
  }
}
export function renderBeep(freq, durationSeconds, opts = {}) {
  const speaker = new PcSpeaker(opts);
  speaker.beep(freq, durationSeconds);
  const length = Math.round(durationSeconds * speaker.sampleRate);
  return speaker.render(length);
}
export function renderBeepSequence(events, opts = {}) {
  const speaker = new PcSpeaker(opts);
  for (const ev of events) {
    if (ev.freq === 0 || ev.type === 'rest') speaker.rest(ev.duration);
    else if (ev.midi !== undefined) speaker.note(ev.midi, ev.duration);
    else if (ev.name) speaker.noteName(ev.name, ev.duration);
    else speaker.beep(ev.freq, ev.duration);
  }
  return speaker.renderAll(0);
}
const TEMPLE_NOTE_MAP = {
  C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11,
};
export function parseTempleSong(text, opts = {}) {
  const bpm = opts.bpm ?? 120;
  let octave = opts.octave ?? 4;
  let defaultBeats = 1;
  const events = [];
  const tokens = String(text).trim().split(/\s+/).filter(Boolean);
  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (/^o\d$/i.test(token)) {
      octave = Number.parseInt(token[1], 10);
      continue;
    }
    if (/^t\d+$/i.test(token)) continue;
    if (/^l\d+$/i.test(token)) {
      const denom = Number.parseInt(token.slice(1), 10);
      defaultBeats = 4 / denom;
      continue;
    }
    const match = /^([A-Ga-gRr])([#b]?)([\d.]*)$/.exec(token);
    if (!match) throw new RangeError(`bad temple song token ${token}`);
    const letter = match[1].toUpperCase();
    let beats = defaultBeats;
    if (match[3]) {
      const numeric = match[3].replace(/\./g, '');
      if (numeric) beats = 4 / Number.parseInt(numeric, 10);
      const dots = (match[3].match(/\./g) || []).length;
      let add = beats / 2;
      for (let i = 0; i < dots; i++) { beats += add; add /= 2; }
    }
    const duration = beats * bpmToSecondsPerBeat(bpm);
    if (letter === 'R') {
      events.push({ type: 'rest', freq: 0, duration, beats });
      continue;
    }
    let semi = TEMPLE_NOTE_MAP[letter];
    if (match[2] === '#') semi += 1;
    if (match[2] === 'b') semi -= 1;
    const midi = (octave + 1) * 12 + semi;
    events.push({
      type: 'note', midi, freq: midiToFreq(midi), duration, beats,
    });
  }
  return events;
}
export function renderTempleSong(text, opts = {}) {
  const events = parseTempleSong(text, opts);
  return renderBeepSequence(events, opts);
}
export const SPEAKER_JINGLES = {
  boot: 'C4 E4 G4 C5',
  paw: 'E4 G4 A4 G4 E4 D4 E4',
  sataAndagi: 'C4 D4 E4 G4 A4 G4 E4 D4 C4',
  error: 'A3 A3 F3',
  levelUp: 'C4 E4 G4 C5 E5 G5 C6',
};
export function renderJingle(name, opts = {}) {
  const song = SPEAKER_JINGLES[name];
  if (!song) throw new RangeError(`unknown jingle ${name}`);
  const bpm = opts.bpm ?? 132;
  const events = song.split(/\s+/).map((note) => ({
    name: note,
    duration: bpmToSecondsPerBeat(bpm) * 0.9,
  }));
  return renderBeepSequence(events, opts);
}
export function sweepFreq(startFreq, endFreq, durationSeconds, opts = {}) {
  const sampleRate = opts.sampleRate ?? 44100;
  const volume = opts.volume ?? 0.3;
  const length = Math.round(durationSeconds * sampleRate);
  const out = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = length <= 1 ? 0 : i / (length - 1);
    const freq = startFreq * Math.pow(endFreq / startFreq, t);
    out[i] = phase < 0.5 ? volume : -volume;
    phase += freq / sampleRate;
    if (phase >= 1) phase -= Math.floor(phase);
  }
  return out;
}
export function siren(durationSeconds = 1, opts = {}) {
  const sampleRate = opts.sampleRate ?? 44100;
  const low = opts.low ?? 650;
  const high = opts.high ?? 1200;
  const rate = opts.rateHz ?? 2;
  const length = Math.round(durationSeconds * sampleRate);
  const out = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const tri = Math.abs(((t * rate) % 1) * 2 - 1);
    const freq = low + (high - low) * (1 - tri);
    out[i] = phase < 0.5 ? 0.3 : -0.3;
    phase += freq / sampleRate;
    if (phase >= 1) phase -= Math.floor(phase);
  }
  return out;
}
