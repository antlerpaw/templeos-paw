import { clamp, seededRandom } from "./util.mjs";

export const DITHER_TYPES = ["none", "rpdf", "tpdf", "tpdfHighpass", "noiseShaped"];

export const NOISE_SHAPING_FILTERS = {
  none: [],
  firstOrder: [1],
  fWeighted: [1.547, -0.982],
  modifiedEWeighted: [1.623, -0.982],
  improvedEWeighted: [1.623, -0.982, 0.109],
  lipshitz: [2.033, -2.165, 1.959, -1.590, 0.6149],
  wannamaker3: [1.623, -0.982, 0.109],
  wannamaker9: [2.412, -3.370, 3.937, -4.174, 3.353, -2.205, 1.281, -0.442, 0.033],
};

export function quantizationStep(bits) {
  if (![8, 12, 16, 20, 24, 32].includes(bits)) throw new RangeError("unsupported bit depth");
  return 2 / Math.pow(2, bits);
}

export function maxQuantizedValue(bits) {
  return 1 - quantizationStep(bits);
}

export function quantizeSample(x, bits) {
  const step = quantizationStep(bits);
  const max = maxQuantizedValue(bits);
  const q = Math.round(clamp(x, -1, max) / step) * step;
  return clamp(q, -1, max);
}

export function floatToIntSample(x, bits) {
  const scale = Math.pow(2, bits - 1);
  const max = scale - 1;
  const min = -scale;
  return clamp(Math.round(clamp(x, -1, 1) * scale), min, max);
}

export function intToFloatSample(value, bits) {
  return value / Math.pow(2, bits - 1);
}

export class Ditherer {
  constructor(options = {}) {
    this.bits = options.bits ?? 16;
    this.type = options.type ?? "tpdf";
    this.shaping = options.shaping ?? "fWeighted";
    this.seed = options.seed ?? 987654321;
    this.random = seededRandom(this.seed);
    this.prevRandom = 0;
    this.errorHistory = new Float64Array(16);
    this.sampleRate = options.sampleRate ?? 48000;
    if (!DITHER_TYPES.includes(this.type)) throw new RangeError(`unknown dither ${this.type}`);
    if (!(this.shaping in NOISE_SHAPING_FILTERS)) {
      throw new RangeError(`unknown shaping ${this.shaping}`);
    }
  }
  reset(seed = this.seed) {
    this.random = seededRandom(seed);
    this.prevRandom = 0;
    this.errorHistory.fill(0);
  }
  ditherNoise(step) {
    switch (this.type) {
      case "none":
      case "noiseShaped":
        return (this.random() + this.random() - 1) * step;
      case "rpdf":
        return (this.random() - 0.5) * step;
      case "tpdf":
        return (this.random() + this.random() - 1) * step;
      case "tpdfHighpass": {
        const current = this.random() - 0.5;
        const noise = (current - this.prevRandom) * step;
        this.prevRandom = current;
        return noise;
      }
      default:
        return 0;
    }
  }
  shapedFeedback() {
    const coeffs = NOISE_SHAPING_FILTERS[this.shaping] ?? [];
    let feedback = 0;
    for (let i = 0; i < coeffs.length; i++) {
      feedback += coeffs[i] * this.errorHistory[i];
    }
    return feedback;
  }
  pushError(error) {
    for (let i = this.errorHistory.length - 1; i > 0; i--) {
      this.errorHistory[i] = this.errorHistory[i - 1];
    }
    this.errorHistory[0] = error;
  }
  processSample(x) {
    const step = quantizationStep(this.bits);
    if (this.type === "none") return quantizeSample(x, this.bits);
    let input = x + this.ditherNoise(step);
    if (this.type === "noiseShaped") {
      input -= this.shapedFeedback();
    }
    const quantized = quantizeSample(input, this.bits);
    if (this.type === "noiseShaped") {
      this.pushError(quantized - input);
    }
    return quantized;
  }
  process(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  processChannels(channelData) {
    return channelData.map((ch, index) => {
      const clone = new Ditherer({
        bits: this.bits,
        type: this.type,
        shaping: this.shaping,
        seed: this.seed + index * 7919,
        sampleRate: this.sampleRate,
      });
      return clone.process(ch);
    });
  }
  processToInt(input) {
    const quantized = this.process(input);
    const out = new Int32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = floatToIntSample(quantized[i], this.bits);
    return out;
  }
}

export function ditherAndQuantize(input, bits = 16, type = "tpdf", shaping = "fWeighted") {
  return new Ditherer({ bits, type, shaping }).process(input);
}

export function quantizationError(input, quantized) {
  if (input.length !== quantized.length) throw new RangeError("length mismatch");
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = quantized[i] - input[i];
  return out;
}

export function quantizationSnrDb(input, bits = 16, type = "tpdf") {
  const quantized = ditherAndQuantize(input, bits, type);
  let signalPower = 0;
  let errorPower = 0;
  for (let i = 0; i < input.length; i++) {
    signalPower += input[i] * input[i];
    const err = quantized[i] - input[i];
    errorPower += err * err;
  }
  if (errorPower <= 0) return Infinity;
  return 10 * Math.log10(signalPower / errorPower);
}

export function theoreticalSnrDb(bits) {
  return 6.0206 * bits + 1.7609;
}

export function bitDepthFromSnr(snrDb) {
  return (snrDb - 1.7609) / 6.0206;
}

export function isQuantizedTo(input, bits) {
  const step = quantizationStep(bits);
  for (let i = 0; i < input.length; i++) {
    const ratio = input[i] / step;
    if (Math.abs(ratio - Math.round(ratio)) > 1e-4) return false;
  }
  return true;
}
