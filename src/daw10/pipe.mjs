import {
  TAU,
  Biquad,
  OnePoleLowpass,
  clamp,
  clamp01,
  makeRng,
  seededRngFor,
  secondsToSamples,
} from "./util.mjs";
import { getStop, harmonicAmplitude, mixtureRankRatios, stopFundamentalFreq } from "./stops.mjs";
export class WindSystem {
  constructor(options = {}) {
    this.nominalPressure = options.nominalPressure ?? 1;
    this.pressure = this.nominalPressure;
    this.reservoir = options.reservoir ?? 1;
    this.sagPerPipe = options.sagPerPipe ?? 0.004;
    this.recoveryRate = options.recoveryRate ?? 2.5;
    this.activePipes = 0;
    this.leak = options.leak ?? 0.001;
    this.pumpRate = options.pumpRate ?? 1.2;
    this.minPressure = options.minPressure ?? 0.55;
    this.maxPressure = options.maxPressure ?? 1.08;
  }
  setActivePipes(count) {
    this.activePipes = Math.max(0, Math.round(count));
  }
  targetPressure() {
    const demand = this.activePipes * this.sagPerPipe;
    const sag = demand / Math.max(this.reservoir, 0.05);
    return clamp(this.nominalPressure - sag, this.minPressure, this.maxPressure);
  }
  advance(dtSeconds) {
    const target = this.targetPressure();
    const rate = target < this.pressure ? this.recoveryRate * 2.2 : this.recoveryRate;
    const k = 1 - Math.exp(-rate * Math.max(dtSeconds, 0));
    this.pressure += (target - this.pressure) * k;
    this.pressure -= this.leak * dtSeconds;
    this.pressure += this.pumpRate * 0.001 * dtSeconds;
    this.pressure = clamp(this.pressure, this.minPressure, this.maxPressure);
    return this.pressure;
  }
  pitchCentsOffset() {
    return (this.pressure - this.nominalPressure) * 38;
  }
  amplitudeScale() {
    return clamp(0.55 + 0.45 * this.pressure, 0.2, 1.1);
  }
  chiffScale() {
    return clamp(1.25 - 0.35 * this.pressure, 0.6, 1.4);
  }
  reset() {
    this.pressure = this.nominalPressure;
    this.activePipes = 0;
  }
  snapshot() {
    return {
      pressure: this.pressure,
      nominalPressure: this.nominalPressure,
      targetPressure: this.targetPressure(),
      activePipes: this.activePipes,
      pitchCentsOffset: this.pitchCentsOffset(),
      amplitudeScale: this.amplitudeScale(),
    };
  }
}
export class Tremulant {
  constructor(options = {}) {
    this.rateHz = options.rateHz ?? 5.5;
    this.depth = options.depth ?? 0.35;
    this.enabled = options.enabled ?? false;
    this.phase = options.phase ?? 0;
    this.waveform = options.waveform ?? "sine";
  }
  setRate(rateHz) {
    this.rateHz = clamp(rateHz, 0.5, 12);
  }
  setDepth(depth) {
    this.depth = clamp01(depth);
  }
  valueAt(timeSeconds) {
    if (!this.enabled || this.depth <= 0) {
      return 1;
    }
    const phase = TAU * this.rateHz * timeSeconds + this.phase;
    let wave = Math.sin(phase);
    if (this.waveform === "triangle") {
      wave = (2 / Math.PI) * Math.asin(Math.sin(phase));
    }
    if (this.waveform === "square") {
      wave = Math.sign(Math.sin(phase)) * 0.7;
    }
    return 1 + wave * this.depth * 0.22;
  }
  pitchCentsAt(timeSeconds) {
    if (!this.enabled) {
      return 0;
    }
    const phase = TAU * this.rateHz * timeSeconds + this.phase;
    return Math.sin(phase) * this.depth * 9;
  }
  snapshot() {
    return {
      rateHz: this.rateHz,
      depth: this.depth,
      enabled: this.enabled,
      waveform: this.waveform,
    };
  }
}
export class SwellBox {
  constructor(options = {}) {
    this.openness = clamp01(options.openness ?? 0.75);
    this.target = this.openness;
    this.speed = options.speed ?? 1.8;
  }
  setOpenness(value) {
    this.target = clamp01(value);
  }
  setImmediate(value) {
    this.openness = clamp01(value);
    this.target = this.openness;
  }
  advance(dtSeconds) {
    const k = 1 - Math.exp(-this.speed * Math.max(dtSeconds, 0));
    this.openness += (this.target - this.openness) * k;
    return this.openness;
  }
  gain() {
    return 0.18 + 0.82 * Math.pow(this.openness, 1.6);
  }
  cutoffHz() {
    return 700 + 8200 * Math.pow(this.openness, 1.35);
  }
  brightnessScale() {
    return 0.35 + 0.65 * this.openness;
  }
  snapshot() {
    return {
      openness: this.openness,
      target: this.target,
      gain: this.gain(),
      cutoffHz: this.cutoffHz(),
    };
  }
}
export function chiffEnvelope(time, chiffSeconds) {
  if (time < 0 || chiffSeconds <= 0) {
    return 0;
  }
  const attack = Math.min(0.008, chiffSeconds * 0.25);
  if (time < attack) {
    return time / attack;
  }
  const decayTime = time - attack;
  return Math.exp(-decayTime / Math.max(chiffSeconds, 0.005));
}
export function pipeAttackEnvelope(time, attackSeconds, chiffAmount) {
  if (time < 0) {
    return 0;
  }
  const attack = Math.max(attackSeconds, 0.002);
  const base = 1 - Math.exp(-time / (attack * 0.45));
  const overshoot = chiffAmount * 0.18 * Math.exp(-time / (attack * 1.8));
  return clamp(base + overshoot * base, 0, 1.15);
}
export function pipeReleaseEnvelope(timeSinceRelease, releaseSeconds) {
  if (timeSinceRelease < 0) {
    return 1;
  }
  const release = Math.max(releaseSeconds, 0.01);
  return Math.exp(-timeSinceRelease / (release * 0.38));
}
export function buildHarmonicTable(stop, fundamentalFreq, sampleRate, options = {}) {
  const resolved = typeof stop === "string" ? getStop(stop) : stop;
  const maxHarmonic = options.maxHarmonic ?? 40;
  const nyquist = sampleRate * 0.48;
  const rows = [];
  let total = 0;
  for (let h = 1; h <= maxHarmonic; h += 1) {
    const freq = fundamentalFreq * h;
    if (freq >= nyquist) {
      break;
    }
    let amp = harmonicAmplitude(resolved, h);
    if (options.brightnessScale !== undefined) {
      amp *= Math.pow(options.brightnessScale, Math.log2(h));
    }
    if (amp < 0.0004) {
      continue;
    }
    const phase = options.randomPhase ? seededRngFor(resolved.id + ":" + h).next() * TAU : 0;
    rows.push({
      harmonic: h,
      freq,
      amplitude: amp,
      phase,
    });
    total += amp;
  }
  if (total > 0) {
    for (const row of rows) {
      row.amplitude /= total;
    }
  }
  return rows;
}
export class PipeVoice {
  constructor(options = {}) {
    this.stop = typeof options.stop === "string" ? getStop(options.stop) : options.stop;
    this.midi = options.midi ?? 60;
    this.baseFreq = options.baseFreq ?? 261.625565;
    this.sampleRate = options.sampleRate ?? 44100;
    this.velocity = clamp01(options.velocity ?? 0.85);
    this.detuneCents = options.detuneCents ?? 0;
    this.seed = options.seed ?? 1;
    this.wind = options.wind ?? null;
    this.tremulant = options.tremulant ?? null;
    this.swell = options.swell ?? null;
    this.chiffScale = options.chiffScale ?? 1;
    this.releaseSeconds = options.releaseSeconds ?? 0.18;
  }
  fundamentalFreq() {
    const stopFreq = stopFundamentalFreq(this.baseFreq, this.stop);
    const detune = Math.pow(2, this.detuneCents / 1200);
    return stopFreq * detune;
  }
  rankFrequencies() {
    const ratios = mixtureRankRatios(this.stop, this.midi);
    const base = this.baseFreq * Math.pow(2, this.detuneCents / 1200);
    if (this.stop.family === "mixture" || this.stop.id === "cornet-v") {
      return ratios.map((ratio) => base * ratio);
    }
    return [this.fundamentalFreq()];
  }
  render(durationSeconds, options = {}) {
    const sampleRate = this.sampleRate;
    const gateSeconds = options.gateSeconds ?? durationSeconds;
    const totalSamples = secondsToSamples(durationSeconds, sampleRate);
    const out = new Float32Array(totalSamples);
    const ranks = this.rankFrequencies();
    const rankGain = 1 / Math.sqrt(ranks.length);
    for (const rankFreq of ranks) {
      this.renderRankInto(out, rankFreq, gateSeconds, rankGain, options);
    }
    if (options.chiff !== false) {
      this.renderChiffInto(out, gateSeconds, options);
    }
    if (options.keyNoise) {
      this.renderKeyNoiseInto(out, gateSeconds, options);
    }
    return out;
  }
  renderRankInto(out, rankFreq, gateSeconds, rankGain, options) {
    const sampleRate = this.sampleRate;
    const brightnessScale = this.swell ? this.swell.brightnessScale() : 1;
    const table = buildHarmonicTable(this.stop, rankFreq, sampleRate, {
      brightnessScale,
      randomPhase: options.randomPhase ?? false,
      maxHarmonic: options.maxHarmonic ?? 40,
    });
    const phases = new Float64Array(table.length);
    for (let i = 0; i < table.length; i += 1) {
      phases[i] = table[i].phase;
    }
    const attack = this.stop.attackSeconds * (1.25 - this.velocity * 0.45);
    const celesteBeat = this.stop.id === "celeste-8" ? 1.6 : 0;
    for (let n = 0; n < out.length; n += 1) {
      const time = n / sampleRate;
      let env = pipeAttackEnvelope(time, attack, this.stop.chiffAmount);
      if (time > gateSeconds) {
        env *= pipeReleaseEnvelope(time - gateSeconds, this.releaseSeconds);
      }
      if (env < 0.00005 && time > gateSeconds + this.releaseSeconds) {
        break;
      }
      let windGain = 1;
      let pitchRatio = 1;
      if (this.wind) {
        windGain = this.wind.amplitudeScale();
        pitchRatio *= Math.pow(2, this.wind.pitchCentsOffset() / 1200);
      }
      if (this.tremulant) {
        windGain *= this.tremulant.valueAt(time);
        pitchRatio *= Math.pow(2, this.tremulant.pitchCentsAt(time) / 1200);
      }
      let sample = 0;
      for (let i = 0; i < table.length; i += 1) {
        const row = table[i];
        phases[i] += (TAU * row.freq * pitchRatio) / sampleRate;
        if (phases[i] > TAU * 1024) {
          phases[i] %= TAU;
        }
        let harmonicEnv = 1;
        if (time < attack * 2.5) {
          const settle = clamp01(time / (attack * 2.5));
          harmonicEnv = 0.55 + 0.45 * settle * Math.min(1, 4 / row.harmonic + 0.35);
        }
        sample += Math.sin(phases[i]) * row.amplitude * harmonicEnv;
      }
      if (celesteBeat > 0) {
        const beatPhase = TAU * (rankFreq + celesteBeat) * time;
        sample += Math.sin(beatPhase) * 0.22;
        sample *= 0.82;
      }
      const swellGain = this.swell ? this.swell.gain() : 1;
      out[n] += sample * env * windGain * swellGain * rankGain;
    }
  }
  renderChiffInto(out, gateSeconds, options) {
    const sampleRate = this.sampleRate;
    const amount = this.stop.chiffAmount * this.chiffScale * (options.chiffAmount ?? 1);
    if (amount <= 0) {
      return;
    }
    const rng = makeRng((this.seed * 2654435761 + this.midi * 97) >>> 0);
    const chiffSeconds = 0.055 + this.stop.attackSeconds * 0.9;
    const chiffSamples = Math.min(out.length, secondsToSamples(chiffSeconds * 3, sampleRate));
    const bandpass = new Biquad(sampleRate).bandpass(clamp(this.fundamentalFreq() * 4, 500, 6500), 0.9);
    const lowpass = new OnePoleLowpass(sampleRate, 7200);
    let prevNoise = 0;
    for (let n = 0; n < chiffSamples; n += 1) {
      const time = n / sampleRate;
      const env = chiffEnvelope(time, chiffSeconds);
      const noise = rng.next() * 2 - 1;
      const differentiated = noise - prevNoise * 0.72;
      prevNoise = noise;
      const filtered = lowpass.process(bandpass.process(differentiated));
      const windScale = this.wind ? this.wind.chiffScale() : 1;
      out[n] += filtered * env * amount * windScale * this.velocity * 0.55;
    }
    const releaseStart = secondsToSamples(gateSeconds, sampleRate);
    const releaseSamples = Math.min(out.length - releaseStart, secondsToSamples(0.05, sampleRate));
    if (releaseStart > 0 && releaseSamples > 0) {
      const releaseBand = new Biquad(sampleRate).bandpass(2400, 0.8);
      for (let i = 0; i < releaseSamples; i += 1) {
        const time = i / sampleRate;
        const env = Math.exp(-time / 0.016);
        const noise = rng.next() * 2 - 1;
        out[releaseStart + i] += releaseBand.process(noise) * env * amount * 0.16;
      }
    }
  }
  renderKeyNoiseInto(out, gateSeconds, options) {
    const sampleRate = this.sampleRate;
    const rng = makeRng((this.seed * 97 + 12345) >>> 0);
    const clickSamples = Math.min(out.length, secondsToSamples(0.018, sampleRate));
    const lowpass = new OnePoleLowpass(sampleRate, 1800);
    for (let n = 0; n < clickSamples; n += 1) {
      const time = n / sampleRate;
      const env = Math.exp(-time / 0.005);
      out[n] += lowpass.process(rng.next() * 2 - 1) * env * 0.08 * (options.keyNoiseAmount ?? 1);
    }
    const releaseStart = secondsToSamples(gateSeconds, sampleRate);
    const releaseSamples = Math.min(out.length - releaseStart, clickSamples);
    for (let i = 0; i < releaseSamples; i += 1) {
      const time = i / sampleRate;
      const env = Math.exp(-time / 0.006);
      out[releaseStart + i] += lowpass.process(rng.next() * 2 - 1) * env * 0.05;
    }
  }
}
export function renderPipeNote(options) {
  const voice = new PipeVoice(options);
  const duration = options.durationSeconds ?? 1;
  const gate = options.gateSeconds ?? Math.max(duration - 0.2, duration * 0.8);
  const buffer = voice.render(duration, {
    gateSeconds: gate,
    chiff: options.chiff,
    keyNoise: options.keyNoise,
    maxHarmonic: options.maxHarmonic,
  });
  const gain = (options.gain ?? 1) * voice.stop.gain * (0.35 + 0.65 * voice.velocity);
  for (let i = 0; i < buffer.length; i += 1) {
    buffer[i] *= gain;
  }
  return buffer;
}
export function drawbarHarmonicRatios() {
  return [0.5, 1.5, 1, 2, 3, 4, 5, 6, 8];
}
export function drawbarLabels() {
  return ["16", "5 1/3", "8", "4", "2 2/3", "2", "1 3/5", "1 1/3", "1"];
}
export function validateDrawbars(drawbars) {
  if (!Array.isArray(drawbars) || drawbars.length !== 9) {
    throw new Error("drawbars must be an array of 9 values");
  }
  return drawbars.map((value) => clamp(Math.round(value), 0, 8));
}
export function drawbarGain(value) {
  const clamped = clamp(value, 0, 8);
  if (clamped <= 0) {
    return 0;
  }
  return Math.pow(clamped / 8, 1.35);
}
export function renderDrawbarNote(options) {
  const sampleRate = options.sampleRate ?? 44100;
  const duration = options.durationSeconds ?? 1;
  const gate = options.gateSeconds ?? Math.max(duration - 0.15, duration * 0.85);
  const drawbars = validateDrawbars(options.drawbars ?? [8, 8, 8, 0, 0, 0, 0, 0, 0]);
  const ratios = drawbarHarmonicRatios();
  const baseFreq = options.baseFreq ?? 261.625565;
  const velocity = clamp01(options.velocity ?? 0.85);
  const totalSamples = secondsToSamples(duration, sampleRate);
  const out = new Float32Array(totalSamples);
  const phases = new Float64Array(9);
  const percussion = options.percussion ?? null;
  const leakage = options.leakage ?? 0.012;
  const rng = makeRng(options.seed ?? 7);
  let activeGainSum = 0;
  for (const value of drawbars) {
    activeGainSum += drawbarGain(value);
  }
  const normalization = activeGainSum > 0 ? 1 / Math.sqrt(activeGainSum) : 0;
  for (let n = 0; n < totalSamples; n += 1) {
    const time = n / sampleRate;
    let env = 1 - Math.exp(-time / 0.004);
    if (time > gate) {
      env *= Math.exp(-(time - gate) / 0.045);
    }
    let sample = 0;
    for (let i = 0; i < 9; i += 1) {
      const freq = baseFreq * ratios[i];
      if (freq >= sampleRate * 0.48) {
        continue;
      }
      phases[i] += (TAU * freq) / sampleRate;
      const gain = drawbarGain(drawbars[i]);
      sample += Math.sin(phases[i]) * gain;
      if (leakage > 0 && gain === 0) {
        sample += Math.sin(phases[i] * 1.001) * leakage;
      }
    }
    if (percussion && time < 1.2) {
      const harmonicIndex = percussion.harmonic === "third" ? 4 : 3;
      const freq = baseFreq * ratios[harmonicIndex];
      const decay = percussion.decay === "slow" ? 0.55 : 0.22;
      const level = percussion.volume === "soft" ? 0.35 : 0.7;
      sample += Math.sin(TAU * freq * time) * level * Math.exp(-time / decay);
    }
    if (options.keyClick) {
      if (time < 0.02) {
        sample += (rng.next() * 2 - 1) * 0.06 * Math.exp(-time / 0.004);
      }
    }
    out[n] = sample * env * normalization * (0.3 + 0.7 * velocity) * (options.gain ?? 0.8);
  }
  return out;
}
export function pipeLengthMeters(freq, options = {}) {
  const speedOfSound = options.speedOfSound ?? 343;
  const endCorrection = options.endCorrection ?? 0.61;
  const radius = options.radiusMeters ?? 0.03;
  const stopped = options.stopped ?? false;
  const wavelengthFactor = stopped ? 4 : 2;
  return speedOfSound / (wavelengthFactor * freq) - endCorrection * radius;
}
export function pipeDiameterMeters(freq, family = "principal") {
  const base = 0.155 * Math.pow(261.63 / Math.max(freq, 1), 0.72);
  if (family === "flute") {
    return base * 1.35;
  }
  if (family === "string") {
    return base * 0.62;
  }
  if (family === "reed") {
    return base * 0.8;
  }
  return base;
}
export function estimatePipeSpec(midi, stop, baseFreq) {
  const resolved = typeof stop === "string" ? getStop(stop) : stop;
  const freq = stopFundamentalFreq(baseFreq, resolved);
  const stopped = resolved.family === "flute" && resolved.oddHarmonicEmphasis > 0.7;
  return {
    midi,
    stopId: resolved.id,
    family: resolved.family,
    freq,
    lengthMeters: pipeLengthMeters(freq, { stopped }),
    diameterMeters: pipeDiameterMeters(freq, resolved.family),
    stopped,
    mouthWidthMeters: pipeDiameterMeters(freq, resolved.family) * 0.78,
  };
}
