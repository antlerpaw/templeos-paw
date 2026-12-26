import { Biquad } from "./biquad.mjs";
import { clamp, dbToLin, linToDb, peakOf, rmsOf, validateChannels } from "./util.mjs";

export function encodeMidSide(left, right) {
  if (left.length !== right.length) throw new RangeError("stereo length mismatch");
  const mid = new Float32Array(left.length);
  const side = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) {
    mid[i] = (left[i] + right[i]) * 0.5;
    side[i] = (left[i] - right[i]) * 0.5;
  }
  return { mid, side };
}

export function decodeMidSide(mid, side) {
  if (mid.length !== side.length) throw new RangeError("mid/side length mismatch");
  const left = new Float32Array(mid.length);
  const right = new Float32Array(mid.length);
  for (let i = 0; i < mid.length; i++) {
    left[i] = mid[i] + side[i];
    right[i] = mid[i] - side[i];
  }
  return { left, right };
}

export class StereoWidener {
  constructor(options = {}) {
    this.width = clamp(options.width ?? 1, 0, 3);
    this.sideGainDb = options.sideGainDb ?? 0;
    this.midGainDb = options.midGainDb ?? 0;
    this.sampleRate = options.sampleRate ?? 48000;
    this.bassMonoFreq = options.bassMonoFreq ?? 0;
  }
  setWidth(width) {
    this.width = clamp(width, 0, 3);
    return this;
  }
  process(left, right) {
    let { mid, side } = encodeMidSide(left, right);
    if (this.bassMonoFreq > 0) {
      const lowpass = new Biquad("lowpass", this.sampleRate, this.bassMonoFreq, 0.7071, 0);
      const lowSide = lowpass.process(side);
      const nextSide = new Float32Array(side.length);
      for (let i = 0; i < side.length; i++) nextSide[i] = side[i] - lowSide[i];
      side = nextSide;
    }
    const midGain = dbToLin(this.midGainDb);
    const sideGain = this.width * dbToLin(this.sideGainDb);
    for (let i = 0; i < mid.length; i++) {
      mid[i] *= midGain;
      side[i] *= sideGain;
    }
    return decodeMidSide(mid, side);
  }
  processChannels(channelData) {
    const chans = validateChannels(channelData);
    if (chans.length === 1) return [Float32Array.from(chans[0])];
    const { left, right } = this.process(chans[0], chans[1]);
    return [left, right, ...chans.slice(2).map((ch) => Float32Array.from(ch))];
  }
}

export function panLawGains(pan, law = "constantPower") {
  const p = clamp(pan, -1, 1);
  if (law === "linear") {
    return { left: p <= 0 ? 1 : 1 - p, right: p >= 0 ? 1 : 1 + p };
  }
  if (law === "constantPower") {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle) * Math.SQRT2 * 0.70710678 * Math.SQRT2, right: Math.sin(angle) * Math.SQRT2 * 0.70710678 * Math.SQRT2 };
  }
  if (law === "minus3dB") {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === "minus6dB") {
    return { left: 0.5 * (1 - p) + (p < 0 ? -p * 0.5 : 0), right: 0.5 * (1 + p) + (p > 0 ? p * 0.5 : 0) };
  }
  throw new RangeError(`unknown pan law ${law}`);
}

export function applyPan(mono, pan, law = "constantPower") {
  const gains = panLawGains(pan, law);
  const left = new Float32Array(mono.length);
  const right = new Float32Array(mono.length);
  for (let i = 0; i < mono.length; i++) {
    left[i] = mono[i] * gains.left;
    right[i] = mono[i] * gains.right;
  }
  return { left, right };
}

export function applyBalance(left, right, balance) {
  const b = clamp(balance, -1, 1);
  const leftGain = b > 0 ? 1 - b : 1;
  const rightGain = b < 0 ? 1 + b : 1;
  const outL = new Float32Array(left.length);
  const outR = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) outL[i] = left[i] * leftGain;
  for (let i = 0; i < right.length; i++) outR[i] = right[i] * rightGain;
  return { left: outL, right: outR };
}

export function monoFoldDown(left, right, gain = 0.5) {
  const out = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) out[i] = (left[i] + right[i]) * gain;
  return out;
}

export function correlation(left, right) {
  if (left.length !== right.length || left.length === 0) return 0;
  let sumLR = 0;
  let sumLL = 0;
  let sumRR = 0;
  for (let i = 0; i < left.length; i++) {
    sumLR += left[i] * right[i];
    sumLL += left[i] * left[i];
    sumRR += right[i] * right[i];
  }
  const denom = Math.sqrt(sumLL * sumRR);
  return denom > 0 ? clamp(sumLR / denom, -1, 1) : 0;
}

export function correlationOverTime(left, right, windowSamples) {
  const out = [];
  for (let start = 0; start + windowSamples <= left.length; start += windowSamples) {
    out.push({
      start,
      correlation: correlation(
        left.subarray(start, start + windowSamples),
        right.subarray(start, start + windowSamples),
      ),
    });
  }
  return out;
}

export function stereoStats(left, right) {
  const { mid, side } = encodeMidSide(left, right);
  const mono = monoFoldDown(left, right);
  return {
    leftPeakDb: linToDb(peakOf(left)),
    rightPeakDb: linToDb(peakOf(right)),
    leftRmsDb: linToDb(rmsOf(left)),
    rightRmsDb: linToDb(rmsOf(right)),
    midRmsDb: linToDb(rmsOf(mid)),
    sideRmsDb: linToDb(rmsOf(side)),
    sideToMidDb: linToDb(rmsOf(side) / Math.max(rmsOf(mid), 1e-12)),
    correlation: correlation(left, right),
    monoPeakDb: linToDb(peakOf(mono)),
    monoRmsDb: linToDb(rmsOf(mono)),
    balanceDb: linToDb(rmsOf(right) / Math.max(rmsOf(left), 1e-12)),
  };
}

export function monoCompatibility(left, right) {
  const stats = stereoStats(left, right);
  const warnings = [];
  if (stats.correlation < 0) warnings.push("negative correlation: phase cancellation in mono");
  if (stats.correlation < 0.3 && stats.sideToMidDb > -6) {
    warnings.push("very wide image may collapse in mono");
  }
  if (Math.abs(stats.balanceDb) > 6) warnings.push("strong left/right imbalance");
  return {
    correlation: stats.correlation,
    monoRmsDb: stats.monoRmsDb,
    sideToMidDb: stats.sideToMidDb,
    compatible: stats.correlation >= 0,
    warnings,
  };
}

export class MidSideEQ {
  constructor(sampleRate, midEq, sideEq) {
    this.sampleRate = sampleRate;
    this.midEq = midEq;
    this.sideEq = sideEq;
  }
  process(left, right) {
    const { mid, side } = encodeMidSide(left, right);
    const processedMid = this.midEq ? this.midEq.clone().process(mid) : mid;
    const processedSide = this.sideEq ? this.sideEq.clone().process(side) : side;
    return decodeMidSide(processedMid, processedSide);
  }
  processChannels(channelData) {
    const chans = validateChannels(channelData);
    if (chans.length < 2) return chans.map((ch) => Float32Array.from(ch));
    const { left, right } = this.process(chans[0], chans[1]);
    return [left, right];
  }
}

export function haasWidener(mono, sampleRate, delayMs = 12, sideGain = 0.7) {
  const delay = Math.max(1, Math.round((delayMs / 1000) * sampleRate));
  const left = Float32Array.from(mono);
  const right = new Float32Array(mono.length);
  for (let i = 0; i < mono.length; i++) {
    right[i] = i >= delay ? mono[i - delay] * sideGain : 0;
  }
  return { left, right, delaySamples: delay };
}

export function swapChannels(left, right) {
  return { left: Float32Array.from(right), right: Float32Array.from(left) };
}

export function invertPolarity(input) {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = -input[i];
  return out;
}

export function channelGainDb(channelData, gainsDb) {
  return channelData.map((ch, i) => {
    const gain = dbToLin(gainsDb[i] ?? 0);
    const out = new Float32Array(ch.length);
    for (let s = 0; s < ch.length; s++) out[s] = ch[s] * gain;
    return out;
  });
}

export function stereoToMonoMidSideBalance(left, right, width) {
  const widener = new StereoWidener({ width });
  return widener.process(left, right);
}
