import {
  TAU,
  assertSampleRate,
  clamp,
  clamp01,
  lerp,
  mulberry32,
} from './util.mjs';
import {
  freqForMidi,
  inharmonicityB,
  keyInfo,
  partialFrequency,
  stringSpec,
} from './temperament.mjs';
import {
  hammerExcitationGain,
  hammerParams,
  velocityToAmplitude,
} from './hammer.mjs';

export function maxPartialsFor(midi, fundamental, sampleRate) {
  const nyquistLimit = Math.floor((sampleRate * 0.46) / fundamental);
  const registerLimit = midi < 36 ? 42 : midi < 60 ? 34 : midi < 84 ? 24 : 14;
  return clamp(Math.min(nyquistLimit, registerLimit), 3, 48);
}

export function partialDecaySeconds(midi, partial, options = {}) {
  const info = keyInfo(midi);
  const base = lerp(14, 1.4, Math.pow(info.position, 1.25));
  const partialFall = 1 / (1 + Math.pow(partial - 1, 1.18) * 0.34);
  const soundboard = options.soundboard ?? 1;
  const woundLoss = midi < 41 ? 0.82 : 1;
  return Math.max(0.045, base * partialFall * soundboard * woundLoss);
}

export function strikePositionGain(partial, strikeRatio) {
  return Math.sin(Math.PI * partial * strikeRatio);
}

export function computePartialTable(midi, velocity, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const fundamental = options.fundamental ?? freqForMidi(midi, options);
  const b = inharmonicityB(midi, options.inharmonicityScale ?? 1);
  const spec = stringSpec(midi, options);
  const hammer = hammerParams(midi, velocity, options);
  const count = options.partialCount
    ?? maxPartialsFor(midi, fundamental, sampleRate);
  const brightness = options.brightness ?? 1;
  const table = [];
  for (let n = 1; n <= count; n++) {
    const freq = partialFrequency(fundamental, n, b);
    if (freq >= sampleRate * 0.49) {
      break;
    }
    const positionGain = strikePositionGain(n, spec.strikeRatio);
    const hammerGain = hammerExcitationGain(n, freq, hammer);
    const stringGain = 1 / Math.pow(n, 0.72 + 0.55 * (1 - hammer.brightness));
    const amplitude = Math.abs(positionGain) * hammerGain * stringGain
      * Math.pow(brightness, Math.log2(n));
    const phase = positionGain < 0 ? Math.PI : 0;
    const decay = partialDecaySeconds(midi, n, options);
    table.push({
      partial: n,
      freq,
      amplitude,
      phase,
      decaySeconds: decay,
      slowDecaySeconds: decay * (2.1 + 1.4 * Math.exp(-n / 5)),
      centsSharp: 600 * Math.log2(1 + b * n * n),
    });
  }
  const peakAmp = Math.max(...table.map((p) => p.amplitude), 1e-9);
  for (const row of table) {
    row.amplitude /= peakAmp;
  }
  return table;
}

export function duplexPartials(midi, velocity, options = {}) {
  const spec = stringSpec(midi, options);
  const fundamental = options.fundamental ?? freqForMidi(midi, options);
  const ratio = spec.speakingLength / Math.max(spec.duplexLength, 0.01);
  const duplexFundamental = fundamental * ratio * 0.5;
  const sampleRate = options.sampleRate ?? 44100;
  const rows = [];
  for (let n = 1; n <= 4; n++) {
    const freq = duplexFundamental * n;
    if (freq >= sampleRate * 0.48) {
      break;
    }
    rows.push({
      partial: n,
      freq,
      amplitude: 0.028 / n * clamp01(velocity / 127 + 0.25),
      decaySeconds: 0.7 / n,
    });
  }
  return rows;
}

export function longitudinalMode(midi, options = {}) {
  const fundamental = options.fundamental ?? freqForMidi(midi, options);
  const spec = stringSpec(midi, options);
  const waveSpeed = spec.wound ? 3100 : 5100;
  const freq = waveSpeed / (2 * spec.speakingLength);
  const clamped = clamp(freq, fundamental * 6, 14000);
  return {
    freq: clamped,
    amplitude: midi < 48 ? 0.045 : 0.018,
    decaySeconds: 0.32,
  };
}

class ModalOscillator {
  constructor(freq, amplitude, phase, decaySeconds, sampleRate) {
    this.freq = freq;
    this.re = Math.cos(phase) * amplitude;
    this.im = Math.sin(phase) * amplitude;
    const step = TAU * freq / sampleRate;
    this.cosStep = Math.cos(step);
    this.sinStep = Math.sin(step);
    this.decayPerSample = Math.exp(-1 / (decaySeconds * sampleRate));
    this.initialAmplitude = amplitude;
    this.ageSamples = 0;
  }

  next() {
    const out = this.im;
    const nextRe = (this.re * this.cosStep - this.im * this.sinStep)
      * this.decayPerSample;
    const nextIm = (this.re * this.sinStep + this.im * this.cosStep)
      * this.decayPerSample;
    this.re = nextRe;
    this.im = nextIm;
    this.ageSamples++;
    return out;
  }

  magnitude() {
    return Math.hypot(this.re, this.im);
  }

  scale(factor) {
    this.re *= factor;
    this.im *= factor;
  }
}

// One struck note: two polarisations per partial give the characteristic
// double decay (fast prompt sound, slow aftersound), plus duplex-scale
// shimmer, a longitudinal "clang" mode and hammer/damper noise.
export class ModalString {
  constructor(midi, options = {}) {
    this.midi = clamp(Math.round(midi), 21, 108);
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.options = options;
    this.fundamental = freqForMidi(this.midi, options);
    this.spec = stringSpec(this.midi, options);
    this.oscillators = [];
    this.noiseState = 0;
    this.noiseAmp = 0;
    this.noiseDecay = 1;
    this.rng = mulberry32((options.seed ?? 1234) + this.midi * 7919);
    this.damperLift = 0;
    this.damperTarget = 0;
    this.struck = false;
    this.ageSamples = 0;
    this.velocity = 0;
    this.peakLevel = 0;
  }

  strike(velocity, options = {}) {
    const merged = { ...this.options, ...options };
    this.velocity = clamp(velocity, 1, 127);
    this.fundamental = freqForMidi(this.midi, merged);
    const table = computePartialTable(this.midi, velocity, {
      ...merged,
      sampleRate: this.sampleRate,
      fundamental: this.fundamental,
    });
    const amp = velocityToAmplitude(velocity, merged.velocityCurve ?? 'linear');
    const stringCountGain = Math.sqrt(this.spec.stringsPerNote / 3);
    const level = amp * (0.34 + 0.5 * stringCountGain) * (merged.gain ?? 1);
    this.oscillators = [];
    const detunes = this.spec.stringsPerNote === 3
      ? [-1.4, 0, 1.7]
      : this.spec.stringsPerNote === 2
        ? [-1.1, 1.3]
        : [0];
    for (const row of table) {
      for (const detuneCents of detunes) {
        const freq = row.freq * Math.pow(2, detuneCents / 1200);
        const share = row.amplitude * level / detunes.length;
        const promptShare = share * 0.68;
        const afterShare = share * 0.32;
        this.oscillators.push(new ModalOscillator(
          freq,
          promptShare,
          row.phase,
          row.decaySeconds,
          this.sampleRate,
        ));
        this.oscillators.push(new ModalOscillator(
          freq * 1.0004,
          afterShare,
          row.phase + 0.35,
          row.slowDecaySeconds,
          this.sampleRate,
        ));
      }
    }
    if (merged.duplex !== false) {
      for (const row of duplexPartials(this.midi, velocity, {
        ...merged,
        sampleRate: this.sampleRate,
        fundamental: this.fundamental,
      })) {
        this.oscillators.push(new ModalOscillator(
          row.freq,
          row.amplitude * level,
          this.rng() * TAU,
          row.decaySeconds,
          this.sampleRate,
        ));
      }
    }
    const longitudinal = longitudinalMode(this.midi, {
      ...merged,
      fundamental: this.fundamental,
    });
    if (longitudinal.freq < this.sampleRate * 0.48) {
      this.oscillators.push(new ModalOscillator(
        longitudinal.freq,
        longitudinal.amplitude * level,
        0,
        longitudinal.decaySeconds,
        this.sampleRate,
      ));
    }
    const hammer = hammerParams(this.midi, velocity, merged);
    this.noiseAmp = 0.055 * amp * (0.4 + hammer.brightness);
    this.noiseDecay = Math.exp(-1 / (0.012 * this.sampleRate));
    this.noiseState = 0;
    this.struck = true;
    this.ageSamples = 0;
    this.damperLift = 1;
    this.damperTarget = 1;
    this.peakLevel = level;
    return this;
  }

  setDamperLift(lift) {
    this.damperTarget = clamp01(lift);
  }

  damperDampingPerSample() {
    const lift = this.damperLift;
    if (lift >= 0.995) {
      return 1;
    }
    const fallSeconds = lerp(0.055, 2.8, Math.pow(lift, 1.6));
    return Math.exp(-1 / (fallSeconds * this.sampleRate));
  }

  energy() {
    let sum = 0;
    for (const osc of this.oscillators) {
      const mag = osc.magnitude();
      sum += mag * mag;
    }
    return sum;
  }

  level() {
    return Math.sqrt(this.energy());
  }

  isSilent(threshold = 0.00018) {
    if (!this.struck) {
      return true;
    }
    return this.level() < threshold && this.noiseAmp < threshold;
  }

  processSample() {
    if (!this.struck) {
      return 0;
    }
    const damperRate = 1 - Math.exp(-1 / (0.018 * this.sampleRate));
    this.damperLift += (this.damperTarget - this.damperLift) * damperRate;
    const damping = this.damperDampingPerSample();
    let sum = 0;
    for (const osc of this.oscillators) {
      if (damping !== 1) {
        osc.scale(damping);
      }
      sum += osc.next();
    }
    if (this.noiseAmp > 1e-7) {
      const white = this.rng() * 2 - 1;
      this.noiseState += 0.32 * (white - this.noiseState);
      sum += this.noiseState * this.noiseAmp;
      this.noiseAmp *= this.noiseDecay;
    }
    this.ageSamples++;
    const attackSamples = Math.max(2, Math.round(0.0018 * this.sampleRate));
    const attackGain = this.ageSamples < attackSamples
      ? this.ageSamples / attackSamples
      : 1;
    return sum * attackGain;
  }

  process(out, start = 0, count = out.length - start, gain = 1) {
    for (let i = 0; i < count; i++) {
      out[start + i] += this.processSample() * gain;
    }
    return out;
  }

  renderSeconds(seconds, gain = 1) {
    const count = Math.round(seconds * this.sampleRate);
    const out = new Float32Array(count);
    this.process(out, 0, count, gain);
    return out;
  }

  partialSummary() {
    return computePartialTable(this.midi, this.velocity || 80, {
      ...this.options,
      sampleRate: this.sampleRate,
      fundamental: this.fundamental,
    });
  }
}

// Soundboard: a small bank of broad resonances driven by bridge force.
// It colours every note with the same body, like a real spruce board.
export class Soundboard {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.amount = options.amount ?? 0.16;
    this.modes = [];
    const modeFreqs = [58, 92, 137, 196, 271, 389, 523, 741, 1046, 1480, 2093, 2960];
    const rng = mulberry32(options.seed ?? 4242);
    for (let i = 0; i < modeFreqs.length; i++) {
      const freq = modeFreqs[i] * (0.97 + rng() * 0.06);
      const q = 14 + rng() * 22;
      this.modes.push({
        freq,
        re: 0,
        im: 0,
        cosStep: Math.cos(TAU * freq / this.sampleRate),
        sinStep: Math.sin(TAU * freq / this.sampleRate),
        decay: Math.exp(-Math.PI * freq / (q * this.sampleRate)),
        drive: this.amount / (1 + i * 0.55),
      });
    }
  }

  processSample(input) {
    let sum = 0;
    for (const mode of this.modes) {
      mode.im += input * mode.drive;
      const nextRe = (mode.re * mode.cosStep - mode.im * mode.sinStep) * mode.decay;
      const nextIm = (mode.re * mode.sinStep + mode.im * mode.cosStep) * mode.decay;
      mode.re = nextRe;
      mode.im = nextIm;
      sum += mode.im;
    }
    return sum;
  }

  process(buffer, start = 0, count = buffer.length - start) {
    for (let i = 0; i < count; i++) {
      buffer[start + i] += this.processSample(buffer[start + i]);
    }
    return buffer;
  }

  reset() {
    for (const mode of this.modes) {
      mode.re = 0;
      mode.im = 0;
    }
  }

  modeTable() {
    return this.modes.map((mode) => ({
      freq: mode.freq,
      drive: mode.drive,
    }));
  }
}

export function bridgeCoupling(midiA, midiB) {
  const distance = Math.abs(midiA - midiB);
  return Math.exp(-distance / 19);
}

export function stringTensionTotal() {
  let total = 0;
  for (let midi = 21; midi <= 108; midi++) {
    const spec = stringSpec(midi);
    total += spec.tensionNewtons * spec.stringsPerNote;
  }
  return total;
}

export function estimateStringMass(midi) {
  const spec = stringSpec(midi);
  const steelDensity = 7850;
  const copperDensity = 8960;
  const coreArea = Math.PI * Math.pow(spec.coreDiameter / 2, 2);
  const outerArea = Math.PI * Math.pow(spec.outerDiameter / 2, 2);
  const windingArea = Math.max(0, outerArea - coreArea);
  const linearDensity = coreArea * steelDensity + windingArea * copperDensity * 0.72;
  return {
    linearDensityKgPerM: linearDensity,
    totalMassKg: linearDensity * spec.speakingLength * spec.stringsPerNote,
  };
}
