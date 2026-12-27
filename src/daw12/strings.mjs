import { Allpass, Biquad, DCBlocker, OnePole, Rng, clamp, clamp01, lerp, midiToFreq, softClip } from './dsp.mjs';
export class BodyResonator {
  constructor(sampleRate, kind = 'violin') {
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.filters = [];
    this.build(kind);
    this.dc = new DCBlocker(sampleRate, 12);
    this.mix = 0.55;
  }
  build(kind) {
    const tables = {
      violin: [[275, 6, 5], [460, 8, 4], [830, 5, 3], [1500, 3, 2], [2600, 2, 1.5]],
      viola: [[220, 6, 5], [380, 8, 4], [690, 5, 3], [1250, 3, 2], [2100, 2, 1.5]],
      cello: [[110, 7, 6], [185, 8, 5], [340, 5, 3.5], [720, 3, 2.5], [1400, 2, 1.5]],
      bass: [[62, 7, 6], [105, 8, 5], [210, 5, 3.5], [460, 3, 2.5], [950, 2, 1.5]],
      generic: [[240, 6, 4], [520, 5, 3], [1100, 3, 2], [2200, 2, 1.5]],
    };
    const rows = tables[kind] || tables.generic;
    this.filters = rows.map(([f, q, g]) => Biquad.peaking(this.sampleRate, f, q, g));
    this.air = Biquad.lowpass(this.sampleRate, kind === 'bass' ? 4200 : 7800, 0.7);
    return this;
  }
  process(x) {
    let wet = 0;
    for (const f of this.filters) wet += f.process(x);
    wet /= Math.max(1, this.filters.length * 0.72);
    const out = lerp(x, wet, this.mix);
    return this.dc.process(this.air.process(out));
  }
  processBlock(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.process(input[i]);
    return out;
  }
  reset() {
    for (const f of this.filters) f.reset();
    this.air.reset();
    this.dc.reset();
  }
}
export class KarplusStrong {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 48000;
    this.frequency = options.frequency || 440;
    this.damping = options.damping ?? 0.9988;
    this.brightness = options.brightness ?? 0.5;
    this.stiffness = options.stiffness ?? 0.12;
    this.pickPosition = options.pickPosition ?? 0.18;
    this.velocity = options.velocity ?? 0.8;
    this.maxLength = Math.ceil(this.sampleRate / 24) + 8;
    this.buffer = new Float32Array(this.maxLength);
    this.writeIndex = 0;
    this.lowpassState = 0;
    this.allpass = new Allpass(this.stiffness);
    this.rng = new Rng(options.seed ?? 1234);
    this.bowLevel = 0;
    this.bowPressure = 0.5;
    this.bowSpeed = 0.5;
    this.bowPosition = 0.12;
    this.excitationGain = 1;
    this.lastOutput = 0;
    this.energy = 0;
    this.bowPrevFriction = 0;
    this.dcState = 0;
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
    this.updateLength();
  }
  updateLength() {
    const raw = this.sampleRate / clamp(this.frequency, 24, this.sampleRate * 0.45);
    const correction = 0.5 + this.stiffness * 0.35;
    this.length = clamp(raw - correction, 2, this.maxLength - 2);
    return this.length;
  }
  setFrequency(freq) {
    this.frequency = clamp(freq, 24, this.sampleRate * 0.45);
    this.updateLength();
    return this;
  }
  setMidi(midi) {
    return this.setFrequency(midiToFreq(midi));
  }
  setDamping(d) {
    this.damping = clamp(d, 0.8, 0.99995);
    return this;
  }
  setBrightness(b) {
    this.brightness = clamp01(b);
    return this;
  }
  setStiffness(s) {
    this.stiffness = clamp(s, 0, 0.85);
    this.allpass.setCoefficient(this.stiffness * 0.6);
    this.updateLength();
    return this;
  }
  decayTimeEstimate() {
    const perPeriod = Math.max(1e-6, this.damping);
    const periods = Math.log(0.001) / Math.log(perPeriod);
    return periods / this.frequency;
  }
  dampingForDecay(seconds) {
    const periods = Math.max(1, seconds * this.frequency);
    return clamp(Math.pow(0.001, 1 / periods), 0.8, 0.99995);
  }
  readDelay(delay) {
    const len = this.buffer.length;
    const pos = this.writeIndex - delay;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = this.buffer[((i0 % len) + len) % len];
    const b = this.buffer[(((i0 + 1) % len) + len) % len];
    return lerp(a, b, frac);
  }
  writeSample(x) {
    this.buffer[this.writeIndex] = x;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  excitePluck(velocity = 0.8, position = this.pickPosition, brightness = this.brightness) {
    this.velocity = clamp01(velocity);
    const n = Math.max(2, Math.floor(this.length));
    const combDelay = Math.max(1, Math.floor(n * clamp(position, 0.02, 0.5)));
    const burst = new Float32Array(n + combDelay);
    const lp = new OnePole(this.sampleRate, 400 + brightness * 9000);
    for (let i = 0; i < burst.length; i++) {
      const white = this.rng.bipolar();
      burst[i] = lerp(lp.process(white), white, brightness * 0.65);
    }
    const start = this.writeIndex - n;
    for (let i = 0; i < n; i++) {
      const idx = (((start + i) % this.buffer.length) + this.buffer.length) % this.buffer.length;
      const comb = burst[i] - 0.72 * burst[i + combDelay - combDelay] * 0;
      const shaped = burst[i] - 0.55 * (burst[i + combDelay] || 0);
      const taper = Math.sin((Math.PI * (i + 1)) / (n + 1));
      this.buffer[idx] = shaped * this.velocity * (0.35 + 0.65 * taper) + comb * 0;
    }
    this.energy = this.velocity;
    return this;
  }
  excitePizz(velocity = 0.8) {
    this.setDamping(Math.min(this.damping, this.dampingForDecay(1.4)));
    return this.excitePluck(velocity, 0.28, 0.38);
  }
  exciteColLegno(velocity = 0.7) {
    this.excitePluck(velocity * 0.8, 0.5, 0.9);
    const n = Math.floor(this.length);
    for (let i = 0; i < Math.min(24, n); i++) {
      const idx = (((this.writeIndex - n + i) % this.buffer.length) + this.buffer.length) % this.buffer.length;
      this.buffer[idx] += (i % 2 === 0 ? 1 : -1) * velocity * Math.exp(-i / 5);
    }
    return this;
  }
  startBow(pressure = 0.5, speed = 0.5, position = 0.12) {
    this.bowPressure = clamp01(pressure);
    this.bowSpeed = clamp01(speed);
    this.bowPosition = clamp(position, 0.03, 0.45);
    this.bowTarget = 1;
    if (this.energy < 0.05) this.excitePluck(0.22 + pressure * 0.25, position, 0.45);
    return this;
  }
  stopBow() {
    this.bowTarget = 0;
    return this;
  }
  setBow(pressure, speed, position = this.bowPosition) {
    this.bowPressure = clamp01(pressure);
    this.bowSpeed = clamp01(speed);
    this.bowPosition = clamp(position, 0.03, 0.45);
    return this;
  }
  bowExcitation(delayed) {
    if (this.bowLevel <= 0.001) return 0;
    const velocityDiff = this.bowSpeed * 1.6 - delayed * 2.2;
    const friction = Math.tanh(velocityDiff * (2.2 + this.bowPressure * 4.5));
    const noise = this.rng.bipolar() * 0.035 * this.bowPressure;
    const pont = this.bowPosition < 0.07 ? 1.35 : 1;
    const tasto = this.bowPosition > 0.3 ? 0.62 : 1;
    const derivative = friction - this.bowPrevFriction;
    this.bowPrevFriction = friction;
    const stickSlip = derivative * 0.85 + friction * 0.012;
    return this.bowLevel * (stickSlip * (0.35 + this.bowPressure) + noise) * pont * tasto;
  }
  processSample() {
    const target = this.bowTarget || 0;
    const coeff = target > this.bowLevel ? 0.0022 : 0.004;
    this.bowLevel += coeff * (target - this.bowLevel);
    const delayed = this.readDelay(this.length);
    const neighbour = this.readDelay(this.length - 1);
    const blend = 0.5 - this.brightness * 0.38;
    const averaged = lerp(delayed, 0.5 * (delayed + neighbour), blend * 2 * 0.5);
    this.lowpassState += (0.9 + this.brightness * 0.099) * (averaged - this.lowpassState);
    const stiffened = this.allpass.process(this.lowpassState);
    let feedback = stiffened * this.damping;
    feedback += this.bowExcitation(delayed);
    const dcBlocked = feedback - this.dcPrevIn + 0.995 * this.dcPrevOut;
    this.dcPrevIn = feedback;
    this.dcPrevOut = dcBlocked;
    feedback = Math.tanh(dcBlocked * 1.2) / 1.2;
    this.writeSample(feedback);
    this.lastOutput = delayed;
    this.energy = this.energy * 0.9995 + Math.abs(delayed) * 0.0005;
    return delayed;
  }
  processBlock(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.processSample();
    return out;
  }
  render(seconds) {
    return this.processBlock(Math.round(seconds * this.sampleRate));
  }
  silence() {
    this.buffer.fill(0);
    this.lowpassState = 0;
    this.bowLevel = 0;
    this.bowTarget = 0;
    this.energy = 0;
    this.allpass.reset();
  }
  cloneState() {
    return {
      frequency: this.frequency,
      damping: this.damping,
      brightness: this.brightness,
      stiffness: this.stiffness,
      pickPosition: this.pickPosition,
      bowPressure: this.bowPressure,
      bowSpeed: this.bowSpeed,
      bowPosition: this.bowPosition,
    };
  }
}
export class WaveguideString {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 48000;
    this.frequency = options.frequency || 220;
    this.damping = options.damping ?? 0.999;
    this.brightness = options.brightness ?? 0.55;
    this.maxLength = Math.ceil(this.sampleRate / 24) + 8;
    this.upper = new Float32Array(this.maxLength);
    this.lower = new Float32Array(this.maxLength);
    this.writeIndex = 0;
    this.rng = new Rng(options.seed ?? 987);
    this.bridgeFilter = new OnePole(this.sampleRate, 5200);
    this.nutFilter = new OnePole(this.sampleRate, 8200);
    this.bowLevel = 0;
    this.bowTarget = 0;
    this.bowPressure = 0.5;
    this.bowSpeed = 0.5;
    this.pickupPosition = options.pickupPosition ?? 0.22;
    this.bowPrevFriction = 0;
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
    this.updateLength();
  }
  updateLength() {
    this.length = clamp((2 * this.sampleRate) / this.frequency - 1, 4, this.maxLength - 2);
    this.half = this.length / 2;
  }
  setFrequency(freq) {
    this.frequency = clamp(freq, 24, this.sampleRate * 0.45);
    this.updateLength();
    return this;
  }
  readFrom(buffer, delay) {
    const len = buffer.length;
    const pos = this.writeIndex - delay;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = buffer[((i0 % len) + len) % len];
    const b = buffer[(((i0 + 1) % len) + len) % len];
    return lerp(a, b, frac);
  }
  pluck(velocity = 0.8, position = 0.2) {
    const n = Math.floor(this.length);
    const shape = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i / n;
      if (x < position) shape[i] = x / position;
      else shape[i] = (1 - x) / (1 - position);
      shape[i] = (shape[i] * 2 - 1) * velocity;
      shape[i] += this.rng.bipolar() * 0.08 * velocity;
    }
    for (let i = 0; i < n; i++) {
      const idx = (((this.writeIndex - n + i) % this.maxLength) + this.maxLength) % this.maxLength;
      this.upper[idx] = shape[i] * 0.5;
      this.lower[idx] = shape[n - 1 - i] * 0.5;
    }
    return this;
  }
  startBow(pressure = 0.5, speed = 0.5) {
    this.bowPressure = clamp01(pressure);
    this.bowSpeed = clamp01(speed);
    this.bowTarget = 1;
    this.pluck(0.18 + pressure * 0.2, 0.14);
    return this;
  }
  stopBow() {
    this.bowTarget = 0;
    return this;
  }
  processSample() {
    this.bowLevel += 0.0025 * (this.bowTarget - this.bowLevel);
    const upAtBridge = this.readFrom(this.upper, this.half);
    const lowAtNut = this.readFrom(this.lower, this.half);
    const bridgeReflection = -this.bridgeFilter.process(upAtBridge) * this.damping;
    const nutReflection = -this.nutFilter.process(lowAtNut) * Math.min(0.999, this.damping + 0.0015);
    let bow = 0;
    if (this.bowLevel > 0.001) {
      const stringVelocity = upAtBridge - lowAtNut;
      const friction = Math.tanh((this.bowSpeed * 1.4 - stringVelocity * 2) * 3.2);
      bow = this.bowLevel * (Math.tanh(stringVelocity * 7) * 0.035 + (friction - this.bowPrevFriction) * 0.05) * (0.4 + this.bowPressure);
      this.bowPrevFriction = friction;
      bow += this.bowLevel * this.rng.bipolar() * 0.004 * this.bowPressure;
    }
    const pickupDelay = this.half * this.pickupPosition * 2;
    const pickup = this.readFrom(this.upper, pickupDelay) - this.readFrom(this.lower, pickupDelay);
    this.upper[this.writeIndex] = Math.tanh((nutReflection + bow) * 1.1) / 1.1;
    this.lower[this.writeIndex] = Math.tanh((bridgeReflection + bow) * 1.1) / 1.1;
    this.writeIndex = (this.writeIndex + 1) % this.maxLength;
    const blocked = pickup - this.dcPrevIn + 0.995 * this.dcPrevOut;
    this.dcPrevIn = pickup;
    this.dcPrevOut = blocked;
    return blocked;
  }
  processBlock(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.processSample();
    return out;
  }
  silence() {
    this.upper.fill(0);
    this.lower.fill(0);
    this.bowLevel = 0;
    this.bowTarget = 0;
    this.bridgeFilter.reset();
    this.nutFilter.reset();
  }
}
export class PhysicalString {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 48000;
    this.kind = options.kind || 'violin';
    this.model = options.model || 'karplus';
    this.midi = options.midi ?? 69;
    this.baseFrequency = midiToFreq(this.midi);
    this.vibratoRate = options.vibratoRate ?? 5.4;
    this.vibratoDepthCents = options.vibratoDepthCents ?? 18;
    this.vibratoDelay = options.vibratoDelay ?? 0.18;
    this.vibratoPhase = 0;
    this.ageSamples = 0;
    this.glideFrom = this.baseFrequency;
    this.glideTo = this.baseFrequency;
    this.glideSamples = 0;
    this.glideTotal = 0;
    this.body = new BodyResonator(this.sampleRate, this.kind);
    this.bodyMix = options.bodyMix ?? 0.8;
    const common = {
      sampleRate: this.sampleRate,
      frequency: this.baseFrequency,
      damping: options.damping,
      brightness: options.brightness,
      seed: options.seed,
    };
    if (this.model === 'waveguide') this.string = new WaveguideString(common);
    else this.string = new KarplusStrong({ ...common, stiffness: options.stiffness, pickPosition: options.pickPosition });
    this.gain = options.gain ?? 0.9;
    this.harmonicNode = 0;
  }
  setNote(midi, glideSeconds = 0) {
    this.midi = midi;
    const target = midiToFreq(midi);
    if (glideSeconds > 0) {
      this.glideFrom = this.baseFrequency;
      this.glideTo = target;
      this.glideSamples = 0;
      this.glideTotal = Math.round(glideSeconds * this.sampleRate);
    } else {
      this.baseFrequency = target;
      this.glideTo = target;
      this.glideTotal = 0;
      this.string.setFrequency(target);
    }
    return this;
  }
  currentFrequency() {
    let freq = this.baseFrequency;
    if (this.glideTotal > 0 && this.glideSamples < this.glideTotal) {
      const t = this.glideSamples / this.glideTotal;
      const smooth = t * t * (3 - 2 * t);
      freq = Math.exp(lerp(Math.log(this.glideFrom), Math.log(this.glideTo), smooth));
    }
    const age = this.ageSamples / this.sampleRate;
    const vibAmount = clamp01((age - this.vibratoDelay) / 0.35);
    if (vibAmount > 0 && this.vibratoDepthCents > 0) {
      const cents = Math.sin(this.vibratoPhase * Math.PI * 2) * this.vibratoDepthCents * vibAmount;
      freq *= Math.pow(2, cents / 1200);
    }
    return freq;
  }
  pluck(velocity = 0.8, position = 0.2) {
    this.ageSamples = 0;
    if (this.model === 'waveguide') this.string.pluck(velocity, position);
    else this.string.excitePluck(velocity, position);
    return this;
  }
  pizz(velocity = 0.8) {
    this.ageSamples = 0;
    if (this.model === 'waveguide') this.string.pluck(velocity, 0.3);
    else this.string.excitePizz(velocity);
    return this;
  }
  colLegno(velocity = 0.7) {
    this.ageSamples = 0;
    if (this.model === 'waveguide') this.string.pluck(velocity, 0.5);
    else this.string.exciteColLegno(velocity);
    return this;
  }
  bow(pressure = 0.5, speed = 0.5, position = 0.12) {
    this.ageSamples = 0;
    if (this.model === 'waveguide') this.string.startBow(pressure, speed);
    else this.string.startBow(pressure, speed, position);
    return this;
  }
  setBow(pressure, speed, position) {
    if (this.string.setBow) this.string.setBow(pressure, speed, position);
    else {
      this.string.bowPressure = pressure;
      this.string.bowSpeed = speed;
    }
    return this;
  }
  release() {
    if (this.string.stopBow) this.string.stopBow();
    return this;
  }
  setHarmonic(node) {
    this.harmonicNode = node;
    if (node > 1) this.string.setFrequency(this.baseFrequency * node);
    else this.string.setFrequency(this.baseFrequency);
    return this;
  }
  processSample() {
    this.ageSamples++;
    this.vibratoPhase += this.vibratoRate / this.sampleRate;
    if (this.glideTotal > 0) this.glideSamples++;
    const freq = this.currentFrequency();
    if (Math.abs(freq - this.string.frequency) / freq > 0.0004) {
      this.string.setFrequency(freq * (this.harmonicNode > 1 ? this.harmonicNode : 1));
    }
    const raw = this.string.processSample();
    const bodied = this.body.process(raw);
    return lerp(raw, bodied, this.bodyMix) * this.gain;
  }
  processBlock(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.processSample();
    return out;
  }
  silence() {
    this.string.silence();
    this.body.reset();
    this.ageSamples = 0;
  }
}
export function stringTensionEstimate(freq, lengthMeters, linearDensity) {
  return Math.pow(2 * lengthMeters * freq, 2) * linearDensity;
}
export function inharmonicityCoefficient(stiffness, freq) {
  return stiffness * Math.pow(freq / 440, 2) * 0.0002;
}
export function harmonicFrequency(fundamental, harmonic, stiffness = 0.1) {
  const b = inharmonicityCoefficient(stiffness, fundamental);
  return harmonic * fundamental * Math.sqrt(1 + b * harmonic * harmonic);
}
