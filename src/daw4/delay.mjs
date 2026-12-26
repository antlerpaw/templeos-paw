import { assertSampleRate, clamp, clamp01, dbToGain, ensureOutput, DelayLine } from './util.mjs';
import { Biquad } from './biquad.mjs';
import { EnvelopeFollower } from './dynamics.mjs';
export const DELAY_DIVISIONS = Object.freeze({
  whole: 4, half: 2, dottedHalf: 3, quarter: 1, dottedQuarter: 1.5,
  eighth: 0.5, dottedEighth: 0.75, sixteenth: 0.25, tripletQuarter: 2 / 3,
  tripletEighth: 1 / 3,
});
export function delayTimeForTempo(bpm, division = 'dottedEighth') {
  const beats = DELAY_DIVISIONS[division];
  if (beats === undefined) throw new RangeError(`unknown delay division: ${division}`);
  const safeBpm = clamp(bpm, 30, 300);
  return (60 / safeBpm) * beats * 1000;
}
export class DelayPedal {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.timeMs = options.timeMs ?? 375;
    this.feedback = options.feedback ?? 0.38;
    this.mix = options.mix ?? 0.32;
    this.lowpassHz = options.lowpassHz ?? 5200;
    this.highpassHz = options.highpassHz ?? 180;
    this.duckAmount = options.duckAmount ?? 0;
    this.modulationDepthMs = options.modulationDepthMs ?? 0;
    this.modulationRateHz = options.modulationRateHz ?? 0.6;
    this.enabled = options.enabled ?? true;
    this.delayLine = new DelayLine(sampleRate * 2.2);
    this.lowpass = new Biquad(sampleRate, 'lowpass', this.lowpassHz, 0.7071);
    this.highpass = new Biquad(sampleRate, 'highpass', this.highpassHz, 0.7071);
    this.detector = new EnvelopeFollower(sampleRate, 4, 180);
    this.feedbackSample = 0;
    this.modPhase = 0;
    this.tapTimes = [];
  }
  setTimeMs(timeMs) { this.timeMs = clamp(timeMs, 8, 2000); return this; }
  setFeedback(feedback) { this.feedback = clamp(feedback, 0, 0.94); return this; }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  setLowpassHz(hz) { this.lowpassHz = clamp(hz, 400, 14000); this.lowpass.setFrequency(this.lowpassHz); return this; }
  setHighpassHz(hz) { this.highpassHz = clamp(hz, 40, 1200); this.highpass.setFrequency(this.highpassHz); return this; }
  setDuckAmount(amount) { this.duckAmount = clamp01(amount); return this; }
  setTempo(bpm, division = 'dottedEighth') {
    this.timeMs = delayTimeForTempo(bpm, division);
    return this;
  }
  tapTempo(nowMs) {
    this.tapTimes.push(nowMs);
    if (this.tapTimes.length > 5) this.tapTimes.shift();
    if (this.tapTimes.length >= 2) {
      const intervals = [];
      for (let i = 1; i < this.tapTimes.length; i++) intervals.push(this.tapTimes[i] - this.tapTimes[i - 1]);
      const average = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      if (average > 120 && average < 2000) this.timeMs = average;
    }
    return this.timeMs;
  }
  clearTaps() {
    this.tapTimes.length = 0;
  }
  reset() {
    this.delayLine.reset();
    this.lowpass.reset();
    this.highpass.reset();
    this.detector.reset();
    this.feedbackSample = 0;
    this.modPhase = 0;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const envelope = this.detector.processSample(x);
    const duckGain = 1 - this.duckAmount * clamp01(envelope * 2.4);
    const input = x + this.feedbackSample * this.feedback;
    this.delayLine.write(input);
    this.modPhase = (this.modPhase + this.modulationRateHz / this.sampleRate) % 1;
    const modulation = Math.sin(this.modPhase * Math.PI * 2) * this.modulationDepthMs;
    const delayMs = Math.max(4, this.timeMs + modulation);
    let wet = this.delayLine.readCubic((delayMs / 1000) * this.sampleRate);
    wet = this.highpass.processSample(wet);
    wet = this.lowpass.processSample(wet);
    this.feedbackSample = wet;
    return x * (1 - this.mix * 0.35) + wet * this.mix * duckGain;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return {
      timeMs: this.timeMs, feedback: this.feedback, mix: this.mix,
      lowpassHz: this.lowpassHz, highpassHz: this.highpassHz,
      duckAmount: this.duckAmount, modulationDepthMs: this.modulationDepthMs,
      modulationRateHz: this.modulationRateHz, enabled: this.enabled,
    };
  }
  setParams(params = {}) {
    if (params.timeMs !== undefined) this.setTimeMs(params.timeMs);
    if (params.feedback !== undefined) this.setFeedback(params.feedback);
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.lowpassHz !== undefined) this.setLowpassHz(params.lowpassHz);
    if (params.highpassHz !== undefined) this.setHighpassHz(params.highpassHz);
    if (params.duckAmount !== undefined) this.setDuckAmount(params.duckAmount);
    if (params.modulationDepthMs !== undefined) this.modulationDepthMs = clamp(params.modulationDepthMs, 0, 30);
    if (params.modulationRateHz !== undefined) this.modulationRateHz = clamp(params.modulationRateHz, 0.02, 8);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class PingPongDelay {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.timeMs = options.timeMs ?? 320;
    this.feedback = options.feedback ?? 0.42;
    this.mix = options.mix ?? 0.34;
    this.enabled = options.enabled ?? true;
    this.leftLine = new DelayLine(sampleRate * 2);
    this.rightLine = new DelayLine(sampleRate * 2);
    this.leftFilter = new Biquad(sampleRate, 'lowpass', 5600, 0.7071);
    this.rightFilter = new Biquad(sampleRate, 'lowpass', 4800, 0.7071);
    this.leftFeedback = 0;
    this.rightFeedback = 0;
  }
  setTimeMs(timeMs) { this.timeMs = clamp(timeMs, 20, 1800); return this; }
  setFeedback(feedback) { this.feedback = clamp(feedback, 0, 0.92); return this; }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  reset() {
    this.leftLine.reset();
    this.rightLine.reset();
    this.leftFilter.reset();
    this.rightFilter.reset();
    this.leftFeedback = 0;
    this.rightFeedback = 0;
  }
  processStereoSample(left, right) {
    if (!this.enabled) return [left, right];
    const mono = (left + right) * 0.5;
    this.leftLine.write(mono + this.rightFeedback * this.feedback);
    this.rightLine.write(this.leftFeedback * this.feedback);
    const delaySamples = (this.timeMs / 1000) * this.sampleRate;
    let wetLeft = this.leftLine.readCubic(delaySamples);
    let wetRight = this.rightLine.readCubic(delaySamples);
    wetLeft = this.leftFilter.processSample(wetLeft);
    wetRight = this.rightFilter.processSample(wetRight);
    this.leftFeedback = wetLeft;
    this.rightFeedback = wetRight;
    return [
      left * (1 - this.mix * 0.3) + wetLeft * this.mix,
      right * (1 - this.mix * 0.3) + wetRight * this.mix,
    ];
  }
  processStereo(leftIn, rightIn) {
    const leftOut = new Float32Array(leftIn.length);
    const rightOut = new Float32Array(rightIn.length);
    const n = Math.min(leftIn.length, rightIn.length);
    for (let i = 0; i < n; i++) {
      const pair = this.processStereoSample(leftIn[i], rightIn[i]);
      leftOut[i] = pair[0];
      rightOut[i] = pair[1];
    }
    return { left: leftOut, right: rightOut };
  }
  process(input, output) {
    const result = this.processStereo(input, input);
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = (result.left[i] + result.right[i]) * 0.5;
    return out;
  }
}
export class MultiTapDelay {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.taps = options.taps ?? [
      { timeMs: 180, gainDb: -8, pan: -0.5 },
      { timeMs: 360, gainDb: -13, pan: 0.5 },
      { timeMs: 540, gainDb: -18, pan: -0.25 },
      { timeMs: 720, gainDb: -23, pan: 0.25 },
    ];
    this.mix = options.mix ?? 0.4;
    this.enabled = options.enabled ?? true;
    this.delayLine = new DelayLine(sampleRate * 2.5);
    this.filter = new Biquad(sampleRate, 'lowpass', 6200, 0.7071);
  }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  addTap(timeMs, gainDb, pan = 0) {
    this.taps.push({ timeMs: clamp(timeMs, 10, 2400), gainDb: clamp(gainDb, -48, 0), pan: clamp(pan, -1, 1) });
    return this;
  }
  clearTaps() { this.taps.length = 0; return this; }
  reset() {
    this.delayLine.reset();
    this.filter.reset();
  }
  processStereoSample(left, right) {
    if (!this.enabled) return [left, right];
    const mono = (left + right) * 0.5;
    this.delayLine.write(mono);
    let wetLeft = 0;
    let wetRight = 0;
    for (const tap of this.taps) {
      const sample = this.delayLine.readCubic((tap.timeMs / 1000) * this.sampleRate);
      const gain = dbToGain(tap.gainDb);
      const panLeft = Math.cos((tap.pan + 1) * Math.PI / 4);
      const panRight = Math.sin((tap.pan + 1) * Math.PI / 4);
      wetLeft += sample * gain * panLeft;
      wetRight += sample * gain * panRight;
    }
    const filteredLeft = this.filter.processSample(wetLeft);
    return [
      left + filteredLeft * this.mix,
      right + wetRight * this.mix,
    ];
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) {
      const pair = this.processStereoSample(input[i], input[i]);
      out[i] = (pair[0] + pair[1]) * 0.5;
    }
    return out;
  }
}
export class SlapbackDelay extends DelayPedal {
  constructor(sampleRate = 48000, options = {}) {
    super(sampleRate, {
      timeMs: options.timeMs ?? 118,
      feedback: options.feedback ?? 0.14,
      mix: options.mix ?? 0.36,
      lowpassHz: options.lowpassHz ?? 4600,
      highpassHz: 220,
      enabled: options.enabled ?? true,
    });
  }
}
export function delayPreset(sampleRate, name) {
  const presets = {
    slapback: { timeMs: 118, feedback: 0.14, mix: 0.36, lowpassHz: 4600 },
    dottedEighth: { timeMs: 375, feedback: 0.42, mix: 0.34, lowpassHz: 5400, duckAmount: 0.25 },
    ambient: { timeMs: 640, feedback: 0.62, mix: 0.42, lowpassHz: 3800, modulationDepthMs: 7, modulationRateHz: 0.45 },
    analog: { timeMs: 420, feedback: 0.48, mix: 0.38, lowpassHz: 3200, highpassHz: 260 },
    tape: { timeMs: 510, feedback: 0.55, mix: 0.4, lowpassHz: 4200, modulationDepthMs: 4, modulationRateHz: 0.8 },
    lead: { timeMs: 430, feedback: 0.36, mix: 0.3, lowpassHz: 5800, duckAmount: 0.45 },
  };
  const preset = presets[name];
  if (!preset) throw new RangeError(`unknown delay preset: ${name}`);
  return new DelayPedal(sampleRate, preset);
}
export const DELAY_PRESETS = Object.freeze(['slapback', 'dottedEighth', 'ambient', 'analog', 'tape', 'lead']);
