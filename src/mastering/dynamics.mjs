import {
  assertSampleRate,
  clamp,
  dbToLin,
  linToDb,
  msToSamples,
  timeConstantCoeff,
} from "./util.mjs";

export class EnvelopeFollower {
  constructor(sampleRate = 48000, attackMs = 10, releaseMs = 100, mode = "peak") {
    this.sampleRate = assertSampleRate(sampleRate);
    this.mode = mode;
    this.level = 0;
    this.setTimes(attackMs, releaseMs);
  }
  setTimes(attackMs, releaseMs) {
    this.attackMs = attackMs;
    this.releaseMs = releaseMs;
    this.attackCoeff = timeConstantCoeff(attackMs, this.sampleRate);
    this.releaseCoeff = timeConstantCoeff(releaseMs, this.sampleRate);
    return this;
  }
  reset() {
    this.level = 0;
  }
  processSample(x) {
    let target;
    if (this.mode === "rms") target = x * x;
    else if (this.mode === "peak") target = Math.abs(x);
    else throw new RangeError(`unknown envelope mode ${this.mode}`);
    const coeff = target > this.level ? this.attackCoeff : this.releaseCoeff;
    this.level = target + coeff * (this.level - target);
    return this.value();
  }
  value() {
    return this.mode === "rms" ? Math.sqrt(Math.max(this.level, 0)) : this.level;
  }
  valueDb() {
    return linToDb(this.value());
  }
  process(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}

export function softKneeGainReductionDb(levelDb, thresholdDb, ratio, kneeDb) {
  if (!(ratio >= 1)) throw new RangeError("ratio>=1");
  const over = levelDb - thresholdDb;
  if (kneeDb <= 0) {
    return over <= 0 ? 0 : over * (1 / ratio - 1);
  }
  const half = kneeDb / 2;
  if (over <= -half) return 0;
  if (over >= half) return over * (1 / ratio - 1);
  const t = over + half;
  return ((1 / ratio - 1) * t * t) / (2 * kneeDb);
}

export function compressorStaticCurveDb(levelDb, thresholdDb, ratio, kneeDb = 0) {
  return levelDb + softKneeGainReductionDb(levelDb, thresholdDb, ratio, kneeDb);
}

export function expanderGainDb(levelDb, thresholdDb, ratio, kneeDb = 0, rangeDb = 60) {
  if (!(ratio >= 1)) throw new RangeError("ratio>=1");
  const under = thresholdDb - levelDb;
  let gain;
  if (kneeDb <= 0) {
    gain = under <= 0 ? 0 : -under * (ratio - 1);
  } else if (under <= -kneeDb / 2) {
    gain = 0;
  } else if (under >= kneeDb / 2) {
    gain = -under * (ratio - 1);
  } else {
    const t = under + kneeDb / 2;
    gain = (-(ratio - 1) * t * t) / (2 * kneeDb);
  }
  return Math.max(gain, -Math.abs(rangeDb));
}

export class Compressor {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.thresholdDb = options.thresholdDb ?? -18;
    this.ratio = clamp(options.ratio ?? 4, 1, 100);
    this.kneeDb = options.kneeDb ?? 6;
    this.attackMs = options.attackMs ?? 10;
    this.releaseMs = options.releaseMs ?? 120;
    this.makeupDb = options.makeupDb ?? 0;
    this.mix = clamp(options.mix ?? 1, 0, 1);
    this.detector = options.detector ?? "peak";
    this.envelope = new EnvelopeFollower(
      this.sampleRate,
      this.attackMs,
      this.releaseMs,
      this.detector,
    );
    this.gainReductionDb = 0;
    this.maxGainReductionDb = 0;
    this.smoothedGainDb = 0;
    this.gainCoeff = timeConstantCoeff(5, this.sampleRate);
  }
  setParams(patch = {}) {
    Object.assign(this, patch);
    this.ratio = clamp(this.ratio, 1, 100);
    this.mix = clamp(this.mix, 0, 1);
    this.envelope.setTimes(this.attackMs, this.releaseMs);
    this.envelope.mode = this.detector;
    return this;
  }
  reset() {
    this.envelope.reset();
    this.gainReductionDb = 0;
    this.maxGainReductionDb = 0;
    this.smoothedGainDb = 0;
  }
  computeGainDb(levelLin) {
    const levelDb = linToDb(levelLin);
    return softKneeGainReductionDb(levelDb, this.thresholdDb, this.ratio, this.kneeDb);
  }
  processSample(x, sidechain = null) {
    const detectorInput = sidechain ?? x;
    const level = this.envelope.processSample(detectorInput);
    const targetGr = this.computeGainDb(level);
    const coeff = targetGr < this.smoothedGainDb ? this.envelope.attackCoeff : this.envelope.releaseCoeff;
    this.smoothedGainDb = targetGr + coeff * (this.smoothedGainDb - targetGr);
    this.gainReductionDb = this.smoothedGainDb;
    if (this.smoothedGainDb < this.maxGainReductionDb) {
      this.maxGainReductionDb = this.smoothedGainDb;
    }
    const wet = x * dbToLin(this.smoothedGainDb + this.makeupDb);
    return x * (1 - this.mix) + wet * this.mix;
  }
  process(input, sidechain = null) {
    const out = new Float32Array(input.length);
    const gainReduction = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = this.processSample(input[i], sidechain ? sidechain[i] : null);
      gainReduction[i] = this.gainReductionDb;
    }
    out.gainReductionDb = gainReduction;
    return out;
  }
  processChannels(channelData, sidechainChannels = null) {
    const frames = channelData[0].length;
    const outputs = channelData.map(() => new Float32Array(frames));
    for (let i = 0; i < frames; i++) {
      let detector = 0;
      for (let c = 0; c < channelData.length; c++) {
        const source = sidechainChannels ? sidechainChannels[c][i] : channelData[c][i];
        detector = Math.max(detector, Math.abs(source));
      }
      const level = this.envelope.processSample(detector);
      const targetGr = this.computeGainDb(level);
      const coeff = targetGr < this.smoothedGainDb ? this.envelope.attackCoeff : this.envelope.releaseCoeff;
      this.smoothedGainDb = targetGr + coeff * (this.smoothedGainDb - targetGr);
      this.gainReductionDb = this.smoothedGainDb;
      if (this.smoothedGainDb < this.maxGainReductionDb) {
        this.maxGainReductionDb = this.smoothedGainDb;
      }
      const gain = dbToLin(this.smoothedGainDb + this.makeupDb);
      for (let c = 0; c < channelData.length; c++) {
        const dry = channelData[c][i];
        outputs[c][i] = dry * (1 - this.mix) + dry * gain * this.mix;
      }
    }
    return outputs;
  }
  autoMakeupDb() {
    const over = Math.max(0, -this.thresholdDb - 6);
    return over * (1 - 1 / this.ratio) * 0.7;
  }
  clone() {
    return new Compressor({
      sampleRate: this.sampleRate,
      thresholdDb: this.thresholdDb,
      ratio: this.ratio,
      kneeDb: this.kneeDb,
      attackMs: this.attackMs,
      releaseMs: this.releaseMs,
      makeupDb: this.makeupDb,
      mix: this.mix,
      detector: this.detector,
    });
  }
}

export class Limiter {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.ceilingDb = options.ceilingDb ?? -0.3;
    this.thresholdDb = options.thresholdDb ?? this.ceilingDb;
    this.releaseMs = options.releaseMs ?? 80;
    this.lookaheadMs = options.lookaheadMs ?? 2;
    this.lookaheadSamples = msToSamples(this.lookaheadMs, this.sampleRate);
    this.delay = new Float32Array(Math.max(this.lookaheadSamples, 1));
    this.delayIndex = 0;
    this.gain = 1;
    this.gainReductionDb = 0;
    this.maxGainReductionDb = 0;
    this.releaseCoeff = timeConstantCoeff(this.releaseMs, this.sampleRate);
    this.peakHold = 0;
  }
  reset() {
    this.delay.fill(0);
    this.delayIndex = 0;
    this.gain = 1;
    this.gainReductionDb = 0;
    this.maxGainReductionDb = 0;
    this.peakHold = 0;
  }
  ceilingLin() {
    return dbToLin(this.ceilingDb);
  }
  processSample(x) {
    const ceiling = this.ceilingLin();
    const lookaheadPeak = Math.abs(x);
    this.peakHold = Math.max(lookaheadPeak, this.peakHold * this.releaseCoeff);
    const targetGain = this.peakHold > ceiling ? ceiling / this.peakHold : 1;
    if (targetGain < this.gain) {
      const attackSamples = Math.max(this.lookaheadSamples, 1);
      const step = (this.gain - targetGain) / attackSamples;
      this.gain = Math.max(targetGain, this.gain - step * 4);
      if (this.lookaheadSamples === 0) this.gain = targetGain;
    } else {
      this.gain = targetGain + this.releaseCoeff * (this.gain - targetGain);
    }
    let delayed;
    if (this.lookaheadSamples > 0) {
      delayed = this.delay[this.delayIndex];
      this.delay[this.delayIndex] = x;
      this.delayIndex = (this.delayIndex + 1) % this.delay.length;
    } else {
      delayed = x;
    }
    let y = delayed * this.gain;
    if (Math.abs(y) > ceiling) y = Math.sign(y) * ceiling;
    this.gainReductionDb = linToDb(this.gain);
    if (this.gainReductionDb < this.maxGainReductionDb) {
      this.maxGainReductionDb = this.gainReductionDb;
    }
    return y;
  }
  process(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  processChannels(channelData) {
    const frames = channelData[0].length;
    const channels = channelData.length;
    const delays = [];
    for (let c = 0; c < channels; c++) {
      delays.push(new Float32Array(Math.max(this.lookaheadSamples, 1)));
    }
    let delayIndex = 0;
    let gain = 1;
    let peakHold = 0;
    const ceiling = this.ceilingLin();
    const outputs = channelData.map(() => new Float32Array(frames));
    for (let i = 0; i < frames; i++) {
      let peak = 0;
      for (let c = 0; c < channels; c++) peak = Math.max(peak, Math.abs(channelData[c][i]));
      peakHold = Math.max(peak, peakHold * this.releaseCoeff);
      const targetGain = peakHold > ceiling ? ceiling / peakHold : 1;
      if (targetGain < gain) {
        gain = this.lookaheadSamples === 0 ? targetGain : Math.max(targetGain, gain - (gain - targetGain) * 0.5);
      } else {
        gain = targetGain + this.releaseCoeff * (gain - targetGain);
      }
      for (let c = 0; c < channels; c++) {
        let delayed;
        if (this.lookaheadSamples > 0) {
          delayed = delays[c][delayIndex];
          delays[c][delayIndex] = channelData[c][i];
        } else {
          delayed = channelData[c][i];
        }
        let y = delayed * gain;
        if (Math.abs(y) > ceiling) y = Math.sign(y) * ceiling;
        outputs[c][i] = y;
      }
      if (this.lookaheadSamples > 0) delayIndex = (delayIndex + 1) % delays[0].length;
    }
    this.gain = gain;
    this.gainReductionDb = linToDb(gain);
    return outputs;
  }
  latencySamples() {
    return this.lookaheadSamples;
  }
}

export class NoiseGate {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.thresholdDb = options.thresholdDb ?? -45;
    this.hysteresisDb = options.hysteresisDb ?? 4;
    this.attackMs = options.attackMs ?? 1;
    this.holdMs = options.holdMs ?? 40;
    this.releaseMs = options.releaseMs ?? 120;
    this.rangeDb = options.rangeDb ?? 60;
    this.envelope = new EnvelopeFollower(this.sampleRate, 1, 30, "peak");
    this.state = "closed";
    this.gainDb = -this.rangeDb;
    this.holdCounter = 0;
    this.attackCoeff = timeConstantCoeff(this.attackMs, this.sampleRate);
    this.releaseCoeff = timeConstantCoeff(this.releaseMs, this.sampleRate);
  }
  reset() {
    this.envelope.reset();
    this.state = "closed";
    this.gainDb = -this.rangeDb;
    this.holdCounter = 0;
  }
  processSample(x, sidechain = null) {
    const levelDb = linToDb(this.envelope.processSample(sidechain ?? x));
    const openThreshold = this.thresholdDb;
    const closeThreshold = this.thresholdDb - this.hysteresisDb;
    if (this.state === "closed" && levelDb >= openThreshold) {
      this.state = "open";
      this.holdCounter = msToSamples(this.holdMs, this.sampleRate);
    } else if (this.state === "open") {
      if (levelDb >= closeThreshold) {
        this.holdCounter = msToSamples(this.holdMs, this.sampleRate);
      } else if (this.holdCounter > 0) {
        this.holdCounter--;
      } else {
        this.state = "closed";
      }
    }
    const targetDb = this.state === "open" ? 0 : -this.rangeDb;
    const coeff = targetDb > this.gainDb ? this.attackCoeff : this.releaseCoeff;
    this.gainDb = targetDb + coeff * (this.gainDb - targetDb);
    return x * dbToLin(this.gainDb);
  }
  process(input, sidechain = null) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = this.processSample(input[i], sidechain ? sidechain[i] : null);
    }
    return out;
  }
  isOpen() {
    return this.state === "open";
  }
}

export class Expander {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.thresholdDb = options.thresholdDb ?? -35;
    this.ratio = clamp(options.ratio ?? 2, 1, 20);
    this.kneeDb = options.kneeDb ?? 6;
    this.attackMs = options.attackMs ?? 5;
    this.releaseMs = options.releaseMs ?? 100;
    this.rangeDb = options.rangeDb ?? 40;
    this.envelope = new EnvelopeFollower(this.sampleRate, this.attackMs, this.releaseMs, "peak");
    this.gainDb = 0;
  }
  reset() {
    this.envelope.reset();
    this.gainDb = 0;
  }
  processSample(x, sidechain = null) {
    const levelDb = linToDb(this.envelope.processSample(sidechain ?? x));
    const target = expanderGainDb(levelDb, this.thresholdDb, this.ratio, this.kneeDb, this.rangeDb);
    const coeff = target < this.gainDb ? this.envelope.releaseCoeff : this.envelope.attackCoeff;
    this.gainDb = target + coeff * (this.gainDb - target);
    return x * dbToLin(this.gainDb);
  }
  process(input, sidechain = null) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = this.processSample(input[i], sidechain ? sidechain[i] : null);
    }
    return out;
  }
}

export class Ducker {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.thresholdDb = options.thresholdDb ?? -25;
    this.amountDb = options.amountDb ?? 10;
    this.attackMs = options.attackMs ?? 5;
    this.releaseMs = options.releaseMs ?? 250;
    this.envelope = new EnvelopeFollower(this.sampleRate, this.attackMs, this.releaseMs, "peak");
    this.gainDb = 0;
  }
  processSample(x, sidechain) {
    const levelDb = linToDb(this.envelope.processSample(sidechain));
    const over = clamp((levelDb - this.thresholdDb) / 12, 0, 1);
    const target = -this.amountDb * over;
    const coeff = target < this.gainDb ? this.envelope.attackCoeff : this.envelope.releaseCoeff;
    this.gainDb = target + coeff * (this.gainDb - target);
    return x * dbToLin(this.gainDb);
  }
  process(input, sidechain) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i], sidechain[i]);
    return out;
  }
}

export class TransientShaper {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.attackAmount = clamp(options.attackAmount ?? 0, -1, 1);
    this.sustainAmount = clamp(options.sustainAmount ?? 0, -1, 1);
    this.fast = new EnvelopeFollower(this.sampleRate, 0.5, 25, "peak");
    this.slow = new EnvelopeFollower(this.sampleRate, 15, 180, "peak");
  }
  reset() {
    this.fast.reset();
    this.slow.reset();
  }
  processSample(x) {
    const fast = this.fast.processSample(x);
    const slow = this.slow.processSample(x);
    const transient = clamp((fast - slow) * 4, 0, 1);
    const sustain = clamp(slow * 2, 0, 1) * (1 - transient);
    const gainDb = this.attackAmount * transient * 12 + this.sustainAmount * sustain * 8;
    return x * dbToLin(gainDb);
  }
  process(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}

export function gainReductionStats(gainReductionDbArray) {
  if (gainReductionDbArray.length === 0) {
    return { maxDb: 0, meanDb: 0, percentActive: 0 };
  }
  let min = 0;
  let sum = 0;
  let active = 0;
  for (let i = 0; i < gainReductionDbArray.length; i++) {
    const v = gainReductionDbArray[i];
    if (v < min) min = v;
    sum += v;
    if (v < -0.5) active++;
  }
  return {
    maxDb: min,
    meanDb: sum / gainReductionDbArray.length,
    percentActive: (active / gainReductionDbArray.length) * 100,
  };
}
