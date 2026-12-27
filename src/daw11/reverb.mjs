import { OverlapAddConvolver, convolveFFT } from "./fft.mjs";
import {
  OnePoleLowpass,
  SeededRandom,
  assertBuffer,
  bufferFromChannels,
  bufferPeak,
  clamp,
  clamp01,
  createBuffer,
  dbToGain,
  gainToDb,
  mixInto,
  rmsOf,
} from "./util.mjs";
export const HALL_PRESETS = {
  smallRoom: { rt60: 0.7, preDelayMs: 8, brightness: 0.45, diffusion: 0.55, earlyGain: 0.5, sizeMeters: 8 },
  chamber: { rt60: 1.4, preDelayMs: 14, brightness: 0.52, diffusion: 0.68, earlyGain: 0.42, sizeMeters: 14 },
  recitalHall: { rt60: 2.1, preDelayMs: 22, brightness: 0.58, diffusion: 0.78, earlyGain: 0.36, sizeMeters: 24 },
  concertHall: { rt60: 2.8, preDelayMs: 32, brightness: 0.62, diffusion: 0.86, earlyGain: 0.3, sizeMeters: 36 },
  cathedral: { rt60: 5.2, preDelayMs: 48, brightness: 0.5, diffusion: 0.92, earlyGain: 0.22, sizeMeters: 62 },
  plate: { rt60: 1.8, preDelayMs: 4, brightness: 0.82, diffusion: 0.96, earlyGain: 0.12, sizeMeters: 4 },
  forest: { rt60: 1.1, preDelayMs: 38, brightness: 0.38, diffusion: 0.42, earlyGain: 0.62, sizeMeters: 48 },
};
export function hallPresetNames() {
  return Object.keys(HALL_PRESETS);
}
export function earlyReflectionPattern(sizeMeters = 24, sampleRate = 44100) {
  const speedOfSound = 343;
  const walls = [
    { name: "floor", distance: 2.2, gain: 0.42, pan: 0 },
    { name: "ceiling", distance: 7.5, gain: 0.3, pan: 0.08 },
    { name: "leftWall", distance: sizeMeters * 0.42, gain: 0.34, pan: -0.75 },
    { name: "rightWall", distance: sizeMeters * 0.47, gain: 0.32, pan: 0.75 },
    { name: "backWall", distance: sizeMeters * 0.9, gain: 0.24, pan: 0.12 },
    { name: "balcony", distance: sizeMeters * 0.68, gain: 0.18, pan: -0.25 },
    { name: "stageShell", distance: 5.4, gain: 0.36, pan: -0.1 },
    { name: "sideGallery", distance: sizeMeters * 0.58, gain: 0.16, pan: 0.45 },
  ];
  return walls.map((wall) => ({
    ...wall,
    delaySec: wall.distance / speedOfSound,
    delaySamples: Math.round((wall.distance / speedOfSound) * sampleRate),
  })).sort((a, b) => a.delaySec - b.delaySec);
}
export function generateHallIR(options = {}) {
  const sampleRate = options.sampleRate || 44100;
  const preset = options.preset ? HALL_PRESETS[options.preset] : null;
  if (options.preset && !preset) {
    throw new RangeError("unknown hall preset: " + options.preset);
  }
  const rt60 = clamp(options.rt60 ?? preset?.rt60 ?? 2.4, 0.1, 12);
  const durationSec = options.durationSec ?? Math.min(8, rt60 * 1.15);
  const preDelayMs = options.preDelayMs ?? preset?.preDelayMs ?? 24;
  const brightness = clamp01(options.brightness ?? preset?.brightness ?? 0.58);
  const diffusion = clamp01(options.diffusion ?? preset?.diffusion ?? 0.8);
  const earlyGain = clamp01(options.earlyGain ?? preset?.earlyGain ?? 0.32);
  const sizeMeters = options.sizeMeters ?? preset?.sizeMeters ?? 28;
  const stereo = options.stereo !== false;
  const seed = options.seed ?? 918273;
  const length = Math.max(16, Math.round(durationSec * sampleRate));
  const preDelaySamples = Math.round((preDelayMs / 1000) * sampleRate);
  const channelCount = stereo ? 2 : 1;
  const channels = [];
  for (let c = 0; c < channelCount; c++) {
    const rng = new SeededRandom(seed + c * 100003);
    const channel = new Float32Array(length);
    const pinkState = rng.pinkNoiseState();
    const lowpass = new OnePoleLowpass(sampleRate, 900 + brightness * 9000);
    const highpassState = { prevInput: 0, prevOutput: 0 };
    const decayRate = -6.907755 / rt60;
    const buildUpSec = 0.035 + diffusion * 0.09;
    for (let i = preDelaySamples; i < length; i++) {
      const time = (i - preDelaySamples) / sampleRate;
      const envelope = Math.exp(decayRate * time);
      const buildUp = 1 - Math.exp(-time / buildUpSec);
      const white = rng.float(-1, 1);
      const pink = rng.pink(pinkState) * 2.4;
      const mixedNoise = white * (0.35 + brightness * 0.65) + pink * (0.65 - brightness * 0.3);
      const densityGate = diffusion > 0.75 || rng.nextFloat() < 0.25 + diffusion * 0.75 ? 1 : 0.15;
      let sample = mixedNoise * envelope * buildUp * densityGate;
      sample = lowpass.process(sample);
      const hpAlpha = 0.995;
      const hpOut = hpAlpha * (highpassState.prevOutput + sample - highpassState.prevInput);
      highpassState.prevInput = sample;
      highpassState.prevOutput = hpOut;
      channel[i] = hpOut;
    }
    const reflections = earlyReflectionPattern(sizeMeters, sampleRate);
    for (const reflection of reflections) {
      const index = preDelaySamples + reflection.delaySamples;
      if (index >= length) {
        continue;
      }
      const panGain = c === 0 ? 1 - Math.max(0, reflection.pan) * 0.55 : 1 + Math.min(0, reflection.pan) * 0.55;
      const sign = rng.nextFloat() > 0.5 ? 1 : -1;
      channel[index] += sign * reflection.gain * earlyGain * panGain;
      const smear = Math.round(sampleRate * 0.0018);
      for (let j = 1; j <= smear && index + j < length; j++) {
        channel[index + j] += sign * reflection.gain * earlyGain * panGain * 0.35 * Math.exp(-j / Math.max(1, smear * 0.4)) * rng.float(-1, 1);
      }
    }
    channels.push(channel);
  }
  const buffer = bufferFromChannels(sampleRate, channels);
  normalizeIrEnergy(buffer, options.targetRms ?? 0.055);
  buffer.rt60 = rt60;
  buffer.preDelayMs = preDelayMs;
  buffer.brightness = brightness;
  buffer.diffusion = diffusion;
  return buffer;
}
export function normalizeIrEnergy(buffer, targetRms = 0.055) {
  let sum = 0;
  let count = 0;
  for (const channel of buffer.channels) {
    for (let i = 0; i < channel.length; i++) {
      sum += channel[i] * channel[i];
      count++;
    }
  }
  const rms = Math.sqrt(sum / Math.max(1, count));
  if (rms <= 0) {
    return buffer;
  }
  const gain = targetRms / rms;
  const peakAfter = bufferPeak(buffer) * gain;
  const finalGain = peakAfter > 0.92 ? gain * (0.92 / peakAfter) : gain;
  for (const channel of buffer.channels) {
    for (let i = 0; i < channel.length; i++) {
      channel[i] *= finalGain;
    }
  }
  return buffer;
}
export function schroederDecayCurve(samples, sampleRate) {
  const energy = new Float64Array(samples.length);
  let cumulative = 0;
  for (let i = samples.length - 1; i >= 0; i--) {
    cumulative += samples[i] * samples[i];
    energy[i] = cumulative;
  }
  const total = energy[0] || 1e-12;
  const curve = [];
  const step = Math.max(1, Math.floor(sampleRate / 100));
  for (let i = 0; i < samples.length; i += step) {
    curve.push({ time: i / sampleRate, db: 10 * Math.log10(Math.max(energy[i], 1e-12) / total) });
  }
  return curve;
}
export function estimateRt60FromIR(buffer) {
  assertBuffer(buffer);
  const mono = mixDownToMono(buffer);
  const curve = schroederDecayCurve(mono, buffer.sampleRate);
  const pointAt = (targetDb) => {
    for (let i = 1; i < curve.length; i++) {
      if (curve[i].db <= targetDb) {
        const prev = curve[i - 1];
        const current = curve[i];
        const denom = current.db - prev.db;
        const t = denom === 0 ? 0 : clamp((targetDb - prev.db) / denom, 0, 1);
        return prev.time + (current.time - prev.time) * t;
      }
    }
    return null;
  };
  const t5 = pointAt(-5);
  const t35 = pointAt(-35);
  const t25 = pointAt(-25);
  const t10 = pointAt(-10);
  let rt60 = null;
  let method = "none";
  if (t5 !== null && t35 !== null && t35 > t5) {
    rt60 = ((t35 - t5) * 60) / 30;
    method = "T30";
  } else if (t5 !== null && t25 !== null && t25 > t5) {
    rt60 = ((t25 - t5) * 60) / 20;
    method = "T20";
  } else if (t10 !== null) {
    rt60 = t10 * 6;
    method = "EDT";
  }
  return { rt60, method, curve, earlyDecayTime: t10 === null ? null : t10 * 6 };
}
export function mixDownToMono(buffer) {
  const out = new Float32Array(buffer.length);
  for (const channel of buffer.channels) {
    for (let i = 0; i < buffer.length; i++) {
      out[i] += channel[i] / buffer.channels.length;
    }
  }
  return out;
}
export class ConvolutionReverb {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 44100;
    this.wet = clamp01(options.wet ?? 0.32);
    this.dry = clamp01(options.dry ?? 0.88);
    this.preDelayMs = options.preDelayMs ?? 0;
    this.lowCutHz = options.lowCutHz ?? 90;
    this.highCutHz = options.highCutHz ?? 12000;
    this.ir = options.ir || generateHallIR({ sampleRate: this.sampleRate, ...options });
    this.prepareConvolvers();
  }
  prepareConvolvers() {
    this.convolvers = this.ir.channels.map((channel) => new OverlapAddConvolver(channel, 4096));
  }
  setIR(ir) {
    assertBuffer(ir);
    if (ir.sampleRate !== this.sampleRate) {
      throw new RangeError("IR sample rate must match reverb sample rate");
    }
    this.ir = ir;
    this.prepareConvolvers();
    return this;
  }
  setPreset(presetName, overrides = {}) {
    this.ir = generateHallIR({ sampleRate: this.sampleRate, preset: presetName, ...overrides });
    this.prepareConvolvers();
    return this;
  }
  processBuffer(buffer, options = {}) {
    assertBuffer(buffer);
    if (buffer.sampleRate !== this.sampleRate) {
      throw new RangeError("buffer sample rate must match reverb sample rate");
    }
    const wetGain = options.wet ?? this.wet;
    const dryGain = options.dry ?? this.dry;
    const preDelaySamples = Math.round(((options.preDelayMs ?? this.preDelayMs) / 1000) * this.sampleRate);
    const outLength = buffer.length + this.ir.length + preDelaySamples;
    const out = createBuffer(this.sampleRate, outLength / this.sampleRate, 2);
    const dryTrimmed = trimOrPad(buffer, outLength);
    mixInto(out, dryTrimmed, 0, dryGain);
    this.prepareConvolvers();
    for (let c = 0; c < 2; c++) {
      const source = buffer.channels[Math.min(c, buffer.channels.length - 1)];
      const filtered = this.filterWetInput(source);
      const convolver = this.convolvers[Math.min(c, this.convolvers.length - 1)];
      const wetSignal = convolver.processBlock(filtered);
      const tail = convolver.flush();
      const destination = out.channels[c];
      for (let i = 0; i < wetSignal.length; i++) {
        const index = i + preDelaySamples;
        if (index < destination.length) {
          destination[index] += wetSignal[i] * wetGain;
        }
      }
      for (let i = 0; i < tail.length; i++) {
        const index = wetSignal.length + i + preDelaySamples;
        if (index < destination.length) {
          destination[index] += tail[i] * wetGain;
        }
      }
    }
    if (options.trimToInput) {
      return trimOrPad(out, buffer.length);
    }
    if (options.maxDurationSec) {
      return trimOrPad(out, Math.round(options.maxDurationSec * this.sampleRate));
    }
    return out;
  }
  filterWetInput(samples) {
    const lowpass = new OnePoleLowpass(this.sampleRate, this.highCutHz);
    const out = new Float32Array(samples.length);
    let prevInput = 0;
    let prevOutput = 0;
    const rc = 1 / (2 * Math.PI * this.lowCutHz);
    const dt = 1 / this.sampleRate;
    const alpha = rc / (rc + dt);
    for (let i = 0; i < samples.length; i++) {
      const lowPassed = lowpass.process(samples[i]);
      const highPassed = alpha * (prevOutput + lowPassed - prevInput);
      prevInput = lowPassed;
      prevOutput = highPassed;
      out[i] = highPassed;
    }
    return out;
  }
  describe() {
    return {
      sampleRate: this.sampleRate,
      wet: this.wet,
      dry: this.dry,
      irDurationSec: this.ir.duration,
      irPeak: bufferPeak(this.ir),
      irRms: rmsOf(this.ir.channels[0]),
      estimatedRt60: estimateRt60FromIR(this.ir).rt60,
    };
  }
}
export function trimOrPad(buffer, length) {
  const channels = [];
  const channelCount = Math.max(2, buffer.channels.length);
  for (let c = 0; c < channelCount; c++) {
    const source = buffer.channels[Math.min(c, buffer.channels.length - 1)];
    const out = new Float32Array(length);
    out.set(source.slice(0, Math.min(source.length, length)));
    channels.push(out);
  }
  return bufferFromChannels(buffer.sampleRate, channels.slice(0, buffer.channels.length === 1 ? 1 : 2));
}
export function convolveBufferWithIR(buffer, ir) {
  assertBuffer(buffer);
  assertBuffer(ir);
  const channels = [];
  for (let c = 0; c < buffer.channels.length; c++) {
    const irChannel = ir.channels[Math.min(c, ir.channels.length - 1)];
    channels.push(convolveFFT(buffer.channels[c], irChannel));
  }
  return bufferFromChannels(buffer.sampleRate, channels);
}
export class SchroederReverb {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.wet = clamp01(options.wet ?? 0.25);
    this.dry = clamp01(options.dry ?? 0.9);
    this.roomSize = clamp01(options.roomSize ?? 0.72);
    this.damping = clamp01(options.damping ?? 0.42);
    const scale = sampleRate / 44100;
    const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const allpassTunings = [556, 441, 341, 225];
    this.combsLeft = combTunings.map((size) => new FreeverbComb(Math.round(size * scale), this.roomSize, this.damping));
    this.combsRight = combTunings.map((size) => new FreeverbComb(Math.round((size + 23) * scale), this.roomSize, this.damping));
    this.allpassLeft = allpassTunings.map((size) => new FreeverbAllpass(Math.round(size * scale), 0.5));
    this.allpassRight = allpassTunings.map((size) => new FreeverbAllpass(Math.round((size + 23) * scale), 0.5));
  }
  processPair(left, right) {
    const input = (left + right) * 0.5 * 0.32;
    let wetLeft = 0;
    let wetRight = 0;
    for (const comb of this.combsLeft) {
      wetLeft += comb.process(input);
    }
    for (const comb of this.combsRight) {
      wetRight += comb.process(input);
    }
    for (const allpass of this.allpassLeft) {
      wetLeft = allpass.process(wetLeft);
    }
    for (const allpass of this.allpassRight) {
      wetRight = allpass.process(wetRight);
    }
    return [
      left * this.dry + wetLeft * this.wet,
      right * this.dry + wetRight * this.wet,
    ];
  }
  processBuffer(buffer, options = {}) {
    const savedWet = this.wet;
    const savedDry = this.dry;
    if (options.wet !== undefined) {
      this.wet = options.wet;
    }
    if (options.dry !== undefined) {
      this.dry = options.dry;
    }
    const left = new Float32Array(buffer.length);
    const right = new Float32Array(buffer.length);
    const sourceLeft = buffer.channels[0];
    const sourceRight = buffer.channels[1] || buffer.channels[0];
    for (let i = 0; i < buffer.length; i++) {
      const pair = this.processPair(sourceLeft[i], sourceRight[i]);
      left[i] = pair[0];
      right[i] = pair[1];
    }
    this.wet = savedWet;
    this.dry = savedDry;
    return bufferFromChannels(buffer.sampleRate, [left, right]);
  }
}
export class FreeverbComb {
  constructor(size, roomSize, damping) {
    this.buffer = new Float32Array(Math.max(2, size));
    this.index = 0;
    this.feedback = 0.7 + roomSize * 0.28;
    this.damping = damping;
    this.filterState = 0;
  }
  process(input) {
    const output = this.buffer[this.index];
    this.filterState = output * (1 - this.damping) + this.filterState * this.damping;
    this.buffer[this.index] = input + this.filterState * this.feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return output;
  }
}
export class FreeverbAllpass {
  constructor(size, feedback) {
    this.buffer = new Float32Array(Math.max(2, size));
    this.index = 0;
    this.feedback = feedback;
  }
  process(input) {
    const buffered = this.buffer[this.index];
    const output = -input + buffered;
    this.buffer[this.index] = input + buffered * this.feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return output;
  }
}
export function applyHallReverb(buffer, options = {}) {
  const reverb = new ConvolutionReverb({ sampleRate: buffer.sampleRate, ...options });
  return reverb.processBuffer(buffer, options);
}
export function wetDryMix(dryBuffer, wetBuffer, wetAmount) {
  const length = Math.max(dryBuffer.length, wetBuffer.length);
  const out = createBuffer(dryBuffer.sampleRate, length / dryBuffer.sampleRate, 2);
  mixInto(out, trimOrPad(dryBuffer, length), 0, 1 - clamp01(wetAmount) * 0.35);
  mixInto(out, trimOrPad(wetBuffer, length), 0, clamp01(wetAmount));
  return out;
}
export function irStatistics(buffer) {
  const estimate = estimateRt60FromIR(buffer);
  return {
    durationSec: buffer.duration,
    peak: bufferPeak(buffer),
    peakDb: gainToDb(bufferPeak(buffer)),
    rms: rmsOf(buffer.channels[0]),
    estimatedRt60: estimate.rt60,
    method: estimate.method,
    earlyDecayTime: estimate.earlyDecayTime,
    clarityDb: clarityIndex(buffer),
  };
}
export function clarityIndex(buffer, splitMs = 80) {
  const split = Math.round((splitMs / 1000) * buffer.sampleRate);
  let early = 0;
  let late = 0;
  for (const channel of buffer.channels) {
    for (let i = 0; i < channel.length; i++) {
      const energy = channel[i] * channel[i];
      if (i < split) {
        early += energy;
      } else {
        late += energy;
      }
    }
  }
  if (late <= 0) {
    return Infinity;
  }
  return 10 * Math.log10(Math.max(early, 1e-12) / late);
}
export function stereoIrCorrelation(buffer) {
  if (buffer.channels.length < 2) {
    return 1;
  }
  const left = buffer.channels[0];
  const right = buffer.channels[1];
  let cross = 0;
  let leftEnergy = 0;
  let rightEnergy = 0;
  for (let i = 0; i < buffer.length; i++) {
    cross += left[i] * right[i];
    leftEnergy += left[i] * left[i];
    rightEnergy += right[i] * right[i];
  }
  return cross / Math.max(1e-12, Math.sqrt(leftEnergy * rightEnergy));
}
export { dbToGain };
