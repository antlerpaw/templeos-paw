import { clamp, seededRandom } from './util.mjs';
import { bpmToSecondsPerBeat, parseNoteName } from './notes.mjs';
import { WavetableSynth, DrumSynth } from './synth.mjs';
export class TempoMap {
  constructor(bpm = 120) {
    this.points = [{ beat: 0, bpm }];
  }
  setTempoAtBeat(beat, bpm) {
    if (!(bpm > 0)) throw new RangeError('bpm must be > 0');
    const existing = this.points.find((p) => p.beat === beat);
    if (existing) existing.bpm = bpm;
    else {
      this.points.push({ beat, bpm });
      this.points.sort((a, b) => a.beat - b.beat);
    }
    return this;
  }
  bpmAtBeat(beat) {
    let current = this.points[0].bpm;
    for (const point of this.points) {
      if (point.beat <= beat) current = point.bpm;
      else break;
    }
    return current;
  }
  beatToSeconds(beat) {
    let seconds = 0;
    for (let i = 0; i < this.points.length; i++) {
      const start = this.points[i].beat;
      const end = i + 1 < this.points.length
        ? this.points[i + 1].beat : Infinity;
      if (beat <= start) break;
      const segmentBeats = Math.min(beat, end) - start;
      if (segmentBeats > 0) {
        seconds += segmentBeats * bpmToSecondsPerBeat(this.points[i].bpm);
      }
    }
    return seconds;
  }
  secondsToBeat(seconds) {
    let remaining = seconds;
    let beat = 0;
    for (let i = 0; i < this.points.length; i++) {
      const spb = bpmToSecondsPerBeat(this.points[i].bpm);
      const segmentBeats = i + 1 < this.points.length
        ? this.points[i + 1].beat - this.points[i].beat : Infinity;
      const segmentSeconds = segmentBeats * spb;
      if (remaining <= segmentSeconds) return beat + remaining / spb;
      remaining -= segmentSeconds;
      beat += segmentBeats;
    }
    return beat;
  }
}
export function makeNoteEvent(opts) {
  const midi = opts.midi ?? (opts.name ? parseNoteName(opts.name) : null);
  if (midi === null) throw new RangeError('note event needs midi or name');
  return {
    type: 'note',
    midi: clamp(Math.round(midi), 0, 127),
    beat: opts.beat ?? 0,
    durationBeats: opts.durationBeats ?? 1,
    velocity: clamp(opts.velocity ?? 100, 1, 127),
    channel: opts.channel ?? 0,
    pan: clamp(opts.pan ?? 0, -1, 1),
  };
}
export class Sequencer {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.tempoMap = new TempoMap(opts.bpm ?? 120);
    this.events = [];
    this.swing = clamp(opts.swing ?? 0, 0, 0.75);
    this.stepsPerBeat = opts.stepsPerBeat ?? 4;
  }
  get bpm() { return this.tempoMap.points[0].bpm; }
  setBpm(bpm) { this.tempoMap.setTempoAtBeat(0, bpm); }
  addNote(opts) {
    const event = makeNoteEvent(opts);
    this.events.push(event);
    this.events.sort((a, b) => a.beat - b.beat);
    return event;
  }
  addNotes(notes, startBeat = 0, stepBeats = 1, opts = {}) {
    notes.forEach((note, i) => {
      if (note === null || note === 'rest') return;
      this.addNote({
        midi: typeof note === 'number' ? note : undefined,
        name: typeof note === 'string' ? note : undefined,
        beat: startBeat + i * stepBeats,
        durationBeats: opts.durationBeats ?? stepBeats * 0.9,
        velocity: opts.velocity ?? 100,
        channel: opts.channel ?? 0,
        pan: opts.pan ?? 0,
      });
    });
    return this;
  }
  addChord(midis, beat, durationBeats = 1, opts = {}) {
    for (const midi of midis) {
      this.addNote({ midi, beat, durationBeats, ...opts });
    }
    return this;
  }
  clear() { this.events = []; }
  get lengthBeats() {
    let end = 0;
    for (const ev of this.events) {
      end = Math.max(end, ev.beat + ev.durationBeats);
    }
    return end;
  }
  swingOffsetBeats(beat) {
    if (this.swing === 0) return 0;
    const phase = beat - Math.floor(beat);
    if (Math.abs(phase - 0.5) < 1e-6) return this.swing / 3;
    if (Math.abs(phase - 0.25) < 1e-6) return this.swing / 6;
    if (Math.abs(phase - 0.75) < 1e-6) return this.swing / 6;
    return 0;
  }
  schedule() {
    return this.events.map((ev) => {
      const startBeat = ev.beat + this.swingOffsetBeats(ev.beat);
      const endBeat = startBeat + ev.durationBeats;
      const startSeconds = this.tempoMap.beatToSeconds(startBeat);
      const endSeconds = this.tempoMap.beatToSeconds(endBeat);
      return {
        ...ev,
        startBeat,
        startSeconds,
        durationSeconds: Math.max(0.01, endSeconds - startSeconds),
        startSample: Math.round(startSeconds * this.sampleRate),
      };
    }).sort((a, b) => a.startSample - b.startSample);
  }
  transpose(semitones) {
    for (const ev of this.events) {
      ev.midi = clamp(ev.midi + semitones, 0, 127);
    }
    return this;
  }
  quantize(gridBeats = 0.25, strength = 1) {
    for (const ev of this.events) {
      const snapped = Math.round(ev.beat / gridBeats) * gridBeats;
      ev.beat = ev.beat + (snapped - ev.beat) * clamp(strength, 0, 1);
    }
    this.events.sort((a, b) => a.beat - b.beat);
    return this;
  }
  humanize(opts = {}) {
    const rand = seededRandom(opts.seed ?? 7);
    const timing = opts.timingBeats ?? 0.02;
    const velocitySpread = opts.velocitySpread ?? 8;
    for (const ev of this.events) {
      ev.beat = Math.max(0, ev.beat + (rand() * 2 - 1) * timing);
      ev.velocity = clamp(Math.round(
        ev.velocity + (rand() * 2 - 1) * velocitySpread), 1, 127);
    }
    return this;
  }
  loopEvents(loopBeats, repeats) {
    const original = this.events.slice();
    for (let r = 1; r < repeats; r++) {
      for (const ev of original) {
        this.events.push({ ...ev, beat: ev.beat + r * loopBeats });
      }
    }
    this.events.sort((a, b) => a.beat - b.beat);
    return this;
  }
  render(synthOpts = {}, opts = {}) {
    const scheduled = this.schedule();
    const tailSeconds = opts.tailSeconds ?? 0.6;
    const totalSeconds = this.tempoMap.beatToSeconds(this.lengthBeats) +
      tailSeconds;
    const totalSamples = Math.ceil(totalSeconds * this.sampleRate);
    const synths = new Map();
    const getSynth = (channel) => {
      if (!synths.has(channel)) {
        synths.set(channel, new WavetableSynth({
          sampleRate: this.sampleRate, ...synthOpts,
        }));
      }
      return synths.get(channel);
    };
    const noteOffs = scheduled.map((ev) => ({
      sample: ev.startSample +
        Math.round(ev.durationSeconds * this.sampleRate),
      midi: ev.midi, channel: ev.channel,
    })).sort((a, b) => a.sample - b.sample);
    const out = new Float32Array(totalSamples);
    let eventIdx = 0;
    let offIdx = 0;
    for (let i = 0; i < totalSamples; i++) {
      while (eventIdx < scheduled.length &&
             scheduled[eventIdx].startSample <= i) {
        const ev = scheduled[eventIdx++];
        getSynth(ev.channel).noteOn(ev.midi, ev.velocity, { pan: ev.pan });
      }
      while (offIdx < noteOffs.length && noteOffs[offIdx].sample <= i) {
        const off = noteOffs[offIdx++];
        getSynth(off.channel).noteOff(off.midi);
      }
      let sum = 0;
      for (const synth of synths.values()) {
        for (const voice of synth.voices) {
          if (voice.isSounding) sum += voice.nextSample();
        }
      }
      out[i] = sum * (synthOpts.masterGain ?? 0.7);
    }
    return out;
  }
}
export class StepSequencer {
  constructor(opts = {}) {
    this.steps = opts.steps ?? 16;
    this.bpm = opts.bpm ?? 120;
    this.sampleRate = opts.sampleRate ?? 44100;
    this.tracks = new Map();
  }
  setTrack(name, pattern) {
    if (pattern.length !== this.steps) {
      throw new RangeError(`pattern must have ${this.steps} steps`);
    }
    this.tracks.set(name, pattern.slice());
    return this;
  }
  toggleStep(name, step) {
    const pattern = this.tracks.get(name);
    if (!pattern) throw new RangeError(`unknown track ${name}`);
    pattern[step] = pattern[step] ? 0 : 1;
    return pattern[step];
  }
  stepDurationSeconds() {
    return bpmToSecondsPerBeat(this.bpm) / 4;
  }
  renderDrums(bars = 1) {
    const drums = new DrumSynth({ sampleRate: this.sampleRate });
    const stepSamples = Math.round(
      this.stepDurationSeconds() * this.sampleRate);
    const totalSteps = this.steps * bars;
    const totalSamples = totalSteps * stepSamples +
      Math.round(0.5 * this.sampleRate);
    const out = new Float32Array(totalSamples);
    const sounds = {
      kick: () => drums.kick(),
      snare: () => drums.snare(),
      hat: () => drums.hat(),
      openHat: () => drums.hat({ open: true }),
      clap: () => drums.clap(),
      tom: () => drums.tom(110),
    };
    for (let bar = 0; bar < bars; bar++) {
      for (const [name, pattern] of this.tracks) {
        const make = sounds[name];
        if (!make) continue;
        for (let step = 0; step < this.steps; step++) {
          const velocity = pattern[step];
          if (!velocity) continue;
          const sound = make();
          const offset = (bar * this.steps + step) * stepSamples;
          const gain = typeof velocity === 'number' && velocity > 1
            ? velocity / 127 : velocity;
          for (let i = 0; i < sound.length && offset + i < out.length; i++) {
            out[offset + i] += sound[i] * gain;
          }
        }
      }
    }
    return out;
  }
}
export function euclideanRhythm(pulses, steps, rotation = 0) {
  if (pulses < 0 || pulses > steps) throw new RangeError('bad pulse count');
  const pattern = new Array(steps).fill(0);
  if (pulses === 0) return pattern;
  let bucket = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      pattern[i] = 1;
    }
  }
  const rotated = new Array(steps);
  for (let i = 0; i < steps; i++) {
    rotated[(i + rotation) % steps] = pattern[i];
  }
  return rotated;
}
export function midiBytesForNoteOn(channel, midi, velocity) {
  return new Uint8Array([0x90 | (channel & 0x0f),
    clamp(midi, 0, 127), clamp(velocity, 0, 127)]);
}
export function midiBytesForNoteOff(channel, midi, velocity = 0) {
  return new Uint8Array([0x80 | (channel & 0x0f),
    clamp(midi, 0, 127), clamp(velocity, 0, 127)]);
}
export function parseMidiMessage(bytes) {
  if (bytes.length < 1) throw new RangeError('empty midi message');
  const status = bytes[0];
  const type = status & 0xf0;
  const channel = status & 0x0f;
  if (type === 0x90) {
    return { type: bytes[2] === 0 ? 'noteOff' : 'noteOn',
      channel, midi: bytes[1], velocity: bytes[2] };
  }
  if (type === 0x80) {
    return { type: 'noteOff', channel, midi: bytes[1], velocity: bytes[2] };
  }
  if (type === 0xb0) {
    return { type: 'controlChange', channel,
      controller: bytes[1], value: bytes[2] };
  }
  if (type === 0xc0) {
    return { type: 'programChange', channel, program: bytes[1] };
  }
  if (type === 0xe0) {
    const value = (bytes[2] << 7) | bytes[1];
    return { type: 'pitchBend', channel, value, normalized: value / 8192 - 1 };
  }
  return { type: 'unknown', channel, status };
}
