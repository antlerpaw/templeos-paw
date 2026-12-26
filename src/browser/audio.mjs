// WebAudio beeps in the TempleOS spirit: one PC-speaker square wave,
// a note scheduler, ADSR envelopes and a tiny MML-like tune notation.
// The AudioContext is an injected interface, so in Node the whole
// engine runs against a recording mock and the sample renderer can
// be unit-tested without any audio hardware.

export const NOTE_NAMES = Object.freeze([
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
]);

const SEMITONES = Object.freeze({
  c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4, f: 5,
  'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11,
});

export function midiToFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function frequencyToMidi(frequency) {
  if (!(frequency > 0)) return NaN;
  return 69 + 12 * Math.log2(frequency / 440);
}

export function noteNameToMidi(name) {
  if (typeof name !== 'string') return NaN;
  const match = /^([a-gA-G])([#b]?)(-?\d+)$/.exec(name.trim());
  if (!match) return NaN;
  const key = (match[1] + match[2]).toLowerCase();
  const semitone = SEMITONES[key];
  if (semitone === undefined) return NaN;
  const octave = parseInt(match[3], 10);
  return (octave + 1) * 12 + semitone;
}

export function midiToNoteName(midi) {
  const n = Math.round(midi);
  const name = NOTE_NAMES[((n % 12) + 12) % 12];
  const octave = Math.floor(n / 12) - 1;
  return `${name}${octave}`;
}

export function noteFrequency(nameOrMidi) {
  const midi = typeof nameOrMidi === 'number'
    ? nameOrMidi
    : noteNameToMidi(nameOrMidi);
  if (!Number.isFinite(midi)) return NaN;
  return midiToFrequency(midi);
}

export const SCALES = Object.freeze({
  major: Object.freeze([0, 2, 4, 5, 7, 9, 11]),
  minor: Object.freeze([0, 2, 3, 5, 7, 8, 10]),
  dorian: Object.freeze([0, 2, 3, 5, 7, 9, 10]),
  pentatonic: Object.freeze([0, 2, 4, 7, 9]),
  minorPentatonic: Object.freeze([0, 3, 5, 7, 10]),
  blues: Object.freeze([0, 3, 5, 6, 7, 10]),
  wholeTone: Object.freeze([0, 2, 4, 6, 8, 10]),
  chromatic: Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
});

export function scaleNotes(rootMidi, scaleName = 'major', octaves = 1) {
  const scale = SCALES[scaleName] || SCALES.major;
  const notes = [];
  for (let octave = 0; octave < Math.max(1, octaves); octave += 1) {
    for (const step of scale) notes.push(rootMidi + octave * 12 + step);
  }
  notes.push(rootMidi + Math.max(1, octaves) * 12);
  return notes;
}

export function chordNotes(rootMidi, quality = 'major') {
  const shapes = {
    major: [0, 4, 7],
    minor: [0, 3, 7],
    diminished: [0, 3, 6],
    augmented: [0, 4, 8],
    major7: [0, 4, 7, 11],
    minor7: [0, 3, 7, 10],
    dominant7: [0, 4, 7, 10],
    suspended4: [0, 5, 7],
    power: [0, 7, 12],
  };
  const shape = shapes[quality] || shapes.major;
  return shape.map((step) => rootMidi + step);
}

export class Envelope {
  constructor(options = {}) {
    this.attack = options.attack ?? 0.005;
    this.decay = options.decay ?? 0.05;
    this.sustain = options.sustain ?? 0.7;
    this.release = options.release ?? 0.08;
    this.peak = options.peak ?? 1;
  }

  // Amplitude at `t` seconds into a note of `duration` seconds.
  valueAt(t, duration) {
    if (t < 0) return 0;
    const releaseStart = Math.max(this.attack + this.decay, duration - this.release);
    if (t < this.attack) {
      return this.peak * (this.attack === 0 ? 1 : t / this.attack);
    }
    if (t < this.attack + this.decay) {
      const k = (t - this.attack) / Math.max(0.0001, this.decay);
      return this.peak + (this.sustain * this.peak - this.peak) * k;
    }
    if (t < releaseStart) return this.sustain * this.peak;
    if (t < duration) {
      const k = (t - releaseStart) / Math.max(0.0001, duration - releaseStart);
      return this.sustain * this.peak * (1 - k);
    }
    return 0;
  }

  applyToGain(gainNode, startTime, duration, volume = 1) {
    const param = gainNode.gain;
    const peak = this.peak * volume;
    const sustainLevel = this.sustain * peak;
    const releaseStart = Math.max(
      startTime + this.attack + this.decay,
      startTime + duration - this.release,
    );
    param.setValueAtTime(0, startTime);
    param.linearRampToValueAtTime(peak, startTime + this.attack);
    param.linearRampToValueAtTime(sustainLevel, startTime + this.attack + this.decay);
    param.setValueAtTime(sustainLevel, releaseStart);
    param.linearRampToValueAtTime(0, startTime + duration);
    return startTime + duration;
  }

  static get pcSpeaker() {
    return new Envelope({
      attack: 0.002, decay: 0.01, sustain: 0.9, release: 0.01, peak: 1,
    });
  }

  static get soft() {
    return new Envelope({
      attack: 0.03, decay: 0.12, sustain: 0.5, release: 0.2, peak: 0.8,
    });
  }

  static get pluck() {
    return new Envelope({
      attack: 0.002, decay: 0.25, sustain: 0.05, release: 0.1, peak: 1,
    });
  }
}

// Render a square (or other) wave into samples. This is the exact
// same signal path the live engine schedules, just offline, which
// lets tests assert pitch, envelope shape and silence precisely.
export function renderTone(options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const duration = options.duration ?? 0.25;
  const frequency = options.frequency ?? 440;
  const volume = options.volume ?? 0.5;
  const wave = options.wave ?? 'square';
  const envelope = options.envelope || Envelope.pcSpeaker;
  const duty = options.duty ?? 0.5;
  const count = Math.max(0, Math.floor(sampleRate * duration));
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const t = i / sampleRate;
    const phase = (t * frequency) % 1;
    let value;
    if (wave === 'sine') value = Math.sin(2 * Math.PI * phase);
    else if (wave === 'triangle') value = phase < 0.5 ? phase * 4 - 1 : 3 - phase * 4;
    else if (wave === 'sawtooth') value = phase * 2 - 1;
    else value = phase < duty ? 1 : -1;
    samples[i] = value * volume * envelope.valueAt(t, duration);
  }
  return samples;
}

export function mixSamples(buffers, gains = []) {
  const length = Math.max(0, ...buffers.map((b) => b.length));
  const out = new Float32Array(length);
  buffers.forEach((buffer, index) => {
    const gain = gains[index] ?? 1;
    for (let i = 0; i < buffer.length; i += 1) {
      out[i] += buffer[i] * gain;
    }
  });
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.max(-1, Math.min(1, out[i]));
  }
  return out;
}

export function measurePeak(samples) {
  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  return peak;
}

export function measureRms(samples) {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const value of samples) sum += value * value;
  return Math.sqrt(sum / samples.length);
}

// Estimate dominant frequency by counting zero crossings; accurate
// enough to verify a rendered square wave is the pitch we asked for.
export function estimateFrequency(samples, sampleRate = 44100) {
  let crossings = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if ((samples[i - 1] < 0 && samples[i] >= 0)
      || (samples[i - 1] >= 0 && samples[i] < 0)) {
      crossings += 1;
    }
  }
  const seconds = samples.length / sampleRate;
  if (seconds === 0) return 0;
  return crossings / 2 / seconds;
}

// MML-like notation, TempleOS-flavoured:
//   T120 O4 L8 C E G > C2 R4 < A.   (tempo, octave, length, notes,
//   octave shifts, rests, dotted notes; # and - are sharp/flat)
// Returns scheduled note objects with beat positions.
export function parseMml(source) {
  const text = String(source ?? '');
  let tempo = 120;
  let octave = 4;
  let defaultLength = 4;
  let beat = 0;
  const notes = [];
  let i = 0;
  const readNumber = () => {
    let digits = '';
    while (i < text.length && /[0-9]/.test(text[i])) {
      digits += text[i];
      i += 1;
    }
    return digits === '' ? null : parseInt(digits, 10);
  };
  while (i < text.length) {
    const ch = text[i].toUpperCase();
    if (ch === ' ' || ch === '\n' || ch === '\t' || ch === '|') {
      i += 1;
      continue;
    }
    if (ch === 'T') {
      i += 1;
      tempo = readNumber() ?? tempo;
      continue;
    }
    if (ch === 'O') {
      i += 1;
      octave = readNumber() ?? octave;
      continue;
    }
    if (ch === 'L') {
      i += 1;
      defaultLength = readNumber() ?? defaultLength;
      continue;
    }
    if (ch === '>') {
      octave = Math.min(8, octave + 1);
      i += 1;
      continue;
    }
    if (ch === '<') {
      octave = Math.max(0, octave - 1);
      i += 1;
      continue;
    }
    if (ch === 'R' || ch === 'P') {
      i += 1;
      const length = readNumber() ?? defaultLength;
      let beats = 4 / length;
      if (text[i] === '.') {
        beats *= 1.5;
        i += 1;
      }
      notes.push({ rest: true, startBeat: beat, beats });
      beat += beats;
      continue;
    }
    if (ch >= 'A' && ch <= 'G') {
      i += 1;
      let accidental = '';
      if (text[i] === '#' || text[i] === '+') {
        accidental = '#';
        i += 1;
      } else if (text[i] === '-') {
        accidental = 'b';
        i += 1;
      }
      const length = readNumber() ?? defaultLength;
      let beats = 4 / length;
      if (text[i] === '.') {
        beats *= 1.5;
        i += 1;
      }
      const name = `${ch}${accidental}${octave}`;
      const midi = noteNameToMidi(name);
      notes.push({
        rest: false, name, midi,
        frequency: midiToFrequency(midi),
        startBeat: beat, beats,
      });
      beat += beats;
      continue;
    }
    i += 1;
  }
  return { tempo, notes, totalBeats: beat };
}

export function mmlDurationSeconds(source) {
  const { tempo, totalBeats } = parseMml(source);
  return totalBeats * (60 / tempo);
}

// A recording mock AudioContext for Node tests and for environments
// where audio is unavailable: scheduling calls are captured so the
// engine logic can be asserted without producing sound.
export function createMockAudioContext(options = {}) {
  const scheduled = [];
  const context = {
    currentTime: options.currentTime ?? 0,
    sampleRate: options.sampleRate ?? 44100,
    state: 'running',
    destination: { kind: 'destination' },
    scheduled,
    createOscillator() {
      const osc = {
        type: 'square',
        frequency: {
          value: 440,
          setValueAtTime(v, t) { this.value = v; scheduled.push({ kind: 'freq', value: v, time: t }); },
          linearRampToValueAtTime(v, t) { scheduled.push({ kind: 'freqRamp', value: v, time: t }); },
          exponentialRampToValueAtTime(v, t) { scheduled.push({ kind: 'freqExp', value: v, time: t }); },
        },
        connect(node) { this.connectedTo = node; return node; },
        disconnect() { this.connectedTo = null; },
        start(time) { scheduled.push({ kind: 'start', time, type: this.type, frequency: this.frequency.value }); },
        stop(time) { scheduled.push({ kind: 'stop', time }); },
      };
      return osc;
    },
    createGain() {
      const node = {
        gain: {
          value: 1,
          setValueAtTime(v, t) { this.value = v; scheduled.push({ kind: 'gain', value: v, time: t }); },
          linearRampToValueAtTime(v, t) { scheduled.push({ kind: 'gainRamp', value: v, time: t }); },
          exponentialRampToValueAtTime(v, t) { scheduled.push({ kind: 'gainExp', value: v, time: t }); },
        },
        connect(target) { this.connectedTo = target; return target; },
        disconnect() { this.connectedTo = null; },
      };
      return node;
    },
    resume() {
      context.state = 'running';
      return Promise.resolve();
    },
    suspend() {
      context.state = 'suspended';
      return Promise.resolve();
    },
    advance(seconds) {
      context.currentTime += seconds;
      return context.currentTime;
    },
  };
  return context;
}

export class Beeper {
  constructor(options = {}) {
    this.context = options.context || null;
    this.masterVolume = options.volume ?? 0.25;
    this.wave = options.wave ?? 'square';
    this.envelope = options.envelope || Envelope.pcSpeaker;
    this.muted = options.muted === true;
    this.activeVoices = [];
    this.history = [];
    this.maxVoices = options.maxVoices ?? 8;
  }

  attachContext(context) {
    this.context = context;
    return this;
  }

  get available() {
    return this.context !== null && typeof this.context.createOscillator === 'function';
  }

  now() {
    return this.available ? this.context.currentTime : 0;
  }

  async unlock() {
    if (!this.available) return false;
    if (this.context.state === 'suspended' && this.context.resume) {
      await this.context.resume();
    }
    return this.context.state === 'running';
  }

  setMuted(muted) {
    this.muted = muted === true;
    if (this.muted) this.stopAll();
    return this.muted;
  }

  setVolume(volume) {
    this.masterVolume = Math.max(0, Math.min(1, Number(volume) || 0));
    return this.masterVolume;
  }

  // Schedule one tone. Returns the end time on the context clock, or
  // null when there is no context / the beeper is muted (the note is
  // still recorded in history so headless logic can observe it).
  tone(frequency, duration = 0.15, options = {}) {
    const startAt = options.startAt ?? this.now();
    const volume = (options.volume ?? 1) * this.masterVolume;
    const record = {
      frequency, duration, startAt,
      wave: options.wave ?? this.wave,
      muted: this.muted,
    };
    this.history.push(record);
    if (this.history.length > 256) this.history.shift();
    if (!this.available || this.muted || !(frequency > 0)) {
      return null;
    }
    this.pruneVoices(startAt);
    if (this.activeVoices.length >= this.maxVoices) {
      const oldest = this.activeVoices.shift();
      try { oldest.oscillator.stop(startAt); } catch { /* already stopped */ }
    }
    const oscillator = this.context.createOscillator();
    oscillator.type = record.wave;
    oscillator.frequency.setValueAtTime(frequency, startAt);
    if (options.glideTo) {
      oscillator.frequency.exponentialRampToValueAtTime(
        Math.max(1, options.glideTo), startAt + duration,
      );
    }
    const gain = this.context.createGain();
    const envelope = options.envelope || this.envelope;
    envelope.applyToGain(gain, startAt, duration, volume);
    oscillator.connect(gain);
    gain.connect(this.context.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.02);
    this.activeVoices.push({
      oscillator, gain, startAt, endAt: startAt + duration, frequency,
    });
    return startAt + duration;
  }

  pruneVoices(now = this.now()) {
    this.activeVoices = this.activeVoices.filter((voice) => voice.endAt > now);
    return this.activeVoices.length;
  }

  stopAll() {
    const now = this.now();
    for (const voice of this.activeVoices) {
      try { voice.oscillator.stop(now); } catch { /* already stopped */ }
    }
    const count = this.activeVoices.length;
    this.activeVoices = [];
    return count;
  }

  beep(options = {}) {
    return this.tone(options.frequency ?? 880, options.duration ?? 0.12, options);
  }

  note(nameOrMidi, duration = 0.2, options = {}) {
    const frequency = noteFrequency(nameOrMidi);
    if (!Number.isFinite(frequency)) return null;
    return this.tone(frequency, duration, options);
  }

  // Sequence of [note, beats] or MML string, scheduled back to back
  // from `startAt`. Returns total seconds scheduled.
  playSequence(sequence, options = {}) {
    const tempo = options.tempo ?? 140;
    const secondsPerBeat = 60 / tempo;
    let cursor = options.startAt ?? this.now();
    const start = cursor;
    for (const item of sequence) {
      const [name, beats] = Array.isArray(item) ? item : [item, 1];
      const duration = beats * secondsPerBeat;
      if (name !== null && name !== 'R' && name !== 'rest') {
        this.note(name, duration * 0.92, { ...options, startAt: cursor });
      }
      cursor += duration;
    }
    return cursor - start;
  }

  playMml(source, options = {}) {
    const parsed = parseMml(source);
    const tempo = options.tempo ?? parsed.tempo;
    const secondsPerBeat = 60 / tempo;
    const startAt = options.startAt ?? this.now();
    for (const note of parsed.notes) {
      if (note.rest) continue;
      const at = startAt + note.startBeat * secondsPerBeat;
      this.tone(note.frequency, note.beats * secondsPerBeat * 0.92, {
        ...options, startAt: at,
      });
    }
    return {
      seconds: parsed.totalBeats * secondsPerBeat,
      notes: parsed.notes.filter((n) => !n.rest).length,
      tempo,
    };
  }

  arpeggio(rootMidi, quality = 'major', options = {}) {
    const notes = chordNotes(rootMidi, quality);
    const step = options.stepSeconds ?? 0.09;
    const startAt = options.startAt ?? this.now();
    notes.forEach((midi, index) => {
      this.tone(midiToFrequency(midi), step * 1.8, {
        ...options, startAt: startAt + index * step,
      });
    });
    return notes.length * step;
  }

  // Named UI sounds. Each is a tiny composed motif, not a stub: the
  // shell calls these for clicks, errors, window opens and so on.
  uiSound(kind, options = {}) {
    const startAt = options.startAt ?? this.now();
    switch (kind) {
      case 'click':
        this.tone(1568, 0.04, { ...options, startAt, volume: 0.5 });
        return 0.04;
      case 'open':
        return this.playSequence([['C5', 0.5], ['E5', 0.5], ['G5', 1]], {
          ...options, startAt, tempo: 240,
        });
      case 'close':
        return this.playSequence([['G5', 0.5], ['E5', 0.5], ['C5', 1]], {
          ...options, startAt, tempo: 240,
        });
      case 'error':
        this.tone(220, 0.16, { ...options, startAt, wave: 'square' });
        this.tone(185, 0.22, { ...options, startAt: startAt + 0.16 });
        return 0.38;
      case 'ding':
        this.tone(1319, 0.35, { ...options, startAt, envelope: Envelope.pluck });
        return 0.35;
      case 'boot':
        return this.playMml('T132 O4 L8 C E G > C2', { ...options, startAt });
      case 'shutdown':
        return this.playMml('T132 O5 L8 C < G E C2', { ...options, startAt });
      case 'key':
        this.tone(1047, 0.03, { ...options, startAt, volume: 0.3 });
        return 0.03;
      case 'coin':
        this.tone(988, 0.08, { ...options, startAt });
        this.tone(1319, 0.3, { ...options, startAt: startAt + 0.08 });
        return 0.38;
      default:
        return this.beep(options) === null ? 0 : 0.12;
    }
  }

  // Offline render of an MML tune to samples (for tests / export).
  renderMml(source, options = {}) {
    const parsed = parseMml(source);
    const sampleRate = options.sampleRate ?? 22050;
    const secondsPerBeat = 60 / (options.tempo ?? parsed.tempo);
    const totalSeconds = parsed.totalBeats * secondsPerBeat;
    const out = new Float32Array(Math.ceil(totalSeconds * sampleRate));
    for (const note of parsed.notes) {
      if (note.rest) continue;
      const duration = note.beats * secondsPerBeat * 0.92;
      const tone = renderTone({
        frequency: note.frequency,
        duration,
        sampleRate,
        volume: options.volume ?? 0.4,
        wave: options.wave ?? this.wave,
        envelope: options.envelope || this.envelope,
      });
      const offset = Math.floor(note.startBeat * secondsPerBeat * sampleRate);
      for (let i = 0; i < tone.length && offset + i < out.length; i += 1) {
        out[offset + i] = Math.max(-1, Math.min(1, out[offset + i] + tone[i]));
      }
    }
    return out;
  }
}
