import { clamp, OnePoleLowpass, SeededRandom } from "./util.mjs";
import { convolveFft } from "./fft.mjs";
export const HALL_PRESETS = Object.freeze({
  studio: Object.freeze({ duration: 0.7, decay: 3.2, predelayMs: 8, dampingHz: 5200, wet: 0.14, earlyReflections: 6, width: 0.7 }),
  chamber: Object.freeze({ duration: 1.5, decay: 2.6, predelayMs: 14, dampingHz: 6200, wet: 0.22, earlyReflections: 10, width: 0.85 }),
  concert: Object.freeze({ duration: 2.6, decay: 2.1, predelayMs: 24, dampingHz: 7000, wet: 0.3, earlyReflections: 16, width: 1 }),
  cathedral: Object.freeze({ duration: 4.8, decay: 1.55, predelayMs: 38, dampingHz: 5200, wet: 0.42, earlyReflections: 22, width: 1 }),
  plate: Object.freeze({ duration: 1.9, decay: 2.3, predelayMs: 4, dampingHz: 9000, wet: 0.26, earlyReflections: 4, width: 0.9 }),
});
export function hallPreset(name) {
  const preset = HALL_PRESETS[name];
  if (!preset) throw new RangeError(`unknown hall preset ${name}`);
  return { ...preset };
}
export function generateImpulseResponse({
  sampleRate = 44100,
  duration = 2.2,
  decay = 2.2,
  predelayMs = 20,
  dampingHz = 6500,
  earlyReflections = 14,
  width = 1,
  seed = 23,
  stereo = true,
} = {}) {
  const length = Math.max(16, Math.round(duration * sampleRate));
  const predelay = Math.round((predelayMs / 1000) * sampleRate);
  const channels = stereo ? 2 : 1;
  const output = [];
  for (let channel = 0; channel < channels; channel++) {
    const rng = new SeededRandom(seed + channel * 7919);
    const ir = new Float32Array(length);
    const lowpass = new OnePoleLowpass(sampleRate, dampingHz);
    const lowpass2 = new OnePoleLowpass(sampleRate, dampingHz * 0.72);
    for (let i = predelay; i < length; i++) {
      const t = (i - predelay) / sampleRate;
      const envelope = Math.exp(-decay * t) * Math.min(1, t / 0.035 + 0.12);
      const white = rng.range(-1, 1);
      const filtered = lowpass2.process(lowpass.process(white));
      ir[i] = filtered * envelope;
    }
    const reflectionRng = new SeededRandom(seed * 31 + channel * 101);
    for (let r = 0; r < earlyReflections; r++) {
      const delayMs = 9 + r * reflectionRng.range(4, 11) + channel * reflectionRng.range(0, 3);
      const index = predelay + Math.round((delayMs / 1000) * sampleRate);
      if (index >= length) break;
      const gain = 0.55 * Math.exp(-r * 0.18) * reflectionRng.range(0.55, 1);
      const sign = reflectionRng.next() < 0.28 ? -1 : 1;
      ir[index] += sign * gain;
      if (index + 1 < length) ir[index + 1] += sign * gain * 0.35;
    }
    let energy = 0;
    for (let i = 0; i < length; i++) energy += ir[i] * ir[i];
    const scale = energy > 0 ? 0.42 / Math.sqrt(energy / length) / Math.sqrt(length) * 12 : 1;
    for (let i = 0; i < length; i++) ir[i] *= scale;
    output.push(ir);
  }
  if (stereo && width < 1) {
    const [left, right] = output;
    for (let i = 0; i < length; i++) {
      const mid = (left[i] + right[i]) / 2;
      const side = (left[i] - right[i]) / 2;
      left[i] = mid + side * width;
      right[i] = mid - side * width;
    }
  }
  return stereo ? { left: output[0], right: output[1], sampleRate, duration } : { mono: output[0], sampleRate, duration };
}
export class ConvolutionReverb {
  constructor({ sampleRate = 44100, preset = "concert", wet = null, dry = 1, seed = 23, ...overrides } = {}) {
    const settings = { ...hallPreset(preset), ...overrides };
    this.sampleRate = sampleRate;
    this.preset = preset;
    this.wet = wet === null ? settings.wet : clamp(wet, 0, 1);
    this.dry = dry;
    this.settings = settings;
    this.impulse = generateImpulseResponse({ sampleRate, seed, stereo: true, ...settings });
  }
  processMono(buffer) {
    const wetLeft = convolveFft(buffer, this.impulse.left);
    const wetRight = convolveFft(buffer, this.impulse.right);
    const length = wetLeft.length;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const drySample = i < buffer.length ? buffer[i] * this.dry : 0;
      left[i] = drySample + wetLeft[i] * this.wet;
      right[i] = drySample + wetRight[i] * this.wet;
    }
    return { left, right, sampleRate: this.sampleRate };
  }
  processStereo(leftIn, rightIn) {
    const wetLL = convolveFft(leftIn, this.impulse.left);
    const wetRR = convolveFft(rightIn, this.impulse.right);
    const wetLR = convolveFft(leftIn, this.impulse.right);
    const wetRL = convolveFft(rightIn, this.impulse.left);
    const length = Math.max(wetLL.length, wetRR.length);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const dryLeft = i < leftIn.length ? leftIn[i] * this.dry : 0;
      const dryRight = i < rightIn.length ? rightIn[i] * this.dry : 0;
      left[i] = dryLeft + (wetLL[i] + wetRL[i] * 0.35) * this.wet;
      right[i] = dryRight + (wetRR[i] + wetLR[i] * 0.35) * this.wet;
    }
    return { left, right, sampleRate: this.sampleRate };
  }
  tailSeconds() {
    return this.settings.duration;
  }
}
export class SchroederReverb {
  constructor({ sampleRate = 44100, roomSize = 0.72, damping = 0.45, wet = 0.25 } = {}) {
    this.sampleRate = sampleRate;
    this.roomSize = clamp(roomSize, 0.1, 0.98);
    this.damping = clamp(damping, 0, 0.95);
    this.wet = wet;
    this.combDelaysMs = [29.7, 31.1, 34.5, 37.9, 40.3, 43.7];
    this.combs = this.combDelaysMs.map((ms) => ({
      buffer: new Float32Array(Math.round((ms / 1000) * sampleRate)),
      index: 0,
      filterState: 0,
    }));
    this.allpasses = [5.1, 1.7].map((ms) => ({
      buffer: new Float32Array(Math.round((ms / 1000) * sampleRate)),
      index: 0,
    }));
  }
  processSample(x) {
    let wetSum = 0;
    for (const comb of this.combs) {
      const delayed = comb.buffer[comb.index];
      comb.filterState = delayed * (1 - this.damping) + comb.filterState * this.damping;
      comb.buffer[comb.index] = x + comb.filterState * this.roomSize;
      comb.index = (comb.index + 1) % comb.buffer.length;
      wetSum += delayed;
    }
    let y = wetSum / this.combs.length;
    for (const allpass of this.allpasses) {
      const delayed = allpass.buffer[allpass.index];
      const input = y;
      y = -input * 0.5 + delayed;
      allpass.buffer[allpass.index] = input + delayed * 0.5;
      allpass.index = (allpass.index + 1) % allpass.buffer.length;
    }
    return x * (1 - this.wet) + y * this.wet;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() {
    for (const comb of this.combs) {
      comb.buffer.fill(0);
      comb.filterState = 0;
      comb.index = 0;
    }
    for (const allpass of this.allpasses) {
      allpass.buffer.fill(0);
      allpass.index = 0;
    }
  }
}
export function estimateRt60(impulse, sampleRate) {
  const energy = new Float64Array(impulse.length + 1);
  for (let i = impulse.length - 1; i >= 0; i--) {
    energy[i] = energy[i + 1] + impulse[i] * impulse[i];
  }
  if (energy[0] <= 0) return 0;
  const decayDbAt = (index) => 10 * Math.log10(Math.max(energy[index], 1e-18) / energy[0]);
  let startIndex = -1;
  let endIndex = -1;
  for (let i = 0; i < impulse.length; i++) {
    const db = decayDbAt(i);
    if (startIndex < 0 && db <= -5) startIndex = i;
    if (db <= -35) {
      endIndex = i;
      break;
    }
  }
  if (startIndex < 0) return impulse.length / sampleRate;
  if (endIndex < 0) {
    const lastDb = decayDbAt(impulse.length - 1);
    const drop = Math.abs(lastDb + 5);
    if (drop < 1) return impulse.length / sampleRate;
    const elapsed = (impulse.length - 1 - startIndex) / sampleRate;
    return (elapsed * 60) / drop;
  }
  const elapsed = (endIndex - startIndex) / sampleRate;
  return elapsed * 2;
}
