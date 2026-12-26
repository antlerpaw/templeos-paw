export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (gain <= 0) return -Infinity;
  return 20 * Math.log10(gain);
}
export function makeRng(seed = 1) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return function rng() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state = state >>> 0;
    return state / 4294967296;
  };
}
export function seededNoise(length, seed = 1, amplitude = 1) {
  const rng = makeRng(seed);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = (rng() * 2 - 1) * amplitude;
  return out;
}
export function sineBuffer(length, frequency, sampleRate, amplitude = 1, phase = 0) {
  const out = new Float32Array(length);
  const step = (2 * Math.PI * frequency) / sampleRate;
  for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin(phase + step * i);
  return out;
}
export function bufferPeak(buffer) {
  let peak = 0;
  for (let i = 0; i < buffer.length; i++) peak = Math.max(peak, Math.abs(buffer[i]));
  return peak;
}
export function bufferRms(buffer) {
  if (buffer.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}
export function bufferDcOffset(buffer) {
  if (buffer.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i];
  return sum / buffer.length;
}
export function removeDcOffset(buffer) {
  const dc = bufferDcOffset(buffer);
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] - dc;
  return out;
}
export function normalizeBuffer(buffer, targetPeak = 0.99) {
  const peak = bufferPeak(buffer);
  const out = new Float32Array(buffer.length);
  if (peak === 0) return out;
  const gain = targetPeak / peak;
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export function mixBuffers(buffers, gains = null) {
  let length = 0;
  for (const b of buffers) length = Math.max(length, b.length);
  const out = new Float32Array(length);
  buffers.forEach((buffer, index) => {
    const gain = gains ? gains[index] ?? 1 : 1;
    for (let i = 0; i < buffer.length; i++) out[i] += buffer[i] * gain;
  });
  return out;
}
export function applyGain(buffer, gain) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export function fadeIn(buffer, fadeSamples) {
  const out = new Float32Array(buffer);
  const n = Math.min(fadeSamples, out.length);
  for (let i = 0; i < n; i++) out[i] *= i / Math.max(1, n);
  return out;
}
export function fadeOut(buffer, fadeSamples) {
  const out = new Float32Array(buffer);
  const n = Math.min(fadeSamples, out.length);
  for (let i = 0; i < n; i++) out[out.length - 1 - i] *= i / Math.max(1, n);
  return out;
}
export function crossfadeBuffers(a, b, overlap) {
  const n = Math.min(overlap, a.length, b.length);
  const out = new Float32Array(a.length + b.length - n);
  out.set(a.subarray(0, a.length - n), 0);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const gainA = Math.cos(t * Math.PI * 0.5);
    const gainB = Math.sin(t * Math.PI * 0.5);
    out[a.length - n + i] = a[a.length - n + i] * gainA + b[i] * gainB;
  }
  out.set(b.subarray(n), a.length);
  return out;
}
export class OnePoleLowpass {
  constructor(sampleRate, cutoffHz) {
    this.sampleRate = sampleRate;
    this.state = 0;
    this.setCutoff(cutoffHz);
  }
  setCutoff(cutoffHz) {
    const fc = clamp(cutoffHz, 1, this.sampleRate * 0.49);
    this.coefficient = 1 - Math.exp((-2 * Math.PI * fc) / this.sampleRate);
    this.cutoffHz = fc;
  }
  process(input) {
    this.state += this.coefficient * (input - this.state);
    return this.state;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
  reset() { this.state = 0; }
}
export class DcBlocker {
  constructor(sampleRate, cutoffHz = 10) {
    this.r = Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
    this.prevIn = 0;
    this.prevOut = 0;
  }
  process(input) {
    const out = input - this.prevIn + this.r * this.prevOut;
    this.prevIn = input;
    this.prevOut = out;
    return out;
  }
  reset() { this.prevIn = 0; this.prevOut = 0; }
}
export class Biquad {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
    this.type = "bypass";
  }
  setCoefficients(b0, b1, b2, a0, a1, a2) {
    if (a0 === 0) throw new RangeError("a0 must be non-zero");
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }
  design(type, frequency, q = 0.7071067811865476, gainDb = 0) {
    const f = clamp(frequency, 10, this.sampleRate * 0.495);
    const w0 = (2 * Math.PI * f) / this.sampleRate;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Math.max(0.01, q));
    const a = dbToGain(gainDb / 2);
    this.type = type;
    this.frequency = f;
    this.q = q;
    this.gainDb = gainDb;
    if (type === "lowpass") {
      this.setCoefficients((1 - cosW) / 2, 1 - cosW, (1 - cosW) / 2, 1 + alpha, -2 * cosW, 1 - alpha);
    } else if (type === "highpass") {
      this.setCoefficients((1 + cosW) / 2, -(1 + cosW), (1 + cosW) / 2, 1 + alpha, -2 * cosW, 1 - alpha);
    } else if (type === "bandpass") {
      this.setCoefficients(alpha, 0, -alpha, 1 + alpha, -2 * cosW, 1 - alpha);
    } else if (type === "notch") {
      this.setCoefficients(1, -2 * cosW, 1, 1 + alpha, -2 * cosW, 1 - alpha);
    } else if (type === "allpass") {
      this.setCoefficients(1 - alpha, -2 * cosW, 1 + alpha, 1 + alpha, -2 * cosW, 1 - alpha);
    } else if (type === "peaking") {
      this.setCoefficients(1 + alpha * a, -2 * cosW, 1 - alpha * a, 1 + alpha / a, -2 * cosW, 1 - alpha / a);
    } else if (type === "lowshelf") {
      const t = 2 * Math.sqrt(a) * alpha;
      this.setCoefficients(a * ((a + 1) - (a - 1) * cosW + t), 2 * a * ((a - 1) - (a + 1) * cosW), a * ((a + 1) - (a - 1) * cosW - t), (a + 1) + (a - 1) * cosW + t, -2 * ((a - 1) + (a + 1) * cosW), (a + 1) + (a - 1) * cosW - t);
    } else if (type === "highshelf") {
      const t = 2 * Math.sqrt(a) * alpha;
      this.setCoefficients(a * ((a + 1) + (a - 1) * cosW + t), -2 * a * ((a - 1) + (a + 1) * cosW), a * ((a + 1) + (a - 1) * cosW - t), (a + 1) - (a - 1) * cosW + t, 2 * ((a - 1) - (a + 1) * cosW), (a + 1) - (a - 1) * cosW - t);
    } else if (type === "bypass") {
      this.setCoefficients(1, 0, 0, 1, 0, 0);
    } else {
      throw new Error("unknown biquad type " + type);
    }
    return this;
  }
  process(input) {
    const out = this.b0 * input + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = input;
    this.y2 = this.y1; this.y1 = out;
    return out;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
  magnitudeAt(frequency) {
    const w = (2 * Math.PI * frequency) / this.sampleRate;
    const cosW = Math.cos(w);
    const cos2W = Math.cos(2 * w);
    const sinW = Math.sin(w);
    const sin2W = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cosW + this.b2 * cos2W;
    const numIm = -(this.b1 * sinW + this.b2 * sin2W);
    const denRe = 1 + this.a1 * cosW + this.a2 * cos2W;
    const denIm = -(this.a1 * sinW + this.a2 * sin2W);
    return Math.hypot(numRe, numIm) / Math.max(1e-12, Math.hypot(denRe, denIm));
  }
  reset() { this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0; }
}
export class AdsrEnvelope {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.attackSec = params.attack ?? 0.01;
    this.decaySec = params.decay ?? 0.1;
    this.sustainLevel = clamp(params.sustain ?? 0.7, 0, 1);
    this.releaseSec = params.release ?? 0.2;
    this.curve = params.curve ?? "exponential";
    this.stage = "idle";
    this.level = 0;
    this.stageSample = 0;
    this.releaseStartLevel = 0;
  }
  noteOn(velocity = 1) {
    this.stage = "attack";
    this.stageSample = 0;
    this.peakLevel = clamp(velocity, 0, 1);
    return this;
  }
  noteOff() {
    if (this.stage !== "idle") {
      this.stage = "release";
      this.stageSample = 0;
      this.releaseStartLevel = this.level;
    }
    return this;
  }
  isActive() { return this.stage !== "idle"; }
  shape(t) {
    if (this.curve === "linear") return t;
    if (this.curve === "exponential") return 1 - Math.pow(1 - t, 3);
    return t * t * (3 - 2 * t);
  }
  next() {
    if (this.stage === "idle") return 0;
    this.stageSample++;
    if (this.stage === "attack") {
      const total = Math.max(1, Math.round(this.attackSec * this.sampleRate));
      const t = Math.min(1, this.stageSample / total);
      this.level = this.peakLevel * this.shape(t);
      if (t >= 1) { this.stage = "decay"; this.stageSample = 0; }
    } else if (this.stage === "decay") {
      const total = Math.max(1, Math.round(this.decaySec * this.sampleRate));
      const t = Math.min(1, this.stageSample / total);
      const target = this.sustainLevel * this.peakLevel;
      this.level = lerp(this.peakLevel, target, this.shape(t));
      if (t >= 1) { this.stage = "sustain"; this.stageSample = 0; }
    } else if (this.stage === "sustain") {
      this.level = this.sustainLevel * this.peakLevel;
    } else if (this.stage === "release") {
      const total = Math.max(1, Math.round(this.releaseSec * this.sampleRate));
      const t = Math.min(1, this.stageSample / total);
      this.level = this.releaseStartLevel * (1 - this.shape(t));
      if (t >= 1) { this.stage = "idle"; this.level = 0; }
    }
    return this.level;
  }
  render(length, gateSamples) {
    const out = new Float32Array(length);
    this.noteOn(1);
    for (let i = 0; i < length; i++) {
      if (gateSamples !== undefined && i === gateSamples) this.noteOff();
      out[i] = this.next();
    }
    return out;
  }
}
export class Lfo {
  constructor(sampleRate, rateHz = 1, waveform = "sine") {
    this.sampleRate = sampleRate;
    this.rateHz = rateHz;
    this.waveform = waveform;
    this.phase = 0;
    this.depth = 1;
    this.offset = 0;
  }
  setRate(rateHz) { this.rateHz = Math.max(0, rateHz); }
  reset(phase = 0) { this.phase = phase; }
  next() {
    const p = this.phase % 1;
    let value;
    if (this.waveform === "sine") value = Math.sin(2 * Math.PI * p);
    else if (this.waveform === "triangle") value = p < 0.5 ? p * 4 - 1 : 3 - p * 4;
    else if (this.waveform === "square") value = p < 0.5 ? 1 : -1;
    else if (this.waveform === "saw") value = p * 2 - 1;
    else if (this.waveform === "sampleHold") {
      if (this._heldPhase === undefined || Math.floor(this.phase) !== this._heldPhase) {
        this._heldPhase = Math.floor(this.phase);
        this._held = Math.sin(this._heldPhase * 127.1) * 0.9;
      }
      value = this._held;
    } else throw new Error("unknown LFO waveform " + this.waveform);
    this.phase += this.rateHz / this.sampleRate;
    return this.offset + value * this.depth;
  }
}
export class DelayLine {
  constructor(maxSamples) {
    if (!(maxSamples > 0)) throw new RangeError("maxSamples must be positive");
    this.buffer = new Float32Array(Math.ceil(maxSamples) + 2);
    this.writeIndex = 0;
  }
  write(value) {
    this.buffer[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  read(delaySamples) {
    const clamped = clamp(delaySamples, 0, this.buffer.length - 2);
    const readPos = this.writeIndex - clamped;
    const index0 = ((Math.floor(readPos) % this.buffer.length) + this.buffer.length) % this.buffer.length;
    const index1 = (index0 + 1) % this.buffer.length;
    const frac = readPos - Math.floor(readPos);
    return lerp(this.buffer[index0], this.buffer[index1], frac);
  }
  tap(delaySamples) { return this.read(delaySamples); }
  clear() { this.buffer.fill(0); this.writeIndex = 0; }
}
export function fft(re, im, inverse = false) {
  const n = re.length;
  if (n === 0 || (n & (n - 1)) !== 0) throw new RangeError("FFT size must be a power of two");
  if (im.length !== n) throw new RangeError("real and imaginary arrays must match");
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / size;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < size / 2; k++) {
        const even = start + k;
        const odd = start + k + size / 2;
        const oddRe = re[odd] * curRe - im[odd] * curIm;
        const oddIm = re[odd] * curIm + im[odd] * curRe;
        re[odd] = re[even] - oddRe;
        im[odd] = im[even] - oddIm;
        re[even] += oddRe;
        im[even] += oddIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  return { re, im };
}
export function nextPowerOfTwo(value) {
  let n = 1;
  while (n < value) n <<= 1;
  return n;
}
export function convolve(signal, impulse) {
  if (signal.length === 0 || impulse.length === 0) return new Float32Array(0);
  const outLength = signal.length + impulse.length - 1;
  if (signal.length * impulse.length <= 65536) {
    const out = new Float32Array(outLength);
    for (let i = 0; i < signal.length; i++) {
      if (signal[i] === 0) continue;
      for (let j = 0; j < impulse.length; j++) out[i + j] += signal[i] * impulse[j];
    }
    return out;
  }
  const size = nextPowerOfTwo(outLength);
  const sigRe = new Float64Array(size);
  const sigIm = new Float64Array(size);
  const impRe = new Float64Array(size);
  const impIm = new Float64Array(size);
  sigRe.set(signal);
  impRe.set(impulse);
  fft(sigRe, sigIm, false);
  fft(impRe, impIm, false);
  for (let i = 0; i < size; i++) {
    const re = sigRe[i] * impRe[i] - sigIm[i] * impIm[i];
    const im = sigRe[i] * impIm[i] + sigIm[i] * impRe[i];
    sigRe[i] = re;
    sigIm[i] = im;
  }
  fft(sigRe, sigIm, true);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) out[i] = sigRe[i];
  return out;
}
export function windowFunction(name, length) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = length === 1 ? 0 : i / (length - 1);
    if (name === "hann") out[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * t);
    else if (name === "hamming") out[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * t);
    else if (name === "blackman") out[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * t) + 0.08 * Math.cos(4 * Math.PI * t);
    else if (name === "rectangular") out[i] = 1;
    else throw new Error("unknown window " + name);
  }
  return out;
}
export function magnitudeSpectrum(buffer, fftSize = 1024) {
  const size = nextPowerOfTwo(fftSize);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const win = windowFunction("hann", Math.min(buffer.length, size));
  for (let i = 0; i < win.length; i++) re[i] = buffer[i] * win[i];
  fft(re, im, false);
  const magnitudes = new Float32Array(size / 2);
  for (let i = 0; i < magnitudes.length; i++) magnitudes[i] = Math.hypot(re[i], im[i]) / (size / 2);
  return magnitudes;
}
export function dominantFrequency(buffer, sampleRate, fftSize = 4096) {
  const mags = magnitudeSpectrum(buffer, fftSize);
  let bestBin = 1;
  for (let i = 2; i < mags.length; i++) if (mags[i] > mags[bestBin]) bestBin = i;
  const size = nextPowerOfTwo(fftSize);
  const alpha = mags[bestBin - 1] ?? 0;
  const beta = mags[bestBin];
  const gamma = mags[bestBin + 1] ?? 0;
  const denom = alpha - 2 * beta + gamma;
  const shift = denom === 0 ? 0 : 0.5 * (alpha - gamma) / denom;
  return ((bestBin + shift) * sampleRate) / size;
}
export function softClip(x, drive = 1) {
  return Math.tanh(x * drive) / Math.tanh(drive);
}
export function hardClip(x, ceiling = 1) {
  return clamp(x, -ceiling, ceiling);
}
export function interpolateLinear(buffer, position) {
  if (buffer.length === 0) return 0;
  const clamped = clamp(position, 0, buffer.length - 1);
  const index = Math.floor(clamped);
  const frac = clamped - index;
  const next = Math.min(buffer.length - 1, index + 1);
  return lerp(buffer[index], buffer[next], frac);
}
export function interpolateCubic(buffer, position) {
  if (buffer.length === 0) return 0;
  const clamped = clamp(position, 0, buffer.length - 1);
  const index = Math.floor(clamped);
  const frac = clamped - index;
  const p0 = buffer[Math.max(0, index - 1)];
  const p1 = buffer[index];
  const p2 = buffer[Math.min(buffer.length - 1, index + 1)];
  const p3 = buffer[Math.min(buffer.length - 1, index + 2)];
  const a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
  const b = p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3;
  const c = -0.5 * p0 + 0.5 * p2;
  return ((a * frac + b) * frac + c) * frac + p1;
}
export function resampleBuffer(buffer, ratio, method = "cubic") {
  if (!(ratio > 0)) throw new RangeError("ratio must be positive");
  const outLength = Math.max(1, Math.round(buffer.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    out[i] = method === "linear" ? interpolateLinear(buffer, pos) : interpolateCubic(buffer, pos);
  }
  return out;
}
export class ParameterSmoother {
  constructor(sampleRate, timeMs = 10, initial = 0) {
    this.sampleRate = sampleRate;
    this.current = initial;
    this.target = initial;
    this.setTime(timeMs);
  }
  setTime(timeMs) {
    const samples = Math.max(1, (timeMs / 1000) * this.sampleRate);
    this.coefficient = 1 - Math.exp(-1 / samples);
  }
  setTarget(value) { this.target = value; }
  setImmediate(value) { this.current = value; this.target = value; }
  next() {
    this.current += this.coefficient * (this.target - this.current);
    if (Math.abs(this.target - this.current) < 1e-9) this.current = this.target;
    return this.current;
  }
}
export function panGains(pan, law = "equalPower") {
  const p = clamp(pan, -1, 1);
  if (law === "linear") return { left: p <= 0 ? 1 : 1 - p, right: p >= 0 ? 1 : 1 + p };
  if (law === "constantPower" || law === "equalPower") {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === "minus3db") {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  throw new Error("unknown pan law " + law);
}
export function stereoPan(buffer, pan) {
  const gains = panGains(pan);
  const left = new Float32Array(buffer.length);
  const right = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    left[i] = buffer[i] * gains.left;
    right[i] = buffer[i] * gains.right;
  }
  return { left, right };
}
export function midSideEncode(left, right) {
  const length = Math.min(left.length, right.length);
  const mid = new Float32Array(length);
  const side = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    mid[i] = (left[i] + right[i]) * 0.5;
    side[i] = (left[i] - right[i]) * 0.5;
  }
  return { mid, side };
}
export function midSideDecode(mid, side) {
  const length = Math.min(mid.length, side.length);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    left[i] = mid[i] + side[i];
    right[i] = mid[i] - side[i];
  }
  return { left, right };
}
