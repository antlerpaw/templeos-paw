import { Biquad } from "./biquad.mjs";
import { EnvelopeFollower } from "./dynamics.mjs";
import { assertSampleRate, clamp, dbToLin, linToDb } from "./util.mjs";

export const SATURATION_TYPES = ["tanh", "softClip", "tape", "tube", "transistor", "foldback", "bitcrush"];

export function saturateSample(x, type = "tanh", drive = 2) {
  const d = clamp(drive, 0.1, 100);
  switch (type) {
    case "tanh":
      return Math.tanh(x * d) / Math.tanh(d);
    case "softClip": {
      const y = x * d;
      if (y > 1) return 1;
      if (y < -1) return -1;
      return (y - (y * y * y) / 3) * 1.5 / Math.min(d, 1.5);
    }
    case "tape": {
      const y = Math.tanh(x * d * 0.8);
      return y + 0.05 * Math.tanh(x * d * 3) * x;
    }
    case "tube": {
      const bias = 0.12;
      const y = Math.tanh((x + bias) * d) - Math.tanh(bias * d);
      return y / (Math.tanh(d * (1 + bias)) - Math.tanh(bias * d));
    }
    case "transistor": {
      const y = x * d;
      return y / (1 + Math.abs(y)) * 1.4;
    }
    case "foldback": {
      let y = x * d;
      const threshold = 1;
      while (y > threshold || y < -threshold) {
        if (y > threshold) y = 2 * threshold - y;
        if (y < -threshold) y = -2 * threshold - y;
      }
      return y;
    }
    case "bitcrush":
      return x;
    default:
      throw new RangeError(`unknown saturation ${type}`);
  }
}

export class Saturator {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.type = options.type ?? "tape";
    this.driveDb = options.driveDb ?? 6;
    this.mix = clamp(options.mix ?? 1, 0, 1);
    this.outputDb = options.outputDb ?? 0;
    this.oversampleFactor = options.oversampleFactor ?? 1;
    this.dcBlocker = new Biquad("highpass", this.sampleRate, 10, 0.7071, 0);
    this.preEmphasis = options.preEmphasisDb
      ? new Biquad("highshelf", this.sampleRate, 4000, 0.5, options.preEmphasisDb)
      : null;
    this.deEmphasis = options.preEmphasisDb
      ? new Biquad("highshelf", this.sampleRate, 4000, 0.5, -options.preEmphasisDb)
      : null;
  }
  driveLin() {
    return dbToLin(this.driveDb);
  }
  reset() {
    this.dcBlocker.reset();
    if (this.preEmphasis) this.preEmphasis.reset();
    if (this.deEmphasis) this.deEmphasis.reset();
  }
  processSample(x) {
    let input = x;
    if (this.preEmphasis) input = this.preEmphasis.processSample(input);
    let wet;
    if (this.oversampleFactor > 1) {
      wet = this.processOversampledSample(input);
    } else {
      wet = saturateSample(input, this.type, this.driveLin());
    }
    this.prevInput = input;
    if (this.deEmphasis) wet = this.deEmphasis.processSample(wet);
    wet = this.dcBlocker.processSample(wet);
    const outGain = dbToLin(this.outputDb);
    return (x * (1 - this.mix) + wet * this.mix) * outGain;
  }
  processOversampledSample(x) {
    const factor = this.oversampleFactor;
    const prev = this.prevInput ?? x;
    let sum = 0;
    for (let i = 1; i <= factor; i++) {
      const t = i / factor;
      const interpolated = prev * (1 - t) + x * t;
      sum += saturateSample(interpolated, this.type, this.driveLin());
    }
    return sum / factor;
  }
  process(input) {
    const clone = new Saturator({
      sampleRate: this.sampleRate,
      type: this.type,
      driveDb: this.driveDb,
      mix: this.mix,
      outputDb: this.outputDb,
      oversampleFactor: this.oversampleFactor,
    });
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = clone.processSample(input[i]);
    return out;
  }
  processChannels(channelData) {
    return channelData.map((ch) => this.process(ch));
  }
  transferCurve(points = 65, range = 1.5) {
    const curve = [];
    for (let i = 0; i < points; i++) {
      const x = -range + (2 * range * i) / (points - 1);
      curve.push({ input: x, output: saturateSample(x, this.type, this.driveLin()) });
    }
    return curve;
  }
}

export class BitCrusher {
  constructor(options = {}) {
    this.bits = options.bits ?? 8;
    this.downsampleFactor = options.downsampleFactor ?? 1;
    this.mix = clamp(options.mix ?? 1, 0, 1);
    this.holdValue = 0;
    this.counter = 0;
  }
  reset() {
    this.holdValue = 0;
    this.counter = 0;
  }
  processSample(x) {
    if (this.counter % this.downsampleFactor === 0) {
      const levels = Math.pow(2, this.bits);
      this.holdValue = Math.round(clamp(x, -1, 1) * (levels / 2)) / (levels / 2);
    }
    this.counter++;
    return x * (1 - this.mix) + this.holdValue * this.mix;
  }
  process(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}

export class DeEsser {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.freq = options.freq ?? 6500;
    this.thresholdDb = options.thresholdDb ?? -22;
    this.reductionDb = options.reductionDb ?? 8;
    this.ratio = options.ratio ?? 4;
    this.mode = options.mode ?? "split";
    this.attackMs = options.attackMs ?? 1;
    this.releaseMs = options.releaseMs ?? 60;
    this.detectorFilter = new Biquad("bandpass", this.sampleRate, this.freq, 1.2, 0);
    this.highpass = new Biquad("highpass", this.sampleRate, this.freq, 0.7071, 0);
    this.lowpass = new Biquad("lowpass", this.sampleRate, this.freq, 0.7071, 0);
    this.envelope = new EnvelopeFollower(this.sampleRate, this.attackMs, this.releaseMs, "peak");
    this.currentReductionDb = 0;
    this.maxReductionDb = 0;
  }
  reset() {
    this.detectorFilter.reset();
    this.highpass.reset();
    this.lowpass.reset();
    this.envelope.reset();
    this.currentReductionDb = 0;
    this.maxReductionDb = 0;
  }
  process(input) {
    const detector = new Biquad("bandpass", this.sampleRate, this.freq, 1.2, 0);
    const highpass = new Biquad("highpass", this.sampleRate, this.freq, 0.7071, 0);
    const lowpass = new Biquad("lowpass", this.sampleRate, this.freq, 0.7071, 0);
    const envelope = new EnvelopeFollower(this.sampleRate, this.attackMs, this.releaseMs, "peak");
    const out = new Float32Array(input.length);
    let reduction = 0;
    let maxReduction = 0;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const detectorSignal = detector.processSample(x);
      const levelDb = linToDb(envelope.processSample(detectorSignal));
      const over = Math.max(0, levelDb - this.thresholdDb);
      const targetReduction = Math.min(this.reductionDb, over * (1 - 1 / this.ratio));
      const coeff = targetReduction > reduction ? envelope.attackCoeff : envelope.releaseCoeff;
      reduction = targetReduction + coeff * (reduction - targetReduction);
      maxReduction = Math.max(maxReduction, reduction);
      if (this.mode === "wideband") {
        out[i] = x * dbToLin(-reduction);
      } else {
        const low = lowpass.processSample(x);
        const high = highpass.processSample(x);
        out[i] = low + high * dbToLin(-reduction);
      }
    }
    this.currentReductionDb = reduction;
    this.maxReductionDb = maxReduction;
    return out;
  }
  processChannels(channelData) {
    return channelData.map((ch) => this.process(ch));
  }
}

export class Exciter {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.freq = options.freq ?? 5000;
    this.amount = clamp(options.amount ?? 0.2, 0, 1);
    this.driveDb = options.driveDb ?? 12;
  }
  process(input) {
    const highpass = new Biquad("highpass", this.sampleRate, this.freq, 0.7071, 0);
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const high = highpass.processSample(input[i]);
      const excited = saturateSample(high, "tanh", dbToLin(this.driveDb));
      out[i] = input[i] + excited * this.amount;
    }
    return out;
  }
  processChannels(channelData) {
    return channelData.map((ch) => this.process(ch));
  }
}

export function harmonicProfile(type, driveDb = 6) {
  const drive = dbToLin(driveDb);
  const points = [];
  for (let i = 0; i < 1024; i++) {
    const phase = (2 * Math.PI * i) / 1024;
    points.push(saturateSample(Math.sin(phase) * 0.8, type, drive));
  }
  return points;
}
