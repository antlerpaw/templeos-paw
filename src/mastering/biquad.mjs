import { TAU, assertSampleRate, clamp, dbToLin, linToDb } from "./util.mjs";

export const BIQUAD_TYPES = [
  "lowpass",
  "highpass",
  "bandpass",
  "notch",
  "allpass",
  "peaking",
  "lowshelf",
  "highshelf",
];

export function designBiquad(type, sampleRate, freq, q = 0.7071067811865476, gainDb = 0) {
  assertSampleRate(sampleRate);
  if (!BIQUAD_TYPES.includes(type)) throw new RangeError(`unknown biquad ${type}`);
  const f = clamp(freq, 5, sampleRate / 2 - 5);
  const qq = clamp(q, 0.05, 40);
  const omega = (TAU * f) / sampleRate;
  const cosW = Math.cos(omega);
  const sinW = Math.sin(omega);
  const alpha = sinW / (2 * qq);
  const A = dbToLin(gainDb / 2);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;
  switch (type) {
    case "lowpass":
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "highpass":
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "bandpass":
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "notch":
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "allpass":
      b0 = 1 - alpha;
      b1 = -2 * cosW;
      b2 = 1 + alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "peaking":
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
      break;
    case "lowshelf": {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cosW + sq);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW);
      b2 = A * (A + 1 - (A - 1) * cosW - sq);
      a0 = A + 1 + (A - 1) * cosW + sq;
      a1 = -2 * (A - 1 + (A + 1) * cosW);
      a2 = A + 1 + (A - 1) * cosW - sq;
      break;
    }
    case "highshelf": {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cosW + sq);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW);
      b2 = A * (A + 1 + (A - 1) * cosW - sq);
      a0 = A + 1 - (A - 1) * cosW + sq;
      a1 = 2 * (A - 1 - (A + 1) * cosW);
      a2 = A + 1 - (A - 1) * cosW - sq;
      break;
    }
  }
  return normalizeCoeffs({ b0, b1, b2, a0, a1, a2, type, freq: f, q: qq, gainDb, sampleRate });
}

export function normalizeCoeffs(c) {
  const inv = 1 / c.a0;
  return {
    ...c,
    b0: c.b0 * inv,
    b1: c.b1 * inv,
    b2: c.b2 * inv,
    a0: 1,
    a1: c.a1 * inv,
    a2: c.a2 * inv,
  };
}

export function qFromBandwidth(bandwidthOctaves) {
  const bw = clamp(bandwidthOctaves, 0.01, 8);
  const t = Math.pow(2, bw);
  return Math.sqrt(t) / (t - 1);
}

export function bandwidthFromQ(q) {
  const qq = clamp(q, 0.05, 40);
  const inner = 1 / (2 * qq * qq) + 1;
  return (2 / Math.LN2) * Math.asinh(Math.sqrt(Math.max(inner - 1, 0)) / 2) * 2;
}

export function qFromSlope(slope, gainDb) {
  const A = dbToLin(gainDb / 2);
  const s = clamp(slope, 0.1, 4);
  const term = (A + 1 / A) * (1 / s - 1) + 2;
  return 1 / Math.sqrt(Math.max(term, 0.01));
}

export class Biquad {
  constructor(type = "peaking", sampleRate = 48000, freq = 1000, q = 1, gainDb = 0) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.type = type;
    this.freq = freq;
    this.q = q;
    this.gainDb = gainDb;
    this.coeffs = designBiquad(type, sampleRate, freq, q, gainDb);
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.enabled = true;
  }
  setParams({ type, freq, q, gainDb, sampleRate } = {}) {
    if (type !== undefined) this.type = type;
    if (freq !== undefined) this.freq = freq;
    if (q !== undefined) this.q = q;
    if (gainDb !== undefined) this.gainDb = gainDb;
    if (sampleRate !== undefined) this.sampleRate = assertSampleRate(sampleRate);
    this.coeffs = designBiquad(this.type, this.sampleRate, this.freq, this.q, this.gainDb);
    return this;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const c = this.coeffs;
    const y = c.b0 * x + c.b1 * this.x1 + c.b2 * this.x2 - c.a1 * this.y1 - c.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
  process(input, out = null) {
    const y = out ?? new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) y[i] = this.processSample(input[i]);
    return y;
  }
  processInPlace(input) {
    return this.process(input, input);
  }
  responseAt(freq) {
    return biquadResponse(this.coeffs, freq, this.sampleRate);
  }
  magnitudeDbAt(freq) {
    return linToDb(this.responseAt(freq).magnitude);
  }
  clone() {
    const copy = new Biquad(this.type, this.sampleRate, this.freq, this.q, this.gainDb);
    copy.enabled = this.enabled;
    return copy;
  }
}

export function biquadResponse(coeffs, freq, sampleRate) {
  assertSampleRate(sampleRate);
  const omega = (TAU * clamp(freq, 0, sampleRate / 2)) / sampleRate;
  const cos1 = Math.cos(omega);
  const sin1 = Math.sin(omega);
  const cos2 = Math.cos(2 * omega);
  const sin2 = Math.sin(2 * omega);
  const numRe = coeffs.b0 + coeffs.b1 * cos1 + coeffs.b2 * cos2;
  const numIm = -(coeffs.b1 * sin1 + coeffs.b2 * sin2);
  const denRe = 1 + coeffs.a1 * cos1 + coeffs.a2 * cos2;
  const denIm = -(coeffs.a1 * sin1 + coeffs.a2 * sin2);
  const denMag2 = denRe * denRe + denIm * denIm;
  const re = (numRe * denRe + numIm * denIm) / denMag2;
  const im = (numIm * denRe - numRe * denIm) / denMag2;
  return {
    real: re,
    imag: im,
    magnitude: Math.hypot(re, im),
    magnitudeDb: linToDb(Math.hypot(re, im)),
    phase: Math.atan2(im, re),
  };
}

export function cascadeResponse(filters, freq, sampleRate) {
  let re = 1;
  let im = 0;
  for (const filter of filters) {
    const coeffs = filter.coeffs ?? filter;
    const r = biquadResponse(coeffs, freq, sampleRate);
    const nextRe = re * r.real - im * r.imag;
    const nextIm = re * r.imag + im * r.real;
    re = nextRe;
    im = nextIm;
  }
  return {
    real: re,
    imag: im,
    magnitude: Math.hypot(re, im),
    magnitudeDb: linToDb(Math.hypot(re, im)),
    phase: Math.atan2(im, re),
  };
}

export class BiquadCascade {
  constructor(filters = []) {
    this.filters = [...filters];
  }
  add(filter) {
    this.filters.push(filter);
    return this;
  }
  remove(index) {
    this.filters.splice(index, 1);
    return this;
  }
  clear() {
    this.filters.length = 0;
    return this;
  }
  reset() {
    for (const f of this.filters) f.reset();
  }
  process(input) {
    let current = Float32Array.from(input);
    for (const filter of this.filters) current = filter.process(current);
    return current;
  }
  processSample(x) {
    let y = x;
    for (const filter of this.filters) y = filter.processSample(y);
    return y;
  }
  magnitudeDbAt(freq, sampleRate) {
    return cascadeResponse(this.filters, freq, sampleRate).magnitudeDb;
  }
  responseCurve(freqs, sampleRate) {
    return freqs.map((f) => ({ freq: f, db: this.magnitudeDbAt(f, sampleRate) }));
  }
  clone() {
    return new BiquadCascade(this.filters.map((f) => f.clone()));
  }
}

export function butterworthQs(order) {
  if (![1, 2, 3, 4, 5, 6, 7, 8].includes(order)) {
    throw new RangeError("butterworth order 1..8");
  }
  const qs = [];
  const sections = Math.floor(order / 2);
  for (let k = 1; k <= sections; k++) {
    const angle = (Math.PI * (2 * k - 1)) / (2 * order);
    qs.push(1 / (2 * Math.cos(angle)));
  }
  return qs;
}

export function butterworthCascade(type, sampleRate, freq, order = 4) {
  if (type !== "lowpass" && type !== "highpass") {
    throw new RangeError("butterworth lowpass/highpass only");
  }
  const cascade = new BiquadCascade();
  if (order % 2 === 1) {
    cascade.add(new FirstOrderAsBiquad(type, sampleRate, freq));
  }
  for (const q of butterworthQs(order)) {
    cascade.add(new Biquad(type, sampleRate, freq, q, 0));
  }
  return cascade;
}

export class FirstOrderAsBiquad {
  constructor(type, sampleRate, freq) {
    this.type = type;
    this.sampleRate = assertSampleRate(sampleRate);
    this.freq = freq;
    const omega = (TAU * clamp(freq, 5, sampleRate / 2 - 5)) / sampleRate;
    const k = Math.tan(omega / 2);
    if (type === "lowpass") {
      this.coeffs = normalizeCoeffs({
        b0: k / (1 + k),
        b1: k / (1 + k),
        b2: 0,
        a0: 1,
        a1: (k - 1) / (k + 1),
        a2: 0,
      });
    } else if (type === "highpass") {
      this.coeffs = normalizeCoeffs({
        b0: 1 / (1 + k),
        b1: -1 / (1 + k),
        b2: 0,
        a0: 1,
        a1: (k - 1) / (k + 1),
        a2: 0,
      });
    } else {
      throw new RangeError("first order lowpass/highpass only");
    }
    this.x1 = 0;
    this.y1 = 0;
    this.enabled = true;
  }
  reset() {
    this.x1 = 0;
    this.y1 = 0;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const c = this.coeffs;
    const y = c.b0 * x + c.b1 * this.x1 - c.a1 * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }
  process(input, out = null) {
    const y = out ?? new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) y[i] = this.processSample(input[i]);
    return y;
  }
  clone() {
    return new FirstOrderAsBiquad(this.type, this.sampleRate, this.freq);
  }
  magnitudeDbAt(freq) {
    return linToDb(biquadResponse(this.coeffs, freq, this.sampleRate).magnitude);
  }
}

export class ParametricEQ {
  constructor(sampleRate = 48000, bands = []) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.bands = bands.map((band) => this.makeBand(band));
  }
  makeBand(band) {
    return {
      id: band.id ?? `band-${this.bands?.length ?? 0}-${Math.round(band.freq ?? 1000)}`,
      type: band.type ?? "peaking",
      freq: band.freq ?? 1000,
      q: band.q ?? 1,
      gainDb: band.gainDb ?? 0,
      enabled: band.enabled ?? true,
      filter: new Biquad(
        band.type ?? "peaking",
        this.sampleRate,
        band.freq ?? 1000,
        band.q ?? 1,
        band.gainDb ?? 0,
      ),
    };
  }
  addBand(band) {
    const made = this.makeBand(band);
    made.filter.enabled = made.enabled;
    this.bands.push(made);
    return made;
  }
  removeBand(id) {
    const idx = this.bands.findIndex((b) => b.id === id);
    if (idx >= 0) this.bands.splice(idx, 1);
    return idx >= 0;
  }
  updateBand(id, patch) {
    const band = this.bands.find((b) => b.id === id);
    if (!band) throw new RangeError(`no band ${id}`);
    Object.assign(band, patch);
    band.filter.setParams({
      type: band.type,
      freq: band.freq,
      q: band.q,
      gainDb: band.gainDb,
      sampleRate: this.sampleRate,
    });
    band.filter.enabled = band.enabled;
    return band;
  }
  setSampleRate(sampleRate) {
    this.sampleRate = assertSampleRate(sampleRate);
    for (const band of this.bands) {
      band.filter.setParams({ sampleRate });
    }
  }
  reset() {
    for (const band of this.bands) band.filter.reset();
  }
  process(input) {
    let current = Float32Array.from(input);
    for (const band of this.bands) {
      if (band.enabled) current = band.filter.process(current);
    }
    return current;
  }
  processChannels(channelData) {
    return channelData.map((ch) => {
      const clone = this.clone();
      return clone.process(ch);
    });
  }
  magnitudeDbAt(freq) {
    const filters = this.bands.filter((b) => b.enabled).map((b) => b.filter);
    return cascadeResponse(filters, freq, this.sampleRate).magnitudeDb;
  }
  responseCurve(points = 64, minFreq = 20, maxFreq = 20000) {
    const out = [];
    const ratio = maxFreq / minFreq;
    for (let i = 0; i < points; i++) {
      const freq = minFreq * Math.pow(ratio, i / Math.max(points - 1, 1));
      out.push({ freq, db: this.magnitudeDbAt(freq) });
    }
    return out;
  }
  clone() {
    const eq = new ParametricEQ(this.sampleRate, []);
    for (const band of this.bands) eq.addBand({ ...band });
    return eq;
  }
  toJSON() {
    return {
      sampleRate: this.sampleRate,
      bands: this.bands.map(({ id, type, freq, q, gainDb, enabled }) => ({
        id,
        type,
        freq,
        q,
        gainDb,
        enabled,
      })),
    };
  }
  static fromJSON(json) {
    return new ParametricEQ(json.sampleRate, json.bands);
  }
}

export function graphicEqBands(gainsDb, sampleRate = 48000) {
  const centers = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  if (gainsDb.length !== centers.length) {
    throw new RangeError("graphic EQ needs 10 gains");
  }
  const bands = centers.map((freq, i) => ({
    id: `g${freq}`,
    type: i === 0 ? "lowshelf" : i === centers.length - 1 ? "highshelf" : "peaking",
    freq,
    q: 1.41,
    gainDb: gainsDb[i],
  }));
  return new ParametricEQ(sampleRate, bands);
}

export function dcBlocker(sampleRate, freq = 5) {
  return new Biquad("highpass", sampleRate, freq, 0.7071, 0);
}

export function rumbleFilter(sampleRate, freq = 30, order = 4) {
  return butterworthCascade("highpass", sampleRate, freq, order);
}

export function airShelf(sampleRate, gainDb = 2, freq = 12000) {
  return new Biquad("highshelf", sampleRate, freq, 0.5, gainDb);
}

export function tiltEq(sampleRate, tiltDb) {
  const eq = new ParametricEQ(sampleRate, [
    { id: "tilt-low", type: "lowshelf", freq: 200, q: 0.5, gainDb: -tiltDb / 2 },
    { id: "tilt-high", type: "highshelf", freq: 4000, q: 0.5, gainDb: tiltDb / 2 },
  ]);
  return eq;
}

export function impulseResponse(filter, length = 1024) {
  const input = new Float32Array(length);
  input[0] = 1;
  const clone = filter.clone ? filter.clone() : filter;
  if (clone.reset) clone.reset();
  return clone.process(input);
}
