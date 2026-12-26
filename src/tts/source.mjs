// Excitation sources: LF-model glottal flow, shaped frication noise,
// aspiration and plosive bursts.
import { Biquad, NoiseGenerator, OnePole, clamp, mulberry32 } from './dsp.mjs';

// Liljencrants-Fant glottal flow derivative over one pitch period.
// phase in [0,1); openQuotient = open phase fraction, asymmetry
// controls where the flow peak sits inside the open phase.
export function lfGlottalPulse(phase, openQuotient = 0.58, asymmetry = 0.68) {
  const oq = clamp(openQuotient, 0.25, 0.9);
  const tp = oq * clamp(asymmetry, 0.3, 0.95); // peak time
  const te = oq; // closure time
  const ta = Math.max(0.01, (1 - oq) * 0.35); // return phase
  if (phase < te) {
    // Rising/open part: E0 * exp(alpha t) * sin(pi t / tp), alpha chosen
    // so the waveform is smooth; normalised roughly to peak -1..1.
    const alpha = Math.log(1.6) / Math.max(tp, 0.05);
    const value = Math.exp(alpha * (phase - tp))
      * Math.sin((Math.PI * phase) / tp);
    return value * 0.9;
  }
  // Return phase: exponential decay back to zero after closure.
  const t = phase - te;
  const epsilon = 1 / Math.max(ta, 0.005);
  const value = -(Math.exp(-epsilon * t) - Math.exp(-epsilon * (1 - te)))
    / (1 - Math.exp(-epsilon * (1 - te)) + 1e-9);
  return clamp(value, -1.2, 0) * 0.85;
}

export class GlottalSource {
  constructor(sampleRate = 22050, voice = {}) {
    this.sampleRate = sampleRate;
    this.phase = 0;
    this.voice = voice;
    this.random = mulberry32(424242);
    this.periodJitter = 0;
    this.periodShimmer = 1;
    this.tiltFilter = new OnePole(sampleRate);
    this.tiltFilter.setLowpass(voice.brightness > 0.6 ? 5200 : 3600);
    this.lastF0 = 0;
  }

  reset() {
    this.phase = 0;
    this.random = mulberry32(424242);
    this.tiltFilter.reset();
  }

  // One sample of glottal excitation at the given F0 (Hz).
  next(f0) {
    if (!(f0 > 20)) return 0;
    const jitter = this.voice.jitter ?? 0.006;
    const shimmer = this.voice.shimmer ?? 0.03;
    const roughness = this.voice.roughness ?? 0;
    if (this.phase >= 1) {
      this.phase -= 1;
      this.periodJitter = (this.random() * 2 - 1) * jitter;
      this.periodShimmer = 1 + (this.random() * 2 - 1) * shimmer;
    }
    const effectiveF0 = f0 * (1 + this.periodJitter);
    const pulse = lfGlottalPulse(
      this.phase,
      this.voice.glottalOpenQuotient ?? 0.58,
      this.voice.glottalAsymmetry ?? 0.68,
    );
    this.phase += effectiveF0 / this.sampleRate;
    let sample = pulse * this.periodShimmer;
    if (roughness > 0) {
      sample *= 1 - roughness * 0.35
        * (0.5 + 0.5 * Math.sin(2 * Math.PI * 27 * this.phase));
    }
    // Spectral tilt: blend raw pulse with low-passed pulse.
    const tilted = this.tiltFilter.process(sample);
    const tiltAmount = clamp(
      Math.abs(this.voice.spectralTiltDbPerOctave ?? -9) / 18, 0, 1,
    );
    return sample * (1 - tiltAmount * 0.25) + tilted * tiltAmount * 0.3;
  }
}

// Spectral shaping presets for frication noise by place of articulation.
export const FRICATION_SHAPES = Object.freeze({
  bilabial: { highpass: 1200, peak: 3200, peakGainDb: 2, lowpass: 7500 },
  labiodental: { highpass: 1800, peak: 5200, peakGainDb: 3, lowpass: 9500 },
  dental: { highpass: 2000, peak: 5600, peakGainDb: 2, lowpass: 9500 },
  alveolar: { highpass: 3200, peak: 6800, peakGainDb: 7, lowpass: 10500 },
  postalveolar: { highpass: 1800, peak: 3600, peakGainDb: 7, lowpass: 8500 },
  alveolopalatal: { highpass: 2600, peak: 5200, peakGainDb: 6, lowpass: 10000 },
  palatal: { highpass: 2400, peak: 4800, peakGainDb: 4, lowpass: 9500 },
  velar: { highpass: 1200, peak: 2600, peakGainDb: 5, lowpass: 7000 },
  glottal: { highpass: 700, peak: 1800, peakGainDb: 2, lowpass: 6000 },
  labiovelar: { highpass: 900, peak: 2200, peakGainDb: 2, lowpass: 6500 },
  velarized: { highpass: 900, peak: 2400, peakGainDb: 2, lowpass: 6500 },
  front: { highpass: 1600, peak: 4200, peakGainDb: 4, lowpass: 9000 },
  central: { highpass: 1200, peak: 3000, peakGainDb: 3, lowpass: 8000 },
  back: { highpass: 1000, peak: 2400, peakGainDb: 3, lowpass: 7000 },
  none: { highpass: 1200, peak: 3200, peakGainDb: 3, lowpass: 8000 },
});

export class FricativeSource {
  constructor(sampleRate = 22050, seed = 13579) {
    this.sampleRate = sampleRate;
    this.noise = new NoiseGenerator(seed);
    this.highpass = new Biquad(sampleRate);
    this.peak = new Biquad(sampleRate);
    this.lowpass = new Biquad(sampleRate);
    this.place = null;
    this.setPlace('alveolar');
  }

  setPlace(place) {
    if (place === this.place) return;
    this.place = place;
    const shape = FRICATION_SHAPES[place] || FRICATION_SHAPES.none;
    const nyquist = this.sampleRate * 0.47;
    this.highpass.highpass(Math.min(shape.highpass, nyquist), 0.7071);
    this.peak.peaking(Math.min(shape.peak, nyquist), 0.9, shape.peakGainDb);
    this.lowpass.lowpass(Math.min(shape.lowpass, nyquist), 0.7071);
  }

  reset() {
    this.noise.reset(13579);
    this.highpass.reset();
    this.peak.reset();
    this.lowpass.reset();
  }

  next(place) {
    if (place) this.setPlace(place);
    // Sibilants are blue-ish; weaker fricatives are closer to white.
    const raw = this.place === 'alveolar' || this.place === 'alveolopalatal'
      ? this.noise.blue()
      : this.noise.white() * 0.8;
    let sample = this.highpass.process(raw);
    sample = this.peak.process(sample);
    sample = this.lowpass.process(sample);
    return clamp(sample * 1.6, -1.5, 1.5);
  }
}

export class AspirationSource {
  constructor(sampleRate = 22050, seed = 24680) {
    this.sampleRate = sampleRate;
    this.noise = new NoiseGenerator(seed);
    this.lowpass = new Biquad(sampleRate);
    this.lowpass.lowpass(Math.min(4200, sampleRate * 0.47), 0.7071);
    this.highpass = new Biquad(sampleRate);
    this.highpass.highpass(500, 0.7071);
  }

  reset() {
    this.noise.reset(24680);
    this.lowpass.reset();
    this.highpass.reset();
  }

  next() {
    const raw = this.noise.pink() * 2.2;
    return this.lowpass.process(this.highpass.process(raw));
  }
}

// Plosive release burst: short shaped noise with exponential decay.
// Returns an amplitude envelope value at time tMs after release.
export function burstEnvelope(tMs, place = 'alveolar') {
  const decayMs = { bilabial: 9, alveolar: 12, velar: 16 }[place] ?? 12;
  if (tMs < 0) return 0;
  const attack = Math.min(1, tMs / 1.5);
  return attack * Math.exp(-tMs / decayMs);
}

// Closure voicing bar: low-frequency murmur during voiced closures.
export function closureVoicingGain(manner, localT, voiced) {
  if (manner !== 'plosive' && manner !== 'affricate') return 1;
  if (!voiced) return localT < 0.55 ? 0.04 : 1;
  return localT < 0.55 ? 0.32 : 1;
}

// Fricative/affricate internal amplitude shape over the segment.
export function fricationEnvelope(manner, localT) {
  if (manner === 'affricate') {
    // Closure first, then frication release.
    if (localT < 0.32) return 0.05;
    const u = (localT - 0.32) / 0.68;
    return Math.sin(Math.PI * clamp(u, 0, 1)) ** 0.6;
  }
  if (manner === 'fricative') {
    return Math.sin(Math.PI * clamp(localT, 0, 1)) ** 0.45;
  }
  if (manner === 'plosive') {
    return localT < 0.55 ? 0.03 : Math.exp(-(localT - 0.55) * 4);
  }
  return 1;
}
