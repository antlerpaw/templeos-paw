import { Biquad, OnePole, Rng, clamp, clamp01, fftConvolve, lerp, peakOf, rmsOf } from "./util.mjs";
export const HALL_PRESETS = {
  cathedral: { rt60: 5.8, sizeM: 42, damping: 0.32, predelayMs: 38, earlyGain: 0.35, diffusion: 0.92 },
  concertHall: { rt60: 2.6, sizeM: 28, damping: 0.42, predelayMs: 24, earlyGain: 0.5, diffusion: 0.88 },
  chamberHall: { rt60: 1.7, sizeM: 17, damping: 0.48, predelayMs: 16, earlyGain: 0.58, diffusion: 0.84 },
  recitalRoom: { rt60: 1.15, sizeM: 11, damping: 0.55, predelayMs: 11, earlyGain: 0.66, diffusion: 0.78 },
  studio: { rt60: 0.55, sizeM: 6, damping: 0.68, predelayMs: 6, earlyGain: 0.75, diffusion: 0.7 },
  plate: { rt60: 2.2, sizeM: 8, damping: 0.25, predelayMs: 4, earlyGain: 0.2, diffusion: 0.96 },
  salon: { rt60: 1.35, sizeM: 13, damping: 0.6, predelayMs: 13, earlyGain: 0.62, diffusion: 0.8 },
  none: { rt60: 0.05, sizeM: 3, damping: 0.9, predelayMs: 0, earlyGain: 0, diffusion: 0.5 },
};
export function earlyReflections(sizeM, sampleRate, rng, count = 18) {
  const speedOfSound = 343;
  const reflections = [];
  const walls = [
    { name: "floor", distance: 1.1, absorption: 0.25 },
    { name: "ceiling", distance: sizeM * 0.32, absorption: 0.35 },
    { name: "leftWall", distance: sizeM * 0.28, absorption: 0.3 },
    { name: "rightWall", distance: sizeM * 0.31, absorption: 0.3 },
    { name: "backWall", distance: sizeM * 0.75, absorption: 0.45 },
    { name: "stageShell", distance: 2.4, absorption: 0.12 },
  ];
  for (const wall of walls) {
    const delaySec = 2 * wall.distance / speedOfSound;
    reflections.push({
      name: wall.name,
      delaySamples: Math.round(delaySec * sampleRate),
      gain: (1 - wall.absorption) / (1 + wall.distance * 0.32),
      pan: wall.name === "leftWall" ? -0.7 : wall.name === "rightWall" ? 0.7 : rng.range(-0.3, 0.3),
      lowpassHz: 9000 - wall.absorption * 7000,
    });
  }
  for (let i = walls.length; i < count; i++) {
    const distance = rng.range(sizeM * 0.35, sizeM * 1.5);
    reflections.push({
      name: `scatter${i}`,
      delaySamples: Math.round(2 * distance / speedOfSound * sampleRate),
      gain: rng.range(0.08, 0.3) / (1 + distance * 0.12),
      pan: rng.range(-0.9, 0.9),
      lowpassHz: rng.range(1800, 6500),
    });
  }
  return reflections.sort((a, b) => a.delaySamples - b.delaySamples);
}
export function generateImpulseResponse(options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const preset = HALL_PRESETS[options.hall ?? "concertHall"];
  if (!preset) throw new Error(`unknown hall: ${options.hall}`);
  const rt60 = options.rt60 ?? preset.rt60;
  const damping = clamp01(options.damping ?? preset.damping);
  const sizeM = options.sizeM ?? preset.sizeM;
  const diffusion = clamp01(options.diffusion ?? preset.diffusion);
  const predelayMs = options.predelayMs ?? preset.predelayMs;
  const durationSec = options.durationSec ?? Math.min(6, Math.max(0.12, rt60 * 1.05));
  const frames = Math.ceil(durationSec * sampleRate);
  const predelay = Math.round(predelayMs / 1000 * sampleRate);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const rng = new Rng(options.seed ?? 1234);
  const reflections = earlyReflections(sizeM, sampleRate, rng, options.earlyCount ?? 18);
  for (const refl of reflections) {
    const pos = predelay + refl.delaySamples;
    if (pos >= frames) continue;
    const gain = refl.gain * (options.earlyGain ?? preset.earlyGain);
    const spread = Math.max(1, Math.round(sampleRate * 0.0012 * (1 - diffusion + 0.3)));
    for (let s = 0; s < spread && pos + s < frames; s++) {
      const tap = gain * Math.exp(-s / spread) * (s === 0 ? 1 : rng.range(-0.5, 0.5));
      left[pos + s] += tap * (1 - Math.max(0, refl.pan));
      right[pos + s] += tap * (1 + Math.min(0, refl.pan));
    }
  }
  const buildTail = (channelRng) => {
    const tail = new Float32Array(frames);
    const lpState = { y: 0 };
    const hp = new Biquad(sampleRate).design("highpass", 90, 0.6);
    let modalPhase = channelRng.range(0, Math.PI * 2);
    const modalFreq = 110 / Math.sqrt(sizeM / 10);
    for (let i = predelay; i < frames; i++) {
      const t = (i - predelay) / sampleRate;
      const envelope = Math.pow(10, -3 * t / rt60);
      const buildUp = 1 - Math.exp(-t / (0.02 + diffusion * 0.05));
      const cutoff = lerp(12500, 900, clamp01(t / rt60)) * (1 - damping * 0.55);
      const a = 1 - Math.exp(-2 * Math.PI * cutoff / sampleRate);
      const white = channelRng.range(-1, 1);
      lpState.y += a * (white - lpState.y);
      modalPhase += 2 * Math.PI * modalFreq / sampleRate;
      const modal = Math.sin(modalPhase) * 0.06 * Math.exp(-t * 2.2);
      tail[i] = hp.process(lpState.y * 1.9 + modal) * envelope * buildUp;
    }
    return tail;
  };
  const tailL = buildTail(new Rng((options.seed ?? 1234) + 101));
  const tailR = buildTail(new Rng((options.seed ?? 1234) + 707));
  const tailGain = options.tailGain ?? 0.85;
  for (let i = 0; i < frames; i++) {
    left[i] += tailL[i] * tailGain;
    right[i] += tailR[i] * tailGain;
  }
  const energy = Math.sqrt(rmsOf(left) ** 2 + rmsOf(right) ** 2);
  if (energy > 0) {
    const target = options.normalizeTo ?? 0.22;
    const g = target / energy * 0.12;
    for (let i = 0; i < frames; i++) { left[i] *= g; right[i] *= g; }
  }
  return {
    left, right, sampleRate, rt60, durationSec, predelayMs,
    hall: options.hall ?? "concertHall", reflections,
    peak: Math.max(peakOf(left), peakOf(right)),
  };
}
export function estimateRt60(ir, sampleRate) {
  const mono = new Float32Array(ir.length);
  for (let i = 0; i < ir.length; i++) mono[i] = ir[i] * ir[i];
  const total = mono.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let cumulative = 0;
  const decay = new Float32Array(ir.length);
  for (let i = ir.length - 1; i >= 0; i--) {
    cumulative += mono[i];
    decay[i] = 10 * Math.log10(cumulative / total);
  }
  const findTime = (db) => {
    for (let i = 0; i < decay.length; i++) if (decay[i] <= db) return i / sampleRate;
    return ir.length / sampleRate;
  };
  const t5 = findTime(-5);
  const t35 = findTime(-35);
  return Math.max(0, (t35 - t5) * 2);
}
export class ConvolutionReverb {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.wet = clamp01(options.wet ?? 0.28);
    this.dry = clamp01(options.dry ?? 1);
    this.ir = generateImpulseResponse({ ...options, sampleRate: this.sampleRate });
    this.lowCut = new Biquad(this.sampleRate).design("highpass", options.lowCutHz ?? 80, 0.7);
    this.lowCutR = new Biquad(this.sampleRate).design("highpass", options.lowCutHz ?? 80, 0.7);
    this.highCut = new Biquad(this.sampleRate).design("lowpass", options.highCutHz ?? 11000, 0.7);
    this.highCutR = new Biquad(this.sampleRate).design("lowpass", options.highCutHz ?? 11000, 0.7);
  }
  setHall(hall, options = {}) {
    this.ir = generateImpulseResponse({ ...options, hall, sampleRate: this.sampleRate });
    return this.ir;
  }
  processBuffer(left, right, options = {}) {
    const wet = clamp01(options.wet ?? this.wet);
    const dry = clamp01(options.dry ?? this.dry);
    const sendL = Float32Array.from(left);
    const sendR = Float32Array.from(right);
    for (let i = 0; i < sendL.length; i++) {
      sendL[i] = this.highCut.process(this.lowCut.process(sendL[i]));
      sendR[i] = this.highCutR.process(this.lowCutR.process(sendR[i]));
    }
    const wetL = fftConvolve(sendL, this.ir.left);
    const wetR = fftConvolve(sendR, this.ir.right);
    const crossL = fftConvolve(sendR, this.ir.left);
    const crossR = fftConvolve(sendL, this.ir.right);
    const length = options.tail ? wetL.length : left.length;
    const outL = new Float32Array(length);
    const outR = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const dryL = i < left.length ? left[i] * dry : 0;
      const dryR = i < right.length ? right[i] * dry : 0;
      outL[i] = dryL + (wetL[i] * 0.82 + crossL[i] * 0.18) * wet;
      outR[i] = dryR + (wetR[i] * 0.82 + crossR[i] * 0.18) * wet;
    }
    return { left: outL, right: outR, sampleRate: this.sampleRate, wet, ir: this.ir };
  }
}
export class FeedbackDelayNetwork {
  constructor(sampleRate = 44100, options = {}) {
    this.sampleRate = sampleRate;
    this.rt60 = options.rt60 ?? 1.8;
    this.damping = clamp01(options.damping ?? 0.45);
    const baseDelays = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116];
    const scale = sampleRate / 44100;
    this.lines = baseDelays.map((d, i) => ({
      buf: new Float32Array(Math.round(d * scale)),
      pos: 0,
      lp: new OnePole(sampleRate, 6500 - i * 420),
      gain: Math.pow(10, -3 * (d / sampleRate) / this.rt60),
    }));
    this.wet = clamp01(options.wet ?? 0.25);
  }
  processStereo(l, r) {
    const inputs = this.lines.map((line, i) => {
      const delayed = line.buf[line.pos];
      return line.lp.process(delayed) * line.gain * (i % 2 ? 1 : 1);
    });
    const sum = inputs.reduce((a, b) => a + b, 0);
    this.lines.forEach((line, i) => {
      const feedback = (2 / this.lines.length) * sum - inputs[i];
      const input = (i % 2 === 0 ? l : r) * 0.35;
      line.buf[line.pos] = input + feedback * (1 - this.damping * 0.25);
      line.pos = (line.pos + 1) % line.buf.length;
    });
    const wetL = inputs.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0) * 0.5;
    const wetR = inputs.filter((_, i) => i % 2 === 1).reduce((a, b) => a + b, 0) * 0.5;
    return [l + wetL * this.wet, r + wetR * this.wet];
  }
  processBuffer(left, right) {
    for (let i = 0; i < left.length; i++) {
      const [l, r] = this.processStereo(left[i], right[i]);
      left[i] = l; right[i] = r;
    }
    return { left, right };
  }
  reset() {
    for (const line of this.lines) { line.buf.fill(0); line.lp.reset(); line.pos = 0; }
  }
}
export function hallReport(hall = "concertHall", sampleRate = 44100) {
  const ir = generateImpulseResponse({ hall, sampleRate });
  return {
    hall,
    rt60Target: ir.rt60,
    rt60MeasuredLeft: estimateRt60(ir.left, sampleRate),
    rt60MeasuredRight: estimateRt60(ir.right, sampleRate),
    durationSec: ir.durationSec,
    predelayMs: ir.predelayMs,
    earlyReflections: ir.reflections.length,
    peak: ir.peak,
    rms: Math.sqrt((rmsOf(ir.left) ** 2 + rmsOf(ir.right) ** 2) / 2),
  };
}
export { clamp };
