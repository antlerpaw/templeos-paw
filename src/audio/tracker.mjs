import { clamp, mixInto, peakOf } from './util.mjs';
import { midiToFreq, parseNoteName, midiToName } from './notes.mjs';
import { Oscillator } from './oscillator.mjs';
import { AdsrEnvelope } from './envelope.mjs';
import { BiquadFilter } from './filter.mjs';
import { DrumSynth } from './synth.mjs';
export const TRACKER_EFFECTS = {
  none: 0, arpeggio: 1, slideUp: 2, slideDown: 3,
  tonePortamento: 4, vibrato: 5, volumeSlide: 6,
  setVolume: 7, retrigger: 8, cut: 9, delayNote: 10,
};
export function makeCell(opts = {}) {
  return {
    midi: opts.midi ?? (opts.name ? parseNoteName(opts.name) : null),
    instrument: opts.instrument ?? 0,
    volume: opts.volume ?? null,
    effect: opts.effect ?? 0,
    effectParam: opts.effectParam ?? 0,
    noteOff: opts.noteOff ?? false,
  };
}
export function emptyCell() { return makeCell(); }
export function cellToString(cell) {
  if (cell.noteOff) return '===';
  if (cell.midi === null || cell.midi === undefined) return '...';
  const name = midiToName(cell.midi);
  return name.length === 2 ? `${name[0]}-${name[1]}` : name;
}
export class TrackerPattern {
  constructor(rows = 64, channels = 4) {
    this.rows = rows;
    this.channels = channels;
    this.grid = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < channels; c++) row.push(emptyCell());
      this.grid.push(row);
    }
  }
  setCell(row, channel, cellOpts) {
    this.assertPosition(row, channel);
    this.grid[row][channel] = makeCell(cellOpts);
    return this;
  }
  getCell(row, channel) {
    this.assertPosition(row, channel);
    return this.grid[row][channel];
  }
  clearCell(row, channel) {
    this.assertPosition(row, channel);
    this.grid[row][channel] = emptyCell();
  }
  assertPosition(row, channel) {
    if (row < 0 || row >= this.rows) throw new RangeError(`bad row ${row}`);
    if (channel < 0 || channel >= this.channels) {
      throw new RangeError(`bad channel ${channel}`);
    }
  }
  setNoteSequence(channel, notes, startRow = 0, stepRows = 4, opts = {}) {
    notes.forEach((note, i) => {
      const row = startRow + i * stepRows;
      if (row >= this.rows || note === null) return;
      this.setCell(row, channel, {
        midi: typeof note === 'number' ? note : undefined,
        name: typeof note === 'string' ? note : undefined,
        instrument: opts.instrument ?? 0,
        volume: opts.volume ?? null,
      });
    });
    return this;
  }
  setDrumPattern(channel, pattern, instrumentMap, startRow = 0) {
    pattern.forEach((symbol, i) => {
      const row = startRow + i;
      if (row >= this.rows || symbol === '.' || symbol === 0) return;
      const instrument = instrumentMap[symbol];
      if (instrument === undefined) return;
      this.setCell(row, channel, {
        midi: 36, instrument, volume: 64,
      });
    });
    return this;
  }
  clone() {
    const copy = new TrackerPattern(this.rows, this.channels);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.channels; c++) {
        copy.grid[r][c] = { ...this.grid[r][c] };
      }
    }
    return copy;
  }
  transpose(semitones, channel = null) {
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.channels; c++) {
        if (channel !== null && c !== channel) continue;
        const cell = this.grid[r][c];
        if (cell.midi !== null && cell.midi !== undefined) {
          cell.midi = clamp(cell.midi + semitones, 0, 127);
        }
      }
    }
    return this;
  }
  toText() {
    const lines = [];
    for (let r = 0; r < this.rows; r++) {
      const cells = this.grid[r].map((cell) => {
        const vol = cell.volume === null ? '..'
          : String(cell.volume).padStart(2, '0');
        return `${cellToString(cell)} ${cell.instrument} ${vol}`;
      });
      lines.push(`${String(r).padStart(2, '0')} | ${cells.join(' | ')}`);
    }
    return lines.join('\n');
  }
}
export class TrackerInstrument {
  constructor(opts = {}) {
    this.name = opts.name ?? 'instrument';
    this.type = opts.type ?? 'oscillator';
    this.waveform = opts.waveform ?? 'square';
    this.volume = clamp(opts.volume ?? 0.7, 0, 1);
    this.envelope = opts.envelope ?? {
      attack: 0.003, decay: 0.12, sustain: 0.7, release: 0.08,
    };
    this.cutoff = opts.cutoff ?? 5200;
    this.duty = opts.duty ?? 0.5;
    this.drum = opts.drum ?? null;
    this.baseMidi = opts.baseMidi ?? 60;
  }
}
export const DEFAULT_INSTRUMENTS = [
  new TrackerInstrument({ name: 'chipSquare', waveform: 'square' }),
  new TrackerInstrument({ name: 'chipSaw', waveform: 'sawtooth', cutoff: 3400 }),
  new TrackerInstrument({ name: 'triangleBass', waveform: 'triangle', cutoff: 1200 }),
  new TrackerInstrument({ name: 'sineLead', waveform: 'sine' }),
  new TrackerInstrument({ name: 'kick', type: 'drum', drum: 'kick' }),
  new TrackerInstrument({ name: 'snare', type: 'drum', drum: 'snare' }),
  new TrackerInstrument({ name: 'hat', type: 'drum', drum: 'hat' }),
  new TrackerInstrument({ name: 'noise', waveform: 'noise', cutoff: 7000 }),
];
class TrackerVoice {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.active = false;
    this.midi = null;
    this.instrument = null;
    this.volume = 0.7;
    this.baseVolume = 0.7;
    this.oscillator = null;
    this.envelope = null;
    this.filter = null;
    this.effect = 0;
    this.effectParam = 0;
    this.tickInRow = 0;
    this.targetFreq = 0;
    this.currentFreq = 0;
  }
  trigger(cell, instrument) {
    this.instrument = instrument;
    this.midi = cell.midi;
    this.volume = cell.volume !== null && cell.volume !== undefined
      ? clamp(cell.volume / 64, 0, 1) * instrument.volume
      : instrument.volume;
    this.baseVolume = this.volume;
    this.effect = cell.effect ?? 0;
    this.effectParam = cell.effectParam ?? 0;
    this.currentFreq = midiToFreq(cell.midi);
    this.targetFreq = this.currentFreq;
    this.oscillator = new Oscillator({
      type: instrument.waveform, frequency: this.currentFreq,
      sampleRate: this.sampleRate, duty: instrument.duty,
      seed: 500 + cell.midi * 31,
    });
    this.envelope = new AdsrEnvelope({
      sampleRate: this.sampleRate, ...instrument.envelope,
    });
    this.envelope.noteOn(1);
    this.filter = new BiquadFilter({
      type: 'lowpass', frequency: instrument.cutoff,
      sampleRate: this.sampleRate,
    });
    this.active = true;
    this.tickInRow = 0;
  }
  noteOff() {
    if (this.envelope) this.envelope.noteOff();
  }
  applyRowEffect(cell) {
    if (cell.effect) {
      this.effect = cell.effect;
      this.effectParam = cell.effectParam ?? 0;
    }
    if (cell.volume !== null && cell.volume !== undefined &&
        this.instrument) {
      this.volume = clamp(cell.volume / 64, 0, 1) *
        this.instrument.volume;
      this.baseVolume = this.volume;
    }
    if (this.effect === TRACKER_EFFECTS.setVolume) {
      this.volume = clamp(this.effectParam / 64, 0, 1);
    }
    this.tickInRow = 0;
  }
  nextSample(tickPhase) {
    if (!this.active || !this.oscillator) return 0;
    const env = this.envelope.next();
    if (!this.envelope.isActive && env === 0) {
      this.active = false;
      return 0;
    }
    let freq = this.currentFreq;
    const param = this.effectParam;
    if (this.effect === TRACKER_EFFECTS.arpeggio && this.midi !== null) {
      const step = Math.floor(tickPhase * 3) % 3;
      const semis = [0, (param >> 4) & 0xf, param & 0xf][step];
      freq = midiToFreq(this.midi + semis);
    } else if (this.effect === TRACKER_EFFECTS.slideUp) {
      this.currentFreq *= Math.pow(2, param / 1200 / 64);
      freq = this.currentFreq;
    } else if (this.effect === TRACKER_EFFECTS.slideDown) {
      this.currentFreq *= Math.pow(2, -param / 1200 / 64);
      freq = this.currentFreq;
    } else if (this.effect === TRACKER_EFFECTS.vibrato) {
      const depth = (param & 0xf) * 4;
      const rate = ((param >> 4) & 0xf) || 4;
      freq = this.currentFreq *
        Math.pow(2, Math.sin(tickPhase * Math.PI * 2 * rate) *
          depth / 1200);
    } else if (this.effect === TRACKER_EFFECTS.volumeSlide) {
      const up = (param >> 4) & 0xf;
      const down = param & 0xf;
      this.volume = clamp(this.volume + (up - down) / 64 / 256, 0, 1);
    } else if (this.effect === TRACKER_EFFECTS.cut) {
      if (tickPhase * 16 >= param) return 0;
    }
    this.oscillator.frequency = freq;
    const raw = this.oscillator.next();
    return this.filter.processSample(raw) * env * this.volume;
  }
}
export class TrackerSong {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.bpm = opts.bpm ?? 140;
    this.rowsPerBeat = opts.rowsPerBeat ?? 4;
    this.patterns = opts.patterns ?? [];
    this.order = opts.order ?? this.patterns.map((_, i) => i);
    this.instruments = opts.instruments ?? DEFAULT_INSTRUMENTS;
    this.channels = opts.channels ?? 4;
    this.masterGain = opts.masterGain ?? 0.75;
  }
  addPattern(pattern) {
    this.patterns.push(pattern);
    return this.patterns.length - 1;
  }
  setOrder(order) {
    for (const idx of order) {
      if (idx < 0 || idx >= this.patterns.length) {
        throw new RangeError(`bad pattern index ${idx}`);
      }
    }
    this.order = order.slice();
    return this;
  }
  rowDurationSeconds() {
    return 60 / this.bpm / this.rowsPerBeat;
  }
  totalRows() {
    let rows = 0;
    for (const idx of this.order) rows += this.patterns[idx].rows;
    return rows;
  }
  durationSeconds() {
    return this.totalRows() * this.rowDurationSeconds();
  }
  render(opts = {}) {
    const tail = opts.tailSeconds ?? 0.4;
    const rowSamples = Math.round(
      this.rowDurationSeconds() * this.sampleRate);
    const totalSamples = this.totalRows() * rowSamples +
      Math.round(tail * this.sampleRate);
    const out = new Float32Array(totalSamples);
    const voices = [];
    for (let c = 0; c < this.channels; c++) {
      voices.push(new TrackerVoice(this.sampleRate));
    }
    const drums = new DrumSynth({ sampleRate: this.sampleRate });
    let samplePos = 0;
    for (const patternIdx of this.order) {
      const pattern = this.patterns[patternIdx];
      for (let row = 0; row < pattern.rows; row++) {
        for (let ch = 0; ch < Math.min(this.channels, pattern.channels); ch++) {
          const cell = pattern.grid[row][ch];
          if (cell.noteOff) {
            voices[ch].noteOff();
            continue;
          }
          if (cell.midi !== null && cell.midi !== undefined) {
            const instrument = this.instruments[cell.instrument] ??
              this.instruments[0];
            if (instrument.type === 'drum') {
              const sound = instrument.drum === 'kick' ? drums.kick()
                : instrument.drum === 'snare' ? drums.snare()
                : instrument.drum === 'hat' ? drums.hat()
                : drums.clap();
              const gain = (cell.volume ?? 64) / 64 * instrument.volume;
              mixInto(out, sound, gain, samplePos);
              voices[ch].active = false;
            } else {
              voices[ch].trigger(cell, instrument);
            }
          } else if (cell.effect || cell.volume !== null) {
            voices[ch].applyRowEffect(cell);
          }
        }
        for (let i = 0; i < rowSamples; i++) {
          let sum = 0;
          const tickPhase = i / rowSamples;
          for (const voice of voices) {
            if (voice.active) sum += voice.nextSample(tickPhase);
          }
          if (samplePos + i < out.length) {
            out[samplePos + i] += sum * this.masterGain;
          }
        }
        samplePos += rowSamples;
      }
    }
    const tailStart = samplePos;
    for (let i = tailStart; i < out.length; i++) {
      let sum = 0;
      for (const voice of voices) {
        if (voice.active) sum += voice.nextSample(0);
      }
      out[i] += sum * this.masterGain;
    }
    if (peakOf(out) > 0.98) {
      const scale = 0.98 / peakOf(out);
      for (let i = 0; i < out.length; i++) out[i] *= scale;
    }
    return out;
  }
}
export function demoTrackerSong(sampleRate = 44100) {
  const pattern = new TrackerPattern(64, 4);
  const melody = ['C5', null, 'E5', null, 'G5', null, 'E5', null,
    'A5', null, 'G5', null, 'E5', null, 'D5', null];
  pattern.setNoteSequence(0, melody, 0, 4, { instrument: 0 });
  const bass = ['C3', null, null, null, 'G2', null, null, null,
    'A2', null, null, null, 'F2', null, null, null];
  pattern.setNoteSequence(1, bass, 0, 4, { instrument: 2 });
  const kickPattern = 'k...k...k...k...k...k...k...k...k...k...k...k...k...k...k...k...';
  pattern.setDrumPattern(2, kickPattern.split(''), { k: 4 });
  const hatPattern = '..h...h...h...h...h...h...h...h...h...h...h...h...h...h...h...h.';
  pattern.setDrumPattern(3, hatPattern.split(''), { h: 6 });
  return new TrackerSong({
    sampleRate, bpm: 140, patterns: [pattern], order: [0],
  });
}
