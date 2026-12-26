import { Biquad, DelayLine, Lfo, OnePoleLowpass, clamp, convolve, dbToGain, gainToDb, makeRng, softClip } from "./dsp.mjs";
export class EqBand {
  constructor(sampleRate, type, frequency, q, gainDb) {
    this.filter = new Biquad(sampleRate);
    this.type = type;
    this.frequency = frequency;
    this.q = q;
    this.gainDb = gainDb;
    this.enabled = true;
    this.update();
  }
  update() { this.filter.design(this.type, this.frequency, this.q, this.gainDb); }
  setFrequency(freq) { this.frequency = freq; this.update(); }
  setGain(gainDb) { this.gainDb = gainDb; this.update(); }
  setQ(q) { this.q = q; this.update(); }
  process(input) { return this.enabled ? this.filter.process(input) : input; }
  magnitudeAt(freq) { return this.enabled ? this.filter.magnitudeAt(freq) : 1; }
}
export class ParametricEq {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.bands = [
      new EqBand(sampleRate, "highpass", 30, 0.707, 0),
      new EqBand(sampleRate, "lowshelf", 120, 0.707, 0),
      new EqBand(sampleRate, "peaking", 500, 1, 0),
      new EqBand(sampleRate, "peaking", 2000, 1, 0),
      new EqBand(sampleRate, "highshelf", 8000, 0.707, 0),
      new EqBand(sampleRate, "lowpass", 18000, 0.707, 0),
    ];
    this.bands[0].enabled = false;
    this.bands[5].enabled = false;
  }
  setBand(index, params) {
    const band = this.bands[index];
    if (!band) throw new RangeError("band index out of range");
    if (params.frequency !== undefined) band.frequency = params.frequency;
    if (params.gainDb !== undefined) band.gainDb = params.gainDb;
    if (params.q !== undefined) band.q = params.q;
    if (params.type !== undefined) band.type = params.type;
    if (params.enabled !== undefined) band.enabled = params.enabled;
    band.update();
    return band;
  }
  addBand(type, frequency, q = 1, gainDb = 0) {
    const band = new EqBand(this.sampleRate, type, frequency, q, gainDb);
    this.bands.push(band);
    return band;
  }
  process(input) {
    let signal = input;
    for (const band of this.bands) signal = band.process(signal);
    return signal;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
  responseDbAt(frequency) {
    let gain = 1;
    for (const band of this.bands) gain *= band.magnitudeAt(frequency);
    return gainToDb(gain);
  }
  reset() { for (const band of this.bands) band.filter.reset(); }
}
export class StereoEq {
  constructor(sampleRate) {
    this.left = new ParametricEq(sampleRate);
    this.right = new ParametricEq(sampleRate);
  }
  setBand(index, params) {
    this.left.setBand(index, params);
    this.right.setBand(index, params);
  }
  processStereo(leftIn, rightIn) {
    return { left: this.left.process(leftIn), right: this.right.process(rightIn) };
  }
  processBuffers(leftBuf, rightBuf) {
    return { left: this.left.processBuffer(leftBuf), right: this.right.processBuffer(rightBuf) };
  }
}
export class FeedbackDelay {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.delayLine = new DelayLine(sampleRate * (params.maxDelaySec ?? 4));
    this.delaySec = params.delaySec ?? 0.375;
    this.feedback = clamp(params.feedback ?? 0.4, 0, 0.95);
    this.mix = clamp(params.mix ?? 0.3, 0, 1);
    this.filter = new OnePoleLowpass(sampleRate, params.dampingHz ?? 4500);
    this.pingPong = params.pingPong ?? false;
    this.rightLine = new DelayLine(sampleRate * (params.maxDelaySec ?? 4));
    this.rightFilter = new OnePoleLowpass(sampleRate, params.dampingHz ?? 4500);
  }
  setDelaySeconds(sec) { this.delaySec = clamp(sec, 0.001, 4); }
  setDelayBeats(beats, bpm) { this.setDelaySeconds((beats * 60) / bpm); }
  process(input) {
    const delaySamples = this.delaySec * this.sampleRate;
    const delayed = this.delayLine.read(delaySamples);
    const filtered = this.filter.process(delayed);
    this.delayLine.write(input + filtered * this.feedback);
    return input * (1 - this.mix) + delayed * this.mix;
  }
  processStereo(leftIn, rightIn) {
    const delaySamples = this.delaySec * this.sampleRate;
    const delayedL = this.delayLine.read(delaySamples);
    const delayedR = this.rightLine.read(delaySamples);
    if (this.pingPong) {
      const filtL = this.filter.process(delayedL);
      const filtR = this.rightFilter.process(delayedR);
      this.delayLine.write(leftIn + filtR * this.feedback);
      this.rightLine.write(rightIn + filtL * this.feedback);
    } else {
      this.delayLine.write(leftIn + this.filter.process(delayedL) * this.feedback);
      this.rightLine.write(rightIn + this.rightFilter.process(delayedR) * this.feedback);
    }
    return {
      left: leftIn * (1 - this.mix) + delayedL * this.mix,
      right: rightIn * (1 - this.mix) + delayedR * this.mix,
    };
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
  clear() { this.delayLine.clear(); this.rightLine.clear(); }
}
export class Chorus {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.delayLine = new DelayLine(sampleRate * 0.06);
    this.rightLine = new DelayLine(sampleRate * 0.06);
    this.lfo = new Lfo(sampleRate, params.rateHz ?? 0.8, "sine");
    this.depthMs = params.depthMs ?? 4;
    this.baseDelayMs = params.baseDelayMs ?? 14;
    this.mix = clamp(params.mix ?? 0.4, 0, 1);
    this.feedback = clamp(params.feedback ?? 0, 0, 0.7);
    this.voices = params.voices ?? 2;
  }
  process(input) {
    const lfoValue = this.lfo.next();
    let wet = 0;
    for (let voice = 0; voice < this.voices; voice++) {
      const phaseOffset = voice / this.voices;
      const mod = Math.sin(2 * Math.PI * ((this.lfo.phase + phaseOffset) % 1));
      const delayMs = this.baseDelayMs + mod * this.depthMs;
      wet += this.delayLine.read((delayMs / 1000) * this.sampleRate) / this.voices;
    }
    void lfoValue;
    this.delayLine.write(input + wet * this.feedback);
    return input * (1 - this.mix) + wet * this.mix;
  }
  processStereo(leftIn, rightIn) {
    const modL = Math.sin(2 * Math.PI * (this.lfo.phase % 1));
    const modR = Math.sin(2 * Math.PI * ((this.lfo.phase + 0.25) % 1));
    this.lfo.next();
    const wetL = this.delayLine.read(((this.baseDelayMs + modL * this.depthMs) / 1000) * this.sampleRate);
    const wetR = this.rightLine.read(((this.baseDelayMs + modR * this.depthMs) / 1000) * this.sampleRate);
    this.delayLine.write(leftIn + wetL * this.feedback);
    this.rightLine.write(rightIn + wetR * this.feedback);
    return {
      left: leftIn * (1 - this.mix) + wetL * this.mix,
      right: rightIn * (1 - this.mix) + wetR * this.mix,
    };
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class Flanger {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.delayLine = new DelayLine(sampleRate * 0.02);
    this.lfo = new Lfo(sampleRate, params.rateHz ?? 0.25, "sine");
    this.depthMs = params.depthMs ?? 1.8;
    this.baseDelayMs = params.baseDelayMs ?? 2.5;
    this.feedback = clamp(params.feedback ?? 0.6, -0.9, 0.9);
    this.mix = clamp(params.mix ?? 0.5, 0, 1);
  }
  process(input) {
    const mod = this.lfo.next();
    const delayMs = Math.max(0.1, this.baseDelayMs + mod * this.depthMs);
    const delayed = this.delayLine.read((delayMs / 1000) * this.sampleRate);
    this.delayLine.write(input + delayed * this.feedback);
    return input * (1 - this.mix) + delayed * this.mix;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class Phaser {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.stagesCount = params.stages ?? 6;
    this.filters = [];
    for (let i = 0; i < this.stagesCount; i++) this.filters.push(new Biquad(sampleRate));
    this.lfo = new Lfo(sampleRate, params.rateHz ?? 0.4, "sine");
    this.minFreq = params.minFreq ?? 300;
    this.maxFreq = params.maxFreq ?? 2200;
    this.feedback = clamp(params.feedback ?? 0.4, 0, 0.9);
    this.mix = clamp(params.mix ?? 0.5, 0, 1);
    this.prevOutput = 0;
  }
  process(input) {
    const mod = (this.lfo.next() + 1) / 2;
    const freq = this.minFreq * Math.pow(this.maxFreq / this.minFreq, mod);
    let signal = input + this.prevOutput * this.feedback;
    for (const filter of this.filters) {
      filter.design("allpass", freq, 0.7);
      signal = filter.process(signal);
    }
    this.prevOutput = signal;
    return input * (1 - this.mix) + signal * this.mix;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export function generateImpulseResponse(sampleRate, params = {}) {
  const durationSec = params.durationSec ?? 2.2;
  const decay = params.decay ?? 3.2;
  const preDelayMs = params.preDelayMs ?? 12;
  const dampingHz = params.dampingHz ?? 6500;
  const seed = params.seed ?? 987;
  const stereo = params.stereo ?? true;
  const length = Math.round(durationSec * sampleRate);
  const preDelay = Math.round((preDelayMs / 1000) * sampleRate);
  const makeChannel = (channelSeed) => {
    const rng = makeRng(channelSeed);
    const ir = new Float32Array(length);
    const lowpass = new OnePoleLowpass(sampleRate, dampingHz);
    const earlyTimesMs = [7, 13, 19, 27, 37, 49, 63, 79];
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      if (i < preDelay) continue;
      const envelope = Math.exp(-decay * (t - preDelay / sampleRate));
      const noise = rng() * 2 - 1;
      ir[i] = lowpass.process(noise) * envelope;
    }
    for (let idx = 0; idx < earlyTimesMs.length; idx++) {
      const pos = preDelay + Math.round((earlyTimesMs[idx] / 1000) * sampleRate);
      if (pos < length) ir[pos] += (idx % 2 === 0 ? 0.55 : -0.4) * Math.exp(-idx * 0.28);
    }
    let energy = 0;
    for (let i = 0; i < length; i++) energy += ir[i] * ir[i];
    const scale = energy > 0 ? 0.55 / Math.sqrt(energy / sampleRate) * 0.12 : 1;
    for (let i = 0; i < length; i++) ir[i] *= scale;
    return ir;
  };
  const left = makeChannel(seed);
  const right = stereo ? makeChannel(seed + 12345) : left;
  return { left, right, sampleRate, durationSec };
}
export class ConvolverReverb {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.mix = clamp(params.mix ?? 0.32, 0, 1);
    this.ir = params.impulseResponse ?? generateImpulseResponse(sampleRate, params);
    this.wetGain = params.wetGain ?? 1;
  }
  setImpulseResponse(ir) { this.ir = ir; }
  processBuffer(buffer) {
    const wet = convolve(buffer, this.ir.left);
    const out = new Float32Array(wet.length);
    for (let i = 0; i < wet.length; i++) {
      const dry = i < buffer.length ? buffer[i] : 0;
      out[i] = dry * (1 - this.mix) + wet[i] * this.mix * this.wetGain;
    }
    return out;
  }
  processStereoBuffers(leftBuf, rightBuf) {
    const wetL = convolve(leftBuf, this.ir.left);
    const wetR = convolve(rightBuf, this.ir.right);
    const length = Math.max(wetL.length, wetR.length);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      left[i] = (i < leftBuf.length ? leftBuf[i] : 0) * (1 - this.mix) + (wetL[i] ?? 0) * this.mix * this.wetGain;
      right[i] = (i < rightBuf.length ? rightBuf[i] : 0) * (1 - this.mix) + (wetR[i] ?? 0) * this.mix * this.wetGain;
    }
    return { left, right };
  }
  tailSamples() { return this.ir.left.length; }
}
export class SchroederReverb {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.mix = clamp(params.mix ?? 0.3, 0, 1);
    this.roomSize = clamp(params.roomSize ?? 0.72, 0.1, 0.98);
    this.dampingHz = params.dampingHz ?? 5200;
    const combTimesMs = [29.7, 37.1, 41.1, 43.7, 47.3, 53.9, 59.3, 61.7];
    this.combs = combTimesMs.map((ms) => ({
      line: new DelayLine(sampleRate * 0.1),
      delaySamples: Math.round((ms / 1000) * sampleRate),
      filter: new OnePoleLowpass(sampleRate, this.dampingHz),
      feedback: this.roomSize,
    }));
    const allpassMs = [5.0, 1.7, 12.6, 9.3];
    this.allpasses = allpassMs.map((ms) => ({
      line: new DelayLine(sampleRate * 0.05),
      delaySamples: Math.round((ms / 1000) * sampleRate),
      gain: 0.5,
    }));
  }
  process(input) {
    let wet = 0;
    for (const comb of this.combs) {
      const delayed = comb.line.read(comb.delaySamples);
      const filtered = comb.filter.process(delayed);
      comb.line.write(input + filtered * comb.feedback);
      wet += delayed / this.combs.length;
    }
    let signal = wet;
    for (const ap of this.allpasses) {
      const delayed = ap.line.read(ap.delaySamples);
      const out = -signal * ap.gain + delayed;
      ap.line.write(signal + delayed * ap.gain);
      signal = out;
    }
    return input * (1 - this.mix) + signal * this.mix;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class Compressor {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = params.thresholdDb ?? -18;
    this.ratio = params.ratio ?? 4;
    this.attackMs = params.attackMs ?? 8;
    this.releaseMs = params.releaseMs ?? 140;
    this.kneeDb = params.kneeDb ?? 6;
    this.makeupDb = params.makeupDb ?? 0;
    this.envelope = 0;
    this.gainReductionDb = 0;
    this.updateCoefficients();
  }
  updateCoefficients() {
    this.attackCoeff = Math.exp(-1 / ((this.attackMs / 1000) * this.sampleRate));
    this.releaseCoeff = Math.exp(-1 / ((this.releaseMs / 1000) * this.sampleRate));
  }
  setParams(params) {
    Object.assign(this, params);
    this.updateCoefficients();
  }
  computeGainDb(inputDb) {
    const over = inputDb - this.thresholdDb;
    if (this.kneeDb > 0 && Math.abs(over) < this.kneeDb / 2) {
      const x = over + this.kneeDb / 2;
      return ((1 / this.ratio - 1) * x * x) / (2 * this.kneeDb);
    }
    if (over <= 0) return 0;
    return over * (1 / this.ratio - 1);
  }
  process(input, sidechain = null) {
    const detector = Math.abs(sidechain ?? input);
    const coeff = detector > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = coeff * this.envelope + (1 - coeff) * detector;
    const inputDb = gainToDb(Math.max(this.envelope, 1e-9));
    this.gainReductionDb = this.computeGainDb(inputDb);
    const gain = dbToGain(this.gainReductionDb + this.makeupDb);
    return input * gain;
  }
  processBuffer(buffer, sidechainBuffer = null) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) {
      out[i] = this.process(buffer[i], sidechainBuffer ? sidechainBuffer[i] : null);
    }
    return out;
  }
  processStereo(leftIn, rightIn) {
    const detector = Math.max(Math.abs(leftIn), Math.abs(rightIn));
    const coeff = detector > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = coeff * this.envelope + (1 - coeff) * detector;
    const inputDb = gainToDb(Math.max(this.envelope, 1e-9));
    this.gainReductionDb = this.computeGainDb(inputDb);
    const gain = dbToGain(this.gainReductionDb + this.makeupDb);
    return { left: leftIn * gain, right: rightIn * gain };
  }
}
export class Limiter {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.ceilingDb = params.ceilingDb ?? -0.3;
    this.releaseMs = params.releaseMs ?? 80;
    this.lookaheadMs = params.lookaheadMs ?? 2;
    this.lookaheadSamples = Math.max(0, Math.round((this.lookaheadMs / 1000) * sampleRate));
    this.delayLine = new DelayLine(this.lookaheadSamples + 2);
    this.envelope = 0;
    this.releaseCoeff = Math.exp(-1 / ((this.releaseMs / 1000) * sampleRate));
    this.gainReductionDb = 0;
  }
  latencySamples() { return this.lookaheadSamples; }
  process(input) {
    const ceiling = dbToGain(this.ceilingDb);
    const detector = Math.abs(input);
    if (detector > this.envelope) this.envelope = detector;
    else this.envelope = this.releaseCoeff * this.envelope + (1 - this.releaseCoeff) * detector;
    const gain = this.envelope > ceiling ? ceiling / this.envelope : 1;
    this.gainReductionDb = gainToDb(gain);
    let delayed;
    if (this.lookaheadSamples > 0) {
      delayed = this.delayLine.read(this.lookaheadSamples);
      this.delayLine.write(input);
    } else delayed = input;
    const out = delayed * gain;
    return clamp(out, -ceiling, ceiling);
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class NoiseGate {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = params.thresholdDb ?? -42;
    this.attackMs = params.attackMs ?? 2;
    this.holdMs = params.holdMs ?? 60;
    this.releaseMs = params.releaseMs ?? 120;
    this.rangeDb = params.rangeDb ?? -60;
    this.envelope = 0;
    this.gain = dbToGain(this.rangeDb);
    this.holdCounter = 0;
    this.attackCoeff = Math.exp(-1 / ((this.attackMs / 1000) * sampleRate));
    this.releaseCoeff = Math.exp(-1 / ((this.releaseMs / 1000) * sampleRate));
  }
  process(input) {
    const detector = Math.abs(input);
    const coeff = detector > this.envelope ? 0.2 : 0.999;
    this.envelope = coeff * this.envelope + (1 - coeff) * detector;
    const open = gainToDb(Math.max(this.envelope, 1e-9)) > this.thresholdDb;
    if (open) this.holdCounter = Math.round((this.holdMs / 1000) * this.sampleRate);
    else if (this.holdCounter > 0) this.holdCounter--;
    const target = open || this.holdCounter > 0 ? 1 : dbToGain(this.rangeDb);
    const smooth = target > this.gain ? this.attackCoeff : this.releaseCoeff;
    this.gain = smooth * this.gain + (1 - smooth) * target;
    return input * this.gain;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class Distortion {
  constructor(params = {}) {
    this.drive = params.drive ?? 4;
    this.toneHz = params.toneHz ?? 4500;
    this.mix = clamp(params.mix ?? 1, 0, 1);
    this.type = params.type ?? "tanh";
    this.sampleRate = params.sampleRate ?? 44100;
    this.toneFilter = new OnePoleLowpass(this.sampleRate, this.toneHz);
    this.preFilter = new Biquad(this.sampleRate);
    this.preFilter.design("highpass", params.preHighpassHz ?? 90, 0.707);
  }
  shape(x) {
    const driven = x * this.drive;
    if (this.type === "tanh") return Math.tanh(driven);
    if (this.type === "hard") return clamp(driven, -1, 1);
    if (this.type === "soft") return softClip(x, this.drive);
    if (this.type === "fold") {
      let y = driven;
      while (y > 1 || y < -1) y = y > 1 ? 2 - y : -2 - y;
      return y;
    }
    if (this.type === "bitcrush") {
      const bits = 6;
      const levels = Math.pow(2, bits);
      return Math.round(clamp(driven, -1, 1) * levels) / levels;
    }
    throw new Error("unknown distortion type " + this.type);
  }
  process(input) {
    const pre = this.preFilter.process(input);
    const shaped = this.shape(pre);
    const toned = this.toneFilter.process(shaped);
    const compensation = 1 / Math.sqrt(this.drive);
    return input * (1 - this.mix) + toned * compensation * this.mix;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class Tremolo {
  constructor(sampleRate, params = {}) {
    this.lfo = new Lfo(sampleRate, params.rateHz ?? 5, params.waveform ?? "sine");
    this.depth = clamp(params.depth ?? 0.6, 0, 1);
  }
  process(input) {
    const mod = (this.lfo.next() + 1) / 2;
    return input * (1 - this.depth + this.depth * mod);
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class StereoWidener {
  constructor(params = {}) {
    this.width = clamp(params.width ?? 1.4, 0, 2.5);
    this.monoBelowHz = params.monoBelowHz ?? 120;
    this.sampleRate = params.sampleRate ?? 44100;
    this.lowLeft = new OnePoleLowpass(this.sampleRate, this.monoBelowHz);
    this.lowRight = new OnePoleLowpass(this.sampleRate, this.monoBelowHz);
  }
  processStereo(leftIn, rightIn) {
    const lowL = this.lowLeft.process(leftIn);
    const lowR = this.lowRight.process(rightIn);
    const monoLow = (lowL + lowR) / 2;
    const highL = leftIn - lowL;
    const highR = rightIn - lowR;
    const mid = (highL + highR) / 2;
    const side = ((highL - highR) / 2) * this.width;
    return { left: monoLow + mid + side, right: monoLow + mid - side };
  }
  processBuffers(leftBuf, rightBuf) {
    const left = new Float32Array(leftBuf.length);
    const right = new Float32Array(rightBuf.length);
    for (let i = 0; i < leftBuf.length; i++) {
      const out = this.processStereo(leftBuf[i], rightBuf[i] ?? 0);
      left[i] = out.left;
      right[i] = out.right;
    }
    return { left, right };
  }
}
export class BitCrusher {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.bits = params.bits ?? 8;
    this.downsample = Math.max(1, Math.round(params.downsample ?? 4));
    this.counter = 0;
    this.held = 0;
    this.mix = clamp(params.mix ?? 1, 0, 1);
  }
  process(input) {
    if (this.counter % this.downsample === 0) {
      const levels = Math.pow(2, this.bits);
      this.held = Math.round(clamp(input, -1, 1) * levels) / levels;
    }
    this.counter++;
    return input * (1 - this.mix) + this.held * this.mix;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export class AutoFilter {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.filter = new Biquad(sampleRate);
    this.baseFreq = params.baseFreq ?? 400;
    this.sensitivity = params.sensitivity ?? 3200;
    this.q = params.q ?? 4;
    this.envelope = 0;
    this.attackCoeff = Math.exp(-1 / (0.004 * sampleRate));
    this.releaseCoeff = Math.exp(-1 / (0.16 * sampleRate));
    this.type = params.type ?? "lowpass";
  }
  process(input) {
    const detector = Math.abs(input);
    const coeff = detector > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = coeff * this.envelope + (1 - coeff) * detector;
    const freq = clamp(this.baseFreq + this.envelope * this.sensitivity, 40, 14000);
    this.filter.design(this.type, freq, this.q);
    return this.filter.process(input);
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
}
export function applyEffectChain(buffer, effects) {
  let current = buffer;
  for (const effect of effects) {
    if (typeof effect.processBuffer === "function") current = effect.processBuffer(current);
    else if (typeof effect.process === "function") {
      const out = new Float32Array(current.length);
      for (let i = 0; i < current.length; i++) out[i] = effect.process(current[i]);
      current = out;
    } else throw new Error("effect has no process method");
  }
  return current;
}
