import { Biquad } from './formant.mjs';
import { convolveFft, nextPowerOfTwo } from './fft.mjs';
import { SeededRandom, clamp, clamp01, peakOf, rmsOf } from './util.mjs';
export const HALL_TYPES = {
  cathedral: { duration: 4.8, decay: 3.4, predelayMs: 38, dampingHz: 4200, earlyLevel: 0.32, wet: 0.42, size: 1.35 },
  concertHall: { duration: 3.2, decay: 2.7, predelayMs: 24, dampingHz: 6200, earlyLevel: 0.45, wet: 0.34, size: 1 },
  chamber: { duration: 1.7, decay: 2.1, predelayMs: 13, dampingHz: 7800, earlyLevel: 0.58, wet: 0.26, size: 0.62 },
  chapel: { duration: 2.6, decay: 2.9, predelayMs: 21, dampingHz: 5400, earlyLevel: 0.4, wet: 0.36, size: 0.85 },
  plate: { duration: 2.2, decay: 2.4, predelayMs: 8, dampingHz: 9000, earlyLevel: 0.18, wet: 0.3, size: 0.7 },
  room: { duration: 0.9, decay: 1.8, predelayMs: 6, dampingHz: 8500, earlyLevel: 0.72, wet: 0.2, size: 0.4 },
};
export function hallPreset(name) {
  const found = HALL_TYPES[name];
  if (!found) throw new Error('unknown hall type: ' + name);
  return { ...found };
}
export function earlyReflectionPattern(options = {}) {
  const size = options.size ?? 1;
  const random = new SeededRandom(options.seed ?? 17);
  const reflections = [];
  const count = options.count ?? 14;
  for (let i = 0; i < count; i++) {
    const distance = (4 + i * 2.7 + random.range(-0.8, 1.4)) * size;
    const delayMs = (distance / 343) * 1000;
    const gain = (options.earlyLevel ?? 0.45) * Math.pow(0.82, i) * random.range(0.72, 1.08);
    reflections.push({
      delayMs,
      gain,
      pan: random.range(-0.85, 0.85),
      dampingHz: 8500 * Math.pow(0.9, i),
    });
  }
  return reflections.sort((a, b) => a.delayMs - b.delayMs);
}
export function generateHallIR(options = {}) {
  const preset = options.hall ? hallPreset(options.hall) : {};
  const sampleRate = options.sampleRate ?? 44100;
  const duration = options.duration ?? preset.duration ?? 3;
  const decay = options.decay ?? preset.decay ?? 2.6;
  const predelayMs = options.predelayMs ?? preset.predelayMs ?? 20;
  const dampingHz = options.dampingHz ?? preset.dampingHz ?? 6000;
  const size = options.size ?? preset.size ?? 1;
  const stereo = options.stereo ?? true;
  const channelCount = stereo ? 2 : 1;
  const length = Math.round(duration * sampleRate);
  const predelaySamples = Math.round((predelayMs / 1000) * sampleRate);
  const channels = [];
  for (let channelIndex = 0; channelIndex < channelCount; channelIndex++) {
    const random = new SeededRandom((options.seed ?? 23) + channelIndex * 1009);
    const ir = new Float32Array(length);
    const lowpass = new Biquad(sampleRate).setLowpass(dampingHz, 0.55);
    const highpass = new Biquad(sampleRate).setHighpass(95, 0.6);
    let diffuseState = 0;
    for (let i = predelaySamples; i < length; i++) {
      const t = (i - predelaySamples) / sampleRate;
      const envelope = Math.exp((-decay * 2.2 * t) / Math.max(0.2, duration)) * Math.exp(-t * 0.35);
      const densityBuild = clamp01(t / (0.09 * size + 0.02));
      const white = random.next() * 2 - 1;
      diffuseState = diffuseState * 0.32 + white * 0.68;
      const source = diffuseState * densityBuild + white * (1 - densityBuild) * 0.35;
      ir[i] = highpass.process(lowpass.process(source)) * envelope;
    }
    const reflections = earlyReflectionPattern({
      size,
      seed: (options.seed ?? 23) + 55,
      earlyLevel: options.earlyLevel ?? preset.earlyLevel ?? 0.45,
    });
    for (const reflection of reflections) {
      const index = predelaySamples + Math.round((reflection.delayMs / 1000) * sampleRate);
      if (index >= length) continue;
      const panGain = channelCount === 1 ? 1 : channelIndex === 0 ? 1 - Math.max(0, reflection.pan) * 0.55 : 1 + Math.min(0, reflection.pan) * 0.55;
      ir[index] += reflection.gain * panGain * 0.6;
      if (index + 1 < length) ir[index + 1] -= reflection.gain * panGain * 0.22;
    }
    const peak = peakOf(ir);
    if (peak > 0) {
      const scale = 0.72 / peak;
      for (let i = 0; i < length; i++) ir[i] *= scale;
    }
    channels.push(ir);
  }
  return { sampleRate, channels, duration, decay, predelayMs, dampingHz };
}
export function estimateRt60(irChannel, sampleRate) {
  const window = Math.max(64, Math.round(sampleRate * 0.02));
  const energies = [];
  for (let start = 0; start + window <= irChannel.length; start += window) {
    energies.push({ t: start / sampleRate, rms: rmsOf(irChannel, start, start + window) });
  }
  if (energies.length < 4) return 0;
  const reference = Math.max(...energies.map((e) => e.rms));
  if (reference <= 0) return 0;
  const points = energies
    .map((e) => ({ t: e.t, db: 20 * Math.log10(Math.max(1e-9, e.rms / reference)) }))
    .filter((e) => e.db <= -5 && e.db >= -35);
  if (points.length < 2) return energies[energies.length - 1].t;
  const first = points[0];
  const last = points[points.length - 1];
  const slope = (last.db - first.db) / Math.max(0.001, last.t - first.t);
  if (slope >= 0) return 0;
  return clamp(-60 / slope, 0, 12);
}
export function convolveOverlapAdd(signal, impulse, blockSize = 4096) {
  if (signal.length < 8192 || impulse.length < 256) return convolveFft(signal, impulse);
  const out = new Float32Array(signal.length + impulse.length - 1);
  for (let start = 0; start < signal.length; start += blockSize) {
    const block = signal.slice(start, Math.min(signal.length, start + blockSize));
    const convolved = convolveFft(block, impulse);
    for (let i = 0; i < convolved.length && start + i < out.length; i++) {
      out[start + i] += convolved[i];
    }
  }
  return out;
}
export function applyReverb(buffer, options = {}) {
  const ir = options.ir || generateHallIR({ ...options, sampleRate: buffer.sampleRate });
  if (ir.sampleRate !== buffer.sampleRate) throw new Error('IR sample rate mismatch');
  const wet = clamp01(options.wet ?? 0.34);
  const dry = clamp01(options.dry ?? 1 - wet * 0.45);
  const tail = options.tail ?? true;
  const inputLength = buffer.channels[0]?.length || 0;
  const outputLength = tail ? inputLength + ir.channels[0].length - 1 : inputLength;
  const outChannels = buffer.channels.map((channel, channelIndex) => {
    const irChannel = ir.channels[Math.min(channelIndex, ir.channels.length - 1)];
    const convolved = convolveOverlapAdd(channel, irChannel);
    const out = new Float32Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      const drySample = i < channel.length ? channel[i] * dry : 0;
      const wetSample = i < convolved.length ? convolved[i] * wet * 0.55 : 0;
      out[i] = drySample + wetSample;
    }
    return out;
  });
  return { sampleRate: buffer.sampleRate, channels: outChannels, ir };
}
export class SchroederReverb {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.roomSize = options.roomSize ?? 0.72;
    this.damping = options.damping ?? 0.42;
    this.wet = options.wet ?? 0.3;
    const combBase = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const scale = sampleRate / 44100;
    this.combs = combBase.map((delay) => ({
      buffer: new Float32Array(Math.round(delay * scale)),
      index: 0,
      filterState: 0,
      feedback: 0.72 + this.roomSize * 0.18,
    }));
    const allpassBase = [556, 441, 341, 225];
    this.allpasses = allpassBase.map((delay) => ({
      buffer: new Float32Array(Math.round(delay * scale)),
      index: 0,
      feedback: 0.5,
    }));
  }
  processSample(input) {
    let combSum = 0;
    for (const comb of this.combs) {
      const delayed = comb.buffer[comb.index];
      comb.filterState = delayed * (1 - this.damping) + comb.filterState * this.damping;
      comb.buffer[comb.index] = input + comb.filterState * comb.feedback;
      comb.index = (comb.index + 1) % comb.buffer.length;
      combSum += delayed;
    }
    let sample = combSum / this.combs.length;
    for (const allpass of this.allpasses) {
      const delayed = allpass.buffer[allpass.index];
      const output = -sample + delayed;
      allpass.buffer[allpass.index] = sample + delayed * allpass.feedback;
      allpass.index = (allpass.index + 1) % allpass.buffer.length;
      sample = output;
    }
    return input * (1 - this.wet) + sample * this.wet * 1.6;
  }
  process(signal) {
    const out = new Float32Array(signal.length);
    for (let i = 0; i < signal.length; i++) out[i] = this.processSample(signal[i]);
    return out;
  }
}
export function reverbTailEnergy(ir) {
  return ir.channels.map((channel) => {
    let sum = 0;
    for (let i = 0; i < channel.length; i++) sum += channel[i] * channel[i];
    return sum;
  });
}
export function recommendedWetForTempo(bpm, hallDuration) {
  const beatSec = 60 / bpm;
  const ratio = hallDuration / Math.max(0.2, beatSec * 4);
  return clamp(0.42 - ratio * 0.08, 0.14, 0.46);
}
export function fftSizeForConvolution(signalLength, irLength) {
  return nextPowerOfTwo(signalLength + irLength - 1);
}
