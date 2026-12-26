import { Biquad, clamp, DcBlocker, FractionalDelay, OnePoleLowpass, SeededRandom, TAU, midiToFreq, centsToRatio, smootherstep } from "./util.mjs";
import { getInstrument } from "./instruments.mjs";
export function bowFrictionCurve(relativeVelocity, pressure = 0.5) {
  const v = relativeVelocity;
  const staticPeak = 0.55 + pressure * 0.75;
  const dynamic = 0.16 + pressure * 0.22;
  const width = 0.055 + pressure * 0.035;
  const stick = staticPeak * Math.tanh(v / width);
  const slip = dynamic * Math.tanh(v / 0.35);
  const blend = Math.exp(-Math.abs(v) / 0.16);
  return stick * blend + slip * (1 - blend);
}
export class BowedString {
  constructor({ sampleRate = 44100, frequency = 440, brightness = 0.7, bowNoise = 0.03, bodyResonances = [], seed = 5 } = {}) {
    this.sampleRate = sampleRate;
    this.frequency = frequency;
    this.brightness = clamp(brightness, 0, 1);
    this.bowNoiseLevel = bowNoise;
    this.delay = new FractionalDelay(sampleRate / 18);
    this.bridgeLowpass = new OnePoleLowpass(sampleRate, 2600 + brightness * 5200);
    this.bridgeHighpassState = 0;
    this.dc = new DcBlocker(sampleRate, 16);
    this.rng = new SeededRandom(seed);
    this.noiseState = 0;
    this.bodyFilters = bodyResonances.map((resonance) => {
      const filter = new Biquad(sampleRate);
      filter.peaking(resonance.freq, resonance.q, resonance.gainDb * 0.5);
      return filter;
    });
    this.bowVelocity = 0;
    this.bowPressure = 0;
    this.bowPosition = 0.12;
    this.phase = 0;
    this.excited = false;
  }
  setFrequency(frequency) {
    this.frequency = clamp(frequency, 20, this.sampleRate * 0.45);
    return this;
  }
  excite(initialAmplitude = 0.08) {
    this.delay.clear();
    const period = Math.max(4, Math.round(this.sampleRate / this.frequency));
    for (let i = 0; i < period; i++) {
      const phase = i / period;
      const triangle = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      this.delay.write((triangle - 0.5) * initialAmplitude + this.rng.range(-0.004, 0.004));
    }
    this.excited = true;
    return this;
  }
  process({ bowVelocity = 0.32, bowPressure = 0.5, bowPosition = 0.12, frequency = null } = {}) {
    if (!this.excited) this.excite();
    if (frequency !== null) this.setFrequency(frequency);
    this.bowVelocity = bowVelocity;
    this.bowPressure = bowPressure;
    this.bowPosition = clamp(bowPosition, 0.03, 0.35);
    const period = this.sampleRate / this.frequency;
    const bowDelay = Math.max(1.5, period * this.bowPosition);
    const nutDelay = Math.max(1.5, period * (1 - this.bowPosition) - 1);
    const fromBridge = this.delay.readCubic(Math.max(1.5, period - 1));
    const atBow = this.delay.readCubic(bowDelay + nutDelay * 0.12);
    const stringVelocity = atBow * 2.4;
    const relativeVelocity = bowVelocity - stringVelocity;
    const friction = bowFrictionCurve(relativeVelocity, bowPressure);
    const bridgeReflection = -0.92 + this.brightness * 0.05;
    const filtered = this.bridgeLowpass.process(fromBridge);
    const loss = 0.9965 - (1 - bowPressure) * 0.0015;
    let injection = filtered * bridgeReflection * loss;
    injection += friction * bowPressure * 0.16;
    const white = this.rng.range(-1, 1);
    this.noiseState += 0.32 * (white - this.noiseState);
    injection += this.noiseState * this.bowNoiseLevel * bowPressure * Math.abs(bowVelocity);
    injection = clamp(injection, -1.2, 1.2);
    this.delay.write(injection);
    let output = fromBridge * 1.35 + friction * 0.08;
    for (const filter of this.bodyFilters) output = filter.process(output);
    output = this.dc.process(output);
    return clamp(output, -1.4, 1.4);
  }
  render(durationSeconds, options = {}) {
    const length = Math.max(1, Math.round(durationSeconds * this.sampleRate));
    const out = new Float32Array(length);
    this.excite(options.initialAmplitude ?? 0.08);
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      const envelope = bowEnvelope(t, durationSeconds, options);
      out[i] = this.process({
        bowVelocity: (options.bowVelocity ?? 0.34) * envelope.velocity,
        bowPressure: (options.bowPressure ?? 0.52) * envelope.pressure,
        bowPosition: options.bowPosition ?? 0.12,
        frequency: options.frequencyAt ? options.frequencyAt(t) : this.frequency,
      }) * envelope.gain;
    }
    return out;
  }
}
export function bowEnvelope(time, duration, options = {}) {
  const attack = options.attack ?? 0.07;
  const release = options.release ?? 0.12;
  const sustainLevel = options.sustainLevel ?? 0.92;
  let gain = sustainLevel;
  if (time < attack) gain = smootherstep(0, attack, time);
  const releaseStart = Math.max(attack, duration - release);
  if (time > releaseStart) {
    const t = clamp((time - releaseStart) / Math.max(0.001, release), 0, 1);
    gain *= Math.exp(-3 * t) * (1 - t * 0.35);
  }
  const pressure = clamp(0.35 + gain * 0.75, 0, 1.15);
  const velocity = clamp(0.25 + gain * 0.85, 0, 1.2);
  return { gain, pressure, velocity };
}
export function vibratoFactor(time, { rate = 5.4, depthCents = 18, delay = 0.18, ramp = 0.45, phase = 0 } = {}) {
  if (depthCents <= 0) return 1;
  const amount = smootherstep(delay, delay + ramp, time);
  const cents = Math.sin(TAU * rate * time + phase) * depthCents * amount;
  return centsToRatio(cents);
}
export function renderBowedNote({
  midi,
  endMidi = null,
  velocity = 96,
  duration = 1,
  sampleRate = 44100,
  instrument = "violin",
  detuneCents = 0,
  seed = 17,
  articulation = "arco",
  vibrato = true,
  vibratoRate = null,
  vibratoDepthCents = null,
  tremoloRate = 0,
  tremoloDepth = 0,
  glissando = null,
  harmonicPartial = 0,
  sulPonticello = false,
  sulTasto = false,
  conSordino = false,
  legatoFrom = false,
}) {
  const definition = getInstrument(instrument);
  const baseFreq = midiToFreq(midi) * centsToRatio(detuneCents);
  const targetMidi = endMidi === null ? midi : endMidi;
  const targetFreq = midiToFreq(targetMidi) * centsToRatio(detuneCents);
  const tail = articulation === "legato" ? 0.05 : 0.16;
  const totalDuration = duration + tail;
  const string = new BowedString({
    sampleRate,
    frequency: baseFreq,
    brightness: conSordino ? definition.brightness * 0.45 : sulPonticello ? Math.min(1, definition.brightness + 0.25) : definition.brightness,
    bowNoise: definition.bowNoise * (sulPonticello ? 1.8 : 1),
    bodyResonances: definition.bodyResonances,
    seed,
  });
  const dynamic = Math.pow(clamp(velocity, 1, 127) / 127, 1.3);
  const bowPressure = clamp(0.28 + dynamic * 0.62 + (sulPonticello ? 0.12 : 0) - (sulTasto ? 0.1 : 0), 0.08, 1);
  const bowVelocity = 0.16 + dynamic * 0.42;
  const bowPosition = sulPonticello ? 0.045 : sulTasto ? 0.26 : 0.12;
  const attack = legatoFrom ? 0.025 : articulation === "marcato" ? 0.018 : articulation === "staccato" ? 0.02 : 0.075;
  const release = articulation === "staccato" ? 0.06 : 0.14;
  const rate = vibratoRate === null ? definition.vibratoRate : vibratoRate;
  const depth = vibrato ? (vibratoDepthCents === null ? definition.vibratoDepthCents : vibratoDepthCents) : 0;
  const rng = new SeededRandom(seed + 1234);
  const vibratoPhase = rng.range(0, TAU);
  const frequencyAt = (time) => {
    let freq = baseFreq;
    if (glissando) {
      const start = glissando.start ?? Math.max(0, duration * 0.55);
      const glideDuration = glissando.duration ?? Math.max(0.05, duration - start);
      const t = clamp((time - start) / glideDuration, 0, 1);
      const shaped = glissando.curve === "exponential" ? t * t : smootherstep(0, 1, t);
      freq = baseFreq * Math.pow(targetFreq / baseFreq, shaped);
    } else if (endMidi !== null) {
      const t = clamp(time / Math.max(0.01, duration), 0, 1);
      freq = baseFreq * Math.pow(targetFreq / baseFreq, smootherstep(0, 1, t));
    }
    return freq * vibratoFactor(time, { rate, depthCents: depth, phase: vibratoPhase });
  };
  let buffer = string.render(totalDuration, {
    bowVelocity,
    bowPressure,
    bowPosition,
    attack,
    release,
    frequencyAt,
    sustainLevel: articulation === "staccato" ? 0.95 : 0.92,
  });
  const gainScale = 0.55 + dynamic * 0.75;
  for (let i = 0; i < buffer.length; i++) buffer[i] *= gainScale;
  if (harmonicPartial > 0) {
    const highpass = new Biquad(sampleRate);
    highpass.highpass(baseFreq * 0.82, 0.8);
    const lowpass = new Biquad(sampleRate);
    lowpass.lowpass(baseFreq * (harmonicPartial + 2.5), 0.7);
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = lowpass.process(highpass.process(buffer[i])) * 0.72;
    }
  }
  if (conSordino) {
    const mute = new Biquad(sampleRate);
    mute.lowpass(2400, 0.7);
    for (let i = 0; i < buffer.length; i++) buffer[i] = mute.process(buffer[i]) * 0.82;
  }
  if (tremoloRate > 0 && tremoloDepth > 0) {
    for (let i = 0; i < buffer.length; i++) {
      const time = i / sampleRate;
      const wave = 0.5 + 0.5 * Math.sin(TAU * tremoloRate * time - Math.PI / 2);
      const shaped = Math.pow(wave, 1.6);
      buffer[i] *= 1 - tremoloDepth + tremoloDepth * shaped;
    }
  }
  if (articulation === "staccato" || articulation === "spiccato") {
    const audible = Math.min(buffer.length, Math.round(sampleRate * Math.min(duration, 0.42)));
    for (let i = audible; i < buffer.length; i++) {
      const t = (i - audible) / Math.max(1, buffer.length - audible);
      buffer[i] *= Math.exp(-6 * t);
    }
  }
  const fade = Math.min(buffer.length, Math.round(sampleRate * 0.012));
  for (let i = 0; i < fade; i++) {
    const index = buffer.length - fade + i;
    buffer[index] *= 1 - i / fade;
  }
  return buffer;
}
export function renderTremoloNote(options) {
  return renderBowedNote({ ...options, tremoloRate: options.tremoloRate ?? 11, tremoloDepth: options.tremoloDepth ?? 0.72, articulation: "tremolo" });
}
export function renderHarmonicNote(options) {
  const partial = options.harmonicPartial ?? 2;
  return renderBowedNote({ ...options, harmonicPartial: partial, vibrato: options.vibrato ?? false, articulation: "harmonic" });
}
