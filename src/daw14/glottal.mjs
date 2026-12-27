import { clamp, lerp, OnePole } from './dsp.mjs';
import { Rng, SmoothedRandom } from './rng.mjs';

export const VOICE_QUALITIES = {
  modal: { openQuotient: 0.55, speedQuotient: 1.8, spectralTiltHz: 3200, breath: 0.06, jitter: 0.004, shimmer: 0.03, aspiration: 0.04 },
  breathy: { openQuotient: 0.72, speedQuotient: 1.4, spectralTiltHz: 1800, breath: 0.28, jitter: 0.008, shimmer: 0.06, aspiration: 0.22 },
  pressed: { openQuotient: 0.38, speedQuotient: 2.4, spectralTiltHz: 5200, breath: 0.015, jitter: 0.0025, shimmer: 0.02, aspiration: 0.01 },
  falsetto: { openQuotient: 0.78, speedQuotient: 1.25, spectralTiltHz: 1400, breath: 0.2, jitter: 0.006, shimmer: 0.05, aspiration: 0.16 },
  resonant: { openQuotient: 0.48, speedQuotient: 2.0, spectralTiltHz: 4200, breath: 0.03, jitter: 0.003, shimmer: 0.025, aspiration: 0.02 },
  whisper: { openQuotient: 0.9, speedQuotient: 1.1, spectralTiltHz: 1200, breath: 0.85, jitter: 0.012, shimmer: 0.09, aspiration: 0.8 },
};

export function glottalFlowPulse(phase, openQuotient = 0.55, speedQuotient = 1.8) {
  const oq = clamp(openQuotient, 0.15, 0.95);
  const sq = clamp(speedQuotient, 0.6, 4);
  const peakPhase = (oq * sq) / (1 + sq);
  if (phase < 0 || phase >= oq) {
    return 0;
  }
  if (phase < peakPhase) {
    const x = phase / Math.max(peakPhase, 1e-6);
    return Math.sin((Math.PI / 2) * Math.pow(x, 0.85));
  }
  const x = (phase - peakPhase) / Math.max(oq - peakPhase, 1e-6);
  return Math.cos((Math.PI / 2) * Math.pow(x, 1.35));
}

export function glottalDerivativePulse(phase, openQuotient = 0.55, speedQuotient = 1.8) {
  const epsilon = 0.0015;
  const before = glottalFlowPulse((phase - epsilon + 1) % 1, openQuotient, speedQuotient);
  const after = glottalFlowPulse((phase + epsilon) % 1, openQuotient, speedQuotient);
  return (after - before) / (2 * epsilon) * 0.22;
}

export function lfPulseParameters(rd) {
  const clampedRd = clamp(rd, 0.3, 2.7);
  const ra = -0.01 + 0.048 * clampedRd;
  const rk = 0.224 + 0.118 * clampedRd;
  const rg = clamp(1.15 - 0.22 * clampedRd, 0.55, 1.1);
  const openQuotient = clamp(0.34 + 0.19 * clampedRd, 0.3, 0.86);
  const speedQuotient = clamp(2.65 - 0.58 * clampedRd, 0.9, 2.6);
  return { rd: clampedRd, ra, rk, rg, openQuotient, speedQuotient };
}

export class Vibrato {
  constructor(options = {}) {
    this.rateHz = options.rateHz ?? 5.4;
    this.depthCents = options.depthCents ?? 32;
    this.delaySec = options.delaySec ?? 0.14;
    this.rampSec = options.rampSec ?? 0.35;
    this.phase = options.phase ?? 0;
    this.elapsedSec = 0;
    this.rateWander = 0;
  }

  reset(phase = 0) {
    this.phase = phase;
    this.elapsedSec = 0;
  }

  centsAt(sampleRate, wanderValue = 0) {
    this.elapsedSec += 1 / sampleRate;
    const rate = this.rateHz * (1 + wanderValue * 0.06);
    this.phase += (2 * Math.PI * rate) / sampleRate;
    if (this.phase > Math.PI * 2) {
      this.phase -= Math.PI * 2;
    }
    const onset = clamp((this.elapsedSec - this.delaySec) / Math.max(this.rampSec, 0.01), 0, 1);
    const shaped = onset * onset * (3 - 2 * onset);
    const waveform = Math.sin(this.phase) + 0.12 * Math.sin(2 * this.phase + 0.6);
    return this.depthCents * shaped * waveform;
  }

  depthEnvelopeAt(timeSec) {
    const onset = clamp((timeSec - this.delaySec) / Math.max(this.rampSec, 0.01), 0, 1);
    return onset * onset * (3 - 2 * onset);
  }
}

export class GlottalSource {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.qualityName = options.quality ?? 'modal';
    const quality = VOICE_QUALITIES[this.qualityName] || VOICE_QUALITIES.modal;
    this.openQuotient = options.openQuotient ?? quality.openQuotient;
    this.speedQuotient = options.speedQuotient ?? quality.speedQuotient;
    this.breathAmount = options.breath ?? quality.breath;
    this.jitterAmount = options.jitter ?? quality.jitter;
    this.shimmerAmount = options.shimmer ?? quality.shimmer;
    this.aspirationAmount = options.aspiration ?? quality.aspiration;
    this.rng = new Rng(options.seed ?? 1234);
    this.noiseRng = this.rng.fork('breath');
    this.jitterWalk = new SmoothedRandom(this.rng.fork('jitter').state, 0.72);
    this.shimmerWalk = new SmoothedRandom(this.rng.fork('shimmer').state, 0.65);
    this.tiltFilter = new OnePole(sampleRate, quality.spectralTiltHz, 'lowpass');
    this.breathFilter = new OnePole(sampleRate, 2600, 'highpass');
    this.vibrato = new Vibrato(options.vibrato ?? {});
    this.phase = this.rng.next();
    this.cycleJitter = 0;
    this.cycleShimmer = 1;
    this.cycleCount = 0;
    this.previousFlow = 0;
    this.currentF0 = 220;
    this.tremoloRateHz = options.tremoloRateHz ?? 4.8;
    this.tremoloDepth = options.tremoloDepth ?? 0.035;
    this.tremoloPhase = this.rng.next() * Math.PI * 2;
    this.wander = new SmoothedRandom(this.rng.fork('wander').state, 0.9995);
  }

  setQuality(name) {
    const quality = VOICE_QUALITIES[name];
    if (!quality) {
      throw new RangeError(`unknown voice quality ${name}`);
    }
    this.qualityName = name;
    this.openQuotient = quality.openQuotient;
    this.speedQuotient = quality.speedQuotient;
    this.breathAmount = quality.breath;
    this.jitterAmount = quality.jitter;
    this.shimmerAmount = quality.shimmer;
    this.aspirationAmount = quality.aspiration;
    this.tiltFilter.setCutoff(quality.spectralTiltHz);
  }

  reset(seed) {
    if (seed !== undefined) {
      this.rng = new Rng(seed);
      this.noiseRng = this.rng.fork('breath');
    }
    this.phase = 0;
    this.cycleCount = 0;
    this.previousFlow = 0;
    this.tiltFilter.reset();
    this.breathFilter.reset();
    this.vibrato.reset(0);
  }

  effectiveF0(baseF0, options = {}) {
    const wanderValue = this.wander.next();
    const vibratoCents = options.vibrato === false ? 0 : this.vibrato.centsAt(this.sampleRate, wanderValue);
    const driftCents = (options.driftCents ?? 0) + wanderValue * (options.wanderCents ?? 4);
    const totalCents = vibratoCents + driftCents + (options.detuneCents ?? 0);
    const jitterFactor = 1 + this.cycleJitter;
    return baseF0 * Math.pow(2, totalCents / 1200) * jitterFactor;
  }

  nextSample(baseF0, options = {}) {
    const f0 = this.effectiveF0(baseF0, options);
    this.currentF0 = f0;
    const phaseIncrement = clamp(f0 / this.sampleRate, 0.0005, 0.45);
    this.phase += phaseIncrement;
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase);
      this.cycleCount++;
      const jitterRandom = this.jitterWalk.next();
      this.cycleJitter = jitterRandom * this.jitterAmount;
      const shimmerRandom = this.shimmerWalk.next();
      this.cycleShimmer = 1 + shimmerRandom * this.shimmerAmount;
    }
    const effort = clamp(options.effort ?? 0.65, 0, 1);
    const dynamicOq = clamp(this.openQuotient + (0.5 - effort) * 0.16, 0.18, 0.92);
    const dynamicSq = clamp(this.speedQuotient + (effort - 0.5) * 0.7, 0.7, 3.4);
    const flow = glottalFlowPulse(this.phase, dynamicOq, dynamicSq);
    const derivative = ((flow - this.previousFlow) / Math.max(phaseIncrement, 0.002)) * 0.055;
    this.previousFlow = flow;
    const shaped = this.tiltFilter.process(derivative);
    this.tremoloPhase += (2 * Math.PI * this.tremoloRateHz) / this.sampleRate;
    const tremolo = 1 + Math.sin(this.tremoloPhase) * this.tremoloDepth * this.vibrato.depthEnvelopeAt(this.vibrato.elapsedSec);
    const voiced = shaped * this.cycleShimmer * tremolo;
    const white = this.noiseRng.next() * 2 - 1;
    const breathNoise = this.breathFilter.process(white);
    const openPhaseGate = flow > 0.02 ? 0.35 + 0.65 * flow : 0.18;
    const breath = breathNoise * this.breathAmount * openPhaseGate;
    const aspiration = white * this.aspirationAmount * (options.aspirationGate ?? 0) * 0.5;
    const gain = options.gain ?? 1;
    return (voiced + breath + aspiration) * gain;
  }

  renderTone(f0, durationSec, options = {}) {
    const length = Math.max(1, Math.round(durationSec * this.sampleRate));
    const out = new Float32Array(length);
    const attack = Math.max(1, Math.round((options.attackSec ?? 0.02) * this.sampleRate));
    const release = Math.max(1, Math.round((options.releaseSec ?? 0.04) * this.sampleRate));
    for (let i = 0; i < length; i++) {
      const glideT = length > 1 ? i / (length - 1) : 0;
      const currentF0 = options.f0End ? Math.exp(lerp(Math.log(f0), Math.log(options.f0End), glideT)) : f0;
      let envelope = 1;
      if (i < attack) {
        envelope = i / attack;
      }
      if (i >= length - release) {
        envelope = Math.min(envelope, (length - i) / release);
      }
      out[i] = this.nextSample(currentF0, options) * envelope;
    }
    return out;
  }

  measuredJitterEstimate(cycles = 200) {
    const rng = new Rng(99);
    const walk = new SmoothedRandom(7, 0.72);
    let previousPeriod = 1;
    let sumAbsDiff = 0;
    let sumPeriod = 0;
    for (let i = 0; i < cycles; i++) {
      const period = 1 + walk.next() * this.jitterAmount + (rng.next() - 0.5) * this.jitterAmount * 0.2;
      sumAbsDiff += Math.abs(period - previousPeriod);
      sumPeriod += period;
      previousPeriod = period;
    }
    return sumAbsDiff / cycles / (sumPeriod / cycles);
  }
}

export class PitchContour {
  constructor(points = []) {
    this.points = points
      .map((point) => ({ timeSec: point.timeSec, cents: point.cents ?? 0 }))
      .sort((a, b) => a.timeSec - b.timeSec);
  }

  static scoop(durationSec = 0.09, depthCents = -55) {
    return new PitchContour([
      { timeSec: 0, cents: depthCents },
      { timeSec: durationSec * 0.6, cents: depthCents * 0.25 },
      { timeSec: durationSec, cents: 0 },
    ]);
  }

  static fall(durationSec = 0.18, depthCents = -70) {
    return new PitchContour([
      { timeSec: 0, cents: 0 },
      { timeSec: durationSec * 0.5, cents: depthCents * 0.3 },
      { timeSec: durationSec, cents: depthCents },
    ]);
  }

  centsAt(timeSec) {
    if (this.points.length === 0) {
      return 0;
    }
    if (timeSec <= this.points[0].timeSec) {
      return this.points[0].cents;
    }
    for (let i = 1; i < this.points.length; i++) {
      if (timeSec <= this.points[i].timeSec) {
        const a = this.points[i - 1];
        const b = this.points[i];
        const t = (timeSec - a.timeSec) / Math.max(b.timeSec - a.timeSec, 1e-9);
        const smooth = t * t * (3 - 2 * t);
        return lerp(a.cents, b.cents, smooth);
      }
    }
    return this.points[this.points.length - 1].cents;
  }

  add(other) {
    const times = new Set();
    this.points.forEach((p) => times.add(p.timeSec));
    other.points.forEach((p) => times.add(p.timeSec));
    const merged = [...times]
      .sort((a, b) => a - b)
      .map((timeSec) => ({ timeSec, cents: this.centsAt(timeSec) + other.centsAt(timeSec) }));
    return new PitchContour(merged);
  }
}

export function portamentoFreq(fromF0, toF0, elapsedSec, glideSec) {
  if (glideSec <= 0) {
    return toF0;
  }
  const t = clamp(elapsedSec / glideSec, 0, 1);
  const eased = 1 - Math.pow(1 - t, 2.2);
  return Math.exp(lerp(Math.log(fromF0), Math.log(toF0), eased));
}
